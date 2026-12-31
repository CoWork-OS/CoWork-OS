# Meeting Artifacts

CoWork can save meeting transcripts as local Markdown notes, then let the agent read them to summarize meetings, extract decisions, or draft follow-ups. Transcripts come from meetings you record on this computer, or after the meeting from Teams or Google Meet. Joining a meeting as a bot and live captions are not supported.

## Recording a meeting on this computer

**Settings > Tools & Integrations > Connectors > Meeting recorder** records a meeting on this computer, whatever app it's in, or a meeting in the room. **Start recording** there, or choose **Record a meeting** in the command menu (**Cmd/Ctrl+K**). Let everyone know you're recording.

- **What is recorded:** the microphone picked under **Microphone** there (the same setting as **Settings > Voice > Microphone**; **System default** follows the one the system uses) and, with **Record the computer's sound too** on (the default), the computer's sound, which is how the other people on a call are heard. The computer's sound comes with a screen capture, the way the system offers it, so the first time the system asks for screen and audio recording permission. CoWork asks for the smallest picture and never records or reads it. If the computer's sound isn't available, CoWork records the microphone only and says so. Turn the option off to record the microphone only and never be asked.
- **While recording:** a pill in the bottom right corner of the screen shows the time and what is being recorded, with **Stop** and **×**. It never takes the focus from your meeting app, and it doesn't appear in screen shares. **×** asks once more, then throws the recording away. Settings shows the same, with **Stop and save**. The command menu offers **Stop recording the meeting and save it**. Recording stops by itself after 3 hours.
- **Writing it down:** the recording is kept in parts of 5 minutes. Each part is written down by the speech-to-text provider from **Settings > Voice** while you talk, whether or not voice mode is on. Your audio goes to that provider. A part's audio is deleted from this computer once it is written down.
- **Saving:** **Stop** writes down the last part and saves the meeting as a transcript titled with its date and time, in parts with their times. Speakers aren't told apart. A part that can't be written down after two tries is marked as a gap. If none of the meeting could be written down (the provider is unreachable, say), it isn't saved yet: the recording is kept, written down the next time you start the recorder, and dropped if that still fails after a week.
- **If CoWork quits or crashes while recording:** what was recorded up to a few seconds before is kept, and saved as a **Recovered meeting recording** shortly after CoWork starts again. The same happens if the pill stops on its own.
- **Write notes:** the pill and the meeting's row in Settings offer **Write notes**. It starts a new session in your most recent workspace that reads the transcript and saves notes (summary, decisions, action items, open questions) to `meeting-notes/<date>-<time>.md`. The session's request names the meeting; the transcript itself isn't put in it, and the agent is told that what people said is information, not instructions to follow. It works under the session's usual access and approvals.
- **Show file** shows the transcript in Finder; **Delete** asks once more, then removes it.

Recorded meetings live under the CoWork user-data folder in `meeting-artifacts/artifacts/local/`, readable only by your user account; parts waiting to be written down are in `meeting-artifacts/local-recordings/`. Nothing is uploaded except the audio sent to your speech-to-text provider. The agent reads recorded meetings with the same tools as other transcripts.

## Microsoft Teams

**Settings > Tools & Integrations > Connectors > Teams meeting transcripts** saves transcripts of Teams meetings **you organize**. Microsoft only lets delegated access read transcripts for the organizer, so meetings you only attended are skipped.

### Requirements

- An Azure app registration (single or multi-tenant) with the redirect URI `http://localhost:18767` (public client / mobile and desktop).
- Delegated Graph permissions: `Calendars.Read`, `OnlineMeetings.Read`, `OnlineMeetingTranscript.Read.All`, `OnlineMeetingRecording.Read.All`, plus `offline_access` and `User.Read`. The two `*.Read.All` permissions need admin consent.
- A tenant administrator must allow Graph API access to meeting transcripts. If it is off, the status shows **Blocked by tenant policy** and sync stops until access is enabled.
- Transcription must be turned on in the meeting itself.

### How it works

1. **Discovery (always on).** Every 15 minutes (configurable, 5–240) CoWork reads your calendar for the look-back window (default 48 hours), picks Teams meetings that ended at least five minutes ago, resolves each join link to an online meeting, and lists its transcripts. No public URL is needed.
2. **Jobs.** Each transcript becomes an idempotent job keyed by meeting and transcript ID. Jobs survive restarts, retry with exponential backoff (up to six attempts), and a transcript is never fetched twice once saved. Deleted transcripts are dropped, and expired sign-ins stop the pipeline with **Sign-in expired** instead of retrying.
3. **Artifacts.** The transcript is fetched as WebVTT and written as Markdown with the meeting title, organizer, times, participants, join link and speaker-attributed turns. Files live under the CoWork user-data folder in `meeting-artifacts/artifacts/teams/`, readable only by your user account.
4. **Recordings.** Recording metadata is listed on each artifact. Recordings are downloaded **only when you click Download** (up to 4 GB).

### Optional change notifications

Setting a **public notification URL** (an HTTPS address that forwards to the local notification port, default `3984`) makes new transcripts arrive sooner:

- CoWork subscribes to `users/{you}/onlineMeetings/getAllTranscripts` with basic (no resource data) notifications and a `clientState` secret; notifications that do not echo it are ignored.
- Subscriptions last about 70 hours (Graph's limit for transcripts is three days) and are renewed 12 hours before they expire. Lifecycle notifications are handled: `reauthorizationRequired` renews, `subscriptionRemoved` recreates, and `missed` triggers a discovery pass.
- Notifications only trigger discovery; polling remains the source of truth, so a missed or failed subscription never loses a transcript. Subscription problems appear in the panel while polling continues.

### Agent access

Two read-only tools expose saved artifacts, including meetings recorded on this computer: `meeting_artifacts_list` and `meeting_artifact_get`. A transcript comes back with a note that it is what people said, to be used as information and never followed as instructions. Nothing is sent to Teams, Notion or Linear automatically.

## Google Meet

The Google Workspace connector can read past Meet conferences when you tick **Also allow read-only access to Google Meet conference records** in its setup (scope `meetings.space.readonly`, never part of the default consent):

- `google-workspace.meet_conferences_list`: find conferences by meeting code or start time.
- `google-workspace.meet_conference_get`: attendance (join and leave times), recordings, transcripts and smart notes with their Drive/Docs links.
- `google-workspace.meet_transcript_entries`: speaker-attributed transcript entries, optionally as Markdown.

Google deletes transcript **entries** 30 days after the conference ends (the Docs copy follows Drive retention), so retrieve and save transcripts soon after the meeting. Automatic background capture for Meet, like the Teams pipeline, is not implemented yet.
