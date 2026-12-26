import { describe, expect, it, vi } from "vitest";
import type { AgentRole } from "../../../shared/types";
import type { WebRequestContext } from "../../web/WebApplication";
import { createBrowserBotDefinitions } from "../browser-bot-methods";

const ID = "4b1c3a54-6a0e-4c55-9d3e-0f7a4f0f5a11";
const COMPUTER = { backend: "bot-desktop", lifetime: "task", inputPaths: [], outputPaths: [] };
const context = {} as WebRequestContext;

function setup(existing?: Partial<AgentRole>) {
  const roles = {
    findByName: vi.fn(async () => existing as AgentRole | undefined),
    create: vi.fn(async (request) => ({ id: ID, ...request }) as AgentRole),
    update: vi.fn(async (request) =>
      request.id === ID ? ({ ...request } as AgentRole) : undefined,
    ),
  };
  const definitions = createBrowserBotDefinitions(roles);
  const call = async (method: "createAgentRole" | "updateAgentRole", request: unknown) =>
    definitions[method].handler(definitions[method].validate!([request]), context);
  return { roles, definitions, call };
}

const NEW_BOT = { name: "scout", displayName: "Scout", capabilities: ["code"] };

describe("browser bot methods", () => {
  it("creates a bot that works on a computer of its own", async () => {
    const { roles, definitions, call } = setup();
    await call("createAgentRole", {
      ...NEW_BOT,
      worksOn: "own_desktop",
      executionEnvironment: COMPUTER,
      desktopNetwork: "off",
    });
    expect(roles.create).toHaveBeenCalledWith(
      expect.objectContaining({
        ...NEW_BOT,
        worksOn: "own_desktop",
        executionEnvironment: COMPUTER,
        desktopNetwork: "off",
      }),
    );
    expect(definitions.createAgentRole).toMatchObject({
      capability: "agents.manage",
      mutation: true,
    });
  });

  it("says when a name is taken, so the form tries the next one", async () => {
    const { call } = setup({ id: ID });
    await expect(call("createAgentRole", NEW_BOT)).rejects.toThrow(/already exists/);
  });

  it("changes where a bot works, and null resets it", async () => {
    const { roles, call } = setup();
    await call("updateAgentRole", { id: ID, worksOn: "own_desktop", executionEnvironment: null });
    expect(roles.update).toHaveBeenCalledWith({
      id: ID,
      worksOn: "own_desktop",
      executionEnvironment: null,
    });
    await expect(
      call("updateAgentRole", { id: ID.replace("4b", "5b"), displayName: "Scout" }),
    ).rejects.toThrow(/could not be found/);
  });

  it("explains a computer setting that is not allowed", async () => {
    const { roles, call } = setup();
    await expect(
      call("updateAgentRole", { id: ID, desktopHost: "-oProxyCommand=sh" }),
    ).rejects.toThrow(/SSH host/);
    await expect(call("updateAgentRole", { id: ID, worksOn: "everything" })).rejects.toThrow();
    expect(roles.update).not.toHaveBeenCalled();
  });

  it.each([
    ["an access limit", { accessProfileId: "full" }],
    ["tool limits", { toolRestrictions: { deniedTools: [] } }],
    ["more capabilities", { capabilities: ["code", "security"] }],
  ])("refuses %s, which the browser form does not hold", async (_name, extra) => {
    const { call } = setup();
    await expect(call("createAgentRole", { ...NEW_BOT, ...extra })).rejects.toThrow();
    await expect(call("updateAgentRole", { id: ID, ...extra })).rejects.toThrow();
  });
});
