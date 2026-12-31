import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  agentVariableProblem,
  MAX_CONNECTED_AGENTS,
  type ConnectedAgentOption,
} from "../../../../shared/connected-agents";
import { SecureSettingsRepository } from "../../../database/SecureSettingsRepository";
import { connectedAgentRuntime, ConnectedAgentsStore, toView } from "../settings";

const MODEL: ConnectedAgentOption = {
  id: "model",
  kind: "model",
  name: "Model",
  current: "small",
  values: [
    { value: "small", name: "Small" },
    { value: "big", name: "Big" },
  ],
};
const READY = { state: "ready" as const, signIn: [] };

describe("the added agents", () => {
  let data: Record<string, unknown> | undefined;
  let status: string | undefined;
  const save = vi.fn((_category: string, next: Record<string, unknown>) => Boolean((data = next)));

  beforeEach(() => {
    data = undefined;
    status = undefined;
    save.mockClear();
    vi.spyOn(SecureSettingsRepository, "isInitialized").mockReturnValue(true);
    vi.spyOn(SecureSettingsRepository, "getInstance").mockReturnValue({
      save,
      loadWithStatus: () => ({ status: status ?? (data ? "success" : "not_found"), data }),
    } as never);
  });
  afterEach(() => vi.restoreAllMocks());

  it("keeps several of one program apart by name, up to a limit", () => {
    expect(ConnectedAgentsStore.list()).toEqual([]);
    const names = [1, 2, 3].map(() => ConnectedAgentsStore.add("opencode").name);
    expect(names).toEqual(["OpenCode", "OpenCode 2", "OpenCode 3"]);
    while (ConnectedAgentsStore.list().length < MAX_CONNECTED_AGENTS) {
      ConnectedAgentsStore.add("hermes");
    }
    expect(() => ConnectedAgentsStore.add("hermes")).toThrow("Remove one first");
  });

  it("shares connectors and skills with one agent only when the person says so", () => {
    const [first, second] = [1, 2].map(() => ConnectedAgentsStore.add("opencode").id);
    ConnectedAgentsStore.update({ id: first, sharesTools: true });
    ConnectedAgentsStore.update({ id: first, enabled: true });
    expect(toView(ConnectedAgentsStore.get(first)!).sharesTools).toBe(true);
    expect(ConnectedAgentsStore.get(second)!.sharesTools).not.toBe(true);
    ConnectedAgentsStore.update({ id: first, sharesTools: false });
    expect(ConnectedAgentsStore.get(first)!.sharesTools).not.toBe(true);
  });

  it("never shows the window the value of a variable", () => {
    const { id } = ConnectedAgentsStore.add("opencode");
    ConnectedAgentsStore.update({ id, setVariable: { name: "API_KEY", value: "s3cret" } });
    const agent = ConnectedAgentsStore.get(id)!;
    expect(agent.variables).toEqual({ API_KEY: "s3cret" });
    expect(toView(agent).variables).toEqual(["API_KEY"]);
    expect(JSON.stringify(toView(agent))).not.toContain("s3cret");
    ConnectedAgentsStore.update({ id, removeVariable: "API_KEY" });
    expect(ConnectedAgentsStore.get(id)!.variables).toEqual({});
  });

  it.each([
    "PATH",
    "path",
    "HOME",
    "NODE_OPTIONS",
    "DYLD_INSERT_LIBRARIES",
    "LD_PRELOAD",
    "PYTHONPATH",
    "PI_ACP_PI_COMMAND",
    "BASH_ENV",
    "COWORK_USER_DATA_DIR",
    "ELECTRON_RUN_AS_NODE",
    "A B",
    "1X",
    "",
  ])("refuses the variable %j", (name) => {
    const { id } = ConnectedAgentsStore.add("opencode");
    expect(agentVariableProblem(name)).not.toBeNull();
    expect(() => ConnectedAgentsStore.update({ id, setVariable: { name, value: "x" } })).toThrow();
    expect(ConnectedAgentsStore.get(id)!.variables).toEqual({});
  });

  it("changes nothing while the saved list can't be read, or a write is refused", () => {
    const { id } = ConnectedAgentsStore.add("opencode");
    const before = data;
    status = "decryption_failed";
    expect(() => ConnectedAgentsStore.add("hermes")).toThrow("nothing was changed");
    expect(data).toBe(before);
    status = undefined;
    save.mockReturnValueOnce(false);
    expect(() => ConnectedAgentsStore.update({ id, enabled: false })).toThrow("could not be saved");
  });

  it("drops a program it doesn't know, and a name that would break a menu", () => {
    const { id } = ConnectedAgentsStore.add("droid");
    data = {
      agents: [
        ...(data!.agents as object[]),
        { id: "x", program: "/bin/sh", name: "Shell", enabled: true },
        "junk",
      ],
    };
    expect(ConnectedAgentsStore.list().map((agent) => agent.id)).toEqual([id]);
    expect(ConnectedAgentsStore.update({ id, name: "  Work\u202e\n Droid " }).name).toBe(
      "Work Droid",
    );
    expect(() => ConnectedAgentsStore.update({ id, name: " \n " })).toThrow("a name");
  });

  it("keeps how a registry agent starts, and drops one whose saved start was changed", () => {
    const launch = { id: "goose", command: "goose", args: ["acp"], env: { GOOSE_MODE: "auto" } };
    const { id } = ConnectedAgentsStore.add({ name: "goose", launch });
    expect(ConnectedAgentsStore.add({ name: "goose", launch }).name).toBe("goose 2");
    expect(ConnectedAgentsStore.get(id)).toMatchObject({ program: "registry", launch });
    const view = toView(ConnectedAgentsStore.get(id)!);
    expect(view).toMatchObject({ program: "registry", command: "GOOSE_MODE=auto goose acp" });
    expect(view).not.toHaveProperty("launch");
    const saved = (data!.agents as object[])[0];
    for (const change of [
      undefined,
      { ...launch, command: "/tmp/goose" },
      { ...launch, command: "sh" },
      { ...launch, args: ["$(x)"] },
      { ...launch, env: { GIT_SSH_COMMAND: "evil" } },
      { ...launch, id: "claude-acp" },
      { ...launch, cwd: "/tmp" },
    ]) {
      data = { agents: [{ ...saved, launch: change }] };
      expect(ConnectedAgentsStore.list()).toEqual([]);
    }
  });

  it("refuses a Claude subscription token as a variable", () => {
    const { id } = ConnectedAgentsStore.add("pi");
    const setVariable = { name: "ANTHROPIC_API_KEY", value: "sk-ant-oat01-example" };
    expect(() => ConnectedAgentsStore.update({ id, setVariable })).toThrow("subscription tokens");
    expect(ConnectedAgentsStore.get(id)!.variables).toEqual({});

    // Saved by a version that still took it.
    const [saved] = data!.agents as object[];
    data = { agents: [{ ...saved, variables: { OLD: "sk-ant-oat01-example", MODE: "x" } }] };
    expect(ConnectedAgentsStore.get(id)!.variables).toEqual({ MODE: "x" });
  });

  it("takes only choices the agent offers", () => {
    const { id } = ConnectedAgentsStore.add("opencode");
    ConnectedAgentsStore.setChecked(id, READY, [MODEL]);
    ConnectedAgentsStore.setChoices(id, { model: "big", mode: "yolo" });
    expect(ConnectedAgentsStore.get(id)!.choices).toEqual({ model: "big" });
    expect(connectedAgentRuntime(id, { model: "big", mode: "yolo" })).toEqual({
      kind: "agent",
      agentId: id,
      name: "OpenCode",
      options: { model: "big" },
    });
    expect(connectedAgentRuntime(id, { model: "gone" })).not.toHaveProperty("options");
    // A check that failed says nothing about the models, so the known ones stay.
    ConnectedAgentsStore.setChecked(id, { state: "failed", signIn: [] }, undefined);
    expect(ConnectedAgentsStore.get(id)!.options).toEqual([MODEL]);
  });

  it("starts no session in an agent that is turned off or removed", () => {
    const { id } = ConnectedAgentsStore.add("opencode");
    ConnectedAgentsStore.setChosen(id);
    expect(ConnectedAgentsStore.getChosen()).toBe(id);
    ConnectedAgentsStore.update({ id, enabled: false });
    expect(ConnectedAgentsStore.getChosen()).toBeNull();
    expect(() => connectedAgentRuntime(id)).toThrow("turned off");
    ConnectedAgentsStore.remove(id);
    expect(data).toEqual({ agents: [], chosen: null });
    expect(() => connectedAgentRuntime(id)).toThrow("no longer in Settings");
    expect(() => ConnectedAgentsStore.setChosen(id)).toThrow("no longer in the list");
  });
});
