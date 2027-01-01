# Reading and reviewing a pull request

You can read a GitHub pull request in CoWork, comment on its lines, approve it or ask for changes, and merge it. You do this yourself: no agent is involved, and nothing reaches GitHub before you send it. Merge requests on gitlab.com work the same way, with the differences [below](#gitlab-merge-requests).

It works in the desktop app, for the repositories of your projects and for pull requests your sessions opened. It uses your own `gh` sign-in: install the GitHub CLI and run `gh auth login`.

## Open one

- In **Work > GitHub**, click a pull request's title. **Cmd+click** (**Ctrl+click** on Windows and Linux) opens it on GitHub instead. Issues always open there.
- Click the pull request's chip beside a session title, then **Review changes**.
- In the list of pull requests you watch, choose **Review changes**.

**Back to the list** brings you back to where you were. If you leave **Work** with a pull request open, it is still open when you return.

**Review in a session** is something else: it starts an agent session with the request written, which you send yourself. When a session is already on it, the button is **Open session**.

## Read it

**Discussion** has the description, the checks with the failing ones first, and all comments, reviews and conversations about lines, oldest first. Resolved conversations are folded.

**Changes** has the files. Pick one from the list, or scroll. **Side by side** shows old and new next to each other, and **Wrap lines** breaks long lines. In a large pull request the first files are open, up to about 3,000 lines, and the rest are folded. At most 300 files are read, and CoWork says so when there are more. A file GitHub shows no lines for, such as a picture, has a link to GitHub.

Tick **Viewed** on a file you have read. It folds, and the count beside the buttons says how far you are. The tick goes when a newer commit changes that file, and **Changed since** shows which ones to read again. A file without lines to show loses its tick with every newer commit. Ticks stay on this computer: GitHub doesn't get them, and doesn't pass on those you made there.

Pictures in comments are links and are not loaded, because loading one can tell its owner who looked. Characters that change the reading direction of a line are written out, such as `[U+202E]`, so code can't look different from what it is.

## Review it

1. In **Changes**, point at a line and choose **+**, or reach it with **Tab**. Write your comment and choose **Add comment**. It waits there as **Not sent yet**, and you can still change or remove it.
2. Choose **Finish your review** at the bottom, write a text if you like, and pick **Comment**, **Approve** or **Request changes**.
3. The button names what it does and for which commit, such as **Approve commit 1a2b3c4**. It sends everything at once, as one review.

On your own pull request, and on one that is closed or merged, you can only comment.

You can also **Reply** to a conversation and **Resolve** or **Reopen** it, where GitHub lets you. These go to GitHub right away.

## What you wrote is kept

Your comments, the review text and unsent replies are kept on this computer until you send or remove them, also after a restart. CoWork keeps them for the 40 pull requests you wrote on last.

- **A newer commit arrived**: nothing is sent, and your text stays. Look at the newer commit first, then send.
- **A comment has lost its line**: it is shown at the top with the reason. Move it to the review text, or remove it. It is not sent by itself.
- **GitHub didn't answer clearly**: CoWork looks whether your review arrived before it tells you to try again, so it isn't posted twice.

## Which account sends it

`gh` can hold several GitHub accounts and uses one at a time. **Sends as** beside the button names that account for a review and a reply, and **Merge…** names it in its question. If another account became active after the name was shown, nothing is sent or merged. The message names both accounts, and your text stays.

When GitHub can't find a pull request or refuses a merge, the message names the account, because another one may have the access. CoWork never switches accounts: run `gh auth switch` in a terminal, then refresh.

## Merge it

When every check has passed and nothing is in the way, **Merge…** is under the title. It asks once more, merges exactly the commit you see, and follows the repository's own rules. It refuses when a newer commit arrived, or while the session that opened the pull request is still working.

## GitLab merge requests

Install the GitLab CLI (`glab`) and run `glab auth login --hostname gitlab.com` in a terminal. CoWork then lists the open merge requests of your projects in **Work**, whose tab is named after the hosts you use. Reading, commenting, replying, resolving, approving, asking for changes, watching and merging are where they are for a pull request. **Sends as** names your GitLab account, and nothing is sent when another one became active.

What is different:

- **Only gitlab.com.** CoWork doesn't ask a self-managed GitLab server, even when `glab` is signed in to one, and shows its merge requests as plain links.
- **No issues.** The list has merge requests only.
- **Conversations without a line** are shown in **Discussion**, and can be answered and resolved like the others.
- **A review is sent in steps**, because GitLab has no single request for it. Your comments first become drafts that only you see, and are then published together. If a step fails, CoWork removes the drafts it made and says that nothing was sent, or says what did arrive. An unfinished review you began on GitLab stops it, so that your drafts there aren't published by accident.
- **Sending a review can add you as a reviewer**, which is how GitLab records it.
- **Merging follows the project**: squashing, removing the branch and the merge method are what the project and the merge request say. CoWork merges exactly the commit you see and never turns on auto-merge.
- **Checks** are the jobs of the newest pipeline. A manual job that is optional isn't counted, and one that may fail doesn't block.
- **While you watch one**, CoWork acts only on comments by people with at least the Developer role in the project.

## Implementation

| Area | File |
| --- | --- |
| Types, channels, limits, reading GitHub's answers | `src/shared/pull-request-review.ts` |
| Reading, sending, checks before sending | `src/electron/git/pull-request-review.ts` |
| GitLab: reading its answers, asking `glab`, sending a review | `src/shared/gitlab-merge-request.ts`, `src/electron/git/gitlab.ts`, `src/electron/git/gitlab-review.ts` |
| Merging, shared with watched pull requests | `src/electron/git/pull-request-watch-service.ts` |
| IPC, only for the owner in the main window | `src/electron/ipc/pull-request-review-handlers.ts` |
| What you wrote and haven't sent | `src/renderer/state/pull-request-draft-store.ts` |
| Files you ticked off | `src/renderer/state/viewed-files-store.ts` |
| The page | `src/renderer/components/PullRequestReview/` |

The window names a repository and a number, never a folder, a command or GitHub's own id of the pull request. The main process accepts only the repositories above, a conversation it has just read, and lines that are in the changes. The window also passes on the account name it showed, which is only compared with the one GitHub reports for `gh`, or GitLab for `glab`; no token is read. `glab` is always told to ask gitlab.com, so an address in a session can't send your sign-in elsewhere. Comments go to `gh` and `glab` through their input, not as arguments, and are not logged. What other people wrote is shown, never put into a message to an agent.

```bash
npx vitest run src/shared/__tests__/pull-request-review.test.ts src/electron/git/__tests__/pull-request-review.test.ts \
  src/shared/__tests__/gitlab-merge-request.test.ts src/electron/git/__tests__/gitlab.test.ts src/electron/git/__tests__/gitlab-review.test.ts \
  src/electron/ipc/__tests__/pull-request-review-handlers.test.ts src/renderer/state/__tests__/pull-request-draft-store.test.ts \
  src/renderer/state/__tests__/viewed-files-store.test.ts \
  src/renderer/components/PullRequestReview
```

`scripts/qa/pull-request-review.mjs` does it in the desktop app, with GitHub's answers made up inside the app, and `scripts/qa/gitlab-review.mjs` the same for GitLab; see [Live checks](live-checks.md).
