/**
 * Records what a person's own agent program changes (Claude Code, Codex, OpenCode and others), so
 * that Undo works for its turns too. The program writes its files itself, so CoWork has to look at
 * a file before that. The one safe moment is while the program waits for CoWork's answer.
 *
 * What the program's commands and helpers change is not known here, so it is not undone.
 */
import * as fs from "node:fs/promises";
import { modifiedSince } from "../utils/file-freshness";
import {
  getActiveTurnChangeJournal,
  UNKNOWN_STATE,
  type FileState,
  type TurnChangeJournal,
} from "./turn-change-journal";

/** How a file was before an action. Undefined when it could not be read. */
type Before = Promise<FileState | undefined>;

export class AgentFileChanges {
  private readonly startedAt = Date.now();
  /** The files of each action that has not finished. */
  private readonly open = new Map<string, Map<string, Before>>();
  /** How this turn last left a file. */
  private readonly left = new Map<string, FileState>();
  private recording: Promise<void> = Promise.resolve();

  constructor(private readonly taskId: string) {}

  /** An action was allowed and the program waits for that answer. Files are full paths. */
  async allowed(action: string, files: readonly string[]): Promise<void> {
    const journal = getActiveTurnChangeJournal();
    if (!journal) return;
    const now = files.map((file) => [file, stateOf(journal, file)] as const);
    const own = this.filesOf(action);
    for (const [file, before] of now) own.set(file, before);
    await Promise.all(now.map(([, before]) => before));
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
    if (!own) return;
    this.record(files ? new Map([...own].filter(([file]) => files.includes(file))) : own, worked);
  }

  /** The turn is over. Records actions that never reported an end, as after Stop. */
  async settle(): Promise<void> {
    for (const files of this.open.values()) this.record(files, false);
    this.open.clear();
    await this.recording;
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
