import { normalizeWorkspacePathKey } from "../../utils/artifact-revisions";
import type { TaskEvent, TaskStatus } from "../../../shared/types";
import { getEffectiveTaskEventType } from "../../utils/task-event-compat";
import { dedupeOutputPaths, getUndoneFilePaths, isSameOutputPath } from "../../utils/task-outputs";
import { getSidePanelViewerKind } from "../../utils/open-file-in-panel";
import { isScratchOutputPath } from "../../../shared/scratch-paths";
import { committedOutputs } from "../../utils/commit-outputs";
import {
  ARTIFACT_REVIEW_LIMIT,
  isArtifactReview,
  type ArtifactReview,
} from "../../../shared/artifact-review";
import { FIRST_TURN_KEY } from "../../../shared/turn-changes";

export { isScratchOutputPath };

export type TurnOutputAction = "created" | "updated";

export interface TurnOutputFile {
  path: string;
  action: TurnOutputAction;
  review?: ArtifactReview;
}

/** Files one finished conversation turn wrote, shown as a single line at the end of the turn. */
export interface TurnOutputSummary {
  /** Stable for the turn: the id of the event that opened it. */
  key: string;
  /** The turn's key in the main process's change record (see `shared/turn-changes`). */
  changeKey: string;
  /** Empty for a turn that only deleted files. */
  files: TurnOutputFile[];
  /** How many commands the turn ran. Undo covers only files they deleted that it has a copy of. */
  commandCount: number;
  /** Event-stream index range [startIndex, endIndex] the turn covers. */
  startIndex: number;
  endIndex: number;
}

function normalizeOutputPath(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().replace(/\\/g, "/") : "";
}

/** Paths an event says the agent wrote, split into newly created and changed files. */
function getWrittenPaths(event: TaskEvent): { created: string[]; updated: string[] } {
  const effectiveType = getEffectiveTaskEventType(event);
  if (effectiveType === "worktree_committed")
    return { created: [], updated: committedOutputs(event) };
  if (effectiveType === "file_created") {
    if (event.payload?.type === "directory") return { created: [], updated: [] };
    const filePath = normalizeOutputPath(event.payload?.path);
    // write_file reports every write as file_created; `existed` marks an overwrite.
    return event.payload?.existed === true
      ? { created: [], updated: [filePath] }
      : { created: [filePath], updated: [] };
  }
  if (effectiveType === "artifact_created") {
    return { created: [normalizeOutputPath(event.payload?.path)], updated: [] };
  }
  if (effectiveType === "file_modified") {
    return {
      created: [],
      updated: [normalizeOutputPath(event.payload?.path || event.payload?.to)],
    };
  }
  return { created: [], updated: [] };
}

function summarizeTurn(
  events: TaskEvent[],
  startIndex: number,
  endIndex: number,
  removedFilesByTurn: Map<string, string[]>,
  restoredPaths: Map<string, Set<string>>,
  workspacePath?: string,
): TurnOutputSummary | null {
  const created: string[] = [];
  const updated: string[] = [];
  const reviews = new Map<string, ArtifactReview>();
  const latestWrites = new Map<string, TaskEvent>();
  const commands = new Set<string>();
  let deletes = false;
  for (let index = startIndex; index <= endIndex; index += 1) {
    const event = events[index];
    const written = getWrittenPaths(event);
    const type = getEffectiveTaskEventType(event);
    if (type === "command_output" && event.payload?.type === "start")
      commands.add(String(event.payload.commandId ?? event.id));
    if (type === "file_deleted" && !isScratchOutputPath(normalizeOutputPath(event.payload?.path)))
      deletes = true;
    // A report may be delivered after a newer write, move or deletion. A
    // matching basename or turn alone cannot identify the reviewed revision.
    const removed =
      type === "file_deleted"
        ? event.payload?.path
        : type === "file_modified" && event.payload?.to
          ? event.payload?.from
          : undefined;
    if (removed) {
      const key = normalizeWorkspacePathKey(workspacePath, normalizeOutputPath(removed));
      latestWrites.delete(key);
      reviews.delete(key);
    }
    for (const name of [...written.created, ...written.updated]) {
      const key = normalizeWorkspacePathKey(workspacePath, name);
      // A display artifact can mirror an earlier host write without its digest.
      if (
        (type === "artifact_created" || type === "worktree_committed") &&
        latestWrites.has(key) &&
        !event.payload?.sha256
      )
        continue;
      latestWrites.set(key, event);
      reviews.delete(key);
    }
    const reports = event.payload?.artifactReviews;
    if ((type === "task_completed" || type === "task_status") && Array.isArray(reports)) {
      for (const review of reports.slice(0, ARTIFACT_REVIEW_LIMIT)) {
        if (!isArtifactReview(review)) continue;
        const write = latestWrites.get(review.path)?.payload;
        if (!write) continue;
        const digest = write.projectWrite?.sha256 ?? write.sha256;
        const runId = write.projectWrite?.taskRunId ?? write.taskRunId;
        if (review.sha256 && digest && digest !== review.sha256) continue;
        if (runId && event.payload?.taskRunId && runId !== event.payload.taskRunId) continue;
        reviews.set(review.path, review);
      }
    }
    for (const path of written.created) {
      if (path && !isScratchOutputPath(path)) created.push(path);
    }
    for (const path of written.updated) {
      if (path && !isScratchOutputPath(path)) updated.push(path);
    }
  }
  // New files first, then edited ones: the line's counts, Review and Undo cover both. A file
  // the turn created and then edited stays new.
  // If the workspace is known, compare full workspace-relative identities. A matching
  // basename outside the folder does not make two paths refer to the same file.
  const unique = (paths: string[]) =>
    workspacePath
      ? [...new Set(paths.map((path) => normalizeWorkspacePathKey(workspacePath, path)))]
      : dedupeOutputPaths(paths);
  const createdPaths = unique(created);
  const createdSet = new Set(createdPaths);
  const opener = events[startIndex];
  const openedByUserMessage = !!opener && getEffectiveTaskEventType(opener) === "user_message";
  const changeKey = openedByUserMessage && opener.id ? opener.id : FIRST_TURN_KEY;
  // Files Review put back one at a time (Remove file / Revert file) are no longer this turn's.
  const removed = removedFilesByTurn.get(changeKey) || [];
  const files: TurnOutputFile[] = [
    ...createdPaths.map((path): TurnOutputFile => ({ path, action: "created" })),
    ...unique(updated)
      .filter((path) => !createdSet.has(path))
      .map((path): TurnOutputFile => ({ path, action: "updated" })),
  ].filter(
    (file) =>
      !removed.some((path) =>
        workspacePath
          ? file.path === normalizeWorkspacePathKey(workspacePath, path)
          : isSameOutputPath(file.path, path),
      ),
  );
  // A command may have deleted files that Undo has a copy of; the line shows only when it has.
  if (files.length === 0 && !deletes && commands.size === 0) return null;
  if (reviews.size) {
    for (const file of files) {
      const key = normalizeWorkspacePathKey(workspacePath, file.path);
      const review = reviews.get(key);
      if (review && !restoredPaths.get(changeKey)?.has(key)) file.review = review;
    }
  }
  return {
    key: opener?.id || `index:${startIndex}`,
    changeKey,
    files,
    commandCount: commands.size,
    startIndex,
    endIndex,
  };
}

/**
 * One output summary per finished turn (a user message opens a turn; the task prompt opens
 * the first). The turn still running has none, so the line never jumps while work continues.
 */
export function collectTurnOutputSummaries(
  events: TaskEvent[],
  options: { isTaskWorking: boolean; workspacePath?: string },
): TurnOutputSummary[] {
  if (!Array.isArray(events) || events.length === 0) return [];
  const turnStarts: number[] = [0];
  events.forEach((event, index) => {
    if (index > 0 && getEffectiveTaskEventType(event) === "user_message") turnStarts.push(index);
  });
  // Per-file reverts only: a whole-turn undo keeps its files and shows "Undone" instead.
  const removedFilesByTurn = new Map<string, string[]>();
  const restoredPaths = new Map<string, Set<string>>();
  for (const event of events) {
    // Even a single hunk changes the revision, including when a whole undo
    // succeeded for only some files or arrived in a later conversation turn.
    if (getEffectiveTaskEventType(event) !== "turn_changes_undone") continue;
    const { turnKey, files } = event.payload ?? {};
    if (typeof turnKey === "string" && Array.isArray(files)) {
      const paths = restoredPaths.get(turnKey) ?? new Set<string>();
      for (const file of files) {
        if (typeof file === "string")
          paths.add(normalizeWorkspacePathKey(options.workspacePath, file));
      }
      restoredPaths.set(turnKey, paths);
    }
    const undone = getUndoneFilePaths(event);
    if (!undone || event.payload?.part !== "file") continue;
    removedFilesByTurn.set(undone.turnKey, [
      ...(removedFilesByTurn.get(undone.turnKey) || []),
      ...undone.paths,
    ]);
  }
  const summaries: TurnOutputSummary[] = [];
  turnStarts.forEach((startIndex, turnIndex) => {
    const isLastTurn = turnIndex === turnStarts.length - 1;
    if (isLastTurn && options.isTaskWorking) return;
    const endIndex = isLastTurn ? events.length - 1 : turnStarts[turnIndex + 1] - 1;
    const summary = summarizeTurn(
      events,
      startIndex,
      endIndex,
      removedFilesByTurn,
      restoredPaths,
      options.workspacePath,
    );
    if (summary) summaries.push(summary);
  });
  return summaries;
}

/** Fold the session list only if the final answer already lists exactly these files.
 * Earlier turns, removals and delivery summaries may contain additional outputs. */
export function repeatsFinalTurnFiles(
  events: TaskEvent[],
  files: readonly { path: string; action: string }[],
  workspacePath?: string,
): boolean {
  if (!workspacePath || !files.length || files.some((file) => file.action === "deleted"))
    return false;
  const last = collectTurnOutputSummaries(events, { isTaskWorking: false, workspacePath }).at(-1);
  if (!last || last.endIndex !== events.length - 1 || files.length !== last.files.length)
    return false;
  const finalPaths = new Set(last.files.map((file) => file.path));
  return files.every((file) =>
    finalPaths.delete(normalizeWorkspacePathKey(workspacePath, file.path)),
  );
}

/** Every non-scratch file the task created or changed, in first-write order. */
export function collectWrittenFilePaths(events: TaskEvent[], workspacePath?: string): string[] {
  const paths = new Set<string>();
  for (const event of events) {
    const written = getWrittenPaths(event);
    for (const path of [...written.created, ...written.updated]) {
      if (path && !isScratchOutputPath(path))
        paths.add(normalizeWorkspacePathKey(workspacePath, path));
    }
  }
  return [...paths];
}

/**
 * The file to open in the side panel when a turn finishes: the turn's one newly created
 * document, sheet, deck or page. Edits, or several such files, are ambiguous and open nothing.
 */
export function pickTurnOutputToAutoOpen(summary: TurnOutputSummary): string | null {
  const candidates = summary.files.filter(
    (file) => file.action === "created" && getSidePanelViewerKind(file.path) !== null,
  );
  return candidates.length === 1 ? candidates[0].path : null;
}

/** Task states in which the turn has not ended: still running, or waiting on the user. */
const TURN_UNFINISHED_STATUSES = new Set<TaskStatus>([
  "planning",
  "executing",
  "paused",
  "blocked",
  "interrupted",
]);

/**
 * Whether the task's turn has ended, so its output may open. A task paused for an approval
 * or an answer stops working without finishing, and the task's status can trail the event
 * that stopped the work, so the status decides.
 */
export function isTurnSettledForAutoOpen(status: TaskStatus | undefined): boolean {
  return status !== undefined && !TURN_UNFINISHED_STATUSES.has(status);
}

/**
 * One step of watching a turn for auto-open. `watching` is the task whose turn the user saw
 * working (or null). Returns what to watch next, and whether the turn just ended, so its
 * output may open now.
 */
export function stepTurnAutoOpenWatch(
  watching: string | null,
  task: { id: string | null; working: boolean; status: TaskStatus | undefined },
): { watching: string | null; turnEnded: boolean } {
  if (task.working) return { watching: task.id, turnEnded: false };
  // Another task is shown now: the watched turn's end is not this task's.
  if (!watching || watching !== task.id) return { watching: null, turnEnded: false };
  if (!isTurnSettledForAutoOpen(task.status)) return { watching, turnEnded: false };
  return { watching: null, turnEnded: true };
}

/**
 * The file to auto-open for the turn that just finished: only the stream's final turn, and
 * only once per turn (`openedTurnKeys` holds the turns already handled).
 */
export function getFinishedTurnAutoOpen(
  events: TaskEvent[],
  openedTurnKeys: ReadonlySet<string>,
): { turnKey: string; path: string } | null {
  const lastTurn = collectTurnOutputSummaries(events, { isTaskWorking: false }).at(-1);
  if (!lastTurn || lastTurn.endIndex !== events.length - 1) return null;
  if (openedTurnKeys.has(lastTurn.key)) return null;
  const path = pickTurnOutputToAutoOpen(lastTurn);
  return path ? { turnKey: lastTurn.key, path } : null;
}

/**
 * Resolves inline `code` text in an answer (`report.docx`, `out/report.docx`) to a file the
 * task wrote, so it renders as an openable chip. Bare names only match when unambiguous.
 */
export function buildWrittenFileResolver(
  writtenPaths: string[],
  workspacePath?: string,
): (text: string) => string | null {
  const normalize = (value: string) => value.replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
  const byPath = new Map<string, string | null>();
  const byName = new Map<string, string | null>();
  const index = (map: Map<string, string | null>, key: string, path: string) => {
    const previous = map.get(key);
    map.set(key, previous === undefined || previous === path ? path : null);
  };
  for (const path of writtenPaths) {
    const key = normalize(path);
    index(byPath, key, path);
    index(byName, key.split("/").pop() || key, path);
  }
  return (text: string) => {
    if (byPath.size === 0 || /[\r\n\t]/.test(text)) return null;
    const candidate = normalize(normalizeWorkspacePathKey(workspacePath, text.trim()));
    if (!/\.[a-z0-9]{1,8}$/.test(candidate)) return null;
    if (!candidate.includes("/")) return byName.get(candidate) ?? null;
    if (byPath.has(candidate)) return byPath.get(candidate) ?? null;
    let match: string | null = null;
    for (const [key, path] of byPath) {
      if (!key.endsWith(`/${candidate}`)) continue;
      if (!path || match) return null;
      match = path;
    }
    return match;
  };
}

/**
 * An emitted artifact for a file the stream also shows being written: the write row already
 * names the file, so the artifact row would only repeat it.
 */
export function buildArtifactEventCoverage(
  events: readonly TaskEvent[],
): (event: TaskEvent) => boolean {
  const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1);
  let writes: Map<string, Set<string>> | undefined;
  return (event) => {
    if (getEffectiveTaskEventType(event) !== "artifact_created") return false;
    const path = normalizeOutputPath(event.payload?.path);
    if (!path) return false;
    // Narrow the candidates by file name, preserving the absolute/relative path rules.
    if (!writes) {
      writes = new Map();
      for (const candidate of events) {
        const type = getEffectiveTaskEventType(candidate);
        if (type !== "file_created" && type !== "file_modified") continue;
        const written = normalizeOutputPath(candidate.payload?.path || candidate.payload?.to);
        const key = basename(written);
        const paths = writes.get(key) ?? new Set<string>();
        paths.add(written);
        writes.set(key, paths);
      }
    }
    const candidates = writes.get(basename(path));
    if (!candidates) return false;
    if (candidates.has(path)) return true;
    for (const written of candidates) {
      if (dedupeOutputPaths([written, path]).length === 1) return true;
    }
    return false;
  };
}
