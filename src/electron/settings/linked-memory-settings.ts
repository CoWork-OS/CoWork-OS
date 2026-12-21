/**
 * Linked memory sources (docs/linked-memory-design.md), stored encrypted in the
 * `linked-memory` settings row. Paths are validated in main before they are saved
 * (src/electron/memory/linked/linked-memory-paths.ts); this module only keeps the stored
 * shape sane.
 */
import { SecureSettingsRepository } from "../database/SecureSettingsRepository";
import {
  LINKED_MEMORY_MAX_SOURCES,
  LINKED_MEMORY_NAME_MAX,
  LINKED_MEMORY_SOURCE_KINDS,
  type LinkedMemorySettings,
  type LinkedMemorySourceKind,
  type LinkedMemorySourceSetting,
} from "../../shared/linked-memory-types";
import { createLogger } from "../utils/logger";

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
  const sourcePath = typeof entry.path === "string" ? entry.path.trim().slice(0, 1024) : "";
  const name = normalizeLinkedSourceName(entry.name);
  if (!id || !/^[A-Za-z0-9-]+$/.test(id) || !sourcePath || !name) return null;
  if (!(LINKED_MEMORY_SOURCE_KINDS as readonly string[]).includes(kind)) return null;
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
    enabled: entry.enabled !== false,
    ...(workspaceIds.length > 0 ? { workspaceIds } : {}),
    ...(kind === "markdown_file" && entry.pinInPrompt === true ? { pinInPrompt: true } : {}),
    createdAt:
      typeof entry.createdAt === "number" && Number.isFinite(entry.createdAt) ? entry.createdAt : 0,
  };
}

/** Known fields only, duplicates (id or path) dropped, at most the maximum count. */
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
    if (!source || ids.has(source.id) || paths.has(source.path)) continue;
    ids.add(source.id);
    paths.add(source.path);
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
