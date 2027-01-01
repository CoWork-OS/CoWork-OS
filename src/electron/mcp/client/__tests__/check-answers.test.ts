import { describe, expect, it, vi } from "vitest";
import { MCPServerConnection } from "../MCPServerConnection";

function connected(capabilities: Record<string, unknown>) {
  const connection = new MCPServerConnection({
    id: "notes",
    name: "Notes",
    transport: "sse",
    enabled: true,
  });
  // Like a real server, it refuses the lists it never said it has.
  const sendRequest = vi.fn(async (method: string) => {
    const kind = method.split("/")[0];
    if (!(kind in capabilities)) throw new Error("Method not found");
    return { [kind]: [{ name: "one", inputSchema: { type: "object" } }] };
  });
  Object.assign(connection, {
    transport: { sendRequest },
    status: "connected",
    serverInfo: { name: "notes", version: "1", capabilities },
  });
  return { connection, sendRequest };
}

describe("asking a connected server whether it still answers", () => {
  it.each([
    [{ tools: {}, resources: {} }, ["tools/list"]],
    [{ resources: {} }, ["resources/list"]],
    [{ prompts: {} }, ["prompts/list"]],
    [{}, []],
  ])("asks only for what it offers: %j", async (capabilities, asked) => {
    const { connection, sendRequest } = connected(capabilities);
    await connection.checkAnswers();
    expect(sendRequest.mock.calls.map(([method]) => method)).toEqual(asked);
    expect(connection.getTools()).toHaveLength("tools" in capabilities ? 1 : 0);
  });

  it("discovers Studio tools on page four and refreshes the entire catalog in one update", async () => {
    const { connection } = connected({ tools: {} });
    const pages = ["agents_list", "agents_get", "voices_list_mine", "creative_generate_speech"];
    const request = vi.fn(async (_method: string, params?: { cursor: string }) => {
      const index = Number(params?.cursor ?? 0);
      return {
        tools: [{ name: pages[index], inputSchema: { type: "object" } }],
        nextCursor: index < pages.length - 1 ? String(index + 1) : undefined,
      };
    });
    Object.assign(connection, { transport: { sendRequest: request } });
    const changed = vi.fn();
    connection.on("tools_changed", changed);
    await connection["discoverCapabilities"]();
    expect(connection.getTools().map((tool) => tool.name)).toEqual(pages);
    expect(changed).toHaveBeenCalledTimes(1);
    pages[3] = "creative_generate_video";
    await connection.refreshTools();
    expect(request).toHaveBeenCalledTimes(8);
    expect(connection.getTools().map((tool) => tool.name)).toEqual(pages);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it("stops a repeated cursor without replacing the last good tool list", async () => {
    const { connection } = connected({ tools: {} });
    await connection.checkAnswers();
    const request = vi.fn(async () => ({ tools: [], nextCursor: "again" }));
    Object.assign(connection, { transport: { sendRequest: request } });
    await expect(connection.checkAnswers()).rejects.toThrow("repeated its cursor");
    expect(request).toHaveBeenCalledTimes(2);
    expect(connection.getTools().map((tool) => tool.name)).toEqual(["one"]);
  });

  it("throws when the server doesn't answer or is no longer connected", async () => {
    const { connection, sendRequest } = connected({ tools: {} });
    sendRequest.mockRejectedValueOnce(new Error("Request timeout"));
    await expect(connection.checkAnswers()).rejects.toThrow("Request timeout");
    Object.assign(connection, { status: "error" });
    await expect(connection.checkAnswers()).rejects.toThrow("Not connected");
  });
});
