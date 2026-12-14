import { describe, expect, it, vi } from "vitest";

import {
  buildProviderToolNameMap,
  isProviderSafeToolName,
  withProviderSafeToolNames,
} from "../provider-tool-names";
import type { LLMRequest, LLMResponse, LLMTool } from "../types";

const SAFE_TOOL_NAME = /^[a-zA-Z0-9_-]{1,64}$/;

function tool(name: string): LLMTool {
  return { name, description: `${name} tool`, input_schema: { type: "object", properties: {} } };
}

describe("buildProviderToolNameMap", () => {
  it("keeps names that are already safe", () => {
    const map = buildProviderToolNameMap(["read_file", "mcp_github-search", "Tool42"], 64);

    expect(map.renamed).toBe(false);
    expect(map.toProvider("read_file")).toBe("read_file");
    expect(map.fromProvider("mcp_github-search")).toBe("mcp_github-search");
  });

  it("replaces unsafe characters and maps the alias back", () => {
    const map = buildProviderToolNameMap(["google-workspace.calendar_events_list"], 128);

    expect(map.renamed).toBe(true);
    expect(map.toProvider("google-workspace.calendar_events_list")).toBe(
      "google-workspace_calendar_events_list",
    );
    expect(map.fromProvider("google-workspace_calendar_events_list")).toBe(
      "google-workspace.calendar_events_list",
    );
    expect(map.fromProvider("not_offered")).toBe("not_offered");
  });

  it("never renames a safe name to make room for an alias", () => {
    const map = buildProviderToolNameMap(["a.b", "a_b", "a:b"], 64);

    expect(map.toProvider("a_b")).toBe("a_b");
    const aliases = [map.toProvider("a.b"), map.toProvider("a:b")];
    expect(aliases.every((alias) => /^a_b_[0-9a-f]{8}$/.test(alias))).toBe(true);
    expect(new Set([...aliases, "a_b"]).size).toBe(3);
    expect(aliases.map((alias) => map.fromProvider(alias))).toEqual(["a.b", "a:b"]);
  });

  it("keeps aliases within the length limit and unique", () => {
    const prefix = `server.${"x".repeat(70)}`;
    const names = [`${prefix}.alpha`, `${prefix}.beta`, "y".repeat(65)];
    const map = buildProviderToolNameMap(names, 64);
    const aliases = names.map((name) => map.toProvider(name));

    for (const alias of aliases) expect(alias).toMatch(SAFE_TOOL_NAME);
    expect(new Set(aliases).size).toBe(names.length);
    expect(aliases.map((alias) => map.fromProvider(alias))).toEqual(names);
  });

  it("assigns the same aliases when colliding names arrive in a different order", () => {
    const names = ["a.b", "a:b", "server.tool"];

    expect(names.map(buildProviderToolNameMap(names, 64).toProvider)).toEqual(
      names.map(buildProviderToolNameMap([...names].reverse(), 64).toProvider),
    );
  });

  it("checks the character set and the length limit", () => {
    expect(isProviderSafeToolName("read_file", 64)).toBe(true);
    expect(isProviderSafeToolName("a".repeat(65), 64)).toBe(false);
    expect(isProviderSafeToolName("a".repeat(65), 128)).toBe(true);
    expect(isProviderSafeToolName("google-workspace.calendar_events_list", 128)).toBe(false);
    expect(isProviderSafeToolName("", 64)).toBe(false);
  });
});

describe("withProviderSafeToolNames", () => {
  const dotted = "google-workspace.calendar_events_list";

  it("checks historical tool names even if all offered names are already safe", async () => {
    const request: LLMRequest = {
      model: "model",
      maxTokens: 64,
      system: "",
      tools: [tool("history_only")],
      messages: [
        {
          role: "assistant",
          content: [{ type: "tool_use", id: "prev", name: "history.only", input: {} }],
        },
      ],
    };
    const send = vi.fn(async (sent: LLMRequest): Promise<LLMResponse> => ({
      content: sent.messages[0].content as LLMResponse["content"],
      stopReason: "tool_use",
    }));
    const result = await withProviderSafeToolNames(request, 64, send);
    expect(send.mock.calls[0][0].messages[0].content).toMatchObject([
      { name: expect.stringMatching(/^history_only_[0-9a-f]{8}$/) },
    ]);
    expect(result.content).toEqual(request.messages[0].content);
  });

  it("sends a request with safe names unchanged", async () => {
    const request: LLMRequest = {
      model: "model",
      maxTokens: 64,
      system: "",
      messages: [{ role: "user", content: "hi" }],
      tools: [tool("read_file")],
    };
    const response: LLMResponse = {
      content: [{ type: "text", text: "ok" }],
      stopReason: "end_turn",
    };
    const send = vi.fn(async () => response);

    await expect(withProviderSafeToolNames(request, 64, send)).resolves.toBe(response);
    expect(send).toHaveBeenCalledWith(request);
  });

  it("renames tools and tool-call history on the way out and restores tool calls", async () => {
    const request: LLMRequest = {
      model: "model",
      maxTokens: 64,
      system: "",
      tools: [tool(dotted), tool("read_file")],
      messages: [
        { role: "user", content: "What is on today?" },
        {
          role: "assistant",
          content: [
            { type: "text", text: "Checking." },
            { type: "tool_use", id: "call_1", name: dotted, input: {} },
            { type: "tool_use", id: "call_2", name: "old.removed_tool", input: {} },
          ],
        },
        {
          role: "user",
          content: [
            { type: "tool_result", tool_use_id: "call_1", content: "[]" },
            { type: "tool_result", tool_use_id: "call_2", content: "ok" },
          ],
        },
      ],
    };
    const snapshot = structuredClone(request);
    const send = vi.fn(async (_sent: LLMRequest): Promise<LLMResponse> => ({
      content: [
        {
          type: "tool_use",
          id: "call_3",
          name: "google-workspace_calendar_events_list",
          input: {},
        },
        { type: "tool_use", id: "call_4", name: "read_file", input: { path: "a.ts" } },
      ],
      stopReason: "tool_use",
    }));

    const response = await withProviderSafeToolNames(request, 64, send);

    const sent = send.mock.calls[0][0];
    expect(sent.tools?.map((item) => item.name)).toEqual([
      "google-workspace_calendar_events_list",
      "read_file",
    ]);
    expect(sent.messages[1].content).toEqual([
      { type: "text", text: "Checking." },
      { type: "tool_use", id: "call_1", name: "google-workspace_calendar_events_list", input: {} },
      { type: "tool_use", id: "call_2", name: "old_removed_tool", input: {} },
    ]);
    expect(sent.messages[2]).toBe(request.messages[2]);
    expect(response.content).toEqual([
      { type: "tool_use", id: "call_3", name: dotted, input: {} },
      { type: "tool_use", id: "call_4", name: "read_file", input: { path: "a.ts" } },
    ]);
    expect(request).toEqual(snapshot);
  });
});
