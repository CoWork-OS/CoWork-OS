import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { LiveVoiceSession, VoiceTransport } from "../session";
const state = vi.hoisted(() => ({ socket: null as unknown, options: null as unknown, url: "" }));
class FakeSocket extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  send = vi.fn();
  terminate = vi.fn();
}
vi.mock("ws", () => ({
  default: class extends EventEmitter {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    send = vi.fn();
    terminate = vi.fn();
    constructor(url: string, options: unknown) {
      super();
      state.socket = this;
      state.options = options;
      state.url = url;
    }
  },
}));
import { connectOpenAIVoice } from "../openai-transport";
function makeSession() {
  return {
    attach: vi.fn(),
    bindTransport: vi.fn(),
    event: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
  };
}
function socket() {
  return state.socket as FakeSocket;
}
describe("host-owned OpenAI relay", () => {
  it("keeps the key in host headers and binds teardown before open", () => {
    const session = makeSession();
    connectOpenAIVoice("mock-key", session as unknown as LiveVoiceSession, []);
    expect(session.bindTransport).toHaveBeenCalledOnce();
    expect(session.attach).not.toHaveBeenCalled();
    expect(state.url).toBe("wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1");
    expect(state.options).toMatchObject({
      headers: { Authorization: "Bearer mock-key" },
      followRedirects: false,
    });
    socket().emit("open");
    const relay = session.attach.mock.calls[0][0] as VoiceTransport;
    relay.send({ type: "response.cancel" });
    expect(socket().send).toHaveBeenCalledWith('{"type":"response.cancel"}');
  });
  it("sanitizes errors and never reconnects automatically", () => {
    const session = makeSession();
    connectOpenAIVoice("mock-key", session as unknown as LiveVoiceSession, []);
    socket().emit("error", new Error("secret detail"));
    expect(session.close).toHaveBeenCalledExactlyOnceWith("Voice connection failed");
  });
  it("bounds send backlog and terminates on disconnect", () => {
    const session = makeSession();
    const stop = connectOpenAIVoice("mock-key", session as unknown as LiveVoiceSession, []);
    socket().emit("open");
    socket().bufferedAmount = 1024 * 1024;
    const relay = session.attach.mock.calls[0][0] as VoiceTransport;
    expect(() => relay.send({ type: "response.create" })).toThrow();
    stop();
    expect(socket().terminate).toHaveBeenCalledOnce();
  });
  it("does not expose malformed raw provider frames", () => {
    const session = makeSession();
    connectOpenAIVoice("mock-key", session as unknown as LiveVoiceSession, []);
    socket().emit("message", Buffer.from("sensitive malformed payload"));
    expect(session.close).toHaveBeenCalledExactlyOnceWith("Voice protocol error");
    expect(session.event).not.toHaveBeenCalled();
  });
});
