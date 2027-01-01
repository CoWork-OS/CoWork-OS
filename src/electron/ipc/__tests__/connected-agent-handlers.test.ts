import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONNECTED_AGENT_IPC_CHANNELS as CHANNELS,
  type ConnectedAgentsState,
} from "../../../shared/connected-agents";
import type { Task } from "../../../shared/types";

const { registered, closed } = vi.hoisted(() => ({
  registered: new Map<string, (event: unknown, raw?: unknown) => Promise<Any>>(),
  closed: vi.fn(async (_agentId?: string) => {}),
}));

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn((channel, handler) => registered.set(channel, handler)) },
}));
vi.mock("../../agent/connected-agents/connection", () => ({ closeAgentConnections: closed }));

import type { checkAgent } from "../../agent/connected-agents/check";
import { agentPlanLimits } from "../../agent/connected-agents/plan-limits";
import * as registry from "../../agent/connected-agents/registry";
import { connectedAgentRuntime } from "../../agent/connected-agents/settings";
import { SecureSettingsRepository } from "../../database/SecureSettingsRepository";
import { rateLimiter } from "../../utils/rate-limiter";
import { setupConnectedAgentHandlers } from "../connected-agent-handlers";

const mainFrame = {};
const send = vi.fn();
const webContents = { mainFrame, send, isDestroyed: () => false };
const window = { sender: webContents, senderFrame: mainFrame };
const taskId = "11111111-2222-4333-8444-555555555555";
const model = {
  id: "model",
  kind: "model" as const,
  name: "Model",
  current: "small",
  values: [{ value: "big", name: "Big" }],
};
const check = vi.fn<typeof checkAgent>();
const locate = vi.fn();
const setTaskAgent = vi.fn((id: string) => ({ id }) as Task);
const authorizeTask = vi.fn(async (): Promise<unknown> => ({}));
const call = (channel: string, raw?: unknown, event: unknown = window) =>
  registered.get(channel)!(event, raw);
const add = async (program = "opencode"): Promise<string> =>
  ((await call(CHANNELS.ADD, { program })) as ConnectedAgentsState).agents.at(-1)!.id;

describe("the IPC of added agents", () => {
  let data: unknown;

  beforeEach(() => {
    vi.clearAllMocks();
    data = undefined;
    vi.spyOn(rateLimiter, "check").mockReturnValue(true);
    vi.spyOn(SecureSettingsRepository, "isInitialized").mockReturnValue(true);
    vi.spyOn(SecureSettingsRepository, "getInstance").mockReturnValue({
      save: (_category: string, next: unknown) => Boolean((data = next)),
      loadWithStatus: () => ({ status: data ? "success" : "not_found", data }),
    } as never);
    locate.mockImplementation(async (program: string) => (program === "droid" ? null : "/bin/x"));
    check.mockResolvedValue({ status: { state: "ready", signIn: [] }, options: [model] });
    setupConnectedAgentHandlers({
      getMainWindow: () => ({ isDestroyed: () => false, webContents }) as Any,
      authorizeTask,
      setTaskAgent,
      check,
      locate,
    });
  });

  it("answers only the main frame of the main window", async () => {
    for (const event of [
      { sender: {}, senderFrame: mainFrame },
      { sender: webContents, senderFrame: {} },
    ]) {
      for (const channel of Object.values(CHANNELS)) {
        if (channel === CHANNELS.LIMITS_UPDATED) continue;
        await expect(call(channel, { program: "opencode" }, event)).rejects.toThrow("main window");
      }
    }
    expect(data).toBeUndefined();
    expect(locate).not.toHaveBeenCalled();
  });

  it("adds only a known program that is installed, and never a command", async () => {
    await expect(add("droid")).rejects.toThrow("isn't installed");
    for (const raw of [
      { program: "sh" },
      { program: "codex", command: "codex-acp" },
      { program: "muse", args: ["--trust-workspace"] },
      { program: "agy", command: "agy" },
      { program: "codex-acp", env: {} },
      { program: "opencode", command: "/tmp/evil" },
      { program: "opencode", args: ["--yolo"] },
      { program: "registry" },
      { registryId: "../goose", starts: "goose" },
      { registryId: "goose" },
      { registryId: "goose", starts: "goose", command: "/tmp/evil" },
      { registryId: "goose", starts: "goose", program: "opencode" },
      {},
    ]) {
      await expect(call(CHANNELS.ADD, raw)).rejects.toThrow();
    }
    expect(data).toBeUndefined();
    const id = await add();
    const state = (await call(CHANNELS.GET_STATE)) as ConnectedAgentsState;
    expect(state.agents.map((agent) => agent.id)).toEqual([id]);
    expect(state.programs).toContainEqual({ program: "droid", installed: false });
  });

  it.each(["codex-acp", "agy", "muse"])(
    "adds %s only by ID with no per-program overrides",
    async (program) => {
      const id = await add(program);
      expect(locate).toHaveBeenCalledWith(program);
      await expect(
        call(CHANNELS.UPDATE, { id, setVariable: { name: "CODEX_PATH", value: "other" } }),
      ).rejects.toThrow("Custom variables");
      await expect(
        call(CHANNELS.UPDATE, { id, setVariable: { name: "CONFIG", value: "other" } }),
      ).rejects.toThrow("Custom variables");
      const result = await call(CHANNELS.CHECK, { id });
      expect(result.agents[0]).toMatchObject({
        id,
        program,
        status: { state: "ready" },
        variables: [],
      });
    },
  );

  it("offers Codex's adapter only to those who need it", async () => {
    const offered = async () =>
      ((await call(CHANNELS.GET_STATE)) as ConnectedAgentsState).programs.flatMap(
        ({ program, installed }) => (program.startsWith("codex") ? [[program, installed]] : []),
      );
    const only = (...found: string[]) =>
      locate.mockImplementation(async (program: string) =>
        found.includes(program) ? "/bin/x" : null,
      );
    only();
    expect(await offered()).toEqual([["codex", false]]);
    only("codex-acp");
    expect(await offered()).toEqual([
      ["codex", false],
      ["codex-acp", true],
    ]);
    await add("codex-acp");
    only("codex", "codex-acp");
    expect(await offered()).toEqual([
      ["codex", true],
      ["codex-acp", true],
    ]);
    const { agents } = (await call(CHANNELS.GET_STATE)) as ConnectedAgentsState;
    await call(CHANNELS.REMOVE, { id: agents[0].id });
    expect(await offered()).toEqual([["codex", true]]);
  });

  it("adds a registry entry by its id, with the start the main process looked up", async () => {
    const launch = { id: "goose", command: "goose", args: ["acp"], env: {} };
    const lookUp = vi
      .spyOn(registry, "registryAgentToAdd")
      .mockRejectedValueOnce(new Error("This agent isn't installed on this computer."))
      .mockResolvedValue({ name: "goose", launch });
    await expect(call(CHANNELS.ADD, { registryId: "goose", starts: "goose acp" })).rejects.toThrow(
      "isn't installed",
    );
    const state = await call(CHANNELS.ADD, { registryId: "goose", starts: "goose acp" });
    expect(lookUp).toHaveBeenLastCalledWith("goose", "goose acp", expect.anything());
    expect(state.agents).toMatchObject([{ program: "registry", command: "goose acp" }]);
    expect(state.agents[0]).not.toHaveProperty("launch");
  });

  it("returns the names of variables, not their values", async () => {
    const id = await add();
    const setVariable = { name: "API_KEY", value: "s3cret" };
    const state = await call(CHANNELS.UPDATE, { id, setVariable });
    expect(state.agents[0].variables).toEqual(["API_KEY"]);
    expect(JSON.stringify(state)).not.toContain("s3cret");
    const path = { name: "PATH", value: "/tmp" };
    await expect(call(CHANNELS.UPDATE, { id, setVariable: path })).rejects.toThrow("PATH");
  });

  it("saves what a check found, asking an agent only once at a time", async () => {
    const id = await add();
    const [first, second] = await Promise.all([
      call(CHANNELS.CHECK, { id }),
      call(CHANNELS.CHECK, { id }),
    ]);
    expect(check).toHaveBeenCalledOnce();
    expect(first.agents[0]).toMatchObject({ status: { state: "ready" }, options: [model] });
    expect(second.agents[0].options).toEqual([model]);
    await call(CHANNELS.SIGN_IN, { id, methodId: "browser" });
    expect(check).toHaveBeenLastCalledWith(expect.objectContaining({ id }), {
      signInWith: "browser",
    });
  });

  it("doesn't bring back an agent that was removed during its check", async () => {
    const id = await add();
    let finish!: () => void;
    check.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ status: { state: "ready", signIn: [] }, options: [model] });
        }),
    );
    const checking = call(CHANNELS.CHECK, { id });
    await vi.waitFor(() => expect(finish).toBeDefined());
    await call(CHANNELS.REMOVE, { id });
    finish();
    expect((await checking).agents).toEqual([]);
  });

  it("ends the running programs of an agent that is turned off or removed", async () => {
    const id = await add();
    await call(CHANNELS.UPDATE, { id, name: "Work" });
    expect(closed).not.toHaveBeenCalled();
    await call(CHANNELS.UPDATE, { id, enabled: false });
    await call(CHANNELS.REMOVE, { id });
    expect(closed.mock.calls).toEqual([[id], [id]]);
  });

  it("tells the window about plan limits, and forgets those of another account", async () => {
    const id = await add("codex");
    const report = () => {
      const primary = { usedPercent: 4, windowDurationMins: 300 };
      agentPlanLimits.reporter(id).merge({ primary });
      return agentPlanLimits.get(id);
    };
    const shown = async () =>
      ((await call(CHANNELS.GET_STATE)) as ConnectedAgentsState).agents[0].limits;
    const limits = report();
    expect(limits?.windows).toHaveLength(1);
    expect(send).toHaveBeenCalledWith(CHANNELS.LIMITS_UPDATED, { agentId: id, limits });
    expect(await shown()).toEqual(limits);
    expect(JSON.stringify(data)).not.toContain("5-hour limit");
    await call(CHANNELS.UPDATE, { id, name: "Work" });
    expect(await shown()).toEqual(limits);
    await call(CHANNELS.UPDATE, { id, setVariable: { name: "CODEX_HOME", value: "/other" } });
    expect(await shown()).toBeUndefined();
    expect(send).toHaveBeenLastCalledWith(CHANNELS.LIMITS_UPDATED, { agentId: id });
    report();
    await call(CHANNELS.REMOVE, { id });
    expect(agentPlanLimits.get(id)).toBeUndefined();
  });

  it("remembers the choice for the next new session", async () => {
    const id = await add();
    await call(CHANNELS.CHECK, { id });
    await call(CHANNELS.SET_NEW_SESSION, { agentId: id, choices: { model: "big", mode: "x" } });
    const state = (await call(CHANNELS.GET_STATE)) as ConnectedAgentsState;
    expect(state).toMatchObject({ chosen: id, agents: [{ choices: { model: "big" } }] });
    await call(CHANNELS.SET_NEW_SESSION, { agentId: null });
    expect((await call(CHANNELS.GET_STATE)).chosen).toBeNull();
  });

  it("keeps a model's extra choices through settings and task creation only for that model", async () => {
    const id = await add();
    await call(CHANNELS.CHECK, { id });
    await expect(call(CHANNELS.CHECK, { id, model: "invented" })).rejects.toThrow("unavailable");
    expect(check).toHaveBeenCalledOnce();
    const effort = { ...model, id: "effort", kind: "thought_level" as const };
    check.mockResolvedValueOnce({
      status: { state: "ready", signIn: [] },
      options: [model, effort],
    });
    const state = await call(CHANNELS.CHECK, { id, model: "big" });
    expect(check).toHaveBeenLastCalledWith(expect.objectContaining({ id }), { model: "big" });
    expect(state.agents[0].options).toEqual([model]);
    expect(state.agents[0].modelOptions).toEqual([{ model: "big", options: [effort] }]);
    const choices = { model: "big", effort: "big" };
    await call(CHANNELS.SET_NEW_SESSION, { agentId: id, choices: { ...choices, mode: "unknown" } });
    const saved = (await call(CHANNELS.GET_STATE)).agents[0].choices;
    expect(saved).toEqual(choices);
    expect(connectedAgentRuntime(id, saved).options).toEqual(choices);
    expect(connectedAgentRuntime(id, { effort: "big" }).options).toBeUndefined();
    expect(connectedAgentRuntime(id, { model: "big", effort: "unknown" }).options).toEqual({
      model: "big",
    });
  });

  it("changes a session's agent only for someone who may manage it", async () => {
    const agentId = await add();
    const input = { taskId, agentId, choices: { model: "big" } };
    expect(await call(CHANNELS.SET_TASK_AGENT, input)).toEqual({ id: taskId });
    expect(setTaskAgent).toHaveBeenCalledExactlyOnceWith(taskId, agentId, { model: "big" });
    authorizeTask.mockRejectedValueOnce(new Error("Not allowed"));
    await expect(call(CHANNELS.SET_TASK_AGENT, input)).rejects.toThrow("Not allowed");
    await expect(
      call(CHANNELS.SET_TASK_AGENT, { ...input, permissionMode: "approve-all" }),
    ).rejects.toThrow();
    expect(setTaskAgent).toHaveBeenCalledOnce();
  });
});
