import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLAUDE_CODE_RUNTIME_CONFIG } from "../../../shared/claude-code-runtime";
import type { OutsideChat, OutsideChatHistory } from "../../../shared/outside-chats";
import type { Task, Workspace } from "../../../shared/types";
import type { SavedAgent } from "../../agent/connected-agents/settings";
import type { OwnAgentSession } from "../../reports/own-agent-sessions-sql";
import { findWorkspaceOf, OutsideChats, type OutsideChatsDeps } from "../OutsideChats";

const ID = "0b9bd2a6-3f0c-4d5e-8a55-6f7c1f3a2b10";
const AGENT = "6c1f9f0e-7a35-4a08-9c53-2f6f0d8b7c11";
const KEY = `sk-ant-api03-${"a".repeat(95)}`;

let base: string;
let claudeDir: string;
let codexHome: string;
let project: string;
let on: boolean;
let agents: SavedAgent[];
let own: OwnAgentSession[];
let tasks: Task[];
let workspaces: Workspace[];
let agentChats: OutsideChat[];
let agentHistory: OutsideChatHistory | null;

const agent = (more: Partial<SavedAgent> = {}): SavedAgent => ({
  id: AGENT,
  program: "opencode",
  name: "OpenCode",
  enabled: true,
  variables: {},
  status: { state: "ready", signIn: [] },
  options: [],
  choices: {},
  ...more,
});

/** One conversation in Claude Code's own folder. */
function claudeChat(id: string, folder: string, says: Array<[role: string, text: string]>) {
  const dir = path.join(claudeDir, "projects", folder.replace(/[^a-zA-Z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  let parentUuid: string | null = null;
  const lines = says.map(([role, text], index) => {
    const uuid = `${id}-${index}`;
    const line = {
      type: role,
      uuid,
      parentUuid,
      sessionId: id,
      cwd: folder,
      entrypoint: "cli",
      timestamp: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
      message: { role, content: role === "user" ? text : [{ type: "text", text }] },
    };
    parentUuid = uuid;
    return JSON.stringify(line);
  });
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), `${lines.join("\n")}\n`);
}

function make(more: Partial<OutsideChatsDeps> = {}) {
  const deps = {
    claudeDir: () => claudeDir,
    codexHome: () => codexHome,
    isClaudeCodeOn: () => on,
    agents: () => agents,
    ownSessions: vi.fn(async () => own),
    getTask: async (id: string) => tasks.find((task) => task.id === id),
    startsWithFullAccess: () => false,
    assertAgentAccess: vi.fn<OutsideChatsDeps["assertAgentAccess"]>(),
    findWorkspace: (folder: string) => findWorkspaceOf(folder, workspaces),
    addWorkspace: vi.fn(async (folder: string) => {
      const added = { id: "added", name: path.basename(folder), path: folder } as Workspace;
      workspaces.push(added);
      return added;
    }),
    createSession: vi.fn<OutsideChatsDeps["createSession"]>((input) => {
      const task = { id: `task-${tasks.length + 1}`, workspaceId: input.workspaceId } as Task;
      tasks.push(task);
      return task;
    }),
    listAgent: vi.fn<NonNullable<OutsideChatsDeps["listAgent"]>>(async () => ({
      chats: agentChats,
      more: false,
    })),
    readAgent: vi.fn(async () => agentHistory),
    tmpdir: path.join(base, "tmp"),
    ...more,
  };
  return { deps, chats: new OutsideChats(deps) };
}

beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "outside-chats-")));
  claudeDir = path.join(base, "claude");
  codexHome = path.join(base, "codex");
  project = path.join(base, "project");
  fs.mkdirSync(project);
  on = true;
  agents = [];
  own = [];
  tasks = [];
  workspaces = [{ id: "w1", name: "project", path: project } as Workspace];
  agentChats = [
    { source: AGENT, id: "s1", title: "Agent chat", folder: project, updatedAt: 90_000 },
  ];
  agentHistory = {
    messages: [
      { role: "user", text: "Hello", at: 89_000 },
      { role: "assistant", text: "Hi.", at: 90_000 },
    ],
    cut: false,
  };
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

describe("the programs to pick from", () => {
  it("offers what is there, and says what the others need", async () => {
    on = false;
    await expect(make().chats.sources()).resolves.toEqual({
      sources: [],
      agentsNeedFullAccess: true,
    });
    fs.mkdirSync(path.join(claudeDir, "projects"), { recursive: true });
    fs.mkdirSync(path.join(codexHome, "sessions"), { recursive: true });
    agents = [agent({ enabled: false })];
    await expect(make().chats.sources()).resolves.toMatchObject({
      sources: [
        { id: "claude", needs: "turning_on" },
        { id: "codex", name: "Codex", needs: "adding" },
        { id: AGENT, needs: "turning_on" },
      ],
    });
  });

  it("offers Codex through its adapter once that is added", async () => {
    fs.mkdirSync(path.join(codexHome, "sessions"), { recursive: true });
    agents = [agent({ program: "codex-acp", name: "Codex" })];
    const { sources } = await make({ startsWithFullAccess: () => true }).chats.sources();
    expect(sources).toEqual([
      { id: "claude", name: "Claude Code", program: "claude" },
      { id: AGENT, name: "Codex", program: "codex-acp" },
    ]);
  });

  it("reads nothing of a program that is off", async () => {
    on = false;
    agents = [agent({ enabled: false })];
    const { deps, chats } = make();
    await expect(chats.list("claude")).rejects.toThrow("Turn on Claude Code first.");
    await expect(chats.open({ source: "claude", id: ID })).rejects.toThrow("Turn on Claude Code");
    await expect(chats.list(AGENT)).rejects.toThrow("Turn on OpenCode first.");
    await expect(chats.list("someone-else")).rejects.toThrow("no longer in Settings");
    expect(deps.listAgent).not.toHaveBeenCalled();
  });
});

describe("the list", () => {
  it("leaves out the sessions CoWork began, and marks those it goes on with", async () => {
    const other = ID.replace("0b", "1b");
    const third = ID.replace("0b", "2b");
    for (const id of [ID, other, third]) {
      claudeChat(id, project, [
        ["user", `Chat ${id}`],
        ["assistant", "Yes."],
      ]);
    }
    fs.mkdirSync(path.join(claudeDir, "sessions"));
    fs.writeFileSync(
      path.join(claudeDir, "sessions", `${process.pid}.json`),
      JSON.stringify({ sessionId: third }),
    );
    tasks = [{ id: "t1", workspaceId: "w1" } as Task];
    own = [
      { id: ID, taskId: "t0", since: 0 },
      { id: other, taskId: "t1", since: 5 },
    ];
    const { chats } = await make().chats.list("claude");
    expect(chats.map(({ id, taskId, open }) => ({ id, taskId, open }))).toEqual(
      expect.arrayContaining([
        { id: other, taskId: "t1", open: undefined },
        { id: third, taskId: undefined, open: true },
      ]),
    );
    expect(chats).toHaveLength(2);
  });

  it("says which project a chat ran in, also when that is saved through a link", async () => {
    agents = [agent()];
    const link = path.join(base, "link");
    fs.symlinkSync(project, link);
    workspaces = [{ id: "linked", name: "link", path: link } as Workspace];
    const { chats } = await make().chats.list(AGENT);
    expect(chats).toMatchObject([{ id: "s1", projectId: "linked" }]);
  });

  it("tells the same id in two programs apart", async () => {
    agents = [agent()];
    tasks = [{ id: "t1", workspaceId: "w1" } as Task];
    const other = "7c1f9f0e-7a35-4a08-9c53-2f6f0d8b7c11";
    agents.push(agent({ id: other }));
    own = [{ id: "s1", agentId: other, taskId: "t1", since: 5 }];
    const { deps, chats } = make();
    expect((await chats.list(AGENT)).chats[0]).not.toHaveProperty("taskId");
    await chats.open({ source: AGENT, id: "s1" });
    expect(deps.createSession).toHaveBeenCalledTimes(1);

    // Begun here in an agent that was removed and added again: still CoWork's own.
    own = [{ id: "s1", agentId: "removed", taskId: "t1", since: 0 }];
    await chats.list(AGENT);
    expect(deps.listAgent).toHaveBeenLastCalledWith(expect.anything(), { skip: new Set(["s1"]) });
  });

  it("asks an agent once when two ask at the same time", async () => {
    agents = [agent()];
    const { deps, chats } = make();
    await Promise.all([chats.list(AGENT), chats.list(AGENT)]);
    expect(deps.listAgent).toHaveBeenCalledTimes(1);
  });
});

describe("going on with a Claude Code chat", () => {
  beforeEach(() =>
    claudeChat(ID, project, [
      ["user", `Use ${KEY} to fix the build`],
      ["assistant", "Fixed."],
    ]),
  );

  it("makes one session with its messages, that knows the conversation", async () => {
    const { deps, chats } = make();
    const [first, second] = await Promise.all([
      chats.open({ source: "claude", id: ID }),
      chats.open({ source: "claude", id: ID }),
    ]);
    expect(second).toBe(first);
    expect(first).toMatchObject({ task: { id: "task-1", workspaceId: "w1" }, shows: "all" });
    expect(deps.createSession).toHaveBeenCalledTimes(1);
    const [input] = deps.createSession.mock.calls[0];
    expect(input).toMatchObject({
      workspaceId: "w1",
      agentConfig: { externalRuntime: CLAUDE_CODE_RUNTIME_CONFIG },
      messages: [{ role: "user" }, { role: "assistant", text: "Fixed." }],
      saved: { claudeCodeSession: { id: ID, cwd: project, outside: true } },
    });
    // Keys the person once typed are not copied.
    expect(JSON.stringify(input)).not.toContain(KEY.slice(0, 40));
    expect(input.agentConfig).not.toHaveProperty("accessProfileId");
    expect(deps.assertAgentAccess).not.toHaveBeenCalled();
  });

  it("opens the session that already goes on with it", async () => {
    tasks = [{ id: "t1", workspaceId: "w1" } as Task];
    own = [{ id: ID, taskId: "t1", since: 5 }];
    const { deps, chats } = make();
    await expect(chats.open({ source: "claude", id: ID })).resolves.toEqual({
      task: tasks[0],
      shows: "all",
    });
    expect(deps.createSession).not.toHaveBeenCalled();

    // Deleted since: it can be continued again.
    tasks = [];
    await chats.open({ source: "claude", id: ID });
    expect(deps.createSession).toHaveBeenCalledTimes(1);
  });

  it("adds its folder as a project when it isn't one", async () => {
    workspaces = [];
    const { deps, chats } = make();
    await expect(chats.open({ source: "claude", id: ID })).resolves.toMatchObject({
      newProject: true,
    });
    expect(deps.addWorkspace).toHaveBeenCalledWith(project);
    expect(deps.createSession.mock.calls[0][0].workspaceId).toBe("added");
  });

  it("refuses a chat that isn't there", async () => {
    const { deps, chats } = make();
    for (const id of [ID.replace("0b", "ff"), "../../secrets", "."]) {
      await expect(chats.open({ source: "claude", id })).rejects.toThrow("Refresh the list");
    }
    expect(deps.createSession).not.toHaveBeenCalled();
  });
});

describe("going on with an agent's chat", () => {
  beforeEach(() => {
    agents = [agent()];
  });

  it("opens only what the agent listed", async () => {
    const { deps, chats } = make();
    await expect(chats.open({ source: AGENT, id: "s1" })).rejects.toThrow("Refresh the list");
    await chats.list(AGENT);
    await chats.open({ source: AGENT, id: "s1", fullAccess: true });
    expect(deps.createSession.mock.calls[0][0]).toMatchObject({
      title: "Agent chat",
      agentConfig: {
        externalRuntime: { kind: "agent", agentId: AGENT, name: "OpenCode" },
        accessProfileId: "full_access",
      },
      messages: agentHistory!.messages,
      saved: { connectedAgentSession: { id: "s1", agentId: AGENT, cwd: project, outside: true } },
    });
  });

  it("starts nothing and adds no project without Full access", async () => {
    workspaces = [];
    const { deps, chats } = make({
      assertAgentAccess: vi.fn(() => {
        throw new Error("Full access is off");
      }),
    });
    await chats.list(AGENT);
    await expect(chats.open({ source: AGENT, id: "s1" })).rejects.toThrow("Full access is off");
    expect(deps.readAgent).not.toHaveBeenCalled();
    expect(deps.addWorkspace).not.toHaveBeenCalled();
    expect(deps.createSession).not.toHaveBeenCalled();
  });

  it("opens with words of the person, not with an answer whose question was cut", async () => {
    agentHistory!.messages.unshift({ role: "assistant", text: "Earlier answer", at: 88_000 });
    const { deps, chats } = make();
    await chats.list(AGENT);
    await expect(chats.open({ source: AGENT, id: "s1" })).resolves.toMatchObject({
      shows: "newest",
    });
    expect(deps.createSession.mock.calls[0][0].messages[0].text).toBe("Hello");
  });

  it("goes on with a chat that the agent can't repeat, and says so", async () => {
    agentHistory = null;
    const { deps, chats } = make();
    await chats.list(AGENT);
    await expect(chats.open({ source: AGENT, id: "s1" })).resolves.toMatchObject({ shows: "none" });
    expect(deps.createSession.mock.calls[0][0].messages).toEqual([
      {
        role: "user",
        text: "Agent chat\n\n(The messages of this chat can't be shown here.)",
        at: 90_000,
      },
    ]);
  });
});

it("knows a project by its real folder", async () => {
  const link = path.join(base, "link");
  fs.symlinkSync(project, link);
  const [workspace] = workspaces;
  await expect(findWorkspaceOf(link, workspaces)).resolves.toBe(workspace);
  await expect(findWorkspaceOf(`${project}${path.sep}`, workspaces)).resolves.toBe(workspace);
  await expect(findWorkspaceOf(path.join(base, "other"), workspaces)).resolves.toBeUndefined();
});
