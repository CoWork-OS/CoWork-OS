import type { WorktreeRepositoryStart } from "./types";

/** The owner may ask about a file in the current Git change list, never an arbitrary path. */
export interface RepositoryPreflightRequest {
  workspaceId: string;
  path?: string;
}

export interface RepositoryPreflight {
  workspaceId: string;
  /** Empty for a folder of several repositories, which has `repositories` instead. */
  headCommit: string;
  branch?: string;
  /** In a folder of several repositories every path starts with the repository's folder. */
  repositories?: WorktreeRepositoryStart[];
  paths: string[];
  /** One short Git status per visible path, in the same order. */
  statuses: string[];
  limited: boolean;
  path?: string;
  diff?: string;
  notice?: string;
}
