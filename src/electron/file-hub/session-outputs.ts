/**
 * Which of the files a session wrote the Library lists: results somebody opens, not the source
 * code, settings and working files on the way to them.
 */
import * as path from "node:path";
import { isScratchOutputPath } from "../../shared/scratch-paths";
import type { TaskEvent } from "../../shared/types";
import { namesFile, resolveInWorkspace, type FoundFile } from "../agent/claude-code/turn-files";
import { isPathStrictlyInside } from "../utils/path-containment";

const RESULT_TYPES = [
  "png|jpe?g|webp|gif|avif|bmp|heic|heif|tiff?|svg|psd",
  "mp4|mov|m4v|webm|mkv|avi|mpe?g",
  "mp3|wav|ogg|m4a|flac|aac|opus",
  "xlsx?|xlsm|ods|numbers|csv|tsv",
  // Not Keynote's "key": private keys end that way too.
  "pptx?|odp",
  "pdf|docx?|odt|rtf|pages|epub|html?|md|markdown|txt",
  "glb|gltf|obj|fbx|stl|usdz?|blend",
  "zip",
].join("|");
const RESULT = new RegExp(`\\.(?:${RESULT_TYPES})$`, "i");
const NAMES_RESULT = new RegExp(`\\.(?:${RESULT_TYPES})(?![\\w-])`, "i");
/** Text files that programs read. */
const SETTINGS_TEXT = /^(?:requirements[\w.-]*|constraints|robots|cmakelists)\.txt$/i;

/** Whether the Library lists this file, going by its path in the workspace. */
export function isLibraryOutput(relativePath: string): boolean {
  const segments = relativePath.split(/[\\/]/);
  const name = segments.at(-1) ?? "";
  return (
    RESULT.test(name) &&
    !SETTINGS_TEXT.test(name) &&
    !segments.some((segment) => segment.startsWith(".")) &&
    !isScratchOutputPath(relativePath)
  );
}

export interface SessionFile {
  /** Absolute path. */
  file: string;
  /** When it was last written. */
  at: number;
  /** The write that says so. */
  event: TaskEvent;
}

/** The events that say a session wrote a file. */
export const FILE_EVENTS = ["file_created", "file_modified", "artifact_created"];

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/**
 * The results a session made with tools that say what they write, oldest first. A file that was
 * there before the session is not its work, however often it was edited, and neither is a plain
 * copy of one, until the session changes that copy.
 */
export function filesMadeBySession(events: TaskEvent[], root: string): SessionFile[] {
  const files = new Map<string, SessionFile & { made: boolean }>();
  const write = (file: string, event: TaskEvent, made: boolean) => {
    files.delete(file);
    files.set(file, { file, at: event.timestamp, event, made });
  };
  for (const event of [...events].sort((a, b) => a.timestamp - b.timestamp)) {
    const type = event.legacyType ?? event.type;
    const { path: written, action, from, to, copiedFrom, existed } = event.payload ?? {};
    if (event.payload?.type === "directory") continue;
    if (type === "file_modified" && action === "rename") {
      const before = text(from) && files.get(resolveInWorkspace(root, text(from)));
      if (!before || !text(to)) continue;
      files.delete(before.file);
      write(resolveInWorkspace(root, text(to)), event, before.made);
      continue;
    }
    if (!text(written) || /^[a-z][a-z\d+.-]+:\/\//i.test(text(written))) continue;
    const file = resolveInWorkspace(root, text(written));
    const known = files.has(file);
    if (type === "file_modified" || existed === true) {
      if (known) write(file, event, true);
    } else if (text(copiedFrom)) {
      const source = resolveInWorkspace(root, text(copiedFrom));
      write(file, event, isScratchOutputPath(relativeTo(root, source)));
    } else {
      write(file, event, true);
    }
  }
  return [...files.values()]
    .filter(({ file, made }) => made && isPathStrictlyInside(root, file))
    .filter(({ file }) => isLibraryOutput(relativeTo(root, file)))
    .map(({ file, at, event }) => ({ file, at, event }));
}

/** The files a session renamed, oldest first. */
export function filesRenamedBySession(
  events: TaskEvent[],
  root: string,
): { from: string; to: string; at: number }[] {
  return events
    .filter(({ payload }) => payload?.action === "rename" && text(payload.from) && text(payload.to))
    .sort((a, b) => a.timestamp - b.timestamp)
    .map(({ payload, timestamp }) => ({
      at: timestamp,
      from: resolveInWorkspace(root, text(payload.from)),
      to: resolveInWorkspace(root, text(payload.to)),
    }));
}

/** Whether an answer can name a result at all, before the folder is searched for it. */
export function mayNameResult(answer: string): boolean {
  return NAMES_RESULT.test(answer);
}

/** Of the files that changed, the results the answer names. Commands do not say what they write. */
export function resultsNamedInAnswer(answer: string, changed: FoundFile[], root: string): string[] {
  const named = new Map<string, FoundFile[]>();
  for (const entry of changed) {
    if (entry.earlier || !isLibraryOutput(relativeTo(root, entry.file))) continue;
    if (!namesFile(answer, entry.file)) continue;
    const name = path.basename(entry.file);
    named.set(name, [...(named.get(name) ?? []), entry]);
  }
  return [...named.values()].flatMap((same) => {
    if (same.length === 1) return [same[0].file];
    // Several folders hold this name: the path tells them apart, else the newest is meant.
    const exact = same.filter(({ file }) => answer.includes(relativeTo(root, file)));
    if (exact.length > 0) return exact.map(({ file }) => file);
    return [same.reduce((a, b) => (b.modifiedAt > a.modifiedAt ? b : a)).file];
  });
}

/** The path as an answer writes it; a path outside the folder stays as it is. */
function relativeTo(root: string, file: string): string {
  return isPathStrictlyInside(root, file)
    ? path.relative(root, file).split(path.sep).join("/")
    : file;
}
