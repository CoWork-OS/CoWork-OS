import type { LibraryArtifactFile, UnifiedFile } from "../../../shared/file-hub";
import { libraryExtension, libraryKindOf } from "../../../shared/library-kinds";

/** A longer pause than this in one session's files means it went to work again. */
const PAUSE_MS = 60 * 60_000;
/** Fewer files than this stand on their own, each with the name of its session. */
const RUN_SIZE = 3;

const NOTES = new Set(["md", "markdown", "txt"]);

/** What one session made in one go. */
export interface LibraryRun {
  id: string;
  files: LibraryArtifactFile[];
}

/** Takes the files of one period, newest first. Sessions that worked side by side stay apart. */
export function groupIntoRuns(files: readonly LibraryArtifactFile[]): LibraryRun[] {
  const runs: LibraryRun[] = [];
  const latest = new Map<string, LibraryRun>();
  for (const file of files) {
    const { taskId } = file.metadata;
    const run = latest.get(taskId);
    const before = run?.files.at(-1);
    if (run && before && before.modifiedAt - file.modifiedAt <= PAUSE_MS) run.files.push(file);
    else {
      const started = { id: file.id, files: [file] };
      latest.set(taskId, started);
      runs.push(started);
    }
  }
  return runs;
}

export const standsAlone = (run: LibraryRun) => run.files.length < RUN_SIZE;

/** 0 is a result to look at, 1 a sound, 2 a note, code or anything else that goes with one. */
function weight(name: string): 0 | 1 | 2 {
  const kind = libraryKindOf(name);
  if (kind === "audio") return 1;
  return kind === "other" || NOTES.has(libraryExtension(name)) ? 2 : 0;
}

/**
 * The results, and what goes with them: the sound tracks and notes beside a video are small,
 * while the tracks of a session that made only sound are its results.
 */
export function splitRun<T extends Pick<UnifiedFile, "name">>(
  files: readonly T[],
): { results: T[]; others: T[] } {
  const lightest = Math.min(...files.map(({ name }) => weight(name)));
  return {
    results: files.filter(({ name }) => weight(name) === lightest),
    others: files.filter(({ name }) => weight(name) !== lightest),
  };
}

/** In a project folder, notes and code are small even when nothing else is there. */
export const isResult = (file: Pick<UnifiedFile, "name" | "isDirectory">) =>
  !file.isDirectory && weight(file.name) < 2;

/** The folder of a file below its project, with "/"; empty at the top or outside it. */
export function folderInProject({
  path,
  metadata,
}: Pick<LibraryArtifactFile, "path" | "metadata">): string {
  const root = metadata.workspacePath.replace(/\\/g, "/").replace(/\/+$/, "");
  const file = path.replace(/\\/g, "/");
  if (!root || !file.startsWith(`${root}/`)) return "";
  return file.slice(root.length + 1, Math.max(root.length + 1, file.lastIndexOf("/")));
}

/** The folder that holds all of them. */
export function sharedFolder(folders: readonly string[]): string {
  const [first = "", ...rest] = folders;
  const parts = first.split("/");
  let count = first ? parts.length : 0;
  for (const folder of rest) {
    const other = folder.split("/");
    while (count > 0 && parts.slice(0, count).some((part, at) => part !== other[at])) count -= 1;
  }
  return parts.slice(0, count).join("/");
}

/** A bot's session is often named after its project already. */
export const namesProject = (title: string, project: string) =>
  title.toLowerCase().includes(project.toLowerCase());
