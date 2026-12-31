import { describe, expect, it } from "vitest";

import type { Task, Workspace } from "../../../../shared/types";
import type { SidebarWorkspaceSettings } from "../../Sidebar";
import { STRIP_RECENT_SESSION_LIMIT, buildSidebarStrip } from "../sidebar-strip";
import { readSidebarPanelHidden, writeSidebarPanelHidden } from "../sidebar-panel-hidden";
import { SIDEBAR_TINT_COUNT, getProjectTints, getSessionTints } from "../sidebar-tints";

const task = (id: string, patch: Partial<Task> = {}): Task => ({
  id,
  title: `Session ${id}`,
  prompt: id,
  status: "completed",
  workspaceId: "loose",
  createdAt: 1,
  updatedAt: 1,
  ...patch,
});

const workspace = (id: string, name: string, createdAt = 1): Workspace => ({
  id,
  name,
  path: `/Users/me/${id}`,
  createdAt,
  permissions: { read: true, write: true, delete: false, network: false, shell: false },
});

const settings = (patch: Partial<SidebarWorkspaceSettings> = {}): SidebarWorkspaceSettings => ({
  visibleWorkspaceIds: [],
  pinnedWorkspaceIds: [],
  expandedWorkspaceIds: [],
  collapsedWorkspaceIds: [],
  labels: {},
  ...patch,
});

const build = (patch: Partial<Parameters<typeof buildSidebarStrip>[0]>) =>
  buildSidebarStrip({
    tasks: [],
    workspaces: [],
    settings: settings(),
    selectedTaskId: null,
    unseenCompletedTaskIds: [],
    ...patch,
  });

describe("buildSidebarStrip", () => {
  it("lists only the projects the panel shows, pinned first and then by name", () => {
    const strip = build({
      workspaces: [workspace("a", "Zebra"), workspace("b", "Apple"), workspace("c", "Mango")],
      settings: settings({ visibleWorkspaceIds: ["a", "b"], pinnedWorkspaceIds: ["a"] }),
    });
    expect(strip.projects.map((project) => project.label)).toEqual(["Zebra", "Apple"]);
  });

  it("keeps a project's sessions under the project", () => {
    const strip = build({
      workspaces: [workspace("a", "Site")],
      settings: settings({ visibleWorkspaceIds: ["a"], labels: { a: "My site" } }),
      tasks: [task("in", { workspaceId: "a" }), task("out")],
      selectedTaskId: "in",
    });
    expect(strip.projects[0]).toMatchObject({ label: "My site", current: true });
    expect(strip.projects[0].sessions.map((session) => session.id)).toEqual(["in"]);
    expect(strip.sessions.map((session) => session.id)).toEqual(["out"]);
  });

  it("lists a paired computer's sessions apart from the projects of this one", () => {
    const pairedComputers = [{ id: "studio", name: "Studio", nodeId: "node", online: true }];
    const there = task("there", {
      workspaceId: "a",
      targetNodeId: "node",
      pairedComputer: { id: "studio", name: "Studio", online: true },
    });
    const patch = {
      workspaces: [workspace("a", "Site")],
      tasks: [task("in", { workspaceId: "a" }), there],
      pairedComputers,
    };
    const strip = build({ ...patch, settings: settings({ visibleWorkspaceIds: ["a"] }) });
    expect(strip.projects[0].sessions.map((session) => session.id)).toEqual(["in"]);
    expect(strip.sessions.map((session) => session.id)).toEqual(["there"]);
    const hidden = build({
      ...patch,
      settings: settings({ visibleWorkspaceIds: ["a"], hiddenComputerIds: ["studio"] }),
    });
    expect(hidden.sessions).toEqual([]);
  });

  it("shows on the project the most pressing state of its sessions", () => {
    const strip = build({
      workspaces: [workspace("a", "Site")],
      settings: settings({ visibleWorkspaceIds: ["a"] }),
      tasks: [
        task("run", { workspaceId: "a", status: "executing" }),
        task("wait", { workspaceId: "a", status: "paused" }),
      ],
    });
    expect(strip.projects[0].state).toBe("needs-you");
  });

  it("marks a session when one of its sub-agents waits, and opens as current for it", () => {
    const strip = build({
      tasks: [
        task("root", { status: "executing" }),
        task("child", { parentTaskId: "root", status: "paused" }),
      ],
      selectedTaskId: "child",
    });
    expect(strip.sessions).toHaveLength(1);
    expect(strip.sessions[0]).toMatchObject({ id: "root", state: "needs-you", current: true });
  });

  it("marks a new result until the session is open", () => {
    const input = { tasks: [task("done")], unseenCompletedTaskIds: ["done"] };
    expect(build(input).sessions[0]).toMatchObject({ state: "unread", stateLabel: "New result" });
    expect(build({ ...input, selectedTaskId: "done" }).sessions[0].state).toBeNull();
  });

  it("limits finished sessions but keeps older ones that wait on the person", () => {
    const recent = Array.from({ length: 9 }, (_, index) =>
      task(`r${index}`, { createdAt: 10 + index, updatedAt: 10 + index }),
    );
    const strip = build({ tasks: [...recent, task("old", { status: "paused" })] });
    expect(strip.sessions).toHaveLength(STRIP_RECENT_SESSION_LIMIT + 1);
    expect(strip.sessions.at(-1)?.id).toBe("old");
  });

  it("leaves out failed and automated sessions that need nothing", () => {
    const strip = build({
      tasks: [task("failed", { status: "failed" }), task("cron", { source: "cron" }), task("ok")],
    });
    expect(strip.sessions.map((session) => session.id)).toEqual(["ok"]);
  });

  it("doesn't move icons when a session gets new activity", () => {
    const order = (updatedAt: number) =>
      build({
        tasks: [task("a", { createdAt: 1, updatedAt }), task("b", { createdAt: 2, updatedAt: 2 })],
      }).sessions.map((session) => session.id);
    expect(order(1)).toEqual(["b", "a"]);
    expect(order(99)).toEqual(["b", "a"]);
  });
});

describe("project tints", () => {
  it("gives a new project the next colour without changing the others", () => {
    const first = [
      { id: "a", createdAt: 1 },
      { id: "b", createdAt: 2 },
    ];
    const before = getProjectTints(first);
    const after = getProjectTints([{ id: "c", createdAt: 3 }, ...first]);
    expect(after.get("a")).toBe(before.get("a"));
    expect(after.get("b")).toBe(before.get("b"));
    expect(new Set(after.values()).size).toBe(3);
    expect([...after.values()].every((tint) => tint < SIDEBAR_TINT_COUNT)).toBe(true);
  });
});

describe("session tints", () => {
  it("differ between neighbours, and stay when a new session is added on top", () => {
    const ids = Array.from({ length: 40 }, (_, index) => `session-${index}`);
    const tints = getSessionTints(ids);
    tints.forEach((tint, index) => {
      expect(tint).toBeLessThan(SIDEBAR_TINT_COUNT);
      expect(tint).not.toBe(tints[index + 1]);
      expect(tint).not.toBe(tints[index + 2]);
    });
    expect(getSessionTints(["new", ...ids]).slice(1)).toEqual(tints);
  });
});

describe("the hidden panel choice", () => {
  it("is off until chosen and survives a restart", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    };
    expect(readSidebarPanelHidden(storage)).toBe(false);
    writeSidebarPanelHidden(true, storage);
    expect(readSidebarPanelHidden(storage)).toBe(true);
    writeSidebarPanelHidden(false, storage);
    expect(readSidebarPanelHidden(storage)).toBe(false);
  });
});
