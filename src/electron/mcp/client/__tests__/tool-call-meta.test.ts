import { describe, expect, it, vi } from "vitest";
import { normalizeMcpWriteOutcome } from "../../../agent/runtime/mcp-tool-outcome";
import { MCPServerConnection } from "../MCPServerConnection";

function connected() {
  const connection = new MCPServerConnection({
    id: "test",
    name: "jira",
    transport: "sse",
    enabled: true,
  });
  const transport = {
    sendRequest: vi.fn(async () => ({ content: [{ type: "text", text: "ok" }] })),
    sendResponse: vi.fn(async () => {}),
    isConnected: vi.fn(() => true),
  };
  Object.assign(connection, {
    transport,
    status: "connected",
    tools: [{ name: "jira.create_issue" }],
  });
  return { connection, transport };
}

describe("MCP tool call _meta", () => {
  it("sends the attempt's idempotency key and id only when a key is supplied", async () => {
    const { connection, transport } = connected();

    await connection.callTool(
      "jira.create_issue",
      { projectKey: "OPS" },
      { idempotencyKey: "0123456789abcdef0123456789abcdef", attemptId: "attempt-1" },
    );
    await connection.callTool("jira.create_issue", { projectKey: "OPS" });
    await connection.callTool("jira.create_issue", {}, { idempotencyKey: "  " });

    const params = transport.sendRequest.mock.calls.map((call: Any[]) => call[1]);
    expect(params[0]).toEqual({
      name: "jira.create_issue",
      arguments: { projectKey: "OPS" },
      _meta: {
        "cowork.idempotencyKey": "0123456789abcdef0123456789abcdef",
        "cowork.attemptId": "attempt-1",
      },
    });
    expect(params[1]).not.toHaveProperty("_meta");
    expect(params[2]).not.toHaveProperty("_meta");
  });

  it("sends the preview flag on its own when CoWork asks a tool to describe a write", async () => {
    const { connection, transport } = connected();

    await connection.callTool("jira.create_issue", { projectKey: "OPS" }, { preview: true });

    expect(transport.sendRequest.mock.calls[0][1]).toEqual({
      name: "jira.create_issue",
      arguments: { projectKey: "OPS" },
      _meta: { "cowork.preview": true },
    });
  });
});

describe("required update receipts", () => {
  function updateConnection() {
    const { connection, transport } = connected();
    Object.assign(connection, {
      tools: [
        {
          name: "crm.update",
          _meta: { "cowork.preview": true, "cowork.requireWriteReceipt": true },
        },
      ],
    });
    return { connection, transport };
  }
  it.each([
    undefined,
    { status: "created" },
    { status: "already_exists", receipt: { status: "verified" } },
  ])(
    "reports unknown when a promised receipt is absent or invalid %#",
    async (structuredContent) => {
      const { connection, transport } = updateConnection();
      const reply = { content: [{ type: "text", text: "success" }], structuredContent };
      transport.sendRequest.mockResolvedValueOnce(reply);
      const result = await connection.callTool("crm.update");
      expect(result).toMatchObject({ isError: true, structuredContent: { status: "unknown" } });
      expect(normalizeMcpWriteOutcome(result)).toMatchObject({
        success: false,
        status: "unknown",
        retryable: false,
      });
      expect(transport.sendRequest).toHaveBeenCalledOnce();
    },
  );
  it("preserves previews, errors and negative evidence for the caller", async () => {
    const { connection, transport } = updateConnection();
    for (const structuredContent of [
      { status: "preview" },
      {
        status: "created",
        receipt: {
          status: "contradicted",
          checkedAt: 1,
          summary: "Changed",
          evidence: [{ source: "crm", claim: "Mismatch" }],
        },
      },
      { status: "unknown" },
    ]) {
      const reply = {
        isError: structuredContent.status === "unknown",
        structuredContent,
        content: [{ type: "text", text: "test" }],
      };
      transport.sendRequest.mockResolvedValueOnce(reply);
      expect(
        await connection.callTool(
          "crm.update",
          {},
          { preview: structuredContent.status === "preview" },
        ),
      ).toEqual(reply);
    }
  });
  it("does not require receipts from legacy tools", async () => {
    const { connection } = connected();
    expect((await connection.callTool("jira.create_issue")).content).toEqual([
      { type: "text", text: "ok" },
    ]);
  });
});
