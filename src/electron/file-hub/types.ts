/**
 * File Hub types — unified file browsing across local, artifacts, and cloud.
 */

import type { Artifact } from "../../shared/types";
import type { FileHubSource, LibraryArtifactRequest, UnifiedFile } from "../../shared/file-hub";

export { FILE_HUB_SOURCES } from "../../shared/file-hub";
export type {
  FileHubSource,
  LibraryArtifactCursor,
  LibraryArtifactFile,
  LibraryArtifactPage,
  LibraryArtifactRequest,
  LibraryThumbnail,
  LibraryThumbnailRequest,
  UnifiedFile,
} from "../../shared/file-hub";

/** Resolved on the host from the caller's session memberships, never from IPC input. */
export type LibraryArtifactFilter = Omit<LibraryArtifactRequest, "limit"> & {
  visibleTaskIds?: string[];
};

export type LibraryArtifact = Artifact & {
  workspaceId: string;
  workspaceName: string;
  workspacePath: string;
  taskTitle: string;
};

export interface FileHubSearchResult {
  file: UnifiedFile;
  snippet?: string;
  score?: number;
}

export interface FileHubListOptions {
  source: FileHubSource;
  /**
   * Local source only: the workspace whose root to list. Without one (or for an unknown id)
   * the default workspace is used.
   */
  workspaceId?: string;
  /**
   * Local source only: a folder inside the workspace root to list. A path that does not
   * resolve (after following symlinks) inside the root lists nothing.
   */
  path?: string;
  query?: string;
  limit?: number;
  offset?: number;
}

export interface FileHubServiceDeps {
  getWorkspacePath: (workspaceId: string) => string;
  /**
   * The folder of exactly this workspace, or null when the id is unknown. Unlike
   * `getWorkspacePath` it never falls back to another workspace. Workspace file search
   * finds nothing without it.
   */
  findWorkspacePath?: (workspaceId: string) => string | null;
  getArtifacts: (request: LibraryArtifactFilter & { limit: number }) => Promise<LibraryArtifact[]>;
  /** Check which cloud connectors are configured */
  getConnectedSources: () => FileHubSource[];
  log?: (...args: unknown[]) => void;
}
