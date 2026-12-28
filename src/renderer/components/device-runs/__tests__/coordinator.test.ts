import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  DEVICE_RUN,
  DEVICE_RUN_COORDINATOR,
  type DeviceRunSnapshot,
} from "../../../../shared/device-run";
import {
  decide,
  forgetRun,
  memberLabel,
  readMember,
  readRuns,
  refreshProtectedRuns,
  startRun,
  type Assignment,
} from "../coordinator";

const assignments: Assignment[] = ["one", "two"].map((deviceId) => ({
  deviceId,
  workspaceId: randomUUID(),
  prompt: "Private assignment " + deviceId,
  executionMode: "execute",
}));
const proxy = vi.fn();
let storage: string | null;
beforeEach(() => {
  storage = null;
  proxy.mockReset();
  vi.stubGlobal("localStorage", {
    getItem: () => storage,
    setItem: (_key: string, value: string) => {
      storage = value;
    },
  });
  vi.stubGlobal("window", { electronAPI: { deviceProxyRequest: proxy } });
});
afterEach(() => vi.unstubAllGlobals());

it("persists only references before dispatch and reconciles a lost reply without creating another task", async () => {
  const taskId = randomUUID();
  let launched = false;
  proxy.mockImplementation(async ({ method, deviceId, params }) => {
    if (method === DEVICE_RUN.start) {
      expect(readRuns()[0].runId).toBe(params.runId);
      expect(params.prompt).toBe("Private assignment " + deviceId);
      launched = true;
      if (deviceId === "two") throw new Error("Lost response");
      return { ok: true, payload: { taskId } };
    }
    if (!launched) return { ok: true, payload: { found: false } };
    return {
      ok: true,
      payload: {
        ...params,
        taskId,
        title: "Task",
        status: "paused",
        outcomeReason: "awaiting_event",
        revision: 5,
        approvals: [],
        inputs: [],
        reviewOnHost: false,
      },
    };
  });
  const [run] = await startRun(assignments);
  expect(storage).not.toContain("Private assignment");
  expect(readRuns()).toEqual([run]);
  const recovered = await readMember(run.runId, run.members[1]);
  expect(recovered?.taskId).toBe(taskId);
  expect(memberLabel(recovered!)).toBe("Waiting for an external event");
  expect(forgetRun(run.runId)).toEqual([]);
  expect(proxy.mock.calls.map(([r]) => r.method)).toEqual([
    DEVICE_RUN.get,
    DEVICE_RUN.get,
    DEVICE_RUN.start,
    DEVICE_RUN.start,
    DEVICE_RUN.get,
  ]);
});

it("does not partially dispatch when an older device cannot track the run", async () => {
  proxy.mockImplementation(async ({ deviceId }) => ({
    ok: deviceId === "one",
    payload: { found: false },
  }));
  await expect(startRun(assignments)).rejects.toThrow();
  expect(readRuns()).toHaveLength(0);
  expect(proxy.mock.calls.every(([req]) => req.method === DEVICE_RUN.get)).toBe(true);
});

it("rejects mismatched snapshots and binds a one-time decision to the displayed host and revision", async () => {
  const snapshot: DeviceRunSnapshot = {
    runId: randomUUID(),
    workspaceId: assignments[1].workspaceId,
    taskId: randomUUID(),
    status: "blocked",
    title: "Test",
    revision: 2,
    approvals: [
      { id: randomUUID(), description: "Review", revisionHash: "a".repeat(64), details: "{}" },
    ],
    inputs: [],
    reviewOnHost: false,
  };
  proxy.mockResolvedValue({ ok: true, payload: snapshot });
  await expect(readMember(randomUUID(), assignments[1])).rejects.toThrow(/different assignment/);
  await expect(readMember(snapshot.runId, assignments[0])).rejects.toThrow(/different assignment/);
  expect(memberLabel(snapshot)).toBe("Approval needed");
  const { id, revisionHash } = snapshot.approvals[0];
  const decision = { kind: "approval" as const, id, revisionHash, approved: false };
  proxy.mockResolvedValue({ ok: true, payload: { status: "duplicate" } });
  expect(await decide("two", snapshot, decision)).toBe(false);
  expect(proxy).toHaveBeenLastCalledWith({
    deviceId: "two",
    method: DEVICE_RUN.respond,
    params: {
      runId: snapshot.runId,
      workspaceId: snapshot.workspaceId,
      taskId: snapshot.taskId,
      revision: 2,
      decision,
    },
  });
});

it("preflights file sync before scheduling any background work", async () => {
  proxy.mockImplementation(async ({ method, deviceId }) => ({
    ok: deviceId !== "two",
    payload: method === DEVICE_RUN.get ? { found: false } : { ready: true },
  }));
  await expect(startRun(assignments, { sync: true, migrate: true })).rejects.toThrow();
  expect(readRuns()).toEqual([]);
  expect(proxy.mock.calls.some(([r]) => r.method === DEVICE_RUN.start)).toBe(false);
  const probes = proxy.mock.calls.filter(([r]) => r.method === DEVICE_RUN.probe);
  expect(probes).toHaveLength(2);
  for (const [request] of probes)
    expect(request.params.participation).toMatchObject({
      sync: true,
      chunked: true,
      folders: true,
      incremental: true,
    });
});

it("keeps the approved bucket on the coordinating profile", async () => {
  const label = "gs://my-team/device-runs";
  proxy.mockImplementation(async ({ method }) => ({
    ok: true,
    payload: method === DEVICE_RUN.get ? { found: false } : { ready: true },
  }));
  await startRun(assignments, { sync: true, migrate: false }, 24, label);
  const uses = proxy.mock.calls.map(([r]) => r).filter((r) => JSON.stringify(r).includes(label));
  expect(uses).toHaveLength(1);
  expect(uses[0]).toMatchObject({
    method: "deviceRun.watch",
    params: { bucket: label, incremental: true },
  });
  expect(storage).not.toContain(label);
});

it("sends public standby material only to the coordinating desktop, independent of file sync", async () => {
  proxy.mockImplementation(async ({ method }) => ({
    ok: true,
    payload: method === DEVICE_RUN.get ? { found: false } : { ready: true },
  }));
  const continuity = {
    standby: "A".repeat(392),
    coordinationBucket: "gs://test-bucket/coordinators",
  };
  const [run] = await startRun(
    assignments,
    { sync: false, migrate: true },
    24,
    undefined,
    continuity,
  );
  expect(run.protectedRun).toBe(true);
  expect(readRuns()[0]).toEqual(run);
  const uses = proxy.mock.calls
    .map(([r]) => r)
    .filter((r) => JSON.stringify(r).includes(continuity.standby));
  expect(uses).toHaveLength(1);
  expect(uses[0]).toMatchObject({ method: "deviceRun.watch", params: continuity });
  expect(storage).not.toContain(continuity.standby);
});

it("preserves a protected run while registration is pending and adopts role changes during dispatch", async () => {
  let registered = false;
  proxy.mockImplementation(async ({ method }) => {
    if (method === DEVICE_RUN_COORDINATOR.catalog)
      return { ok: true, payload: registered ? [{ ...readRuns()[0], watching: true }] : [] };
    if (method === DEVICE_RUN_COORDINATOR.watch) {
      expect(await refreshProtectedRuns()).toMatchObject([{ protectedRun: true }]);
      registered = true;
    }
    if (method === DEVICE_RUN.start) await refreshProtectedRuns();
    return { ok: true, payload: method === DEVICE_RUN.get ? { found: false } : { ready: true } };
  });
  const [run] = await startRun(assignments, { sync: false, migrate: true }, 24, undefined, {
    standby: "A".repeat(392),
    coordinationBucket: "gs://test-bucket/coordinators",
  });
  expect(run).toMatchObject({ protectedRun: true, watching: true });
  expect(readRuns()).toEqual([run]);
});

it("ignores old catalog replies that would remove a new run or resurrect a forgotten one", async () => {
  let finish!: (response: unknown) => void;
  const delayed = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  proxy.mockImplementationOnce(delayed).mockImplementation(async ({ method }) => ({
    ok: true,
    payload: method === DEVICE_RUN.get ? { found: false } : { ready: true },
  }));
  const beforeStart = refreshProtectedRuns();
  const [run] = await startRun(assignments, { sync: false, migrate: true }, 24, undefined, {
    standby: "A".repeat(392),
    coordinationBucket: "gs://test-bucket/coordinators",
  });
  finish({ ok: true, payload: [] });
  expect(await beforeStart).toEqual([run]);
  proxy.mockImplementationOnce(delayed);
  const beforeRemoval = refreshProtectedRuns();
  forgetRun(run.runId);
  finish({ ok: true, payload: [run] });
  expect(await beforeRemoval).toEqual([]);
  expect(readRuns()).toEqual([]);
});

it("keeps all public standby keys out of worker requests and local history", async () => {
  proxy.mockImplementation(async ({ method }) => ({
    ok: true,
    payload: method === DEVICE_RUN.get ? { found: false } : { ready: true },
  }));
  const standby = ["A".repeat(392), "B".repeat(392)];
  const config = { standby, coordinationBucket: "gs://test-bucket/coordinators" };
  await startRun(assignments, { sync: true, migrate: true }, 24, undefined, config);
  for (const key of standby) {
    const uses = proxy.mock.calls.map(([r]) => r).filter((r) => JSON.stringify(r).includes(key));
    expect(uses).toHaveLength(1);
    expect(uses[0]).toMatchObject({ method: "deviceRun.watch", params: config });
    expect(storage).not.toContain(key);
  }
});
