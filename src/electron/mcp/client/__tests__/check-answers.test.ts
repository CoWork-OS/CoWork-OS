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

  it("throws when the server doesn't answer or is no longer connected", async () => {
    const { connection, sendRequest } = connected({ tools: {} });
    sendRequest.mockRejectedValueOnce(new Error("Request timeout"));
    await expect(connection.checkAnswers()).rejects.toThrow("Request timeout");
    Object.assign(connection, { status: "error" });
    await expect(connection.checkAnswers()).rejects.toThrow("Not connected");
  });
});
