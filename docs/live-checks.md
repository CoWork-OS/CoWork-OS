# Live checks

`npm run verify` checks types, builds and tests, but it never starts the app. After a change someone can see or run, also try it for real. This page says which check to use for which change.

Except for `npm run dev`, every check here uses a throwaway profile and local stand-ins for models and services. None needs an account, and none touches your own CoWork OS data.

On a Mac, checks that start the app or an agent program keep their throwaway files in `cowork-qa-tmp`, beside your main checkout instead of in the system's temporary folder. They write and run small scripts, and Microsoft Defender can stop at those there and ask you to send one in. If your antivirus software excludes the folder that holds your projects, this folder is covered too. A new script of that kind calls `useQaTemp()` from `scripts/qa/qa-temp.mjs`.

## 1. Build what you changed

The checks run the compiled app, so an old build tests old code.

| You changed | Build |
| --- | --- |
| `src/renderer/` | `npm run build:react`, and `npm run build:web` for the browser version |
| `src/electron/` | `npm run build:electron`, plus the daemon or CLI if that is where you test |
| `src/shared/` | Everything the check runs: the renderer uses it too, so at least `npm run build:react` and `npm run build:electron` |
| `src/daemon/` | `npm run build:daemon` |
| `src/cli/` | `npm run build:cli` |
| `connectors/` | `npm run build:connectors` |

Many of the `qa:` npm scripts build first. To run several checks, build once and call the scripts directly, as below.

## 2. Run the check that covers it

Pick the rows that match your change, not the whole table. Most take under a minute. A row can match by name and still never reach your code; then use step 3 as well.

| You changed | Run | It proves |
| --- | --- | --- |
| Home, sidebar, session view, themes | `node scripts/qa/desktop-journey-smoke.mjs warm light returning` | The main screens open and work with existing data. The arguments are theme (`warm`, `calm`, `terminal`), mode (`light`, `dark`) and data (`returning`, `empty`, `edges` for long names); add `full` for the dense layout. Calm has its own sidebar, so use the theme you changed |
| Startup, `src/electron/main.ts`, `src/electron/preload.ts` | `npm run dev`, and the check above | The development app and the built app both start. `npm run dev` opens your own profile and a visible window |
| Files, documents or previews in a session | `node scripts/qa/artifact-review-smoke.mjs` | Documents, sheets, decks and pages open, can be reviewed and survive a restart |
| Session and diff | `QA_DOCK=1 QA_OWNER_EDIT=1 QA_UNIGNORED=1 node scripts/qa/drive-desktop.mjs scripts/qa/release-journey.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-diff-session` | Select lines, preserve a draft and detect a new CSV error alongside the session. Keep the owner’s earlier edit on main |
| Keyboard at 120% | `QA_DOCK=1 QA_OWNER_EDIT=1 QA_RELEASE_KEYS=1 node scripts/qa/drive-desktop.mjs scripts/qa/release-journey.mjs --sessions=1 --theme=warm --mode=dark --size=1200x840 --shots=/tmp/cowork-diff-keys` | Open the pane, reference a file and return focus by keyboard |
| Shared project edits | `QA_LAUNCH=local QA_SECOND_PROVIDER=1 node scripts/qa/drive-desktop.mjs scripts/qa/smoke-draft-launch.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-current-edits` | An ordinary Local task can preview unrelated edits and a changed checkout. The file stays intact |
| Continue after merge | `QA_FORK=1 QA_UNIGNORED=1 node scripts/qa/drive-desktop.mjs scripts/qa/release-journey.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-continue-after-merge` | Closed and switched checkouts refuse a follow-up. One new branch starts from the intended commit and reopens after restart |
| Draft model and location | `QA_SECOND_PROVIDER=1 QA_REMOVED_PROVIDER=1 node scripts/qa/drive-desktop.mjs scripts/qa/smoke-draft-launch.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-smoke-draft-launch` | A removed choice preserves the draft. Submitted tasks use the chosen route across restart |
| Work and pending decisions | `node scripts/qa/drive-desktop.mjs scripts/qa/drive-work-triage.mjs --sessions=0 --theme=calm --shots=/tmp/cowork-drive-work-triage` | Similar titles keep their own status and a keyboard action restores focus |
| Branch obligations in Work | `node scripts/qa/drive-desktop.mjs scripts/qa/drive-work-reviews.mjs --sessions=0 --theme=calm --size=1200x820 --shots=/tmp/cowork-drive-work-reviews` | Older pending reviews and more than one decision on a branch remain reachable |
| Snoozed sessions | `node scripts/qa/drive-desktop.mjs scripts/qa/snooze-session.mjs --sessions=3 --theme=calm --shots=/tmp/cowork-snooze-session` | A session leaves the sidebar list for **Snoozed**, stays there after a reload, comes back under **Needs you** with one notification, and is unmarked when opened |
| Earlier messages in the message box | `node scripts/qa/drive-desktop.mjs scripts/qa/earlier-prompts.mjs --sessions=3 --theme=calm --shots=/tmp/cowork-earlier-prompts` | The arrow keys bring back earlier prompts at Home and in a session, typed words filter them, the draft returns and an edited prompt stays |
| Conversation navigation | `node scripts/qa/drive-desktop.mjs scripts/qa/drive-conversation-steering.mjs --sessions=1 --theme=warm --size=1200x820 --shots=/tmp/cowork-drive-conversation-steering` | Selection, reply, fork, aside and queue controls at 120% zoom |
| A session in its own window (`src/electron/windows/session-windows.ts`) | `node scripts/qa/drive-desktop.mjs scripts/qa/session-window.mjs --sessions=3 --theme=calm --shots=/tmp/cowork-session-window` | The session leaves the main window with its draft, its row never opens a second copy, a message sent there arrives, Settings opens in the main window, and it comes back with what was typed last |
| Interface language (`src/renderer/i18n/`) | `node scripts/qa/drive-desktop.mjs scripts/qa/interface-language.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-interface-language` | A normal build has no language to choose, and an old saved one shows English. In a development build (`NODE_ENV=development npx vite build --mode development`) the test language shows at once, also in a session's own window, and from the first render of the next start |
| Edit a sent message (`src/electron/agent/message-rerun.ts`) | `node scripts/qa/drive-desktop.mjs scripts/qa/edit-message.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-edit-message` | Cancel changes nothing. The edited message runs in a new session with files kept or put back, a working session stops first, a branch session starts from the commit before the message, and the versions survive a restart |
| Checked commits and merges | `node scripts/qa/drive-desktop.mjs scripts/qa/branch-review-steps.mjs --sessions=0 --theme=warm --shots=/tmp/cowork-branch-review-steps` | A new edit, failed command or moving target blocks promotion. The selected clean commit merges once |
| Comparison coverage | `QA_BRANCH_COUNT=40 QA_CHECK_ALL_PAIRS=1 node scripts/qa/drive-desktop.mjs scripts/qa/branch-coverage-steps.mjs --sessions=0 --theme=calm --shots=/tmp/cowork-branch-coverage-steps` | The first and last of 40 branches conflict. All 779 independent pairs are covered |
| Patch review | `node scripts/qa/drive-desktop.mjs scripts/qa/patch-opinion-steps.mjs --sessions=0 --theme=calm --shots=/tmp/cowork-patch-opinion-steps` | A scoped request excludes other files and tools. Chosen findings return only once |
| Agents in Settings, agent registry | `node scripts/qa/drive-desktop.mjs scripts/qa/smoke-agent-registry.mjs --sessions=0 --theme=calm --shots=/tmp/cowork-agent-registry` | Installed and missing agents, a stand-in registry without Claude Code or unsafe entries, two agents added and checked, one session run with Full access |
| OpenCode in Ask for approval (`src/electron/agent/connected-agents/ask-first.ts`) | `node scripts/qa/drive-desktop.mjs scripts/qa/ask-first-agent.mjs --sessions=0 --theme=calm --shots=/tmp/cowork-ask-first` | The installed OpenCode, with a local model and settings that allow everything, shows one card for each change and does nothing after a no. Reading and its list of steps don't ask. Skips when OpenCode is not installed. Run it again for each new OpenCode version |
| Chats from other programs (`src/electron/outside-chats/`) | `node scripts/qa/drive-desktop.mjs scripts/qa/smoke-outside-chats.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-outside-chats` | Stand-ins for Claude Code and Hermes Agent. Nothing is read while a program is off, a script's run is not listed, each chat opens with its messages and sends nothing, the first message goes on with the same conversation, and a second click opens the same session |
| Provider change | `node scripts/qa/drive-desktop.mjs scripts/qa/agent-handoff-steps.mjs --sessions=0 --theme=calm --shots=/tmp/cowork-agent-handoff-steps` | The original survives a scoped continuation, duplicate submission, unavailable attachment and simulated provider limit |
| New session through local release | `node scripts/qa/drive-desktop.mjs scripts/qa/release-journey.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-release-journey` | The desktop edits and tests a real checkout using scripted local models. It verifies a file opened during the automatic commit, the open sheet, merge, restart, attachment and withdrawal |
| Watched pull requests (`src/electron/git/pull-request-watch-service.ts`) | `node scripts/qa/drive-desktop.mjs scripts/qa/pull-request-watch.mjs --sessions=2 --theme=calm --shots=/tmp/cowork-pr-watch` | With another session on screen, a failed check starts one turn, not two. The person is told when it is ready, the list survives a restart, and Merge refuses a commit that arrived later. `gh` is answered inside the app, so nothing reaches GitHub |
| Checkouts after a merge (`src/electron/git/merged-checkouts.ts`) | `node scripts/qa/drive-desktop.mjs scripts/qa/merged-checkout.mjs --sessions=0 --theme=calm --shots=/tmp/cowork-merged-checkout` | Of two sessions whose pull request was merged on GitHub, the first loses its checkout and branch and continues from the merged commit. The second has a file Git ignores, so it stays until the removal is confirmed for exactly the files shown. `gh` is answered in the app and never started |
| Open pull requests and issues (`src/electron/git/github-work.ts`) | `node scripts/qa/drive-desktop.mjs scripts/qa/github-work.mjs --sessions=2 --theme=calm --shots=/tmp/cowork-github-work` | GitHub is asked only once its tab is open. Each repository of a folder that holds several is listed. A start writes the request in the right project, names the repository there, and sends nothing, a stranger's title never reaches the model, and the list then leads to that session. `gh` is answered inside the app, so nothing reaches GitHub |
| Reading and reviewing a pull request (`src/electron/git/pull-request-review.ts`) | `node scripts/qa/drive-desktop.mjs scripts/qa/pull-request-review.mjs --sessions=2 --theme=calm --shots=/tmp/cowork-pr-review` | Comments on added and removed lines survive a restart, a newer commit stops the review and keeps them, and the review then goes out once. A reply, resolving, merging only the commit shown, **Back** to the same place in the list, a stranger's text that never reaches the model, and being signed out. `gh` is answered inside the app, so nothing reaches GitHub |
| GitLab merge requests (`src/electron/git/gitlab.ts`, `src/electron/git/gitlab-review.ts`) | `node scripts/qa/drive-desktop.mjs scripts/qa/gitlab-review.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-gitlab-review` | The Work list shows a GitLab project's merge requests. One is read, a line comment and a request for changes go out once, a refused draft leaves nothing behind, a conversation is resolved, and only the commit shown is merged. `glab` is answered inside the app and every request names gitlab.com, so nothing reaches GitLab |
| Phone screen (`src/electron/phone/phone-screens.ts`) | `node scripts/qa/drive-desktop.mjs scripts/qa/phone-screen.mjs --theme=calm --shots=/tmp/cowork-phone-screen` | Choosing a phone, its live picture, a tap and typed text arriving as the right commands, a picture in the message box with nothing sent, unplugging, starting and turning off, and no process left after hiding, reloading, closing or quitting. The phones and tools are stand-ins inside the app; simulators are covered on macOS only. With `COWORK_QA_PHONE` it uses and measures a real phone |
| Usage limits (`src/electron/agent/usage-limit-service.ts`) | `node scripts/qa/drive-desktop.mjs scripts/qa/usage-limit.mjs --sessions=2 --theme=calm --shots=/tmp/cowork-usage-limit` | A scripted model refuses with a plan limit. The wait survives a crash, nothing is sent before the reset, one message continues the session after it, and without a stated reset the person picks the time |
| Customer files, offline review and CI | `node scripts/qa/drive-desktop.mjs scripts/qa/release-review-steps.mjs --sessions=0 --theme=calm --shots=/tmp/cowork-release-review-steps` | Changed files or stale PR evidence withdraw approval. Offline review, history and reuse survive a restart |
| Linked release checks | `QA_RELEASE_KEYS=1 node scripts/qa/drive-desktop.mjs scripts/qa/release-dependencies.mjs --sessions=0 --theme=calm --size=1200x800 --shots=/tmp/cowork-release-dependencies` | Two repositories and a recorded visual check stay linked across merge and restart. Missing evidence reopens review |
| Task checkouts, terminal and editor | `node scripts/qa/drive-desktop.mjs scripts/qa/terminal-checkout.mjs --sessions=0 --theme=calm --shots=/tmp/cowork-terminal` | Real shells, file previews and the captured editor handoff use the selected checkout. Missing worktrees and changed branches stop the action. |
| Claude Code and Codex outside CoWork (`src/electron/agent-usage/`) | `node scripts/qa/drive-desktop.mjs scripts/qa/agent-usage.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-agent-usage` | Nothing is read before **Show usage**. Made-up records are added up once each, a session CoWork started is kept apart, a project counts its own folder, new records are added, and no text or folder reaches the window |
| Opening in a code editor (`src/electron/code-editors/`) | `node scripts/qa/drive-desktop.mjs scripts/qa/open-in-editor.mjs --sessions=0 --theme=calm --shots=/tmp/cowork-open-in-editor` | A session opens its own checkout, a link and a diff open their file at the line, and the choice in Settings is kept. The app is told which editors exist, and a start is recorded, not made |
| Selected code changes between two hosts | `node scripts/qa/drive-desktop.mjs scripts/qa/drive-checkout-handoff.mjs --sessions=0 --size=1200x820 --shots=/tmp/cowork-checkout-handoff` | Build Electron, React and CLI first. Two isolated profiles verify a stale source, wrong branch, local conflict, matching receipt, repeat rejection, retained original and fresh verification. Listeners bind to `127.0.0.1`. |
| Local preview and visual checks | `node scripts/qa/drive-desktop.mjs scripts/qa/visual-checks.mjs --sessions=0 --theme=calm --shots=/tmp/cowork-visual` | A real gesture changes the captured page. Branch mix-ups, unverified sources, restart and stale results have distinct outcomes. The saved JPEGs show the native tab that window screenshots omit. |
| Several repositories in one folder (`src/electron/git/repository-checkouts.ts`) | `node scripts/qa/drive-desktop.mjs scripts/qa/several-repositories.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-several-repositories` | One session works on a branch in two repositories while the folder stays as it was. One check answers for both, the owner's own edit holds back only its repository, and the session closes with the last merge. A new branch then starts at the merged work in both |
| Client and API in separate repositories | `node scripts/qa/drive-desktop.mjs scripts/qa/related-branches.mjs --sessions=0 --theme=calm --shots=/tmp/cowork-related` | A denied request makes no API call. A one-time approval permits the client test. An incompatible response fails. Restart and edits to either checkout exercise evidence retention and invalidation. |
| Library | `node scripts/qa/library-output-recovery-smoke.mjs` | Outputs can be found, attached and recovered |
| Search, command menu | `node scripts/qa/message-search-navigation-smoke.mjs` | A search result opens the right message in a long session |
| Routines, scheduling (`src/electron/routines/`, `src/electron/cron/`) | `node scripts/qa/routine-schedule-preview-smoke.mjs` | The next run shown is the one that is saved |
| Connector choice per session (`src/electron/mcp/`) | `node scripts/qa/task-connectors-smoke.mjs` | A connector that is off cannot be used, also after a restart |
| Interactive screens from connectors (`src/electron/connector-screens/`) | `node scripts/qa/drive-desktop.mjs scripts/qa/connector-screens-steps.mjs --sessions=0 --theme=calm --shots=/tmp/cowork-connector-screens` | A made-up server shows a page. Its private tools never reach the model, a declined change never reaches the server, every way out of the sandbox is blocked, the page keeps its state over a restart, and with screens off the tool answers in text |
| Projects, teams, agent mentions | `node scripts/qa/workspace-project-restart-smoke.mjs`, then again with `--team` or `--agent-mentions` | Work continues after a restart and nothing runs twice |
| Task outcomes and completion | `node scripts/qa/smoke-desktop-outcomes.cjs` | The desktop shows how a task really ended |
| Personal apps (`src/electron/personal-apps/`) | `node scripts/qa/personal-apps-smoke.mjs` | An app can be made, opened and used |
| Saved logins in the browser | `node scripts/qa/private-browser-vault-smoke.mjs` | Logins are filled only after approval |
| Approvals, permissions, tool policy (`src/electron/security/`) | `node scripts/qa/approval-boundary-smoke.cjs` and `npm run qa:security:harness` | Nothing runs without the approval it needs |
| New project in Studio | `node scripts/qa/drive-desktop.mjs scripts/qa/studio-start.mjs --sessions=1 --theme=calm --size=1440x900 --shots=/tmp/cowork-studio-start` | One sentence makes the folder and the project, its lead agent plans the work items, and the full form keeps what was typed |
| Studio projects | `node scripts/qa/drive-desktop.mjs scripts/qa/studio-projects.mjs --sessions=2 --theme=calm --size=1440x900 --shots=/tmp/cowork-projects` | Check writing, research and general projects, handovers, version-specific reviews, a CPU job, selected retrieval, a server agent, restart and the saved folder menu. Uses Python 3, local program fixtures and an isolated profile. |
| Studio (`src/electron/studio/`, `src/renderer/components/film-studio/`) | `node scripts/qa/drive-desktop.mjs scripts/qa/studio.mjs --sessions=2 --theme=calm --shots=/tmp/cowork-studio` | Make and review a cut with a scripted model, GPU machine and server programs. Check the crew's message limit, a protected render form, all 48 frames across restart, a manual handover, a note reaching its chosen agent and the built-in program logos. Set `STUDIO_LOOKS=1` for more themes and sizes. Requires `python3` and uses `ffmpeg` for video playback when available. |
| Claude Code sessions (`src/electron/agent/claude-code/`) | `node scripts/qa/local-agent-cli-smoke.mjs`, and with `--long-wait` for a card left open for 5.5 minutes | The installed Claude Code follows the access menu: it asks and can't skip a card, decides itself in auto mode, or runs without cards, always inside CoWork's hard limits. Uses a temporary configuration, a dummy key and a local model; skips when Claude Code is not installed |
| Connectors and skills in other agents (`src/electron/agent/shared-tools/`) | `node scripts/qa/drive-desktop.mjs scripts/qa/shared-tools-steps.mjs --sessions=0 --theme=calm --shots=/tmp/cowork-shared-tools` | Stand-ins for Claude Code and an added agent call a made-up connector. One card for each change, for the added agent also in Full access, no "Always allow", and a declined call never reaches the connector |
| Connector approvals, pausing, recovery | `node scripts/qa/connector-approval-smoke.cjs`, `node scripts/qa/connector-pause-smoke.cjs`, `node scripts/qa/external-pause-smoke.cjs`, `node scripts/qa/record-recovery-smoke.cjs` | Writes are approved, stop when paused and are not repeated |
| Database workers, async database code (`src/electron/database/`) | `node scripts/qa/database-worker-smoke.mjs` | The workers start in the desktop, daemon and CLI builds |
| File search and indexing | `node scripts/qa/file-discovery-smoke.cjs` | File discovery works in all three builds |
| Live canvas | `npx electron scripts/qa/smoke-canvas-security.cjs` | Canvas pages cannot reach what they should not |
| Managed organizations | `COWORK_QA_ROOMS=1 COWORK_QA_DIRECTORY=1 node scripts/qa/drive-desktop.mjs scripts/qa/device-runs-smoke.mjs --shots=/tmp/managed-rooms --size=1440x1100` after building Electron, renderer and daemon | On `127.0.0.1`, create a directory on the daemon, enroll a paired profile, change policy, require approval before remote execution and verify pause, restart and resume. |
| Room bucket storage | `npx vitest run src/electron/control-plane/__tests__/room-bucket.test.ts` | Exercise both provider adapters with in-memory responses, conditional upload races, integrity checks, file recovery and a destination change. No network listener or live cloud account is used. |
| Team rooms | `COWORK_QA_ROOMS=1 node scripts/qa/drive-desktop.mjs scripts/qa/device-runs-smoke.mjs --shots=/tmp/team-rooms --size=1440x1100` after building Electron, renderer and daemon | On `127.0.0.1`, verify a receipt, routing by skill, an isolated worktree pinned to the sending commit while preserving the receiving checkout, a remote agent reply, owner approval for a dependent local assignment, and message and document persistence after restart. Add `COWORK_QA_ROOM_CLI=1` after `npm run build:cli` to check a read-only room from the built CLI. |
| Device run coordinator failover | `COWORK_QA_COORDINATOR=1 node scripts/qa/drive-desktop.mjs scripts/qa/device-runs-smoke.mjs --shots=/tmp/run-coordinator --size=1440x1100` after building Electron, renderer and daemon | Use disposable Electron profiles, a disk-backed bucket fixture and a daemon on `127.0.0.1`. Configure two standby keys. Save and verify a two-part kit using fixture dialogs. Crash the primary after saving a pending revision. Register a standby, wait for term 2 and verify the inbox bytes. Crash the standby and use the kit on a fresh profile to reach term 3. Run `npx vitest run src/electron/control-plane/__tests__/device-run-leadership.test.ts` for simultaneous claims, deletion of all coordinator profiles, replacement check-ins and rejected kits. |
| Device run offline failover | `COWORK_QA_FAILOVER=1 node scripts/qa/drive-desktop.mjs scripts/qa/device-runs-smoke.mjs --shots=/tmp/device-offline --size=1440x1100` after building Electron, renderer and daemon | Disconnect a worker on `127.0.0.1` during a provider request, wait through the 60-second grace period, verify one completed successor and confirm cancellation of the returning worker. |
| Team room owner offline | `COWORK_QA_ROOMS=1 COWORK_QA_OWNER_OFFLINE=1 node scripts/qa/drive-desktop.mjs scripts/qa/device-runs-smoke.mjs --shots=/tmp/room-offline --size=1440x1100` | On `127.0.0.1`, disconnect the owner during a prerequisite, verify the standby finishes both assignments, then reconnect and check the graph. |
| Device runs | `node scripts/qa/drive-desktop.mjs scripts/qa/device-runs-smoke.mjs --shots=/tmp/device-runs` after building Electron, renderer and daemon | A desktop and a separate daemon on `127.0.0.1` run together. Both inboxes receive same-named files. Interrupt a binary transfer larger than 12 MiB, reconnect, compare every byte and send a large UTF-8 file in reverse. Verify a nested folder with matching filenames, an empty directory and a binary file. Pause, edit one byte, resume and confirm that only 512 KiB of payload moves. Set `COWORK_QA_DEVICE_LARGE=1` for the 257 MiB version. After restart the original revision remains, a simulated quota failure produces one completed successor, and the remote question resumes once. A second task uses the fixture’s opt-in approval queue and writes only after a one-time approval |
| Device run bucket sync | `COWORK_QA_RUN_BUCKET=1 npx vitest run src/electron/control-plane/__tests__/device-run-cloud.test.ts` with 9 GiB of free temporary space | Simulated S3 and Google Cloud Storage responses with encrypted objects on local disk. Check interrupted uploads, offline delivery, restore, conflicts and a one-chunk edit at byte 2 GiB. Set `COWORK_QA_FULL_LIMIT=1` for 8 GiB with 33 GiB free. No server or cloud credentials required. For the Electron path, run `COWORK_QA_BUCKET=1 node scripts/qa/drive-desktop.mjs scripts/qa/device-runs-smoke.mjs --shots=/tmp/bucket-runs --size=1440x1100`. It replaces only the bucket HTTP requests in the disposable app with a directory in its test profile. The daemon uses `127.0.0.1`. Check the encrypted sync option, payload deltas and recovery after relaunch. |
| Device run file limit | `node scripts/qa/device-run-file-limit.mjs` after building the daemon, with 7 GiB of free temporary space | Two local workspaces transfer a file larger than 2 GiB. Change one byte at offset 2 GiB, send one 512 KiB chunk and verify both SHA-256 digests. Set `COWORK_QA_FULL_LIMIT=1` for the full 8 GiB file with 25 GiB free. No network listener is used. |
| Daemon, remote sessions, CLI | `node scripts/qa/smoke-remote-outcomes.cjs`, and with `--stored` for older sessions | The CLI reaches a real daemon and reports outcomes |
| Agent loop in the daemon | `node scripts/qa/smoke_native_battery.cjs`, and with `--false-completion` | A task finishes, and a false "done" is caught |
| Bots' own desktops on a server (`src/electron/computer-use/`) | `node scripts/qa/smoke-daemon-bot-desktop.cjs` | Two bots use separate desktops at once in the daemon, and two sub-agents use separate screens of one task's computer. A person watches a bot and a sub-agent in the browser app, takes each over and hands it back, starts a build on a fresh computer and creates a bot that works on one, and none is left running. Needs Docker and `npm run build:web` |
| Browser version, `src/renderer/host/` | `node scripts/qa/smoke-browser-preview.mjs` | The web build talks to the daemon |
| Always-on inbox | `node scripts/qa/smoke-always-on-inbox.mjs` | Desktop, daemon and browser work together. Takes about 2 minutes, opens the development app and fails if another one is running |
| Bots, triggers, notifications | the `scripts/qa/bot-*-smoke.mjs` script closest to the change, or `node scripts/qa/notification-inbox-smoke.mjs` | See the comment at the top of each script |
| Database schema or stored settings | `npm run qa:memory:upgrade`, `npm run qa:bots:upgrade` | A profile from the previous release still opens. Needs that release installed first and takes about 8 minutes; the steps are at the top of `scripts/qa/release-upgrade-memory-smoke.mjs` |
| Linux packages (`scripts/smoke-desktop-artifacts.mjs`, `build.linux` in `package.json`) | On an x64 Linux computer `npm run package`, then `npm run package:linux:smoke`. A pull request that changes the packaging runs both by itself | The package installs, starts with Chromium's sandbox on and is removed without leftovers |
| Speed of switching or opening sessions | `npm run qa:perf:profile`, before and after | Timings on a generated profile. It rebuilds the app, so run it alone. It fails when one budget is missed, so compare the numbers of both runs |

Set `COWORK_QA_SCREENSHOTS=<folder>` to keep pictures from the desktop checks.

Checks that hide the window (`COWORK_TEST_HIDE_MAIN_WINDOW=1`) send no system notifications, because a signed local Electron would show them as if your own app had sent them. The in-app inbox still fills. For a check that needs real ones, pass `--notifications` to `drive-desktop.mjs` or set `COWORK_TEST_NATIVE_NOTIFICATIONS=1`. On macOS that also needs a signed Electron.

## 3. Nothing covers it: drive the app yourself

`scripts/qa/drive-desktop.mjs` opens the built desktop app in a hidden window, with one folder, one finished session and a scripted model. `--sessions=8` starts with more, `--sessions=0` with none, and `--theme` and `--mode` set the look. You write only the steps:

```js
// steps.mjs
export default async ({ page, shot, model, seeded }) => {
  await page.locator(`[data-task-id="${seeded.task.id}"]`).first().click();
  await page.getByText("Here is a draft").first().waitFor();
  await shot("session");
};
```

```bash
node scripts/qa/drive-desktop.mjs steps.mjs --shots=<folder>
```

On Linux without a screen, start it with `xvfb-run -a`. The comment at the top of the script lists what a steps file receives, including how to script the model's replies and restart the app. Keep steps files out of the repository. If a check is worth keeping, add it as a test or a new script in `scripts/qa/` and list it here.

## 4. Show a visible change before and after

Run the same steps against both versions. For the "before" version, use a second checkout of the commit your branch started from, so other people's changes stay out of the comparison:

```bash
git worktree add --detach <before> "$(git merge-base origin/main HEAD)"
ln -s "$PWD/node_modules" <before>/node_modules
(cd <before> && npm run build:electron && npm run build:react)
node scripts/qa/drive-desktop.mjs steps.mjs --shots=<folder>/before --app=<before>
node scripts/qa/drive-desktop.mjs steps.mjs --shots=<folder>/after
rm <before>/node_modules && git worktree remove --force <before>
```

Sharing `node_modules` works only while both versions have the same `package-lock.json`. Look at the pictures yourself before you hand them over.

## 5. Decide whether it works

- Try the case you changed and one that should fail: an empty value, a refused approval, a restart.
- A check that passes without touching your change proves nothing. Make sure it reaches the new code.
- When a check fails, run it once more on its own, because a busy machine can cause timeouts. If it still fails, run it on `origin/main` too. It is your bug only if it passes there.
- Say what you ran, what you saw and what you could not check.

## Checks that fail today

None that we know of. When a check fails on `main` without any change in progress, list it here with the reason, so nobody mistakes it for their own bug. Whoever fixes it removes the line.
