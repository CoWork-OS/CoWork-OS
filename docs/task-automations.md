# Task Automations

Task automations turn an existing task into a reusable routine. The task dialog starts each run as a new task with instructions and a link back to its source.

## Where It Fits

CoWork's automation model has four related layers:

- `Workflow Intelligence` is the always-on cognitive runtime.
- main-sidebar `Automation Studio` builds versioned deterministic multi-step flows.
- `Routines` are the shared saved-automation shell and the prompt-based product for instructions, targets, triggers, outputs, policy, and observability.
- `Scheduled Tasks`, `Webhooks`, and `Event Triggers` are lower-level execution engines used directly by advanced users and as compiled backends for routines.

Task automations create task-sourced `Routines`. A routine can then compile to the lower-level engine that matches its trigger:

- schedule triggers compile into `Scheduled Tasks`
- API triggers compile into `Webhooks`
- event triggers compile into `Event Triggers`

This keeps the task menu on the prompt-based Routine path while still using the durable cron, hook, and event infrastructure underneath. Use [Automation Studio](automation-studio.md) when the automation needs an explicit structured action graph, variables, branches, dry-run scope review, or step-level approvals.

## Task Overflow Menu

In task view, the task title includes a three-dot overflow menu. The menu exposes actions that are supported by the current task surface:

- `Pin task` / `Unpin task`
- `Rename task`
- `Archive task`
- `Copy working directory`
- `Copy task ID`
- `Copy deeplink`
- `Copy as Markdown`
- `Fork session`
- `Create routine...`
- `View outputs` when task outputs are available

`Copy deeplink` copies `cowork://tasks/<taskId>`. The app handles that URL by reopening the matching task, so copied links can be pasted into another task, a note, or an external place that can launch the CoWork URL scheme.

## Add Automation Flow

Choose **Create routine...** from the task menu to open the routine dialog.

Defaults come from the selected task:

- `name`: current task title
- `prompt`: current task prompt
- `workspaceId`: current task workspace
- trigger: `Manual`
- `description`: `Created from task <taskId>` plus the task deeplink
- saved instructions: the edited automation prompt plus a source reference containing the original task title, task ID, and deeplink

The modal includes:

- a large prompt editor prefilled from the task
- a footer `Run in` selector
- an editable automation name control
- a trigger selector with a next-run preview
- `Cancel` and `Create routine`
- a `Use template` view with built-in template prompts

**Create routine** becomes available when the name, prompt and workspace are set and the selected trigger is ready. If saving fails, the dialog keeps your edits and shows the reason.

After creation, **View** opens the Automation Library focused on that Routine by its saved ID. The Library shows the prompt Routine once alongside its configured triggers; its compiled schedule, hook, or event record is presented as an owner detail rather than a duplicate automation.

## Target Modes

`Continue thread` is available for routines configured with a thread target. Scheduled, API, and event-triggered runs can append a follow-up message to the source task.

`New task` creates a standalone run for each automation execution. Use this when the recurring work should not mutate or lengthen the original conversation.

Worktree execution is not compatible with `Continue thread`. The UI prevents that combination, and lower-level worktree automation payloads force `New task` so a worktree run never silently targets an existing thread without the right execution context.

## Run Modes

`Chat` is the default run mode. It creates the safest unattended automation. Modern automations
select an access profile:

- `accessProfileId: ask_for_approval` (or another explicitly selected profile)
- `allowUserInput: false`

`Local` runs in the current workspace. Its command-tool, sandbox, network, and filesystem behavior
is governed by the selected access profile. New jobs must not use a separate shell flag. Jobs
created before access profiles were introduced may still contain a legacy `shellAccess` field; the
runtime reads that field only for compatibility and does not expose it as a new-task setting. A
missing or invalid named profile fails closed and leaves the run needing user action rather than
silently switching to a broader default.

Routine-level approval or retry settings can reduce interruption for actions already permitted by
the profile, but they cannot widen its filesystem, network, command-tool, or export boundary. See
[Access Profiles](access-profiles.md) for inheritance and unattended-run behavior.

In-scope reads, writes, and sandboxed local commands need no approval request. An unattended run
that needs additional authority must have a valid existing grant or an eligible automatic review;
otherwise the operation is denied without an interactive wait. Choosing `approval: never` does
not grant additional filesystem or network access.

`Worktree` is shown only for tasks with a worktree path. It is disabled for same-thread automations because a thread follow-up must run against the original task context, while a worktree automation needs an isolated run target.

## Schedule Presets

The modal supports these presets:

| Preset      | Scheduler payload                       |
| ----------- | --------------------------------------- |
| `Every 30m` | `{ kind: "every", everyMs: 1800000 }`   |
| `Hourly`    | `{ kind: "every", everyMs: 3600000 }`   |
| `Daily`     | `{ kind: "cron", expr: "0 9 * * *" }`   |
| `Weekdays`  | `{ kind: "cron", expr: "0 9 * * 1-5" }` |
| `Weekly`    | `{ kind: "cron", expr: "0 9 * * 1" }`   |
| `Custom`    | user-entered cron expression            |

Before saving, **Next run** shows the calendar date, time, UTC offset and timezone calculated by the scheduler. Calendar schedules keep that timezone across daylight-saving changes. Interval schedules keep the same starting point while you edit the routine. **Manual** runs on demand.

The preview identifies the desktop app or daemon that was checked and when it was observed. If the scheduler is unavailable, you can retry in the dialog. After downtime, the scheduler may run one overdue occurrence. For a custom schedule, enter a five-field cron expression such as `0 9 * * 1-5` for weekdays at 09:00.

A repeating schedule can also have an end date (**Ends on** in the editor): no run starts after the end of that day, and the job then shows no next run. Leave it empty (**Never**) to repeat without end. The scheduler payload carries it as `endAtMs`.

**Model** sets what each run of a scheduled task uses, for example a small model for a daily check. Choose a provider, a model and, where the model offers it, an effort. With **Default model**, a run uses the model of the agent it is assigned to. Without one it uses the **Automated Tasks Model**, if you set it under **Settings > AI & Models > Profile-Based Routing**, and otherwise the same models as other tasks: the one selected in CoWork OS when it starts, or the strong and cheap models of profile-based routing. If the provider of a chosen model isn't connected when a run is due, the run doesn't start and the task asks for your attention; it never moves to another model or account by itself. You can also ask in a session: "run this every morning on Haiku". A schedule that continues a conversation keeps that conversation's model.

**Notify me** sets when a finished run shows a notification: **After every run** (the default), **Only when a run needs attention** (it failed, finished only partly, was cancelled or is waiting on you; a plain success or a skipped run stays quiet), or **Never**. Delivery to a channel is set separately.

## Templates

`Use template` opens a compact template grid. Selecting a template returns to the create modal and fills:

- automation name
- prompt
- schedule preset

Built-in templates cover common recurring examples:

- daily summary
- scan recent changes
- CI failure summary
- weekly update
- inbox check-in
- regression watch

Templates are deliberately small and local to the task automation modal. They are starting points for routine instructions, not separate managed agents.

## Compiled Payloads

Saving calls `window.electronAPI.createRoutine` with a task-sourced routine payload.

For schedule triggers, the routine service creates a cron job. Same-thread schedules use:

```ts
{
  runMode: "thread_follow_up",
  targetTaskId,
  threadAutomation: {
    source: "routine",
    routineId,
    taskId: targetTaskId,
  },
}
```

New-task schedules use the normal `runMode: "new_task"` cron path.

For API triggers, the routine service creates a webhook mapping with `action: "task_message"` when the target is `Continue thread`. The handler sends the request body as a follow-up to the target task and only includes the task ID in the response when the mapping explicitly asks for it.

For event triggers, the routine service creates an event trigger whose action carries the same run target. A `thread_follow_up` event trigger must include `targetTaskId`; invalid configurations fail instead of falling back to a new task.

Automation-specific agent settings are applied as transient run overrides. They do not overwrite the saved agent configuration on the target task.

## Monitoring Results

`Settings > Automations > Routines` is the primary place to inspect task-sourced automations because it owns the saved instruction, trigger, target, policy, and recent routine run state.

When a task automation compiles to a scheduled task, `Settings > Automations > Scheduled Tasks` also shows the lower-level cron job. The panel summarizes:

- total scheduled tasks and active tasks
- aggregate **run success**: fully successful (`ok`) runs among classified attempts. Partial,
  needs-attention, failed, timed-out and cancelled runs are attempts that did not fully succeed;
  skipped runs and older runs recorded before outcome classification are excluded and listed
  separately, so the rate is shown as `-` when no classified attempt exists. It is a measure of
  run completion, not of whether the result was accepted or used
- the next scheduler wake-up and any currently running job
- jobs needing attention because their latest run failed, timed out, or needs user action
- whether a job creates a new task or continues an existing thread

Expanding a scheduled task shows:

- the latest run status in plain language
- total run count, run success among classified attempts (with partial, needs-attention,
  failed, cancelled and unclassified counts beside it), and latest duration
- delivery state for channel-backed scheduled outputs
- latest error text when a run or delivery failed
- a run-folder indicator when the scheduler created a dedicated run workspace
- a direct `Open generated task` or thread link when available

The run-history ledger keeps recent runs together with status, duration, delivery outcome, and an `Open` action for each generated task or target thread. `Refresh` reloads scheduler history from the cron service, while `Clear` removes the scheduler history counters for that job without deleting task sessions.

Each run is recorded once, together with its history entry. The
counts are classified from the task's durable result (a completed task whose terminal status is
`failed` is an error; a cancelled task is `cancelled`, not a failure). Delivery state is kept
beside the execution outcome: a successful run whose channel delivery failed stays successful and
shows the delivery failure separately. A thread follow-up is classified by the thread's result
after the follow-up ran; one queued behind an active run of that thread is recorded as skipped.
A workflow run still queued or running when the scheduler stops waiting is recorded with an
unknown outcome and never counts as success. When upgrading, runs still in retained history are
classified once; earlier runs whose outcome is no longer known are shown as unclassified rather
than guessed from the old combined success counter.

## Current Limitations

- Automations are unattended by default: `allowUserInput` is false and human-input policy is effectively `none`. A prompt that requires interactive clarification should be rewritten before saving.
- Worktree execution cannot continue an existing thread. Choose `New task` for worktree-style automation.
- Remote-session task views should not create local automations from the remote shadow task.

## Keeping A File Current

Right-click a file the agent wrote in a session (on the turn's file line or a file chip in a reply) and choose **Keep current…** to have the agent update that file on a schedule.

- **Update**: every hour, every day, weekdays or every Monday, at a time you choose (except hourly).
- **Run each update**: **In this session** sends each update as a follow-up in the session, so the agent knows how the file was made; **In a new session each time** keeps the session quiet and starts each update from the file itself.
- **Anything to keep in mind**: optional notes added to every update.

Each update asks the agent to refresh the information the file is based on and rewrite it in place, keeping its format, structure and name, and to say in one line what changed. Updates run while CoWork is open, with the session's access settings.

The file's chip then shows a small refresh mark, and its menu says **Kept current…**. That opens the same dialog with the schedule and when it last updated, plus **Update now**, **Save** and **Stop updating** (which removes the routine).

It is saved as an ordinary routine named `Keep <file> current`, so it also appears with your other routines. Its context bindings mark it (`source: keep_file_current`, `keepCurrentPath`, `keepCurrentEvery`, `keepCurrentTime`), and it gets a short prompt: just its instructions, without the generic routine header.

It is offered only for files inside the session's workspace, in sessions you started (not bot conversations or remote sessions) where routines can be created.

## Implementation Notes

The task automation UI is implemented in `src/renderer/components/MainContent/MainContent.tsx`.

Important helper exports:

- `TaskAutomationModal`
- `TASK_AUTOMATION_TEMPLATES`
- `buildTaskAutomationSchedule`
- `buildTaskAutomationPrompt`
- `buildTaskRoutineCreate`
- `buildTaskAutomationCronJobCreate` for low-level scheduled-task payload coverage

The focused renderer test coverage lives in `src/renderer/components/__tests__/main-content-working-state.test.ts` and verifies:

- modal defaults from a selected task
- default `Every 30m` schedule payload
- default same-thread target
- template defaults
- `Local` run mode preserving the selected access-profile command-tool boundary
- worktree target protection

When changing this flow, run:

```bash
npx vitest run src/renderer/components/__tests__/main-content-working-state.test.ts
npm run build:react
```
