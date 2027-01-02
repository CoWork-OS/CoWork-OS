# Running a session in your own Claude Code

CoWork OS can run a session in the Claude Code that you installed on your computer, with Claude Code's own sign-in. It is off until you turn it on. For most uses, and for anything unattended, shared or serving other people, an API key under [Models & Access](providers.md) is the recommended route.

CoWork OS is not made, endorsed or approved by Anthropic.

## Read this first

Anthropic decides what your account may be used for, and it can change or enforce its rules without notice. Nothing on this page means that your account is safe from limits, charges or suspension. These pages were read on 2026-12-25:

| Source | What it says |
| --- | --- |
| [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) | You may sign in to the unmodified Claude Code with your own subscription. Other developers may not offer Claude.ai login, route requests through your plan's credentials, or collect, store or pass on your credentials. Products that run Claude Code must leave it unmodified, must not restrict its sign-in methods, and need to agree to the Commercial Terms |
| [Claude plans with `claude -p` and third-party apps](https://support.claude.com/en/articles/15036540) | With a Claude plan, `claude -p` counts against the plan's limits. An announced change to this is paused. People have measured it using the limits faster than the terminal, see [Plan limits](#plan-limits) |
| [Log in to your Claude account](https://support.claude.com/en/articles/13189465) | Plans are meant for ordinary use of Anthropic's own apps. Anthropic prefers an API key for other tools, treats powering them with a subscription as outside the rules, and may at its discretion allow some of them, billed as extra usage |

Not confirmed:

- Whether Anthropic counts CoWork starting your own Claude Code as your ordinary use of Claude Code or as a third-party tool. The first two pages point one way and the third can be read the other way. Anthropic has not reviewed this integration.
- Whether distributing this feature requires CoWork OS to accept the Commercial Terms. The legal page speaks of products that preinstall or run Claude Code.
- The legal page does not mention `claude -p`, the mode CoWork uses.

Anthropic's sales team answers questions about a specific setup; the legal page links to it.

## Set it up

1. Install Claude Code from Anthropic. CoWork never downloads, bundles, changes or updates it. Version 2.1.358 or newer is required, because that is the version the safety settings below were tested with.
2. In your own terminal, run `claude auth login`. CoWork has no sign-in screen for it.
3. Open **Settings > AI & Models > Claude Code**, read the notice, accept it and choose **Turn on**. On the first start, the opening screen offers the same when Claude Code is already signed in; see [Accounts found on this computer](first-result-onboarding.md#accounts-found-on-this-computer).
4. In a new session, open the model menu and pick **Claude Code**. The access menu (the shield) decides how much Claude Code may do without asking; see [Permissions](#permissions). CoWork never switches it for you.
5. In the same menu, choose the model (Fable 5.2, Opus 5.6, Sonnet 5.6 or Haiku 5.5) and how much it reasons. **Default** follows your own Claude Code settings. With a cloud provider set in the environment, CoWork passes only the family name and your provider setup decides the version. Your draft keeps these choices across restarts. During a session you can change both under the message box for your next message.

To go on with a chat you began in a terminal, see [Continuing a chat](outside-chats.md).

You can [compare two approaches](worktrees.md#start-from-a-session-or-build) in a Git repository. Pick Claude Code on one branch and another installed program or configured model on the other. Both use the same access profile. Run the shared check on the Claude Code branch yourself in Branch review.

No other model provider is needed. CoWork never moves a session out of Claude Code by itself. You can: open the model menu under the message box, choose **Use another provider** and pick a model. Your next message then sends the conversation to that provider and runs in CoWork's own agent, with the access profile the session already has. Claude Code's own tool results stay behind. To move a session to Claude Code, or back to it, open the same list, choose **Claude Code** beside the other providers and pick a model. Your next message then starts a new conversation in Claude Code with the text of the earlier messages, shortened from the start when it is very long, but not what the tools returned. While the session is working, either switch is refused. Bots, team and sub-agent sessions can't move to Claude Code. To stop, choose **Turn off** in the same place: new turns are refused at once, also in existing sessions. When a later version of CoWork changes the notice, Claude Code is off until you accept it again; the model menu says so and opens the page.

## What CoWork reads, and what it does not

| CoWork reads | From |
| --- | --- |
| The version | `claude --version` |
| Whether you are signed in, and the kind of sign-in | `claude auth status --json`. Account name, email, organization and plan are dropped before anything else sees the answer. To notice a switch to another account, the desktop app keeps a fingerprint made with a random key in memory until it closes |
| The conversation it shows you | The output of the session it started |
| The conversation's id, kept in the session's log so a follow-up can continue it | The same output |
| Plan limits | See [Plan limits](#plan-limits) |
| Chats you had outside CoWork, only when you open **Continue a chat** | Claude Code's own records on this computer. See [What CoWork reads](outside-chats.md#what-cowork-reads) |

Before you turn it on, CoWork asks only the first two, when the opening screen or the Claude Code settings are shown. It starts no session.

CoWork never reads your tokens, the Keychain, `~/.claude.json` or `~/.claude/.credentials.json`, and never calls Anthropic for this feature. Claude Code does that itself.

Claude Code keeps its own transcript of each conversation in its own folder, as it does in a terminal. Deleting a session in CoWork does not delete it there. In CoWork, the session is stored like any other, with recognized keys and tokens removed from what commands and files returned.

A fork of a session starts a new conversation in Claude Code. With your first message there, CoWork sends the text of the earlier messages, shortened from the start when it is very long, but not what the tools returned.

CoWork's suggested replies, automatic titles and icons, and the watchdog's progress check don't send a Claude Code session to a model. Memory does treat it like any other session: if memory is on, notes from it can be shortened by the model provider you set up in CoWork, and other sessions can use them.

## What happens in a turn

1. The main process checks that the feature is on, that you sent this message in the desktop window, and that Claude Code can keep to the session's access profile. Each message you send allows one turn, or can join the running one.
2. It finds `claude` on your `PATH`, in `~/.local/bin`, or in the usual Homebrew folders. One inside any of your CoWork workspaces is ignored, so a repository can't plant its own. CoWork does not verify the program's signature.
3. It starts the program without a shell and passes the message through standard input. `COWORK_*` variables and markers of a surrounding Claude Code session are left out. Your own `ANTHROPIC_*` variables stay, because they may be how you sign in. If an API key is in use, Settings says that the key is billed instead of your plan.
4. If the program does not report the expected permission mode, tools and approval connection, CoWork stops it before it answers.
5. Every action passes a check in CoWork before it happens, through a server on `127.0.0.1` with a random port and a random token for that turn. If that check can't be reached, the action does not happen.
6. A message you send while it works is added to the running turn: Claude Code reads it when the current step ends, or at once while it only waits for background commands. **⌘Enter** (Ctrl+Enter on Windows and Linux) queues it instead: it waits above the message box, marked **After this run**, and starts when the turn is done, unless you click **Send now**. If the turn ends or you stop it before a message was read, that message is still in the queue. See [Sending while the agent works](keyboard-shortcuts.md#sending-while-the-agent-works).
7. Stopping the session or closing the app ends the program and the commands it is running. If Claude Code itself crashes, CoWork ends the background commands it had seen start. A program that a command detached from it on purpose can keep running.
7. After the turn, CoWork looks for files the turn made in the workspace. A picture or video that the answer names, or else the newest video or a few pictures, shows in the conversation. A video from an earlier turn plays again under a later answer that names it. A picture that Claude Code looked at during the turn shows there too and stays, also when its file is drawn over later: CoWork keeps a copy in `.cowork/tmp/seen-pictures`. Changed files are counted and listed like those of other sessions.

### Permissions

The access menu keeps its choices. With Claude Code selected they mean:

| Access menu | In Claude Code | Who decides |
| --- | --- | --- |
| **Ask for approval** | Its asking mode (`manual`) | You, for every change, command and web request. This is stricter than CoWork's own agent, which may edit workspace files without asking |
| **Approve for me** | Its own auto mode (`auto`) | Claude Code. It edits files in the workspace and sends other actions to Anthropic's safety check, which allows or blocks them. If auto mode isn't available to you, you are asked instead |
| **Full access** | Its asking mode, answered by CoWork | Nobody. CoWork's permission rules answer: a deny rule still refuses, and the few things that need consent in every profile, such as merging a pull request, still ask, for [15 minutes](#full-access-while-you-are-away). [Everyday deletes](#deletes-in-full-access) do not |
| A custom profile | By its approval setting and reviewer, as above | Profiles that are read-only, turn off commands or the network, or have folder or site rules are refused, because a program outside the sandbox can't be held to them |

In every choice, the places and commands in the last rows of the next table stay refused. CoWork never uses Claude Code's own bypass mode, and turns it off, because it would skip that check too.

You can change the choice during a session. It applies from your next message.

### Full access while you are away

In **Full access**, a request that nobody answers within 15 minutes counts as a no. The card says so. Claude Code is told that you are away, goes on with everything that doesn't need that step, and says at the end what it left out. The step itself is never done without your yes. In the other choices a request waits up to 24 hours. A question that Claude Code asks you also waits.

### Your connectors and skills

Turn on **Let Claude Code use my connectors and skills** in its settings to let its sessions use the MCP connectors and the skills you have in CoWork. It is off until you do. A session then gets four tools:

| Tool | What it does |
| --- | --- |
| `connector_tools` | Lists the connected services, or finds their tools: the best matches in full, others by name |
| `connector_call` | Calls one tool of a connector |
| `skill_find`, `skill_read` | Finds a skill and reads its instructions |

A call runs in CoWork, through the same policy, permission rules, spending limits and connector switches as a call by CoWork's own agent. What your access mode or your rules allow runs at once: with **Full access** that is most calls. Anything else shows one card, and there is no "Always allow" on it. In **Full access** a card without an answer for 15 minutes counts as no. A rule that denies a call is never asked about.

Claude Code gets the result, never a connector's address or sign-in, so what a connector returns goes to Anthropic like the rest of the conversation. The tools work only while a turn runs. Second opinions, work handed over by another agent and Studio crews don't get them. Connectors that control the Mac or pay for things are left out, and so are built-in integrations that are not MCP connectors.

### Undo

A turn in which Claude Code wrote files ends with **Review** and **Undo**. CoWork keeps a copy of each file before Claude Code writes, edits or creates it, and **Undo** puts all files of the turn back. Claude Code hears about it with your next message.

A file that Claude Code deletes with `rm` comes back too, in every access mode, as it was right before the command. CoWork keeps copies only of files in the session's folder that the command names, by name, folder or wildcard. These don't come back:

- files that a script or another command deletes, such as `find -delete` or `git clean`
- a folder or wildcard that brings one command over 500 files or 50 MB, and single files over 25 MB
- links, files that may hold secrets, such as `.env`, and folders for caches and temporary files, such as `node_modules` and `tmp`
- files that a command of the same turn had made

What else a command changes is not covered, and the question before the undo says when the turn ran some. See [Undoing a turn's file changes](getting-started.md#undoing-a-turns-file-changes).

### Deletes in Full access

In Full access Claude Code deletes files and folders with `rm`, and puts back files that `git checkout <branch> -- <file>` or `git restore <file>` names, without asking. [Undo](#undo) brings back most files deleted with `rm`, but not what `git` overwrote. It still asks before `rm` on:

- the home folder, a folder in it, or a folder directly in Documents, Downloads and the like
- the session's own folder as a whole, or a folder above it
- a Git repository, a folder that holds repositories, and anything in `.git` or `.cowork`
- settings and keys in the home folder, such as `~/.zshrc` and `~/.ssh`, and `~/Library`
- places outside the home folder, the session's folder, the temporary folders and the folders on other disks
- a place that the command doesn't tell for certain, such as `$DIR/*` when `DIR` may be empty

Text that a command only writes to a source file, or that a Python program holds, is not read as a command, unless the same command goes on to run it. `sudo`, merging a pull request, discarding all Git changes, force-pushing, publishing and similar steps still ask. To be asked about every delete, choose **Ask for approval**.

### What Ask for approval asks, allows and refuses

| Request | Decision |
| --- | --- |
| Read or search in the workspace | Allowed |
| Read outside the workspace | One card for each request |
| Write or edit a file | One card for each change, showing the path and the change. A change too long to show in full is refused, and Claude Code is told to split it |
| Run a command | One card for each command, showing the command. Commands too long to show are refused. A command may run in the background while Claude Code goes on; the card says so, and it is ended with the task |
| Open a page or search the web | One card for each request, after CoWork's domain settings |
| A simple question for you | Shown as a CoWork question. Other questions are asked in the reply |
| Protected system folders, `.git/`, `.cowork/policy/`, credential stores, commands on the blocked list | Refused without asking |
| One of your connectors, when you [turned them on](#your-connectors-and-skills) | One card for each call that your access mode or rules don't already allow |
| Any other tool | Not offered to the program, and refused if requested |

Only **Ask for approval** shows these cards. There is no "Always allow" here. A card that is dismissed, fails or belongs to a stopped session counts as no. Your own allow rules in Claude Code do not skip the cards, and hooks from your settings do not run. In auto mode both apply, as in your terminal, but neither can lift what CoWork refuses.

Claude Code loads a file named as `@file` without asking. CoWork leaves such a mention alone only when it points into the workspace. Any other one is turned into plain text. In a second opinion every mention of a file becomes plain text, because it comes from the quoted reply and files and not from you.

**There is no CoWork sandbox.** Native sessions run commands in a sandbox; here an approved command runs with your own rights. Read each command before you allow it.

### Project instructions

Claude Code follows the instruction files at the top of the session's folder: `AGENTS.md`, `CLAUDE.md`, `.claude/CLAUDE.md` and `CLAUDE.local.md`. The first turn of a conversation lists the files among its steps, as files it read. Your own `~/.claude/CLAUDE.md` applies too.

- When there are several, it gets all of them; a copy or a link to another one counts once. Together they may be 40,000 characters long. The rest is left out, and the session says so.
- A file named in them, such as `@docs/guide.md`, isn't added. Claude Code is told to read it when it matters, and to look for the instruction files of a subfolder before it changes files there.
- A link that leads out of the project is not followed, and values that look like secrets are masked.
- Claude Code keeps what it got for the whole conversation. When you change a file, start a new session to use the new text.
- They are instructions, not permissions: what Claude Code may do still follows your access mode. A [second opinion](second-opinion.md) doesn't get them.

### The command line

| Option | Why |
| --- | --- |
| `-p`, `--input-format stream-json`, `--output-format stream-json`, `--verbose` | One turn with structured messages, and no prompt text in the process list |
| `--replay-user-messages` | Tells CoWork when a message was read, so **Send now** neither loses nor repeats one, and a turn after a restart is not taken as done too early |
| `--permission-mode manual`, `auto` with **Approve for me**, or `plan` for a [plan](#plan-first) | Nothing is accepted without CoWork, or its own auto mode decides |
| `--setting-sources user` | Your settings are needed for sign-in helpers. The project's own settings are not loaded, so a repository can't change what Claude Code may do. CoWork passes the [project's instructions](#project-instructions) itself |
| `--strict-mcp-config`, `--mcp-config <file>` | The approval connection also carries project tools for an agent in [Studio](studio.md), and the four tools for [your connectors and skills](#your-connectors-and-skills) when you turned them on. No other MCP servers are offered. The file is readable by you alone and removed after the turn |
| `--permission-prompt-tool mcp__cowork__approve` | Sends each request to CoWork |
| `--tools <list>` | Only the ten tools CoWork has a decision for; for a second opinion only the three that read; for a [plan](#plan-first) only those that look and ask |
| `--allowedTools <list>` | Only the named Studio tools available to an agent in its project, or the four tools for your connectors and skills. CoWork asks about a connector call itself, so there is one card and not two |
| `--append-system-prompt <note>`, or `--append-system-prompt-file <file>` when the project has instructions | Gives the [project's instructions](#project-instructions) from a file that is readable by you alone and removed after the turn. Also says that you read the conversation in a window that shows files and plays videos, so it doesn't hand you terminal commands to open them |
| `--disable-slash-commands`, `--no-chrome` | None of its own skills or browser control that would act another way |
| `--settings <json>` | Asks for every tool, turns off bypass mode, hooks and automatic approval of sandboxed commands, and denies reading credential stores. In auto mode this is a private file, removed after the turn, with a hook that sends each action to CoWork first instead of the asking rule |
| `--resume <id>` | Continues the conversation. If Claude Code no longer has it, a new one starts and CoWork says so |

Settings that your organization manages for Claude Code still apply.

## Plan first

Choose **Plan** instead of **Do** to get a plan before anything changes. CoWork starts the turn in Claude Code's own plan mode (`--permission-mode plan`) with the tools `Read`, `Glob`, `Grep`, `WebFetch`, `WebSearch` and `AskUserQuestion` only. It can't run commands or write files, whatever access the session has, and CoWork refuses any other tool without a card. What it may look at follows the access you chose: with **Full access** it reads and opens web pages without asking, and otherwise it asks first, as always. With **Approve for me** you are asked too, because its auto mode is off while it plans. Your connectors, skills and the project tools of CoWork are not offered.

Claude Code writes the plan as its answer. Then press **Start the work**, or write what to change in the plan. The work goes on in the same conversation, with the access you chose.

## Who can start it

Only you, in the desktop window. CoWork refuses it for scheduled tasks, bots, message channels, the browser app, remote and headless callers, autonomous, team and temporary sessions, and chat-only and read-only sessions, except a second opinion. A message from another agent can't start it either, with the two exceptions below.

If the app closes during a turn, the session waits as interrupted. **Resume** continues the same conversation and doesn't repeat your message. Nothing starts again until you press it. If the session's temporary folder has gone, it is made again, empty, and both you and Claude Code are told.

Two exceptions start from an agent. In a [Studio](studio.md#let-messages-start-agents-on-your-plans) project you can let the crew's messages start its agents, Claude Code included. That is off by default, set for each project, and limited to 12 starts an hour for each agent. And in a session that you started, an agent may propose handing a brief to Claude Code. You see the whole brief and approve it once. That run may only read in the workspace; it can't change files, run commands or use the network.

You can also ask Claude Code for a [second opinion](second-opinion.md) on a reply of another model. That run starts with `Read`, `Glob` and `Grep` only, may read in the workspace, and never asks for more.

CoWork used to run Claude Code through the acpx adapter. That route is gone for Claude Code. See [ACP / acpx](acp-acpx-integration.md) for the other agents.

## Plan limits

Settings shows how much of your 5-hour, weekly and per-model weekly limits is used, when each resets, and whether extra usage is on. A Claude Code session shows the fullest limit as a small ring under the message box; click it for all of them. The ring changes color when a limit is close, reached, or when extra usage is being billed.

- **Source.** The structured report behind Claude Code's `/usage` command, and the limit notices it sends during a turn. Anthropic marks the report as experimental, so it can change or disappear.
- **How often.** When you open the Claude Code settings or a Claude Code session, about every five minutes while either is on screen, after a turn, right after a limit resets, every 15 minutes while a reminder for the end of a limit is set, and when you choose **Refresh**. Other automatic reads are at least five minutes apart, and failures wait longer each time. **Refresh** also works during that wait. The panel says how long ago the figures were read, and when a refresh failed.
- **Cost.** `/usage` makes no model call. CoWork checks that on every read and stops asking if a version ever makes one.
- **What is kept.** Percentages, the name of each limit, reset times and the state of extra usage, in memory only.
- **What it means.** The figures are Claude Code's own, include your use outside CoWork, and don't include your use since they were read. A limit that has reset since then shows no percentage until the next read, and the figures of one account are removed when CoWork sees another one. CoWork only shows them. It never uses them to change your account, model or runtime.
- **Why it can run out sooner than in a terminal.** CoWork starts Claude Code with `claude -p`. In an [open report](https://github.com/anthropics/claude-code/issues/97074), people who ran the same work both ways measured about 1.5 to 2 times the use of the 5-hour limit with `claude -p`. Their results for the weekly limit differ, from no gap to about 1.75 times. Anthropic had not confirmed or explained it when this was written (2026-12-31), and it has not been measured in CoWork. If a limit matters more to you than working here, run long jobs in the terminal.
- **When a turn stops at a limit.** The session shows the reset time and two choices. **Continue with…** opens [the review](providers.md#when-a-plans-usage-limit-is-reached) that takes the work to another agent or model. **Remind me when it resets** sends you a notification once the limit has reset, or earlier when all the figures above show room again. CoWork never continues or switches a Claude Code session by itself: it runs only on messages you send.

With an API key or a cloud provider there are no plan limits, and Settings says so. What can't be read is left out instead of guessed, and the panel says so.

## Troubleshooting

| You see | Do this |
| --- | --- |
| Claude Code was not found | Install it, or check that `claude` works in a new terminal, then **Check again** |
| Not signed in | Run `claude auth login` in your terminal, then **Check again** |
| The wrong account is used | Run `claude auth logout`, switch account on claude.ai in your browser, run `claude auth login`, then **Check again**. This changes the account for Claude Code everywhere on your computer |
| A newer version is needed | Update Claude Code, then **Check again** |
| Your plan is not used | An API key takes priority. Look for `ANTHROPIC_API_KEY` or a key helper in your setup |
| Claude Code can't keep to this access profile's limits | Choose **Ask for approval**, **Approve for me** or **Full access** in the access menu |
| Approve for me refuses with "Auto mode is unavailable" | Its safety check runs on Anthropic's servers and does not work through every proxy or gateway. Choose another access |
| A limit was reached | Choose **Continue with…** to go on with another agent or model, or **Remind me when it resets** and send your message after the reset |

## What was tested, and what was not

| Claim | Proof |
| --- | --- |
| Options, start-up check, output handling, resume, cancel | `src/electron/agent/claude-code/__tests__/runner.test.ts` |
| Decisions, protected paths, `@file` mentions | `src/electron/agent/claude-code/__tests__/permission.test.ts` |
| Token, address and request checks of the local server | `src/electron/agent/claude-code/__tests__/approval-server.test.ts` |
| Who can start it | `src/electron/agent/claude-code/__tests__/admission.test.ts`, `src/electron/agent/__tests__/executor-claude-code.test.ts` |
| **Send now** | `src/electron/agent/claude-code/__tests__/runner.test.ts`, `src/electron/agent/__tests__/executor-claude-code.test.ts` |
| Finding the program, planted copies, environment | `src/electron/agent/claude-code/__tests__/environment-locate.test.ts` |
| Sign-in status without account details | `src/electron/agent/claude-code/__tests__/status.test.ts`, `src/electron/ipc/__tests__/claude-code-handlers.test.ts` |
| Plan limits, timing and back-off | `src/electron/agent/claude-code/__tests__/usage-limits.test.ts` |
| What each access choice allows | `src/electron/agent/claude-code/__tests__/access.test.ts` |
| Full access answers by CoWork's rules | `src/electron/agent/__tests__/daemon-approval.test.ts`, `src/electron/agent/runtime/__tests__/PermissionEngine.test.ts` |
| Silence in Full access, and deletions that don't ask | `src/electron/agent/__tests__/daemon-input-request.test.ts`, `src/electron/agent/runtime/__tests__/ordinary-deletes.test.ts` |
| What it is doing, shown while it works | `src/electron/agent/claude-code/__tests__/progress.test.ts`, `src/renderer/utils/__tests__/task-event-append.test.ts` |
| No route through acpx | `src/electron/agent/__tests__/AcpxRuntimeRunner.test.ts` |
| Settings and message box | `src/renderer/components/__tests__/claude-code-ui.test.ts` |
| Planning in the app, with the real program | `scripts/qa/plan-first.mjs` |
| All of it with the real program | `scripts/qa/local-agent-cli-smoke.mjs`, with Claude Code 2.1.358, a dummy key and a local stand-in for the model |

A real subscription was checked by hand on macOS on 2026-12-25: sign-in state, one approved command, a follow-up, and the plan limits.

Not verified:

- **Reaching a limit.** The warning and the refusal at a limit were seen only with sample data.
- **Windows and Linux.** The checks with the real program ran on macOS.
