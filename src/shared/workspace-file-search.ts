/** Types and limits for the command menu's file search, shared by main and renderer. */

export interface WorkspaceFileHit {
  /** Absolute path, under the workspace root as the workspace knows it. */
  path: string;
  /** Path from the workspace root, with "/" separators. */
  relativePath: string;
  name: string;
}

export interface WorkspaceFileSearchResult {
  /** The workspace root searched. The file viewer needs it to open a hit. */
  root: string;
  hits: WorkspaceFileHit[];
  /** True when the walk stopped early (too many files, too deep or too slow). */
  partial: boolean;
}

export interface WorkspaceFileSearchRequest {
  workspaceId: string;
  query: string;
  limit?: number;
}

export const MAX_WORKSPACE_FILE_HITS = 50;
export const MAX_WORKSPACE_FILE_QUERY_LENGTH = 200;
