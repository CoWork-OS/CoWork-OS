import { createContext, useCallback, useContext } from "react";
import type { FileViewerResult } from "../../electron/preload";
import { recallPicture } from "./shown-pictures";

/**
 * Whether the folder previews are given is the open session's own.
 * - `pending`: the session is on screen, but the app still holds the last session's folder.
 * - `missing`: the session's folder can't be opened, so the app keeps another one.
 */
export type SessionFolderState = "ready" | "pending" | "missing";

/** The previews of a session read it directly: rows already drawn are not drawn again for it. */
export const SessionFolderContext = createContext<SessionFolderState>("ready");

export function getSessionFolderState(options: {
  /** The folder of the open session, or nothing when no local session is open. */
  sessionWorkspaceId: string | undefined;
  currentWorkspaceId: string | undefined;
  missingWorkspaceId: string | null;
}): SessionFolderState {
  const { sessionWorkspaceId, currentWorkspaceId, missingWorkspaceId } = options;
  if (!sessionWorkspaceId || sessionWorkspaceId === currentWorkspaceId) return "ready";
  return sessionWorkspaceId === missingWorkspaceId ? "missing" : "pending";
}

type ReadPreviewFile = typeof window.electronAPI.readFileForViewer;

/**
 * Reads a file for a preview in the conversation. Saved paths are relative to the session's
 * folder, so reading one in another folder fails, or finds a different file of that name.
 * The function changes with the folder's state; an effect that lists it reads again then.
 */
export function usePreviewFileReader(): ReadPreviewFile {
  const folder = useContext(SessionFolderContext);
  return useCallback<ReadPreviewFile>(
    (filePath, workspacePath, options) => {
      // Never answered: the preview keeps loading until the effect runs again.
      if (folder === "pending") return new Promise<FileViewerResult>(() => {});
      if (folder === "missing") {
        return Promise.resolve({
          success: false,
          error: "This session's folder can't be opened.",
        });
      }
      return options
        ? window.electronAPI.readFileForViewer(filePath, workspacePath, options)
        : window.electronAPI.readFileForViewer(filePath, workspacePath);
    },
    [folder],
  );
}

const recallNothing: typeof recallPicture = () => undefined;

/** Pictures are remembered by folder and path, so another session's folder can hold a namesake. */
export function usePictureRecall(): typeof recallPicture {
  return useContext(SessionFolderContext) === "ready" ? recallPicture : recallNothing;
}
