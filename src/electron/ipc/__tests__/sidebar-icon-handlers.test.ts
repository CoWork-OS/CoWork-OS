import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));

import type { Task, Workspace } from "../../../shared/types";
import { handleSidebarIconPick } from "../sidebar-icon-handlers";

const provider = (answer: string | Error) => ({
  createMessage: vi.fn(async (_request: { messages: unknown }) => {
    if (answer instanceof Error) throw answer;
    return { content: [{ type: "text" as const, text: answer }], stopReason: "end_turn" as const };
  }),
});

const names: Record<string, string> = {
  t1: "Marble animation",
  t2: "Trip to Rome",
  local: "Private notes",
};

const deps = (cloud: ReturnType<typeof provider>, local = provider("1 writing")) => ({
  findTask: async (id: string) => (names[id] ? ({ id, title: names[id] } as Task) : undefined),
  findWorkspace: async (id: string) => ({ id, name: "Tax 2026" }) as Workspace,
  resolveModel: async (task?: Task) =>
    task?.id === "local"
      ? { key: "local", provider: local, model: "small" }
      : { key: "cloud", provider: cloud, model: "cheap" },
});

describe("sidebar icon picks", () => {
  it("asks once for everything on one model and maps the answers back", async () => {
    const cloud = provider("1 receipt\n2 video\n3. travel");
    const picks = await handleSidebarIconPick(deps(cloud), {
      workspaceIds: ["w1"],
      taskIds: ["t1", "t2", "gone"],
    });
    expect(picks).toEqual({ w1: "receipt", t1: "video", t2: "travel" });
    expect(cloud.createMessage).toHaveBeenCalledTimes(1);
  });

  it("sends a session's title only to that session's own provider", async () => {
    const cloud = provider("1 video");
    const local = provider("1 writing");
    const picks = await handleSidebarIconPick(deps(cloud, local), {
      workspaceIds: [],
      taskIds: ["t1", "local"],
    });
    expect(picks).toEqual({ t1: "video", local: "writing" });
    expect(JSON.stringify(cloud.createMessage.mock.calls)).not.toContain("Private notes");
    expect(JSON.stringify(local.createMessage.mock.calls)).toContain("Private notes");
  });

  it("ignores unknown icons, numbers and prose", async () => {
    const cloud = provider("Here you go:\n1 unicorn\n2 travel\n9 video\nrm -rf");
    const picks = await handleSidebarIconPick(deps(cloud), {
      workspaceIds: [],
      taskIds: ["t1", "t2"],
    });
    expect(picks).toEqual({ t2: "travel" });
  });

  it("returns nothing when the model fails, without an error", async () => {
    const request = { workspaceIds: [], taskIds: ["t1"] };
    expect(await handleSidebarIconPick(deps(provider(new Error("offline"))), request)).toEqual({});
  });

  it("rejects a request that isn't lists of ids", async () => {
    await expect(
      handleSidebarIconPick(deps(provider("")), { workspaceIds: [], taskIds: Array(25).fill("a") }),
    ).rejects.toThrow();
  });

  it("sends the title of a Claude Code session to no provider", async () => {
    const cloud = provider("1 video");
    const agentConfig = { externalRuntime: { agent: "claude" } } as Task["agentConfig"];
    const picks = await handleSidebarIconPick(
      { ...deps(cloud), findTask: async (id) => ({ id, title: "Secret", agentConfig }) as Task },
      { workspaceIds: [], taskIds: ["t1"] },
    );
    expect(picks).toEqual({});
    expect(cloud.createMessage).not.toHaveBeenCalled();
  });
});
