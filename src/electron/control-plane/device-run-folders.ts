import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  folderPath,
  folderRevision,
  RUN_TREE_LIMIT,
  RUN_OUTBOX_BYTES,
  type FolderRevision,
  type FileRevision,
} from "../../shared/device-run";
import {
  handoffRestoreRefusal,
  isSensitiveArtifact,
  safeRelativeArtifactPath,
} from "../managed/session-handoff";
import { containsSecret } from "../memory/sensitive-content";

export interface RunFileAccess {
  checked(file: string, operation: "read" | "write"): string;
  folder(suffix: string, create: boolean): Promise<string>;
}

export class RevisionChanged extends Error {}
type InspectFile = (
  dir: string,
  name: string,
  remaining: number,
) => Promise<Omit<FileRevision, "tree">>;
type Budget = { remaining: number; entries: number; skipped: boolean };

export function checkParent(parent: string) {
  if (
    !folderPath.safeParse(parent).success ||
    safeRelativeArtifactPath(parent) !== parent ||
    handoffRestoreRefusal(parent.toLowerCase()) ||
    parent.split("/").some((part) => isSensitiveArtifact(part, Buffer.alloc(0))) ||
    containsSecret(parent)
  )
    throw new Error("Unsupported shared directory.");
}

// One stable ID covers the paths, empty directories, file sizes and content
// digests. Files sharing a name or content in different folders stay distinct.
export function folderDigest({
  directories,
  entries,
}: Pick<FolderRevision, "directories" | "entries">) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        directories,
        entries.map(({ parent, name, size, hash }) => [parent, name, size, hash]),
      ]),
    )
    .digest("hex");
}

export function checkFolder(manifest: FolderRevision) {
  const { name, directories, entries, hash } = manifest;
  if (
    directories[0] !== name ||
    directories.length + entries.length > RUN_TREE_LIMIT ||
    entries.reduce((sum, e) => sum + e.size, 0) > RUN_OUTBOX_BYTES ||
    folderDigest(manifest) !== hash
  )
    throw new Error("Invalid folder revision.");
  const dirs = new Set<string>();
  const paths = new Set<string>();
  function unique(relative: string) {
    const key = relative.normalize("NFC").toLowerCase();
    if (paths.has(key)) throw new Error("Conflicting folder paths.");
    paths.add(key);
  }
  for (const dir of directories) {
    checkParent(dir);
    if (dir !== name && !dirs.has(path.posix.dirname(dir))) throw new Error("Missing parent.");
    unique(dir);
    dirs.add(dir);
  }
  for (const item of entries) {
    if (!dirs.has(item.parent)) throw new Error("Missing directory.");
    unique(item.parent + "/" + item.name);
  }
}

export function runFolders(access: RunFileAccess, inspectFile: InspectFile) {
  const { checked, folder } = access;
  async function snapshot(base: string, name: string, budget: Budget, strict = false) {
    const directories: string[] = [];
    const entries: FolderRevision["entries"] = [];
    const root = await folder(base, false);
    const visit = async (relative: string, dir: string): Promise<void> => {
      directories.push(relative);
      const before = await fs.lstat(dir, { bigint: true });
      const children = await fs.opendir(dir);
      for await (const entry of children) {
        if (++budget.entries > RUN_TREE_LIMIT) throw new Error("Too many folder entries.");
        if (entry.isDirectory()) {
          const child = relative + "/" + entry.name;
          let childDir;
          try {
            checkParent(child);
            childDir = await folder(base + child.slice(name.length), false);
          } catch (error) {
            if (strict) throw error;
            budget.skipped = true;
            continue;
          }
          await visit(child, childDir);
        } else {
          try {
            const file = await inspectFile(dir, entry.name, budget.remaining);
            entries.push({ ...file, parent: relative });
            budget.remaining -= file.size;
          } catch (error) {
            if (strict || error instanceof RevisionChanged) throw error;
            budget.skipped = true;
          }
        }
      }
      const after = await fs.lstat(dir, { bigint: true });
      if (before.ino !== after.ino || before.ctimeNs !== after.ctimeNs)
        throw new RevisionChanged("Folder changed during inspection.");
    };
    await visit(name, root);
    directories.sort();
    entries.sort((a, b) => (a.parent + "/" + a.name < b.parent + "/" + b.name ? -1 : 1));
    const manifest = { name, hash: folderDigest({ directories, entries }), directories, entries };
    checkFolder(manifest);
    return manifest;
  }

  async function locate(source: number, hash: string, name: string) {
    const prefix = `inbox/agent-${source}/${hash}`;
    const base = await folder(prefix, true);
    const dest = checked(path.join(base, name), "write");
    let published = false;
    try {
      const stat = await fs.lstat(dest);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Folder conflict.");
      published = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const suffix = prefix + "/" + (published ? name : ".incoming-folder");
    return { suffix, published, dest };
  }

  async function receiveDir(
    source: number,
    tree: NonNullable<FileRevision["tree"]>,
    fileName: string,
  ) {
    checkParent(tree.parent);
    const [root, ...parts] = tree.parent.split("/");
    const { suffix, published, dest } = await locate(source, tree.hash, root);
    checked(path.join(dest, ...parts, fileName), "write");
    const dir = await folder([suffix, ...parts].join("/"), !published);
    return { dir, published };
  }

  // Publish only a complete tree. Replays inspect an existing copy without
  // modifying it, even if a user deleted or edited one of the files.
  async function publish(source: number, raw: FolderRevision) {
    const manifest = folderRevision.parse(raw);
    checkFolder(manifest);
    const { name, hash } = manifest;
    const { suffix, published, dest } = await locate(source, hash, name);
    for (const dir of manifest.directories) {
      const relative = dir.slice(name.length);
      checked(dest + relative, "write");
      await folder(suffix + relative, !published);
    }
    for (const file of manifest.entries)
      checked(path.join(dest + file.parent.slice(name.length), file.name), "write");
    const current = await snapshot(
      suffix,
      name,
      { remaining: RUN_OUTBOX_BYTES, entries: 1, skipped: false },
      true,
    );
    if (current.hash !== hash) throw new Error("Incomplete or edited folder.");
    if (!published) {
      const stage = await folder(suffix, false);
      if ((await locate(source, hash, name)).published) throw new Error("Folder conflict.");
      await fs.rename(stage, dest);
    }
  }
  return { snapshot, receiveDir, publish };
}
