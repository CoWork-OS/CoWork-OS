/**
 * Linked memory IPC (linkedMemory:*, docs/linked-memory-design.md §4): list, add, update,
 * remove, refresh, test search and open a linked source. The renderer never sends a path: a
 * new source's file or folder is chosen in a native picker in main and checked with
 * `linkedSourcePathProblem` before it is saved. The one string it sends is a Git remote URL
 * (and branch), checked with zod and then `linkedGitRemoteProblem` (https or ssh only, no
 * credentials, no local paths or `file://` / `ext::`). Payloads are validated with zod.
 *
 * Remote sources (step 3): Notion links the existing Notion integration and stores nothing
 * else; an MCP source names a configured server and two of its tools, checked against the
 * server's live tool list (`mcpLinkedAccessProblem`: connected, not blocked or off, tool not
 * turned off or set to ask first, not write-like, has a text or id argument). The server list
 * for the add form carries ids, names and tool names and descriptions only: never a server's
 * command, URL, env, headers or auth.
 *
 * Hosted presets (step 4): Supermemory and Letta take the user's API key (or a vault reference
 * such as `op://...`). It arrives only on add or on an explicit "Replace key" update, is
 * zod-checked (bounded, no whitespace), stored encrypted in the linked memory secret store
 * under the source id, and never returned: statuses carry `hasSecret` only. Remove deletes it.
 * GBrain is an MCP source with `preset: "gbrain"`; every MCP rule above applies to it.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { ipcMain } from "electron";
import { z } from "zod";
import { IPC_CHANNELS } from "../../shared/types";
import {
  LINKED_MEMORY_GIT_BRANCH_MAX,
  LINKED_MEMORY_GIT_URL_MAX,
  LINKED_MEMORY_MAX_SOURCES,
  LINKED_MEMORY_MCP_ID_MAX,
  LINKED_MEMORY_NAME_MAX,
  LINKED_MEMORY_PICKED_KINDS,
  LINKED_MEMORY_API_KEY_MAX,
  LINKED_MEMORY_BASE_URL_MAX,
  LINKED_MEMORY_MCP_PRESETS,
  LINKED_MEMORY_MCP_PRESET_LABELS,
  LETTA_CLOUD_BASE_URL,
  type LinkedMemoryActionResult,
  type LinkedMemoryAddResult,
  type LinkedMemoryListResult,
  type LinkedMemoryMcpServersResult,
  type LinkedMemoryPickedKind,
  type LinkedMemorySettings,
  type LinkedMemorySourceSetting,
  type LinkedMemoryTestSearchResult,
  isLinkedMemoryKeyKind,
  isLinkedMemoryRemoteKind,
} from "../../shared/linked-memory-types";
import {
  lettaAgentIdProblem,
  lettaBaseUrlProblem,
  lettaNeedsKey,
  linkedApiKeyProblem,
  normalizeLettaBaseUrl,
  supermemoryNamespaceProblem,
} from "../memory/linked/linked-hosted";
import type { LinkedMemorySecretStore } from "../settings/linked-memory-secrets";
import { createLogger } from "../utils/logger";
import {
  linkedSourcePathProblem,
  type LinkedPathContext,
} from "../memory/linked/linked-memory-paths";
import type { LinkedMemoryRegistry } from "../memory/linked/LinkedMemoryRegistry";
import {
  linkedGitBranchProblem,
  linkedGitRemoteProblem,
  linkedGitRepoName,
} from "../memory/linked/linked-git";
import { redactSensitiveMarkdownContent } from "../memory/markdown-index-sql";
import {
  linkedMcpServerChoice,
  mcpLinkedAccessProblem,
  type McpLinkedServerView,
} from "../memory/linked/McpLinkedSource";
import { NOTION_NOT_CONNECTED } from "../memory/linked/NotionLinkedSource";
import { cleanLinkedRemoteError } from "../memory/linked/linked-remote";
import { normalizeLinkedSourceName } from "../settings/linked-memory-settings";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { validateInput } from "../utils/validation";

const SourceIdSchema = z.string().regex(/^[A-Za-z0-9-]{1,64}$/, { message: "Invalid source id" });
const WorkspaceIdsSchema = z.array(z.string().min(1).max(128)).max(200);

const NameSchema = z
  .string()
  .max(LINKED_MEMORY_NAME_MAX * 2)
  .optional();

/** A file, folder or vault: the location comes from the picker, so no URL or path field. */
const LinkedMemoryAddPickedSchema = z
  .object({
    kind: z.enum(LINKED_MEMORY_PICKED_KINDS),
    name: NameSchema,
    workspaceIds: WorkspaceIdsSchema.optional(),
  })
  .strict();

/** A Git repository: the URL is the one free string; checked again after parsing. */
const LinkedMemoryAddGitSchema = z
  .object({
    kind: z.literal("git"),
    remoteUrl: z.string().trim().min(1).max(LINKED_MEMORY_GIT_URL_MAX),
    branch: z.string().trim().max(LINKED_MEMORY_GIT_BRANCH_MAX).optional(),
    name: NameSchema,
    workspaceIds: WorkspaceIdsSchema.optional(),
  })
  .strict();

/** Notion: the existing integration's connection is used; nothing else is sent or stored. */
const LinkedMemoryAddNotionSchema = z
  .object({
    kind: z.literal("notion"),
    name: NameSchema,
    workspaceIds: WorkspaceIdsSchema.optional(),
  })
  .strict();

const McpNameSchema = z.string().trim().min(1).max(LINKED_MEMORY_MCP_ID_MAX);

/**
 * An API key or vault reference: bounded, no whitespace (a reference must parse). The value
 * never appears in a validation message.
 */
export const LinkedMemoryApiKeySchema = z
  .string()
  .min(1)
  .max(LINKED_MEMORY_API_KEY_MAX)
  .refine((value) => linkedApiKeyProblem(value) === null, {
    message: "Enter a valid API key or vault reference",
  });

/** Supermemory: the key and the namespace to search. */
const LinkedMemoryAddSupermemorySchema = z
  .object({
    kind: z.literal("supermemory"),
    apiKey: LinkedMemoryApiKeySchema,
    namespace: z.string().trim().min(1).max(100),
    name: NameSchema,
    workspaceIds: WorkspaceIdsSchema.optional(),
  })
  .strict();

/** Letta: the server (Letta Cloud by default), the agent and the key. */
const LinkedMemoryAddLettaSchema = z
  .object({
    kind: z.literal("letta"),
    apiKey: LinkedMemoryApiKeySchema.optional(),
    baseUrl: z.string().trim().min(1).max(LINKED_MEMORY_BASE_URL_MAX).optional(),
    agentId: z.string().trim().min(1).max(64),
    name: NameSchema,
    workspaceIds: WorkspaceIdsSchema.optional(),
  })
  .strict();

/** An MCP server: its id and the names of the tools to call; checked against its tool list. */
const LinkedMemoryAddMcpSchema = z
  .object({
    kind: z.literal("mcp"),
    mcpServerId: McpNameSchema,
    searchTool: McpNameSchema,
    readTool: McpNameSchema.optional(),
    preset: z.enum(LINKED_MEMORY_MCP_PRESETS).optional(),
    name: NameSchema,
    workspaceIds: WorkspaceIdsSchema.optional(),
  })
  .strict();

export const LinkedMemoryAddRequestSchema = z.discriminatedUnion("kind", [
  LinkedMemoryAddPickedSchema,
  LinkedMemoryAddGitSchema,
  LinkedMemoryAddNotionSchema,
  LinkedMemoryAddSupermemorySchema,
  LinkedMemoryAddLettaSchema,
  LinkedMemoryAddMcpSchema,
]);

export const LinkedMemoryUpdateRequestSchema = z
  .object({
    id: SourceIdSchema,
    name: z
      .string()
      .max(LINKED_MEMORY_NAME_MAX * 2)
      .optional(),
    enabled: z.boolean().optional(),
    workspaceIds: WorkspaceIdsSchema.optional(),
    pinInPrompt: z.boolean().optional(),
    allowInChannels: z.boolean().optional(),
    /** "Replace key" for Supermemory and Letta sources. */
    apiKey: LinkedMemoryApiKeySchema.optional(),
  })
  .strict();

export const LinkedMemoryIdRequestSchema = z.object({ id: SourceIdSchema }).strict();

export const LinkedMemoryTestSearchRequestSchema = z
  .object({ id: SourceIdSchema, query: z.string().trim().min(1).max(300) })
  .strict();

const NoArgsSchema = z.undefined();

export interface LinkedMemoryIpcDeps {
  registry: () => Pick<LinkedMemoryRegistry, "getSettings" | "source" | "status" | "statuses">;
  loadSettings: () => LinkedMemorySettings;
  saveSettings: (settings: LinkedMemorySettings) => LinkedMemorySettings;
  /** Native picker in main: a file for `markdown_file`, a folder otherwise; null when cancelled. */
  pickPath: (kind: LinkedMemoryPickedKind) => Promise<string | null>;
  /**
   * Delete CoWork's checkout of a Git source (`removeLinkedGitCheckout` under the profile's
   * linked-memory folder). Called after the source is stopped.
   */
  removeGitCheckout?: (sourceId: string) => Promise<void>;
  /** `shell.openPath`: resolves to an error message, or "" on success. */
  openPath: (target: string) => Promise<string>;
  /** `shell.showItemInFolder`, for a linked file. */
  revealPath?: (target: string) => void;
  pathContext?: () => LinkedPathContext;
  /** Whether the memory folder is on and ready (linked memory is searched only then). */
  memoryFolderReady: () => boolean;
  /** Whether the Notion integration is on and has a key (never the key itself). */
  notionConnected?: () => boolean;
  /** Configured MCP servers with their state and tools (`mcpLinkedServerViews`). */
  mcpServers?: () => McpLinkedServerView[];
  /** Encrypted store of hosted sources' API keys (`getLinkedMemorySecretStore`). */
  secrets?: () => LinkedMemorySecretStore;
  checkRateLimit?: (channel: string) => void;
  now?: () => number;
}

type Handler = (raw: unknown) => Promise<unknown>;

const logger = createLogger("LinkedMemoryIpc");

/** Keys travel only over https: a Letta server on plain http (loopback) must run without one. */
const LETTA_HTTPS_FOR_KEY =
  "Use https to send an API key. A Letta server on this computer over http must run without one.";

/** Delete a key whose source was not saved; a failure is logged, and the next save prunes it. */
function dropKey(secrets: LinkedMemorySecretStore, id: string): void {
  try {
    secrets.delete(id);
  } catch (error) {
    logger.warn("Deleting an unused linked memory key failed:", cleanLinkedRemoteError(error));
  }
}

function defaultRateLimit(channel: string): void {
  if (!rateLimiter.check(channel)) {
    const resetSec = Math.ceil(rateLimiter.getResetTime(channel) / 1000);
    throw new Error(`Rate limit exceeded. Try again in ${resetSec} seconds.`);
  }
}

async function realOrResolved(target: string): Promise<string> {
  try {
    return await fs.realpath(target);
  } catch {
    return path.resolve(target);
  }
}

function snippet(text: string, max = 220): string {
  const value = redactSensitiveMarkdownContent(text).replace(/\s+/g, " ").trim();
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
}

/** The handlers by channel, independent of Electron (tests call them directly). */
export function createLinkedMemoryIpcHandlers(deps: LinkedMemoryIpcDeps): Record<string, Handler> {
  const limit = deps.checkRateLimit ?? defaultRateLimit;
  const now = deps.now ?? Date.now;

  /**
   * Drop stored keys of sources that are no longer in the saved settings (removed, or dropped
   * by the normaliser as invalid). Runs only after a successful save, so a settings row that
   * fails to load can never wipe keys. A failure is logged and retried at the next save.
   */
  const pruneSecrets = (saved: LinkedMemorySettings): void => {
    const secrets = deps.secrets?.();
    if (!secrets) return;
    try {
      secrets.prune(
        saved.sources.filter((source) => isLinkedMemoryKeyKind(source.kind)).map((s) => s.id),
      );
    } catch (error) {
      logger.warn("Pruning linked memory keys failed:", cleanLinkedRemoteError(error));
    }
  };

  /** Save the settings, then prune keys no saved source uses. */
  const persist = (settings: LinkedMemorySettings): LinkedMemorySettings => {
    const saved = deps.saveSettings(settings);
    pruneSecrets(saved);
    return saved;
  };

  const findSetting = (id: string): LinkedMemorySourceSetting | null =>
    deps.loadSettings().sources.find((source) => source.id === id) ?? null;

  const replaceSetting = (next: LinkedMemorySourceSetting): LinkedMemorySourceSetting => {
    const settings = deps.loadSettings();
    const saved = persist({
      sources: settings.sources.map((source) => (source.id === next.id ? next : source)),
    });
    return saved.sources.find((source) => source.id === next.id) ?? next;
  };

  /** Append a new source; saving starts it. */
  const save = (source: LinkedMemorySourceSetting): LinkedMemoryAddResult => {
    if (!source.name) return { error: "Give the source a name." };
    const settings = deps.loadSettings();
    const saved = persist({ sources: [...settings.sources, source] });
    const stored = saved.sources.find((entry) => entry.id === source.id);
    if (!stored) return { error: "The source could not be saved." };
    return { source: deps.registry().status(stored) };
  };

  return {
    [IPC_CHANNELS.LINKED_MEMORY_LIST]: async (raw): Promise<LinkedMemoryListResult> => {
      limit(IPC_CHANNELS.LINKED_MEMORY_LIST);
      validateInput(NoArgsSchema, raw, "linked memory list");
      return {
        sources: deps.registry().statuses(),
        memoryFolderReady: deps.memoryFolderReady(),
        notionConnected: deps.notionConnected?.() === true,
      };
    },

    [IPC_CHANNELS.LINKED_MEMORY_MCP_SERVERS]: async (
      raw,
    ): Promise<LinkedMemoryMcpServersResult> => {
      limit(IPC_CHANNELS.LINKED_MEMORY_MCP_SERVERS);
      validateInput(NoArgsSchema, raw, "linked memory MCP servers");
      return { servers: (deps.mcpServers?.() ?? []).map(linkedMcpServerChoice) };
    },

    [IPC_CHANNELS.LINKED_MEMORY_ADD]: async (raw): Promise<LinkedMemoryAddResult> => {
      limit(IPC_CHANNELS.LINKED_MEMORY_ADD);
      const value = validateInput(LinkedMemoryAddRequestSchema, raw, "linked memory add");
      const settings = deps.loadSettings();
      if (settings.sources.length >= LINKED_MEMORY_MAX_SOURCES) {
        return { error: `You can link up to ${LINKED_MEMORY_MAX_SOURCES} sources.` };
      }
      if (value.kind === "git") {
        const remoteUrl = value.remoteUrl.trim();
        const branch = value.branch?.trim() || undefined;
        const problem = linkedGitRemoteProblem(remoteUrl) ?? linkedGitBranchProblem(branch);
        if (problem) return { error: problem };
        const existing = settings.sources.find(
          (entry) =>
            entry.kind === "git" &&
            entry.remoteUrl === remoteUrl &&
            (entry.branch ?? "") === (branch ?? ""),
        );
        if (existing) return { error: `That repository is already linked as "${existing.name}".` };
        const gitSource: LinkedMemorySourceSetting = {
          id: randomUUID(),
          name:
            normalizeLinkedSourceName(value.name) ||
            normalizeLinkedSourceName(linkedGitRepoName(remoteUrl)) ||
            "Git notes",
          kind: "git",
          path: "",
          remoteUrl,
          ...(branch ? { branch } : {}),
          enabled: true,
          ...(value.workspaceIds?.length ? { workspaceIds: value.workspaceIds } : {}),
          createdAt: now(),
        };
        // Saving starts the source, which clones in the background.
        const savedGit = persist({ sources: [...settings.sources, gitSource] });
        const storedGit = savedGit.sources.find((entry) => entry.id === gitSource.id);
        if (!storedGit) return { error: "The source could not be saved." };
        return { source: deps.registry().status(storedGit) };
      }
      if (value.kind === "notion") {
        if (deps.notionConnected?.() !== true) return { error: NOTION_NOT_CONNECTED };
        const existing = settings.sources.find((entry) => entry.kind === "notion");
        if (existing) return { error: `Notion is already linked as "${existing.name}".` };
        return save({
          id: randomUUID(),
          name: normalizeLinkedSourceName(value.name) || "Notion",
          kind: "notion",
          path: "",
          enabled: true,
          ...(value.workspaceIds?.length ? { workspaceIds: value.workspaceIds } : {}),
          createdAt: now(),
        });
      }
      if (value.kind === "supermemory" || value.kind === "letta") {
        const secrets = deps.secrets?.();
        if (!secrets) return { error: "API keys cannot be stored on this host." };
        let hosted: Partial<LinkedMemorySourceSetting>;
        let defaultName: string;
        if (value.kind === "supermemory") {
          const namespace = value.namespace.trim();
          const problem = supermemoryNamespaceProblem(namespace);
          if (problem) return { error: problem };
          const existing = settings.sources.find(
            (entry) => entry.kind === "supermemory" && entry.namespace === namespace,
          );
          if (existing) {
            return { error: `That namespace is already linked as "${existing.name}".` };
          }
          hosted = { namespace };
          defaultName = "Supermemory";
        } else {
          const rawBase = value.baseUrl?.trim() || LETTA_CLOUD_BASE_URL;
          const problem = lettaBaseUrlProblem(rawBase) ?? lettaAgentIdProblem(value.agentId);
          if (problem) return { error: problem };
          const baseUrl = normalizeLettaBaseUrl(rawBase);
          if (!value.apiKey && lettaNeedsKey(baseUrl)) return { error: "Enter the API key." };
          if (value.apiKey && !baseUrl.startsWith("https:")) return { error: LETTA_HTTPS_FOR_KEY };
          const agentId = value.agentId.trim();
          const existing = settings.sources.find(
            (entry) =>
              entry.kind === "letta" && entry.baseUrl === baseUrl && entry.agentId === agentId,
          );
          if (existing) return { error: `That agent is already linked as "${existing.name}".` };
          hosted = { baseUrl, agentId };
          defaultName = "Letta";
        }
        const id = randomUUID();
        // The key is stored before the source, so the source starts with it; a failed save
        // removes it again.
        try {
          if (value.apiKey) secrets.set(id, value.apiKey);
        } catch (error) {
          logger.warn(`Storing the ${defaultName} key failed:`, cleanLinkedRemoteError(error));
          return { error: "The API key could not be stored." };
        }
        try {
          const result = save({
            id,
            name: normalizeLinkedSourceName(value.name) || defaultName,
            kind: value.kind,
            path: "",
            ...hosted,
            enabled: true,
            ...(value.workspaceIds?.length ? { workspaceIds: value.workspaceIds } : {}),
            createdAt: now(),
          });
          if ("error" in result) dropKey(secrets, id);
          return result;
        } catch (error) {
          dropKey(secrets, id);
          throw error;
        }
      }
      if (value.kind === "mcp") {
        const server =
          (deps.mcpServers?.() ?? []).find((entry) => entry.id === value.mcpServerId) ?? null;
        const searchProblem = mcpLinkedAccessProblem(server, value.searchTool, "search");
        if (searchProblem) return { error: searchProblem.problem };
        if (value.readTool) {
          const readProblem = mcpLinkedAccessProblem(server, value.readTool, "read");
          if (readProblem) return { error: readProblem.problem };
        }
        const existing = settings.sources.find(
          (entry) =>
            entry.kind === "mcp" &&
            entry.mcpServerId === value.mcpServerId &&
            entry.searchTool === value.searchTool,
        );
        if (existing) return { error: `That tool is already linked as "${existing.name}".` };
        return save({
          id: randomUUID(),
          name:
            normalizeLinkedSourceName(value.name) ||
            (value.preset ? LINKED_MEMORY_MCP_PRESET_LABELS[value.preset] : "") ||
            normalizeLinkedSourceName(server?.name),
          kind: "mcp",
          path: "",
          mcpServerId: value.mcpServerId,
          searchTool: value.searchTool,
          ...(value.readTool ? { readTool: value.readTool } : {}),
          ...(value.preset ? { preset: value.preset } : {}),
          enabled: true,
          ...(value.workspaceIds?.length ? { workspaceIds: value.workspaceIds } : {}),
          createdAt: now(),
        });
      }
      // The location comes from the native picker in main, never from the renderer.
      const picked = await deps.pickPath(value.kind);
      if (!picked) return { cancelled: true };
      const problem = await linkedSourcePathProblem(picked, value.kind, deps.pathContext?.() ?? {});
      if (problem) return { error: problem };
      const real = await realOrResolved(picked);
      for (const existing of settings.sources) {
        if (!existing.path) continue;
        if ((await realOrResolved(existing.path)) === real) {
          return { error: `That location is already linked as "${existing.name}".` };
        }
      }
      const name =
        normalizeLinkedSourceName(value.name) ||
        normalizeLinkedSourceName(path.basename(real).replace(/\.(md|markdown|txt)$/i, "")) ||
        "Linked notes";
      const source: LinkedMemorySourceSetting = {
        id: randomUUID(),
        name,
        kind: value.kind,
        path: path.resolve(picked),
        enabled: true,
        ...(value.workspaceIds?.length ? { workspaceIds: value.workspaceIds } : {}),
        createdAt: now(),
      };
      const saved = persist({ sources: [...settings.sources, source] });
      const stored = saved.sources.find((entry) => entry.id === source.id);
      if (!stored) return { error: "The source could not be saved." };
      return { source: deps.registry().status(stored) };
    },

    [IPC_CHANNELS.LINKED_MEMORY_UPDATE]: async (raw): Promise<LinkedMemoryActionResult> => {
      limit(IPC_CHANNELS.LINKED_MEMORY_UPDATE);
      const value = validateInput(LinkedMemoryUpdateRequestSchema, raw, "linked memory update");
      const current = findSetting(value.id);
      if (!current) return { error: "That source is no longer linked." };
      // Everything is checked before a replacement key is stored.
      const name = value.name === undefined ? current.name : normalizeLinkedSourceName(value.name);
      if (!name) return { error: "Give the source a name." };
      const secrets = value.apiKey !== undefined ? deps.secrets?.() : undefined;
      if (value.apiKey !== undefined) {
        if (!isLinkedMemoryKeyKind(current.kind)) {
          return { error: "This source does not use an API key." };
        }
        if (current.kind === "letta" && !(current.baseUrl ?? "").startsWith("https:")) {
          return { error: LETTA_HTTPS_FOR_KEY };
        }
        if (!secrets) return { error: "API keys cannot be stored on this host." };
      }
      const workspaceIds = value.workspaceIds ?? current.workspaceIds ?? [];
      const pinInPrompt =
        current.kind === "markdown_file" && (value.pinInPrompt ?? current.pinInPrompt === true);
      const allowInChannels =
        isLinkedMemoryRemoteKind(current.kind) &&
        (value.allowInChannels ?? current.allowInChannels === true);
      const {
        workspaceIds: _oldIds,
        pinInPrompt: _oldPin,
        allowInChannels: _oldChannels,
        ...rest
      } = current;
      const next: LinkedMemorySourceSetting = {
        ...rest,
        name,
        enabled: value.enabled ?? current.enabled,
        ...(workspaceIds.length > 0 ? { workspaceIds } : {}),
        ...(pinInPrompt ? { pinInPrompt: true } : {}),
        ...(allowInChannels ? { allowInChannels: true } : {}),
      };
      if (value.apiKey !== undefined && secrets) {
        try {
          secrets.set(current.id, value.apiKey);
        } catch (error) {
          logger.warn("Replacing a linked memory key failed:", cleanLinkedRemoteError(error));
          return { error: "The API key could not be stored." };
        }
      }
      const saved = replaceSetting(next);
      // Results fetched with the old key are dropped, and the last error with them.
      if (value.apiKey !== undefined) await deps.registry().source(current.id)?.refresh();
      return { source: deps.registry().status(saved) };
    },

    [IPC_CHANNELS.LINKED_MEMORY_REMOVE]: async (raw): Promise<{ success: true }> => {
      limit(IPC_CHANNELS.LINKED_MEMORY_REMOVE);
      const value = validateInput(LinkedMemoryIdRequestSchema, raw, "linked memory remove");
      const settings = deps.loadSettings();
      const setting = settings.sources.find((source) => source.id === value.id);
      if (setting) {
        const running = deps.registry().source(value.id);
        // Only the link is removed; the user's files are never touched. Saving prunes the
        // source's stored key (a failed prune is retried at the next save). The service's
        // data is untouched.
        persist({ sources: settings.sources.filter((source) => source.id !== value.id) });
        if (setting.kind === "git") {
          // CoWork's own clone is deleted once its source has stopped (a clone or pull in
          // flight finishes first). The remote repository is untouched.
          await running?.dispose();
          await deps.removeGitCheckout?.(value.id);
        }
      }
      return { success: true };
    },

    [IPC_CHANNELS.LINKED_MEMORY_REFRESH]: async (raw): Promise<LinkedMemoryActionResult> => {
      limit(IPC_CHANNELS.LINKED_MEMORY_REFRESH);
      const value = validateInput(LinkedMemoryIdRequestSchema, raw, "linked memory refresh");
      const setting = findSetting(value.id);
      if (!setting) return { error: "That source is no longer linked." };
      const source = deps.registry().source(value.id);
      if (source) await source.refresh();
      return { source: deps.registry().status(setting) };
    },

    [IPC_CHANNELS.LINKED_MEMORY_TEST_SEARCH]: async (
      raw,
    ): Promise<LinkedMemoryTestSearchResult> => {
      limit(IPC_CHANNELS.LINKED_MEMORY_TEST_SEARCH);
      const value = validateInput(LinkedMemoryTestSearchRequestSchema, raw, "linked memory search");
      const source = deps.registry().source(value.id);
      if (!source) return { error: "Turn the source on to search it." };
      try {
        const hits = await source.search(value.query, 5);
        return {
          hits: hits.map((hit) => ({
            file: hit.file,
            title: hit.section.title,
            snippet: snippet(hit.section.text),
          })),
        };
      } catch (error) {
        // Remote errors may echo the query or a token: redacted and capped.
        return {
          error: isLinkedMemoryRemoteKind(source.kind)
            ? cleanLinkedRemoteError(error)
            : error instanceof Error
              ? error.message
              : String(error),
        };
      }
    },

    [IPC_CHANNELS.LINKED_MEMORY_OPEN]: async (raw): Promise<{ success: true }> => {
      limit(IPC_CHANNELS.LINKED_MEMORY_OPEN);
      const value = validateInput(LinkedMemoryIdRequestSchema, raw, "linked memory open");
      const setting = findSetting(value.id);
      if (!setting) throw new Error("That source is no longer linked.");
      if (setting.kind === "git") {
        throw new Error(
          "A Git repository is searched from CoWork OS's own copy; open it on its host.",
        );
      }
      if (isLinkedMemoryRemoteKind(setting.kind)) {
        throw new Error("A remote source has nothing to open here.");
      }
      // Checked again: the location may have been swapped (for a link or an app) since it was
      // linked, and opening a folder must never launch something.
      const problem = await linkedSourcePathProblem(
        setting.path,
        setting.kind,
        deps.pathContext?.() ?? {},
      );
      if (problem) throw new Error(problem);
      if (setting.kind !== "markdown_file" && /\.app$/i.test(setting.path)) {
        throw new Error("That folder is an app and is not opened.");
      }
      // The stored location is opened in Finder (a file is revealed, never run).
      if (setting.kind === "markdown_file" && deps.revealPath) {
        deps.revealPath(setting.path);
        return { success: true };
      }
      const target = setting.kind === "markdown_file" ? path.dirname(setting.path) : setting.path;
      const error = await deps.openPath(target);
      if (error) throw new Error(error);
      return { success: true };
    },
  };
}

export function setupLinkedMemoryHandlers(deps: LinkedMemoryIpcDeps): void {
  rateLimiter.configure(IPC_CHANNELS.LINKED_MEMORY_LIST, RATE_LIMIT_CONFIGS.standard);
  // Add opens a picker; remove and open change settings or open Finder: one button each.
  rateLimiter.configure(IPC_CHANNELS.LINKED_MEMORY_ADD, RATE_LIMIT_CONFIGS.limited);
  // Switches and renames save settings; a few clicks in a row are normal.
  rateLimiter.configure(IPC_CHANNELS.LINKED_MEMORY_UPDATE, { maxRequests: 30, windowMs: 60_000 });
  rateLimiter.configure(IPC_CHANNELS.LINKED_MEMORY_REMOVE, RATE_LIMIT_CONFIGS.limited);
  rateLimiter.configure(IPC_CHANNELS.LINKED_MEMORY_OPEN, RATE_LIMIT_CONFIGS.limited);
  // Refresh rescans a whole folder.
  rateLimiter.configure(IPC_CHANNELS.LINKED_MEMORY_REFRESH, RATE_LIMIT_CONFIGS.limited);
  rateLimiter.configure(IPC_CHANNELS.LINKED_MEMORY_TEST_SEARCH, RATE_LIMIT_CONFIGS.standard);
  rateLimiter.configure(IPC_CHANNELS.LINKED_MEMORY_MCP_SERVERS, RATE_LIMIT_CONFIGS.standard);
  const handlers = createLinkedMemoryIpcHandlers(deps);
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, (_event, raw) => handler(raw));
  }
}
