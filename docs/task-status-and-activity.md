# Task status and activity disclosure

CoWork projects task events into one renderer-owned model for the main timeline, right panel,
replay, and the compact status strip above the composer. The model keeps user-facing plan steps,
activity groups, individual tool activities, and outcome metrics separate so tool-call volume is
never presented as plan progress.

## Status strip

`TaskStatusStrip` shows the current step or task state plus at most two trusted metrics, on a one-line
card in the style of the notices below. Clicking it
opens a bounded, non-modal overview of the plan, latest activity, impact, outputs, verification, and
blocking state. Plan and output controls route to the existing timeline and artifact surfaces.

The local rollout flag is `task-status-strip-enabled`. It defaults to enabled and can be disabled by
setting its `localStorage` value to `false`. When renderer performance logging is enabled, drawer
open/close telemetry records categorical counters only. It never includes labels, paths, arguments,
filenames, or task content.

### What happens now

A running task says each thing in one place. The plan names the step, and the conversation ends with
what happens now, such as "Running a command" or "Thinking". `deriveTaskStatusStrip` gives both the
conversation and the strip that text as `nowLabel`, so they never disagree. The strip shows it only
while the reader is scrolled away from the end of the conversation.

A tool is named only while it runs. After it ends, fails or is refused, the model has the turn and the
line says "Thinking". The start of a plan step and the executor's own notes don't count as something
that happens. A task that waits, is paused or has ended has no `nowLabel`. While an approval card is open,
the newest step says "Waiting for approval", because what it names hasn't run yet. When no row at the end of
the conversation can carry the text, `TaskConversationFlow` adds a line for it.

Tools are named in plain words (`src/renderer/utils/timeline-tool-labels.ts`), with the file they are
about: "Reading total.js". Add a pair there for a tool whose name doesn't read as what it does.

A step that failed says so. A finished run of steps counts failed commands ("Ran 3 commands, 1
failed"); another failed step is named only when nothing else in the run worked, because agents often
try again. Exit code 1 of `grep`, `diff` or `test` is an answer, not a failure (`commandFailed` in
`step-run-fold.ts`).

### Approval cards

A plain approval card says who asks for what, so while it is open the strip, the prompt text and the
"Waiting for input" row are left out (`isPlainApprovalCard`). The header, the sidebar and the
announcement for screen readers stay.

A file change is drawn as removed and added lines (`FileChangePreview`). Its data, `changes` in
`RequestUserInputPreview`, is for display only: what is approved is the request's own details. A file
written whole is compared with the copy captured for the request. The file is named in the title or
above its lines. A change that can't be compared shows as plain text.

### Notices

Anything the app has to tell the person around a task is one kind of card, `TaskNotice` in
`src/renderer/components/TaskNotice/`: an icon in the state's color, a title, a sentence of advice,
and pill buttons with the main step filled. Question and approval cards share its shell. Notices
stand above the composer, at its width, never inside it.

Cards leave room for the conversation. A long question, a long queue and open details scroll inside
their card. A question keeps its buttons in view, and only its highlighted option shows a long
description in full.

When a task is paused, blocked, cancelled, interrupted, partly done, needs attention or has failed,
the card replaces the status strip, so the state is told once. **Details** on the card opens what
the strip's overview shows, and is left out when there is nothing more to show. A running task keeps
the one-line strip. A task that ended well keeps it only for something the conversation doesn't say,
such as a plan, a check or a next step (`saidByConversation`); the turn's files line is the result.

For a failed task the card also names the unfinished steps, and **Details** starts with the original
error message. `src/shared/error-diagnosis.ts` picks the wording. A provider's own message stays
visible on the card; the agent's internal wording, such as "mutation-required contract unmet",
appears only under **Details**.

A time limit that CoWork set itself is never blamed on the model provider. `OWN_ERROR_TEXT` in that
file lists how these errors start, so an error with a new time limit needs an entry there. When the
final check of a task ran out of time, the card offers **Check again**: one more turn that looks at
the finished files. **Retry verification**, when it is available, takes its place.

## Activity icons

`src/renderer/components/timeline/activity-icons.ts` holds the one icon set for activity rows and
their line weight. Their size is `--cw-transcript-icon-size` in `main-content.css`, just under the text
size all these rows share (`--cw-transcript-activity-size`), so an icon doesn't stand out above its
words. A row's tools pick its icon; a plan step without tools, and the row that says what happens now,
are matched on their leading verb. Only the running row's icon moves, and it stays still in replay and with reduced motion.

## Spacing and repeated rows

`getTaskFeedRowSpacing` sets the space above every feed row: 16px around cards, user messages and
between two replies, 8px between a step and a reply or images, and none between steps, which bring
their own padding. Agent rows count as steps. A message with nothing to read takes no space. The space
belongs to the row, because feeds of 18 rows or more are virtualized and place each row by its
measured height. Don't add margins between rows in CSS.

Buttons that show on hover don't reserve a row of their own: a user message has them beside the
bubble, and a reply that another reply follows has them over the space below. Only the last reply of
a turn keeps a row for them.

An answered approval leaves one line. `deriveApprovalReceipts` folds the prompt, the card, the outcome
and the call that asked, also in the verbose view; replay still shows everything. When the command's
own row comes next, the line says only "Approved". Names the executor gives its own groups, such as
"Tool batch (2)" and "Building", are never shown.

## Live plan

While a task runs, the status strip's shell also lists the plan above the strip, so the plan and the
strip read as one card. `deriveLivePlan` in
`src/renderer/utils/live-plan.ts` builds it from the agent's session checklist (`task_list_*`) when
that was written during the current turn, otherwise from the planner's steps. One-item plans are not
shown. Steps the executor writes itself (the final summary, verification repairs, sub-agent dispatch)
carry model instructions as their descriptions, so the plan shows the short labels from
`src/shared/generated-plan-steps.ts` instead.

Each row shows its state: a filled check for done, a slowly turning dashed ring for the current
step, and an empty ring for what is next. Each step takes one line; its full text is on
hover. Plans longer than five rows show a window around the
current step with "N done" and "N more" rows that expand the full list. A row jumps to its activity
group in the timeline when it has one. The list stays while the task is working, paused, blocked, or
waiting for approval or input. When the task ends, the last check lands, the list holds briefly, and
then folds away.

The current step is the plan step that runs now. Between steps, and while a verification step the
list leaves out runs, the card folds to the next step still open. A failed step keeps its mark in the
list but is never the current one, because the task goes on after it. "Step N / M" in the strip
counts the same list. Step events of tool calls (`tool_lane:` step ids) and messages that arrive
while a step runs, such as a sub-agent's report, don't change it.

While the model reasons, the timeline ends with a "Thinking" line. Its text shows when the line is
opened, and the line leaves when the reasoning ends. The line sits in the empty space under the last
row and takes no height, so the feed does not move when it comes and goes. An answer that is still being written looks like
the finished message. Neither falls back to a list of recent progress lines, because the status
strip, the live plan, and the transcript already show them.

## Trusted impact metrics

The renderer formats the additive `TaskImpactMetric` contract in
`src/renderer/utils/task-impact-metrics.ts`. It accepts persisted, attributed snapshots and a small
set of typed timeline evidence. It never parses assistant prose or arbitrary tool-result text.

Current sources are:

- citations and evidence references for collected sources;
- artifact/output events for created artifacts;
- verification events for passed checks;
- agent lifecycle events for active-agent counts;
- explicit `impactMetrics` returned by canonical presentation and spreadsheet tools;
- the task mutation ledger for changed files and attributed text-line impact.

Unsupported metrics remain absent until a producer exposes an explicit typed count. Connector tools
may add `records_updated` through the same canonical outcome contract once their success semantics
and count are reliable.

### Unknown outcomes

A write whose call timed out, lost its connection or was stopped while running may or may not have
taken effect. Its activity row reads "Outcome unknown: …" with a warning marker instead of a failure,
and it adds nothing to the impact metrics: no changed file or created artifact is counted for it.
When the task stops, the confirmation row reads "Stopped. 1 call was in flight; its result was not
verified". A task that ends with such a call unresolved finishes as "Completed - action required"
and its summary names the call. See
[Tool Attempts and Unknown Outcomes](execution-runtime-model.md#tool-attempts-and-unknown-outcomes).

## Mutation attribution

Before a core file tool mutates a path, the daemon captures its first task-local baseline under the
CoWork user-data directory. Successful file events recompute impact against those baselines and
persist coalesced `task_impact_updated` snapshots. This includes CoWork's uncommitted writes while
excluding changes that predated the task. Binary files contribute to `files_changed` but not line
totals. If any relevant baseline is incomplete, the renderer receives the file count and omits line
addition/removal metrics.

These snapshots are part of normal event persistence, replay, fork/resume, and remote transport;
remote renderers do not inspect a local Git worktree.

## Disclosure behavior

Disclosure state uses `auto`, `expanded`, and `collapsed` intents scoped by task and by group or
activity ID. The current auto group opens; completed auto groups close. Explicit user intent wins,
so a collapsed running group stays collapsed as new events arrive. The cache is bounded across task
switches.

Large groups retain all lightweight summaries in a measured, virtualized viewport. Auto-follow runs
only while the viewport is near the bottom; otherwise a new-activity control reports pending rows.
Replay disables live auto-follow and transition motion.

## Accessibility and motion

Expandable headers are semantic buttons with `aria-expanded` and `aria-controls`. Escape closes the
status drawer and restores focus; collapsing a group or activity restores focus before removing a
focused child. Live-region announcements are throttled and limited to plan-step, blocking, and
completion transitions. Touch targets expand to at least 44 pixels for coarse pointers.

Disclosure and latest-label motion use the Web Animations API and transform/opacity/clip effects.
Reduced-motion mode and replay apply state changes immediately. Forced-colors styles preserve
boundaries and selected state without relying on color alone.

## Validation

Focused coverage lives in the task status projection, impact metric, disclosure, status strip,
mutation ledger, canonical tool outcome, timeline snapshot, and renderer performance tests. The
performance fixture exercises 1,000 and 10,000 activity events, large hidden payloads, repeated
disclosure changes, and bounded live transcript projection.
