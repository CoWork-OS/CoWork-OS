import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../../../shared/types";
import { setStudioBridge, type StudioBridge } from "../../../studio/crew/bridge";
import { STUDIO_TOOL_NAMES, STUDIO_TOOLS } from "../../../studio/tools";
import { APPROVAL_SERVER_NAME, startApprovalServer, type ApprovalServer } from "../approval-server";
import { CLAUDE_CODE_TOOLS, checkHardLimits, decidePermission } from "../permission";
import { buildClaudeArgs, findUnsafeStart } from "../runner";
import {
  CLAUDE_CODE_STUDIO_TOOLS,
  studioInputForHistory,
  studioToolsForTask,
  type StudioTurnTools,
} from "../studio-tools";

const workspace = { id: "ws", path: "/mock/film", permissions: {} } as Workspace;

describe("the start of Claude Code", () => {
  const start = {
    session_id: "11111111-2222-4333-8444-555555555555",
    claude_code_version: "2.1.358",
    permissionMode: "default",
    mcp_servers: [{ name: "cowork", status: "connected" }],
    tools: [...CLAUDE_CODE_TOOLS, ...CLAUDE_CODE_STUDIO_TOOLS],
  };
  const problem = "unexpected tools are available";

  it("names the tools the way the program builds them from the server", () => {
    expect([...CLAUDE_CODE_STUDIO_TOOLS]).toEqual(
      STUDIO_TOOL_NAMES.map((name) => `mcp__${APPROVAL_SERVER_NAME}__${name}`),
    );
  });

  it("changes no argument of any other session, and only adds the names for an agent", () => {
    for (const base of [
      { mcpConfigPath: "/tmp/mcp.json" },
      { mcpConfigPath: "/tmp/mcp.json", autoSettingsPath: "/tmp/settings.json", resume: "x" },
      { mcpConfigPath: "/tmp/mcp.json", review: true },
    ]) {
      const before = buildClaudeArgs(base);
      expect(buildClaudeArgs({ ...base, studio: false })).toEqual(before);
      expect(before.join(" ")).not.toMatch(/studio|allowedTools/);
      const agent = buildClaudeArgs({ ...base, studio: true });
      if ("review" in base) {
        expect(agent).toEqual(before);
        continue;
      }
      const at = agent.indexOf("--allowedTools");
      expect(agent[at + 1].split(",")).toEqual([...CLAUDE_CODE_STUDIO_TOOLS]);
      expect(agent.toSpliced(at, 2)).toEqual(before);
    }
  });

  it("accepts exactly these tools, only in a turn that was given them", () => {
    expect(findUnsafeStart(start, false, false, true)).toBeNull();
    expect(findUnsafeStart(start)).toBe(problem);
    expect(findUnsafeStart(start, true, false, false)).toBe(problem);
    expect(findUnsafeStart(start, false, true, true)).toBe(problem);
    for (const tool of [
      "mcp__cowork__studio_admin",
      "mcp__other__studio_send",
      "studio_send",
      "mcp__cowork__approve",
      "Agent",
    ]) {
      const more = { ...start, tools: [...start.tools, tool] };
      expect(findUnsafeStart(more, false, false, true), tool).toBe(problem);
    }
    const servers = [...start.mcp_servers, { name: "studio", status: "connected" }];
    expect(findUnsafeStart({ ...start, mcp_servers: servers }, false, false, true)).toBe(
      "another tool server is loaded",
    );
  });
});

describe("a permission request for a Studio tool", () => {
  const ask = vi.fn(async () => true);
  const { signal } = new AbortController();
  const deps = { workspace, delegated: false, signal, ask, askQuestions: async () => null };
  const studioTools = CLAUDE_CODE_STUDIO_TOOLS;
  const tool = "mcp__cowork__studio_send";
  const input = { to: ["light"], body: "Ready" };

  it("is allowed without a card only for an agent of a crew", async () => {
    expect(await decidePermission(tool, input, { ...deps, studioTools })).toEqual({
      behavior: "allow",
      updatedInput: input,
    });
    for (const [name, more] of [
      [tool, {}],
      [tool, { studioTools, delegated: true }],
      ["studio_send", { studioTools }],
      ["mcp__cowork__studio_send2", { studioTools }],
      ["mcp__cowork__approve", { studioTools }],
    ] as const) {
      expect(await decidePermission(name, input, { ...deps, ...more })).toMatchObject({
        behavior: "deny",
      });
    }
    expect(ask).not.toHaveBeenCalled();
  });

  it("passes the check of auto mode under the same condition", async () => {
    expect(await checkHardLimits(tool, input, { workspace, signal, studioTools })).toEqual({
      refusal: null,
      input,
    });
    expect((await checkHardLimits(tool, input, { workspace, signal })).refusal).toContain(
      "does not allow the tool",
    );
  });
});

describe("the loopback server", () => {
  const open: ApprovalServer[] = [];
  const decide = vi.fn(async ({ input }) => ({ behavior: "allow" as const, updatedInput: input }));
  const serve = async (studio?: StudioTurnTools) => {
    const server = await startApprovalServer(decide, { keepaliveMs: 5, studio });
    open.push(server);
    return server;
  };
  const ask = async (
    server: ApprovalServer,
    method: string,
    params = {},
    { signal, onText }: { signal?: AbortSignal; onText?: (text: string) => void } = {},
  ) => {
    const response = await fetch(server.url, {
      method: "POST",
      headers: { authorization: `Bearer ${server.token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 7, method, params }),
      signal,
    });
    let body = "";
    const decoder = new TextDecoder();
    for await (const chunk of response.body!) {
      body += decoder.decode(chunk, { stream: true });
      onText?.(body);
    }
    return { type: response.headers.get("content-type"), body };
  };
  const resultOf = (body: string) => {
    const data = body.split("\n").find((line) => line.startsWith("data: "));
    return JSON.parse(data ? data.slice(6) : body).result;
  };
  const crew = (call: StudioTurnTools["call"]): StudioTurnTools => ({ tools: STUDIO_TOOLS, call });
  afterEach(async () => {
    decide.mockClear();
    await Promise.all(open.splice(0).map((server) => server.close()));
  });

  it("answers every other session with the same bytes as before", async () => {
    const server = await serve();
    expect(await ask(server, "tools/list")).toEqual({
      type: "application/json",
      body: '{"jsonrpc":"2.0","id":7,"result":{"tools":[{"name":"approve","description":"Ask the user of CoWork OS for permission.","inputSchema":{"type":"object","properties":{"tool_name":{"type":"string"},"input":{"type":"object"},"tool_use_id":{"type":"string"}},"required":["tool_name","input"]}}]}}',
    });
    const refused = await ask(server, "tools/call", { name: "studio_send", arguments: {} });
    expect(refused.body.replaceAll(": waiting\n\n", "")).toBe(
      'event: message\ndata: {"jsonrpc":"2.0","id":7,"result":{"content":[{"type":"text","text":"{\\"behavior\\":\\"deny\\",\\"message\\":\\"CoWork OS could not read this request.\\"}"}]}}\n\n',
    );
  });

  it("lists the tools beside the permission tool and still decides permissions", async () => {
    const call = vi.fn();
    const server = await serve(crew(call));
    const { tools } = resultOf((await ask(server, "tools/list")).body);
    expect(tools.map(({ name }: Any) => name)).toEqual(["approve", ...STUDIO_TOOL_NAMES]);
    expect(tools[1]).toEqual(STUDIO_TOOLS[0]);
    const request = { tool_name: "Bash", input: { command: "ls" } };
    const answer = await ask(server, "tools/call", { name: "approve", arguments: request });
    expect(JSON.parse(resultOf(answer.body).content[0].text).behavior).toBe("allow");
    expect(call).not.toHaveBeenCalled();
  });

  it("hands back the answer as text, and a refusal or a crash as an error", async () => {
    const call = vi
      .fn<StudioTurnTools["call"]>()
      .mockResolvedValueOnce({ ok: true, text: "Sent." })
      .mockResolvedValueOnce({ ok: false, text: "No such agent." })
      .mockRejectedValueOnce(new Error("token=abc"));
    const server = await serve(crew(call));
    const send = async () =>
      resultOf(
        (await ask(server, "tools/call", { name: "studio_send", arguments: { body: "x" } })).body,
      );
    expect(await send()).toEqual({ content: [{ type: "text", text: "Sent." }] });
    expect(await send()).toEqual({
      content: [{ type: "text", text: "No such agent." }],
      isError: true,
    });
    const crashed = await send();
    expect(crashed.isError).toBe(true);
    expect(JSON.stringify(crashed)).not.toContain("abc");
    expect(call).toHaveBeenCalledWith("studio_send", { body: "x" }, expect.any(AbortSignal));
    expect(decide).not.toHaveBeenCalled();
  });

  it("keeps a long wait alive and ends it when the caller hangs up", async () => {
    let gone: AbortSignal | undefined;
    // The tool answers only once the caller has seen three signs of life, however slow they are.
    let enough = () => {};
    const seen = new Promise<void>((resolve) => (enough = resolve));
    const onText = (text: string) => {
      if (text.split(": waiting").length > 3) enough();
    };
    const call = vi.fn<StudioTurnTools["call"]>(async (_tool, _input, signal) => {
      gone = signal;
      await seen;
      return { ok: true, text: "A message" };
    });
    const server = await serve(crew(call));
    const wait = { name: "studio_wait", arguments: { seconds: 60 } };
    const { body } = await ask(server, "tools/call", wait, { onText });
    expect(resultOf(body).content[0].text).toBe("A message");
    expect(gone?.aborted).toBe(false);

    call.mockImplementation(async (_tool, _input, signal) => {
      gone = signal;
      await new Promise((resolve) => signal.addEventListener("abort", resolve));
      return { ok: false, text: "Stopped" };
    });
    const caller = new AbortController();
    const waiting = ask(server, "tools/call", wait, { signal: caller.signal }).catch(
      () => "hung up",
    );
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    caller.abort();
    expect(await waiting).toBe("hung up");
    await vi.waitFor(() => expect(gone?.aborted).toBe(true));
  });
});

describe("the tools of one session", () => {
  const call = vi.fn<StudioBridge["call"]>(async () => ({ ok: true, text: "done" }));
  let seat: { seatId: string; kind?: "research" } | null;
  beforeEach(() => {
    seat = { seatId: "seat-1" };
    call.mockClear();
    setStudioBridge({
      seatForTask: async (taskId) => (taskId === "t1" ? seat : null),
      tools: STUDIO_TOOLS,
      call,
      mcpFor: async () => {
        throw new Error("not used here");
      },
      openMcpTurn: () => () => undefined,
    });
  });
  afterEach(() => setStudioBridge(null));

  it("gives a research seat only project tools", async () => {
    seat = { seatId: "seat-1", kind: "research" };
    const names = (await studioToolsForTask("t1"))!.tools.map((t) => t.name);
    expect(names).toContain("studio_item_update");
    expect(names).not.toContain("studio_shot_update");
  });

  it("exist only for a seat, and end with it in the middle of a turn", async () => {
    const { signal } = new AbortController();
    expect(await studioToolsForTask("t2")).toBeNull();
    const tools = (await studioToolsForTask("t1"))!;
    expect(await tools.call("studio_status", {}, signal)).toEqual({ ok: true, text: "done" });
    seat = null;
    expect((await tools.call("studio_status", {}, signal)).ok).toBe(false);
    expect(call).toHaveBeenCalledTimes(1);
    setStudioBridge(null);
    expect(await studioToolsForTask("t1")).toBeNull();
  });

  it("shows inputs short and flat in the task's history", () => {
    expect(
      studioInputForHistory({
        body: "x".repeat(5_000),
        to: ["light", { a: 1 }],
        mine: true,
        nested: { deep: 1 },
      }),
    ).toEqual({ body: "x".repeat(2_000), to: ["light", undefined], mine: true });
  });
});
