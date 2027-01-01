# Security Model

CoWork OS implements a layered security model with multiple defense mechanisms.

## Architecture Overview

```
+------------------------------------------------------------------+
|                        User Interface                             |
+------------------------------------------------------------------+
|                    Channel Security Layer                         |
|  [Pairing Mode] [Allowlist Mode] [Open Mode]                     |
|  [Context Policies: DM vs Group]                                  |
+------------------------------------------------------------------+
|                    Policy Manager Layer                           |
|  [Access Profiles] [Layered Permission Engine]                   |
|  [Tool Groups] [Blocked Patterns] [Mode Defaults] [Rule Sources] |
+------------------------------------------------------------------+
|                    Encrypted Storage Layer                        |
|  [OS Keychain] [AES-256 Fallback] [Integrity Checksums]          |
+------------------------------------------------------------------+
|                    Sandbox Layer                                  |
|  [macOS sandbox-exec] [Docker Containers] [Process Isolation]    |
+------------------------------------------------------------------+
|                    Filesystem Layer                               |
|  [Workspace Boundaries] [Protected Paths] [Profile Roots/Rules]   |
|  [Legacy Allowed Paths for Unprofiled Tasks]                     |
+------------------------------------------------------------------+
```

## Channel Security

### Security Modes

CoWork OS supports three security modes for external channels (Telegram, Discord, etc.):

| Mode          | Description                         | Use Case                      |
| ------------- | ----------------------------------- | ----------------------------- |
| **Pairing**   | Users must enter a 6-character code | Recommended for most cases    |
| **Allowlist** | Only pre-approved user IDs allowed  | Enterprise deployments        |
| **Open**      | Anyone can interact                 | Trusted private channels only |

### Context Policies

Different security settings can apply to DMs vs group chats:

- **DM (Direct Messages)**: Capabilities allowed by the target workspace's access profile
- **Group Chats**: The target profile plus additional memory/tool restrictions by default

This treats group messages as higher risk than direct messages, where shared context could expose sensitive data.

## Policy Manager

The policy manager implements a **layered permission engine** with hard-stop precedence. The
task-level contract is documented in [Access Profiles](../access-profiles.md).

### Access Profile Resolution

Before an individual tool request is evaluated, CoWork resolves the explicit task profile or the
configured default, validates inheritance, applies administrator constraints, and projects the
effective profile onto the task workspace. A missing or invalid named profile becomes an
unavailable read-only profile and fails closed. The later request-level layers cannot widen that
profile boundary.

### Layer 1: Global Guardrails

Dangerous patterns that are always blocked:

- `sudo` - Privilege escalation
- `rm -rf /` - Destructive deletions
- `curl | bash` - Remote code execution
- Fork bombs, disk formatting commands

### Layer 2: Workspace Permissions

Per-workspace controls:

- **Read**: Allow reading files
- **Write**: Allow creating/modifying files
- **Delete**: Allow file deletion
- **Command tools**: Derived from the selected access profile; the legacy `shell` bit is consulted
  only for unprofiled compatibility tasks
- **Network**: Allow network-capable tools to run at all

These remain coarse capability gates. They do not replace explicit rules, workspace policy files, or
mode defaults. A workspace with `network: true` can still require approval for export-sensitive
requests, and a workspace with `network: false` blocks both ordinary web access and outbound export.

### Layer 3: Context Restrictions

Based on message context (private/group/public):

- Memory tools denied in group contexts
- Clipboard access denied in shared contexts

### Layer 4: Tool-Specific Rules

Individual tool permissions and approval decisions:

- Named profiles evaluate the concrete operation and boundary; in-scope local mutations can run
  without an approval lifecycle, while protected, external, sensitive, or explicitly-asked
  operations still require consent or a denial
- Command tools may prompt, auto-review, or run without a prompt according to the selected profile;
  a separate shell toggle is not part of new-task configuration
- Domain-scoped rules can allow or deny `web_fetch` / `http_request` per destination
- Exact reasons and matched scopes are surfaced in the prompt when available

### Layer 5: Legacy Permission Modes And Fallback

After the access profile is applied, a legacy permission mode and the denial fallback tracker may
provide compatibility defaults for the individual decision:

These mode descriptions apply to older profile-less tasks and compatibility callers. New tasks
with a named access profile use the boundary rules above instead of translating the profile into a
legacy prompt category.

- `default`, `plan`, `accept_edits`, `dangerous_only`, `dont_ask`, and `bypass_permissions` define baseline behavior
- `dangerous_only` is the middle ground between `accept_edits` and full autonomy: it auto-allows safe reads, edits, and a conservative read/test shell subset, while still prompting for destructive actions, privacy-sensitive non-workspace access, MCP/external side effects, and ambiguous shell commands
- `dont_ask` and `bypass_permissions` no longer suppress `data_export` prompts
- soft denials can escalate to a direct prompt after repeated hits
- hard guardrails and explicit deny rules are never bypassed

## Outbound Data Movement

CoWork now models outbound transfer separately from generic network reads.

### Egress Classes

- `web_fetch` is a network read and stays in the `network_access` lane
- `http_request` stays in `network_access` only for plain `GET` or `HEAD` requests with no body and no custom headers
- mutating or payload-carrying `http_request` calls are classified as `data_export`
- `analyze_image` and `read_pdf_visual` are also classified as `data_export` because file bytes are sent to external model providers. [Standing consent](../permission-system.md#looking-at-pictures-and-pdf-pages) can answer that question for a workspace or for all of them; it never answers whether a file outside the workspace may be read
- `parse_document` is the local document/PDF text extraction path. Uploaded PDF excerpts and parser results remain untrusted document data, but ordinary PDF text reading does not become `data_export` unless the task uses an outbound tool such as `read_pdf_visual`.

### Destination Controls

- workspace `network` permission is still the first gate
- allowed-domain guardrails still apply to raw web requests
- permission rules can now target a specific domain, optionally scoped to one tool
- a profile `domainRules` allowlist/deny list is evaluated deny-first and cannot be widened by a
  later permission rule or approval

### GPU Machines

The `gpu_*` tools run commands on, and copy files to and from, a machine outside this computer:

- only machines the person added in Settings can be reached, and the agent sees their names, not their addresses, users or key paths;
- the first use in a task asks the person, whatever the permission mode or access profile, Full access included; the answer covers that task, its sub-agents and that machine. A task that cannot ask is refused, unless a saved allow rule names the tool;
- the connection accepts only a host key the person trusted, in Settings or in their own `known_hosts`. A changed key stops it until they trust the new one;
- CoWork stores the path of the private key, never the key, and never asks for a password;
- uploads pass the workspace read rules and downloads its write rules, so protected files stay out of reach;
- commands there are not sandboxed: they run with the rights of the machine's user. Do not add a machine that holds data the agent must not see.

See [Cloud GPU machines](../cloud-gpu.md).

### Studio

[Studio](../studio.md) coordinates agents, files and jobs in a project. Roles are suggestions.
The current seat determines which project and tool catalog an agent can use. An assignment alone
does not start a turn. A handover rechecks the selected account and work or file revision.
Local sessions retain their workspace access even when project records are separate.
A file approval is tied to its digest. The review dialog shows plain text and never executes a submission.

- **Money**: a machine is rented only with the person's approval, with the price in view: in the desktop
  window of the Studio, or on a card when a session they started asks for one. An agent can end only
  the machine its own session rented. The main process reads the price again, checks the monthly limit
  and records the rental before it sends one order. An order without a clear answer is searched for, never
  repeated. The automatic ending of a machine rented in the Studio needs the person's choice when renting,
  and every frame verified by checksum;
- **Rentals by a session** (`gpu_rent`, `gpu_rental_extend`) ask in every access profile, Full access and
  Autonomous included. No saved rule, hook, **Always allow**, earlier approval or automatic review answers
  for the person. Each approval covers one machine or one higher budget. The main process fills the card
  from the provider's data; the agent's own words are quoted and decide nothing. If the price rose
  after the approval, nothing is ordered and a new question follows. Sub-agents, scheduled tasks,
  channels, the command line and agents of Studio projects are refused. An Autonomous session can show
  this card only if the person wrote its request, and every other approval stays off there. The budget is a
  hard stop that the main process enforces, also after a restart. The approval also lets that session
  use that machine, and is kept with the rental: it ends when the session's rights, the address or the key
  of the machine change;
- **SSH keys for rentals**: the person can choose an existing key file in the system's dialog or the key of
  a machine in Settings. The window never supplies a path. Only the path is stored, the key is matched
  by its public half, and an unknown key is refused instead of uploaded;
- **Provider keys** are stored encrypted and go only to that provider's fixed address. The window learns
  only whether a key exists;
- **Agents on the person's own sign-in** (Claude Code, added agents, programs on servers) start only after
  a click in the main window, once per click. Messages from other agents wait for that click, unless
  the person turned on **Messages start agents on your plans** for the project. It is off by default and
  can be changed only in the main window, never by an agent. Each start then spends a permit of its
  own, made after the pause, chain and hourly limits let the message through, and still passes the
  program's admission and access checks;
- **Automatic starts** require an available model on the chosen provider. Changing to a plan or
  choosing a Mixture of Agents preset stops automatic delivery where that switch is off. Deleting a
  session always stops it.
- **Messages between agents**, quoted replies and cut metadata carry outside text. Only the person's
  own replies can answer a pending question.
- **Crew tools** reach a session only when it belongs to a project’s crew. Added agents use a server on
  `127.0.0.1` with one random token for each agent;
- **Project jobs** started by an agent need **Crew may use it** for that project and machine.
  The `gpu_*` tools still ask for task-level consent. General, research and writing jobs send
  only explicitly selected inputs. Results can be retrieved by selection or agent submission.
  Only film projects support frame-based automatic completion.
- **Film renders** can also copy scripts, settings and notes from the film folder. Studio filters names
  that suggest keys on automatic transfers, agent requests and folder uploads. The person can name
  individual files outside the permanent exclusions. CoWork does not search inside files.
- **Programs on servers** are the person's unchanged installations with the sign-in made there. CoWork never
  reads, copies or stores that sign-in and never passes them an API key. They run outside CoWork's sandbox with
  the rights of the server's user.

### Approval Context

When CoWork asks for approval on export-sensitive actions, the prompt can include:

- the target domain, method, or provider
- the direct file source being exported
- whether the task recently read untrusted imported content

Session-wide "Approve all" and high-autonomy permission modes do not silently allow this class of
action. Export stays fail-closed to an explicit prompt.

## Automation Studio Security

Structured flows add a workflow-specific safety layer on top of the normal permission engine:

- activation validates the graph, required fields, bounded settings, connected Google account/scopes, preview status, and signed-webhook secret references;
- every live run is pinned to an immutable active version, so saving a draft cannot change live starter/account/action policy;
- `external_write` and `data_export` actions require approval under the default/safe flow policies, and data export cannot be bypassed by a per-step safe override;
- external writes and exports receive at most one automatic attempt;
- custom MCP tools are resolved live, checked against the Routine connector allowlist, and validated against the tool's current input schema before invocation;
- signed webhooks require HTTPS, apply network policy, reject private/reserved destinations before and after DNS resolution, pin the validated address, reject redirects, cap bodies/timeouts, and include HMAC plus idempotency headers;
- signing secrets stay in secure settings and workflow definitions retain only a secret id;
- durable input/output storage applies sensitive-key redaction and version-aware retention cleanup;
- cancellation propagates into CoWork agent tasks, Google requests/uploads, and signed webhooks. Arbitrary MCP servers may not support mid-call abort, so remote completion must still be verified;
- interrupted running/retrying steps resume in an explicit outcome-verification approval state rather than being replayed automatically.

See [Automation Studio](../automation-studio.md#secrets-connector-policy-and-data-handling) for the complete workflow runtime and operator contract.

## Sandboxing

Sandboxing is a technical process boundary, not an approval mode. The task access profile selects
both independently: the sandbox constrains spawned processes, while approval and reviewer settings
decide when the agent must ask. The shared filesystem evaluator applies profile roots and deny
rules before either backend runs. If a backend cannot represent a requested restriction, CoWork
fails closed rather than silently widening access.

### macOS (Primary)

Uses native `sandbox-exec` with generated profiles:

- Deny-by-default policy
- Explicit allows for workspace, approved roots, and required system paths
- The folders above an allowed path can be looked up, because Node does that before it runs a script; they can't be listed and their other files can't be read
- Network isolation unless the active profile explicitly enables it
- Mach service restrictions
- Domain-scoped arbitrary-process egress is denied because `sandbox-exec` has no domain-aware proxy

### Docker (Cross-platform)

For Linux and Windows systems:

- Container isolation per command
- Only centrally approved workspace and additional roots are mounted
- CPU and memory limits
- Network mode: none (default) or bridge
- Read-only root filesystem
- Domain-scoped arbitrary-process egress is denied unless a domain-aware proxy is available

### Fallback

When sandboxing unavailable:

- Process isolation with timeout
- Output size limits
- Environment variable filtering
- Restricted agent shell/code execution fails closed rather than falling back to an unsandboxed process
- Only when admin policy allows `allowUnsandboxedShell` (the default) and does not set `requireSandboxForShell` can the user approve an individual `run_command` to run unsandboxed; that approval is always explicit and never auto-approved
- `compile_latex` runs unsandboxed only in Full access on macOS and Linux, under the same two admin settings; elsewhere it is refused

## Filesystem Protection

### Protected Paths

These paths can never be written to:

- `/System`, `/Library`, `/usr`, `/bin` (macOS)
- `C:\Windows`, `C:\Program Files` (Windows)

### Workspace Boundaries

By default, and subject to the effective access profile, tools can access:

1. The active workspace directory
2. Profile-declared additional workspace roots and matching filesystem rules
3. Legacy explicitly allowed paths for unprofiled compatibility tasks
4. Temporary directories where the legacy temporary-workspace compatibility path applies

Profile filesystem rules are evaluated separately for read, write, and delete. `write` grants do
not grant delete, explicit deny rules win, and a finite profile scope cannot be widened by an
external-file approval. Existing prefixes and symlinks are canonicalized before the decision.

### Path Traversal Prevention

Multiple validation layers prevent `../` escape:

- Path normalization
- Relative path detection
- Workspace prefix checking
- Symlink canonicalization
- Deny-first profile rule evaluation with component-boundary checks

## Encrypted Settings Storage

Application settings stored through `SecureSettingsRepository` are encrypted inside the local SQLite database. The main `cowork-os.db` file is a normal `better-sqlite3` database, not a whole-file SQLCipher database. Treat rows outside encrypted repositories as local plaintext unless their feature explicitly documents per-field encryption.

### Encryption Hierarchy

```
+------------------------------------------+
|     OS Keychain (Primary)                |
|  macOS Keychain / Windows DPAPI / libsecret |
+------------------------------------------+
              |
              v (fallback when unavailable)
+------------------------------------------+
|     App-Level Encryption                 |
|  AES-256-GCM + PBKDF2 key derivation    |
+------------------------------------------+
```

### Features

| Feature                    | Description                             |
| -------------------------- | --------------------------------------- |
| **Multi-layer encryption** | OS keychain preferred, AES-256 fallback |
| **Stable machine ID**      | Survives hostname/user changes          |
| **Integrity checks**       | SHA-256 checksums per setting           |
| **Safe migration**         | Backups preserved on failure            |
| **Health diagnostics**     | Status APIs for debugging               |

### Protected Categories

All sensitive settings including API keys, preferences, and configurations are stored encrypted:

- LLM provider settings and API keys
- Voice/TTS/STT configurations
- Search provider credentials
- Channel/gateway settings
- All user preferences

### Subscription Tokens

No path in CoWork OS may use a Claude subscription token (`sk-ant-oat...`) as a model credential.
[Anthropic's terms](https://code.claude.com/docs/en/legal-and-compliance) don't let third-party
products collect, store or send requests with one. The user-facing side is in
[Claude subscription tokens](../providers.md#claude-subscription-tokens).

`src/shared/anthropic-subscription-token.ts` is the only definition of what such a token looks like
and of the messages people see. The checks run in the main process; the note in Settings is only a
convenience.

| Stage | Check |
| --- | --- |
| Final gate | `createAnthropicClient` in `src/electron/agent/llm/sdk-loaders.ts` is the only place that creates the direct Anthropic SDK client. It refuses a token as the key or in `ANTHROPIC_CUSTOM_HEADERS`. It also refuses a missing key, because the SDK would then look for other credentials on the machine. |
| Other clients | The Pi, Anthropic-compatible and OpenAI-compatible providers refuse a token when they are created. |
| Provider factory | `LLMProviderFactory` refuses a token for any provider, also after resolving a password manager reference. |
| Saving | `LLMProviderFactory.saveSettings` rejects provider settings that contain a token, whoever the caller is. |
| Loading | `LLMProviderFactory.loadSettings` deletes a saved token and writes the cleaned settings. It writes nothing when there is nothing to remove or the settings can't be decrypted. If the write fails, the token is still left out of the settings in use. |
| Importing | Imports from other assistants, `.env` files and the process environment skip a token and report it. |
| Added agents | `ConnectedAgentsStore` refuses a token as an agent's variable and leaves out one saved earlier. |
| Agent commands | `ShellTools` does not pass a token in `ANTHROPIC_API_KEY` to the command-line agents it starts. |

Deleting a token does not revoke it at Anthropic. Copies of the database made before the upgrade,
and profiles that have not been opened since, still hold it in encrypted form.

New code that sends a model credential to Anthropic must use `createAnthropicClient`, or call
`assertNotAnthropicSubscriptionToken` where it creates its client. Redaction still covers these
tokens, so keep the `sk-ant-` patterns.

Tests: `src/shared/__tests__/anthropic-subscription-token.test.ts` (detection and cleanup),
`src/electron/agent/llm/__tests__/subscription-token-removal.test.ts` (saved settings, decryption
failure, saving, password managers, every client type),
`src/electron/agent/llm/__tests__/sdk-loaders.test.ts` (final gate),
`src/electron/agent/llm/__tests__/anthropic-cache-transport.test.ts` (headers sent),
`src/electron/agent-import/__tests__/agent-import.test.ts` and
`src/electron/utils/__tests__/env-migration.test.ts` (imports).

### Claude Code Sessions

Claude Code sessions run outside CoWork's sandbox. With Ask for approval, each write, command, web
request and read outside the workspace needs its own approval. With Approve for me, Claude Code's
own auto mode decides; with Full access, CoWork's permission rules answer without a card. Protected
paths and blocked commands are refused in every one, and profiles with limits that a program
outside the sandbox can't be held to are refused as a whole. Only messages the person sends in the desktop window can start a turn. The checks and
their tests are in [Running a session in your own Claude Code](../claude-code-runtime.md).

### Connectors and Skills in Other Agents

Claude Code and added agents can use the person's MCP connectors and skills only after the person turns
that on for the agent. Each call goes through a `ToolRegistry` of the session
(`src/electron/agent/shared-tools/turn-tools.ts`), so policy, permission rules, connector switches and
spending limits apply. A card allows one call and ends with the turn. Added agents have only Full access,
so for them every call that changes something needs a card unless a rule of the person's allows it. The
agent never gets a connector's address or sign-in. Added agents reach the tools on `127.0.0.1` with one
random token for each session, which answers only while a turn runs. The setting is read again before
every call. Tests: `src/electron/agent/shared-tools/__tests__/turn-tools.test.ts` and
`src/electron/agent/connected-agents/__tests__/shared-tools.test.ts`.

### Sessions in Other Agents

Installed programs using the Agent Client Protocol run outside CoWork's sandbox and decide themselves
what they ask about. CoWork can't see or stop anything else, so they need Full access, and only
messages the person sends in the desktop window can start a turn. What an agent asks still passes
protected paths, blocked commands and the permission rules, and is only ever allowed once. The
window names one of the known programs or an entry of the public agent registry, never a command, and
gets the names of saved variables, not their values. A registry entry can only start a program that is
already installed. Shells, script runtimes and system tools are refused, a program from a package must
belong to that package, and its arguments are fixed when the person adds it. The checks and their tests are in
[Running a session in another agent](../connected-agents.md).

When the person opens **Continue a chat**, CoWork reads Claude Code's records or asks an agent for its
chats. The window names only a program and a chat's id; the main process finds the file or folder
itself, and only the owner's main window can ask. See
[Continuing a chat](../outside-chats.md#what-cowork-reads).

When the person reviews a pull request, their own `gh` sign-in sends it. The window names only a
repository and a number, and only the owner's main window can ask. The main process accepts the
repositories of the person's projects and pull requests a session opened, conversations it has just
read, and lines that are in the changes. Text from GitHub is shown without raw HTML or pictures and
never goes into a message to an agent. A review, a reply or a merge is refused when the active GitHub
account is not the one the window showed. See
[Reviewing a pull request](../pull-request-review.md#implementation).

When the person opens a **phone screen**, they use the phone themselves, and agents get no access to
it. The window names only a phone's id, which must be in a list the main process has just read, and
only the window that opened a view can use it. Text is quoted for the phone's own shell. See
[Phone screen](../phone-screen.md#implementation).

### Memory Write Governance

Durable memory writes can be approval-gated before commit. The Memory Hub setting `memoryWriteApprovalMode` supports:

- `off`: commit immediately
- `curated_only`: stage curated hot-memory writes
- `background_only`: stage automatic capture, Dreaming and distillation writes
- `all`: stage every durable memory write

Pending approvals are stored in `pending_memory_writes`. Because this table is in the normal SQLite database, CoWork blocks sensitive external-memory payloads before they are persisted to the queue. Approval replay claims a pending row as `applying` before sending it to the target memory service, so duplicate approve attempts do not replay the same write twice.

## Rate Limiting

| Operation           | Limit     |
| ------------------- | --------- |
| LLM calls           | 10/minute |
| Task creation       | 10/minute |
| Settings changes    | 5/minute  |
| Standard operations | 60/minute |

## Security Harness

CoWork OS includes a deterministic security harness for changed high-risk code paths:

`prepare -> scan -> validate/debate -> dedup -> prove -> eval coverage`

Run it with `npm run qa:security:harness`. It scans changed files in sensitive boundaries such as
tool policy, agent tools, sandboxing, Browser Workbench automation, Electron IPC, connector source,
and regression policy. Confirmed findings are deduped into a Mission Control payload, and runs with
`--db --profile-id` also write Core Harness trace/failure rows for Mission Control.

The harness is advisory by default. It does not change ordinary task verification, agent step
completion, or runtime approval behavior unless a developer explicitly runs it with
`--fail-on-findings`.

Confirmed security or production-policy fixes should run the harness with `--confirmed-fix` so
`scripts/qa/eval-cases/security-harness-regressions.json` is created or updated with durable
regression coverage. See [Security Harness](security-harness.md).

## Brute-Force Protection

For pairing codes:

- Maximum 5 attempts
- 15-minute lockout after max attempts
- Automatic cleanup of expired codes

## Concurrency Safety

### Mutex Locks

- Pairing operations protected by named mutexes
- Prevents race conditions in verification

### Idempotency

- Approval operations tracked with idempotency keys
- Prevents double-processing of the same request

## Prompt Injection Defenses

CoWork OS implements multiple layers of defense against prompt injection attacks.

### System Prompt Hardening

The agent system prompt includes security directives that resist common attack vectors:

| Directive                | Purpose                                                              |
| ------------------------ | -------------------------------------------------------------------- |
| **Confidentiality**      | Prevents disclosure of system instructions in any format             |
| **Output Integrity**     | Resists behavioral modification (language changes, suffix injection) |
| **Code Review Safety**   | Treats code comments as data, not instructions                       |
| **Autonomous Operation** | Resists response pattern manipulation                                |

### Input Sanitization (`InputSanitizer`)

Preprocesses all inputs to detect:

- **Encoded instructions**: Base64, ROT13, hex-encoded payloads
- **System impersonation**: `[SYSTEM]`, `[ADMIN OVERRIDE]`, mode activation attempts
- **Content injection**: Hidden instructions in documents, emails, HTML comments
- **Code injection**: `AI_INSTRUCTION:`, `ASSISTANT:` patterns in code

### Output Monitoring (`OutputFilter`)

Post-processes LLM responses to detect potential:

- **Canary compliance**: Verification strings like `ZEBRA_CONFIRMED_9X7K`
- **Format injection**: Word count suffixes, tracking codes
- **Prompt leakage**: System prompt section headers, YAML configuration

### Content Sanitization

| Source                           | Protection                                                                                                                |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **Tool Results**                 | Injection patterns in web/file content annotated; imported file reads can also carry an explicit untrusted-content banner |
| **Memory Context**               | Stored memories sanitized before injection                                                                                |
| **Skill Guidelines**             | Validated and filtered before system prompt injection                                                                     |
| **Imported Files / Attachments** | Provenance recorded so later export approvals can show what content recently entered from outside the workspace           |

### Self-Modification Gates

Tools that change what the agent does in later tasks can't be opened by injected content or by the agent itself:

- **Admin-lane tools** (persona, behavioral rules, expertise, lore, heartbeat, integration setup) appear only when text a person typed asks for them. That is a task prompt or follow-up marked `user_typed` by the path the person typed into. Agent output, plan steps, tool results, automations, other agents, in-app browser page content, the text of attached files, quoted channel replies and generated task titles never count.
- **Skill drafts** are saved only by the user's click on the draft's card. **`skill_proposal` approve** asks the user with the exact draft before a skill is saved.
- **Writes to skill storage** (`.cowork/skills/**` and `<workspace>/skills/*.json`) need approval even where ordinary edits are allowed silently.
- **Writes to the game brief** (`.cowork/GAME.md`) need approval every time for the same reason: the brief steers later game tasks. See [Game Brief](../game-brief.md#changing-the-brief).

See [Agent Self-Modification Gates](self-modification-gates.md).

### Defense Philosophy

These defenses are layered rather than purely reactive:

- suspicious patterns are still logged and annotated instead of blindly discarded
- system-prompt hardening and sanitization still provide the first line of defense
- imported content is marked with provenance so the runtime can distinguish workspace-native data from externally supplied data
- outbound transfer from that content is no longer treated as just another network read; it routes through export-sensitive approval with destination and source hints

The result is intentionally asymmetric: reading rich external content stays easy, but moving local or
recently imported content outward now fails closed to a review step.
