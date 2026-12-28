# Second opinion

Ask another connected model what it thinks of one reply in a session, without changing the model, the settings or the work of that session. Nothing runs by itself: each review starts with your click.

## Ask

1. Point at a reply and press the glasses icon under it. Or type `/second-opinion` in the message box, with a question after it if you like; that is about the latest reply.
2. Pick the reviewer. CoWork suggests the one you used last. The first time, it suggests a strong model from another provider than the session's own, because that one has other blind spots.
3. Say what it should look at, or leave it empty.
4. Press **Ask**. The line above the button says what is sent and to which provider.

One review runs at a time for each session. You can go on working meanwhile, and you can stop the review.

### Your own Claude Code as the reviewer

With [Claude Code turned on](claude-code-runtime.md), its models are in the reviewer list too, so a session in another model can get its view. It starts with reading tools only and gets no access to the web, to commands or to changing files; CoWork checks each read. The content goes to Anthropic through your own sign-in and counts against your Claude usage. It doesn't get the conversation, only what is listed below. It is refused when the session's access profile has folder or site rules, or when an administrator limits commands or the network, because a program outside CoWork's sandbox can't be held to those. You can ask it more or open a side chat about its answer, but such a review can't be forked.

## Read the answer

The answer opens beside the session: a verdict (**Agrees**, **Would change**, **Disagrees** or **Can't tell**), one sentence, and up to six points, each with the file and line it is about. **Not sure** marks a point that the reviewer did not confirm. An answer in another form is shown as it was written.

Tick the points you agree with and press **Send to session**. They go in as your message, or wait in the queue while the session is working. The session is told to check each point first, because a reviewer can be wrong, and to tell you what it did not follow.

You can ask the reviewer more in the box below. A line under the reply opens the review again later, also after a restart. When a file has changed since, the panel says so.

## What the reviewer gets

- your message that the reply answers, and the first message of the session
- the reply
- the names of the files that turn changed, and their differences from the last commit when the folder is a git repository
- tools to read, list and search files, within the session's access rules

It is not told which model did the work. It can't change files, run commands, open web pages, use connectors or remember anything, and it can't look at pictures or videos yet.

Changed files that look like secrets, lie outside the folder or go over the limit of 40 are left out, and the menu says how many. Text that looks like a key or password is removed from what CoWork sends at the start. The usual rules decide what the reviewer may read after that.

Deleting a session deletes its second opinions too.

A review uses the reviewer's own provider and is billed there, like any other message to it.

## Where it is not offered

Side chats, temporary sessions, bot conversations, live sessions and Mission Board work can't be reviewed.

## Implementation

| Area | File |
| --- | --- |
| Types, channels, reading the answer | `src/shared/second-opinion.ts` |
| Starting, listing, stopping, sending back | `src/electron/agent/second-opinion/service.ts` |
| The request to the reviewer | `src/electron/agent/second-opinion/prompt.ts` |
| Changed files and their differences | `src/electron/agent/second-opinion/changes.ts` |
| IPC | `src/electron/ipc/second-opinion-handlers.ts` |
| Menu, panel and line | `src/renderer/second-opinion/` |

A review is a hidden session of its own, stored like a side chat and marked by `agentConfig.secondOpinion`. It runs with `readOnlyExecution` and a fixed list of reading tools.

```bash
npx vitest run src/electron/agent/second-opinion src/shared/__tests__/second-opinion.test.ts \
  src/electron/ipc/__tests__/second-opinion-handlers.test.ts src/renderer/second-opinion
```
