import { describe, expect, it } from "vitest";
import type { PairedComputer } from "../../../shared/remote-sessions";
import type { Task, TaskEvent } from "../../../shared/types";
import {
  applyRemoteSessions,
  computerOfSession,
  findOpenRemoteRow,
  hiddenComputers,
  newlyFinishedSessions,
  THIS_COMPUTER,
  waitingVersion,
  withPairedComputers,
} from "../paired-sessions";

const task = (id: string, overrides: Partial<Task> = {}): Task => ({
  id,
  title: id,
  prompt: id,
  workspaceId: "workspace",
  createdAt: 100,
  updatedAt: 100,
  status: "completed",
  ...overrides,
});
const studio: PairedComputer = {
  id: "studio",
  name: "Studio",
  nodeId: "remote-gateway:studio",
  online: true,
};
const laptop: PairedComputer = { ...studio, id: "laptop", name: "Laptop", nodeId: "node-laptop" };
const there = (id: string, overrides: Partial<Task> = {}) =>
  task(id, { targetNodeId: studio.nodeId, ...overrides });

describe("withPairedComputers", () => {
  it("changes nothing for people without a paired computer", () => {
    const tasks = [task("one"), task("two")];
    expect(withPairedComputers(tasks, [])).toBe(tasks);
    expect(withPairedComputers(tasks, [studio])).toBe(tasks);
  });

  it("names the computer, and keeps rows that didn't change", () => {
    const tasks = [task("here"), there("one"), task("unknown", { targetNodeId: "gone" })];
    const first = withPairedComputers(tasks, [studio]);
    expect(first[0]).toBe(tasks[0]);
    expect(first[1].pairedComputer).toEqual({ id: "studio", name: "Studio", online: true });
    expect(first[2]).toBe(tasks[2]);
    expect(withPairedComputers(tasks, [studio])[1]).toBe(first[1]);
    const offline = withPairedComputers(tasks, [{ ...studio, online: false }]);
    expect(offline[1].pairedComputer?.online).toBe(false);
  });
});

describe("applyRemoteSessions", () => {
  const all = () => true;

  it("updates, adds and removes, and returns the same list when nothing changed", () => {
    const tasks = [task("here"), there("one"), there("two")];
    const next = applyRemoteSessions(
      tasks,
      { tasks: [there("one", { title: "Renamed" }), there("new")], removedTaskIds: ["two"] },
      all,
    );
    expect(next.map((entry) => entry.title)).toEqual(["here", "Renamed", "new"]);
    expect(next[0]).toBe(tasks[0]);
    expect(applyRemoteSessions(tasks, { removedTaskIds: ["absent"] }, all)).toBe(tasks);
    expect(applyRemoteSessions(tasks, { tasks: [there("old")] }, () => false)).toBe(tasks);
  });

  it("marks a listed session that finished since, once", () => {
    const tasks = [there("one", { status: "executing" }), there("two")];
    const change = [there("one"), there("two"), there("three")];
    expect(newlyFinishedSessions(tasks, change)).toEqual(["one"]);
  });
});

it("finds the row of an open session by its computer and the id it has there", () => {
  const rows = [
    task("one"),
    there(`${studio.nodeId}/one`),
    task("one-laptop", { targetNodeId: laptop.nodeId }),
  ];
  const open = { deviceId: "studio", taskId: "one" };
  expect(findOpenRemoteRow(rows, [studio, laptop], open)).toBe(rows[1]);
  expect(findOpenRemoteRow(rows, [laptop], open)).toBeUndefined();
});

describe("hiding a computer's sessions", () => {
  it("only applies while a computer is paired, and never hides every session", () => {
    expect([...hiddenComputers(["studio"], [studio, laptop])]).toEqual(["studio"]);
    expect([...hiddenComputers([THIS_COMPUTER], [studio])]).toEqual([THIS_COMPUTER]);
    expect([...hiddenComputers([THIS_COMPUTER, "studio"], [studio])]).toEqual([]);
    expect([...hiddenComputers([THIS_COMPUTER, "studio"], [])]).toEqual([]);
    expect([...hiddenComputers(["removed"], [studio])]).toEqual([]);
  });

  it("knows each session's computer", () => {
    const [here, one] = withPairedComputers([task("here"), there("one")], [studio]);
    expect(computerOfSession(here)).toBe(THIS_COMPUTER);
    expect(computerOfSession(one)).toBe("studio");
  });
});

describe("waitingVersion", () => {
  const events = (...types: string[]) =>
    types.map((type, index) => ({ id: `${type}-${index}`, type }) as TaskEvent);
  const waiting = there("sub", { status: "blocked", terminalStatus: "awaiting_approval" });

  it("changes when something is asked or answered, and not with every event", () => {
    const open = { task: there("one", { status: "executing" }), events: events("tool_call") };
    const before = waitingVersion([], studio, open);
    expect(
      waitingVersion([], studio, { ...open, events: events("tool_call", "tool_result") }),
    ).toBe(before);
    expect(
      waitingVersion([], studio, { ...open, events: events("tool_call", "approval_requested") }),
    ).not.toBe(before);
    expect(waitingVersion([waiting], studio, open)).not.toBe(before);
    expect(waitingVersion([task("here", { status: "paused" })], studio, open)).toBe(before);
    expect(waitingVersion([], { ...studio, online: false }, open)).not.toBe(before);
    expect(waitingVersion([waiting], studio, null)).toBe("");
  });
});
