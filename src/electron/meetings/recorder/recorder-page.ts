/**
 * The meeting recorder's pill: a small window that records the microphone and, when asked,
 * the computer's sound, mixed into one track, in parts of a few minutes. Main drives it with
 * `executeJavaScript` (`window.__recorder`) and takes the audio back as return values, so the
 * page has no preload and no IPC. Its buttons report clicks as console messages.
 *
 * Only audio is recorded. The computer's sound comes with a screen capture (that is how the
 * system offers it); the page asks for the smallest picture and never records or reads it.
 */

import { OPEN_PREFERRED_MICROPHONE_SCRIPT } from "../../../shared/microphone-choice";

export const RECORDER_ACTION_PREFIX = "cowork-recorder:";
export type RecorderAction = "stop" | "discard" | "notes" | "show" | "open" | "close";
const RECORDER_ACTIONS: readonly RecorderAction[] = [
  "stop",
  "discard",
  "notes",
  "show",
  "open",
  "close",
];

export function parseRecorderAction(message: string): RecorderAction | null {
  if (!message.startsWith(RECORDER_ACTION_PREFIX)) return null;
  const action = message.slice(RECORDER_ACTION_PREFIX.length);
  return (RECORDER_ACTIONS as readonly string[]).includes(action)
    ? (action as RecorderAction)
    : null;
}

export const RECORDER_WIDTH = 440;
export const RECORDER_HEIGHT = 64;

export function buildRecorderHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy"
  content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'none'; connect-src 'none'; media-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none';" />
<title>Meeting recorder</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; background: transparent; overflow: hidden; user-select: none;
    font: 13px/1.3 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif; }
  body { display: flex; align-items: center; justify-content: center; padding: 4px; }
  .pill { display: flex; align-items: center; gap: 10px; width: 100%; height: 100%;
    padding: 0 8px 0 14px; border-radius: 28px; color: #f5f5f7;
    background: rgba(28, 28, 30, 0.92); border: 0.5px solid rgba(255, 255, 255, 0.14);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35); }
  .dot { flex: none; width: 10px; height: 10px; border-radius: 50%; background: #ff453a;
    animation: pulse 1.6s ease-in-out infinite; }
  .pill:not([data-state="recording"]) .dot { display: none; }
  .mark { display: none; flex: none; width: 18px; text-align: center; font-weight: 600; }
  .pill[data-state="done"] .mark { display: block; color: #32d74b; }
  .pill[data-state="error"] .mark { display: block; color: #ff9f0a; }
  .body { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .text, .sub { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sub { color: #aeaeb2; font-size: 11px; }
  .sub:empty { display: none; }
  .pill[data-state="error"] .text { white-space: normal; display: -webkit-box;
    -webkit-line-clamp: 2; -webkit-box-orient: vertical; font-size: 12px; }
  button { flex: none; border: none; border-radius: 14px; height: 28px; padding: 0 12px;
    font: inherit; color: #f5f5f7; background: rgba(255, 255, 255, 0.12); cursor: default; }
  button:hover { background: rgba(255, 255, 255, 0.2); }
  button.icon { width: 28px; padding: 0; font-size: 15px; }
  button[hidden] { display: none; }
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
  @media (prefers-reduced-motion: reduce) { .dot { animation: none; } }
</style>
</head>
<body>
<div class="pill" id="pill" data-state="idle" role="status" aria-live="polite">
  <span class="dot" aria-hidden="true"></span>
  <span class="mark" id="mark" aria-hidden="true"></span>
  <span class="body"><span class="text" id="text"></span><span class="sub" id="sub"></span></span>
  <button type="button" id="stop" hidden>Stop</button>
  <button type="button" id="notes" hidden>Write notes</button>
  <button type="button" id="show" hidden>Show</button>
  <button type="button" id="open" hidden>Open</button>
  <button type="button" id="discard" class="icon" hidden aria-label="Discard the recording">×</button>
  <button type="button" id="close" class="icon" hidden aria-label="Close">×</button>
</div>
<script>
${OPEN_PREFERRED_MICROPHONE_SCRIPT}
(() => {
  const PREFIX = ${JSON.stringify(RECORDER_ACTION_PREFIX)};
  const pill = document.getElementById("pill");
  const text = document.getElementById("text");
  const sub = document.getElementById("sub");
  const mark = document.getElementById("mark");
  const buttons = ["stop", "notes", "show", "open", "discard", "close"];
  for (const id of buttons) {
    document.getElementById(id).addEventListener("click", () => console.log(PREFIX + id));
  }

  let mic = null;
  let screen = null;
  let context = null;
  let mixed = null;
  let recorder = null;
  let chunks = [];
  let partIndex = 0;
  let startedAt = 0;
  let partMs = 300000;
  let rotateTimer = 0;
  let clockTimer = 0;
  let clockLabel = "";
  let finished = [];
  let callAudio = "off";
  let stopping = null;

  function elapsed() {
    const total = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = String(total % 60).padStart(2, "0");
    return h > 0 ? h + ":" + String(m).padStart(2, "0") + ":" + s : m + ":" + s;
  }

  function tick() {
    if (pill.dataset.state === "recording" && clockLabel) text.textContent = clockLabel + " " + elapsed();
  }

  function newRecorder() {
    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm";
    const next = new MediaRecorder(mixed, { mimeType, audioBitsPerSecond: 32000 });
    const index = partIndex;
    const own = [];
    chunks = own;
    next.ondataavailable = (event) => { if (event.data && event.data.size > 0) own.push(event.data); };
    next.onstop = async () => {
      try {
        const bytes = new Uint8Array(await new Blob(own, { type: "audio/webm" }).arrayBuffer());
        if (bytes.byteLength > 0) finished.push({ index, bytes });
      } catch {}
    };
    // Data every few seconds, so what is recorded so far can be saved before the part ends.
    next.start(5000);
    return next;
  }

  function rotate() {
    if (!recorder || recorder.state === "inactive") return;
    const previous = recorder;
    partIndex += 1;
    recorder = newRecorder();
    previous.stop();
  }

  function release() {
    clearInterval(rotateTimer);
    clearInterval(clockTimer);
    rotateTimer = 0;
    clockTimer = 0;
    for (const stream of [mic, screen, mixed]) {
      if (stream) stream.getTracks().forEach((track) => track.stop());
    }
    mic = screen = mixed = null;
    if (context) { context.close().catch(() => {}); context = null; }
    recorder = null;
  }

  window.__recorder = {
    setState(state, message, subtext, show) {
      const visible = new Set(show || []);
      pill.dataset.state = state;
      clockLabel = state === "recording" ? message : "";
      text.textContent = state === "recording" ? message + " " + elapsed() : message;
      sub.textContent = subtext || "";
      mark.textContent = state === "done" ? "✓" : state === "error" ? "!" : "";
      for (const id of buttons) document.getElementById(id).hidden = !visible.has(id);
    },
    async start(options) {
      release();
      finished = [];
      partIndex = 0;
      partMs = options.partMs;
      try {
        mic = await openPreferredMicrophone(
          { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          options.microphone,
        );
      } catch (error) {
        release();
        return { ok: false, error: (error && error.name) || "Error" };
      }
      callAudio = "off";
      if (options.callAudio) {
        callAudio = "unavailable";
        try {
          screen = await navigator.mediaDevices.getDisplayMedia({
            audio: true,
            video: { width: 16, height: 16, frameRate: 1 },
          });
          // The picture is never used; only the sound is mixed in.
          screen.getVideoTracks().forEach((track) => { track.enabled = false; });
          const sound = screen.getAudioTracks().filter((track) => track.readyState === "live");
          if (sound.length > 0) {
            callAudio = "on";
            sound[0].addEventListener("ended", () => { if (callAudio === "on") callAudio = "lost"; });
          }
        } catch {
          screen = null;
        }
      }
      try {
        context = new AudioContext();
        const destination = context.createMediaStreamDestination();
        context.createMediaStreamSource(mic).connect(destination);
        if (callAudio === "on") {
          context.createMediaStreamSource(new MediaStream(screen.getAudioTracks())).connect(destination);
        }
        mixed = destination.stream;
        startedAt = Date.now();
        recorder = newRecorder();
      } catch (error) {
        release();
        return { ok: false, error: (error && error.name) || "Error" };
      }
      rotateTimer = setInterval(rotate, partMs);
      clockTimer = setInterval(tick, 1000);
      const micTrack = mic.getAudioTracks()[0];
      return { ok: true, callAudio, startedAt, microphone: (micTrack && micTrack.label) || "" };
    },
    /** Finished parts since the last call, and what the current part holds so far. */
    async take() {
      const done = finished;
      finished = [];
      let partial = null;
      if (recorder && recorder.state === "recording" && chunks.length > 0) {
        try {
          partial = { index: partIndex, bytes: new Uint8Array(await new Blob(chunks, { type: "audio/webm" }).arrayBuffer()) };
        } catch {}
      }
      if (callAudio === "on" && screen && !screen.getAudioTracks().some((track) => track.readyState === "live")) {
        callAudio = "lost";
      }
      return { parts: done, partial, callAudio };
    },
    stop() {
      if (stopping) return stopping;
      stopping = new Promise((resolve) => {
        const active = recorder;
        const finish = () => {
          const done = finished;
          finished = [];
          release();
          stopping = null;
          resolve({ parts: done, callAudio });
        };
        if (!active || active.state === "inactive") { finish(); return; }
        const previous = active.onstop;
        active.onstop = async () => { await previous(); finish(); };
        clearInterval(rotateTimer);
        try { active.stop(); } catch { finish(); }
      });
      return stopping;
    },
    cancel() {
      const active = recorder;
      if (active && active.state !== "inactive") {
        active.onstop = null;
        try { active.stop(); } catch {}
      }
      finished = [];
      chunks = [];
      release();
      return true;
    },
  };
})();
</script>
</body>
</html>
`;
}
