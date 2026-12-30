# Release Notes 0.5.70

**Use the agents and subscriptions you already have, take a request all the way to a merged pull request, and find everything in fewer places.** This release also brings the first desktop app for Linux.

## The agents you already have

- **Claude Code.** Run a session in the Claude Code installed on your computer, with its own sign-in. You approve writes, commands and web requests, see your plan limits, and can steer it while it works. It is off until you turn it on. See [Running a session in your own Claude Code](claude-code-runtime.md).
- **Other agents.** Codex (through its ACP adapter), GitHub Copilot, Cursor, Grok Build, Kiro, Pi, Antigravity, OpenCode, Hermes Agent, Factory Droid and, as an experiment, Muse Code can run a session too. They work outside CoWork's sandbox and need **Full access**. Add them in **Settings > AI & Models > Agents**, or search the public registry there for more. See [Connected agents](connected-agents.md).
- **Continue a chat.** A chat you began in your own Claude Code, or in an agent you added, goes on in CoWork with its earlier messages. See [Continuing a chat](outside-chats.md).
- **Second opinion.** Ask another model to review a reply, then send back the points you agree with. See [Second opinion](second-opinion.md).
- **Plan limits.** When a session reaches your plan's limit, it can go on by itself after the reset, or on another model now. See [When a plan's usage limit is reached](providers.md#when-a-plans-usage-limit-is-reached).
- **Usage outside CoWork.** Usage Insights can also count the tokens, sessions and cost of Claude Code and Codex used elsewhere on your computer. It is off until you turn it on. See [Usage Insights](features.md#claude-code-and-codex-outside-cowork).
- **A one-page first start.** It offers the AI subscriptions already signed in on your computer, and **Find my projects** brings in the folders you work in. See [First-result onboarding](first-result-onboarding.md).

## From a request to a merged pull request

- **Work** has a **GitHub** tab with the open pull requests and issues of your projects, and starts a session from any of them.
- **Review a pull request** in CoWork: read its checks, discussion and changes, comment on lines, approve or request changes, and merge exactly the commit you see. See [Reviewing a pull request](pull-request-review.md).
- **Several repositories.** When a project folder holds more than one, a session can work on a branch in each, and you merge each on its own. See [Worktrees](worktrees.md#several-repositories-in-one-project-folder).
- **Compare 2 approaches** gives one prompt to two models or agents, each on its own branch, and lines up the results. See [Worktrees](worktrees.md).
- **Branch review** runs your check on the exact commit and points out branches that conflict.
- **Watch until it can merge** follows a pull request, asks the session to fix failed checks and conflicts, and tells you when it is ready.
- After the merge on GitHub, the finished checkout and local branch are cleaned up. See [After the merge](worktrees.md#after-the-merge).
- **Open in** takes a file, session or project to your code editor.
- **Phone screen.** Keep an iPhone simulator, an Android emulator or a connected Android phone beside a session, and use it there. It needs Xcode or Android's `adb`; agents get no access through it. See [Phone screen](phone-screen.md).

## Simpler screens

- **Settings** has 18 pages instead of 29, and its search finds single settings. **Keyboard shortcuts** can be changed.
- **Library** opens on the files your sessions made, in every project.
- The icon rail is the one place to switch screens, and Home and Build share one message box.
- A running session says each thing once, finished answers and Work rows show less around them, and the window can be as small as 680 × 560.
- **Sessions.** [Edit a message and run it again](getting-started.md#editing-a-message-you-sent), [snooze a session](getting-started.md#snoozing-a-session), or [open it in its own window](getting-started.md#a-session-in-its-own-window). **⌥↑** (**Alt+↑**) brings back earlier messages.

## Interactive screens from connectors

A connector can show its own page in the conversation, such as a ticket board or a form, and you work in it directly, with any model. The page runs in a sandbox and asks under the same permissions as the agent before it changes something. See [Interactive screens](connector-screens.md).

## Linux desktop app

A `.deb` for Ubuntu and Debian and an `.rpm` for Fedora, both 64-bit and with in-app updates. Linux has no built-in sandbox for shell commands, so read what that means before you start: [Linux Installation](linux-installation.md).

## More computers

- **GPU machines.** Tasks can run renders, simulations and training on a machine you rent or own, over SSH. CoWork asks before a task uses it, and the jobs survive closing the app. See [Cloud GPU machines](cloud-gpu.md).
- **Device runs and team rooms.** Split work across computers you have paired. See [Remote access](remote-access.md#run-tasks-across-devices).

## Results you can trust

- Finished work is much less often reported as failed or "Partly done", and work that doesn't do what you asked is no longer reported as completed.
- Every message and answer stays in the conversation, also a very short one or one that repeats an earlier one.
- Bots that work in their own folder start their scheduled and other unattended runs again. Since 0.5.65 those runs stayed queued.
- A command left running in the background no longer blocks the rest of a task. This affected 0.5.65 and 0.5.66.

## Security

- **Shared sessions.** A window that accepted a session invite could do things only the owner may, such as change permissions or see private sessions. It now reaches only what the shared session needs. If you invite people to sessions, update.
- **Auto-approval.** Words in a request, such as "from scratch", no longer turn on autonomous mode or auto-approve commands.
- **Skills.** A ClawHub skill now installs from the author you picked, and an imported skill can't pass for one from ClawHub.

The [changelog](changelog.md) lists everything, including fixes.

## Upgrade notes

- **Claude subscription tokens.** CoWork no longer accepts `sk-ant-oat...` tokens and deletes a saved one. Revoke it in your Anthropic account, then add an API key or turn on Claude Code. See [Claude subscription tokens](providers.md#claude-subscription-tokens).
- **Moved settings.** Your settings are unchanged, but many are on another page. Type a name in the Settings search to find them. **Add tools** is now the first tab of **Settings > Tools & Integrations**.
- **Bots.** Schedules that did nothing since 0.5.65 run again from their next time, so turn off the ones you no longer want in **Automations**. Runs that already got stuck are not started again: start them yourself or cancel them.
- **Unattended runs.** If a script relied on the wording of its request to run commands without asking, turn that on yourself with `cowork tools auto-approve run_command on`. See the [CLI guide](cli.md).
- **Removed tools.** `scrape_page` and the other scraping tools, which never worked, are gone. Skills that named them use `web_fetch` and the browser.
- **Groq.** `llama-3.1-8b-instant` and `llama-3.3-70b-versatile` were shut down for free and developer accounts. Settings offers a replacement if you saved one of them.
- **Your data.** The first start adds two tables for connector screens and one column for sessions that work in several repositories. Your existing data is not converted.
- Coming from 0.5.64 or earlier? Read the [upgrade notes for 0.5.65](release-notes-0.5.65.md#upgrade-notes) first.
