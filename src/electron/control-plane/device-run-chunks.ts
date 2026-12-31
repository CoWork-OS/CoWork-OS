import { createHash } from "node:crypto";
import { constants, promises as fs, type BigIntStats } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import {
  fileRevision,
  RUN_CHUNK_BYTES,
  RUN_FILE_BYTES,
  runLimits,
  type ReusePlan,
  RUN_TREE_LIMIT,
  type FolderRevision,
  type FileChunk,
  type FileRevision,
} from "../../shared/device-run";
import {
  handoffRestoreRefusal,
  isSensitiveArtifact,
  safeRelativeArtifactPath,
} from "../managed/session-handoff";
import { containsSecret } from "../memory/sensitive-content";

import { checkParent, runFolders, RevisionChanged, type RunFileAccess } from "./device-run-folders";

type Index = { stamp: string; hash: string; parts: string[]; positions?: Map<string, number> };
const indexes = new Map<string, Index>();
// Only digest metadata is cached. Eviction or a host restart is safe. A
// reconnect negotiates a fresh plan against the staged file's durable length.
const plans = new Map<string, ReusePlan & { hash: string }>();
function remember<T extends { parts: string[] }>(cache: Map<string, T>, key: string, value: T) {
  cache.delete(key);
  cache.set(key, value);
  let count = 0;
  for (const entry of cache.values()) count += entry.parts.length;
  while (cache.size > RUN_TREE_LIMIT * 2 || count > 131072) {
    const [old, entry] = cache.entries().next().value!;
    count -= entry.parts.length;
    cache.delete(old);
  }
}
// Only published paths from the same workspace, run and sending agent are
// eligible for reuse. Every hit goes through the normal file and policy checks.
type Published = { dir: string; name: string };
const publishedFiles = new Map<string, Published>();
const receiving = new Set<string>();
const noFollow = (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

function checkName(name: string) {
  if (
    !fileRevision.shape.name.safeParse(name).success ||
    safeRelativeArtifactPath(name) !== name ||
    handoffRestoreRefusal(name) ||
    isSensitiveArtifact(name, Buffer.alloc(0)) ||
    containsSecret(name)
  )
    throw new Error("Unsupported shared file.");
}

function stamp(stat: BigIntStats, links: 1n | 2n = 1n) {
  if (!stat.isFile() || stat.nlink !== links || stat.size > BigInt(RUN_FILE_BYTES))
    throw new Error("Expected a regular file within the transfer limit.");
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join("/");
}

async function part(handle: FileHandle, offset: number, size: number) {
  const data = Buffer.alloc(Math.min(size - offset, RUN_CHUNK_BYTES));
  let used = 0;
  while (used < data.length) {
    const { bytesRead } = await handle.read(data, used, data.length - used, offset + used);
    if (!bytesRead) throw new RevisionChanged("File changed during transfer.");
    used += bytesRead;
  }
  return data;
}

// Inspect the whole revision before disclosing its first byte. Only hashes and
// file identity survive the pass. Carry text across chunk boundaries for the
// credential detector. Compressed or encrypted contents cannot be inspected.
async function index(handle: FileHandle, stat: BigIntStats, links: 1n | 2n = 1n): Promise<Index> {
  const id = stamp(stat, links);
  const hash = createHash("sha256");
  const parts: string[] = [];
  let tail = Buffer.alloc(0);
  for (let offset = 0; offset < Number(stat.size); offset += RUN_CHUNK_BYTES) {
    const data = await part(handle, offset, Number(stat.size));
    const window = Buffer.concat([tail, data]);
    if (containsSecret(window.toString("utf8"))) throw new Error("Cannot share sensitive data.");
    tail = window.subarray(-4096);
    hash.update(data);
    parts.push(sha(data));
  }
  if (stamp(await handle.stat({ bigint: true }), links) !== id)
    throw new RevisionChanged("File changed during inspection.");
  return { stamp: id, hash: hash.digest("hex"), parts };
}

export function decodePart(file: FileRevision, chunk: FileChunk) {
  const { offset, data, hash } = chunk;
  const bytes = Buffer.from(data, "base64");
  if (
    offset % RUN_CHUNK_BYTES !== 0 ||
    offset >= file.size ||
    bytes.length !== Math.min(file.size - offset, RUN_CHUNK_BYTES) ||
    bytes.toString("base64") !== data ||
    sha(bytes) !== hash
  )
    throw new Error("Invalid file chunk.");
  return bytes;
}

async function writePart(handle: FileHandle, offset: number, data: Buffer) {
  let written = 0;
  while (written < data.length) {
    const result = await handle.write(data, written, data.length - written, offset + written);
    if (!result.bytesWritten) throw new Error("Incomplete file write.");
    written += result.bytesWritten;
  }
  return offset + written;
}

export function chunkedRunFiles(
  access: RunFileAccess & { scope: string },
  recursive: boolean,
  incremental: boolean,
) {
  const { checked, folder } = access;
  const { file: maxBytes, total } = runLimits(recursive, incremental);
  const cacheKey = (source: number, hash: string) => JSON.stringify([access.scope, source, hash]);
  function rememberFile(source: number, file: FileRevision) {
    if (!incremental || !file.size) return;
    const key = cacheKey(source, file.hash);
    publishedFiles.delete(key);
    const dir =
      "inbox/agent-" +
      source +
      "/" +
      (file.tree ? file.tree.hash + "/" + file.tree.parent : file.hash);
    publishedFiles.set(key, { dir, name: file.name });
    if (publishedFiles.size > RUN_TREE_LIMIT * 2)
      publishedFiles.delete(publishedFiles.keys().next().value!);
  }
  function checkFile(file: FileRevision) {
    checkName(file.name);
    if (file.size > maxBytes || (file.tree && !recursive))
      throw new Error("File outside this run's scope.");
    if (file.tree) checkParent(file.tree.parent);
  }
  async function regular(file: string, write = false) {
    const before = await fs.lstat(checked(file, "read"), { bigint: true });
    const expected = stamp(before);
    if (write) checked(file, "write");
    const handle = await fs.open(file, noFollow | (write ? constants.O_RDWR : constants.O_RDONLY));
    try {
      const stat = await handle.stat({ bigint: true });
      if (stamp(stat) !== expected) throw new RevisionChanged("File changed before opening.");
      return { handle, stat };
    } catch (error) {
      await handle.close();
      throw error;
    }
  }

  async function inspect(file: string, handle: FileHandle, stat: BigIntStats) {
    const cached = indexes.get(file);
    if (cached?.stamp === stamp(stat)) return cached;
    const result = await index(handle, stat);
    remember(indexes, file, result);
    return result;
  }

  async function inspectFile(dir: string, name: string, remaining: number) {
    checkName(name);
    const file = path.join(dir, name);
    const { handle, stat } = await regular(file);
    try {
      const size = Number(stat.size);
      if (size > Math.min(maxBytes, remaining)) throw new Error("Outbox size exceeded.");
      const { hash } = await inspect(file, handle, stat);
      return { name, hash, size };
    } finally {
      await handle.close();
    }
  }

  const trees = runFolders(access, inspectFile);
  async function collect(known: string[]) {
    const dir = await folder("outbox", false);
    const revisions: FileRevision[] = [];
    const folders: FolderRevision[] = [];
    const children = await fs.opendir(dir);
    const budget = {
      remaining: total,
      entries: 0,
      skipped: false,
    };
    let count = 0;
    for await (const entry of children) {
      if (++count > 16 || ++budget.entries > RUN_TREE_LIMIT) {
        budget.skipped = true;
        break;
      }
      try {
        const name = entry.name;
        if (recursive && entry.isDirectory()) {
          checkParent(name);
          const tree = await trees.snapshot("outbox/" + name, name, budget);
          if (!known.includes(sha(name + "/" + tree.hash))) folders.push(tree);
        } else {
          const file = await inspectFile(dir, name, budget.remaining);
          budget.remaining -= file.size;
          if (!known.includes(sha(name + "/" + file.hash))) revisions.push(file);
        }
      } catch (error) {
        if (error instanceof RevisionChanged) throw error;
        budget.skipped = true;
      }
    }
    return { files: [], revisions, ...(recursive ? { folders } : {}), skipped: budget.skipped };
  }

  async function withSource<T>(
    file: FileRevision,
    fn: (handle: FileHandle, info: Index) => Promise<T>,
  ) {
    checkFile(file);
    const src = path.join(
      await folder(file.tree ? "outbox/" + file.tree.parent : "outbox", false),
      file.name,
    );
    const { handle, stat } = await regular(src);
    try {
      const info = await inspect(src, handle, stat);
      if (Number(stat.size) !== file.size || info.hash !== file.hash)
        throw new Error("Revision changed.");
      return await fn(handle, info);
    } finally {
      await handle.close();
    }
  }

  async function describe(file: FileRevision) {
    if (!incremental || !recursive) throw new Error("Incremental sync unavailable.");
    return withSource(file, async (_, info) => info.parts);
  }

  async function read(file: FileRevision, offset: number): Promise<FileChunk> {
    if (offset % RUN_CHUNK_BYTES !== 0 || offset >= file.size)
      throw new Error("Invalid file offset.");
    return withSource(file, async (handle, info) => {
      const data = await part(handle, offset, file.size);
      const hash = sha(data);
      if (
        hash !== info.parts[offset / RUN_CHUNK_BYTES] ||
        stamp(await handle.stat({ bigint: true })) !== info.stamp
      )
        throw new RevisionChanged("File changed during transfer.");
      return { offset, hash, data: data.toString("base64") };
    });
  }

  // A plan describes blocks from the same relative path. A renamed file can
  // instead be copied in full, after verifying the previous content digest.
  async function copyMatches(
    source: number,
    file: FileRevision,
    plan: ReusePlan | Published,
    target: FileHandle,
    offset: number,
  ) {
    let previous;
    try {
      const prefix =
        "dir" in plan
          ? plan.dir
          : `inbox/agent-${source}/${plan.basis}` + (file.tree ? "/" + file.tree.parent : "");
      const dir = await folder(prefix, false);
      const src = path.join(dir, "name" in plan ? plan.name : file.name);
      previous = { src, ...(await regular(src)) };
    } catch {
      return offset;
    }
    const { handle, stat, src } = previous;
    try {
      const info = await inspect(src, handle, stat).catch(() => undefined);
      if (!info) return offset;
      if ("dir" in plan && (info.hash !== file.hash || Number(stat.size) !== file.size))
        return offset;
      const parts = "parts" in plan ? plan.parts : info.parts;
      info.positions ??= new Map(info.parts.map((hash, i) => [hash, i * RUN_CHUNK_BYTES]));
      while (offset < file.size) {
        const expected = parts[offset / RUN_CHUNK_BYTES];
        const position = info.positions.get(expected);
        if (position === undefined) break;
        const data = await part(handle, position, Number(stat.size));
        if (data.length !== Math.min(file.size - offset, RUN_CHUNK_BYTES) || sha(data) !== expected)
          break;
        offset = await writePart(target, offset, data);
      }
      return offset;
    } finally {
      await handle.close();
    }
  }

  // A crash between link and unlink leaves two names for the published
  // inode. Only finish that exact pair, after verifying the whole revision.
  async function finishPublication(
    dest: string,
    temp: string,
    file: FileRevision,
    before: BigIntStats,
  ) {
    const expected = stamp(before, 2n);
    async function checkPair() {
      for (const name of [dest, temp]) {
        const stat = await fs.lstat(checked(name, "read"), { bigint: true });
        if (stamp(stat, 2n) !== expected) throw new Error("Sync conflict.");
      }
    }
    if (before.size !== BigInt(file.size)) throw new Error("Sync conflict.");
    await checkPair();
    const handle = await fs.open(dest, noFollow | constants.O_RDONLY);
    try {
      const current = await handle.stat({ bigint: true });
      if (stamp(current, 2n) !== expected || (await index(handle, current, 2n)).hash !== file.hash)
        throw new Error("Sync conflict.");
      await checkPair();
      await fs.unlink(checked(temp, "write"));
      stamp(await handle.stat({ bigint: true }));
      return true;
    } finally {
      await handle.close();
    }
  }

  async function existing(dest: string, file: FileRevision, temp?: string) {
    let before;
    try {
      before = await fs.lstat(checked(dest, "read"), { bigint: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
    if (temp && before.nlink === 2n) return finishPublication(dest, temp, file, before);
    const { handle, stat } = await regular(dest);
    try {
      if (Number(stat.size) !== file.size || (await inspect(dest, handle, stat)).hash !== file.hash)
        throw new Error("Sync conflict.");
      return true;
    } finally {
      await handle.close();
    }
  }

  // An empty request negotiates the next offset. The destination itself is the
  // durable receipt after publication, including when the final reply is lost.
  async function receive(source: number, file: FileRevision, chunk?: FileChunk, reuse?: ReusePlan) {
    checkFile(file);
    if (
      reuse &&
      (!recursive ||
        !incremental ||
        chunk ||
        reuse.parts.length !== Math.ceil(file.size / RUN_CHUNK_BYTES))
    )
      throw new Error("Invalid incremental sync plan.");
    const data = chunk && decodePart(file, chunk);
    const { dir, published } = file.tree
      ? await trees.receiveDir(source, file.tree, file.name)
      : { dir: await folder(`inbox/agent-${source}/${file.hash}`, true), published: false };
    const dest = checked(path.join(dir, file.name), "write");
    const temp = checked(path.join(dir, ".incoming-" + sha(file.name)), "write");
    if (receiving.has(temp)) throw new Error("Transfer in progress.");
    receiving.add(temp);
    try {
      if (await existing(dest, file, published ? undefined : temp)) {
        if (!file.tree || published) rememberFile(source, file);
        return { offset: file.size, complete: true };
      }
      const cached =
        incremental && !chunk && file.size
          ? publishedFiles.get(cacheKey(source, file.hash))
          : undefined;
      if (published) throw new Error("File missing from a published folder.");
      if (!chunk) {
        plans.delete(temp);
        // Reusing blocks saves bandwidth but the new revision still needs its
        // own space. Some network volumes cannot report available capacity.
        if (incremental && file.size) {
          const space = await fs.statfs(dir, { bigint: true }).catch(() => undefined);
          if (space && space.blocks > 0n) {
            const staged = await fs.lstat(temp, { bigint: true }).catch(() => undefined);
            const have = staged?.isFile() && staged.size <= BigInt(file.size) ? staged.size : 0n;
            if (space.bavail * space.bsize < BigInt(file.size) - have)
              return { offset: 0, complete: false, lowSpace: true as const };
          }
        }
      }
      if (reuse) remember(plans, temp, { ...reuse, hash: file.hash });
      const plan = incremental ? plans.get(temp) : undefined;
      let current;
      try {
        current = await regular(temp, true);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        if (!data && !reuse && !cached && file.size) return { offset: 0, complete: false };
        checked(temp, "read");
        const handle = await fs.open(temp, "wx+", 0o600);
        try {
          current = { handle, stat: await handle.stat({ bigint: true }) };
          stamp(current.stat);
        } catch (error) {
          await handle.close();
          throw error;
        }
      }
      const { handle, stat } = current;
      let offset = Number(stat.size);
      let reused = 0;
      try {
        // A crash mid-write can leave a short final chunk. Resume at the last
        // full boundary. Never touch an already published version.
        if (offset > file.size || (offset !== file.size && offset % RUN_CHUNK_BYTES)) {
          offset = offset > file.size ? 0 : offset - (offset % RUN_CHUNK_BYTES);
          await handle.truncate(offset);
        }
        if (chunk && data && offset === chunk.offset)
          offset = await writePart(handle, offset, data);
        if (cached && offset === 0) {
          offset = await copyMatches(source, file, cached, handle, 0);
          reused = offset;
        }
        if (plan?.hash === file.hash && offset < file.size) {
          const end = await copyMatches(source, file, plan, handle, offset);
          reused += end - offset;
          offset = end;
        }
        if (offset < file.size) return { offset, complete: false, ...(reused ? { reused } : {}) };
        await handle.sync();
        const final = await handle.stat({ bigint: true });
        if (Number(final.size) !== file.size || (await index(handle, final)).hash !== file.hash) {
          await handle.truncate(0);
          throw new Error("File checksum mismatch.");
        }
        if (stamp(await fs.lstat(temp, { bigint: true })) !== stamp(final))
          throw new Error("Staged file changed.");
      } finally {
        await handle.close();
      }
      // The hard link publishes all bytes at once and fails if a local copy exists.
      await fs.link(temp, dest);
      await fs.unlink(temp);
      if (!file.tree) rememberFile(source, file);
      plans.delete(temp);
      return { offset: file.size, complete: true, ...(reused ? { reused } : {}) };
    } finally {
      receiving.delete(temp);
    }
  }
  async function publish(source: number, manifest: FolderRevision) {
    if (!recursive) throw new Error("Folder sync unavailable.");
    if (
      manifest.entries.some((e) => e.size > maxBytes) ||
      manifest.entries.reduce((sum, e) => sum + e.size, 0) > total
    )
      throw new Error("Folder outside this run's scope.");
    await trees.publish(source, manifest);
    for (const { parent, ...entry } of manifest.entries)
      rememberFile(source, { ...entry, tree: { hash: manifest.hash, parent } });
  }
  return { collect, describe, read, receive, publish };
}
