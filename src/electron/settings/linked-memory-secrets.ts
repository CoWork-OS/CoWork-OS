/**
 * API keys of hosted linked memory sources (Supermemory, Letta; docs/linked-memory-design.md
 * step 4). Kept in their own encrypted `linked-memory-secrets` row of SecureSettingsRepository,
 * keyed by source id, never in the `linked-memory` settings row, IPC responses or logs. A value
 * may be the key itself or a vault reference (`op://`, `bws://`, `bw://`), read when a search
 * runs (src/electron/security/secret-references/resolver.ts).
 */
import {
  DELETE_SECURE_SETTINGS,
  SecureSettingsRepository,
} from "../database/SecureSettingsRepository";

const CATEGORY = "linked-memory-secrets" as const;

export interface LinkedMemorySecretStore {
  /** The stored key or vault reference, or undefined. */
  get(sourceId: string): string | undefined;
  has(sourceId: string): boolean;
  set(sourceId: string, value: string): void;
  delete(sourceId: string): void;
  /** Delete every stored key whose source id is not in `keep` (call after saving settings). */
  prune(keep: Iterable<string>): void;
}

interface SecretDocument {
  version: 1;
  sources: Record<string, string>;
}

function requireRepository(): SecureSettingsRepository {
  if (!SecureSettingsRepository.isInitialized()) {
    throw new Error("Secure settings are not ready; the API key cannot be stored or read.");
  }
  return SecureSettingsRepository.getInstance();
}

/** The production store: one encrypted settings row. */
export class SecureLinkedMemorySecretStore implements LinkedMemorySecretStore {
  constructor(private readonly repository: () => SecureSettingsRepository = requireRepository) {}

  get(sourceId: string): string | undefined {
    const result = this.repository().loadWithStatus<SecretDocument>(CATEGORY);
    if (result.status === "not_found") return undefined;
    if (result.status !== "success") {
      // The status names the failure; the value is never part of the message.
      throw new Error(`Linked memory keys are unreadable (${result.status}).`);
    }
    const sources = result.data?.sources;
    if (!sources || !Object.hasOwn(sources, sourceId)) return undefined;
    const value = sources[sourceId];
    return typeof value === "string" && value ? value : undefined;
  }

  has(sourceId: string): boolean {
    try {
      return this.get(sourceId) !== undefined;
    } catch {
      return false;
    }
  }

  set(sourceId: string, value: string): void {
    // `update` throws on a refused write, so a key is never reported saved when it is not.
    this.repository().update<SecretDocument>(CATEGORY, (current) => ({
      version: 1,
      sources: { ...current?.sources, [sourceId]: value },
    }));
  }

  delete(sourceId: string): void {
    this.repository().update<SecretDocument>(CATEGORY, (current) => {
      if (!current?.sources || !Object.hasOwn(current.sources, sourceId)) return undefined;
      const { [sourceId]: _removed, ...rest } = current.sources;
      return Object.keys(rest).length > 0 ? { version: 1, sources: rest } : DELETE_SECURE_SETTINGS;
    });
  }

  prune(keep: Iterable<string>): void {
    const kept = new Set(keep);
    this.repository().update<SecretDocument>(CATEGORY, (current) => {
      if (!current?.sources) return undefined;
      const entries = Object.entries(current.sources).filter(([id]) => kept.has(id));
      if (entries.length === Object.keys(current.sources).length) return undefined;
      return entries.length > 0
        ? { version: 1, sources: Object.fromEntries(entries) }
        : DELETE_SECURE_SETTINGS;
    });
  }
}

/** An in-memory store (tests, and hosts without secure settings). */
export class MemoryLinkedMemorySecretStore implements LinkedMemorySecretStore {
  private readonly values = new Map<string, string>();
  get(sourceId: string): string | undefined {
    return this.values.get(sourceId);
  }
  has(sourceId: string): boolean {
    return this.values.has(sourceId);
  }
  set(sourceId: string, value: string): void {
    this.values.set(sourceId, value);
  }
  delete(sourceId: string): void {
    this.values.delete(sourceId);
  }
  prune(keep: Iterable<string>): void {
    const kept = new Set(keep);
    for (const id of this.values.keys()) if (!kept.has(id)) this.values.delete(id);
  }
}

let defaultStore: LinkedMemorySecretStore | null = null;

export function getLinkedMemorySecretStore(): LinkedMemorySecretStore {
  defaultStore ??= new SecureLinkedMemorySecretStore();
  return defaultStore;
}
