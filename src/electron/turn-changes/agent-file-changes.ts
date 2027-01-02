/**
 * Records what a person's own agent program changes (Claude Code, Codex, OpenCode and others), so
 * that Undo works for its turns too. The program writes its files itself, so CoWork has to look at
 * a file before that. The one safe moment is while the program waits for CoWork's answer.
 *
 * Of what the program's commands do, only files that an `rm` names and that are gone when the turn
 * ends are known here. What else commands and helpers change is not undone.
 */
import * as fs from "node:fs/promises";
import { createLogger } from "../utils/logger";
import { modifiedSince } from "../utils/file-freshness";
import { filesNamedByDeletes, isKept } from "./files-named-by-deletes";
import {
  getActiveTurnChangeJournal,
  UNKNOWN_STATE,
  type FileState,
  type TurnChangeJournal,
} from "./turn-change-journal";

const log = createLogger("AgentFileChanges");

/** How a file was before an action. Undefined when it could not be read. */
type Before = Promise<FileState | undefined>;

export class AgentFileChanges {
  private readonly startedAt = Date.now();
  /** The files of each action that has not finished. */
  private readonly open = new Map<string, Map<string, Before>>();
  /** When each allowed action's files were looked at, so that the oldest look is known. */
  private readonly looked = new Map<string, number>();
  private looks = 0;
  /** How this turn last left a file. */
  private readonly left = new Map<string, FileState>();
  /** Files that an allowed command may delete, as they were before it, and when that was. */
  private readonly named = new Map<string, { before: FileState; at: number }>();
  private recording: Promise<void> = Promise.resolve();

  constructor(private readonly taskId: string) {}

  /** An action was allowed and the program waits for that answer. Files are full paths. */
  async allowed(action: string, files: readonly string[]): Promise<void> {
    const journal = getActiveTurnChangeJournal();
    if (!journal) return;
    const now = files.map((file) => [file, stateOf(journal, file)] as const);
    const own = this.filesOf(action);
    for (const [file, before] of now) own.set(file, before);
    this.looked.set(action, (this.looks += 1));
    for (const [file, before] of now) {
      // A command deleted it before this action makes it again: that comes first in the record.
      if ((await before)?.exists === false) this.recordDeleted(file, Promise.resolve(true));
    }
  }

  /**
   * A command was allowed and the program waits for that answer. Keeps a copy of the files it
   * names to `rm`. Never throws: without copies the command runs as it always did.
   */
  async allowedCommand(command: string, workspace: string): Promise<void> {
    const journal = getActiveTurnChangeJournal();
    if (!journal) return;
    // Until then it is not known which files the turn itself wrote.
    await this.recording;
    try {
      const files = [...(await filesNamedByDeletes(command, workspace))];
      await Promise.all(
        files.map(async ([file, stat]) => {
          const ofTurn =
            this.left.has(file) || [...this.open.values()].some((own) => own.has(file));
          // Without a copy it would only stand in the way of undoing the rest. When a command of
          // this turn made it, there is nothing to go back to.
          const counts = isKept(file, stat) && !modifiedSince(stat.birthtimeMs, this.startedAt);
          if (!ofTurn && !counts) return;
          const at = journal.timestamp();
          const before = await stateOf(journal, file);
          if (before?.exists && !this.named.has(file)) this.named.set(file, { before, at });
        }),
      );
    } catch (error) {
      log.warn("Could not keep copies of the files a command deletes:", error);
    }
  }

  /** An action was refused. What happens to its files from here on is not its doing. */
  refused(action: string): void {
    this.open.delete(action);
    this.looked.delete(action);
  }

  /** The program says which files it changes, without waiting. It may have done so already. */
  reported(action: string, files: readonly string[]): void {
    const journal = getActiveTurnChangeJournal();
    if (!journal) return;
    const own = this.filesOf(action);
    for (const file of files) {
      if (!own.has(file)) own.set(file, this.stateBeforeReport(journal, file));
    }
  }

  /** The action is over: what it did is recorded, for `files` only when its reports named more. */
  finished(action: string, worked: boolean, files?: readonly string[]): void {
    const own = this.open.get(action);
    this.open.delete(action);
    const looked = this.looked.get(action) ?? Infinity;
    this.looked.delete(action);
    if (!own) return;
    const named = [...own].filter(([file]) => !files || files.includes(file));
    this.record(
      new Map(named.map(([file, before]) => [file, this.olderLook(file, looked) ?? before])),
      worked,
    );
  }

  /** The turn is over. Records actions that never reported an end, as after Stop. */
  async settle(): Promise<void> {
    for (const action of this.open.keys()) this.finished(action, false);
    for (const file of this.named.keys()) this.recordDeleted(file, isGone(file));
    await this.recording;
  }

  /** Records that a command deleted a file, when it is gone. */
  private recordDeleted(file: string, gone: Promise<boolean>): void {
    const deleted = this.named.get(file);
    const journal = getActiveTurnChangeJournal();
    if (!deleted || !journal) return;
    this.named.delete(file);
    this.recording = this.recording.then(async () => {
      if (!(await gone)) return;
      await journal
        .record(this.taskId, file, deleted.before, { exists: false }, deleted.at, "command")
        .catch(() => {});
    });
  }

  /**
   * The file as an action saw it that was allowed earlier and has not finished. That one may have
   * written already, and the first line about a file has to say how the turn found it.
   */
  private olderLook(file: string, than: number): Before | undefined {
    const [oldest] = [...this.looked]
      .filter(([action, looked]) => looked < than && this.open.get(action)?.has(file))
      .sort(([, a], [, b]) => a - b);
    return oldest && this.open.get(oldest[0])?.get(file);
  }

  private filesOf(action: string): Map<string, Before> {
    const files = this.open.get(action) ?? new Map<string, Before>();
    this.open.set(action, files);
    return files;
  }

  /** One after the other, so that the last line about a file says how the turn left it. */
  private record(files: ReadonlyMap<string, Before>, worked: boolean): void {
    const journal = getActiveTurnChangeJournal();
    if (!journal) return;
    this.recording = this.recording.then(async () => {
      for (const [file, reading] of files) {
        const before = await reading;
        // Without its earlier state only the program's word says that the file changed.
        if (!before || (before === UNKNOWN_STATE && !worked)) continue;
        const after = await stateOf(journal, file);
        if (!after) continue;
        this.left.set(file, after);
        await journal.record(this.taskId, file, before, after).catch(() => {});
      }
    });
  }

  /**
   * The file as it is now, when that is how it was before this action: it isn't there, nobody
   * wrote it since the turn began, or it is as an earlier action of the turn left it.
   */
  private async stateBeforeReport(
    journal: TurnChangeJournal,
    file: string,
  ): Promise<FileState | undefined> {
    // Only what finished before this report. This action's own record waits for this answer.
    const earlier = this.recording;
    const state = await stateOf(journal, file);
    if (!state?.exists) return state;
    // Read after the content, so a write in between counts as one.
    const written = (await fs.stat(file).catch(() => undefined))?.mtimeMs;
    if (written !== undefined && !modifiedSince(written, this.startedAt)) return state;
    await earlier;
    const left = this.left.get(file);
    return left?.exists && left.sha256 === state.sha256 ? state : UNKNOWN_STATE;
  }
}

const stateOf = (journal: TurnChangeJournal, file: string): Before =>
  journal.captureState(file).catch(() => undefined);

const isGone = (file: string): Promise<boolean> =>
  fs.lstat(file).then(
    () => false,
    (error: NodeJS.ErrnoException) => error.code === "ENOENT" || error.code === "ENOTDIR",
  );
