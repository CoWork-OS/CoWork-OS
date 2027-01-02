import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { FileSnapshot, RevisionSnapshotStore } from "../annotations/revision-snapshots";
import {
  canonicalizeAccessPath,
  isAccessPathWithin,
  isProtectedFilesystemPath,
  isProtectedWorkspacePath,
} from "../security/access-profile-paths";
import { isScratchOutputPath } from "../../shared/scratch-paths";
import {
  FIRST_TURN_KEY,
  MAX_REVIEW_TEXT_BYTES,
  type TurnChangeSet,
  type TurnChangesUndoResult,
  type TurnFileChange,
  type TurnFileDiff,
  type TurnFileRevertResult,
} from "../../shared/turn-changes";
import { revertHunk } from "../../shared/line-diff";
import { countLineChanges } from "../../shared/line-change-stats";

export { countLineChanges };

/**
 * A per-task record of what CoWork's file tools changed: each file's state before and after
 * every write, rename, copy and delete, with the bytes kept in the revision snapshot store.
 * Turns are cut at the task's user messages, so a turn's changes can be listed and put back.
 *
 * Stored as one JSON line per change in `<root>/<taskId>.jsonl`. What the person's own agent
 * programs change comes from AgentFileChanges, also files that Claude Code deletes with `rm`. What
 * else commands change and files written by other tools are not recorded, so they are never undone.
 */

/**
 * A file's state: absent, or present with a hash (and kept bytes when small enough), and its
 * permission bits when known.
 */
export type FileState = { exists: false } | ({ exists: true; mode?: number } & FileSnapshot);

/** A file that was changed before it could be looked at: nobody knows how it was. */
export const UNKNOWN_STATE: FileState = { exists: true, sha256: "", size: 0, kept: false };

const SECRET_FILE_NAME_RE =
  /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.pgpass|credentials(?:\.json)?|id_(?:rsa|dsa|ecdsa|ed25519))$|\.(?:pem|key|p12|pfx|keystore|jks)$/i;

/** Files whose contents may be secrets: hashed so a change is seen, never copied. */
export function isSecretLikePath(filePath: string): boolean {
  return SECRET_FILE_NAME_RE.test(path.basename(filePath));
}

interface ChangeLine {
  kind: "change";
  at: number;
  path: string;
  before: FileState;
  after: FileState;
  /** Set when a command did it, not a file tool. */
  by?: "command";
}

interface UndoLine {
  kind: "undo";
  at: number;
  turnKey: string;
  paths: string[];
}

/** The agent has been told about this undo. */
interface NotedLine {
  kind: "noted";
  at: number;
  turnKey: string;
}

/**
 * The person put back one file of a turn, or one change in it: from now on that file's state
 * after the turn is `after`. `noteKey` tracks telling the agent.
 */
interface ReviseLine {
  kind: "revise";
  at: number;
  turnKey: string;
  path: string;
  after: FileState;
  how: "file" | "hunk";
  noteKey: string;
}

type JournalLine = ChangeLine | UndoLine | NotedLine | ReviseLine;

export interface TurnStart {
  /** The id of the user message that opened the turn. */
  key: string;
  at: number;
}

export interface TurnChangeJournalDeps {
  root: string;
  snapshots: RevisionSnapshotStore;
  /** Move a file to the Trash; used to put back a file the turn created. */
  trash: (filePath: string) => Promise<void>;
  now?: () => number;
  log?: (message: string, error?: unknown) => void;
}

const TASK_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
/** Line counts are computed for text files up to this size. */
const MAX_LINE_STATS_BYTES = 2 * 1024 * 1024;

function sameState(a: FileState, b: FileState): boolean {
  if (!a.exists || !b.exists) return a.exists === b.exists;
  return a.sha256 === b.sha256;
}

const exists = (filePath: string): Promise<boolean> =>
  fs.lstat(filePath).then(
    () => true,
    () => false,
  );

function isText(bytes: Buffer): boolean {
  return !bytes.subarray(0, 8192).includes(0);
}

interface FileStatesEntry {
  before: FileState;
  after: FileState;
  /** Only commands changed it. */
  byCommand: boolean;
}
type FileStates = Map<string, FileStatesEntry>;

function addChange(states: FileStates, line: ChangeLine): void {
  const existing = states.get(line.path);
  const byCommand = line.by === "command";
  if (existing) {
    existing.after = line.after;
    existing.byCommand &&= byCommand;
  } else states.set(line.path, { before: line.before, after: line.after, byCommand });
}

/** Finds the turn a moment belongs to. */
function turnFinder(turnStarts: readonly TurnStart[]): (at: number) => string {
  const starts = [...turnStarts].sort((a, b) => a.at - b.at);
  return (at) => {
    let key = FIRST_TURN_KEY;
    for (const start of starts) {
      if (start.at <= at) key = start.key;
      else break;
    }
    return key;
  };
}

export class TurnChangeJournal {
  private readonly now: () => number;
  /** Writes per task, in order. */
  private readonly queues = new Map<string, Promise<void>>();
  private readonly undoing = new Set<string>();

  constructor(private readonly deps: TurnChangeJournalDeps) {
    this.now = deps.now ?? Date.now;
  }

  private file(taskId: string): string {
    if (!TASK_ID_PATTERN.test(taskId)) throw new Error("Invalid task id");
    return path.join(this.deps.root, `${taskId}.jsonl`);
  }

  private append(taskId: string, line: JournalLine): Promise<void> {
    const previous = this.queues.get(taskId) ?? Promise.resolve();
    const next = previous
      .catch(() => {})
      .then(async () => {
        await fs.mkdir(this.deps.root, { recursive: true, mode: 0o700 });
        await fs.appendFile(this.file(taskId), `${JSON.stringify(line)}\n`, { mode: 0o600 });
      });
    this.queues.set(taskId, next);
    return next;
  }

  private async read(taskId: string): Promise<JournalLine[]> {
    await (this.queues.get(taskId) ?? Promise.resolve()).catch(() => {});
    let text: string;
    try {
      text = await fs.readFile(this.file(taskId), "utf8");
    } catch {
      return [];
    }
    const lines: JournalLine[] = [];
    for (const raw of text.split("\n")) {
      if (!raw.trim()) continue;
      try {
        lines.push(JSON.parse(raw) as JournalLine);
      } catch {
        // A line cut short by a crash; the rest still counts.
      }
    }
    return lines;
  }

  /** The state of a file now, keeping its bytes when small enough and not secret-like. */
  async captureState(filePath: string): Promise<FileState> {
    const snapshot = await this.deps.snapshots.capture(filePath, {
      keep: !isSecretLikePath(filePath),
    });
    if (!snapshot) return { exists: false };
    const mode = (await fs.stat(filePath).catch(() => undefined))?.mode;
    return { exists: true, ...snapshot, ...(mode !== undefined ? { mode: mode & 0o7777 } : {}) };
  }

  async stateOfBytes(bytes: Buffer | null, filePath: string): Promise<FileState> {
    return bytes
      ? {
          exists: true,
          ...(await this.deps.snapshots.captureBytes(bytes, { keep: !isSecretLikePath(filePath) })),
        }
      : { exists: false };
  }

  /** Whether `filePath`, resolved through symlinks, may be written by undo. */
  private undoTarget(
    filePath: string,
    workspaceRoot: string,
  ): "ok" | "outside_workspace" | "protected" {
    const canonical = canonicalizeAccessPath(filePath);
    if (!isAccessPathWithin(workspaceRoot, canonical)) return "outside_workspace";
    if (
      isProtectedFilesystemPath(canonical) ||
      isProtectedWorkspacePath(workspaceRoot, canonical)
    ) {
      return "protected";
    }
    return "ok";
  }

  /** Record one change, made at `at`. Nothing is recorded when the file did not change. */
  async record(
    taskId: string,
    filePath: string,
    before: FileState,
    after: FileState,
    at = this.now(),
    by?: "command",
  ): Promise<void> {
    if (sameState(before, after)) return;
    await this.append(taskId, {
      kind: "change",
      at,
      path: path.resolve(filePath),
      before,
      after,
      ...(by ? { by } : {}),
    });
  }

  /** The journal's clock, for callers that record a change later than they made it. */
  timestamp(): number {
    return this.now();
  }

  /** A turn's net change per file: its state before the turn's first change and after its last. */
  private async turnChanges(
    lines: JournalLine[],
    turnStarts: readonly TurnStart[],
  ): Promise<Map<string, FileStates>> {
    const turnOf = turnFinder(turnStarts);
    const turns = new Map<string, FileStates>();
    for (const line of lines) {
      if (line.kind === "revise") {
        // Part of the turn put back: the file's state after the turn is now this.
        const entry = turns.get(line.turnKey)?.get(line.path);
        if (entry) entry.after = line.after;
        continue;
      }
      if (line.kind !== "change") continue;
      const key = turnOf(line.at);
      const files: FileStates = turns.get(key) ?? new Map();
      addChange(files, line);
      turns.set(key, files);
    }
    return turns;
  }

  private async matchesNow(filePath: string, expected: FileState): Promise<boolean> {
    let stat;
    try {
      stat = await fs.stat(filePath);
    } catch {
      return !expected.exists;
    }
    if (!expected.exists || !stat.isFile() || stat.size !== expected.size) return false;
    const current = await this.deps.snapshots.capture(filePath);
    return current?.sha256 === expected.sha256;
  }

  private async lineStats(
    before: FileState,
    after: FileState,
  ): Promise<{ added: number; removed: number } | undefined> {
    const read = async (state: FileState) => {
      if (!state.exists) return Buffer.alloc(0);
      if (!state.kept || state.size > MAX_LINE_STATS_BYTES) return null;
      return this.deps.snapshots.read(state.sha256);
    };
    const [a, b] = await Promise.all([read(before), read(after)]);
    if (!a || !b || !isText(a) || !isText(b)) return undefined;
    return countLineChanges(a.toString("utf8"), b.toString("utf8"));
  }

  private async describe(
    turnKey: string,
    files: FileStates,
    workspaceRoot: string | undefined,
    undoneAt: number | undefined,
  ): Promise<TurnChangeSet | null> {
    const changes: TurnFileChange[] = [];
    for (const [filePath, { before, after, byCommand }] of files) {
      if (sameState(before, after)) continue;
      // Such as a build folder that was cleared and built again later. The file is back, and must
      // not stand in the way of undoing the rest.
      if (byCommand && !after.exists && !undoneAt && (await exists(filePath))) continue;
      const inside = !!workspaceRoot && isAccessPathWithin(workspaceRoot, filePath);
      const displayPath = inside
        ? path
            .relative(canonicalizeAccessPath(workspaceRoot!), canonicalizeAccessPath(filePath))
            .split(path.sep)
            .join("/")
        : filePath;
      if (isScratchOutputPath(displayPath)) continue;
      const change: TurnFileChange = {
        path: filePath,
        displayPath,
        kind: !before.exists ? "created" : !after.exists ? "deleted" : "modified",
        ...(await this.lineStats(before, after)),
      };
      const target = inside ? this.undoTarget(filePath, workspaceRoot!) : "outside_workspace";
      if (target !== "ok") change.blocked = target;
      else if (before.exists && (!before.kept || !(await this.deps.snapshots.has(before.sha256)))) {
        change.blocked = !before.sha256
          ? "no_copy"
          : isSecretLikePath(filePath)
            ? "secret"
            : "not_kept";
      } else if (!(await this.matchesNow(filePath, after))) {
        change.blocked = "changed_since";
      }
      changes.push(change);
    }
    if (changes.length === 0) return null;
    changes.sort((a, b) => a.displayPath.localeCompare(b.displayPath));
    return {
      turnKey,
      files: changes,
      ...(undoneAt ? { undoneAt } : {}),
      canUndo: !undoneAt && changes.every((change) => !change.blocked),
    };
  }

  /** Every turn with file changes, in turn order. */
  async list(
    taskId: string,
    turnStarts: readonly TurnStart[],
    workspaceRoot: string | undefined,
  ): Promise<TurnChangeSet[]> {
    const lines = await this.read(taskId);
    const turns = await this.turnChanges(lines, turnStarts);
    const undone = new Map<string, number>();
    for (const line of lines) if (line.kind === "undo") undone.set(line.turnKey, line.at);
    const order = [
      FIRST_TURN_KEY,
      ...[...turnStarts].sort((a, b) => a.at - b.at).map((s) => s.key),
    ];
    const result: TurnChangeSet[] = [];
    for (const key of order) {
      const files = turns.get(key);
      if (!files) continue;
      const set = await this.describe(key, files, workspaceRoot, undone.get(key));
      if (set) result.push(set);
    }
    return result;
  }

  /**
   * Put a turn's files back as they were before the turn: restore changed and deleted files,
   * move files it created to the Trash. Only when every file can be put back.
   */
  async undo(
    taskId: string,
    turnKey: string,
    turnStarts: readonly TurnStart[],
    workspaceRoot: string | undefined,
  ): Promise<TurnChangesUndoResult> {
    const lockKey = `${taskId}\u0000${turnKey}`;
    if (this.undoing.has(lockKey)) {
      return { ok: false, restored: [], error: "These changes are already being undone." };
    }
    this.undoing.add(lockKey);
    try {
      const lines = await this.read(taskId);
      const files = (await this.turnChanges(lines, turnStarts)).get(turnKey);
      const undoneAt = lines.find(
        (line): line is UndoLine => line.kind === "undo" && line.turnKey === turnKey,
      )?.at;
      const set = files ? await this.describe(turnKey, files, workspaceRoot, undoneAt) : null;
      if (!set || !files) {
        return { ok: false, restored: [], error: "This turn has no file changes to undo." };
      }
      if (!set.canUndo) {
        return {
          ok: false,
          restored: [],
          error: set.undoneAt
            ? "These changes were already undone."
            : "Some of these files can't be put back.",
          changeSet: set,
        };
      }
      const { restored, error } = await this.putBack(set, files, workspaceRoot!);
      if (error) {
        // Record only the files put back, each as put back on its own, so the turn is not marked
        // undone: the rest can still be undone once the file that stopped it is sorted out.
        for (const restoredPath of restored) {
          const at = this.now();
          await this.append(taskId, {
            kind: "revise",
            at,
            turnKey,
            path: restoredPath,
            after: files.get(restoredPath)!.before,
            how: "file",
            noteKey: `revise:${turnKey}:${at}:${restoredPath}`,
          });
        }
        const sets = restored.length > 0 ? await this.list(taskId, turnStarts, workspaceRoot) : [];
        return {
          ok: false,
          restored,
          error: `Stopped after ${restored.length} of ${set.files.length} files: ${error}`,
          ...(restored.length > 0
            ? { changeSet: sets.find((s) => s.turnKey === turnKey) }
            : { changeSet: set }),
        };
      }
      await this.append(taskId, { kind: "undo", at: this.now(), turnKey, paths: restored });
      const after = await this.list(taskId, turnStarts, workspaceRoot);
      return { ok: true, restored, changeSet: after.find((s) => s.turnKey === turnKey) };
    } finally {
      this.undoing.delete(lockKey);
    }
  }

  /** Writes each file's earlier version, stopping at the first that can't be written. */
  private async putBack(
    set: TurnChangeSet,
    files: FileStates,
    workspaceRoot: string,
  ): Promise<{ restored: string[]; error?: string }> {
    const restored: string[] = [];
    try {
      for (const change of set.files) {
        const { before, after } = files.get(change.path)!;
        // Check again right before writing: a folder may have become a symlink, or the file
        // may have changed, since the list was made.
        const canonical = canonicalizeAccessPath(change.path);
        if (
          this.undoTarget(change.path, workspaceRoot) !== "ok" ||
          !(await this.matchesNow(canonical, after))
        ) {
          throw new Error(`${change.displayPath} changed while undoing`);
        }
        if (before.exists) {
          await fs.mkdir(path.dirname(canonical), { recursive: true });
          await this.deps.snapshots.restore(before.sha256, canonical);
          if (before.mode !== undefined) await fs.chmod(canonical, before.mode);
        } else {
          await this.deps.trash(canonical);
        }
        restored.push(change.path);
      }
    } catch (error) {
      this.deps.log?.("Undoing a turn's file changes stopped part way", error);
      return { restored, error: error instanceof Error ? error.message : String(error) };
    }
    return { restored };
  }

  /**
   * What changed since a moment, over every turn that followed: per file the state before the
   * first change and after the last. Turns already undone don't count.
   */
  private changesSince(
    lines: JournalLine[],
    since: number,
    turnStarts: readonly TurnStart[],
  ): { files: FileStates; turns: Map<string, FileStates> } {
    const turnOf = turnFinder(turnStarts);
    const undone = new Set(
      lines.filter((line): line is UndoLine => line.kind === "undo").map((line) => line.turnKey),
    );
    const files: FileStates = new Map();
    const turns = new Map<string, FileStates>();
    for (const line of lines) {
      if (line.kind === "revise") {
        const own = turns.get(line.turnKey)?.get(line.path);
        if (!own) continue;
        own.after = line.after;
        files.get(line.path)!.after = line.after;
        continue;
      }
      if (line.kind !== "change" || line.at < since) continue;
      const key = turnOf(line.at);
      if (undone.has(key)) continue;
      const own: FileStates = turns.get(key) ?? new Map();
      turns.set(key, own);
      addChange(own, line);
      addChange(files, line);
    }
    return { files, turns };
  }

  /** The files changed since a moment, as one change each, or null when there are none. */
  async listSince(
    taskId: string,
    since: number,
    turnStarts: readonly TurnStart[],
    workspaceRoot: string | undefined,
  ): Promise<TurnChangeSet | null> {
    const { files } = this.changesSince(await this.read(taskId), since, turnStarts);
    return this.describe(FIRST_TURN_KEY, files, workspaceRoot, undefined);
  }

  /** Put every file changed since a moment back as it was then. Only when all of them can be. */
  async undoSince(
    taskId: string,
    since: number,
    turnStarts: readonly TurnStart[],
    workspaceRoot: string | undefined,
  ): Promise<TurnChangesUndoResult> {
    const lockKey = `${taskId}\u0000since`;
    if (this.undoing.has(lockKey)) {
      return { ok: false, restored: [], error: "These changes are already being undone." };
    }
    this.undoing.add(lockKey);
    try {
      const { files, turns } = this.changesSince(await this.read(taskId), since, turnStarts);
      const set = await this.describe(FIRST_TURN_KEY, files, workspaceRoot, undefined);
      if (!set) return { ok: true, restored: [] };
      if (!set.canUndo) {
        return { ok: false, restored: [], error: "Some of these files can't be put back." };
      }
      const { restored, error } = await this.putBack(set, files, workspaceRoot!);
      const done = new Set(restored);
      // The newest turn first, so each line describes the file as the one after it left it.
      for (const [turnKey, own] of [...turns].reverse()) {
        const paths = [...own.keys()].filter((filePath) => done.has(filePath));
        if (paths.length === 0) continue;
        if (!error) {
          await this.append(taskId, { kind: "undo", at: this.now(), turnKey, paths });
          continue;
        }
        for (const filePath of paths) {
          const at = this.now();
          await this.append(taskId, {
            kind: "revise",
            at,
            turnKey,
            path: filePath,
            after: own.get(filePath)!.before,
            how: "file",
            noteKey: `revise:${turnKey}:${at}:${filePath}`,
          });
        }
      }
      return error
        ? {
            ok: false,
            restored,
            error: `Stopped after ${restored.length} of ${set.files.length} files: ${error}`,
          }
        : { ok: true, restored };
    } finally {
      this.undoing.delete(lockKey);
    }
  }

  /**
   * Undos the agent has not been told about yet: whole turns, files and single changes put back
   * (`partial` when only some of a file's changes were).
   */
  async untoldUndos(
    taskId: string,
  ): Promise<Array<{ turnKey: string; paths: string[]; partial?: boolean }>> {
    const lines = await this.read(taskId);
    const told = new Set(
      lines.filter((line): line is NotedLine => line.kind === "noted").map((line) => line.turnKey),
    );
    const out: Array<{ turnKey: string; paths: string[]; partial?: boolean }> = [];
    for (const line of lines) {
      if (line.kind === "undo" && !told.has(line.turnKey))
        out.push({ turnKey: line.turnKey, paths: line.paths });
      else if (line.kind === "revise" && !told.has(line.noteKey))
        out.push({
          turnKey: line.noteKey,
          paths: [line.path],
          ...(line.how === "hunk" ? { partial: true } : {}),
        });
    }
    return out;
  }

  /** The turn's change for one file, with why it can't be put back, or null. */
  private async turnFile(
    taskId: string,
    turnKey: string,
    filePath: string,
    turnStarts: readonly TurnStart[],
    workspaceRoot: string | undefined,
  ): Promise<{
    lines: JournalLine[];
    set: TurnChangeSet;
    change: TurnFileChange;
    before: FileState;
    after: FileState;
  } | null> {
    const lines = await this.read(taskId);
    if (lines.some((line) => line.kind === "undo" && line.turnKey === turnKey)) return null;
    const files = (await this.turnChanges(lines, turnStarts)).get(turnKey);
    if (!files) return null;
    const set = await this.describe(turnKey, files, workspaceRoot, undefined);
    const change = set?.files.find((file) => file.path === filePath);
    const states = files.get(filePath);
    if (!set || !change || !states) return null;
    return { lines, set, change, ...states };
  }

  private async readText(state: FileState): Promise<string | "binary" | "too_large" | "not_kept"> {
    if (!state.exists) return "";
    if (state.size > MAX_REVIEW_TEXT_BYTES) return "too_large";
    if (!state.kept) return "not_kept";
    const bytes = await this.deps.snapshots.read(state.sha256);
    if (!bytes) return "not_kept";
    if (!isText(bytes)) return "binary";
    return bytes.toString("utf8");
  }

  /** One file's versions before and after a turn, to review it. */
  async fileDiff(
    taskId: string,
    turnKey: string,
    filePath: string,
    turnStarts: readonly TurnStart[],
    workspaceRoot: string | undefined,
  ): Promise<TurnFileDiff | null> {
    const found = await this.turnFile(taskId, turnKey, filePath, turnStarts, workspaceRoot);
    if (!found) return null;
    const { change } = found;
    const base: TurnFileDiff = {
      path: change.path,
      displayPath: change.displayPath,
      kind: change.kind,
      ...(change.blocked ? { blocked: change.blocked } : {}),
    };
    const [before, after] = await Promise.all([
      this.readText(found.before),
      this.readText(found.after),
    ]);
    const notText = [before, after].find(
      (value): value is "binary" | "too_large" | "not_kept" =>
        value === "binary" || value === "too_large" || value === "not_kept",
    );
    if (notText) return { ...base, notText };
    return { ...base, before: before as string, after: after as string };
  }

  /**
   * Put back one file of a turn as it was before the turn, or just one change in it
   * (`hunk`, matched by index and content key). Only when the file is still as the turn left it.
   */
  async revertFile(
    taskId: string,
    turnKey: string,
    filePath: string,
    turnStarts: readonly TurnStart[],
    workspaceRoot: string | undefined,
    hunk?: { index: number; key: string },
  ): Promise<TurnFileRevertResult> {
    const lockKey = `${taskId}${String.fromCharCode(0)}${turnKey}`;
    if (this.undoing.has(lockKey)) {
      return { ok: false, error: "These changes are already being put back." };
    }
    this.undoing.add(lockKey);
    try {
      const found = await this.turnFile(taskId, turnKey, filePath, turnStarts, workspaceRoot);
      if (!found)
        return { ok: false, error: "This file has no changes from that turn to put back." };
      const { change, before, after } = found;
      if (change.blocked) {
        return { ok: false, error: `${change.displayPath} can't be put back.` };
      }
      const canonical = canonicalizeAccessPath(change.path);
      // Check again right before writing.
      if (
        this.undoTarget(change.path, workspaceRoot!) !== "ok" ||
        !(await this.matchesNow(canonical, after))
      ) {
        return { ok: false, error: `${change.displayPath} changed since; nothing was put back.` };
      }
      let nextState: FileState;
      if (!hunk) {
        if (before.exists) {
          await fs.mkdir(path.dirname(canonical), { recursive: true });
          await this.deps.snapshots.restore(before.sha256, canonical);
          if (before.mode !== undefined) await fs.chmod(canonical, before.mode);
        } else {
          await this.deps.trash(canonical);
        }
        nextState = before;
      } else {
        const beforeText = await this.readText(before);
        const afterText = await this.readText(after);
        if (typeof beforeText !== "string" || typeof afterText !== "string") {
          return { ok: false, error: `${change.displayPath} can't be put back change by change.` };
        }
        const next = revertHunk(beforeText, afterText, hunk.index, hunk.key);
        if (next === null) {
          return { ok: false, error: "That change isn't there any more. Reload and try again." };
        }
        // Write next to the file, then move it into place. The folder is checked again just
        // before, and the temporary name can't be guessed ahead.
        const folder = path.dirname(canonical);
        if (
          (await fs.realpath(folder)) !== folder ||
          this.undoTarget(change.path, workspaceRoot!) !== "ok"
        ) {
          return { ok: false, error: `${change.displayPath} moved; nothing was put back.` };
        }
        const temp = path.join(
          folder,
          `.${path.basename(canonical)}.cowork-revert-${randomBytes(8).toString("hex")}`,
        );
        const mode = after.exists ? after.mode : undefined;
        await fs.writeFile(temp, next, { mode: mode ?? 0o644, flag: "wx" });
        try {
          if (!(await this.matchesNow(canonical, after))) {
            throw new Error(`${change.displayPath} changed while putting it back`);
          }
          await fs.rename(temp, canonical);
        } catch (error) {
          await fs.rm(temp, { force: true });
          throw error;
        }
        nextState = await this.captureState(canonical);
      }
      await this.append(taskId, {
        kind: "revise",
        at: this.now(),
        turnKey,
        path: change.path,
        after: nextState,
        how: hunk ? "hunk" : "file",
        noteKey: `revise:${turnKey}:${this.now()}:${change.path}`,
      });
      const sets = await this.list(taskId, turnStarts, workspaceRoot);
      return { ok: true, changeSet: sets.find((set) => set.turnKey === turnKey) };
    } catch (error) {
      this.deps.log?.("Putting back part of a turn's changes failed", error);
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      this.undoing.delete(lockKey);
    }
  }

  /** Mark undos as told, once the message carrying the note was accepted. */
  async markUndosTold(taskId: string, turnKeys: readonly string[]): Promise<void> {
    for (const turnKey of new Set(turnKeys)) {
      await this.append(taskId, { kind: "noted", at: this.now(), turnKey });
    }
  }

  /** Remove a task's record (its kept bytes expire on their own). */
  async forget(taskId: string): Promise<void> {
    await fs.rm(this.file(taskId), { force: true });
  }
}

let activeJournal: TurnChangeJournal | null = null;

/** Set by the daemon at start; file tools record through it when it is set. */
export function setActiveTurnChangeJournal(journal: TurnChangeJournal | null): void {
  activeJournal = journal;
}

export function getActiveTurnChangeJournal(): TurnChangeJournal | null {
  return activeJournal;
}

/**
 * Capture the given files before a tool changes them; call `commit` after the change (also when
 * it failed part way) to record what changed. Never throws: recording is best effort and must
 * not fail the tool.
 */
export async function watchFileChanges(
  taskId: string | undefined,
  filePaths: readonly string[],
  /**
   * A file's real earlier bytes (null: it did not exist) when what is on disk is the task's
   * own scaffolding, such as a bootstrap stub: the change is recorded against these instead.
   */
  knownBefore?: ReadonlyMap<string, Buffer | null>,
): Promise<{ commit: () => Promise<void> }> {
  const journal = activeJournal;
  if (!journal || !taskId || !TASK_ID_PATTERN.test(taskId)) return { commit: async () => {} };
  const unique = [...new Set(filePaths.map((p) => path.resolve(p)))];
  const known = new Map([...(knownBefore ?? new Map())].map(([p, b]) => [path.resolve(p), b]));
  const before = new Map<string, FileState>();
  for (const filePath of unique) {
    try {
      before.set(
        filePath,
        known.has(filePath)
          ? await journal.stateOfBytes(known.get(filePath) ?? null, filePath)
          : await journal.captureState(filePath),
      );
    } catch {
      // Not recorded, so this file is never undone.
    }
  }
  return {
    commit: async () => {
      for (const [filePath, state] of before) {
        try {
          await journal.record(taskId, filePath, state, await journal.captureState(filePath));
        } catch {
          // Best effort.
        }
      }
    },
  };
}

/** Record a change whose bytes the caller already holds. Never throws. */
export async function recordFileBytesChange(
  taskId: string | undefined,
  filePath: string,
  before: Buffer | null,
  after: Buffer | null,
): Promise<void> {
  const journal = activeJournal;
  if (!journal || !taskId || !TASK_ID_PATTERN.test(taskId)) return;
  const at = journal.timestamp();
  try {
    await journal.record(
      taskId,
      filePath,
      await journal.stateOfBytes(before, filePath),
      await journal.stateOfBytes(after, filePath),
      at,
    );
  } catch {
    // Best effort.
  }
}
