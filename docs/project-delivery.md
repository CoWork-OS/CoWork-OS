# Project outputs and revision review

Each step of a workspace project declares one output. In **Edit plan**, choose
**Output type**, describe the expected result in **Delivers**, and keep the
judgment calls in **Done when**. The last field gives the reviewer guidance.
It stays out of the worker prompt. Put work the agent must actually perform
in the task instructions. The project goal and earlier results provide
context, and the step's own output rule controls whether it can advance.

| Output type | What the host checks |
| --- | --- |
| Text response | A nonempty final answer from this step. An optional **Must contain** phrase must match exactly, including case. |
| File | A recorded write from this step to the exact relative path, the same SHA-256 on readback, and any required UTF-8 text. Use a distinct path for each step. |
| External receipt | A verified, current receipt with observed evidence from the named connector tool or application capability for this task. A successful tool call alone is insufficient. |

For a two-step brief, choose **File** at `reports/brief.md` and enter `# Brief`
under **Must contain**. Give the second step **File** at `reports/review.md`,
select the first step under **Needs**, and ask the reviewer to check the dates.
If a short answer is enough for the second step, choose **Text response** instead.

An interactive project task can ask for a decision when the work needs your
answer. The same unanswered question remains available after a restart. Work
that depends on an interrupted task waits for that task to resume and satisfy
its output check. A question never grants tool permission.

## Stored rules

Every saved task includes one versioned `delivery` object. These examples show
the available shapes.

```json
[
  { "version": 1, "kind": "text", "contains": "Launch date" },
  { "version": 1, "kind": "file", "path": "reports/brief.md", "contains": "# Brief" },
  { "version": 1, "kind": "external_receipt", "source": "mcp:Linear:create_issue" },
  { "version": 1, "kind": "external_receipt", "source": "application:calendar.create" }
]
```

Receipt names must match the installed tool or capability. They grant no
additional permission. A connector must provide an observed receipt. Applications
must also report a completed operation with no unmet criteria. If a later receipt
contradicts an earlier one, the earlier success cannot satisfy the check.

Old plans and historical runs stay readable. A plan with missing or unsupported
rules requires an explicit edit before starting. Saving creates a new revision
and preserves the old one. CoWork never infers an output type from prose or
repeats past work to generate evidence.

## When work advances

Every local task must first have a verified run outcome. Partial and legacy
results stay available for inspection and cannot release a dependent task. The
graph uses the same checks for a task that finishes immediately and one
recovered after restart. Before dispatch it rechecks the chain of prerequisites.
The task creation transaction also rechecks persisted outcomes and project
evidence. The graph rechecks outputs before declaring the run complete. A failed
check blocks the affected branch while independent steps can continue.

The worker and its place in the queue are saved together. After a restart,
CoWork checks that the original worker still belongs to the active project
and reviewed plan, then rechecks its prerequisites before starting it.
If an older run has a pending worker with no confirmed queue entry, review
the recorded task before starting a new run. CoWork won't submit it again.
Only the original worker's execution can satisfy its step. Follow-up
answers and receipts remain separate.

A file must be a nonempty regular file within the workspace, up to 16 MiB. The
host applies current read permission, rejects symlink components, and hashes
the same open file it reads. A registered artifact digest or a write event from
this task must match. Text files must be readable UTF-8 and JSON must parse.
Office files need an intact ZIP directory and the expected spreadsheet,
presentation or document entry. Other common archive, PDF and image formats
receive basic format checks. These checks do not assess factual accuracy or
document quality.

## Reviewing a file

Open **Deliverables → Preview**. The desktop host resolves the project, run,
task, artifact, path and original digest from storage. The renderer hashes its
own copy of the exact bytes before displaying them. Markdown links and images
are inert, and **Show source** reveals the source. Word and PowerPoint previews
show extracted text. Excel previews list saved cell values and formulas without
recalculating them. Other formats can display as text, images, PDF or a paginated
byte view.

PDF acceptance waits for the visible pages to finish drawing. For PDFs longer
than four pages, navigate one page at a time with the buttons or page slider.
Switching pages disables acceptance until the selected page appears. A failed
render requires reopening the preview. Acceptance covers the entire file.

If the file changed after delivery, review the new digest and choose **Review
current revision**. The host checks access, content and digest again when you
choose **Accept this revision**. A change between opening and acceptance requires
another preview. Restarting also requires reopening the preview.

Acceptance is a separate human decision. It does not replace the original
output or release a blocked step. Acceptance history lists the digest and time
of each accepted revision. If another run writes the same path, the earlier
review stays listed under its own run and never transfers to the new run.
No second copy of the file is stored for review.
Deleting the run or its task removes the associated review records under the
existing task retention rules.

## Focused regression tests

Use Node 24 with the repository's native SQLite dependency available. Tests use
temporary workspace files and databases. The graph fixture binds its mock
remote agent to `127.0.0.1`.

```sh
npx vitest run src/electron/projects/__tests__ \
  src/electron/agent/orchestration/__tests__ \
  src/electron/agent/__tests__/daemon-workspace-project.test.ts \
  src/electron/database/__tests__/workspace-project-sql.test.ts \
  src/electron/ipc/__tests__/workspace-project-handlers.test.ts \
  src/shared/__tests__/workspace-project.test.ts \
  src/renderer/components/calm/__tests__/ProjectPanel.test.tsx \
  src/renderer/components/calm/__tests__/project-plan-draft.test.ts \
  src/renderer/components/calm/__tests__/project-review-content.test.tsx
```

For a desktop check, run `npm run build:electron`, `npm run build:react` and
`node scripts/qa/workspace-project-restart-smoke.mjs`. The script uses a new
profile with OS keychain access disabled and a fake provider on `127.0.0.1`.
It restarts the desktop while a question is open and QA is running, checks
the dependent Markdown file, replaces the previewed file and verifies that
both acceptance records survive another restart. It also checks a missing
file and an independent text answer.
