import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Task, TaskEvent, Workspace } from "../../../shared/types";
import { CHILD_SESSION_LIMITS } from "../../../shared/child-sessions";
import { GitService } from "../../git/GitService";
import {
  ChildSessionService,
  canStartSessions,
  type ChildSessionHost,
} from "../ChildSessionService";

vi.mock("../../git/GitService", () => ({ GitService: { isGitRepo: vi.fn(async () => true) } }));

const ORIGIN = "origin-1";
const TASK = "Add a comparison page and check it in light and dark.";

function workspace(id: string, name: string, extra: Partial<Workspace> = {}): Workspace {
  return {
    id,
    name,
    path: `/work/${name}`,
    permissions: { read: true, write: true },
    ...extra,
  } as Workspace;
}

const HOME = workspace("ws-app", "app");
const SITE = workspace("ws-site", "website");

function setup(options: { task?: Partial<Task>; events?: TaskEvent[]; workspaces?: Workspace[] }) {
  const origin = {
    id: ORIGIN,
    title: "Pain points",
    workspaceId: HOME.id,
    agentConfig: { accessProfileId: "ask-for-approval" },
    ...options.task,
  } as Task;
  const events = options.events ?? [];
  const workspaces = options.workspaces ?? [HOME, SITE];
  let count = 0;
  const host = {
    getTask: vi.fn((id: string) => (id === ORIGIN ? origin : undefined)),
    getWorkspaceById: vi.fn((id: string) => workspaces.find((item) => item.id === id)),
    listWorkspaces: vi.fn(() => workspaces),
    getAgentRoleById: vi.fn(() => undefined),
    getTaskEvents: vi.fn(() => events),
    untrustedSourcesHeldBy: vi.fn(() => []),
    logEvent: vi.fn((taskId: string, type: string, payload: unknown) => {
      events.push({ taskId, type, payload } as TaskEvent);
    }),
    createTask: vi.fn(async (params: Record<string, unknown>) => ({
      id: `child-${++count}`,
      ...params,
    })),
  };
  const service = new ChildSessionService(host as unknown as ChildSessionHost);
  const start = (input: Record<string, unknown> = {}, personRequest = "open a new session") =>
    service.start(
      ORIGIN,
      { title: "Add a comparison", task: TASK, ...input },
      { personRequest, gameSpendLatched: false },
    );
  return { host, start, events };
}

describe("ChildSessionService", () => {
  beforeEach(() => vi.mocked(GitService.isGitRepo).mockResolvedValue(true));

  it("starts a session of its own, linked to this one, and records it here", async () => {
    const { host, start } = setup({});
    const result = await start({ context: "The report is in docs/pain.md." });

    expect(result).toMatchObject({ ok: true, worktree: false });
    const params = host.createTask.mock.calls[0]![0];
    expect(params).toMatchObject({
      title: "Add a comparison",
      workspaceId: HOME.id,
      source: "manual",
      agentConfig: {
        accessProfileId: "ask-for-approval",
        worktreeMode: "local",
        startedFrom: { taskId: ORIGIN, kind: "asked" },
      },
    });
    expect(params.prompt).toMatch(/^Add a comparison page[\s\S]+docs\/pain\.md\.$/);
    // Never the person's words, and never a sub-agent.
    expect(params).not.toHaveProperty("promptProvenance");
    expect(params).not.toHaveProperty("taskOverrides");
    expect(host.logEvent).toHaveBeenCalledWith(ORIGIN, "child_session_started", {
      sessionTaskId: "child-1",
      title: "Add a comparison",
      status: "completed",
    });
  });

  it("starts nothing in a turn the person did not write", async () => {
    const { host, start } = setup({});
    const result = await start({}, "  ");
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("propose_task") });
    expect(host.createTask).not.toHaveBeenCalled();
  });

  it("keeps every limit of the session that started it", async () => {
    const page = { path: "https://example.com", trustLevel: "untrusted", reason: "web" };
    const { host, start } = setup({
      task: {
        assignedAgentRoleId: "role-1",
        agentConfig: {
          accessProfileId: "workspace-write",
          accessCeilingProfileId: "read-only",
          inheritedAccessCeilingProfileIds: ["ask-for-approval"],
          toolRestrictions: ["run_command"],
          allowedTools: ["read_file", "start_session"],
          connectorsOff: ["linear"],
          readOnlyExecution: true,
          gameSpendLatched: true,
          providerType: "anthropic",
          modelKey: "opus",
          modelPinned: true,
        },
      } as Partial<Task>,
    });
    host.getAgentRoleById.mockReturnValue({ worksOn: "browser" } as never);
    host.untrustedSourcesHeldBy.mockReturnValue([page] as never);
    await start();
    const { agentConfig } = host.createTask.mock.calls[0]![0] as { agentConfig: object };
    expect(agentConfig).toMatchObject({
      accessProfileId: "workspace-write",
      inheritedAccessCeilingProfileIds: expect.arrayContaining(["read-only", "ask-for-approval"]),
      inheritedBotWorksOn: "browser",
      toolRestrictions: ["run_command"],
      allowedTools: ["read_file", "start_session"],
      connectorsOff: ["linear"],
      readOnlyExecution: true,
      gameSpendLatched: true,
      initialUntrustedSources: [expect.objectContaining({ path: page.path })],
      providerType: "anthropic",
      modelKey: "opus",
      modelPinned: true,
    });
  });

  it("opens another project only when the person named it", async () => {
    const { host, start } = setup({});
    expect(await start({ project: "website" }, "start a session for this")).toMatchObject({
      ok: false,
      error: expect.stringContaining("did not name"),
    });
    expect(await start({ project: "Website" }, "Do it in the website repo, please")).toMatchObject({
      ok: true,
    });
    expect(host.createTask.mock.calls[0]![0].workspaceId).toBe(SITE.id);
    // Part of a longer word is not the project's name.
    expect(await start({ title: "B", project: "site" }, "on the website")).toMatchObject({
      ok: false,
    });
    // Naming this session's own project needs no permission.
    expect(await start({ title: "C", project: "app" }, "new session")).toMatchObject({ ok: true });
  });

  it("asks which project when the name is unknown or shared", async () => {
    const { start } = setup({
      workspaces: [HOME, SITE, workspace("ws-2", "website", { path: "/old/website" })],
    });
    expect(await start({ project: "website" }, "in website")).toMatchObject({
      ok: false,
      error: expect.stringContaining("More than one"),
    });
    expect(await start({ project: "blog" }, "in blog")).toMatchObject({
      ok: false,
      error: expect.stringContaining("No project"),
    });
  });

  it("uses a worktree only where one can be made", async () => {
    const { host, start } = setup({});
    expect(await start({ worktree: true })).toMatchObject({ ok: true, worktree: true });
    vi.mocked(GitService.isGitRepo).mockResolvedValue(false);
    expect(await start({ title: "B", worktree: true })).toMatchObject({ worktree: false });
    expect(
      host.createTask.mock.calls.map(
        ([params]) => (params.agentConfig as { worktreeMode: string }).worktreeMode,
      ),
    ).toEqual(["worktree", "local"]);
  });

  it("stays out of the project's folder when this session does", async () => {
    const task = { worktreePath: "/work/app/.trees/a", worktreeStatus: "active" } as Partial<Task>;
    const inside = setup({ task });
    expect(await inside.start({ worktree: false })).toMatchObject({ ok: true, worktree: true });
    const elsewhere = setup({ task });
    expect(await elsewhere.start({ project: "website" }, "in website")).toMatchObject({
      worktree: false,
    });
  });

  it("does not start the same session twice or too many from one message", async () => {
    const { start, events } = setup({});
    expect(await start()).toMatchObject({ ok: true });
    expect(await start({ title: "add a COMPARISON!" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("already started"),
    });
    for (let n = 1; n < CHILD_SESSION_LIMITS.perTurn; n++) {
      expect(await start({ title: `Part ${n}` })).toMatchObject({ ok: true });
    }
    expect(await start({ title: "One more" })).toMatchObject({ ok: false });
    // The next message from the person counts afresh.
    events.push({ type: "timeline_step_updated", legacyType: "user_message" } as TaskEvent);
    expect(await start()).toMatchObject({ ok: true });
  });

  it("refuses incomplete requests", async () => {
    const { host, start } = setup({});
    expect(await start({ title: " " })).toMatchObject({ ok: false });
    expect(await start({ title: "x".repeat(81) })).toMatchObject({ ok: false });
    expect(await start({ task: "do it" })).toMatchObject({ ok: false });
    expect(host.createTask).not.toHaveBeenCalled();
  });

  it("is only for sessions the person talks to in the app", () => {
    const task = (extra: Partial<Task>) => ({ id: "t", ...extra }) as Task;
    expect(canStartSessions(task({}))).toBe(true);
    expect(canStartSessions(undefined)).toBe(false);
    expect(canStartSessions(task({ parentTaskId: "p" }))).toBe(false);
    expect(canStartSessions(task({ source: "side_chat" }))).toBe(false);
    for (const agentConfig of [
      { temporary: true },
      { botConversation: true },
      { gatewayContext: "private" as const },
      { originChannel: "telegram" as const },
    ]) {
      expect(canStartSessions(task({ agentConfig }))).toBe(false);
    }
  });
});
