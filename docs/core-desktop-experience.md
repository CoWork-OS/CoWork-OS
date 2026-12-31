# The core desktop experience

## Goal

A person opening CoWork should be able to start a task in the right folder, pick up work that needs them, and inspect the result without losing their place. This plan covers the desktop experience from Home through a follow-up. It preserves model choice, permissions, theme and density preferences, and the distinction between a session and a project. No new model calls, content collection or background jobs are needed.

## From Home to a result

In this sample workspace, the supplier update is waiting for a decision. Select it on Home to read the question, or open **Spring collection sales** in the sidebar to check the figures.

From Home, open the message box's **…** menu, choose **Browse examples** and open the [finished spreadsheet](finished-work-examples.md). It uses the same figures. Clear **Include linen** to see how one product line changes the conclusion.

![Home with a centered message box above one paused supplier update](../.github/screenshots/work-home.png)

Open **April sales.csv** beside the answer to compare the totals. The file row keeps **March/Notes.md** and **April/Notes.md** distinct. Select **+2 more** to see the rest of the turn.

![Spring collection sales with the answer, two month-specific notes and the open CSV side by side](../.github/screenshots/turn-workbench.png)

## What we observed

The baseline is the built macOS desktop at `def8b8a41` in a disposable profile with synthetic work. At 1400 × 880, Modern put a large wordmark, a slogan and three rotating cards ahead of the input. The paused task appeared in the sidebar under two “Needs you” counters. A new project required discovering a menu inside an empty section. A completed turn showed two indistinguishable Notes.md buttons, followed by an inert “+2 more”. Opening the CSV left only about 420 pixels for it alongside the chat and task panel.

## Design choices

We considered three starting points.

- A blank composer maximizes space for a new thought. It leaves returning users hunting through history.
- A dashboard of everything in the workspace exposes more information. It competes with the current task and adds new loading states.
- **A composer followed only by what waits for the user** keeps the next action predictable. A new user gets one line of editable examples. A returning user gets outstanding decisions. The sidebar already lists live and recent work, so Home does not repeat it. We chose this approach for Modern and Calm. Terminal keeps its quick starts.

## Implementation order

1. **Start and resume.** Make the composer the first working control in the center. Use local time, the existing name preference and actual session data. Keep detailed Calm decisions, including their review and undo paths. A starter fills a draft and never submits it.
2. **Find and organize.** Make the command menu discoverable, distinguish it from filtering sessions, and make folder actions reachable from the project list. Preserve drafts and the active folder when navigating. Keep announcements accessible without giving them the same prominence as the user's work.
3. **Understand progress.** Show the pending decision and the next possible action. Keep input, access and stop controls reachable at split widths. Never offer an action when the runtime is waiting for recovery.
4. **Inspect and refine.** Give the chosen file room. Make filenames actionable by mouse and keyboard, distinguish same-name outputs, and let the user reveal every file from one turn in place. Keep review, undo, fullscreen, manual panel control and unsaved edits intact.
5. **Validate in the product.** Use the same seeded tasks for before and after comparisons. Check Modern and Calm in light and dark, first use, long names, narrow layouts, keyboard operation and reduced motion. Check Terminal and full density for regressions.

## Acceptance checks

- The initial composer, folder, permissions and send action fit the smallest window, 680 × 560. Below 900 px the sidebar is a drawer over the page, and the task panel closes when the conversation would have less than 390 px. Neither changes what the user chose for a wider window. The user can reach examples and global search without knowing a shortcut.
- A waiting task opens from Home in one action. No task is resumed, approved or submitted by opening it. Closed approvals and paused tasks never appear as successes.
- Starting from a project opens an unsent draft in that folder and leaves the prior session in its own folder. The composer is ready for typing. If the user immediately moves focus to a waiting session, Enter opens that session.
- All five files in the sample turn are reachable without leaving the conversation. The two notes can be distinguished before opening. The filename with spaces works inside the answer.
- The file preview and chat remain usable together. A user can still inspect the task panel, close the preview, and continue the conversation. A follow-up cannot silently replace an unsaved edit.
- Capture the real interface, run focused regression tests and build both desktop and browser renderers. Record which checks used a simulated provider. A static fixture does not establish real provider performance or a measured improvement for users.

## What changed

| Moment | Behavior to preserve |
| --- | --- |
| Open Home | One heading and the message box sit near the middle of the window and stay there when a draft grows or something appears below. Modern shows up to two waiting sessions before expansion. Calm keeps its decision cards. Opening a session never answers a question or resumes a run. |
| Start work | Choose **Add folder**, or use the plus beside a project. An unsent project draft belongs to that folder. Each existing conversation keeps its own draft. Selecting an example from the gallery asks before replacing text. |
| Find work | **Search CoWork** opens global search. **Filter sessions** narrows the sidebar. **What’s new** keeps announcements available below the work. |
| Reply | An ordinary pause with an explanation in the conversation puts **Stop task** next to **Paused**. Requests for access, decisions and recovery keep their specific controls. A draft can be written while the host is settling a run. |
| Open a result | Each file has a distinguishing name. **+2 more** expands the other two outputs in the example. In the 1400 × 880 Modern fixture the sheet gets about 618 pixels. The task panel returns when there is room, or when the sheet closes. Dragging or using the divider’s arrow keys sets a preferred width. Shrinking a window does not overwrite that preference. |
| Edit | A task write to the open file refreshes a clean editor. A document or sheet with unsaved edits offers **Reload file** and asks before discarding or overwriting work. A missing file in a named folder must not fall back to another folder’s file of the same name. |

## Reproduce the checks

Use the repository's Node 24 toolchain, installed dependencies and a desktop session. These commands exercise a built app with synthetic workspaces. Set `COWORK_QA_SCREENSHOTS` to an output directory to keep the screen captures.

```sh
npm run build:electron
npm run build:react
npm run build:web
COWORK_QA_EXTENDED=1 node scripts/qa/desktop-journey-smoke.mjs warm light empty
COWORK_QA_EXTENDED=1 node scripts/qa/desktop-journey-smoke.mjs warm light returning
COWORK_QA_EXTENDED=1 node scripts/qa/desktop-journey-smoke.mjs warm light edges
COWORK_QA_EXTENDED=1 node scripts/qa/desktop-journey-smoke.mjs warm dark returning
COWORK_QA_EXTENDED=1 node scripts/qa/desktop-journey-smoke.mjs calm light empty
COWORK_QA_EXTENDED=1 node scripts/qa/desktop-journey-smoke.mjs calm light returning
COWORK_QA_EXTENDED=1 node scripts/qa/desktop-journey-smoke.mjs calm dark returning
COWORK_QA_EXTENDED=1 node scripts/qa/desktop-journey-smoke.mjs warm dark returning full
COWORK_QA_EXTENDED=1 node scripts/qa/desktop-journey-smoke.mjs terminal dark returning
node scripts/qa/message-search-navigation-smoke.mjs
node scripts/qa/library-output-recovery-smoke.mjs
node scripts/qa/smoke-desktop-outcomes.cjs
```

The internal theme name `warm` selects Modern. The journey uses disposable profiles, real local files and synthetic task events. The `edges` scenario adds a second folder, a long title and a wide window. The search and Library checks exercise older messages and same-name files across a restart. The outcomes check uses a simulated provider bound to `127.0.0.1` for interruption, verification and restart behavior.

## What to learn from users

Watch a first-time user start a task in a chosen folder, then ask a returning user to find the April note, compare the spreadsheet with the answer and resume a paused conversation. Record which control they try first, time to the correct file, wrong-folder opens and any lost work. Compare the same tasks against the baseline. A loss of work or an unintended action blocks release. Measure speed and clarity with users before making a productivity claim.
