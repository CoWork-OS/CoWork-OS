import { describe, it, expect, vi } from "vitest";
import vm from "node:vm";
import { getControlPlaneWebUIHtml } from "../web-ui";
import { liveVoiceScript } from "../live-voice-web-ui";

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}
function page() {
  const elements = new Map<string, Any>();
  const el = (id: string) => {
    if (!elements.has(id))
      elements.set(id, { value: "10", textContent: "", focus: vi.fn(), hidden: true });
    return elements.get(id);
  };
  const tracks = [{ stop: vi.fn() }];
  const stream = { getTracks: () => tracks };
  const getUserMedia = vi.fn().mockResolvedValue(stream);
  const processors: Any[] = [],
    sources: Any[] = [],
    contexts: Any[] = [];
  class AudioContext {
    currentTime = 0;
    destination = {};
    resume = vi.fn().mockResolvedValue(undefined);
    close = vi.fn().mockResolvedValue(undefined);
    constructor() {
      contexts.push(this);
    }
    createMediaStreamSource() {
      return { connect: vi.fn(), disconnect: vi.fn() };
    }
    createScriptProcessor() {
      const processor = { connect: vi.fn(), disconnect: vi.fn(), onaudioprocess: null };
      processors.push(processor);
      return processor;
    }
    createGain() {
      return { connect: vi.fn(), disconnect: vi.fn(), gain: { value: 1 } };
    }
    createBuffer(_channels: number, length: number, rate: number) {
      return { duration: length / rate, getChannelData: () => new Float32Array(length) };
    }
    createBufferSource() {
      const source = { connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
      sources.push(source);
      return source;
    }
  }
  const request = vi.fn(async (method: string) => {
    if (method === "voice.start") {
      event({ type: "ready", sessionId: "session1" }); // may precede the RPC response
      return { started: true, sessionId: "session1" };
    }
    if (method === "voice.status" || method === "voice.configure")
      return { accountedUsd: 0, capUsd: 10, availableUsd: 10, reservationUsd: 6.144 };
    if (method === "voice.draft.review")
      return { draft: { title: "Report", prompt: "Draft a report" }, executed: false };
    return {};
  });
  const listeners = new Map<string, Any>();
  const timers = new Map<number, () => Promise<void>>();
  let timerId = 0;
  const context = vm.createContext({
    el,
    request,
    connected: true,
    navigator: { mediaDevices: { getUserMedia } },
    document: {
      hidden: false,
      addEventListener: (name: string, handler: Any) => listeners.set(name, handler),
    },
    window: {
      AudioContext,
      isSecureContext: true,
      addEventListener: (name: string, handler: Any) => listeners.set(name, handler),
    },
    clearTimeout: (id: number) => timers.delete(id),
    setTimeout: (fn: () => Promise<void>) => {
      timers.set(++timerId, fn);
      return timerId;
    },
    Promise,
    Error,
    atob,
    btoa,
    Uint8Array,
    Float32Array,
    DataView,
  });
  vm.runInContext(liveVoiceScript, context);
  function event(value: unknown) {
    context.nextEvent = value;
    vm.runInContext("onVoiceEvent(nextEvent)", context);
  }
  function audio() {
    processors.at(-1).onaudioprocess({
      inputBuffer: { sampleRate: 48000, getChannelData: () => new Float32Array(4096) },
    });
  }
  const stop = () => el("voiceStop").onclick();
  return {
    el,
    request,
    context,
    event,
    getUserMedia,
    tracks,
    stream,
    processors,
    sources,
    contexts,
    listeners,
    timers,
    audio,
    stop,
  };
}

describe("phone voice dashboard", () => {
  it("renders inside the existing dashboard with valid complete JavaScript", () => {
    const html = getControlPlaneWebUIHtml();
    expect(html).toContain('id="voiceTalk"');
    expect(html).toContain('id="voiceDraftPanel"');
    const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    expect(script).toBeTruthy();
    expect(() => new vm.Script(script!)).not.toThrow();
  });
  it("queues early readiness, streams scoped PCM, commits, and stops playback on interrupt", async () => {
    const p = page();
    await p.el("voiceStart").onclick();
    expect(p.el("voiceTalk").disabled).toBe(false);
    await p.el("voiceTalk").onclick();
    p.audio();
    await p.el("voiceTalk").onclick();
    expect(p.request).toHaveBeenCalledWith(
      "voice.audio",
      expect.objectContaining({ sessionId: "session1", audio: expect.any(String) }),
    );
    expect(p.request).toHaveBeenCalledWith("voice.commit", { sessionId: "session1" });
    p.event({ type: "audio", sessionId: "session1", audio: "AAAAAA==" });
    expect(p.sources).toHaveLength(1);
    await p.el("voiceTalk").onclick();
    expect(p.sources[0].stop).toHaveBeenCalledOnce();
    p.stop();
    expect(p.tracks[0].stop).toHaveBeenCalledOnce();
  });
  it("displays untrusted drafts as text and requires separate review without dispatch", async () => {
    const p = page();
    await p.el("voiceStart").onclick();
    p.request.mockClear();
    p.event({
      type: "draft",
      sessionId: "session1",
      draft: { id: "draft1", title: "<script>bad</script>", prompt: "Proposal" },
    });
    expect(p.el("voiceDraftText").textContent).toContain("<script>bad</script>");
    expect(p.request).not.toHaveBeenCalled();
    await p.el("voiceReview").onclick();
    expect(p.request).toHaveBeenCalledExactlyOnceWith("voice.draft.review", {
      sessionId: "session1",
      id: "draft1",
    });
    expect(p.el("taskTitle").value).toBe("Report");
    expect(p.el("taskPrompt").value).toBe("Draft a report");
    p.stop();
  });
  it("ignores stale session events after Stop or while another session is active", async () => {
    const p = page();
    await p.el("voiceStart").onclick();
    p.event({ type: "closed", sessionId: "stale", reason: "stale error" });
    expect(p.el("voiceTalk").disabled).toBe(false);
    p.stop();
    p.event({ type: "ready", sessionId: "session1" });
    expect(p.el("voiceTalk").disabled).toBe(true);
    expect(p.el("voiceStatus").textContent).toBe("Voice stopped");
  });
  it("stops a microphone granted after Stop without starting provider work", async () => {
    const p = page(),
      permission = deferred<Any>();
    p.getUserMedia.mockReturnValueOnce(permission.promise);
    const start = p.el("voiceStart").onclick();
    await vi.waitFor(() => expect(p.getUserMedia).toHaveBeenCalled());
    p.stop();
    permission.resolve(p.stream);
    await start;
    expect(p.tracks[0].stop).toHaveBeenCalledOnce();
    expect(p.request.mock.calls.some(([m]) => m === "voice.start")).toBe(false);
  });
  it("does not resume capture when a pending begin resolves after Stop", async () => {
    const p = page();
    await p.el("voiceStart").onclick();
    const begin = deferred<Any>();
    p.request.mockImplementationOnce(async () => ({})).mockImplementationOnce(() => begin.promise);
    const talk = p.el("voiceTalk").onclick();
    await vi.waitFor(() =>
      expect(p.request).toHaveBeenCalledWith("voice.begin", { sessionId: "session1" }),
    );
    p.stop();
    begin.resolve({});
    await talk;
    expect(p.el("voiceTalk").disabled).toBe(true);
    expect(p.el("voiceStatus").textContent).toBe("Voice stopped");
  });
  it("closes capture at the hard stop but preserves a reviewable proposal", async () => {
    const p = page();
    await p.el("voiceStart").onclick();
    p.event({
      type: "draft",
      sessionId: "session1",
      draft: { id: "draft1", title: "Report", prompt: "Prepare" },
    });
    p.event({ type: "closed", sessionId: "session1", reason: "USD hard stop" });
    expect(p.el("voiceTalk").disabled).toBe(true);
    expect(p.tracks[0].stop).toHaveBeenCalledOnce();
    await p.el("voiceReview").onclick();
    expect(p.request).toHaveBeenCalledWith("voice.draft.review", {
      sessionId: "session1",
      id: "draft1",
    });
  });
  it("bounds packet backlog and rejects insecure microphone access", async () => {
    const p = page();
    p.context.window.isSecureContext = false;
    await p.el("voiceStart").onclick();
    expect(p.getUserMedia).not.toHaveBeenCalled();
    p.context.window.isSecureContext = true;
    await p.el("voiceStart").onclick();
    await p.el("voiceTalk").onclick();
    const stalled = deferred<Any>();
    p.request.mockImplementation(() => stalled.promise);
    for (let n = 0; n < 9; n++) p.audio();
    expect(p.el("voiceTalk").disabled).toBe(true);
    expect(p.el("voiceStatus").textContent).toBe("Voice connection too slow");
    stalled.resolve({});
  });
  it("stops host and microphone work when the page is hidden", async () => {
    const p = page();
    await p.el("voiceStart").onclick();
    p.context.document.hidden = true;
    p.listeners.get("visibilitychange")();
    expect(p.request).toHaveBeenCalledWith("voice.stop", { sessionId: "session1" });
    expect(p.tracks[0].stop).toHaveBeenCalledOnce();
  });
  it("serializes automatic send with Talk while audio acknowledgements are pending", async () => {
    const p = page();
    await p.el("voiceStart").onclick();
    await p.el("voiceTalk").onclick();
    const packet = deferred<Any>();
    p.request.mockImplementationOnce(() => packet.promise);
    p.audio();
    const automatic = p.timers.values().next().value!();
    expect(p.el("voiceTalk").disabled).toBe(true);
    await p.el("voiceTalk").onclick();
    expect(p.request.mock.calls.filter(([m]) => m === "voice.begin")).toHaveLength(1);
    packet.resolve({});
    await automatic;
    expect(p.request.mock.calls.filter(([m]) => m === "voice.commit")).toHaveLength(1);
    expect(p.el("voiceTalk").disabled).toBe(false);
    p.stop();
  });
});
