import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  DEVICE_RUN as rpc,
  DEVICE_RUN_COORDINATOR as local,
  RUN_CHUNK_BYTES as block,
  type FileRevision,
  type FileChunk,
  type FolderRevision,
  type ReusePlan,
} from "../../../shared/device-run";
import { runFiles } from "../device-run-files";
import { DeviceRunCoordinator } from "../device-run-coordinator";
import { DeviceRunCloud } from "../device-run-cloud";
import { RoomBucket } from "../room-bucket";
import { RoomStore, newKeys } from "../room-store";

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "run-cloud-"));
  vi.stubEnv("COWORK_USER_DATA_DIR", root);
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

async function fixture(provider: "s3" | "gs" = "s3") {
  const runId = randomUUID();
  const members = ["source", "target"].map((deviceId) => ({
    deviceId,
    workspaceId: randomUUID(),
    prompt: "Share results",
    executionMode: "plan",
  }));
  const options = {
    sync: true,
    migrate: false,
    chunked: true,
    incremental: true,
    folders: true,
  } as const;
  const ids = members.map(() => randomUUID());
  const hosts = members.map(({ deviceId: name, workspaceId: id }, i) => {
    const dir = path.join(root, name);
    fs.mkdirSync(dir);
    return runFiles(
      {
        id,
        name,
        path: dir,
        createdAt: Date.now(),
        permissions: { read: true, write: true, delete: false, shell: false, network: false },
      },
      { agentConfig: { deviceRun: { ...options, slot: i + 1, groupId: runId } } },
      runId,
    );
  });
  for (const host of hosts) await host.ensureRunFolders();
  const out = path.join(root, "source", "CoWork-Runs", runId, "outbox");
  const inbox = path.join(root, "target", "CoWork-Runs", runId, "inbox", "agent-1");
  const controls = {
    offline: "",
    terminal: false,
    reads: [] as number[],
    writes: [] as string[],
    dropAt: 0,
    interrupt: false,
    gets: [] as string[],
    changed: false,
  };
  const transport = async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const name = path.posix.basename(decodeURIComponent(u.searchParams.get("name") ?? u.pathname));
    if (!/^[a-f0-9]{64}\.blob$/.test(name)) throw new Error("Unrecognized bucket object");
    const file = path.join(root, name);
    if (init.body) {
      fs.writeFileSync(file, Buffer.from(init.body as Uint8Array), { flag: "wx" });
      controls.writes.push(name);
      if (controls.writes.length === controls.dropAt) throw new Error("Reply lost");
      return new Response(null, { status: 200 });
    }
    controls.gets.push(name);
    return fs.existsSync(file)
      ? new Response(new Uint8Array(fs.readFileSync(file)))
      : new Response(null, { status: 404 });
  };
  const bucket = new RoomBucket(
    {
      provider,
      bucket: "test-bucket",
      prefix: "test/runs",
      region: provider === "s3" ? "eu-west-1" : undefined,
    },
    transport,
    async (_url, _method, h) => h,
  );
  const keys = newKeys();
  const send = async (device: string, method: string, raw: unknown) => {
    if (controls.offline === device) throw new Error("Offline");
    const i = Number(device === "target");
    const host = hosts[i].chunks;
    const p = raw as {
      known: string[];
      file: FileRevision;
      chunk?: FileChunk;
      offset: number;
      source: number;
      reuse?: ReusePlan;
      manifest: FolderRevision;
    };
    const taskId = ids[i],
      status = controls.terminal ? "completed" : "executing";
    switch (method) {
      case rpc.get:
        return {
          taskId,
          status,
          workspaceId: members[i].workspaceId,
          runId,
          revision: 1,
          title: "Test",
          approvals: [],
          inputs: [],
          reviewOnHost: false,
        };
      case rpc.exchange:
        return { taskId, status, eligible: false, ...(await host.collect(p.known)) };
      case rpc.describeFile:
        return host.describe(p.file);
      case rpc.readChunk:
        controls.reads.push(p.offset);
        return host.read(p.file, p.offset);
      case rpc.receiveChunk: {
        const receipt = await host.receive(p.source, p.file, p.chunk, p.reuse);
        if (controls.interrupt && p.chunk) {
          controls.interrupt = false;
          throw new Error("Lost chunk acknowledgement");
        }
        return receipt;
      }
      case rpc.publishFolder:
        await host.publish(p.source, p.manifest);
        return { received: true };
      default:
        throw new Error("Unexpected RPC");
    }
  };
  function create() {
    const vault = new RoomStore(root, () => keys);
    return new DeviceRunCoordinator(
      send,
      vault,
      new DeviceRunCloud(() => (controls.changed ? undefined : bucket), vault),
    );
  }
  let coordinator = create();
  const ref = { runId };
  const watch = { ...ref, ...options, members, bucket: bucket.label };
  expect(coordinator.command(local.bucket, {})).toEqual({ label: bucket.label });
  expect(() =>
    coordinator.command(local.watch, { ...watch, bucket: "gs://another-bucket/x" }),
  ).toThrow();
  coordinator.command(local.watch, watch);
  return {
    out,
    inbox,
    controls,
    hosts,
    restart() {
      coordinator.close();
      coordinator = create();
    },
    command: (method: string) => coordinator.command(method, ref),
    tick: async () => {
      await coordinator.tick(runId);
      return coordinator.command(local.inspect, ref);
    },
  };
}

it.each(["gs", "s3"] as const)(
  "recovers a partial %s upload and a partial folder delivery on separate restarts",
  async (provider) => {
    const { out, inbox, controls, hosts, restart, tick, command } = await fixture(provider);
    const file = path.join(out, "Results", "private.bin");
    fs.mkdirSync(path.join(out, "Results", "Empty"), { recursive: true });
    const data = Buffer.concat([
      Buffer.alloc(block, 1),
      Buffer.alloc(block, 2),
      Buffer.from("private data"),
    ]);
    fs.writeFileSync(file, data);
    fs.writeFileSync(path.join(out, "Results", "zero.txt"), "");
    const [tree] = (await hosts[0].chunks.collect([])).folders!;
    const dest = path.join(inbox, tree.hash, "Results");
    controls.offline = "target";
    controls.dropAt = 3;
    expect(await tick()).toMatchObject({ cloud: { saved: 0, pending: 1 } });
    expect(controls.reads).toEqual([0, block]);
    restart();
    controls.changed = true;
    const requests = controls.gets.length;
    await tick();
    expect(controls.gets).toHaveLength(requests);
    controls.changed = false;
    expect(await tick()).toMatchObject({ cloud: { saved: 1, pending: 1 }, delivered: 0 });
    expect(controls.reads).toEqual([0, block, block * 2]);
    expect(controls.writes).toHaveLength(4);
    for (const name of [...controls.writes, "device-run-coordination.json"]) {
      const stored = fs.readFileSync(path.join(root, name));
      for (const text of ["private.bin", "private data", "Results", "Share results"])
        expect(stored.includes(text)).toBe(false);
    }
    controls.offline = "source";
    controls.interrupt = true;
    restart();
    expect(await tick()).toMatchObject({ delivered: 0 });
    expect(fs.existsSync(dest)).toBe(false);
    restart();
    expect(await tick()).toMatchObject({
      delivered: 1,
      cloud: { pending: 0, downloaded: data.length },
    });
    expect(fs.readFileSync(path.join(dest, "private.bin")).equals(data)).toBe(true);
    expect(fs.readdirSync(path.join(dest, "Empty"))).toEqual([]);
    expect(fs.statSync(path.join(dest, "zero.txt")).size).toBe(0);
    controls.offline = "";
    controls.terminal = true;
    expect(await tick()).toMatchObject({ state: "finished" });
    fs.renameSync(dest, path.join(root, "prior"));
    controls.offline = "source";
    command(local.restore);
    restart();
    expect(await tick()).toMatchObject({
      state: "finished",
      delivered: 1,
      cloud: { pending: 0, restoring: false },
    });
    expect(fs.readFileSync(path.join(dest, "private.bin")).equals(data)).toBe(true);
  },
);

it("refuses corrupt cloud data and preserves edited local copies during restore", async () => {
  const { out, inbox, controls, hosts, command, tick } = await fixture();
  fs.writeFileSync(path.join(out, "notes.md"), "Original");
  const [file] = (await hosts[0].chunks.collect([])).revisions;
  controls.offline = "target";
  await tick();
  const object = path.join(root, controls.writes[1]);
  const original = fs.readFileSync(object);
  fs.writeFileSync(object, Buffer.alloc(original.length));
  controls.offline = "source";
  expect(await tick()).toMatchObject({ delivered: 0 });
  const dest = path.join(inbox, file.hash, file.name);
  expect(fs.existsSync(dest)).toBe(false);
  fs.writeFileSync(object, original);
  controls.offline = "";
  controls.terminal = true;
  expect(await tick()).toMatchObject({ state: "finished", delivered: 1 });
  fs.writeFileSync(dest, "Local edit");
  command(local.restore);
  expect(await tick()).toMatchObject({ state: "active", cloud: { pending: 1 } });
  expect(fs.readFileSync(dest, "utf8")).toEqual("Local edit");
});

async function checksum(file: string) {
  const hash = createHash("sha256");
  for await (const data of fs.createReadStream(file)) hash.update(data);
  return hash.digest("hex");
}
async function delta(size: number, offset: number) {
  const { out, controls, inbox, hosts, tick, restart } = await fixture();
  fs.mkdirSync(path.join(out, "Export"));
  const file = path.join(out, "Export", "output.bin");
  const bytes = Buffer.alloc(block);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 256;
  for (let i = 0; i < size; i += block) {
    bytes.writeUInt32LE(i / block);
    fs.appendFileSync(file, bytes.subarray(0, Math.min(block, size - i)));
  }
  fs.writeFileSync(path.join(out, "Export", "notes.md"), "unchanged");
  const total = size + 9;
  controls.offline = "target";
  expect(await tick()).toMatchObject({ cloud: { saved: 1, uploaded: total } });
  controls.offline = "source";
  restart();
  expect(await tick()).toMatchObject({ delivered: 1, cloud: { downloaded: total } });
  const [original] = (await hosts[0].chunks.collect([])).folders!;
  expect(await checksum(path.join(inbox, original.hash, "Export", "output.bin"))).toEqual(
    await checksum(file),
  );
  controls.offline = "";
  controls.terminal = true;
  controls.reads.length = 0;
  controls.gets.length = 0;
  const priorChunks = controls.writes.slice(1);
  const fd = fs.openSync(file, "r+");
  fs.writeSync(fd, Buffer.from([42]), 0, 1, offset);
  fs.closeSync(fd);
  restart();
  expect(await tick()).toMatchObject({
    state: "finished",
    delivered: 2,
    sentBytes: total + block,
    reusedBytes: total - block,
    cloud: { saved: 2, uploaded: total + block, downloaded: total + block, reused: total - block },
  });
  expect(controls.reads).toEqual([offset]);
  expect(controls.gets.some((k) => priorChunks.includes(k))).toBe(false);
  const [updated] = (await hosts[0].chunks.collect([])).folders!;
  expect(await checksum(path.join(inbox, updated.hash, "Export", "output.bin"))).toEqual(
    await checksum(file),
  );
}
it("sends only one changed 512 KiB chunk across both legs after restart", () =>
  delta(block * 3 + 37, block));
it.runIf(process.env.COWORK_QA_RUN_BUCKET === "1")(
  "checks real multi-GiB storage with a change at 2 GiB",
  () =>
    delta(
      process.env.COWORK_QA_FULL_LIMIT === "1" ? 8 * 1024 ** 3 : 2 * 1024 ** 3 + block + 37,
      2 * 1024 ** 3,
    ),
  1200000,
);

it("automatically restores a lost acknowledged inbox on reconnect without its sender", async () => {
  const { out, inbox, hosts, controls, tick, restart } = await fixture();
  fs.writeFileSync(path.join(out, "draft.md"), "Saved draft");
  const [file] = (await hosts[0].chunks.collect([])).revisions;
  expect(await tick()).toMatchObject({ delivered: 1, cloud: { pending: 0 } });
  const dest = path.join(inbox, file.hash, file.name);
  fs.renameSync(dest, path.join(root, "backup.md"));
  controls.offline = "target";
  expect(await tick()).toMatchObject({ cloud: { pending: 1 } });
  restart();
  controls.offline = "source";
  expect(await tick()).toMatchObject({ delivered: 1, cloud: { pending: 0 } });
  expect(fs.readFileSync(dest, "utf8")).toEqual("Saved draft");
  expect(controls.reads).toEqual([0]);
});

it("replaces an incomplete snapshot on edit and repairs a missing chunk while the sender is online", async () => {
  const { out, inbox, controls, hosts, tick } = await fixture();
  const file = path.join(out, "draft.md");
  fs.writeFileSync(file, "Draft 1");
  controls.dropAt = 2;
  controls.offline = "target";
  expect(await tick()).toMatchObject({ cloud: { saved: 0, pending: 1 } });
  fs.writeFileSync(file, "Draft 2");
  expect(await tick()).toMatchObject({ cloud: { saved: 1, pending: 1 } });
  const [revision] = (await hosts[0].chunks.collect([])).revisions;
  fs.renameSync(path.join(root, controls.writes.at(-1)!), path.join(root, "expired"));
  controls.offline = "";
  controls.terminal = true;
  expect(await tick()).toMatchObject({ state: "finished", delivered: 1, cloud: { pending: 0 } });
  expect(fs.readFileSync(path.join(inbox, revision.hash, revision.name), "utf8")).toBe("Draft 2");
});

it("deduplicates repeated binary blocks on upload and retrieval", async () => {
  const { out, controls, tick } = await fixture("gs");
  fs.writeFileSync(path.join(out, "dataset.bin"), Buffer.alloc(block * 4, 7));
  controls.terminal = true;
  expect(await tick()).toMatchObject({
    state: "finished",
    delivered: 1,
    cloud: { saved: 1, pending: 0, uploaded: block, downloaded: block, reused: block * 3 },
  });
  expect(controls.reads).toEqual([0]);
  expect(controls.writes).toHaveLength(2);
});
