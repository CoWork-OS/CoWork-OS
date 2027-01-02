# CoWork OS Architecture

CoWork OS is a free, open-source, GUI-first, CLI-capable local AI super app, everything app, and runtime for task execution, many-agent orchestration, generated knowledge-work artifacts, background operator loops, and multi-surface automation. Its open multi-provider harness keeps tools, skills, memory, agents, approvals, artifacts, and workflows above the model-access layer so supported routes can change without replacing the surrounding work environment.

## From request to verified result

The local daemon coordinates a run against the profile's SQLite database. An open conversation can
span several runs. A project can contain several tasks. Each task run has its own evidence.

| Decision                             | Owner                                                     | Durable boundary                                                                                                                                  |
| ------------------------------------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who starts the request               | Composer, task admission and the configured runtime       | A submission ID binds the request and its attachments. Repeating an identical submission returns the original task.                               |
| Which changes can be attempted       | Permissions, tool policy and `ToolAttemptTracker`         | Each write or unknown effect has a recorded intent before dispatch. The host supplies the attempt identity.                                       |
| What the tool reported               | `runtime/tool-outcome.ts`                                 | The classified result feeds the model, timeline and attempt store. A submitted job awaits a final receipt.                                        |
| Whether the result meets the request | `src/shared/run-outcome.ts` and the run's evidence checks | The decision includes the outcome, reason, missing work and next action.                                                                          |
| Which transition wins                | `TaskStore.transitionAndRead`                             | The database checks the expected run, revision, prior state and outstanding changes before saving a decision, event and projection work together. |
| What can advance                     | `classifyRunOutcome` and declared project output checks   | Clients share the outcome. A project can also require the exact output revision and human acceptance.                                             |

The run ID identifies a particular execution within a task. A revision changes when its lifecycle
or a recovery decision changes. A delayed reply cannot take ownership of a newer run. Terminal
decisions use the saved snapshot from inside the transaction. Only the winning host publishes
the result. The timeline outbox lets an inline host or a database worker rebuild session views
after a crash. Rebuilding those views never invokes a provider or dispatches a tool.

On upgrade, an initial run can use the existing task ID. Additive columns retain older events,
attempts and uncertain writes. A historical completion with no outcome remains readable as
**Unverified**. Keep the database and open attempts when rolling back a client. If a coordinator
cannot read its change log, hold affected writes for inspection until storage is restored.

See [execution and receipts](execution-runtime-model.md#tool-attempts-and-unknown-outcomes),
[session lifecycle and recovery](work-session-model.md#lifecycle-contract),
[project revision review](project-delivery.md), [CLI results](cli.md), and
[how to check run outcomes](verified-run-checks.md).

## Device runs and team rooms

The Devices panel uses the Control Plane to coordinate paired desktop and daemon workers.
Each worker owns its tasks, approvals and workspace files. The desktop coordinator tracks
assignments and delivery receipts, reserves a destination before migrating work and relays
opted-in outbox revisions. For protected runs, a conditional write to the configured cloud
bucket selects one coordinator. A replacement must verify worker identities and acquire the
lease before dispatching work. See [device runs](remote-access.md#run-tasks-across-devices)
and [coordinator recovery](remote-access.md#automatic-coordinator-failover).

[Team rooms](remote-access.md#team-rooms) replicate signed events between members. Each host
reconciles its own assignments through the task runtime. The desktop, CLI and agent tools
share the room protocol and membership rules.

## Bounded phone voice

The opt-in Control Plane `/ui` voice preview uses shared registration in desktop and Node hosts. The host owns the Realtime connection and existing provider credentials. A profile-local durable ledger reserves a full response bound before audio forwarding, and retains unknown usage across failures/restarts. Scoped open-task snapshots and inert drafts are the only model capabilities; review fills the existing task form and never dispatches work. Session identifiers isolate stale phone messages after reconnect. See [Live phone voice](live-phone-voice.md) for protocol, pricing assumptions, recovery and release limitations.

## Core Architecture

- **Electron main process**: task orchestration, agent runtime, heartbeat orchestration, IPC, and tool execution
- **React renderer**: desktop UI, the Bots page (with Workspace agents), Mission Control, task timeline, settings, task boards, approval dialogs, xterm.js terminal tabs, and monitoring surfaces for managing many agents visually while the external CLI covers terminal-native starts
- **[Desktop task flow](core-desktop-experience.md)** uses local session state to show waiting and recent work on Home. Project drafts stay with their folder. The renderer groups outputs by turn and workspace path, refreshes clean viewers after writes and asks before discarding unsaved edits. The save handlers in Electron target the opened file even when another folder contains a file with the same name.
- **First-result setup**: onboarding opens on an editable task request, reuses configured model access, and keeps the existing guided personalization optional. A renderer preflight holds new task and local follow-up submissions while users connect explicitly named apps through existing connector controls. Cancellation restores the request; admitted work uses the normal task runtime, workspace permissions, and approvals. Pending preflight requests stay in renderer memory. See [First-result onboarding and contextual connections](first-result-onboarding.md).
- **Model-access layer**: supported account connections, provider APIs, compatible gateways, cloud credentials, local inference, and explicitly delegated external agent runtimes resolve through shared provider interfaces. Route-specific capabilities, eligibility, limits, and billing remain visible rather than being flattened into a promise of universal model parity. See [Model Providers](providers.md).
- **GPT-6.3 Astra model access** uses `gpt-6.3-astra` for ChatGPT subscriptions, the OpenAI API, OpenCode Zen, and matching Azure deployments. OpenRouter and Vercel AI Gateway use `openai/gpt-6.3-astra`. Google Cloud's OpenAI publisher uses the Responses API. Pi preserves the selected backend and sends the exact model ID even when its bundled registry predates Astra 6.3. See [provider setup](providers.md) for availability and limits.
- **GPT-6.1 Terra model access**: ChatGPT subscription, OpenAI API, OpenRouter, and OpenCode catalogs offer `gpt-6.1-terra` (with the `openai/` prefix on OpenRouter), including cached model lists. OpenAI and named Azure Terra deployments use the Responses API. Reasoning controls, the 1,050,000-token context window, the 128,000-token output limit, and first-party pricing are model-specific; provider and account entitlements still determine access.
- **MLX-LM local inference lane**: the `mlx` catalog entry is implemented as an OpenAI-compatible local provider. The renderer uses the shared custom-provider settings model; Electron validates native macOS `arm64` plus `mlx_lm`/`mlx.core` imports, owns the `mlx_lm.server` subprocess and `/v1/models` readiness probe, and the provider adapter sends `/v1/chat/completions` requests. The server shares CoWork's local-AI process slot and port with `hf-agents`; it is not an embedded Electron dependency or an externally exposed production gateway. See [MLX-LM Local Inference](mlx-lm.md).
- **Atomic Chat inference lane**: the opt-in `atomic-chat` catalog entry connects to an already-running Atomic Chat `/v1` API, resolves exact model IDs from `/v1/models`, and exposes typed discovery/connection states without silently replacing a saved model on failure. It sends non-streaming chat/tool requests through the existing provider interface. CoWork does not start Atomic Chat, install models, or import Atomic Agent's loop; its task, permission, approval, scheduler, evidence, and cancellation boundaries remain authoritative. The opt-in `local-balanced-v1` profile adds bounded local budgets and admission control. See [Atomic Chat inference](atomic-chat.md) and [local-model execution](local-model-execution.md).
- **Tool and connector layer**: file, shell, browser, web, native integrations, document generation/compilation tools including source-first LaTeX PDF compilation, MCP connectors, remote execution, **computer use** (`screenshot`, `click`, `type_text`, and related tools) as a governed desktop-GUI lane (platform helper, single-session lock, policy-gated routing), and on macOS **`native_app`** background control of a specific app window. See [Computer use](computer-use.md) and [Local background app control](local-background-app-control.md).
- **[Verified connector updates](enterprise-connectors.md#verified-record-updates)** use a stable idempotency key and a persistent SQLite ledger in each of the Salesforce, Jira, HubSpot, ServiceNow and Zendesk connectors. The connector reads the destination after a write and checks the requested fields. The MCP client reports an unknown outcome when a required receipt is missing or malformed.
- **[Supervised case closure](enterprise-connectors.md#support-case-closure)** requires current evidence tied to the case before dispatch and after readback. A verified status change still requires review if the customer reports a recurrence or work remains open.
- **[Emergency pause for external writes](enterprise-connectors.md#emergency-pause-for-external-writes)** persists workspace pauses across agents and restarts. CoWork checks MCP, native integration, HTTP, shell and browser actions at dispatch. A server pause affects only that MCP server. Resuming requires the current revision and desktop confirmation.
- **[Case closure pilot](features.md#case-closure-pilot)** counts a verified case once across tasks and retries. The reporting reader combines durable case keys, tool attempts and receipts. Review costs and savings are estimates.
- **[Incident recovery](enterprise-connectors.md#incident-recovery)** snapshots affected calls in the pause transaction. The desktop combines the journal with task evidence and records confirmed decisions separately from external actions.
- **[Affected records](enterprise-connectors.md#affected-records-for-shell-browser-and-api-actions)** links guarded shell, browser and API actions to signed destination receipts. Only a configured destination can confirm the record set.
- **[Automatic connector pause](enterprise-connectors.md#automatic-pause-after-a-verified-contradiction)** commits a verified contradiction and the workspace pause together in the journal worker. See `incident-trigger.test.ts`.
- **[Signed comparisons](enterprise-connectors.md#signed-comparisons-for-automatic-containment)** bind independent destination checks to external actions. The journal worker saves the first accepted result and any resulting pause atomically. See `affected-records.test.ts`.
- **[Detection coverage](enterprise-connectors.md#incident-detection-coverage)** reports recent checks, verified automatic pauses and coverage gaps for the selected workspace. See `incident-coverage.test.ts`.
- **Remote MCP OAuth layer**: streamable-HTTP MCP servers can sign in with OAuth 2.1. Delegate identities use authorization code with PKCE and an http or https loopback redirect (https uses a per-sign-in self-signed certificate held only in memory); ambient identities use RFC 7523 JWT bearer assertions. Endpoints come from a preset (Workday), manual entry, or RFC 9728/8414 discovery. The transport renews tokens before expiry and once after a 401, records refresh proofs so approved calls keep their authority, backs off on 429, and never resends a tool call after a 503. Servers with more than 25 tools load them on demand through `tool_search`. Workday preset servers also have in-app agent setup: an admin API client signs in (token kept in memory only) to register the external agent's skills and tools through the tenant's ASOR API. Renewal is plain Node, so it works in headless runs and the daemon. See [Remote MCP servers with OAuth](remote-mcp-oauth.md).
- **Secure MCP tunnel layer**: outbound-only WebSocket clients can expose selected local/private MCP JSON-RPC endpoints through a CoWork-operated or self-hosted relay, with separate client/caller tokens, relay-side policy, local policy, request limits, and audit events. See [Secure MCP Tunnels](secure-mcp-tunnels.md).
- **MCP connection lifecycle and events**: modern discovery uses the server's connection timeout (30 seconds by default), separate from tool request deadlines, and failed connections close their transports. Before webhook routing is configured, a receiver can select another loopback port when the default `8766` is occupied. Explicit routing stays fixed, and Event Triggers shows the active forwarding address. See [MCP Events](mcp-events.md).
- **Browser upload accounting**: the shared host upload sink reserves durable byte/file budgets before staging and retains committed usage across restarts at workspace, profile, and host-data-root scope. A locked atomic ledger is outside browser upload authority; uncertain cleanup stays charged. Default limits are 512 MiB/2,048 files per workspace, 1 GiB/4,096 files per profile, and 4 GiB/8,192 files per host data root, with 60 admissions per profile per minute and a 1 GiB target free-space floor. See [Browser preview](browser-preview.md) for persistence and local recovery.
- **Terminal tab layer**: workspace terminal tabs use xterm.js in the renderer and `node-pty` in Electron so user-visible terminal work flows through native PTYs instead of custom text emulation. macOS launches the user's login shell with zsh prompt/cwd integration; Windows launches `cmd.exe` through node-pty's ConPTY/winpty backend with a cwd-only prompt. See [Terminal Tabs](terminal-tabs.md).
- **CLI runtime layer**: the `cowork` command provides an interactive terminal UI and local one-shot task runner on top of the same database, settings, providers, workspaces, skills, MCP servers, and agent runtime as the desktop app. Local `cowork run` prefers a hidden Electron app-entry mode (`--cowork-cli-direct-run`) so encrypted desktop settings keep the same app identity. `--remote` is the explicit Control Plane client path. See [CoWork OS CLI](cli.md).
- **Composer mention layer**: the renderer and Electron preload expose a grouped `@` autocomplete for Agents, configured Integrations, and Files. Integration mentions are resolved locally, render as rich chips, persist in task/session metadata, and inject soft routing guidance into the executor without changing permissions or `allowedTools`. See [Composer Mentions](composer-mentions.md).
- **Composer prediction layer**: enabled-by-default renderer predictions request a bounded recent conversation through main-window-only Electron IPC after completion. The selected provider supplies its Cheap model when profile routing is enabled, or its default model otherwise; generation consumes tokens even when suggestions are dismissed. One cancellable provider call, a bounded queue, revision checks, and a successful-result cache fence stale work. The first usable prediction enables a persistent sidebar notice with a one-time tooltip and a link to the Appearance on/off setting. See [Composer Predictions](composer-predictions.md).
- **Message shortcut layer**: the renderer exposes one `/` picker for deterministic app commands and skill-backed workflow shortcuts. Shared app command parsing handles `/schedule`, `/clear`, `/plan`, `/cost`, `/multitask`, `/compact`, `/doctor`, and `/undo`; plugin-pack aliases resolve to target skill IDs before generic skill slash execution. Skill-backed picker selections insert editable slash tokens before launch, and Claude-for-Legal workflows can surface structured main-view matter intake cards. See [Message Box Shortcuts](message-box-shortcuts.md) and [Claude-for-Legal Workflows](claude-for-legal.md).
- **Command menu layer**: Cmd/Ctrl+K opens one renderer overlay (`src/renderer/components/CommandMenu`) over app actions and sidebar destinations, the sessions already loaded in the app, file names in the current workspace, the Settings sections (the Settings sidebar list and its search terms, loaded with the Settings chunk) and message text through the existing `queryUnifiedRecall` IPC for the current workspace. File search is the one main-process piece: `filehub:search-workspace` walks the workspace folder (no hidden names, dependency or build folders, symbolic links, or operating-system folders; capped at 50,000 files and 2 seconds, one walk at a time) and keeps the list for 30 seconds (`src/electron/file-hub/workspace-file-search.ts`). Its Shortcuts scope lists the app's keyboard shortcuts from one renderer table (`keyboard-shortcuts.ts`); the sidebar reports its session order so the session 1–9 and next-session-that-needs-you shortcuts follow what it shows. See [Command menu](command-menu.md) and [Keyboard shortcuts](keyboard-shortcuts.md).
- **Window capture shortcut** (macOS): `src/electron/window-capture/` registers Cmd+Shift+2 from `TrayManager` while `TraySettings.windowCaptureShortcut` is on. A press resolves the frontmost app through `ChronicleSourceResolver` (refusing CoWork's own process), picks that window from `desktopCapturer` window sources (never one of CoWork's own windows), optionally OCRs it, and sends one `WINDOW_CAPTURE_RESULT` to the main window. The renderer turns it into two composer attachments (the PNG and a Markdown note); nothing reaches a model until the person sends. See [Keyboard shortcuts](keyboard-shortcuts.md#attaching-the-window-you-are-looking-at-macos).
- **Dictation shortcut** (macOS): `src/electron/dictation/` registers Control+Shift+Space from `TrayManager` while `TraySettings.dictationShortcut` is on (off by default). A press shows a non-focusable panel window that records the microphone with `MediaRecorder`; its own in-memory session answers one `file:` URL from memory (a data: URL is not a secure context, and nothing is written to disk) and its permission handlers allow audio capture for that page only. Main drives the page with `executeJavaScript` and takes the WebM bytes back as the return value, so the page has no preload or IPC. The audio goes to `VoiceService.transcribe` with `quiet` (no `voice:transcript` event to the main window), and `paste-into-front-app.ts` snapshots every clipboard item (never nspasteboard.org concealed or transient entries), writes the text marked transient, posts Cmd+V through Quartz events from JavaScript for Automation (Accessibility only, no Automation permission), and restores the snapshot only if the pasteboard's change count (read through AppKit) hasn't moved since its own write. The text is only copied when the frontmost app (AppKit bundle id and pid) changed since listening started, and line breaks become spaces. Escape is registered only while dictation is under way. See [Keyboard shortcuts](keyboard-shortcuts.md#dictating-into-any-app-macos).
- **Meeting recorder**: `src/electron/meetings/recorder/`, owned by `TrayManager` and started over `meetingRecorder:*` IPC from Settings or the command menu. A non-focusable pill window in its own in-memory session (one `file:` page served from memory; permissions for that page only: microphone, and a screen capture whose `audio: "loopback"` carries the computer's sound when `TraySettings.meetingCallAudio` is on) mixes both with WebAudio and records 5-minute WebM parts. Main pulls the bytes with `executeJavaScript` every 15 s into `<userData>/meeting-artifacts/local-recordings/<id>/` (0600), transcribes finished parts in order with `VoiceService.transcribe` (`quiet`), keeps the text and deletes the audio. Stop saves a `local` meeting artifact through `MeetingArtifactsService.saveLocalMeeting` and removes the folder; leftovers from a quit or crash are recovered later. **Write notes** creates an unmarked task that names the artifact; the agent reads it with `meeting_artifact_get`. See [Meeting Artifacts](meeting-artifacts.md#recording-a-meeting-on-this-computer).
- **Voice task shortcut** (macOS): `src/electron/voice-tasks/` registers Control+Shift+Return from `TrayManager` while `TraySettings.voiceTaskShortcut` is on (off by default). It reuses the dictation pill (wider, with a "To:" chip and Open) and `VoiceService.transcribe` with `quiet`. The words are shown for 3 seconds before they are sent. A new session is created by `TrayManager.startVoiceTask` in the most recently used workspace with `promptProvenance: "user_spoken"`: the person's for completion alerts and startup recovery, but never "typed", so the admin-lane tools stay hidden (`isTaskPromptFromUser`). Steering sends an unmarked follow-up (`agentDaemon.sendMessage`) to one of up to three working sessions the person started, picked in main (`voice-task-sessions.ts`) and checked again at send time: still working and not waiting on an approval or question. The pill reports only button names; task ids and text never come from the page. Dictation and voice tasks don't run at once. See [Keyboard shortcuts](keyboard-shortcuts.md#starting-or-steering-a-session-by-voice-macos).
- **Live session** (macOS): `src/electron/live-session/`. `TrayManager` registers the live session shortcut (Control+Shift+L by default, from the encrypted `live-session` settings category) while it is turned on, and creates the `LiveSessionHost` once, on first use. A session works in the app that was in front: a voice model adapter (OpenAI-protocol, Gemini Live or the voice pipeline) holds the provider socket in main, and every action goes through `native_app` and the normal tool policy with the helper's `liveIdleMs` allowance ([Background app control](local-background-app-control.md#live-session-allowance)). The pill (`live-session/pill/`) is a non-focusable panel in its own in-memory session that may use the microphone only and has no network; its sandboxed preload hands the page one `MessagePort`, and main validates each message (PCM16 within a size cap, played milliseconds for replies it sent, button ids with the sequence number of the card on screen). Quick checks can only add a confirmation. Spending is held and settled in a durable ledger, with per-session and lifetime caps. Dictation, voice tasks and live sessions don't run at once. See [Live session](live-session.md).
- **Chronicle screen-context lane**: desktop-only passive recent-screen capture, local ranking/OCR enrichment, source resolution, provenance-aware `screen_context_resolve` tool exposure, and promotion of task-used observations into workspace-backed `screen_context` evidence plus optional linked background memory generation. See [Chronicle](chronicle.md).
- **Managed resource layer**: first-class `ManagedAgent`, `ManagedEnvironment`, and `ManagedSession` resources package reusable execution definitions and durable run identities on top of existing `Task`, `AgentTeamRun`, and `SessionRuntime` primitives. The renderer exposes them through Workspace agents on the Bots page, but all manual agent actions create runtime managed sessions and open their backing tasks in the main task view rather than running in a separate agent-detail chat surface. See [Managed Agents](managed-agents.md).
- **Persistent bot layer**: reusable `AgentRole` identities power the sidebar Bots roster and durable bot conversations. Bot transcripts reuse `Task` and `task_events` storage but are marked with `agentConfig.botConversation`, filtered out of Sessions, and queried by workspace plus role. Workspace-scoped persistent bot teams verify peer messages before waking teammate conversations. See [Bots, conversations, and tasks](bots-and-conversations.md).
- **Structured automation layer**: main-sidebar Automation Studio authors a versioned `RoutineWorkflowDefinition` graph with one starter, typed inputs, variables, branch ports, bounded loops, per-step risk/approval/retry policy, Google account bindings, and retention settings. The Electron runtime validates and activates immutable versions, normalizes schedule/Google/channel signals into a durable deduplicated inbox, runs version-pinned deterministic steps, persists approval/cancellation/recovery state, and applies connector, network, scope, secret, redaction, and retention policy. Prompt-based Routines and task automations continue to compile to Scheduled Tasks, Webhooks, and Event Triggers through compatibility paths. See [Automation Studio](automation-studio.md).
- **Automation/event ingress layer**: scheduled tasks, webhooks, channel events, Google pollers, and MCP connector/resource notifications feed trigger services; structured workflow signals are intercepted into `routine_event_inbox` before execution so restart recovery and idempotency do not depend on renderer state
- **Gateway specialization layer**: channel messages can resolve durable channel/chat/thread specialization records before task creation, applying workspace, agent role, prompt guidance, tool restrictions, gateway context, and shared-memory opt-in on top of the existing gateway session and context-policy model
- **Integration auth notification layer**: shared Electron-side auth detection classifies stale tokens, revoked OAuth grants, missing scopes, sign-in challenges, and connector auth failures; it creates de-duped warning notifications through the existing notification service so users can reconnect integrations in Settings instead of background workers retrying silently
- **Turn and tool orchestration**: a session-scoped `SessionRuntime` owns task-session state, session checklists, permission state, turn coordination, resume/snapshot persistence, and task projection, while a lower-level `TurnKernel` handles the active step, follow-up, or text turn (a follow-up sent while a turn runs is injected at the next step unless it carries `waitForTurn`, which holds it and everything behind it for the turn-boundary drain); a metadata-driven `ToolScheduler` batches concurrency-safe reads, serializes conflicting writes, and keeps tool-result ordering stable
- **Prompt stack and tool guidance**: execution prompts are assembled from named session- and turn-scoped sections with explicit budgets; stable session sections form a provider-cacheable prefix, volatile turn sections stay uncached, memory injection adds the memory folder's `MEMORY.md` and workspace file plus `L0 Identity` and `L1 Essential Story` by default while deep recall (`memory_recall`, `context_recall`) stays tool-driven, retry-aware recovery guidance can inject attempt/retry state plus recent session evidence, and visible tools receive prompt-aware descriptions rendered only after policy and mode filtering
- **Mixture of Agents LLM layer**: the provider factory can expose MoA presets as virtual model routes. A preset resolves tool-free advisor slots first, appends bounded advisory context as a separate user message, and then runs the aggregator slot with the original tools and tool choice. Slot providers can use their own fallback chains, while whole-preset MoA fallback remains explicit. See [Mixture of Agents](mixture-of-agents.md).
- **Additive skill runtime**: canonical task text remains immutable for skill routing purposes, while `use_skill` attaches structured `SkillApplication` context plus scoped runtime directives instead of rewriting the task prompt. Skill `requires.tools` values are eligibility prerequisites and recorded metadata; they do not become task-wide allowlists or hide capabilities needed by later steps. Caller and worker tool-policy boundaries remain authoritative. See [Skill runtime model](skills-runtime-model.md).
- **Delegation graph**: delegated work now runs through a normalized orchestration graph engine so spawned agents, `/multitask` lane runs, team work, workflow phases, and ACP tasks share one run/node/event model
- **Worker roles and verification**: built-in worker roles (`researcher`, `implementer`, `verifier`, `synthesizer`) carry hard tool scopes, delegated work receives a structured brief instead of raw prompt passthrough, and verification runs use both early nudges and a dedicated verdict/report contract. Researchers are restricted to local read-only inspection; saved-task starts, resumes and follow-up overrides reapply the boundary before native/external runtime selection. Web and external-service research require a separately authorized task. See [Execution runtime model](execution-runtime-model.md).
- **Jev structured-decision and harness layer**: an optional typed TypeSafe/OpenRouter route makes bounded model-profile, task-strategy, team/lane, browser-action, loop-control, context-retention, eligible skill/tool, output-guardrail, and semantic tool-review decisions. Deterministic eligibility, access profiles, hard policy, Numbat security, approvals, execution, and verification remain authoritative; Jev calls and provider-reported usage are persisted separately in `jev_call_events`. See [Jev Decision Support and Harness](jev.md).
- **Federated agent orchestration**: ACP registry + remote invocation let orchestrators target local roles or remote A2A-compatible agents under shared approval and policy controls
- **Local persistence**: SQLite, local files, `memory_items` facts, archive memory rows and summaries, the conversation index, checkpoints with structured summaries + verbatim evidence packets, the memory folder (a separate git repo, `~/CoWork Memory` by default) with its dream records, knowledge graph state including temporal edge validity, run records, structured workflow versions/runs/steps/event inbox/event samples/starter cursors, orchestration graph nodes/events, ACP agent registrations and ACP task state, Playbook outcome entries, evidence and reinforcement links (`playbook_entries`, `playbook_success_evidence`, `playbook_success_links`), proactive suggestions and their feedback (`suggestions`, `suggestion_feedback`), Pulse consent windows/outbox/sent-day receipts, usage telemetry, feedback events, `session_runtime_v2` task snapshots, managed-agent tables (`managed_agents`, `managed_agent_versions`, `managed_environments`, `managed_sessions`, `managed_session_events`), `.cowork/memory/topics`, and workspace-kit contracts in `.cowork/`
- **[Artifact review](artifact-review.md)** inspects supported native file writes under existing read permissions. The executor feeds bounded findings to the current agent, which can correct the file through its ordinary tools. Completion records tie checks to the saved revision. The renderer suppresses stale checks after an undo, and an unresolved defect can make the outcome partially successful.
- **Artifact preview layer**: file preview IPC resolves workspace-contained outputs, extracts document content, and enriches artifacts with renderer-ready previews. Spreadsheet previews are extracted in Electron into shared sheet structures (`spreadsheetPreview`) for sheet names, used bounds, display values, formulas, styles, and column widths; workbook formats use `exceljs`, while CSV/TSV use a delimited parser and save back with the original delimiter. Native/app-owned spreadsheet formats such as Numbers and Google Sheets shortcuts are recognized as artifacts but open externally. Word-style document previews are extracted into `documentPreview`; DOCX-like files use Mammoth plus editable block metadata, RTF and ODT/OTT use best-effort local text extraction, legacy DOC attempts local converter fallback, and Pages is recognized for external handling. Web page previews are extracted into `webPreview`; HTML/HTM files and built React output entrypoints return sandbox-ready iframe HTML with local assets inlined where possible, while React-style projects without build output return a structured preview-unavailable state. Existing `content` and `htmlContent` fallbacks remain for compatibility. PPTX previews use `presentationPreview` with fast text/notes extraction, cached `imageUrl` slide PNGs, background full rendering through Codex `@oai/artifact-tool`, local `soffice` + `pdftoppm` fallback, in-flight render dedupe, and text-only fallback when image rendering is unavailable.
- **Browser V2 workbench layer**: interactive browser-use tools target a renderer-owned Electron webview by default, with main-process automation owned by `BrowserSessionManager` and routed through Electron `webContents.debugger` / CDP. The main process maps `{ taskId, sessionId }` to the webview's `webContentsId`; browser tools route navigation, accessibility snapshots, ref-aware click/fill/type/read/hover/drag/upload actions, dialogs, downloads, diagnostics, emulation, tracing, and screenshots to that visible session. The renderer opens the resizable right-sidebar/fullscreen Browser Workbench on demand and carries status, screenshot capture, annotation handoff, diagnostics UI, snapshot overlay state, cursor events, and viewport events so users can see agent movement and responsive breakpoint changes over the page. The embedded session uses a persistent per-workspace partition isolated from system Chrome; explicit forced-headless, profile, browser-channel, Chrome DevTools attach, and Browser Use Cloud provider options keep Playwright/local, external-CDP, and remote stealth-browser fallback paths available when explicitly needed. Browser preflight and pinned fetch honor explicit administrator internal-host exceptions. Browser Use Cloud external debugger attachment is unavailable and rejected before remote session allocation. Real-browser profile control requires explicit consent, and Browser Use Cloud is explicit opt-in for public HTTP(S) targets with private/local target blocking and remote-session stop handling. See [Browser Workbench](browser-workbench.md) and [Browser V2 Architecture](browser-v2-architecture.md).
- **Private browser credentials**: the toolbar and `browser_vault` share a main-process service for exact-origin login, 2FA, address, and card entry. Owner-only IPC collects private answers outside task messages; local secrets require OS encryption and manager unlock sessions remain in memory. Saved-secret release requires native approval; agent card fills also require a fresh non-recurring approval, separate from placing an order. Document/tab/task checks and privacy generations prevent stale approvals and overlapping browser/native captures. Prompt protection persists until the renderer acknowledges clearance. Headless and external browser routes fail closed. See [private browser flows](browser-workbench.md#private-login-password-managers-2fa-and-checkout).
- **Permission engine**: access profiles are resolved first and then layered tool approval decisions combine workspace capabilities, explicit rules, hard guardrails, session grants, workspace-local policy files, legacy modes, and mode defaults including `dangerous_only`, with workspace rule browsing/removal in Settings. New tasks derive command-tool availability from the profile rather than a separate shell toggle.
- **Self-modification gates**: tools that change later tasks stay under the user's control.
  - Admin-lane tools (persona, behavioral rules, expertise, lore, heartbeat, integration setup) are offered only on the user's own words. A task's `promptProvenance` and a follow-up's `textProvenance` are set to `user_typed` by the main-process paths a person types into; agent output, automations, other agents, page content and attached file text never count.
  - A skill draft is saved by the user's click on its card (`SkillDraftService`), and `skill_proposal` approve asks the user with the exact draft.
  - `PermissionEngine` turns silent allows for writes to `.cowork/skills/**` and `<workspace>/skills/*.json` into once-only asks.

  See [Agent Self-Modification Gates](security/self-modification-gates.md).

- **Runtime visibility surfaces**: the task runtime emits learning progression, unified recall, persistent shell, live terminal tabs, routing events, semantic tool-batch summaries, curated external progress relays for text-first channels, session-checklist events, and follow-up completion events into Mission Control and the renderer so operator state stays visible instead of hidden in services
- **Everything Workbench artifact surfaces**: completion cards, timeline details, and Files panels share output metadata so generated docs, sheets, decks, web pages, PDFs, previews, and live browser sessions stay attached to the task that produced or used them. Spreadsheet outputs render as compact cards; editable workbook/CSV/TSV files open into a sidebar/fullscreen artifact workbench with editable grid state, persisted sidebar width, and fullscreen follow-up context, while native app formats keep external-app/folder actions. Word-style document outputs render as compact cards; DOCX opens into a direct-edit sidebar/fullscreen document workbench with Google Docs-style controls, save/copy actions, persisted sidebar width, fullscreen follow-up context, and preview refresh after follow-up edits, while non-editable document formats keep best-effort preview and external-app/folder actions. Presentation outputs render as compact cards; PPTX opens into a sidebar/fullscreen presentation workbench with thumbnails, navigation, zoom, speaker notes, cached slide rendering, persisted sidebar width, and deferred refresh after follow-up completion, while legacy PowerPoint formats keep external actions. Web page outputs render as compact cards; generated HTML/HTM and built React output open into a sandboxed sidebar/fullscreen iframe workbench with browser/folder/copy actions, persisted sidebar width, and deferred refresh after follow-up completion, while React-style projects without build output show a build-output-needed state instead of starting a dev server. Sidebar widths are clamped by one shared constraint helper (`src/renderer/utils/resizable-sidebar-layout.ts`, mirrored in CSS) so the main conversation column always keeps its minimum width and the sidebar minimum shrinks in narrow windows. Live website testing opens a browser workbench in the same right-sidebar/fullscreen model so the agent can interact with a visible page and validate responsive breakpoints without launching an external browser. LaTeX PDFs compiled through `compile_latex` carry `sourcePath` metadata so the renderer can pair the editable `.tex` source with the generated PDF in one artifact workbench.
- **Lifecycle reconciliation**: completion persists terminal task state before emitting terminal events, and resume paths re-derive canonical persisted status before writing `executing`, so late approval or follow-up resumes cannot reopen completed tasks
- **Completion hardening**: verified-mode evidence bundles, a model review of whether plan steps serve the task, step decomposition heuristics, read-only entropy sweeps, and verifier verdict/report projection make completion checks more explicit without mutating the task's final result
- **Outcome classification**: ACP (acpx) prompt results pass through one classifier (`src/electron/agent/runtime/acp-prompt-outcome.ts`) shared by initial prompts and follow-ups. A stop reason is not success: `end_turn` completes only with a final response or a reported file that exists in the workspace, limits become budget-exhausted partial success, refusals and missing/unknown reasons fail, and externally reported cancellation is persisted through the daemon's shared cancellation cleanup. A local cancellation always wins, and ACP completion never records learning success
- **Agents the person added**. `src/electron/agent/connected-agents/` runs installed programs over the Agent Client Protocol, without acpx. The executable and fixed arguments come from `programs.ts`. The installed Codex speaks its own app-server protocol, which `codex-rpc.ts` translates. `ConnectedAgentRunner` has the same shape as the Claude Code runner. Each turn passes `admitConnectedAgentTurn` and `resolveConnectedAgentAccess`: Full access, or for Codex and OpenCode also Ask for approval, for which `codex-rpc.ts` and `ask-first.ts` make them ask before every change. See [Running a session in another agent](connected-agents.md)
- **Scheduled-run accounting**: each cron job keeps versioned per-category outcome counts (`src/shared/cron-outcomes.ts`, `src/electron/cron/outcome-counts.ts`) recorded together with each run's history entry. Run success is `ok / classified attempts`; partial, needs-attention, failed, cancelled, skipped, and unknown-outcome runs are reported separately, follow-ups are classified from the thread's durable result, and legacy aggregates keep their old semantics for existing callers
- **Learning evidence**: Skill drafts for repeated work and success context read the `playbook_success_evidence` ledger (`src/electron/memory/PlaybookEvidenceStore.ts`) instead of searching memory text. Outcomes are `playbook_entries` rows, not archive memories, written only when memory settings allow (privacy redaction applied); only terminal-ok executions with a durably recorded entry create success evidence; one row per task; the ledger holds no text, so readable fields come from the source entry and private entries are never served; reinforcement is a durable link that requires a deterministic relevance gate plus a matching approach key; corrections and deleted/edited source entries invalidate dependent evidence. Playbook outcomes never reach generic prompt recall or archive synthesis, and skill proposals carry evidence provenance (legacy auto-proposals are `unverified` and cannot be approved until revalidated)

## File discovery workers

`glob` and grep candidate discovery run in short-lived Node workers, through
`src/electron/agent/tools/file-discovery-client.ts`, rather than walking directories
on the Electron or daemon event loop. The shared service allows two active scans
and sixteen queued requests, with separate 30-second queue and worker deadlines.
Workers are terminated after success, failure or timeout. The worker entry point is
emitted in the desktop, daemon and CLI distributions.

`read_files` batches include and exclude patterns into one traversal, retaining
individual pattern result limits and warnings. Fixed directory prefixes and
root-qualified `./` patterns prune unrelated branches. Directory listings are
reused within a request, and identical in-flight requests with the same filesystem
policy and task read context coalesce. Completed results are not cached, so later
searches observe file changes.

The worker receives only the workspace filesystem policy and the current tool
call's memory and applied-skill read grants. The existing access evaluator still
checks deny rules, credential stores, symlinks and memory boundaries. Grep retains
its project access checks and hardened git-ignore discovery. Results are rejected
if the captured task grants or workspace policy change before delivery.

Run `npm run qa:files:worker-smoke` to build all three distributions and exercise
their worker paths with disposable profiles. Its standalone hidden Electron window
also checks renderer IPC and host heartbeat responsiveness; it never starts the
normal application entry point or opens the user's database.

## Renderer loading and diagram execution

Desktop and browser production builds share feature loading boundaries. First-run
setup, Library, Build, Git changes, web access and bot details load when needed.
The screens in `IDLE_PREFETCHED_SCREENS` (`src/renderer/App.tsx`) also load one by
one while the app is idle, and Settings loads its panels the same way once it is
open. They use `preloadableLazy`, so a screen that has loaded shows at once: a plain
`lazy` one keeps its placeholder for about 300 ms even when its code is in memory.
A screen or pane that isn't ready shows the fading app mark. Words such as
"Loading files…" take the `loading-note` class, which shows them only after 0.4
seconds, so a short load doesn't flash them.

Task conversation history loads separately from `MainContent`, so its composer
and task-scoped unsent drafts keep their existing owner during history loading.
React, React DOM and the scheduler share one cached runtime chunk.

Mermaid loads on the first diagram, and each diagram type is its own chunk that
loads when a chart needs it. It draws without touching the page, so charts leave
no temporary elements behind and `create_diagram` checks a chart's syntax in the
main process before showing it. `initMermaid` in
`src/renderer/components/markdown-components.tsx` sets the colours for both
themes. Charts can change single colours but not the theme, security level or
size limits.

Diagram text can come from agents and web pages. Mermaid runs with
`securityLevel: "strict"`, which keeps only web, email and relative links, and
`sanitizeMermaidSvg` then removes scripts, `foreignObject`, event handlers and
`javascript:` links before the SVG enters the page. Invalid charts show their
error and source inline. The optional ELK layout engine is not bundled, because
its single 1.6 MB script exceeds the chunk budget and would run on the UI thread;
a chart that asks for it is drawn with the built-in layout.

Both production build commands enforce the unchanged 500,000-byte budget for
every emitted JavaScript chunk, including optional chunks. The gate binds its
inventory to the actual output directory, complete script list, byte lengths and
SHA-256 hashes. The pdf.js worker is accounted separately and remains shipped.
Run `npm run qa:bundle-sizes` after building to recheck the emitted artifacts.

## Profiles and Isolation

### CoWork Pulse analytics boundary

`PulseService` reads existing local task/event/LLM tables and reduces them to daily counters. It
stores consent windows, an identity-scoped outbox and acknowledged-day receipts
(`pulse_sent_days`) locally; the random profile ID/token, consent revision, identity start/endpoint and any pending deletion live
in encrypted settings. One lifecycle-owned instance serves the desktop timer and Settings IPC; the
daemon keeps its own and settles it before closing the database; CLI commands create a
short-lived one. Shared types, Electron IPC, onboarding, and the Pulse settings panel expose
consent, a tagged preview (`queued` / `candidate` / `ineligible` / `already_sent`), send
outcomes, and deletion-pending retry.

Every user decision runs in one short IMMEDIATE SQLite transaction over the encrypted settings
record, consent windows and outbox, and increments the revision; no transaction is held across
HTTP. A delivery re-checks revision, identity and endpoint before saving any result, so late
responses cannot reverse a decision. A refused settings write (keychain key changed) fails the
operation instead of reporting success. Remote deletion is reported as the collector's acknowledgement; it cannot
retract a request the server already accepted.

HTTPS enrollment/daily requests reach the separate `services/pulse-worker` deployment at
`pulse.coworkosapp.com`. The Worker validates closed payload shapes and stores pseudonyms and
aggregates in D1. A cron prunes old rows; a bearer-protected API serves aggregate reports.
The desktop updater is separate from Pulse. For installed builds, manual checks (Settings) go
directly to GitHub with an 8-second total deadline; background checks (startup) may first ask the
identifier-free CoWork version endpoint for up to 2 seconds. Source checkouts fetch and compare the
exact `origin/main` commit within one 15-second budget that includes local Git probes and the remote
fetch. Their result is explicitly current, a new target, or unavailable; a failed fetch cannot
establish that the checkout is current. Every `UpdateInfo` says whether it is a live answer, no
published release, or an unavailable source check, with its check time. Release metadata is not
cached: a failed release check is an error, same-intent checks are coalesced, and only a manual
check sets the install target. Operator OTLP export and local Usage Insights remain distinct data
flows.

See [CoWork Pulse](cowork-pulse.md) for contracts and delivery limitations, and the
[collector runbook](../services/pulse-worker/README.md) for deployment and recovery. Server
deployment does not publish a Pulse-enabled client release.

### Profile storage

CoWork supports multiple app profiles so one install can keep separate operating environments for different users, clients, or trust zones.

- each profile has its own user-data root, SQLite database, encrypted settings, channel configs, managed skills, and session history
- profile export/import moves a complete app profile bundle without merging it into another profile implicitly
- a profile export runs in a process of its own (`src/electron/profiles/profile-copy.ts`), because a plain copy inside the app would drop SQLite's locks on the open databases
- workspaces still live outside the app profile, but the profile controls the credentials, automations, channels, and runtime state that operate on those workspaces
- profile switching is an app-level concern, separate from personality export/import or workspace-kit files

## PDF edit output

PDF region edits use packaged Noto Sans and Noto Sans CJK fonts with fontkit for Unicode text and style variants. Output creation reserves a unique file exclusively; version selection and asynchronous workspace resolution prevent concurrent edits from overwriting an existing result. Font licenses ship with the assets.

## Access Profiles

Saved HTTP allows retain their effect class, method, body presence, custom-header presence, and credential identity across storage and reload. A rule for an ordinary read cannot authorize data export or protected credentials; legacy ambiguous allows fail closed for sensitive effects. Malformed methods are rejected at the HTTP sink.

Access profiles are task-level policy objects and are separate from app profiles. They combine the
logical sandbox (`read-only`, `workspace-write`, or `danger-full-access`), approval and reviewer
policy, network posture, and optional filesystem/domain scope. The selected profile is applied to
the task workspace before tool registry filtering and per-request permission evaluation.

The shared contract is implemented by `src/shared/access-profiles.ts`, resolved by
`src/electron/security/access-profile-resolver.ts`, and enforced for paths by
`src/electron/security/access-profile-paths.ts`. Profile settings are validated and persisted by
the encrypted permission-settings manager. Custom profiles can inherit only from a policy that is
at least as broad; child tasks, managed sessions, automations, remote dispatch, and worktrees keep
the same ceiling. Missing or invalid named profiles fail closed as unavailable read-only profiles.

QA server commands require explicit command approval and revalidate current task and administrator
authority before launch. Their subprocess networking follows the shared administrator and domain
policy; on-request networking requires a grant bound to the specific invocation and never overrides administrator denial. The grant is not inherited by another shell invocation or execute_code. Restricted execution requires an
approved OS sandbox. Offline macOS servers may listen locally under the loopback listener guard,
which terminates their process group if a non-loopback listener appears.

Direct one-shot shell commands on POSIX systems also lead their own process
group. Abort, timeout, and the final stop escalation signal that owned group in addition to the
existing parent-first descendant cleanup, so a failed process lookup cannot
leave ordinary child processes holding command output pipes open. Sandboxed
commands retain their sandbox lifecycle, and Windows retains tree termination
through `taskkill`.

SPACE is an opt-in remote backend for `run_command` and `execute_code`. Both workspace selection
and administrator permission are required; automatic selection stays local, and explicit SPACE
selection survives Full access without local fallback. Each invocation creates a fresh offline
Linux microVM, copies only selected regular inputs, and publishes only selected new output files
after successful completion and permission/identity checks. Host file tools remain local.
Host-private journals persist mutation intent, bounded output, and publication receipts before
recovery reconciles creation/deletion using their original keys. Unknown commands are never
replayed, cancellation requests independent VM deletion, and failed cleanup blocks adapter reuse.
The settings panel configures file selection; connection credentials stay in the host environment.
See [SPACE sandbox](space-sandbox.md) for limits, experimental API contracts, and live qualification.

See [Access Profiles](access-profiles.md) for the product, API, migration, and edge-case contract.

## Gateway context admission

Gateway authorization grants bind the channel, sender, and DM or group context. Pairing codes are context-specific, revocation removes the corresponding context grant, and ambiguous legacy grants fail closed. Channel settings expose DM and group access independently; an owner or approval decision in one context does not authorize another.

## Heartbeat V3

Heartbeat v3 is the default background automation architecture.

- **Signal ledger**: ambient changes, mentions, manual wakes, and awareness events emit normalized heartbeat signals instead of accumulating raw wake requests
- **Pulse**: cheap, deterministic, non-LLM state reduction that evaluates merged signals, due proactive work, checklist cadence, foreground contention, and dispatch guardrails
- **Dispatch**: escalation lane invoked only when Pulse decides the situation warrants user-visible or task-visible work
- **Run records**: every Pulse and Dispatch execution is tracked, and any heartbeat-created task is linked back to its originating heartbeat run
- **Defer and compress**: foreground manual work suppresses churn by compressing pending signals into resumable deferred state instead of growing a queue
- **Dreaming handoff**: idle pulses offer the memory folder its daily dream, which runs without consuming dispatch budget or creating tasks

See [Heartbeat v3](heartbeat-v3.md) for the detailed runtime contract.

## Build checkouts

Build sessions can use the local workspace or an isolated Git worktree and select an existing starting branch. Checkout reuse validates ownership and preserves files. Missing saved checkouts fail explicitly instead of silently redirecting work to the workspace root. See [Worktrees](worktrees.md).

## Dreaming

Dreaming is the background memory-curation phase inside Workflow Intelligence.

It works on the memory folder (`MemoryRepoDreamer`). About once a day (Heartbeat's idle pulses offer a run; it starts when the last dream is more than 20 hours old and something new happened) or on **Dream now**, one model pass reads the folder and recent task conversations, applies safe edits to agent-written notes as one undoable commit, and leaves anything that touches the user's notes, `MEMORY.md` or the inbox on a review branch shown in **Settings > Memory > Review**. It uses the configured provider within a daily token budget (50,000 by default). The earlier rule-based curator of `memory_items` is retired. See [Dreaming](dreaming.md).

Dreaming also reads bounded runtime verification receipts from eligible completed tasks.
The daemon records these only after completion gates settle successfully; shell, file-existence
and HTTP observations are distinct from assistant success claims and Playbook summaries.
The `add_lesson` operation proposes a workspace-scoped procedural inference for review,
preserving the observation and source snapshot. Task eligibility, privacy and receipt identity
are refreshed before staging and accepting it. Existing user-fact additions still require
user-message evidence; execution-derived lessons cannot be silently rewritten or generalized
by later dreams.

## Memory Engine

Facts about the user, workspaces and lessons live in the **memory folder** (`~/CoWork Memory`, a local git repo of markdown notes in the Agent Memory Repo format); commitments and notes about other people stay in `memory_items`. Both are written only through `MemoryWriter` (salience, redaction, policy, dedupe, supersession by subject, hot-memory invalidation). The `memories` archive keeps episodic outcomes. The legacy lanes (curated entries, user profile, relationship memory, awareness beliefs, adaptive style) were copied in once by a migration that runs at startup before anything reads memory; there are no dual writes, the old services are views of `memory_items`, a later migration copied global and workspace facts into the memory folder, and a one-time data retirement exports the old stores to an encrypted backup and drops them. Every producer (agent tools, Memory Hub, core memory candidates, imports, Chronicle) goes through the same hygiene. Recall (`MemoryRecall`) fuses facts, the archive, conversations and knowledge; four agent tools (`memory_recall`, `memory_remember`, `memory_forget`, `context_recall`) cover it. See [Memory Engine](memory-engine.md).

Workspace and bot prompt notes use bounded lexical selection from current user intent,
while the personal index and typed user constraints retain their priority within existing
budgets. The context cache includes query terms, and selected refs/hashes drive attribution
and L0/L1 deduplication. The memory quality benchmark compares selective, file-order and
no-memory arms with accuracy, recall, retention and token-overhead gates. See
[Selective memory recall](selective-memory-recall.md).

## Workspace Kit

The `.cowork/` workspace kit holds durable human-edited operating context.

- `BOOTSTRAP.md` is a one-time onboarding checklist
- `HEARTBEAT.md` is reserved for recurring heartbeat checklist work
- `USER.md` and `MEMORY.md` hold human-authored content; the CoWork-generated blocks were removed once in 0.5.60 (with a `.history` snapshot), and hand edits sync back into memory
- project-scoped context lives under `.cowork/projects/<projectId>/`
- `CROSS_SIGNALS.md` and the feedback files (plus the `MISTAKES.md` pattern block while the memory
  folder is off) are written by the kit writers (`CrossSignalService`, `FeedbackService`). A desktop app and a node daemon
  on one profile would both rewrite them, so only the owner of the profile's kit-writer lease runs
  them (`agents/kit-writer-ownership.ts`, row `kit_writer_lease` in `maintenance_state`): a 60 s
  lease renewed every 15 s, taken over by the next process once a crashed owner's lease expires.
  The desktop app wins: it asks a daemon holding the lease to hand it over, the daemon flushes and
  stops its writers on its next renewal and passes the lease on. When the desktop quits it releases
  the lease and the daemon takes it back. A new owner's writers rebuild from the shared database, so
  tasks the other process ran reach the files then.

## Skills Runtime Model

The skill system now follows an additive contract:

- the canonical user request is resolved as `rawPrompt -> userPrompt -> prompt`
- task creation normalizes prompt fields centrally so new tasks always persist canonical prompt data
- skill routing works as shortlist-and-hint guidance, not prompt takeover
- slash commands can still invoke skills deterministically, including first-class bundled workflows such as `/simplify`, `/batch`, `/llm-wiki`, direct skill IDs, and plugin-pack aliases from the message box shortcut picker, but the result is applied additively
- `use_skill` returns structured context plus scoped directives, not a replacement task definition
- the executor builds runtime context from canonical prompt + task notes + applied skill content
- the renderer always shows canonical task text and renders applied skills separately

This prevents skills from hijacking the task while preserving proactive skill selection.

See [Skills Runtime Model](skills-runtime-model.md) for the detailed contract.

## Taste profile

The user's design taste: what they make, the looks they like, and at least three saved references (images or links), each with an optional note. It is edited in an optional onboarding step (`ask_taste` in `src/renderer/hooks/useOnboardingFlow.ts`) and in Settings > Personality > Taste. Both use `src/renderer/components/taste/TasteEditor.tsx` with the `useTasteProfile` hook.

- **Storage:** `src/electron/settings/taste-manager.ts` keeps the profile in the encrypted `taste` settings category. It copies image references into `<user data>/taste-refs/` under generated UUID names and drops any stored name that doesn't match that pattern when loading. Turning the profile off keeps it but leaves it out of prompts.
- **IPC:** `taste:get`, `taste:save`, `taste:addImages` and `taste:describe`, plus a `taste:changed` event (`src/electron/ipc/taste-handlers.ts`). The renderer never sends a file path: images come from a picker dialog the main process opens, and a save can only keep or drop image references that already exist. Saves are validated with a strict zod schema. `taste:describe` is rate limited, and all channels accept calls only from the main app window.
- **Summary:** `src/electron/settings/taste-describe.ts` makes one call to the configured task model. It sends the picks and notes, plus up to 8 downscaled images when the model accepts images, and stores the reply as a short summary with a signature of what it was written from. Settings shows when the references have changed since. Onboarding runs it in the background once a model is connected, and the user can edit the summary or write it again.
- **Prompts:** `src/electron/settings/taste-prompt.ts` builds two blocks with user text flattened to single lines. The compact block is appended by `PersonalityManager.getPersonalityPrompt` and `getPersonalityPromptById`, so every task and sub-agent sees it. The full block is added to `use_skill` content for design skills (`isTasteAwareSkill`: bundled frontend, image, motion and video skills, or the Design/Creative/Media categories) and says to match the references without copying them.
- **No new file access:** images are read only when the summary is written. Tasks get the summary, notes and links, never the `taste-refs` folder.

## Bot reference examples

A bot (agent role) can keep up to 5 examples of finished work its tasks should match, each with a title, text and an optional "What to take from it" note. They are edited in the "Examples to match" section of New bot and Edit bot (`src/renderer/components/BotExamplesField.tsx`, shown by `BotFormDialog`). `CreateBotDialog` saves them once the bot exists, and `BotProfileDialog` loads and saves them with the rest of the bot.

- **Storage:** `src/electron/agents/bot-examples-store.ts` keeps `{ byBot: { <role id>: BotExample[] } }` in the encrypted `bot-examples` settings category. These are user-written settings, not part of the bot's memory file, which the agent writes. Saving replaces a bot's list, keeping existing ids. Text is limited to 6,000 characters and keeps its line breaks. Deleting a bot (`agentRole:delete`) removes its examples.
- **IPC:** `botExamples:get`, `botExamples:save` and `botExamples:import` (`src/electron/ipc/bot-examples-handlers.ts`). The role id must name an existing bot, and saves are validated with a strict zod schema. Saves and imports are rate limited, and all channels refuse subframes and windows other than the main one.
- **Import:** `botExamples:import` takes no arguments. The main process shows a file picker, and `src/electron/agents/bot-example-import.ts` reads the chosen file (10 MB cap). Text formats are read as UTF-8 and HTML is reduced to its visible text. PDFs go through `extractPdfText`, and .docx files through `readDocumentArchiveBuffer` and mammoth. Text past 6,000 characters is cut and the result says so.
- **Prompt:** `executor.getRoleContextPrompt()` adds `buildBotExamplesPrompt` (`src/electron/agents/bot-examples-prompt.ts`) after the bot's persona. The block, headed `EXAMPLES TO MATCH:`, asks for the same structure, length, tone and formatting without reusing the examples' facts, names or figures. Each example sits in an `<example>` tag, and any `<example` or `</example` inside the text is escaped, so example text can't close its own tag.

## Gateway Message Lifecycle

Remote channel messages are routed through a shared lifecycle for command dispatch, task-session ownership, specialization lookup, follow-ups, cancellations, progress delivery, skill slash invocation, and scheduled-task output delivery. The gateway treats recognized slash commands as owned commands, not task text, resolves channel/chat/thread specialization before creating fresh tasks, and uses generation guards so stale task updates are not delivered after a chat starts fresh or cancels.

See [Gateway Message Lifecycle](gateway-message-lifecycle.md) for the user-facing command and delivery model.

## Integration Auth Notifications

Integration auth failures are surfaced through `src/electron/notifications/integration-auth.ts`. The helper owns auth-error classification, reason redaction, and per-integration de-duping before it writes a standard warning notification through `NotificationService`.

Current producers are:

- Google Workspace API helpers for Gmail, Calendar, Drive, and shared native/MCP token refresh or scope failures
- MCP connector tool/status errors that look like auth failures

MCP transport disconnects that classify as auth failures stop at `error` rather than scheduling reconnect backoff. Non-auth transient disconnects still use the normal reconnect path.

## Repo Landmarks

- `src/electron/`: main-process runtime, services, database, scheduling, monitoring
- `src/electron/agent/runtime/SessionRuntime.ts`: canonical task-session owner for execution, recovery, snapshotting, and task projection
- `src/cli/`: `cowork` CLI argument parsing, terminal UI, local one-shot runner, diagnostics, and remote Control Plane dispatch
- `bin/cowork-cli.js`: npm binary launcher for the `cowork` command
- `src/renderer/components/RightPanel.tsx`: renderer-side read-only projection of the latest session checklist state
- `src/electron/agent/runtime/PermissionEngine.ts`: layered tool-approval evaluation, rule matching, and fallback escalation
- `src/electron/security/access-profile-resolver.ts`: named-profile resolution, legacy mapping, admin constraints, and workspace projection
- `src/electron/security/access-profile-paths.ts`: canonical path resolution, profile filesystem rules, protected roots, and one-shot external-file approvals
- `src/electron/telemetry/pulse-service.ts`: Pulse consent lifecycle, fenced delivery, receipts, and deletion
- `src/electron/updater/update-manager.ts`: bounded update discovery, provenance, and install-target authority
- `src/electron/agent/runtime/acp-prompt-outcome.ts`: ACP prompt stop-reason classification
- `src/electron/cron/outcome-counts.ts`: scheduled-run recording, legacy migration, and versioned outcome counts
- `src/electron/memory/PlaybookEvidenceStore.ts`: Playbook evidence ledger and reinforcement links
- `src/electron/applications/`: application operation lifecycle, local Photoshop route, native desktop session probe
- `src/electron/agent/tools/native-app-tools.ts`: background `native_app` control with journaled, non-replayed mutations
- `src/renderer/`: React UI and settings surfaces
- `src/shared/`: shared contracts and types
- `docs/`: product and architecture documentation
- `.cowork/`: local workspace operating context

## Desktop Location

`get_current_location` exposes the user's desktop location for nearby-place, walking-distance, and local-errand queries. The implementation lives in `src/electron/location/DesktopLocationService.ts` and delegates to platform-specific helpers that share a common JSON envelope format.

- **macOS**: a compiled Swift helper (`native/location-helper-macos/`) uses Core Location. The `.app` bundle is code-signed with the `com.apple.security.personal-information.location` entitlement and launched via `open -W -n`. Built by `scripts/build_location_helper_macos.mjs`.
- **Windows**: a bundled PowerShell script (`native/location-helper-windows/Get-Location.ps1`) uses the `Windows.Devices.Geolocation` WinRT API. Invoked via `powershell.exe -ExecutionPolicy Bypass`. No compilation step.
- **Linux**: a bundled Bash script (`native/location-helper-linux/get-location.sh`) uses GeoClue2 over the system D-Bus via `gdbus`. Requires `gdbus` (part of glib2 utilities). No compilation step.

Each helper accepts `--accuracy coarse|precise`, `--timeout-ms N`, and `--response-file <path>`, and outputs `{ ok, location }` or `{ ok: false, error: { code, message } }`. Error codes: `LOCATION_DENIED`, `LOCATION_UNAVAILABLE`, `LOCATION_TIMEOUT`, `LOCATION_NOT_CONFIGURED`, `LOCATION_UNSUPPORTED_PLATFORM`.

The permission engine treats `get_current_location` as a `location_access` approval — it requires explicit one-time user consent, cannot be auto-approved, and does not persist across tasks. Failed location requests are cached for 2 minutes to prevent retry storms.

The bundled Maps MCP connector (`connectors/maps-mcp/`) consumes location coordinates for nearby place search and walking route calculations.

## Computer use

Native GUI control is implemented in the main process (`src/electron/computer-use/`, `src/electron/agent/tools/computer-use-tools.ts`) with a persistent platform helper runtime and a **singleton session** that coordinates single-task ownership plus **Esc** abort. macOS uses helper-targeted permission bootstrap; Windows uses a bundled Win32 helper for visible, non-minimized windows. Linux uses the pinned Cua Driver from the packages over its standard input and output (`src/electron/computer-use/linux/`); its order of steps, with an approval per app and background before foreground, is in `src/electron/agent/tools/computer-use-linux-actions.ts`. Tool policy and the executor only expose the computer-use lane when **native desktop GUI intent** is detected so routine web and repo work stays on browser and shell paths. Product-level behavior, permissions, and troubleshooting are documented in [Computer use](computer-use.md).

`getComputerUseProvider()` in `src/electron/computer-use/provider.ts` picks the backend. By default it is the local helper runtime. When **Run Computer Use in this Cua Space** is on, it is a `CuaSpaceProvider` (`src/electron/computer-use/cua-space/`) that maps the same provider calls onto the Cua Driver MCP tools served by `cua-spacesd` at `<space>/mcp`, so the computer-use tools act inside the Space. Its URL and bearer token live in the encrypted `cua-space` secure-settings category; the renderer only sees whether a token is stored. A misconfigured or unreachable Space fails the action rather than falling back to this computer.

Opt-in [task computers](task-computers.md) use a task-bound
`ExecutionEnvironmentController` under the existing tool-policy middleware.
Their binding lives in the task's durable configuration; files, commands, code,
browser and desktop actions resolve to that binding. The built-in backend wraps
`BotDesktopManager`; the Cua backend uses private MCP lifecycle calls and an
interactive guest worker. Both retain unknown operations without replay, export
through the existing SPACE transfer helpers, and project control/recovery state
into `ComputerViewService` and WorkSession waits. The legacy global desktop-only
provider remains separate for compatibility.

## GPU machines over SSH

`src/electron/gpu-machines/` runs work on a Linux machine the person added in Settings; the agent reaches it through the `gpu_*` tools in `src/electron/agent/tools/gpu-machine-tools.ts`. `src/electron/agent/tools/gpu-rental-tools.ts` adds the tools that rent one: they ask the person and then go through `src/electron/studio/rentals/task-rentals.ts` to the same rental engine as the Studio window. [Cloud GPU machines](cloud-gpu.md) is the user guide.

- **Connection** (`ssh.ts`): the system `ssh`, in batch mode, accepting only a host key the person trusted, in Settings or in their own `known_hosts`.
- **Jobs** (`remote.ts`): a job is a detached process group on the machine with its own folder, log, exit code and time limit, so it does not depend on the connection or the app.
- **Waiting** (`job-watcher.ts`): `gpu_job_wait` parks the task on a `gpu_job` trigger. The daemon asks the machine about awaited jobs every two minutes and fires the event when one is over, also after an app restart.
- **Files** (`transfer.ts`, `tar.ts`): copies go through the workspace file rules, and a download is unpacked by a reader that refuses links and paths outside its folder.
- **Consent** (`consent.ts`): one answer per root task and machine, void when the machine's address or the task's rights change.
- **State in the task**: `gpu_job_updated` events drive the GPU jobs section of the task panel. `gpu_preview` copies frames or a clip to `.cowork/tmp/gpu-previews/` and logs `gpu_preview_shown`, which draws them in the chat without counting them as files the task delivered; the model gets the frames as images with the tool result.

## Project Studio

The desktop [Studio](studio.md) uses `src/shared/studio.ts` for the request and event types.
`src/electron/ipc/studio-handlers.ts` checks the caller and input before passing a request to
`src/electron/studio/studio-service.ts`. The renderer in `src/renderer/components/film-studio/`
refreshes the affected project when the service reports a change.

`src/shared/studio-projects.ts` defines the common project identity, work items, submissions,
review revisions and role suggestions. The shared lifecycle and workspace checks live in
`src/electron/studio/projects/`. Work and file review depend on `ProjectPort`. Only a film
has media settings, a media snapshot and access to frame, shot and cut operations. The
provider, Claude Code, connected-agent and Linux command adapters use the project kind
of the current agent. A profile changes defaults and tool availability without granting access.

SQLite preserves the existing `studio_films` identities and foreign keys. A side table stores
non-film kinds. Older rows continue to be films. The historical `filmId` wire field on crew,
channel and job operations carries the project ID. The `projects.*`, `items.*` and `outputs.*`
APIs expose the project model, while `films.list`, `films.get` and `films.save` serve films.
Project edit forms carry the original `updatedAt`. SQLite checks that version and the open
project limit inside the write transaction. Work items have stable codes and revisions.
`studio_retired_item_codes` records the last revision of a deleted code until it is reused
or the project is deleted. This prevents a delayed revision from matching a replacement item.
A server submission carries the work ID, revision and file digest observed during the copy.
Studio checks the local content before recording it. SQLite checks the current assignment,
revision and reservations in the same transaction that saves the submission and moves the
assignee’s work to review. Film submissions check the shot ID across the transfer.
The store derives superseded versions from insertion order within each project path. Old
review records stay intact and the active review count excludes them. An approval handover
checks the file digest again before appending the message. File reads compare the open
handle with the final directory entry to detect an editor saving by rename.

A local crew member uses an existing CoWork session or starts one through the normal task
entry point. Removing a member releases its assignments and reservations in one transaction.
Message insertion checks the sender and every selected recipient again. Historical deliveries
remain attached to the original agent ID. Messages stay queued during local admission.
An in-memory reservation keeps a concurrent inbox read from claiming them. Inbox and wait
calls prepare the response under the same per-seat lock before recording a receipt.
The session’s acceptance and the persisted receipt are separate operations. A crash between
them can leave work to reconcile. The executor checks the model and billing route again at
the start of a queued turn and before model calls.

Each server turn needs a fresh click and runs in the account already signed in on that Linux
host. The seat creation transaction checks the chosen sign-in ID, machine, program and account
folder. Studio can resume reading the same turn after a disconnect. For commands with lasting
effects the mailbox stores the request ID before execution. The follower retries a failed
answer write and confirms it only after retiring the outstanding request. Unconfirmed commands
retain their records through the final turn write. Once the server turn ends, Studio settles
the opening prompt and returns outstanding inbox deliveries to the queue. This also covers
a crash between delivery and the receipt write. Confirmed reads stay final. If the outcome
of a command is unknown, check project activity before submitting a fresh request.

Linux jobs use the SSH machinery above. For film renders, Studio tracks the frame range, compares files by
checksum and keeps track of files that changed on either side. Replacement confirmations bind
the chosen paths to both sets of digests and their project and machine folders. Frame cache
entries include device, inode, modification time and change time. After copying the auxiliary
images, the tracker checks both sides of the sequence before marking the job verified.

The rental service records an order before contacting the provider. It reconciles uncertain
responses, retries outstanding end orders and tracks the last provider stop time separately
from local requests. Account edits check outstanding rentals again after provider verification.
Only the main window can authorize a purchase or choose an automatic end. Budget increases
compare open commitments inside the database transaction. A manual end request carries a
review identifier or the explicit choice to proceed without a review. Normal confirmation
rechecks the losses before recording the end order.

## Application execution and background app control

Application work runs locally; there is no SSH or remote worker route. (Compute work can run on a [GPU machine over SSH](#gpu-machines-over-ssh), which is separate.) Routes are an application's API (MCP or a connector, including [remote OAuth MCP servers](remote-mcp-oauth.md)), its own scripting through an application operation, and its window through `native_app`. A route is chosen by what it can actually do for the target (identity, authority, fidelity, readiness and a verification path), not by a fixed ranking of protocols, and a denial is never routed around. [Working with apps in the background](background-app-work.md) is the user-facing overview.

- **Application operations** (`src/electron/applications/`, tool `application_operation`): a durable operation lifecycle of prepare, optional feedback, dispatch, observation, cancellation and domain verification. Operations are stored through services-domain database units, use task-scoped consent and recovery boundaries, and never replay a dispatched effect. A lost reply is reconciled against durable state and the original route.
- **Android phone route** (`phone.android.v1`, `src/electron/phone/`): opt-in ADB device selection and a profile-local pinned phone-harness/Pillow runtime. Approved observations provide screenshots and accessibility data; with workspace write authority, captures are also delivered as task-owned PNG files with linkable paths and independently checked artifact hashes. Each input uses a fresh task-owned capture, explicit approval, the shared device resource lock, and a durable worker receipt. The trusted approval-only `authorize` hook runs before the adapter effect deadline; cancellation there releases the lock without dispatch. Stop invalidates pending approvals/discovery and interrupts workers. Unknown input is reconciled through its original receipt without replay. Bounded volatile context carries phone operation IDs/status and the latest approved observation across steps; a planned operation is never described as executed work. Package/text readback is bounded verification; this initial adapter is unqualified. See [Android phone control](android-phone-control.md).
- **Local Photoshop route** (`local_photoshop_read`, `inspect`, `create`, `edit`): runs installed Photoshop through bounded background scripting. Edits bind to the source hash, write fresh PSD/PNG outputs and are verified by independent saved-file readback. See [Local Photoshop editing](photoshop-local-editing.md).
- **`native_app`** (macOS, `src/electron/agent/tools/native-app-tools.ts`, `resources/computer-use/bridge.swift`): generic background control of one exact app window.
  - Actions: nonactivating launch, window discovery, bounded AX observation with a window screenshot, token-scoped semantic actions (press, increment, decrement, confirm, set_value) and window-scoped key/text/pointer input.
  - It never activates, raises, moves the physical pointer or uses the clipboard.
  - Mutations are journaled before dispatch and never replayed. Target self-activation, unexplained pointer movement or a lost reply yields `outcome_unknown`, which blocks further mutations in the task.
  - Requires an unlocked Mac, enforced by a native session probe.
- **Harness evidence:** the latest native observation per window and the latest saved-file readback per path stay in later steps' context. Verification and summary steps also receive a native action ledger, built from the durable attempt journal, with per-action foreground/pointer/keyboard/clipboard evidence. Steps performed through native UI require `native_app` rather than a file or scripting writer, and a dispatch acknowledgement is never treated as proof of the app outcome.
- **Task-stated restrictions:** a task that forbids scripting turns the scripting-based mutation tools into task tool restrictions. They are hidden from the catalog, and the policy pipeline denies them at execution. Task tool restrictions in general are now enforced at execution, not only by hiding the tool.
- **Default:** native computer use is **Background only**. Legacy `background_first` settings migrate to it, and foreground modes are explicit opt-ins.

## 3D models (Meshy)

- **Connector and costs:** Meshy runs as its own pinned MCP server, installed from the bundled registry entry `meshy` with its own folder under the app data dir as cwd. Credit costs come from a per-server cost policy (`src/electron/mcp/tool-costs.ts`, Meshy's table in `src/electron/meshy/meshy-server.ts`, chosen in `src/electron/mcp/server-cost-policy.ts`) that the tool approval middleware in `src/electron/agent/tools/registry.ts` consults. It puts the estimate on the approval card and books it in the same synchronous step as the per-task limit check. A call over the limit, or a tool without a declared price, requires explicit approval.
- **Game workspaces:** while a task is in a game context (`.cowork/GAME.md` present, latched for the task, or game activation on), a pure gate in `src/electron/agent/tools/game-spend-gate.ts` runs after the policy pipeline and the cost policy in the same middleware. It only adds approvals: when a person can answer, every paid image, video, voice or costed connector call asks with explicit, non-standing approval. When nobody can answer, a call with a listed price that fits the vendor's per-task limit and was not denied runs as it would outside a game workspace and is recorded with its listed price; any other paid call is refused. The gate never reads GAME.md figures and never changes `ToolCostPolicy.limit`. Receipts feed a paid generation footer under the final reply. See [Game Brief](game-brief.md#paid-generation).
- **Results and the model index:** after a Meshy call, `src/electron/meshy/meshy-tool-results.ts` passes the result's structured fields to the model. It records the creating call and trusted saved paths in a small index under `<app data>/meshy/`, which lives outside the server's writable folder. Workspace saves are logged as `file_created`.
- **Viewer and IPC:** the renderer's three.js viewer (`src/renderer/components/Model3D/`) receives model bytes over `model3d:read` (`src/electron/ipc/meshy-handlers.ts`). That read accepts only `.glb`/`.gltf` files, inside a known workspace or recorded by Meshy, with symlinks resolved. The other `meshy:*` channels are read-only Meshy calls or free downloads from `assets.meshy.ai`. Nothing the renderer can call spends credits.
- **`::model{}` and slots:** the `::model{}` reply directive is parsed in `AssistantMessageContent.tsx` and degraded to text by `shared/rich-embeds.ts`. Live WebGL views share a four-slot `LiveFrameSlots` pool.

See [3D Models with Meshy](meshy-3d.md).

## Terminal Tabs

Terminal tabs are implemented with a renderer/main split:

- `src/renderer/components/TerminalTabsDock.tsx` owns the dock UI, tab controls, xterm instances, fitting, focus, keyboard input forwarding, and output rendering.
- `src/electron/terminal/TerminalPtyManager.ts` owns `node-pty` processes, replay buffers, cwd/status metadata, PTY resize, and tab lifecycle.
- `src/electron/ipc/handlers.ts`, `src/electron/preload.ts`, and `src/shared/types.ts` expose typed channels for create/list/write/resize/stop/close/output.

The design keeps profile-gated structured command tools available for agent-run commands while
giving humans a real terminal work surface in the same task workspace. This is the terminal
counterpart to the Everything Workbench and Browser Workbench: direct CLI work no longer has to
leave CoWork OS. Product behavior and QA guidance are documented in [Terminal Tabs](terminal-tabs.md)
and [Access Profiles](access-profiles.md#network-and-command-behavior).

## File edit integrity

`edit_file` holds the target descriptor, revalidates authority and rebases exact replacements onto
current content before writing. Within a user-data profile, device/inode keyed recovery records
coordinate cooperating processes, including hard-link aliases. A private journal retains before
and after bytes for failed or interrupted writes. Reconciliation never overwrites ambiguous current
content automatically. This preserves existing inode metadata but does not provide arbitrary-writer
compare-and-swap or power-loss atomicity. Limits and recovery behavior are documented in
[File edit integrity and recovery](file-edit-integrity.md).

## CoWork CLI

The standalone `cowork` CLI is implemented separately from in-app terminal tabs:

- `bin/cowork-cli.js` resolves the installed package and launches built CLI output.
- `src/cli/main.ts` owns argument parsing, the interactive welcome screen, slash commands, local diagnostics, and remote-mode handling.
- `src/cli/direct-run.ts` owns one-shot local task execution once the app runtime has initialized.
- `src/electron/main.ts` recognizes `--cowork-cli-direct-run` and starts a hidden Electron runner without opening the desktop window.

The local path is intentionally not a Control Plane dependency. It initializes the local database,
settings manager, provider routing, workspace state, skill registry, MCP manager, and `AgentDaemon`,
then resolves the selected access profile before creating and waiting on a task. The daemon is
started with startup recovery disabled in CLI direct-run mode so a short-lived terminal process
does not recover or rewrite GUI-owned tasks.

Use `cowork run ... --remote` for the token-gated Control Plane client path. Product behavior and first-run guidance are documented in [CoWork OS CLI](cli.md).

## Chronicle

Chronicle is implemented as a dedicated desktop screen-context subsystem under `src/electron/chronicle/`.

- `ChronicleCaptureService` maintains the local recent-screen ring buffer in app-local storage
- `ChronicleSelector` ranks frames by recency, app/window metadata, and OCR-derived local text
- `ChronicleSourceResolver` enriches Chronicle captures with frontmost URL/file/app references when available
- `ChronicleProvenance` turns screen-derived text into untrusted, provenance-tagged context
- `ChronicleObservationRepository` promotes only task-used observations into `.cowork/chronicle/`
- `ChronicleMemoryService` can create linked `screen_context` memory rows through the normal memory pipeline
- `screen_context_resolve` is registered from the agent tool registry, exposed through the dedicated built-in `chronicle` tool category, and hidden when Chronicle is disabled, paused, or unavailable
- Mission Control and runtime visibility consume promoted observations as `screen_context`, not as a separate memory database
- renderer surfaces for Chronicle live in **Settings > Tools & Integrations > Built-in Tools > Chronicle** (the only place it is configured), the **Chronicle observations** list under **Settings > Memory > Sources**, task-creation toggles, and tray/menu-bar controls

Chronicle shares the Screen Recording prerequisite with computer use, but it is a different lane: local screen understanding rather than direct GUI control. Product-level behavior, testing, and privacy boundaries are documented in [Chronicle](chronicle.md).

## Evaluation battery

`scripts/qa/run_battery.cjs` defaults to synthetic fixtures in a disposable profile and workspace.
Its authenticated local fixture service exercises task lifecycle, bounded cancellation, explicit
approval scopes and independent artifact parsing. These results are labeled as fixture evidence.
Explicit live mode starts an owned Node daemon in a fresh profile and uses its local Control Plane;
legacy hook/database configuration is rejected by CI rather than counted as live coverage.
Artifact graders run in bounded subprocesses, and unresolved cleanup retains the profile for
inspection. This is application-profile isolation, not an operating-system sandbox. The optional
scripted-provider smoke exercises native file tools without measuring model quality. Commands,
prerequisites and rendering limits are documented in [Disposable evaluation battery](harness-eval-battery.md).

## Database Ownership

SQLite is owned by worker threads by default in the desktop app, the daemon and the CLI.

- **Write worker:**
  - One per runtime (`src/electron/database/async/`). It runs every mutation for the timeline, reports, settings, storage, services, memory, mailbox and control-plane domains.
  - A write is a catalogued unit: one IMMEDIATE transaction, so a read-then-write is never interleaved with another writer.
  - At most 256 requests are in flight per client. A burst beyond that waits on the host in submission order (bounded at 4,096 requests and 32 MiB). It is delayed, never resent, so writes are neither duplicated nor reordered.
  - A reply means the write committed. If the worker exits before replying, the outcome is reported as `unknown`, and the caller reconciles against durable state instead of replaying the write.
- **Read workers:**
  - The reporting reader runs heavy reports and the mailbox reads.
  - The memory FTS worker runs lexical recall.
  - Neither falls back to host SQL or returns an empty success.
- **Connector pause worker** owns the profile's separate `connector-pause.sqlite` journal. Desktop requests are asynchronous. Synchronous transport handoffs wait for a bounded worker acknowledgement and release the SQLite writer lock immediately after submission. A missing acknowledgement stops dispatch and requires reconciliation. Lock waits within one request share a deadline that ends before the caller stops waiting. Asynchronous requests retry in short attempts, so they do not hold up a handoff. The journal uses SQLite's write-ahead log with `synchronous=FULL`: a commit waits for the disk once and survives a power cut.
- **Host thread:**
  - The host bootstraps and migrates the schema, then starts the workers.
  - It keeps only the reviewed exceptions listed in `scripts/qa/sqlite-audit-rules.json`, each with an owner: the daemon hot path, synchronous settings saves and the vault commit, service schema DDL, and one-time startup migrations.
  - The daemon's milestone and timeline commits go through `TimelineWriter`, which commits in the worker.
- **Backend choice:**
  - The backend is chosen once per run (`DATABASE_WORKER_ROLLOUT`, `src/electron/database/async/runtime.ts`).
  - `COWORK_DB_WORKER=0` restarts on the host backend. Setting a domain flag (for example `COWORK_DB_WORKER_SERVICES=0`) to `0` keeps only that domain on the host.
  - Nothing switches backend mid-run. After a worker failure, operations fail explicitly.
- **Rollback:**
  - Both backends use the same schema.
  - To roll back: quit the app so the worker drains, then restart it with the kill switch.
  - Never delete the profile database to recover.
- **Enforcement:** `npm run qa:db:ratchet` and `npm run qa:db:audit` fail on new host SQL outside unit stores, on files covered only by backstop rules, and on rules without an owner.

Design and phases: [async SQLite migration plan](async-sqlite-migration-plan-2026-09-27.md).

## Update Rule

If defaults, behavior, or architecture change, update this file in the same PR.

## Queued input editing

Local Desktop edits queued initial prompts and human follow-ups through authorized IPC.
The durable receipt owns complete edits; checkpoint text wins over truncated previews.
See [Editable queued inputs](queued-inputs.md).

## Background job completion

Long work reports back as an event instead of being polled. Tracked jobs promote repeated
quiet polls into completion delivery, and a `spawn_agent` child pushes its result to the
parent when its orchestration node ends, so `wait_for_agent` never blocks on it. A plan step
that needs the child waits for that event between its turns before it is judged. Every
running session (Desktop, gateway, bot, headless, child) drains these follow-ups at its next
iteration. Finished notices wait in the task journal during a pause or block and retry on
lifecycle changes; a notice for a task that has ended is logged with the reason and
dropped. Deterministic message IDs and cancellation tombstones prevent duplicate or
cancelled delivery. See [Tracked background jobs](background-jobs.md).

## Interrupted turn recovery

Desktop exposes Resume and Discard in the conversation. Discard validates the interrupted
revision and fences resume during cleanup. Existing transcript and outputs remain saved.
See [Interrupted turn recovery](interrupted-turn-recovery.md).

## Watchdog and sleep recovery

`WatchdogService` (`src/electron/agent/watchdog`) is a control loop outside the agent loop,
started by the desktop app and the headless daemon. It is off until enabled in Settings >
Automations > Queue (`COWORK_WATCHDOG=1` on the daemon) and runs every 5 minutes. Its
infrastructure pass resumes tasks that are running in the database with nothing running them,
re-queues stuck transient retries, retries recent transient provider failures with backoff, and
pauses tasks whose running executor went silent or whose provider keeps failing. Its progress
pass asks the cheap model whether tasks running over 15 minutes still progress: the first
"drifting" verdict sends a steering note (a `watchdog` runtime notice), the second pauses the
task with a notification. It cancels only when the user allows it. Every decision is a
`watchdog` task event, readable with the `watchdog_status` tool. Sleep recovery always runs:
Electron `powerMonitor` suspend/resume (a wall-clock jump detector on the daemon) reclaims
activity leases that expired while asleep, re-arms background-process completion delivery,
excludes the slept time from the queue timeout, and resumes interrupted tasks.

## Keep-awake, quit confirmation and completion alerts

Three desktop behaviours follow the tray settings (Settings > General);
all are on by default and none runs in headless mode.

- **Keep-awake**: `KeepAwakeController` (`src/electron/power/keep-awake.ts`) holds an Electron
  `powerSaveBlocker` of type `prevent-app-suspension` while `countWorkingTasks` finds a task
  in `planning` or `executing`, and releases it otherwise. A task that holds a run slot while
  it waits for an approval or an answer is not counted. This blocks idle system sleep only.
- **Quit confirmation**: `createQuitConfirmation` (`src/electron/utils/quit-confirmation.ts`)
  is asked by `installGracefulShutdown` before cleanup starts, and by the main window's
  `close` event where closing the last window quits the app (not macOS, and not when the tray
  hides the window). It asks only when a task is working, and never during a system shutdown
  or a mock-keychain (test harness) launch.
- **Completion alerts**: `attachCompletionAlerts`
  (`src/electron/notifications/completion-alerts.ts`) listens for a finished or failed turn
  and adds a `task_completed` or `task_failed` notification for a task a person started,
  according to `completionNotifications` (`never`, `unfocused`, `always`). Sub-agents,
  scheduled tasks, bots and channel tasks are excluded because they report on their own paths.

Approval and question alerts are decided where the renderer adds the `input_required`
notification: with the matching toggle off it passes `desktopAlert: false`, so the inbox item
is stored and no banner is shown. The chosen alert sound is passed to `NativeNotificationCenter`.
