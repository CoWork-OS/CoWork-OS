# Continuing a chat from Claude Code or another agent

A chat you began in a terminal, an editor or the program's own app can go on in CoWork, with its earlier messages and in the same folder. It stays the same conversation in the program, so you can also go back.

It works for your own [Claude Code](claude-code-runtime.md) and for the [agents you added](connected-agents.md), such as Codex or OpenCode, in the desktop app.

## Continue a chat

1. Open the list in one of these ways:
   - press **Cmd+K** (**Ctrl+K** on Windows and Linux) and type `continue a chat`
   - choose **Continue a chat…** in a project's **…** menu in the sidebar, which shows only the chats of that project
   - in a new session that is set to Claude Code or an agent, open the model menu and choose **Continue a … chat**
2. Pick the program if there are several, and search by title or folder.
3. Choose the chat. CoWork opens it as a session. If its folder isn't a project yet, it becomes one.
4. Write your next message. Nothing runs and nothing is sent before that.

A chat marked **In CoWork** already has a session here; choosing it opens that session. Sessions that began in CoWork are not in the list.

**Open in another window** marks a chat that is open in a running Claude Code. Close it there before you write in CoWork. Otherwise both go on from the same point, and neither sees what the other adds.

## What you need

| Program | First |
| --- | --- |
| Claude Code | [Turn it on](claude-code-runtime.md#set-it-up) in **Settings > AI & Models > Claude Code** |
| Codex | [Add Codex](connected-agents.md#set-it-up) in **Settings > AI & Models > Agents** |
| Other agents | [Add the agent](connected-agents.md#set-it-up). It must be able to list its chats; CoWork says so when it can't. Agents run only with **Full access**, and CoWork asks you before it opens the first chat. [Codex](connected-agents.md#ask-for-approval-with-codex) and [OpenCode](connected-agents.md#ask-for-approval-with-opencode) also work with **Ask for approval** |

## What the session shows

You see what you and the program wrote. What its tools read, ran or returned is not copied, but the program still has it.

- At most the newest 200 messages are shown. CoWork says so when there are more.
- Text that looks like a key or password is removed from the copy.
- Some agents can continue a chat but not repeat its messages. The session then starts with a note instead.
- If you later move the session to [another provider](claude-code-runtime.md#set-it-up), that provider gets the messages shown here, shortened from the start when they are very long.

## What CoWork reads

CoWork reads nothing until you open the list, and then only for the program you look at.

- **Claude Code**: its own records on this computer, in `~/.claude/projects` or the folder in `CLAUDE_CONFIG_DIR`. For the list, CoWork reads the beginning and the end of each record. It reads the messages of a chat only when you choose it. To mark open chats it reads the notes in `~/.claude/sessions`.
- **Agents**: CoWork starts the agent and asks it for its chats. To show the messages it starts the agent in the chat's folder. No message is sent to a model, and anything the agent asks to do meanwhile is declined.

CoWork never changes or deletes these records. The list itself stays on this computer. A session you make from a chat is stored like any other session, so [memory](claude-code-runtime.md#what-cowork-reads-and-what-it-does-not) treats it like one too. Deleting the session does not delete the chat in the program.

Not listed are chats whose folder is gone or temporary, chats without an answer or without a message of yours, and runs that a script started. CoWork lists the newest 500.

[Usage Insights](features.md#claude-code-and-codex-outside-cowork) counts what happened before you continued as outside CoWork, and everything after that as CoWork's.

## Implementation

| Area | File |
| --- | --- |
| Types, channels, limits | `src/shared/outside-chats.ts` |
| Which programs, listing, opening | `src/electron/outside-chats/OutsideChats.ts` |
| Claude Code's records | `src/electron/outside-chats/claude-chats.ts`, `src/electron/outside-chats/open-claude-chats.ts` |
| Asking an agent | `src/electron/outside-chats/agent-chats.ts` |
| IPC, only for the owner in the main window | `src/electron/ipc/outside-chat-handlers.ts` |
| The dialog | `src/renderer/components/ContinueChat/` |

The window names a program and a chat's id, never a file, folder or command. The session's log keeps the program's id for the conversation, where the usual runner looks for it.

```bash
npx vitest run src/electron/outside-chats src/electron/ipc/__tests__/outside-chat-handlers.test.ts \
  src/electron/agent/__tests__/daemon-session-from-chat.test.ts src/renderer/components/ContinueChat
```

`scripts/qa/smoke-outside-chats.mjs` does it in the desktop app with stand-ins for Claude Code and Hermes Agent; see [Live checks](live-checks.md).
