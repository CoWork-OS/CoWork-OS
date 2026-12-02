# Inbox Agent

Inbox Agent is CoWork OS's local-first, agent-assisted email workspace. It is designed to be more than a mailbox viewer: it keeps recent mail cached locally, syncs in the background, classifies work into action lanes, lets you reply or forward like a normal email client, and turns important threads into tasks, automations, Mission Control issues, and relationship memory.

The current product shape is:

- **Classic inbox remains available** as the familiar three-pane mailbox.
- **Today mode is the agent-first working mode** for deciding what needs attention now.
- **Agent and Ask share the right side panel** so thread actions, mailbox questions, live agent steps, answers, and evidence stay close to the message. The panel can be hidden from the reader toolbar; in narrow windows it slides over the reader.
- **`@Inbox` from the main composer routes mailbox questions into Inbox Agent** without starting a normal task run.
- **Provider state is authoritative** for read/unread and supported server actions; the local database is the cache plus agent metadata.

Inbox reads, attachment extraction, drafts, sends, forwards, and linked-channel
actions remain subject to the task's [access profile](access-profiles.md),
provider scopes, and approval/export rules. Mailbox access or an `@Inbox` route
does not grant command tools, broader filesystem access, or unrestricted
external sending.

## What It Does

Inbox Agent helps you move from "read everything" to "act on what matters":

- sync Gmail and IMAP/SMTP mail into a local encrypted cache, then keep it fresh with background autosync
- classify threads into `Unread`, `Needs reply`, `Suggested actions`, and `Open commitments`
- group the current inbox into Today lanes: `Needs action`, `Dates & plans`, `Good to know`, and `More to browse`
- classify practical domains such as travel, packages, receipts, bills, shopping, newsletters, work, personal, and finance
- keep `Inbox`, `Sent`, and `All` views separate so outbound mail does not clutter received mail
- make unread mail visually distinct and update read/unread state through the provider when capability is available
- ask mailbox questions through Ask Inbox, with hybrid local/provider retrieval, live run steps, attachment-aware evidence, and matched email provenance
- generate AI summaries and AI reply drafts, while keeping drafts editable before send
- send a manual reply, reply-all, or forward without requiring an AI-generated draft
- extract commitments, edit commitment details, and mark already-handled threads done
- roll up noisy senders into a sender cleanup center
- show attachment chips and fetch/extract attachment text only on demand
- resolve contact identities across email, Slack, Teams, WhatsApp, Signal, iMessage, and CRM-linked handles
- reply via a linked non-email channel when that channel is a better target
- hand off a thread into Mission Control as a company issue and wake the recommended operator
- create inbox automations, reminders, scheduled review patrols, and Gmail forwarding automations
- emit mailbox events into Knowledge Graph, Heartbeat, triggers, playbooks, Mission Control, and daily briefings

## Core Surfaces

| Surface                 | Current Behavior                                                                                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Classic layout          | One canvas split into the thread list, the reader, and the Agent side panel.                                                                                           |
| Today layout            | Groups current threads into `Needs action`, `Dates & plans`, `Good to know`, and `More to browse`. Switch layouts under **Filter**.                                    |
| Triage tabs             | `Primary`, `Later`, and `Archived` under the search box, each with its count (Inbox only; see [Triage tabs](#triage-tabs)). **Unread only** sits beside them.         |
| Mailbox menu            | The list title (`Inbox ▾`) switches between `Inbox`, `Sent`, and `All mail`, and between accounts when more than one is connected.                                     |
| Filter                  | One button for category (priority, calendar, follow-up, promotions, updates), focus (needs reply, suggested actions, open commitments), topic, sort, layout, and Reclassify backlog. It shows how many filters are on and can clear them. |
| Thread rows             | Sender, message count, time, subject, and snippet, with an unread dot and quiet tags (needs reply, high/critical, sensitive, cleanup, attachments, account). The row's `…` menu has Create task and the triage moves. |
| Reader                  | Toolbar actions (archive, trash, read state, snooze, mark done or Move to Primary, reply, forward, Create task, Draft reply), summary, compose, AI draft, attachments, and the conversation. **Remind me tomorrow** is in the `…` menu. |
| Agent tab               | Next step, prep thread, extract todos, schedule, refresh intel, handoff, rules, auto-forward, label similar, suggestions, commitments, quick replies, and automations. |
| Ask Inbox               | Right-sidebar chat for mailbox questions. Shows the question, live agentic steps, final answer, and matched email evidence with source labels.                         |
| Sender cleanup          | Ranks noisy senders by recent volume, cleanup candidates, read/action rate signals, and estimated weekly reduction.                                                    |
| Sync status             | The list footer shows sync state; open it for accounts, folders, drafts, queued and failed actions, capabilities, provider backends, and Sync now.                     |
| Mission Control handoff | Turns a thread into a company issue with mailbox evidence and an operator wake-up.                                                                                     |
| Research rail           | Shows contact identity, linked channels, relationship timeline, recent subjects, and preferred channel hints.                                                          |

## Normal Email Client Actions

Inbox Agent supports direct email handling in the selected thread:

- **Reply** opens a manual composer with the latest inbound sender prefilled.
- **Reply all** includes the latest inbound sender plus other non-self recipients.
- **Forward** opens a manual composer with a forwarded-message block and no prefilled recipient.
- **Cc/Bcc** are supported in the manual composer.
- **Send** routes through the connected provider path: Gmail API for Gmail, AgentMail reply-all for AgentMail replies, and SMTP for IMAP/SMTP accounts.
- **AI draft send** sends the edited subject/body visible in the draft card, not the original generated text.
- **After send**, reply-needed state and the draft card are cleared for replies. Forwarding does not mark the original thread as handled.

Current compose boundary:

- The replacement-grade compose/outbox schema and IPC APIs exist for provider-backed drafts, scheduled send, undo send, and queued sends.
- The visible thread-level manual composer currently sends directly through the existing provider path.
- Sent compose drafts wait in the outbox for the send delay (30 seconds by default), then go out through the provider on the outbox's next pass (every 30 seconds). A failed send is retried, up to five attempts. A draft that is already queued or being sent can't be sent a second time. **Undo send** returns the draft to editing until the outbox picks the send up; undoing a failed send keeps the draft so it can be fixed and sent again.

## Read, Unread, Done, And Commitments

`Unread` is a provider-backed message state. When supported, `Mark read` and `Mark unread` update the server mailbox, then reconcile local cache state. Gmail requires the Gmail modify scope for read-state changes.

`Needs reply` is an agent classification. It can be cleared when:

- you send a reply from Inbox Agent
- you use `Mark done` after handling the thread elsewhere
- the thread is reclassified and no longer needs a reply

`Open commitments` are extracted follow-up items, not the same thing as unread mail. If a commitment was already handled, use `Mark done` on the thread or update the commitment state in the commitments section.

`Mark done` also moves the thread to **Archived**, in CoWork only: nothing changes on the mail server.

## Triage tabs

The Inbox list has three tabs. They are defined on state the mailbox already keeps:

- **Primary**: threads shown in the inbox that have no pending snooze.
- **Later**: threads shown in the inbox with a pending snooze (a queued snooze action whose time has not come). **Snooze** puts a thread off until 9:00 tomorrow; it returns to Primary then, or at once with **Move to Primary**, which undoes the snooze.
- **Archived**: threads hidden from the inbox: archived, cleaned up in CoWork, or marked done. Trashed threads are left out. **Move to Primary** shows a thread in the inbox again (mail archived on the server stays archived there), and a new message brings it back on its own.

Counts cover the selected account and ignore the other filters. The tabs apply to the Inbox view; Sent and All mail list everything.

## Create task

**Create task** (reader toolbar or a row's `…` menu) starts a session for the email and says so beside the button, with **Open**. A second click opens the same session instead of starting another; the email records which session came from it.

The email is untrusted: the main process builds the session's first prompt from the mailbox, never from text the renderer sends. The prompt asks for help with the email, then quotes it under the untrusted-content banner, every line prefixed with `>` between EMAIL markers (other line separators are turned into line breaks and invisible format characters are removed), so nothing in it reads as an instruction. For a sensitive email the subject and body are left out. The session is titled `Email from <sender address>`, never with the subject. It is not marked as typed by you, so it gets no admin-only tools. Its task record lists the mailbox thread as an untrusted source, and the run is tainted with it from its first model call, also when it waits in the queue or resumes after a restart. At most three tasks can be starting from email at once, and ten a minute. Create task is not available in the browser version of the app.

## Reply drafts on Today

In the Calm theme, Today can draft replies to mail that needs one. It is off until you turn it on from the **Draft replies to mail that needs you?** card, which appears when mail is connected and something needs a reply (**Not now** hides it for two weeks).

- While the app is open, CoWork drafts up to three replies a day, highest-priority threads first, using your AI model. It skips handled threads, threads you already answered, threads flagged as sensitive, no-reply senders, and promotions and updates.
- Each draft is an ordinary compose draft. Its card shows the whole reply, every recipient's address, and any copies or attachments.
- **Send** puts the reply in the outbox. Until it goes out, the handled row (or a **Sending** card) offers **Undo**, which brings the reply back as a draft to edit or send again.
- **Edit** changes the reply's text right on the card. Recipients and subject are edited in the mailbox compose view.
- If the send fails, the card says why: **Retrying** while the outbox tries again (with **Cancel send**), then **Not sent** with **Send again**.
- A reply is marked **Out of date** when a newer message arrives in its thread after it was drafted.
- **Discard draft** removes the draft and doesn't draft that thread again for two weeks. **Stop drafting replies** turns the feature off; drafts already made stay until you send or discard them.

Nothing is sent without your click. The model has no tools when it drafts, and the thread is passed to it as data.

## Autosync And Local Cache

Inbox Agent loads cached mail immediately on startup and refreshes in the background. Autosync runs periodically while the app is open and syncs a bounded recent batch so the inbox behaves more like a normal mail client without blocking the UI.

Sync principles:

- provider state is the source of truth for read/unread, archive/trash, sent mail, and supported labels/folders
- local state stores cached message content, classification, Today/domain buckets, summaries, commitments, drafts, attachment metadata, and automation state
- ordinary listing is never blocked by attachment text extraction or LLM classification
- the UI can show "syncing", queued, failed, and reconnect states separately from cached mail

## Ask Inbox From The Main Composer

Inbox Agent can be invoked directly from the normal task composer with `@Inbox`. You can either select **Inbox** from the Integrations section of the `@` menu or type the raw lowercase form.

Example:

```text
@inbox when do I need to make payment for my QNB credit card?
```

When the prompt starts with `@Inbox` or `@inbox`, CoWork strips the mention from the query, opens Inbox Agent, switches the right sidebar to **Ask Inbox**, and runs the remaining text there. This path uses the mailbox retrieval stack and mailbox evidence instead of the normal task executor.

Current boundary: attachments are not accepted on the `@Inbox` Ask Inbox route because the request is answered from mailbox evidence and indexed attachment text already known to Inbox Agent.

See [Composer Mentions](composer-mentions.md) for the shared `@` autocomplete behavior and integration-chip metadata contract.

## Ask Inbox Sidebar

The right Inbox Agent sidebar has two tabs:

- **Agent** for actions on the selected thread
- **Ask** for mailbox questions, live steps, answers, and evidence

Submitting a question in the **Ask** composer (or picking an example question) creates a run, appends the question, and streams run progress. The composer stays pinned at the bottom so follow-up questions continue in the same mailbox context.

Ask Inbox runs are session-local for now. They are not persisted across app restarts.

The visible step feed reflects backend work, including:

- classifying whether the prompt is a question or an action request
- planning mailbox search
- searching local FTS
- searching the local semantic mailbox index
- searching provider-native Gmail or Outlook/Microsoft Graph routes when available
- extracting or reading attachment text when relevant
- shortlisting and reading evidence
- generating an answer or creating reviewable drafts
- completion or error

Ask progress uses transient `mailbox:askEvent` IPC events. These are intentionally separate from persisted mailbox automation events, so progress updates do not trigger mailbox rules, Heartbeat, Knowledge Graph enrichment, or playbooks.

See [Ask Inbox Architecture](ask-inbox-architecture.md) for the full implementation contract.

## Attachments And Ask

Attachment handling is local-first and on demand:

- sync stores attachment metadata such as filename, MIME type, size, provider message id, and provider attachment id
- attachment bytes are not downloaded during ordinary sync
- text extraction runs only when Ask/search needs attachment text or the user explicitly opens/extracts an attachment result
- extracted text is cached locally for later search
- supported extraction targets include PDF, DOCX, HTML, and plain text-like files where provider fetch support exists
- failures and unsupported types are recorded without breaking inbox listing

Ask Inbox uses local retrieval first, then adds semantic retrieval, provider-native search, and attachment-aware evidence when available. When an LLM provider is configured, it can add a concise answer over the ranked evidence. Without an LLM, Ask still returns ranked local results and source snippets.

Search results are normalized with source labels such as `local_fts`, `local_vector`, `provider_search`, and `attachment_text`. This lets Ask Inbox recover emails where the wording differs from the user prompt, for example a credit-card statement email that says `Son Odeme Tarihi` instead of "payment due date".

## Voice Input

The inbox has two voice entry points:

- the microphone next to `Search threads...` fills the search box and reloads matching threads
- `Speak reply` in the reply area appends dictated text into the reply composer without sending

Desktop behavior:

- Electron does not rely on Chromium's Web Speech service because it can request microphone permission but still fail when the speech-recognition backend is unavailable
- desktop transcription uses the configured OpenAI or Azure speech-to-text provider in `Settings > Voice`
- if provider transcription is not configured, the mic button shows a configuration message instead of a generic "service unavailable" error

## Provider Support

| Provider                  | Current Status                                                                                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gmail                     | First-class sync, classification, attachment metadata, read/unread, archive/trash where modify scope is granted, Gmail API send for replies, Ask Inbox, and Gmail forwarding automations.               |
| IMAP/SMTP                 | Sync/read through IMAP and send through SMTP. Read/unread support depends on account connection and provider capability. Archive/trash/labels are more limited than Gmail.                              |
| AgentMail                 | AgentMail sync and reply-all support for AgentMail threads. Manual forwarding is not yet available for AgentMail threads.                                                                               |
| Outlook / Microsoft Graph | Microsoft Graph-backed sync (recent, unread inbox and junk), provider search, mail-folder sync, read/unread, archive (move to the Archive folder), trash, and draft-then-send replies with attachments. Outlook accounts connected through IMAP/SMTP instead of Graph keep the IMAP/SMTP behavior above. |

## Replacement Client Foundation

Inbox Agent now includes the foundation for a replacement-grade email client:

- `MailboxProviderClient` capability mapping for Gmail API, Microsoft Graph, IMAP/SMTP, and AgentMail
- schema for folders, labels, identities, signatures, provider drafts, compose drafts, outgoing messages, queued actions, sync cursors, client settings, attachment metadata, and action state
- shared types and IPC/preload APIs for client state, compose draft creation/update/send/schedule/discard, undo action, Today digest, sender cleanup digest, Ask, and attachment extraction
- list filters for Today bucket, domain category, folder, label, draft, scheduled, queued, attachment presence, and attachment query
- digest metadata for sync health, queued action counts, failed action counts, compose drafts, and scheduled sends
- action audit/event emission for applied actions and downstream automation hooks

Current replacement-client gap:

- native new-mail compose, provider-backed draft save/update, attachment upload, full outgoing queue draining, folder/label navigation in the UI, and notification preferences still need the next implementation passes before Inbox Agent can fully replace every email-client workflow.

## Gmail Forwarding Automations

Inbox Agent can create native Gmail forwarding automations from the selected thread with `Auto-forward...`.

What the flow does:

- creates a mailbox automation with sender/domain filters, optional subject keywords, attachment extension filters, and a target recipient
- stores the selected Gmail `providerThreadId` so thread-created automations stay scoped to that Gmail conversation
- supports `dry-run` mode first so candidate messages can be labeled and audited before enabling real sends
- reconstructs and sends a new MIME email with matched attachments instead of relying on Google Apps Script forwarding
- tracks per-message dedupe and a persistent scan watermark so recurring runs survive app restarts and laptop sleep

Operational notes:

- Gmail modify scope is required because the automation creates labels, updates thread labels, fetches attachments, and sends mail
- candidate, rejected, and forwarded Gmail labels are status cues, not permanent search exclusions
- dry-run keeps the scan watermark unchanged so the same candidate set can be inspected repeatedly

## Event Pipeline

Every meaningful mailbox action emits a normalized mailbox event. Events currently drive:

- Knowledge Graph enrichment for people, organizations, projects, and observations
- Heartbeat signals for stale threads, open loops, cleanup candidates, and mailbox health
- trigger evaluation for downstream actions
- playbook capture for repeated inbox patterns
- daily briefing summaries
- unified identity and relationship timeline updates across email and linked channels
- Mission Control handoff records so inbox-originated issues stay traceable

## Privacy And Safety

- Mailbox bodies, summaries, excerpts, and attachment text stay in the local database.
- With reply drafts on Today turned on, the last four messages of each thread CoWork drafts a reply to (up to 2,000 characters each) are sent to your configured AI provider. Sensitive threads are never sent.
- Attachment bytes are fetched on demand, not during ordinary sync.
- Scripts and unsafe active content in email HTML remain blocked.
- Remote images may load according to the product setting, but active content is not executed.
- Sensitive-content detection is surfaced as a warning and metadata cue, not a hard block.
- Sending, archiving, trashing, marking read/unread, scheduling, and forwarding remain gated by provider permissions.
- Automatic destructive or send actions require explicit future rules; agent suggestions do not silently execute bulk/destructive actions.

## Typical Workflow

1. Open Inbox Agent and let cached mail appear immediately.
2. Use Classic mode for a familiar thread list or Today mode for the agent-first action lanes.
3. Filter by view, category, saved view, domain, account, or search.
4. Open a thread and review summary, message content, attachments, commitments, and the Agent tab.
5. Use `Reply`, `Reply all`, or `Forward` for normal manual email.
6. Use `Prep thread` or `Draft a reply with AI` when you want agent help, then edit the generated draft before sending.
7. Use `Mark done` when you handled the email elsewhere and want it removed from Needs reply/Open commitments.
8. Use Ask Inbox for evidence-backed search across threads and attachment text, or type `@inbox <question>` in the main composer to open Inbox Agent directly.
9. Use Sender cleanup or bulk selection to clear noisy senders.
10. Hand off company-level issues to Mission Control when email becomes operational work.

## Related Docs

- [Features](features.md) for the broader product feature index
- [Ask Inbox Architecture](ask-inbox-architecture.md) for the retrieval, IPC, and UI progress model
- [Composer Mentions](composer-mentions.md) for `@` autocomplete, integration chips, and `@Inbox` routing
- [Use Cases](use-cases.md) for copy-paste inbox workflow prompts
- [Inbox Agent Product Plan](inbox-agent-product-plan-implementation.md) for roadmap and implementation slices
