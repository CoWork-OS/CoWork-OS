import type { WorktreeRepositoryStart } from "./types";

/** The owner may ask about a file in the current Git change list, never an arbitrary path. */
export interface RepositoryPreflightRequest {
  workspaceId: string;
  path?: string;
}

/** Lines added and removed since the last commit. */
export interface ChangedLineCount {
  added: number;
  removed: number;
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
  /**
   * One per visible path, in the same order. Null for a file that is not counted: a new one, which
   * is read only once it is picked, or one that is no text. Absent when Git could not count.
   */
  lineCounts?: Array<ChangedLineCount | null>;
  limited: boolean;
  path?: string;
  diff?: string;
  notice?: string;
}
