# Review a patch and a customer export

Use **Review changes** in a completed session, then **Release review**. For a merged
branch, choose **Review release**. You can also follow a pending decision in Work.
This optional desktop review ties a specific patch to its checks, a source CSV,
an export and the exact customer message. You can merge code without making a
customer draft.

## Review a change

1. Start a [worktree](worktrees.md) with a test command. Check the starting
   commit, access and account. A completed agent turn and a tested commit are
   separate decisions. Open the branch and choose **Run checks**. Read the
   requested command and working folder before granting any permission.
2. Inspect the patch. Review the committed and pending changes separately.
   Confirm any new commit before preparing it. If the target advanced, integrate
   it on the task branch and repeat the check. A release needs a clean, complete
   text patch and a passing command on that revision. Formatting or file presence
   alone cannot qualify. Diffs over 256,000 characters, more than 240 hunks,
   incomplete changes and excluded content can block acceptance.
3. For an independent check, choose **Review file** or **Second opinion**.
   [Preview the exact selection](second-opinion.md) and its omissions before
   sending. Inspect any concerns and record how you resolved them. A reviewer
   cannot accept a patch on your behalf.
4. When a change needs another repository, use **Repositories** to link the
   authorized counterpart and test the pair. For a UI change, record the
   starting screen, gesture and expected result in the [Browser
   Workbench](browser-workbench.md). Check the result yourself. A screenshot
   alone cannot pass the check.
5. In **Release review**, expand **Code and tests** and mark each inspected
   change. Check the branch, commits, command and evidence, then accept the
   patch. A new review, a changed revision, a different required command or
   missing linked evidence can reopen this decision.

## Check the files

Choose two distinct files in **Customer files**. Search Library, or add the source
and export from the task checkout. Check each file name, project, task and
version. The picker offers up to 60 permitted results from the 300 most recent
matching records. Search by name to narrow the results.

The CSV check supports regular, readable UTF-8 files up to 4 MiB each. Use unique
column names and a header plus at least one data row. By default CoWork compares
`id` and `amount` and expects first-seen order. Change the columns, order setting
and currency label as needed. The first occurrence of each ID in the source sets
the expected amount. Every ID must appear exactly once in the export. Totals are
calculated in integer minor units. Use decimal amounts with at most two decimal
places and no grouping separators or currency symbols. The currency label does
not convert amounts.

Choose **Check rows and total**. Matching totals alone cannot pass the check.
The review shows example IDs and up to 12 issues. It checks the chosen columns
and order rule. Confirm the original data, other columns and the program that
generated the file separately. Selecting a file associates it with the reviewed
commit without proving which program produced it.

After a verified local merge, committed files in the original task checkout
follow the same relative paths on the checked target branch. Their version must
still match. A retained checkout cannot hide later edits to those files on the
target. Files chosen from another project keep their own location. Changing only
an export withdraws the file check and draft approval while preserving a current
code decision. Restoring old bytes does not automatically restore approval.

## Decide what is ready

- **GitHub and delivery** lets you require local evidence, named GitHub checks,
  or both passing checks and a merged pull request. Select a PR linked to this
  session. The repository, branch names and head must match. An unmerged PR
  must also match the target commit. GitHub readings expire after five minutes.
  A merge can have pending, missing, skipped or failed checks.
- **Customer draft** shows the exact checked sentence and destination. You can add
  an introduction without digits. Check that text yourself. The local approval
  applies only to this version, evidence and recipient. Changing any of them
  requires a fresh decision.
- **Attach approved export** prepares a versioned attachment in a new draft in
  the chosen project. Before attaching, CoWork checks the current release and
  exact file bytes again. Check the destination and request before sending.
- **Save approved CSV** downloads the exact checked bytes. It refuses to save
  after a relevant edit or a withdrawn approval. A downloaded copy stays on
  your computer if the approval changes later.
- **Save record as JSON** keeps a local reference copy. Reopen the session for
  current evidence. Keep exported records private if they contain customer data.
- Deployment and delivery stay **Unknown** without matching verified connector
  receipts. A deployment needs the exact commit. Delivery also needs the output,
  message and destination. Review prior receipts before resending. The review
  does not send, deploy, publish, spend, or open a pull request.

## Ask for changes or repeat a review

Use **Limited review** to preview selected patch sections, a checked evidence
summary or an approved draft. Inspect the selection for sensitive or customer
information. The saved offline HTML has no conversation, tools or execution
access to CoWork. You decide whether and how to share it. The recipient can save
a request as a reply file. Verify their identity using your agreed channel before
confirming the request in CoWork. The file alone cannot authenticate a person.
A closed, already answered or out-of-date invitation cannot be used again.
Closing one cannot recall a copy someone already holds.

Save the requirements of an approved review to reuse its command, columns,
dependencies and check requirements. Start with a dry run to see missing steps.
Staging the requirements leaves files, recipient, message, permissions and
approval for a new decision. No job is scheduled.

## Reproduce the workflow

See the [desktop checks](live-checks.md). The continuous scenario in
`scripts/qa/release-journey.mjs` starts with a new session and demonstrates the
corrected sheet, independent review, approval, local merge, restart and
withdrawal. Both model endpoints run on `127.0.0.1` with scripted replies.
`scripts/qa/release-review-steps.mjs` exercises review packets, rechecks, reuse,
PR responses and receipts with local fixtures. `scripts/qa/release-dependencies.mjs`
covers linked repositories and visual evidence. The unit cases live in
`src/electron/release-review/__tests__/` and
`src/electron/git/__tests__/worktree-review.test.ts`.
