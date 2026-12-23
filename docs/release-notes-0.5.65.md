# Release Notes 0.5.65

**Give CoWork a plan, bring your own notes, and see what it checked.** Turn a folder into a project that keeps going after a restart. Let CoWork recall notes you keep in Obsidian, Git or Notion. When a file is ready, the turn shows what was inspected and what still needs you.

## Projects and finished work

- **Projects.** Write a goal and a short plan for a folder, start it, and follow each step from one page. Each step says what it must deliver: text, a file or a receipt. Your approval applies to the exact file you reviewed, so a later change asks again. See [Project outputs and revision review](project-delivery.md).
- **File checks.** CoWork inspects the documents, spreadsheets, PDFs and web pages it saved, corrects a concrete problem such as a total that doesn't add up, and checks the new version. See [Reviewing the work before delivery](artifact-review.md).
- **Uncertain changes.** If a run stops while a change is in flight, you can record what you found instead of repeating the action. See [Recovery actions](work-session-model.md#recovery-actions).

## Memory you already have

- **Linked memory.** Link a Markdown file, a folder, an Obsidian vault, a Git repository, Notion, an MCP server, Supermemory, Letta or GBrain. CoWork reads them and never writes to them. Searches of Notion and hosted services send your query to that service.
- **Memory for other agents.** Other agents on your computer can search a limited, read-only part of CoWork's memory. Private items and past conversations are never shared.

See [Linked memory](memory-engine.md#7b-linked-memory-notes-kept-elsewhere).

## Live session (macOS)

Press Control+Shift+L in an app and say what you want. CoWork does it in that app while you watch, and pauses when you touch the mouse or keyboard. It is off until you turn it on, needs a key for a supported voice model, and has spending caps. Start with the [Live session guide](live-session-guide.md).

## Connected business systems

- **Verified updates.** Changes to Salesforce, Jira, HubSpot, ServiceNow and Zendesk are previewed before approval and read back afterwards. A lost reply does not send the same change twice.
- **Emergency pause.** Stop external writes for every agent in a workspace, review what was already sent, and resume when you are ready. CoWork also pauses by itself when a read-back contradicts an update it just made.
- **Guided Salesforce work.** Prepare an account brief, review a case queue or schedule a weekday morning review.

See [Enterprise Connectors](enterprise-connectors.md).

## Also in 0.5.65

- **Command line.** A standalone Linux x64 build of `cowork` brings its own Node.js. `cowork run` can set the reasoning effort, context window and reply limit for one task, and record the run as a trajectory file. See the [CLI guide](cli.md).
- **Design and bots.** Save your taste in **Settings > Personality > Taste**, and give a bot examples of finished work to match.
- **Games.** An optional [game brief](game-brief.md) tells CoWork how to start and check the game in a workspace.
- **Models.** GPT-6.3 Astra, and presets for Atlas Cloud, Atlara, Hopscotch, bf16.ai, Cheaper Inference and Scrokroad. See [Models and Access](providers.md).

The [changelog](changelog.md) lists everything, including fixes.

## Upgrade notes

- **Scripts that read exit codes.** `cowork` now exits with `1` for a partly finished task (it was `0`) and with `3` when a result needs a person. See [Task results and exit codes](cli.md#task-results-and-exit-codes).
- **Commands that can't be undone.** `git push --force`, `git clean -f`, `npm publish`, `terraform destroy` and similar commands now ask first. Full access never asks, so it refuses them unless you saved an allow rule for that exact command. See [Irreversible commands](permission-system.md#irreversible-commands).
- **OpenAI voice.** Speech and transcription moved to current OpenAI models ahead of the shutdowns in January and February 2027. A saved Nova, Onyx or Fable voice becomes Marin, Cedar or Ballad. Play a reply after updating to check that you like the voice.
- **Connectors used outside CoWork.** The verified update tools need Node.js 24 and a stable idempotency key from the client. CoWork supplies the key itself. See [Verified record updates](enterprise-connectors.md#verified-record-updates).
- **Linux command line.** The standalone build needs glibc 2.34 or later. Script tools and script policies need glibc 2.38. See [First run](cli.md#first-run).
- **First start.** CoWork adds tables and indexes to its database and re-indexes some memory entries, so the first start can take longer with a long history. Your data stays in place.
