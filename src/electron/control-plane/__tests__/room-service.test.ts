import { randomUUID, publicEncrypt, createPublicKey } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { expect, vi, it, beforeEach, afterEach } from "vitest";
import { ROOM, listing, view, latest, heads, mergeText } from "../../../shared/team-room";
import { teamRoomClient } from "../../../shared/team-room-client";
import { LOCAL_MANAGED_DEVICE_ID, type Task } from "../../../shared/types";
import { RoomService } from "../room-service";
import { RoomStore, newKeys } from "../room-store";
import type { RoomHost } from "../room-executor";
import { CoWorkHostProvider } from "../../mcp/host/CoWorkHostProvider";
import { bindRooms, closeRooms } from "../room-bridge";
import { normalizePromptForContracts } from "../../agent/executor-completion-utils";
import { GitService } from "../../git/GitService";

const keys = [newKeys(), newKeys(), newKeys()];
let root: string;
let id: string;
const slots = [0, 1, 2];
const workspaces = slots.map(() => randomUUID());
let nodes: RoomService[];
let stores: RoomStore[];
let tasks: Map<string, Task>[];
const names = [LOCAL_MANAGED_DEVICE_ID, "one", "two"];
const hosts: RoomHost[] = [];
let offline = new Set<number>();
const usage = () => ({ tokens: 20, cost: 0.01 });
function node(i: number) {
  return new RoomService(hosts[i], stores[i], usage, () => "model-" + i, {
    ids: () => names.filter((_, k) => k !== i && !offline.has(k)),
    send: async (name, method, raw) => {
      const dest = names.indexOf(name);
      if (offline.has(dest) || offline.has(i)) throw new Error("offline");
      return JSON.parse(
        JSON.stringify(nodes[dest].remote(method, JSON.parse(JSON.stringify(raw)))),
      );
    },
  });
}
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "team-rooms-"));
  vi.stubEnv("COWORK_USER_DATA_DIR", root);
  offline = new Set();
  tasks = slots.map(() => new Map());
  stores = slots.map((i) => new RoomStore(path.join(root, String(i)), () => keys[i]));
  for (const i of slots) {
    hosts[i] = {
      getWorkspaceById: vi.fn((id: string) => ({
        id,
        path: root,
        name: "test",
        permissions: { read: true, write: true },
        createdAt: Date.now(),
      })),
      createTaskIdempotent: vi.fn(async (input) => {
        const old = tasks[i].get(input.operationKey);
        if (old) return { task: old, replayed: true };
        const task = { ...input, id: randomUUID(), status: "pending" } as Task;
        tasks[i].set(input.operationKey, task);
        return { task, replayed: false };
      }),
      getTaskById: vi.fn(async (taskId) => [...tasks[i].values()].find((t) => t.id === taskId)),
      startAdmittedTask: vi.fn(async (key) => {
        tasks[i].get(key)!.status = "executing";
      }),
      cancelTask: vi.fn(async (taskId) => {
        for (const t of tasks[i].values()) if (t.id === taskId) t.status = "cancelled";
      }),
    } as RoomHost;
  }
  nodes = slots.map(node);
  const c = (await nodes[0].local(ROOM.create, {
    name: "Launch",
    hours: 72,
    external: true,
    delegate: true,
    members: slots.map((i) => ({
      deviceId: names[i],
      name: "Device " + i,
      org: i === 2 ? "Partner" : "Studio",
      workspaceId: workspaces[i],
      role: ["owner", "dispatcher", "worker"][i],
      gpu: i === 2,
      skills: i === 2 ? ["video"] : ["writing"],
    })),
  })) as { id: string };
  id = c.id;
  for (const n of nodes) n.start();
});
afterEach(() => {
  closeRooms();
  for (const n of nodes) n.close();
  fs.rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});
async function act(i: number, c: unknown) {
  return (await nodes[i].local(ROOM.command, { id, command: c })) as { id: string };
}
async function read(i: number, query?: string) {
  return view.parse(await act(i, { kind: "read", query }));
}
async function sync(...indices: number[]) {
  for (const i of indices) await nodes[i].tick();
}
it("relays offline direct messages through a surviving peer without exposing them and acknowledges once", async () => {
  offline.add(2);
  const key = randomUUID();
  await act(0, { kind: "message", text: "private update", target: 3, key });
  await sync(0);
  expect((await read(1)).events).toEqual([]);
  expect(JSON.stringify(nodes[1].room(id).events)).not.toContain("private update");
  offline.delete(2);
  offline.add(0);
  nodes[1].close();
  nodes[1] = node(1);
  nodes[1].start();
  await sync(1, 2, 1, 2);
  expect((await read(2)).events[0].data).toMatchObject({ text: "private update" });
  offline.clear();
  await sync(0, 2, 0);
  await act(0, { kind: "message", text: "private update", target: 3, key });
  await expect(act(0, { kind: "message", text: "different", target: 3, key })).rejects.toThrow(
    "conflict",
  );
  const result = await read(0);
  expect(result.events.filter((e) => e.data.kind === "receipt")).toHaveLength(1);
  expect(result.events.filter((e) => e.data.kind === "message")).toHaveLength(1);
  expect(fs.readFileSync(path.join(root, "0", id)).includes("private update")).toBe(false);
});
it("routes by model and capabilities, wakes blocked work once, validates outputs and records cost", async () => {
  const job = await act(0, {
    kind: "assign",
    text: "Design",
    gpu: true,
    skill: "video",
    model: "model-2",
    fields: ["title"],
  });
  const review = await act(0, { kind: "assign", text: "Review", after: [job.id], target: 2 });
  await sync(0, 1, 2, 0);
  expect(tasks[1].size).toBe(0);
  const running = [...tasks[2].values()][0];
  expect(normalizePromptForContracts(running.prompt)).toBe("Design");
  expect(() => nodes[2].agent(running.id, { kind: "result", text: "{}", job: job.id })).toThrow(
    "fields",
  );
  nodes[2].agent(running.id, { kind: "result", text: '{"title":"Ready"}', job: job.id });
  running.status = "completed";
  running.terminalStatus = "ok";
  await sync(2, 1, 0, 1);
  expect(tasks[1].size).toBe(1);
  expect([...tasks[1].values()][0].prompt).toContain("Ready");
  expect(normalizePromptForContracts([...tasks[1].values()][0].prompt)).toBe("Review");
  const result = await read(0);
  expect(latest(result.events, job.id)).toMatchObject({ stage: "completed", usage: usage() });
  expect(latest(result.events, review.id)?.stage).toBe("running");
  nodes[1].close();
  nodes[1] = node(1);
  nodes[1].start();
  await sync(1, 1);
  expect(hosts[1].createTaskIdempotent).toHaveBeenCalledTimes(1);
  await nodes[0].local(ROOM.stopOrg, { org: "Studio" });
  await sync(0, 1);
  expect(hosts[1].cancelTask).toHaveBeenCalledOnce();
  await expect(act(0, { kind: "message", text: "hello" })).rejects.toThrow("closed");
});
it("rejects tampered entries, unauthorized dispatch, invalid capabilities and expired work", async () => {
  await expect(act(2, { kind: "assign", target: 1, text: "untrusted" })).rejects.toThrow(
    "permitted",
  );
  await expect(act(0, { kind: "assign", skill: "no-match", text: "X" })).rejects.toThrow("matches");
  const owner = nodes[0].room(id);
  await act(0, { kind: "message", text: "original" });
  const batch = owner.packet(owner.online.get(1)!, []);
  const forged = structuredClone(batch);
  forged.events[0].data = { kind: "message", text: "different" };
  expect(() => nodes[1].remote(ROOM.exchange, forged)).toThrow("Unverified");
  const job = await act(0, {
    kind: "assign",
    text: "timed",
    target: 2,
    deadline: Date.now() + 1000,
  });
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2000);
  try {
    await sync(0, 1, 0);
    expect(tasks[1].size).toBe(0);
    expect(latest((await read(0)).events, job.id)?.stage).toEqual("expired");
  } finally {
    clock.mockRestore();
  }
});
it("stores identical document content once and preserves divergent heads until a merge", async () => {
  const base = await act(0, { kind: "document", name: "draft.md", text: "a\nb", parents: [] });
  await act(0, { kind: "document", name: "copy.md", text: "a\nb", parents: [] });
  expect(fs.readdirSync(path.join(root, "0")).length).toBe(2);
  await sync(0);
  for (const i of [1, 2])
    await act(i, {
      kind: "document",
      name: "draft.md",
      text: i === 1 ? "A\nb" : "a\nB",
      parents: [base.id],
    });
  await sync(0);
  const copies = heads((await read(0)).events, "draft.md");
  expect(copies).toHaveLength(2);
  const text = mergeText("a\nb", "A\nb", "a\nB");
  expect(text).toBe("A\nB");
  expect(mergeText("a", "left", "right")).toBeUndefined();
  await act(0, { kind: "document", name: "draft.md", text, parents: copies.map((e) => e.id) });
  expect(heads(stores[0].readRoom(id).events, "draft.md")).toHaveLength(1);
});
it("binds an encrypted grant to a task, recipient, host, expiry and revocation", async () => {
  const job = await act(0, { kind: "assign", text: "Check", target: 3 });
  await sync(0, 2);
  const task = [...tasks[2].values()][0];
  const host = "example.test",
    expires = Date.now() + 60000;
  const marker = randomUUID();
  const cipher = publicEncrypt(
    {
      key: createPublicKey({
        key: Buffer.from(stores[2].identity.box, "base64"),
        format: "der",
        type: "spki",
      }),
      oaepHash: "sha256",
      oaepLabel: Buffer.from(JSON.stringify([id, job.id, host, expires])),
    },
    Buffer.from(marker),
  ).toString("base64");
  const grant = await act(0, { kind: "grant", job: job.id, host, cipher, expires });
  await sync(0);
  const use = (url: string) => nodes[2].credential(task.id, "room:" + grant.id, url);
  expect(use("https://example.test/")).toBe(marker);
  expect(() => use("http://example.test/")).toThrow();
  expect(() => use("https://other.test/")).toThrow();
  expect(JSON.stringify(await read(2))).not.toContain(marker);
  await act(0, { kind: "revoke", grant: grant.id });
  await sync(0);
  expect(() => use("https://example.test/")).toThrow();
});
it("supports bounded external participation using the SDK and MCP room tools", async () => {
  bindRooms(nodes[0]);
  const sdk = teamRoomClient(id, async (_, params) => nodes[0].external(params));
  const key = randomUUID();
  await sdk.post("hello", key);
  await sdk.post("hello", key);
  await act(0, { kind: "message", target: 2, text: "private" });
  const toolDelegate = { getTools: () => [], executeTool: vi.fn() };
  const mcp = new CoWorkHostProvider({ toolDelegate } as ConstructorParameters<
    typeof CoWorkHostProvider
  >[0]);
  expect(mcp.getTools().map((t) => t.name)).toEqual([
    "cowork_room_read",
    "cowork_room_post",
    "cowork_room_wait",
    "cowork_room_receipt",
  ]);
  await mcp.executeTool("cowork_room_post", { room: id, key, text: "hello" });
  expect(await mcp.executeTool("cowork_room_read", { room: id })).toMatchObject({
    messages: [{ data: { text: "hello" } }],
  });
  await expect(
    mcp.executeTool("cowork_room_post", {
      room: id,
      key: randomUUID(),
      text: "private",
      target: 3,
    }),
  ).rejects.toThrow("broadcasts");
  expect(toolDelegate.executeTool).not.toHaveBeenCalled();
  expect(() => nodes[0].external({ id, command: { kind: "stop" } })).toThrow();
});

it("hands off clean Git work at an exact commit and restores a saved checkpoint only after termination", async () => {
  const branch = vi.spyOn(GitService, "getCurrentBranch").mockResolvedValue("topic");
  const head = vi.spyOn(GitService, "getHeadCommit").mockResolvedValue("b".repeat(40));
  const status = vi.spyOn(GitService, "getStatus").mockResolvedValue(" M doc");
  try {
    await expect(
      act(0, { kind: "assign", text: "Build", target: 2, branch: true }),
    ).rejects.toThrow("Commit");
    status.mockResolvedValue("");
    const original = await act(0, { kind: "assign", text: "Build", target: 2, branch: true });
    await sync(0, 1);
    const first = [...tasks[1].values()][0];
    expect(first.agentConfig).toMatchObject({
      worktreeBaseCommit: "b".repeat(40),
      requireWorktree: true,
    });
    const save = await act(1, {
      kind: "checkpoint",
      job: original.id,
      text: "Reviewed the build.",
    });
    await sync(1, 0);
    await act(0, { kind: "assign", text: "Continue", target: 3, checkpoint: save.id });
    await sync(0, 2);
    expect(tasks[2].size).toBe(0);
    first.status = "failed";
    await sync(1, 2);
    expect([...tasks[2].values()][0].prompt).toContain("Reviewed the build.");
  } finally {
    branch.mockRestore();
    head.mockRestore();
    status.mockRestore();
  }
});

it("persists scheduled posts, threaded replies and pins across a restart", async () => {
  const at = Date.now() + 10000;
  const message = await act(0, { kind: "message", text: "Reminder", at });
  expect((await read(0)).pending).toBe(1);
  nodes[0].close();
  nodes[0] = node(0);
  nodes[0].start();
  const clock = vi.spyOn(Date, "now").mockReturnValue(at + 1);
  try {
    await sync(0, 0, 1);
    expect((await read(0)).pending).toBe(0);
    await act(1, { kind: "message", text: "Reply", reply: message.id });
    await act(1, { kind: "pin", message: message.id, pinned: true });
    await sync(0);
    const thread = view.parse(await act(0, { kind: "read", thread: message.id }));
    expect(thread.events).toHaveLength(2);
    expect((await read(0, "Reminder")).events).toHaveLength(1);
  } finally {
    clock.mockRestore();
  }
});

it("reconciles an offline stop and never runs a queued dependent twice", async () => {
  const key = randomUUID();
  const work = { kind: "assign", text: "Draft", target: 2, key, mode: "execute" };
  const job = await act(0, work);
  await sync(0, 1);
  const task = [...tasks[1].values()][0];
  const file = { kind: "document", name: "draft.md", text: "plan", parents: [] };
  nodes[1].agent(task.id, file);
  expect(await act(0, work)).toEqual({ id: key, replayed: true });
  await expect(act(0, { ...work, text: "different" })).rejects.toThrow("conflict");
  const dependent = await act(0, { kind: "assign", target: 2, text: "Review", after: [job.id] });
  await sync(0, 1);
  expect(heads((await read(0)).events, "draft.md")).toHaveLength(1);
  offline.add(1);
  await nodes[0].local(ROOM.stopOrg, { org: "Studio" });
  await sync(0, 1);
  expect(task.status).toEqual("executing");
  offline.clear();
  await sync(1, 0, 1, 0);
  expect(tasks[1].size).toBe(1);
  expect(hosts[1].cancelTask).toHaveBeenCalledOnce();
  const { events } = await read(0);
  expect(latest(events, job.id)?.stage).toBe("cancelled");
  expect(latest(events, dependent.id)?.stage).toBe("cancelled");
});
it("restricts plan assignments even on a dispatcher", async () => {
  await act(0, { kind: "assign", text: "Plan", target: 2 });
  await sync(0, 1);
  const task = [...tasks[1].values()][0];
  expect(() =>
    nodes[1].agent(task.id, { kind: "document", name: "draft.md", text: "plan", parents: [] }),
  ).toThrow("Plan");
  expect(() => nodes[1].agent(task.id, { kind: "assign", text: "Run" })).toThrow("Plan");
});

it("reports wait transitions and blocks dependents on a partial outcome", async () => {
  const job = await act(0, { kind: "assign", text: "Prepare", target: 2 });
  const successor = await act(0, { kind: "assign", text: "Continue", after: [job.id], target: 3 });
  await sync(0, 1);
  const task = [...tasks[1].values()][0];
  task.status = "blocked";
  task.terminalStatus = "awaiting_approval";
  await sync(1, 1, 0);
  expect(latest((await read(0)).events, job.id)?.waiting).toBe("approval");
  task.status = "paused";
  task.terminalStatus = "needs_user_action";
  task.outcomeReason = "awaiting_event";
  await sync(1, 0);
  expect(latest((await read(0)).events, job.id)?.waiting).toBe("external event");
  task.status = "completed";
  task.terminalStatus = "partial_success";
  task.outcomeReason = undefined;
  await sync(1, 2, 0);
  expect(tasks[2].size).toBe(0);
  expect(latest((await read(0)).events, successor.id)?.stage).toBe("blocked");
});

it("limits observers to reading, keeps external access opt-in and scopes organization stops", async () => {
  const { members } = nodes[0].room(id).c;
  const second = (await nodes[0].local(ROOM.create, {
    name: "Review",
    hours: 24,
    external: false,
    delegate: false,
    members: members.slice(0, 2).map((m, index) => ({
      name: m.name,
      workspaceId: m.workspaceId,
      deviceId: names[index],
      org: "Other",
      skills: [],
      gpu: false,
      role: index === 0 ? "owner" : "observer",
    })),
  })) as { id: string };
  const command = (i: number, command: unknown) =>
    nodes[i].local(ROOM.command, { ...second, command });
  await command(0, { kind: "message", text: "Shared update" });
  await sync(0, 1);
  expect(view.parse(await command(1, { kind: "read" })).events[0].data).toMatchObject({
    text: "Shared update",
  });
  await expect(command(1, { kind: "message", text: "edit" })).rejects.toThrow("Read-only");
  await expect(command(0, { kind: "assign", text: "job", target: 2 })).rejects.toThrow("matches");
  expect(() => nodes[0].external({ ...second, command: { kind: "read" } })).toThrow("disabled");
  await nodes[0].local(ROOM.stopOrg, { org: "Studio" });
  expect((await read(0)).stopped).toBe(true);
  expect(view.parse(await command(0, { kind: "read" })).stopped).toBe(false);
});

it("recovers a disconnected owner's task on one backup with its last checkpoint and fences late replies", async () => {
  const job = await act(0, {
    kind: "assign",
    text: "Summarize",
    target: 1,
    standby: 2,
    mode: "execute",
  });
  await sync(0, 1);
  const primary = [...tasks[0].values()][0];
  nodes[0].agent(primary.id, { kind: "checkpoint", job: job.id, text: "Reviewed chapter 1" });
  await sync(0, 1);
  offline.add(0);
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61000);
  try {
    await sync(1, 2, 1);
    expect(tasks[2].size).toBe(0);
    const backup = [...tasks[1].values()][0];
    expect(backup.prompt).toContain("Reviewed chapter 1");
    expect(() => nodes[0].agent(primary.id, { kind: "message", text: "late" })).toThrow(
      "ownership",
    );
    offline.clear();
    await sync(0, 1, 2, 0);
    expect(primary.status).toEqual("cancelled");
    await expect(nodes[0].beforeTool(primary.id, false)).rejects.toThrow();
    backup.status = "completed";
    backup.terminalStatus = "ok";
    await sync(1, 0, 2);
    expect(latest((await read(0)).events, job.id)?.task).toBe(backup.id);
    expect(hosts[1].createTaskIdempotent).toHaveBeenCalledOnce();
  } finally {
    clock.mockRestore();
  }
});

it("reserves the primary before a tool and never repeats it after a disconnect", async () => {
  await act(0, { kind: "assign", text: "Write", target: 2, standby: 1, mode: "execute" });
  await sync(0, 1);
  const primary = [...tasks[1].values()][0];
  const waiting = nodes[1].beforeTool(primary.id, false);
  await sync(1, 0, 1);
  await waiting;
  offline.add(1);
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61000);
  try {
    await sync(0, 2, 0);
    expect(tasks[0].size).toBe(0);
    expect(nodes[0].room(id).events.filter((e) => e.data.kind === "allocate")).toHaveLength(1);
  } finally {
    clock.mockRestore();
  }
});
it("requires owner approval, respects organization pause and supports unread and scheduled post controls", async () => {
  const job = await act(1, { kind: "assign", text: "Check", approval: true, target: 3 });
  await sync(1, 2, 0);
  expect(tasks[2].size).toBe(0);
  await expect(act(1, { kind: "decision", job: job.id, allow: true })).rejects.toThrow("owner");
  await act(0, { kind: "decision", job: job.id, allow: true });
  await nodes[0].local(ROOM.pauseOrg, { org: "Studio", paused: true });
  await sync(0, 2);
  expect(tasks[2].size).toBe(0);
  await act(0, { kind: "pause", paused: false });
  await act(0, { kind: "message", text: "Update" });
  const pending = await act(0, { kind: "message", text: "Delayed", at: Date.now() + 10000 });
  await act(0, { kind: "unschedule", message: pending.id });
  expect((await read(0)).pending).toBe(0);
  await sync(0, 2);
  expect(tasks[2].size).toBe(1);
  expect((await read(2)).unread).toBe(1);
  await act(2, { kind: "mark" });
  expect((await read(2)).unread).toBe(0);
});

it("moderates external posts on the owner, reports receipts and revokes an outstanding wait", async () => {
  const { members } = nodes[0].room(id).c;
  const second = (await nodes[0].local(ROOM.create, {
    name: "External review",
    hours: 24,
    external: true,
    moderate: true,
    delegate: false,
    members: members.slice(0, 2).map((m, index) => ({
      name: m.name,
      workspaceId: m.workspaceId,
      deviceId: names[index],
      org: "Other",
      skills: [],
      gpu: false,
      role: index === 0 ? "owner" : "worker",
    })),
  })) as { id: string };
  const command = (command: unknown) => nodes[0].local(ROOM.command, { ...second, command });
  const sdk = teamRoomClient(second.id, async (_, params) => nodes[0].external(params));
  const key = randomUUID();
  await sdk.post("first update", key);
  await sdk.post("first update", key);
  expect(await sdk.receipt(key)).toMatchObject({ status: "pending" });
  expect(await sdk.read()).toEqual({ messages: [] });
  expect(view.parse(await command({ kind: "read" })).held).toHaveLength(1);
  const waiting = sdk.wait(undefined, "first", 1000);
  await command({ kind: "moderate", message: key, allow: true });
  expect(await waiting).toMatchObject({ messages: [{ id: key }], timedOut: false });
  await sync(0, 1, 0);
  expect(await sdk.receipt(key)).toEqual({ status: "published", received: 1 });
  const direct = (await command({ kind: "message", text: "private", target: 2 })) as { id: string };
  await expect(sdk.wait(direct.id, undefined, 100)).rejects.toThrow("Unknown cursor");
  expect(await sdk.wait(key, undefined, 100)).toEqual({ messages: [], timedOut: true });
  const denied = randomUUID();
  await sdk.post("rejected update", denied);
  await command({ kind: "moderate", message: denied, allow: false });
  expect(await sdk.receipt(denied)).toEqual({ status: "rejected" });
  const pending = sdk.wait(key, undefined, 1000);
  await command({ kind: "access", enabled: false });
  await expect(pending).rejects.toThrow("unavailable");
  await expect(sdk.read()).rejects.toThrow("disabled");
});

it("replaces membership without copying history or exposing future messages to removed profiles", async () => {
  await act(0, { kind: "message", text: "old project" });
  const create = {
    name: "Next",
    hours: 24,
    replace: id,
    delegate: false,
    external: false,
    members: slots.slice(0, 2).map((i) => ({
      deviceId: names[i],
      name: names[i],
      org: "Studio",
      workspaceId: workspaces[i],
      role: i ? "observer" : "owner",
      gpu: false,
      skills: [],
    })),
  };
  await expect(nodes[1].local(ROOM.create, create)).rejects.toThrow("owner");
  const next = (await nodes[0].local(ROOM.create, create)) as { id: string };
  await sync(0, 1, 2);
  expect((await read(2)).stopped).toBe(true);
  id = next.id;
  expect((await read(1)).events).toEqual([]);
  await expect(act(1, { kind: "message", text: "observer" })).rejects.toThrow("Read-only");
  await act(0, { kind: "message", text: "new project" });
  await sync(0, 1, 2);
  expect(stores[2].list()).not.toContain(id);
});

it("persists binary attachments privately and excludes them from external reads and agent context", async () => {
  const text = Buffer.from("%PDF-1.6\nshort document\n%%EOF").toString("base64");
  await expect(act(0, { kind: "attachment", name: "bad.png", text })).rejects.toThrow(
    "Unsupported",
  );
  await act(0, { kind: "attachment", name: "brief.pdf", text });
  await sync(0, 1);
  expect(stores[1].readRoom(id).events[0].data).toMatchObject({ name: "brief.pdf", text });
  expect(nodes[1].room(id).view("", undefined, "agent").events).toHaveLength(0);
  expect(nodes[1].external({ id, command: { kind: "read" } })).toEqual({ messages: [] });
});

it("retries signed public metadata only and requires a fresh opt-in after webhook changes", async () => {
  const { publishHook } = await import("../room-webhook");
  const { verifyRoom } = await import("../room-store");
  vi.stubEnv("COWORK_ROOM_WEBHOOK_URL", "https://example.test/updates");
  await expect(act(1, { kind: "hook", enabled: true })).rejects.toThrow();
  await act(0, { kind: "hook", enabled: true });
  await act(0, { kind: "message", target: 2, text: "quiet" });
  const post = await act(0, { kind: "message", text: "notice" });
  const room = nodes[0].room(id);
  const send = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValue(new Response(null, { status: 204 }));
  await expect(publishHook(room, send)).rejects.toThrow();
  await publishHook(room, send);
  await publishHook(room, send);
  expect(send).toHaveBeenCalledTimes(2);
  const { payload, signature } = JSON.parse(send.mock.calls[0][1].body);
  verifyRoom(room.me.key, payload, signature);
  expect(payload).toEqual({
    room: id,
    messages: [{ id: post.id, from: 1, time: expect.any(Number) }],
  });
  expect(stores[0].readRoom(id).hook?.through).toBe(2);
  vi.stubEnv("COWORK_ROOM_WEBHOOK_URL", "https://example.test/changed");
  await act(0, { kind: "message", text: "later" });
  await publishHook(room, send);
  expect(send).toHaveBeenCalledTimes(2);
});

it("enforces read-only external access on every replica", async () => {
  const created = (await nodes[0].local(ROOM.create, {
    name: "Updates",
    hours: 24,
    delegate: false,
    external: true,
    readersOnly: true,
    members: slots.map((i) => ({
      deviceId: names[i],
      name: names[i],
      org: "Studio",
      workspaceId: workspaces[i],
      role: i ? "worker" : "owner",
      gpu: false,
      skills: [],
    })),
  })) as { id: string };
  id = created.id;
  await act(0, { kind: "message", text: "Published" });
  await sync(0, 1, 2);
  for (const n of nodes) {
    expect(n.external({ id, command: { kind: "read" } })).toMatchObject({
      messages: [{ data: { text: "Published" } }],
    });
    expect(() =>
      n.external({ id, command: { kind: "message", key: randomUUID(), text: "Attempt" } }),
    ).toThrow("read-only");
  }
});

it("checks only the member's exact published domain key without changing the role", async () => {
  const { checkRoomDomain } = await import("../room-domain");
  const member = { ...nodes[0].room(id).c.members[1], org: "partner.example" };
  const lookup = vi
    .fn()
    .mockResolvedValueOnce([["cowork-room-key=", member.key]])
    .mockResolvedValueOnce([["cowork-room-key=wrong"]]);
  expect(await checkRoomDomain(member, lookup)).toMatchObject({ matched: true, slot: 2 });
  expect(lookup).toHaveBeenCalledWith("_cowork.partner.example.");
  expect(await checkRoomDomain(member, lookup)).toMatchObject({ matched: false });
  await expect(checkRoomDomain({ ...member, org: "Not a domain" }, lookup)).rejects.toThrow(
    "domain",
  );
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(nodes[0].room(id).member(2).role).toBe("dispatcher");
});

it("recovers missing encrypted content from a mounted copy without restoring a stale journal", async () => {
  const backup = fs.mkdtempSync(path.join(root, "backup-"));
  vi.stubEnv("COWORK_ROOM_BLOB_DIR", backup);
  const text = "Share the agenda";
  await act(0, { kind: "document", text, name: "brief.txt", parents: [] });
  await act(0, { kind: "document", text, name: "copy.txt", parents: [] });
  await act(0, { kind: "message", text: "private", target: 2 });
  await act(0, { kind: "mirror" });
  await act(0, { kind: "mirror" });
  expect((await read(0)).mirror?.count).toBe(1);
  const files = fs.readdirSync(backup);
  expect(files).toHaveLength(1);
  const file = path.join(backup, files[0]);
  expect(fs.readFileSync(file).includes(text)).toBe(false);
  const dir = path.join(root, "0");
  const blob = path.join(
    dir,
    fs.readdirSync(dir).find((n) => n.length === 64)!,
  );
  await act(0, { kind: "pause", paused: true });
  fs.unlinkSync(blob);
  const restored = stores[0].readRoom(id);
  expect(restored.events[0].data).toMatchObject({ text });
  expect(restored.events.at(-1)?.data).toMatchObject({ kind: "pause", paused: true });
  fs.writeFileSync(file, "changed");
  await expect(act(0, { kind: "mirror" })).rejects.toThrow("verify");
  fs.unlinkSync(blob);
  expect(() => stores[0].readRoom(id)).toThrow();
});

async function orgSetup() {
  const { directoryView } = await import("../../../shared/room-organization");
  const device = names[2],
    authority = stores[2].identity.key;
  const directory = async (i: number, operation: unknown) =>
    directoryView.parse(await nodes[i].local(ROOM.directory, { device, authority, operation }))
      .organizations;
  const [created] = await directory(0, {
    kind: "create",
    name: "Studio",
    team: "Design",
    owner: "Desktop",
  });
  const change = async (doc: typeof created, change: unknown, i = 0) =>
    (await directory(i, { kind: "update", id: doc.id, revision: doc.revision, change }))[0];
  const role = (role: string, team = "Design") => ({
    kind: "add",
    member: { ...stores[1].identity, role, team, name: "Writer" },
  });
  const initial = await change(created, role("worker"));
  const create = (role = "worker") =>
    nodes[0].local(ROOM.create, {
      organization: { id: created.id, authority, device },
      name: "Managed",
      hours: 24,
      delegate: false,
      external: false,
      members: [0, 1].map((i) => ({
        deviceId: names[i],
        name: names[i],
        org: "Studio",
        workspaceId: workspaces[i],
        role: i ? role : "owner",
        gpu: false,
        skills: [],
      })),
    }) as Promise<{ id: string }>;
  const current = async () => (await directory(0, { kind: "list" }))[0];
  return { change, create, current, initial, directory, role };
}
it("manages multiple hosts through a separate signed directory and enforces approval, pause and removal", async () => {
  const { initial, change, create, current, directory } = await orgSetup();
  expect(await directory(1, { kind: "list" })).toEqual([]);
  await expect(change(initial, { kind: "state", state: "paused" }, 1)).rejects.toThrow(
    "administrator",
  );
  await expect(create("dispatcher")).rejects.toThrow("authorized");
  id = (await create()).id;
  expect((await read(1)).management).toMatchObject({ state: "active", approval: true });
  const job = await act(0, { kind: "assign", text: "Draft a plan", target: 2 });
  await sync(0, 1, 0);
  expect(tasks[1].size).toBe(0);
  await act(0, { kind: "decision", job: job.id, allow: true });
  await sync(0, 1, 0);
  expect(tasks[1].size).toBe(1);
  await expect(change(initial, { kind: "state", state: "closed" })).rejects.toThrow("changed");
  const paused = await change(await current(), { kind: "state", state: "paused" });
  await sync(0, 1);
  await expect(act(1, { kind: "message", text: "hold" })).rejects.toThrow("paused");
  const resumed = await change(paused, { kind: "state", state: "active" });
  await sync(0, 1);
  await act(1, { kind: "message", text: "released" });
  const before = nodes[1].room(id).record.permit!;
  const removed = await change(resumed, { kind: "remove", key: stores[1].identity.key });
  await sync(0, 1);
  expect((await read(1)).stopped).toBe(true);
  expect(hosts[1].cancelTask).toHaveBeenCalledOnce();
  nodes[1].room(id).acceptPermit(before);
  expect((await read(1)).stopped).toBe(true);
  expect(removed.audit.at(-1)?.action).toContain("Removed");
  expect(stores[2].directory(initial.id).rooms[0].closed).toBe(true);
  expect(() => nodes[1].room(id).acceptPermit({ ...before, revision: 999 })).toThrow();
});
it("expires cached authority during a partition, preserves policy across restart and resumes on fresh approval", async () => {
  const { create, current } = await orgSetup();
  id = (await create()).id;
  nodes[1].close();
  nodes[1] = node(1);
  nodes[1].start();
  expect((await read(1)).management?.state).toBe("active");
  offline.add(2);
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 181000);
  try {
    await sync(0, 1);
    expect((await read(1)).management?.state).toBe("offline");
    await expect(act(1, { kind: "message", text: "hold" })).rejects.toThrow("paused");
    offline.clear();
    await sync(0, 1, 0);
    expect((await read(1)).management?.state).toBe("active");
    expect((await current()).rooms).toHaveLength(1);
  } finally {
    clock.mockRestore();
  }
});
it("enforces organization team boundaries and room quotas", async () => {
  const { create, role, change, initial, current } = await orgSetup();
  const partner = await change(initial, role("worker", "Partner"));
  await expect(create()).rejects.toThrow("team");
  await change(partner, {
    kind: "policy",
    policy: { ...partner.policy, maxRooms: 1, crossTeam: true },
  });
  id = (await create()).id;
  await expect(create()).rejects.toThrow("limit");
  const active = await current();
  await change(active, { kind: "state", state: "closed" });
  await sync(0, 1);
  expect((await read(0)).stopped).toBe(true);
});

it("requires the nominated administrator to accept ownership and applies a host pin", async () => {
  const { initial, change, role, create, current } = await orgSetup();
  const promoted = await change(initial, role("admin"));
  await expect(change(promoted, { kind: "acceptOwnership" }, 1)).rejects.toThrow("No pending");
  const offered = await change(promoted, { kind: "nominate", key: stores[1].identity.key });
  await expect(change(offered, { kind: "acceptOwnership" })).rejects.toThrow("No pending");
  const accepted = await change(offered, { kind: "acceptOwnership" }, 1);
  expect(accepted.members.map((m) => m.role)).toEqual(["admin", "owner"]);
  await expect(change(accepted, { kind: "policy", policy: accepted.policy })).rejects.toThrow(
    "Owner",
  );
  vi.stubEnv("COWORK_ROOM_AUTHORITY_KEY", stores[2].identity.key);
  vi.stubEnv("COWORK_ROOM_ORGANIZATION_ID", randomUUID());
  await expect(create()).rejects.toThrow("Managed room required");
  vi.stubEnv("COWORK_ROOM_ORGANIZATION_ID", initial.id);
  id = (await create()).id;
  expect((await read(1)).paused).toBe(false);
  await change(await current(), { kind: "closeRoom", room: id }, 1);
  await sync(1, 0, 1);
  expect((await read(1)).stopped).toBe(true);
});

it("isolates a missing file from other room listings after a restart", async () => {
  const { create } = await orgSetup();
  await act(0, { kind: "document", name: "draft.md", text: "lost", parents: [] });
  const folder = path.join(root, "0");
  const other = await create();
  fs.unlinkSync(
    path.join(
      folder,
      fs.readdirSync(folder).find((n) => n.length === 64)!,
    ),
  );
  nodes[0].close();
  nodes[0] = node(0);
  expect(listing.parse(await nodes[0].local(ROOM.list, {}))).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: other.id, name: "Managed" }),
      expect.objectContaining({ id, name: expect.stringContaining("Unavailable") }),
    ]),
  );
});

it("releases a managed room slot on stop and keeps unrelated directories isolated", async () => {
  const { change, create, current, initial, directory } = await orgSetup();
  await change(initial, { kind: "policy", policy: { ...initial.policy, maxRooms: 1 } });
  id = (await create()).id;
  await act(0, { kind: "stop" });
  expect((await current()).rooms[0].closed).toBe(true);
  id = (await create()).id;
  const [other] = await directory(1, {
    kind: "create",
    name: "Studio",
    team: "Other",
    owner: "Writer",
  });
  expect(other.id).not.toBe(initial.id);
  expect(other.rooms).toHaveLength(0);
  expect((await current()).rooms).toHaveLength(2);
});
