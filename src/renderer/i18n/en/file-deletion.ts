import { defineMessages } from "../messages";

/** Settings > Security > File deletion: WorkspaceFileDeletionSettings.tsx. */
export const fileDeletion = defineMessages("file-deletion", {
  allowInWorkspace: "Allow file deletion in {workspace}",
  allowedDescription: "The agent may delete, move, and replace files in this workspace.",
  disabledDescription:
    "The agent can't delete files in this workspace, and commands that remove or replace files (rm, mv, build tools cleaning their output) are refused.",
  protectedNote:
    "{gitDir} and {policyDir} stay protected either way, and delete actions still follow the active access profile's approval policy.",
  appliesImmediately: "Changes apply to running tasks right away.",
  readOnlyHint: "Change file deletion in the desktop app on the host that runs commands.",
  selectWorkspace: "Select a saved workspace to choose whether the agent may delete its files.",
  loadFailed: "Could not load this workspace.",
  saveFailed: "Could not save file deletion.",
  workspaceUnavailable: "This workspace is no longer available.",
  savedAllowed: "File deletion allowed.",
  savedDisabled: "File deletion turned off.",
});
