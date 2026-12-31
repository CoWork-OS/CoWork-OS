import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { DEVICE_RUN as rpc, DEVICE_RUN_COORDINATOR as local } from "../../../shared/device-run";
import { DeviceRunCoordinator, DeviceOfflineError } from "../device-run-coordinator";
import { contentHash } from "../device-run-files";

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "device-run-background-"));
  vi.stubEnv("COWORK_USER_DATA_DIR", root);
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

const members = ["a", "b", "c"].map((deviceId) => ({
  deviceId,
  workspaceId: randomUUID(),
  prompt: "Private assignment " + deviceId,
  executionMode: "plan",
}));
const ref = { runId: randomUUID() };
const ids = members.map(() => randomUUID());
const file = { name: "brief.md", text: "private draft", hash: contentHash("private draft") };

it("waits for source confirmation, persists the selected destination and reconciles a lost acceptance on restart", async () => {
  let online = false;
  let admitted = false;
  const calls: string[] = [];
  const send = vi.fn(async (device: string, method: string) => {
    const i = members.findIndex((m) => m.deviceId === device);
    calls.push(device + method);
    if (i === 0 && !online) throw new DeviceOfflineError("offline");
    if (method === rpc.exchange)
      return {
        taskId: ids[i],
        status: i === 0 ? "failed" : "completed",
        eligible: i === 0,
        files: i === 0 ? [file] : [],
        skipped: false,
      };
    if (method === rpc.deliver) return { received: true };
    if (method === rpc.get)
      return admitted
        ? {
            runId: ids[0],
            workspaceId: members[1].workspaceId,
            taskId: ids[2],
            title: "Successor",
            status: "completed",
            revision: 1,
            approvals: [],
            inputs: [],
            reviewOnHost: false,
          }
        : { found: false };
    if (method === rpc.release)
      return {
        transfer: {
          prompt: members[0].prompt,
          source: 1,
          sourceTaskId: ids[0],
          executionMode: "plan",
          summary: "checkpoint",
        },
      };
    if (method === rpc.accept) {
      admitted = true;
      throw new Error("response lost");
    }
    throw new Error("Unexpected request");
  });
  const first = new DeviceRunCoordinator(send);
  first.command(local.watch, { ...ref, sync: true, migrate: true, members });
  await first.tick(ref.runId);
  expect(calls).not.toContain("a" + rpc.release);
  online = true;
  await Promise.all([first.tick(ref.runId), first.tick(ref.runId)]);
  expect(calls.indexOf("b" + rpc.deliver)).toBeLessThan(calls.indexOf("a" + rpc.release));
  expect(first.command(local.inspect, ref)).toMatchObject({
    state: "active",
    moves: [{ from: 1, to: 2, confirmed: false }],
  });
  first.close();
  const stored = fs.readFileSync(path.join(root, "device-run-coordination.json"), "utf8");
  for (const value of [members[0].prompt, file.text, "checkpoint"])
    expect(stored).not.toContain(value);
  const resumed = new DeviceRunCoordinator(send);
  await resumed.tick(ref.runId);
  expect(resumed.command(local.inspect, ref)).toMatchObject({
    state: "finished",
    moves: [{ from: 1, to: 2, confirmed: true }],
  });
  expect(calls.filter((c) => c.endsWith(rpc.accept))).toEqual(["b" + rpc.accept]);
  expect(calls.filter((c) => c.endsWith(rpc.release))).toHaveLength(1);
});

it("stops a pending transfer before any further delivery or migration", async () => {
  const send = vi.fn(async (_device: string, _method: string) => ({
    taskId: randomUUID(),
    status: "failed",
    eligible: true,
    files: [file],
    skipped: false,
  }));
  const coordinator = new DeviceRunCoordinator(send);
  coordinator.command(local.watch, { ...ref, sync: true, migrate: true, members });
  const pending = coordinator.tick(ref.runId);
  coordinator.command(local.stop, ref);
  await pending;
  await new DeviceRunCoordinator(send).tick(ref.runId);
  expect(send.mock.calls.map((c) => c[1])).toEqual(members.map(() => rpc.exchange));
});

it("removes the coordination record with the run history", () => {
  const send = vi.fn();
  const coordinator = new DeviceRunCoordinator(send);
  coordinator.command(local.watch, { ...ref, sync: true, migrate: false, members });
  coordinator.command(local.forget, ref);
  const reopened = new DeviceRunCoordinator(send);
  expect(() => reopened.command(local.inspect, ref)).toThrow("Unknown device run");
  expect(send).not.toHaveBeenCalled();
});

it("keeps the original deadline while paused and does not resume a stopped run", async () => {
  const send = vi.fn();
  const c = new DeviceRunCoordinator(send);
  c.command(local.watch, {
    ...ref,
    members,
    sync: true,
    migrate: true,
    chunked: true,
    folders: true,
    incremental: true,
  });
  c.command(local.pause, ref);
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 86400001);
  try {
    expect(c.command(local.resume, ref)).toMatchObject({
      state: "stopped",
      notice: expect.stringContaining("24 hours"),
    });
    expect(() => c.command(local.resume, ref)).toThrow("no longer available");
    await c.tick(ref.runId);
    expect(send).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});

it("preserves a 30-day coordination window after restart", () => {
  const send = vi.fn();
  const c = new DeviceRunCoordinator(send);
  c.command(local.watch, { ...ref, members, sync: true, migrate: true, hours: 720 });
  c.command(local.pause, ref);
  c.close();
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 86400001);
  try {
    const reopened = new DeviceRunCoordinator(send);
    expect(reopened.command(local.resume, ref)).toMatchObject({ state: "active", hours: 720 });
    reopened.close();
  } finally {
    clock.mockRestore();
  }
});

it("persists one offline destination across a lost reply and restart and retires the returning worker", async () => {
  let disconnected = false,
    accepted = false;
  const retired = vi.fn();
  const send = vi.fn(async (device: string, method: string, params) => {
    const i = members.findIndex((m) => m.deviceId === device);
    if (i === 0 && disconnected) throw new DeviceOfflineError("offline");
    if (method === rpc.pulse) {
      if (params.decision?.action === "retire") {
        retired(params.decision.taskId);
        return { retired: true };
      }
      return {
        taskId: ids[i],
        status: i ? "completed" : "executing",
        pin: i !== 0,
        ...(!i
          ? {
              transfer: {
                source: 1,
                sourceTaskId: ids[0],
                executionMode: "plan",
                prompt: members[0].prompt,
                summary: "draft one",
              },
            }
          : {}),
      };
    }
    if (method === rpc.accept) {
      expect(device).toBe("b");
      expect(params.transfer.summary).toBe("draft one");
      if (!accepted) {
        accepted = true;
        throw new Error("lost");
      }
      return { taskId: ids[2] };
    }
    throw new Error("Unexpected request");
  });
  const snapshots = new Map<string, unknown>();
  const vault = {
    sealRecovery: (k: string, v: unknown) => {
      snapshots.set(k, v);
      return k;
    },
    readRecovery: (k: string) => snapshots.get(k),
  };
  const first = new DeviceRunCoordinator(send, vault);
  first.command(local.watch, { ...ref, members, sync: false, migrate: true, failover: true });
  await first.pulse(ref.runId);
  disconnected = true;
  await first.pulse(ref.runId);
  expect(accepted).toBe(false);
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61000);
  try {
    await first.pulse(ref.runId);
    expect(accepted).toBe(true);
    first.close();
    expect(fs.readFileSync(path.join(root, "device-run-coordination.json"), "utf8")).not.toContain(
      "draft one",
    );
    const resumed = new DeviceRunCoordinator(send, vault);
    disconnected = false;
    await resumed.pulse(ref.runId);
    await resumed.pulse(ref.runId);
    expect(resumed.command(local.inspect, ref)).toMatchObject({
      moves: [{ from: 1, to: 2, offline: true, confirmed: true }],
    });
    expect(retired).toHaveBeenCalledWith(ids[0]);
    expect(send.mock.calls.filter((c) => c[1] === rpc.accept)).toHaveLength(2);
  } finally {
    clock.mockRestore();
  }
});

it.each(["denied", "reserved", "paused"])("does not fail over when %s", async (reason) => {
  let step = 0;
  const accepted = vi.fn();
  const send = vi.fn(async (device: string, method: string) => {
    const i = members.findIndex((m) => m.deviceId === device);
    if (method === rpc.accept) return accepted();
    if (!i && step === 1 && reason === "denied")
      throw new Error("Offline recovery permission denied");
    if (!i && step >= 2) throw new DeviceOfflineError("Device offline");
    return {
      taskId: ids[i],
      status: i ? "completed" : "executing",
      pin: i !== 0 || (step === 1 && reason === "reserved"),
      transfer: {
        source: i + 1,
        sourceTaskId: ids[i],
        executionMode: "plan",
        prompt: members[i].prompt,
        summary: "draft",
      },
    };
  });
  const c = new DeviceRunCoordinator(send, {
    sealRecovery: (_, v) => JSON.stringify(v),
    readRecovery: (_, v) => JSON.parse(v),
  });
  c.command(local.watch, { ...ref, members, sync: false, migrate: true, failover: true });
  await c.pulse(ref.runId);
  step = 1;
  if (reason === "paused") c.command(local.pause, ref);
  await c.pulse(ref.runId);
  step = 2;
  await c.pulse(ref.runId);
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 65000);
  try {
    await c.pulse(ref.runId);
    expect(accepted).not.toHaveBeenCalled();
    expect(c.command(local.inspect, ref)).toMatchObject({ moves: [] });
  } finally {
    clock.mockRestore();
    c.close();
  }
});
