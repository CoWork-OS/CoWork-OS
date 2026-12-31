/**
 * The files behind one reply: what the turn that wrote it changed, as far as the reviewer may
 * read them, and their differences from the last commit where the folder is a git repository.
 */
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { TaskEvent, Workspace } from "../../../shared/types";
import { GitService } from "../../git/GitService";
import { redactSecrets } from "../../memory/sensitive-content";
import { evaluateWorkspaceFilesystemAccess } from "../../security/access-profile-paths";
import { isSecretLikePath } from "../../turn-changes/turn-change-journal";
import { isPathStrictlyInside } from "../../utils/path-containment";

const MAX_FILES = 40;
const MAX_DIFF_CHARS = 60_000;
const MAX_FILE_DIFF_CHARS = 20_000;
/** Larger files are known by size and time instead of their contents. */
const MAX_HASHED_BYTES = 8 * 1024 * 1024;

export const FILE_EVENTS = ["file_created", "file_modified", "file_deleted"];
export const TURN_END_EVENTS = [
  "task_completed",
  "task_cancelled",
  "follow_up_completed",
  "follow_up_failed",
];

export interface ChangedFile {
  path: string;
  state: "created" | "changed" | "deleted";
  hash: string;
}

export interface SecondOpinionChanges {
  files: ChangedFile[];
  leftOut: number;
}

export const eventMatches = (event: TaskEvent, id: string): boolean =>
  event.id === id || event.eventId === id;

const filePathOf = (event: TaskEvent): string => {
  const payload = event.payload as { path?: unknown } | undefined;
  return typeof payload?.path === "string" ? payload.path.trim() : "";
};

/**
 * The file events of the turn that wrote the reply. A reply that changed nothing itself ("yes,
 * it is done") is about the work before it, so the last earlier turn with changes counts then.
 */
export function fileEventsBehindReply(events: TaskEvent[], replyId: string): TaskEvent[] {
  const reply = events.findIndex((event) => eventMatches(event, replyId));
  if (reply < 0) return [];
  let end = events.findIndex(
    (event, index) => index > reply && TURN_END_EVENTS.includes(event.type),
  );
  if (end < 0) end = events.length;
  while (end > 0) {
    let start = end - 1;
    while (start >= 0 && !TURN_END_EVENTS.includes(events[start].type)) start -= 1;
    const found = events
      .slice(start + 1, end)
      .filter((event) => FILE_EVENTS.includes(event.type) && filePathOf(event));
    if (found.length > 0) return found;
    end = start;
  }
  return [];
}

async function hashOf(file: string): Promise<string | null> {
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile()) return null;
    if (stat.size > MAX_HASHED_BYTES) return `${stat.size}:${Math.floor(stat.mtimeMs)}`;
    return createHash("sha256")
      .update(await fs.readFile(file))
      .digest("hex");
  } catch {
    return "missing";
  }
}

/** Whether a file still is what it was when the review started. */
export async function filesChangedSince(
  workspacePath: string,
  files: readonly { path: string; hash: string }[],
): Promise<boolean> {
  for (const file of files) {
    if ((await hashOf(path.resolve(workspacePath, file.path))) !== file.hash) return true;
  }
  return false;
}

export async function collectChanges(
  events: TaskEvent[],
  replyId: string,
  workspace: Workspace,
): Promise<SecondOpinionChanges> {
  const files = new Map<string, ChangedFile>();
  const leftOut = new Set<string>();
  // The newest change of a file comes last and says what became of it.
  for (const event of fileEventsBehindReply(events, replyId)) {
    const target = path.resolve(workspace.path, filePathOf(event));
    const relative = path.relative(workspace.path, target);
    if (
      !isPathStrictlyInside(workspace.path, target) ||
      isSecretLikePath(target) ||
      evaluateWorkspaceFilesystemAccess(workspace, target, "read").decision !== "allow"
    ) {
      leftOut.add(target);
      continue;
    }
    const created = event.type === "file_created" || files.get(relative)?.state === "created";
    files.delete(relative);
    files.set(relative, {
      path: relative,
      state: event.type === "file_deleted" ? "deleted" : created ? "created" : "changed",
      hash: "",
    });
  }
  const kept: ChangedFile[] = [];
  for (const file of [...files.values()].reverse()) {
    if (kept.length >= MAX_FILES) {
      leftOut.add(file.path);
      continue;
    }
    const hash = await hashOf(path.resolve(workspace.path, file.path));
    // A folder, or a passing file that is gone again: nothing to look at.
    if (hash === null || (hash === "missing" && file.state === "created")) continue;
    kept.push({ ...file, state: hash === "missing" ? "deleted" : file.state, hash });
  }
  return { files: kept.reverse(), leftOut: leftOut.size };
}

/** The files' differences from the last commit, without secrets and cut to a fair size. */
export async function diffOfChanges(
  workspacePath: string,
  files: readonly ChangedFile[],
): Promise<string> {
  if (files.length === 0 || !(await GitService.isGitRepo(workspacePath))) return "";
  let left = MAX_DIFF_CHARS;
  const parts: string[] = [];
  for (const file of files) {
    let diff: string;
    try {
      diff = (await GitService.getDiffFromLastCommit(workspacePath, file.path)).trim();
    } catch {
      // No commit yet, or a file git can't read: the reviewer reads the file itself.
      continue;
    }
    if (!diff) continue;
    const text = redactSecrets(diff).text;
    const room = Math.min(left, MAX_FILE_DIFF_CHARS);
    if (room <= 0) break;
    parts.push(
      text.length > room
        ? `${text.slice(0, room)}\n[cut here; read ${file.path} for the rest]`
        : text,
    );
    left -= Math.min(text.length, room);
  }
  return parts.join("\n");
}
