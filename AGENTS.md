# AGENTS.md

Instructions for anyone changing this repository, human or agent. Every rule here should be
true of the code today. `npm run check:agent-rules` fails when a path or `npm run` script named
in this file or in `docs/live-checks.md` no longer exists, so update them in the same change that
moves one.

## The project

CoWork OS is an Electron desktop app written in TypeScript: a Node main process, a React
renderer built with Vite, and a headless daemon and CLI that reuse main-process code.

| Path | Contents |
| --- | --- |
| `src/electron/` | Main process: agent runtime (`src/electron/agent/`), security (`src/electron/security/`), MCP client (`src/electron/mcp/`), IPC handlers (`src/electron/ipc/`) |
| `src/electron/agent/tools/` | Agent tools, one class per category, wired up in `src/electron/agent/tools/registry.ts` |
| `src/electron/preload.ts` | The `window.electronAPI` bridge between renderer and main process |
| `src/renderer/` | React UI |
| `src/shared/` | Types and constants both sides use; core types and `IPC_CHANNELS` are in `src/shared/types.ts` |
| `src/daemon/`, `src/cli/` | Headless daemon and the `cowork` CLI |
| `connectors/` | Standalone MCP connector servers |
| `resources/skills/` | Bundled skills |
| `scripts/qa/` | Repository checks and QA harnesses |

Background reading: `docs/architecture.md`, `docs/development.md`, `docs/access-profiles.md`,
`docs/security/security-model.md`, `docs/cli.md`.

Several core files run to tens of thousands of lines (`src/electron/agent/executor.ts`,
`src/electron/agent/daemon.ts`, `src/electron/agent/tools/registry.ts`,
`src/electron/ipc/handlers.ts`, `src/shared/types.ts`). Search them and read line ranges instead
of loading them whole. Put new logic in a focused module beside them, as the
`src/electron/agent/executor-*.ts` helpers do.

## Setup and running

- Use Node 24 (`.nvmrc`). Set up with `npm run setup`, not a bare `npm install`: `.npmrc` sets
  `ignore-scripts=true`, so a plain install skips Electron and native-module setup.
- `npm run dev` starts Electron and the renderer. If it stops on a missing Electron binary or a
  `better-sqlite3` load error, run `npm run setup:native` and retry.
- Check UI changes in the Electron app. `npm run dev:react` serves the renderer to a plain
  browser, where `window.electronAPI` does not exist, so most of the app misbehaves there.
- `npm run setup` installs the git hooks in `.githooks/`. The pre-commit hook scans staged
  changes for secrets and needs `gitleaks` on your PATH.

## Debugging a failure

For a runtime failure or unexpected app behavior (not docs, refactors or questions), read the dev
logs before guessing:

1. `logs/dev-latest.log` holds the last captured run (`logs/dev-latest.jsonl` has structured
   fields). Older runs are kept as timestamped `logs/dev-*.log` files.
2. If the logs are missing or older than the repro, capture a run with `npm run dev:log`. Plain
   `npm run dev` captures only when Settings > Appearance > Developer logging is on.
3. Quote the relevant lines with their timestamps. If there are no logs, say so and use other
   diagnostics.

## Before you push

While you work, run only tests covering the files you changed. Choose the verification path
based on the global Codex instructions.

- On a Mac with a global `Testing on this Mac` section, follow that section. Skip local
  `npm run verify`, full Vitest runs, lint and builds. Push the branch and check GitHub CI.
  If macOS testing is needed, manually dispatch the "macOS Tests" workflow for that branch.
- Elsewhere, run `npm run verify` before pushing. It checks formatting, lint, TypeScript,
  docs, renderer, web and connector builds, and the full test suite. If it fails, fix and
  rerun the failing checks first, then run `npm run verify` again.

For a change someone can see or run, also pick the matching check in `docs/live-checks.md`.
Screen tests need no lock: several sessions run them side by side, each from its own checkout. Never
wait for another session's run. Follow any global limits on local builds.

For faster loops use `npx vitest run <file>`, `npm run test:watch` (no skills precheck) and
`npm run fmt`. `npm run test` runs `npm run skills:check` first, so a broken bundled skill fails
the whole suite. For changes to tool policy, approvals, sandboxing, IPC or credentials, also run
`npm run qa:security:harness` (advisory; see `docs/security/security-harness.md`).

A `fix:` pull request needs a test that fails without the fix; `npm run qa:fix-has-test` checks it.
If a lint message names a guardrail, see `docs/guardrails.md`.

## Code conventions

These are not checked mechanically. Follow them in new and changed code.

- Main-process code logs with `createLogger("<Component>")` from `src/electron/utils/logger.ts`,
  not `console.log`. Older code still calls `console.*`; don't add more.
- The global `Any` alias (`src/shared/global-any.d.ts`) is for legacy boundaries only. It hides a
  missing `await`: after making a method async, search for calls through `as Any` or `require()`.
- Types and constants used by both main process and renderer go in `src/shared/`. Don't redefine
  them on one side.
- A lint suppression carries a comment saying why the rule doesn't apply.
- `npm run fmt` formats `src/` only. Many files elsewhere (for example in `scripts/`) are not
  formatted, so don't reformat a whole existing file there.
- Tests go in a `__tests__/` folder next to the code they test. Vitest also runs `tests/`.
- Path containment uses `isPathInside`, `isPathStrictlyInside`, `relativePathEscapes` or
  `isFilesystemPathInside` from `src/electron/utils/path-containment.ts`.

## Agent tools

- A tool category is a class in `src/electron/agent/tools/<name>-tools.ts` (for example
  `FileTools` in `file-tools.ts`), constructed with `workspace`, `daemon` and `taskId`, with a
  `static getToolDefinitions()` that returns `LLMTool[]`. Register it in `registry.ts`; the agent
  is never offered a class the registry doesn't import.
- Tool names are `snake_case`. A description says **when** to use the tool, not only what it does.
- A new tool needs a boundary class in `src/shared/tool-boundaries.ts` and a test in
  `src/electron/agent/tools/__tests__/`.
- Prefer a skill to a tool when existing tools can already do the work (see `CONTRIBUTING.md`).

## Security boundaries

- The registry runs every tool call through `evaluateToolPolicyPipeline` in
  `src/electron/agent/runtime/ToolPolicyPipeline.ts`. It combines `isToolAllowedQuick`
  (`src/electron/security/policy-manager.ts`), the workspace `tools.monty` policy
  (`src/electron/security/monty-tool-policy.ts`; decisions `pass`, `deny`, `require_approval`),
  permission rules and approvals. Don't add a route around it. If a tool needs new access, change
  the policy explicitly and explain why in a comment.
- Check file paths with `evaluateWorkspaceFilesystemAccess` in
  `src/electron/security/access-profile-paths.ts`, not with the legacy `unrestrictedFileAccess` or
  `allowedPaths` flags. It applies the access profile, symlink resolution and protected locations.
- `PROTECTED_FILESYSTEM_ROOTS` (OS directories) and `PROTECTED_WORKSPACE_SEGMENTS` (a workspace's
  `.cowork/policy/`, `.git/` and `.cowork/memory/transcripts/`) are denied for writes with reason
  `protected_path`, which no approval or rule can lift. Don't weaken either list.
- `checkProjectAccess` in `src/electron/security/project-access.ts` is a narrower check: whether
  an agent role may use a project under `.cowork/projects/` according to its `ACCESS.md`. Call it
  in addition to the filesystem evaluator, never instead of it.
- Agent-initiated commands run in a sandbox from `createSandbox()` in
  `src/electron/agent/sandbox/sandbox-factory.ts`, as `ShellTools` does. Don't spawn them with
  `child_process` directly. `src/electron/agent/sandbox/runner.ts` only keeps older callers working.
- Don't raise the Monty interpreter limits that `clampMontyLimits` enforces in
  `src/electron/sandbox/monty-engine.ts` (`maxDurationSecs`, `maxMemory`, `maxAllocations`)
  without a comment that explains the need.
- Encrypt credentials with `getSafeStorage()` from `src/electron/utils/safe-storage.ts`, usually
  through `SecureSettingsRepository` (`src/electron/database/SecureSettingsRepository.ts`), not
  with Electron's `safeStorage` directly. Never write a secret in plaintext to SQLite, logs, IPC
  responses or test fixtures, and flag any you find.
- Never use a Claude subscription token (`sk-ant-oat`) as a model credential. Create Anthropic
  clients with `createAnthropicClient` in `src/electron/agent/llm/sdk-loaders.ts`; any other client
  that may reach Anthropic calls `assertNotAnthropicSubscriptionToken` from
  `src/shared/anthropic-subscription-token.ts`.
- Claude Code runs only through `src/electron/agent/claude-code/`. Never read its credentials, add a
  sign-in for it, or start it without `admitClaudeCodeTurn`. Its permits come from a click in the main
  window, or from a Studio project where the person turned on `planStarts` (`ProjectPermit`, off by
  default, one for each turn). Never issue one anywhere else. The same holds for added agents.
- Agents the person added run only through `src/electron/agent/connected-agents/`. Never take a
  command for one from the renderer, answer it with an "always allow", or start it without
  `admitConnectedAgentTurn` and `resolveConnectedAgentAccess`. Only a program in
  `ASK_FIRST_PROGRAMS` (`src/shared/connected-agents.ts`) runs without Full access. Add one there
  only when the real program was seen to ask before every change, also against settings that allow
  everything (`scripts/qa/ask-first-agent.mjs`, `scripts/qa/ask-first-codex.mjs`), because nothing
  holds it to that. An agent from the public registry starts only from a launch that passed `launchSchema` in `registry.ts` there, and only when it is installed.
- Claude Code and Codex on the person's servers run only through `src/electron/studio/servers/`. A
  turn spends one `PersonPermit` from a click in the main window or one `ProjectPermit`. Never read
  or copy a sign-in there, pass an API key, or switch accounts automatically.
- Models on this computer run only through `src/electron/local-models/`. The window names a model by
  its catalogue id, never by a URL, path or option. Everything it downloads is pinned with a SHA-256
  in `reviewed-models.ts` there, and a model is offered only with a pass that
  `scripts/qa/local-model-tool-use.mjs` recorded; never write one by hand.
- Only `src/electron/studio/rentals/` may order or end a paid machine, and only for a request from the
  main window, or the ending the person agreed to when renting. Never give an agent a tool for it.

## IPC and the renderer

- IPC channel names are constants in `src/shared/`, most of them in `IPC_CHANNELS`. A few older
  channels in `src/electron/preload.ts` and `src/electron/gateway/router.ts` are string literals;
  don't add more.
- The renderer is untrusted. Validate every IPC handler argument in the main process, normally with
  a zod schema and `validateInput` from `src/electron/utils/validation.ts`, and check that task,
  workspace and path arguments belong to the caller.
- A new channel needs the constant, a main-process handler (new ones go in a focused file under
  `src/electron/ipc/`) and a method on `electronAPI` in `src/electron/preload.ts`.
- A window that accepted a session invite is a guest and may call only the channels in
  `src/electron/security/guest-ipc-allowlist.ts`; every other channel is the owner's. Add one there
  only when its handler checks the caller's membership, and give the reason.
- `webContents.send` drops an event for a guest window unless
  `src/electron/security/guest-event-allowlist.ts` lists its channel. Send events through it, not
  through a frame or `postMessage`, which that check does not cover.
- In the web build, `window.electronAPI` comes from `src/renderer/host/browser-host-bridge.ts`. A
  method it doesn't implement rejects with `UnsupportedBrowserHostMethodError`; handle that.
- The renderer may import types from `src/electron/preload.ts`. Runtime code both sides need goes
  in `src/shared/`, not in main-process modules.
- Styles are plain CSS: a stylesheet imported by its component, plus the theme in
  `src/renderer/styles/`; no CSS modules. Take colors from the custom properties in
  `src/renderer/styles/index.css` (for example `--color-bg-primary`).
- A screen that has moved to the text catalogs in `src/renderer/i18n/en/` reads its text with
  `useText`: change or add its text there, not in the component. Other screens still have plain
  English in JSX. See "Interface text and languages" in `docs/development.md`.
- Sidebar notices (tips, feature discovery, setup nudges) go in `SIDEBAR_NOTICES` in
  `src/renderer/components/sidebar/SidebarNotices.tsx` (see `docs/sidebar-notices.md`). Don't add
  other sidebar banners.

## Connectors

- A connector is a standalone stdio MCP server in `connectors/<service>-mcp/` with its own
  `package.json`, `tsconfig.json` and a single-file `connectors/<service>-mcp/src/index.ts`. Start
  from `connectors/templates/mcp-connector/`; the contract is in `docs/enterprise-connectors.md`.
- Add every new connector to the `build:connectors` script in `package.json`. Nothing else
  compiles it, and the Linux server package takes its connector list from that script.
- Connectors read credentials from environment variables and never log token values. OAuth runs in
  the main process (`src/electron/mcp/oauth/`), not in the connector.
- Built-in connector metadata (`ConnectorCapability`, `Tier1IntegrationProvider`) is in
  `src/electron/mcp/connectors/capabilities.ts`.

## Skills and docs

- Bundled skills live in `resources/skills/`: a `<name>.json` manifest, usually with a
  `<name>/SKILL.md` folder. Quality rules are in `docs/skills-quality-spec.md`.
- After adding or removing a bundled skill, MCP registry entry, gateway channel or native
  integration, run `npm run connectors:inventory`. Don't hand-edit connector counts in docs.
- Call a feature "Implemented" in docs only when the doc names the test or fixture that proves it
  (`docs/documentation-maintenance.md`).

## Database changes

- For a schema or migration change, test upgrading a database created by the previous release,
  not only a fresh install.
- Fix a broken migration in code. Never tell users to delete their database or app data.

## Local test execution defaults

These apply to every agent working on this repository, including delegated ones.

- Use readable script files and standard CLI commands for test execution. Avoid base64/hex-encoded
  executable payloads, `eval`, and dynamically decoded code by default. Encoded strings used only
  as test data are allowed.
- Bind local test, mock, and fixture servers explicitly to `127.0.0.1` (or `::1` when testing IPv6
  loopback), and use loopback URLs for requests. Do not omit the bind address or bind to
  `0.0.0.0`, `::`, or a LAN address by default.
- Executing encoded commands or exposing a test server beyond loopback requires explicit
  authorization for the specific security test and its scope. On a managed device, use an
  IT-approved environment or test window for tests intended to trigger security detections. A
  general request to fix or test code does not authorize these exceptions.
- On a Mac, never put a program, a generated script or an agent's throwaway home in the system's
  temporary folder (`$TMPDIR`, `/var/folders`, `/tmp`): antivirus software stops at files that are
  written and run there. Vitest already uses `cowork-qa-tmp` beside the main checkout. A Node
  test or script calls `useQaTemp()` from `scripts/qa/qa-temp.mjs` first. For a one-off command,
  set `TMPDIR` to that folder.
- Record the readable command and server bind address in verification evidence, and clean up only
  the test processes started for the task.

## Pull requests and releases

- One change per PR. Stage only the files you changed; the working tree may hold someone else's
  uncommitted work.
- CI's Regression Policy Gate treats a PR whose title or body says "hotfix", "outage" or
  "production failure" as an incident fix and fails it unless it adds or updates a case in
  `scripts/qa/eval-cases/*.json`. Use those words only for real incidents.
- A pushed `v<version>` tag matching `package.json` starts `.github/workflows/release.yml`, which
  tests, builds, smoke-tests and publishes to npm through trusted publishing (OIDC). Don't run
  `npm publish` locally. Maintainer steps, including recovery, are in `docs/development.md`.
- The Pulse collector (`services/pulse-worker/`) is a separate production service. Don't deploy
  it, rotate its secrets or write to its data unless asked (`services/pulse-worker/README.md`).
