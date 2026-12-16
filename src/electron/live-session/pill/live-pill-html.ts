/**
 * The live pill page: a floating bar at the bottom of the screen that shows what the live
 * session is doing, records the microphone as PCM16 and plays the model's voice.
 *
 * It talks to the main process only through the MessagePort its preload hands over (see
 * live-pill-protocol.ts). Everything main sends is placed with textContent; nothing is parsed
 * as HTML. It is served from a file: URL out of memory because the microphone needs a secure
 * context.
 *
 * CSP: inline script and style only, plus `blob:` scripts so the page can load its own
 * AudioWorklet module (worklets are governed by script-src). No network, frames, images,
 * fonts or media URLs. If the worklet can't load, capture falls back to a ScriptProcessorNode
 * feeding the same resampler.
 */

import { OPEN_PREFERRED_MICROPHONE_SCRIPT } from "../../../shared/microphone-choice";

/** Served from memory by the pill's session; nothing is read from this path on disk. */
export const LIVE_PILL_URL = "file:///cowork-live-pill/pill.html";
/** The window message the preload posts to hand over the port. */
export const LIVE_PILL_PORT_MESSAGE = "cowork-live-pill:port";

export const LIVE_PILL_WIDTH = 460;
/** The window with the bar only. */
export const LIVE_PILL_COMPACT_HEIGHT = 80;
/** The window with a prompt card above the bar. */
export const LIVE_PILL_PROMPT_HEIGHT = 232;

/** Microphone audio is sent in chunks of about this long. */
export const LIVE_PILL_MIC_CHUNK_MS = 40;

/** A new prompt card's buttons stay inactive this long, so a stray click can't answer it. */
export const LIVE_PROMPT_ARM_DELAY_MS = 600;

/**
 * A streaming band-limited resampler (Blackman-windowed sinc, unit DC gain) from the
 * microphone's rate to the model's, producing PCM16. Downsampling low-passes below the new
 * Nyquist first, so speech doesn't alias. Plain script, because the page can't import modules;
 * the tests run this same text. Defines `createPcm16Resampler(inRate, outRate)`, whose
 * `push(Float32Array)` returns an Int16Array.
 */
export const LIVE_PILL_RESAMPLER_SCRIPT = String.raw`
function createPcm16Resampler(inRate, outRate) {
  const ZERO_CROSSINGS = 12;
  const step = inRate / outRate;
  // Cutoff in cycles per input sample, a little under the lower of the two Nyquist rates.
  const cutoff = 0.5 * Math.min(1, outRate / inRate) * 0.92;
  const half = Math.ceil(ZERO_CROSSINGS / (2 * cutoff));
  const taps = 2 * half;
  const cache = new Map();
  let history = new Float32Array(0);
  // Where the next output sample falls, in input samples from history[0].
  let position = 0;

  function kernel(t) {
    const n = t / half;
    if (n <= -1 || n >= 1) return 0;
    const window = 0.42 + 0.5 * Math.cos(Math.PI * n) + 0.08 * Math.cos(2 * Math.PI * n);
    if (t === 0) return window;
    const x = 2 * Math.PI * cutoff * t;
    return (Math.sin(x) / x) * window;
  }

  function weightsFor(fraction) {
    const key = Math.round(fraction * 1e6);
    let weights = cache.get(key);
    if (!weights) {
      if (cache.size > 4096) cache.clear();
      weights = new Float64Array(taps);
      let sum = 0;
      for (let j = 0; j < taps; j++) {
        weights[j] = kernel(fraction + half - 1 - j);
        sum += weights[j];
      }
      for (let j = 0; j < taps; j++) weights[j] /= sum;
      cache.set(key, weights);
    }
    return weights;
  }

  return {
    push(block) {
      const merged = new Float32Array(history.length + block.length);
      merged.set(history, 0);
      merged.set(block, history.length);
      const out = [];
      while (Math.floor(position) + half < merged.length) {
        const center = Math.floor(position);
        const weights = weightsFor(position - center);
        const first = center - half + 1;
        let sum = 0;
        for (let j = 0; j < taps; j++) {
          const index = first + j;
          // Before the first sample there is silence.
          if (index >= 0) sum += merged[index] * weights[j];
        }
        out.push(sum);
        position += step;
      }
      const keep = Math.max(0, Math.floor(position) - half + 1);
      history = merged.slice(keep);
      position -= keep;
      const pcm = new Int16Array(out.length);
      for (let i = 0; i < out.length; i++) {
        const value = Math.max(-1, Math.min(1, out[i]));
        pcm[i] = value < 0 ? Math.round(value * 32768) : Math.round(value * 32767);
      }
      return pcm;
    },
  };
}
`;

/** The AudioWorklet module: hands mono Float32 blocks of the microphone to the page. */
export const LIVE_PILL_MIC_WORKLET = String.raw`
class CoworkLiveMic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(1024);
    this.size = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (input && input.length > 0) {
      const channels = input.length;
      const frames = input[0].length;
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) sum += input[c][i];
        this.block[this.size++] = sum / channels;
        if (this.size === this.block.length) {
          this.port.postMessage(this.block, [this.block.buffer]);
          this.block = new Float32Array(1024);
          this.size = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("cowork-live-mic", CoworkLiveMic);
`;

export function buildLivePillHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy"
  content="default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src 'none'; connect-src 'none'; media-src 'none'; font-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none';" />
<title>Live session</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; background: transparent; overflow: hidden; user-select: none;
    -webkit-user-select: none; cursor: default; color: #f5f5f7;
    font: 13px/1.3 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif; }
  body { display: flex; flex-direction: column; justify-content: flex-end; gap: 10px; padding: 8px; }
  .card { display: flex; flex-direction: column; gap: 6px; padding: 12px 14px; border-radius: 16px;
    background: rgba(28, 28, 30, 0.96); border: 0.5px solid rgba(255, 255, 255, 0.16);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.4); }
  .card[hidden] { display: none; }
  .card-title { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card-detail { font-size: 12px; color: #c7c7cc; overflow: hidden; display: -webkit-box;
    -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow-wrap: anywhere; }
  .card-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
  button { flex: none; border: none; border-radius: 14px; height: 28px; padding: 0 12px;
    font: inherit; color: #f5f5f7; background: rgba(255, 255, 255, 0.12); cursor: default; }
  button:hover { background: rgba(255, 255, 255, 0.2); }
  button.primary { background: #0a84ff; color: #ffffff; }
  button.primary:hover { background: #3d9bff; }
  body[data-prompt="confirm"] button.primary { background: #ff9f0a; color: #1c1c1e; }
  button:disabled { opacity: 0.5; }
  .bar { display: flex; align-items: center; gap: 10px; height: 64px; padding: 0 10px 0 16px;
    border-radius: 32px; background: rgba(28, 28, 30, 0.92); border: 0.5px solid rgba(255, 255, 255, 0.14);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35); }
  .state { display: flex; align-items: center; gap: 6px; flex: none; }
  .dot { width: 9px; height: 9px; border-radius: 50%; background: #98989d; }
  body[data-phase="listening"] .dot { background: #32d74b; animation: pulse 1.6s ease-in-out infinite; }
  body[data-phase="thinking"] .dot { background: #ffd60a; }
  body[data-phase="speaking"] .dot { background: #64d2ff; }
  body[data-phase="acting"] .dot { background: #bf5af2; }
  body[data-phase="done"] .dot { background: #32d74b; }
  body[data-phase="paused"] .dot, body[data-phase="waiting"] .dot { background: #ff9f0a; }
  body[data-phase="error"] .dot { background: #ff453a; }
  .phase { font-size: 12px; font-weight: 600; white-space: nowrap; }
  .chip { flex: none; max-width: 110px; padding: 2px 8px; border-radius: 10px; font-size: 11px;
    color: #c7c7cc; background: rgba(255, 255, 255, 0.1); overflow: hidden; text-overflow: ellipsis;
    white-space: nowrap; }
  .chip[hidden] { display: none; }
  .text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
  .caption { font-size: 12.5px; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2;
    -webkit-box-orient: vertical; overflow-wrap: anywhere; }
  .caption[data-role="user"] { color: #c7c7cc; }
  .caption[data-role="status"] { color: #e5e5ea; }
  .meta { display: flex; gap: 10px; font-size: 11px; color: #8e8e93; white-space: nowrap; }
  .meta [hidden] { display: none; }
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
  @media (prefers-reduced-motion: reduce) {
    body[data-phase="listening"] .dot { animation: none; }
  }
</style>
</head>
<body data-phase="starting" data-prompt="none">
<section class="card" id="card" hidden role="group" aria-labelledby="card-title" aria-describedby="card-detail">
  <div class="card-title" id="card-title" aria-live="assertive"></div>
  <div class="card-detail" id="card-detail"></div>
  <div class="card-actions">
    <button type="button" id="choice-secondary"></button>
    <button type="button" id="choice-primary" class="primary"></button>
  </div>
</section>
<div class="bar" role="status" aria-live="polite">
  <span class="state"><span class="dot" aria-hidden="true"></span><span class="phase" id="phase">Starting…</span></span>
  <span class="chip" id="target" hidden></span>
  <span class="text">
    <span class="caption" id="caption" data-role="status"></span>
    <span class="meta"><span id="spend"></span><span id="hint">Esc twice to stop</span></span>
  </span>
  <button type="button" id="stop" aria-label="Stop the live session">Stop</button>
</div>
<script>
${LIVE_PILL_RESAMPLER_SCRIPT}
${OPEN_PREFERRED_MICROPHONE_SCRIPT}
(() => {
  "use strict";
  const PORT_MESSAGE = ${JSON.stringify(LIVE_PILL_PORT_MESSAGE)};
  const WORKLET_SOURCE = ${JSON.stringify(LIVE_PILL_MIC_WORKLET)};
  const CHUNK_MS = ${LIVE_PILL_MIC_CHUNK_MS};
  const CAPTION_CHARS = 110;
  const ARM_DELAY_MS = ${LIVE_PROMPT_ARM_DELAY_MS};
  const byId = (id) => document.getElementById(id);
  const card = byId("card");
  const cardTitle = byId("card-title");
  const cardDetail = byId("card-detail");
  const primary = byId("choice-primary");
  const secondary = byId("choice-secondary");
  const phase = byId("phase");
  const target = byId("target");
  const caption = byId("caption");
  const spend = byId("spend");
  const hint = byId("hint");
  let port = null;
  let promptSeq = 0;
  let answered = false;
  let armedAt = 0;

  function send(message, transfer) {
    if (!port) return;
    try {
      port.postMessage(message, transfer || []);
    } catch (error) {}
  }

  // The preload hands over the one port, once.
  window.addEventListener("message", (event) => {
    if (port || event.source !== window) return;
    const data = event.data;
    if (!data || data.type !== PORT_MESSAGE || !event.ports || event.ports.length !== 1) return;
    port = event.ports[0];
    port.onmessage = (message) => handle(message.data);
  });

  byId("stop").addEventListener("click", () => send({ type: "button", button: "stop" }));
  for (const button of [primary, secondary]) {
    button.addEventListener("click", () => {
      const choice = button.dataset.choice;
      if (!choice || !promptSeq || answered || Date.now() < armedAt) return;
      answered = true;
      primary.disabled = true;
      secondary.disabled = true;
      send({ type: "button", button: choice, seq: promptSeq });
    });
  }

  function render(view) {
    if (!view || typeof view !== "object") return;
    document.body.dataset.phase = String(view.phase || "");
    phase.textContent = String(view.phaseLabel || "");
    target.hidden = !view.target;
    target.textContent = view.target ? String(view.target) : "";
    const quiet = ["listening", "thinking", "speaking", "acting", "done"].indexOf(view.phase) >= 0;
    const useCaption = view.caption && (quiet || !view.message);
    let text = useCaption ? String(view.caption.text) : String(view.message || "");
    if (text.length > CAPTION_CHARS) text = "…" + text.slice(text.length - CAPTION_CHARS + 1);
    caption.textContent = text;
    caption.dataset.role = useCaption ? String(view.caption.role) : "status";
    spend.textContent = String(view.spend || "");
    hint.hidden = !view.running;
    const prompt = view.prompt;
    if (!prompt) {
      card.hidden = true;
      promptSeq = 0;
      document.body.dataset.prompt = "none";
      return;
    }
    document.body.dataset.prompt = String(prompt.kind);
    if (prompt.seq !== promptSeq) {
      // A new card keeps its buttons inactive for a moment, so a click meant for what was
      // there before can't answer it.
      promptSeq = prompt.seq;
      answered = false;
      primary.disabled = true;
      secondary.disabled = true;
      armedAt = Date.now() + ARM_DELAY_MS;
      const seq = promptSeq;
      setTimeout(() => {
        if (promptSeq !== seq || answered) return;
        primary.disabled = false;
        secondary.disabled = false;
      }, ARM_DELAY_MS);
    }
    cardTitle.textContent = String(prompt.title || "");
    cardDetail.textContent = String(prompt.detail || "");
    for (const choice of prompt.buttons || []) {
      const button = choice.primary ? primary : secondary;
      button.dataset.choice = String(choice.id);
      button.textContent = String(choice.label);
    }
    card.hidden = false;
  }

  // ---- Microphone: mono PCM16 at the rate main asks for ----
  let mic = null;
  let micGeneration = 0;

  function errorName(error) {
    const name = error && error.name;
    return typeof name === "string" && /^[A-Za-z]{1,40}$/.test(name) ? name : "Error";
  }

  function sendChunk(state, count) {
    const chunk = new Int16Array(count);
    let offset = 0;
    while (offset < count) {
      const head = state.parts[0];
      const need = count - offset;
      if (head.length <= need) {
        chunk.set(head, offset);
        offset += head.length;
        state.parts.shift();
      } else {
        chunk.set(head.subarray(0, need), offset);
        state.parts[0] = head.subarray(need);
        offset += need;
      }
    }
    state.length -= count;
    // Copied, not transferred: an ArrayBuffer in the transfer list reaches main as null.
    send({ type: "mic", data: chunk.buffer });
  }

  function take(state, samples) {
    if (mic !== state || !(samples instanceof Float32Array)) return;
    const pcm = state.resampler.push(samples);
    if (pcm.length > 0) {
      state.parts.push(pcm);
      state.length += pcm.length;
    }
    while (state.length >= state.chunk) sendChunk(state, state.chunk);
  }

  function release(state) {
    try {
      if (state.source) state.source.disconnect();
    } catch (error) {}
    try {
      if (state.node) {
        state.node.disconnect();
        if (state.node.port) state.node.port.onmessage = null;
        state.node.onaudioprocess = null;
      }
    } catch (error) {}
    if (state.stream) state.stream.getTracks().forEach((track) => track.stop());
    if (state.context) state.context.close().catch(() => {});
  }

  function stopMic() {
    micGeneration += 1;
    const state = mic;
    mic = null;
    if (state) release(state);
  }

  async function startMic(requestId, sampleRate, microphone) {
    stopMic();
    const generation = micGeneration;
    const state = { parts: [], length: 0, chunk: Math.max(1, Math.round((sampleRate * CHUNK_MS) / 1000)) };
    try {
      state.stream = await openPreferredMicrophone(
        { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
        microphone || undefined,
      );
      if (generation !== micGeneration) throw Object.assign(new Error("stopped"), { name: "AbortError" });
      state.context = new AudioContext({ latencyHint: "interactive" });
      if (state.context.state === "suspended") await state.context.resume().catch(() => {});
      state.resampler = createPcm16Resampler(state.context.sampleRate, sampleRate);
      state.source = state.context.createMediaStreamSource(state.stream);
      const sink = state.context.createGain();
      sink.gain.value = 0;
      sink.connect(state.context.destination);
      try {
        const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: "text/javascript" }));
        try {
          await state.context.audioWorklet.addModule(url);
        } finally {
          URL.revokeObjectURL(url);
        }
        state.node = new AudioWorkletNode(state.context, "cowork-live-mic", {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [1],
        });
        state.node.port.onmessage = (event) => take(state, event.data);
      } catch (error) {
        state.node = state.context.createScriptProcessor(2048, 1, 1);
        state.node.onaudioprocess = (event) =>
          take(state, new Float32Array(event.inputBuffer.getChannelData(0)));
      }
      if (generation !== micGeneration) throw Object.assign(new Error("stopped"), { name: "AbortError" });
      state.source.connect(state.node);
      state.node.connect(sink);
      mic = state;
      send({ type: "mic-started", requestId, ok: true });
    } catch (error) {
      release(state);
      send({ type: "mic-started", requestId, ok: false, error: errorName(error) });
    }
  }

  // ---- Playback: replies queued per item; flush stops at once ----
  let player = null;
  let playGeneration = 0;
  let queueEnd = 0;
  let chain = Promise.resolve();
  const items = new Map();
  const sources = new Set();
  let ticker = 0;

  function playerContext() {
    if (!player || player.state === "closed") player = new AudioContext({ latencyHint: "interactive" });
    if (player.state === "suspended") player.resume().catch(() => {});
    return player;
  }

  function pcmBuffer(context, data, sampleRate) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const count = data.byteLength >> 1;
    const buffer = context.createBuffer(1, count, sampleRate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < count; i++) channel[i] = view.getInt16(i * 2, true) / 32768;
    return buffer;
  }

  function heard(item, now) {
    let total = 0;
    for (const segment of item.segments) {
      total += Math.min(segment[1], Math.max(0, now - segment[0]));
    }
    return Math.round(total * 1000);
  }

  function report(now) {
    for (const [itemId, item] of items) {
      const ms = heard(item, now);
      if (ms !== item.reported) {
        item.reported = ms;
        send({ type: "played", itemId, ms });
      }
    }
  }

  function tick() {
    if (!player) return;
    const now = player.currentTime;
    report(now);
    // Forget replies that finished a while ago; stop ticking when nothing plays.
    for (const [itemId, item] of items) {
      const last = item.segments[item.segments.length - 1];
      if (!last || now > last[0] + last[1] + 5) items.delete(itemId);
    }
    if (items.size === 0) {
      clearInterval(ticker);
      ticker = 0;
    }
  }

  function schedule(context, itemId, buffer) {
    const start = Math.max(context.currentTime + 0.02, queueEnd);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.onended = () => sources.delete(source);
    sources.add(source);
    source.start(start);
    queueEnd = start + buffer.duration;
    let item = items.get(itemId);
    if (!item) {
      item = { segments: [], reported: -1 };
      items.set(itemId, item);
    }
    item.segments.push([start, buffer.duration]);
    if (!ticker) ticker = setInterval(tick, 200);
  }

  function play(message) {
    const itemId = message.itemId;
    const data = message.data;
    if (typeof itemId !== "string" || !(data instanceof Uint8Array) || data.byteLength === 0) return;
    const generation = playGeneration;
    const context = playerContext();
    // One queue for decoding too, so replies play in the order they came.
    chain = chain.then(async () => {
      if (generation !== playGeneration) return;
      let buffer = null;
      try {
        buffer =
          message.format === "pcm16"
            ? pcmBuffer(context, data, message.sampleRate)
            : await context.decodeAudioData(data.slice().buffer);
      } catch (error) {
        buffer = null;
      }
      if (buffer && generation === playGeneration) schedule(context, itemId, buffer);
    });
  }

  function flush() {
    playGeneration += 1;
    const now = player ? player.currentTime : 0;
    for (const source of sources) {
      try {
        source.onended = null;
        source.stop();
      } catch (error) {}
    }
    sources.clear();
    // Say how much of each reply was heard before it was cut off.
    if (player) report(now);
    items.clear();
    queueEnd = 0;
    chain = Promise.resolve();
    if (ticker) {
      clearInterval(ticker);
      ticker = 0;
    }
  }

  function reset() {
    stopMic();
    flush();
    if (player) {
      player.close().catch(() => {});
      player = null;
    }
  }

  function handle(message) {
    if (!message || typeof message !== "object") return;
    switch (message.type) {
      case "view":
        render(message.view);
        break;
      case "mic-start":
        void startMic(message.requestId, message.sampleRate, message.microphone);
        break;
      case "mic-stop":
        stopMic();
        break;
      case "play":
        play(message);
        break;
      case "flush":
        flush();
        break;
      case "reset":
        reset();
        break;
    }
  }
})();
</script>
</body>
</html>
`;
}
