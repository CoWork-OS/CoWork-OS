# Live checks

`npm run verify` checks types, builds and tests, but it never starts the app. After a change someone can see or run, also try it for real. This page says which check to use for which change.

Except for `npm run dev`, every check here uses a throwaway profile and local stand-ins for models and services. None needs an account, and none touches your own CoWork OS data.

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
| Library | `node scripts/qa/library-output-recovery-smoke.mjs` | Outputs can be found, attached and recovered |
| Search, command menu | `node scripts/qa/message-search-navigation-smoke.mjs` | A search result opens the right message in a long session |
| Routines, scheduling (`src/electron/routines/`, `src/electron/cron/`) | `node scripts/qa/routine-schedule-preview-smoke.mjs` | The next run shown is the one that is saved |
| Connector choice per session (`src/electron/mcp/`) | `node scripts/qa/task-connectors-smoke.mjs` | A connector that is off cannot be used, also after a restart |
| Projects, teams, agent mentions | `node scripts/qa/workspace-project-restart-smoke.mjs`, then again with `--team` or `--agent-mentions` | Work continues after a restart and nothing runs twice |
| Task outcomes and completion | `node scripts/qa/smoke-desktop-outcomes.cjs` | The desktop shows how a task really ended |
| Personal apps (`src/electron/personal-apps/`) | `node scripts/qa/personal-apps-smoke.mjs` | An app can be made, opened and used |
| Saved logins in the browser | `node scripts/qa/private-browser-vault-smoke.mjs` | Logins are filled only after approval |
| Approvals, permissions, tool policy (`src/electron/security/`) | `node scripts/qa/approval-boundary-smoke.cjs` and `npm run qa:security:harness` | Nothing runs without the approval it needs |
| Claude Code sessions (`src/electron/agent/claude-code/`) | `node scripts/qa/local-agent-cli-smoke.mjs`, and with `--long-wait` for a card left open for 5.5 minutes | The installed Claude Code follows the access menu: it asks and can't skip a card, decides itself in auto mode, or runs without cards, always inside CoWork's hard limits. Uses a temporary configuration, a dummy key and a local model; skips when Claude Code is not installed |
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

The comment at the top of the script lists what a steps file receives, including how to script the model's replies and restart the app. Keep steps files out of the repository. If a check is worth keeping, add it as a test or a new script in `scripts/qa/` and list it here.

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
