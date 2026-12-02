import { describe, expect, it } from "vitest";
import type { Task } from "../../../../shared/types";
import {
  countSidebarSessionStates,
  filterSidebarSessionsByState,
  sidebarSessionNeedsYou,
} from "../../../utils/sidebar-session-state";
import { splitNeedsYouSessions, trackWaitingSince } from "../sidebar-needs-you";

interface Node {
  task: Task;
  children: Node[];
}

const node = (id: string, extra: Partial<Task> = {}, children: Node[] = []): Node => ({
  task: {
    id,
    title: id,
    status: "completed",
    createdAt: 0,
    updatedAt: 0,
    ...extra,
  } as Task,
  children,
});

const ids = (nodes: readonly Node[]) => nodes.map((entry) => entry.task.id);

// "Needs you" comes from the shared classification: a paused or blocked session needs you.
const waiting: Partial<Task> = { status: "paused" };
const needsYou = (entry: Node) => sidebarSessionNeedsYou(entry);

describe("splitNeedsYouSessions", () => {
  it("puts sessions that need you in the group and keeps the rest in the order given", () => {
    const list = [node("a"), node("b", waiting), node("c"), node("d", { status: "blocked" })];
    const split = splitNeedsYouSessions(list, { needsYou, waitingSince: () => undefined });
    expect(ids(split.group)).toEqual(["b", "d"]);
    expect(ids(split.rest)).toEqual(["a", "c"]);
  });

  it("lifts a pinned session that needs you into the group, out of Pinned", () => {
    const list = [node("pinned", { ...waiting, pinned: true }), node("other", { pinned: true })];
    const split = splitNeedsYouSessions(list, { needsYou, waitingSince: () => undefined });
    expect(ids(split.group)).toEqual(["pinned"]);
    expect(ids(split.rest)).toEqual(["other"]);
  });

  it("lifts a session whose sub-agent needs you, keeping its child rows", () => {
    const parent = node("parent", { status: "executing" }, [node("child", waiting)]);
    const split = splitNeedsYouSessions([parent], { needsYou, waitingSince: () => undefined });
    expect(ids(split.group)).toEqual(["parent"]);
    expect(ids(split.group[0].children)).toEqual(["child"]);
  });

  it("returns a session that stops needing you to its usual place", () => {
    const before = [node("a"), node("b", waiting), node("c")];
    expect(ids(splitNeedsYouSessions(before, { needsYou, waitingSince: () => 1 }).rest)).toEqual([
      "a",
      "c",
    ]);
    const after = [node("a"), node("b"), node("c")];
    const split = splitNeedsYouSessions(after, { needsYou, waitingSince: () => undefined });
    expect(split.group).toEqual([]);
    expect(ids(split.rest)).toEqual(["a", "b", "c"]);
  });

  it("lists every session once, even when it is passed twice", () => {
    const b = node("b", waiting);
    const split = splitNeedsYouSessions([node("a"), b, b, node("a")], {
      needsYou,
      waitingSince: () => undefined,
    });
    const all = [...ids(split.group), ...ids(split.rest)];
    expect(all).toEqual(["b", "a"]);
    expect(new Set(all).size).toBe(all.length);
  });

  it("orders the group oldest waiting first, then by creation time", () => {
    const since: Record<string, number> = { late: 300, early: 100 };
    const list = [
      node("late", { ...waiting, createdAt: 1, updatedAt: 999 }),
      node("tie-new", { ...waiting, createdAt: 50 }),
      node("early", { ...waiting, createdAt: 2 }),
      node("tie-old", { ...waiting, createdAt: 10 }),
    ];
    const split = splitNeedsYouSessions(list, {
      needsYou,
      waitingSince: (id) => since[id] ?? 200,
    });
    expect(ids(split.group)).toEqual(["early", "tie-old", "tie-new", "late"]);
  });

  it("keeps the group's order when a session's activity changes its recency", () => {
    const since: Record<string, number> = { a: 1, b: 2 };
    const options = { needsYou, waitingSince: (id: string) => since[id] };
    const first = splitNeedsYouSessions(
      [node("b", { ...waiting, updatedAt: 20 }), node("a", { ...waiting, updatedAt: 10 })],
      options,
    );
    const later = splitNeedsYouSessions(
      [node("a", { ...waiting, updatedAt: 30 }), node("b", { ...waiting, updatedAt: 20 })],
      options,
    );
    expect(ids(first.group)).toEqual(["a", "b"]);
    expect(ids(later.group)).toEqual(["a", "b"]);
  });

  it("leaves the filter chips' counts and filtering as they were", () => {
    const list = [
      node("a"),
      node("b", waiting),
      node("c", { status: "executing" }),
      node("d", { status: "executing" }, [node("d1", waiting)]),
    ];
    const countsBefore = countSidebarSessionStates(list);
    const filteredBefore = ids(filterSidebarSessionsByState(list, "needs-you"));
    const split = splitNeedsYouSessions(list, { needsYou, waitingSince: () => undefined });
    expect(countSidebarSessionStates(list)).toEqual(countsBefore);
    expect(ids(filterSidebarSessionsByState(list, "needs-you"))).toEqual(filteredBefore);
    // The group holds exactly what the Needs you count says.
    expect(split.group).toHaveLength(countsBefore["needs-you"]);
    expect(ids(split.group).sort()).toEqual([...filteredBefore].sort());
  });
});

describe("trackWaitingSince", () => {
  it("keeps the first time a session was seen waiting", () => {
    const first = trackWaitingSince(new Map(), ["a"], 100);
    const second = trackWaitingSince(first, ["a", "b"], 200);
    expect([...second]).toEqual([
      ["a", 100],
      ["b", 200],
    ]);
  });

  it("forgets a session that stops waiting, so waiting again counts as new", () => {
    const first = trackWaitingSince(new Map(), ["a", "b"], 100);
    const left = trackWaitingSince(first, ["b"], 200);
    expect(left.has("a")).toBe(false);
    const back = trackWaitingSince(left, ["a", "b"], 300);
    expect(back.get("a")).toBe(300);
    expect(back.get("b")).toBe(100);
  });

  it("returns the same map when nothing changed", () => {
    const first = trackWaitingSince(new Map(), ["a"], 100);
    expect(trackWaitingSince(first, ["a"], 500)).toBe(first);
  });
});
