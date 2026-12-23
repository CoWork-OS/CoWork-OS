# Checking run outcomes

Use these checks for changes to admission, execution, stop, recovery, task reporting, project
review or provider adapters. Run them from a clean source tree with Node 24, the locked
dependencies, Playwright Chromium, and Electron. A desktop session is needed for Electron.
Use a disposable checkout when switching the native SQLite addon between Node and Electron.

## Fast feedback

Run the policy, database, daemon and IPC tests together to check agreement at the boundaries.

```sh
npx vitest run src/shared/__tests__/run-outcome*.test.ts \
  src/electron/database/__tests__/run-state-sql.test.ts \
  src/electron/agent/__tests__/daemon-run-recovery.integration.test.ts \
  src/electron/agent/__tests__/executor-durable-verdict.test.ts \
  src/electron/ipc/__tests__/first-task-admission.test.ts
```

Check the losing writer as well as the winner. A failed intent insert must leave the call
count at zero. A missing receipt after dispatch must leave one inspectable operation. A late
receipt may resolve it but cannot reverse cancellation. A second completion must produce
neither another success event nor another learning callback. Upgrade tests use older SQLite
shapes, including attempts with no run ID.

## Built product

```sh
npm run build
npm run type-check
npm run lint
npm run fmt:check
npm run qa:outcomes:headless
npm run qa:outcomes:cli
npm run qa:outcomes:browser
npm run qa:outcomes:desktop
node bin/cowork-cli.js drill interrupt stop-in-flight --check --json
COWORK_SMOKE_DIST=electron node scripts/qa/application-execution-smoke.cjs
COWORK_SMOKE_DIST=daemon node scripts/qa/application-execution-smoke.cjs
```

These fixtures use generated data. The local model and control plane bind to `127.0.0.1`
on available ports. The browser check intercepts requests to `http://127.0.0.1:8189`.
No provider login is required. The interrupt drill above replays recorded events.

| Check | What must be visible |
| --- | --- |
| Headless | An actual write produces the requested bytes and one successful attempt after shutdown. A fabricated claim leaves no file and fails. Remote follow and reattach agree with the stored run. Interrupting the client exits 130 without cancelling server work. |
| CLI | Local and remote processes attach to every stored outcome with a contradictory success from an earlier run in the history. In JSON mode every stdout line parses, exactly one final record matches the current run, and the process returns its stated exit code. The verified case includes a Unicode answer longer than the timeline preview. Both modes must deliver the full answer once. This check uses source fixtures and starts the Electron-backed direct runner on macOS. |
| Browser | Onboarding preserves an editable failed request. Skip and Explore never submit it. Repeated starts reuse the same request. Failed, replaced or stale previews cannot grant acceptance. |
| Desktop | Stop survives relaunch. Reviewing an uncertain change and retrying a verifier do not repeat the underlying operation. Project work resumes with the same identifiers, a stale revision is rejected, and an independent task can finish while a dependency is blocked. |
| Interrupted write | A successful receipt with a pending step shows **Needs attention** on both launches. The stored run revision and file bytes stay the same and no model request is made to repeat the write. |
| Explicit collaboration | The role picker preserves a selection across restart. Quoted names stay inert. Repeating the same collaborative onboarding request yields one team, and reopening it after restart reuses the saved work items. |
| Application adapters | Both compiled targets run on Node in disposable profiles. Check the operation, task run and matching receipt before trusting any projected result. |
| Interrupt replay | The first file is confirmed. The second remains uncertain on the cancelled task. |

For a local packaged desktop, provide the absolute path to the executable inside the app
bundle. The test checks the executable and packaged state. The project fixture uses the
mock keychain for its temporary profile so an unattended quit can proceed with work in
flight. A clean restart requires the previous process to exit with code 0.

```sh
COWORK_QA_DESKTOP_EXECUTABLE="/absolute/path/to/CoWork OS.app/Contents/MacOS/CoWork OS" \
  npm run qa:outcomes:desktop
```

For npm distribution, run `npm run release:smoke` from a clean build checkout. This installs
the tarball into a temporary project and checks SQLite, the browser app, the CLI and the
launcher. Cold and warm local runs must each print one answer and finish with **Completed**.
On a second, empty profile, the first JSON run must emit only parseable records on stdout,
including the answer, summary and final verified result. Migration diagnostics belong on stderr.
The synthetic CLI fixture keeps its settings separate from the user's login keychain.

## Wider regression pass

```sh
npm run test:node
npm run test
npm run qa:harness
npm run qa:perf:fixtures
node scripts/qa/run_eval_suite.cjs --fixtures-only
node scripts/qa/run_battery.cjs --fixtures-only
```

Record the revision, local changes, platform and skipped suites. For database-backed evaluation,
set `COWORK_DB_PATH` to an isolated copy with known expected outcomes. Keep the original
records untouched. Compare old and new decisions on the same captured inputs without
dispatching operations again. Give each difference an expected outcome and a reason.

A local provider fixture proves response handling. Live model quality, cost, latency, physical
device behavior, signed builds, CI and publication each require separate evidence.
