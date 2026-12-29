import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { HandoffCheckoutSchema, type HandoffCheckout } from "../../shared/managed-session-schemas";
import type { HandoffCheckoutSummary, Task, Workspace } from "../../shared/types";
import type { AgentDaemon } from "../agent/daemon";
import { GitService } from "../git/GitService";
import { SEVERAL_REPOSITORIES } from "../git/repository-checkouts";
import { assertWorkspaceFilesystemAccess } from "../security/access-profile-paths";
import { isPathStrictlyInside } from "../utils/path-containment";
import {
  handoffRestoreRefusal,
  isSensitiveArtifact,
  safeRelativeArtifactPath,
} from "./session-handoff";
import { containedPath } from "./session-handoff-io";

type Change = HandoffCheckout["files"][number];
type CheckoutDaemon = Pick<
  AgentDaemon,
  "getEffectiveWorkspaceForTask" | "assertTaskBaseWorkspaceFilesystemAccess"
> & {
  getWorktreeManager(): Pick<ReturnType<AgentDaemon["getWorktreeManager"]>, "getWorktreeInfo">;
};

const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const lines = (text: string) => (text ? text.split(/(?<=\n)/) : []);
const maxBytes = 65536;
const controls = new RegExp(
  "[\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f\\u2028\\u2029\\ufffd]|\\p{Cf}",
  "u",
);

function assertText(file: string, value: string) {
  const bytes = Buffer.from(value);
  if (bytes.length > maxBytes || bytes.toString("utf8") !== value || controls.test(value))
    throw new Error("Choose UTF-8 text with LF endings and no control characters, up to 64 KiB.");
  if (
    isSensitiveArtifact(file, bytes) ||
    /\b(?:password|passwd|secret|token|api[_-]?key)\b["']?\s*[:=]\s*["'`][^"'\n`]+/i.test(value)
  )
    throw new Error("This selection may contain credentials. Leave it out of the handoff.");
}

/** Named regular text files only. No path supplied by a package is passed to Git unchecked. */
function pathsFor(workspace: Workspace, root: string, names: string[], write: boolean) {
  if (
    !names.length ||
    names.length > 8 ||
    new Set(names.map((name) => name.toLowerCase())).size !== names.length
  )
    throw new Error("Select between one and eight different files.");
  assertWorkspaceFilesystemAccess(workspace, root, "read", "checkout");
  return names.map((file) => {
    if (
      safeRelativeArtifactPath(file) !== file ||
      handoffRestoreRefusal(file) ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._ /-]{0,399}\.(?:ts|tsx|js|jsx|css|html|py|rb|go|rs|java|swift|c|cpp|h|kt|md|txt)$/i.test(
        file,
      ) ||
      /(?:^|\/)(?:hooks?|node_modules|vendor|dist|build|coverage|generated|SKILL\.md)(?:\/|\.|$)|(?:^|[/._-])(?:tokens?|keys?|secrets?|credentials?|private|passwords?|passwd|id_rsa)(?:[/._-]|$)|\.config\.|\.min\./i.test(
        file,
      ) ||
      isSensitiveArtifact("file.txt", Buffer.from(file))
    )
      throw new Error(
        "Choose ordinary tracked source files. Hidden, generated, instruction and configuration files stay here.",
      );
    const target = containedPath(workspace, root, file, "read", "checkout file");
    if (write) containedPath(workspace, root, file, "write", "checkout file");
    const stat = fs.lstatSync(target, { throwIfNoEntry: false });
    if (
      !stat ||
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.mode & 0o7111 ||
      stat.size > maxBytes ||
      fs.realpathSync.native(target) !== target
    )
      throw new Error("Select existing, regular non-executable files without links, up to 64 KiB.");
    return { file, target };
  });
}

function readFd(fd: number, target: string) {
  const stat = fs.fstatSync(fd);
  const current = fs.lstatSync(target);
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    stat.mode & 0o7111 ||
    stat.size > maxBytes ||
    current.ino !== stat.ino ||
    current.dev !== stat.dev ||
    fs.realpathSync.native(target) !== target
  )
    throw new Error("A selected file changed during review.");
  const data = Buffer.alloc(stat.size);
  if (
    fs.readSync(fd, data, 0, data.length, 0) !== data.length ||
    fs.fstatSync(fd).size !== data.length
  )
    throw new Error("A selected file changed during review.");
  return data;
}

function readText(target: string, file: string) {
  const fd = fs.openSync(
    target,
    fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0),
  );
  try {
    const text = readFd(fd, target).toString("utf8");
    assertText(file, text);
    return text;
  } finally {
    fs.closeSync(fd);
  }
}

function changeFor(file: string, before: string, after: string): Change {
  const original = lines(before),
    revised = lines(after);
  if (before === after) throw new Error("Select files that differ from the recorded base.");
  let start = 0,
    end = 0;
  while (start < original.length && original[start] === revised[start]) start++;
  while (
    end < Math.min(original.length, revised.length) - start &&
    original[original.length - end - 1] === revised[revised.length - end - 1]
  )
    end++;
  return {
    path: file,
    baseSha256: sha(before),
    sha256: sha(after),
    firstLine: start + 1,
    removeLines: original.length - start - end,
    insert: revised.slice(start, revised.length - end).join(""),
  };
}

function describe(change: Change, before: string) {
  const start = change.firstLine - 1;
  const removed = lines(before).slice(start, start + change.removeLines);
  const format = (prefix: string, text: string[]) =>
    text
      .map(
        (line) => prefix + line + (line.endsWith("\n") ? "" : "\n\\ No newline at end of file\n"),
      )
      .join("");
  return (
    "--- " +
    change.path +
    " · line " +
    change.firstLine +
    "\n" +
    format("-", removed) +
    format("+", lines(change.insert))
  );
}

function summary(checkout: HandoffCheckout, sizes: number[]): HandoffCheckoutSummary {
  const { base, head, branch } = checkout;
  return {
    base,
    head,
    branch,
    files: checkout.files.map(({ path, sha256, baseSha256 }, index) => ({
      path,
      sha256,
      baseSha256,
      size: sizes[index],
    })),
  };
}

export async function inspectHandoffSource(
  daemon: CheckoutDaemon,
  workspace: Workspace,
  task: Task,
  names: string[],
) {
  const info = await daemon.getWorktreeManager().getWorktreeInfo(task.id);
  const effective = daemon.getEffectiveWorkspaceForTask(task.id);
  if (info?.repositories) throw new Error(SEVERAL_REPOSITORIES);
  if (
    !info ||
    !effective ||
    task.workspaceId !== workspace.id ||
    task.agentConfig?.secondOpinion ||
    !["paused", "completed", "failed", "cancelled"].includes(task.status) ||
    info.status !== "active" ||
    info.workspaceId !== workspace.id ||
    info.taskId !== task.id ||
    effective.id !== workspace.id ||
    task.worktreeStatus !== "active" ||
    task.worktreePath !== info.worktreePath ||
    task.worktreeBranch !== info.branchName
  )
    throw new Error("Pause the task or choose a finished task with its own active Git worktree.");
  daemon.assertTaskBaseWorkspaceFilesystemAccess(
    task.id,
    workspace.path,
    "read",
    "source repository",
  );
  const repo = fs.realpathSync.native(workspace.path),
    root = fs.realpathSync.native(effective.path);
  if (!isPathStrictlyInside(repo, root) || root !== fs.realpathSync.native(info.worktreePath))
    throw new Error("This checkout does not belong to the task.");
  const selected = pathsFor(effective, root, names, false);
  const state = await GitService.handoffSnapshot(root, info.baseCommit, names, false);
  if (
    state.branch !== info.branchName ||
    state.primary !== repo ||
    isSensitiveArtifact("branch.txt", Buffer.from(state.branch))
  )
    throw new Error("The recorded source branch is unavailable or has changed.");
  const sizes: number[] = [],
    diff: string[] = [];
  const files = selected.map(({ file, target }) => {
    const before = state.blobs.get(file)!;
    assertText(file, before);
    const after = readText(target, file);
    const change = changeFor(file, before, after);
    sizes.push(Buffer.byteLength(after));
    diff.push(describe(change, before));
    return change;
  });
  const checkout = HandoffCheckoutSchema.parse({
    branch: state.branch,
    head: state.head,
    base: info.baseCommit,
    files,
  });
  const revision = sha(JSON.stringify([task.id, task.runId, workspace.id, root, checkout]));
  return { checkout, preview: { ...summary(checkout, sizes), revision, diff: diff.join("\n") } };
}

export async function inspectHandoffTarget(workspace: Workspace, checkout: HandoffCheckout) {
  const root = fs.realpathSync.native(workspace.path);
  const names = checkout.files.map((item) => item.path);
  const selected = pathsFor(workspace, root, names, true);
  const state = await GitService.handoffSnapshot(root, checkout.base, names, true);
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,179}$/.test(state.branch) ||
    isSensitiveArtifact("branch.txt", Buffer.from(state.branch)) ||
    isSensitiveArtifact("branch.txt", Buffer.from(checkout.branch))
  )
    throw new Error("Choose a simple local branch name.");
  const changes = selected.map(({ file, target }, i) => {
    const change = checkout.files[i];
    const before = readText(target, file);
    if (before !== state.blobs.get(file) || sha(before) !== change.baseSha256)
      throw new Error("A destination file differs from the original base.");
    const original = lines(before),
      start = change.firstLine - 1;
    if (start + change.removeLines > original.length)
      throw new Error("The change does not match the reviewed file.");
    const after =
      original.slice(0, start).join("") +
      change.insert +
      original.slice(start + change.removeLines).join("");
    assertText(file, after);
    if (sha(after) !== change.sha256 || after === before)
      throw new Error("The checkout change is invalid or damaged.");
    return {
      target,
      before: Buffer.from(before),
      after: Buffer.from(after),
      diff: describe(change, before),
    };
  });
  const stat = fs.statSync(root);
  const targetFingerprint = sha(
    JSON.stringify([root, stat.dev, stat.ino, state.primary, state.head, state.branch]),
  );
  const review = {
    ...summary(
      checkout,
      changes.map((c) => c.after.length),
    ),
    targetBranch: state.branch,
    targetFingerprint,
  };
  return {
    review,
    root,
    diff: changes.map((c) => c.diff).join("\n"),
    apply: () => writeCheckedFiles(changes),
  };
}

type Replacement = { target: string; before: Buffer; after: Buffer };

/** Open all existing paths without truncation. Recheck bytes on their original descriptors.
 * Hold those descriptors through receipt storage so a failed import can undo only its own writes. */
function writeCheckedFiles(changes: Replacement[]) {
  const opened: Array<Replacement & { fd: number; written: boolean }> = [];
  function write(fd: number, data: Buffer) {
    fs.writeFileSync(fd, data);
    fs.ftruncateSync(fd, data.length);
    fs.fsyncSync(fd);
  }
  function finish(received: boolean) {
    let conflict = false;
    for (const { fd, target, before, after, written } of opened) {
      try {
        if (!received && written) {
          if (readFd(fd, target).equals(after)) {
            if (fs.writeSync(fd, before, 0, before.length, 0) !== before.length)
              throw new Error("Short write");
            fs.ftruncateSync(fd, before.length);
            fs.fsyncSync(fd);
          } else conflict = true;
        }
      } catch {
        conflict = true;
      } finally {
        fs.closeSync(fd);
      }
    }
    if (conflict)
      throw new Error(
        "The destination changed during rollback. Check local files before retrying.",
      );
  }
  try {
    for (const change of changes) {
      const fd = fs.openSync(
        change.target,
        fs.constants.O_RDWR | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0),
      );
      opened.push({ ...change, fd, written: false });
      if (!readFd(fd, change.target).equals(change.before))
        throw new Error("The destination changed. Review it again.");
    }
    for (const item of opened) {
      if (!readFd(item.fd, item.target).equals(item.before))
        throw new Error("The destination changed. Review it again.");
      item.written = true;
      write(item.fd, item.after);
      if (!readFd(item.fd, item.target).equals(item.after))
        throw new Error("The destination changed during import.");
    }
    return finish;
  } catch (error) {
    finish(false);
    throw error;
  }
}
