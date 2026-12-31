# Permission System

CoWork OS uses a layered permission engine instead of a single risk-only approval gate.
The current model separates coarse capability gates from export-sensitive approvals so ordinary
network reads, raw outbound requests, and provenance-aware prompts can be handled differently
without flattening everything into one approval bucket.

[Access Profiles](access-profiles.md) are the canonical task-level policy. They replace the need
for a separate shell enable/disable choice by carrying sandbox, approval, reviewer, network,
filesystem, and domain boundaries together.

## What The Engine Decides

Each tool request resolves to one of three outcomes:

- `allow` - execute immediately
- `deny` - block execution
- `ask` - prompt the user for approval

The decision includes:

- an exact reason code
- the matched rule or mode
- the scope that matched
- optional persistence targets for workspace or profile rules

## Evaluation Order

The runtime first resolves and applies the task's access profile. Individual tool requests then run
through this order:

1. hard task restrictions and explicit task denylists
2. hard guardrails and dangerous-command blocks
3. coarse workspace capability gates
4. workspace policy script results
5. explicit permission rules
6. effective access-profile boundaries (legacy mode defaults only for legacy tasks)
7. interactive exception routing, or denial when approval is unavailable

Later stages never override earlier hard blocks.

## Boundary authorization

Named profiles are evaluated directly. A workspace mutation is not, by itself,
an approval requirement. Granted writes, document generation, and routine commands
inside an available enforced sandbox proceed without an approval lifecycle.
`AgentDaemon.authorizeToolAction` coordinates tool-specific authorization with the
same permission engine; only real exceptions reach `requestApproval`.

`approval: "never"` never creates a harness approval request. An explicit ask rule,
missing consent, or additional scope instead produces a denial unless authority
is already validly granted. Mandatory OS permission dialogs, private Browser Workbench input,
and native credential confirmations are separate. Private browser card fills initiated by the
agent additionally require fresh tool approval with `allowAutoApprove: false` and
`noStandingApproval: true`; an approved fill never authorizes an order. See
[Private browser credentials and checkout](security-guide.md#private-browser-credentials-and-checkout).

Pending approvals are revalidated against their operation and current policy;
argument changes or revoked authority cannot reuse the old grant.

The local runtime does not render the legacy approval queue by default. An
`allow` decision executes silently. When policy still returns `ask`—including
network/on-request access, credential use, data export, or unapproved external
side effects, eligible outside-workspace paths, or an explicit
`allowAutoApprove: false` request—the daemon emits an assistant message and a
durable inline input card with **Deny** and **Allow once**. It does not create an
`approval_requested` row or open a modal. Hard denials, administrator policy,
protected operating-system paths, and `approval: "never"` remain fail-closed.
The card is raised only when a person can answer it. Headless runs
(`--headless`, `--no-ui`, `COWORK_HEADLESS`), `cowork run` CLI tasks,
sub-agents, bot and channel conversations, scheduled or otherwise automated
tasks, and tasks with no human input (`humanInputPolicy: "none"` or
`allowUserInput: false`) cannot, so their asks are denied with "approval
requests are disabled". An **Allow once** answer is revalidated like a queued
approval: if the operation's arguments or the task's authority changed while the
card was open, the answer is treated as a denial. Set
`COWORK_APPROVAL_PROMPTS=on` before launch only to restore the legacy queue for
diagnostics. Pending approval rows and assistant approval cards fail closed on
restart rather than resuming an unconfirmed action.

Configured MCP calls use server/tool approval policy after hard restrictions and
explicit permission rules. `auto` permits annotated reads, and permits other
calls under unrestricted Full access; `writes` asks for tools not marked
read-only, `prompt` asks for every call, and `approve` permits calls within hard
policy. `approval: "never"` still denies any explicitly required prompt. MCP
annotations determine read-only metadata; tool names do not. See
[MCP policy and profiles](access-profiles.md) for configuration and boundaries.

## Rule Sources

Permission rules can come from several places:

- `session` - temporary grants and session-local rules stored in `SessionRuntime`
- `workspace_db` - workspace-local rules stored in SQLite
- `workspace_manifest` - checked-in workspace policy file at `.cowork/policy/permissions.json`
  (mirror only; see [Manifest trust](#manifest-trust) — its `allow` rules are not trusted on
  their own)
- `profile` - encrypted profile-level rules in secure settings
- `legacy_guardrails` - compatibility rules derived from older trusted-command patterns
- `legacy_builtin_settings` - compatibility rules derived from earlier settings models

When rules overlap, the more specific rule wins first. If specificity ties, the source priority is:

`session > workspace_db > workspace_manifest > profile > legacy_* > mode`

If source priority also ties, the effect priority is:

`deny > ask > allow`

## Scope Types

The engine supports five explicit rule scopes:

- `tool` - match a single tool by name
- `domain` - match a destination domain, optionally scoped to one tool such as `web_fetch` or `http_request`
- `path` - match a tool and absolute path prefix
- `command_prefix` - match a normalized shell command prefix
- `mcp_server` - match a specific MCP server backend

Domain names are normalized to lowercase hostnames. Path scopes are normalized to absolute paths.
Command prefixes are whitespace-normalized before comparison. MCP server names are normalized for
stable matching.

## Irreversible Commands

Some shell commands can't be taken back, so they need explicit consent like `rm` does
(`isIrreversibleShellCommand` in `src/shared/irreversible-commands.ts`):

| Effect | Commands |
| --- | --- |
| Discards uncommitted work | `git checkout` or `git restore` of files, `git reset --hard`, `git clean -f`, `git switch --discard-changes`, `git stash drop` and `clear`, `git branch -D`, `git worktree remove --force` |
| Changes what others share | `git push` with `--force`, `--force-with-lease`, `--delete`, `--mirror`, `--prune`, `+branch` or `:branch`; `gh pr merge`, `gh pr close --delete-branch`, `gh repo delete` and the same through `gh api` |
| Publishes a package | `publish` or `unpublish` with `npm`, `pnpm`, `yarn`, `bun`, `changeset` or `lerna`, also through `npx` or `corepack` |
| Destroys infrastructure | `terraform` or `tofu` `destroy`, and `apply -destroy` |

- **Profiles that can ask, ask.** A profile with `approval: "never"`, such as Full access, refuses the command.
- **A saved allow doesn't stretch to them.** An allow rule for `git push origin main` does not cover `git push origin main --force`. A rule saved for the irreversible command itself does, and that is how to permit one under Full access. A rule you saved for the whole `run_command` tool still covers every command.
- **Automatic allows don't cover them.** The auto-approve setting for `run_command` (`cowork tools auto-approve run_command on`) and the approvals an autonomous task starts with leave these commands to you.
- **The harmless forms run as before**, for example `git checkout main`, `git restore --staged`, `git push`, and dry runs.
- **Nested commands count**: `sh -c "…"`, `$(…)`, `xargs`, `find -exec`, and shell code given to `execute_code`. Text that is only data, such as a commit message or a heredoc written to a file, does not.

The check reads the command text, so it catches mistakes, not disguises. It can't see inside a
package script (`npm run release`), a script file or an alias, and `git checkout <name>` counts as
a branch unless the name is written like a path. Branch protection on the Git host and scoped
credentials remain the real limit on shared systems.

## Skill Storage Approval

Skills and skill proposals decide what the agent does in later tasks, so changing them is the
user's call each time. A write or delete to these workspace locations needs approval
(`isApprovalRequiredWorkspacePath` in `src/electron/security/access-profile-paths.ts`):

- `.cowork/skills/**` at any depth (proposal records and eval reports)
- the workspace skill folder `skills/` and the `.json` skill files directly in it
- the game brief `.cowork/GAME.md` (exact path; reason `game_brief_write`), which steers later
  game tasks, and a rename, move, copy onto or delete of the workspace-root `.cowork` folder
  itself; shell commands are not covered; see [Game Brief](game-brief.md#changing-the-brief)

The rule:

- **An allow becomes an ask.** A request that the mode, access profile or an allow rule would allow silently asks instead. The prompt offers only once-only answers, because a saved "always allow" rule would not answer the next request.
- **Denials stand.** Plan mode, deny rules and hard boundaries still refuse it, and a profile with `approval: "never"` denies it, as it does any other explicit consent.
- **Every target path is checked.** For a call that writes or deletes, every target path argument is checked, not just the first one found.
- **The skill management tools are covered.** `skill_create`, `skill_update`, `skill_duplicate` and `skill_delete` pass the workspace skill file they change as the request path.

This is not a `protected_path`: a skill edit the user asks for still goes through after one
approval. See [Agent Self-Modification Gates](security/self-modification-gates.md).

## Location Access

`get_current_location` uses a dedicated `location_access` approval type that is separate from
other tool scopes. Location access:

- always requires explicit one-time consent through the operating system's native permission
  flow; this is OS consent, not the CoWork approval modal or an assistant approval card
- cannot be auto-approved by any permission mode, including `dont_ask` and `bypass_permissions`
- cannot be persisted as a session, workspace, or profile rule
- delegates the actual permission grant to the operating system's native location dialog

## Legacy Permission Modes

Older tasks and API callers may still supply a permission mode. It remains supported as a
compatibility input, but new task-level access should use [Access Profiles](access-profiles.md).
These compatibility behaviors apply only to legacy authority. New named profiles
use boundary authorization above. Legacy behavior depends on the selected mode:

- `default` - allow safe reads, ask on writes, deletes, shell, data export, external services, and side-effecting MCP tools
- `plan` - allow read-only tools, deny mutating and external tools by default
- `accept_edits` - allow in-workspace file edits and reads, ask on deletes, shell, data export, network side effects, and external services
- `dangerous_only` - allow safe reads, in-workspace edits, and a conservative read/test shell allowlist; ask on deletes, browser/system/computer actions, `run_applescript`, data export, MCP tools, external side effects, and ambiguous shell commands
- `dont_ask` - allow anything not hard-blocked or explicitly denied, except `data_export`, which still prompts
- `bypass_permissions` - skip prompts and ask-rules for normal actions, but still enforce hard guardrails, task restrictions, workspace capability gates, explicit deny rules, and explicit `data_export` prompts

`dangerous_only` is intentionally conservative for command-tool access. Known read/test commands can run without a prompt, but composite shell expressions and commands with unclear side effects still pause for approval.

`dont_ask` and `bypass_permissions` are no longer wildcard escape hatches for outbound transfer.
If the request is classified as `data_export`, the engine switches back to an explicit approval.

### What counts as a mutating tool

`plan` denying "mutating" tools and `default` asking on "writes" both depend on
classifying each tool. That classification derives from the canonical taxonomy in
`src/shared/types.ts` — `TOOL_GROUPS["group:write"]` and
`["group:destructive"]` — via `isCanonicalWriteToolName`, which both
`PermissionEngine` and `tool-policy-engine` consult first before falling back to
name-prefix heuristics.

Adding a tool to `group:write` or `group:destructive` is therefore sufficient to
make every layer treat it as mutating. A regression test asserts that every
member of those groups classifies as mutating, because the previous
hand-maintained tables had drifted and let several write tools through as
read-only.

### Trusted command patterns

When "auto-approve trusted commands" is enabled, a pattern such as `echo *`
matches a **single** command only. Any command line containing a shell control
operator — `;`, `&&`, `||`, `|`, backticks, `$(…)`, `${…}`, redirection, or a
newline — is ineligible for pattern trust and prompts instead, so a trusted
prefix cannot carry an unrelated chained command. Trusted commands are also
subject to the same auto-approval safety check as the general auto-approve path,
so a command bearing `rm` or `sudo` does not auto-approve on a prefix match.

Approvals are briefly reusable for a repeated command. That reuse normalizes
arguments so a batch over many files takes one approval, **except** when the
command chains/pipes or its executable is an interpreter (`sh`, `bash`, `python`,
`node`, `sudo`, `env`, `osascript`, …). For those, the whole command line is the
key, so approving one interpreter invocation never covers a different one.

## Access Profiles

The main composer exposes four access choices modeled on Codex's access selector. The complete
operator and developer contract is in [Access Profiles](access-profiles.md). The short version is:
an access profile combines the process sandbox boundary, approval behavior, reviewer behavior,
network boundary, and optional filesystem/domain scope. The reviewer can reduce friction, but it
cannot widen the sandbox or override an explicit deny rule.

| Access choice        | Sandbox            | Approval/reviewer                    | Network       |
| -------------------- | ------------------ | ------------------------------------ | ------------- |
| **Ask for approval** | Workspace-write    | On request / user                    | On request    |
| **Approve for me**   | Workspace-write    | On request / automatic safety review | On request    |
| **Full access**      | Danger-full-access | No approval / no reviewer            | Enabled       |
| **Custom**           | Named profile      | Named profile                        | Named profile |

Custom profiles are saved in the encrypted permission settings store rather than a plain-text
`config.toml`. They can define sandbox, approval, reviewer, network, additional roots, filesystem
read/write/deny rules, and domain allow/deny rules. Command tools follow the selected profile mode;
there is no separate shell toggle. A legacy `shellAccess: false` value is retained only as a
backward-compatible deny for profiles saved by older versions. Deny rules are authoritative and
are applied before legacy workspace permissions. A custom profile that cannot be represented by a
backend fails closed instead of silently widening access.

Sandboxing and approval are separate enforcement boundaries. The sandbox limits what a spawned
process can reach; approval controls whether the action may proceed. macOS and Docker provide a
coarse network on/off boundary, so arbitrary shell or code execution with domain-scoped network
rules is denied unless a domain-aware proxy is available. Built-in network tools can still apply
their domain rules in-process. CoWork also keeps `delete` separate from `write` as an additional
destructive-operation gate, even though some sandbox systems group those filesystem operations.

The selected profile is carried through desktop task creation, follow-ups, the local CLI
(`cowork run --access-profile <id>`), remote Control Plane task creation, task resume, and child
task creation. Child tasks cannot select a profile that widens their parent's sandbox, approval,
network, or scoped-rule boundary. Existing tasks that only have a legacy `permissionMode` keep
that mode until the user explicitly selects an access profile.

If a named profile is missing, invalid, or cannot be represented by the active sandbox backend, the
runtime uses an unavailable read-only profile and pauses the task with an
`access_profile_unavailable` reason. No later rule, approval, or legacy mode can widen that state.

## Core Automation Defaults

Always-on core automation does not rely on `bypass_permissions` by default.

Instead, core-created automated tasks inherit an autonomy policy that:

- disables interactive user-input pauses
- seeds an explicit allowlist of automation-safe approval types instead of using a wildcard
- auto-approves `run_command` by default for deep-work style automation
- can also auto-approve `network_access` and `external_service` for trusted operator work when the task or operator policy opts in
- does not auto-approve `data_export`
- still preserves hard guardrails, workspace capability denials, and explicit deny rules

Core automation also remains beneath the task's effective access profile. Its auto-approval
allowlist can reduce interruption for permitted actions, but it cannot add command, filesystem,
network, or export capability that the profile or administrator policy removed.

This is the default posture for the Workflow Intelligence core runtime because it keeps routine operator work flowing without turning the permission system off.

In other words:

- **core automation uses stronger allow rules**
- **it does not skip the permission engine entirely**

An explicit empty `autoApproveTypes` list is also preserved as empty. CoWork no longer silently
falls back to "approve everything" when a policy intended to be narrow.

## Export-Sensitive Approvals

CoWork now treats outbound data movement as its own approval lane: `data_export`.

Requests enter that lane when a tool could send workspace or imported content to an external
service, even if the tool looks read-like from the user perspective.

Current examples:

- `http_request` with a mutating method or request payload is treated as `data_export`
- plain `http_request` only stays in `network_access` when it is a simple `GET` or `HEAD` with no body and no custom headers
- `analyze_image` is treated as export because image bytes are sent to an external vision model
- `read_pdf_visual` is treated as export because PDF page images are sent to an external vision model

Ordinary uploaded-PDF reading uses `parse_document`, which is a local read/extraction path. It is still subject to workspace file permissions and untrusted-content banners, but it is not the visual data-export path unless the task escalates to `read_pdf_visual` or another outbound tool.

By contrast, Chronicle's `screen_context_resolve` is a **local screen-context lookup**. It can read from the local passive Chronicle buffer and optionally capture a fresh local screenshot, but it does not itself export screenshot bytes to an external provider. If the task later sends an image to a provider through `analyze_image` or another export-sensitive path, that later step still enters the normal `data_export` approval lane.

This is separate from the coarse workspace `network` capability:

- `network: false` still blocks all network-capable and export-capable tools at the workspace boundary
- `network: true` only means those tools are eligible to run; export-sensitive requests may still pause for approval
- domain-scoped rules can narrow `web_fetch` and `http_request` to approved destinations without globally opening network egress

The session-level "Approve all" convenience toggle also stays narrow. It can auto-approve
`run_command` and `network_access`, but not `data_export`.

### Inbox actions

`mailbox_action` asks before it changes the inbox, sends a stored draft or creates a calendar event.
The card shows the exact email or event, and only that one is sent or created: if the draft, the
title, the guest or the time changed while the card was open, nothing happens and the agent has to
ask again.

For a change to the inbox, the title says what happens, such as "Move an email thread to the trash".
The thread's subject, or the draft's when a draft is discarded, stands in a box below it, with the
name of the label when one is added. Gmail moves a thread that gets its `TRASH` or `SPAM` label, so
the title says that instead. The sender writes the subject, so it is shown on one line, cut
at 160 characters and without control or invisible characters, and it is never part of the title.
Only the thread or draft on the card is changed, also when the agent named just a proposal.

**Always allow** covers one of three kinds, each with its own effect class:

- changing the inbox, such as archiving or labelling a thread (`ordinary`)
- sending stored drafts (`email_send`)
- creating calendar events from emails (`calendar_event`)

An allow saved before these kinds existed covers inbox changes only, so the next draft or event asks
again. Saved deny rules still cover all three.

Tests: `src/electron/agent/runtime/__tests__/permission-effect-scopes.test.ts`,
`src/electron/agent/tools/__tests__/mailbox-tools.test.ts` and
`src/electron/mailbox/__tests__/MailboxService.test.ts`.

### Looking at pictures and PDF pages

The card for `analyze_image` or `read_pdf_visual` shows what would be sent: the picture, or the first
requested page of the PDF. The main process reads it from the exact file version the request
recorded and checks its type; a file it cannot show is named in a sentence instead.

There are two ways to stop the question. Both cover `analyze_image` and `read_pdf_visual`, in every
task and sub-agent they apply to, and no other export:

- **Always allow** on the card covers the workspace. It saves one tool rule for each of the two
  tools, with the effect class `data_export`. The card says what it covers before you answer.
  **Allow once** and every deny answer stay about the one file.
- **Settings > Tools & Integrations > Built-in Tools > Shell Commands > Look at pictures and PDF pages without asking** covers every
  workspace. It is off by default and applies from the next request. `cowork tools auto-approve
  analyze_image on` saves the same setting for the data folder the CLI uses. With it on, a run that
  nobody watches is offered both tools.

This consent answers only whether the file may go to the model provider
(`src/electron/agent/runtime/visual-standing-consent.ts`):

- A deny rule wins, from any source, for the tool, the file or its folder, also when the request
  names the file through a link or another spelling. So do Plan mode, administrator policy, the
  access profile and network rules.
- Reading a file outside the workspace is a separate question (`external_file_access`), or is
  refused by the access profile. The consent does not answer it.
- Under Full access, and in folders you added to the workspace or the access profile, it also covers
  files outside the workspace, because you already let the task read them. Credential stores stay
  refused.
- Where the app lets a task read an outside file for its own reasons, as in an old temporary
  workspace, the consent does not cover that file: it asks, and **Always allow** then covers only
  that file.

A `verifier` sub-agent may use both tools under the same consent, so a check of a rendered frame or a
page layout can look at it. The rest of its read-only role stays: it has no other network access,
no memory, shell, write, connector or GPU-changing tools, and it cannot open files outside its access.
The network must also be open to the session that started it, and what that session is refused (these
tools, a shared chat, Plan mode, a site rule) is refused to the verifier. Researchers and other
read-only helpers do not get them.

A sub-agent has no chat of its own to ask in. When it could look at a picture with your consent and
nobody has answered yet, its `analyze_image` or `read_pdf_visual` call puts the question in the chat of
its main task: the same card, with that picture, titled **Allow a sub-agent to ...**. The request stays
the sub-agent's own. The answer is checked against its rules, its access profile and the exact file
version shown, and nothing else a sub-agent wants is asked this way.

- **Allow once** covers that one call. The next picture, another sub-agent and the main task ask again.
- **Always allow** covers the workspace, as on any picture card, so calls that wait go on without a card.
- **Deny**, dismissing the card or letting it lapse: the sub-agent is told and continues without looking.
  It asks no more about pictures, and neither do the other sub-agents the main task has at that moment.
  A sub-agent started later may ask. The app forgets this when it restarts.
- When the file or the rules changed while the card was open, an Allow no longer applies and nothing is
  sent or saved. The sub-agent is told so and may ask again with the new version.

Sub-agents of one main task ask one question at a time. While a picture card of the main task, or of
another sub-agent of it, is open in the same workspace, a sub-agent that calls one of the tools waits for
the answer, and then the saved rules are read again. Waiting never gives consent, and neither the wait
nor the card counts against the sub-agent's time limits, or against those of a task that waits for the
sub-agent with `spawn_agent`, `orchestrate_agents` or `wait_for_agent`. Both end when the sub-agent or its
main task is stopped, and the card then disappears. **Wrap up** ends only the main task's wait: the
sub-agent goes on, and its card stays in that chat until it is answered or lapses. A card of an
unrelated task, in another workspace, or about something else is not waited for. **Always allow** on an
unrelated task's card is still saved for the workspace, so it also lets a waiting sub-agent go on.

Without a person in the main task's chat, nothing is asked: in a headless, command-line, scheduled or
Autonomous task, a live session, a channel chat, or a task that may not ask for input, a sub-agent
without a saved answer is not offered the tools and a call is refused. Nothing is asked either about a
file that is missing or that the sub-agent may not read: the call fails and names the path, and the
sub-agent can call the tool again with another. The rule is in `src/electron/agent/sub-agent-picture-question.ts`.

Tests: `src/electron/agent/runtime/__tests__/visual-standing-consent.test.ts`,
`src/electron/agent/__tests__/visual-consent-workspace.test.ts`,
`src/electron/agent/__tests__/verifier-visual-tools.test.ts` and
`src/electron/agent/__tests__/picture-consent-wait.test.ts`.

## Denial Fallback

Soft denials are not always the end of the story.

CoWork tracks denial counts per permission fingerprint in `SessionRuntime`:

- `3` consecutive soft denials trigger fallback escalation
- `20` total soft denials trigger fallback escalation

When a fingerprint crosses the threshold, the next evaluation can surface a direct prompt instead
of silently repeating the same denial path.

Hard denials from guardrails, workspace capability gates, and explicit deny rules are never
overridden by fallback.

## Persistence Destinations

Different rule sources persist in different places:

- session rules and temporary grants live in `SessionRuntime` snapshots
- workspace-local rules are stored in SQLite and mirrored to `.cowork/policy/permissions.json`
- profile rules are stored in encrypted secure settings
- recurring approvals (an approval prompt answered with **Remember for** set to **Recurring**) are stored
  in SQLite. Each answers one exact request in its workspace and expires after seven days

Workspace-local rule removal updates both the database row and the manifest mirror. If the
manifest write fails, the database removal still succeeds and the UI reports the partial state.

## Manifest trust

`.cowork/policy/permissions.json` lives inside the workspace, so anything with workspace write
access can author it — including the agent, and including a repository that was merely cloned.
It is therefore treated as untrusted input rather than as a source of authority:

- `deny` and `ask` rules from the manifest apply immediately. They can only narrow access, so a
  hostile author gains nothing by adding them.
- `allow` rules apply only when the workspace database already contains the same rule (same
  effect and scope). That row is written by the approval flow at the moment the user chooses to
  persist a grant, so a rule the user actually approved on this machine always matches.

The practical effect for shared repositories is that a teammate's `allow` rules do not take
effect on first clone. The teammate approves the action once, which creates their own database
row, and from then on the mirror matches. Ignored grants are logged once per workspace.

The enforcement point is `filterTrustedManifestRules` in
`src/electron/security/workspace-permission-manifest.ts`, applied where the daemon assembles the
rule set. Separately, `.cowork/policy/**` is a protected path: file tools may read it but never
write or delete it, so the agent cannot author or remove policy files at all.

## User Surfaces

Users can manage permission state from two places:

- the optional legacy approval queue (`COWORK_APPROVAL_PROMPTS=on`), which can create one-shot or persisted rules
- inline assistant decision cards for interactive exceptions in the normal runtime
- the main composer access selector, which chooses an access profile for the next task or follow-up
- Settings > Security, which manages default profiles, custom profiles, profile rules, workspace-local rules, and recurring approvals

The workspace-rule panel lets users browse and remove workspace-local rules directly without having
to wait for another approval prompt. The recurring-approvals list shows the active ones of every
workspace; revoking one makes the next matching request ask again.

## Provenance-Aware Approval Context

Approval prompts now include security context when the action could move data outward.

The current flow is:

- imported files are recorded as `user_imported_external`
- drag-and-drop or clipboard-backed files are recorded as `clipboard_or_drag_data`
- gateway and channel attachments are recorded as `channel_attachment`
- reads from those files prepend an explicit untrusted-content banner
- the task runtime tracks recent sensitive or untrusted sources read during the session
- each untrusted read is also stored with the task record at the moment of the read (up to 12
  sources per task; later writes to the task can add to the list but never remove from it)
- a task derived from another (a sub-agent, a document edit, a started suggestion, a fork, a
  task an agent scheduled) starts with the untrusted sources stored with its parent, also when
  the parent has finished or the app has restarted; they hold while the new task is queued and
  after a restart
- whenever text written by one run is delivered into another, the receiving run takes on the
  sender's untrusted sources as they stand at that moment, in its run and in its task record
  (so a receiver that is not running is marked when it next runs, whichever copy of the task
  its run is built from). This covers a sub-agent's result returned or pushed to its parent,
  messages between agents in either direction, a team lane's result kept for the team,
  earlier output quoted into a new task's prompt (graph nodes, routine workflow steps), notes
  shared with a swarm, and tools that read another session's messages or summary. A message
  typed by the person carries nothing. Text that reaches a run through the workspace's memory
  (recalled memory items, the playbook, shared signals) does not carry sources
- a routine workflow step's task is also marked for the non-agent text its prompt quotes: one
  source per kind of earlier step whose output it substitutes (a connector, MCP or webhook
  step) and one for the trigger's payload, each named for the kind of step only
- a session started from an imported handoff package is always marked with the package
  itself; it also takes on what the source session had read when that session is a task of
  the same workspace on this installation
- a remote agent's reply has no session here to carry from: it is recorded on the run it is
  returned or pushed to as an untrusted source of its own, named for the remote endpoint's
  host
- a prompt an agent schedules can follow up only in a session of the same workspace that is
  not a contained bot's; the session it is sent to is marked when the schedule is saved and
  again when it runs
- export approvals surface the destination plus the direct source and recent-read hints when available

This keeps rich features intact, but makes it much harder for hidden instructions in imported
content to silently trigger an outbound action.

## Runtime Integration

`SessionRuntime` owns the session-local permission state and snapshot persistence.
`TaskExecutor` delegates permission decisions to the runtime and keeps only task bootstrap,
finalization, and UI projection responsibilities.

The always-on automation runtime layers on top of this by spawning tasks with explicit autonomy presets rather than depending on manual approval toggles.

## Related Docs

- [Core Automation](core-automation.md)
- [Security Model](security/security-model.md)
- [Security Configuration](security/configuration-guide.md)
- [Security Guide](security-guide.md)
- [Security Hardening Record](security-hardening.md)
- [Access Profiles](access-profiles.md)
- [Architecture](architecture.md)
- [Session Runtime](session-runtime.md)
- [Features](features.md)
- [Changelog](changelog.md)
- [Approval Boundary Migration Plan](approval-boundary-migration-plan.md)
- [Approval Boundary Validation](approval-boundary-validation.md)
