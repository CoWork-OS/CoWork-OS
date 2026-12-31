import { defineMessages } from "../messages";

/** Settings > Git & Machines > Git: WorktreeSettings.tsx and WorktreeSetupRecipeEditor.tsx. */
export const worktree = defineMessages("worktree", {
  title: "Git Worktree Isolation",
  intro:
    "When enabled, each task gets its own isolated git branch and working directory (worktree). Multiple agents can work on the same repository simultaneously without conflicts.",
  enable: "Enable Worktree Isolation",
  enableHint:
    "Each new task in a git repository will automatically get its own branch and worktree.",
  autoCommit: "Auto-Commit on Completion",
  autoCommitHint: "Automatically commit all changes when a task completes successfully.",
  autoCleanup: "Auto-Cleanup After Merge",
  autoCleanupHint:
    "Remove a session's worktree and local branch once its branch is merged here or its pull request is merged on GitHub. Anything that exists only there is kept.",
  branchPrefix: "Branch Prefix",
  branchPrefixHint:
    'Prefix for auto-generated branch names (e.g., "{prefix}" creates branches like "{branch}").',
  commitPrefix: "Commit Message Prefix",
  commitPrefixHint: "Prefix for auto-generated commit messages.",
  saved: "Settings saved",
  saveFailed: "Failed to save settings",

  recipe: "Setup for new worktrees",
  recipeHint:
    "For each workspace: files to copy from the main checkout into every new task worktree, such as {file}, and a command the agent runs there first, such as {command}. The command goes through the agent's usual approvals and sandbox.",
  recipeFiles: "Files to copy (one per line, relative to the repository)",
  recipeCommand: "Setup command",
});
