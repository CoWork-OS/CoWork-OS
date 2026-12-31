# Development Guide

For ordinary desktop use, install a published build from the [getting-started guide](getting-started.md).

## Prerequisites

- Node.js 24+ and npm
- macOS 13 (Ventura)+ or Windows 10/11
- `sqlite3` CLI (required for eval corpus/replay scripts)
- macOS: Xcode Command Line Tools (needed for `better-sqlite3`): `xcode-select --install`
- Windows: Visual Studio Build Tools 2022 (C++) and Python 3 (needed for native module builds)
- macOS location helper: Swift toolchain (included with Xcode CLI tools) for compiling the Core Location helper binary
- Linux location helper: `gdbus` (part of `glib2` / `libglib2.0-bin`) and a running GeoClue2 service for desktop location support
- LLM provider credentials are optional for development, but AI task execution still needs a working route: ChatGPT sign-in, local Ollama, MLX-LM on native Apple Silicon, or provider credentials.

## MLX-LM development route

MLX-LM is an optional Python sidecar for native Apple Silicon inference; it is not an npm or
Electron dependency. To exercise the route locally, install it into the `python3` interpreter
visible to the desktop app:

```bash
python3 -m pip install --upgrade mlx-lm
python3 -c "import mlx_lm; import mlx.core; print('MLX-LM ready')"
```

The desktop Settings panel starts the sidecar with:

```bash
python3 -m mlx_lm.server --model <model> --port 8080
```

It probes `http://localhost:8080/v1/models` and routes requests through the normal
OpenAI-compatible provider adapter. No MLX package should be added to `package.json`. The
complete user setup, endpoint contract, lifecycle, limitations, troubleshooting, and live
smoke-test procedure are in [MLX-LM Local Inference](mlx-lm.md).

## Build from Source

```bash
# Clone the repository
git clone https://github.com/CoWork-OS/CoWork-OS.git
cd CoWork-OS

# Install dependencies
npm install

# Set up native modules for Electron (includes macOS retry and Windows ARM64 fallback handling)
npm run setup

# Build and package the app
npm run build          # compile TypeScript and bundle the UI
npm run build:cli      # compile the standalone cowork CLI
npm run package        # package desktop installers (.dmg on macOS, .exe on Windows, .deb and .rpm on Linux)
```

If a globally installed `cowork-os` command is linked to this source checkout, its runtime dependency repair preserves the checkout's development dependencies. Packaged npm installs continue to omit development-only packages.

CI does not package macOS or Windows installers for pull requests. The Linux desktop package workflow (`.github/workflows/linux-desktop-package.yml`) builds, installs, starts and removes the `.deb` on three Ubuntu versions and Debian 12 and the `.rpm` on Fedora when a pull request changes the packaging or the dependencies. The Installers workflow (`.github/workflows/installers.yml`) builds all of them after each merge to `main`. For a change that could break packaging, such as a dependency or `electron-builder` update, start that workflow by hand on the branch before merging.

Once complete, the packaged app will be in the `release/` folder:

- **`*.dmg`** — macOS installer image
- **`*.exe`** — Windows NSIS installer
- **`mac-*/CoWork OS.app`** — unpacked macOS app bundle
- **`win-*/`** — unpacked Windows app directory

For the renderer bundler architecture, dependency versions, migration rationale, and
Vite-specific validation checklist, see [Vite 8 Renderer Toolchain Migration](vite-8-migration.md).

## Linux Server Release Package

The Linux server artifact is separate from desktop packaging. It is a Linux x64 tarball for VPS/systemd deployments:

```bash
npm run package:linux:server
npm run package:linux:server:smoke
```

This must run on Linux x64 so native runtime modules match the target. The package script builds the daemon and connectors, stages runtime dependencies, installs the Electron binary compatibility dependency, copies the full `resources/` tree, derives the connector list from `build:connectors`, writes `release/cowork-os-server-linux-x64-v<version>.tar.gz`, and writes a matching `.sha256` file.

The smoke test extracts the tarball, verifies required files/resources/dependencies, checks `better-sqlite3`, confirms the Electron binary exists, starts `coworkd-node` on a temporary Control Plane port, and checks `/health`.

Managed deployment hardening is part of this release path: the daemon reports deployment posture through `config.get`, blocks unsafe public Control Plane binds in headless/managed mode, and the Docker/systemd templates default to loopback/private exposure with hardened process settings.

## Linux CLI Release Package

The `cowork` command for Linux x64 with its own Node.js, for machines where nothing else can be installed:

```bash
npm run package:linux:cli
npm run package:linux:cli:smoke
```

The package script must run on Linux x64 with a Node.js from nodejs.org, which it copies into the package. It builds the CLI and connectors and installs only the packages that they import, with no install scripts: every native one ships its Linux build, so the package does not depend on the build machine's glibc. SQLite needs 2.34, which is the minimum for the package. `@pydantic/monty` needs 2.38, and only the Monty script tools and policies use it. Electron and `node-pty` are left out. The result is `release/cowork-os-cli-linux-x64-v<version>.tar.gz` with a `.sha256` file.

The smoke test extracts the package and has it finish a small task against a scripted model server on `127.0.0.1`: it writes a file, runs a command and records a trajectory. It also loads the native modules that the system's glibc supports. `.github/workflows/linux-cli-package.yml` runs it for changes to the package, also on a system with glibc 2.34, no Node.js and no network. The release workflow attaches the package to the GitHub release.

## Development Mode

Run the app with hot reload:

```bash
npm run dev
```

On macOS, development startup enables Node's system certificate store by default with `NODE_OPTIONS=--use-system-ca`. This helps provider calls work on corporate networks where tools such as Zscaler install a company root certificate into the macOS trust store. To opt out for comparison, run:

```bash
COWORK_DEV_USE_SYSTEM_CA=0 npm run dev
```

If a corporate root certificate still is not trusted by Node, export it as PEM and use:

```bash
NODE_EXTRA_CA_CERTS=/path/to/company-root.pem npm run dev
```

`npm run dev` checks **Settings → General → Developer logging** (default: off).
When enabled, each captured run writes a readable text log and a structured JSONL log:

- `logs/dev-YYYYMMDD-HHMMSS.log` — human-readable output with an ISO date/time prefix.
- `logs/dev-YYYYMMDD-HHMMSS.jsonl` — machine-readable events for diagnostics and self-improvement ingestion.
- `logs/dev-latest.log` and `logs/dev-latest.jsonl` — overwritten mirrors for the most recent captured run.
- `logs/dev-runs.json` — retained-run manifest with start/end time, exit status, file paths, byte size, line count, and warning/error counts.

The terminal output is unchanged. Files written under `logs/` are redacted before they are stored:
common bearer/basic auth headers, API keys, tokens, secrets, passwords, and URL credentials are replaced with `[REDACTED]`.
JSONL events include `timestamp`, `runId`, `process`, `stream`, `level`, `component`, `message`,
`rawLine`, and optional `taskId`, `workspaceId`, `error`, and `metadata` fields.

When Developer logging is enabled, renderer performance telemetry is sent through the
`renderer:perfLog` IPC channel and appears in the same dev logs. Startup marks include
`app_shell_ready`, `sidebar_ready`, `main_view_ready`, `composer_ready`, and
`first_task_rows_ready`; task-surface logs also summarize render counts, projection timings,
event append latency, scroll-follow writes, and long-task/frame-gap samples.

Captured dev logs are local-only and cleaned up automatically. Defaults keep logs from the last 14 days,
always retain the newest 20 runs, and cap retained `dev-*.log`/`dev-*.jsonl` files at 100 MB by deleting
oldest run pairs first. Local overrides are available:

```bash
COWORK_DEV_LOG_RETENTION_DAYS=7 COWORK_DEV_LOG_MIN_RUNS=10 COWORK_DEV_LOG_MAX_MB=50 npm run dev:log
```

Force log capture regardless of Settings:

```bash
npm run dev:log
```

### Startup quiet mode

`COWORK_STARTUP_QUIET=1`, `COWORK_PROFILE_QUIET=1` or `COWORK_BACKGROUND_AUTOSTART=0` start the
desktop app without background work, for profiling and QA runs (`scripts/qa/profile_electron_task_switch.mjs`
sets all three). In quiet mode the app does not start MCP auto-connect, the
subconscious loop, core memory distillation, memory retention, the memory service's periodic
cleanup and deferred archive cleanup, or the workspace kit writers (cross signals, feedback, lore).
The kit files catch up on the next normal start, when each writer rebuilds from its recent
history in the database. The Studio starts with its first request, but when a machine it rented is
still open it starts anyway: a machine that costs money is watched in every mode.

## Available Commands

| Command                               | Description                                                                               |
| ------------------------------------- | ----------------------------------------------------------------------------------------- |
| `npm run dev`                         | Start development mode; log capture follows Settings toggle                               |
| `npm run dev:log`                     | Start development mode and force redacted text + JSONL logs to `logs/`                    |
| `npm run dev:start`                   | Internal raw dev start command (used by wrappers)                                         |
| `npm run build`                       | Production build                                                                          |
| `npm run build:cli`                   | Compile the `cowork` CLI TypeScript output                                                |
| `npm run package`                     | Package desktop installers (`.dmg` on macOS, `.exe` on Windows, `.deb` and `.rpm` on Linux) |
| `npm run package:linux:smoke`         | Install, start and remove the Linux package built by `npm run package`                    |
| `npm run package:linux:server`        | Build the Linux x64 server tarball and checksum on Linux                                  |
| `npm run package:linux:server:smoke`  | Extract and boot-smoke the Linux server tarball on Linux                                  |
| `npm run package:linux:cli`           | Build the standalone Linux x64 CLI tarball and checksum on Linux                          |
| `npm run package:linux:cli:smoke`     | Extract the Linux CLI tarball and run a small task with it                                |
| `npm run setup`                       | Set up native modules for Electron                                                        |
| `npm run fmt`                         | Format code with Oxfmt                                                                    |
| `npm run fmt:check`                   | Check formatting without writing                                                          |
| `npm run lint`                        | Run Oxlint (fast, Rust-based linter)                                                      |
| `npm run type-check`                  | Type-check the renderer, Electron, daemon, CLI and tooling configs                        |
| `npm run verify`                      | Run CI's code checks before pushing: format, lint, types, docs, builds and tests          |
| `npm run qa:eval:build`               | Build regression eval corpus from failed/partial tasks                                    |
| `npm run qa:eval:run`                 | Replay eval suite (deterministic or hooks mode)                                           |
| `npm run qa:eval:enforce-regressions` | Enforce production-fix -> eval-case policy                                                |
| `npm run qa:renderer-perf`            | Replay renderer task-surface performance fixtures, including noisy failure storms         |
| `npm run qa:perf:fixtures`            | Run timeline repository, renderer stream, renderer fixture, and profiler regression tests |
| `npm run qa:perf:profile`             | Capture an isolated Electron task-switch profile and optional budget report               |
| `npm run qa:perf:large-session`       | Run the production-budget profile with 15,529 events and a requested 231 MiB payload      |
| `npm run qa:timeline:backfill`        | Recompute timeline completion telemetry for `task_completed` timeline events              |
| `npm run qa:timeline:enforce`         | Enforce timeline reliability thresholds from completion telemetry                         |
| `npm run qa:reliability`              | Reliability loop (`qa:eval:run` + battery script)                                         |
| `npm run skills:validate-routing`     | Validate skill routing metadata                                                           |
| `npm run skills:validate-content`     | Validate skill prompt content, placeholders, and references                               |
| `npm run skills:audit`                | Generate skill audit scorecards in `tmp/qa/`                                              |
| `npm run skills:check`                | Run full skill quality gate (routing + content + audit + eval)                            |

Two TypeScript versions are installed side by side. `tsc` is TypeScript 7, from the `@typescript/native` alias in `package.json`; every type check and build uses it. `typescript` is an alias for TypeScript 6, because typescript-eslint and the scripts and tests that import the compiler API need functions that TypeScript 7 does not have. Its command is `tsc6`. The `typescript` alias can go once typescript-eslint supports TypeScript 7 and those imports have moved to the new API.

Pull requests use Linux runners. The Windows build and macOS tests run on pushes to main or by manual dispatch. For platform-specific changes, run **CI** or **macOS Tests** on the branch before merging. Dispatch **Secrets Upgrade Smoke** to check packaged desktop upgrades.

GitHub cancels a CI job that waits about 15 minutes without getting a runner, which happens mostly to macOS jobs. When that is the only thing wrong with a run, `.github/workflows/rerun-unassigned-jobs.yml` re-runs those jobs, up to three times. It covers CI, the macOS tests and the installer builds. The macOS tests are in a workflow of their own, `.github/workflows/macos-tests.yml`, so a shortage of Macs does not turn CI red. On main they run for the newest commit only, so some commits get none. The re-run leaves a run alone when any other job failed, when the branch has newer commits, or when the branch is gone.

## macOS Dev Electron Bundle

On macOS, `npm run dev` brands the local `node_modules/electron/dist/Electron.app` display name and icon as CoWork OS by default, and gives it the bundle identifier `com.cowork-os.app.dev` (`COWORK_DEV_BUNDLE_ID` sets another). The stock `com.github.Electron` identifier is shared by every Electron app on the machine, and macOS 26 can block the menu bar icon for it. The script keeps `CFBundleName=Electron`; the app sets its name to `CoWork OS` before first using safeStorage, so dev and packaged builds share the `CoWork OS Safe Storage` Keychain item.

The Keychain item stays the same, but macOS checks each app identifier separately, so the first dev launch with the new identifier asks once for access to `CoWork OS Safe Storage`: choose **Always Allow**. If you deny it, that run cannot read existing settings; relaunch and allow it. macOS also treats the new identifier as a new app for notifications and for Privacy & Security permissions (Accessibility, Screen Recording, Automation), so grant those again for dev runs.

### Stable signing for Keychain access

macOS ties Keychain access to the app's code signature. An ad-hoc signature changes with every rebuild, which can cost the app access to `CoWork OS Safe Storage`. Sign the dev app with a fixed identity from the same team as release builds by adding a gitignored `.cowork/dev-codesign.json`:

```json
{ "identity": "Developer ID Application: Name (TEAMID)" }
```

`npm run dev` then signs `Electron.app` with it on every launch (`COWORK_CODESIGN_IDENTITY` overrides the file). The first launch after switching identities asks once for Keychain access; choose **Always Allow**. Release builds are signed and notarized when `CSC_NAME` and notarization credentials are set in `.env.mac` (see `scripts/mac-notarize.env.example`).

After earlier builds used other identities, `npm run keychain:cleanup` lists leftover CoWork-only Keychain items that no longer decrypt any setting; add `-- --yes` to remove them. It never touches `CoWork OS`, `Electron`, `com.github.Electron` or `Chromium` items.

Use these overrides only when you explicitly need them:

```bash
COWORK_DEV_BRAND_APP=0 npm run dev
COWORK_CODESIGN_ENABLE=1 node scripts/codesign_electron_dev.mjs
COWORK_CODESIGN_IDENTITY="Apple Development: Name (TEAMID)" node scripts/codesign_electron_dev.mjs
```

Development codesigning remains opt-in for a valid app bundle. If local branding or another file mutation leaves `Electron.app` with an invalid signature, `scripts/codesign_electron_dev.mjs` repairs it with an ad-hoc development signature without app entitlements, so macOS can register the app while Electron's run-as-node native-module checks keep working.

## CLI Development

The standalone terminal entrypoint is `cowork`. It is separate from in-app terminal tabs: terminal tabs give users a real PTY inside the desktop workspace, while `cowork` starts CoWork tasks from an external terminal.

Implementation landmarks:

- `bin/cowork-cli.js`: npm binary launcher and source-checkout artifact bootstrap
- `src/cli/main.ts`: argument parsing, interactive terminal UI, slash commands, diagnostics, and remote dispatch
- `src/cli/direct-run.ts`: local one-shot task execution
- `src/electron/main.ts`: hidden `--cowork-cli-direct-run` app-entry mode for local CLI tasks
- `tsconfig.cli.json`: CLI TypeScript build target

Common local commands:

```bash
npm run build:cli
cowork --help
cowork
cowork run "who are you?"
cowork run "who are you?" --json
COWORK_CLI_DEBUG=1 cowork run "diagnose local provider setup"
```

Local `cowork run` should not require `COWORK_CONTROL_PLANE_TOKEN`. It uses the local profile and normally prefers the hidden Electron app-entry runner so desktop-encrypted settings can be read with the same app identity. `cowork run ... --remote` is the explicit Control Plane client path and is the mode that requires Control Plane URL/token configuration.

Focused validation:

```bash
npm run build:cli
npm run build:electron
npx vitest run src/cli/__tests__/main.test.ts src/cli/__tests__/terminal-ui.test.ts src/cli/__tests__/local-control-plane-discovery.test.ts
```

For packaged or npm-release checks, verify the package includes `dist/cli`, `bin/cowork-cli.js`, and `tsconfig.cli.json`, then test both `cowork --help` and one local `cowork run` command from a clean install.

## Access Profile Development Contract

Access profiles are the canonical task-level access contract. New execution surfaces must carry an
`accessProfileId` or explicitly document why they are a non-executing/read-only surface. Do not add
a new user-facing shell enable/disable control.

Implementation boundaries:

- `src/shared/access-profiles.ts` owns profile types, built-ins, inheritance merging, and
  privilege-comparison rules. Keep custom profile ids distinct from built-ins.
- `src/electron/security/access-profile-resolver.ts` resolves explicit task profiles, configured
  defaults, legacy permission modes, and administrator constraints. A missing or invalid named
  profile must resolve to an unavailable read-only state rather than a broad fallback.
- `src/electron/security/access-profile-paths.ts` is the canonical path evaluator. Route file,
  artifact, attachment, memory, export, and connector path checks through it so symlink,
  non-existent-suffix, protected-root, and one-shot external-file semantics stay consistent.
- Apply the effective profile before per-request `PermissionEngine` evaluation. Later rules may
  further restrict a profile but may not widen a finite filesystem/domain scope.
- Child tasks, managed sessions, scheduled work, remote dispatch, worktrees, and device-targeted
  tasks must preserve the parent's or environment's profile ceiling.
- `shellAccess`, `enableShell`, `defaultShellEnabled`, legacy `permissionMode`, and legacy
  unrestricted/allowed-path fields are compatibility inputs only. Do not use them as the modern
  source of truth.
- Side Chat remains a no-command-tools surface, and Heartbeat/Dreaming memory-only work must use a
  profile-derived read guard instead of bypassing the task boundary.

Focused validation for profile changes:

```bash
npx vitest run \
  src/shared/__tests__/access-profiles.test.ts \
  src/electron/security/__tests__/access-profile-resolver.test.ts \
  src/electron/security/__tests__/access-profile-paths.test.ts \
  tests/tools/shell-tools.test.ts \
  src/electron/agent/runtime/__tests__/PermissionEngine.test.ts
npm run type-check
npm run build:electron
npm run build:daemon
npm run build:react
```

See [Access Profiles](access-profiles.md) for the user/API contract and [Security Model](security/security-model.md)
for the defense-layer view.

## Interface text and languages

CoWork OS ships in English. Settings > General, Appearance, Notifications, Git, the global keys
under Keyboard shortcuts, Automations > Queue and Security > File deletion read their text from
catalogs in `src/renderer/i18n/`, so they can be translated. Every other screen still has its
English in the component.

- `en/<screen>.ts` is the English text of one screen. It loads with that screen.
- `translations/<language>/<screen>.ts` holds the same keys in another language. It loads only when
  that language is chosen. There are none yet.

### Add or change a string

Add the message to the screen's file in `en/`, then use it:

```tsx
const t = useText(general);

t("codeEditor");
t("codeEditorLastUsedNow", { editor: editor.name });
t("developerLoggingHint", { command: <code>npm run dev</code>, folder: <code>logs/</code> });
```

- Write one message per sentence. Don't join pieces in code: word order differs between languages.
  When a sentence differs by platform or state, write each version in full.
- For a number that changes the words, give each plural form and pass `count`:
  `{ one: "{count} file", other: "{count} files" }`. Numbers are formatted for you.
- Format a date with `t.locale`, not with the system's language.
- Write the key in the call: `t("open")`, `t(busy ? "stop" : "start")` or ``t(`density.${density}`)``.
  `npm run lint` finds messages that nothing uses this way, and `npm run type-check` finds wrong
  keys and missing values.

To see what a screen still has to move, choose **Settings > General > Language > Test language**. It
is only in development builds (`npm run dev`). It turns "Show Dock icon" into "[Šhöw Döçk içöñ~~~~~]":
text without brackets is not in a catalog yet, and a cut-off bracket has no room for a longer
translation. Moving one more screen makes a good pull request of its own.

### Add a language

A language is added only when someone fluent can review it, so say who that is in the pull request.

1. Add its code and its own name to `LANGUAGE_NAMES` in `src/renderer/i18n/language.ts`, for example
   `de: "Deutsch"`. The picker appears once there is a language besides English.
2. Add `translations/de/general.ts`, and more screens as they are ready:

   ```ts
   import type { general } from "../../en/general";
   import type { TranslationOf } from "../../messages";

   export default {
     codeEditor: "Code-Editor",
     codeEditorLastUsedNow: "Zuletzt verwendet ({editor})",
   } satisfies TranslationOf<typeof general>;
   ```

Leave out what isn't translated yet: it shows in English. Settings search, menus, notifications and
what the agent writes don't follow this setting yet.

## Renderer Bundle Size

The renderer startup bundle is intentionally kept separate from secondary product surfaces and heavyweight renderers.

Current bundle-splitting rules:

- Keep the app shell and `Sidebar` available on initial load. The selected task surface renders
  `TaskViewSkeleton` immediately while the lazy `MainContent` chunk hydrates; `RightPanel` is also
  lazy-loaded behind its own lightweight fallback.
- Lazy-load secondary views from `App.tsx`: Settings, Browser, Home, Automations, Devices, Inbox Agent, the Bots page (`AgentsHubPanel`), and Mission Control.
- Keep the in-app browser workbench renderer-owned. `BrowserWorkbenchView` registers its Electron webview `webContentsId` with the main process, and browser tools route visible actions through `BrowserWorkbenchService` into `BrowserSessionManager`. Browser V2 automation should be CDP-backed through Electron `webContents.debugger` for snapshots, ref-aware actions, dialogs, diagnostics, downloads/uploads, emulation, traces, and screenshots; renderer DOM scripts are compatibility fallback, not the primary control plane. Browser Workbench IPC also carries open requests, status updates, screenshot capture, annotation handoff, diagnostics state, cursor events for visible agent movement, and viewport events so `browser_emulate` can resize the shared webview for responsive QA. Do not replace generated web artifact iframes with this live browser path; artifact previews and live website testing are separate surfaces. See [Browser Workbench](browser-workbench.md) and [Browser V2 Architecture](browser-v2-architecture.md).
- Keep Browser Use Cloud as an explicit backend, not a default fallback. The Browser Use client lives in `src/electron/agent/browser/browser-use-cloud-client.ts`, uses `BROWSER_USE_API_KEY` or encrypted `browser-use` settings, and connects through the existing Playwright CDP path. Preserve the private/local target block, API error redaction, stale-session retry, and pending-stop behavior when changing browser routing. Focused checks: `npx vitest run src/electron/agent/browser/__tests__/browser-use-cloud-client.test.ts src/electron/agent/tools/__tests__/browser-tools.test.ts src/electron/security/__tests__/network-policy.test.ts tests/tools/shell-tools.test.ts`.
- Keep CSS split by surface. `src/renderer/styles/index.css` is for app-wide tokens/layout plus the
  small critical composer startup block needed before lazy chunks hydrate. `src/renderer/components/MainContent/main-content.css`
  owns the heavier task surface, welcome view, remote file picker, workspace/permission dropdowns, and
  skills menu. Do not move task composer rules into `right-panel.css`; otherwise the center view can
  restart with unstyled native controls before the right panel chunk loads.
- Do not import heavyweight optional renderers at module top level when they are needed only for
  specific content. Markdown rendering, GFM plugins, syntax highlighting, and Mermaid rendering are
  loaded behind visible message/code surfaces instead of being eager `MainContent` dependencies.
- Do not import the `highlight.js` package root in renderer code. Use `highlight.js/lib/core` inside
  the lazy highlighting component and register only the language grammars the UI should support.
- Prefer feature-level dynamic imports before adding Rollup `manualChunks`; manual chunks improve cache boundaries, but they do not remove code from startup if imports remain static.
- Keep terminal tabs lazy-loaded. `TerminalTabsDock` imports xterm.js and its CSS, so it should stay behind the terminal-open path rather than becoming part of the startup bundle.

The initial optimization reduced the renderer entry chunk from about `4,842 kB` minified (`1,267 kB` gzip) to about `1,259 kB` minified (`364 kB` gzip) in `npm run build:react`. Large feature code now appears as separate chunks such as `Settings`, `mermaid.core`, PDF, KaTeX, and chart/diagram chunks.

When changing renderer imports, validate with:

```bash
npm run build:react
npm run qa:renderer-perf
npm run type-check
```

For timeline paging, large task histories, event-detail retention, or interrupted-task replay changes, also run `npm run qa:perf:fixtures` and `npm run qa:perf:large-session`. The architecture, compatibility behavior, memory ceilings, and focused test list are documented in [Long-Session Timeline Performance](long-session-performance.md).

Use `npm run build:react` output as a budget check: the main renderer entry should remain below
`900 kB` minified, the Settings initial chunk below `700 kB` minified, and built global CSS below
`450 kB`. If the entry chunk grows unexpectedly, rebuild with sourcemaps and inspect the generated
`dist/renderer/assets/index-*.js.map` to identify newly eager modules.

## Automation Studio

Automation Studio is the main-sidebar structured-flow surface. It is separate from the prompt-based Routine editor and advanced automation tabs in Settings, while reusing the Routine shell for workspace, approval policy, connector policy, trigger compilation, and product-level run summaries. See [Automation Studio](automation-studio.md) for the full operator, runtime, security, persistence, troubleshooting, and validation contract.

Implementation rules:

- Route `currentView === "automations"` from `src/renderer/App.tsx` to `AutomationStudioPanel`; keep `src/renderer/components/Settings.tsx` free of that panel.
- Keep the workflow exchange contract in `src/shared/routine-workflow.ts` serializable and versioned. Do not import Electron-only code into it.
- Register every `routine:workflow*` channel through `setupRoutineHandlers` before the renderer loads, and expose only the typed preload methods. `npm run dev:react` cannot validate this route because it has no Electron preload or IPC handlers.
- Run `RoutineService.ensureSchema()` before workflow repository indexes that depend on compatibility columns such as `routine_runs.workflow_run_id`. Database upgrades must remain additive and must not require deleting app data.
- Save every structured edit as a new draft version. Runtime starter polling, action account resolution, activation validation, and recovery must resolve the immutable active version rather than the mutable compatibility `routine.workflow` draft.
- Recover queued/running runs before draining new inbox events. Requeue `processing` events at startup and move interrupted running/retrying steps to explicit outcome verification instead of replaying them automatically.
- Thread one `AbortSignal` through the engine, action adapters, Google requests/uploads, signed webhook transport, and backing agent cancellation. Keep external-write/data-export automatic attempts capped at one.
- Enforce connector allowlists and validate custom MCP arguments against the live tool schema immediately before invocation.
- Redact sensitive-key payloads before persistence and keep retention maintenance version-aware.
- Preserve `.automation-studio-main` as the vertical scroll owner. Catalog and Activity panes may scroll internally; fixed viewport heights must not trap the lower test/scope panel. Keep long card text wrapping and responsive builder collapse covered by layout tests.

Focused validation:

```bash
npx vitest run \
  src/electron/routines/workflow/__tests__/validation.test.ts \
  src/electron/routines/workflow/__tests__/repository.test.ts \
  src/electron/routines/workflow/__tests__/engine.test.ts \
  src/electron/routines/workflow/__tests__/action-executor.test.ts \
  src/electron/routines/workflow/__tests__/google-starter-watcher.test.ts \
  src/renderer/components/__tests__/automation-studio-placement.test.ts \
  src/renderer/components/__tests__/automation-studio-layout.test.ts \
  src/renderer/components/__tests__/automation-studio-branching.test.ts
npm run type-check
npm run build:electron
npm run build:react
```

## Task Automation UI

Task view supports `... > Add automation...`, a renderer-side shortcut that creates a task-sourced routine from the current task. Schedule, API, and event triggers then compile to the existing cron, webhook, and event-trigger engines.

Implementation contract:

- The task title/three-dot menu lives in `src/renderer/components/MainContent/MainContent.tsx`.
- The modal is `TaskAutomationModal` in the same file so task-derived defaults stay local to task view.
- Saving must call `window.electronAPI.createRoutine` with `buildTaskRoutineCreate`; do not create a parallel automation store for this flow.
- Default target mode is `Continue thread`, which stores the selected task as `targetTaskId` and compiles schedule triggers to cron jobs with `runMode: "thread_follow_up"`.
- `New task` compiles schedule triggers to the normal `runMode: "new_task"` cron path.
- API-triggered routines compile same-thread targets to webhook mappings with `action: "task_message"` and an explicit `targetTaskId`.
- Event-triggered routines compile same-thread targets to event triggers with `runMode: "thread_follow_up"`; invalid thread targets must fail instead of silently creating a new task.
- Default run mode is `Chat`, with an access-profile-controlled command-tool boundary, `allowUserInput: false`, and no clarifying check-ins. Execute-mode tasks use hard-blocker-only human input by default; Plan/Debug can opt into structured `request_user_input`.
- `Local` uses the selected access profile for command tools. `shellAccess` remains only in legacy payloads for backward compatibility.
- `Worktree` must not be combined with `Continue thread`; the UI disables that path and lower-level worktree payloads force `New task`.
- Saved prompts should include a source task title, task ID, and `cowork://tasks/<taskId>` deeplink so future runs remain traceable.
- Template selection should fill name, prompt, and schedule only; templates are not managed agents.
- Routine observability belongs in the routines surface. Compiled scheduled-task observability belongs in `src/renderer/components/ScheduledTasksSettings.tsx`: use `listCronJobs`, `getCronRunHistory`, and `clearCronRunHistory` for run health, latest result, delivery status, target-thread/new-task labels, and per-run task links. Do not duplicate scheduler history in the task automation modal.
- Automation-specific agent config must be passed as transient run override for same-thread follow-ups; it must not overwrite the persisted task agent config.

Focused helpers exported from `MainContent.tsx` for tests:

- `TASK_AUTOMATION_TEMPLATES`
- `buildTaskAutomationSchedule`
- `buildTaskAutomationPrompt`
- `buildTaskRoutineCreate`
- `buildTaskAutomationCronJobCreate`

Validate changes with:

```bash
npx vitest run src/renderer/components/__tests__/main-content-working-state.test.ts
npx vitest run src/electron/agent/__tests__/executor-schedule-slash.test.ts src/electron/cron/__tests__/service.test.ts src/electron/routines/__tests__/service.test.ts src/electron/hooks/__tests__/server.test.ts src/electron/triggers/__tests__/EventTriggerService.test.ts
npm run build:react
```

See [Task Automations](task-automations.md) for the product concept and user-facing behavior.

## Terminal Tabs Development

Terminal tabs are real PTY-backed work surfaces, not a custom terminal emulator.

Implementation landmarks:

- `src/renderer/components/TerminalTabsDock.tsx`: xterm.js instances, tab controls, fit/resize, keyboard input forwarding, and output rendering
- `src/renderer/components/terminal-tabs-dock.css`: terminal dock layout and xterm style isolation
- `src/electron/terminal/TerminalPtyManager.ts`: `node-pty` lifecycle, replay buffers, cwd/status tracking, platform shell environment, resize, stop, and close
- `src/electron/ipc/handlers.ts`: terminal tab IPC handlers
- `src/electron/preload.ts`: renderer-safe terminal tab API
- `src/shared/types.ts`: terminal tab channel and event contracts

Design rules:

- Do not reimplement shell editing, Tab completion, Ctrl+C, cursor movement, prompt rendering, or command history in React. Those belong to the shell inside the PTY.
- Renderer input should be forwarded as raw xterm data to the PTY.
- Output replay should happen only on first attach for a renderer listener; replaying on every input duplicates prompts and output.
- Keep app typography out of xterm: reset letter spacing, word spacing, and transforms inside the terminal surface.
- Keep `node-pty` native files unpacked from Electron ASAR.
- On macOS, keep zsh prompt/cwd setup in generated startup files rather than writing setup commands into the visible terminal.
- On Windows, validate through a real Windows build because modern systems use ConPTY and older systems can fall back to winpty.

Focused validation:

```bash
npx oxlint src/electron/terminal/TerminalPtyManager.ts src/renderer/components/TerminalTabsDock.tsx
npm run build:electron
npm run build:react
npm run type-check
```

Product behavior, platform details, and release QA are documented in [Terminal Tabs](terminal-tabs.md).

## Reliability Workflow (Local)

```bash
# Build/refresh local regression corpus
npm run qa:eval:build -- --window-days 30 --limit 300 --suite reliability-regressions

# Deterministic suite replay
npm run qa:eval:run -- --suite reliability-regressions --mode deterministic

# Optional: run against a custom DB path
COWORK_DB_PATH=/tmp/cowork-eval.db npm run qa:eval:run -- --suite reliability-regressions --mode deterministic

# Validate production-fix regression policy (mainly used by PR CI)
npm run qa:eval:enforce-regressions

# Recompute timeline completion telemetry for an existing DB
npm run qa:timeline:backfill -- --db /absolute/path/to.db

# Enforce timeline reliability thresholds on completion telemetry
npm run qa:timeline:enforce -- --db /absolute/path/to.db
```

See also:

- [Reliability Flywheel](reliability-flywheel.md)

## Memory Observation QA

Run focused memory-observation checks when touching structured memory metadata, Memory Hub Inspector actions, prompt recall privacy, or memory backfill:

```bash
npx vitest run src/electron/memory/__tests__/MemoryObservationService.mock.test.ts src/electron/memory/__tests__/MemoryObservationService.test.ts
npm run type-check
```

The native SQLite test file can skip locally when `better-sqlite3` is unavailable. Keep the mock-level suite passing because it covers startup backfill behavior, failed metadata-write accounting, workspace-scoped soft-delete, and prompt-recall suppression without native SQLite.

## Durable Runtime Context QA

Run focused durable-context checks when touching active-task recall, compaction-summary persistence, Memory Hub durable-context settings, `context_recall`, or memory clearing:

```bash
npx vitest run src/electron/agent/tools/__tests__/memory-tools.test.ts src/electron/settings/__tests__/memory-features-manager.test.ts src/electron/agent/__tests__/executor-chat-mode.test.ts
npx vitest run src/electron/memory/__tests__/DurableContextService.test.ts
npm run type-check
```

The durable-service suite uses native SQLite and may skip locally when `better-sqlite3` is unavailable. The tool-level suite covers the `context_recall` contract, its deprecated aliases, active-task scope enforcement, and the explicit-user-request override of the aliases.

See [Durable Runtime Context](durable-runtime-context.md) for test prompts, expected behavior, and implementation landmarks.

## Skills QA Workflow

Run these checks when editing bundled skills:

```bash
npm run skills:validate-routing
npm run skills:validate-content
npm run skills:audit
npm run skills:check
```

Notes:

- `skills:check` is phase-driven (`SKILLS_CHECK_PHASE=1|2|3`).
- Phase 2+ enables path enforcement for `{baseDir}` references.
- Phase 3 enables strict warning enforcement.

### Testing `manim-video`

The bundled `manim-video` skill has non-Node runtime dependencies, so when editing it you should validate both the content contract and the local helper scripts:

```bash
python3 -m py_compile resources/skills/manim-video/scripts/bootstrap_project.py
bash resources/skills/manim-video/scripts/setup.sh
npm run skills:check
```

`setup.sh` verifies the local Manim toolchain (`python3`, Manim CE, `ffmpeg`, and LaTeX). If Manim is missing, the skill can still scaffold projects, but render execution should be considered unavailable until the dependency is installed.

### Testing `kami`

The bundled `kami` skill also has non-Node runtime dependencies, so validate both the content contract and the local helper scripts:

```bash
python3 -m py_compile \
  resources/skills/kami/scripts/bootstrap_project.py \
  resources/skills/kami/scripts/render_html.py
bash resources/skills/kami/scripts/setup.sh
node resources/skills/kami/scripts/render_slides.mjs --check
npm run skills:check
```

`setup.sh` reports the local Kami render toolchain (`python3`, `node`, `weasyprint`, `pypdf`, `pptxgenjs`, `playwright`, `pdffonts`, and local Chromium-family browser availability). If some render dependencies are missing, the skill can still scaffold and edit source projects, but PDF/PPTX export should be treated as conditional.

PPTX generation and previews use the bundled `@oai/artifact-tool` runtime first. Generation falls back to `pptxgenjs` if that runtime is missing. Preview loading is two-phase: fast mode extracts slide text/notes and cached images immediately, while full mode renders missing slide images through artifact-tool, then local `soffice` (LibreOffice) plus `pdftoppm`, then text-only preview if no renderer succeeds. See [Presentation Artifacts and PPTX Preview](./pptx-generation-and-preview.md).

### Testing `react-best-practices`

The bundled `react-best-practices` skill has no helper scripts or native dependencies. When editing the skill, validate the content contract and routing coverage:

```bash
npm run skills:check:core
npm run skills:eval-routing
npm run skills:check
```

The routing eval includes a React workspace feature prompt so the skill remains discoverable for React/Next.js implementation work without colliding with React Native guidance.

### Testing `unbroker`

The bundled `unbroker` skill has Python helper scripts and a local PII ledger. When editing it, keep test data in a temporary `PDD_DATA_DIR` and validate both the skill contract and the deterministic engine:

```bash
python3 -m py_compile resources/skills/unbroker/scripts/*.py
PDD_DATA_DIR=/tmp/cowork-unbroker-qa python3 resources/skills/unbroker/scripts/pdd.py doctor
PDD_DATA_DIR=/tmp/cowork-unbroker-qa python3 resources/skills/unbroker/scripts/pdd.py setup --auto
PDD_DATA_DIR=/tmp/cowork-unbroker-qa-smoke python3 resources/skills/unbroker/scripts/pdd.py intake \
  --full-name "Test Person" \
  --email test@example.com \
  --city Oakland \
  --state CA \
  --residency US-CA \
  --consent \
  --consent-method self
PDD_DATA_DIR=/tmp/cowork-unbroker-qa-smoke python3 resources/skills/unbroker/scripts/pdd.py next <subject_id>
npm run skills:check
```

The smoke subject should be fake test data only. The skill stores sensitive PII under `PDD_DATA_DIR`, `COWORK_HOME/unbroker`, `COWORK_USER_DATA_DIR/unbroker`, or the legacy upstream `HERMES_HOME/unbroker` fallback, so never point validation at a real operator ledger unless the test is explicitly about migration or recovery.

### Everything Workbench artifact model

The shared positioning and UX contract is documented in [Everything Workbench](./everything-workbench.md). Treat generated documents, spreadsheets, presentations, web pages, PDFs, and previews as one artifact workbench family:

- task outputs appear in the transcript as file references: one `Created N files` line per finished turn (`TurnOutputsRow`, built by `collectTurnOutputSummaries` in `MainContent/turn-outputs.ts`) and chips for written files named in the answer; never as a stack of cards
- the same line offers **Undo** for the turn. `TurnChangeJournal` (`src/electron/turn-changes/`) records each file's state before and after every file-tool write, edit, rename, copy and delete (`watchFileChanges`, `recordFileBytesChange`), one JSON line per change in `<userData>/turn-changes/<taskId>.jsonl`, with the bytes in the shared `artifact-revisions` snapshot store. Turns are cut at the task's `user_message` events (the first turn is `FIRST_TURN_KEY`). Undo is all or nothing: every file must be in the workspace, outside protected paths, kept, and unchanged since the turn. A new tool that writes workspace files should record through the journal too. For the person's own agents, `AgentFileChanges` records: `allowed` while the program waits for its yes, which is the only sure moment, and `reported` for a program that doesn't ask. `askBeforeFiles` (`src/electron/agent/connected-agents/ask-before-files.ts`) makes OpenCode 1 ask in Full access
- a sent message can be edited and run again. `MessageRerunService` (`src/electron/agent/message-rerun.ts`, channels in `src/shared/message-rerun.ts`) stops a working session, puts files back when asked (`TurnChangeJournal.undoSince`), then forks the session just before that message, or starts a new one for the first message. The fork records which message it replaces, so every version is found from the first session. For a session with its own branch, `planForkCheckout` starts at the last commit made before the message
- the side panel keeps the files a task opened as tabs (`artifactTabs` in `App.tsx`, helpers in `utils/artifact-tabs.ts`, `ArtifactTabsBar`). One viewer is mounted at a time; viewers with editing report unsaved changes through `onUnsavedChange`, and switching or closing a tab asks before discarding them
- default **Open** should prefer the in-app sidebar for previewable/editable artifacts (`openPreviewableFileInSidebar` in `utils/open-file-in-panel.ts`); `FileActionMenu` offers the default app, Finder and copy path
- the opt-in **Settings → General → Open new files when a turn finishes** (`autoOpenTurnOutput`) opens a watched turn's single new viewable file in the sidebar (`getFinishedTurnAutoOpen`); several such files, edits, and turns already finished on load open nothing
- fullscreen mode should keep the functional follow-up composer and latest-turn/working context
- active follow-up work should keep the current preview visible and defer refresh until the relevant output is updated or the task completes
- external app and folder actions should remain available for advanced native workflows

### Spreadsheet artifact workflow

Spreadsheet artifact behavior is documented in [Spreadsheet Artifacts](./spreadsheet-artifacts.md).

Implementation notes:

- `readFileForViewer` builds structured workbook and CSV/TSV preview data through `src/electron/utils/spreadsheet-preview.ts`.
- `FileViewerResult.data.spreadsheetPreview` is optional; keep the tab-separated `content` fallback intact for older callers.
- `SpreadsheetArtifactCard` owns the task-feed card and open dropdown. Default `Open` should route to the in-app sidebar viewer; dropdown options can open external apps or the folder.
- `SpreadsheetArtifactViewer` owns grid selection, range/row/column copy, inline editing, add row/column, zoom, save, sidebar/fullscreen rendering, and the fullscreen follow-up composer.
- `App.tsx` owns sidebar/fullscreen state, persisted sidebar width, and the follow-up turn filter used by the fullscreen task context frame.
- Fullscreen follow-up context should filter to events emitted after the fullscreen prompt is sent. Do not clear that filter timestamp when the follow-up completes; only clear the optimistic working state.

Focused checks:

```bash
npx vitest run \
  src/electron/utils/__tests__/spreadsheet-preview.test.ts \
  src/renderer/components/__tests__/spreadsheet-artifact-card.test.ts \
  src/renderer/components/__tests__/spreadsheet-artifact-viewer.test.ts

npm run build:react
npm run type-check
```

### Document artifact workflow

Document artifact behavior is documented in [Document Artifacts](./document-artifacts.md).

Implementation notes:

- `readFileForViewer` builds structured document preview data through `src/electron/utils/document-preview.ts`.
- `FileViewerResult.data.documentPreview` is optional; keep existing `content` and `htmlContent` fallbacks intact for older callers.
- `DocumentArtifactCard` owns the task-feed card and open dropdown. Default `Open` should route previewable local documents to the in-app sidebar viewer; dropdown options can open external apps or the folder.
- `DocumentArtifactViewer` owns sidebar/fullscreen rendering, DOCX direct editing, toolbar commands, copy, save, external actions, and the fullscreen follow-up composer.
- DOCX save writes editable block data back through `src/electron/utils/document-writer.ts` and `FILE_UPDATE_DOCUMENT`.
- Non-DOCX Word-style formats are recognized as document artifacts, but v1 should keep them preview/external-open only unless a reliable local editor is added.
- `App.tsx` owns shared artifact sidebar/fullscreen state, persisted sidebar width, preview refresh keys, and the follow-up turn filter used by the fullscreen task context frame.
- Fullscreen follow-up context should filter to events emitted after the fullscreen prompt is sent. Do not clear that filter timestamp when the follow-up completes; only clear the optimistic working state and refresh the active document preview from disk.

Focused checks:

```bash
npx vitest run \
  src/electron/utils/__tests__/document-preview.test.ts \
  src/electron/utils/__tests__/document-writer.test.ts \
  src/renderer/components/__tests__/document-artifact-card.test.ts \
  src/renderer/components/__tests__/document-artifact-viewer.test.ts

npm run build:react
npm run build:electron
npm run type-check
```

### Presentation artifact workflow

Presentation artifact behavior is documented in [Presentation Artifacts and PPTX Preview](./pptx-generation-and-preview.md).

Implementation notes:

- `src/shared/presentation-formats.ts` owns PowerPoint-style artifact detection and labels.
- `readFileForViewer` accepts `presentationRenderMode: "fast" | "full"` for `.pptx` files.
- Fast mode extracts slide text and speaker notes and reuses cached slide images without running expensive renderers.
- Full mode uses the shared singleton `PptxPreviewService`, renders missing slide images in the background, dedupes in-flight renders, and returns `imageUrl` media links for cached PNGs.
- `PresentationArtifactCard` owns the compact task-feed card and open dropdown. Default `Open` routes previewable `.pptx` files to the in-app sidebar viewer; legacy PowerPoint formats use external-app/folder actions.
- `PresentationArtifactViewer` owns sidebar/fullscreen rendering, copy/external/folder actions, the fullscreen follow-up composer, and the cached viewer data shared between sidebar and fullscreen.
- `PresentationViewer` owns thumbnails, slide navigation, zoom, the white top-aligned slide canvas, text fallback, and speaker notes.
- `App.tsx` owns shared artifact sidebar/fullscreen state, persisted sidebar width, refresh keys, and the follow-up turn filter. During an active follow-up, artifact previews should keep the current deck visible and defer reloads until the follow-up completes.

Focused checks:

```bash
npx vitest run \
  src/electron/utils/__tests__/PptxPreviewService.test.ts \
  src/renderer/components/__tests__/presentation-artifact-card.test.ts \
  src/renderer/components/__tests__/presentation-artifact-viewer.test.ts

npm run build:react
npm run build:electron
npm run type-check
```

### Web page artifact workflow

Web page artifact behavior is documented in [Web Page Artifacts](./web-page-artifacts.md).

Implementation notes:

- `src/shared/web-page-formats.ts` owns HTML/HTM artifact detection and labels.
- `readFileForViewer` returns `FileViewerResult.data.webPreview` for generated HTML, built React output, and React-style project paths.
- `src/electron/utils/web-preview.ts` resolves HTML files directly, detects React/Vite/Next project roots from `package.json`, and looks for built `dist/index.html`, `build/index.html`, or `out/index.html`.
- `src/electron/utils/html-preview-assets.ts` inlines local assets for sandboxed iframe preview where possible.
- `WebArtifactCard` owns the compact task-feed card and open dropdown. Default `Open` routes previewable web pages to the in-app sidebar viewer.
- `WebArtifactViewer` owns sidebar/fullscreen rendering, the sandboxed iframe, browser/folder/copy actions, unavailable-state rendering, and the fullscreen follow-up composer.
- `App.tsx` owns shared artifact sidebar/fullscreen state, persisted sidebar width, refresh keys, and the follow-up turn filter. During an active follow-up, web previews should keep the current page visible and defer reloads until the follow-up completes or a matching file output is emitted.
- V1 must not auto-start React, Vite, or Next dev servers from the artifact viewer. Missing build output should remain a structured preview-unavailable state.

Focused checks:

```bash
npx vitest run \
  src/electron/utils/__tests__/web-preview.test.ts \
  src/renderer/components/__tests__/web-artifact-card.test.ts \
  src/renderer/components/__tests__/web-artifact-viewer.test.ts

npm run build:react
npm run build:electron
npm run type-check
```

### LaTeX PDF workflow

The native `compile_latex` tool is separate from `generate_document`. It compiles an existing workspace `.tex` file into a PDF by discovering a system engine in this order: `tectonic`, `latexmk`, `xelatex`, `lualatex`, `pdflatex`.

Implementation and QA notes:

- Do not shell-interpolate compiler commands; use bounded `execFile` calls.
- Keep all source/output paths inside the active workspace.
- On macOS, a LuaLaTeX compile starts with a private copy of a font cache in the app's data folder (`cache/luatex-fonts/`), so LuaTeX does not index every font again. `src/electron/utils/document-generators/luatex-font-cache.ts` builds it once from a fixed document, in a sandbox that reads no workspace. The files hold Lua code, so never copy anything back from a user's compile and never give the compile sandbox a rule for the stored cache. Checksums catch a damaged cache, not a forged one: in a workspace that contains the data folder, such as the whole home folder, a shell command could replace it, as it could the other files there. A change of TeX, its packages, the system fonts or macOS rebuilds it. A profile that denies TeX or system fonts, or opens a personal font folder, does not use it. Docker and Full access without a sandbox don't use it either. `src/electron/utils/__tests__/luatex-font-cache.test.ts` covers this, with a live check in the real sandbox where LuaLaTeX is installed.
- Preserve the `.tex` source even when no compiler is installed or compilation fails.
- Register successful PDFs as artifacts with `mimeType: "application/pdf"` and `sourcePath` metadata pointing back to the `.tex` file.
- Renderer pairing is driven by `artifact_created.sourcePath` first, with same-folder/same-basename fallback for older events.

## Focused Test Suites

For completion/output UX changes, run the focused suites:

```bash
npx vitest run \
  src/electron/utils/__tests__/latex-compiler.test.ts \
  src/electron/agent/tools/__tests__/document-tools.test.ts \
  src/renderer/utils/__tests__/latex-artifacts.test.ts \
  src/renderer/utils/__tests__/task-outputs.test.ts \
  src/renderer/utils/__tests__/task-completion-ux.test.ts \
  src/renderer/utils/__tests__/task-event-visibility.test.ts \
  src/electron/agent/__tests__/daemon-complete-task.test.ts \
  src/electron/control-plane/__tests__/task-event-bridge-contract.test.ts \
  src/renderer/__tests__/task-event-status-map.test.ts
```

When unit-testing `TaskExecutor` completion paths, mock `daemon.getTaskEvents()` in harnesses.
`finalizeTask()` always reads task events to build output summaries.

For structured input, executor recovery, and timeline-lane changes, run:

```bash
npx vitest run \
  src/daemon/__tests__/control-plane-methods.test.ts \
  src/electron/agent/__tests__/daemon-input-request.test.ts \
  src/electron/agent/tools/__tests__/request-user-input.test.ts \
  src/electron/agent/__tests__/path-alias.test.ts \
  src/electron/agent/__tests__/executor-context-overflow-recovery.test.ts \
  src/electron/agent/__tests__/executor-parallel-batch.test.ts \
  src/electron/agent/__tests__/executor-workspace-preflight-ack.test.ts \
  src/renderer/components/timeline/__tests__/parallel-group-projection.test.ts \
  src/renderer/components/timeline/__tests__/parallel-group-feed.test.ts \
  src/renderer/utils/__tests__/task-event-compat.test.ts
```

For sidebar virtualization and `@chenglou/pretext` measurement work in the `CoWork-OS/CoWork-OS` repo, run:

```bash
npx vitest run \
  src/renderer/__tests__/sidebar-helpers.test.ts \
  src/renderer/hooks/__tests__/useVirtualList.test.ts \
  src/renderer/utils/__tests__/pretext-adapter.test.ts \
  src/renderer/components/timeline/__tests__/semantic-timeline-projection.test.ts
```

## Project Structure

| Directory           | Description                              |
| ------------------- | ---------------------------------------- |
| `src/electron/`     | Main process (Node.js/Electron)          |
| `src/renderer/`     | React UI components                      |
| `src/shared/`       | Shared types between main and renderer   |
| `resources/skills/` | Built-in skill definitions               |
| `connectors/`       | Enterprise MCP connector implementations |

## Composer Mentions

The main composer supports a grouped `@` autocomplete for **Agents**, **Integrations**, and **Files**. The user-facing behavior is documented in [Composer Mentions](composer-mentions.md); this section captures the developer contract.

Implementation boundaries:

- `src/shared/types.ts` owns `IntegrationMentionOption` and `IntegrationMentionSelection`.
- `src/electron/integrations/integration-mention-options.ts` builds integration mention options from local configured state only. It must stay fast and must not run network checks while the user types.
- `src/electron/ipc/handlers.ts` and `src/electron/preload.ts` expose `listIntegrationMentionOptions()`.
- `src/renderer/components/PromptComposerInput.tsx` owns rich inline mention editing. It keeps clean text serialization such as `@Gmail`, renders icon+label chips, and treats each chip as one removable unit for Backspace/Delete.
- `src/renderer/components/MainContent/MainContent.tsx` owns grouped menu filtering, section order, task/follow-up submission metadata, user message rendering, and `@Inbox` main-composer routing.
- `src/renderer/components/IntegrationMentionText.tsx` renders integration chips in sent user messages and restored session history.
- `src/electron/agent/executor.ts` turns `agentConfig.integrationMentions` into a soft routing guidance block. Do not convert mentions into `allowedTools`.

Focused checks:

```bash
npx vitest run \
  src/electron/integrations/__tests__/integration-mention-options.test.ts \
  src/renderer/components/__tests__/prompt-composer-input.test.ts \
  src/renderer/components/__tests__/integration-mention-text.test.ts
npm run lint
npm run type-check
```

## Ask Inbox

Ask Inbox is the mailbox-specific agentic question surface inside Inbox Agent. The product and architecture contract is documented in [Ask Inbox Architecture](ask-inbox-architecture.md); this section captures the developer boundaries.

Implementation boundaries:

- `src/renderer/components/InboxAgentPanel.tsx` owns the side-panel `Agent` / `Ask` tabs (styles in `inbox-agent.css`), the Ask transcript, live step timeline, matched email rows, and pinned Ask composer.
- `src/electron/mailbox/MailboxService.ts` owns `askMailbox()`, action-intent classification, progress emission, provider search adapters, answer generation, and safe draft creation paths.
- `src/electron/mailbox/MailboxAgentSearchService.ts` owns query planning, local FTS retrieval, semantic mailbox retrieval, provider-result normalization, attachment-aware search, shortlist/read/rerank behavior, and no-evidence answers.
- `src/shared/mailbox.ts` owns `MailboxAskInput`, `MailboxAskResult`, and `MailboxAskRunEvent`.
- `src/shared/types.ts`, `src/electron/ipc/handlers.ts`, and `src/electron/preload.ts` own the transient `mailbox:askEvent` channel and `onMailboxAskEvent()` subscription.

Rules:

- Do not stream Ask progress through persisted `MailboxEvent`. Ask progress is transient UI telemetry and must not trigger mailbox automations, Heartbeat, Knowledge Graph, or playbooks.
- Keep provider-native search additive. If Gmail or Outlook/Microsoft Graph search fails, Ask Inbox must fall back to local evidence.
- Keep destructive actions out of Ask Inbox. It may answer questions and create reviewable drafts, but it must not silently send, archive, trash, mark done, or bulk mutate mail.
- Preserve source metadata on results (`local_fts`, `local_vector`, `provider_search`, `attachment_text`) so UI evidence labels remain truthful.

Focused checks:

```bash
npx vitest run src/electron/mailbox/__tests__/MailboxAgentSearchService.test.ts
npx tsc -p tsconfig.electron.json
npm run type-check
```

## Message Box Shortcuts

The main composer supports a grouped `/` autocomplete for deterministic app commands and skill-backed workflow shortcuts. The user-facing behavior is documented in [Message Box Shortcuts](message-box-shortcuts.md); this section captures the developer contract.

Implementation boundaries:

- `src/shared/message-shortcuts.ts` owns the deterministic app command catalog and parser for `/schedule`, `/clear`, `/plan`, `/cost`, `/compact`, `/doctor`, and `/undo`.
- `src/shared/multitask-command.ts` owns `/multitask [N] <task>` parsing because it is a task-creation command that strips its prefix before persistence and adds collaborative multitask task metadata.
- `src/renderer/utils/message-slash-options.ts` owns picker option ordering, filtering, app-vs-skill display, optional/required parameter classification, invalid-token filtering, and keyboard selected-index clamping.
- `src/renderer/components/MainContent/MainContent.tsx` owns composer detection, selection behavior, slash-token insertion, app command task creation, legal workflow intake cards, and `/schedule` target selection for standalone tasks versus same-thread follow-ups.
- `src/renderer/utils/legal-demand-intake.ts` owns Claude-for-Legal slash detection, demand-intake prefill/serialization, generic legal workflow context serialization, and the allow/deny filter for legal commands that should show matter-context UI.
- `src/electron/agents/MultitaskLanePlanner.ts` plans `/multitask` lanes from explicit list items, LLM JSON output, or deterministic fallback lanes.
- `src/renderer/App.tsx` owns the safe `/clear` task-view reset. `/clear` must not delete task history or switch workspaces.
- `src/electron/agent/skill-slash-aliases.ts` resolves plugin-pack `slashCommands` aliases to target skill IDs. Backend precedence must match picker display; enabled plugin aliases win over direct skill IDs when tokens collide.
- `src/electron/agent/executor.ts` owns generic skill slash execution. The deterministic `/schedule` handler must continue to run before generic skill slash routing.
- `resources/plugin-packs/cowork-shortcuts/cowork.plugin.json` seeds the bundled CoWork Shortcuts workflow pack as normal skills and aliases.

Focused checks:

```bash
npx vitest run \
  src/shared/__tests__/message-shortcuts.test.ts \
  src/shared/__tests__/skill-slash-commands.test.ts \
  src/electron/agent/__tests__/skill-slash-aliases.test.ts \
  src/electron/agent/__tests__/executor-schedule-slash.test.ts \
  src/shared/__tests__/multitask-command.test.ts \
  src/electron/agents/__tests__/MultitaskLanePlanner.test.ts \
  src/electron/agents/__tests__/AgentTeamOrchestrator.test.ts \
  src/renderer/utils/__tests__/legal-demand-intake.test.ts \
  src/renderer/utils/__tests__/message-slash-options.test.ts \
  src/renderer/components/__tests__/main-content-working-state.test.ts
npm run type-check
npm run build:react
```

## Building Custom Connectors

Use the connector template:

```bash
cp -r connectors/templates/mcp-connector connectors/my-connector
cd connectors/my-connector
npm install
# Edit src/index.ts to implement your tools
npm run build
```

See [Enterprise Connectors](enterprise-connectors.md) for the full connector contract, and [Adding an Integration](adding-integrations.md) for the steps to add a connector, provider, hosted MCP server or skill to the app.

## System Requirements

| Requirement      | Minimum               | Recommended                      |
| ---------------- | --------------------- | -------------------------------- |
| **Desktop OS**   | macOS 13 / Windows 10 | macOS 14+ / Windows 11           |
| **RAM**          | 4 GB                  | 8 GB+                            |
| **CPU**          | 2 cores               | 4+ cores                         |
| **Architecture** | x64 or arm64          | Native architecture of your host |

### Supported Desktop OS Versions

- macOS 13 Ventura, 14 Sonoma, 15 Sequoia, and newer supported releases
- Windows 10 and Windows 11 (x64 and ARM64)

### Resource Usage

- **Base memory**: ~300-500 MB (Electron + React UI)
- **Per bot integration**: ~50-100 MB additional
- **Playwright automation**: ~200-500 MB when active
- **CPU**: Mostly idle; spikes during AI API calls

### Running in a VM

| Host Platform         | VM Options                                   |
| --------------------- | -------------------------------------------- |
| **Apple Silicon Mac** | UTM, Parallels Desktop, VMware Fusion        |
| **Intel Mac**         | Parallels Desktop, VMware Fusion, VirtualBox |
| **Windows**           | Hyper-V, VMware Workstation, VirtualBox      |

Recommended VM specs: 4+ GB RAM, 2+ CPU cores, 40+ GB disk space.

## Troubleshooting

See [Troubleshooting](troubleshooting.md) for common build and setup issues.

## Executor Budget Contracts

Hard executor budget contracts are now opt-in.

- Env var: `COWORK_AGENT_BUDGET_CONTRACTS`
- Default: `false`
- Effect when disabled: strict budget-contract caps (including tool-call caps) are not enforced by default.
- To restore legacy behavior: set `COWORK_AGENT_BUDGET_CONTRACTS=true`

Validation after this change:

- `executor-step-failures` tests pass.
- `npm run type-check` passes.
- `npm run build:electron` passes.

## Quick Reference

A short orientation for first-time contributors.

### Hot reload

The app supports hot reload:

1. **React UI Changes**: Edit files in `src/renderer/` - auto-refreshes
2. **Electron Main Changes**: Edit files in `src/electron/` - auto-restarts
3. **Shared Types**: Edit `src/shared/types.ts` - both reload

### Project Structure

```
src/
├── electron/          # Backend (Node.js)
│   ├── main.ts       # App entry point
│   ├── agent/        # AI agent logic
│   │   ├── llm/      # LLM providers
│   │   ├── search/   # Search providers
│   │   ├── browser/  # Browser V2 session manager and workbench bridge
│   │   ├── tools/    # Tool implementations
│   │   └── skills/   # Document skills
│   ├── gateway/      # WhatsApp, Telegram, Discord & Slack
│   └── database/     # SQLite storage
├── renderer/         # Frontend (React)
│   ├── App.tsx       # Main component
│   └── components/   # UI components
└── shared/           # Shared between both
    └── types.ts      # TypeScript types
```

### Debugging

**Renderer Process (UI)**:

- DevTools open automatically in dev mode
- Use `console.log()` - shows in DevTools Console

**Main Process (Backend)**:

- Use `console.log()` - shows in terminal
- Check logs:
  - macOS: `~/Library/Application Support/cowork-os/`
  - Windows: `%APPDATA%\\cowork-os\\`

### Database

SQLite database location:

- macOS: `~/Library/Application Support/cowork-os/cowork-os.db`
- Windows: `%APPDATA%\\cowork-os\\cowork-os.db`

View it with any SQLite browser or:

```bash
# macOS
sqlite3 ~/Library/Application\ Support/cowork-os/cowork-os.db
.tables
SELECT * FROM tasks;
```

```powershell
# Windows (PowerShell)
sqlite3 "$env:APPDATA\cowork-os\cowork-os.db"
.tables
SELECT * FROM tasks;
```

### Building for Production

```bash
# Build both renderer and electron
npm run build

# Package desktop app
npm run package
```

Output: `release/*.dmg` (macOS) and `release/*.exe` (Windows)

## Releasing (maintainers)

Publishing runs in CI, not from a workstation. Don't run `npm publish` locally.

1. Bump the version (`npm version patch|minor|major`) and add a `## [<version>]` entry to `CHANGELOG.md`; the GitHub release notes are taken from it. Update the release-surface manifests as described in [Keeping release documentation current](documentation-maintenance.md).
2. If the release changes the database schema, test the upgrade from the previous release. Fix migrations rather than asking users to delete their database.
3. Push the version commit and its `v<version>` tag. The tag starts `.github/workflows/release.yml`, which fails if the tag and `package.json` disagree.
4. The workflow runs the hardening gate and tests, builds, smoke-tests the npm tarball install, packages the desktop installers and the Linux server bundle, publishes to npm through trusted publishing (OIDC) and to GitHub Packages, and publishes the GitHub release once both registries verify.
5. npm must list both `release.yml` and `recover-registry-publication.yml` as [trusted publishers](https://docs.npmjs.com/trusted-publishers/) for `CoWork-OS/CoWork-OS`, with direct publishing enabled. Both jobs use GitHub OIDC. Public npm reads need no stored token. If npm reports `ENEEDAUTH`, the job rechecks the registry before one fresh OIDC attempt. An ambiguous response only triggers verification. After npm accepts a publish, allow up to 30 minutes for the public record to appear. The normal release checks that `latest` points to the new version before opening the GitHub release.
   If a registry publication fails partway, use `recover-registry-publication.yml` with the original tag and source commit. Recovery uses a version-specific distribution tag so replaying an older release cannot move `latest` backwards. Check `npm view cowork-os dist-tags` after recovery. If promotion is needed, verify the intended stable version and package integrity first.
6. Check that the GitHub release has the desktop assets (`.exe`, `.dmg`, `-mac.zip`, `.deb`, `.rpm`, `latest.yml`, `latest-mac.yml`, `latest-linux.yml`); the install scripts and in-app updates read the `latest*.yml` files.
7. On Windows, run the [npm smoke-test checklist](windows-npm-smoke-test.md) on a clean machine. Updates with new native dependencies need a full uninstall before reinstalling.
