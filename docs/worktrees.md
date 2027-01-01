# Build in a Git worktree

On **Home** or in **Build**, choose a project folder on the line under the message box, then
open the branch menu beside it. **In this folder** edits the selected folder directly. **On a
new branch** creates a separate checkout and a task branch, keeping the edits isolated from
your local work. The **from** menu can start it at the current checkout's HEAD or another
existing local branch. **Compare approaches** runs the same request on separate branches. The checkout starts from committed code; uncommitted and untracked local
files are not copied.

Worktree requires a writable, non-temporary Git workspace with at least one commit, or a folder
that [holds several repositories](#several-repositories-in-one-project-folder).
Unsupported folders and hosts show the reason in the menu. Build's explicit
choice overrides the global automatic-isolation setting, without changing it.
Required-isolation tasks still require worktrees even if their configuration also
requests Local. Worktree creation or access failures stop explicitly isolated tasks
instead of running them in the original folder.

Tasks keep their worktree path and branch in session metadata. Follow-ups and retries
reuse that checkout, preserving edits. Missing or occupied checkouts are reported for
recovery rather than deleted during task admission. Build preview and Changes use the
task's worktree path. Existing agent Git tools provide commit and merge operations,
and the worktree APIs provide cleanup;
**Settings → Git & Machines → Git → Worktrees** controls branch naming, automatic commits
on completion, and cleanup after merging.

## Several repositories in one project folder

A project folder can hold several repositories without being one itself, such as `shop/` with
`shop-web/` and `shop-api/`. **On a new branch** then starts one session in all of them: the
session's checkout has the same layout, with every repository on a branch of the same name. The
note under the message box says which repositories take part and where each one starts.

- CoWork looks for repositories up to two folders deep, never in hidden folders, installed
  packages or through links, and a session can work in up to 10. One that has no commit yet,
  isn't on a branch or that the access profile closes is left out and named with the reason.
- Files that lie directly in the project folder, such as `docker-compose.yml`, `AGENTS.md` or a
  script, are copied into the session so commands work there. Private files such as `.env`, large
  files and other folders are not. Edits to the copies are never committed or merged; the session
  keeps them until you delete them. **Changes** and the merge message name them and say where they
  are, so you can copy what you need to the project.
- Because other folders aren't there, such a session starts only when you choose it. The setting
  for new branches by default doesn't apply to these folders.
- **Work > GitHub** lists the open pull requests and issues of each repository. **Start**,
  **Review** or **Continue** writes the request with the repository's folder in it and chooses
  **New branch** for you, as for any project; nothing runs until you send it. When a repository is
  also a project of its own, the session starts there instead.
- Commits are made in each repository. If one can't be committed, the others still are, and the
  session says which one is waiting.

**Diff** has a tab for each repository that changed, and **Merge review** lists each of them as a
branch of its own. A check command runs once, in the session's folder, and answers for all
repositories together; an edit in any of them asks for a new check. **Merge** brings one repository
into its own branch. The session stays open until every repository with changes is merged, and
merged pull requests count the same way. **Remove checkout, keep branch** removes the checkouts of
all repositories, and only while none has a file that exists nowhere else.

The agent's Git tools cover every repository, or one that it names; `git_merge_to_base` needs the
name. Editing an earlier message and starting a new branch from a session continue from each
repository's own commit. **Compare approaches**, [Second opinion](second-opinion.md) on a branch,
**Repositories**, [Release review](release-review.md) and **Continue with another agent** work with
one repository at a time and say so.

The tests are `src/electron/git/__tests__/several-repositories.test.ts` and
`src/electron/ipc/__tests__/workspace-repositories.test.ts`; the live check is
`scripts/qa/several-repositories.mjs`.

## After the merge

With **Auto-Cleanup After Merge** on, CoWork removes a session's checkout and its local branch
once the branch was merged in CoWork, or once the pull request the session opened was merged on
GitHub, by anyone. It notices a merge on GitHub while the session is open, while you
[watch the pull request](getting-started.md), and otherwise with a look every six hours. The
session and its conversation stay.

Only what the merge has is removed. The checkout stays, and the pull request's menu in the
session says why, when:

- it has a commit that isn't in the pull request, or an uncommitted file;
- it was switched to another branch;
- a file that Git ignores exists only there, such as an export or an `.env` you changed.
  Installed packages, tool caches and files that are the same in the project folder don't count.
  **Remove checkout…** deletes it anyway, after you confirm;
- the session still works in it or waits for you, or a terminal, a preview, another session or a
  release review uses it. CoWork looks again later.

CoWork doesn't pull for you. **Start a new branch** in such a session continues from the merged
commit on GitHub, even when your local branch is older. Files of the session open from the
project folder again once you pulled. With the setting off, nothing is removed by itself and the
menu offers **Remove checkout…**. The live check is `scripts/qa/merged-checkout.mjs`.

## Setup for new worktrees

A fresh worktree has only tracked files, so it misses things like `.env` and installed
dependencies. **Settings → Git & Machines → Git → Worktrees → Setup for new worktrees** sets up
each workspace's new task worktrees:

- **Files to copy**: one path per line, relative to the repository (for example `.env` or
  `apps/web/.env.local`). They are copied from the main checkout when the worktree is made.
  Only regular files inside the repository, up to 1 MB each, that the worktree doesn't already
  have. Paths under `.git` or `.cowork`, and paths that lead outside the repository, are
  skipped.
- **Setup command**: one command, such as `npm install`. The agent runs it first in each new
  worktree with its usual command tool, so it goes through the same approvals and sandbox as
  any other command.

The recipe is kept in the app's settings, never read from the repository, so a cloned
repository can't set one. A follow-up that reuses a worktree doesn't run it again.

## Testing a client and API together

When both lie in one project folder, [one session](#several-repositories-in-one-project-folder) can
change them together. For repositories in different places, use the desktop app to start a separate
worktree task in each repository. The API
needs a root `package.json` with a `dev` script that accepts a loopback host and
port. The client needs a tracked root `package.json` with a `test:integration`
script. That script must read the `--api-url` argument, exercise the API, check
the response and return a nonzero exit code when it fails.

1. Open the client task’s branch review and choose **Repositories**. Select an
   authorized API task and choose **Link branch**. You can link one branch per
   additional repository.
2. Inspect **Checkout and setup** and **View diff** for each repository. Prepare
   outstanding edits in their own tasks.
3. Choose **Start API preview** or use a preview already running from the API
   checkout. Review the client script and the command with its
   `http://127.0.0.1` address, then choose **Run integration test**.
4. Review the one-time command request. The client runs through the task’s usual
   command tools, sandbox and approval rules. A link grants no access to the other
   repository’s files.

Results identify both commits. Changing either checkout, the setup recipe or a
local check can invalidate the result. Each branch still needs its own review
and merge decision. **Unlink** removes the association and leaves both checkouts
in place. The fixture `scripts/qa/related-branches.mjs` checks API requests,
approval denial, incompatible responses and restart. See [live checks](live-checks.md)
for the commands. The disposable servers bind only to `127.0.0.1`.

## Start from a session or Build

When you choose a Git repository in a new session, you can inspect existing edits,
use the local checkout, start an isolated branch or compare two approaches. Check
the folder, machine, branch and earlier edits before sending. With the prompt
focused, use **⌘⇧M** for model search and **⌘⇧O** for the checkout selector on Mac.
The draft owns its own model, provider, effort and branch choices. A previous
conversation and the app default keep their own settings.

Choose **Compare** in a new session or Build. Pick A in the prompt and B beside
**Approach B**. On either picker, **Shift + ↓** opens all sources directly.
Each approach has its own model and reasoning choices. Both receive the same
request and start from the displayed commit in separate checkouts. If the branch
moves before launch, review the new commit before trying again. Build also
supports a third variant with configured models. C repeats A.

On desktop, either picker can use your enabled [Claude Code](claude-code-runtime.md)
or an [added program](connected-agents.md) such as OpenCode. Installed programs
run outside CoWork’s sandbox and use their own accounts. Costs may be unknown.
Both branches use the same access profile. Added programs require **Full access**.
Choose it only if you trust both programs and the repository. Each turn still
requires the program’s usual permissions.

Enter a shared check for a new session or any comparison with an installed
program. Configured models use the ordinary task verifier. For an installed
program, review the candidate and select **Run checks** in Branch review.
The same applies to a single isolated branch with an installed program and
an optional check. Check the estimated budget separately for each configured
model. Actual account limits may differ.

If a choice is unavailable before launch, correct it in the draft. If A starts
and B cannot, open A from the notice. The draft stays available. Sending again
starts a new comparison and can use the first account again.

Desktop fixture [smoke-installed-comparison.mjs](../scripts/qa/smoke-installed-comparison.mjs)
exercises both entry points with disposable Claude Code and OpenCode programs
and a mixed program and loopback model. It uses no real accounts.

## Read changes beside the conversation

Open **Diff** in the session header or press **Cmd+Shift+D** on macOS and
**Ctrl+Shift+D** on Windows or Linux. **Reference** adds a filename and
version to your unsent draft. To include a range, select the lines first.
The draft receives a reference, without the source text.

An isolated checkout shows the committed patch, later edits and up to 50
earlier commits on its first-parent history. Open **History** to read an
individual commit. Return to the current patch before checking or merging.
The session monitors the visible checkout and marks an earlier pass stale
when the files change. CoWork checks again at the moment of use.

A new session started with **Local** shows current changes in the shared
project, also from **See changes** at the end of the newest turn. These include
edits by other people and tools. Each file shows the lines added and removed
since the last commit. Open a file to read its changes and use **Refresh
project changes** after an edit or a branch switch. An untracked file is read
only once you open it, so it has no count. The preview excludes private and
inaccessible paths and has no merge action.

Tick **Viewed** on a file you have read. It folds, and the count says how far you are, such as
**3 of 12 viewed**. When the file changes later, the tick goes and **Changed since** shows that it
needs another look. Ticks are kept on this computer, also after a restart, and count in Branch
review too. Pending changes you read stay ticked when exactly those lines are committed. Viewing
one commit from **History** has no ticks.

## Merge review

Open a worktree session’s branch button, or use **Inspect** in Build. Each
alternative belongs to an explicit comparison. Identical titles on separate
launches stay separate. **Compare approaches** lines up the two commits by file
and marks the lines that differ, with a separate view for pending edits. Return
to it from **Compare A and B** in the list. Pick **Review A** or **Review B** to
inspect one branch, or **Use A** or **Use B** to merge a checked approach after
confirming its commit. The other approach stays on its own branch. When edits in
the project folder block a merge, the notice names the first five files. Move
between branches with **Alt + ↑** and **Alt + ↓**.
Find text in a patch with **⌘F** on Mac or **Ctrl+F** elsewhere.

- Review **Pending** and **Committed** separately. **Prepare new candidate** lists
  the paths it will commit, including new files. Review the new commit and check
  again. Commit binary, sensitive, partial-index or oversized edits yourself when
  the panel cannot present them completely. Git-ignored files stay out.
- **Run checks** tests the current committed candidate. Grant command access only
  after reading the request. The history includes the command, time, run and
  checked commit. **Files present** and **Formatting only** describe narrower
  checks. Neither counts as a passing command in [release review](release-review.md).
- If the target advanced, **Update from** integrates the target on the task branch.
  Resolve any conflicts there and check the new version. Existing changes in the
  project folder also block a local merge.
- **Merge** asks you to confirm a short commit ID. The host checks both revisions
  again and fast-forwards only the selected local target. Publishing, sending and
  deploying remain separate. A failed, missing or historical check cannot approve a
  newer version. **Remove checkout, keep branch** requires a clean checkout and a
  separate confirmation; installed packages and caches don't stop it. It leaves the local branch available in Git.

Build pages through eight tasks at a time. Shared paths are checked first across
independent groups, including different pages. A pair of alternatives within one
comparison does not need to merge together. Expand the coverage line to check
additional batches of up to 40 pairs. Changes start a new pass. Each pass retains at
most 5,000 pair results. A dirty checkout, missing task, unsupported Git version
or exceeded limit can leave unconfirmed pairs. Review those separately.

The desktop fixtures are `scripts/qa/branch-review-steps.mjs`,
`scripts/qa/branch-coverage-steps.mjs` and `scripts/qa/smoke-draft-launch.mjs`.
See [live checks](live-checks.md) for the commands.

## Shared-change coordination

Before a task writes a file, it records a claim on the file's path relative to its checkout,
so the same file in the folder and in every worktree has one key.

- **Same folder:** while another task in the same folder is still running and has changed the
  file, a write to it is refused with a message naming that task, and the task records an
  external wait (`resource_conflict:`) that ends when a later write to the file goes ahead or
  the task ends. A task and the sub-agents it starts never block each other, and a running task
  idle for 24 hours no longer blocks.
- **Worktrees:** writes are never refused. The overlap is shown in Mission Control and in the
  merge review.

Mission Control lists each file two or more tasks are changing: in the same folder under
**Needs attention**, in worktrees as a review to do before merging. Application operations
keep their own resource locks; they are not part of these claims.

CoWork uses named task branches and the repository-local `.cowork-worktrees`
directory. The Build selector requires the desktop host API and a named starting
branch. An ordinary new worktree starts at a commit. To continue with selected
uncommitted edits, use [Continue with another agent](second-opinion.md).
