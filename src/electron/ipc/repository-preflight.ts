import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import path from "node:path";
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import type {
  RepositoryPreflight,
  RepositoryPreflightRequest,
} from "../../shared/repository-preflight";
import { splitRepositoryPath } from "../../shared/project-repositories";
import { IPC_CHANNELS, type Workspace } from "../../shared/types";
import type { AgentDaemon } from "../agent/daemon";
import { GitService } from "../git/GitService";
import { redactSecrets } from "../memory/sensitive-content";
import {
  assertWorkspaceFilesystemAccess,
  assertWorkspaceReadableFileAccess,
  evaluateWorkspaceFilesystemAccess,
} from "../security/access-profile-paths";
import { isSecretLikePath } from "../turn-changes/turn-change-journal";
import { createLogger } from "../utils/logger";
import { isPathStrictlyInside } from "../utils/path-containment";
import { rateLimiter, RATE_LIMIT_CONFIGS } from "../utils/rate-limiter";
import { validateInput, WorkspaceIdSchema } from "../utils/validation";
import { workspaceRepositories } from "./workspace-repositories";

const requestSchema = z
  .object({
    workspaceId: WorkspaceIdSchema,
    path: z.string().min(1).max(4096).optional(),
  })
  .strict();
const log = createLogger("RepositoryPreflight");
const MAX_FILES = 200;
const MAX_TEXT = 48_000;

/** Git does not diff untracked files. Only read an eligible regular file after an explicit pick. */
async function newFilePreview(workspace: Workspace, root: string, file: string): Promise<string> {
  const resolved = assertWorkspaceReadableFileAccess(workspace, file);
  if ((await realpath(resolved)) !== file || !isPathStrictlyInside(root, file))
    throw new Error("Cannot preview a link.");
  const handle = await open(
    file,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_TEXT || stat.nlink !== 1)
      throw new Error("Cannot preview this file.");
    const data = Buffer.alloc(stat.size);
    const { bytesRead } = await handle.read(data, 0, stat.size, 0);
    if (bytesRead !== stat.size || data.includes(0)) throw new Error("Not a text file.");
    if (!data.length) return "";
    const text = data.toString("utf8");
    const count = text.replace(/\n$/, "").split("\n").length;
    return `@@ -0,0 +1,${count} @@\n+` + text.replace(/\n(?!$)/g, "\n+");
  } finally {
    await handle.close();
  }
}

/** Size, time and the version in the last commit: enough to notice a change, and reads no file. */
async function changeMark(file: string, base = ""): Promise<string | null> {
  try {
    const { size, mtimeMs, ctimeMs } = await lstat(file);
    return [base, size, mtimeMs, ctimeMs].join(":");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? `${base}:gone` : null;
  }
}

export async function inspectExistingChanges(
  workspace: Workspace,
  request: RepositoryPreflightRequest,
): Promise<RepositoryPreflight> {
  if (workspace.id !== request.workspaceId || workspace.isTemp || !workspace.permissions.read)
    throw new Error("Select a readable Git project.");
  assertWorkspaceFilesystemAccess(workspace, workspace.path, "read", "review project");
  const root = await realpath(workspace.path);
  if (await GitService.isGitRepo(root)) return inspectRepositoryChanges(workspace, root, request);
  const { repositories = [] } = await workspaceRepositories(workspace);
  if (!repositories.length) throw new Error("Select a readable Git project.");
  const names = repositories.map((item) => item.path);
  const wanted = request.path ? splitRepositoryPath(request.path, names) : undefined;
  if (request.path && !wanted?.path)
    throw new Error("This file is no longer available for preview. Refresh the list.");
  const result: RepositoryPreflight = {
    workspaceId: workspace.id,
    headCommit: "",
    repositories: repositories.map(({ dirtyFiles: _edits, ...start }) => start),
    paths: [],
    statuses: [],
    lineCounts: [],
    marks: [],
    limited: false,
  };
  for (const { path: name, branch, commit } of repositories) {
    const folder = path.join(root, ...name.split("/"));
    const part = await inspectRepositoryChanges(workspace, folder, {
      workspaceId: workspace.id,
      ...(wanted?.repository === name ? { path: wanted.path } : {}),
    });
    if (part.headCommit !== commit || part.branch !== redactSecrets(branch).text)
      throw new Error("The checkout changed. Refresh and review the file again.");
    result.limited ||= part.limited;
    part.paths.forEach((file, index) => {
      if (result.paths.length === MAX_FILES) result.limited = true;
      else {
        result.paths.push(`${name}/${file}`);
        result.statuses.push(part.statuses[index]);
        result.lineCounts!.push(part.lineCounts?.[index] ?? null);
        result.marks!.push(part.marks?.[index] ?? null);
      }
    });
    if (part.path) {
      result.path = `${name}/${part.path}`;
      result.diff = part.diff;
      result.notice = part.notice;
    }
  }
  return result;
}

/** The folder may be part of a repository. Porcelain -z always returns repository-relative names. */
async function inspectRepositoryChanges(
  workspace: Workspace,
  root: string,
  request: RepositoryPreflightRequest,
): Promise<RepositoryPreflight> {
  const [{ repo, headCommit }, entries, branch] = await Promise.all([
    GitService.localCheckoutBase(root),
    GitService.pendingEntries(root, { localFolderOnly: true }),
    GitService.getCurrentBranch(root),
  ]);
  const result: RepositoryPreflight = {
    workspaceId: workspace.id,
    headCommit,
    branch: redactSecrets(branch).text,
    paths: [],
    statuses: [],
    limited: false,
  };
  const permitted = (repoPath: string) => {
    const file = path.resolve(repo, repoPath);
    if (
      !isPathStrictlyInside(root, file) ||
      isSecretLikePath(file) ||
      redactSecrets(repoPath).count ||
      repoPath.split("/").some((part) => /^(?:\.git|\.cowork|\.cowork-worktrees)$/i.test(part))
    )
      return false;
    const access = evaluateWorkspaceFilesystemAccess(workspace, file, "read");
    return access.decision === "allow" && access.path === file;
  };
  for (const entry of entries.slice(0, MAX_FILES)) {
    if (!permitted(entry.path) || (entry.from && !permitted(entry.from))) continue;
    const name = path.relative(root, path.resolve(repo, entry.path)).split(path.sep).join("/");
    if (name.length > 4096) continue;
    result.paths.push(name);
    result.statuses.push(entry.status);
  }
  result.limited = result.paths.length !== entries.length;
  // Only files this list may name are counted. A new one is not read before it is picked.
  const tracked = result.paths.filter((_, index) => result.statuses[index] !== "??");
  try {
    const { counts, bases } = await GitService.lineCountsFromLastCommit(root, tracked);
    result.lineCounts = result.paths.map((file) => counts.get(file) ?? null);
    // Before the preview below is read, so a change in between is noticed later, not missed.
    result.marks = await Promise.all(
      result.paths.map((file) => changeMark(path.resolve(root, file), bases.get(file))),
    );
  } catch (error) {
    // The list is of use without its counts.
    log.warn("Could not count the changed lines:", String(error).slice(0, 300));
  }
  if (!request.path) return result;
  const index = result.paths.indexOf(request.path);
  if (index < 0) throw new Error("This file is no longer available for preview. Refresh the list.");
  const name = result.paths[index];
  result.path = name;
  try {
    const diff =
      result.statuses[index] === "??"
        ? await newFilePreview(workspace, root, path.resolve(root, name))
        : await GitService.getDiffFromLastCommit(root, name);
    const safe = redactSecrets(diff).text;
    result.diff = safe.slice(0, MAX_TEXT);
    if (safe.length > MAX_TEXT) result.notice = "Showing the first part of this change.";
    if (!safe) result.notice = "No text difference from the current commit.";
  } catch {
    result.notice = "This change cannot be previewed as text.";
  }
  const [current, stillOn] = await Promise.all([
    GitService.localCheckoutBase(root),
    GitService.getCurrentBranch(root),
  ]);
  if (current.headCommit !== headCommit || current.repo !== repo || stillOn !== branch)
    throw new Error("The checkout changed. Refresh and review the file again.");
  return result;
}

export function setupRepositoryPreflight(
  agentDaemon: AgentDaemon,
  isOwner: (event: IpcMainInvokeEvent) => boolean,
) {
  const channel = IPC_CHANNELS.WORKTREE_PREFLIGHT;
  rateLimiter.configure(channel, RATE_LIMIT_CONFIGS.standard);
  ipcMain.handle(channel, async (event, data: unknown) => {
    if (!isOwner(event)) throw new Error("Only the project owner may inspect these changes.");
    if (!rateLimiter.check(channel)) throw new Error("Please wait before refreshing the list.");
    const request = validateInput(requestSchema, data, "repository preview");
    const workspace = agentDaemon.getWorkspaceById(request.workspaceId);
    if (!workspace) throw new Error("Project not found.");
    try {
      return await inspectExistingChanges(workspace, request);
    } catch {
      // Avoid exposing filesystem paths or arbitrary Git diagnostics through this channel.
      throw new Error("This checkout or file is unavailable. Refresh the project to continue.");
    }
  });
}
