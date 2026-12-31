import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  LINKED_MEMORY_MAX_SOURCES,
  type LinkedMemorySourceStatus,
} from "../../../../shared/linked-memory-types";
import { UnsupportedBrowserHostMethodError } from "../../../host/browser-host-bridge";
import {
  addLinkedSource,
  anyLinkedSourceIndexing,
  isUnsupportedHostError,
  linkedSourceBadge,
  linkedSourceStatusLine,
  linkedSourceSyncNote,
  linkedSourceTruncatedNote,
  removeLinkedSource,
  replaceLinkedSourceKey,
  testSearchLinkedSource,
  updateLinkedSource,
  upsertLinkedSource,
  type LinkedMemoryApi,
} from "../linked-memory-model";
import {
  LinkedMemoryCard,
  LinkedMemoryView,
  type LinkedMemoryViewProps,
} from "../LinkedMemoryCard";

const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);

function source(overrides: Partial<LinkedMemorySourceStatus> = {}): LinkedMemorySourceStatus {
  return {
    id: "src-1",
    name: "Work vault",
    kind: "obsidian",
    path: "/Users/sam/Vault",
    enabled: true,
    createdAt: NOW - 86_400_000,
    state: "ready",
    files: 1204,
    sections: 5000,
    truncated: false,
    lastIndexedAt: NOW - 3 * 60_000,
    ...overrides,
  };
}

function api(overrides: Partial<LinkedMemoryApi> = {}): LinkedMemoryApi {
  return {
    listLinkedMemorySources: vi.fn(async () => ({ sources: [], memoryFolderReady: true })),
    addLinkedMemorySource: vi.fn(async () => ({ cancelled: true as const })),
    updateLinkedMemorySource: vi.fn(async (request) => ({ source: source(request) })),
    removeLinkedMemorySource: vi.fn(async () => ({ success: true as const })),
    ...overrides,
  };
}

function view(overrides: Partial<LinkedMemoryViewProps> = {}): string {
  const props: LinkedMemoryViewProps = {
    sources: [],
    memoryFolderReady: true,
    loaded: true,
    unsupported: false,
    loadError: null,
    busy: null,
    feedback: null,
    onAdd: vi.fn(),
    onToggle: vi.fn(),
    onPinInPrompt: vi.fn(),
    onRename: vi.fn(),
    onRefresh: vi.fn(),
    onOpen: vi.fn(),
    onRemove: vi.fn(),
    onTestSearch: vi.fn(),
    ...overrides,
  };
  return renderToStaticMarkup(<LinkedMemoryView {...props} />);
}

describe("Linked memory status", () => {
  it("describes each state of a source", () => {
    expect(linkedSourceStatusLine(source(), NOW)).toEqual({
      tone: "success",
      text: "1,204 notes · indexed 3m ago",
    });
    expect(linkedSourceStatusLine(source({ kind: "markdown_file", sections: 1 }), NOW).text).toBe(
      "1 section · indexed 3m ago",
    );
    expect(linkedSourceStatusLine(source({ state: "indexing" }), NOW).text).toBe("Indexing…");
    expect(
      linkedSourceStatusLine(source({ state: "error", problem: "The folder is missing." }), NOW),
    ).toEqual({ tone: "warning", text: "The folder is missing." });
    expect(linkedSourceStatusLine(source({ enabled: false }), NOW).text).toBe("Off");
    expect(linkedSourceStatusLine(source({ state: "off" }), NOW).text).toBe("Off");
  });

  it("notes a folder with more notes than are searched", () => {
    expect(linkedSourceTruncatedNote(source())).toBeNull();
    expect(linkedSourceTruncatedNote(source({ truncated: true }))).toBe(
      "Only the first 5,000 notes are searched.",
    );
  });

  it("polls only while an enabled source is indexing", () => {
    expect(anyLinkedSourceIndexing([source()])).toBe(false);
    expect(anyLinkedSourceIndexing([source(), source({ id: "b", state: "indexing" })])).toBe(true);
    expect(anyLinkedSourceIndexing([source({ state: "indexing", enabled: false })])).toBe(false);
  });

  it("replaces a source by id or appends a new one", () => {
    const list = [source(), source({ id: "b", name: "Notes" })];
    expect(
      upsertLinkedSource(list, source({ id: "b", name: "Renamed" })).map((s) => s.name),
    ).toEqual(["Work vault", "Renamed"]);
    expect(upsertLinkedSource(list, source({ id: "c" }))).toHaveLength(3);
  });
});

describe("Linked memory view", () => {
  it("renders each source with its kind, status and controls", () => {
    const html = view({
      sources: [
        source(),
        source({ id: "src-2", name: "Inbox", state: "indexing" }),
        source({
          id: "src-3",
          name: "Old notes",
          kind: "folder",
          state: "error",
          problem: "The folder is missing.",
        }),
        source({ id: "src-4", name: "Big folder", kind: "folder", truncated: true }),
        source({ id: "src-5", name: "Paused", enabled: false, state: "off" }),
        source({
          id: "src-6",
          name: "About me",
          kind: "markdown_file",
          sections: 12,
          pinInPrompt: true,
        }),
      ],
    });
    expect(html).not.toContain("Linked memory needs");
    expect(html).toContain("CoWork OS never");
    expect(html).toContain("Work vault");
    expect(html).toContain("Obsidian vault");
    expect(html).toContain("1,204 notes · indexed");
    expect(html).toContain("Indexing…");
    expect(html).toContain("The folder is missing.");
    expect(html).toContain("Only the first 5,000 notes are searched.");
    expect(html).toContain("Folder of notes");
    expect(html).toMatch(/aria-label="Search Work vault"[^>]*checked/);
    expect(html).not.toMatch(/aria-label="Search Paused"[^>]*checked/);
    // "Show in prompts" only for a Markdown file.
    expect(html.match(/Show in prompts/g)).toHaveLength(1);
    const pinned = html.slice(html.indexOf('data-testid="linked-memory-source-src-6"'));
    expect(pinned).toMatch(/type="checkbox"[^>]*checked/);
    for (const label of ["Refresh", "Open", "Rename", "Remove", "Test search"]) {
      expect(html).toContain(`>${label}</button>`);
    }
    expect(html).not.toContain("memory folder is on");
  });

  it("says linked memory waits for the memory folder", () => {
    expect(view({ memoryFolderReady: false })).toContain(
      "Linked memory is searched while the memory folder is on.",
    );
  });

  it("offers the four kinds and disables Add at the limit", () => {
    const html = view();
    expect(html).toContain(">Markdown file</option>");
    expect(html).toContain(">Folder of notes</option>");
    expect(html).toContain(">Obsidian vault</option>");
    expect(html).toContain(">Git repository</option>");
    expect(html).not.toContain("linked-memory-git-form");
    expect(html).not.toMatch(/disabled=""[^>]*>Add…/);
    const full = view({
      sources: Array.from({ length: LINKED_MEMORY_MAX_SOURCES }, (_, i) => source({ id: `s${i}` })),
    });
    expect(full).toMatch(/disabled=""[^>]*>Add…/);
    expect(full).toContain(`up to ${LINKED_MEMORY_MAX_SOURCES} sources`);
  });

  it("shows an add error", () => {
    const html = view({ feedback: { tone: "error", text: "That location is already linked." } });
    expect(html).toMatch(/role="alert"[^>]*>That location is already linked\./);
  });

  it("says when the host has no linked memory", () => {
    const html = view({ unsupported: true });
    expect(html).toContain("Linked memory needs the desktop app.");
    expect(html).not.toContain("Add…");
  });
});

describe("Linked memory card", () => {
  it("renders the unsupported notice without calling the host", () => {
    const host = api();
    const html = renderToStaticMarkup(<LinkedMemoryCard available={false} api={() => host} />);
    expect(html).toContain("Linked memory needs the desktop app.");
    expect(host.listLinkedMemorySources).not.toHaveBeenCalled();
  });

  it("recognises the browser host's unsupported error", () => {
    expect(
      isUnsupportedHostError(new UnsupportedBrowserHostMethodError("listLinkedMemorySources")),
    ).toBe(true);
    expect(isUnsupportedHostError(new Error("boom"))).toBe(false);
    expect(isUnsupportedHostError(null)).toBe(false);
  });
});

describe("Linked memory actions", () => {
  it("ignores a cancelled picker", async () => {
    const host = api();
    expect(await addLinkedSource(host, "folder")).toEqual({ feedback: null });
    expect(host.addLinkedMemorySource).toHaveBeenCalledWith({ kind: "folder" });
  });

  it("shows main's add error", async () => {
    const host = api({
      addLinkedMemorySource: vi.fn(async () => ({ error: "You can link up to 10 sources." })),
    });
    expect(await addLinkedSource(host, "obsidian")).toEqual({
      feedback: { tone: "error", text: "You can link up to 10 sources." },
    });
  });

  it("strips Electron's prefix from a thrown error", async () => {
    const host = api({
      addLinkedMemorySource: vi.fn(async () => {
        throw new Error(
          "Error invoking remote method 'linkedMemory:add': Error: Rate limit exceeded.",
        );
      }),
    });
    expect((await addLinkedSource(host, "markdown_file")).feedback).toEqual({
      tone: "error",
      text: "Rate limit exceeded.",
    });
  });

  it("adds the linked source", async () => {
    const added = source({ id: "new", name: "Journal" });
    const host = api({ addLinkedMemorySource: vi.fn(async () => ({ source: added })) });
    expect(await addLinkedSource(host, "folder")).toEqual({
      source: added,
      feedback: { tone: "success", text: 'Linked "Journal".' },
    });
  });

  it("sends only the changed field when toggling", async () => {
    const host = api();
    const outcome = await updateLinkedSource(host, { id: "src-1", enabled: false });
    expect(host.updateLinkedMemorySource).toHaveBeenCalledWith({ id: "src-1", enabled: false });
    expect(outcome.source?.enabled).toBe(false);
    expect(outcome.feedback).toBeNull();

    await updateLinkedSource(host, { id: "src-1", pinInPrompt: true });
    expect(host.updateLinkedMemorySource).toHaveBeenLastCalledWith({
      id: "src-1",
      pinInPrompt: true,
    });
  });

  it("says the files stay when a source is removed", async () => {
    const host = api();
    const outcome = await removeLinkedSource(host, { id: "src-1", name: "Work vault" });
    expect(host.removeLinkedMemorySource).toHaveBeenCalledWith({ id: "src-1" });
    expect(outcome.removedId).toBe("src-1");
    expect(outcome.feedback?.text).toContain("files were not changed");
  });

  it("keeps at most five test search hits", async () => {
    const hits = Array.from({ length: 8 }, (_, i) => ({
      file: `n${i}.md`,
      title: `N${i}`,
      snippet: "x",
    }));
    const host = api({ testSearchLinkedMemorySource: vi.fn(async () => ({ hits })) });
    const result = await testSearchLinkedSource(host, "src-1", "  roadmap ");
    expect(host.testSearchLinkedMemorySource).toHaveBeenCalledWith({
      id: "src-1",
      query: "roadmap",
    });
    expect(result.status === "done" && result.hits).toHaveLength(5);
    expect(await testSearchLinkedSource(api(), "src-1", "roadmap")).toEqual({
      status: "error",
      text: "Test search needs the desktop app.",
    });
  });
});

describe("Linked Git repositories", () => {
  const git = (overrides: Partial<LinkedMemorySourceStatus> = {}) =>
    source({
      id: "git-1",
      name: "Team notes",
      kind: "git",
      path: "",
      remoteUrl: "https://github.com/team/notes.git",
      branch: "main",
      files: 42,
      lastPulledAt: NOW - 5 * 60_000,
      ...overrides,
    });

  it("shows a URL and branch form instead of the picker for Git", () => {
    const html = view({ initialAddKind: "git" });
    expect(html).toContain('data-testid="linked-memory-git-form"');
    expect(html).toContain('aria-label="Repository URL"');
    expect(html).toContain('aria-label="Branch (optional)"');
    expect(html).toMatch(/disabled=""[^>]*>Clone and link/);
    expect(html).not.toContain(">Add…</button>");
    expect(html).toContain("stores no credentials");
  });

  it("describes clone, pull and pull failure states, without Open", () => {
    expect(linkedSourceStatusLine(git(), NOW)).toEqual({
      tone: "success",
      text: "42 notes · pulled 5m ago",
    });
    expect(linkedSourceStatusLine(git({ state: "cloning" }), NOW).text).toBe(
      "Cloning the repository…",
    );
    expect(anyLinkedSourceIndexing([git({ state: "cloning" })])).toBe(true);
    expect(linkedSourceSyncNote(git({ syncError: "git fetch failed: denied" }))).toBe(
      "Last pull failed: git fetch failed: denied",
    );
    expect(linkedSourceSyncNote(git())).toBeNull();
    const html = view({
      sources: [
        git({ syncError: "git fetch failed: denied" }),
        git({
          id: "git-2",
          name: "Broken",
          state: "error",
          problem: "git clone failed: not found",
          lastPulledAt: null,
        }),
      ],
    });
    expect(html).toContain("Git repository · https://github.com/team/notes.git (main)");
    expect(html).toContain("42 notes · pulled ");
    expect(html).toContain("Last pull failed: git fetch failed: denied");
    expect(html).toContain("git clone failed: not found");
    expect(html).toContain(">Refresh</button>");
    expect(html).not.toContain(">Open</button>");
  });

  it("sends the URL and branch, and checks for an empty URL first", async () => {
    const add = vi.fn(async () => ({ source: git({ state: "cloning" }) }));
    const host = api({ addLinkedMemorySource: add });
    expect(await addLinkedSource(host, "git", { remoteUrl: "  " })).toEqual({
      feedback: { tone: "error", text: "Enter the repository URL." },
    });
    expect(add).not.toHaveBeenCalled();
    const outcome = await addLinkedSource(host, "git", {
      remoteUrl: " git@github.com:team/notes.git ",
      branch: " ",
    });
    expect(add).toHaveBeenCalledWith({ kind: "git", remoteUrl: "git@github.com:team/notes.git" });
    expect(outcome.feedback).toEqual({ tone: "success", text: 'Linked "Team notes".' });
    await addLinkedSource(host, "git", { remoteUrl: "https://h/x.git", branch: "wiki" });
    expect(add).toHaveBeenLastCalledWith({
      kind: "git",
      remoteUrl: "https://h/x.git",
      branch: "wiki",
    });
  });

  it("says CoWork's copy is deleted and the repository is not changed on remove", async () => {
    const outcome = await removeLinkedSource(api(), git());
    expect(outcome.feedback?.text).toBe(
      'Unlinked "Team notes". CoWork OS\'s copy was deleted; the repository was not changed.',
    );
  });
});

describe("Linked remote sources", () => {
  const notion = (overrides: Partial<LinkedMemorySourceStatus> = {}) =>
    source({
      id: "notion-1",
      name: "Team wiki",
      kind: "notion",
      path: "",
      files: 0,
      sections: 0,
      service: "Notion",
      lastIndexedAt: NOW - 2 * 60_000,
      ...overrides,
    });
  const mcp = (overrides: Partial<LinkedMemorySourceStatus> = {}) =>
    source({
      id: "mcp-1",
      name: "Docs",
      kind: "mcp",
      path: "",
      files: 0,
      sections: 0,
      mcpServerId: "srv-1",
      searchTool: "search_docs",
      readTool: "get_doc",
      service: "Wiki server",
      lastIndexedAt: null,
      ...overrides,
    });
  const servers = {
    status: "done" as const,
    servers: [
      {
        id: "srv-1",
        name: "Wiki server",
        connected: true,
        tools: [
          { name: "search_docs", description: "Search", searchable: true, readable: false },
          { name: "get_doc", searchable: false, readable: true },
          {
            name: "create_doc",
            searchable: false,
            readable: false,
            problem: "changes data",
          },
        ],
      },
      { id: "srv-2", name: "Off server", connected: false, problem: "It is off.", tools: [] },
    ],
  };

  it("offers Notion and MCP server in the add menu", () => {
    const html = view();
    expect(html).toContain('<option value="notion">Notion</option>');
    expect(html).toContain('<option value="mcp">MCP server</option>');
  });

  it("links Notion in one click only when it is connected, with the notice", () => {
    const off = view({ initialAddKind: "notion", notionConnected: false });
    expect(off).toContain('data-testid="linked-memory-notion-form"');
    expect(off).toContain("Searches send your query to Notion.");
    expect(off).toContain(
      "Connect it in Settings &gt; Tools &amp; Integrations &gt; Connectors &gt; Notion",
    );
    expect(off).toMatch(/disabled=""[^>]*>Link Notion/);
    expect(off).not.toContain(">Add…</button>");
    const on = view({ initialAddKind: "notion", notionConnected: true });
    expect(on).not.toMatch(/disabled=""[^>]*>Link Notion/);
    expect(on).toContain("Uses your Notion connection.");
  });

  it("picks a server, then its search and read tools, with the notice", () => {
    expect(view({ initialAddKind: "mcp", mcpServers: { status: "loading" } })).toContain(
      "Loading MCP servers…",
    );
    expect(view({ initialAddKind: "mcp", mcpServers: { status: "done", servers: [] } })).toContain(
      "No MCP servers are set up.",
    );
    const chooseServer = view({ initialAddKind: "mcp", mcpServers: servers });
    expect(chooseServer).toContain('aria-label="MCP server"');
    expect(chooseServer).toContain("Wiki server");
    expect(chooseServer).not.toContain('aria-label="Search tool"');
    expect(chooseServer).toMatch(/disabled=""[^>]*>Link server/);

    const picked = view({
      initialAddKind: "mcp",
      mcpServers: servers,
      initialMcp: { mcpServerId: "srv-1", searchTool: "search_docs" },
    });
    expect(picked).toContain('aria-label="Search tool"');
    expect(picked).toContain('aria-label="Read tool (optional)"');
    expect(picked).toContain('<option value="search_docs" title="Search" selected="">');
    expect(picked).toContain('<option value="get_doc">get_doc</option>');
    expect(picked).not.toContain('value="create_doc"');
    // Tools that cannot be used are listed with the plain reason, not offered.
    expect(picked).toContain('aria-label="Tools that cannot be used"');
    expect(picked).toContain(
      '<span class="linked-memory-tool-name">create_doc</span>: changes data',
    );
    expect(picked).toContain("Searches send your query to Wiki server.");
    expect(picked).not.toMatch(/disabled=""[^>]*>Link server/);

    const offServer = view({
      initialAddKind: "mcp",
      mcpServers: servers,
      initialMcp: { mcpServerId: "srv-2" },
    });
    expect(offServer).toContain("It is off.");
    expect(offServer).toMatch(/disabled=""[^>]*>Link server/);
  });

  it("shows remote rows with state, last error and notice, without Open", () => {
    expect(linkedSourceStatusLine(notion(), NOW)).toEqual({
      tone: "success",
      text: "Searched live · last searched 2m ago",
    });
    expect(
      linkedSourceStatusLine(notion({ state: "not_connected", problem: "Notion is off." }), NOW),
    ).toEqual({ tone: "warning", text: "Notion is off." });
    expect(linkedSourceBadge(notion())).toEqual({ tone: "success", label: "Ready" });
    expect(linkedSourceBadge(notion({ lastError: "timed out" }))).toEqual({
      tone: "warning",
      label: "Search failed",
    });
    expect(linkedSourceBadge(notion({ lastError: "timed out", enabled: false })).label).toBe("Off");
    const html = view({
      sources: [
        notion({ state: "not_connected", problem: "Notion is not connected." }),
        mcp({ lastError: "search_docs timed out after 4 s" }),
      ],
      onAllowInChannels: vi.fn(),
    });
    expect(html).toContain("Not connected");
    expect(html).toContain("Notion is not connected.");
    expect(html).toContain("Searches send your query to Notion.");
    expect(html).toContain("MCP server · Wiki server · search_docs, get_doc");
    expect(html).toContain("Searches send your query to Wiki server.");
    expect(html).toContain("Last search failed: search_docs timed out after 4 s");
    expect(html).toContain("Also search in tasks from messaging channels");
    expect(html).not.toContain(">Open</button>");
  });

  it("sends the server and tool names when linking an MCP server", async () => {
    const add = vi.fn(async () => ({ source: mcp() }));
    const host = api({ addLinkedMemorySource: add });
    expect((await addLinkedSource(host, "mcp")).feedback?.text).toBe("Choose an MCP server.");
    expect(
      (await addLinkedSource(host, "mcp", undefined, { mcpServerId: "srv-1", searchTool: "" }))
        .feedback?.text,
    ).toBe("Choose a search tool.");
    expect(add).not.toHaveBeenCalled();
    await addLinkedSource(host, "mcp", undefined, {
      mcpServerId: "srv-1",
      searchTool: "search_docs",
      readTool: "get_doc",
    });
    expect(add).toHaveBeenCalledWith({
      kind: "mcp",
      mcpServerId: "srv-1",
      searchTool: "search_docs",
      readTool: "get_doc",
    });
    await addLinkedSource(host, "notion");
    expect(add).toHaveBeenLastCalledWith({ kind: "notion" });
  });
});

describe("Linked hosted memory presets", () => {
  const KEY = "sm_live_0123456789abcdefABCDEF";
  const AGENT = "agent-0b9f8a1c-2d3e-4f50-8a6b-7c8d9e0f1a2b";
  const hosted = (overrides: Partial<LinkedMemorySourceStatus> = {}) =>
    source({
      id: "sm-1",
      name: "Memories",
      kind: "supermemory",
      path: "",
      files: 0,
      sections: 0,
      namespace: "work_notes",
      service: "Supermemory",
      hasSecret: true,
      lastIndexedAt: null,
      ...overrides,
    });

  it("offers Supermemory, Letta and GBrain in the add menu", () => {
    const html = view();
    expect(html).toContain('<option value="supermemory">Supermemory</option>');
    expect(html).toContain('<option value="letta">Letta</option>');
    expect(html).toContain('<option value="gbrain">GBrain</option>');
    expect(html.indexOf('value="gbrain"')).toBeLessThan(html.indexOf('value="mcp"'));
  });

  it("renders the Supermemory form with a masked key field and the notice", () => {
    const html = view({ initialAddKind: "supermemory" });
    expect(html).toContain('data-testid="linked-memory-supermemory-form"');
    expect(html).toContain("Searches send your query to Supermemory.");
    expect(html).toMatch(/type="password"[^>]*aria-label="Supermemory API key"/);
    expect(html).toContain('aria-label="Supermemory namespace"');
    expect(html).toMatch(/disabled=""[^>]*>Link Supermemory/);
    expect(html).not.toContain(">Add…</button>");
  });

  it("renders the Letta form with Letta Cloud as the default server", () => {
    const html = view({ initialAddKind: "letta" });
    expect(html).toContain('data-testid="linked-memory-letta-form"');
    expect(html).toContain("Searches send your query to Letta.");
    expect(html).toMatch(/aria-label="Letta server URL"[^>]*value="https:\/\/api\.letta\.com"/);
    expect(html).toContain('aria-label="Letta agent id"');
    expect(html).toMatch(/type="password"[^>]*aria-label="Letta API key"/);
  });

  it("guides GBrain through its MCP server and pre-selects its search tool", () => {
    const servers = {
      status: "done" as const,
      servers: [
        { id: "wiki", name: "Wiki server", connected: true, tools: [] },
        {
          id: "gbrain",
          name: "gbrain",
          connected: true,
          tools: [
            { name: "query", searchable: true, readable: false },
            { name: "put_page", searchable: false, readable: false, problem: "changes data" },
          ],
        },
      ],
    };
    const none = view({
      initialAddKind: "gbrain",
      mcpServers: { status: "done", servers: [servers.servers[0]] },
    });
    expect(none).toContain('data-testid="linked-memory-gbrain-form"');
    expect(none).toContain("gbrain serve");
    expect(none).toContain("https://gbrain.io/mcp");
    expect(none).toContain("No GBrain server is set up yet.");
    const html = view({ initialAddKind: "gbrain", mcpServers: servers });
    expect(html).not.toContain(">Wiki server</option>");
    expect(html).toContain('<option value="gbrain" selected="">gbrain</option>');
    expect(html).toContain('<option value="query" selected="">query</option>');
    expect(html).toContain('<span class="linked-memory-tool-name">put_page</span>: changes data');
    expect(html).toContain("Searches send your query to gbrain.");
    expect(html).not.toMatch(/disabled=""[^>]*>Link GBrain/);
  });

  it("shows hosted rows with service, state, last error and Replace key, without Open", () => {
    const html = view({
      sources: [
        hosted({ lastError: "Supermemory returned HTTP 401" }),
        hosted({
          id: "letta-1",
          name: "Agent memory",
          kind: "letta",
          namespace: undefined,
          baseUrl: "https://api.letta.com",
          agentId: AGENT,
          service: "Letta",
          hasSecret: false,
          state: "not_connected",
          problem: "No Letta API key is stored. Use Replace key to add one.",
        }),
        source({
          id: "g-1",
          name: "GBrain",
          kind: "mcp",
          path: "",
          preset: "gbrain",
          mcpServerId: "gbrain",
          searchTool: "query",
          service: "gbrain",
        }),
      ],
      onReplaceKey: vi.fn(),
      onAllowInChannels: vi.fn(),
    });
    expect(html).toContain("Supermemory · work_notes");
    expect(html).toContain("Searches send your query to Supermemory.");
    expect(html).toContain("Last search failed: Supermemory returned HTTP 401");
    expect(html).toContain("Letta · api.letta.com · " + AGENT);
    expect(html).toContain("No Letta API key is stored.");
    expect(html).toContain("No API key is stored.");
    expect(html).toContain("GBrain · gbrain · query");
    expect(html.match(/>Replace key<\/button>/g)).toHaveLength(2);
    expect(html).not.toContain(">Open</button>");
    expect(html).not.toContain(KEY);
  });

  it("never offers or sends a key for a Letta server on plain http", async () => {
    const add = vi.fn(async () => ({ source: hosted() }));
    const host = api({ addLinkedMemorySource: add });
    expect(
      (
        await addLinkedSource(host, "letta", undefined, undefined, {
          apiKey: KEY,
          agentId: AGENT,
          baseUrl: "http://localhost:8283",
        })
      ).feedback?.text,
    ).toMatch(/^Use https to send an API key\./);
    expect(add).not.toHaveBeenCalled();
    const html = view({
      sources: [
        hosted({
          id: "letta-local",
          kind: "letta",
          namespace: undefined,
          baseUrl: "http://localhost:8283",
          agentId: AGENT,
          service: "Letta",
          hasSecret: false,
        }),
      ],
      onReplaceKey: vi.fn(),
    });
    expect(html).not.toContain(">Replace key</button>");
    expect(html).not.toContain("No API key is stored.");
  });

  it("sends the key once on add and on Replace key, trimmed, and checks required fields", async () => {
    const add = vi.fn(async () => ({ source: hosted() }));
    const update = vi.fn(async () => ({ source: hosted() }));
    const host = api({ addLinkedMemorySource: add, updateLinkedMemorySource: update });
    expect(
      (await addLinkedSource(host, "supermemory", undefined, undefined, { apiKey: "" })).feedback
        ?.text,
    ).toBe("Enter the API key.");
    expect(
      (await addLinkedSource(host, "letta", undefined, undefined, { apiKey: KEY })).feedback?.text,
    ).toBe("Enter the agent id.");
    expect(add).not.toHaveBeenCalled();
    await addLinkedSource(host, "supermemory", undefined, undefined, {
      apiKey: `  ${KEY}\n`,
      namespace: " work_notes ",
    });
    expect(add).toHaveBeenLastCalledWith({
      kind: "supermemory",
      apiKey: KEY,
      namespace: "work_notes",
    });
    await addLinkedSource(host, "letta", undefined, undefined, { apiKey: "", agentId: AGENT });
    expect(add).toHaveBeenLastCalledWith({
      kind: "letta",
      agentId: AGENT,
      baseUrl: "https://api.letta.com",
    });
    await addLinkedSource(host, "mcp", undefined, {
      mcpServerId: "gbrain",
      searchTool: "query",
      preset: "gbrain",
    });
    expect(add).toHaveBeenLastCalledWith({
      kind: "mcp",
      mcpServerId: "gbrain",
      searchTool: "query",
      preset: "gbrain",
    });

    const replaced = await replaceLinkedSourceKey(host, hosted(), ` ${KEY} `);
    expect(update).toHaveBeenCalledWith({ id: "sm-1", apiKey: KEY });
    expect(replaced.feedback).toEqual({
      tone: "success",
      text: 'Replaced the key of "Memories".',
    });
    const removed = await removeLinkedSource(api(), hosted());
    expect(removed.feedback?.text).toBe(
      'Unlinked "Memories". Its stored key was deleted; nothing in Supermemory was changed.',
    );
  });
});
