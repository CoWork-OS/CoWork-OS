/** The owner may ask about a file in the current Git change list, never an arbitrary path. */
export interface RepositoryPreflightRequest {
  workspaceId: string;
  path?: string;
}

export interface RepositoryPreflight {
  workspaceId: string;
  headCommit: string;
  branch?: string;
  paths: string[];
  /** One short Git status per visible path, in the same order. */
  statuses: string[];
  limited: boolean;
  path?: string;
  diff?: string;
  notice?: string;
}
