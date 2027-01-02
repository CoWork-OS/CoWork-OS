# Getting Started with CoWork OS

<p align="center">
  <img src="../resources/branding/images/cowork-os-1.webp" alt="CoWork OS home screen" width="700">
  <br><em>The home screen is the fastest way to start tasks, reopen recent work, and launch common workflows.</em>
</p>

Rent the model. Own everything else. CoWork OS is the free, open-source AI app for real work: code, browser work, documents, and automations live in one workspace with visible actions and approvals. Model providers may charge for usage. Your workspace stays local; cloud models and connected services receive the data needed for tasks you run. See [Model Providers](providers.md) and [What You Own](what-you-own.md).

## Quick Start

The desktop app requires **macOS 13 Ventura or later**, Windows 10/11, or 64-bit Linux (Ubuntu 22.04, Debian 12 or a current Fedora). CoWork OS `0.5.51` is the final release compatible with macOS 12 Monterey.

### Step 1: Install and open the desktop app

**macOS** (Apple Silicon), in Terminal. No Gatekeeper dialog:

```bash
curl -fsSL https://coworkosapp.com/install.sh | bash
```

**Windows** (64-bit), in PowerShell. No SmartScreen prompt:

```powershell
irm https://coworkosapp.com/install.ps1 | iex
```

**Linux** (64-bit): download the `.deb` or `.rpm` from [GitHub Releases](https://github.com/CoWork-OS/CoWork-OS/releases/latest) (from 0.5.70 on) and install it with `sudo apt install ./cowork-os_*_amd64.deb` or `sudo dnf install ./cowork-os-*.x86_64.rpm`. [Linux Installation](linux-installation.md) lists what differs there.

**With Node.js 24** on any supported system, including Intel Macs: `npm install -g cowork-os`, then `cowork-os`.

The macOS and Windows installers fetch the latest release from GitHub, verify its checksum, and open the app. No Git checkout or compiler is needed. If you would rather download the DMG or EXE in a browser, follow [macOS Installation](macos-installation.md) or [Windows Installation](windows-installation.md) for the one-time security prompt. For the terminal interface see the [CLI guide](cli.md); to build from source see the [development guide](development.md).

First launch opens one page, **Welcome to CoWork OS**. Connect an AI: accounts and
agents found on your computer have one button each, and **More ways to connect** has the rest. If you
use Claude Code or Codex, **Find my projects** brings in the folders you work in.
Write a first task if you like, then choose **Start**. Everything on the page is
optional, and **Personalize first** opens a longer guided setup. See [First-result onboarding](first-result-onboarding.md).

### Step 2: Connect and test one model

Open **Settings > AI & Models > Model Access**, choose an account, API key, or local model route, then select a model and run **Test Connection**. Use the private starter workspace for this first task; you do not need to choose a project folder. See [Model Providers](providers.md) if you need help choosing a route.

### Step 3: Choose the task permissions

Start with **Ask for approval** so CoWork pauses for review when an action needs approval. This is separate from the work choice (releases before 0.5.60 label **Ask** as **Chat** and **Do** as **Smart**). Permissions govern allowed actions, while the work choice selects conversation-only help or task work.

### Step 4: Create and inspect one result

Choose **Do** (shown as **Smart** in releases before 0.5.60) and send this prompt with the rows below it, in one message:

```text
Create a spreadsheet for a project tracker from these rows. Keep the six columns and four rows exactly as given. Save it in this workspace.
```

```csv
Task,Owner,Status,Priority,Start date,Due date
Write the launch checklist,Maya,In progress,High,2026-03-02,2026-03-06
Book the venue,Leo,Done,Medium,2026-02-23,2026-02-27
Order event banners,Ravi,Not started,Low,2026-03-09,2026-03-13
Send the invitations,Ana,Blocked,High,2026-03-04,2026-03-11
```

When the task finishes, open the spreadsheet it created and review the contents: the sheet should have a header row and four task rows, and the **Owner** of "Order event banners" should be **Ravi**. Then ask for one revision. Task duration depends on the model and work requested; CoWork shows progress in the task timeline. You can choose a folder containing your own files later.

Composer predictions are off by default. To opt in, use **Settings → General → Composer predictions**. Finishing or reopening a supported conversation with an empty composer can then send the prompt and recent messages to the session’s provider, or your default provider if none is set. Suggestions can consume tokens even if dismissed. Press **Tab** to fill the draft, then edit and send when ready. The first available prediction also opens a one-time sidebar tip. See [Composer Predictions](composer-predictions.md).

### Optional: Detailed provider setup

If you need to configure a route manually, choose the path that fits your setup:

1. **Sign in with ChatGPT** if CoWork supports the account route you want to use. Browser sign-in avoids copying an API key, but model eligibility, limits, and charges remain governed by OpenAI and your account plan.
2. **Run a model on this computer** with one button on a Mac with Apple silicon: CoWork OS downloads a [model that fits](providers.md#run-a-model-on-this-computer) and runs it itself. Or **use local Ollama** if CoWork detects a model already running on your computer. On an Apple Silicon Mac, configure [MLX-LM](mlx-lm.md) immediately afterward in Settings for a local inference route. Model inference stays on that machine; connected tools and integrations can still send data to services you explicitly configure.
3. **Use an API key** for Claude, OpenAI API, Gemini, OpenRouter, Groq, xAI, DeepSeek, Kimi, NanoGPT, Bedrock, or another supported or compatible route. Provider pricing and free allowances can change, so confirm current terms with the provider.
4. **Start without AI** if you only want to look around. AI tasks stay gated until one route is connected and tested.

The optional **Personalize first** flow keeps your answers in the renderer while you are moving through guided setup. CoWork writes the profile, provider choice, memory preference, and related settings when you confirm the final recap. The recap is a fixed review frame with a scrollable body, so long work-context notes do not push the final action off screen. Starting directly with a task preserves existing identity, voice, memory, and workspace preferences.

If your task explicitly names a supported app that needs connecting, contextual
setup opens before submission. Use **Set up** to connect through the existing
controls, then **Continue task** to submit the original request. **Back to
request** restores your editable request; **Continue without connecting** submits
with the current access. The same setup applies to local task follow-ups.

If you use the API-key path, open **Settings > AI & Models > Model Access** and choose a provider:

- **Claude** - Claude models through the Anthropic API (requires an API key from [console.anthropic.com](https://console.anthropic.com/))
- **Google Gemini** - Gemini models through Google AI Studio; free usage is available subject to Google's current limits (API key from [aistudio.google.com](https://aistudio.google.com/apikey))
- **OpenRouter** - Multiple models, including free model options and the Pareto Code coding router (API key from [openrouter.ai](https://openrouter.ai/keys))
- **OpenAI API** - OpenAI API models (requires API key from [platform.openai.com](https://platform.openai.com/api-keys))
- **ChatGPT account** - browser sign-in for supported models available to the signed-in account
- **Groq** - low-latency hosted models with free usage available subject to Groq's current limits
- **Grok OAuth** - browser sign-in for supported models available to an eligible xAI account
- **xAI API Key** - Grok models billed through your xAI API account
- **AWS Bedrock** - Enterprise AWS (requires AWS credentials)
- **On this computer** - CoWork OS downloads and runs a [tested model](providers.md#run-a-model-on-this-computer) on a Mac with Apple silicon; no account or other program
- **Ollama** - Local inference with [Ollama](https://ollama.ai) installed; there is no hosted-model usage charge from CoWork, but compute runs on your hardware
- **MLX (Apple Silicon)** - Native Apple Silicon local inference through [MLX-LM](mlx-lm.md); install `mlx-lm`, select a quantized model, and start the local server

3. If you choose **Claude**, paste an API key from [console.anthropic.com](https://console.anthropic.com/). Claude subscription tokens (`sk-ant-oat...`) are refused, and one saved in an earlier version is deleted from CoWork's settings but not revoked at Anthropic. See [Claude subscription tokens](providers.md#claude-subscription-tokens).
   - Already use Claude Code? You can turn it on under **Settings > AI & Models > Claude Code**. No other provider is needed. See [Running a session in your own Claude Code](claude-code-runtime.md).
4. If you choose **Grok OAuth**, click **Sign in with Grok**, complete the xAI browser flow, then refresh and select a model available to that account. No `XAI_API_KEY` is required for this route.
5. Click **Refresh Models** to load the live models available to your credential, then choose a model
   - For OpenRouter coding work, choose `openrouter/pareto-code` or `openrouter/pareto-code:nitro`. The optional Pareto score is a decimal from `0` to `1`, not a percentage.
6. Click **Test Connection** to verify
7. Save settings

After you have at least two working model routes, you can optionally create a [Mixture of Agents](mixture-of-agents.md) preset in **Settings > AI & Models > AI Model > Mixture of Agents**. Choose one aggregator model and one or more advisor models, save the preset, then select **Mixture of Agents** as the active provider and the preset as the model for tasks that benefit from model diversity.

For automatic team composition with the Collaborative task option or `/multitask`, or for
the optional Active JEV harness that makes bounded routing, strategy, and
review decisions, configure [Jev Decision Support](jev.md) in **Settings > AI &
Models > Jev**. Jev is a separate decision route: with OpenRouter, the Jev
page can reuse the OpenRouter key already saved under Model Access, so no
second key is needed.

<p align="center">
  <img src="../resources/branding/images/cowork-os-10.webp" alt="AI model provider settings" width="700">
  <br><em>Settings centralizes provider credentials, fallback routing, and model selection.</em>
</p>

### Optional: Configure Fallback Chains

After your primary provider works, open:

- **Settings > AI & Models** to set ordered fallback providers/models
- **Settings > AI & Models > Web Search** to set primary and fallback search providers such as Tavily, Exa, Brave, or SerpAPI

CoWork OS uses those ordered chains when a provider is unavailable, rate-limited, or lacks the needed capability for a task.

Mixture of Agents uses the same underlying provider routes for its slots. Slot providers keep their own fallback chains, while MoA provider failover is configured separately when you want the whole preset to fall back after MoA fails.

For LLM providers, retryable failures such as `429` rate limits immediately advance to the next configured fallback provider/model. In **Settings > AI & Models > Provider Failover**, `Retry primary after (seconds)` controls when CoWork OS should probe the primary route again after failover:

- blank uses the default 60-second cooldown
- `0` retries the primary on the next route refresh
- higher values keep the working fallback route active longer before retrying the primary

### Choose an access profile

Before the first real task, choose the task's **Permission access mode** in the
composer. Start with **Ask for approval**; use **Approve for me** for bounded
workflows where eligible approvals may be reviewed automatically; choose
**Full access** only for a trusted task that needs it; or create a validated
**Custom** profile for repeatable filesystem and network boundaries.

The selected profile combines sandbox, approvals, reviewer behavior, command-tool
availability, filesystem rules, and network/domain scope. Command tools do not
have a separate shell enable/disable control. See [Access Profiles](access-profiles.md)
before enabling automations, channels, managed agents, or remote devices.

### Optional: Review memory and costs

CoWork keeps what it learns about you and your workspaces in a **memory folder**: plain markdown notes in a local git repo (`~/CoWork Memory` by default). Every change is a commit, and you can open the notes in any editor. Before you start relying on long-term context, open **Settings > Memory** and confirm how memory should behave for this profile.

- **What CoWork knows** lists the memory folder's notes by file; edit, pin or delete them here. Commitments and notes about other people are listed too. The **Review** tab shows dream changes waiting for you, each with accept, reject and Undo. **Sources** shows where memory comes from (you, the agent, Dreaming, imports, other people, Chronicle), and **Health** runs the memory health checks with PASS or WARN.
- **Settings** has five short sections: **This workspace** (Use memory, Learn from chats, Strict privacy, Keep history for, Clear), **Memory folder** (the folder, Dreaming, Sync, Team memory), **Import**, **Connections** (a link to Chronicle in **Settings > Tools & Integrations > Built-in Tools**) and **Proactive**. Everything else is under a collapsed **Advanced**, including the **Inspector** for structured archive observations, **Session recovery** (durable runtime context), AI memory compression and the **Workspace kit**.
- **Memory Write Approval** is an optional review compatibility path. The normal no-prompt runtime commits new durable memory writes immediately, including when an older saved setting selected a review mode. `COWORK_MEMORY_WRITE_APPROVAL_MODE=curated_only|external_only|background_only|all` opts a controlled run into the review queue. Sensitive external-memory payloads are blocked before they are stored in the queue.
- **Session recovery** (durable runtime context) is optional. Enable it if you want long active tasks to retain sanitized task messages and source-linked compaction summaries that the agent can recover with `context_recall`. It stays task-scoped by default and is erased by **Clear** for the workspace.

Three defaults use model tokens or money, so check them once:

- **Dreaming**: about once a day, or when you press **Dream now** in the Memory folder card, one model pass tidies the memory folder (merges duplicates, removes stale notes, saves things you said that were not saved yet). It uses your configured model provider, up to 50,000 tokens a day by default. Turn it off in the Memory folder card.
- **AI memory compression**: long memories get a one-line summary from your configured model, up to 20,000 tokens a day across workspaces. Adjust the budget or turn it off per workspace in **Settings > Memory > Settings > Advanced**. Private memories are never sent.
- **Per-task cost cap**: each task is capped at $10 by default. A task's own budget can only lower it, and routes billed to a subscription skip the global cap. Change it in **Settings > Security > Safety Limits**.


## Troubleshooting

- If **Test Connection** fails with 401/403, verify the API key or token and the account permissions behind it.
- If the Claude model list is empty, click **Refresh Models** after entering your API key.
- If a provider endpoint changes, override the **Base URL** in Settings (custom providers or Groq/xAI/Kimi/OpenRouter).
- If Ollama fails to connect, confirm the service is running and the base URL is correct (default `http://localhost:11434`).
- If MLX-LM is unavailable, confirm that CoWork is running natively on an Apple Silicon Mac, install `mlx-lm` with the same `python3` interpreter CoWork can find, and restart the app. See [MLX-LM Local Inference](mlx-lm.md).
- If `cowork run` asks for a missing token, confirm you did not pass `--remote`. Local CLI tasks should run without `COWORK_CONTROL_PLANE_TOKEN`.
- If `cowork` reports missing build artifacts in a source checkout, run `npm run build:cli`.
- If `npm run setup` fails on macOS with `Killed: 9`, macOS terminated the native build due to memory pressure. The setup script retries automatically (with exponential backoff); if it still fails, close other apps and run `npm run setup` again.
- Account-based routes can have different eligibility, quotas, and billing rules from first-party apps. Check the provider's current terms and [Model Providers](providers.md) before relying on an account plan for third-party harness usage.

### Optional: Try another visible workflow

After reviewing your first output, try a document, presentation, web page, or browser task:

- `create a sample Word document`
- `create a two-slide presentation`
- `create a simple HTML landing page`
- `go to example.com and test the website as a normal user`
- `open my local app and test the main flow at desktop, tablet, and mobile sizes`

Generated documents, spreadsheets, presentations, and web pages appear as artifact cards and open in the right sidebar or fullscreen workbench. Live website testing opens the [Browser Workbench](browser-workbench.md), where you can follow browser actions and review the resulting page.

If you build phone apps, **Open phone screen** in a session's **…** menu shows an iPhone simulator or an Android phone beside it. See [Phone screen](phone-screen.md).

<p align="center">
  <img src="../resources/branding/images/cowork-os-4.webp" alt="Task execution timeline" width="700">
  <br><em>The task feed shows each turn's progress, the files it changed, and its outputs in one view.</em>
</p>

### Optional: Set up Workspace Kit

Workspace Kit is not required for your first task. To add durable workspace context later, open **Settings > Memory > Settings > Advanced > Workspace kit** and initialize the kit for a workspace. It creates `.cowork/` context files, including project-specific guidance under `.cowork/projects/`. Review and maintain those files like other project instructions. Use `npm run kit:lint` in a development checkout to check freshness and missing or sensitive files. See [Workspace Memory Flow](workspace-memory-flow.md).

## Orientation: Where The New Product Surfaces Live

Once the app opens, the most important places to know are:

- **Home**: quick launch plus recent sessions and recent automation activity. In the Calm visual style, Home is **Today**: what needs you, one decision per card, then what was handled without you. See [Today, Work and Team](#today-work-and-team-calm).
- **Everything Workbench**: generated documents, spreadsheets, decks, web pages, PDFs, and previews open from task output cards into resizable sidebar or fullscreen artifact workspaces. Use this as the default place for everyday generated knowledge work: review or edit the file, then ask the agent for changes without switching to a separate Word, Excel, PowerPoint, browser, or chat app. See [Everything Workbench](everything-workbench.md).
- **Uploaded PDFs**: attach a PDF to a task or chat turn when you want CoWork to summarize it, answer questions from it, extract clauses, or transform it. The first prompt includes only a compact PDF excerpt plus page/extraction metadata and the workspace-relative path; CoWork reads the full PDF on demand with the document parser. PDF excerpts are treated as untrusted document data, and visual layout questions use the visual PDF reader instead.
- **Long-document reviews**: ask for a read-only review of named `.docx`, `.pdf`, `.md`, or `.txt` files to use bounded extraction, full coverage accounting, and evidence reduction. Requests that edit the source remain on the normal task path. See [Long-Document Analysis](document-analysis.md).
- **Message box shortcuts**: type `/` in the main message box to search app commands and skill-backed workflow shortcuts in one menu. Use `/side` to ask read-only questions about the selected running session from the right panel, `/schedule` for standalone scheduled tasks, `/schedule here` for scheduled follow-ups in the selected thread, `/clear` to clear the current task view without deleting history, `/plan <task>` for the Plan runtime override, `/cost <task>` for estimates, `/multitask [N] <task>` for bounded parallel lane work, or shortcuts such as `/strategy`, `/batch-rename`, and `/gmail-summary-drive` from the bundled CoWork Shortcuts pack. Skill-backed selections insert the slash token first so you can add context before sending; Claude-for-Legal workflows can then show structured matter-context cards in the task view. See [Message Box Shortcuts](message-box-shortcuts.md), [Side Chat](side-chat.md), [Multitask Command](multitask.md), and [Claude-for-Legal Workflows](claude-for-legal.md).
- **Task menu**: open a task and use the three-dot menu beside the title for pin/rename/archive, copy working directory/task ID/deeplink/Markdown, fork session, view outputs, or turn the current task into a same-thread or new-task automation. See [Task Automations](task-automations.md).
- **Archived sessions**: archiving hides a session from the sidebar, search and Work without deleting it. Archiving from the sidebar shows **Undo** for a few seconds. To bring one back later, open the filter button in the sidebar search field, choose **Archived**, and select the restore icon on the session.
- **Old sessions**: **Settings > Storage & Data > Storage > Old sessions** can archive sessions with no activity for 7 to 365 days, and delete sessions archived longer ago than that for good. Both run once a day. Deleting starts that many days after you turn it on, and an archived session you've used since it was archived is kept. **Clean up now…** first says how many sessions it would archive or delete. Pinned sessions, sessions still working, bot conversations and side chats are never touched.
- **Your own sidebar sections**: in a session's **…** menu, **Move to section** puts it in a section you name (**New section…**), such as "Client work". Sections sit under Pinned; each folds, and its own **…** menu renames, moves or removes it (its sessions go back to where they were). Sections are kept in this window, like pinned projects.
- **Automations**: open the main-sidebar Automation Studio to discover templates, build a versioned structured flow, test it without external writes, turn it on, and inspect step-level activity. See [Automation Studio](automation-studio.md).
- **Workspace agents**: select **Bots** on the left icon rail and expand **Workspace agents** to create and inspect reusable managed agents (called Agents Hub before 0.5.60). The clicked-agent detail page is for configuration and actions, not a separate chat. **Test this agent**, **Preview**, and starter prompts start a normal managed-session task and open it in the main task window, where follow-ups, approvals, responses, and outputs work like any other task. See [Managed Agents](managed-agents.md).
- **Bots**: select **Bots** on the left icon rail to open the Bots page and the bot list, create reusable bot identities and keep multiple conversations under each one. Selecting a bot reuses its latest unarchived conversation or opens a dormant one; the first message starts execution. Edit the profile from the bot row or conversation header, and use conversation history for older streams. See [Bots, conversations, and tasks](bots-and-conversations.md).
- **More > Devices** (in the Calm theme, **Team**, then a device): manage the local machine and saved remote CoWork nodes, run remote tasks, and inspect remote task history
- **Work** and, in Calm, **Team** (on the icon rail): every session in one list, and everyone who works for you with what they wait on you for. See [Today, Work and Team](#today-work-and-team-calm).
- **Settings > Automations**: advanced prompt-based Routines, Task Queue, Workflow Intelligence, Scheduled Tasks, Webhooks, and Event Triggers; Daily Briefing has its own **Settings > Automations > Daily Briefing** tab
- **Settings > Storage & Data > Profiles**: create, switch, export, and import isolated app profiles
- **More > Mission Control**: company and operator monitoring, Heartbeat-agent state, global runtime queue status, workspace Mission Board, feed, and Ops view
- **Settings > Tools & Integrations > Skills**: Skill Store imports plus optional external read-only skill directories
- **Settings > Channels**: WhatsApp, Telegram, Slack and more: Slack multi-workspace setup, Telegram group routing, Discord guild allowlists, channel/chat/thread specialization, and enterprise channels such as Feishu/Lark and WeCom
- **Settings → Tools & Integrations → Built-in Tools → Computer use** (macOS): Accessibility + Screen Recording onboarding, built-in tool toggles, and context for [desktop automation](computer-use.md)
- **Settings → Tools & Integrations → Built-in Tools → Chronicle**: primary Chronicle setup for consent-gated recent-screen context, pause/resume, capture scope, OCR status, and linked memory behavior. The dedicated `chronicle` tool category still lives in **Settings → Tools & Integrations → Built-in Tools**. See [Chronicle](chronicle.md).
- **Spreadsheet artifacts**: when a task creates a spreadsheet, use the output card's **Open** action. Excel workbooks and CSV/TSV files open in the right sidebar; native Numbers, Google Sheets shortcut, ODS, and XLSB files use external-app/folder actions. Use fullscreen mode for editable spreadsheets with copy/save/zoom, row/column selection, attachments, voice input, and follow-up prompts. See [Spreadsheet Artifacts](spreadsheet-artifacts.md).
- **Document artifacts**: when a task creates a Word-style document, the output card appears in the task feed. DOCX opens directly in the right-sidebar editor with Google Docs-style controls and save/copy actions; DOC, RTF, ODT, OTT, Pages, and related formats use best-effort preview or external-app/folder actions. Fullscreen mode keeps the follow-up composer and refreshes the preview after requested edits. See [Document Artifacts](document-artifacts.md).
- **Presentation artifacts**: when a task creates a PowerPoint deck, the output card appears in the task feed. PPTX opens in the right-sidebar presentation viewer with thumbnails, slide navigation, zoom, speaker notes, and fast text-first loading while slide images render or load from cache. Fullscreen mode keeps the follow-up composer so you can request deck edits and see the preview refresh after the file is updated. See [Presentation Artifacts and PPTX Preview](pptx-generation-and-preview.md).
- **Web page artifacts**: when a task creates `.html` / `.htm` or built React output such as `dist/index.html`, the output card appears in the task feed. The main **Open** action opens a sandboxed web preview in the right sidebar; fullscreen mode keeps the follow-up composer so you can request page edits and see the preview refresh after the file or build output is updated. React-style projects without built output show a build-output-needed state instead of starting a dev server. See [Web Page Artifacts](web-page-artifacts.md).

If you are just getting started, do not configure everything at once. Set up an LLM provider, run one local task, then add Devices or Automations as needed.

## Optional: Try Chronicle

Use this if you want CoWork OS to understand vague on-screen references from the desktop app.

1. Open **Settings > Tools & Integrations > Built-in Tools > Chronicle**.
2. Turn on **Chronicle (Research Preview)** and accept the consent prompt.
3. Grant **Screen Recording** for CoWork OS if macOS prompts for it.
4. Optional but useful: grant **Accessibility** so Chronicle can attach better frontmost app/window metadata.
5. Confirm **Settings > Tools & Integrations > Built-in Tools** still has **Chronicle** enabled.
6. Restart the app if you changed Screen Recording.
7. Put a window with distinctive visible text on screen for 15-30 seconds.
8. Start a fresh task with the per-task **Chronicle ON** toggle left enabled and ask:

```text
Use screen_context_resolve now. Tell me what app and window are on screen and what text is visible on the right side.
```

Once that works, try vaguer prompts such as `what is this on screen` or `why is this failing`. You can later pause Chronicle from the Chronicle settings card or the tray menu instead of turning it off entirely.

See [Chronicle](chronicle.md) for the full guide and [Troubleshooting](troubleshooting.md#chronicle-desktop-screen-context-issues) if it does not trigger.

## Optional: Add A Remote Device

Use this when you want CoWork OS to run tasks on another machine, such as a Mac mini or remote workstation.

1. Start CoWork on the remote machine and enable the Control Plane.
2. Decide how you will reach it:
   - same LAN
   - SSH tunnel
   - Tailscale
   - reverse proxy only when the Control Plane stays loopback/private and `COWORK_CONTROL_PLANE_ALLOWED_ORIGINS` is set
3. On your main machine, open **More > Devices** (in the Calm theme, **Team > Add a device**).
4. Click **Add new device**.
5. Enter the gateway URL, token, display name, and purpose.
6. Connect the device and confirm it appears in the device list.
7. Select that device and run a small test task.

After connection, you can browse remote workspaces, attach files from the remote machine, and inspect remote task history from the same Devices surface.

For VPS/headless deployments, prefer SSH tunnels or Tailscale. Direct `0.0.0.0`/`::` Control Plane binds fail closed unless Tailscale, private container context, or an explicit break-glass override is configured.

## Optional: Set Up Profiles

Use profiles when you want separate CoWork environments for personal work, clients, staging, or isolated channel credentials.

Typical profile workflow:

1. Open **Settings > Storage & Data > Profiles**.
2. Create a new profile or duplicate your current one.
3. Switch into that profile before configuring channels, providers, or skills.
4. Use **Export Profile** to create a transferable profile bundle.
5. Use **Import Profile** on another machine or install to restore the same setup, with optional rename on import.

Each profile keeps its own local database, encrypted settings, managed skills, channel configs, and session history.

### Undoing a Turn's File Changes

Each finished turn ends with a line naming the files it wrote, the lines it added and removed, and **Undo**. Undo lists every file the turn changed and what happens to it, then puts them back as they were before that turn: changed and deleted files are restored, and files the turn created go to the Trash. Your next message tells the agent which files were put back.

- It covers changes made with CoWork's file tools (write, edit, rename, copy, delete), and those your own [Claude Code](claude-code-runtime.md#undo) or [another agent](connected-agents.md#undo-what-an-agent-changed) makes with its file tools. Files that Claude Code deletes with `rm` come back too, [with some limits](claude-code-runtime.md#undo). Other changes made by commands the agent ran, or by other apps, are not undone. When the turn ran commands, Undo says how many before you confirm.
- It is all or nothing. When a file changed after that turn (by a later turn, by you, or by another app), Undo says which one and changes nothing. Undo the latest turn first to step further back.
- Only files in the session's workspace are put back. Copies of files over 25 MB aren't kept, so such changes can't be undone, and kept copies expire after 30 days unused.
- Undo is not offered while the session is working.

### Opening Files and Projects in Your Code Editor

CoWork finds the code editors on your computer, such as VS Code, Cursor, Zed, Sublime Text, Xcode and the JetBrains apps, and names the one you used last in its menus:

- **A file**: right-click it in a reply or on the turn's file line and choose **Open in …**. The project opens with it, at the line the link names. In the changes beside a conversation, the **</>** button on a file goes to the line you selected, or to the first change.
- **A session**: choose **Open in …** in the session's **…** menu, or press **Cmd+Shift+E** (**Ctrl+Shift+E** on Windows and Linux). A session with its own branch opens its own checkout, not the main project.
- **A project**: choose **Open in …** in the project's menu in the sidebar.

Pick another editor in **Settings > General > Code editor**. Nova, BBEdit and Xcode open the file without going to the line. Windows and Linux can't tell which editor you used last, so CoWork uses the first one it finds until you pick one.

### A Session in Its Own Window

Choose **Open in own window** in a session's **…** menu, in the sidebar or beside its title, to keep it next to your other work or on a second screen. The window has the conversation, the message box, the files and the terminal, without the sidebar.

- A session is open in one place at a time. While it has its own window, choosing it in the sidebar brings that window forward. What you typed moves with it.
- **Move to main window** in the session's **…** menu brings it back. After you close its window, the session opens in the main window again.
- Settings, other sessions and the app's browser open in the main window. When an agent opens the browser in such a session, the session returns to the main window to show it.
- Several sessions can have a window at the same time. After a restart they are all in the main window again.
- Sub-agents, temporary sessions and sessions on another computer stay in the main window. The browser version of CoWork has no session windows.

### Editing a Message You Sent

Point at a message you sent and press the pencil (**Edit and run again**) to change it and run the session again from there. The edited message runs in a new session, titled "Edit 2" with the first session's title, that knows the conversation up to that message. The first session is kept as it was. Arrows under the message, such as **1 / 2**, switch between the versions.

- **Enter** runs it, **Shift+Enter** adds a line and **Esc** cancels. Cancelling changes nothing.
- If the session is still working, running the edited message stops it first. The editor says so before you press **Run again**.
- Files the session changed after the message stay as they are, and the agent is told which ones. Tick **Put back** to restore them first; **Show** lists them. It follows the same rules as **Undo**: when a file changed since, the editor says why it can't be put back.
- A session with its own branch gets a new branch from its last commit before the message. The first branch keeps all its work.
- The message that began a session can be edited only when you wrote it yourself, not when an automation or another agent did. A goal can't be edited this way: start a new one.

### Snoozing a Session

Put a session aside until you need it: open its **…** menu, in the sidebar or at the top of the session, choose **Snooze** and pick a time. **This evening** is 18:00; **Tomorrow** and **Next week** (Monday) are 9:00.

- The session moves to **Snoozed** at the end of the sidebar, with the time it comes back. Open the group to see it; a search still finds it.
- When its time comes, it stands under **Needs you** as **Back from snooze** until you open it, and CoWork sends a notification. If the app was closed, that happens at the next start.
- A snoozed session keeps working. If it asks for an approval or an answer, it is under **Needs you** at once.
- A session that already waits for you can't be snoozed; answer it first.
- **Bring back now** in the same menu ends the snooze, and so does sending the session a message.

Work and Home still list a snoozed session. Snoozes are kept on this computer.

## Optional: Turn On Automations

Open **Automations** in the main sidebar when you want to build a structured flow. Start from a template, a conservative prompt-generated draft, or a blank flow; test it with sample JSON; review its scopes and approvals; save the draft; and select **Turn on** only after validation passes. See [Automation Studio](automation-studio.md).

Open **Settings > Automations** for advanced queue policy, prompt-based Routines, lower-level schedules/hooks/triggers, and Workflow Intelligence, and **Settings > Automations > Daily Briefing** for the briefing.

Recommended order:

1. **Automation Studio**: create one safe flow, keep it manual at first, run a dry test, then turn it on and inspect Activity.
2. **Task Queue**: confirm concurrency and timeout defaults for wider background execution.
3. **Routines**: use a prompt-based routine only when a deterministic multi-step graph is unnecessary.
4. **Daily Briefing**: enable a daily summary if you want background context generation.
5. **Webhooks / Event Triggers**: connect inbound automation only after you have a stable workspace and provider setup, and only when you need the lower-level surfaces directly.
6. **Workflow Intelligence**: enable reviewable Next actions once you have at least one stable workflow target. Dreaming tidies the memory folder about once a day; review changes to your own notes in **Settings > Memory > Review**. Code-change auto-create works best on trusted git-backed workspaces where worktrees are available.

Rule of thumb:

- use Automation Studio for a structured multi-step flow with variables, branches, testing, approvals, and step-level activity
- use prompt-based `Routines` for one saved instruction block with target, policy, outputs, and run history
- use `Scheduled Tasks`, `Webhooks`, or `Event Triggers` directly only when you specifically need the advanced underlying engine
- use a task's three-dot menu and `Add automation...` when a task you just ran should become a recurring automation; this creates a task-sourced routine, continues the same thread by default, and preserves a source task/deeplink reference

## Example Tasks to Try

### 1. File Organization

```
Title: Organize Downloads
Description: Organize all files in this folder by type. Create folders for Images, Documents, Spreadsheets, and Other. Move files into appropriate folders.
```

### 2. Create a Spreadsheet

```
Title: Create sales report
Description: Create an Excel spreadsheet with monthly sales data for Q1-Q4. Include columns for Month, Revenue, Expenses, and Profit. Add a summary row with totals.
```

### 3. Create a Document

```
Title: Write project summary
Description: Create a Word document summarizing our project. Include sections for Overview, Goals, Timeline, and Next Steps. Use professional formatting.
```

### 4. Create a Presentation

```
Title: Create quarterly report
Description: Create a PowerPoint presentation with 5 slides covering Q1 2024 highlights. Include: Title slide, Overview, Key Metrics, Challenges, and Next Steps.
```

When the task completes, the `.pptx` appears as a presentation artifact card. Click **Open** to inspect it in the right-sidebar viewer with thumbnails, slide navigation, zoom, extracted speaker notes, and a white slide canvas. CoWork shows slide text immediately, then loads cached or freshly rendered slide images in the background. Use fullscreen mode when you want to request follow-up deck edits from the same viewer.

### 5. Web Research (works out of the box; optional paid providers for richer results)

```
Title: Research AI trends
Description: Search the web for the latest trends in AI for 2024 and create a summary document with the top 5 findings.
```

### 6. Browser Automation

```
Title: Screenshot a webpage
Description: Navigate to https://example.com and take a screenshot. Save it as example-screenshot.png.
```

Interactive browser tasks use the visible Browser Workbench by default. For form testing or JavaScript-heavy apps, the agent should navigate, call `browser_snapshot`, and then use refs for click/fill/type/read actions. For responsive checks, use `browser_emulate` before screenshots or snapshots so the shared workbench and saved captures reflect the tested desktop/tablet/mobile viewport. Launching Chrome with your signed-in system profile is explicit opt-in, and attaching to an already-running Chrome or Edge is refused; the default workspace browser profile does not reuse system Chrome cookies.

Browser Use Cloud stealth browsers are available only as an explicit opt-in backend. Configure `BROWSER_USE_API_KEY`, then request `browser_provider: "browser-use-cloud"` for a public HTTP(S) site. Cloud mode is blocked for localhost, private networks, `file:` URLs, generated local HTML artifacts, and intranet-style hostnames; use the default visible Browser Workbench for those targets. Browser Use Cloud sessions are stopped by `browser_close`, and retryable pending-stop results include the Browser Use session id if the stop API fails.

For sign-in, use **Passwords & autofill** (the key button) in the local Browser Workbench or ask
CoWork to sign in and answer its private dialog. It supports one-use or saved logins,
1Password/Bitwarden CLI access, and verification codes. Addresses and local cards use approved
autofill; a card fill never authorizes an order. Keep secrets out of chat. See
[setup and approval rules](browser-workbench.md#private-login-password-managers-2fa-and-checkout).

### 7. Inspect An Uploaded Video

Attach an `.mp4`, `.mov`, or `.webm` file and ask:

```
Title: Inspect the demo recording
Description: Review the attached video. Summarize the visible UI states, any failures, and the final outcome.
```

CoWork samples the video into representative still frames for image-capable models. The task timeline shows the extracted contact sheet and representative full frame as inline image artifacts, so you can inspect the same screenshots the agent used. See [Video Attachments](video-attachments.md).

## Understanding the UI

### Sidebar (Left)

- **Icon rail**: **Home**, **Work**, **Inbox**, **Bots**, **Automations**, **Library**, **Build** and **Studio**, plus **Team** in the Calm visual style. **More** holds the rest, such as Mission Control and, outside Calm, Devices; pin any of them to the rail. Use Cmd/Ctrl+number to jump to a rail item, and drag or Alt+Up/Down to reorder. **Settings** is at the bottom of the rail and opens inside the app window.
- **Session panel**: **New session**, an always-visible search, **Running** and **Needs you** filters, sessions grouped by day (Today, Yesterday, and so on), and a collapsed **Automated sessions** section for scheduled, hook, API and heartbeat runs. A session waiting on an approval or a question rises into a **Needs you** group at the top and goes back to its place once you've answered. [Watch it (22 s)](https://coworkosapp.com/clips/needs-you-first.mp4).
  - **Group by activity** (in the search field's filter menu) lists sessions by what needs you, then by day across all projects: **Needs you** on top (approvals, questions, and finished sessions you haven't opened), then **Today**, **Yesterday**, **Previous 7 days** and **Earlier**. Each finished session shows the first line of its result under its title. Pinned sessions and **Automated sessions** stay where they are; choose it again to go back to projects. The choice is kept on this computer.
- **Command menu**: press **Cmd/Ctrl+K** anywhere to search actions, sessions, files in the workspace, Settings sections and message text in one place. See [Command menu](command-menu.md).
- **Keyboard shortcuts**: **Cmd/Ctrl+/** lists them all. **Ctrl+1–9** on macOS (**Alt+1–9** elsewhere) opens a session by its place in the list, and **Cmd/Ctrl+Shift+U** goes to the next session that needs you. On macOS, **Cmd+Shift+2** from any app attaches the window in front to your message. With dictation turned on, **Control+Shift+Space** dictates into any app, and with voice tasks turned on, **Control+Shift+Return** starts or steers a session by voice. While the agent works, **Cmd/Ctrl+Enter** sends a message the other way: after this run instead of steering now, or the reverse. See [Keyboard shortcuts](keyboard-shortcuts.md).
  - In the Calm visual style the panel keeps pinned items, your projects and the five most recent other sessions (eight while no project is in the sidebar), then **All work** opens Work, which lists every session, automated ones included. Searching or filtering the panel still lists everything.
- **Width**: drag the sidebar's right edge to make it wider or narrower, up to 40% of the window. With the keyboard, focus the edge and use the Left and Right arrow keys, or Home and End for the narrowest and widest. The width is kept after a restart; double-click the edge to go back to the automatic width.
- **Icon strip**: the sidebar button in the top bar hides the list and leaves a narrow strip of icons. The strip has **New session** at the top, then the destinations, then a colored icon for each project and for each pinned, waiting, running, unread and recent session. The icons fit what each one is about: a small call to the AI provider that the session already uses picks them from the titles (your default provider for projects). Without a model you see a folder or a general session icon. Point at an icon for its name. A dot means a session needs you (orange or red), is running (green) or has a new result (the accent color). Click a session to open it, or a project to list its sessions. A project's folder has the same color in the full list. The choice is kept after a restart.
- **Notices**: what's new sits above Automated sessions as a deck of cards. Drag or flick the top card sideways to see the next, use the dots or the arrow keys, and close one with its X to hide it for good. See [Sidebar Notices](sidebar-notices.md). [Watch it (13 s)](https://coworkosapp.com/clips/notice-deck.mp4).

### Today, Work and Team (Calm)

In the Calm visual style, Home opens on **Today**. Under the greeting, one line says how much needs you ("2 things need you. The rest is handled."), then each decision is a card, most pressing first. Three cards show at a time; **Show N more** lists the rest. The bell, the session panel's **Needs you** group, the Bots page and Mission Control's Brief count the same decisions.

- **Approvals**: **Review** opens the approval's own review dialog over Today, with the same checks as in the session.
- **Questions**: a question with two to four plain options is answered right on the card; other questions open the session.
- **Paused sessions** say why they stopped (for example, an approval that timed out); **Open** or **Reply** continues in the session.
- **Commitments** due soon: **Mark done**, or **Work on it** to draft a prompt in the composer.
- **Suggestions**: **Start** runs the exact prompt shown on the card; **Not now** hides it for a day; **Edit** puts the prompt in the composer; **Dismiss** stops showing it. A follow-up can be kept with **Add as commitment** (due a day later), and a suggestion about making time can **Hold** the next free stretch on your calendar.
- **Calendar** (with Google Workspace connected): conflicts between two events in the next three days (**Decline** the later one when you were invited to it, **Keep both**, or **Open in Calendar**), a suggested 90-minute focus hold before a commitment is due, inside working hours (9:00 to 18:00), and prep for a meeting with other people in the next day (**Prepare** runs the prompt shown on the card). A hold is private and busy, with nobody invited; declining tells the organizer, as declining in Google Calendar does.
- **Reply drafts** (opt-in): see [Reply drafts on Today](inbox-agent.md#reply-drafts-on-today).

Offers, such as a suggested hold, meeting prep or the offer to draft replies, use a quieter card and aren't counted as needing you. Below the cards, the handled rows list what got done: your actions on the cards, automated sessions that finished in the last day, and commitments memory closed because they looked done, each with **Undo** to reopen it.

**Work** lists every session, automated ones included, grouped by project. Filter by status, **Started by** and **Owner**, or search. Repeated runs of the same work are collapsed into one row. A row has a label only when something waits, runs, stopped or is not done; finished work shows its time alone. The detail panel shows how it ended, the next decision, where the work runs, its last activity, result and outputs.

When one of your projects has a repository on GitHub, **Work** has a **GitHub** tab with its open pull requests and issues. **For you** comes first: reviews asked of you, what is assigned to you, and your own pull requests with failing checks, conflicts or requested changes. **Start**, **Review** or **Continue** opens a new session in that project with the request written and **New branch** chosen; nothing runs until you send it. A project folder that [holds several repositories](worktrees.md#several-repositories-in-one-project-folder) lists what is open in each, and the request says which one it is about. When a session is already on it, the row leads there instead. A click on a pull request's title opens it here, to read, comment on its lines, approve and merge; see [Reviewing a pull request](pull-request-review.md). The list is read with your own `gh` sign-in (install the GitHub CLI and run `gh auth login`) when you open the tab, for the 12 projects you used last and the 50 pull requests and 50 issues updated last in each. For a fork it shows the `upstream` repository, unless you chose another with `gh repo set-default`. A repository cloned through a `Host` alias of your SSH config, such as `git@github-work:acme/widgets.git`, counts as one on GitHub when the alias leads there. The request names only the number and address; titles and comments are text from other people, which the agent reads itself.

**Team** shows each agent, bot, scheduled task and automation as a teammate: what it is responsible for, what it is waiting on you for, its recent work and how it is set up. For an agent, **May do alone** sets its [access limit](access-profiles.md#agent-access-limits), and **Edit agent** opens its full settings (seniority, capabilities, tools, model and personality). Schedules can be paused or resumed here, and your devices (this computer and paired remote nodes) are listed with the work running on each.

### Task View (Right)

- **Task Header**: Title and metadata
- **Task Description**: What you asked for
- **Activity Timeline**: Real-time execution log showing:
  - Task created
  - Plan created
  - Steps started/completed
  - Tool calls
  - Files created/modified
  - Errors
- **Find in session**: **Cmd/Ctrl+F** searches the session's messages and moves between matches. See [Keyboard shortcuts](keyboard-shortcuts.md#finding-text-in-a-session).
- **Context meter**: after the first turn, a small ring next to the composer's buttons shows how full the session's context was on its latest turn (for example **42%**; hover for the token counts). CoWork summarizes older turns on its own near 90%. See [Context compaction](context-compaction.md#context-meter).
- **Long pastes**: pasting more than about 5,000 characters or 100 lines adds it as a **Pasted text.txt** attachment instead of filling the message box. The agent reads it like any attached file. **Put it in the message instead** under the attachments puts it back in the message.
- **While you were away**: when you open a session that got replies since you last had it on screen, a small banner says how many (**3 new replies since you were last here**) with **Jump to the first**. When you last saw each session is kept in this window only; a session you haven't opened before shows no banner.
- **Memory used**: under the reply that ends a turn, **Memory used** lists the facts that turn used. Each fact has **Why** (where CoWork learned it), **Correct** (edit it in place) and **Delete** (asks once more, then CoWork forgets it for good).
- **Diagrams**: a Mermaid diagram in a reply has **Source** (show the code instead), **Copy source** and **Save PNG**.
- **Broken interactive answers**: when an interactive part of a reply can't be shown or stops working, **Ask to fix** sends the agent a short message asking it to fix it.
- **Retry a reply**: under the last reply, **…** and then **Retry** redoes it: **Try again**, **Shorter**, **More detailed**, or a change you type. The new reply shows as another version, with **‹ 2 / 2 ›** to flip back to earlier ones; the earlier one folds to a line, and your retry shows as a short "Retried" line.
- **Review changes**: next to **Undo** at the end of a turn that changed files, **Review** shows each file's changes. **Revert** puts back just one change, **Revert file** puts back one file (a file the turn created goes to the Trash), and the rest stays. Only changes that CoWork kept a copy for are listed, and only while the file is still as the turn left it. The agent is told what you put back on its next turn. [Watch it (31 s)](https://coworkosapp.com/clips/undo-a-file.mp4).
- **Float or dock the panel**: **Float panel** in the task panel's header turns it into a card over the session, so the chat gets its width back. Drag the card by its header to the right edge to dock it again (or use **Dock panel**), and drag a docked panel's header out to float it. When a file is open beside the session and the window is too narrow for both, a docked panel closes; opening it again shows it floating until there's room to dock. [Watch it (23 s)](https://coworkosapp.com/clips/float-the-panel.mp4).
- **Temporary session**: turn on **Temporary** in the new session's **…** menu before you send. It doesn't use or add to memory or Chronicle, it isn't offered in @-mentions, the command menu or notifications, and it is deleted for good once you leave it (when it finishes, if it's still working). One left open when the app quits is deleted when the app next starts.
- **What went wrong, and what to do**: under an error, CoWork says what happened in plain words (the API key was turned down, the provider is rate limiting, the conversation is too long for the model, the provider is having trouble, and so on) with buttons for the next step: **Open AI settings**, **Switch model**, **Try again**, **Provider status** (for providers with a public status page), **Open permissions** and **Diagnostics**.
- **When a plan's usage limit is reached**: the session stops and a card says when the limit resets. **Continue when it resets** goes on by itself at that time, also after a restart, as long as the desktop app is open; **Choose another model** goes on now. A waiting session has an hourglass in the sidebar and is under **Later** in **Work**. See [Model Providers](providers.md#when-a-plans-usage-limit-is-reached).
- **Comments on an image**: open an image from the session's answer and choose the comment button. Click the image where something should change and say what; add as many pins as you need, then **Ask for these changes**. They're asked for as one edit, saved as a new version (`name-v2.png`), and the versions show in a strip so you can go back to an earlier one.
- **Bookmarks**: the bookmark button under your message (the first one too) marks that turn. The session's **…** menu lists your bookmarks; picking one scrolls to that turn, loading older messages first if needed. Bookmarks are kept in this window.
- **Pull requests the session opened**: when the agent opens a GitHub pull request (with `gh pr create` or a GitHub connector), a chip beside the session title shows its number and status: **Checks failing**, **Changes requested**, **Has merge conflicts**, **Ready to merge**, **Merged** and so on. Click it for the checks, the review, the comment count and what stands between it and merging, with **Open on GitHub** and **Refresh**. **Review changes** opens the [changes and the discussion](pull-request-review.md) in **Work**. **Repair** sends the agent a follow-up to **Fix failing checks**, **Address review comments** or **Update with the base branch**; the agent reads the details on GitHub itself. The status is read with your own `gh` sign-in (install the GitHub CLI and run `gh auth login`), when you open the session and then every minute while it's on screen. Merge requests on gitlab.com get the same chip, read with your `glab` sign-in; see [GitLab merge requests](pull-request-review.md#gitlab-merge-requests).
- **Watch a pull request**: **Watch until it can merge**, in the same details, keeps checking after you leave the session and after a restart, as long as the desktop app is open. When checks fail or are cancelled, a conflict appears, or an owner, member or collaborator of the repository leaves a comment, CoWork asks the session to fix it, once per problem and commit, while the session isn't busy. It doesn't act on comments from anyone else; it tells you about them instead. After five requests in a row without a clean result it stops asking and tells you; **Keep going** starts again. When every check has passed and nothing is in the way, you get a notification and **Merge…** merges exactly the commit you saw, using the repository's own rules. The agent is told not to merge. Everything you're watching, across repositories, is in **Work** under **GitHub**. A scheduled session, or one that runs in an agent you installed or added yourself, only takes messages you send, so there CoWork tells you what's wrong and you use **Repair**. Watching ends when the pull request is merged or closed, when you archive the session, or after two weeks without a change.
- **Session diagnostics**: for a session that failed or hit an error, **Diagnostics** under an error, **Session diagnostics…** in the **…** menu, or **Show session diagnostics** in the command menu opens a report of the app version, model, settings and errors. Your messages and files aren't included, and folder names, emails and anything that looks like a key are masked; error text appears as written and can quote parts of your work, so read it before sharing. **Copy** puts it on the clipboard. To report the problem, write what you were doing and choose **Report an issue**. It copies the report and opens a new GitHub issue with your words, the app version, the system, which agent ran, how far it came, and status and error codes such as `ENOENT`. The error text goes in only when you tick **Include the error text shown above**. The issue is public, and you can still change it before you submit it.

### Approvals

When an action falls outside what the selected access profile allows without asking (for example deleting files, bulk operations or a command-tool call), the task shows an inline approval card in the task feed with:

- What it wants to do
- Why it needs to do it
- **Deny** and **Allow once** buttons, plus **Always allow** when the request has a scope that can be remembered for this workspace. For a picture or PDF pages, the card shows what would be sent to the model provider, and **Always allow** covers all pictures and PDF pages in the workspace

A card waits for your answer for up to 24 hours, and the task stays paused meanwhile; time spent waiting does not count against the task or tool time limits. Unattended runs (schedules, triggers) deny instead of waiting. See [Access Profiles](access-profiles.md).

## Connect Channels and Apps (Optional)

Model routes are covered in [Models & Access](providers.md#setup-in-settings).

### Channel Integrations

#### WhatsApp Bot

1. Open **Settings** > **Channels** > **WhatsApp**
2. Click **Add WhatsApp Channel**
3. A QR code will appear
4. Open WhatsApp on phone → **Settings** > **Linked Devices** > **Link a Device**
5. Scan the QR code
6. Once connected, enable **Self-Chat Mode** if using your personal number
7. Set a **Response Prefix** (e.g., "🤖") to distinguish bot messages

After connection, WhatsApp uses the shared gateway message lifecycle: send normal text to start or follow up on a task, `/new` for a fresh next task, `/new temp` for a scratch temporary session, `/stop` to cancel, and `/commands` for the current remote command catalog. See [Using CoWork from WhatsApp and Other Channels](gateway-user-guide.md) for examples and best practices.

For shared groups or dedicated operational channels, use **Channel Specialization** in the channel settings to default a channel, group, or topic/thread to a workspace, agent role, prompt guidance, tool restrictions, and optional shared-memory policy.

#### Telegram Bot

1. Create bot with [@BotFather](https://t.me/BotFather)
2. Open **Settings** > **Channels** > **Telegram**
3. Enter bot token
4. Optionally set a group routing mode (`all`, `mentionsOnly`, `mentionsOrCommands`, `commandsOnly`)
5. Optionally add allowed Telegram group chat IDs if the bot should only respond in specific groups
6. Enable and test

#### Discord Bot

1. Create app at [Discord Developer Portal](https://discord.com/developers/applications)
2. Open **Settings** > **Channels** > **Discord**
3. Enter bot token and application ID
4. Invite bot to server
5. Optionally add allowed Guild IDs if the bot should ignore other servers
6. Enable and test

#### Slack Bot

1. Create app at [Slack API Apps](https://api.slack.com/apps)
2. Enable Socket Mode and create App-Level Token (xapp-...)
3. Add OAuth scopes: `app_mentions:read`, `chat:write`, `im:history`, `im:read`, `im:write`, `users:read`, `files:write`
4. Subscribe to events: `app_mention`, `message.im`
5. Install to workspace and copy Bot Token (xoxb-...)
6. Open **Settings** > **Channels** > **Slack**
7. Enter Bot Token and App-Level Token
8. Repeat **Add Slack Workspace** if you want more than one Slack installation in the same CoWork profile
9. Enable and test

#### Feishu / Lark

1. Create a bot/app in the Feishu or Lark developer console
2. Copy the App ID, App Secret, verification token, and event encryption key
3. Open **Settings** > **Channels** > **Feishu / Lark**
4. Enter credentials, set the webhook/event callback URL shown by CoWork, then enable and test

#### WeCom

1. Create a WeCom app in the WeCom admin console
2. Copy the Corp ID, Agent ID, Secret, token, and EncodingAESKey
3. Open **Settings** > **Channels** > **WeCom**
4. Enter credentials, configure the callback URL shown by CoWork in WeCom, then enable and test

### App Integrations

Open **Settings** > **Tools & Integrations** > **Connectors** and click any card to configure productivity and storage tools:

- **Notion** — search and manage pages
- **Box** — search and manage files
- **OneDrive** — search and manage files
- **Google Workspace** (Gmail, Calendar, Drive, Docs, Sheets, Slides, Tasks, Chat) — shared OAuth
- **Dropbox** — list, search, and manage files
- **SharePoint** — search sites and manage drive items

After an integration is configured, type `@` in the main message box to pick it from the grouped **Agents**, **Integrations**, and **Files** menu. Google Workspace appears as service-specific options such as Gmail, Google Drive, Google Calendar, Google Docs, Google Sheets, Google Slides, Google Tasks, and Google Chat when native or MCP-backed tools are available. Selecting an integration inserts an icon+name chip and sends soft routing metadata with the prompt. See [Composer Mentions](composer-mentions.md).

Google Workspace uses one shared OAuth connection for built-in tools and the Google Workspace MCP connector. If an existing connection is missing newer scopes for services such as Calendar MCP tools, Tasks, or Slides, reconnect from **Settings > Tools & Integrations > Connectors > Google Workspace** and leave the default scope set enabled.

For slash-searchable app commands and workflow shortcuts, type `/` in the same message box. The `/` picker is separate from `@` mentions and uses the skills/plugin-pack system for workflow aliases. Selecting a skill-backed workflow inserts the command into the composer so you can add more text before sending. Legal practice workflows can also ask for structured matter details in the main task view. See [Message Box Shortcuts](message-box-shortcuts.md) and [Claude-for-Legal Workflows](claude-for-legal.md).

### Enterprise MCP Connectors

Install enterprise connectors from **Settings** > **Tools & Integrations** > **Connectors** (or browse connectors, MCP servers, plugins and skills together in **Settings** > **Tools & Integrations** > **Add tools**):

| Connector            | Type             | Setup                                                                      |
| -------------------- | ---------------- | -------------------------------------------------------------------------- |
| **Salesforce**       | CRM              | OAuth or API key                                                           |
| **Jira**             | Issue Tracking   | API token + domain                                                         |
| **HubSpot**          | CRM              | API key                                                                    |
| **Zendesk**          | Support          | API key + subdomain                                                        |
| **ServiceNow**       | ITSM             | OAuth or credentials                                                       |
| **Linear**           | Product/Issue    | API key                                                                    |
| **Asana**            | Work Management  | Personal access token                                                      |
| **Okta**             | Identity         | API token + domain                                                         |
| **Discord**          | Community        | Bot token + application ID                                                 |
| **Google Workspace** | Productivity     | Shared OAuth in-app flow; reconnect when newer required scopes are missing |
| **Rhino**            | Architecture/CAD | Localhost Rhino bridge + `COWORK_ARCH_PROJECT_ROOT`                        |
| **Blender**          | 3D/Rendering     | Localhost Blender bridge + `COWORK_ARCH_PROJECT_ROOT`                      |
| **ComfyUI**          | Image Generation | Local ComfyUI API + `COWORK_ARCH_PROJECT_ROOT`                             |

Most service connectors provide tools like `search`, `get`, `create`, and `update` for their respective APIs. Local creative connectors provide app-specific tools for Rhino, Blender, and ComfyUI; their file arguments must stay inside `COWORK_ARCH_PROJECT_ROOT` or `COWORK_WORKSPACE_ROOT`. Available connectors include Stripe, Tavily, Grafana, Metabase, Socket, Home Assistant, Rhino, Blender, ComfyUI, and more. See the generated [Connector Inventory](connector-inventory.md) for the full list and [Enterprise Connectors](enterprise-connectors.md) for setup.

## Common Issues

### Issue: "No LLM provider configured"

**Solution**: Open **Settings > AI & Models > Model Access** and configure at least one supported model route.

### Issue: Electron won't start

**Solution**: Clear and reinstall:

```bash
rm -rf node_modules dist
npm run setup
npm run dev
```

### Issue: "Permission denied" for workspace

**Solution**: Choose a folder you have write access to, like:

- `~/Documents/cowork-test`
- `~/Downloads/test`

Don't use system folders like `/System` or `/Applications`.

### Issue: Tasks fail immediately

**Solution**: Check:

1. LLM provider is configured in Settings
2. API key is valid
3. Workspace has proper permissions
4. Network connection for API calls
5. Check console for error messages

### Issue: Ollama connection failed

**Solution**:

1. Make sure Ollama is running: `ollama serve`
2. Check URL is correct (default: `http://localhost:11434`)
3. Make sure you've pulled a model: `ollama pull llama3.2`

## Tips for Best Results

1. **Be Specific**: Clear task descriptions work better
2. **Start Small**: Test with a few files before bulk operations
3. **Review Plans**: Check the execution plan before it runs
4. **Respond Carefully**: Read approval requests and structured input prompts before accepting or submitting
5. **Monitor Progress**: Watch the timeline to understand what's happening, especially when parallel tool groups collapse into summary lanes
6. **Use Local Models**: Ollama and MLX-LM can run inference without a hosted-model charge and can work offline after the required models and dependencies are installed

## Next Steps

### Try Advanced Features

1. **Web Search**: Configure a search provider and ask research questions
2. **Browser Automation**: Have the agent navigate websites and extract data
3. **Remote Access**: Set up WhatsApp, Telegram, Discord, or Slack bot for mobile/remote access
4. **Document Creation**: Create professional Excel, Word, PDF, or PowerPoint files
5. **Goal Mode**: Define success criteria and let the agent auto-retry until verification passes
6. **Custom Skills**: Create reusable workflows with custom prompts in **Settings > Tools & Integrations > Skills**
7. **MCP Servers**: Connect to external tools via MCP in **Settings > Tools & Integrations > MCP Servers**. **View tools** on a server lists its tools with a switch each: turn one off and the agent never sees or calls it. **Refresh tools** asks the server for its list again. **Rules for** the server, at the top of that list, takes your own rules for it, one per line (for example "Never delete tickets"): the agent sees them with each of its tools, and any call that can change something asks you first, showing the rules (in Full access the agent keeps to them without asking).
8. **Lifecycle hooks**: **Settings > Security > Permissions > Lifecycle hooks** lists the commands a workspace defines in `.cowork/policy/hooks.json` (a folder the agent can't write): before or after the agent's tools, after it edits a file, before a session finishes, or once it has. Each runs only after you approve its exact content; a changed hook needs approval again. They run in the OS sandbox without network and only where the workspace allows shell commands, and one that runs before a tool can stop it. In a command, `$1` is the event, `$2` the tool, `$3` the edited file and `$4` the command a `run_command` call would run or the path a file tool works on. `$3` and `$4` come from the agent: always quote them (`"$4"`) and never `eval` them. Hooks see calls made with CoWork's tools; a file changed by a shell command doesn't trigger `after_file_edit`. What a hook prints when it stops a tool is shown to the agent. A `before_finish` hook, such as `npm test`, holds the session until it passes: when it exits non-zero or times out, its output goes to the agent, which works on it and tries again, up to three rounds per message. If it still fails, or can't run, the session finishes as a partial result and the answer names the hook. It runs only when the turn used tools that can change something, and not in temporary sessions, sub-agents (the main session's own finish covers their work), agent team runs, or sessions run by an external agent over ACP. A session that fails, times out or is stopped finishes without it. Hooks stop after 30 seconds unless `timeoutSeconds` (at most 120) says otherwise.
9. **Enterprise Connectors**: Install shipped connectors (Salesforce, Jira, HubSpot, Stripe, Tavily, Grafana, Rhino, Blender, ComfyUI, and more) via **Settings > Tools & Integrations > Connectors**
10. **Cloud Storage/Productivity**: Connect Notion, Box, OneDrive, Google Workspace (Gmail/Calendar/Drive/Docs/Sheets/Slides/Tasks/Chat), Dropbox, or SharePoint — click their cards in Settings > Tools & Integrations > Connectors
11. **Parallel Tasks**: Run multiple tasks concurrently (configure in **Settings > Automations > Task Queue**)
12. **Safety limits**: Set token/cost budgets and blocked commands in **Settings > Security > Safety Limits**

### Learn More

- [Full README](../README.md) - Complete documentation
- [Architecture](architecture.md) - Technical details
- [Features](features.md) - What the app can do

## Getting Help

- Check console output for errors
- Review the task timeline for clues
- Read error messages in the UI
- Stuck on installation, model setup, or your first task? [Ask in #help on Discord](https://discord.gg/sSUxVkycj). If the invite has expired, [join the server](https://discord.gg/UjykKwjhRC) and open [#help](https://discord.com/channels/1561115815695097986/1561115893516468387).
- Report issues at [GitHub Issues](https://github.com/CoWork-OS/CoWork-OS/issues)

If CoWork OS helped you get something done, [star it on GitHub](https://github.com/CoWork-OS/CoWork-OS) so you can find it again.
