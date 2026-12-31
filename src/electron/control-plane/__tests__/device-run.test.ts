import { normalizePromptForContracts } from "../../agent/executor-completion-utils";
import { contentHash } from "../device-run-files";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEVICE_RUN, deviceRunSnapshot, exchange } from "../../../shared/device-run";
import {
  ApprovalStore,
  InputRequestStore,
  TaskStore,
  WorkspaceStore,
} from "../../database/repositories";
import { DatabaseManager } from "../../database/schema";
import { deviceRunRequest, registerDeviceRunMethods } from "../device-run";
import { TaskAdmissionService } from "../task-admission-service";

let manager: DatabaseManager;
let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "device-run-"));
  vi.stubEnv("COWORK_USER_DATA_DIR", root);
  manager = new DatabaseManager({ dbPath: path.join(root, "tasks.db") });
});
afterEach(() => {
  manager.close();
  fs.rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

async function setup() {
  const db = manager.getDatabase();
  const workspace = new WorkspaceStore(db).create("Test", root, {
    read: true,
    write: true,
    network: false,
    shell: false,
    delete: false,
  });
  const ref = { runId: randomUUID(), workspaceId: workspace.id };
  const admission = new TaskAdmissionService(db);
  const host = {
    releaseDeviceRunTask: vi.fn(),
    cancelTask: vi.fn(),
    createTaskIdempotent: vi.fn(
      ({ operationKey, title, prompt, workspaceId, agentConfig, requestIdentity }) =>
        admission.admit(
          operationKey,
          { title, prompt, workspaceId, agentConfig, source: "api", resumeStrategy: "snapshot" },
          requestIdentity,
        ),
    ),
    startAdmittedTask: vi.fn().mockResolvedValue(undefined),
    respondToApproval: vi.fn().mockResolvedValue("handled"),
    respondToInputRequest: vi.fn().mockResolvedValue({ status: "handled" }),
  };
  const call = (method: string, params: unknown) => deviceRunRequest(db, host, method, params);
  const start = { ...ref, prompt: "Draft a plan" };
  const result = await call(DEVICE_RUN.start, start);
  if (!("taskId" in result)) throw new Error("Missing admission");
  const taskId = result.taskId;
  const read = async () => deviceRunSnapshot.parse(await call(DEVICE_RUN.get, ref));
  return { db, host, ref, call, start, taskId, read };
}

it("recovers a lost reply from the original receipt and rejects changed instructions or authority", async () => {
  const { host, ref, call, start, taskId, read } = await setup();
  expect(await read()).toMatchObject({ ...ref, taskId });
  expect(host.createTaskIdempotent).toHaveBeenCalledOnce();
  expect(host.createTaskIdempotent).toHaveBeenCalledWith(
    expect.objectContaining({
      agentConfig: expect.objectContaining({ accessProfileId: "ask_for_approval" }),
      autoStart: false,
    }),
  );
  await expect(call(DEVICE_RUN.start, start)).resolves.toEqual({ taskId });
  await expect(call(DEVICE_RUN.start, { ...start, prompt: "Something else" })).rejects.toThrow(
    /different task payload/,
  );
  await expect(
    call(DEVICE_RUN.start, { ...start, agentConfig: { autonomousMode: true } }),
  ).rejects.toMatchObject({ message: "Invalid device run request" });
  await expect(call(DEVICE_RUN.get, { ...ref, workspaceId: randomUUID() })).rejects.toThrow(
    /unavailable/,
  );
  await expect(call(DEVICE_RUN.get, { ...ref, runId: randomUUID() })).resolves.toEqual({
    found: false,
  });
});

it("resolves only the current revision of this host's pending approval", async () => {
  const { db, host, ref, call, taskId, read } = await setup();
  const approvals = new ApprovalStore(db);
  const approval = approvals.create({
    taskId,
    type: "workspace_write",
    description: "Write notes",
    details: {
      file: "notes.md",
      authorization: { version: 1 },
      permissionPrompt: { scopePreview: "notes.md" },
    },
    status: "pending",
    requestedAt: Date.now(),
  });
  const { revision, approvals: pending } = await read();
  expect(JSON.parse(pending[0].details)).toEqual({ file: "notes.md", scopePreview: "notes.md" });
  const decision = {
    kind: "approval",
    id: approval.id,
    revisionHash: pending[0].revisionHash,
    approved: true,
  };
  const request = { ...ref, taskId, revision, decision };
  for (const change of [
    { taskId: randomUUID() },
    { revision: revision + 1 },
    { decision: { ...decision, id: randomUUID() } },
    { decision: { ...decision, revisionHash: "0".repeat(64) } },
  ])
    await expect(call(DEVICE_RUN.respond, { ...request, ...change })).resolves.toEqual({
      status: "not_found",
    });
  expect(host.respondToApproval).not.toHaveBeenCalled();
  await expect(call(DEVICE_RUN.respond, request)).resolves.toEqual({ status: "handled" });
  expect(host.respondToApproval).toHaveBeenCalledWith(
    approval.id,
    true,
    undefined,
    undefined,
    decision.revisionHash,
  );
  new TaskStore(db).update(taskId, { status: "completed", terminalStatus: "ok" });
  expect((await read()).approvals).toEqual([]);
  await expect(call(DEVICE_RUN.respond, request)).resolves.toEqual({ status: "not_found" });
});

it("keeps incomplete reviews on their host and sends ordinary results through the daemon", async () => {
  const { db, host, ref, call, taskId, read } = await setup();
  new ApprovalStore(db).create({
    taskId,
    type: "run_command",
    description: "Long command",
    details: { command: "a".repeat(2100) },
    status: "pending",
    requestedAt: Date.now(),
  });
  const inputs = new InputRequestStore(db);
  const question = {
    id: "result",
    question: "What was the result?",
    header: "Result",
    options: [],
  };
  const input = inputs.create({ taskId, requestedAt: Date.now(), questions: [question] });
  inputs.create({
    taskId,
    requestedAt: Date.now(),
    questions: [{ ...question, id: "approval_decision" }],
  });
  const snapshot = await read();
  expect(snapshot.reviewOnHost).toBe(true);
  expect(snapshot.approvals).toEqual([]);
  expect(snapshot.inputs.map((i) => i.id)).toEqual([input.id]);
  const answers = { result: { otherText: "12 packages delivered" } };
  const request = {
    ...ref,
    taskId,
    revision: snapshot.revision,
    decision: { kind: "input", id: input.id, answers },
  };
  await expect(
    call(DEVICE_RUN.respond, { ...request, decision: { ...request.decision, answers: {} } }),
  ).resolves.toEqual({ status: "not_found" });
  await call(DEVICE_RUN.respond, request);
  expect(host.respondToInputRequest).toHaveBeenCalledExactlyOnceWith({
    requestId: input.id,
    status: "submitted",
    answers,
  });
  new TaskStore(db).update(taskId, { status: "paused", outcomeReason: "awaiting_event" });
  expect((await read()).inputs).toEqual([]);
  await expect(call(DEVICE_RUN.respond, request)).resolves.toEqual({ status: "not_found" });
});

it("checks admin scope on all remote methods before parsing a request", async () => {
  const { db, host } = await setup();
  const registerMethod = vi.fn();
  const deny = vi.fn(() => {
    throw new Error("Missing scope");
  });
  registerDeviceRunMethods({ registerMethod }, db, host, deny);
  expect(registerMethod.mock.calls.map(([name]) => name)).toEqual(Object.values(DEVICE_RUN));
  for (const [, handler] of registerMethod.mock.calls) {
    const client = {};
    expect(() => handler(client, {})).toThrow("Missing scope");
    expect(deny).toHaveBeenLastCalledWith(client, "admin");
  }
});

it("shares only eligible outbox revisions and never overwrites an edited inbox copy", async () => {
  const { call, ref } = await setup();
  const group = { ...ref, runId: randomUUID() };
  const participation = { slot: 1, sync: true, migrate: false };
  const { taskId } = (await call(DEVICE_RUN.start, {
    ...group,
    prompt: "Write a note",
    participation,
  })) as { taskId: string };
  const dir = path.join(root, "CoWork-Runs", group.runId);
  const out = path.join(dir, "outbox");
  fs.writeFileSync(path.join(out, "draft.md"), "draft");
  fs.writeFileSync(path.join(out, "AGENTS.md"), "instructions");
  fs.writeFileSync(path.join(out, ".env"), "hidden");
  fs.writeFileSync(path.join(out, "binary.txt"), Buffer.from([0]));
  fs.writeFileSync(path.join(out, "large.txt"), "x".repeat(65537));
  fs.writeFileSync(path.join(root, "private.txt"), "private");
  fs.symlinkSync(path.join(root, "private.txt"), path.join(out, "link.txt"));
  fs.linkSync(path.join(root, "private.txt"), path.join(out, "hard.txt"));
  const batch = exchange.parse(await call(DEVICE_RUN.exchange, { ...group, slot: 1, known: [] }));
  expect(batch.skipped).toBe(true);
  expect(batch.files.map((f) => f.name)).toEqual(["draft.md"]);
  const file = batch.files[0];
  const delivery = { ...group, taskId, source: 2, files: batch.files };
  await call(DEVICE_RUN.deliver, delivery);
  await call(DEVICE_RUN.deliver, delivery);
  const copy = path.join(dir, "inbox", "agent-2", file.hash, file.name);
  expect(fs.readFileSync(copy, "utf8")).toBe("draft");
  fs.writeFileSync(copy, "edited");
  await expect(call(DEVICE_RUN.deliver, delivery)).rejects.toThrow(/conflict/);
  expect(fs.readFileSync(copy, "utf8")).toBe("edited");
  await expect(
    call(DEVICE_RUN.deliver, { ...delivery, files: [{ ...file, text: "different" }] }),
  ).rejects.toThrow();
  await expect(
    call(DEVICE_RUN.deliver, { ...delivery, files: [{ ...file, name: "../bad.txt" }] }),
  ).rejects.toBeDefined();
  fs.symlinkSync(root, path.join(dir, "inbox", "agent-3"), "dir");
  await expect(call(DEVICE_RUN.deliver, { ...delivery, source: 3 })).rejects.toThrow();
  await expect(call(DEVICE_RUN.exchange, { ...ref, slot: 1, known: [] })).rejects.toThrow();
});

it("requires a safe source release, carries progress and never grants typed-prompt authority to a successor", async () => {
  const { db, call, ref, host } = await setup();
  const group = { ...ref, runId: randomUUID() };
  const participation = { slot: 1, migrate: true, sync: false };
  const prompt = "Check venues";
  const { taskId } = (await call(DEVICE_RUN.start, { ...group, prompt, participation })) as {
    taskId: string;
  };
  const release = {
    ...group,
    taskId,
    targetTaskId: randomUUID(),
    promptHash: contentHash(prompt),
    executionMode: "execute",
  };
  const store = new TaskStore(db);
  for (const updates of [
    { status: "queued" as const },
    { status: "paused" as const, outcomeReason: "awaiting_event" },
    { status: "interrupted" as const, outcomeReason: "tool_outcome_unknown" },
    { status: "cancelled" as const, outcomeReason: "cancelled" },
    { status: "failed" as const, outcomeReason: "failed", providerStop: "refusal" as const },
  ]) {
    store.update(taskId, updates);
    await expect(call(DEVICE_RUN.release, release)).resolves.toEqual({ held: true });
  }
  expect(host.releaseDeviceRunTask).not.toHaveBeenCalled();
  store.update(taskId, {
    status: "failed",
    providerStop: "transport_error",
    resultSummary: "Checked two venues",
  });
  await expect(call(DEVICE_RUN.release, release)).resolves.toEqual({ held: true });
  host.releaseDeviceRunTask.mockReturnValue(true);
  const result = await call(DEVICE_RUN.release, release);
  expect(result).toMatchObject({ transfer: { prompt, summary: "Checked two venues" } });
  if (!("transfer" in result)) throw new Error("Missing transfer");
  const target = { ...ref, runId: randomUUID() };
  const admitted = await call(DEVICE_RUN.start, {
    ...target,
    prompt: "Use other materials",
    participation: { ...participation, slot: 2 },
  });
  const accept = { ...target, ...admitted, transfer: result.transfer };
  const receipt = await call(DEVICE_RUN.accept, accept);
  expect(await call(DEVICE_RUN.accept, accept)).toEqual(receipt);
  const args = host.createTaskIdempotent.mock.calls.at(-1)![0];
  expect(args.promptProvenance).toBeUndefined();
  expect(args.prompt).toContain("Checked two venues");
  expect(normalizePromptForContracts(args.prompt)).toBe(prompt);
  expect(args.agentConfig.accessProfileId).toBe("ask_for_approval");
  expect(await call(DEVICE_RUN.get, { ...ref, runId: taskId })).toMatchObject(receipt);
});

it("refuses a shared outbox on a workspace without write permission", async () => {
  const { db, call } = await setup();
  const dir = path.join(root, "read-only");
  fs.mkdirSync(dir);
  const workspace = new WorkspaceStore(db).create("Read-only", dir, {
    read: true,
    write: false,
    delete: false,
    network: false,
    shell: false,
  });
  const params = {
    workspaceId: workspace.id,
    runId: randomUUID(),
    participation: { slot: 1, sync: true, migrate: false },
  };
  await expect(call(DEVICE_RUN.probe, params)).rejects.toThrow("access denied");
  expect(fs.existsSync(path.join(dir, "CoWork-Runs"))).toBe(false);
});

it("binds binary access to the opted-in device task and rejects older text-only runs", async () => {
  const { call, ref } = await setup();
  for (const chunked of [undefined, true] as const) {
    const group = { ...ref, runId: randomUUID() };
    const { taskId } = (await call(DEVICE_RUN.start, {
      ...group,
      prompt: "Exchange sample data",
      participation: { slot: 1, migrate: false, sync: true, chunked },
    })) as { taskId: string };
    const name = "sample.bin";
    const data = Buffer.from([0, 255, 1, 128]);
    fs.writeFileSync(path.join(root, "CoWork-Runs", group.runId, "outbox", name), data);
    const result = exchange.parse(
      await call(DEVICE_RUN.exchange, { ...group, slot: 1, known: [] }),
    );
    const file = { name, size: data.length, hash: createHash("sha256").update(data).digest("hex") };
    const read = { ...group, taskId, file, offset: 0 };
    if (chunked) {
      expect(result.revisions).toEqual([file]);
      await expect(call(DEVICE_RUN.readChunk, read)).resolves.toMatchObject({
        offset: 0,
        data: data.toString("base64"),
      });
      await expect(call(DEVICE_RUN.readChunk, { ...read, taskId: randomUUID() })).rejects.toThrow(
        "task changed",
      );
      await expect(
        call(DEVICE_RUN.receiveChunk, { ...group, taskId, source: 1, file }),
      ).rejects.toThrow("source");
    } else {
      expect(result.revisions).toBeUndefined();
      await expect(call(DEVICE_RUN.readChunk, read)).rejects.toThrow("unavailable");
      await expect(
        call(DEVICE_RUN.receiveChunk, { ...group, taskId, source: 2, file }),
      ).rejects.toThrow("unavailable");
    }
  }
});

it("binds incremental metadata and reuse requests to the admitted task and protocol version", async () => {
  const { call, ref } = await setup();
  for (const incremental of [undefined, true]) {
    const group = { ...ref, runId: randomUUID() };
    const { taskId } = (await call(DEVICE_RUN.start, {
      ...group,
      prompt: "Sync my folder",
      participation: {
        slot: 1,
        migrate: false,
        sync: true,
        chunked: true,
        folders: true,
        incremental,
      },
    })) as { taskId: string };
    const file = { name: "sample.dat", size: 5, hash: contentHash("hello") };
    fs.writeFileSync(path.join(root, "CoWork-Runs", group.runId, "outbox", file.name), "hello");
    const request = { ...group, taskId, file };
    const reuse = { basis: "a".repeat(64), parts: [file.hash] };
    const receive = { ...request, source: 2, reuse };
    if (incremental) {
      await expect(call(DEVICE_RUN.describeFile, request)).resolves.toEqual([file.hash]);
      await expect(
        call(DEVICE_RUN.describeFile, { ...request, taskId: randomUUID() }),
      ).rejects.toThrow("task changed");
      await expect(
        call(DEVICE_RUN.receiveChunk, { ...receive, reuse: { ...reuse, basis: "../outside" } }),
      ).rejects.toMatchObject({ message: "Invalid device run request" });
      await expect(
        call(DEVICE_RUN.receiveChunk, { ...receive, reuse: { ...reuse, parts: [] } }),
      ).rejects.toThrow("plan");
      await expect(call(DEVICE_RUN.receiveChunk, receive)).resolves.toEqual({
        offset: 0,
        complete: false,
      });
    } else {
      await expect(call(DEVICE_RUN.describeFile, request)).rejects.toThrow("unavailable");
      await expect(call(DEVICE_RUN.receiveChunk, receive)).rejects.toThrow("plan");
    }
  }
});

it("requires a coordinator allocation for effects and permanently fences a retired source", async () => {
  const { call, db, host, ref } = await setup();
  const { assertWorkerOwnership } = await import("../../agent/device-run-ownership");
  for (const action of ["retain", "retire"]) {
    const group = { ...ref, runId: randomUUID() };
    const { taskId } = (await call(DEVICE_RUN.start, {
      ...group,
      prompt: "Plan the meeting",
      participation: { slot: 1, failover: true, migrate: true, sync: false },
    })) as { taskId: string };
    const task = new TaskStore(db).findById(taskId)!;
    const pulse = { ...group, slot: 1 };
    expect(await call(DEVICE_RUN.pulse, pulse)).toMatchObject({
      pin: false,
      transfer: { sourceTaskId: taskId },
    });
    const waiting = assertWorkerOwnership(task, "run_command", {});
    expect(await call(DEVICE_RUN.pulse, pulse)).toMatchObject({ pin: true });
    await call(DEVICE_RUN.pulse, { ...pulse, decision: { taskId, action } });
    if (action === "retain") {
      await waiting;
      await expect(
        call(DEVICE_RUN.pulse, { ...pulse, decision: { taskId, action: "retire" } }),
      ).rejects.toThrow("reserved");
    } else {
      await expect(waiting).rejects.toThrow("moved");
      expect(host.cancelTask).toHaveBeenCalledWith(taskId, expect.anything());
      await expect(
        call(DEVICE_RUN.pulse, { ...pulse, decision: { taskId, action: "retain" } }),
      ).rejects.toThrow("moved");
    }
  }
});
