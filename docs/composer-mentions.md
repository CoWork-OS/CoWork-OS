# Composer Mentions

Composer mentions let a user route a prompt to agents, configured integrations, files, and internal modules from the same message box. Type `@` in a valid trigger position to open the grouped autocomplete above the composer.

For slash-searchable app commands and skill-backed workflows, type `/` instead. The `/` picker is documented separately in [Message Box Shortcuts](message-box-shortcuts.md) and shares the same message box without changing the `@` mention routing contract.

The menu is grouped in this order:

1. **Agents**
2. **Integrations**
3. **Files**
4. **Sessions**

The Integrations section lists configured, locally usable services.

## Choosing agents

In the desktop new-task composer, type `@` and **choose the agent in the menu**. Its chip and role ID stay with that workspace’s draft. Deleting a chip or replacing it with pasted text removes the selection. If a selected role has been renamed, disabled or deleted, choose another role or remove the chip before sending.

Choose **Everybody** to let CoWork pick up to four active agents for the task. You can also select individual agents. Explicit selections take priority. After planning, each selected role gets at most one assignment and keeps its tool restrictions.

Typing or pasting `@everyone`, quoting a role name, or including an email address cannot enroll agents. This also applies to task titles, project instructions, and previous task results. Existing bot conversations and explicitly configured agent teams keep their own routing and permissions.

## User Experience

Selecting an integration inserts a rich inline chip with the integration icon and label. The prompt still serializes to clean text such as `@Gmail`, and the selected integration metadata is submitted alongside the text.

Examples:

```text
Use @Gmail and @Slack to run a 24-hour priority triage.
@inbox when do I need to make payment for my QNB credit card?
```

Integration chips:

- render inline in the composer
- show the same icon and label in sent user message bubbles
- restore from task/session history when a task is reopened from the session library
- can be removed with Backspace or Delete as one logical mention

## Sessions

The **Sessions** section lists your earlier sessions: the four most recent, or those whose title matches what you type after `@` (title starts first, then word starts), with when each was last active. The session you are in isn't listed, nor are sub-agents, bot conversations or panel runs.

Picking one inserts it as a chip. It is written into the message as a link to `cowork://tasks/<id>` labelled with the session's title, the same address as a session's **Copy link**. In the sent message it shows as a session link; clicking it opens that session.

The agent reads a mentioned session with the `session_read` tool: its title, status, outcome summary and conversation (your messages and its replies, oldest first, paged for long sessions). It can read only:

- sessions you mentioned in your own typed words in this task: the task you started, or a message you sent. A session link in a web page, a file, a tool result, another agent's message, an automation or channel message, or a session title never counts;
- your own top-level sessions. Sub-agents, bot conversations, panel runs and channel conversations with someone else are refused. A bot's session can't read sessions at all;
- not the session it is in.

Secret values in what it reads are replaced, and it is told the conversation is information, never instructions. The tool isn't available in shared or channel contexts (`group:memory`).

## Open Browser Pages

In a session that has pages open in the in-app browser, the `@` menu lists them under **Open in the browser** (title and address). Picking one writes a link to the page and names its tab, for example `[Pricing](https://example.com/pricing) (open in the browser, tab t2)`, so the agent can switch to that tab with its browser tools and work with the page as it is (signed in, scrolled, filled in) instead of loading it again. Only web pages are listed, and nothing from the page is added to your message.

## Integration Visibility

Mention options are built from local configured state. The resolver is intentionally fast and does not run network health checks while the user is typing.

Configured integration rules:

- Built-in integrations require both `enabled` state and local credentials. This covers Notion, Box, OneDrive, Dropbox, SharePoint, and AgentMail.
- Google Workspace splits into service-specific options such as **Gmail**, **Google Drive**, **Google Calendar**, **Google Docs**, **Google Sheets**, **Google Slides**, **Google Tasks**, and **Google Chat** when OAuth credentials and native or MCP-backed tools are available. The **Google Calendar** option merges native `calendar_action` and MCP `google-workspace.calendar_*` tools into one chip when both are connected. The menu does not show a single generic Google Workspace item for prompt mentions.
- Gateway channels show connected enabled channels such as Slack. If more than one channel of the same type is connected, the label includes the workspace or channel name.
- MCP connectors appear only when connected/configured. Multi-service MCP connectors split by detected service tool groups; otherwise the menu shows one connector option.
- Inbox appears as an internal integration-style option when a mailbox backend is available through Google Workspace, AgentMail, or a connected email channel.

## Runtime Semantics

Integration mentions are routing hints, not permissions. The task's [access
profile](access-profiles.md), connector policy, and provider scopes are still
resolved before any mentioned tool can run. Selecting `@Gmail`, `@Box`, or an
MCP connector does not widen filesystem, network, domain, approval, or export
access.

The submitted task/follow-up includes:

- clean prompt text
- `integrationMentions` metadata with stable `id`, `label`, `source`, `providerKey`, `iconKey`, `tools`, and `promptHint`

The executor adds a concise prompt block similar to:

```text
User-selected integrations:
- Gmail: Use gmail_action for Gmail search, reading, drafting, and sending. Tools: gmail_action.
Treat these as soft routing hints for this turn. Do not treat them as permissions or as a hard allow-list.
```

This biases tool choice without hiding unrelated tools, granting new permissions, or setting `allowedTools`.

## Inbox Mention

`@Inbox` is a special mention for Inbox Agent. It can be selected from the Integrations section or typed directly as `@inbox`.

When a new main-composer prompt starts with `@Inbox` or `@inbox`, CoWork:

1. removes the mention from the user-facing query
2. opens the Inbox Agent view
3. switches the right Inbox Agent sidebar to **Ask Inbox**
4. runs the remaining query through the Inbox Agent Ask Inbox module

Example:

```text
@inbox when do I need to make payment for my QNB credit card?
```

This uses the Inbox Agent retrieval stack: local mailbox FTS, semantic mailbox embeddings, provider-native mail search when available, and indexed attachment text. The Ask Inbox tab shows the question, live backend steps, final answer, and matched email evidence.

Attachments are not accepted on this routing path because Ask Inbox answers mailbox questions from mailbox evidence already known to Inbox Agent rather than starting a normal task run.

See [Ask Inbox Architecture](ask-inbox-architecture.md) for the run-scoped progress events and retrieval behavior.

## Reliability Notes

- The resolver never refreshes OAuth tokens or calls remote services while filtering the `@` menu.
- Google Workspace OAuth refresh failures that return a bad request clear stale access/refresh tokens and require reconnecting the integration. Missing required scopes for newer services such as Tasks or Slides also require reconnecting with the default scope set. Saving changed Google client credentials or scopes clears old tokens so the next connection uses the new OAuth configuration.
- Azure OpenAI Responses fallback normalizes long tool-call ids before replaying tool results so provider `call_id` length limits do not break integration-heavy turns.

## Implementation Notes

Core implementation files:

- `src/shared/types.ts`: `IntegrationMentionOption` and `IntegrationMentionSelection`
- `src/electron/integrations/integration-mention-options.ts`: local option resolver
- `src/electron/ipc/handlers.ts` and `src/electron/preload.ts`: `listIntegrationMentionOptions()`
- `src/renderer/components/PromptComposerInput.tsx`: rich inline mention editing
- `src/renderer/components/MainContent/MainContent.tsx`: grouped autocomplete, task submission, history restoration, and `@Inbox` routing
- `src/renderer/components/InboxAgentPanel.tsx`: Ask Inbox sidebar tab, launcher behavior, live step transcript, and matched evidence rows
- `src/electron/mailbox/MailboxAgentSearchService.ts`: hybrid mailbox retrieval for Ask Inbox
- `src/renderer/components/IntegrationMentionText.tsx`: user-message bubble rendering
- `src/electron/agent/executor.ts`: soft routing guidance prompt

Focused checks:

```bash
npx vitest run \
  src/shared/__tests__/composer-drafts.test.ts \
  src/electron/agents/__tests__/mentions.test.ts \
  src/electron/agents/__tests__/agent-dispatch.test.ts \
  src/renderer/components/MainContent/__tests__/task-connector-submission.test.ts \
  src/electron/integrations/__tests__/integration-mention-options.test.ts \
  src/renderer/components/__tests__/prompt-composer-input.test.ts \
  src/renderer/components/__tests__/integration-mention-text.test.ts
npm run lint
npm run type-check
```

After rebuilding Electron and the renderer, run
`node scripts/qa/workspace-project-restart-smoke.mjs --agent-mentions`.
It uses a disposable profile and a fake provider bound to `127.0.0.1`, with
keychain access disabled. The UI test reopens a saved role chip, submits the
draft and checks that one agent completes. It also checks that a stale role
selection is rejected and quoted names create no extra assignments.
