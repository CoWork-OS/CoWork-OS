import { gitHubStartMessage, type GitHubItem, type GitHubProject } from "../../shared/github-work";
import type { ComposerDraftStore } from "../state/composer-draft-store";

/**
 * Puts the request for a pull request or issue in the project's new-session box. Nothing starts
 * until the person sends it. A message they were writing there stays, with the request below it.
 * Throws, and writes nothing, when that message can't be read.
 */
export async function draftGitHubSession(
  store: Pick<ComposerDraftStore, "readForSubmission" | "update">,
  { workspaceId, folder }: Pick<GitHubProject, "workspaceId" | "folder">,
  item: GitHubItem,
): Promise<void> {
  const owner = { scope: "local", workspaceId, taskId: null } as const;
  const draft = await store.readForSubmission(owner);
  const written = draft?.text.trim() ? draft.text.trimEnd() : "";
  const message = gitHubStartMessage(item, folder);
  store.update(owner, {
    text: written.includes(message) ? written : written ? `${written}\n\n${message}` : message,
    // Its own branch, so checking out a pull request leaves the folder as it is.
    checkout: draft?.checkout ?? { mode: "worktree" },
  });
}
