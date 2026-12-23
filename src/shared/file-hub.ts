/**
 * File Hub types shared by the desktop host and the renderer: unified file browsing across
 * local folders, task artifacts and cloud sources, and the Library's artifact pages, which
 * name the workspace and task each saved output came from.
 */

export const FILE_HUB_SOURCES = [
  "local",
  "artifacts",
  "google_drive",
  "onedrive",
  "dropbox",
  "box",
  "sharepoint",
] as const;

export type FileHubSource = (typeof FILE_HUB_SOURCES)[number];

export interface UnifiedFile {
  id: string;
  name: string;
  path: string;
  source: FileHubSource;
  mimeType: string;
  size: number;
  modifiedAt: number;
  provider?: string;
  isDirectory?: boolean;
  thumbnailUrl?: string;
  /**
   * Source-specific details. Local entries carry `workspacePath`: the workspace root they
   * were listed under, which the file viewer needs to open them.
   */
  metadata?: Record<string, unknown>;
}

export interface LibraryArtifactCursor {
  createdAt: number;
  id: string;
}

export interface LibraryArtifactRequest {
  query?: string;
  /** Omit to browse all workspaces in this desktop profile. */
  workspaceId?: string;
  cursor?: LibraryArtifactCursor;
  limit?: number;
}

export interface LibraryArtifactFile extends UnifiedFile {
  source: "artifacts";
  metadata: {
    artifactId: string;
    taskId: string;
    taskTitle: string;
    workspaceId: string;
    workspaceName: string;
    workspacePath: string;
  };
}

export interface LibraryArtifactPage {
  files: LibraryArtifactFile[];
  nextCursor: LibraryArtifactCursor | null;
}
