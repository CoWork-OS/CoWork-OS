/**
 * Linked memory (docs/linked-memory-design.md): notes the user already keeps elsewhere, linked
 * read-only so recall can search them next to the memory folder. Shared by main and renderer;
 * the `linkedMemory:*` IPC payloads and results.
 */

/**
 * Kinds of linked source. GBrain has no kind of its own: it is an `mcp` source with
 * `preset: "gbrain"` (it is reached only through its MCP server).
 */
export const LINKED_MEMORY_SOURCE_KINDS = [
  "markdown_file",
  "folder",
  "obsidian",
  "git",
  "notion",
  "supermemory",
  "letta",
  "mcp",
] as const;
export type LinkedMemorySourceKind = (typeof LINKED_MEMORY_SOURCE_KINDS)[number];
/** Kinds whose location the user picks on disk (a native picker in main). */
export const LINKED_MEMORY_PICKED_KINDS = ["markdown_file", "folder", "obsidian"] as const;
export type LinkedMemoryPickedKind = (typeof LINKED_MEMORY_PICKED_KINDS)[number];
/**
 * Remote (live) kinds (docs/linked-memory-design.md §2.2): queried at recall time, so the
 * search text leaves the device. Never indexed or cached on disk.
 */
export const LINKED_MEMORY_REMOTE_KINDS = ["notion", "supermemory", "letta", "mcp"] as const;
export type LinkedMemoryRemoteKind = (typeof LINKED_MEMORY_REMOTE_KINDS)[number];

export function isLinkedMemoryRemoteKind(kind: unknown): kind is LinkedMemoryRemoteKind {
  return (LINKED_MEMORY_REMOTE_KINDS as readonly unknown[]).includes(kind);
}

/**
 * Hosted memory services reached with their own API key (docs/linked-memory-design.md step 4).
 * The key is kept encrypted apart from the settings and never sent back to the renderer.
 */
export const LINKED_MEMORY_KEY_KINDS = ["supermemory", "letta"] as const;
export type LinkedMemoryKeyKind = (typeof LINKED_MEMORY_KEY_KINDS)[number];

export function isLinkedMemoryKeyKind(kind: unknown): kind is LinkedMemoryKeyKind {
  return (LINKED_MEMORY_KEY_KINDS as readonly unknown[]).includes(kind);
}

/** Presets of the `mcp` kind: a known service reached through its MCP server. */
export const LINKED_MEMORY_MCP_PRESETS = ["gbrain"] as const;
export type LinkedMemoryMcpPreset = (typeof LINKED_MEMORY_MCP_PRESETS)[number];

/** Longest API key (or vault reference such as `op://...`) accepted. */
export const LINKED_MEMORY_API_KEY_MAX = 500;
/** Longest Letta server URL accepted. */
export const LINKED_MEMORY_BASE_URL_MAX = 300;
/** Letta Cloud, the default Letta server. */
export const LETTA_CLOUD_BASE_URL = "https://api.letta.com";
/** Supermemory's API (search only is ever called). */
export const SUPERMEMORY_API_BASE_URL = "https://api.supermemory.ai";
/** A Supermemory namespace (formerly container tag), as its API accepts it. */
export const SUPERMEMORY_NAMESPACE_PATTERN = /^[A-Za-z0-9_:-]{1,100}$/;
/** A Letta agent id: `agent-` and a UUID. */
export const LETTA_AGENT_ID_PATTERN =
  /^agent-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Most linked sources per profile. */
export const LINKED_MEMORY_MAX_SOURCES = 10;
/** Most note files indexed per folder source; the rest is not searched. */
export const LINKED_MEMORY_MAX_FILES = 5000;
/** Longest source name. */
export const LINKED_MEMORY_NAME_MAX = 60;
/** Longest Git remote URL and branch name accepted. */
export const LINKED_MEMORY_GIT_URL_MAX = 500;
export const LINKED_MEMORY_GIT_BRANCH_MAX = 100;
/** Longest MCP server id and tool name accepted for an `mcp` source. */
export const LINKED_MEMORY_MCP_ID_MAX = 128;

/** One linked source as stored in the `linked-memory` settings row. */
export interface LinkedMemorySourceSetting {
  /** Stable id (uuid). */
  id: string;
  /** Shown on results and in settings, e.g. "Work vault". */
  name: string;
  kind: LinkedMemorySourceKind;
  /**
   * Absolute path: a file for `markdown_file`, a folder for `folder` and `obsidian`, chosen in
   * a picker in main. Empty for `git` (its checkout is CoWork's own folder, derived from the
   * id) and for the remote kinds.
   */
  path: string;
  /** `git` only: the https or ssh remote, never with credentials in it. */
  remoteUrl?: string;
  /** `git` only: the branch to follow; the remote's default branch when absent. */
  branch?: string;
  /** `mcp` only: the configured MCP server (Settings > MCP Servers) to query. */
  mcpServerId?: string;
  /** `mcp` only: the server's tool called with the search text. */
  searchTool?: string;
  /** `mcp` only: the server's tool called to read one result in full. */
  readTool?: string;
  /** `mcp` only: the known service behind the server (GBrain). A label; same rules apply. */
  preset?: LinkedMemoryMcpPreset;
  /** `supermemory` only: the namespace searched. */
  namespace?: string;
  /** `letta` only: the server (Letta Cloud or a self-hosted one), without a trailing slash. */
  baseUrl?: string;
  /** `letta` only: the agent whose archival memory is searched. */
  agentId?: string;
  /**
   * Remote kinds only: also search this source in tasks that came from a gateway channel
   * (owner messages on Slack, Telegram, ...). Off by default.
   */
  allowInChannels?: boolean;
  enabled: boolean;
  /** Workspaces the source applies to; empty or absent means every workspace. */
  workspaceIds?: string[];
  /** `markdown_file` only: show the file in private prompts next to the memory folder. */
  pinInPrompt?: boolean;
  createdAt: number;
}

export interface LinkedMemorySettings {
  sources: LinkedMemorySourceSetting[];
}

export type LinkedMemorySourceState =
  | "ready"
  | "indexing"
  | "cloning"
  | "error"
  | "off"
  /** Remote kinds: the service is not connected (or its server is off or blocked). */
  | "not_connected";

/** A source with its index status, as the settings card shows it. */
export interface LinkedMemorySourceStatus extends LinkedMemorySourceSetting {
  state: LinkedMemorySourceState;
  /** Why the source cannot be read (missing folder, protected location, ...). */
  problem?: string;
  /** Note files indexed. */
  files: number;
  /** Searchable sections across those files. */
  sections: number;
  /** The folder had more notes than are indexed. */
  truncated: boolean;
  lastIndexedAt: number | null;
  /** `git` only: when the checkout last matched the remote (clone or pull). */
  lastPulledAt?: number | null;
  /** `git` only: why the last pull failed; the previous checkout is still searched. */
  syncError?: string;
  /** Remote kinds: where searches are sent ("Notion", or the MCP server's name). */
  service?: string;
  /** Remote kinds: why the last search or read failed (timeout, server error). */
  lastError?: string;
  /** Key kinds: an API key (or vault reference) is stored. The key itself never leaves main. */
  hasSecret?: boolean;
}

export interface LinkedMemoryListResult {
  sources: LinkedMemorySourceStatus[];
  /** Linked memory is searched only in tasks that may read the memory folder. */
  memoryFolderReady: boolean;
  /** The Notion integration (Settings > Integrations) is on and has a key. */
  notionConnected?: boolean;
}

export interface LinkedMemoryAddRequest {
  kind: LinkedMemorySourceKind;
  /** Optional name; defaults to the file, folder or repository name. */
  name?: string;
  workspaceIds?: string[];
  /** `git` only (required there): the remote to clone. */
  remoteUrl?: string;
  /** `git` only: the branch to follow. */
  branch?: string;
  /** `mcp` only (required there): the configured server to query. */
  mcpServerId?: string;
  /** `mcp` only (required there): the server's search tool. */
  searchTool?: string;
  /** `mcp` only: the server's tool that reads one result. */
  readTool?: string;
  /** `mcp` only: the known service behind the server (GBrain). */
  preset?: LinkedMemoryMcpPreset;
  /** Key kinds (required there): the API key or a vault reference. Sent once, never returned. */
  apiKey?: string;
  /** `supermemory` only (required there): the namespace to search. */
  namespace?: string;
  /** `letta` only: the server; Letta Cloud when absent. */
  baseUrl?: string;
  /** `letta` only (required there): the agent whose archival memory is searched. */
  agentId?: string;
}

export type LinkedMemoryAddResult =
  | { source: LinkedMemorySourceStatus }
  | { cancelled: true }
  | { error: string };

export interface LinkedMemoryUpdateRequest {
  id: string;
  name?: string;
  enabled?: boolean;
  workspaceIds?: string[];
  pinInPrompt?: boolean;
  /** Remote kinds only: also search in tasks from gateway channels. */
  allowInChannels?: boolean;
  /** Key kinds only: replace the stored API key (or vault reference). Never returned. */
  apiKey?: string;
}

export type LinkedMemoryActionResult = { source: LinkedMemorySourceStatus } | { error: string };

export interface LinkedMemoryTestSearchRequest {
  id: string;
  query: string;
}

export interface LinkedMemoryTestSearchHit {
  /** Path of the note inside the source (a remote source: its item reference). */
  file: string;
  title: string;
  snippet: string;
}

export type LinkedMemoryTestSearchResult =
  | { hits: LinkedMemoryTestSearchHit[] }
  | { error: string };

/** Label of a kind in the UI. */
export const LINKED_MEMORY_KIND_LABELS: Record<LinkedMemorySourceKind, string> = {
  markdown_file: "Markdown file",
  folder: "Folder of notes",
  obsidian: "Obsidian vault",
  git: "Git repository",
  notion: "Notion",
  supermemory: "Supermemory",
  letta: "Letta",
  mcp: "MCP server",
};

/** Label of an `mcp` preset in the UI. */
export const LINKED_MEMORY_MCP_PRESET_LABELS: Record<LinkedMemoryMcpPreset, string> = {
  gbrain: "GBrain",
};

/** One tool of an MCP server, as the add form offers it. Names and descriptions only. */
export interface LinkedMemoryMcpToolChoice {
  name: string;
  description?: string;
  /** Can be the search tool: it takes a text query and does not look like a write. */
  searchable: boolean;
  /** Can be the read tool: it takes an id or URL and does not look like a write. */
  readable: boolean;
  /** Why it cannot be used, when neither. */
  problem?: string;
}

/** A configured MCP server for the add form: never its command, URL, env or headers. */
export interface LinkedMemoryMcpServerChoice {
  id: string;
  name: string;
  /** Connected now (its tool list is live, not cached). */
  connected: boolean;
  /** Why it cannot be linked now (off, blocked by your administrator). */
  problem?: string;
  tools: LinkedMemoryMcpToolChoice[];
}

export interface LinkedMemoryMcpServersResult {
  servers: LinkedMemoryMcpServerChoice[];
}
