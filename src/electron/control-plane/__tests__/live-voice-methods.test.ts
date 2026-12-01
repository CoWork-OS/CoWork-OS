import { describe, it, expect, vi, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { registerLiveVoiceMethods } from "../registerLiveVoiceMethods";
import { VOICE_CONFIG } from "../../voice/live/session";
const sockets: EventEmitter[] = [];
afterEach(() => {
  sockets.splice(0).forEach((s) => s.emit("close"));
});
function setup(scopes = ["read", "admin"]) {
  const handlers = new Map<string, Any>();
  const socket = new EventEmitter();
  sockets.push(socket);
  const client = {
    id: "phone",
    isAuthenticated: true,
    isConnected: true,
    hasScope: (s: string) => scopes.includes(s),
    info: { socket },
    sendEvent: vi.fn(),
  };
  const budget = {
    reserve: vi.fn().mockResolvedValue("hold"),
    status: vi.fn().mockResolvedValue({}),
    configure: vi.fn().mockResolvedValue(undefined),
    reconcile: vi.fn(),
  };
  let session: Any;
  const connect = vi.fn((_key, s, tasks) => {
    session = s;
    s.attach({ send: vi.fn(), close: vi.fn() }, tasks);
    return vi.fn();
  });
  const listTasks = vi.fn().mockResolvedValue([
    { id: "open", title: "Report", status: "pending", prompt: "PRIVATE PROMPT" },
    { id: "closed", title: "Done", status: "completed" },
  ]);
  const getKey = vi
    .fn<() => string | undefined | Promise<string | undefined>>()
    .mockReturnValue("mock-only-key");
  registerLiveVoiceMethods({
    server: {
      registerMethod: (name, h) => {
        handlers.set(name, h);
      },
    },
    listTasks,
    getKey,
    budget: budget as Any,
    connect,
  });
  return {
    call: (name: string, params?: unknown, c = client) => handlers.get(name)(c, params),
    client,
    budget,
    connect,
    listTasks,
    getKey,
    getSession: () => session,
  };
}
describe("mobile voice authorization and lifecycle", () => {
  it("requires authentication and read scope before accessing data or billing", async () => {
    const f = setup([]);
    await expect(f.call("voice.start")).rejects.toMatchObject({
      message: "Voice permission denied",
    });
    expect(f.listTasks).not.toHaveBeenCalled();
    expect(f.budget.reserve).not.toHaveBeenCalled();
    f.client.isAuthenticated = false;
    await expect(f.call("voice.configure", { enabled: true, capUsd: 10 })).rejects.toBeDefined();
  });
  it("uses authorized instance summaries and reserves before opening the provider", async () => {
    const f = setup();
    const result = await f.call("voice.start");
    expect(result.sessionId).toBeTypeOf("string");
    expect(f.connect.mock.calls[0][2]).toEqual([
      { id: "open", title: "Report", status: "pending" },
    ]);
    expect(f.budget.reserve.mock.invocationCallOrder[0]).toBeLessThan(
      f.connect.mock.invocationCallOrder[0],
    );
    await expect(f.call("voice.start")).rejects.toThrow("already");
    await f.call("voice.stop");
    await f.call("voice.start");
    expect(f.budget.reserve).toHaveBeenCalledTimes(2);
  });
  it("denies read-only budget changes and draft review", async () => {
    const f = setup(["read"]);
    await expect(f.call("voice.configure", { enabled: true, capUsd: 100 })).rejects.toBeDefined();
    await expect(f.call("voice.draft.review", { id: "draft" })).rejects.toBeDefined();
    expect(f.budget.configure).not.toHaveBeenCalled();
  });
  it("cannot access another phone session or inject raw provider events", async () => {
    const f = setup();
    const p = await f.call("voice.start");
    await expect(f.call("voice.begin", p, { ...f.client, id: "other" })).rejects.toThrow(
      "unavailable",
    );
    await expect(
      f.call("voice.audio", { ...p, type: "response.create", audio: "AAAA" }),
    ).rejects.toThrow();
  });
  it("hard stop prevents provider connection", async () => {
    const f = setup();
    f.budget.reserve.mockRejectedValueOnce(new Error("hard stop"));
    await expect(f.call("voice.start")).rejects.toThrow("hard stop");
    expect(f.connect).not.toHaveBeenCalled();
  });
  it("missing host credentials cannot reserve or connect", async () => {
    const f = setup();
    f.getKey.mockReturnValue(undefined);
    await expect(f.call("voice.start")).rejects.toThrow("API key");
    expect(f.budget.reserve).not.toHaveBeenCalled();
    expect(f.connect).not.toHaveBeenCalled();
  });
  it("disconnect closes and reconnect takes a new reservation and session id", async () => {
    const f = setup();
    const first = await f.call("voice.start");
    f.client.info.socket.emit("close");
    await expect(f.call("voice.begin", first)).rejects.toThrow();
    const next = await f.call("voice.start");
    expect(next.sessionId).not.toBe(first.sessionId);
    expect(f.budget.reserve).toHaveBeenCalledTimes(2);
  });
  it("stale commands cannot mutate a new session and every event identifies its session", async () => {
    const f = setup();
    const first = await f.call("voice.start");
    await f.call("voice.stop");
    const next = await f.call("voice.start");
    await f.getSession().event({ type: "session.updated", session: VOICE_CONFIG });
    await f.call("voice.stop", first);
    await expect(f.call("voice.begin", first)).rejects.toThrow("unavailable");
    await expect(f.call("voice.begin", next)).resolves.toEqual({});
    expect(f.client.sendEvent).toHaveBeenCalledWith(
      "voice.event",
      expect.objectContaining({ sessionId: next.sessionId }),
    );
  });
  it("budget edits invalidate sessions without resetting usage", async () => {
    const f = setup();
    const p = await f.call("voice.start");
    await f.call("voice.configure", { enabled: true, capUsd: 100 });
    await expect(f.call("voice.begin", p)).rejects.toThrow();
    expect(f.budget.configure).toHaveBeenCalledWith(100, true);
  });
  it("Stop cancels a pending start before any provider connection", async () => {
    const f = setup();
    let resolve!: (key: string) => void;
    f.getKey.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const pending = f.call("voice.start");
    await f.call("voice.stop");
    resolve("mock-key");
    await expect(pending).rejects.toThrow("cancelled");
    expect(f.budget.reserve).not.toHaveBeenCalled();
    expect(f.connect).not.toHaveBeenCalled();
  });
  it("a synchronous connection failure leaves no stuck session", async () => {
    const f = setup();
    f.connect.mockImplementationOnce(() => {
      throw new Error("provider error");
    });
    await expect(f.call("voice.start")).rejects.toThrow("Voice connection failed");
    await expect(f.call("voice.start")).resolves.toMatchObject({ started: true });
  });
});
