<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="screenshots/cowork-os-sl-dark-logo.png">
    <source media="(prefers-color-scheme: light)" srcset="screenshots/cowork-os-sl-color-logo.png">
    <img src="screenshots/cowork-os-sl-color-logo.png" alt="CoWork OS" width="600">
  </picture>
</p>

<h3 align="center">The free, open-source Claude Cowork alternative that runs on your own machine.</h3>

<p align="center"><strong>Rent the model. Own everything else.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/cowork-os"><img src="https://img.shields.io/npm/v/cowork-os.svg" alt="npm"></a>
  <a href="https://github.com/CoWork-OS/CoWork-OS/actions/workflows/ci.yml"><img src="https://github.com/CoWork-OS/CoWork-OS/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT"></a>
  <a href="https://github.com/CoWork-OS/CoWork-OS/discussions"><img src="https://img.shields.io/github/discussions/CoWork-OS/CoWork-OS" alt="Discussions"></a>
  <a href="https://discord.gg/UjykKwjhRC"><img src="https://img.shields.io/discord/1561115815695097986?label=Discord&logo=discord&logoColor=white" alt="Discord"></a>
  <a href="https://x.com/Cowork_os"><img src="https://img.shields.io/badge/X-%40Cowork__os-black?logo=x&logoColor=white" alt="X: @Cowork_os"></a>
  <a href="https://github.com/CoWork-OS/CoWork-OS/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22"><img src="https://img.shields.io/github/issues/CoWork-OS/CoWork-OS/good%20first%20issue" alt="Good first issues"></a>
</p>

<p align="center">
  <strong>English</strong> &middot; <a href="i18n/README.zh-CN.md">简体中文</a>
</p>

CoWork OS is a free, open-source alternative to Claude Cowork: an AI agent desktop app for macOS and Windows that does real work for you on your own computer, with files, documents, the browser, your inbox and scheduled jobs. Claude now runs Pro and Max tasks in Anthropic's cloud; CoWork OS runs them on your machine with the model you choose. Bring your own API key for OpenAI, Anthropic, Gemini, OpenRouter and other providers, or run local models through Ollama, and message it from WhatsApp, Telegram or Slack, which also makes it a desktop alternative to OpenClaw. Every action is visible as it happens, and with the default **Ask for approval** profile the agent works freely inside your workspace but stops and asks before anything that leaves it: sending, network access, credentials, exports, or files outside the workspace. Your workspace, memory, skills and history stay on your machine. Model providers may charge for usage and receive the data needed for the tasks you run. [What you own](docs/what-you-own.md)

<p align="center">
  <img src="resources/branding/images/readme-demo.gif" alt="A task in CoWork OS: the plan fills in, the agent asks before running a command, and the finished spreadsheet opens beside the chat" width="820">
</p>

<p align="center"><sub>MIT licensed · runs on your machine · 29,000+ automated tests · <a href="ZeroLeaks-Report-jn70f56art03m4rj7fp4b5k9p180aqfd.pdf">independent security assessment</a> · <a href="docs/security-guide.md#post-quantum-readiness">post-quantum ready</a> · contributions welcome</sub></p>

<p align="center">If CoWork OS is useful to you, <a href="https://github.com/CoWork-OS/CoWork-OS">a star on GitHub</a> helps other people find it.</p>

## What you can do with it

- **Turn a folder of files into finished work.** "Make a spreadsheet of these invoices with a total per vendor" — the spreadsheet opens beside the chat, editable, and you can ask for changes in place.
- **Hand over a small project.** Write a goal and a short plan for a folder. CoWork works through the steps, carries on after a restart, and shows what needs you and the finished files on one page. [Projects](docs/project-delivery.md)
- **Build a small app for your own records.** "Make a tracker for equipment loans" — you get tables, boards, calendars and reminders in the desktop app, and the records stay in your local profile. [Personal Apps](docs/personal-apps.md)
- **Get through your inbox without losing control.** It triages, summarizes and drafts replies; nothing is sent until you approve it.
- **Research in a browser you can watch.** The agent browses in a visible window you can take over at any time, and hands back a report with its sources.
- **Put a bot on a schedule.** A bot with its own memory posts a morning summary to Telegram, Slack or Discord, and asks you before it acts outside its scope.
- **Make 3D models and game assets.** "Make a low-poly treasure chest for my Godot game" — Meshy builds it, the approval card names the credit cost first, and the model appears in the chat as a 3D view you can spin, animate and download. [3D Models with Meshy](docs/meshy-3d.md)
- **Work on code with every command shown.** Real terminal tabs, diffs and test runs in the timeline, and approvals for anything risky.
- **Say it out loud in the app you are using (macOS).** Press a shortcut, say what you want, and CoWork does it in that app while you watch. It pauses when you touch the mouse or keyboard. Off until you turn it on. [Live session](docs/live-session-guide.md)
- **Keep it all local if you want.** Run on Ollama or LM Studio on your own machine, or sign in with OpenRouter and use free models with no API key to copy.

<table>
  <tr>
    <td width="33%"><img src="resources/branding/images/readme-today.webp" alt="Today: one card per decision that needs you"></td>
    <td width="33%"><img src="resources/branding/images/readme-approval.webp" alt="An approval card in the middle of a task"></td>
    <td width="33%"><img src="resources/branding/images/readme-workbench.webp" alt="A generated spreadsheet open beside the conversation"></td>
  </tr>
  <tr>
    <td align="center"><sub>Today: what needs you, one card each</sub></td>
    <td align="center"><sub>Every risky step waits for your answer</sub></td>
    <td align="center"><sub>Results open beside the chat</sub></td>
  </tr>
</table>

| | |
| --- | --- |
| **See every step, approve the risky ones** | The timeline shows each file read, command and edit as it happens. Access profiles (Ask for approval, Approve for me, Full access, Custom) decide what waits for you, and hard limits hold even if you approve. [Access profiles](docs/access-profiles.md) |
| **Get finished files, not just answers** | Documents, spreadsheets, decks, web pages and PDFs open beside the agent, editable, and you can ask for changes without starting over. CoWork checks the files it saved, fixes concrete problems and shows what it checked. [Everything Workbench](docs/everything-workbench.md) · [File checks](docs/artifact-review.md) |
| **An inbox that drafts, you send** | Local-first triage, search across your mail, and reply drafts; sending always waits for you. [Inbox Agent](docs/inbox-agent.md) |
| **A browser you can watch and take over** | Real tabs that stay loaded, downloads and history, and logins filled only on the exact site after you confirm. [Browser Workbench](docs/browser-workbench.md) |
| **Bots that work while you don't** | Bots with their own memory, model and schedule, reachable on Telegram, Slack, Discord, WhatsApp and more. [Bots](docs/bots-and-conversations.md) · [Channels](docs/channels.md) |
| **Memory you can open and edit** | What CoWork knows about you is plain markdown in a local git folder: read it, change it, sync it or delete it. Link notes you keep in Obsidian, Git or Notion, and let other agents on your computer search a limited part of it; both are read-only. [Memory](docs/features.md#persistent-memory-system) · [Linked memory](docs/memory-engine.md#7b-linked-memory-notes-kept-elsewhere) |
| **Changes to business systems you can check** | Updates to Salesforce, Jira, HubSpot, ServiceNow and Zendesk are previewed before you approve them and read back afterwards. One switch pauses external writes for every agent in a workspace. [Enterprise Connectors](docs/enterprise-connectors.md) |
| **Works in your Mac apps in the background** | The agent can read and operate an installed app's window without taking your pointer or clipboard, and pauses while you use that app. [Background app control](docs/local-background-app-control.md) |
| **Any model you choose, switch any time** | OpenRouter sign-in with free models, ChatGPT sign-in, local Ollama or LM Studio, or API keys for Claude, OpenAI, Gemini, Groq and more, per conversation. [Models & Access](docs/providers.md) |
| **Post-quantum ready security** | Connections to Claude, OpenAI, Gemini, OpenRouter and Groq already use hybrid post-quantum key exchange, which protects traffic recorded today from being decrypted later by a quantum computer. Saved secrets are encrypted with AES-256, SSH tunnels refuse hosts you have not trusted, and the update check is built for a classical plus a post-quantum signature (not switched on yet). [What is covered today](docs/security-guide.md#post-quantum-readiness) |

## Why CoWork OS?

| If you use… | You might choose CoWork OS when you want… |
| --- | --- |
| A terminal agent (Hermes Agent, OpenClaw, Claude Code) | The same kind of agent in a desktop app, with approvals you can see, files that open beside the chat, and memory you can read. CoWork can import a Hermes or OpenClaw setup. |
| A hosted desktop assistant (ChatGPT, Claude Cowork) | An open-source app where you pick the model, run local models, and keep your workspace, memory and history on your machine. |
| A coding agent (Cursor, Codex) | One workspace for code and everything around it: documents, inbox, browser, bots and schedules. |

These are fit notes, not rankings; see [Compare CoWork OS](docs/comparisons/index.md) for each product's strengths and the evidence behind each page.


## Install

**macOS** (Apple Silicon, macOS 13 or later). No Gatekeeper dialog:

```bash
curl -fsSL https://coworkosapp.com/install.sh | bash
```

**Windows** (64-bit), in PowerShell. No SmartScreen prompt:

```powershell
irm https://coworkosapp.com/install.ps1 | iex
```

**Linux** (64-bit): download the `.deb` (Ubuntu, Debian) or the `.rpm` (Fedora) from [GitHub Releases](https://github.com/CoWork-OS/CoWork-OS/releases/latest), from the first release after 0.5.66, and install it from its folder. Computer use and a few other features need macOS or Windows: [what works on Linux](docs/linux-installation.md#what-works-on-linux).

```bash
sudo apt install ./cowork-os_*_amd64.deb     # Ubuntu, Debian
sudo dnf install ./cowork-os-*.x86_64.rpm    # Fedora
```

**Any platform with Node.js 24**, including Intel Macs. Installs the desktop app and the `cowork` CLI:

```bash
npm install -g cowork-os
```

Re-run the same command to update.

Linux servers: use the [packaged headless server](docs/vps-linux.md). For containers and CI jobs on Linux x64 without Node.js, use the [standalone `cowork` command line](docs/cli.md#first-run) (from 0.5.65).

<details>
<summary>Trouble installing? Use the DMG or EXE instead</summary>

Download the installer from [GitHub Releases](https://github.com/CoWork-OS/CoWork-OS/releases/latest). Releases are not notarized by Apple or code signed for Windows, so a browser download needs one extra step the first time:

- **macOS DMG:** drag CoWork OS into Applications and open it. When macOS says it was not opened, click **Done**, then go to **System Settings > Privacy & Security** and click **Open Anyway**. Step-by-step screenshots: [macOS Installation](docs/macos-installation.md).
- **Windows EXE:** when SmartScreen says **Windows protected your PC**, click **More info > Run anyway**. Checksums and antivirus notes: [Windows Installation](docs/windows-installation.md).
- **macOS 12 Monterey:** `0.5.51` is the last compatible release: `npm install -g cowork-os@0.5.51`.

</details>

## Getting started

1. **Open CoWork OS.** On macOS the first start may ask for the `cowork-os Safe Storage` keychain item; click **Always Allow**.
2. **Pick a model.** Choose **Continue with OpenRouter** for free models with no API key to copy (from 0.5.61), sign in with ChatGPT, use a detected local Ollama model, or paste an API key. Free options are marked, and you can switch models any time.
3. **Describe a task**, for example "make a spreadsheet of my last ten invoices from ~/Downloads", or pick one from the use-case gallery.
4. **Watch and approve.** The timeline shows each step. Work inside the workspace runs on its own; anything that sends, reaches the network, uses credentials or leaves the workspace waits for your answer.

From the terminal: `cowork` opens the terminal UI and `cowork run "who are you?"` runs a one-shot task against the same local profile. [Getting Started](docs/getting-started.md) · [CoWork CLI](docs/cli.md)

From a browser: turn on **Settings > Remote Access > Web Access > Full app in the browser** (a preview, without everything the desktop app has). [Remote Access](docs/remote-access.md)

## Migrating from Hermes or OpenClaw

Bring your Hermes Agent or OpenClaw setup with you (from 0.5.61). CoWork reads `~/.hermes` or `~/.openclaw` without changing it and shows what it would import before anything is written: persona, memory, your own skills, model choice, chat bots and their allowlists, and scheduled jobs. API keys and bot tokens come over only if you ask, and go to the operating system's encrypted storage.

```bash
cowork import --from hermes --dry-run
cowork import --from hermes
```

Use `--from openclaw` for OpenClaw, `--from claude-code` or `--from cursor` for your coding tools' instructions, skills, MCP servers and allowed commands, or **Settings > Storage & Data > Import** in the app; first-run setup offers it when it finds any of them. You can also keep running your existing Hermes and hand tasks to it from CoWork over ACP. Guides: [Migrating from Hermes](docs/migrating-from-hermes.md) · [Migrating from OpenClaw](docs/migrating-from-openclaw.md) · [Importing from Claude Code and Cursor](docs/migrating-from-claude-code-and-cursor.md)

## Documentation

| | |
| --- | --- |
| [Getting Started](docs/getting-started.md) | Install, first model, first task |
| [Feature Tour](docs/feature-tour.md) | Why CoWork OS, how a task runs, and the full feature inventory |
| [Features](docs/features.md) | Categorized feature reference |
| [Models & Access](docs/providers.md) | Provider routes, sign-ins, local models, fallbacks |
| [Migrating from Hermes](docs/migrating-from-hermes.md) · [OpenClaw](docs/migrating-from-openclaw.md) · [Claude Code and Cursor](docs/migrating-from-claude-code-and-cursor.md) | Import persona, memory, skills, MCP servers, bots and schedules |
| [Access Profiles](docs/access-profiles.md) | Approvals, sandbox, network and filesystem policy |
| [Claude Code Runtime](docs/claude-code-runtime.md) | Run a session in the Claude Code you installed, and what CoWork reads, asks and refuses |
| [Other Agents](docs/connected-agents.md) | Run a session in GitHub Copilot, Cursor, Grok Build, Kiro, Pi, OpenCode, Hermes Agent, Factory Droid or an agent from a public registry, with its own sign-in |
| [Security Guide](docs/security-guide.md) | Threat model, guardrails, sandboxing, credential storage, post-quantum status |
| [Self-Hosting](docs/self-hosting.md) | Linux server, Docker and remote access |
| [Development](docs/development.md) | Build from source and run the tests |
| [All docs](docs/index.md) · [Changelog](CHANGELOG.md) · [Release Notes 0.5.66](docs/release-notes-0.5.66.md) | |

## Community

- **Chat:** [Discord](https://discord.gg/UjykKwjhRC): #help for questions, #show-and-tell for what you built, #contributors for working on CoWork OS
- **News and updates:** [@Cowork_os on X](https://x.com/Cowork_os)
- **Questions and ideas:** [GitHub Discussions](https://github.com/CoWork-OS/CoWork-OS/discussions)
- **Bugs and requests:** [Issues](https://github.com/CoWork-OS/CoWork-OS/issues). We reply within a day.
- **Contribute:** start with a [good first issue](https://github.com/CoWork-OS/CoWork-OS/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) and read [CONTRIBUTING.md](CONTRIBUTING.md).
- **Speak another language?** The app's screens can be translated one at a time: see [Interface text and languages](docs/development.md#interface-text-and-languages).
- **Security reports:** [SECURITY.md](SECURITY.md)

<!-- COWORK_PUBLIC_ADOPTION_STATS_START -->
### Public Adoption Signals

| Signal | Current | All time |
|---|---:|---:|
| GitHub stars | 593 | n/a |
| GitHub forks | 135 | n/a |
| Installer/server downloads | 12,845 | 12,845 |
| Download delta | +73 | n/a |
| npm downloads | 1,163 (last week) | 14,159 |
| GitHub views, last 14-ish days | 2,016 total / 1,063 unique | n/a |
| GitHub clones, last 14-ish days | 24,366 total / 2,645 unique | n/a |

Generated 2026-12-30T10:40:41.167Z. These are public GitHub/npm adoption signals, not active-user or in-app telemetry numbers. All-time values are shown only where the source API provides lifetime coverage. [Full report](docs/public-adoption-stats.md).
<!-- COWORK_PUBLIC_ADOPTION_STATS_END -->

## License

MIT License. See [LICENSE](LICENSE).

---

<sub>"Cowork" is an Anthropic product name. CoWork OS is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Anthropic. If requested by the rights holder, we will update naming/branding.</sub>
osai-verify: b359fb38a6b6ca5e28d0
