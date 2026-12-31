import { useCallback, useEffect, useState } from "react";
import type {
  MeetingArtifactSummary,
  MeetingCallAudio,
  MeetingRecorderStatus,
} from "../../../shared/types";
import { hasHostMethods } from "../../host/browser-capabilities";
import { recordingClock, useMeetingRecorder } from "../../hooks/useMeetingRecorder";
import "./meeting-recorder.css";
import { MicrophonePicker } from "../MicrophonePicker/MicrophonePicker";

const CALL_AUDIO_LABELS: Record<MeetingCallAudio, string> = {
  on: "Microphone and the computer's sound",
  off: "Microphone only",
  unavailable: "Microphone only: the computer's sound isn't available",
  lost: "The computer's sound stopped; still recording the microphone",
};

function durationLabel(artifact: MeetingArtifactSummary): string {
  if (!artifact.startTime || !artifact.endTime) return "";
  const minutes = Math.max(
    1,
    Math.round((Date.parse(artifact.endTime) - Date.parse(artifact.startTime)) / 60_000),
  );
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
}

/** Why recording can't start yet, or null when it can. */
export function meetingRecorderBlocker(status: MeetingRecorderStatus): string | null {
  if (!status.transcriptionReady) return "Set up speech-to-text in Settings > Voice first.";
  if (status.microphone === "denied" || status.microphone === "restricted") {
    return "CoWork OS can't use the microphone. Allow it in System Settings > Privacy & Security > Microphone.";
  }
  return null;
}

/** Settings > Tools & Integrations > Connectors > Meeting recorder: start and stop, the setting, saved meetings. */
export function MeetingRecorderSettings() {
  const { available, status } = useMeetingRecorder();
  const [now, setNow] = useState(() => Date.now());
  const [callAudio, setCallAudio] = useState(true);
  const [meetings, setMeetings] = useState<MeetingArtifactSummary[]>([]);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const canList = hasHostMethods("listMeetingArtifacts", "onMeetingArtifactsChanged");

  const loadMeetings = useCallback(async () => {
    if (!canList) return;
    setMeetings(await window.electronAPI.listMeetingArtifacts({ provider: "local", limit: 25 }));
  }, [canList]);

  useEffect(() => {
    if (!canList) return;
    void loadMeetings().catch(() => undefined);
    return window.electronAPI.onMeetingArtifactsChanged(
      () => void loadMeetings().catch(() => undefined),
    );
  }, [canList, loadMeetings]);

  useEffect(() => {
    void window.electronAPI
      .getTraySettings()
      .then((settings) => setCallAudio(settings.meetingCallAudio !== false))
      .catch(() => undefined);
  }, []);

  const recording = status?.state === "recording";
  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  const run = async (label: string, action: () => Promise<unknown>) => {
    setBusy(label);
    setMessage(null);
    try {
      await action();
    } catch (error: unknown) {
      setMessage({ ok: false, text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(null);
    }
  };

  if (!available) {
    return (
      <div className="settings-section">
        <h3>Meeting recorder</h3>
        <p className="settings-description">The meeting recorder is only in the desktop app.</p>
      </div>
    );
  }
  if (!status) return <div className="settings-loading">Loading the meeting recorder...</div>;

  const blocker = meetingRecorderBlocker(status);

  return (
    <div className="meeting-recorder-settings">
      <div className="settings-section">
        <p className="settings-description">
          Records a meeting on this computer and writes it down with the speech-to-text provider
          from Settings &gt; Voice, a few minutes at a time while you talk; the audio goes to that
          provider and is deleted here once written down. It's saved as a meeting transcript that
          you and the agent can use, and <strong>Write notes</strong> turns it into notes in a new
          session. Speakers aren't told apart. Let everyone know you're recording.
        </p>

        {status.state === "idle" || status.state === "starting" ? (
          <div className="meeting-recorder-row">
            <button
              type="button"
              className="settings-button settings-button-primary"
              disabled={Boolean(blocker) || status.state === "starting" || busy !== null}
              onClick={() =>
                void run("start", async () => {
                  const next = await window.electronAPI.startMeetingRecording();
                  if (next.lastError) setMessage({ ok: false, text: next.lastError });
                })
              }
            >
              {status.state === "starting" ? "Starting…" : "Start recording"}
            </button>
            {blocker && <span className="settings-hint">{blocker}</span>}
          </div>
        ) : (
          <div className="meeting-recorder-row" aria-live="polite">
            <span className="meeting-recorder-live">
              <span className="meeting-recorder-dot" aria-hidden="true" />
              {status.state === "recording" && status.startedAt
                ? `Recording ${recordingClock(status.startedAt, now)}`
                : `Writing it down… ${Math.min(status.partsWritten, status.parts)} of ${status.parts} parts`}
            </span>
            {status.callAudio && (
              <span className="settings-hint">{CALL_AUDIO_LABELS[status.callAudio]}</span>
            )}
            {status.state === "recording" && (
              <button
                type="button"
                className="settings-button"
                disabled={busy !== null}
                onClick={() => void run("stop", () => window.electronAPI.stopMeetingRecording())}
              >
                Stop and save
              </button>
            )}
          </div>
        )}

        <MicrophonePicker compact />

        <label className="meeting-recorder-option">
          <input
            type="checkbox"
            checked={callAudio}
            disabled={status.state !== "idle"}
            onChange={(event) => {
              const next = event.target.checked;
              setCallAudio(next);
              void window.electronAPI.saveTraySettings({ meetingCallAudio: next });
            }}
          />
          <span>
            <span className="meeting-recorder-option-title">Record the computer's sound too</span>
            <span className="settings-hint">
              To hear the other people on a call. The system asks for screen and audio recording
              permission the first time; CoWork OS keeps only the sound. Off records the microphone
              only.
            </span>
          </span>
        </label>

        {message && (
          <div className={`settings-status ${message.ok ? "success" : "error"}`}>
            {message.text}
          </div>
        )}
      </div>

      {meetings.length > 0 && (
        <div className="settings-section">
          <h3>Recorded meetings</h3>
          <div className="settings-list">
            {meetings.map((meeting) => (
              <div key={meeting.id} className="settings-list-item">
                <div>
                  <strong>{meeting.title}</strong>
                  <div className="settings-hint">
                    {durationLabel(meeting)}
                    {meeting.sourceRef?.audio === "microphone" ? " · microphone only" : ""}
                  </div>
                </div>
                <div className="settings-actions">
                  <button
                    type="button"
                    className="settings-button"
                    disabled={busy !== null}
                    onClick={() =>
                      void run(`notes-${meeting.id}`, () =>
                        window.electronAPI.writeMeetingNotes(meeting.id),
                      )
                    }
                  >
                    {busy === `notes-${meeting.id}` ? "Starting…" : "Write notes"}
                  </button>
                  <button
                    type="button"
                    className="settings-button"
                    onClick={() => void window.electronAPI.revealMeetingArtifact(meeting.id)}
                  >
                    Show file
                  </button>
                  <button
                    type="button"
                    className="settings-button settings-button-danger"
                    disabled={busy !== null}
                    onClick={() => {
                      if (confirmDelete !== meeting.id) {
                        setConfirmDelete(meeting.id);
                        return;
                      }
                      setConfirmDelete(null);
                      void run(`delete-${meeting.id}`, () =>
                        window.electronAPI.deleteMeetingArtifact(meeting.id),
                      );
                    }}
                    onBlur={() =>
                      setConfirmDelete((current) => (current === meeting.id ? null : current))
                    }
                  >
                    {confirmDelete === meeting.id ? "Delete for good" : "Delete"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
