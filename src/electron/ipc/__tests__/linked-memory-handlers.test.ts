import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));

import { IPC_CHANNELS } from "../../../shared/types";
import type {
  LinkedMemorySettings,
  LinkedMemorySourceKind,
} from "../../../shared/linked-memory-types";
import { LinkedMemoryRegistry } from "../../memory/linked/LinkedMemoryRegistry";
import { removeLinkedGitCheckout } from "../../memory/linked/linked-git";
import type { GitRunner } from "../../memory/repo/memory-repo-git";
import { normalizeLinkedMemorySettings } from "../../settings/linked-memory-settings";
import { createLinkedMemoryIpcHandlers } from "../linked-memory-handlers";
import type { McpLinkedServerView } from "../../memory/linked/McpLinkedSource";

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "linked-ipc-")));
  tempDirs.push(dir);
  return dir;
}

describe("linked memory IPC handlers", () => {
  let stored: LinkedMemorySettings;
  let listeners: Array<(settings: LinkedMemorySettings) => void>;
  // Built on first use, after the first save, as the process-wide registry is.
  let registry: LinkedMemoryRegistry | null;
  let picked: string | null;
  let pickKinds: LinkedMemorySourceKind[];
  let opened: string[];
  let revealed: string[];
  let handlers: ReturnType<typeof createLinkedMemoryIpcHandlers>;
  let notes: string;

  beforeEach(() => {
    stored = { sources: [] };
    listeners = [];
    picked = null;
    pickKinds = [];
    opened = [];
    revealed = [];
    notes = tempDir();
    fs.writeFileSync(path.join(notes, "Falcon.md"), "# Falcon\nThe Falcon budget is 40k.");
    registry = null;
    const makeRegistry = () =>
      new LinkedMemoryRegistry({
        loadSettings: () => stored,
        onSettingsSaved: (fn) => {
          listeners.push(fn);
          return () => undefined;
        },
        watch: false,
      });
    handlers = createLinkedMemoryIpcHandlers({
      registry: () => (registry ??= makeRegistry()),
      loadSettings: () => stored,
      saveSettings: (settings) => {
        stored = normalizeLinkedMemorySettings(settings);
        for (const listener of listeners) listener(stored);
        return stored;
      },
      pickPath: async (kind) => {
        pickKinds.push(kind);
        return picked;
      },
      openPath: async (target) => {
        opened.push(target);
        return "";
      },
      revealPath: (target) => revealed.push(target),
      memoryFolderReady: () => true,
      checkRateLimit: () => undefined,
      now: () => 42,
    });
  });

  afterEach(async () => {
    await registry?.dispose();
    for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  const call = (channel: string, payload?: unknown) => handlers[channel](payload);

  it("adds a folder chosen in the picker, defaulting the name", async () => {
    picked = notes;
    const result = (await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "folder" })) as {
      source: { id: string; name: string; path: string; kind: string; createdAt: number };
    };
    expect(pickKinds).toEqual(["folder"]);
    expect(result.source).toMatchObject({
      name: path.basename(notes),
      path: notes,
      kind: "folder",
      createdAt: 42,
    });
    // The new source is running at once, not reported as off.
    expect((result.source as { state?: string }).state).not.toBe("off");
    expect(stored.sources).toHaveLength(1);
    const list = (await call(IPC_CHANNELS.LINKED_MEMORY_LIST)) as {
      sources: unknown[];
      memoryFolderReady: boolean;
    };
    expect(list.sources).toHaveLength(1);
    expect(list.memoryFolderReady).toBe(true);
  });

  it("returns cancelled, path problems and duplicates without saving", async () => {
    expect(await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "folder" })).toEqual({
      cancelled: true,
    });
    picked = notes;
    expect(await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "obsidian" })).toEqual({
      error: "That folder is not an Obsidian vault (it has no .obsidian folder).",
    });
    expect(stored.sources).toHaveLength(0);
    await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "folder", name: "Notes" });
    expect(await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "folder" })).toEqual({
      error: 'That location is already linked as "Notes".',
    });
  });

  it("never takes a path from the renderer", async () => {
    await expect(
      call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "folder", path: "/etc" }),
    ).rejects.toThrow();
    await expect(
      call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "notion", path: "/etc" }),
    ).rejects.toThrow();
    await expect(call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "letta" })).rejects.toThrow();
  });

  it("updates, refreshes, test-searches, opens and removes a source", async () => {
    picked = path.join(notes, "Falcon.md");
    const added = (await call(IPC_CHANNELS.LINKED_MEMORY_ADD, {
      kind: "markdown_file",
    })) as { source: { id: string } };
    const id = added.source.id;

    const updated = (await call(IPC_CHANNELS.LINKED_MEMORY_UPDATE, {
      id,
      name: "  Falcon notes ",
      pinInPrompt: true,
      workspaceIds: ["ws-1"],
    })) as { source: { name: string; pinInPrompt?: boolean; workspaceIds?: string[] } };
    expect(updated.source).toMatchObject({
      name: "Falcon notes",
      pinInPrompt: true,
      workspaceIds: ["ws-1"],
    });

    const refreshed = (await call(IPC_CHANNELS.LINKED_MEMORY_REFRESH, { id })) as {
      source: { state: string; files: number };
    };
    expect(refreshed.source).toMatchObject({ state: "ready", files: 1 });

    const search = (await call(IPC_CHANNELS.LINKED_MEMORY_TEST_SEARCH, {
      id,
      query: "falcon budget",
    })) as { hits: Array<{ file: string; snippet: string }> };
    expect(search.hits[0]).toMatchObject({ file: "Falcon.md" });
    expect(search.hits[0].snippet).toContain("40k");

    await call(IPC_CHANNELS.LINKED_MEMORY_OPEN, { id });
    expect(revealed).toEqual([path.join(notes, "Falcon.md")]);

    const off = (await call(IPC_CHANNELS.LINKED_MEMORY_UPDATE, { id, enabled: false })) as {
      source: { state: string };
    };
    expect(off.source.state).toBe("off");
    expect(await call(IPC_CHANNELS.LINKED_MEMORY_TEST_SEARCH, { id, query: "falcon" })).toEqual({
      error: "Turn the source on to search it.",
    });

    expect(await call(IPC_CHANNELS.LINKED_MEMORY_REMOVE, { id })).toEqual({ success: true });
    expect(stored.sources).toEqual([]);
    // Only the link goes; the file stays.
    expect(fs.existsSync(path.join(notes, "Falcon.md"))).toBe(true);
    expect(await call(IPC_CHANNELS.LINKED_MEMORY_UPDATE, { id, enabled: true })).toEqual({
      error: "That source is no longer linked.",
    });
  });

  it("opens a folder source in Finder", async () => {
    picked = notes;
    const added = (await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "folder" })) as {
      source: { id: string };
    };
    await call(IPC_CHANNELS.LINKED_MEMORY_OPEN, { id: added.source.id });
    expect(opened).toEqual([notes]);
  });

  it("does not open a folder swapped for a symlink after it was linked", async () => {
    picked = notes;
    const added = (await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "folder" })) as {
      source: { id: string };
    };
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "linked-elsewhere-"));
    fs.rmSync(notes, { recursive: true });
    fs.symlinkSync(elsewhere, notes);
    await expect(call(IPC_CHANNELS.LINKED_MEMORY_OPEN, { id: added.source.id })).rejects.toThrow(
      /symbolic link/,
    );
    expect(opened).toEqual([]);
  });

  it("does not pin a folder source", async () => {
    picked = notes;
    const added = (await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "folder" })) as {
      source: { id: string };
    };
    const updated = (await call(IPC_CHANNELS.LINKED_MEMORY_UPDATE, {
      id: added.source.id,
      pinInPrompt: true,
    })) as { source: { pinInPrompt?: boolean } };
    expect(updated.source.pinInPrompt).toBeUndefined();
  });
});

describe("linked memory IPC handlers for Git repositories", () => {
  let stored: LinkedMemorySettings;
  let listeners: Array<(settings: LinkedMemorySettings) => void>;
  let registry: LinkedMemoryRegistry | null;
  let root: string;
  let gitCalls: Array<{ cwd: string; args: string[] }>;
  let removed: string[];
  let handlers: ReturnType<typeof createLinkedMemoryIpcHandlers>;

  /** Stands in for git: a clone writes a checkout with one note; nothing touches a network. */
  const fakeGit: GitRunner = async (cwd, args) => {
    gitCalls.push({ cwd, args });
    if (args[0] === "clone") {
      const dir = args[args.length - 1];
      fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
      fs.writeFileSync(path.join(dir, "Heron.md"), "# Heron\nHeron launches in May.");
    }
    return "";
  };

  beforeEach(() => {
    stored = { sources: [] };
    listeners = [];
    registry = null;
    gitCalls = [];
    removed = [];
    root = path.join(tempDir(), "linked-memory");
    handlers = createLinkedMemoryIpcHandlers({
      registry: () =>
        (registry ??= new LinkedMemoryRegistry({
          loadSettings: () => stored,
          onSettingsSaved: (fn) => {
            listeners.push(fn);
            return () => undefined;
          },
          watch: false,
          checkoutRoot: () => root,
          git: fakeGit,
        })),
      loadSettings: () => stored,
      saveSettings: (settings) => {
        stored = normalizeLinkedMemorySettings(settings);
        for (const listener of listeners) listener(stored);
        return stored;
      },
      pickPath: async () => {
        throw new Error("A Git source never opens the picker.");
      },
      openPath: async () => "",
      removeGitCheckout: async (id) => {
        removed.push(id);
        await removeLinkedGitCheckout(root, id);
      },
      memoryFolderReady: () => true,
      checkRateLimit: () => undefined,
      now: () => 42,
    });
  });

  afterEach(async () => {
    await registry?.dispose();
    for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  const call = (channel: string, payload?: unknown) => handlers[channel](payload);

  it("rejects extra fields, missing URLs and URL fields on picked kinds", async () => {
    for (const payload of [
      { kind: "git" },
      { kind: "git", remoteUrl: "" },
      { kind: "git", remoteUrl: "https://github.com/team/notes.git", path: "/tmp/x" },
      { kind: "git", remoteUrl: "https://github.com/team/notes.git", checkoutDir: "/tmp/x" },
      { kind: "git", remoteUrl: "x".repeat(501) },
      { kind: "folder", remoteUrl: "https://github.com/team/notes.git" },
      { kind: "obsidian", branch: "main" },
      { kind: "svn", remoteUrl: "https://example.com/x" },
    ]) {
      await expect(
        call(IPC_CHANNELS.LINKED_MEMORY_ADD, payload),
        JSON.stringify(payload),
      ).rejects.toThrow(/Invalid linked memory add/);
    }
    expect(stored.sources).toHaveLength(0);
    expect(gitCalls).toEqual([]);
  });

  it("refuses local, file, ext and credential-bearing URLs and bad branches without saving", async () => {
    for (const remoteUrl of [
      "file:///tmp/notes.git",
      "/tmp/notes.git",
      "ext::sh -c touch% /tmp/pwned",
      "https://user:token@github.com/team/notes.git",
      "http://github.com/team/notes.git",
    ]) {
      const result = (await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "git", remoteUrl })) as {
        error?: string;
      };
      expect(result.error, remoteUrl).toBeTruthy();
      expect(result.error).not.toContain("token");
    }
    expect(
      await call(IPC_CHANNELS.LINKED_MEMORY_ADD, {
        kind: "git",
        remoteUrl: "https://github.com/team/notes.git",
        branch: "--upload-pack=x",
      }),
    ).toEqual({ error: "Not a branch name." });
    expect(stored.sources).toHaveLength(0);
    expect(gitCalls).toEqual([]);
  });

  it("adds a repository, clones it into its own folder, refreshes, and removes only the copy", async () => {
    const result = (await call(IPC_CHANNELS.LINKED_MEMORY_ADD, {
      kind: "git",
      remoteUrl: " git@github.com:team/notes.git ",
      branch: "main",
    })) as { source: { id: string; name: string; kind: string; path: string; state: string } };
    expect(result.source).toMatchObject({ name: "notes", kind: "git", path: "" });
    expect(stored.sources[0]).toMatchObject({
      remoteUrl: "git@github.com:team/notes.git",
      branch: "main",
    });
    const id = result.source.id;
    const refreshed = (await call(IPC_CHANNELS.LINKED_MEMORY_REFRESH, { id })) as {
      source: { state: string; files: number; lastPulledAt: number | null };
    };
    expect(refreshed.source).toMatchObject({ state: "ready", files: 1 });
    expect(refreshed.source.lastPulledAt).toEqual(expect.any(Number));
    const clone = gitCalls.find((entry) => entry.args[0] === "clone");
    expect(clone?.args.slice(-3)).toEqual([
      "--",
      "git@github.com:team/notes.git",
      path.join(root, id),
    ]);
    expect(clone?.args).toEqual(expect.arrayContaining(["--depth", "1", "--branch", "main"]));
    expect(gitCalls.some((entry) => entry.args[0] === "push" || entry.args[0] === "commit")).toBe(
      false,
    );
    const search = (await call(IPC_CHANNELS.LINKED_MEMORY_TEST_SEARCH, { id, query: "Heron" })) as {
      hits: Array<{ file: string }>;
    };
    expect(search.hits[0]?.file).toBe("Heron.md");

    expect(
      await call(IPC_CHANNELS.LINKED_MEMORY_ADD, {
        kind: "git",
        remoteUrl: "git@github.com:team/notes.git",
        branch: "main",
      }),
    ).toEqual({ error: 'That repository is already linked as "notes".' });
    await expect(call(IPC_CHANNELS.LINKED_MEMORY_OPEN, { id })).rejects.toThrow(/own copy/);

    const sibling = path.join(root, "other-source");
    fs.mkdirSync(sibling, { recursive: true });
    expect(await call(IPC_CHANNELS.LINKED_MEMORY_REMOVE, { id })).toEqual({ success: true });
    expect(removed).toEqual([id]);
    expect(stored.sources).toHaveLength(0);
    expect(fs.existsSync(path.join(root, id))).toBe(false);
    expect(fs.existsSync(sibling)).toBe(true);
  });
});

describe("linked memory IPC handlers: remote sources", () => {
  let stored: LinkedMemorySettings;
  let listeners: Array<(settings: LinkedMemorySettings) => void>;
  let registry: LinkedMemoryRegistry | null;
  let notionOn: boolean;
  let servers: McpLinkedServerView[];
  let handlers: ReturnType<typeof createLinkedMemoryIpcHandlers>;
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = [];

  const searchTool = {
    name: "search_docs",
    description: "Search the wiki",
    annotations: { readOnlyHint: true },
    inputSchema: { properties: { query: { type: "string" } }, required: ["query"] },
    disabled: false,
    asksFirst: false,
    readOnly: true,
  };

  beforeEach(() => {
    stored = { sources: [] };
    listeners = [];
    registry = null;
    notionOn = false;
    calls.length = 0;
    servers = [
      {
        id: "srv-1",
        name: "Wiki server",
        enabled: true,
        connected: true,
        tools: [
          searchTool,
          {
            ...searchTool,
            name: "get_doc",
            description: undefined,
            annotations: undefined,
            inputSchema: { properties: { id: { type: "string" } }, required: ["id"] },
          },
          { ...searchTool, name: "create_doc", annotations: undefined },
          { ...searchTool, name: "off_tool", disabled: true },
          { ...searchTool, name: "lookup_docs", annotations: undefined, readOnly: false },
        ],
      },
      { id: "srv-2", name: "Off server", enabled: false, connected: false, tools: [searchTool] },
    ];
    const makeRegistry = () =>
      new LinkedMemoryRegistry({
        loadSettings: () => stored,
        onSettingsSaved: (fn) => {
          listeners.push(fn);
          return () => undefined;
        },
        watch: false,
        mcpBridge: () => ({
          server: (id) => servers.find((entry) => entry.id === id) ?? null,
          call: async (_id, tool, args) => {
            calls.push({ tool, args });
            return {
              content: [
                {
                  type: "text",
                  text: JSON.stringify([{ id: "d1", title: "Falcon", snippet: "40k" }]),
                },
              ],
            };
          },
        }),
        notion: {
          loadSettings: () =>
            notionOn ? { enabled: true, apiKey: "secret_key" } : { enabled: false },
          request: async () => ({ status: 200, data: { results: [] } }),
        },
      });
    handlers = createLinkedMemoryIpcHandlers({
      registry: () => (registry ??= makeRegistry()),
      loadSettings: () => stored,
      saveSettings: (settings) => {
        stored = normalizeLinkedMemorySettings(settings);
        for (const listener of listeners) listener(stored);
        return stored;
      },
      pickPath: async () => {
        throw new Error("no picker for remote sources");
      },
      openPath: async () => "",
      memoryFolderReady: () => true,
      notionConnected: () => notionOn,
      mcpServers: () => servers,
      checkRateLimit: () => undefined,
      now: () => 42,
    });
  });

  afterEach(async () => {
    await registry?.dispose();
  });

  const call = (channel: string, payload?: unknown) => handlers[channel](payload);

  it("lists MCP servers with tool names only, never config or secrets", async () => {
    const result = (await call(IPC_CHANNELS.LINKED_MEMORY_MCP_SERVERS)) as {
      servers: Array<Record<string, unknown> & { tools: Array<Record<string, unknown>> }>;
    };
    expect(result.servers.map((entry) => entry.id)).toEqual(["srv-1", "srv-2"]);
    expect(Object.keys(result.servers[0]).sort()).toEqual(["connected", "id", "name", "tools"]);
    expect(result.servers[0].tools.map((entry) => entry.name)).toEqual([
      "search_docs",
      "get_doc",
      "create_doc",
      "lookup_docs",
    ]);
    expect(result.servers[0].tools[3]).toMatchObject({ searchable: false, readable: false });
    expect(result.servers[1].problem).toMatch(/turned off/);
    const text = JSON.stringify(result);
    for (const word of ["env", "headers", "command", "secret", "apiKey", "url"]) {
      expect(text).not.toContain(`"${word}"`);
    }
    await expect(call(IPC_CHANNELS.LINKED_MEMORY_MCP_SERVERS, { all: true })).rejects.toThrow();
  });

  it("links Notion only when connected, once, and stores nothing secret", async () => {
    expect(await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "notion" })).toEqual({
      error: "Notion is not connected. Connect it in Settings > Integrations > Notion.",
    });
    expect((await call(IPC_CHANNELS.LINKED_MEMORY_LIST)) as object).toMatchObject({
      notionConnected: false,
    });
    notionOn = true;
    const added = (await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "notion" })) as {
      source: Record<string, unknown>;
    };
    expect(added.source).toMatchObject({
      name: "Notion",
      kind: "notion",
      state: "ready",
      service: "Notion",
    });
    expect(JSON.stringify(stored)).not.toContain("secret_key");
    expect(JSON.stringify(await call(IPC_CHANNELS.LINKED_MEMORY_LIST))).not.toContain("secret_key");
    expect(await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "notion" })).toEqual({
      error: 'Notion is already linked as "Notion".',
    });
    await expect(
      call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "notion", apiKey: "x" }),
    ).rejects.toThrow();
    const id = added.source.id as string;
    await expect(call(IPC_CHANNELS.LINKED_MEMORY_OPEN, { id })).rejects.toThrow(/nothing to open/);
    const updated = (await call(IPC_CHANNELS.LINKED_MEMORY_UPDATE, {
      id,
      allowInChannels: true,
    })) as { source: { allowInChannels?: boolean } };
    expect(updated.source.allowInChannels).toBe(true);
  });

  it("links an MCP server's search and read tools after checking them", async () => {
    const add = (payload: Record<string, unknown>) =>
      call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "mcp", ...payload });
    expect(await add({ mcpServerId: "srv-1", searchTool: "create_doc" })).toEqual({
      error: expect.stringMatching(/changes data/),
    });
    expect(await add({ mcpServerId: "srv-1", searchTool: "lookup_docs" })).toEqual({
      error: expect.stringMatching(/not marked read-only/),
    });
    expect(await add({ mcpServerId: "srv-1", searchTool: "off_tool" })).toEqual({
      error: expect.stringMatching(/turned off/),
    });
    expect(await add({ mcpServerId: "srv-2", searchTool: "search_docs" })).toEqual({
      error: "Off server is turned off in Settings > MCP Servers.",
    });
    expect(await add({ mcpServerId: "nope", searchTool: "search_docs" })).toEqual({
      error: "That MCP server is no longer configured.",
    });
    expect(
      await add({ mcpServerId: "srv-1", searchTool: "search_docs", readTool: "create_doc" }),
    ).toEqual({
      error: expect.stringMatching(/changes data/),
    });
    await expect(
      add({ mcpServerId: "srv-1", searchTool: "search_docs", env: { TOKEN: "x" } }),
    ).rejects.toThrow();
    await expect(
      add({ mcpServerId: "srv-1", searchTool: "search_docs", path: "/etc" }),
    ).rejects.toThrow();
    expect(stored.sources).toHaveLength(0);

    const added = (await add({
      mcpServerId: "srv-1",
      searchTool: "search_docs",
      readTool: "get_doc",
    })) as { source: Record<string, unknown> };
    expect(added.source).toMatchObject({
      name: "Wiki server",
      kind: "mcp",
      path: "",
      state: "ready",
      service: "Wiki server",
      searchTool: "search_docs",
      readTool: "get_doc",
    });
    expect(await add({ mcpServerId: "srv-1", searchTool: "search_docs" })).toEqual({
      error: 'That tool is already linked as "Wiki server".',
    });
    const search = (await call(IPC_CHANNELS.LINKED_MEMORY_TEST_SEARCH, {
      id: added.source.id,
      query: "falcon",
    })) as { hits: Array<{ file: string; title: string }> };
    expect(search.hits[0]).toMatchObject({ file: "d1", title: "Falcon" });
    expect(calls).toEqual([{ tool: "search_docs", args: { query: "falcon" } }]);
  });
});
