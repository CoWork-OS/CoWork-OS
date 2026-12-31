import { describe, expect, it } from "vitest";
import type { Task } from "../../../shared/types";
import { nestChildSessions } from "../child-session-tree";

interface Node {
  task: Task;
  children: Node[];
  synthetic?: boolean;
}

const session = (id: string, startedBy?: string, extra: Partial<Task> = {}): Node => ({
  task: {
    id,
    title: id,
    status: "completed",
    workspaceId: "ws-1",
    createdAt: 1,
    updatedAt: 1,
    ...(startedBy ? { agentConfig: { startedFrom: { taskId: startedBy, kind: "asked" } } } : {}),
    ...extra,
  } as unknown as Task,
  children: [],
});
const shape = (nodes: Node[]): unknown[] =>
  nodes.map((node) => (node.children.length ? [node.task.id, shape(node.children)] : node.task.id));
const anywhere = { staysApart: () => false, canHold: () => true };

describe("nestChildSessions", () => {
  it("puts sessions under the one that started them, newest first, at any depth", () => {
    const nodes = [
      session("first"),
      session("a", "first", { updatedAt: 5 }),
      session("b", "first", { updatedAt: 9 }),
      session("a1", "a"),
      session("other"),
    ];
    expect(shape(nestChildSessions(nodes, anywhere))).toEqual([
      ["first", ["b", ["a", ["a1"]]]],
      "other",
    ]);
  });

  it("keeps the group as recent as its newest session, without changing the task itself", () => {
    const first = session("first", undefined, { updatedAt: 2 });
    const [nested] = nestChildSessions([first, session("a", "first", { updatedAt: 9 })], anywhere);
    expect(nested.task.updatedAt).toBe(9);
    expect(first.task.updatedAt).toBe(2);
  });

  it("keeps sub-agents below the sessions", () => {
    const first = { ...session("first"), children: [session("helper")] };
    expect(shape(nestChildSessions([first, session("a", "first")], anywhere))).toEqual([
      ["first", ["a", "helper"]],
    ]);
  });

  it("lists a session on its own when it cannot sit under the first one", () => {
    const nodes = [
      session("first"),
      session("pinned", "first", { pinned: true }),
      session("elsewhere", "first", { workspaceId: "ws-2" }),
      session("orphan", "archived"),
    ];
    const options = { staysApart: (task: Task) => Boolean(task.pinned), canHold: () => true };
    expect(shape(nestChildSessions(nodes, options))).toEqual([
      "first",
      "pinned",
      "elsewhere",
      "orphan",
    ]);
    const asleep = { staysApart: () => false, canHold: (task: Task) => task.id !== "first" };
    expect(shape(nestChildSessions([session("first"), session("a", "first")], asleep))).toEqual([
      "first",
      "a",
    ]);
  });

  it("never loses sessions that point at each other or at themselves", () => {
    const nodes = [session("a", "b"), session("b", "a"), session("self", "self")];
    const ids = JSON.stringify(shape(nestChildSessions(nodes, anywhere)));
    for (const id of ["a", "b", "self"]) expect(ids).toContain(`"${id}"`);
  });
});
