import { createHash, randomUUID } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { runFolder, sharedFile, type SharedFile } from "../../shared/device-run";
import { chunkedRunFiles } from "./device-run-chunks";
import type { Task, Workspace } from "../../shared/types";
import { loadPolicies } from "../admin/policies";
import {
  handoffRestoreRefusal,
  isSensitiveArtifact,
  safeRelativeArtifactPath,
} from "../managed/session-handoff";
import { evaluateWorkspaceFilesystemAccess } from "../security/access-profile-paths";
import {
  applyAccessProfileToWorkspace,
  resolveEffectiveAccessProfile,
} from "../security/access-profile-resolver";
import { PermissionSettingsManager } from "../security/permission-settings-manager";
import { isPathStrictlyInside } from "../utils/path-containment";

export function contentHash(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

export function checkBatch(files: SharedFile[]) {
  let total = 0;
  for (const { name, hash, text } of files) {
    const data = Buffer.from(text);
    total += data.length;
    if (
      safeRelativeArtifactPath(name) !== name ||
      handoffRestoreRefusal(name) ||
      data.length > 65536 ||
      total > 262144 ||
      data.includes(0) ||
      data.toString("utf8") !== text ||
      isSensitiveArtifact(name, data) ||
      contentHash(text) !== hash
    )
      throw new Error("Cannot share this file.");
  }
}

export function runFiles(workspace: Workspace, task: Pick<Task, "agentConfig">, runId: string) {
  const effective = applyAccessProfileToWorkspace(
    workspace,
    resolveEffectiveAccessProfile({
      task,
      workspace,
      settings: PermissionSettingsManager.loadSettings(),
      adminPolicies: loadPolicies(),
    }),
  );
  function checked(file: string, operation: "read" | "write") {
    const root = path.resolve(workspace.path);
    if (
      !isPathStrictlyInside(root, file) ||
      [workspace, effective].some(
        (w) => evaluateWorkspaceFilesystemAccess(w, file, operation).decision !== "allow",
      )
    )
      throw new Error("Device run folder access denied.");
    return file;
  }

  // Check each component before descending. Neither side follows links, even inside a workspace.
  async function folder(suffix: string, create: boolean) {
    let dir = path.resolve(workspace.path);
    const root = await fs.realpath(dir);
    for (const segment of [...runFolder(runId).split("/"), ...suffix.split("/")]) {
      dir = checked(path.join(dir, segment), create ? "write" : "read");
      if (create) {
        try {
          await fs.mkdir(dir, { mode: 0o700 });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        }
      }
      const stat = await fs.lstat(dir);
      if (
        !stat.isDirectory() ||
        stat.isSymbolicLink() ||
        (await fs.realpath(dir)) !== path.join(root, path.relative(workspace.path, dir))
      )
        throw new Error("Invalid device run directory.");
    }
    return dir;
  }

  async function read(file: string) {
    const before = await fs.lstat(checked(file, "read"));
    if (!before.isFile() || before.nlink !== 1 || before.size > 65536)
      throw new Error("Expected a small regular file.");
    const handle = await fs.open(
      file,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
    );
    try {
      const current = await handle.stat();
      if (
        !current.isFile() ||
        current.nlink !== 1 ||
        current.ino !== before.ino ||
        current.dev !== before.dev
      )
        throw new Error("File changed during sync.");
      const buffer = Buffer.alloc(before.size + 1);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead !== before.size || (await handle.stat()).mtimeMs !== before.mtimeMs)
        throw new Error("File is being updated.");
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  return {
    chunks: chunkedRunFiles(
      { checked, folder, scope: path.resolve(workspace.path, runFolder(runId)) },
      task.agentConfig?.deviceRun?.folders === true,
      task.agentConfig?.deviceRun?.incremental === true,
    ),
    async ensureRunFolders() {
      await folder("outbox", true);
      await folder("inbox", true);
      await folder("outbox", false);
      await folder("inbox", false);
    },
    async collect(known: string[]) {
      const dir = await folder("outbox", false);
      const files: SharedFile[] = [];
      let skipped = false;
      const entries = await fs.opendir(dir);
      let count = 0;
      let total = 0;
      for await (const entry of entries) {
        if (++count > 16) {
          skipped = true;
          break;
        }
        try {
          const name = sharedFile.shape.name.parse(entry.name);
          const data = await read(path.join(dir, name));
          const text = data.toString("utf8");
          const hash = contentHash(text);
          total += data.length;
          if (!Buffer.from(text).equals(data) || total > 262144)
            throw new Error("Unsupported file.");
          checkBatch([{ name, text, hash }]);
          if (!known.includes(contentHash(name + "/" + hash))) files.push({ name, text, hash });
        } catch {
          skipped = true;
        }
      }
      return { files, skipped };
    },
    async deliver(source: number, files: SharedFile[]) {
      checkBatch(files);
      for (const { name, text, hash } of files) {
        const dir = await folder(`inbox/agent-${source}/${hash}`, true);
        const file = checked(path.join(dir, name), "write");
        const temp = checked(path.join(dir, ".incoming-" + randomUUID()), "write");
        // Publish complete immutable revisions only. An edited local copy is never replaced.
        await fs.writeFile(temp, text, { flag: "wx", mode: 0o600 });
        try {
          try {
            await fs.link(temp, file);
          } catch (error) {
            if (
              (error as NodeJS.ErrnoException).code !== "EEXIST" ||
              !(await read(file)).equals(Buffer.from(text))
            )
              throw new Error("Sync conflict.");
          }
        } finally {
          await fs.unlink(temp);
        }
      }
    },
  };
}
