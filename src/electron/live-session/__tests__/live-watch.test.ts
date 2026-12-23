import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LiveWatchProcess } from "../../computer-use/helper-runtime";
import {
  LIVE_WATCH_MAX_LINE_LENGTH,
  LIVE_WATCH_STOP_TIMEOUT_MS,
  LiveWatchClient,
  type LiveWatchEventMap,
} from "../live-watch";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

function fakeChild() {
  const writes: string[] = [];
  const stdin = Object.assign(new EventEmitter(), {
    destroyed: false,
    writableEnded: false,
    write: vi.fn((chunk: string) => {
      writes.push(chunk);
      return true;
    }),
    end: vi.fn(() => {
      stdin.writableEnded = true;
    }),
  });
  const child = Object.assign(new EventEmitter(), {
    pid: 4242,
    stdin,
    stdout: Object.assign(new EventEmitter(), { setEncoding: vi.fn() }),
    stderr: Object.assign(new EventEmitter(), { setEncoding: vi.fn() }),
    kill: vi.fn(() => true),
  });
  const client = new LiveWatchClient(child as unknown as LiveWatchProcess);
  const emitLines = (...lines: unknown[]) =>
    child.stdout.emit(
      "data",
      lines.map((line) => (typeof line === "string" ? line : JSON.stringify(line))).join("\n") +
        "\n",
    );
  const commands = () => writes.map((line) => JSON.parse(line));
  return { child, client, emitLines, commands };
}

function record<K extends keyof LiveWatchEventMap>(client: LiveWatchClient, event: K) {
  const seen: LiveWatchEventMap[K][] = [];
  client.on(event, ((...args: LiveWatchEventMap[K]) => seen.push(args)) as never);
  return seen;
}

const frameLine = (extra: Record<string, unknown> = {}) => ({
  type: "frame",
  jpeg: JPEG.toString("base64"),
  width: 640,
  height: 400,
  windowFrame: { x: 10, y: 20, w: 320, h: 200 },
  ts: 1000,
  ...extra,
});

afterEach(() => {
  vi.useRealTimers();
});

describe("LiveWatchClient events", () => {
  it("parses each event type from helper lines", async () => {
    const { client, emitLines } = fakeChild();
    const ready = record(client, "ready");
    const frames = record(client, "frame");
    const activity = record(client, "user_activity");
    const escapes = record(client, "escape");
    const inputWatch = record(client, "input_watch");
    const gone = record(client, "window_gone");
    const errors = record(client, "watch_error");
    const protocol = record(client, "protocol_error");

    emitLines(
      { type: "ready" },
      { type: "input_watch", available: false, keyboard: false, pointer: true },
      frameLine(),
      { type: "user_activity", kind: "key", ts: 1000 },
      { type: "user_activity", kind: "mouse", ts: 1500 },
      { type: "escape", ts: 1300 },
      { type: "error", code: "keyframe_failed", message: "capture failed", fatal: false },
      { type: "window_gone" },
    );

    await expect(client.waitUntilReady(100)).resolves.toBeUndefined();
    expect(ready).toHaveLength(1);
    expect(inputWatch).toEqual([[{ available: false, keyboard: false, pointer: true }]]);
    expect(frames).toHaveLength(1);
    const [frame] = frames[0];
    expect(Buffer.isBuffer(frame.jpeg)).toBe(true);
    expect(frame.jpeg.equals(JPEG)).toBe(true);
    expect(frame).toMatchObject({
      width: 640,
      height: 400,
      windowFrame: { x: 10, y: 20, w: 320, h: 200 },
      ts: 1000,
    });
    expect(activity).toEqual([[{ kind: "key", ts: 1000 }], [{ kind: "mouse", ts: 1500 }]]);
    expect(escapes).toEqual([[{ ts: 1300 }]]);
    expect(errors).toEqual([
      [{ code: "keyframe_failed", message: "capture failed", fatal: false }],
    ]);
    expect(gone).toHaveLength(1);
    expect(protocol).toHaveLength(0);
  });

  it("reassembles a line split across chunks", () => {
    const { child, client } = fakeChild();
    const frames = record(client, "frame");
    const line = JSON.stringify(frameLine()) + "\n";
    for (let i = 0; i < line.length; i += 7) child.stdout.emit("data", line.slice(i, i + 7));
    expect(frames).toHaveLength(1);
  });

  it("rejects malformed lines without emitting them", () => {
    const { client, emitLines } = fakeChild();
    const protocol = record(client, "protocol_error");
    const activity = record(client, "user_activity");
    const frames = record(client, "frame");
    const errors = record(client, "watch_error");

    emitLines(
      "not json",
      { type: "surprise" },
      // Strict shapes: a key identity, text or another app's identity never gets through.
      { type: "user_activity", kind: "key", ts: 1, keyCode: 12 },
      { type: "user_activity", kind: "key", ts: 1, characters: "a" },
      { type: "user_activity", kind: "key", ts: 1, frontmostPid: 77 },
      { type: "user_activity", kind: "keyboard", ts: 1 },
      frameLine({ jpeg: "not base64!" }),
      // Right length, but a character outside the base64 alphabet.
      frameLine({ jpeg: `!${JPEG.toString("base64").slice(1)}` }),
      frameLine({ jpeg: Buffer.from("plain text, not a jpeg").toString("base64") }),
      frameLine({ width: 0 }),
      frameLine({ windowFrame: { x: 0, y: 0, w: 10 } }),
      { type: "error", code: "Bad Code", message: "x" },
      { type: "escape", ts: -1 },
    );

    expect(protocol).toHaveLength(13);
    expect(protocol.every(([error]) => error.reason === "malformed")).toBe(true);
    expect(activity).toHaveLength(0);
    expect(frames).toHaveLength(0);
    expect(errors).toHaveLength(0);
  });

  it("discards an oversized line but keeps the escape that follows it", () => {
    const { child, client } = fakeChild();
    const protocol = record(client, "protocol_error");
    const frames = record(client, "frame");
    const escapes = record(client, "escape");
    const huge = JSON.stringify(frameLine({ jpeg: "A".repeat(LIVE_WATCH_MAX_LINE_LENGTH + 4) }));
    // Delivered in pieces, the way a pipe hands over a large line.
    const chunkSize = 1024 * 1024;
    for (let i = 0; i < huge.length; i += chunkSize) {
      child.stdout.emit("data", huge.slice(i, i + chunkSize));
    }
    child.stdout.emit("data", `\n${JSON.stringify({ type: "escape", ts: 5 })}\n`);

    expect(protocol).toEqual([[{ reason: "oversized" }]]);
    expect(frames).toHaveLength(0);
    expect(escapes).toEqual([[{ ts: 5 }]]);
  });

  it("delivers an escape that arrives in the same chunk as a dropped frame", () => {
    const { client, emitLines } = fakeChild();
    const escapes = record(client, "escape");
    const frames = record(client, "frame");
    emitLines(frameLine({ jpeg: "%%%" }), { type: "escape", ts: 9 }, frameLine());
    expect(escapes).toEqual([[{ ts: 9 }]]);
    expect(frames).toHaveLength(1);
  });

  it("raises escape_twice only for two presses within a second", () => {
    const { client, emitLines } = fakeChild();
    const twice = record(client, "escape_twice");

    emitLines({ type: "escape", ts: 1000 }, { type: "escape", ts: 2001 });
    expect(twice).toHaveLength(0);

    emitLines({ type: "escape", ts: 3000 });
    expect(twice).toEqual([[{ firstTs: 2001, ts: 3000 }]]);

    // The pair is consumed: a third press starts a new pair.
    emitLines({ type: "escape", ts: 3200 });
    expect(twice).toHaveLength(1);
    emitLines({ type: "escape", ts: 3900 });
    expect(twice).toEqual([[{ firstTs: 2001, ts: 3000 }], [{ firstTs: 3200, ts: 3900 }]]);

    // A clock that goes backwards never pairs.
    emitLines({ type: "escape", ts: 100 });
    expect(twice).toHaveLength(2);
  });

  it("keeps parsing when a listener throws", () => {
    const { client, emitLines } = fakeChild();
    client.on("frame", () => {
      throw new Error("listener bug");
    });
    const escapes = record(client, "escape");
    emitLines(frameLine(), { type: "escape", ts: 1 });
    expect(escapes).toHaveLength(1);
  });
});

describe("LiveWatchClient lifecycle", () => {
  it("reports closure once when the process exits", async () => {
    const { child, client } = fakeChild();
    const closed = record(client, "closed");
    const ready = client.waitUntilReady(1000);

    child.emit("exit", 1, null);
    child.emit("close", 1, null);

    expect(closed).toEqual([[{ code: 1, signal: null }]]);
    expect(client.closed).toBe(true);
    await expect(ready).rejects.toThrow(/exited before it was ready/);
    await expect(client.whenClosed()).resolves.toEqual({ code: 1, signal: null });
  });

  it("reports closure after exit even if close never comes", () => {
    vi.useFakeTimers();
    const { child, client } = fakeChild();
    const closed = record(client, "closed");
    child.emit("exit", null, "SIGKILL");
    expect(closed).toHaveLength(0);
    vi.advanceTimersByTime(1000);
    expect(closed).toEqual([[{ code: null, signal: "SIGKILL" }]]);
  });

  it("reports a spawn failure as closure", () => {
    const { child, client } = fakeChild();
    const closed = record(client, "closed");
    child.emit("error", new Error("spawn ENOENT"));
    expect(closed).toEqual([[{ code: null, signal: null, error: "spawn ENOENT" }]]);
  });

  it("kills a watch that is not ready in time", async () => {
    vi.useFakeTimers();
    const { child, client } = fakeChild();
    const ready = client.waitUntilReady(500);
    const outcome = expect(ready).rejects.toThrow(/not ready within 500 ms/);
    vi.advanceTimersByTime(500);
    await outcome;
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  });

  it("does not kill a watch that became ready in time", async () => {
    vi.useFakeTimers();
    const { child, client, emitLines } = fakeChild();
    const ready = client.waitUntilReady(500);
    emitLines({ type: "ready" });
    await ready;
    vi.advanceTimersByTime(1000);
    expect(child.kill).not.toHaveBeenCalled();
  });

  it("rejects readiness on a fatal helper error", async () => {
    const { client, emitLines } = fakeChild();
    emitLines({
      type: "error",
      code: "permission_required",
      message: "Screen Recording permission is required",
      fatal: true,
    });
    await expect(client.waitUntilReady(1000)).rejects.toThrow(/permission_required/);
  });

  it("stop() sends stop, ends stdin and kills the process after the timeout", async () => {
    vi.useFakeTimers();
    const { child, client, commands } = fakeChild();
    const stopped = client.stop();

    expect(commands()).toEqual([{ cmd: "stop" }]);
    expect(child.stdin.end).toHaveBeenCalled();
    expect(child.kill).not.toHaveBeenCalled();
    // Further commands are refused once stopping.
    expect(client.keyframe()).toBe(false);

    vi.advanceTimersByTime(LIVE_WATCH_STOP_TIMEOUT_MS);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");

    child.emit("close", null, "SIGKILL");
    await expect(stopped).resolves.toEqual({ code: null, signal: "SIGKILL" });
  });

  it("stop() does not kill a process that exits in time", async () => {
    vi.useFakeTimers();
    const { child, client } = fakeChild();
    const stopped = client.stop();
    child.emit("close", 0, null);
    vi.advanceTimersByTime(LIVE_WATCH_STOP_TIMEOUT_MS * 2);
    expect(child.kill).not.toHaveBeenCalled();
    await expect(stopped).resolves.toEqual({ code: 0, signal: null });
  });

  it("sends keyframe and validated config commands", () => {
    const { client, commands } = fakeChild();
    expect(client.keyframe()).toBe(true);
    expect(client.configure({ maxEdge: 1280, minIntervalMs: 250 })).toBe(true);
    expect(client.configure({ minIntervalMs: 200 })).toBe(true);
    expect(() => client.configure({ maxEdge: 10 })).toThrow(RangeError);
    expect(() => client.configure({ maxEdge: 2049 })).toThrow(RangeError);
    expect(() => client.configure({ minIntervalMs: 199 })).toThrow(RangeError);
    expect(() => client.configure({ minIntervalMs: 12.5 })).toThrow(RangeError);
    expect(() => client.configure({})).toThrow(RangeError);
    expect(commands()).toEqual([
      { cmd: "keyframe" },
      { cmd: "config", maxEdge: 1280, minIntervalMs: 250 },
      { cmd: "config", minIntervalMs: 200 },
    ]);
  });

  it("refuses commands after the process closed", () => {
    const { child, client, commands } = fakeChild();
    child.emit("close", 0, null);
    expect(client.keyframe()).toBe(false);
    expect(commands()).toEqual([]);
  });
});
