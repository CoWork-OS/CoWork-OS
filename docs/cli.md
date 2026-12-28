# CoWork OS CLI

CoWork OS is now both a desktop app and a terminal agent surface. The desktop GUI remains the primary operator console for agents, artifacts, approvals, automations, Mission Control, and settings. The `cowork` command adds a fast local command-line entrypoint for starting work without opening a separate Control Plane session.

## What `cowork` Runs

The CLI has two local modes plus local management commands:

- `cowork` opens an interactive terminal UI with the CoWork welcome panel, command shortcuts, local workspace/provider status, and a prompt for task input.
- `cowork run "<task>"` runs a one-shot local task and streams the result back to the terminal.
- Commands such as `cowork status`, `cowork sessions list`, `cowork tools list`, `cowork mcp list`, `cowork backup create`, and `cowork security audit` read or update the same local settings/database used by the desktop app.

By default, these local modes do **not** require `COWORK_CONTROL_PLANE_TOKEN`. They use the same local CoWork profile, database, provider settings, workspaces, skills, and MCP connector configuration that the desktop app uses.

Remote Control Plane mode is explicit:

```bash
cowork run "summarize the active project" --remote
```

For [team rooms](remote-access.md#team-rooms) with external access enabled, use the connected Control Plane to read public messages, wait for updates, post or check delivery. Use the same UUID as the retry key if a response is lost. For moderated rooms, connect to the owner.

```bash
cowork room read <room-id> "release" --remote
cowork room wait <room-id> <last-message-id> --remote
cowork room post <room-id> <retry-key> "Review complete" --remote
cowork room receipt <room-id> <retry-key> --remote
```

Use `--remote` only when you intentionally want the CLI to call a running remote Control Plane endpoint. In that mode, configure `COWORK_CONTROL_PLANE_URL` and `COWORK_CONTROL_PLANE_TOKEN`, or pass the equivalent CLI options.

## CoWork Pulse controls

These commands operate on the selected local profile. Pulse is off by default; `pulse` is an
alias for `telemetry`.

```sh
cowork telemetry status
cowork telemetry show
cowork telemetry on
cowork telemetry off
cowork telemetry send
cowork telemetry reset --yes
cowork telemetry delete --yes
```

`show` prints a queued aggregate or a preview; `send` still requires full-day consent and does
not force an ineligible day to upload. `off` discards queued packages but does not delete remote
data or abort a request already running. `reset` creates a new identity without removing old
remote rows and loses the old deletion token. Use `delete` before reset if you want the previous
identity's data removed. Successful `delete` removes remote rows and disables Pulse locally;
failed deletion retains local state for retry.

See [CoWork Pulse](cowork-pulse.md) for fields, destination, daily timing, and known limitations.

## First Run

Install globally from npm:

```bash
npm install -g cowork-os
cowork
```

On Linux x64 without Node.js, npm or Electron, such as a container or a CI job, unpack the standalone package from the [GitHub release](https://github.com/CoWork-OS/CoWork-OS/releases). It has its own Node.js and needs only glibc 2.34 or later (Ubuntu 22.04, Debian 12, RHEL 9):

```bash
tar -xzf cowork-os-cli-linux-x64-v<version>.tar.gz
cowork-os-cli-linux-x64-v<version>/bin/cowork --version
```

The Monty script tools (`monty_run` and the other `monty_` tools) need glibc 2.38 (Ubuntu 24.04, Debian 13). On an older system they return an error, and a workspace with a `.cowork/policy/tools.monty` policy refuses every tool call, because the policy cannot be checked.

`bin/cowork` can be linked from a folder on your PATH. The package holds the command line with its skills and connectors, not the desktop app, the daemon or a browser for browser automation. In a container that is itself the boundary, `cowork run` with `--access-profile full_access` runs commands directly; see [Access profiles](access-profiles.md).

From a source checkout:

```bash
npm run setup
npm run build:cli
cowork
```

The source launcher can build missing CLI artifacts automatically, but `npm run build:cli` is the fastest explicit path when iterating locally.

If you have already configured providers in the desktop app, `cowork` should pick them up. On macOS and Windows, the CLI prefers the bundled Electron runtime in `ELECTRON_RUN_AS_NODE=1` mode for local commands. That gives terminal commands normal stdout/stderr while preserving the Electron/Node ABI required by native modules and encrypted desktop settings. If Electron is unavailable, the CLI can fall back to the Node runner, but OS-encrypted desktop credentials and native modules may not be readable from that fallback process.

## Commands

```bash
cowork
cowork run "who are you?"
cowork run "inspect this repo and list the riskiest files" --workspace /path/to/repo
cowork run "inspect this repo" --access-profile ask_for_approval
cowork run "run the trusted local build" --access-profile full_access
cowork run "return a compact status report" --json
cowork run "draft the board deck" --provider openrouter --model moonshotai/kimi-k3
cowork providers list
cowork providers configure openai --model gpt-5.5
cowork providers fallback list
cowork workspace list
cowork sessions list
cowork sessions export <sessionId> --output session.json
cowork logs latest
cowork tools list
cowork mcp list
cowork mcp serve --memory
cowork memory search "release checklist" --json
cowork skills audit
cowork models list
cowork backup create --output cowork-backup.json
cowork backup restore cowork-backup.json --dry-run
cowork import --from hermes --dry-run
cowork import --from openclaw --with-secrets --workspace-id <workspaceId>
cowork security audit
cowork security status --refresh
cowork security findings
cowork security finding <findingId> acknowledged
cowork security decisions
cowork security inventory --refresh
cowork security scan
cowork security check-rules
cowork security hooks status codex
cowork security hooks install codex --yes
cowork security case build incident-123 --task-id <taskId>
cowork security prune --yes
cowork prompt-size "estimate this prompt"
cowork completions zsh
cowork dashboard status
cowork web
cowork web link
cowork web status
cowork web sign-out
cowork tail <taskId>
cowork approvals
cowork run "run this on the remote node" --remote
cowork --help
```

`cowork web` opens the desktop app in your default browser, signed in with a one-use link from the running CoWork host. Turn the browser app on first in **Settings > Remote Access > Web Access**. `cowork web link` prints the link instead, for another device; `status` and `sign-out` show and end browser sessions. See [Browser application preview](browser-preview.md).

Interactive mode accepts free-text tasks and slash commands:

- `/doctor` checks runtime, database, workspace, provider, and local CLI readiness.
- `/providers list` shows locally configured model routes.
- `/providers configure <provider>` saves common provider settings locally through the same encrypted settings store used by the desktop app.
- `/workspace list` shows known local workspaces.
- `/workspace use <path>` sets the working workspace for the session.
- `/exit` leaves the CLI.

### Choosing the model for one run

`cowork run` uses the global default model unless you pick one for that run:

```bash
cowork run "draft the board deck" --provider openrouter --model moonshotai/kimi-k3
cowork run "draft the board deck" --model gpt-6-sol
cowork run "draft the board deck" --provider ollama
```

The choice is pinned to that task only, the same way the model picker in an open conversation pins it, so the global default stays unchanged and several runs can use different models at the same time. `--model` alone uses the current provider; `--provider` alone uses the model saved for that provider. The run stops before the task is created if the provider is unknown, not configured, or would not accept the model, instead of quietly running on the global model. The resolved model is printed as `Model for this run: <provider>/<model>` (a `task_model` event with `--json`).

With `--remote`, `--model` is required and the remote node resolves the pin against its own settings. If that provider is not configured on the node, the task runs on the node's global model and logs a warning.

These flags set how the run calls its model. They apply to that task and its sub-agents on the same model, and are dropped if the conversation later moves to another model:

| Flag | What it does |
| --- | --- |
| `--effort <level>` | Asks the model for this reasoning effort: `none`, `low`, `medium`, `high`, `xhigh`, `max`, `ultra` or `extra_high`. A custom OpenAI-compatible endpoint gets the level as `reasoning_effort`, exactly as written (`extra_high` goes out as `xhigh`); without the flag such an endpoint gets no effort, because some servers reject the field. Not available for Ollama and Mixture-of-Agents presets. |
| `--context-window <tokens>` | The model's context window. Use it for a model CoWork does not know, which is otherwise treated as having 100,000 tokens. |
| `--max-output-tokens <tokens>` | The output limit of each model call, up to what the model allows. |
| `--replay-reasoning` | Sends the model's earlier `reasoning_content` back with the conversation on Chat Completions endpoints that expect it. |

```bash
cowork providers configure openai-compatible --base-url http://127.0.0.1:8000/v1 --model my-model
cowork run "fix the failing test" --provider openai-compatible --model my-model \
  --effort high --context-window 262144 --max-output-tokens 65536 --replay-reasoning
```

An unreadable value stops the run before the task is created.

### Recording a run as a trajectory

`--trajectory <file>` writes what the agent did to a JSON file in the
[Agent Trajectory Interchange Format](https://github.com/laude-institute/harbor/tree/main/src/harbor/models/trajectories)
(ATIF v1.7), which evaluation tools can read:

```bash
cowork run "fix the failing test" --trajectory logs/trajectory.json
```

Each model reply is one step with its text, tool calls, tool results, token counts and cost. Sub-agents are nested trajectories, linked from the tool call that started them when that call reports the sub-agent's task. The model's private reasoning is not included. The file is replaced as a whole about once a second while the task runs and once more at the end, so a run that is stopped leaves the last complete version. It holds the prompt and tool output, so treat it like the conversation itself. A path that cannot be written stops the run before the task is created. The flag records local runs, including `--detach`; it is not available with `--remote`.

### Keys from a password manager

Provider keys and MCP connector secrets saved as password manager references (`op://`, `bws://`,
`bw://`) work in `cowork run` too; see
[Keys from a password manager](providers.md#keys-from-a-password-manager). Tokens saved in the
desktop app's **Settings > Security > Secrets > Password Managers** apply to the CLI. Without
them, `cowork run` reads `OP_SERVICE_ACCOUNT_TOKEN` (or an `op` session), `BWS_ACCESS_TOKEN`
and `BW_SESSION` (from `bw unlock --raw`) from its environment; a Bitwarden unlock in the
desktop app does not carry over to the CLI. `cowork providers list` marks keys that come from a
vault, for example `key from 1Password`.

### Saving a provider key

`cowork providers configure <provider>` takes the API key from `--api-key`, or from the provider's
environment variable when the flag is absent: `OPENAI_API_KEY`, `OPENAI_COMPATIBLE_API_KEY` and so
on. Prefer the environment variable on a shared computer. A key typed after `--api-key` stays in
your shell history, and other local accounts can see it in the process list while `cowork` runs.
The local runner that saves the key receives it on stdin, never as an argument.

### Access Profiles

`cowork run` uses the same access-profile resolver as the desktop app. Select a built-in profile or
an administrator/workspace-defined custom id with `--access-profile`:

```bash
cowork run "review the repository" --access-profile ask_for_approval
cowork run "run the local test suite" --access-profile approve_for_me
cowork run "perform this trusted local maintenance" --access-profile full_access
cowork run "inspect the bounded project" --access-profile review-repository
```

The profile controls sandboxing, approval and reviewer behavior, command-tool availability,
filesystem roots/rules, and network/domain policy. `--remote` sends the requested id to the target
Control Plane, where it is resolved and enforced using that node's settings and administrator
policy. Credentials and local browser sessions are not transferred by selecting a profile.

Within a named profile's granted boundary, reads, edits, and sandboxed local commands run without
approval prompts. An exception requests only the additional authority it needs. A profile with
`approval: never` denies missing authority without waiting; it does not disable the sandbox.

Local CLI tasks share the desktop Jev settings and decision ledger. When Active
JEV harness mode reviews a headless task, it cannot open an interactive
approval prompt. A task started with an explicit non-interactive profile such
as `--access-profile full_access` proceeds only when the exact operation is
already authorized; a concerning Jev observation is recorded in the policy
trace and does not create a second approval request. Missing authority,
hard policy, security, protected-path, network, and operating-system consent
requirements still fail closed. See [Jev Decision Support and Harness](jev.md)
for the full decision and telemetry contract.

`--permission-mode` remains available for older integrations and maps to the legacy compatibility
path. `--shell` is also retained as a compatibility alias and maps to the bounded
`ask_for_approval` profile; it is not an unrestricted shell switch. Prefer `--access-profile` for
new scripts.

A local `cowork run` checks the profile before it creates the task. An id that doesn't exist, or a
profile whose inheritance doesn't resolve, stops the run with exit code `1` and a message that lists
the profiles that exist. Custom profiles are created in the desktop app under
**Settings > Security > Permissions**. The check also covers the default profile a run
inherits when it doesn't name one.

If a profile is missing, invalid, or unavailable on a `--remote` target, or is deleted after the task
starts, the task fails closed with a read-only unavailable profile and pauses for user action; a
local `cowork run` then stops with exit code `3`. A later approval cannot widen that profile. See
[Access Profiles](access-profiles.md) for the full field reference and migration contract.

`cowork approvals` displays the pending request details and its `--revision-hash` value. Review those details, then run `cowork approve <approvalId> --revision-hash <displayed-hash>` or `cowork reject <approvalId> --revision-hash <displayed-hash>`. The hash is required for both decisions; changed requests require a fresh review. Remote responses report success only when the server confirms `handled` or `duplicate`.

`approve` and `reject` use a local desktop handoff by default. The CLI sends the response to the already-running CoWork OS app through the app's single-instance bridge, so the live task runtime can wake and continue without Control Plane. If no desktop app is running, open CoWork OS and retry, or use `cowork approve <approvalId> --revision-hash <displayed-hash> --remote` / `cowork reject <approvalId> --revision-hash <displayed-hash> --remote` against a running Control Plane target.

### Local Management Commands

These command groups are local-first and do not require a Control Plane token:

- `cowork version` and `cowork status` show installed runtime, provider, workspace, task, MCP, and tool readiness.
- `cowork sessions ...` manages local task lineages. Rename/delete/prune use CLI metadata; delete and prune require `--yes` and archive sessions from CLI lists instead of deleting task history.
- `cowork logs latest|tail|grep` reads local developer logs when developer logging has captured them.
- `cowork tools list|info|enable|disable` updates built-in tool category or per-tool settings.
- `cowork tools auto-approve run_command on|off` lets shell commands run without asking, in every run that uses the same data folder. The command prints the folder it changed; the desktop app may use another one. Use it for unattended runs under Full access in a disposable container, where `rm` is otherwise refused because nobody can approve it: Full access has no sandbox, so `rm` can then reach any file your account can delete. The desktop switch **Auto-approve safe commands** does not cover `rm`; switching it off also withdraws the `rm` permission given here. [Irreversible commands](permission-system.md#irreversible-commands) still need consent, and guardrails still block commands such as `sudo` and `mkfs`.
- `cowork tools auto-approve analyze_image on|off` lets a task look at pictures (`analyze_image`) and PDF pages (`read_pdf_visual`) without asking, in every run that uses the same data folder. Each one is sent to your model provider. An unattended run is not offered these tools while this is off, because nobody can answer the question. It covers no other tool that sends files out. Under Full access it also covers files outside the workspace. The command prints the folder it changed; the desktop app may use another one and has its own switch for the same setting, **Look at pictures and PDF pages without asking**. See [Looking at pictures and PDF pages](permission-system.md#looking-at-pictures-and-pdf-pages).
- `cowork mcp list|add|remove|enable|disable|test` updates local MCP server settings.
- `cowork mcp serve --memory [--workspace <id|name>] [--history]` runs a read-only MCP server over stdio that gives coding agents and other MCP clients CoWork's memory: `memory_search`, `memory_read`, `memory_sources`, and the `cowork-memory://MEMORY.md` resource. Without `--workspace` it shares global memory only; with it, that workspace's memory too. `--history` adds `history_search` over in-app browsing history, only while Context awareness is on (Awareness watches the browser and private mode is off). Private items, commitments, contact and task notes, bot and swarm notes, past conversations and remote linked sources are never shared, and every call is recorded in the activity feed with the client and tool, never the query. Add it to a client as a stdio server with the command `cowork` and the arguments `mcp serve --memory`. For HTTP clients, create a token in **Settings > Memory > Memory for other agents**. See [Linked memory](linked-memory-design.md#5-outbound-cowork-memory-for-other-agents).
- `cowork memory search "<text>" [--workspace <id|name>] [--limit <n>] [--json]` searches the same read-only memory from the shell. `--json` prints `{ query, lanes, hits: [{ ref, lane, title, snippet, score, kind?, from? }], unavailable? }`.
- `cowork skills list|info|audit` inspects locally registered skills.
- `cowork models list` shows the current provider model list and stored model presets.
- `cowork providers fallback list|add|remove` manages global provider fallback routes.
- `cowork backup create|restore` exports local workspaces, recent task metadata, provider settings, tool settings, MCP settings, and skills. Task content, approval payloads, and MCP secrets are redacted unless `--include-secrets --yes` is passed. Restore previews are safe with `--dry-run`; actual restore requires `--yes`, validates settings, restores settings only, and keeps restored MCP servers disabled until re-enabled.
- `cowork import --from hermes|openclaw|claude-code|cursor [--dry-run] [--with-secrets] [--workspace-id <id>]` brings a Hermes Agent, OpenClaw, Claude Code or Cursor setup into this profile: persona, memory, skills, model choice, chat channels, the command allowlist and scheduled jobs. `--dry-run` lists every item as ready or skipped (with the reason) and writes nothing. API keys and bot tokens are left out unless `--with-secrets` is passed; they are then stored encrypted. Scheduled tasks and workspace instructions need `--workspace-id` and arrive paused. Quit the desktop app before importing scheduled tasks from the CLI, or use Settings > Storage & Data > Import. See [Migrating from Hermes](migrating-from-hermes.md), [Migrating from OpenClaw](migrating-from-openclaw.md) and [Importing from Claude Code and Cursor](migrating-from-claude-code-and-cursor.md).
- `cowork security audit` checks local provider/tool/permission posture. Warnings return a non-zero exit code so CI can fail on risky local settings.
- `cowork security rules list|remove` inspects or removes workspace permission rules. Removal requires `--yes`.
- `cowork security status|findings|finding|decisions|inventory|scan|check-rules|hooks|case|prune` operates the optional Numbat agent-security runtime. Mutating operations require `--yes` where shown by `cowork security --help`.
- `cowork prompt-size` and `cowork prompt-preview` provide quick prompt diagnostics.
- `cowork completions zsh|bash|fish` prints shell completion snippets.
- `cowork dashboard` and `cowork open task <taskId>` launch the desktop app/deeplink without using the Control Plane.
- `cowork pact status|discover|send|grants|disconnect|authorizations|authorization|conversation|receipt` talks to business agents over [PACT](pact.md) as the profile owner. `send` needs `--yes` to confirm a change; a pending sign-in prints the business's own login link.
- `cowork agent-card` prints CoWork's own [agent card](agent-card.md) for this profile; `cowork agent-card publish on|off` serves it, or stops serving it, at `/.well-known/agent-card.json` on the Control Plane.
- `cowork tasks plan --estimate "task prompt" [--model <id>]` estimates a task's cost and duration from this profile's recent tasks on the model, in the prepared-change shape (`kind`, `summary`, `estimatedCost`, `currency`, `estimatedDurationMs`). The prompt is not analysed; with fewer than 3 past tasks it says there is not enough history.

`cowork handoff export <managedSessionId>` (or `--task <taskId>`) prepares a [handoff package](managed-agents.md#durable-session-handoffs). Keep the original and copy the folder into the destination workspace under `.cowork/handoffs/`. Run `cowork handoff import <package> --environment <environmentId> --dry-run` there. Add `--agent <agentId>` to choose a destination agent. The preview lists the exact files and versions without writing anything. Replace `--dry-run` with `--expect-review <digest>` to import the reviewed plan. Use Desktop or the headless Electron daemon for these commands. The standalone Node daemon lacks the managed-session Control Plane methods. Check the destination receipt, rerun tests and review pending approvals again. Checksums cannot verify who prepared a package.

`cowork drill interrupt <fixture>` is the interrupt drill: start a task, stop it halfway, and print what actually changed. The report lists the task's contract requirements with their status, the files it changed, the calls that were running at the stop with their outcome (`unknown` means check before retrying; the idempotency key is shown), the waits still open, and the `cowork handoff` commands to resume elsewhere. A fixture is a JSON file, or a name under `scripts/qa/drills/` in a checkout. By default the drill replays the fixture's recorded events without the app and checks them against its `expected` block (exit 1 on any difference); `stop-in-flight` is the one shipped. `--live [--workspace <id>] [--timeout-ms <ms>]` runs the fixture's prompt as a real task through the desktop Control Plane, stops it after `interruptAfterToolCalls` tool calls, and reads back the contract (`workSession.contract.get`) and the replay evaluation; add `--check` to compare it with `expected` too. `--json` prints the report as JSON.

## Task results and exit codes

A local `cowork run`, `cowork tasks attach <taskId>` and remote follow commands report the recorded outcome for the current run. When following a run, treat a final `task_outcome` event as authoritative. A previous turn, tool or step can finish while the task is still running.

| Result | Exit code |
| --- | --- |
| Completed with all requirements met | `0` |
| Partly done, including usable output with work remaining | `1` (previously `0`) |
| Failed, cancelled, timed out, interrupted run, or required verification failed or unavailable | `1` |
| Needs attention, including an uncertain change requiring inspection | `3` |
| CLI process interrupted | `130` |
| Older completed task without a recorded outcome | `0` for compatibility, shown as unverified |

In plain text, the final line gives the result, such as **Completed** or **Partly done**. A final summary that repeats the answer you just saw is displayed only once.

With `--json`, read the JSONL stream from stdout. Diagnostics and first-launch build messages go to stderr. The stream retains individual message and summary events even when their text matches. Local runs and local or remote attachments end the stream with a record like this one. Check `successful` before starting dependent work. Older unverified results set it to `false`. A timeout or client interruption does not prove that outstanding work stopped. Inspect the task before retrying a change.

```json
{"type":"task_outcome","taskId":"example","status":"completed","terminalStatus":"partial_success","outcome":"partial","label":"Partly done","successful":false,"exitCode":1,"nextAction":"review","guidance":"Review the available work and remaining steps."}
```

Submission-only commands acknowledge creation with `0` once they have a task ID. These include `--detach`, `cowork run --remote --no-follow` and `cowork run --remote --json`. A missing confirmation returns `1`. If you see `submission_unconfirmed`, check the task list before retrying. The task might already exist.

Use `cowork tasks attach <taskId> --remote --json` to follow the submitted task. The remote follower reconnects using read requests and checks the latest stored run without submitting the work again. Attachment preserves the original JSON history. If a limited page leaves out the current answer or contains only a preview, the CLI can emit a separate `result_summary` from the saved task. A shortened event can stand in for the full text only when the run ID and answer digest match. A readable answer can still have a failed verification. Check the final `task_outcome` before using it.

To check this behavior in a source checkout, build the CLI and Node daemon and run `node scripts/qa/smoke-remote-outcomes.cjs`. It starts a disposable daemon and a synthetic model on `127.0.0.1`, checks a real file write against a false completion claim, then interrupts the CLI and verifies that the remote task continues. It uses a temporary workspace and profile.

After a full build, `npm run qa:outcomes:cli` checks the JSONL stream and actual process exit codes for all stored outcome cases through both local and remote attachment. It uses a disposable profile. On macOS, the local runner starts Electron in the background.

Interactive runs keep waiting through a sign-in. Use `--exit-on-input` to stop with code `3` at a pause that needs a person, such as a question for you. The CLI prints a `needs_user_action` event with the reason. A local unattended PACT sign-in also yields code `3`. Resume with `cowork pact authorization wait <id>`. Automatic verification and live approval requests keep waiting.

CoWork works through a plan step by step, and a single step gets up to 15 minutes (45 for deep work) and 32 model turns. A step that reaches the time limit sums up its work and ends the run; one that reaches the turn limit is continued once. For long work that is hard to split, `cowork run --no-step-limit` removes both limits, so one step may take as long as the task. The limits of the whole task still apply (2,000 turns and the token and cost limits in **Settings > Security > Safety Limits**), and so does `--timeout-ms`. Sub-agents keep the standard step limits.

Processes the agent started in the background, such as a dev server, stop when the run ends. `cowork run --keep-background` leaves them running instead, on macOS and Linux. On stderr, the CLI names each process it stops or leaves running and says how to stop the ones it left. Processes in a sandbox always stop with the run, and so does everything when you interrupt the run or it reaches `--timeout-ms`.

Use `cowork run --timeout-ms <ms>` to bound the local wait. On timeout, the runner requests cancellation and exits with code `1`. Combine it with `--exit-on-input` for unattended runs.

## Runtime Model

The CLI is not a separate product backend. It is another surface over the same local runtime contracts:

- `bin/cowork-cli.js` resolves the installed package, ensures CLI build output exists, and launches the TypeScript-compiled CLI.
- `src/cli/main.ts` owns argument parsing, the interactive terminal UI, slash commands, local diagnostics, and remote-mode dispatch.
- `src/cli/direct-run.ts` owns one-shot local execution and local management commands when the CLI runs with the bundled Electron-as-Node runtime.
- `src/electron/main.ts` supports `--cowork-cli-direct-run`, a hidden app-entry mode retained for packaged app-entry compatibility, plus a single-instance approval handoff for local approval responses.

Local one-shot execution initializes the database, settings, provider routing, workspace resolution, skills, MCP servers, and agent daemon, then creates a task and waits for completion. The CLI daemon disables startup recovery for that process so it does not recover, resume, or rewrite GUI-owned tasks while the desktop app is also running.

Interactive `cowork` and local `cowork run` can be used while the GUI is installed and already configured. They share local profile state, but each CLI task is still a distinct task run with its own terminal output.

A local `cowork run` runs its task in a separate runner process. A `SIGTERM` or `SIGHUP` sent to the `cowork` process alone is passed on to the runner, which cancels the task, shuts down and exits with code `130`; `cowork` then exits with the same code. Ctrl+C in a terminal already reaches both. `SIGKILL` can't be passed on, so to force-stop a run, kill its whole process group (`kill -KILL -- -<pgid>`). A `--detach` runner is meant to outlive `cowork`; stop it with `cowork tasks cancel <taskId>`.

### Agent Security Commands

Numbat agent security is disabled by default. Configure it in **Settings > Security > Organization > Agent Security** or through the admin policy before expecting scans or enforcement decisions. Local commands use the desktop profile; add `--remote` only for an intentional Control Plane call, where state-changing operations require admin scope.

`status`, `findings`, `decisions`, and `inventory` are inspection commands. `scan` and `check-rules` run bounded checks. Finding-state changes, hook installation/removal, case-bundle creation, and retention pruning are explicit operator actions. Case verification checks the bundle manifest and checksums without changing runtime policy.

See [Agent Security with Numbat](agent-security-numbat.md) for policy defaults, rule provenance, failure behavior, retention, external hook constraints, and troubleshooting.

## Security And Credentials

- Local CLI mode keeps provider credentials and task data on the machine, following the desktop app's local-first model.
- Normal local CLI use does not need a Control Plane token.
- `--remote` is the token-gated path and should be treated like any other remote device operation.
- `--json` emits structured JSONL events for machine consumers without exposing hidden reasoning.
- Numbat decisions are an additional restriction layer. They cannot grant a permission, suppress an approval, or weaken sandbox and network controls.
- Access profiles are resolved before the CLI task starts. A profile can be constrained by admin
  policy, hard guardrails, protected paths, and export/location consent; CLI mode does not bypass
  those boundaries.
- Set `COWORK_CLI_DEBUG=1` when you need verbose local runtime diagnostics.

## Troubleshooting

If `cowork` reports missing CLI runtime output, run:

```bash
npm run build:cli
```

If `cowork run` prints `Missing token`, check whether `--remote` was passed or a remote alias is being used. Local one-shot tasks should run without a Control Plane token.

If the CLI cannot see providers already configured in the desktop app, confirm the same install/profile is being used and try:

```bash
COWORK_CLI_DEBUG=1 cowork run "who are you?"
```

If the hidden Electron runner is unavailable in a source checkout, build the app-entry artifacts:

```bash
npm run build:electron
npm run build:cli
```

See [Troubleshooting](troubleshooting.md#cowork-cli-issues) for failure-specific recovery steps.
