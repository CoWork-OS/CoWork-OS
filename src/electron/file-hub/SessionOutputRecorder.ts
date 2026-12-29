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
  artifacts: Pick<ArtifactRepository, "create" | "findByTaskId" | "findLatestByPath">;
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
  /** One session at a time, so recording never competes with the work itself. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly host: SessionOutputHost) {}

  /** In the background, once the turn has settled. */
  recordSoon(taskId: string): void {
    if (this.timers.has(taskId)) return;
    const timer = setTimeout(() => {
      this.timers.delete(taskId);
      void this.record(taskId, { commands: true });
    }, SETTLE_MS);
    timer.unref?.();
    this.timers.set(taskId, timer);
  }

  /** False when the session is at work: the end of its turn records it. Never rejects. */
  record(taskId: string, options: { commands?: boolean } = {}): Promise<boolean> {
    const run = this.queue.then(() =>
      this.recordNow(taskId, options.commands === true).catch((error: unknown) => {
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

  private async recordNow(taskId: string, commands: boolean): Promise<boolean> {
    const task = this.host.getTask(taskId);
    if (!task || task.agentConfig?.temporary) return true;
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
    const made = filesMadeBySession(this.host.getEvents(taskId, FILE_EVENTS), workspace.path);
    const unsaved = made.filter(({ file, at }) => !((saved.get(file)?.createdAt ?? -1) >= at));
    for (const { file, at, event } of unsaved.slice(-MAX_FILES_AT_ONCE)) {
      await this.save(task, workspace, file, at, belongsToTaskRun(task, event), saved.get(file));
    }

    if (commands) {
      const mentioned = new Set(made.map(({ file }) => file));
      const { files, since } = await this.madeByCommands(task, workspace.path);
      for (const file of files.filter((name) => !mentioned.has(name)).slice(-MAX_FILES_AT_ONCE)) {
        // A sub-agent may have made it, and then it is listed with that session.
        const latest = await this.host.artifacts.findLatestByPath(file);
        if (latest && latest.taskId !== taskId && latest.createdAt >= since) continue;
        await this.save(task, workspace, file, Date.now(), true, saved.get(file));
      }
    }
    return true;
  }

  /** What the commands of the last turn made, as its answer presents it. */
  private async madeByCommands(
    task: Task,
    root: string,
  ): Promise<{ files: string[]; since: number }> {
    const { id } = task;
    const since = this.host.getEvents(id, ["user_message"], 1).at(-1)?.timestamp ?? task.createdAt;
    const inTurn = (event: TaskEvent) => event.timestamp >= since;
    const ran = this.host
      .getEvents(id, ["tool_call"], 500)
      .some((event) => inTurn(event) && COMMAND_TOOLS.has(String(event.payload?.tool)));
    if (!ran) return { files: [], since };
    const answer = this.host
      .getEvents(id, ["assistant_message"], 20)
      .filter((event) => inTurn(event) && event.payload?.internal !== true)
      .at(-1)?.payload?.message;
    const answers = [answer, task.resultSummary].filter((part) => typeof part === "string");
    const said = answers.join("\n");
    if (!mayNameResult(said)) return { files: [], since };

    const files: string[] = [];
    for (const file of resultsNamedInAnswer(said, await findChangedFiles(root, since), root)) {
      const { birthtimeMs, mtimeMs } = await fs.promises.stat(file);
      // Not a file from before the turn that a command changed. Some disks keep no such time.
      if (modifiedSince(birthtimeMs > 0 ? birthtimeMs : mtimeMs, since)) files.push(file);
    }
    return { files, since };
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
