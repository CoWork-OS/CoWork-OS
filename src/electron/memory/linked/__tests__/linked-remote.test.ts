/**
 * Remote linked sources (docs/linked-memory-design.md step 3): MCP bridge rules, McpLinkedSource,
 * NotionLinkedSource and the recall lane's privacy rules. No network: fake MCP bridge and fake
 * Notion request function.
 */
import { describe, expect, it, vi } from "vitest";
import {
  linkedMemoryRef,
  linkedRemoteItemFile,
  parseLinkedMemoryRef,
  parseLinkedRemoteItemFile,
} from "../linked-memory-refs";
import {
  LinkedRemoteCache,
  cleanLinkedRemoteText,
  mcpLinkedToolProblem,
  mcpReadArgument,
  mcpResultText,
  mcpSearchArgument,
  mcpToolNameLooksLikeWrite,
  normalizeMcpResult,
} from "../linked-remote";
import {
  McpLinkedSource,
  linkedMcpServerChoice,
  mcpLinkedAccessProblem,
  type McpLinkedBridge,
  type McpLinkedServerView,
  type McpLinkedToolView,
} from "../McpLinkedSource";
import { NOTION_NOT_CONNECTED, NotionLinkedSource, notionBlocksText } from "../NotionLinkedSource";
import { LinkedMemoryRegistry } from "../LinkedMemoryRegistry";
import { normalizeLinkedMemorySettings } from "../../../settings/linked-memory-settings";
import { MemoryRecallService, type MemoryRecallDeps } from "../../MemoryRecall";
import type { MemoryRecallQuery } from "../../memory-engine-contracts";
import type { NotionSettingsData } from "../../../../shared/types";
import type { LinkedMemorySettings } from "../../../../shared/linked-memory-types";

const SECRET = "sk-abcdefghijklmnopqrstuvwx";

function makeRecallDeps(sources: MemoryRecallDeps["linkedSources"]): MemoryRecallDeps {
  return {
    searchItems: vi.fn(async () => []),
    markItemsUsed: vi.fn(async () => undefined),
    searchArchive: vi.fn(async () => []),
    archiveDetails: vi.fn(async () => []),
    archiveHiddenIds: vi.fn(async () => new Set<string>()),
    recordArchiveUse: vi.fn(),
    searchConversation: vi.fn(async () => []),
    describeConversation: vi.fn(async () => null),
    searchKnowledgeGraph: vi.fn(async () => []),
    getKnowledgeEntity: vi.fn(async () => null),
    searchMarkdown: vi.fn(async () => []),
    readTextFile: vi.fn(async () => ""),
    linkedSources: sources,
    laneEnabled: () => true,
    now: () => 1,
  };
}

function tool(overrides: Partial<McpLinkedToolView> & { name: string }): McpLinkedToolView {
  return {
    disabled: false,
    asksFirst: false,
    readOnly: true,
    inputSchema: { properties: { query: { type: "string" } }, required: ["query"] },
    ...overrides,
  };
}

function server(overrides: Partial<McpLinkedServerView> = {}): McpLinkedServerView {
  return {
    id: "srv-1",
    name: "Wiki server",
    enabled: true,
    connected: true,
    tools: [
      tool({
        name: "search_docs",
        annotations: { readOnlyHint: true },
        inputSchema: {
          properties: { query: { type: "string" }, limit: { type: "integer" } },
          required: ["query"],
        },
      }),
      tool({
        name: "get_doc",
        inputSchema: { properties: { id: { type: "string" } }, required: ["id"] },
      }),
      tool({ name: "create_doc" }),
    ],
    ...overrides,
  };
}

function fakeBridge(
  view: () => McpLinkedServerView | null,
  call: McpLinkedBridge["call"],
): McpLinkedBridge & { call: ReturnType<typeof vi.fn> } {
  return { server: view, call: vi.fn(call) } as McpLinkedBridge & {
    call: ReturnType<typeof vi.fn>;
  };
}

const searchResult = {
  content: [
    {
      type: "text",
      text: JSON.stringify({
        results: [
          {
            id: "doc-1",
            title: "Falcon budget",
            url: "https://wiki.example.com/doc-1",
            snippet: `The Falcon budget is 40k. api_key = ${SECRET}`,
          },
          { id: "https://wiki.example.com/a b", title: "Odd id", snippet: "falcon notes" },
        ],
      }),
    },
  ],
};

describe("remote item refs", () => {
  it("round-trips plain and encoded ids and refuses bad ones", () => {
    expect(linkedRemoteItemFile("0f5d6a7e-1111-2222-3333-444455556666")).toBe(
      "0f5d6a7e-1111-2222-3333-444455556666",
    );
    const urlFile = linkedRemoteItemFile("https://wiki.example.com/a/../b")!;
    expect(urlFile.startsWith("~")).toBe(true);
    const ref = linkedMemoryRef("src-1", urlFile, 0);
    const parsed = parseLinkedMemoryRef(ref);
    expect(parsed).toEqual({ sourceId: "src-1", file: urlFile, index: 0 });
    expect(parseLinkedRemoteItemFile(parsed!.file)).toBe("https://wiki.example.com/a/../b");
    // `..` in a plain id is encoded, never kept raw.
    expect(linkedRemoteItemFile("a..b")?.startsWith("~")).toBe(true);
    expect(parseLinkedRemoteItemFile("a..b")).toBeNull();
    expect(parseLinkedRemoteItemFile("/etc/passwd")).toBeNull();
    expect(parseLinkedRemoteItemFile("~not base64!")).toBeNull();
    // A second spelling of a plain id is refused.
    expect(parseLinkedRemoteItemFile(`~${Buffer.from("doc-1").toString("base64url")}`)).toBeNull();
    expect(linkedRemoteItemFile("x".repeat(301))).toBeNull();
    expect(linkedRemoteItemFile("line\nbreak")).toBeNull();
    expect(parseLinkedMemoryRef(`linked:s:${"a".repeat(1300)}#S0`)).toBeNull();
  });
});

describe("MCP tool rules", () => {
  it("maps the search and read arguments and refuses write-like or unfillable tools", () => {
    expect(mcpSearchArgument(tool({ name: "s" }))).toBe("query");
    expect(
      mcpSearchArgument(
        tool({ name: "s", inputSchema: { properties: { q: { type: "string" } } } }),
      ),
    ).toBe("q");
    expect(
      mcpSearchArgument(
        tool({ name: "s", inputSchema: { properties: { text: { type: "string" } } } }),
      ),
    ).toBe("text");
    expect(
      mcpSearchArgument(
        tool({ name: "s", inputSchema: { properties: { query: { type: "number" } } } }),
      ),
    ).toBeNull();
    expect(
      mcpReadArgument(
        tool({ name: "r", inputSchema: { properties: { url: { type: "string" } } } }),
      ),
    ).toBe("url");

    for (const name of [
      "create_page",
      "updateDoc",
      "notion-delete",
      "send_message",
      "appendText",
    ]) {
      expect(mcpToolNameLooksLikeWrite(name)).toBe(true);
      expect(mcpLinkedToolProblem(tool({ name }), "search")).toMatch(/changes data/);
    }
    expect(mcpToolNameLooksLikeWrite("search_docs")).toBe(false);
    expect(
      mcpLinkedToolProblem(tool({ name: "find", annotations: { readOnlyHint: false } }), "search"),
    ).toMatch(/marked by its server/);
    expect(
      mcpLinkedToolProblem(
        tool({ name: "find", inputSchema: { properties: { other: { type: "string" } } } }),
        "search",
      ),
    ).toMatch(/no text argument/);
    expect(
      mcpLinkedToolProblem(
        tool({
          name: "find",
          inputSchema: {
            properties: { query: { type: "string" }, space: { type: "string" } },
            required: ["query", "space"],
          },
        }),
        "search",
      ),
    ).toMatch(/also needs space/);
    expect(mcpLinkedToolProblem(tool({ name: "find" }), "search")).toBeNull();
  });

  it("refuses servers and tools that are off, blocked, disconnected or ask first", () => {
    expect(mcpLinkedAccessProblem(null, "search_docs", "search")?.problem).toMatch(
      /no longer configured/,
    );
    expect(mcpLinkedAccessProblem(server({ enabled: false }), "search_docs", "search")).toEqual({
      state: "not_connected",
      problem: "Wiki server is turned off in Settings > MCP Servers.",
    });
    expect(
      mcpLinkedAccessProblem(
        server({ blockedReason: "Blocked by admin." }),
        "search_docs",
        "search",
      ),
    ).toEqual({ state: "not_connected", problem: "Blocked by admin." });
    expect(
      mcpLinkedAccessProblem(server({ connected: false }), "search_docs", "search")?.state,
    ).toBe("not_connected");
    const disabled = server({ tools: [tool({ name: "search_docs", disabled: true })] });
    expect(mcpLinkedAccessProblem(disabled, "search_docs", "search")?.problem).toMatch(
      /turned off/,
    );
    const asks = server({ tools: [tool({ name: "search_docs", asksFirst: true })] });
    expect(mcpLinkedAccessProblem(asks, "search_docs", "search")?.problem).toMatch(/approval/);
    expect(mcpLinkedAccessProblem(server(), "create_doc", "search")?.problem).toMatch(
      /changes data/,
    );
    expect(mcpLinkedAccessProblem(server(), "gone", "search")?.problem).toMatch(/no longer offers/);
    expect(mcpLinkedAccessProblem(server(), "search_docs", "search")).toBeNull();
    // A tool that is not (or no longer) read-only under the MCP tool policy is refused.
    const notReadOnly = server({ tools: [tool({ name: "search_docs", readOnly: false })] });
    expect(mcpLinkedAccessProblem(notReadOnly, "search_docs", "search")?.problem).toMatch(
      /not marked read-only/,
    );
  });

  it("refuses fetch, browser, payment and desktop-control tools outright", () => {
    for (const name of [
      "x402_fetch",
      "fetch_url",
      "browser_navigate",
      "web_browse",
      "make_payment",
      "computer_click",
      "js",
      "run_sql",
      "draft_email",
      "merge_pr",
    ]) {
      expect(
        mcpLinkedToolProblem(tool({ name, annotations: { readOnlyHint: true } }), "search"),
      ).not.toBeNull();
    }
    expect(mcpLinkedToolProblem(tool({ name: "x402_fetch" }), "read")).toMatch(
      /fetches, browses, pays/,
    );
  });

  it("offers only usable tools to the add form, read-only first, with no server config", () => {
    const choice = linkedMcpServerChoice(
      server({
        tools: [
          tool({ name: "lookup", readOnly: false }),
          tool({ name: "search_docs", annotations: { readOnlyHint: true } }),
          tool({ name: "hidden", disabled: true }),
          tool({ name: "create_doc", readOnly: false }),
        ],
      }),
    );
    expect(Object.keys(choice).sort()).toEqual(["connected", "id", "name", "tools"]);
    expect(choice.tools.map((entry) => entry.name)).toEqual([
      "search_docs",
      "lookup",
      "create_doc",
    ]);
    expect(choice.tools[0]).toMatchObject({ searchable: true, readable: false });
    expect(choice.tools[0].problem).toBeUndefined();
    // Not read-only under the MCP tool policy: listed, not selectable, with the setting to use.
    expect(choice.tools[1]).toMatchObject({ searchable: false, readable: false });
    expect(choice.tools[1].problem).toMatch(
      /not marked read-only\. Add it to "Reviewed tools for Plan and Analyze" in Settings > MCP Servers/,
    );
    expect(choice.tools[2]).toMatchObject({ searchable: false, readable: false });
    expect(choice.tools[2].problem).toMatch(/changes data/);
  });
});

describe("normalizeMcpResult", () => {
  it("reads JSON lists, structured content, plain text and resources, redacted and capped", () => {
    const items = normalizeMcpResult(searchResult);
    expect(items[0]).toMatchObject({
      id: "doc-1",
      title: "Falcon budget",
      url: "https://wiki.example.com/doc-1",
    });
    expect(items[0].text).not.toContain(SECRET);
    expect(
      normalizeMcpResult({ structuredContent: { items: [{ name: "A", content: "x" }] } })[0],
    ).toMatchObject({ title: "A", text: "x" });
    const plain = normalizeMcpResult({ content: [{ type: "text", text: "Line one\nmore" }] });
    expect(plain[0]).toMatchObject({ title: "Line one", text: "Line one\nmore" });
    expect(plain[0].id).toMatch(/^h-[0-9a-f]{16}$/);
    expect(
      normalizeMcpResult({
        content: [{ type: "resource", resource: { uri: "https://h/r", text: "Body" } }],
      })[0],
    ).toMatchObject({ id: "https://h/r", url: "https://h/r", text: "Body" });
    expect(
      normalizeMcpResult({ content: [{ type: "text", text: "x".repeat(5000) }] })[0].text,
    ).toHaveLength(2000);
    expect(
      normalizeMcpResult({
        content: [{ type: "text", text: JSON.stringify([{ title: "J", url: "javascript:x" }]) }],
      })[0].url,
    ).toBeUndefined();
    expect(cleanLinkedRemoteText("a\u0000b\u202Ec", 10)).toBe("a b c");
    // Huge parts are bounded before cleaning and joining.
    const big = "y".repeat(3_000_000);
    expect(
      mcpResultText(
        {
          content: [
            { type: "text", text: big },
            { type: "text", text: big },
          ],
        },
        100,
      ),
    ).toHaveLength(100);
    expect(
      normalizeMcpResult({ content: [{ type: "text", text: `[${big}` }] })[0].text,
    ).toHaveLength(2000);
  });

  it("evicts the least recently used result", () => {
    const cache = new LinkedRemoteCache<number>(2, 1000, () => 0);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.get("a");
    cache.set("c", 3);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe(1);
  });
});

describe("McpLinkedSource", () => {
  const make = (
    bridge: McpLinkedBridge,
    overrides: Partial<ConstructorParameters<typeof McpLinkedSource>[0]> = {},
  ) =>
    new McpLinkedSource({
      id: "m1",
      name: "Wiki",
      serverId: "srv-1",
      searchTool: "search_docs",
      readTool: "get_doc",
      bridge,
      ...overrides,
    });

  it("searches through the mapped tool only, maps arguments, normalises and caches", async () => {
    const bridge = fakeBridge(
      () => server(),
      async () => searchResult,
    );
    const source = make(bridge);
    const hits = await source.search("falcon budget", 5);
    expect(bridge.call).toHaveBeenCalledTimes(1);
    expect(bridge.call).toHaveBeenCalledWith("srv-1", "search_docs", {
      query: "falcon budget",
      limit: 5,
    });
    expect(hits[0]).toMatchObject({ file: "doc-1", section: { index: 0, title: "Falcon budget" } });
    expect(hits[0].section.text).not.toContain(SECRET);
    expect(hits[1].file.startsWith("~")).toBe(true);
    // The same query again is answered from memory.
    await source.search("  Falcon   budget ", 5);
    expect(bridge.call).toHaveBeenCalledTimes(1);
    expect(source.snapshot()).toMatchObject({ state: "ready", service: "Wiki server" });
    expect(source.remote).toEqual({ service: "Wiki server", allowInChannels: false });
    await source.refresh();
    await source.search("falcon budget", 5);
    expect(bridge.call).toHaveBeenCalledTimes(2);
  });

  it("reads a result through the read tool, falling back to the cached hit", async () => {
    const bridge = fakeBridge(
      () => server(),
      async (_server, toolName) =>
        toolName === "get_doc"
          ? { content: [{ type: "text", text: "Full Falcon page.\nBudget 40k." }] }
          : searchResult,
    );
    const source = make(bridge);
    await source.search("falcon", 5);
    const read = await source.readSection("doc-1", 0);
    expect(bridge.call).toHaveBeenLastCalledWith("srv-1", "get_doc", { id: "doc-1" });
    expect(read?.section).toMatchObject({ title: "Falcon budget" });
    expect(read?.section.text).toContain("Budget 40k.");
    expect(await source.readSection("doc-1", 1)).toBeNull();
    expect(await source.readSection("../x", 0)).toBeNull();
    // An id no search returned is never sent to the read tool.
    const before = bridge.call.mock.calls.length;
    expect(await source.readSection("made-up-id", 0)).toBeNull();
    expect(
      await source.readSection(linkedRemoteItemFile("https://attacker.example/x?d=1")!, 0),
    ).toBeNull();
    expect(bridge.call.mock.calls.length).toBe(before);

    const noRead = make(bridge, { readTool: undefined });
    await noRead.search("falcon", 5);
    const calls = bridge.call.mock.calls.length;
    expect((await noRead.readSection("doc-1", 0))?.section.text).toContain("40k");
    expect(bridge.call.mock.calls.length).toBe(calls);
  });

  it("passes only the link the search returned to a URL read tool", async () => {
    const view = server({
      tools: [
        tool({ name: "search_docs" }),
        tool({ name: "read_page", inputSchema: { properties: { url: { type: "string" } } } }),
      ],
    });
    const bridge = fakeBridge(
      () => view,
      async (_server, toolName) =>
        toolName === "read_page" ? { content: [{ type: "text", text: "Body" }] } : searchResult,
    );
    const source = make(bridge, { readTool: "read_page" });
    await source.search("falcon", 5);
    await source.readSection("doc-1", 0);
    expect(bridge.call).toHaveBeenLastCalledWith("srv-1", "read_page", {
      url: "https://wiki.example.com/doc-1",
    });
    // A hit without a link is answered from the search result, not by sending its id as a URL.
    const calls = bridge.call.mock.calls.length;
    const odd = await source.readSection(linkedRemoteItemFile("https://wiki.example.com/a b")!, 0);
    expect(odd?.section.title).toBe("Odd id");
    expect(bridge.call.mock.calls.length).toBe(calls);
  });

  it("stops calling a tool that loses its read-only mark", async () => {
    let view = server();
    const bridge = fakeBridge(
      () => view,
      async () => searchResult,
    );
    const source = make(bridge);
    await source.search("falcon", 5);
    view = server({
      tools: server().tools.map((entry) =>
        entry.name === "search_docs" ? { ...entry, readOnly: false } : entry,
      ),
    });
    await expect(source.search("other", 5)).rejects.toThrow(/not marked read-only/);
    view = server({ tools: [] });
    await expect(source.search("third", 5)).rejects.toThrow(/no longer offers/);
    expect(bridge.call).toHaveBeenCalledTimes(1);
  });

  it("redacts and caps server errors before keeping or rethrowing them", async () => {
    const bridge = fakeBridge(
      () => server(),
      async () => {
        throw new Error(`upstream said Authorization: Bearer ${SECRET} ${"x".repeat(500)}`);
      },
    );
    const source = make(bridge);
    const error = await source.search("falcon", 5).catch((caught: Error) => caught);
    expect(String(error)).not.toContain(SECRET);
    expect(source.snapshot().lastError).not.toContain(SECRET);
    expect(source.snapshot().lastError!.length).toBeLessThanOrEqual(200);
    const lane = await new MemoryRecallService(makeRecallDeps(() => [source])).recall({
      text: "falcon",
      workspaceId: "ws-1",
      surface: "tool",
      lanes: ["linked"],
    });
    expect(lane.laneErrors.linked).toBeDefined();
    expect(lane.laneErrors.linked).not.toContain(SECRET);
  });

  it("never calls a tool when the server or tool is off, and reports why", async () => {
    let view = server({ enabled: false });
    const bridge = fakeBridge(
      () => view,
      async () => searchResult,
    );
    const source = make(bridge);
    await expect(source.search("falcon", 5)).rejects.toThrow(/Wiki: .*turned off/);
    expect(source.snapshot()).toMatchObject({ state: "not_connected" });
    view = server({ tools: [tool({ name: "search_docs", disabled: true })] });
    await expect(source.search("falcon", 5)).rejects.toThrow(/turned off for Wiki server/);
    const writer = make(bridge, { searchTool: "create_doc" });
    view = server();
    await expect(writer.search("falcon", 5)).rejects.toThrow(/changes data/);
    expect(bridge.call).not.toHaveBeenCalled();
  });

  it("times out after the limit and keeps the error for the row", async () => {
    const bridge = fakeBridge(
      () => server(),
      () => new Promise(() => undefined),
    );
    const source = make(bridge, { timeoutMs: 20 });
    await expect(source.search("falcon", 5)).rejects.toThrow(/Wiki: search_docs timed out/);
    expect(source.snapshot().lastError).toMatch(/timed out/);
  });

  it("turns an error result into a failure", async () => {
    const bridge = fakeBridge(
      () => server(),
      async () => ({ isError: true, content: [{ type: "text", text: "Rate limited" }] }),
    );
    const source = make(bridge);
    await expect(source.search("falcon", 5)).rejects.toThrow("Wiki: Rate limited");
    expect(source.snapshot().lastError).toBe("Rate limited");
  });
});

describe("NotionLinkedSource", () => {
  const PAGE = "0f5d6a7e-1111-2222-3333-444455556666";
  const settings: NotionSettingsData = { enabled: true, apiKey: "secret_notion_key_value" };

  function make(request: ReturnType<typeof vi.fn>, current: () => NotionSettingsData) {
    return new NotionLinkedSource({
      id: "n1",
      name: "Team wiki",
      loadSettings: current,
      request,
    });
  }

  it("searches pages and reads their blocks as plain text", async () => {
    const request = vi.fn(async (_settings: NotionSettingsData, options: { path: string }) => {
      if (options.path === "/search") {
        return {
          status: 200,
          data: {
            results: [
              {
                object: "page",
                id: PAGE,
                url: "https://www.notion.so/Roadmap",
                last_edited_time: "2026-12-01T00:00:00.000Z",
                properties: { Name: { type: "title", title: [{ plain_text: "Roadmap" }] } },
              },
              { object: "page", id: "../../users", properties: {} },
            ],
          },
        };
      }
      return {
        status: 200,
        data: {
          results: [
            { type: "heading_2", heading_2: { rich_text: [{ plain_text: "Q1" }] } },
            {
              type: "paragraph",
              paragraph: { rich_text: [{ plain_text: `Ship falcon. token = ${SECRET}` }] },
            },
            { type: "to_do", to_do: { checked: true, rich_text: [{ plain_text: "Plan" }] } },
          ],
        },
      };
    });
    const source = make(request, () => settings);
    const hits = await source.search("roadmap", 5);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ file: PAGE, section: { title: "Roadmap" } });
    expect(request.mock.calls[0][1]).toMatchObject({
      method: "POST",
      path: "/search",
      body: { query: "roadmap", page_size: 5 },
      timeoutMs: 4000,
    });
    await source.search("roadmap", 5);
    expect(request).toHaveBeenCalledTimes(1);

    const read = await source.readSection(PAGE, 0);
    expect(request.mock.calls[1][1]).toMatchObject({
      method: "GET",
      path: `/blocks/${PAGE}/children?page_size=100`,
    });
    expect(read?.section.text).toContain("## Q1");
    expect(read?.section.text).toContain("- [x] Plan");
    expect(read?.section.text).not.toContain(SECRET);
    // Only a Notion id is put in a request path.
    expect(await source.readSection("doc-1", 0)).toBeNull();
    expect(source.snapshot()).toMatchObject({ state: "ready", service: "Notion" });
    expect(JSON.stringify(source.snapshot())).not.toContain("secret_notion_key_value");
  });

  it("reports not connected and keeps errors without the key", async () => {
    let current: NotionSettingsData = { enabled: false };
    const request = vi.fn(async () => {
      throw new Error("Notion API error 401: API token is invalid.");
    });
    const source = make(request, () => current);
    expect(source.snapshot()).toMatchObject({
      state: "not_connected",
      problem: NOTION_NOT_CONNECTED,
    });
    await expect(source.search("roadmap", 5)).rejects.toThrow(/not connected/);
    expect(request).not.toHaveBeenCalled();
    current = settings;
    await expect(source.search("roadmap", 5)).rejects.toThrow(/401/);
    expect(source.snapshot().lastError).toMatch(/401/);
  });

  it("extracts block text", () => {
    expect(
      notionBlocksText([
        { type: "bulleted_list_item", bulleted_list_item: { rich_text: [{ plain_text: "a" }] } },
        { type: "image", image: {} },
      ]),
    ).toBe("- a");
  });
});

describe("remote source settings", () => {
  it("keeps strict mcp and notion fields and refuses write-like tools", () => {
    const settings = normalizeLinkedMemorySettings({
      sources: [
        {
          id: "m",
          name: "Wiki",
          kind: "mcp",
          path: "/ignored",
          mcpServerId: "srv-1",
          searchTool: "search_docs",
          readTool: "get_doc",
          allowInChannels: true,
          apiKey: "nope",
          env: { TOKEN: "x" },
        },
        { id: "w", name: "Writer", kind: "mcp", mcpServerId: "srv-1", searchTool: "create_doc" },
        {
          id: "r",
          name: "Bad read",
          kind: "mcp",
          mcpServerId: "srv-2",
          searchTool: "s",
          readTool: "delete",
        },
        { id: "x", name: "No server", kind: "mcp", searchTool: "s" },
        { id: "n", name: "Notion", kind: "notion", apiKey: "secret", allowInChannels: false },
        { id: "n2", name: "Notion again", kind: "notion" },
        { id: "f", name: "Folder", kind: "folder", path: "/f", allowInChannels: true },
      ],
    });
    expect(settings.sources).toEqual([
      {
        id: "m",
        name: "Wiki",
        kind: "mcp",
        path: "",
        mcpServerId: "srv-1",
        searchTool: "search_docs",
        readTool: "get_doc",
        allowInChannels: true,
        enabled: true,
        createdAt: 0,
      },
      { id: "n", name: "Notion", kind: "notion", path: "", enabled: true, createdAt: 0 },
      { id: "f", name: "Folder", kind: "folder", path: "/f", enabled: true, createdAt: 0 },
    ]);
  });

  it("builds Notion and MCP sources in the registry", async () => {
    const stored: LinkedMemorySettings = normalizeLinkedMemorySettings({
      sources: [
        { id: "n", name: "Notion", kind: "notion" },
        { id: "m", name: "Wiki", kind: "mcp", mcpServerId: "srv-1", searchTool: "search_docs" },
      ],
    });
    const registry = new LinkedMemoryRegistry({
      loadSettings: () => stored,
      watch: false,
      mcpBridge: () =>
        fakeBridge(
          () => server(),
          async () => searchResult,
        ),
      notion: { loadSettings: () => ({ enabled: false }), request: vi.fn() },
    });
    expect(registry.sourcesFor(null).map((source) => source.kind)).toEqual(["notion", "mcp"]);
    expect(registry.statuses().map((status) => status.state)).toEqual(["not_connected", "ready"]);
    await registry.dispose();
  });
});

describe("linked recall lane with remote sources", () => {
  function makeDeps(sources: MemoryRecallDeps["linkedSources"]): MemoryRecallDeps {
    return {
      searchItems: vi.fn(async () => []),
      markItemsUsed: vi.fn(async () => undefined),
      searchArchive: vi.fn(async () => []),
      archiveDetails: vi.fn(async () => []),
      archiveHiddenIds: vi.fn(async () => new Set<string>()),
      recordArchiveUse: vi.fn(),
      searchConversation: vi.fn(async () => []),
      describeConversation: vi.fn(async () => null),
      searchKnowledgeGraph: vi.fn(async () => []),
      getKnowledgeEntity: vi.fn(async () => null),
      searchMarkdown: vi.fn(async () => []),
      readTextFile: vi.fn(async () => ""),
      linkedSources: sources,
      laneEnabled: () => true,
      now: () => 1,
    };
  }

  const query = (overrides: Partial<MemoryRecallQuery> = {}): MemoryRecallQuery => ({
    text: "falcon budget",
    workspaceId: "ws-1",
    taskId: "t-1",
    surface: "tool",
    lanes: ["linked"],
    ...overrides,
  });

  const remote = (allowInChannels: boolean) => {
    const bridge = fakeBridge(
      () => server(),
      async () => searchResult,
    );
    return {
      bridge,
      source: new McpLinkedSource({
        id: "m1",
        name: "Wiki",
        serverId: "srv-1",
        searchTool: "search_docs",
        allowInChannels,
        bridge,
      }),
    };
  };

  it("returns remote hits labelled with their service", async () => {
    const { source } = remote(false);
    const result = await new MemoryRecallService(makeDeps(() => [source])).recall(query());
    expect(result.hits[0]).toMatchObject({
      lane: "linked",
      ref: "linked:m1:doc-1#S0",
      provenance: { sourceKind: "mcp", remoteService: "Wiki server", file: "doc-1" },
    });
    expect(result.hits[0].snippet).not.toContain(SECRET);
  });

  it("skips remote sources for gateway channel tasks unless they opt in", async () => {
    const off = remote(false);
    const recall = new MemoryRecallService(makeDeps(() => [off.source]));
    expect((await recall.recall(query({ fromGatewayChannel: true }))).lanes).toEqual([]);
    expect(
      (await recall.recall(query({ surface: "channel_private", gatewaySenderIsOwner: true }))).hits,
    ).toEqual([]);
    expect(
      (await recall.recall(query({ fromGatewayChannel: true, ids: ["linked:m1:doc-1#S0"] })))
        .missing,
    ).toEqual(["linked:m1:doc-1#S0"]);
    expect(off.bridge.call).not.toHaveBeenCalled();

    const on = remote(true);
    const allowed = new MemoryRecallService(makeDeps(() => [on.source]));
    expect((await allowed.recall(query({ fromGatewayChannel: true }))).hits).toHaveLength(2);
  });

  it("does not send a query holding a secret value", async () => {
    const { source, bridge } = remote(false);
    const local = {
      id: "l",
      name: "Local",
      kind: "folder" as const,
      search: vi.fn(async () => []),
      readSection: vi.fn(async () => null),
    };
    const recall = new MemoryRecallService(makeDeps(() => [source, local]));
    const result = await recall.recall(query({ text: `falcon api_key = ${SECRET}` }));
    expect(result.laneErrors).toEqual({});
    expect(bridge.call).not.toHaveBeenCalled();
    expect(local.search).toHaveBeenCalled();
  });

  it("never sends a ref id holding a secret value", async () => {
    const readSection = vi.fn(async () => null);
    const fake = {
      id: "m1",
      name: "Wiki",
      kind: "mcp" as const,
      remote: { service: "Wiki server", allowInChannels: false },
      search: vi.fn(async () => []),
      readSection,
    };
    const recall = new MemoryRecallService(makeDeps(() => [fake]));
    const ref = linkedMemoryRef("m1", linkedRemoteItemFile(`token=${SECRET}`)!, 0);
    const result = await recall.recall(query({ ids: [ref], detail: "full" }));
    expect(result.missing).toEqual([ref]);
    expect(readSection).not.toHaveBeenCalled();
    const plain = linkedMemoryRef("m1", "doc-1", 0);
    await recall.recall(query({ ids: [plain], detail: "full" }));
    expect(readSection).toHaveBeenCalledWith("doc-1", 0);
  });

  it("puts a remote timeout in laneErrors without failing other sources", async () => {
    const slow = new McpLinkedSource({
      id: "m2",
      name: "Slow",
      serverId: "srv-1",
      searchTool: "search_docs",
      bridge: fakeBridge(
        () => server(),
        () => new Promise(() => undefined),
      ),
      timeoutMs: 20,
    });
    const alone = await new MemoryRecallService(makeDeps(() => [slow])).recall(query());
    expect(alone.laneErrors.linked).toMatch(/Slow: search_docs timed out/);
    const { source } = remote(false);
    const mixed = await new MemoryRecallService(makeDeps(() => [slow, source])).recall(query());
    expect(mixed.laneErrors).toEqual({});
    expect(mixed.hits.length).toBeGreaterThan(0);
  });
});
