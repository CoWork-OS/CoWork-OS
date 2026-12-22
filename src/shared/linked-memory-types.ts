/**
 * Linked memory (docs/linked-memory-design.md): notes the user already keeps elsewhere, linked
 * read-only so recall can search them next to the memory folder. Shared by main and renderer;
 * the `linkedMemory:*` IPC payloads and results.
 */

/** Kinds of linked source. Remote kinds (notion, ...) are added by later changes. */
export const LINKED_MEMORY_SOURCE_KINDS = ["markdown_file", "folder", "obsidian", "git"] as const;
export type LinkedMemorySourceKind = (typeof LINKED_MEMORY_SOURCE_KINDS)[number];
/** Kinds whose location the user picks on disk (a native picker in main). */
export const LINKED_MEMORY_PICKED_KINDS = ["markdown_file", "folder", "obsidian"] as const;
export type LinkedMemoryPickedKind = (typeof LINKED_MEMORY_PICKED_KINDS)[number];

/** Most linked sources per profile. */
export const LINKED_MEMORY_MAX_SOURCES = 10;
/** Most note files indexed per folder source; the rest is not searched. */
export const LINKED_MEMORY_MAX_FILES = 5000;
/** Longest source name. */
export const LINKED_MEMORY_NAME_MAX = 60;
/** Longest Git remote URL and branch name accepted. */
export const LINKED_MEMORY_GIT_URL_MAX = 500;
export const LINKED_MEMORY_GIT_BRANCH_MAX = 100;

/** One linked source as stored in the `linked-memory` settings row. */
export interface LinkedMemorySourceSetting {
  /** Stable id (uuid). */
  id: string;
  /** Shown on results and in settings, e.g. "Work vault". */
  name: string;
  kind: LinkedMemorySourceKind;
  /**
   * Absolute path: a file for `markdown_file`, a folder for `folder` and `obsidian`, chosen in
   * a picker in main. Empty for `git`: its checkout is CoWork's own folder, derived from the id.
   */
  path: string;
  /** `git` only: the https or ssh remote, never with credentials in it. */
  remoteUrl?: string;
  /** `git` only: the branch to follow; the remote's default branch when absent. */
  branch?: string;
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

export type LinkedMemorySourceState = "ready" | "indexing" | "cloning" | "error" | "off";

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
}

export interface LinkedMemoryListResult {
  sources: LinkedMemorySourceStatus[];
  /** Linked memory is searched only in tasks that may read the memory folder. */
  memoryFolderReady: boolean;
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
}

export type LinkedMemoryActionResult = { source: LinkedMemorySourceStatus } | { error: string };

export interface LinkedMemoryTestSearchRequest {
  id: string;
  query: string;
}

export interface LinkedMemoryTestSearchHit {
  /** Path of the note inside the source. */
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
};
