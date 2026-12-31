# Execution Runtime Model

This document describes the current execution concept for planning, step execution, follow-up turns, delegation, and verification guidance in CoWork OS.

The runtime follows these rules.

- tool guidance should live with the tool definition instead of being duplicated across prompts
- access boundaries should be resolved once at task start and carried through every execution surface
- prompt assembly should be sectioned, budgeted, and cache-aware
- delegated work should receive a structured brief instead of a raw prompt passthrough
- verification guidance should appear before finalization, not only after a post-hoc gate fires

## Tool Prompt Layer

Internal tool definitions now carry prompt-render metadata before provider serialization.

- `LLMTool` includes optional internal `prompting` metadata
- one shared render path produces both:
  - the final `description` sent to the active LLM provider
  - the compact tool text used in planning
- provider adapters still receive only:
  - `name`
  - rendered `description`
  - `input_schema`

### Render timing

Tool prompts are rendered only after the effective [access profile](access-profiles.md) has been
resolved and applied, and then after:

- policy filtering
- mode filtering
- task allowlist and restriction filtering
- adaptive tool-availability filtering

This keeps hidden tools from consuming prompt budget.

### Render cache

`SessionRuntime.getAvailableTools()` caches the rendered visible tool set. The cache key includes:

- tool catalog version
- disabled, restricted, and allowlisted tool state
- execution mode
- task domain
- web-search mode
- profile id and effective command-tool availability
- effective sandbox, network, and filesystem/domain scope
- agent type
- worker role
- user-input allowance
- visible tool names

That makes the rendered tool array stable for repeated turns while still invalidating when visibility or execution context changes.

### Access profile gate

The daemon resolves a task's explicit profile or configured default before it constructs the
available tool set. The profile determines whether command tools, network tools, filesystem
operations, browser/connector actions, and interactive terminal capabilities can be exposed. The
per-request permission engine still runs after tool visibility and applies hard guardrails,
workspace capabilities, explicit rules, and approval decisions.

Profile changes invalidate the tool-visibility and prompt-render caches. A child task, scheduled
run, managed session, remote dispatch, or worktree may narrow the inherited profile but may not
replace it with a broader one. If the profile cannot be resolved safely, tool rendering receives an
unavailable read-only profile and the task pauses instead of falling back to unrestricted tools.

### Prompt-aware rollout tools

The tool-prompt layer currently enriches the highest-impact tool families first:

- `spawn_agent`
- `orchestrate_agents`
- `run_command`
- `web_search`
- `web_fetch`
- browser navigation/content/text/screenshot tools
- `screen_context_resolve`
- `request_user_input`
- `task_list_create`
- `task_list_update`
- `create_diagram`
- `compile_latex`
- `qa_run`

Descriptions are intentionally capped so provider tool arrays do not grow without bound.

`screen_context_resolve` is the recent-screen context path for vague on-screen references. Its prompt guidance tells the model to try Chronicle's local recent-screen buffer before escalating to explicit screenshot requests or re-planning around missing context. Returned OCR or on-screen text is provenance-tagged as untrusted screen text, and tool visibility can still be suppressed by the dedicated built-in `chronicle` category or per-task `chronicleMode` controls.

`compile_latex` is the source-first PDF path for explicit LaTeX, TeX, TikZ, `.tex`, and "write a paper and compile PDF" requests. The executor guidance tells the model to write the `.tex` source with file tools first, then compile that source with `compile_latex`, instead of using the markdown/HTML-backed `generate_document` path.

`parse_document` is the ordinary PDF reading path. Uploaded PDFs are not fully injected into the initial user message; the renderer includes a compact attachment block with filename, workspace-relative path, page count, extraction status, OCR/scan metadata, and a short excerpt. When a task asks to summarize, answer questions from, extract from, compare, or transform the PDF beyond that excerpt, executor guidance tells the model to call `parse_document` on the attached path. `read_pdf_visual` stays reserved for visual layout, formatting, chart/diagram appearance, scanned-page appearance, and similar page-image analysis.

Direct read-only reviews of named `.docx`, `.pdf`, `.md`, or `.txt` sources can use the bounded long-document analysis path. It deterministically discovers safe workspace files, extracts text, divides every source into overlapping windows, analyzes all windows, and reduces evidence into a final answer with recorded coverage. File mutation requests stay on the ordinary agent path, and visual PDF questions still use `read_pdf_visual`. See [Long-Document Analysis](document-analysis.md).

Explicit chat mode normally bypasses the task pipeline. A narrow exception auto-promotes chat turns with uploaded PDF attachment metadata into read-only analysis mode when deeper PDF reading is required, so `parse_document` can run without enabling mutating tools.

## Provenance-Aware Tool Results

Execution is now provenance-aware as well as tool-aware.

- file and document reads can attach source provenance to the result
- imported files, drag-and-drop data, and channel attachments are treated as untrusted external content
- when those sources are read, the returned content is prefixed with an explicit banner telling the model to treat it as data, not instructions
- uploaded PDF excerpts carry the same instruction boundary before the excerpt, because prompt-time attachment previews are also untrusted document data
- `SessionRuntime` keeps a rolling list of recent sensitive sources read during the task

That provenance is then reused by the approval layer:

- `http_request` can resolve to either `network_access` or `data_export` depending on request shape
- `analyze_image` and `read_pdf_visual` are modeled as `data_export`; [standing consent](permission-system.md#looking-at-pictures-and-pdf-pages) for a workspace, or for all of them, covers both
- export-sensitive approval prompts can include the destination plus the direct source and recent-read security context

This preserves the existing rich read/search workflow while making outbound transfer decisions aware
of where the candidate content came from.

## Tool Attempts and Unknown Outcomes

`resolveToolEffect` classifies a call as `read`, `write` or `unknown`. Unrecognized effects
take the conservative path. Read-only calls can continue if the change log is unavailable.
A read can still fail, including by timing out. A write that times out after dispatch may have
changed the world.

### Dispatch

1. The host creates an operation ID and a fresh attempt ID. The idempotency key includes
   the task, step, tool, canonical arguments and operation ID. Two intentional sends of the
   same text have different keys. Tool arguments cannot supply a host attempt.
2. The tracker persists an intent for a write or unknown effect. A missing or failed insert
   stops dispatch. The executor and direct registry entry points share this rule. A shell
   command awaiting local approval crosses a second durable check just before launch.
3. `normalizeToolOutcome` resolves failures, blocks, cancellations, incomplete results and
   confirmations before the caller uses the payload. A positive flag cannot erase a contradictory
   failure. A queued job keeps its handle. If the receipt cannot be saved, the attempt remains
   open. A confirmed workspace path error can yield a fresh attempt on another authorized
   target. Its result belongs only to that second path.
4. The completion transaction checks open attempts across the task before applying any
   display limit. An unresolved write blocks clean completion. Stop preserves the cancellation
   and reports outstanding effects. A late receipt can settle an attempt while the task stays
   cancelled.

### Reconciliation

A read-back can verify the latest replacement write only on the same task run and path, with
complete text whose SHA-256 matches the expected bytes. A file listing, stat, partial read,
different content, and matching arguments alone cannot settle it. Background processes close
through their attempt's exit callback. Accepted generation jobs bind the tool, provider and job
reference to the originating attempt. A downloaded output has a separate local write intent.
Application execution uses the durable operation, the bound task run and a verified receipt.
Planning an operation and executing it are separate commands.

Startup pages through abandoned attempts, leaving active owners alone. A command that never
crossed the approval check is recorded as undispatched. Where dispatch may have happened,
CoWork keeps the effect unknown. Use [Inspect changes](work-session-model.md#recovery-actions)
before taking further action. Replaying a timeline or closing a review never sends the change again.

Regression coverage includes `executor-durable-verdict.test.ts`, `run-state-sql.test.ts`,
`daemon-run-recovery.integration.test.ts` and the replay cases `unknown-outcome` and
`stop-in-flight` in `WorkSessionReplayEvaluationService.ts`.

## Coverage and Data Time in Tool Results

Search, list and query results can say how much of their scope they covered.
`deriveToolCoverage` (`src/electron/agent/runtime/tool-outcome.ts`) reads the fields tools already
return: `truncated` and `truncationReason` (grep, search_files, list_directory, glob, which now also
returns `scanTruncated`), the domain-policy `metadata.filteredOutCount` of web_search, page tokens
(`nextPageToken`, `next_page_token`, `nextCursor`, `hasMore`) and an explicit `coverage` object a
connector returns. Coverage is `partial` with a reason, `complete` only when the tool says it was
not truncated, and absent otherwise; it is never assumed complete.

`buildToolResultEnvelope` adds `coverage`, `dataAsOf` (when the underlying data was last updated,
from `dataAsOf`, `lastModified`, `modifiedTime`, `updatedAt` or `modified`) and `queriedAt` (when
the tool ran) to the envelope. The executor feeds coverage into a `NotCheckedLedger`, which renders
the summary's "Not checked" block.


Execution prompts are assembled from named sections instead of a single monolithic string.

The shared pieces are:

- `executor-prompt-sections.ts`
- `ContentBuilder`
- `QueryOrchestrator`

Planning, step execution, and follow-up turns all use the same section-composition primitives even when the section mix differs.

### Section scopes

Each section declares a cache scope:

- `session`: stable content that can be memoized across turns
- `turn`: dynamic content that is recomputed when inputs change

Examples of stable session-scoped sections:

- base identity
- shared safety core
- autonomy or input gate
- workspace/worktree context
- mode/domain contract
- web-search contract
- role context
- personality
- skill guidelines
- infra context
- visual QA context

Examples of turn-scoped sections:

- current time
- layered memory sections (`<cowork_hot_memory>`, `<cowork_structured_memory>`)
- turn guidance
- other step-specific or follow-up-specific context

Recall of earlier conversations, archive memory and topical memory packs is not injected by default. It stays tool-driven through `memory_recall` (and `context_recall` for the active task after compaction), so follow-up turns only pay that prompt cost when the agent explicitly asks for it.

### Retry-aware recovery guidance

Planning, execution, and follow-up turns can also receive an adaptive recovery block when the runtime is retrying or resuming meaningful unfinished work.

That block is injected only when one of these is true:

- transient retry count is non-zero
- the task is on attempt `> 1`
- a retry reason or recovery classification is available
- verification checklist items are still pending

The guidance tells the agent to continue from the last known good state, avoid repeating failed approaches blindly, and preserve unfinished verification work. It can include:

- transient retry count and current attempt
- last retry reason
- last recovery classification
- pending verification checklist titles
- recent session/checkpoint snippets returned by `SessionRecallService.search(...)`

Planning retries may also append a compact playbook context. Execution and follow-up turns skip that playbook add-on to avoid duplicating memory already supplied by the layered memory runtime.

### Provider-aware prompt caching

The section scopes now also drive provider-side prompt caching.

- session-scoped cacheable sections become the stable prefix
- turn-scoped sections stay outside the cacheable prefix
- stable-prefix hashes include provider family, execution mode, task domain, stable system blocks, and rendered tool schema

Current provider strategy:

- **Anthropic / Azure Anthropic / Anthropic-compatible**: prefer Anthropic automatic caching with structured `systemBlocks`
- **OpenRouter Claude**: use explicit `system + last 3 non-system messages`, capped at 4 breakpoints
- **OpenAI / Azure OpenAI**: derive deterministic prompt-cache keys from the stable prefix so GPT routes can reuse cached prefixes across follow-ups and profile-based routing
- **OpenRouter GPT-style routes**: keep the same stable-prefix partitioning and cache epoch tracking without Anthropic markers

This is why dynamic sections such as current time, layered memory sections, and turn guidance are intentionally kept out of the stable prefix. Explicit `L2/L3` recall stays outside the prefix until a tool call pulls it in for the current turn.

### Section budgeting

Budgets are enforced per section rather than after building one giant prompt.

- each section can be truncated independently
- optional sections can be dropped by priority
- execution logs report which sections were truncated or dropped

This keeps failures interpretable when token pressure rises.

## Turn Budget Model

CoWork now follows a Claude-style turn-budget model for main tasks.

- ordinary interactive desktop tasks do not receive an implicit strategy-derived `maxTurns`
- `maxTurns` and `windowTurnCap` are explicit-only controls
- `turnBudgetPolicy` only matters when an explicit window cap exists
- helper contexts can still use deliberate caps, such as sub-agents, verification helpers, and managed-session templates

This means the runtime now separates two safety layers:

- **window caps**: optional, explicit, and intended for bounded helper or unattended runs
- **runaway protection**: always-on lifetime caps, emergency fuses, loop detection, mutation checkpoints, and recovery policies

When no explicit window cap exists:

- the runtime does not throw `Global turn limit exceeded: X/X`
- it does not emit window-exhaustion events for an implicit cap
- it continues until the task completes, hits a real blocker, or trips a lifetime/emergency safety policy

When an explicit cap exists:

- `hard_window` still stops at the configured turn count
- `adaptive_unbounded` still soft-lands and can recover bounded follow-up turns before escalating to a safety stop
- task telemetry records whether the cap came from explicit config, a managed template, or an internal helper flow

## Forked Session Lifecycle

Forked sessions use the same execution runtime as ordinary sessions, but their creation path is intentionally non-executing.

Creation flow:

1. The daemon creates a new task row with a fresh `sessionId` and lineage fields from the source task.
2. Replayable history is copied from the source task into the forked task.
3. The forked task remains `pending`.
4. The renderer selects the forked task and shows the copied transcript.
5. No executor turn begins until the user sends a prompt in the fork.

This separation is required because a fork is a draft branch, not an implicit continuation request. The UI must not show a running spinner or stop button for a pending fork. The backend must not call `startTask`, route work to a provider, run tools, create a worktree, or emit task-start lifecycle events during fork creation.

After the user sends the first prompt in the fork, execution resumes through the normal follow-up path. The executor restores runtime state from the copied events before building the next prompt, then appends the new user message and starts the turn. From that point forward, the fork behaves like any other active task with an inherited transcript and independent future events.

Forked sessions are listed as top-level recent sessions in the sidebar. The source relationship is still available through `branchFromTaskId`, so detail views can offer parent navigation without changing the session list hierarchy.

Side Chat is a special fork-backed session source for questions about an active parent task. Unlike a normal fork, it starts as read-only chat, keeps cloned parent events hidden from the side panel transcript, injects live parent-status context for status questions, and denies tools so side questions cannot steer or mutate the parent session. See [Side Chat](side-chat.md).

## Output Budget Policy

The resolver in `src/electron/agent/llm/output-token-policy.ts` derives a budget for each initial
turn, tool follow-up, continuation and eligible retry. It resolves model identity independently
of the endpoint, then applies request overrides, reasoning needs, endpoint limits, available
context and spend limits. Re-evaluate the constraints when changing routes. The
`llm_output_budget` diagnostic identifies the binding constraint.

Both direct and routed DeepSeek V4 Pro continuations default to 16,000 tokens under equivalent
settings. The [provider budget table and reproducible comparison](providers.md#output-budgeting)
document the overrides, limits, and cost and throughput assumptions. Offline estimates do not
measure live provider latency. Truncated tool arguments cannot authorize a dispatch.

## Delegation Contract

A runtime selection or an approved, scoped delegation authorizes an external handoff. Mentioning
an agent in instructions, quoted text, an attachment, a project description or an email address
does not select it. A proposed external child identifies the target and shows the brief for
approval. The host rechecks permissions on the initial turn and on follow-ups. An explicit
provider block or refusal stops automatic rerouting. Select local collaborators using the
composer's role choices.

### Worker roles

Delegation supports:

- `auto`
- `researcher`
- `implementer`
- `verifier`
- `synthesizer`

If `worker_role` is omitted or set to `auto`, the runtime infers a role from the delegated request:

- read/search/investigate/audit-without-edits -> `researcher`
- review/check/test/validate/second-opinion -> `verifier`
- merge/combine/summarize predecessor outputs -> `synthesizer`
- everything else -> `implementer`

A researcher cannot look at pictures. When a delegation gets that role, asked for or inferred, but the
work is a picture check, it runs as a `verifier` instead, and the tool result says so when the role was
asked for. A picture check is a `vision` capability hint, a prompt that says to use `analyze_image` or
`read_pdf_visual`, or one that asks to look at a named picture file, at PDF pages, or at frames,
screenshots or other pictures it only describes.
The role stays `researcher` when the picture is only mentioned in work on code or text, when a described
picture may be code or data (a call stack frame, an image component), for a text extraction with no
`vision` hint and no picture tool in the prompt, when the work also needs the web, when the parent may
not use the picture tools itself, and for an agent picked with `acp_agent_id` or `runtime`. Choose
`implementer` when the work also needs commands.
Test: `src/electron/agent/__tests__/picture-check-role.test.ts`.

### Structured delegation brief

Every delegated target receives a brief with the same fields:

- objective
- resolved worker role
- parent task and current-step context
- scope in
- scope out
- known findings or evidence
- expected deliverable
- evidence requirements
- completion contract

The structured brief is used for:

- native child tasks
- orchestration-graph delegation
- `/multitask` lane child tasks
- ACP-targeted delegation
- external runtime delegation

### Role enforcement

The resolved role is applied through the worker-role registry so the child inherits:

- execution expectations
- completion contract
- tool restrictions
- verifier-specific or researcher-specific behavior where applicable

Researcher work is limited to local workspace inspection. Shell, browser, computer-use,
connector, MCP, and other system actions are denied by the read-only contract. Assign
web or external-service research to a separately authorized task.

A verifier is read-only in the same way, with one addition: with
[your consent](permission-system.md#looking-at-pictures-and-pdf-pages) it may look at pictures
and PDF pages with `analyze_image` and `read_pdf_visual`. Without a saved answer it asks in the chat of
its main task.

A read-only agent reports once, when it ends. It cannot wait for a later file, and a verifier
cannot send notes. To have a corrected version checked, the main task starts a new verifier and
gives it the earlier finding.

The researcher boundary is re-applied at daemon entrypoints and when the executor
merges or restores task configuration. Turn-only overrides and recovered queued
messages cannot restore shell, write, or external ACP runtime access. The boundary
does not depend on an older saved task already having `readOnlyExecution` set.

Extraction-mode guardrails, fanout limits, and depth limits still apply on top of the role contract.

## Verification Guidance

A text answer can be a single word, number or sentence in any language. The output contract
controls the check. Character counts, an English findings vocabulary and Markdown structure
are poor measures of correctness. A status-only reply may prompt clarification. A request to
produce a file or perform an action requires evidence from this run. A statement that a format
is unavailable can answer a factual question. It cannot supply a requested document.

A mandatory verifier must finish and return a usable verdict. A thrown exception, timeout,
missing result or blocking verdict withholds success. If the work otherwise passed, the desktop
can run the read-only verification again on the same run. A clean retry never reproduces the
original operation. See [recovery actions](work-session-model.md#recovery-actions).

The time limit of the final check follows the files it has to look at: 5 minutes, plus more for each
picture, video, PDF, Office document and other file, up to 15 minutes. A check that makes no progress for
150 seconds ends earlier. Time in the queue does not count, and an open
question to you is not taken for standing still. The rules are in `src/electron/agent/runtime/verification-scope.ts`.

### Checklist reminders

`task_list_create` and `task_list_update` can append an immediate reminder directly to the tool result when:

- all implementation items are complete
- no verification item exists
- the current plan does not already provide verification coverage
- the task is not already on a verified path that covers verification explicitly

That reminder is returned in the same tool result envelope that the model sees.

### Session reminder

The runtime still keeps the session-level verification nudge state and emits:

- `task_list_created`
- `task_list_updated`
- `task_list_verification_nudged`

This remains the replayable source for renderer and restore paths.

### Pre-finalization reminder

Before a task is allowed to wrap up, the executor can inject a pre-finalization reminder when required evidence is still missing, including:

- required test runs
- required execution-tool evidence
- required Playwright QA evidence
- pending verification checklist items
- later machine-checkable verification requirements implied by upcoming steps

The post-hoc verification runtime still remains the final enforcement path. These reminders exist to steer the model earlier, not to replace the final gate.

## Runtime Boundaries

The current split is:

- `SessionRuntime` owns session-state buckets, checklist state, recovery state, tool visibility/render caching, and snapshot restore
- `TaskExecutor` owns profile-aware bootstrap, planning, finalization, completion policy, and the execution prompt section cache
- `TurnKernel` owns a single active turn

Profile definition and path enforcement stay outside the turn kernel: shared profile contracts live
in `src/shared/access-profiles.ts`, resolution in `src/electron/security/access-profile-resolver.ts`,
and filesystem enforcement in `src/electron/security/access-profile-paths.ts`.

That keeps state ownership explicit while still letting planning, execution, follow-up, delegation, and verification share the same runtime concepts.

## Related Docs

- [Session Runtime](session-runtime.md)
- [Architecture](architecture.md)
- [Features](features.md)
- [Project Status](project-status.md)
- [Access Profiles](access-profiles.md)
- [Reliability Flywheel](reliability-flywheel.md)
