# Project Status

## Production-Ready Implementation

CoWork OS is a **free, open-source, security-first, GUI-first, CLI-capable AI super app and everything app** with an open multi-provider agent harness, multi-channel messaging, visual agent management, a terminal entrypoint, comprehensive guardrails, and extensive test coverage.

### What CoWork OS Is

- **Personal AI Super App**: Code, email, research, create documents, work with spreadsheets and decks, test web pages, automate work, and manage agents from the desktop app or the `cowork` CLI
- **GUI-first Agent Management**: Create reusable agents, spawn many runs, inspect timelines, assign work, and monitor teams through the Bots page, Mission Control, task boards, and approval dialogs
- **CoWork CLI**: Run `cowork` for an interactive terminal UI or `cowork run "task"` for local one-shot work using the same local profile and providers as the desktop app
- **Personal AI Gateway**: Connect your AI assistant to WhatsApp, Telegram, Discord, Slack, and iMessage
- **Everything Workbench**: Create, open, review, edit, and revise generated documents, spreadsheets, presentations, web pages, PDFs, and previews from the same local-first task workspace
- **Managed Devices**: Operate local and remote CoWork machines from a dedicated Devices view (More > Devices; in the Calm theme, Team)
- **Automation Studio**: A main-sidebar Discover/Library/Builder/Activity surface for versioned structured flows, dry runs, variables, branches, approvals, signed webhooks, durable activity, cancellation, and restart recovery; advanced queueing, prompt-based routines, schedules, triggers, briefing, and Workflow Intelligence remain grouped in Settings
- **Renderer Performance**: Sidebar and timeline virtualization in the `CoWork-OS/CoWork-OS` repo use `@chenglou/pretext` for text measurement and keep long task feeds responsive
- **Security-First Design**: Extensive automated test coverage, configurable guardrails, layered permission rules, workspace-local policy files, and approval workflows
- **Imported Capability Security**: managed skill and pack imports are staged, scanned, reported, and quarantined when blocked instead of being activated directly
- **Open Multi-Provider Harness**: Supported account connections, APIs, compatible gateways, cloud credentials, and local inference share CoWork tools, skills, memory, agents, approvals, artifacts, and workflows
- **Local-First Architecture**: Operational state is persisted locally by default; configured providers, gateways, connectors, channels, and other integrations receive the data required for requests you invoke

## What's Built and Working

### Added in 0.5.61

- [x] One-line installs: `curl -fsSL https://coworkosapp.com/install.sh | bash` (macOS) and `irm https://coworkosapp.com/install.ps1 | iex` (Windows, checksum-verified silent per-user install)
- [x] **Continue with OpenRouter** onboarding: a first task with free models and no API key to copy
- [x] Import from Hermes Agent and OpenClaw (`cowork import --from hermes|openclaw`, Settings > Import), and a local Hermes as an ACP agent
- [x] Today, Work and Team in the Calm theme, with one needs-you queue
- [x] Bots with their own computer, memory and model
- [x] In-app browser with native tabs, downloads, history, site permissions and private login autofill
- [x] Remote MCP servers with OAuth, 43 hosted connectors and MCP Events
- [x] GLM-5.3 and Kimi K3 model routes, and reasoning kept out of replies for Ollama and OpenAI-compatible models

See [Release Notes 0.5.61](release-notes-0.5.61.md).

### Added in 0.5.60

- [x] Memory folder: what CoWork knows about you and your workspaces as markdown notes in a local git repo (`~/CoWork Memory`), with daily Dreaming, review and undo, private git sync, read-only team memory, and four memory tools (`memory_recall`, `memory_remember`, `memory_forget`, `context_recall`)
- [x] Bots page with responsibilities (trigger, sources, mode, review boundary, budget; saved paused) and a per-bot work view
- [x] Icon-rail sidebar (Home, Inbox, Bots, Automations, More) with a session panel, session search, and **Running** / **Needs you** filters
- [x] Command menu (Cmd/Ctrl+K) over actions, loaded sessions, Settings sections and message text
- [x] File search in the command menu: file names anywhere in the current workspace, opened in the file viewer
- [x] Find in session (Cmd/Ctrl+F) and the open session's actions in the command menu
- [x] Session diagnostics with copy and report issue; context meter in the composer; long pastes attached as a text file
- [x] Dictation keeps a failed recording for Try again, with a setup checklist in Settings
- [x] Connect card: sign in again to a signed-out MCP integration from inside a task (`connect_integration`)
- [x] Click-to-edit in the web page viewer: pick an element, describe the change, send it to the task
- [x] Build and preview for unbuilt React/Vite/Next projects; built Vite pages render (module scripts kept as modules)
- [x] Keep a file current: a scheduled routine tied to one file, set up from its menu, with a mark on the file chip
- [x] Security findings workbench: triage an audit's findings.json, one-click fix or validation requests, decisions kept by the app, copied to triage.json for the next audit
- [x] Session housekeeping: sidebar sections, automatic archiving and old archived cleanup with preview, @-mention open browser pages, turn bookmarks
- [x] Editing generated files: spreadsheet formatting bar, pointing at a slide element for a change, pinned image comments with versions
- [x] Lifecycle hooks (.cowork/policy/hooks.json, approved by exact content, sandboxed; `before_finish` hooks hold a session until they pass, `src/electron/agent/__tests__/executor-finish-hooks.test.ts`), per-site browser permissions for CoWork (browse/act/download/upload), guided error diagnosis with next steps
- [x] Worth doing next: review a turn's changes and put back one file or one change, retry a reply with a change (versions), rules for each connector, setup for new worktrees (files to copy + setup command), temporary sessions
- [x] Pull request follow-up: chips for the PRs a session opened, live status through `gh` (checks, review, comments, merge blockers), Repair follow-ups
- [x] Quick wins: speech-to-text vocabulary, Why/Correct/Delete on memories used, connector tools on/off + refresh, per-schedule notify level and end date, while-you-were-away banner, Mermaid toolbar, Ask to fix on broken interactive answers
- [x] Connect card for built-in integrations: Google Workspace, Notion, Box, OneDrive, Dropbox and SharePoint, from a sign-in failure or a signed-out integration, reconnected from its Settings page
- [x] Microphone picker: Settings > Voice > Microphone (also under the dictation and voice task checklists and in the meeting recorder), saved by name and used by every recording
- [x] @-mention past sessions: Sessions in the @ menu, session chip and link, session_read limited to sessions the user mentioned in their own words
- [x] Secrets: Settings > Secrets (add, change sites, delete), in-session "add a secret" card for the agent's request_protected_credential, saved secrets reused by site, values never reach the model
- [x] Meeting recorder: microphone plus the computer's sound, written down in 5-minute parts while recording, saved as a local meeting transcript, Write notes session, recovery after a quit or crash
- [x] Voice tasks (macOS): Control+Shift+Return from any app starts a background session from what you say, or steers a session of yours that is working; the words are shown for 3 seconds first, and spoken prompts never count as typed
- [x] Searchable keyboard shortcut list (Cmd/Ctrl+/), session 1–9 and next-session-that-needs-you shortcuts, mark all sessions as read
- [x] File tabs in the side panel, with a prompt before leaving unsaved changes
- [x] Dictate into any app on macOS (Control+Shift+Space, pasted where the cursor is; off by default)
- [x] Storage settings: profile folder size by kind, clear cache, move backups to the Trash
- [x] Import from Claude Code and Cursor (instructions, skills, MCP servers switched off, command rules, workspace memory and project rules)
- [x] Chronicle timeline of the recent-screen buffer and apps it never captures (password managers by default)
- [x] Always allowed apps for computer use (your sessions only; never list for password managers, terminals, settings)
- [x] Undo a turn's file changes from its file line (file tools only; blocked when a file changed after the turn)
- [x] Usage Insights split by kind of work (your sessions, sub-agents, automations, bots, API and hooks, background) and top sessions
- [x] Sidebar Group by activity: Needs you first, then by day across projects, with each finished session's result line
- [x] Cmd+Shift+2 attaches the window in front (picture, title, address, read text) to the message box on macOS
- [x] Steer now or send after this run for messages sent while the agent works (Cmd/Ctrl+Enter sends the other way; default in Settings)
- [x] Run a message in a new background session while the agent works (Cmd/Ctrl+Shift+Enter)
- [x] Opt-in Calm visual style with Library and Build views
- [x] Sandboxed `cowork-preview://` web previews and the `preview_web_page` tool
- [x] Interactive answer components, a per-task Cost panel with a $10 default cap, an Automation Library, and **Settings > Add tools**
- [x] SQLite in worker threads (on by default; `COWORK_DB_WORKER=0` returns to the previous path)
- [x] WhatsApp Business (Cloud API) and Twilio SMS channels, GPT-6 models, OpenAI's official Sign in with ChatGPT, and the oMLX local provider

See [Release Notes 0.5.60](release-notes-0.5.60.md).

### 1. Core Architecture

#### Reliability Flywheel (Eval + Risk Gates)

- [x] Eval corpus extraction from failed/partial tasks (`scripts/qa/build_eval_corpus.cjs`)
- [x] Deterministic eval suite replay runner (`scripts/qa/run_eval_suite.cjs`)
- [x] Eval schema and task metadata (`eval_cases`, `eval_suites`, `eval_runs`, `eval_case_runs`, task risk/eval columns)
- [x] Risk scoring and policy-driven tiered review gate (`off`, `balanced`, `strict`)
- [x] Prompt reliability hardening (modular prompt sections, shared policy dedupe, token budgets)
- [x] Session- and turn-scoped prompt section memoization for execution and follow-up prompt assembly
- [x] Provider-aware prompt caching with stable-prefix hashing, Anthropic/OpenRouter/OpenAI-family routing, and cache telemetry
- [x] Prompt-aware tool rendering with compact planning text and provider-facing description reuse
- [x] Skill shortlist routing with low-confidence fallback and text budget caps
- [x] Earlier verification nudges through checklist tool-result reminders and pre-finalization prompt reminders
- [x] PR regression policy gate for production incident fixes
- [x] Nightly hardening workflow with machine-readable report artifact
- [x] Release hardening gate (date-based strictness window)
- [x] Local-only reliability data policy (no required telemetry upload path)
- [x] Reference: `docs/reliability-flywheel.md`

#### Database Layer

- [x] SQLite schema with 6 tables (workspaces, tasks, events, artifacts, approvals, skills)
- [x] Repository pattern for data access
- [x] Type-safe database operations
- [x] Located: `src/electron/database/`

#### Agent System

- [x] AgentDaemon - Main orchestrator with worktree isolation and collaborative mode
- [x] TaskExecutor - Shared turn kernel, metadata-driven tool scheduler, delegated-work orchestration, and terminal-state-safe completion/resume handoff
- [x] SessionRuntime - Canonical owner for task-session state, session checklists, snapshots, recovery, and task projection
- [x] Prompt-cache runtime state - stable system blocks, stable-prefix hashing, provider-family mode tracking, and resume-safe cache invalidation
- [x] ExecutorEventEmitter - Typed event system for executor lifecycle
- [x] LifecycleMutex - Concurrency control for executor operations
- [x] Tool Registry - Manages all available tools and scheduler metadata
- [x] Tool prompt layer - Internal prompt metadata renders visible-tool guidance after filtering without changing provider schemas
- [x] Session checklist runtime tools - `task_list_create`, `task_list_update`, and `task_list_list` for execution-style tasks
- [x] Orchestration graph engine - Normalized delegation runs for spawn_agent, workflow phases, teams, and ACP tasks
- [x] Worker roles - researcher, implementer, verifier, and synthesizer with hard tool scopes
- [x] Structured delegation brief - child tasks inherit objective, scope, evidence, deliverable, and completion contracts
- [x] Permission system with layered rules, workspace policy files, and approval flow
- [x] Context Manager - Conversation context handling
- [x] Capability Matcher - Auto-select agents based on task requirements
- [x] Located: `src/electron/agent/`

#### Multi-Provider LLM Support

- [x] Anthropic (Claude models)
- [x] Google Gemini
- [x] OpenRouter (multi-model access, including Pareto Code and Pareto Code Nitro coding routers)
- [x] OpenAI (API Key: GPT-4o, o1 models)
- [x] OpenAI (API key plus ChatGPT OAuth for eligible accounts and models)
- [x] Prompt caching defaults for Anthropic, Azure Anthropic, OpenAI, Azure OpenAI, and OpenRouter GPT/Claude routes
- [x] AWS Bedrock
- [x] Ollama (local/free)
- [x] MLX-LM provider wiring (native Apple Silicon local inference; live-device QA remains platform-specific)
- [x] Provider Factory with dynamic selection
- [x] Located: `src/electron/agent/llm/`

#### Web Search Integration

- [x] DuckDuckGo (free built-in, no API key — used when selected or when no other provider is configured)
- [x] Tavily (AI-optimized)
- [x] Brave Search
- [x] SerpAPI (Google results)
- [x] Keenable (opt-in, keyless or with an API key, #893)
- [x] WebRouter (opt-in, keyless services in a fixed order, pinned and run offline through uvx, #1172)
- [x] Primary + fallback provider support
- [x] web_search tool always available (DuckDuckGo ensures zero-config search)
- [x] Located: `src/electron/agent/search/`

#### Browser Automation

- [x] Browser V2 session manager with visible workbench default and responsive viewport testing
- [x] Electron Workbench CDP control through renderer-owned webview
- [x] Playwright local fallback for forced headless/background runs
- [x] System Chrome profile launch gated by explicit real-browser consent; attaching to an already-running external browser over CDP is refused
- [x] Right-sidebar/fullscreen workbench routing with persistent workspace browser profile
- [x] Accessibility snapshots with short-lived refs and stale-ref validation
- [x] Visible cursor movement for agent browser actions
- [x] Agent-driven and manual desktop/tablet/mobile viewport controls
- [x] Screenshot capture and screenshot annotation
- [x] Console, network, downloads, storage, dialog, emulation, and trace diagnostics
- [x] Navigation, screenshots, PDF export
- [x] Ref-aware click, fill, type, read, hover, drag, upload, and press-key actions
- [x] Content extraction (text, links, forms)
- [x] Scroll, wait for elements
- [x] Located: `src/electron/browser/`, `src/electron/agent/browser/`, and `src/electron/agent/tools/browser-tools.ts`

#### Channel Integrations

- [x] WhatsApp bot with QR code pairing and self-chat mode
- [x] Telegram bot with commands
- [x] Discord bot with slash commands
- [x] Slack bot with Socket Mode
- [x] Session management
- [x] Security modes (pairing, allowlist, open)
- [x] Located: `src/electron/gateway/`

#### Composer Routing

- [x] Grouped `@` autocomplete for Agents, Integrations, and Files
- [x] Configured integration mention resolver with Google Workspace split into service-specific Gmail, Google Drive, Google Calendar, Google Docs, Google Sheets, Google Slides, Google Tasks, and Google Chat entries when native or MCP-backed tools are available, including merged native/MCP Google Calendar routing
- [ ] **Google OAuth verification (in progress)**: bundled OAuth client submitted for Gmail-only scopes (`gmail.readonly`, `gmail.send`, `gmail.modify`, `gmail.labels`). Awaiting Google approval and CASA security assessment. Until verified, Gmail Only mode requires a custom OAuth client; Full Workspace mode remains available. Privacy Policy and Terms of Service updated with Limited Use compliance, encryption details, and data retention clauses.
- [x] Rich inline integration chips in the composer, sent user bubbles, and restored task/session history
- [x] Soft `integrationMentions` runtime guidance without changing `allowedTools`
- [x] `@Inbox` routing from the main composer into Inbox Agent Ask Inbox
- [x] Ask Inbox right-sidebar chat with run-scoped live step events and matched evidence
- [x] Hybrid mailbox search architecture for Ask Inbox: local FTS, semantic mailbox index, provider-native search, attachment text, shortlist/read/rerank
- [x] Located: `src/renderer/components/PromptComposerInput.tsx`, `src/electron/integrations/`

#### Managed Agents

- [x] Workspace agents on the Bots page (formerly Agents Hub) for managed-agent discovery, template-backed creation, draft editing, governance, channels, skills, runtime tools, memory, files, schedules, and deployment posture
- [x] Single-pane clicked-agent detail view with no local assistant sidebar or bottom ask box
- [x] Test, preview, and starter-prompt actions create runtime managed sessions and open their backing tasks in the main task window
- [x] Add advanced logic and Optimize this agent route to the agent draft/editor surface
- [x] Located: `src/renderer/components/AgentsHubPanel.tsx`, `src/electron/managed/`

### 2. Tools & Skills

#### File Operations (7 tools)

- [x] read_file - Read file contents
- [x] write_file - Create or overwrite files
- [x] list_directory - List folder contents
- [x] rename_file - Rename or move files
- [x] delete_file - Delete with approval
- [x] create_directory - Create folders
- [x] search_files - Search by name/content

#### Document Tools and Skills

- [x] Everything Workbench - shared task-output model for generated docs, sheets, decks, web pages, PDFs, and previews with compact cards, sidebar/fullscreen artifact workspaces, follow-up composer context, refresh-after-edit behavior, and external app actions for advanced native workflows
- [x] Spreadsheet - Excel .xlsx (exceljs) generation and structured preview extraction
- [x] Spreadsheet artifact workbench - compact task cards, resizable sidebar viewer, fullscreen editable grid, selection/copy/save/zoom, and follow-up composer controls
- [x] Document - Word .docx and PDF (docx, pdfkit)
- [x] Document artifact workbench - compact task cards, resizable sidebar/fullscreen viewer, direct DOCX editing, save/copy/external actions, follow-up composer controls, and best-effort preview/external handling for DOC/RTF/ODT/OTT/Pages outputs
- [x] LaTeX compilation - `.tex` source to PDF via system `tectonic`, `latexmk`, `xelatex`, `lualatex`, or `pdflatex`
- [x] Presentation - PowerPoint .pptx generation through the Codex presentation runtime with `pptxgenjs` fallback
- [x] Presentation artifact workbench - compact task cards, resizable sidebar/fullscreen viewer, fast text-first loading, cached slide images, navigation, zoom, speaker notes, and follow-up composer controls
- [x] Web page artifact workbench - compact task cards for generated HTML/HTM and built React output, resizable sidebar/fullscreen sandboxed iframe viewer, browser/folder/copy actions, and follow-up composer controls
- [x] Folder Organizer - By type/date
- [x] Kami - Editorial PDFs, resumes, one-pagers, diagrams, and slide decks with workspace-local scaffolding

#### Browser Tools (34 tools)

- [x] browser_navigate
- [x] browser_snapshot
- [x] browser_screenshot
- [x] browser_save_pdf
- [x] browser_click
- [x] browser_hover
- [x] browser_drag
- [x] browser_fill
- [x] browser_type
- [x] browser_press
- [x] browser_get_content
- [x] browser_get_text
- [x] browser_scroll
- [x] browser_wait
- [x] browser_select
- [x] browser_upload_file
- [x] browser_handle_dialog
- [x] browser_tabs
- [x] browser_switch_tab
- [x] browser_close_tab
- [x] browser_console
- [x] browser_network
- [x] browser_downloads
- [x] browser_storage
- [x] browser_emulate
- [x] browser_trace_start
- [x] browser_trace_stop
- [x] browser_evaluate
- [x] browser_back
- [x] browser_forward
- [x] browser_reload
- [x] browser_attach (kept for compatibility; external attach is refused)
- [x] browser_act_batch
- [x] browser_close

#### Search Tools

- [x] web_search - Multi-provider web search

#### Code Tools (3 tools)

- [x] glob - Fast pattern-based file search
- [x] grep - Regex content search across files
- [x] edit_file - Surgical file editing with find-and-replace

#### Git Tools (3 tools)

- [x] git_commit - Commit changes in workspace or worktree
- [x] git_diff - View staged/unstaged changes
- [x] git_branch - List, create, or switch branches

#### Web Fetch Tools (2 tools)

- [x] web_fetch - Fetch and parse web pages
- [x] http_request - Full HTTP client (curl-like)

#### Command Tools

- [x] execute_command - Command-tool execution (profile-governed and approval-aware)

#### System Tools

- [x] take_screenshot - Full screen or specific windows
- [x] clipboard_read / clipboard_write - Clipboard access
- [x] open_application / open_url / open_path - Launch apps and URLs
- [x] show_in_finder - Reveal files in Finder
- [x] get_system_info - System information and environment

#### Custom Skills

- [x] User-defined reusable workflows
- [x] YAML-based skill definitions
- [x] Priority-based sorting
- [x] Parameter input modal for skill variables
- [x] Managed import scanning, persisted security reports, quarantine, and digest recheck for imported skill bundles
- [x] Located: `~/Library/Application Support/cowork-os/skills/`

#### Research Vault Workflow

- [x] First-class bundled `llm-wiki` skill
- [x] Workspace-local markdown vault structure with `SCHEMA.md`, `index.md`, `log.md`, `inbox.md`, and durable `raw/` captures
- [x] Obsidian-friendly note/link conventions
- [x] Deterministic vault analyzer for link health, bridge pages, surprising cross-section links, and suggested follow-up questions
- [x] Desktop + gateway slash-command support with inline chaining
- [x] Located: `resources/skills/llm-wiki.json` and `resources/skills/llm-wiki/`

#### Personality System

- [x] 6 personality styles (professional, friendly, concise, creative, technical, casual)
- [x] 9 persona overlays (jarvis, friday, hal, computer, alfred, intern, sensei, pirate, noir)
- [x] Response style options (emoji usage, response length, code comments, explanation depth)
- [x] Quirks (catchphrase, sign-off, analogy domain)
- [x] Prompt-based control via conversation
- [x] Relationship tracking (user name, interaction count)
- [x] Located: `src/electron/settings/personality-manager.ts`

#### MCP (Model Context Protocol)

- [x] MCP Client - Connect to external MCP servers
- [x] MCP Host - Expose CoWork's tools as MCP server
- [x] MCP Registry - One-click server installation
- [x] SSE and WebSocket transports
- [x] Located: `src/electron/mcp/`

### 3. User Interface

#### Main Components

- [x] Workspace selector with folder picker
- [x] Task list with status indicators and task pinning
- [x] Task detail view with timeline and scroll-to-bottom button
- [x] Right-panel checklist section showing the latest read-only session checklist and verification nudge state
- [x] Task learning progression surface with memory, playbook, and skill proposal visibility
- [x] Approval dialog system
- [x] Real-time event streaming
- [x] Quick Task FAB (floating action button)
- [x] Toast notifications for task completion
- [x] In-app file viewer for artifacts
- [x] Spreadsheet artifact viewer with sidebar/fullscreen modes, persisted sidebar width, editable grid controls, structured workbook/CSV/TSV preview data, and external artifact handling for Numbers/Google Sheets/ODS/XLSB outputs
- [x] Document artifact viewer with sidebar/fullscreen modes, persisted sidebar width, structured document preview data, direct DOCX editing, save/copy controls, and external artifact handling for legacy/native document formats
- [x] Paired LaTeX/PDF artifact workbench with Summary, `.tex source`, and PDF tabs
- [x] Rich PPTX artifact viewer with inline deck cards, sidebar/fullscreen modes, fast text-first preview, cached rendered slides, and follow-up refresh after completion
- [x] Web page artifact viewer with inline HTML cards, sidebar/fullscreen modes, sandboxed iframe preview, built React output handling, and follow-up refresh after completion
- [x] Parallel task queue panel
- [x] Collaborative Thoughts Panel - Real-time agent thinking display
- [x] Comparison View - Side-by-side agent/model output comparison
- [x] Live router visibility - active provider, active model, and fallback state surfaced in the task UI
- [x] Unified recall search across tasks, messages, files, memory, and knowledge-graph context
- [x] Persistent shell session status and retained-state controls for long-running operator workflows
- [x] Worktree Settings - Git worktree configuration UI
- [x] Devices view (More > Devices) - saved remote devices, remote task feed, remote workspace browser, remote file picker
- [x] Workflow Intelligence settings - heartbeat-triggered reflection, target kinds, last winner visibility, namespaced backlog, suggestion output, and dispatch history

#### Settings UI

- [x] LLM provider configuration
- [x] Model selection
- [x] Search provider configuration
- [x] Telegram bot settings
- [x] Discord bot settings
- [x] Slack bot settings
- [x] Update settings
- [x] Guardrail settings (budgets, limits)
- [x] Queue settings (concurrency)
- [x] Main-sidebar Automation Studio (structured flow discovery, library, builder, dry-run/scope review, activation, and activity)
- [x] Advanced Automations settings group (prompt-based routines, queue, Workflow Intelligence, scheduled, hooks, triggers, briefing)
- [x] Task-sourced same-thread and new-task automations from task view overflow menu
- [x] Custom Skills management
- [x] Quarantined Imports sections for skills and plugin packs with report, retry scan, and removal actions
- [x] Personality settings (styles, personas, quirks)
- [x] MCP server configuration

### 4. Infrastructure

#### Security

- [x] Secure credential storage (safeStorage)
- [x] Path traversal protection
- [x] Content Security Policy
- [x] Input validation
- [x] Approval flow for destructive operations

#### Configurable Guardrails

- [x] Token budget per task (1K - 10M)
- [x] Cost budget per task ($0.01 - $100)
- [x] Iteration limit (5 - 500)
- [x] Dangerous command blocking
- [x] Auto-approve trusted commands
- [x] File size limits
- [x] Profile and legacy domain rules for browser

#### Goal Mode & Re-planning

- [x] Success criteria (shell commands or file checks)
- [x] Auto-retry up to N attempts
- [x] Dynamic re-planning mid-execution
- [x] `revise_plan` tool for agent adaptation

#### Parallel Task Queue

- [x] Configurable concurrency (1-10)
- [x] FIFO queue management
- [x] Auto-start next task
- [x] Queue persistence across restarts

#### Auto-Update System

- [x] Update checking
- [x] Download progress
- [x] One-click install
- [x] GitHub releases integration

#### Build System

- [x] Electron + React + TypeScript
- [x] Vite for development
- [x] electron-builder for packaging
- [x] macOS entitlements

## File Structure

```
cowork-os/
├── src/
│   ├── electron/
│   │   ├── main.ts
│   │   ├── preload.ts
│   │   ├── database/
│   │   │   ├── schema.ts
│   │   │   └── repositories.ts
│   │   ├── agent/
│   │   │   ├── daemon.ts
│   │   │   ├── executor.ts
│   │   │   ├── queue-manager.ts    # Parallel task queue
│   │   │   ├── context-manager.ts
│   │   │   ├── custom-skill-loader.ts
│   │   │   ├── executor-*-utils.ts # Modular executor utilities
│   │   │   ├── executor-event-emitter.ts
│   │   │   ├── executor-lifecycle-mutex.ts
│   │   │   ├── llm/           # Providers, account routes, local models, and compatible gateways
│   │   │   ├── search/        # 4 providers
│   │   │   ├── browser/       # Legacy Playwright fallback service
│   │   │   ├── tools/         # All tool implementations + git tools
│   │   │   ├── skills/        # Document skills
│   │   │   └── guardrails/    # Safety limits
│   │   ├── git/               # Git worktree & comparison service
│   │   ├── browser/           # Browser V2 session manager and workbench bridge
│   │   ├── agents/            # Agent teams, thoughts, capability matcher
│   │   ├── gateway/           # WhatsApp, Telegram, Discord & Slack
│   │   ├── settings/          # Personality manager
│   │   ├── mcp/               # Model Context Protocol
│   │   │   ├── client/        # Connect to servers
│   │   │   ├── host/          # Expose tools
│   │   │   └── registry/      # Server catalog
│   │   ├── updater/           # Auto-update
│   │   ├── ipc/
│   │   └── utils/
│   ├── renderer/
│   │   ├── App.tsx
│   │   ├── components/        # 20+ components
│   │   └── styles/
│   └── shared/
│       └── types.ts
├── build/
│   └── entitlements.mac.plist
└── package.json
```

## How It Works

### Execution Flow

```
1. User selects workspace folder
   |
2. User creates task with description
   |
3. AgentDaemon starts TaskExecutor
   |
4. TaskExecutor builds or refreshes SessionRuntime and delegates the next turn request to it
   |
5. SessionRuntime prepares the message set, owns the turn-loop mirror state, and constructs the active TurnKernel for the step, follow-up, or text turn
   |
6. For each plan step:
   - LLM decides which tools to use
   - TaskExecutor routes the batch through ToolScheduler and ToolRegistry
   - Tools perform operations (with permission checks)
   - Results sent back to LLM
   - Events logged and streamed to UI
   |
7. If approval needed:
   - TaskExecutor pauses
   - ApprovalDialog shown to user
   - User approves/denies
   - Execution continues or fails
   |
8. Task completes
   - Status updated to "completed"
   - All events and semantic completion summaries logged in database
   - Artifacts tracked
```

### Permission Model

Access profiles are now the task-level source of truth:

| Profile          | Default posture                                                                                                                   |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Ask for approval | Workspace-write sandbox, on-request approvals, user review, on-request network                                                    |
| Approve for me   | Workspace-write sandbox, on-request approvals, automatic safety review, on-request network                                        |
| Full access      | Danger-full-access sandbox, no normal approval prompt, enabled network, still subject to hard guardrails and administrator policy |
| Custom           | Validated named combination of sandbox, approval, reviewer, network, filesystem, and domain rules                                 |

Command tools are derived from the selected profile. There is no separate shell enable/disable
control for new tasks. Legacy `shellAccess`, workspace permission booleans, `allowedPaths`, and
permission modes remain only to preserve older tasks and integrations. Profile denies, protected
paths, finite filesystem/domain scopes, export approval, and location consent cannot be widened by
later rules or an approval shortcut.

Operations that may still require explicit approval include deletes, ambiguous or risky command
tools, external writes, `data_export`, native computer-use actions, location access, and actions
that cross an unprofiled workspace boundary. A missing or invalid named profile fails closed as an
unavailable read-only profile. See [Access Profiles](access-profiles.md) and [Permission System](permission-system.md).

## What's NOT Implemented (Planned)

### Agent Integrity and Trap Defense

- **Status**: Planned
- **Spec**: `docs/agent-integrity-and-trap-defense-spec.md`
- **Why it matters**:
  - hardens CoWork OS against hidden-content prompt injection, semantic manipulation, poisoned memory, malicious delegation, and approval-fatigue attacks
  - turns current non-blocking prompt-injection detection into a durable runtime integrity model spanning ingestion, memory, permissions, delegation, and operator review
- **Planned phases**:
  - Phase 1: content integrity records and task-level risk classification for web, browser, scraping, email, and imported documents
  - Phase 2: trusted vs untrusted memory lanes and promotion gates for KG, playbooks, and skill proposals
  - Phase 3: provenance-aware approvals and permission decisions for sensitive actions
  - Phase 4: taint propagation and restrictions across agent teams, child tasks, and remote delegation
  - Phase 5: integrity dashboard plus eval and red-team coverage for agent-trap scenarios

### VM Sandbox

- **Status**: Stub implementation
- **File**: `src/electron/agent/sandbox/runner.ts`
- **What's needed**:
  - macOS Virtualization.framework integration
  - Linux VM image
  - Workspace mount
  - Network egress controls

### Sub-Agents / Multi-Agent Collaboration

- **Status**: Implemented (Collaborative Mode, `/multitask`)
- **What's built**:
  - Collaborative Mode: ephemeral multi-agent teams with real-time thought sharing
  - `/multitask`: one-shot collaborative runs with bounded lane planning, lane-specific child tasks, queue-respecting dispatch, and synthesis
  - Capability Matcher: auto-select agents based on task requirements
  - Git Worktree Isolation: per-task isolated branches with auto-commit/merge/cleanup

## Ready to Use

### You Can:

1. Select workspaces and create tasks
2. Use a configured model route, including supported provider accounts, APIs, compatible gateways, cloud credentials, local Ollama models, or MLX-LM on native Apple Silicon
3. Execute multi-step file operations
4. Create real Office documents (.xlsx, .docx, .pdf, .pptx)
5. Search the web with multiple providers
6. Automate browser interactions
7. Run tasks remotely via WhatsApp, Telegram, Discord, or Slack
8. Track all agent activity in real-time
9. Approve/deny destructive operations
10. Receive automatic updates
11. Use Goal Mode with success criteria and auto-retry
12. Create custom skills with reusable workflows
13. Connect to MCP servers for extended tool access
14. Run multiple tasks in parallel (1-10 concurrent)
15. Configure safety guardrails (budgets, blocked commands)
16. Use system tools (screenshots, clipboard, open apps)
17. View artifacts with the in-app file viewer, including spreadsheet workbench views, document artifact editing, and rich `.pptx` deck previews
18. Customize agent personality via Settings or conversation prompts
19. Run tasks in isolated git worktrees with auto-commit and merge
20. Use collaborative mode for multi-agent team reasoning
21. Use `/multitask [N] <task>` for bounded parallel lane work
22. Pin tasks for quick access
23. Gracefully wrap up running tasks
24. Use git tools (commit, diff, branch) within tasks

### You Cannot (Yet):

1. Execute arbitrary code in a VM sandbox
2. Apply network egress controls

## Dependencies

### Production

- `react` & `react-dom` - UI framework
- `better-sqlite3` - Local database
- `@anthropic-ai/sdk` - Anthropic API
- `@google/generative-ai` - Gemini API
- `@aws-sdk/client-bedrock-runtime` - AWS Bedrock
- `playwright` - Browser automation
- `discord.js` - Discord bot
- `grammy` - Telegram bot
- `@slack/bolt` - Slack bot
- `exceljs` - Excel creation, preview extraction, and save/update support
- `docx` - Word document creation
- `pdfkit` - PDF creation
- `@oai/artifact-tool` / `pptxgenjs` - PowerPoint creation and rendering fallback
- `electron-updater` - Auto-updates

### Development

- `electron` - Desktop framework
- `vite` - Build tool
- `typescript` - Type safety
- `electron-builder` - App packaging

## Quick Test Checklist

Before first run, verify:

- [ ] Node.js 24+ installed
- [ ] `npm install` completed successfully
- [ ] On macOS or Windows (required for Electron desktop features)

Then run:

```bash
npm run dev
```

Expected behavior:

1. Vite dev server starts (port 5173)
2. Electron window opens
3. DevTools open automatically
4. Workspace selector appears
5. Configure API credentials in Settings (gear icon)

## Performance Characteristics

### Token Usage (varies by provider)

- **Plan creation**: ~500-1000 tokens
- **Step execution**: ~1000-3000 tokens per step
- **Average task**: 5000-10000 tokens total

### Timing

- **Plan creation**: 2-5 seconds
- **Simple file operation**: 3-6 seconds per step
- **Document creation**: 5-10 seconds
- **Browser automation**: 2-10 seconds per action
- **Web search**: 1-3 seconds

### Resource Usage

- **Memory**: ~200-400MB (Electron + Playwright when active)
- **Database**: <1MB per task
- **CPU**: Minimal (except during API calls)

## Summary

**CoWork OS is a production-ready, free, open-source, security-first, GUI-first, CLI-capable AI super app and everything app:**

### Core Strengths

- **Security**: Extensive automated test coverage, configurable guardrails, layered permission rules, approval workflows, and brute-force protection
- **Multi-Channel**: WhatsApp, Telegram, Discord, Slack, iMessage integration
- **Multi-Provider**: Supported account connections, APIs, compatible gateways, cloud credentials, local inference, ordered fallback routes, and Mixture of Agents presets
- **GUI-first Agents + CLI entrypoint**: the Bots page, Mission Control, visual task timelines, boards, and approval dialogs for creating, spawning, assigning, and monitoring many agents, plus `cowork` for local terminal starts against the same runtime
- **Local-First**: Operational state is persisted locally by default, with explicit boundaries for configured remote providers and integrations
- **Extensible**: MCP support (Client, Host, Registry), bundled and installable skills, and plugin packs

### Feature Highlights

- Everyday Office-style document creation and review (Excel, Word, PDF, PowerPoint)
- Web search and browser automation
- Code tools (glob, grep, edit_file) and git tools (commit, diff, branch)
- Collaborative Mode with real-time thought sharing
- Git Worktree Isolation for per-task branch isolation
- Task pinning and graceful wrap-up
- Personality customization (6 styles, 9 personas)
- Goal Mode with auto-retry
- Parallel task queue (1-10 concurrent)
- Remote access (Tailscale, SSH, WebSocket API)

### Planned

- Agent Integrity and Trap Defense runtime across ingestion, memory, approvals, and delegation
- VM sandbox using macOS Virtualization.framework
- Network egress controls with proxy
- Linux desktop support
- Web Browser Mode (`--serve`) — full app accessible from any browser via HTTP/WebSocket

The architecture is extensible. All future features can be added without refactoring core systems.

Ready to run with: `npm install && npm run dev`
