# Child Sessions

Ask for a new session from inside one, in your own words: "open a new session and write the release notes", "do this in a separate session", "start one for each of these". The agent starts it right away with what it needs to know from your conversation. It runs next to the one you are in, and you can open it, talk to it, or leave it alone.

## In the conversation

A card appears where the session was started. It shows the title, the model it uses, a status dot and one line on how it is going: what it does now, what it needs from you, or what came out. Click the card to open the session.

The conversation you asked in does not wait. It says what it started and ends its turn. Work you handed over counts as the new session's: this one is not marked as failed because a file is written over there. A file you asked for that the new session was not told about is still expected here.

## In the sidebar

The new session is listed under the one it was started from. The chevron on the first session's row folds and unfolds its group, and the group sorts by its newest session. A child session that you pin, snooze or put in a section, or that works in another project, keeps its own row there.

## In the new session

It opens with **Started from** and the name of the first session, which takes you back, and then the task as the agent wrote it. **Context** holds what the agent passed on from your conversation, folded until you open it.

From there it is a normal session: write in it, stop it, rename it, fork it or archive it. It does not see the first conversation beyond its task and context, and it goes on if you archive or delete that one.

## What the agent may do

The agent uses the `start_session` tool. These rules are checked in the main process:

- **Only you can ask.** It works only in a turn that you started by typing or speaking. An automation, a message from another agent, or text in a file or on a web page cannot start one. For work the agent noticed by itself, it uses [suggested tasks](suggested-tasks.md), which wait for your click.
- **At most eight sessions per message**, and the same one is not started twice.
- **Same folder, unless you name another project.** The agent can start the session in another of your projects only when your message names it. For code changes it can give the session its own git worktree and branch. When the first session works in a worktree, the new one always gets its own, and changes that are not merged yet are not in it.
- **No more access than the first session.** The new session keeps its access profile and every limit: tools and connectors that are off, read-only and spending limits, and the computer it works on. It also keeps the untrusted sources the first session had read, and a model you pinned.
- **The task is the agent's words.** It never counts as text you typed, so the new session cannot start more sessions until you write in it.

Child sessions are different from sub-agents. A sub-agent is the agent's own helper for a part of its work and reports back to it. A child session is yours, and the first session does not wait for it or collect its result. Ask there how it went, and the agent can look it up.

Not available in bot conversations, side chats, temporary sessions, sub-agents and chats that come from a messaging channel, or in sessions run by an outside agent that you added.

## Where it is stored

The new session keeps the link in its settings (`startedFrom`), and the first one records a `child_session_started` event. There is no separate table. A fork does not keep the link. A workspace tool policy (`.cowork/policy/tools.monty`) can deny `start_session` for a workspace.
