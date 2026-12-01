# Live phone voice (opt-in dashboard preview)

The Control Plane dashboard (`/ui`) provides streaming OpenAI speech, tap-to-talk and tap-to-interrupt, open-task summaries, and proposed task drafts. Voice is disabled until an administrator explicitly enables a lifetime USD cap. No native mobile companion is required. Desktop Electron and headless Node hosts register the same voice methods.

## What already existed, and what this adds

Audit updated against main `15c565cd6` on December 1, 2026:

| Area | Existing support | This feature |
| --- | --- | --- |
| Remote/mobile | Operator-authenticated Control Plane dashboard, origin checks, Tailscale/SSH access; full-browser pairing is a separate surface. Native mobile companions were discontinued. | Reuses the dashboard and existing authentication. No new mobile token or native app. |
| Voice | Host transcription/TTS, encrypted voice settings, macOS dictation and voice-task shortcuts. | Streamed phone voice with explicit turn boundaries and interruption. Unlike voice-task shortcuts, it cannot create or steer executing tasks. |
| Providers | OpenAI provider and voice API-key configuration. | Host-owned Realtime connection using the configured voice key or OpenAI provider API key. No subscription-token fallback or phone API credential. Headless users should configure the OpenAI provider key. |
| Tasks | Scoped remote reads, task admission and access-profile policy. | Reads open-task ID/title/status only, and exposes one inert draft tool. The existing Create action remains separately explicit. |
| Cost controls | Task/global checks of incurred usage. | Durable worst-case reservations before voice input; no paid delegation or general tool bridge. |

Control Plane operator authentication represents an instance/profile, not a new per-person tenant account. Task access is no broader than existing remote reads. Separate users needing isolated data and keys must use separate profiles/instances. A connection-local task snapshot contains at most 200 open tasks, with titles capped at 200 characters. It contains no task prompts, files, workspace paths or credentials. Reconnect to refresh the snapshot.

## First use

1. Configure your own OpenAI API key through existing host Voice settings or OpenAI provider settings. On a headless host, use the existing provider setup. Never put the provider key in the phone dashboard.
2. Enable the Control Plane, expose it privately through Tailscale Serve or a trusted HTTPS proxy, and open `/ui` on the phone. Follow [Remote access](remote-access.md), including operator-token handling and origin restrictions. Remote microphone access requires HTTPS.
3. Set a lifetime cap such as **10** or **100** USD in **Talk to CoWork**, then **Save cap & enable**. Editing the cap does not reset accounted usage or unresolved holds. A cap cannot be reduced below already accounted usage.
4. **Connect voice**, grant microphone access, then tap **Talk / interrupt**. Ask “Summarize my open tasks” and tap again to send. Tap during playback to interrupt, then say “Only the blocked ones.” Turns are limited in duration; capture stops on Stop, disconnect or backgrounding.
5. Ask for a task draft. Inspect the proposal and select **Review in task form**. Review the workspace, title and prompt. Only a separate click on the existing **Create** button dispatches work, under the host's existing admission/permissions. That independently authorized task's future costs are outside the voice allowance.
6. Stop or disable voice when finished. Reconnect explicitly after disconnect; audio and requests are never automatically replayed.

Draft review requires admin scope and the matching connection/session and draft ID. A spoken “yes” cannot execute work. Stale requests and events are tagged by session so a stopped/replaced conversation cannot affect the new one. Draft contents render as text, never HTML.

## Conservative application-enforced USD bound

The exact model ID is **`gpt-realtime-2.1`**, used in the host WebSocket URL and session settings. It is the current replacement for original `gpt-realtime`; those original aliases shut down January 20, 2027, according to the [deprecation table](https://developers.openai.com/api/docs/deprecations). No deprecated original alias is used.

The [official model specification and pricing](https://developers.openai.com/api/docs/models/gpt-realtime-2.1), rechecked December 1, lists 128,000 context tokens and 32,000 maximum output tokens. The conservative rates are $32/M input and $64/M output (audio, the highest supported modality rates). Each turn reserves:

```
128,000 × $32 / 1,000,000 + 32,000 × $64 / 1,000,000 = $6.144
```

**A reservation is not a charge.** The proof counts the whole context and full model output limit, including reasoning/text. It does not depend on estimates of audio duration, tokenizer overhead, cache savings, cancellation latency, or the smaller requested 1,024-token output cap. There is no account-wide budget claim.

The host disables VAD-triggered responses and separate transcription, verifies provider acknowledgement, and sends one explicit response per reserved turn. Only local draft preparation is offered as a tool. There are no separately billed tools, delegated models, custom endpoints or model overrides. See [Realtime billing and final usage events](https://developers.openai.com/api/docs/guides/voice-latency-cost?voice-api=realtime) and [conversation controls](https://developers.openai.com/api/docs/guides/realtime-conversations).

Valid matched final usage can reconcile a reservation once, still charging all input/output at the higher audio rates. The displayed accounted cost is conservative, not the provider invoice. Missing/malformed usage, cancellation, disconnect, errors or crashes never imply a refund. Unresolved holds survive restarts. Delayed events after closure cannot release them. Provider-limit violations block future work. When another full reservation cannot fit, input is refused and the affected session closes. Already admitted overlapping responses retain their own holds.

### $10 example (offline usage fixtures)

| Checkpoint | Accounted USD including holds | Available USD | Result |
| --- | ---: | ---: | --- |
| First turn reserved | 6.144000 | 3.856000 | One response admitted |
| Final usage: 1,000 input / 100 output | 0.038400 | 9.961600 | 6.105600 unused hold released |
| Second normal final: 1,500 input / 150 output | 0.096000 | 9.904000 | Second unused hold released; more turns possible |
| Alternative: first normal, second final usage missing | 6.182400 | 3.817600 | Further input/restart denied |
| Alternative: first final never arrives | 6.144000 | 3.856000 | Second turn cannot start |

These are synthetic test vectors, not measured provider charges. A $10 cap allows only one unresolved turn and becomes impractical after one unknown hold. The cap is not relaxed. Smaller reservations need a separately validated total input/context/output bound, including instructions and reasoning.

## Persistence and recovery

Accounting resides in `live-voice-budget.json` under the active profile's user-data directory, without keys, audio or task text. File replacement and file/directory fsync precede provider work; an exclusive lock serializes processes sharing the local ledger. Storage failures, corrupt/unknown accounting, unsupported durability, expired pricing and unknown models fail closed. Concurrent contention may refuse work rather than risk overspending.

A crash holding the lock requires operator recovery: stop all processes using the profile, back up and inspect the ledger, and remove only a confirmed stale `.lock` directory. Do not delete the ledger, restore an older balance, or release an unknown hold solely because time passed. Explicit initial setup creates accounting; ordinary starts never initialize missing accounting. Filesystems that cannot meet the durability contract are unsupported and fail closed (including Windows environments without directory fsync).

The bound assumes the provider honors reviewed limits/pricing and the local ledger remains intact. The alias is not an immutable snapshot. The pricing contract expires **December 23, 2026 UTC**; billable work fails closed thereafter until reviewed. A provider changing prices before that date cannot be prevented by a client. Host tampering, ledger rollback/deletion, storage that misreports durability and separate ledgers invalidate shared accounting guarantees.

The allowance excludes the same key used elsewhere, other profiles/instances, existing desktop STT/TTS, independently approved tasks, other CoWork API features, taxes, currency conversion and invoice adjustments. It is an application admission bound, not a provider account cap.

## Credits and release scope

The [ChatGPT-linked API benefit](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions) covers Realtime usage billed to the linked organization. Before relying on API credits, confirm that your grant is active and that your linked project’s API key has access to the Realtime model. No billing or secrets were accessed. Credit eligibility is not a product dependency; accounting uses gross USD usage regardless of funding source.

This is an opt-in **tap-to-talk preview**, not hands-free barge-in, native mobile support, or the separately paired full-browser app. The [server WebSocket connection](https://developers.openai.com/api/docs/guides/voice-websockets?voice-api=realtime) keeps provider credentials on the host. Reviewable drafts never execute work.

Offline tests cover ledger/session billing, permission checks, interruption, reconnect/stop races, draft confirmation, and UI controls. Paid OpenAI calls, physical-phone audio testing, and unavailable native-runtime checks are explicitly skipped for PR preparation. Skipped checks are not claimed as passed; CI/reviewer approval still determines merge eligibility. Default-off status and fail-closed accounting remain in place.

## PR preparation checks (December 1, 2026)

The recovered branch on main `15c565cd6` passes 112 offline tests across 10 files, repository lint/format checks, renderer/root and both host TypeScript checks, and documentation version policy. The focused review fixed Node voice-key lookup and stale/automatic-send lifecycle races. The Node suite passed despite dependency probes emitting two `fetch failed` messages. Physical-phone, paid-provider and unavailable native checks are intentionally skipped; repository CI is not disabled or bypassed.
