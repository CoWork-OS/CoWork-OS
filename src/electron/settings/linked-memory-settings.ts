/**
 * Linked memory sources (docs/linked-memory-design.md), stored encrypted in the
 * `linked-memory` settings row. Paths are validated in main before they are saved
 * (src/electron/memory/linked/linked-memory-paths.ts); this module only keeps the stored
 * shape sane. A Git source keeps its remote URL and branch, checked again here with the
 * remote rules, and no path: its checkout folder is derived from its id. A remote source
 * (Notion, an MCP server) has no path either: an `mcp` source keeps the server id and the
 * names of its mapped search and read tools (write-like names refused), a `notion` source
 * keeps nothing beyond its name. Neither ever stores a key or token: Notion's key stays in
 * the Notion integration's own settings, an MCP server's auth in the MCP settings.
 *
 * Hosted presets (step 4): a `supermemory` source keeps its namespace, a `letta` source its
 * server URL and agent id, an `mcp` source may carry `preset: "gbrain"`. Their API keys are
 * never kept here: they live in the separate `linked-memory-secrets` row
 * (linked-memory-secrets.ts), and any key-like field in this row is dropped on load.
 */
import { SecureSettingsRepository } from "../database/SecureSettingsRepository";
import {
  LINKED_MEMORY_MAX_SOURCES,
  LINKED_MEMORY_NAME_MAX,
  LINKED_MEMORY_MCP_PRESETS,
  LINKED_MEMORY_SOURCE_KINDS,
  isLinkedMemoryRemoteKind,
  type LinkedMemorySettings,
  type LinkedMemorySourceKind,
  type LinkedMemorySourceSetting,
} from "../../shared/linked-memory-types";
import { createLogger } from "../utils/logger";
import { linkedGitBranchProblem, linkedGitRemoteProblem } from "../memory/linked/linked-git";
import { linkedMcpServerIdProblem, linkedMcpToolNameProblem } from "../memory/linked/linked-remote";
import {
  lettaAgentIdProblem,
  lettaBaseUrlProblem,
  normalizeLettaBaseUrl,
  supermemoryNamespaceProblem,
} from "../memory/linked/linked-hosted";

const logger = createLogger("LinkedMemorySettings");
const CATEGORY = "linked-memory";

/** A display name: printable, single line, capped. */
export function normalizeLinkedSourceName(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\p{C}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, LINKED_MEMORY_NAME_MAX);
}

function normalizeSource(raw: unknown): LinkedMemorySourceSetting | null {
  if (!raw || typeof raw !== "object") return null;
  const entry = raw as Record<string, unknown>;
  const id = typeof entry.id === "string" ? entry.id.trim().slice(0, 64) : "";
  const kind = entry.kind as LinkedMemorySourceKind;
  const isGit = kind === "git";
  const isRemote = isLinkedMemoryRemoteKind(kind);
  const hasPath = !isGit && !isRemote;
  const sourcePath =
    hasPath && typeof entry.path === "string" ? entry.path.trim().slice(0, 1024) : "";
  const name = normalizeLinkedSourceName(entry.name);
  if (!id || !/^[A-Za-z0-9-]+$/.test(id) || !name) return null;
  if (!(LINKED_MEMORY_SOURCE_KINDS as readonly string[]).includes(kind)) return null;
  if (hasPath && !sourcePath) return null;
  let git: { remoteUrl: string; branch?: string } | null = null;
  if (isGit) {
    const remoteUrl = typeof entry.remoteUrl === "string" ? entry.remoteUrl.trim() : "";
    const branch = typeof entry.branch === "string" ? entry.branch.trim() : "";
    if (linkedGitRemoteProblem(remoteUrl) || linkedGitBranchProblem(entry.branch ?? undefined)) {
      return null;
    }
    git = { remoteUrl, ...(branch ? { branch } : {}) };
  }
  let mcp: {
    mcpServerId: string;
    searchTool: string;
    readTool?: string;
    preset?: (typeof LINKED_MEMORY_MCP_PRESETS)[number];
  } | null = null;
  if (kind === "mcp") {
    const { mcpServerId, searchTool, readTool } = entry;
    if (linkedMcpServerIdProblem(mcpServerId) || linkedMcpToolNameProblem(searchTool)) {
      return null;
    }
    if (readTool !== undefined && linkedMcpToolNameProblem(readTool)) return null;
    mcp = {
      mcpServerId: mcpServerId as string,
      searchTool: searchTool as string,
      ...(typeof readTool === "string" ? { readTool } : {}),
      ...((LINKED_MEMORY_MCP_PRESETS as readonly unknown[]).includes(entry.preset)
        ? { preset: entry.preset as (typeof LINKED_MEMORY_MCP_PRESETS)[number] }
        : {}),
    };
  }
  let hosted: { namespace: string } | { baseUrl: string; agentId: string } | null = null;
  if (kind === "supermemory") {
    if (supermemoryNamespaceProblem(entry.namespace)) return null;
    hosted = { namespace: (entry.namespace as string).trim() };
  }
  if (kind === "letta") {
    if (lettaBaseUrlProblem(entry.baseUrl) || lettaAgentIdProblem(entry.agentId)) return null;
    hosted = {
      baseUrl: normalizeLettaBaseUrl(entry.baseUrl as string),
      agentId: (entry.agentId as string).trim(),
    };
  }
  const workspaceIds = Array.isArray(entry.workspaceIds)
    ? entry.workspaceIds
        .filter(
          (wid): wid is string => typeof wid === "string" && wid.length > 0 && wid.length <= 128,
        )
        .slice(0, 200)
    : [];
  return {
    id,
    name,
    kind,
    path: sourcePath,
    ...git,
    ...mcp,
    ...hosted,
    ...(isRemote && entry.allowInChannels === true ? { allowInChannels: true } : {}),
    enabled: entry.enabled !== false,
    ...(workspaceIds.length > 0 ? { workspaceIds } : {}),
    ...(kind === "markdown_file" && entry.pinInPrompt === true ? { pinInPrompt: true } : {}),
    createdAt:
      typeof entry.createdAt === "number" && Number.isFinite(entry.createdAt) ? entry.createdAt : 0,
  };
}

/** What makes two sources the same: the location, a Git remote and branch, or a service. */
function locationKey(source: LinkedMemorySourceSetting): string {
  if (source.kind === "git") return `git:${source.remoteUrl ?? ""}#${source.branch ?? ""}`;
  // One Notion source per profile: it searches the whole connected workspace.
  if (source.kind === "notion") return "notion:";
  if (source.kind === "mcp") return `mcp:${source.mcpServerId ?? ""}#${source.searchTool ?? ""}`;
  if (source.kind === "supermemory") return `supermemory:${source.namespace ?? ""}`;
  if (source.kind === "letta") return `letta:${source.baseUrl ?? ""}#${source.agentId ?? ""}`;
  return `path:${source.path}`;
}

/** Known fields only, duplicates (id or location) dropped, at most the maximum count. */
export function normalizeLinkedMemorySettings(value: unknown): LinkedMemorySettings {
  const list =
    value && typeof value === "object" && Array.isArray((value as LinkedMemorySettings).sources)
      ? (value as LinkedMemorySettings).sources
      : [];
  const sources: LinkedMemorySourceSetting[] = [];
  const ids = new Set<string>();
  const paths = new Set<string>();
  for (const raw of list) {
    const source = normalizeSource(raw);
    if (!source || ids.has(source.id) || paths.has(locationKey(source))) continue;
    ids.add(source.id);
    paths.add(locationKey(source));
    sources.push(source);
    if (sources.length >= LINKED_MEMORY_MAX_SOURCES) break;
  }
  return { sources };
}

type Listener = (settings: LinkedMemorySettings) => void;

export class LinkedMemorySettingsManager {
  private static cached: LinkedMemorySettings | null = null;
  private static listeners = new Set<Listener>();

  /** Called after every save (the registry rebuilds its sources). */
  static onSaved(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  static load(): LinkedMemorySettings {
    if (this.cached) return this.cached;
    let stored: unknown = null;
    try {
      if (SecureSettingsRepository.isInitialized()) {
        stored = SecureSettingsRepository.getInstance().load<LinkedMemorySettings>(CATEGORY);
      }
    } catch (error) {
      logger.error("Failed to load linked memory settings:", error);
    }
    this.cached = normalizeLinkedMemorySettings(stored);
    return this.cached;
  }

  static save(settings: LinkedMemorySettings): LinkedMemorySettings {
    if (!SecureSettingsRepository.isInitialized()) {
      throw new Error("SecureSettingsRepository not initialized");
    }
    const normalized = normalizeLinkedMemorySettings(settings);
    if (!SecureSettingsRepository.getInstance().save(CATEGORY, normalized)) {
      throw new Error("Could not save linked memory settings.");
    }
    this.cached = normalized;
    for (const listener of this.listeners) {
      try {
        listener(normalized);
      } catch (error) {
        logger.warn("Linked memory settings listener failed:", error);
      }
    }
    return normalized;
  }

  /** Forget the cached value (tests, profile switch). */
  static clearCache(): void {
    this.cached = null;
  }
}
