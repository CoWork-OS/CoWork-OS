# Editable queued inputs

Desktop shows editable inputs above the composer while an initial task or a human
follow-up is still queued. Editing uses the server's message identity and revision;
once incorporation starts, the edit is refused and the local edit remains available
to copy into a new message. Attachments and quoted context stay attached to the same
input. Follow-ups already serve as steering at the executor's next safe boundary.
Messages with prepared annotation context and messages from agents are not editable.
Follow-up edits are limited to 60,000 characters so the full text fits in the durable
recovery receipt; truncated receipt previews are not offered for editing.
These controls currently apply to local Desktop sessions.

A message is not sent while its editor is open, even when the run ends in the meantime. Saving
sends the new text, canceling the old one. What you wrote after it waits too, so the order
stays; messages from agents pass. A first message that waits for a free slot works the same way,
and other waiting tasks go ahead of it. The window renews this hold every 20 seconds. If the
window crashes, the hold ends after two minutes. Closing the app drops the draft, and the
message goes out unchanged after the next start. See `src/electron/agent/queued-edit-holds.ts`.

The durable user-message receipt owns edited text. Recovery reconciles an older
runtime snapshot against that receipt only for complete, explicitly edited text. An
unedited or truncated timeline preview never replaces full checkpoint text. The renderer does not move text into the
main composer to edit it, so an unrelated unsent draft stays intact.

## Where a message stands

While a follow-up waits it shows above the composer. In the conversation it then stands
where the agent read it, not where it was sent, so the work and answers from before then
come first. `placeFollowUpsWhereRead` in `src/shared/person-follow-ups.ts` decides this from
the receipt. Undo, editing a message and branching use the same moment. The "Queued a
follow-up" and "Started a follow-up" rows remain only for messages between agents.

## Acceptance

`node scripts/qa/queued-input-runtime-acceptance.mjs` launches its own temporary `npm run dev`
profile and a fixture provider bound explicitly to `127.0.0.1`. It checks actual
Desktop IPC admission, stale-edit refusal, inline editing and the final provider
payload. Evidence is retained in the printed temporary profile folder. The runner
closes only its own test processes. Run it with desktop access and no other
development instance using the same Electron bundle.
