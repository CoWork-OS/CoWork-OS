/**
 * Production backend of MemoryHostProvider (docs/linked-memory-design.md §5): the owner-safe
 * subset of memory that other agents may read, used by the desktop app's memory endpoint and by
 * the CLI (`cowork mcp serve --memory`, `cowork memory search`), which reach it headlessly
 * through the direct runner.
 *
 * What is left out, and where:
 *  - memory items: private ones (`includePrivate: false`, which also covers what strict
 *    privacy mode saved as private), task and contact scopes, commitments (the request built
 *    by the provider), and everything when the scoped workspace has memory off;
 *  - memory folder: `swarms/`, `bots/`, the unreviewed `inbox.md`, and workspace files other
 *    than the client's own workspace (`ownerSafeRepoFile`); team repos the same, without any
 *    workspace files;
 *  - linked memory: remote sources (Notion, MCP servers, hosted services) are never asked, so
 *    another agent cannot make CoWork send queries to third parties; local ones only;
 *  - archive: only for a workspace-scoped client, the workspace's own rows that are neither
 *    private nor hidden (the briefing search), never imports from other workspaces;
 *  - conversations and knowledge: never (their backends refuse here as a second line).
 */
import type Database from "better-sqlite3";
import {
  MemoryRecallService,
  defaultMemoryRecallDeps,
  memoryRepoRecallSource,
  type MemoryRecallDeps,
} from "./MemoryRecall";
import type { MemoryRecallLane } from "./memory-engine-contracts";
import { MemoryRepoService } from "./repo/MemoryRepoService";
import {
  MEMORY_REPO_ENTRY_FILE,
  MEMORY_REPO_INBOX_FILE,
  MEMORY_REPO_WORKSPACES_DIR,
  isBotRepoPath,
  isSwarmRepoPath,
} from "./repo/memory-repo-format";
import { teamMemoryReposFor, teamMemoryRepoStatuses } from "./repo/memory-repo-team";
import { LinkedMemoryRegistry } from "./linked/LinkedMemoryRegistry";
import { MemoryService } from "./MemoryService";
import { MemoryFeaturesManager } from "../settings/memory-features-manager";
import { AwarenessService } from "../awareness/AwarenessService";
import { ActivityRepository } from "../activity/activity-repository-facades";
import { BrowserHistoryRepository, WorkspaceRepository } from "../database/repository-facades";
import { browserProfileKey } from "../../shared/browser-profile";
import { TEMP_WORKSPACE_ID } from "../../shared/types";
import type { AwarenessConfig } from "../../shared/types";
import { createLogger } from "../utils/logger";
import type {
  MemoryHostBackend,
  MemoryHostClient,
  MemoryHostSourcesView,
  MemoryHostTransport,
} from "../mcp/host/MemoryHostProvider";
import { MemoryHostProvider, OUTBOUND_LANES } from "../mcp/host/MemoryHostProvider";

const logger = createLogger("OutboundMemory");

/** The stdio client's name in the activity log. */
export const STDIO_MEMORY_CLIENT_NAME = "stdio: cowork mcp serve";
export const CLI_MEMORY_CLIENT_NAME = "cli: cowork memory search";

/**
 * Whether a memory folder file may be read by other agents. `workspaceFile` is the client's
 * own workspace file (root-relative), or null for a global-only client.
 */
export function ownerSafeRepoFile(file: string, workspaceFile: string | null): boolean {
  const normalized = String(file || "").replace(/\\/g, "/");
  if (!normalized || isSwarmRepoPath(normalized) || isBotRepoPath(normalized)) return false;
  if (normalized === MEMORY_REPO_INBOX_FILE) return false;
  if (normalized.startsWith(`${MEMORY_REPO_WORKSPACES_DIR}/`)) {
    return workspaceFile !== null && normalized === workspaceFile;
  }
  return true;
}

/** Team repos: as above, and no workspace files at all (they map to the team's workspaces). */
export function ownerSafeTeamRepoFile(file: string): boolean {
  return ownerSafeRepoFile(file, null);
}

/**
 * "Context awareness is on" for browsing history: the Awareness browser source is enabled and
 * awareness private mode is off (Settings > Memory > Proactive and Awareness details).
 */
export function contextAwarenessAllowsHistory(config: AwarenessConfig | null | undefined): boolean {
  if (!config) return false;
  return config.privateModeEnabled !== true && config.sources?.browser?.enabled === true;
}

function refuse(lane: string): never {
  throw new Error(`The ${lane} lane is not available to other agents.`);
}

export interface OwnerSafeRecallOptions {
  workspaceId: string | null;
  /** Root-relative path of the client's workspace file, resolved before each call. */
  workspaceFile: () => string | null;
  /** The scoped workspace has memory on (items and archive are skipped otherwise). */
  workspaceMemoryOn: () => boolean;
  base?: MemoryRecallDeps;
}

/** Recall lane backends restricted to the owner-safe subset (see the file comment). */
export function ownerSafeRecallDeps(options: OwnerSafeRecallOptions): MemoryRecallDeps {
  const base = options.base ?? defaultMemoryRecallDeps();
  const scope = options.workspaceId;
  const allowed = new Set<MemoryRecallLane>(OUTBOUND_LANES);
  return {
    ...base,
    searchItems: async (request) => (options.workspaceMemoryOn() ? base.searchItems(request) : []),
    // Reads by other agents are not uses: nothing is counted or reinforced.
    markItemsUsed: async () => undefined,
    recordArchiveUse: () => undefined,
    async searchArchive(workspaceId, query, limit) {
      if (!scope || workspaceId !== scope || !options.workspaceMemoryOn()) return [];
      return MemoryService.searchForBriefingAsync(scope, query, limit);
    },
    async archiveDetails(ids) {
      if (!scope || !options.workspaceMemoryOn()) return [];
      return (await base.archiveDetails(ids)).filter(
        (memory) => memory.workspaceId === scope && !memory.isPrivate,
      );
    },
    searchConversation: async () => refuse("conversations"),
    describeConversation: async () => refuse("conversations"),
    searchKnowledgeGraph: async () => refuse("knowledge"),
    getKnowledgeEntity: async () => refuse("knowledge"),
    searchMarkdown: async () => refuse("knowledge"),
    readTextFile: async () => refuse("knowledge"),
    memoryRepo() {
      const service = MemoryRepoService.get();
      if (!service?.isReady()) return null;
      return memoryRepoRecallSource(service, (file) =>
        ownerSafeRepoFile(file, options.workspaceFile()),
      );
    },
    teamMemoryRepos() {
      return teamMemoryReposFor(scope).map((repo) => ({
        name: repo.name,
        source: memoryRepoRecallSource(repo.service, ownerSafeTeamRepoFile),
      }));
    },
    linkedSources() {
      return LinkedMemoryRegistry.get()
        .sourcesFor(scope)
        .filter((source) => !source.remote);
    },
    laneEnabled: (lane) => allowed.has(lane) && (lane !== "archive" || Boolean(scope)),
  };
}

export interface OutboundMemoryBackendOptions {
  db: Database.Database;
  client: MemoryHostClient;
  /** Tests: replace the recall's lane backends. */
  recallDeps?: MemoryRecallDeps;
  /** Tests: Awareness config. */
  awarenessConfig?: () => AwarenessConfig | null;
}

/** The backend over the running services, for one client. */
export function createOutboundMemoryBackend(
  options: OutboundMemoryBackendOptions,
): MemoryHostBackend {
  const scope = options.client.workspaceId;
  let workspaceFile: string | null = null;
  let workspaceMemoryOn = !scope;
  const refreshScope = async () => {
    if (!scope) return;
    const service = MemoryRepoService.get();
    workspaceFile = service?.isReady()
      ? await service.workspaceFile(scope).catch(() => null)
      : null;
    try {
      const settings = await MemoryService.getSettings(scope);
      workspaceMemoryOn = settings.enabled !== false && settings.privacyMode !== "disabled";
    } catch {
      workspaceMemoryOn = false;
    }
  };
  const recall = new MemoryRecallService(
    ownerSafeRecallDeps({
      workspaceId: scope,
      workspaceFile: () => workspaceFile,
      workspaceMemoryOn: () => workspaceMemoryOn,
      ...(options.recallDeps ? { base: options.recallDeps } : {}),
    }),
  );
  const awareness =
    options.awarenessConfig ??
    (() => {
      try {
        return AwarenessService.getInstance().getConfig();
      } catch {
        return null;
      }
    });

  return {
    async recall(request) {
      await refreshScope();
      return recall.recall(request);
    },
    async memoryFile() {
      const service = MemoryRepoService.get();
      if (!service?.isReady()) return null;
      return service.readFile(MEMORY_REPO_ENTRY_FILE);
    },
    async workspaceFile(workspaceId) {
      if (!scope || workspaceId !== scope) return null;
      await refreshScope();
      const service = MemoryRepoService.get();
      if (!service?.isReady() || !workspaceFile) return null;
      return service.readFile(workspaceFile);
    },
    async sources(): Promise<MemoryHostSourcesView> {
      let enabled = false;
      try {
        enabled = MemoryFeaturesManager.loadSettings().memoryRepoEnabled === true;
      } catch {
        enabled = false;
      }
      const registry = LinkedMemoryRegistry.get();
      const applyingLinked = new Set(registry.sourcesFor(scope).map((source) => source.id));
      return {
        memoryFolder: { enabled, ready: MemoryRepoService.get()?.isReady() === true },
        teamRepos: teamMemoryRepoStatuses()
          .filter(
            (repo) =>
              repo.workspaceIds.length === 0 || (scope ? repo.workspaceIds.includes(scope) : false),
          )
          .map((repo) => ({ name: repo.name, ready: repo.ready })),
        linkedSources: registry
          .statuses()
          .filter((status) => applyingLinked.has(status.id))
          .map((status) => {
            const remote = Boolean(registry.source(status.id)?.remote);
            return {
              id: status.id,
              name: status.name,
              kind: status.kind,
              state: status.state,
              files: status.files,
              searchedForOtherAgents: !remote,
            };
          }),
      };
    },
    contextAwarenessOn: () => contextAwarenessAllowsHistory(awareness()),
    async searchHistory(input) {
      const entries = await new BrowserHistoryRepository(options.db).search({
        profileKey: browserProfileKey(scope),
        query: input.query,
        limit: input.since ? 100 : input.limit,
      });
      return entries
        .filter((entry) => !input.since || entry.lastVisitAt >= input.since)
        .slice(0, input.limit)
        .map((entry) => ({
          url: entry.url,
          title: entry.title,
          lastVisitAt: entry.lastVisitAt,
          visitCount: entry.visitCount,
        }));
    },
    audit(entry) {
      void writeOutboundMemoryAudit(options.db, { ...entry, workspaceId: scope });
    },
  };
}

/**
 * One activity entry per outbound call, like the feed's "Tool used" entries: the client's name,
 * the transport and the tool, never the query or what was returned (the feed is shown widely).
 * Global-only clients log to the temporary workspace when it exists; otherwise to the app log.
 */
export async function writeOutboundMemoryAudit(
  db: Database.Database,
  entry: {
    client: string;
    transport: MemoryHostTransport;
    tool: string;
    workspaceId: string | null;
  },
): Promise<void> {
  const workspaceId = entry.workspaceId ?? TEMP_WORKSPACE_ID;
  const description = `${entry.client} used ${entry.tool}`;
  try {
    const workspace = await new WorkspaceRepository(db).findById(workspaceId);
    if (!workspace) {
      logger.info(`Outbound memory: ${description}`);
      return;
    }
    await new ActivityRepository(db).create({
      workspaceId,
      actorType: "system",
      activityType: "tool_used",
      title: "Another agent read memory",
      description,
      metadata: {
        outboundMemory: true,
        client: entry.client,
        transport: entry.transport,
        tool: entry.tool,
      },
    });
  } catch (error) {
    logger.warn("Writing the outbound memory audit entry failed:", error);
  }
}

/** A provider for one client over the running services. */
export function createOutboundMemoryProvider(
  options: OutboundMemoryBackendOptions,
): MemoryHostProvider {
  return new MemoryHostProvider(options.client, createOutboundMemoryBackend(options));
}
