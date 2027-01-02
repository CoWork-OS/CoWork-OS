import fs from "fs";

class ProjectFolderError extends Error {}

export function isProjectFolderError(error: unknown): boolean {
  return error instanceof ProjectFolderError;
}

/**
 * Stop with a plain message when a project's folder was moved, renamed or deleted, or its drive is
 * not connected. Tools would otherwise fail one by one, or write into a new, empty folder.
 */
export function assertProjectFolderExists(folder: string | undefined): void {
  if (!folder) return;
  let found: fs.Stats;
  try {
    found = fs.statSync(folder);
  } catch (error) {
    // Only what is certainly gone: a folder that can't be read has its own message.
    const { code } = error as NodeJS.ErrnoException;
    if (code !== "ENOENT" && code !== "ENOTDIR") return;
    throw new ProjectFolderError(
      `This session's folder isn't there any more: ${folder}. If you moved or renamed it, put it back, or start a new session in the new place. If it is on an external drive, connect the drive. Then try again.`,
    );
  }
  if (!found.isDirectory()) {
    throw new ProjectFolderError(
      `This session's folder is now a file: ${folder}. Put the folder back and try again.`,
    );
  }
}
