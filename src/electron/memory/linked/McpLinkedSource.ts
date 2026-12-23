/**
 * A linked MCP server (docs/linked-memory-design.md §2.2 "Remote (live)", step 3): the user
 * maps one of a configured server's tools to search and, optionally, one to read a result.
 * Recall sends the search text to that tool; nothing else on the server is ever called.
 *
 * Every call has a 4 s limit. Results are kept in a small in-memory LRU (never on disk), and
 * their text is cleaned, redacted and capped before it leaves this module. Before each call
 * the server's state is read again through the bridge (`linked-mcp-bridge.ts`): a server that
 * is off, blocked by the administrator or disconnected, a tool that is gone, turned off in
 * Settings, set to ask before each call or not read-only under the MCP tool policy, or a tool
 * whose name suggests a write, a fetch, a browser, a payment or desktop control, is refused.
 *
 * The read tool is called only for an item an earlier search of this source returned (still
 * in the in-memory cache), with the id or link that search gave. An id the agent supplies in
 * `memory_recall` is never sent anywhere: an unknown or expired ref reads as missing.
 */
import type {
  LinkedMemoryMcpServerChoice,
  LinkedMemorySourceKind,
} from "../../../shared/linked-memory-types";
import { createLogger } from "../../utils/logger";
import { termCoverage } from "../../database/fts-query";
import type { LinkedNoteSection } from "./linked-markdown";
import { linkedRemoteItemFile, parseLinkedRemoteItemFile } from "./linked-memory-refs";
import {
  LINKED_REMOTE_MAX_ITEMS,
  LINKED_REMOTE_READ_MAX,
  LINKED_REMOTE_TIMEOUT_MS,
  LinkedRemoteCache,
  linkedSearchCacheKey,
  mcpLimitArgument,
  mcpLinkedToolProblem,
  mcpReadArgument,
  mcpResultErrorText,
  mcpResultText,
  mcpSearchArgument,
  cleanLinkedRemoteError,
  normalizeMcpResult,
  withLinkedTimeout,
  type LinkedMcpCallResultShape,
  type LinkedMcpToolShape,
  type LinkedRemoteItem,
} from "./linked-remote";
import type {
  LinkedNotesSource,
  LinkedRemoteInfo,
  LinkedSearchHit,
  LinkedSourceSnapshot,
} from "./LocalNotesSource";

const logger = createLogger("LinkedMemoryMcp");

/** One tool of a server as the bridge reports it. */
export interface McpLinkedToolView extends LinkedMcpToolShape {
  /** Turned off for this server in Settings > MCP Servers. */
  disabled: boolean;
  /** Set to ask for approval before each call: recall cannot ask, so it is not called. */
  asksFirst: boolean;
  /**
   * Read-only under the MCP tool policy (`resolveMcpToolPolicy(...).readOnly`): annotated
   * `readOnlyHint: true` by the server, or listed by the user as reviewed for Plan and Analyze.
   */
  readOnly: boolean;
}

/** Why a tool that is not read-only cannot be linked, with the setting that changes it. */
export function mcpNotReadOnlyProblem(toolName: string): string {
  return `"${toolName}" is not marked read-only. Add it to "Reviewed tools for Plan and Analyze" in Settings > MCP Servers if it only reads.`;
}

/** A configured server as the bridge reports it: state and tools, never config or secrets. */
export interface McpLinkedServerView {
  id: string;
  name: string;
  enabled: boolean;
  connected: boolean;
  /** Set when the administrator's connector policy blocks the server. */
  blockedReason?: string;
  tools: McpLinkedToolView[];
}

/** How a linked MCP source reaches the MCP client (production: `linked-mcp-bridge.ts`). */
export interface McpLinkedBridge {
  server(serverId: string): McpLinkedServerView | null;
  call(
    serverId: string,
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<LinkedMcpCallResultShape>;
}

export type McpLinkedAccessProblem = { state: "not_connected" | "error"; problem: string };

/**
 * Whether `toolName` of the server may be called for `role` right now, or why not. The same
 * check runs when the source is added (IPC) and before every call.
 */
export function mcpLinkedAccessProblem(
  server: McpLinkedServerView | null,
  toolName: string,
  role: "search" | "read",
): McpLinkedAccessProblem | null {
  if (!server) {
    return { state: "error", problem: "That MCP server is no longer configured." };
  }
  if (server.blockedReason) return { state: "not_connected", problem: server.blockedReason };
  if (!server.enabled) {
    return {
      state: "not_connected",
      problem: `${server.name} is turned off in Settings > MCP Servers.`,
    };
  }
  if (!server.connected) {
    return { state: "not_connected", problem: `${server.name} is not connected.` };
  }
  const tool = server.tools.find((entry) => entry.name === toolName);
  if (!tool) {
    return { state: "error", problem: `${server.name} no longer offers the tool "${toolName}".` };
  }
  if (tool.disabled) {
    return {
      state: "error",
      problem: `The tool "${toolName}" is turned off for ${server.name} in Settings.`,
    };
  }
  if (tool.asksFirst) {
    return {
      state: "error",
      problem: `The tool "${toolName}" asks for approval before each call, so recall cannot use it.`,
    };
  }
  const problem = mcpLinkedToolProblem(tool, role);
  if (problem) return { state: "error", problem };
  // Checked on every call from the live tool list: a tool that loses its read-only mark stops.
  if (!tool.readOnly) return { state: "error", problem: mcpNotReadOnlyProblem(toolName) };
  return null;
}

/**
 * A server as the add form shows it: id, name, connection and, per tool, its name,
 * description and whether it can search or read. Never the command, URL, env, headers or
 * auth of the server. Tools annotated read-only come first.
 */
export function linkedMcpServerChoice(view: McpLinkedServerView): LinkedMemoryMcpServerChoice {
  const problem =
    view.blockedReason ??
    (!view.enabled ? `${view.name} is turned off in Settings > MCP Servers.` : undefined);
  const tools = view.tools
    .filter((tool) => !tool.disabled)
    .map((tool) => {
      const notReadOnly = tool.readOnly ? null : mcpNotReadOnlyProblem(tool.name);
      const searchShape = mcpLinkedToolProblem(tool, "search");
      const readShape = mcpLinkedToolProblem(tool, "read");
      // Neither role fits the tool itself (a write-like name, no usable argument): say that.
      const shapeProblem = searchShape && readShape ? searchShape : null;
      const searchProblem = searchShape ?? notReadOnly;
      const readProblem = readShape ?? notReadOnly;
      const asks = tool.asksFirst ? "It asks for approval before each call." : undefined;
      return {
        readOnly: tool.readOnly,
        choice: {
          name: tool.name,
          ...(tool.description ? { description: tool.description.slice(0, 300) } : {}),
          searchable: !asks && !searchProblem,
          readable: !asks && !readProblem,
          ...(asks || shapeProblem || notReadOnly
            ? { problem: asks ?? shapeProblem ?? notReadOnly ?? undefined }
            : {}),
        },
      };
    })
    .sort((a, b) => Number(b.readOnly) - Number(a.readOnly))
    .map((entry) => entry.choice);
  return {
    id: view.id,
    name: view.name,
    connected: view.connected,
    ...(problem ? { problem } : {}),
    tools,
  };
}

export interface McpLinkedSourceOptions {
  id: string;
  name: string;
  serverId: string;
  searchTool: string;
  readTool?: string;
  allowInChannels?: boolean;
  bridge: McpLinkedBridge;
  timeoutMs?: number;
  now?: () => number;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class McpLinkedSource implements LinkedNotesSource {
  readonly id: string;
  readonly name: string;
  readonly kind: LinkedMemorySourceKind = "mcp";
  private readonly bridge: McpLinkedBridge;
  private readonly timeoutMs: number;
  private readonly searches: LinkedRemoteCache<LinkedRemoteItem[]>;
  private readonly items: LinkedRemoteCache<LinkedRemoteItem>;
  private lastError: string | undefined;
  private lastSuccessAt: number | null = null;
  private disposed = false;
  private readonly now: () => number;

  constructor(private readonly options: McpLinkedSourceOptions) {
    this.id = options.id;
    this.name = options.name;
    this.bridge = options.bridge;
    this.timeoutMs = options.timeoutMs ?? LINKED_REMOTE_TIMEOUT_MS;
    this.now = options.now ?? Date.now;
    this.searches = new LinkedRemoteCache(undefined, undefined, this.now);
    this.items = new LinkedRemoteCache(200, undefined, this.now);
  }

  get remote(): LinkedRemoteInfo {
    return {
      service: this.serverView()?.name || "the MCP server",
      allowInChannels: this.options.allowInChannels === true,
    };
  }

  snapshot(): LinkedSourceSnapshot {
    const access = mcpLinkedAccessProblem(this.serverView(), this.options.searchTool, "search");
    const base = {
      files: 0,
      sections: 0,
      truncated: false,
      lastIndexedAt: this.lastSuccessAt,
      service: this.remote.service,
      ...(this.lastError ? { lastError: this.lastError } : {}),
    };
    if (access) return { ...base, state: access.state, problem: access.problem };
    return { ...base, state: "ready" };
  }

  /** A remote source has nothing to prepare. */
  warm(): void {}

  /** Forget cached results and the last error; the next search asks the server again. */
  async refresh(): Promise<LinkedSourceSnapshot> {
    this.searches.clear();
    this.items.clear();
    this.lastError = undefined;
    return this.snapshot();
  }

  async search(text: string, limit: number): Promise<LinkedSearchHit[]> {
    const query = text.trim();
    if (!query || this.disposed) return [];
    const count = Math.max(1, Math.min(LINKED_REMOTE_MAX_ITEMS, Math.floor(limit)));
    // Checked before the cache too: a server switched off or blocked serves nothing.
    const server = this.serverView();
    const access = mcpLinkedAccessProblem(server, this.options.searchTool, "search");
    if (access) throw new Error(`${this.name}: ${access.problem}`);
    const key = linkedSearchCacheKey(query, count);
    const cached = this.searches.get(key);
    if (cached) return this.toHits(cached, query);
    const tool = server?.tools.find((entry) => entry.name === this.options.searchTool);
    const argument = tool ? mcpSearchArgument(tool) : null;
    if (!tool || !argument) throw new Error(`${this.name}: the search tool cannot be used.`);
    const limitArgument = mcpLimitArgument(tool);
    const args: Record<string, unknown> = {
      [argument]: query,
      ...(limitArgument ? { [limitArgument]: count } : {}),
    };
    const result = await this.call(this.options.searchTool, args);
    const items = normalizeMcpResult(result).slice(0, count);
    this.searches.set(key, items);
    for (const item of items) this.items.set(item.id, item);
    return this.toHits(items, query);
  }

  async readSection(
    file: string,
    index: number,
  ): Promise<{ file: string; section: LinkedNoteSection; mtimeMs: number } | null> {
    if (index !== 0 || this.disposed) return null;
    const id = parseLinkedRemoteItemFile(file);
    if (!id) return null;
    // Only items an earlier search returned: an id made up by the caller is never sent.
    const cached = this.items.get(id);
    if (!cached) return null;
    const readTool = this.options.readTool;
    if (!readTool) return this.toSection(file, cached);

    const server = this.serverView();
    const access = mcpLinkedAccessProblem(server, readTool, "read");
    if (access) return this.toSection(file, cached);
    const tool = server?.tools.find((entry) => entry.name === readTool);
    const argument = tool ? mcpReadArgument(tool) : null;
    if (!argument) return this.toSection(file, cached);
    const byUrl = argument === "url" || argument === "uri";
    // The link the server itself returned for this item; never a value from the caller.
    if (byUrl && !cached.url) return this.toSection(file, cached);
    const value = byUrl ? (cached.url as string) : cached.id;
    let result: LinkedMcpCallResultShape;
    try {
      result = await this.call(readTool, { [argument]: value });
    } catch {
      // Kept as the source's last error; the search hit is still worth returning.
      return this.toSection(file, cached);
    }
    const text = mcpResultText(result, LINKED_REMOTE_READ_MAX);
    if (!text) return this.toSection(file, cached);
    const item: LinkedRemoteItem = {
      id,
      title: cached.title || "Untitled",
      text,
      ...(cached.url ? { url: cached.url } : {}),
      ...(cached.updatedAt ? { updatedAt: cached.updatedAt } : {}),
    };
    return this.toSection(file, item);
  }

  /** A remote source is never pinned in prompts. */
  async readPinnedText(): Promise<null> {
    return null;
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.searches.clear();
    this.items.clear();
  }

  // ---------------------------------------------------------------------------

  private serverView(): McpLinkedServerView | null {
    try {
      return this.bridge.server(this.options.serverId);
    } catch (error) {
      logger.warn(
        `Reading MCP server state for ${this.name} failed: ${cleanLinkedRemoteError(error)}`,
      );
      return null;
    }
  }

  /** One call with the time limit; failures are kept as the last error and rethrown. */
  private async call(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<LinkedMcpCallResultShape> {
    try {
      const result = await withLinkedTimeout(
        this.bridge.call(this.options.serverId, toolName, args),
        this.timeoutMs,
        `${this.name}: ${toolName}`,
      );
      if (result?.isError) throw new Error(`${this.name}: ${mcpResultErrorText(result)}`);
      this.lastError = undefined;
      this.lastSuccessAt = this.now();
      return result ?? { content: [] };
    } catch (error) {
      // Server errors may echo arguments or tokens: redacted and capped before they are kept,
      // logged, shown in Settings or returned to the agent.
      const prefix = `${this.name}:`;
      const message = errorText(error);
      const bare = message.startsWith(prefix) ? message.slice(prefix.length).trim() : message;
      this.lastError = cleanLinkedRemoteError(bare);
      throw new Error(`${prefix} ${this.lastError}`);
    }
  }

  private toHits(items: LinkedRemoteItem[], query: string): LinkedSearchHit[] {
    const hits: LinkedSearchHit[] = [];
    items.forEach((item, rank) => {
      const file = linkedRemoteItemFile(item.id);
      if (!file) return;
      const section = this.sectionOf(item);
      // The server ranked these already: keep its order visible next to lexical matches.
      const coverage = Math.max(termCoverage(section.searchText, query), 0.5 / (1 + rank));
      hits.push({ file, section, coverage, mtimeMs: item.updatedAt ?? 0 });
    });
    return hits;
  }

  private sectionOf(item: LinkedRemoteItem): LinkedNoteSection {
    const text = item.url ? `${item.text}\n${item.url}`.trim() : item.text;
    return {
      index: 0,
      title: item.title,
      text: text || item.title,
      line: 1,
      searchText: `${item.title}\n${item.text}`,
    };
  }

  private toSection(file: string, item: LinkedRemoteItem) {
    return { file, section: this.sectionOf(item), mtimeMs: item.updatedAt ?? 0 };
  }
}
