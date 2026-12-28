import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import {
  DEVICE_RUN as rpc,
  DEVICE_RUN_COORDINATOR as local,
  RUN_CHUNK_BYTES,
  RUN_FILE_BYTES,
  FLAT_FILE_BYTES,
  FOLDER_FILE_BYTES,
  chunkOffset,
  fileRevision,
  folderPath,
} from "../../../shared/device-run";
import { DeviceRunCoordinator } from "../device-run-coordinator";
import { contentHash, runFiles } from "../device-run-files";

let root: string;
const runId = randomUUID();
const ref = { runId };
const members = ["one", "two", "three"].map((deviceId) => ({
  deviceId,
  workspaceId: randomUUID(),
  prompt: "Share reports",
  executionMode: "execute",
}));
const ids = members.map(() => randomUUID());
const group = { ...ref, members, sync: true, migrate: false, chunked: true };
const sample = Buffer.alloc(RUN_CHUNK_BYTES * 2 + 37);
for (let i = 0; i < sample.length; i++) sample[i] = i % 256;
const memberDir = (i: number) => path.join(root, members[i].deviceId, "CoWork-Runs", runId);
const out = (name: string) => path.join(memberDir(0), "outbox", name);
const inbox = (i: number, file: { hash: string; name: string }) =>
  path.join(memberDir(i), "inbox", "agent-1", file.hash, file.name);
function files(i: number, folders = false, incremental = false) {
  const member = members[i];
  return runFiles(
    {
      id: member.workspaceId,
      name: member.deviceId,
      path: path.join(root, member.deviceId),
      createdAt: Date.now(),
      permissions: { read: true, write: true, delete: false, shell: false, network: false },
    },
    {
      agentConfig: {
        deviceRun: {
          slot: i + 1,
          sync: true,
          chunked: true,
          migrate: false,
          groupId: runId,
          ...(incremental ? { incremental: true as const } : {}),
          ...(folders ? { folders: true as const } : {}),
        },
      },
    },
    runId,
  );
}
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "device-run-chunks-"));
  vi.stubEnv("COWORK_USER_DATA_DIR", root);
  for (const [i, m] of members.entries()) {
    fs.mkdirSync(path.join(root, m.deviceId));
    await files(i).ensureRunFolders();
  }
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

it("resumes each destination at its own durable offset after a dropped acknowledgement and coordinator restart", async () => {
  fs.writeFileSync(out("output.bin"), sample);
  const [file] = (await files(0).chunks.collect([])).revisions;
  const reads: number[] = [];
  let drop = true;
  const send = vi.fn(async (device: string, method: string, params) => {
    const i = members.findIndex((m) => m.deviceId === device);
    const host = files(i).chunks;
    if (method === rpc.exchange)
      return {
        ...(await host.collect(params.known)),
        taskId: ids[i],
        status: "completed",
        eligible: false,
      };
    if (method === rpc.readChunk) {
      reads.push(params.offset);
      return host.read(params.file, params.offset);
    }
    if (method === rpc.receiveChunk) {
      const result = await host.receive(params.source, params.file, params.chunk);
      if (i === 2 && params.chunk && drop) {
        drop = false;
        throw new Error("Dropped reply");
      }
      return result;
    }
    throw new Error("Unexpected request");
  });
  const first = new DeviceRunCoordinator(send);
  first.command(local.watch, group);
  await first.tick(runId);
  expect(reads).toEqual([0, RUN_CHUNK_BYTES, 2 * RUN_CHUNK_BYTES]);
  expect(fs.readFileSync(inbox(1, file)).equals(sample)).toBe(true);
  expect(fs.existsSync(inbox(2, file))).toBe(false);
  expect(first.command(local.inspect, ref)).toMatchObject({ state: "active", delivered: 0 });
  first.close();
  reads.length = 0;
  const resumed = new DeviceRunCoordinator(send);
  await resumed.tick(runId);
  expect(reads).toEqual([RUN_CHUNK_BYTES, 2 * RUN_CHUNK_BYTES]);
  expect(fs.readFileSync(inbox(2, file)).equals(sample)).toBe(true);
  expect(resumed.command(local.inspect, ref)).toMatchObject({ state: "finished", delivered: 1 });
  expect(fs.readdirSync(path.dirname(inbox(2, file)))).toEqual([file.name]);
});

it("finishes an interrupted publication without resending the file", async () => {
  fs.writeFileSync(out("report.csv"), "example");
  const source = files(0, true, true).chunks;
  const [file] = (await source.collect([])).revisions;
  const dest = inbox(1, file);
  const temp = path.join(path.dirname(dest), ".incoming-" + contentHash(file.name));
  // Recreate a worker exit after the final link and before staging cleanup.
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(out(file.name), temp);
  fs.linkSync(temp, dest);
  expect(await files(1, true, true).chunks.receive(1, file)).toEqual({
    offset: file.size,
    complete: true,
  });
  expect(fs.statSync(dest).nlink).toBe(1);
  expect(fs.readFileSync(dest, "utf8")).toBe("example");
  expect(fs.existsSync(temp)).toBe(false);
});

it("recovers a nested file linked just before an interrupted folder publication", async () => {
  fs.mkdirSync(out("Reports/sub"), { recursive: true });
  fs.writeFileSync(out("Reports/sub/sample.txt"), "complete");
  const [manifest] = (await files(0, true, true).chunks.collect([])).folders!;
  const { parent, ...entry } = manifest.entries[0];
  const file = { ...entry, tree: { hash: manifest.hash, parent } };
  const stage = path.join(path.dirname(inbox(1, manifest)), ".incoming-folder", "sub");
  fs.mkdirSync(stage, { recursive: true });
  const temp = path.join(stage, ".incoming-" + contentHash(file.name));
  fs.copyFileSync(out("Reports/sub/sample.txt"), temp);
  fs.linkSync(temp, path.join(stage, file.name));
  const target = files(1, true, true).chunks;
  expect(await target.receive(1, file)).toEqual({ offset: file.size, complete: true });
  await target.publish(1, manifest);
  expect(fs.readFileSync(path.join(inbox(1, manifest), "sub", file.name), "utf8")).toBe("complete");
});

it("leaves unrelated links, extra links and modified staging pairs untouched", async () => {
  fs.writeFileSync(out("report.csv"), "example");
  const [file] = (await files(0, true, true).chunks.collect([])).revisions;
  const dest = inbox(1, file);
  const temp = path.join(path.dirname(dest), ".incoming-" + contentHash(file.name));
  const other = path.join(root, "other");
  const target = files(1, true, true).chunks;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(out(file.name), dest);
  fs.linkSync(dest, other);
  await expect(target.receive(1, file)).rejects.toThrow();
  expect(fs.statSync(other).nlink).toBe(2);
  fs.linkSync(dest, temp);
  await expect(target.receive(1, file)).rejects.toThrow();
  expect(fs.statSync(temp).nlink).toBe(3);
  fs.unlinkSync(other);
  fs.writeFileSync(dest, "changed");
  await expect(target.receive(1, file)).rejects.toThrow("conflict");
  expect(fs.statSync(dest).nlink).toBe(2);
  expect(fs.readFileSync(temp, "utf8")).toBe("changed");
});

it("checks chunk and final hashes, rejects a stale source, and preserves edits", async () => {
  fs.writeFileSync(out("test.png"), sample);
  const a = files(0).chunks,
    b = files(1).chunks;
  const [file] = (await a.collect([])).revisions;
  const first = await a.read(file, 0);
  await expect(b.receive(1, file, { ...first, hash: "0".repeat(64) })).rejects.toThrow(
    "Invalid file chunk",
  );
  await expect(b.receive(1, file, { ...first, offset: 1 })).rejects.toThrow("Invalid file chunk");
  const wrong = { ...file, hash: "0".repeat(64) };
  await b.receive(1, wrong, first);
  await b.receive(1, wrong, await a.read(file, RUN_CHUNK_BYTES));
  await expect(b.receive(1, wrong, await a.read(file, RUN_CHUNK_BYTES * 2))).rejects.toThrow(
    "checksum",
  );
  expect(fs.existsSync(inbox(1, wrong))).toBe(false);
  expect(await b.receive(1, wrong)).toEqual({ offset: 0, complete: false });
  await b.receive(1, file, first);
  expect(await b.receive(1, file, first)).toEqual({ offset: RUN_CHUNK_BYTES, complete: false });
  fs.writeFileSync(out(file.name), "new content");
  await expect(a.read(file, RUN_CHUNK_BYTES)).rejects.toThrow("changed");
  fs.writeFileSync(inbox(1, file), "local edits");
  await expect(b.receive(1, file)).rejects.toThrow("conflict");
  expect(fs.readFileSync(inbox(1, file), "utf8")).toBe("local edits");
});

it("handles empty files and rejects oversize, reserved, credential and linked files", async () => {
  fs.writeFileSync(out("empty.csv"), "");
  fs.writeFileSync(out("credentials.json"), "{}");
  fs.writeFileSync(out("CON.bin"), "");
  fs.writeFileSync(out("AGENTS.md"), "");
  fs.writeFileSync(out("oversize.zip"), "");
  fs.truncateSync(out("oversize.zip"), RUN_FILE_BYTES + 1);
  fs.writeFileSync(out("runner.exe"), sample);
  fs.writeFileSync(path.join(root, "other"), sample);
  fs.symlinkSync(path.join(root, "other"), out("link.pdf"));
  fs.linkSync(path.join(root, "other"), out("hard.bin"));
  const batch = await files(0).chunks.collect([]);
  expect(batch.skipped).toBe(true);
  expect(batch.revisions.map((r) => r.name)).toEqual(["empty.csv"]);
  const file = batch.revisions[0];
  expect(await files(1).chunks.receive(1, file)).toEqual({ offset: 0, complete: true });
  expect(fs.statSync(inbox(1, file)).size).toBe(0);
  await expect(files(1).chunks.receive(1, { ...file, name: "../test.bin" })).rejects.toThrow();
  await expect(files(1).chunks.receive(1, { ...file, name: "credentials.json" })).rejects.toThrow();
});

it("publishes each complete folder as a revision and recovers an interrupted file without replacing an earlier copy", async () => {
  const base = out("Report");
  fs.mkdirSync(path.join(base, "A", "Empty"), { recursive: true });
  fs.mkdirSync(path.join(base, "B"));
  fs.writeFileSync(path.join(base, "A", "results.bin"), sample);
  fs.writeFileSync(path.join(base, "B", "results.bin"), "other");
  fs.writeFileSync(path.join(base, "B", "empty.txt"), "");
  fs.mkdirSync(out("No files"));
  const [first, second] = members;
  const settings = { ...group, folders: true, members: [first, second] };
  let drop = true;
  const offsets: number[] = [];
  const request = vi.fn(async (device: string, method: string, params) => {
    const i = members.findIndex((m) => m.deviceId === device);
    const host = files(i, true).chunks;
    if (method === rpc.exchange)
      return {
        ...(await host.collect(params.known)),
        taskId: ids[i],
        status: "executing",
        eligible: false,
      };
    if (method === rpc.readChunk) {
      if (params.file.tree.parent === "Report/A") offsets.push(params.offset);
      return host.read(params.file, params.offset);
    }
    if (method === rpc.receiveChunk) {
      const response = await host.receive(params.source, params.file, params.chunk);
      if (drop && params.chunk) {
        drop = false;
        throw new Error("Missing acknowledgement");
      }
      return response;
    }
    if (method === rpc.publishFolder) {
      await host.publish(params.source, params.manifest);
      return { received: true };
    }
    throw new Error("Unexpected request");
  });
  const manifests = (await files(0, true).chunks.collect([])).folders!;
  const original = manifests.find((m) => m.name === "Report")!;
  const version = inbox(1, original);
  const c = new DeviceRunCoordinator(request);
  c.command(local.watch, settings);
  await c.tick(runId);
  expect(fs.existsSync(version)).toBe(false);
  expect(
    fs.readdirSync(
      inbox(
        1,
        manifests.find((m) => m.name === "No files")!,
      ),
    ),
  ).toEqual([]);
  c.close();
  const resumed = new DeviceRunCoordinator(request);
  await resumed.tick(runId);
  expect(offsets).toEqual([0, RUN_CHUNK_BYTES, 2 * RUN_CHUNK_BYTES]);
  expect(fs.readdirSync(path.join(version, "A", "Empty"))).toEqual([]);
  expect(fs.readFileSync(path.join(version, "A", "results.bin")).equals(sample)).toBe(true);
  expect(fs.readFileSync(path.join(version, "B", "results.bin"), "utf8")).toBe("other");
  expect(fs.statSync(path.join(version, "B", "empty.txt")).size).toBe(0);
  expect(resumed.command(local.inspect, ref)).toMatchObject({ delivered: 2 });
  await resumed.tick(runId);
  expect(resumed.command(local.inspect, ref)).toMatchObject({ delivered: 2 });
  fs.writeFileSync(path.join(version, "B", "results.bin"), "local edit");
  await expect(files(1, true).chunks.publish(1, original)).rejects.toThrow("edited folder");
  fs.writeFileSync(path.join(base, "B", "results.bin"), "changed");
  await resumed.tick(runId);
  const next = (await files(0, true).chunks.collect([])).folders!.find((m) => m.name === "Report")!;
  expect(next.hash).not.toEqual(original.hash);
  expect(fs.readFileSync(path.join(inbox(1, next), "B", "results.bin"), "utf8")).toBe("changed");
  expect(fs.readFileSync(path.join(version, "B", "results.bin"), "utf8")).toBe("local edit");
});

it("checks each path component, skips hidden and linked directories and rejects redirected reads", async () => {
  fs.mkdirSync(out("Bundle/data"), { recursive: true });
  fs.mkdirSync(out("Bundle/.git"));
  fs.mkdirSync(out("Bundle/node_modules"));
  fs.symlinkSync(root, out("Bundle/other"), "dir");
  fs.writeFileSync(out("Bundle/data/output.csv"), "data");
  fs.writeFileSync(out("Bundle/AGENTS.md"), "ignored");
  const host = files(0, true).chunks;
  const batch = await host.collect([]);
  expect(batch.skipped).toBe(true);
  const manifest = batch.folders![0];
  expect(manifest.directories).toEqual(["Bundle", "Bundle/data"]);
  expect(manifest.entries).toHaveLength(1);
  const { parent, ...entry } = manifest.entries[0];
  const file = { ...entry, tree: { parent, hash: manifest.hash } };
  fs.renameSync(out("Bundle/data"), out("moved"));
  fs.symlinkSync(out("moved"), out("Bundle/data"), "dir");
  await expect(host.read(file, 0)).rejects.toThrow("directory");
  for (const name of [
    "../out",
    "Bundle/../else",
    "/root",
    "Bundle//path",
    "C:/Users",
    "a\\b",
    "a/.git",
    "a/".repeat(16) + "b",
  ]) {
    expect(folderPath.safeParse(name).success).toBe(false);
  }
  await expect(
    files(1, true).chunks.publish(1, { ...manifest, directories: ["Bundle", "Else"] }),
  ).rejects.toThrow();
  await expect(files(1, true).chunks.publish(1, manifest)).rejects.toThrow("Incomplete");
  expect(fs.existsSync(inbox(1, manifest))).toBe(false);
});

it("retains old run boundaries and accepts offsets through 8 GiB only on incremental runs", async () => {
  fs.mkdirSync(out("Nested"));
  fs.writeFileSync(out("Nested/draft.md"), "nested");
  expect((await files(0).chunks.collect([])).folders).toBeUndefined();
  const old = files(1).chunks;
  const manifest = (await files(0, true).chunks.collect([])).folders![0];
  await expect(old.publish(1, manifest)).rejects.toThrow("unavailable");
  const file = { name: "large.bin", size: FLAT_FILE_BYTES + 1, hash: "b".repeat(64) };
  await expect(old.receive(1, file)).rejects.toThrow("scope");
  expect(RUN_FILE_BYTES).toBe(8 * 1024 ** 3);
  expect(chunkOffset.parse(RUN_FILE_BYTES)).toBe(RUN_FILE_BYTES);
  expect(chunkOffset.safeParse(RUN_FILE_BYTES + 1).success).toBe(false);
  await expect(
    files(1, true).chunks.receive(1, { ...file, size: FOLDER_FILE_BYTES + 1 }),
  ).rejects.toThrow("scope");
  await expect(
    files(1, true).chunks.receive(1, file, undefined, { basis: file.hash, parts: [] }),
  ).rejects.toThrow("plan");
  expect(fileRevision.safeParse({ ...file, size: RUN_FILE_BYTES + 1 }).success).toBe(false);
  expect(
    await files(1, true, true).chunks.receive(1, { ...file, size: RUN_FILE_BYTES }),
  ).toMatchObject({
    offset: 0,
    complete: false,
  });
});

it("sends only missing chunks per recipient across paused and restarted folder sync", async () => {
  const size = RUN_CHUNK_BYTES;
  const data = Buffer.concat([
    Buffer.alloc(size, 1),
    Buffer.alloc(size, 2),
    Buffer.alloc(size, 3),
    Buffer.from("tail"),
  ]);
  fs.mkdirSync(out("Notes/assets"), { recursive: true });
  fs.writeFileSync(out("Notes/assets/media.bin"), data);
  fs.writeFileSync(out("Notes/results.md"), "unchanged");
  const original = (await files(0, true, true).chunks.collect([])).folders![0];
  const sent: [number, string, number][] = [];
  const reads: number[] = [];
  let offline = false;
  const send = vi.fn(async (device: string, method: string, params) => {
    const i = members.findIndex((m) => m.deviceId === device);
    if (i === 2 && offline) throw new Error("Offline");
    const host = files(i, true, true).chunks;
    if (method === rpc.exchange)
      return {
        ...(await host.collect(params.known)),
        taskId: ids[i],
        status: "executing",
        eligible: false,
      };
    if (method === rpc.describeFile) return host.describe(params.file);
    if (method === rpc.readChunk) {
      reads.push(params.offset);
      return host.read(params.file, params.offset);
    }
    if (method === rpc.receiveChunk) {
      if (params.chunk) sent.push([i, params.file.name, params.chunk.offset]);
      return host.receive(params.source, params.file, params.chunk, params.reuse);
    }
    if (method === rpc.publishFolder) {
      await host.publish(params.source, params.manifest);
      return { received: true };
    }
    throw new Error("Unexpected request");
  });
  const c = new DeviceRunCoordinator(send);
  c.command(local.watch, { ...group, folders: true, incremental: true });
  await c.tick(runId);
  const bytes = data.length + 9;
  expect(c.command(local.inspect, ref)).toMatchObject({
    sentBytes: 2 * bytes,
    reusedBytes: 0,
    delivered: 1,
  });
  sent.length = reads.length = 0;
  c.command(local.pause, ref);
  c.close();
  const next = new DeviceRunCoordinator(send);
  const changed = Buffer.from(data);
  changed[size] = 45;
  fs.writeFileSync(out("Notes/assets/media.bin"), changed);
  send.mockClear();
  await next.tick(runId);
  expect(send).not.toHaveBeenCalled();
  expect(next.command(local.inspect, ref)).toMatchObject({ state: "paused" });
  next.command(local.resume, ref);
  offline = true;
  await next.tick(runId);
  expect(sent).toEqual([[1, "media.bin", size]]);
  expect(reads).toEqual([size]);
  expect(next.command(local.inspect, ref)).toMatchObject({
    sentBytes: 2 * bytes + size,
    reusedBytes: bytes - size,
    delivered: 1,
  });
  next.close();
  // One peer has the intermediate version. The other only has the original.
  offline = false;
  const resumed = new DeviceRunCoordinator(send);
  changed[2 * size] = 46;
  fs.writeFileSync(out("Notes/assets/media.bin"), changed);
  sent.length = reads.length = 0;
  await resumed.tick(runId);
  expect(reads).toEqual([size, 2 * size]);
  expect(sent).toEqual([
    [2, "media.bin", size],
    [1, "media.bin", size * 2],
    [2, "media.bin", size * 2],
  ]);
  const current = (await files(0, true, true).chunks.collect([])).folders![0];
  for (const i of [1, 2]) {
    expect(fs.readFileSync(path.join(inbox(i, original), "assets/media.bin")).equals(data)).toBe(
      true,
    );
    expect(fs.readFileSync(path.join(inbox(i, current), "assets/media.bin")).equals(changed)).toBe(
      true,
    );
    expect(fs.readFileSync(path.join(inbox(i, current), "results.md"), "utf8")).toBe("unchanged");
  }
  expect(resumed.command(local.inspect, ref)).toMatchObject({ delivered: 2 });
  fs.renameSync(out("Notes"), out("Moved"));
  sent.length = reads.length = 0;
  await resumed.tick(runId);
  expect(reads).toEqual([]);
  expect(sent).toEqual([]);
  const moved = (await files(0, true, true).chunks.collect([])).folders![0];
  expect(fs.readFileSync(path.join(inbox(1, moved), "assets/media.bin")).equals(changed)).toBe(
    true,
  );
  expect(resumed.command(local.inspect, ref)).toMatchObject({ delivered: 3 });
  sent.length = reads.length = 0;
  await resumed.tick(runId);
  expect(sent).toEqual([]);
  expect(reads).toEqual([]);
  expect(fs.readFileSync(path.join(root, "device-run-coordination.json"), "utf8")).not.toContain(
    "Notes",
  );
});

it("reuses reordered blocks, falls back on a missing basis and verifies partial tails", async () => {
  const a = files(0, true, true).chunks,
    b = files(1, true, true).chunks;
  const first = Buffer.alloc(RUN_CHUNK_BYTES, 7),
    second = Buffer.alloc(RUN_CHUNK_BYTES, 8);
  fs.writeFileSync(out("x.dat"), Buffer.concat([first, second]));
  const [original] = (await a.collect([])).revisions;
  for (const offset of [0, RUN_CHUNK_BYTES])
    await b.receive(1, original, await a.read(original, offset));
  const updated = Buffer.concat([second, first, Buffer.from("added")]);
  fs.writeFileSync(out("x.dat"), updated);
  const [file] = (await a.collect([])).revisions;
  await expect(a.describe(original)).rejects.toThrow("changed");
  const parts = await a.describe(file);
  await expect(
    b.receive(1, file, undefined, { basis: original.hash, parts: parts.slice(1) }),
  ).rejects.toThrow("plan");
  expect(await b.receive(1, file, undefined, { basis: "f".repeat(64), parts })).toEqual({
    offset: 0,
    complete: false,
  });
  const ack = await b.receive(1, file, undefined, { basis: original.hash, parts });
  expect(ack).toEqual({ offset: original.size, reused: original.size, complete: false });
  await b.receive(1, file, await a.read(file, ack.offset));
  expect(fs.readFileSync(inbox(1, file)).equals(updated)).toBe(true);
});

it("waits for space on the receiving device before asking for any payload", async () => {
  fs.writeFileSync(out("sample.bin"), sample);
  const send = vi.fn(async (device: string, method: string, params) => {
    const i = members.findIndex((m) => m.deviceId === device);
    const host = files(i, true, true).chunks;
    if (method === rpc.exchange)
      return {
        ...(await host.collect(params.known)),
        taskId: ids[i],
        status: "completed",
        eligible: false,
      };
    if (method === rpc.receiveChunk)
      return host.receive(params.source, params.file, params.chunk, params.reuse);
    if (method === rpc.readChunk) return host.read(params.file, params.offset);
    throw new Error("Unexpected request");
  });
  const c = new DeviceRunCoordinator(send);
  c.command(local.watch, {
    ...group,
    members: members.slice(0, 2),
    folders: true,
    incremental: true,
  });
  const real = await fs.promises.statfs(root, { bigint: true });
  const disk = vi.spyOn(fs.promises, "statfs").mockResolvedValue({ ...real, bavail: 0n });
  try {
    await c.tick(runId);
    expect(send.mock.calls.some(([, method]) => method === rpc.readChunk)).toBe(false);
    expect(c.command(local.inspect, ref)).toMatchObject({
      state: "active",
      sentBytes: 0,
      notice: expect.stringContaining("Free up space on agent 2"),
    });
  } finally {
    disk.mockRestore();
  }
  await c.tick(runId);
  expect(c.command(local.inspect, ref)).toMatchObject({
    state: "finished",
    sentBytes: sample.length,
    notice: "",
  });
});
