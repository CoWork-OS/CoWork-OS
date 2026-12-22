/**
 * The linked memory sources of this profile (docs/linked-memory-design.md §2.3): one
 * read-only source per enabled setting, rebuilt when the settings are saved. Built lazily on
 * first use, so the desktop app and the node daemon behave the same without a start call.
 */
import type {
  LinkedMemorySettings,
  LinkedMemorySourceSetting,
  LinkedMemorySourceStatus,
} from "../../../shared/linked-memory-types";
import { LinkedMemorySettingsManager } from "../../settings/linked-memory-settings";
import { createLogger } from "../../utils/logger";
import type { LinkedPathContext } from "./linked-memory-paths";
import { LocalNotesSource, type LinkedNotesSource } from "./LocalNotesSource";
import { GitNotesSource } from "./GitNotesSource";
import { linkedMemoryCheckoutRoot } from "./linked-git";
import type { GitRunner } from "../repo/memory-repo-git";
import { MemoryRepoService } from "../repo/MemoryRepoService";
import { McpLinkedSource, type McpLinkedBridge } from "./McpLinkedSource";
import { NotionLinkedSource, type NotionLinkedSourceOptions } from "./NotionLinkedSource";
import { defaultMcpLinkedBridge } from "./linked-mcp-bridge";
import { NotionSettingsManager } from "../../settings/notion-manager";
import { notionRequest } from "../../utils/notion-api";
import { isLinkedMemoryKeyKind } from "../../../shared/linked-memory-types";
import {
  getLinkedMemorySecretStore,
  type LinkedMemorySecretStore,
} from "../../settings/linked-memory-secrets";
import type { LinkedFetch } from "./HostedLinkedSource";
import { SupermemoryLinkedSource } from "./SupermemoryLinkedSource";
import { LettaLinkedSource } from "./LettaLinkedSource";

const logger = createLogger("LinkedMemoryRegistry");

export interface LinkedMemoryRegistryDeps {
  loadSettings: () => LinkedMemorySettings;
  onSettingsSaved?: (listener: (settings: LinkedMemorySettings) => void) => () => void;
  pathContext?: () => LinkedPathContext;
  /** Watch linked folders for changes (default true). */
  watch?: boolean;
  /** Where Git sources are cloned (default `<userData>/linked-memory`). */
  checkoutRoot?: () => string;
  /** Git runner for Git sources (default the hardened memory repo runner). */
  git?: GitRunner;
  /** Tests only: let Git sources clone a local fixture remote. */
  allowLocalRemotesForTests?: boolean;
  /** How MCP sources reach the MCP client (default the MCP client manager). */
  mcpBridge?: () => McpLinkedBridge;
  /** The Notion integration's settings and request function (default the integration's). */
  notion?: Pick<NotionLinkedSourceOptions, "loadSettings" | "request">;
  /** Where hosted sources' API keys are kept (default the encrypted secret row). */
  secrets?: () => LinkedMemorySecretStore;
  /** Turns a vault reference into a key (default the secret reference resolver). */
  resolveKey?: (value: string) => Promise<string | undefined>;
  /** fetch for hosted sources (default the global fetch). */
  fetch?: LinkedFetch;
}

function sourceKey(setting: LinkedMemorySourceSetting): string {
  return [
    setting.id,
    setting.kind,
    setting.path,
    setting.name,
    setting.remoteUrl ?? "",
    setting.branch ?? "",
    setting.mcpServerId ?? "",
    setting.searchTool ?? "",
    setting.readTool ?? "",
    setting.namespace ?? "",
    setting.baseUrl ?? "",
    setting.agentId ?? "",
    setting.allowInChannels === true ? "channels" : "",
  ].join("|");
}

export class LinkedMemoryRegistry {
  private static instance: LinkedMemoryRegistry | null = null;
  private sources = new Map<string, { key: string; source: LinkedNotesSource }>();
  private settings: LinkedMemorySettings | null = null;
  private version = 0;
  private readonly listeners = new Set<() => void>();
  private readonly unsubscribe: (() => void) | null;

  constructor(private readonly deps: LinkedMemoryRegistryDeps) {
    this.unsubscribe =
      deps.onSettingsSaved?.((settings) => {
        this.apply(settings);
      }) ?? null;
  }

  /** The process-wide registry over the stored settings. */
  static get(): LinkedMemoryRegistry {
    if (!this.instance) {
      this.instance = new LinkedMemoryRegistry({
        loadSettings: () => LinkedMemorySettingsManager.load(),
        onSettingsSaved: (listener) => LinkedMemorySettingsManager.onSaved(listener),
        pathContext: () => registryPathContext(),
      });
    }
    return this.instance;
  }

  /** Replace the process-wide registry (tests) or drop it with null. */
  static async setInstance(registry: LinkedMemoryRegistry | null): Promise<void> {
    const previous = this.instance;
    this.instance = registry;
    if (previous && previous !== registry) await previous.dispose();
  }

  /** Changes whenever the set of sources or their settings change (prompt cache key). */
  getVersion(): number {
    this.ensureApplied();
    return this.version;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The stored settings (normalized). */
  getSettings(): LinkedMemorySettings {
    this.ensureApplied();
    return this.settings as LinkedMemorySettings;
  }

  /** Enabled sources that apply to the workspace (all workspaces when none is given). */
  sourcesFor(workspaceId: string | null | undefined): LinkedNotesSource[] {
    this.ensureApplied();
    const settings = this.settings as LinkedMemorySettings;
    const out: LinkedNotesSource[] = [];
    for (const setting of settings.sources) {
      if (!setting.enabled) continue;
      const ids = setting.workspaceIds ?? [];
      if (ids.length > 0 && (!workspaceId || !ids.includes(workspaceId))) continue;
      const entry = this.sources.get(setting.id);
      if (entry) out.push(entry.source);
    }
    return out;
  }

  /** Sources marked "show in prompts" that apply to the workspace. */
  pinnedFor(workspaceId: string | null | undefined): LinkedNotesSource[] {
    const pinned = new Set(
      (this.settings?.sources ?? []).filter((s) => s.pinInPrompt).map((s) => s.id),
    );
    return this.sourcesFor(workspaceId).filter((source) => pinned.has(source.id));
  }

  /** The running source of a setting (enabled or not), or null. */
  source(id: string): LinkedNotesSource | null {
    this.ensureApplied();
    return this.sources.get(id)?.source ?? null;
  }

  status(setting: LinkedMemorySourceSetting): LinkedMemorySourceStatus {
    this.ensureApplied();
    const source = this.sources.get(setting.id)?.source;
    const snapshot = source?.snapshot() ?? {
      state: "off" as const,
      files: 0,
      sections: 0,
      truncated: false,
      lastIndexedAt: null,
    };
    return {
      ...setting,
      ...snapshot,
      ...(setting.enabled ? {} : { state: "off" as const }),
      // Whether a key is stored; the key itself is never part of a status.
      ...(isLinkedMemoryKeyKind(setting.kind) ? { hasSecret: this.hasSecret(setting.id) } : {}),
    };
  }

  statuses(): LinkedMemorySourceStatus[] {
    return this.getSettings().sources.map((setting) => this.status(setting));
  }

  async dispose(): Promise<void> {
    this.unsubscribe?.();
    const running = [...this.sources.values()];
    this.sources.clear();
    await Promise.all(running.map((entry) => entry.source.dispose()));
  }

  // ---------------------------------------------------------------------------

  private ensureApplied(): void {
    if (this.settings) return;
    try {
      this.apply(this.deps.loadSettings());
    } catch (error) {
      logger.warn("Loading linked memory settings failed:", error);
      this.apply({ sources: [] });
    }
  }

  private secretStore(): LinkedMemorySecretStore {
    return (this.deps.secrets ?? getLinkedMemorySecretStore)();
  }

  private hasSecret(id: string): boolean {
    try {
      return this.secretStore().has(id);
    } catch {
      return false;
    }
  }

  private createSource(setting: LinkedMemorySourceSetting): LinkedNotesSource {
    if (setting.kind === "supermemory" || setting.kind === "letta") {
      const hosted = {
        id: setting.id,
        name: setting.name,
        allowInChannels: setting.allowInChannels,
        // Read at call time, so "Replace key" takes effect without rebuilding the source.
        loadKey: () => this.secretStore().get(setting.id),
        resolveKey: this.deps.resolveKey,
        fetch: this.deps.fetch,
      };
      return setting.kind === "supermemory"
        ? new SupermemoryLinkedSource({ ...hosted, namespace: setting.namespace ?? "" })
        : new LettaLinkedSource({
            ...hosted,
            baseUrl: setting.baseUrl ?? "",
            agentId: setting.agentId ?? "",
          });
    }
    if (setting.kind === "notion") {
      return new NotionLinkedSource({
        id: setting.id,
        name: setting.name,
        allowInChannels: setting.allowInChannels,
        loadSettings:
          this.deps.notion?.loadSettings ?? (() => NotionSettingsManager.loadSettings()),
        request: this.deps.notion?.request ?? notionRequest,
      });
    }
    if (setting.kind === "mcp") {
      return new McpLinkedSource({
        id: setting.id,
        name: setting.name,
        serverId: setting.mcpServerId ?? "",
        searchTool: setting.searchTool ?? "",
        readTool: setting.readTool,
        allowInChannels: setting.allowInChannels,
        bridge: (this.deps.mcpBridge ?? defaultMcpLinkedBridge)(),
      });
    }
    if (setting.kind === "git") {
      return new GitNotesSource({
        id: setting.id,
        name: setting.name,
        remoteUrl: setting.remoteUrl ?? "",
        branch: setting.branch,
        checkoutRoot: (this.deps.checkoutRoot ?? linkedMemoryCheckoutRoot)(),
        git: this.deps.git,
        allowLocalRemotesForTests: this.deps.allowLocalRemotesForTests,
      });
    }
    return new LocalNotesSource({
      id: setting.id,
      name: setting.name,
      kind: setting.kind,
      path: setting.path,
      pathContext: this.deps.pathContext,
      watch: this.deps.watch,
    });
  }

  /** Keep unchanged sources (and their index), start new ones, stop removed ones. */
  private apply(settings: LinkedMemorySettings): void {
    this.settings = settings;
    const next = new Map<string, { key: string; source: LinkedNotesSource }>();
    for (const setting of settings.sources) {
      if (!setting.enabled) continue;
      const key = sourceKey(setting);
      const existing = this.sources.get(setting.id);
      if (existing && existing.key === key) {
        next.set(setting.id, existing);
        continue;
      }
      const source = this.createSource(setting);
      next.set(setting.id, { key, source });
      source.warm();
    }
    for (const [id, entry] of this.sources) {
      if (next.get(id) !== entry) void entry.source.dispose();
    }
    this.sources = next;
    this.version += 1;
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (error) {
        logger.warn("Linked memory change listener failed:", error);
      }
    }
  }
}

/** The memory folder's root, so it is never linked twice. */
function registryPathContext(): LinkedPathContext {
  return { memoryRepoRoot: MemoryRepoService.get()?.root ?? null };
}
