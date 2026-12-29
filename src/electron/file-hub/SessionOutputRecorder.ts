import { createHash } from "node:crypto";
import * as fs from "node:fs";
import mime from "mime-types";
import { belongsToTaskRun } from "../../shared/run-recovery";
import type { Artifact, Task, TaskEvent, Workspace } from "../../shared/types";
import { findChangedFiles, resolveInWorkspace } from "../agent/claude-code/turn-files";
import type { ArtifactRepository } from "../database/repository-facades";
import { modifiedSince } from "../utils/file-freshness";
import { createLogger } from "../utils/logger";
import { resolveArtifactPreview } from "./resolve-artifact-preview";
import {
  FILE_EVENTS,
  filesMadeBySession,
  filesRenamedBySession,
  mayNameResult,
  resultsNamedInAnswer,
} from "./session-outputs";

const logger = createLogger("SessionOutputRecorder");

/** One turn can end with several events, and the first can precede the saved result. */
const SETTLE_MS = 1_000;
const MAX_FILES_AT_ONCE = 200;
const COMMAND_TOOLS = new Set(["run_command", "execute_code"]);

export interface SessionOutputHost {
  getTask(taskId: string): Task | undefined;
  /** The folder the session works in, with its access. */
  getWorkspace(taskId: string): Workspace | undefined;
  /** Oldest first; with a limit, the newest ones. */
  getEvents(taskId: string, types: string[], limit?: number): TaskEvent[];
  artifacts: Pick<ArtifactRepository, "create" | "findByTaskId" | "findLatestByPath" | "move">;
}

export interface RecordedUntil {
  tasksWithFilesSince(since: number): Promise<{ taskId: string; first: number }[]>;
  get(): Promise<number>;
  set(until: number): Promise<void>;
}

/** Whether the event can be the end of a turn. */
export function mayEndTurn(type: string, payload: unknown): boolean {
  if (type === "task_status") {
    const status = (payload as { status?: unknown } | null | undefined)?.status;
    return typeof status === "string" && !["executing", "planning", "queued"].includes(status);
  }
  return ["task_completed", "follow_up_completed", "task_cancelled", "error"].includes(type);
}

/**
 * Saves the results of a session to the Library when its turn is over. Tools that hand a file to
 * the conversation, such as a screenshot, register it themselves (`AgentDaemon.registerArtifact`);
 * this covers the rest: documents, spreadsheets, decks and other files that a tool only mentions,
 * and what a command made.
 */
export class SessionOutputRecorder {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  /** Sessions whose next turn began before this one was recorded: the start of the first such turn. */
  private readonly unsearched = new Map<string, number>();
  /** One session at a time, so recording never competes with the work itself. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly host: SessionOutputHost) {}

  /** In the background, once the turn has settled. */
  recordSoon(taskId: string): void {
    if (this.timers.has(taskId)) return;
    const endedAt = Date.now();
    const timer = setTimeout(() => {
      this.timers.delete(taskId);
      void this.record(taskId, { turnEndedAt: endedAt });
    }, SETTLE_MS);
    timer.unref?.();
    this.timers.set(taskId, timer);
  }

  /**
   * False when the session is at work: the end of its turn records it. What commands made is
   * included for a turn that just ended. Never rejects.
   */
  record(taskId: string, options: { turnEndedAt?: number } = {}): Promise<boolean> {
    const run = this.queue.then(() =>
      this.recordNow(taskId, options.turnEndedAt).catch((error: unknown) => {
        logger.warn(`Could not save the files of session ${taskId} to the Library:`, error);
        return true;
      }),
    );
    this.queue = run;
    return run;
  }

  /**
   * Sessions whose files were not recorded: those from before this existed, and those the app was
   * quit on. To be called before old events are cleared.
   */
  async recordMissed(recorded: RecordedUntil): Promise<void> {
    let until = Date.now();
    for (const { taskId, first } of await recorded.tasksWithFilesSince(await recorded.get())) {
      if (!(await this.record(taskId))) until = Math.min(until, first - 1);
    }
    await recorded.set(until);
  }

  stop(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  private async recordNow(taskId: string, turnEndedAt?: number): Promise<boolean> {
    const task = this.host.getTask(taskId);
    if (!task || task.agentConfig?.temporary) return true;
    if (turnEndedAt !== undefined && !this.unsearched.has(taskId)) {
      const began = this.host
        .getEvents(taskId, ["user_message"], 20)
        .findLast(({ timestamp }) => timestamp <= turnEndedAt);
      this.unsearched.set(taskId, began?.timestamp ?? task.createdAt);
    }
    // An idle bot conversation or fork is "pending", so that is not a session at work.
    if (["queued", "planning", "executing"].includes(task.status)) return false;
    // A chat channel is sent what was registered while the run was on (`sendTaskArtifacts`). These
    // files are for the Library only, so a run that started there and may go on is not over yet.
    const mayGoOn = ["paused", "blocked", "interrupted"].includes(task.status);
    if (mayGoOn && task.agentConfig?.originChannel) return false;
    const workspace = this.host.getWorkspace(taskId);
    if (!workspace) return true;

    const saved = new Map<string, Artifact>();
    for (const artifact of await this.host.artifacts.findByTaskId(taskId)) {
      const file = resolveInWorkspace(workspace.path, artifact.path);
      const other = saved.get(file);
      if (!other || artifact.createdAt > other.createdAt) saved.set(file, artifact);
    }
    const events = this.host.getEvents(taskId, FILE_EVENTS);
    for (const { from, to, at } of filesRenamedBySession(events, workspace.path)) {
      const before = saved.get(from);
      // Something else may have the old name by now, or have had it since.
      if (!before || before.createdAt > at || fs.existsSync(from)) continue;
      await this.host.artifacts.move({ taskId, from: before.path, to });
      saved.delete(from);
      const other = saved.get(to);
      if (!other || before.createdAt > other.createdAt) saved.set(to, { ...before, path: to });
    }
    const made = filesMadeBySession(events, workspace.path);
    const unsaved = made.filter(({ file, at }) => !((saved.get(file)?.createdAt ?? -1) >= at));
    for (const { file, at, event } of unsaved.slice(-MAX_FILES_AT_ONCE)) {
      await this.save(task, workspace, file, at, belongsToTaskRun(task, event), saved.get(file));
    }

    const since = this.unsearched.get(taskId);
    if (turnEndedAt !== undefined && since !== undefined) {
      this.unsearched.delete(taskId);
      const mentioned = new Set(made.map(({ file }) => file));
      const files = await this.madeByCommands(task, workspace.path, since);
      for (const file of files.filter((name) => !mentioned.has(name)).slice(-MAX_FILES_AT_ONCE)) {
        // A sub-agent may have made it, and then it is listed with that session.
        const latest = await this.host.artifacts.findLatestByPath(file);
        if (latest && latest.taskId !== taskId && latest.createdAt >= since) continue;
        await this.save(task, workspace, file, Date.now(), true, saved.get(file));
      }
    }
    return true;
  }

  /** What the commands made since a turn began, as the answers present it. */
  private async madeByCommands(task: Task, root: string, since: number): Promise<string[]> {
    const { id } = task;
    const inTime = (event: TaskEvent) => event.timestamp >= since;
    const ran = this.host
      .getEvents(id, ["tool_call"], 500)
      .some((event) => inTime(event) && COMMAND_TOOLS.has(String(event.payload?.tool)));
    if (!ran) return [];
    // The last message of each turn is its answer.
    const answers = new Map<number, unknown>([[0, task.resultSummary]]);
    let turn = 1;
    for (const event of this.host.getEvents(id, ["user_message", "assistant_message"], 100)) {
      if (!inTime(event)) continue;
      if ((event.legacyType ?? event.type) === "user_message") turn += 1;
      else if (event.payload?.internal !== true) answers.set(turn, event.payload?.message);
    }
    const said = [...answers.values()].filter((part) => typeof part === "string").join("\n");
    if (!mayNameResult(said)) return [];

    const files: string[] = [];
    for (const file of resultsNamedInAnswer(said, await findChangedFiles(root, since), root)) {
      const { birthtimeMs, mtimeMs } = await fs.promises.stat(file);
      // Not a file from before the turn that a command changed. Some disks keep no such time.
      if (modifiedSince(birthtimeMs > 0 ? birthtimeMs : mtimeMs, since)) files.push(file);
    }
    return files;
  }

  private async save(
    task: Task,
    workspace: Workspace,
    file: string,
    at: number,
    inLastRun: boolean,
    before: Artifact | undefined,
  ): Promise<void> {
    let sha256: string;
    let size: number;
    try {
      // The check the Library makes to open it: gone, or not this session's to read, is left out.
      const { realPath } = await resolveArtifactPreview({ path: file }, workspace, file);
      ({ size } = await fs.promises.stat(realPath));
      if (size === 0) return;
      sha256 = await fingerprint(realPath);
    } catch (error) {
      logger.debug(`Left out of the Library: ${file}`, error);
      return;
    }
    if (before?.sha256 === sha256) return;
    // After the run, for the same reason: a chat channel is sent only what is dated within it.
    const time = inLastRun && task.completedAt ? Math.max(at, task.completedAt + 1) : at;
    await this.host.artifacts.create({
      taskId: task.id,
      path: file,
      mimeType: mime.lookup(file) || "application/octet-stream",
      sha256,
      size,
      createdAt: Math.floor(time),
    });
  }
}

async function fingerprint(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}
