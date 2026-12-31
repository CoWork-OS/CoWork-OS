import { describe, expect, it, vi } from "vitest";
import type { SharedTurnTools } from "../../shared-tools/turn-tools";
import { sharedTools } from "../../shared-tools/definitions";
import { decideAgentPermission } from "../permission";
import { sharedToolCallOf, sharedToolsForAgent } from "../shared-tools";
import type { AgentToolCall } from "../tool-calls";

const turnTools = (call = vi.fn(async () => ({ ok: true, text: "closed" }))) => {
  const tools: SharedTurnTools = { tools: sharedTools(["Tickets"]), call, end: vi.fn() };
  return { tools, call };
};
const post = async (access: { url: string; token: string }, method: string, params?: unknown) => {
  const response = await fetch(access.url, {
    method: "POST",
    headers: { authorization: `Bearer ${access.token}`, accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return response.ok ? (await response.json()).result : response.status;
};
const call = (more: Partial<AgentToolCall> = {}): AgentToolCall => ({
  id: "c1",
  kind: "other",
  title: "cowork_ab12_connector_call",
  status: "pending",
  input: {},
  command: "",
  folder: "",
  url: "",
  query: "",
  paths: [],
  changes: [],
  output: "",
  ...more,
});

describe("the shared tools of an added agent", () => {
  it("answers only the session's own token, and only during its turn", async () => {
    const first = turnTools();
    const second = turnTools();
    const one = await sharedToolsForAgent("t1", first.tools);
    const two = await sharedToolsForAgent("t2", second.tools);
    expect(one.access.name).toMatch(/^cowork_[0-9a-f]{8}$/);
    expect(one.access.http.url).toMatch(/^http:\/\/127\.0\.0\.1:/);
    expect(one.access.http.token).not.toBe(two.access.http.token);
    const request = { name: "connector_call", arguments: { tool: "mcp_x", input: {} } };
    expect((await post(one.access.http, "tools/call", request)).isError).toBe(true);

    const check = vi.fn();
    const end = one.openTurn(check);
    const listed = await post(one.access.http, "tools/list");
    expect(listed.tools.map((tool: Any) => tool.name)).toEqual(sharedTools().map((t) => t.name));
    expect(listed.tools[0].description).toContain("Connected now: Tickets.");
    expect(listed.tools[0].annotations.readOnlyHint).toBe(true);
    expect(listed.tools[1].annotations.readOnlyHint).toBe(false);
    expect(await post(one.access.http, "tools/call", request)).toEqual({
      content: [{ type: "text", text: "closed" }],
      isError: false,
    });
    expect(check).toHaveBeenCalled();
    expect(await post({ ...one.access.http, token: "wrong" }, "tools/call", request)).toBe(401);
    expect(second.call).not.toHaveBeenCalled();
    expect((await post(one.access.http, "tools/call", { name: "studio_send" })).isError).toBe(true);

    check.mockImplementation(() => {
      throw new Error("no Full access");
    });
    expect((await post(one.access.http, "tools/call", request)).isError).toBe(true);
    end();
    expect(first.tools.end).toHaveBeenCalled();
    expect((await post(one.access.http, "tools/call", request)).isError).toBe(true);
    expect(first.call).toHaveBeenCalledTimes(1);
  });

  it("asks nothing twice, and takes no other request for one of these", async () => {
    const ask = vi.fn(async () => false);
    const decide = (request: AgentToolCall, shared: string | undefined = "cowork_ab12") =>
      decideAgentPermission(request, {
        name: "Agent",
        workspace: { path: "/tmp/ws", permissions: {} } as Any,
        signal: new AbortController().signal,
        ask,
        shared,
      });
    expect(await decide(call())).toMatchObject({ allow: true });
    expect(ask).not.toHaveBeenCalled();
    for (const other of [
      call({ title: "cowork_ffff_connector_call" }),
      call({ input: { tool: "mcp_x", command: "rm" } }),
      call({ kind: "execute", command: "ls" }),
      call({ url: "https://example.com" }),
    ])
      expect((await decide(other)).allow).toBe(false);
    expect(sharedToolCallOf(call({ title: "connector_call" }), "cowork_ab12")).toBeUndefined();
    expect((await decide(call(), "")).allow).toBe(false);
  });
});
