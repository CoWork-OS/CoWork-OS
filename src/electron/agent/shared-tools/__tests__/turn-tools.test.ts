import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectorRulesForModel } from "../../../../shared/connector-rules";
import { MCPClientManager } from "../../../mcp/client/MCPClientManager";
import { MCPSettingsManager } from "../../../mcp/settings";
import * as toolPolicy from "../../../mcp/tool-policy";
import { sharedCallForHistory } from "../history";
import { createSharedTurnTools, type SharedToolsInput } from "../turn-tools";

const mcpTool = (name: string, server: string, tags = ["mcp", "integration"]) => ({
  name: `mcp_${name}`,
  description: `Handles ${name.replace(/_/g, " ")}. Provided by MCP server "${server}".`,
  input_schema: { type: "object", properties: { id: { type: "string" } } },
  runtime: { capabilityTags: tags },
});
const CATALOG = [
  mcpTool("list_tickets", "Tickets"),
  mcpTool("close_ticket", "Tickets"),
  mcpTool("find_page", "Wiki"),
  mcpTool("js", "Desktop", ["system", "mcp"]),
  mcpTool("x402_fetch", "Wiki"),
  { name: "run_command", description: "Runs a command", input_schema: {}, runtime: {} },
];
const EXTERNAL = {
  toolName: "mcp_close_ticket",
  approvalType: "external_service",
  description: "Allow mcp_close_ticket to call Tickets?",
  details: { approvalPreview: { label: "Arguments", text: '{"id":"T-1"}' } },
};
const signal = new AbortController().signal;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let decision: string;
let ran: Any[];
let work: (host: Any, name: string, args: Any, runtime: Any) => Promise<unknown>;
let daemon: Any;
let allowed: boolean;

beforeEach(() => {
  decision = "allow";
  allowed = true;
  ran = [];
  // The registry's approval step; a refusal stops the call, as it does there.
  work = async (host, name, args) => {
    if (!(await host.authorizeToolAction("task-1", EXTERNAL))) throw new Error("User denied");
    ran.push([name, args]);
    return "closed";
  };
  daemon = {
    getEffectiveWorkspaceForTask: () => ({ id: "ws", path: "/tmp/ws" }),
    evaluateToolPermission: vi.fn(async () => ({ decision })),
    requestApproval: vi.fn(async () => true),
    getToolEffectAuthority: vi.fn(async () => "key"),
  };
  vi.spyOn(MCPSettingsManager, "loadSettings").mockImplementation(
    () =>
      ({
        toolNamePrefix: "mcp_",
        servers: [
          { id: "tickets", name: "Tickets" },
          { id: "wiki", name: "Wiki" },
        ],
      }) as Any,
  );
  vi.spyOn(MCPClientManager, "getInstance").mockReturnValue({
    getServerIdForTool: (name: string) => (name.includes("ticket") ? "tickets" : "wiki"),
    getStatus: () => [{ id: "tickets", name: "Tickets", status: "connecting" }],
  } as Any);
});
afterEach(() => vi.restoreAllMocks());

const start = (more: Partial<SharedToolsInput> = {}) =>
  createSharedTurnTools({
    daemon,
    getTask: () => ({ id: "task-1", title: "Plan", prompt: "Plan" }) as Any,
    getWorkspace: () => ({ id: "ws", path: "/tmp/ws" }) as Any,
    assertAllowed: () => {
      if (!allowed) throw new Error("off");
    },
    createRegistry: async (host) =>
      ({
        getTools: () => CATALOG,
        executeTool: (name: string, args: Any, runtime: Any) => work(host, name, args, runtime),
        takeResolvedSkillInvocation: (id: string) =>
          id === "skill-1" ? { content: "Write one page." } : null,
      }) as Any,
    ...more,
  });
const close = { tool: "mcp_close_ticket", input: { id: "T-1" } };

describe("connectors and skills for an agent that is a program of its own", () => {
  it("names the connected services and finds their tools, and only theirs", async () => {
    const tools = await start();
    expect(tools.tools[0].description).toContain("Connected now: Tickets, Wiki.");
    expect(JSON.parse((await tools.call("connector_tools", {}, signal)).text)).toEqual({
      services: [
        { service: "Tickets", tools: 2 },
        { service: "Wiki", tools: 1 },
      ],
    });
    const found = await tools.call("connector_tools", { query: "close a ticket" }, signal);
    expect(JSON.parse(found.text).tools[0]).toMatchObject({
      tool: "mcp_close_ticket",
      inputSchema: { properties: { id: { type: "string" } } },
    });
    const all = await tools.call("connector_tools", { query: "handles command js x402" }, signal);
    expect(all.text).not.toMatch(/run_command|mcp_js|x402_fetch/);
  });

  it("runs only a connector's tool, never one of CoWork's own", async () => {
    const tools = await start();
    for (const tool of ["run_command", "mcp_js", "mcp_x402_fetch", "mcp_nothing"]) {
      const answer = await tools.call("connector_call", { tool, input: {} }, signal);
      expect(answer).toMatchObject({ ok: false, text: expect.stringContaining("no connector") });
    }
    expect((await tools.call("connector_call", { input: {} }, signal)).ok).toBe(false);
    expect((await tools.call("connector_call", { ...close, input: "x" }, signal)).ok).toBe(false);
    expect(ran).toEqual([]);
    expect(await tools.call("connector_call", close, signal)).toEqual({ ok: true, text: "closed" });
    expect(ran).toEqual([["mcp_close_ticket", { id: "T-1" }]]);
  });

  it("asks nothing the rules allow and never asks about what they deny", async () => {
    const tools = await start();
    await tools.call("connector_call", close, signal);
    decision = "deny";
    const answer = await tools.call("connector_call", close, signal);
    expect(answer).toMatchObject({ ok: false, text: expect.stringContaining("not approved") });
    expect(daemon.requestApproval).not.toHaveBeenCalled();
    expect(ran).toHaveLength(1);
  });

  it("asks once for each call, also in Full access, with no answer kept for later", async () => {
    decision = "ask";
    const tools = await start({ answerWithinMs: () => 900_000 });
    await tools.call("connector_call", close, signal);
    expect(daemon.requestApproval).toHaveBeenCalledWith(
      "task-1",
      "external_service",
      EXTERNAL.description,
      { ...EXTERNAL.details, tool: "mcp_close_ticket" },
      expect.objectContaining({
        noStandingApproval: true,
        askInFullAccess: true,
        answerWithinMs: 900_000,
        signal: expect.any(AbortSignal),
      }),
    );
    // Full access refuses what it can't ask about, so the rules are told that a card is possible.
    expect(daemon.evaluateToolPermission.mock.calls[0][1]).toMatchObject({ askInFullAccess: true });
    daemon.requestApproval = vi.fn(async () => false);
    expect((await tools.call("connector_call", close, signal)).text).toContain("not approved");
    daemon.requestApproval = vi.fn(async (...args: Any[]) => {
      args[4].onUnanswered();
      return false;
    });
    expect((await tools.call("connector_call", close, signal)).text).toContain("user is away");
    expect(ran).toHaveLength(1);
  });

  it("asks before a change, but not before a read or what a rule allows, when told to", async () => {
    const policy = vi.spyOn(toolPolicy, "getConfiguredMcpToolPolicy");
    policy.mockReturnValue({ readOnly: false } as Any);
    const tools = await start({ asksBeforeChanges: true });
    expect((await tools.call("connector_call", close, signal)).ok).toBe(true);
    expect(daemon.requestApproval).toHaveBeenCalledTimes(1);
    expect(daemon.requestApproval.mock.calls[0][4].requireExplicitApproval).toBe(true);
    daemon.evaluateToolPermission.mockResolvedValueOnce({ decision: "allow", matchedRule: {} });
    await tools.call("connector_call", close, signal);
    policy.mockReturnValue({ readOnly: true } as Any);
    await tools.call("connector_call", close, signal);
    expect(daemon.requestApproval).toHaveBeenCalledTimes(1);
    expect(ran).toHaveLength(3);
  });

  it("says that a connector is still starting", async () => {
    const tools = await start({ createRegistry: async () => ({ getTools: () => [] }) as Any });
    const { text } = await tools.call("connector_tools", {}, signal);
    expect(text).toContain("Still connecting: Tickets");
  });

  it("measures the call by the same rules right before it is sent", async () => {
    work = async (host) => host.getToolEffectAuthority("task-1", { tool: "mcp_close_ticket" });
    expect((await (await start()).call("connector_call", close, signal)).text).toBe("key");
    expect(daemon.getToolEffectAuthority).toHaveBeenCalledWith("task-1", {
      tool: "mcp_close_ticket",
      askInFullAccess: true,
    });
  });

  it("asks although a rule allows it when the call demands an answer", async () => {
    work = async (host) =>
      host.authorizeToolAction("task-1", { ...EXTERNAL, requireExplicitApproval: true });
    await (await start()).call("connector_call", close, signal);
    expect(daemon.requestApproval).toHaveBeenCalledTimes(1);
  });

  it("ends with the turn, card included, and with the person's switch", async () => {
    decision = "ask";
    let card: AbortSignal | undefined;
    daemon.requestApproval = vi.fn(
      (...args: Any[]) =>
        new Promise((resolve) => {
          card = args[4].signal;
          card!.addEventListener("abort", () => resolve(false));
        }),
    );
    const tools = await start();
    const running = tools.call("connector_call", close, signal);
    await vi.waitFor(() => expect(card).toBeDefined());
    tools.end();
    expect((await running).text).toContain("turn is over");
    expect((await tools.call("connector_tools", {}, signal)).text).toContain("turn is over");
    const other = await start();
    allowed = false;
    expect((await other.call("connector_call", close, signal)).ok).toBe(false);
    expect(ran).toEqual([]);
  });

  it("does a slow call once, however often the program asks for its result", async () => {
    let finish = (_value: string) => {};
    let given: AbortSignal | undefined;
    work = async (_host, name, _args, runtime) => {
      ran.push(name);
      given = runtime.signal;
      return new Promise<string>((resolve) => (finish = resolve));
    };
    const tools = await start({ answerCallWithinMs: 20 });
    const gone = new AbortController();
    expect((await tools.call("connector_call", close, gone.signal)).text).toContain(
      "Still waiting",
    );
    // The request that began it has been answered, so its end says nothing.
    gone.abort();
    expect(given!.aborted).toBe(false);
    expect((await tools.call("connector_call", close, signal)).text).toContain("Still waiting");
    finish("closed");
    await wait(0);
    expect(await tools.call("connector_call", close, signal)).toEqual({ ok: true, text: "closed" });
    expect(ran).toHaveLength(1);
    // The next one is a call of its own.
    void tools.call("connector_call", close, signal);
    await vi.waitFor(() => expect(ran).toHaveLength(2));
    tools.end();
  });

  it("keeps two equal slow calls apart, and makes neither a third time", async () => {
    const finish: Array<(value: string) => void> = [];
    work = async (_host, name) => {
      ran.push(name);
      return new Promise<string>((resolve) => finish.push(resolve));
    };
    const tools = await start({ answerCallWithinMs: 20 });
    const ask = () => tools.call("connector_call", close, signal);
    const both = await Promise.all([ask(), ask()]);
    for (const { text } of both) expect(text).toContain("Still waiting");
    finish[0]("first");
    finish[1]("second");
    expect([(await ask()).text, (await ask()).text].sort()).toEqual(["first", "second"]);
    expect(ran).toHaveLength(2);
    tools.end();
  });

  it("shows the person's rules for a connector however long its description is", async () => {
    const rules = "Never delete tickets";
    vi.mocked(MCPSettingsManager.loadSettings).mockReturnValue({
      toolNamePrefix: "mcp_",
      servers: [{ id: "tickets", name: "Tickets", rules }],
    } as Any);
    const tool = mcpTool("close_ticket", "Tickets");
    tool.description = "x".repeat(5_000) + connectorRulesForModel("Tickets", rules);
    const tools = await start({ createRegistry: async () => ({ getTools: () => [tool] }) as Any });
    const { text } = await tools.call("connector_tools", { query: tool.name }, signal);
    const { description } = JSON.parse(text).tools[0];
    expect(description.match(/Never delete tickets/g)).toHaveLength(1);
    expect(description.length).toBeLessThan(2_500);
  });

  it("keeps a long list short: best matches in full, others by name with their rules", async () => {
    const rules = { tickets: "Never delete tickets", wiki: "Only the team page" };
    vi.mocked(MCPSettingsManager.loadSettings).mockReturnValue({
      toolNamePrefix: "mcp_",
      servers: [
        { id: "tickets", name: "Tickets", rules: rules.tickets },
        { id: "wiki", name: "Wiki", rules: rules.wiki },
      ],
    } as Any);
    const long = (name: string, server: string, rule: string) => ({
      ...mcpTool(name, server),
      description: "Closes a ticket. ".repeat(60) + connectorRulesForModel(server, rule),
      input_schema: {
        type: "object",
        properties: { id: { type: "string", description: "x".repeat(9_000) } },
      },
    });
    const catalog = [
      ...[1, 2, 3, 4].map((index) => long(`close_ticket_${index}`, "Tickets", rules.tickets)),
      long("close_page", "Wiki", rules.wiki),
    ];
    const tools = await start({ createRegistry: async () => ({ getTools: () => catalog }) as Any });
    const { text } = await tools.call("connector_tools", { query: "closes a ticket" }, signal);
    const { tools: full, others } = JSON.parse(text);
    expect(text.length).toBeLessThan(30_000);
    expect(full).toHaveLength(2);
    expect(others).toHaveLength(3);
    expect(others[0]).not.toHaveProperty("inputSchema");
    // Every connector's rules are in the answer, whichever part its tools are in.
    expect(text).toContain(rules.tickets);
    expect(text).toContain(rules.wiki);
    const one = await tools.call("connector_tools", { query: others[2].tool }, signal);
    expect(JSON.parse(one.text).tools[0].inputSchema.properties.id.type).toBe("string");
  });

  it("ends a call when the program that waits for it leaves", async () => {
    let given: AbortSignal | undefined;
    work = async (_host, _name, _args, runtime) => {
      given = runtime.signal;
      return new Promise((_, reject) =>
        given!.addEventListener("abort", () => reject(new Error("cancelled"))),
      );
    };
    const gone = new AbortController();
    const tools = await start({ answerCallWithinMs: 5_000 });
    const running = tools.call("connector_call", close, gone.signal);
    await vi.waitFor(() => expect(given).toBeDefined());
    gone.abort();
    expect((await running).ok).toBe(false);
    expect(given!.aborted).toBe(true);
  });

  it("returns a skill's instructions and says whom they were written for", async () => {
    work = async (_host, name, args) => {
      ran.push([name, args]);
      return args.skill === "report"
        ? { success: true, skill_invocation_id: "skill-1" }
        : { success: false, error: "Skill 'x' is disabled" };
    };
    const tools = await start();
    const read = await tools.call("skill_read", { skill: "report" }, signal);
    expect(read.ok).toBe(true);
    expect(read.text).toMatch(/written for CoWork OS's own agent[\s\S]*Write one page\./);
    expect(ran).toEqual([["Skill", { skill: "report" }]]);
    const off = await tools.call("skill_read", { skill: "x" }, signal);
    expect(off).toMatchObject({ ok: false, text: expect.stringContaining("disabled") });
  });
});

describe("what the history shows of such a call", () => {
  it("names the connector's tool and hides nothing behind an action's name", () => {
    expect(sharedCallForHistory("connector_call", close)).toEqual({
      tool: "mcp_close_ticket",
      input: { id: "T-1" },
    });
    expect(sharedCallForHistory("connector_call", { tool: "run_command", input: {} })).toEqual({
      tool: "connector_call",
      input: { tool: "run_command" },
    });
    expect(sharedCallForHistory("skill_read", { skill: "report" }).tool).toBe("Skill");
  });
});
