// Run explicitly after build:daemon. This local disk test needs at least 7 GiB
// of temporary space. The desktop and socket check is device-runs-smoke.mjs.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";
import assert from "node:assert/strict";
import { useQaTemp } from "./qa-temp.mjs";

useQaTemp();

async function verify(root) {
  process.env.COWORK_USER_DATA_DIR = root;
  const { runFiles } = await import("../../dist/daemon/electron/control-plane/device-run-files.js");
  const { RUN_FILE_BYTES } = await import("../../dist/daemon/shared/device-run.js");
  const size = process.env.COWORK_QA_FULL_LIMIT === "1" ? RUN_FILE_BYTES : 2 * 1024 ** 3 + 524325;
  const runId = crypto.randomUUID();
  function participant(slot) {
    const name = "agent-" + slot;
    const dir = path.join(root, name);
    fs.mkdirSync(dir);
    const workspace = {
      id: crypto.randomUUID(),
      path: dir,
      name,
      createdAt: Date.now(),
      permissions: { read: true, write: true, delete: false, shell: false, network: false },
    };
    const deviceRun = {
      slot,
      groupId: runId,
      sync: true,
      chunked: true,
      folders: true,
      incremental: true,
      migrate: false,
    };
    return runFiles(workspace, { agentConfig: { deviceRun } }, runId);
  }
  const src = participant(1);
  const target = participant(2);
  await src.ensureRunFolders();
  await target.ensureRunFolders();
  const name = "sample.bin";
  const source = path.join(root, "agent-1", "CoWork-Runs", runId, "outbox", name);
  const expected = crypto.createHash("sha256");
  const block = Buffer.alloc(1024 * 1024);
  for (let i = 0; i < block.length; i++) block[i] = i % 256;
  for (let offset = 0; offset < size; offset += block.length) {
    const data = block.subarray(0, Math.min(block.length, size - offset));
    fs.appendFileSync(source, data);
    expected.update(data);
  }
  const [file] = (await src.chunks.collect([])).revisions;
  assert.equal(file.size, size);
  assert.equal(file.hash, expected.digest("hex"));
  let receipt = await target.chunks.receive(1, file);
  assert.ok(!receipt.lowSpace, "Insufficient temporary disk space");
  while (!receipt.complete) {
    const chunk = await src.chunks.read(file, receipt.offset);
    const next = await target.chunks.receive(1, file, chunk);
    assert.ok(next.offset > receipt.offset);
    receipt = next;
  }
  const dest = path.join(
    root,
    "agent-2",
    "CoWork-Runs",
    runId,
    "inbox",
    "agent-1",
    file.hash,
    name,
  );
  const actual = crypto.createHash("sha256");
  for await (const data of fs.createReadStream(dest)) actual.update(data);
  assert.equal(actual.digest("hex"), file.hash);
  console.log("Verified", file.size, "bytes.");
  const offset = 2 * 1024 ** 3;
  const fd = fs.openSync(source, "r+");
  fs.writeSync(fd, Buffer.from([42]), 0, 1, offset);
  fs.closeSync(fd);
  const [next] = (await src.chunks.collect([])).revisions;
  const parts = await src.chunks.describe(next);
  const pending = await target.chunks.receive(1, next, undefined, { basis: file.hash, parts });
  assert.equal(pending.offset, offset);
  const change = await src.chunks.read(next, offset);
  const ack = await target.chunks.receive(1, next, change);
  assert.ok(ack.complete);
  assert.equal(pending.reused + (ack.reused || 0), size - 524288);
  const updated = crypto.createHash("sha256");
  for await (const data of fs.createReadStream(
    path.join(path.dirname(path.dirname(dest)), next.hash, name),
  ))
    updated.update(data);
  assert.equal(updated.digest("hex"), next.hash);
  console.log("Verified one 512 KiB payload for a change at byte", offset);
}

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-file-limit-"));
verify(directory).finally(() => fs.rmSync(directory, { recursive: true, force: true }));
