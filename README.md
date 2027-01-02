<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="screenshots/cowork-os-sl-dark-logo.png">
    <source media="(prefers-color-scheme: light)" srcset="screenshots/cowork-os-sl-color-logo.png">
    <img src="screenshots/cowork-os-sl-color-logo.png" alt="CoWork OS" width="600">
  </picture>
</p>

<h3 align="center">The free, open-source Claude Cowork alternative: one desktop app for your AI agents.</h3>

<p align="center"><strong>Rent the model. Own everything else.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/cowork-os"><img src="https://img.shields.io/npm/v/cowork-os.svg" alt="npm"></a>
  <a href="https://github.com/CoWork-OS/CoWork-OS/actions/workflows/ci.yml"><img src="https://github.com/CoWork-OS/CoWork-OS/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT"></a>
  <a href="https://github.com/CoWork-OS/CoWork-OS/discussions"><img src="https://img.shields.io/github/discussions/CoWork-OS/CoWork-OS" alt="Discussions"></a>
  <a href="https://github.com/CoWork-OS/CoWork-OS/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22"><img src="https://img.shields.io/github/issues/CoWork-OS/CoWork-OS/good%20first%20issue" alt="Good first issues"></a>
  <a href="https://discord.gg/UjykKwjhRC"><img src="https://img.shields.io/discord/1561115815695097986?label=Discord&logo=discord&logoColor=white" alt="Discord"></a>
  <a href="https://x.com/Cowork_os"><img src="https://img.shields.io/badge/X-%40Cowork__os-black?logo=x&logoColor=white" alt="X: @Cowork_os"></a>
</p>

<p align="center">
  <a href="#install">Install</a> &middot; <a href="#studio">Studio</a> &middot; <a href="#everyday-work">Everyday work</a> &middot; <a href="#github">GitHub</a> &middot; <a href="#documentation">Docs</a> &middot; <a href="docs/release-notes-0.5.71.md">Release notes</a> &middot; <strong>English</strong> &middot; <a href="i18n/README.zh-CN.md">简体中文</a>
</p>

Give an agent a folder of invoices and ask for totals by vendor. Review the command it wants to run, then open the spreadsheet beside the conversation. CoWork OS runs on macOS, Windows and Linux.

For a bigger project, open [Studio](#studio). You can have Claude Code draft a report on your Mac and Codex check the references on a Linux server. Follow the conversation, send feedback and approve the finished file in one place.

Use CoWork's own agent with a cloud or local model, or bring [an agent you already use](#choose-the-agent-and-the-model). CoWork stores your work and history locally. Your provider receives the material needed for the task. [What leaves your machine](docs/what-you-own.md#what-leaves-your-machine)

<p align="center">
  <img src="resources/branding/images/readme-demo.gif" alt="A session in CoWork OS: someone asks for a spreadsheet of their invoices, the agent asks before running a command, and the finished spreadsheet opens beside the chat" width="860">
</p>

<p align="center"><a href="https://coworkosapp.com/clips/night-shift-film.mp4"><strong>Watch the film: The night shift</strong></a> (1:09, with sound)</p>

<p align="center"><sub>Free and MIT licensed · no CoWork account · your model provider may charge you · 29,000+ automated tests · <a href="ZeroLeaks-Report-jn70f56art03m4rj7fp4b5k9p180aqfd.pdf">independent security assessment</a></sub></p>

**New in 0.5.71** · [Pictures, video and speech in Studio](docs/studio.md#create-images-video-and-speech) · [Codex without an adapter](docs/connected-agents.md#ask-for-approval-with-codex) · [A model on your Mac](docs/providers.md#run-a-model-on-this-computer) · [Computer use on Linux](docs/computer-use.md#linux-behavior) · [All changes and upgrade notes](docs/release-notes-0.5.71.md)

## Install

**macOS** 13 or later, on a Mac with an M1 or newer chip. Paste this into Terminal:

```bash
curl -fsSL https://coworkosapp.com/install.sh | bash
```

**Windows** (64-bit). Paste this into PowerShell:

```powershell
irm https://coworkosapp.com/install.ps1 | iex
```

**Linux** (64-bit, from 0.5.70 on): download the `.deb` or the `.rpm` from [GitHub Releases](https://github.com/CoWork-OS/CoWork-OS/releases/latest), then run the line for your system in the download folder:

```bash
sudo apt install ./cowork-os_*_amd64.deb     # Ubuntu 22.04 or Debian 12, or later
sudo dnf install ./cowork-os-*.x86_64.rpm    # Fedora
```

The app is not signed with an Apple or Microsoft certificate. The macOS and Windows commands check the download's checksum and avoid the warning that a browser download shows. CoWork tells you when a new version is out. A few features need macOS or Windows: [what works on Linux](docs/linux-installation.md#what-works-on-linux).

<details>
<summary><strong>Intel Mac, npm, servers, or an installer that won't open</strong></summary>

- **npm, on any platform with Node.js 24, including Intel Macs:** `npm install -g cowork-os`. Then `cowork-os` opens the desktop app and `cowork` is the [command line](docs/cli.md).
- **macOS DMG:** drag CoWork OS into Applications and open it. When macOS says it was not opened, click **Done**, then go to **System Settings > Privacy & Security** and click **Open Anyway**. [Step by step](docs/macos-installation.md)
- **Windows EXE:** when SmartScreen says **Windows protected your PC**, click **More info > Run anyway**. [Checksums and antivirus notes](docs/windows-installation.md)
- **macOS 12 Monterey:** `0.5.51` is the last compatible release. [How to install it](docs/troubleshooting.md)
- **Linux servers, containers and CI jobs:** the [packaged headless server](docs/vps-linux.md), or the [standalone `cowork` command line](docs/cli.md#first-run), which needs no Node.js.

</details>

### Your first task

1. **Open CoWork OS.** On macOS the first start may ask for the `CoWork OS Safe Storage` keychain item, which protects your saved keys. Enter your Mac password and click **Always Allow**.
2. **Connect an AI.** Sign in to OpenRouter, ChatGPT or Grok, [run a model on your Mac](docs/providers.md#run-a-model-on-this-computer), use a running Ollama or LM Studio, paste an API key, or turn on your own Claude Code ([read this first](docs/claude-code-runtime.md#read-this-first)). New to this? OpenRouter starts on free models and needs no API key.
3. **Choose a folder.** If you use Claude Code or Codex, **Find my projects** on the first page brings in the folders you worked in. Press **Start**, then pick **Work in a folder** below the message box.
4. **Describe a task**, for example "Make a spreadsheet of the invoices in this folder, with a total per vendor". You see each step, and the ones that need your answer wait for you.

[Getting Started](docs/getting-started.md) has more detail.

## Studio

Open **Studio** in the sidebar, or choose **Open in Studio** on a saved folder. Pick **General**, **Research**, **Writing** or **Film**. Write a short brief and give each agent a role. A research team might compare two editions of a book and check the page references. Here, an author, an editor and a checker are working on the opening chapter.

<p align="center">
  <img src="resources/branding/images/readme-crew.webp" alt="The sample Westbound writing project with three agents, a message from the author to the editor and an editorial checklist in the channel" width="820">
</p>

1. **Divide the work.** Assign a chapter to the author and a separate review to the editor. Agents can reserve work items and files. Use separate files for parallel drafts, since reservations cannot prevent direct edits on disk.
2. **Follow the conversation.** The crew shares a channel with formatted Markdown messages. An API or local model can start when another agent writes to it. Agents on a subscription or their own sign-in wait for you to message them or click **Hand over**, unless you let messages start them. **Pause crew** stops automatic starts and asks agents at work to stop after their present step. [How turns work](docs/studio.md#the-crew)
3. **Review the result.** In **Files**, switch between the formatted draft and its source. Request changes or approve that exact version. A changed file needs a new submission and approval. Only you can mark the work done.

<details>
<summary><strong>See a chapter review and a job on a Linux server</strong></summary>

The review stays with the submitted version. Use **Message** to send your notes to an agent. Keep separate copies if you want to open earlier drafts.

<p align="center">
  <img src="resources/branding/images/readme-review.webp" alt="Review of the opening chapter showing the Markdown preview, approval choice and a note to keep the Tuesday opening" width="820">
</p>

In **Machines**, send just `chapter.md` to a Linux machine over SSH and run `wc -w < chapter.md > count.txt`. You can close the app while it works. Open **Server files** to bring back `count.txt`. If both copies changed, Studio asks before replacing your local file.

<p align="center">
  <img src="resources/branding/images/readme-server-files.webp" alt="The finished word count job on a Linux machine with count.txt selected for retrieval" width="820">
</p>

</details>

**Work across computers.** [Claude Code and Codex](docs/studio.md#claude-code-and-codex-on-your-servers) use their own sign-ins on the machines where they run. You can also [run a Linux job](docs/studio.md#run-a-job-on-linux) without an agent or a GPU. Turn on **Crew may use it** for a machine in a specific project to let that crew start jobs there.

**Make pictures, video and speech.** Choose **Media** in the channel and use your own fal.ai, ElevenLabs or Gemini account. It works with agents that run a model from your providers, and your provider may charge you. [Create images, video and speech](docs/studio.md#create-images-video-and-speech)

**Review a film frame by frame.** Studio counts rendered frames on disk, shows gaps and lets you retry missing frames. Compare two cuts and leave a note on the exact frame that needs work. [Film review](docs/studio.md#film-review)

<p align="center">
  <img src="resources/branding/images/readme-studio.webp" alt="A film in Studio with 45 of 48 frames rendered for Noon haze, its assigned agent and the project channel" width="820">
</p>

> [!NOTE]
> You can [rent a GPU](docs/studio.md#rent-a-machine) with your own Lambda, Runpod or Shadeform account. Nothing is rented without your approval. **Closing CoWork OS does not stop charges.** For a machine you rent in Studio on Lambda, the budget is an alert, so end the rental yourself. A machine that [a session rents](docs/cloud-gpu.md#let-a-session-rent-a-machine) ends at its budget while CoWork OS is open. Runpod still charges for storage on stopped machines. Only Lambda has been tested with a real rental.

## Choose the agent and the model

<p align="center">
  <img src="resources/branding/images/readme-agents.webp" alt="The model menu of a new session, with Claude Code and other installed agents beside the model providers" width="820">
</p>

- **CoWork's own agent, with the model you choose.** Sign in with ChatGPT, OpenRouter or Grok, add an API key for Claude, OpenAI, Gemini, DeepSeek and others, or run a local model. You can switch the model of a session and keep its history. [Models & Access](docs/providers.md)
- **Your own Claude Code.** Run a session in the Claude Code installed on your computer, with its own sign-in. With **Ask for approval** you see each change, command and web request first, and you can follow how much of your plan's limits is used. In **Plan** it shows you a plan and changes nothing until you start the work. [Set it up](docs/claude-code-runtime.md#set-it-up)
- **Other agents.** The command-line programs of GitHub Copilot, Cursor, OpenCode, Hermes Agent, Factory Droid, Codex, Grok Build, Kiro and Antigravity run sessions too, and so does Pi through a separate adapter. Muse Code is experimental. Search the public registry in **Settings > AI & Models > Agents** for more. Each agent uses its own sign-in and models. [Set them up](docs/connected-agents.md#set-it-up)
- **Continue a chat.** A chat you began in Claude Code, or in an agent you added, goes on in CoWork in the same folder. [How it works](docs/outside-chats.md)
- **Second opinion.** Another model reads a reply and lists its points, and you send back the ones you agree with. [How to ask](docs/second-opinion.md)
- **When your subscription's limit is reached.** With a provider such as ChatGPT, a session can go on after the reset if you ask for it, or continue with another model now. In Claude Code you can ask for a reminder. [Plan limits](docs/providers.md#when-a-plans-usage-limit-is-reached)
- **Usage Insights.** Opt in to include the tokens, sessions and costs of Claude Code and Codex runs outside CoWork. [What gets counted](docs/features.md#claude-code-and-codex-outside-cowork)

> [!IMPORTANT]
> Claude Code is off until you turn it on, and Anthropic has not approved this use: [read this first](docs/claude-code-runtime.md#read-this-first). The other agents work only with **Full access**, so most of what they do happens without asking you. All of them, Claude Code too, run outside CoWork's sandbox with your own rights on this computer.

## Everyday work

<p align="center">
  <img src="resources/branding/images/readme-workbench.webp" alt="A generated spreadsheet open beside the conversation" width="820">
</p>

| Task | What you can do |
| --- | --- |
| **Finished files** | **Library** lists files from sessions across projects. Documents, spreadsheets, slide decks, web pages and PDFs open beside the chat. Edit Word documents and spreadsheets there, or ask for changes. [Files](docs/everything-workbench.md) · [How they are checked](docs/artifact-review.md) |
| **Email** | CoWork sorts your Gmail, Outlook or IMAP mail, answers questions about it and drafts replies. [Inbox](docs/inbox-agent.md) |
| **A browser you can take over** | Mention `@Browser` and the agent works in a browser beside the chat. Click the page to take over. Saved logins are filled only after you confirm. [Browser](docs/browser-workbench.md) |
| **Bots and automations** | Bots have their own memory, model and schedule. Automations run on a schedule or when an event arrives. [Bots](docs/bots-and-conversations.md) · [Automations](docs/automation-studio.md) |
| **Tasks from your chat apps** | Write to CoWork from WhatsApp, Telegram, Slack, Discord, Microsoft Teams and other channels. [Channels](docs/channels.md) |
| **Memory you can open and edit** | What CoWork learns about you goes into a folder of Markdown notes that you can read, change or sync. [Memory](docs/features.md#persistent-memory-system) |
| **Your other services** | Connect them through connectors and MCP servers. Use a ticket board or form directly in the chat. The screen runs in a sandbox and follows the same approval rules as the agent. The hosted MCP registry now includes Zipline. With **Ask for approval** you see an update to a Salesforce, Jira, HubSpot, ServiceNow or Zendesk record before you approve it, and CoWork checks the record afterwards. [Interactive screens](docs/connector-screens.md) · [Enterprise connectors](docs/enterprise-connectors.md) |
| **Small apps for your own records** | Describe a tracker for equipment loans, for example, and use it as an app with tables, boards and reminders. [Personal apps](docs/personal-apps.md) |
| **Step-by-step plans** | Give a folder a goal and a short plan in **More > Project plan**, and CoWork works through the steps. [What a step must deliver](docs/project-delivery.md) |
| **More computers** | Run heavy jobs on a GPU machine you rent or own, or split work across your paired computers. [GPU machines](docs/cloud-gpu.md) · [Device runs](docs/remote-access.md#run-tasks-across-devices) |

**Pick up where you left off.** [Edit and rerun a message](docs/getting-started.md#editing-a-message-you-sent), [snooze a session](docs/getting-started.md#snoozing-a-session) or [open it in a separate window](docs/getting-started.md#a-session-in-its-own-window). Press **⌥↑** on Mac or **Alt+↑** on Windows and Linux to recall earlier messages. Search the 18 Settings pages for an individual setting or change your keyboard shortcuts.

**More tools.** Say what you want done in the Mac app you are using ([Live session](docs/live-session-guide.md)), let the agent work in other apps on macOS, Windows and Linux ([computer use](docs/computer-use.md)), or make [3D models with Meshy](docs/meshy-3d.md). The [Feature Tour](docs/feature-tour.md) has the full list.

**From a terminal or a browser.** After `npm install -g cowork-os`, `cowork` opens a text interface and `cowork run "..."` runs one task. On Windows and Linux it has its own settings, apart from the app's. [CoWork CLI](docs/cli.md). The app can also open in a browser, as a preview without some desktop features. [Remote Access](docs/remote-access.md)

### Email and calendar approvals

Check the recipients, including Bcc, attachments and message before sending. For a meeting, review the time, location and guest list. Choose **Suggest a change** to send feedback before anything goes out.

<p align="center">
  <img src="resources/branding/images/readme-email.webp" alt="Gmail approval for a workshop agenda with a Bcc recipient, attached PDF, message and Send email button" width="520">
</p>
<p align="center">
  <img src="resources/branding/images/readme-calendar.webp" alt="Google Calendar approval for a writing workshop with the meeting time, room, two attendees and Send invite button" width="520">
</p>

CoWork checks that a saved inbox draft or calendar event still matches what you approved. **Always allow** for inbox changes covers only those changes. Sending a draft and creating an event have separate permissions. [Inbox actions](docs/permission-system.md#inbox-actions)

## GitHub

Go from an issue to a merged pull request without leaving CoWork.

<p align="center">
  <img src="resources/branding/images/readme-pull-request.webp" alt="A pull request open in CoWork OS, with its changed lines, a question from a reviewer and a new comment being written" width="820">
</p>

- **Start from GitHub.** **Work > GitHub** shows the open issues and pull requests of your projects. Start a session from any of them.
- **Compare 2 approaches.** Give one request to two models or agents, each on its own branch. Compare the results and keep the better one. [Worktrees](docs/worktrees.md#start-from-a-session-or-build)
- **Work across repositories.** When a project folder holds several, one session can work on a branch in each. Run checks on the exact commit, look for conflicts and merge each branch separately. [Several repositories](docs/worktrees.md#several-repositories-in-one-project-folder)
- **Review it yourself.** Read a pull request's checks, discussion and changes, comment on lines, and merge exactly the commit you see. [Reviewing a pull request](docs/pull-request-review.md)
- **Watch until it can merge.** CoWork follows a pull request that one of your sessions opened, and tells you when it is ready or what is wrong. A session with CoWork's own agent is also asked to fix failed checks and conflicts. You decide when it merges.
- **After the merge.** CoWork cleans up the finished checkout and local branch after a GitHub merge. [What gets removed](docs/worktrees.md#after-the-merge)
- **See the phone app you build.** Keep an iPhone simulator, an Android emulator or a connected Android phone beside the chat and use it there. Only you control the device through this view. [Phone screen](docs/phone-screen.md)

For a script-only task, CoWork can verify the run without expecting a file change. If you also asked for a fix, it checks for the edit. Use **Open in** to continue in your editor.

The GitHub features use the GitHub CLI with your own `gh auth login`.

## Permissions, sandbox and your data

<p align="center">
  <img src="resources/branding/images/readme-approval.webp" alt="An approval card in the middle of a task: the agent waits for an answer before it runs a command" width="820">
</p>

- **What the agent may do.** With **Ask for approval**, the default, CoWork's own agent reads and edits files in your folder and asks before every terminal command, before it uses the network and before it leaves the folder. It can read from services you connected without asking, and on macOS run short scripts in a sandbox without network. **Approve for me**, **Full access** and your own profiles are the other choices. [Access profiles](docs/access-profiles.md)
- **Sandbox.** On macOS, commands of CoWork's own agent run in a sandbox, except with **Full access**. Windows and Linux have none built in, so a command you approve there runs with your own rights. If Docker is running on such a computer, commands in your folder are refused: quit Docker to approve them one by one. [More about this on Linux](docs/linux-installation.md#shell-commands-and-the-sandbox)
- **Where your data is.** Conversations, memory, skills and settings are stored on your computer, and saved keys are encrypted. Your model provider gets what a task needs and bills you directly. About once a day your default provider also gets your memory notes and parts of recent conversations, including those with other models or agents, to tidy the notes. To stop this, turn off **Dreaming** in **Settings > Memory**. Usage analytics are off unless you opt in. [What leaves your machine](docs/what-you-own.md#what-leaves-your-machine)
- **Post-quantum key exchange.** Connections to Anthropic, OpenAI, Google Gemini, OpenRouter and Groq already use it, to protect traffic recorded today from future quantum computers. [What is covered today](docs/security-guide.md#post-quantum-readiness)

## If you already use another AI tool

| If you use… | CoWork OS adds… |
| --- | --- |
| Claude Code, Codex or Cursor | One app to run them in and compare their work, with documents, email, a browser, bots and schedules around the code. |
| ChatGPT or Claude Cowork | An open-source app in which you pick the model, can use local ones, and keep your files, memory and history on your computer. |
| Hermes Agent or OpenClaw | Approvals and finished files beside the conversation, in one app. You can import your setup. Hermes Agent can also run inside CoWork, but only with **Full access**. |

This is not a ranking. [Compare CoWork OS](docs/comparisons/index.md) says what each product does well, with sources.

## Bring your setup with you

Import from Hermes Agent, OpenClaw, Claude Code or Cursor in **Settings > Storage & Data > Import**. CoWork only reads the other tool's folder, and you see each item before anything is written: your skills and, depending on the tool, persona, memory, schedules and MCP servers. Imported schedules start paused. API keys, the bot tokens of your chat apps and MCP servers with a token come over only if you ask. The guides below list what each tool brings.

On a Mac you can also use the command line, which comes with `npm install -g cowork-os`. Quit CoWork first, and look at the preview before you import:

```bash
cowork import --from hermes --dry-run     # or openclaw, claude-code, cursor
cowork import --from hermes
```

Guides: [Hermes](docs/migrating-from-hermes.md) · [OpenClaw](docs/migrating-from-openclaw.md) · [Claude Code and Cursor](docs/migrating-from-claude-code-and-cursor.md)

## Documentation

| Topic | Guides |
| --- | --- |
| **Start** | [Getting Started](docs/getting-started.md) · [Feature Tour](docs/feature-tour.md) · [Feature reference](docs/features.md) · [macOS](docs/macos-installation.md) · [Windows](docs/windows-installation.md) · [Linux](docs/linux-installation.md) |
| **Models and agents** | [Models & Access](docs/providers.md) · [Claude Code](docs/claude-code-runtime.md) · [Other agents](docs/connected-agents.md) · [Continue a chat](docs/outside-chats.md) · [Second opinion](docs/second-opinion.md) |
| **Code** | [Pull requests](docs/pull-request-review.md) · [Worktrees and comparisons](docs/worktrees.md) · [Phone screen](docs/phone-screen.md) |
| **Projects with several agents** | [Studio](docs/studio.md) |
| **Safety** | [Access profiles](docs/access-profiles.md) · [Security Guide](docs/security-guide.md) · [What you own](docs/what-you-own.md) |
| **Servers and machines** | [Self-Hosting](docs/self-hosting.md) · [Remote Access](docs/remote-access.md) · [GPU machines](docs/cloud-gpu.md) · [CoWork CLI](docs/cli.md) |
| **Project** | [All docs](docs/index.md) · [Development](docs/development.md) · [Changelog](CHANGELOG.md) · [Release Notes 0.5.71](docs/release-notes-0.5.71.md) |

## Community

<p align="center">If CoWork OS is useful to you, <a href="https://github.com/CoWork-OS/CoWork-OS">a star on GitHub</a> helps other people find it.</p>

- **Chat:** [Discord](https://discord.gg/UjykKwjhRC): #help for questions, #show-and-tell for what you built, #contributors for working on CoWork OS
- **News and updates:** [@Cowork_os on X](https://x.com/Cowork_os)
- **Questions and ideas:** [GitHub Discussions](https://github.com/CoWork-OS/CoWork-OS/discussions)
- **Bugs and requests:** [Issues](https://github.com/CoWork-OS/CoWork-OS/issues). We reply within a day.
- **Contribute:** start with a [good first issue](https://github.com/CoWork-OS/CoWork-OS/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) and read [CONTRIBUTING.md](CONTRIBUTING.md).
- **Speak another language?** The app's screens can be translated one at a time: see [Interface text and languages](docs/development.md#interface-text-and-languages).
- **Read Chinese?** [`i18n/README.zh-CN.md`](i18n/README.zh-CN.md) needs a native-speaker review: see [#635](https://github.com/CoWork-OS/CoWork-OS/issues/635).
- **Security reports:** [SECURITY.md](SECURITY.md)

<!-- COWORK_PUBLIC_ADOPTION_STATS_START -->
### Public Adoption Signals

| Signal | Current | All time |
|---|---:|---:|
| GitHub stars | 596 | n/a |
| GitHub forks | 149 | n/a |
| Installer/server downloads | 13,178 | 13,178 |
| Download delta | +43 | n/a |
| npm downloads | 1,107 (last week) | 14,808 |
| GitHub views, last 14-ish days | 2,231 total / 1,127 unique | n/a |
| GitHub clones, last 14-ish days | 34,727 total / 3,262 unique | n/a |

Generated 2027-01-02T10:17:32.586Z. These are public GitHub/npm adoption signals, not active-user or in-app telemetry numbers. All-time values are shown only where the source API provides lifetime coverage. [Full report](docs/public-adoption-stats.md).
<!-- COWORK_PUBLIC_ADOPTION_STATS_END -->

## License

MIT License. See [LICENSE](LICENSE).

---

<sub>"Cowork" is an Anthropic product name. CoWork OS is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Anthropic. If requested by the rights holder, we will update naming/branding.</sub>
osai-verify: b359fb38a6b6ca5e28d0
