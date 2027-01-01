# Running a session in another agent

CoWork OS can run a session in Codex, Antigravity, Muse Code (experimental), OpenCode, Hermes Agent, Factory Droid, GitHub Copilot, Cursor, Grok Build, Kiro or Pi, and in [other agents from a public registry](#more-agents-from-the-registry). The installed program uses its own sign-in, models, settings and tools. CoWork shows the answers, commands, files and questions the program reports.

CoWork talks to the agent over the [Agent Client Protocol](https://agentclientprotocol.com), and to Codex over [the server its own apps use](https://developers.openai.com/codex/app-server). For Claude Code, see [Running a session in your own Claude Code](claude-code-runtime.md), which works differently.

## Read this first

- **The agent runs outside CoWork's sandbox.** It has your own rights on this computer.
- **The agent decides itself what it asks about.** CoWork answers those questions by your permission rules. It can't see or stop what the agent doesn't ask about. In Full access OpenCode, for example, asks before it changes a file, but runs commands without asking unless its own configuration says so.
- **So an agent works only with Full access**, and only on messages you send yourself in the desktop app or [allow in a Studio project](studio.md#let-messages-start-agents-on-your-plans). [Codex](#ask-for-approval-with-codex) and [OpenCode](#ask-for-approval-with-opencode) also work with **Ask for approval**, because CoWork can make them ask before every change.
- Usage counts against the agent's own account, not against a provider you set up in CoWork. Whether you may use that account this way is between you and its provider.

## Set it up

1. Install a supported program and sign in with it. CoWork doesn't download, bundle or update these programs. Check the [required command](#what-cowork-starts) for your version.
2. On first start, choose **Use** beside the program, then **Turn on**. This adds it, checks it and picks it for new sessions, so go on with step 5. Later, open **Settings > AI & Models > Agents** and choose **Refresh programs** if needed. Discovery only finds the executable. It cannot verify your plan, account or the program's support for this protocol.
3. Choose **Add** beside the program. CoWork starts it in an empty folder and asks for its version, available models and account status. No task is sent. If Codex isn't signed in, run `codex login` in a terminal, then choose **Check again**. For Antigravity or Muse Code, sign in with the program in your own terminal the same way. Other agents can offer a sign-in command or browser flow. CoWork uses the sign-in you already have in Cursor, whose page opens in your browser only after you choose **Sign in**. Cursor also works only in folders you trust in it: if it refuses one, run `cursor-agent` in that folder in a terminal and choose to trust it. CoWork doesn't do that for you; it tells Cursor to trust only the empty folder of the check.
4. Choose **Open workspace** if prompted. In New session or Build, open the model menu and choose the agent beside the providers, then one of its models. **Shift + Down** on the model button opens the full list. **Default** leaves the choice to the agent. Options such as reasoning effort appear when the agent offers them.
5. Choose **Full access** in the access menu (the shield), or **Ask for approval** for Codex and OpenCode. CoWork never switches it for you.

Your draft keeps the agent you picked. The list of models comes from the last check. Choose **Check again** to refresh it.

In a Git repository, [compare two approaches](worktrees.md#start-from-a-session-or-build) from New session or Build. Choose an added agent for either branch and a second program or configured model for the other. Both branches start at the same commit and share the access profile you select. An added agent other than Codex and OpenCode requires **Full access**. Supply the same check command for both branches. After an installed program finishes, open **Branch review** and choose **Run checks** for that revision. Repeat for the other branch. A completed agent turn alone does not establish that the check passed.

You can add the same agent more than once and give each its own name. All agents except Antigravity, Muse Code and the older Codex ACP offer **Environment variables** for an individual agent, such as an API key or another profile folder. The values are stored encrypted, go only into that agent's own environment and are never shown again. Variables that change which program or library is loaded, such as `PATH`, `NODE_OPTIONS` and `DYLD_INSERT_LIBRARIES`, are refused, and so is a [Claude subscription token](security/security-model.md#subscription-tokens). For a second Codex account, make a folder such as `~/.codex-work`, sign in once with `CODEX_HOME=~/.codex-work codex login`, add Codex again and give it the variable `CODEX_HOME` with the full path of that folder. Adding another copy of Codex ACP, Antigravity or Muse Code does not create another account.

**Turn off** refuses new turns at once, also in existing sessions, and ends what the agent is doing. **Remove** also deletes its variables from CoWork. Neither touches the agent's program or account.

## More agents from the registry

The Agent Client Protocol project keeps a [public registry](https://agentclientprotocol.com/registry) of agents, such as Gemini CLI, Goose, Cline or Qwen Code.

1. In **Settings > AI & Models > Agents**, choose **Browse the registry** under **More agents** and search the list. CoWork reads it from `cdn.agentclientprotocol.com` only when you choose this, and sends nothing about you or this computer.
2. Agents found on this computer come first, with the variables, program and arguments CoWork would use. Check them, then choose **Add**. If they changed since the list was shown, CoWork adds nothing and says so.
3. For the others, CoWork shows the command that installs the agent, to run in your own terminal, or a link to its website. Then choose **Refresh list**.

CoWork has not tried the agents in this list. The rules on this page apply to them as to the others, and:

- CoWork downloads and installs nothing. An agent from npm must be installed with `npm install -g`, Bun or Homebrew, and one from PyPI with `uv tool install` or pipx. Its command must belong to that package, so another program of the same name is not used. Any other agent is looked for by the name of its command.
- The command and its arguments are saved when you add the agent. A later change in the registry does not reach an agent you added. To take it over, remove the agent and add it again.
- Entries that would start a shell, a known script runtime or package manager, or one of the computer's own tools are left out, and so are arguments with spaces or special characters. Variables that name a program, folder or server are dropped.
- Claude Code is left out, because it has [its own way to run](claude-code-runtime.md).

## Changing the model or the agent of a session

Open the model menu under the message box:

- **Model** changes the agent's model or options from your next message.
- **Use another provider** moves the session to one of your providers. Your next message sends it the conversation, and CoWork's own agent goes on with the access the session has.
- A session on one of your providers, or in another added agent, can move to an agent the same way. The agent then starts a new conversation with the text of the earlier messages, shortened from the start when it is very long, but not what tools returned.

While the session is working, a switch is refused. Sessions in Claude Code, bots, teams, sub-agents and side chats can't move to an agent.

To go on with a chat you had in the agent outside CoWork, see [Continuing a chat](outside-chats.md). CoWork then starts the agent to list its chats and to repeat the messages of the one you choose, without sending it a message.

## What CoWork starts

| Agent | Command |
| --- | --- |
| [Codex](https://github.com/openai/codex) | `codex app-server` |
| [Codex ACP](https://github.com/agentclientprotocol/codex-acp), if you use it already | `codex-acp` |
| [Antigravity CLI](https://antigravity.google/docs/ide/extensions/acp/) | `agy acp` |
| [Muse Code](https://meta-models.github.io/muse-code-sdk/next/guides/editors-acp/) (experimental) | `muse acp` |
| OpenCode | `opencode acp` |
| Hermes Agent | `hermes acp` |
| Factory Droid | `droid exec --output-format acp` |
| [GitHub Copilot CLI](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server) | `copilot --acp --stdio --no-auto-update` |
| [Cursor CLI](https://cursor.com/cli) | `cursor-agent acp` |
| [Grok Build](https://x.ai/cli) | `grok --no-auto-update agent stdio` |
| [Kiro CLI](https://kiro.dev/docs/cli/acp/) | `kiro-cli acp` |
| [Pi](https://github.com/svkozak/pi-acp) | `pi-acp` |

**Codex** is the `codex` command you installed, with its own sign-in, models, settings and `AGENTS.md`. It needs no adapter. CoWork calls itself `cowork_os` there. A ChatGPT provider connection in CoWork is a separate choice.

**Codex ACP** is the separate adapter that Codex needed here before. It brings a Codex of its own and works only with Full access. An agent you added with it keeps working. CoWork offers it to nobody else who has `codex`. To change over, add **Codex** and remove **Codex ACP**; sessions of the old one can [move to the new one](#changing-the-model-or-the-agent-of-a-session). CoWork omits its optional `CODEX_PATH` override.

**Antigravity** requires a CLI version that supports `agy acp`. **Muse Code** offers experimental ACP. The command can change or disappear, and some releases or configurations disable it. Check availability with `agy acp --help` or `muse acp --help` in your terminal. CoWork does not pass extra trust flags or enable unavailable features.

**Pi** doesn't speak this protocol itself. It needs the separate `pi-acp` adapter, which is not made by Pi's authors and starts the `pi` you installed. The adapter needs Pi 0.99 or later. An older Pi may still come from the retired package `@mariozechner/pi-coding-agent`; the current one is `@earendil-works/pi-coding-agent`. **GitHub Copilot**'s support for the protocol is a public preview. The plain `agent` command that Cursor also installs is not used, because other programs use that name too.

The commands are fixed in the app, or [saved from the registry](#more-agents-from-the-registry) when you add an agent. The window can only name an agent, never a command. CoWork looks for the program on your `PATH`, in the folder of the agent's own installer and in the usual folders of package managers. A program inside any of your CoWork workspaces is ignored, so a repository can't plant its own. CoWork does not verify the program's signature.

The program starts without a shell, in the session's folder, with your environment and the variables you saved for it. `COWORK_*` variables are left out. CoWork offers it no file or terminal access of its own, and no MCP servers unless you turn on **Let … use my connectors and skills** for that agent. It then gets the [same four tools](claude-code-runtime.md#your-connectors-and-skills). A connector call that changes something shows a card in Full access too, unless one of your own rules allows it. The tools come over a local connection with a token of its own that works only while a turn runs. Many agents stop waiting for a tool after a minute, so CoWork answers a slow call with "still waiting" and the agent asks again. The call is not made twice. An agent assigned to a [Studio](studio.md) project gets a local connection to its project tools, including the channel and work list. Film crews can also use shot tools.

After a turn the program stays for ten minutes, because some take long to start, with at most four of them waiting. After that, or after a restart of the app, CoWork continues the conversation by its id. If the agent no longer has it, a new one starts and CoWork says so.

## What the agent asks

| The agent asks to | CoWork |
| --- | --- |
| Run a command | Refuses one on the blocked list. Otherwise your permission rules answer |
| Read or search in the session's folder | Allows it |
| Read outside it, or write, change, move or delete a file | Refuses protected places and credential stores. Otherwise your permission rules answer |
| Open a web page | Refuses an address your network settings don't allow. Otherwise your permission rules answer |
| Do something CoWork can't recognize | Always asks you, also in Full access |

This is how it works in Full access. There your permission rules usually allow without a card. A rule that denies or asks still counts, and so do the few actions that need consent in every profile. A question that nobody answers within 15 minutes counts as a no, and so does a dismissed card.

CoWork says yes to one action at a time. It never picks an agent's "always allow", because the agent would then stop asking. An agent's own mode is shown nowhere and left as it is, because some modes ask less.

## Ask for approval with Codex

With **Ask for approval**, Codex works in its own read-only sandbox without network, and asks you before anything goes beyond that: a changed file, a command that writes or goes online, input for a command that is running, and a tool of its servers. Each question is a card for that one action. Your allow rules don't answer it, and the card waits up to 24 hours. CoWork's blocked commands and protected places stay refused.

- **It can read without asking**, also outside the session's folder, and run commands that only read. What it reads goes to its model.
- **It is still a promise of the program.** Codex and its sandbox run outside CoWork's. If it reports a changed file or a server's tool that nobody said yes to, CoWork ends the turn and tells you what it was. That is after the fact.
- **Its settings can't switch the questions off.** CoWork sets them for the conversation and again with every message, and Codex has to confirm them before CoWork sends anything. That includes servers you set to approve by themselves.
- **Some of Codex is off**, because it can act or answer without a question: web search, hooks, plugins, ChatGPT apps, helper agents, goals and making pictures. They work with Full access, except goals.
- **It refuses to start with saved rules that allow.** When you choose to always allow a command in Codex, it saves that in a `.rules` file in `~/.codex/rules`, the project's `.codex/rules` or `/etc/codex/rules`, and then runs it outside its sandbox without a question. CoWork can't switch that off. It names the file, so you can remove the rule or choose Full access. Rules that only ask or forbid are fine.
- **It needs Codex 0.180** or a later 0.x version.
- **Approve for me** and access profiles with folder or site rules don't work with it.

With Full access Codex reports every command and changed file before it acts. Your permission rules answer, usually without a card, and CoWork's blocked commands are refused. The exception is a command that a rule saved in Codex allows: Codex runs it without a question, so CoWork's blocked commands don't stop it. A server's tools run without a question unless you set that server to ask in Codex.

You can change the access between two messages. Codex then starts again and goes on with the same conversation. When you stop a turn, CoWork ends Codex too, because it would let the command go on that was running.

## Ask for approval with OpenCode

With **Ask for approval**, OpenCode asks you before every command, change, web page and tool of its own servers. This works with version 1.18 and later 1.x versions, and with version 2.7 and later 2.x versions. Each question is a card for that one action. Your allow rules don't answer it, and the card waits up to 24 hours. Reading and searching in the session's folder don't ask. CoWork's blocked commands and protected places stay refused.

- **It is still a promise of the program.** OpenCode runs outside CoWork's sandbox with your rights, and CoWork can't stop what it doesn't ask about. If it reports that it did something nobody said yes to, CoWork ends the turn and tells you what it was. That is after the fact.
- **Its settings can't switch the questions off.** CoWork gives OpenCode an agent of its own with a new name each time, whose rules come last. OpenCode has to confirm that it uses this agent before CoWork sends your message.
- **What you forbid stays forbidden.** CoWork reads OpenCode's settings with `opencode debug config` (in OpenCode 2 also `opencode debug agents`) and keeps the rules that deny, those of your default agent included. What they allow becomes a question.
- **Some of OpenCode is off.** Its sub-agents, its plugins and your own OpenCode commands don't work, because they can act without asking. The project's `opencode.json` and `.opencode` folder are not loaded, so models and servers that only the project sets up are missing. OpenCode still gets the project's `AGENTS.md`, or its `CLAUDE.md` when there is no other. The prompt and the model of a default agent of yours aren't used.
- **It refuses to start** when `~/.config/opencode` or `~/.opencode` has tools of your own in a `tool` or `tools` folder, because OpenCode 1 runs those without asking, and with any other OpenCode version. The message says what to update.
- **OpenCode 2 has more switched off.** Code Mode, the browser tools, automations and OpenCode's tools for its own sessions are off too: a script or the browser does many things after one question, and some of these tools never ask. A web page can then be opened only by a command, which asks. Approvals you saved in OpenCode don't answer. A tool that CoWork doesn't know to ask isn't offered to the model.
- **OpenCode 2 asks twice** for something outside the session's folder: once for the place and once for the action. Searching file contents is a rule of its own there, so to keep a file's text from OpenCode, deny `grep` as well as `read`. When your settings describe the same agent under both `mode` and `agent`, OpenCode 2 uses only `mode`, so a rule that denies under `agent` has no effect there.
- **OpenCode 2 doesn't start** when your settings have a policy that allows `experimental.tool.auto`, `experimental.permission.save` or `plugin.use`, because it would win over CoWork's, or when OpenCode doesn't take on the settings CoWork gives it.
- **Approve for me** and access profiles with folder or site rules don't work with it.

You can change the access between two messages. OpenCode then starts again and goes on with the same conversation. A change from Full access to Ask for approval during a turn makes CoWork refuse what OpenCode asks until the turn ends; what it doesn't ask about goes on, so stop the turn if you want it to end.

The other agents need Full access. GitHub Copilot asks before most changes, but approvals saved in it and hooks of a repository can answer for you, and CoWork can't switch those off. Factory Droid and Hermes Agent run some commands without a question, and Pi asks about nothing by itself. For the rest CoWork has no proof either way.

## Undo what an agent changed

A turn that changed files ends with **Review** and **Undo**, as with CoWork's own agent. CoWork keeps a copy of each file before the agent changes it, puts all of them back when you choose **Undo**, and tells the agent with your next message. See [Undoing a turn's file changes](getting-started.md#undoing-a-turns-file-changes).

- **Codex and OpenCode 1.18 or later** ask CoWork before they change a file, in Full access too, so there is a copy of every file they change themselves. In Full access your permission rules answer, usually without a card, and protected places stay closed. For this CoWork adds a rule to OpenCode's own agents when it starts it. What you forbid there stays forbidden. An agent you made in OpenCode gets the rule only when its `mode` is `primary`, because OpenCode would wait forever for a sub-agent that asks.
- **Other agents, and OpenCode 2 with Full access,** can change a file before they tell CoWork. A file that is new, or that nobody had touched since the turn began, can still be put back when the agent names it first. For any other file the end of the turn says that no copy could be kept.
- **Commands are not covered.** What a command changes, such as `rm`, a formatter or `git`, stays as it is, and the question before the undo says when the turn ran some. The same goes for the files that OpenCode's sub-agents change.

## Write to Codex while it works

A message you send while Codex works joins the running turn. Codex reads it as soon as it can, also while a command still runs, and may drop what it was about to do. Until then the message waits above the message box. **⌘Enter** (Ctrl+Enter on Windows and Linux) keeps it for after the run. If the turn ends first, or you changed the access or the model meanwhile, the message starts the next turn instead. So nothing is lost or sent twice. This needs your own message in the app window, as every turn does.

Other agents can't take a message during a turn. There it waits until the turn is done.

## Plan first in Codex

Choose **Plan** instead of **Do** to get a plan before anything changes. CoWork starts the turn in Codex's own Plan mode. Codex reads, asks you questions on CoWork's question card and writes the plan as its answer. Then press **Start the work**, or write what to change in the plan. The work goes on in the same conversation, with the access you chose.

- **Nothing is changed while it plans, also with Full access.** Codex gets its read-only sandbox, and CoWork refuses every request to change a file, run a command outside that sandbox or use a server, without showing you a card. The turn ends if Codex reports a change all the same.
- It plans in the setup of **Ask for approval**, so web search, hooks, plugins, its helpers and your own servers are off. If [rules you saved in Codex](#ask-for-approval-with-codex) allow something without a question, CoWork names them and doesn't start.
- Your connectors, skills and the project tools of CoWork are not offered while it plans.

The other agents have no plan mode that CoWork can hold them to, so they refuse a message in **Plan**.

## Plan limits and the size of a conversation

- **Plan limits.** With a ChatGPT plan, Codex tells CoWork how much of each limit is used and when it resets. You see it as a ring beside the message box, in the model menu and in Codex's card in Settings. Codex updates the figures with every message, CoWork never asks for them in between, and they say how old they are. They cover all your use, also outside CoWork. CoWork keeps them only until it closes and never picks an account, model or agent by them. With an API key there are none. When a limit is used up, **Remind me when it resets** knows the exact time. If the limit ends earlier, the reminder comes as soon as a Codex session starts and reports room on every limit.
- **Size.** After a turn, the message box shows how full the conversation is, for Codex and for other agents that report it, such as OpenCode. CoWork doesn't summarize an agent's conversation; the agent does that itself.

## Who can start it

Only you, in the desktop window. Each message you send allows one turn. CoWork refuses an agent for scheduled tasks, bots, message channels, the browser app, remote and headless callers, sub-agents, autonomous, team and temporary sessions, chat-only and read-only sessions, and, for every agent but Codex, planning.

One exception is off by default: in a [Studio](studio.md#let-messages-start-agents-on-your-plans) project you can let the crew's messages start its agents, at most 12 times an hour for each.

If the app closes during a turn, the session waits as interrupted until you press **Resume**.

CoWork's suggested replies, automatic titles and icons, and the watchdog's progress check don't send such a session to a model. Memory treats it like any other session: if memory is on, notes from it can be shortened by the model provider you set up in CoWork.

## Limits

- Only Codex takes a message [while it works](#write-to-codex-while-it-works), and only Codex reports [plan limits](#plan-limits-and-the-size-of-a-conversation).
- When an agent's error says that a usage limit was reached, the session offers [**Continue with…**](providers.md#when-a-plans-usage-limit-is-reached).
- The agent keeps its own history. Deleting a session in CoWork does not delete it there, and a check can leave an empty conversation behind when the agent can't delete one.
- Agents that an agent of CoWork starts by itself still use [acpx](acp-acpx-integration.md).

## What was tested

GitHub Copilot 1.0, Cursor (December 2026), Grok Build 1.0, Kiro 3.14 and Pi 1.12 were started for real on macOS, but without an account: each said it wasn't signed in, and Settings showed how to sign in. Sessions in them, and the agents of the registry, were tried only with stand-ins for their commands.

OpenCode 1.18 was run for real on macOS: a command, a new file, a restart of the app in between, and a switch to another provider. With **Ask for approval**, OpenCode 1.18.20 was run for real on macOS with a scripted local model in place of an account, against settings that allow everything: `scripts/qa/ask-first-agent.mjs`.

OpenCode 2.7.0 was run for real on macOS in the same way, from a separate copy with a scripted local model. In Full access it started, listed its models, ran a command, wrote and changed a file, opened a page from Code Mode and went on with a conversation after a restart. With **Ask for approval**, commands, new, changed and deleted files, files outside the folder, web searches, skills, worktrees and server tools each asked first. Nothing was done before the answer or after a no. The settings allowed everything, approvals were saved beforehand and a plugin answered "allow". Switching between the two kinds of access kept the conversation. No other 2.x version was tried, and no real model or account.

Undo was tried with the real Codex 0.180.0 and OpenCode 1.18.20 on macOS in Full access, with a scripted local model: `scripts/qa/undo-agents.mjs`. For OpenCode 2 and the other agents it was tried only with stand-ins.

Hermes Agent connected and continued a conversation, but no tool call was tried. Factory Droid was asked only whether it is signed in. Windows and Linux were not tried.

Codex 0.180.0 was run for real on macOS with a scripted local model in place of an account, against settings that allow everything and a trusted hook that says yes to every question: `scripts/qa/ask-first-codex.mjs`. A message during a turn and the size of the conversation were tried the same way, and the plan limits with made-up figures: `scripts/qa/codex-session.mjs`. Planning with Full access, a question, a refused change and the work after it were tried with `scripts/qa/plan-first.mjs`. A real ChatGPT account, and so real plan limits, plugins and Windows were not tried.

The automated tests are in `src/electron/agent/connected-agents/__tests__/`, `src/electron/agent/__tests__/executor-connected-agent.test.ts`, `src/electron/ipc/__tests__/connected-agent-handlers.test.ts` and `src/renderer/components/__tests__/connected-agents-ui.test.ts`.

The Codex ACP, Antigravity and Muse Code checks use isolated stand-ins for the documented commands. The Electron driver in `scripts/qa/smoke-installed-comparison.mjs` uses `scripts/qa/fixtures/installed-comparison.mjs` for the agent protocols and `scripts/qa/installed-adapter-steps.mjs` for the desktop actions. The fixtures can write different implementations in separate Git checkouts. Branch review runs the same real Node test against each commit. These tests cover CoWork's behavior. They do not establish compatibility with a given release, sign-in or account entitlement.

`scripts/qa/smoke-agent-registry.mjs` adds agents from a stand-in registry in the desktop app and runs a session in one.

After building the desktop app, run each scenario separately in a disposable profile.

```sh
QA_COMPARE_PAIR=adapters node scripts/qa/drive-desktop.mjs scripts/qa/smoke-installed-comparison.mjs --sessions=1 --theme=warm --mode=light --size=1280x900 --shots=/tmp/cowork-adapter-launch
QA_COMPARE_PAIR=experimental node scripts/qa/drive-desktop.mjs scripts/qa/smoke-installed-comparison.mjs --sessions=1 --theme=calm --mode=dark --size=1280x900 --shots=/tmp/cowork-muse-launch
node scripts/qa/drive-desktop.mjs scripts/qa/smoke-agent-registry.mjs --sessions=0 --theme=calm --mode=light --size=1280x900 --shots=/tmp/cowork-agent-registry
```
