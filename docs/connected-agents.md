# Running a session in another agent

CoWork OS can run a session in Codex ACP, Antigravity, Muse Code (experimental), OpenCode, Hermes Agent or Factory Droid. The installed program uses its own sign-in, models, settings and tools. CoWork shows the answers, commands, files and questions the program reports.

CoWork talks to the agent over the [Agent Client Protocol](https://agentclientprotocol.com). For Claude Code, see [Running a session in your own Claude Code](claude-code-runtime.md), which works differently.

## Read this first

- **The agent runs outside CoWork's sandbox.** It has your own rights on this computer.
- **The agent decides itself what it asks about.** CoWork answers those questions by your permission rules. It can't see or stop what the agent doesn't ask about. OpenCode, for example, asks about little unless its own configuration says so.
- **So an agent works only with Full access**, and only on messages you send yourself in the desktop app.
- Usage counts against the agent's own account, not against a provider you set up in CoWork. Whether you may use that account this way is between you and its provider.

## Set it up

1. Install a supported program and sign in with it. CoWork doesn't download, bundle or update these programs. Check the [required command](#what-cowork-starts) for your version.
2. On first start, choose **Review programs** under **Installed programs**. Later, open **Settings > AI & Models > Agents** and choose **Refresh programs** if needed. Discovery only finds the executable. It cannot verify your plan, account or the program's support for this protocol.
3. Choose **Add** beside the program. CoWork starts it in an empty folder and asks for its version, available models and account status. No task is sent. If sign-in is required for Codex ACP, Antigravity or Muse Code, use the program in your own terminal, then choose **Check again** in Settings. Other agents can offer a sign-in command or browser flow.
4. Choose **Open workspace** if prompted. In New session or Build, open the model menu and choose the agent beside the providers, then one of its models. **Shift + Down** on the model button opens the full list. **Default** leaves the choice to the agent. Options such as reasoning effort appear when the agent offers them.
5. Choose **Full access** in the access menu (the shield). CoWork never switches it for you.

Your draft keeps the agent you picked. The list of models comes from the last check. Choose **Check again** to refresh it.

In a Git repository, [compare two approaches](worktrees.md#start-from-a-session-or-build) from New session or Build. Choose an added agent for either branch and a second program or configured model for the other. Both branches start at the same commit and share the access profile you select. An added agent still requires **Full access**. Supply the same check command for both branches. After an installed program finishes, open **Branch review** and choose **Run checks** for that revision. Repeat for the other branch. A completed agent turn alone does not establish that the check passed.

You can add the same agent more than once and give each its own name. Only OpenCode, Hermes Agent and Factory Droid offer **Environment variables** for an individual agent, such as an API key or another profile folder. The values are stored encrypted, go only into that agent's own environment and are never shown again. Variables that change which program or library is loaded, such as `PATH`, `NODE_OPTIONS` and `DYLD_INSERT_LIBRARIES`, are refused. Adding another copy of Codex ACP, Antigravity or Muse Code does not create another account.

**Turn off** refuses new turns at once, also in existing sessions, and ends what the agent is doing. **Remove** also deletes its variables from CoWork. Neither touches the agent's program or account.

## Changing the model or the agent of a session

Open the model menu under the message box:

- **Model** changes the agent's model or options from your next message.
- **Use another provider** moves the session to one of your providers. Your next message sends it the conversation, and CoWork's own agent goes on with the access the session has.
- A session on one of your providers, or in another added agent, can move to an agent the same way. The agent then starts a new conversation with the text of the earlier messages, shortened from the start when it is very long, but not what tools returned.

While the session is working, a switch is refused. Sessions in Claude Code, bots, teams, sub-agents and side chats can't move to an agent.

## What CoWork starts

| Agent | Command |
| --- | --- |
| [Codex ACP](https://github.com/agentclientprotocol/codex-acp) | `codex-acp` |
| [Antigravity CLI](https://antigravity.google/docs/ide/extensions/acp/) | `agy acp` |
| [Muse Code](https://meta-models.github.io/muse-code-sdk/next/guides/editors-acp/) (experimental) | `muse acp` |
| OpenCode | `opencode acp` |
| Hermes Agent | `hermes acp` |
| Factory Droid | `droid exec --output-format acp` |

**Codex ACP** requires the separately installed Agent Client Protocol adapter. It bundles a compatible Codex app server. CoWork omits the optional `CODEX_PATH` override. The ordinary `codex` command can appear as an installed helper for [delegated work](acp-acpx-integration.md). It does not satisfy the direct session check. A ChatGPT provider connection in CoWork is a separate choice.

**Antigravity** requires a CLI version that supports `agy acp`. **Muse Code** offers experimental ACP. The command can change or disappear, and some releases or configurations disable it. Check availability with `agy acp --help` or `muse acp --help` in your terminal. CoWork does not pass extra trust flags or enable unavailable features.

The commands are fixed in the app. The window can only name one of these agents, never a command. CoWork looks for the program on your `PATH`, in the folder of the agent's own installer and in the usual folders of package managers. A program inside any of your CoWork workspaces is ignored, so a repository can't plant its own. CoWork does not verify the program's signature.

The program starts without a shell, in the session's folder, with your environment and the variables you saved for it. `COWORK_*` variables are left out. CoWork offers it no MCP servers and no file or terminal access of its own.

After a turn the program stays for ten minutes, because some take long to start, with at most four of them waiting. After that, or after a restart of the app, CoWork continues the conversation by its id. If the agent no longer has it, a new one starts and CoWork says so.

## What the agent asks

| The agent asks to | CoWork |
| --- | --- |
| Run a command | Refuses one on the blocked list. Otherwise your permission rules answer |
| Read or search in the session's folder | Allows it |
| Read outside it, or write, change, move or delete a file | Refuses protected places and credential stores. Otherwise your permission rules answer |
| Open a web page | Refuses an address your network settings don't allow. Otherwise your permission rules answer |
| Do something CoWork can't recognize | Always asks you, also in Full access |

In Full access your permission rules usually allow without a card. A rule that denies or asks still counts, and so do the few actions that need consent in every profile. A question that nobody answers within 15 minutes counts as a no, and so does a dismissed card.

CoWork says yes to one action at a time. It never picks an agent's "always allow", because the agent would then stop asking. An agent's own mode is shown nowhere and left as it is, because some modes ask less.

## Who can start it

Only you, in the desktop window. Each message you send allows one turn. CoWork refuses an agent for scheduled tasks, bots, message channels, the browser app, remote and headless callers, sub-agents, autonomous, team and temporary sessions, and chat-only, planning and read-only sessions.

If the app closes during a turn, the session waits as interrupted until you press **Resume**.

CoWork's suggested replies, automatic titles and icons, and the watchdog's progress check don't send such a session to a model. Memory treats it like any other session: if memory is on, notes from it can be shortened by the model provider you set up in CoWork.

## Limits

- A message you send while the agent works waits until the turn is done.
- CoWork shows no plan limits or context size for an agent.
- The agent keeps its own history. Deleting a session in CoWork does not delete it there, and a check can leave an empty conversation behind when the agent can't delete one.
- Agents that an agent of CoWork starts by itself still use [acpx](acp-acpx-integration.md).

## What was tested

OpenCode 1.18 was run for real on macOS: a command, a new file, a restart of the app in between, and a switch to another provider. Hermes Agent connected and continued a conversation, but no tool call was tried. Factory Droid was asked only whether it is signed in. Windows and Linux were not tried.

The automated tests are in `src/electron/agent/connected-agents/__tests__/`, `src/electron/agent/__tests__/executor-connected-agent.test.ts`, `src/electron/ipc/__tests__/connected-agent-handlers.test.ts` and `src/renderer/components/__tests__/connected-agents-ui.test.ts`.

The Codex ACP, Antigravity and Muse Code checks use isolated stand-ins for the documented commands. The Electron driver in `scripts/qa/smoke-installed-comparison.mjs` uses `scripts/qa/fixtures/installed-comparison.mjs` for the agent protocols and `scripts/qa/installed-adapter-steps.mjs` for the desktop actions. The fixtures can write different implementations in separate Git checkouts. Branch review runs the same real Node test against each commit. These tests cover CoWork's behavior. They do not establish compatibility with a given release, sign-in or account entitlement.

After building the desktop app, run each scenario separately in a disposable profile.

```sh
QA_COMPARE_PAIR=adapters node scripts/qa/drive-desktop.mjs scripts/qa/smoke-installed-comparison.mjs --sessions=1 --theme=warm --mode=light --size=1280x900 --shots=/tmp/cowork-adapter-launch
QA_COMPARE_PAIR=experimental node scripts/qa/drive-desktop.mjs scripts/qa/smoke-installed-comparison.mjs --sessions=1 --theme=calm --mode=dark --size=1280x900 --shots=/tmp/cowork-muse-launch
```
