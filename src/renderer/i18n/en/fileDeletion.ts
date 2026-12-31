import { defineMessages } from "../messages";

/** Settings > Security > File deletion: WorkspaceFileDeletionSettings.tsx. */
export const fileDeletion = defineMessages("fileDeletion", {
  selectWorkspace: "Select a saved workspace to choose whether the agent may delete its files.",
  loadFailed: "Could not load this workspace.",

  allow: "Allow file deletion in {workspace}",
  allowedHint: "The agent may delete, move, and replace files in this workspace.",
  refusedHint:
    "The agent can't delete files in this workspace, and commands that remove or replace files (rm, mv, build tools cleaning their output) are refused.",
  protectedHint:
    "{gitFolder} and {policyFolder} stay protected either way, and delete actions still follow the active access profile's approval policy.",
  runningTasksHint: "Changes apply to running tasks right away.",
  readOnlyHint: "Change file deletion in the desktop app on the host that runs commands.",

  allowed: "File deletion allowed.",
  turnedOff: "File deletion turned off.",
  workspaceUnavailable: "This workspace is no longer available.",
  saveFailed: "Could not save file deletion.",
});
