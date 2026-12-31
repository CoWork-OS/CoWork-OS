import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PhoneFrame } from "../../../shared/phone-screen";
import type { StreamEnd } from "../phone-stream";
import { SimulatorStream } from "../simulator-stream";
import { settle } from "./fake-tools";

const tools = await vi.hoisted(async () => (await import("./fake-tools")).fakeTools());
vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawn: tools.spawn,
}));

const UDID = "11111111-2222-3333-4444-555555555555";

function message(kind: string, content: Buffer | string): Buffer {
  const body = Buffer.concat([Buffer.from(kind), Buffer.from(content)]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  return Buffer.concat([length, body]);
}

function open() {
  const frames: PhoneFrame[] = [];
  const ends: StreamEnd[] = [];
  const stream = new SimulatorStream(
    { viewer: "/data/viewer", xcode: "/Xcode", simctl: "/Xcode/simctl", udid: UDID, side: 1400 },
    { frame: (frame) => frames.push(frame), ended: (end) => ends.push(end) },
  );
  const viewer = tools.children.at(-1)!;
  const orders = async () => {
    await settle();
    return viewer
      .take()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  };
  return { stream, viewer, frames, ends, orders };
}

describe("a simulator's stream", () => {
  beforeEach(() => {
    tools.children.length = 0;
    tools.answer = () => null;
  });

  it("asks for the next picture only when one was drawn", async () => {
    const { stream, viewer, frames, orders } = open();
    expect([viewer.file, ...viewer.args]).toEqual(["/data/viewer", "/Xcode", UDID]);
    expect(await orders()).toEqual([{ do: "size", side: 1400 }, { do: "frame" }, { do: "frame" }]);
    viewer.stdout.write(message("f", Buffer.from([4, 9, 9, 9])));
    viewer.stdout.write(message("f", Buffer.from([1, 8])));
    expect(await orders()).toEqual([]);
    expect(frames).toEqual([
      { id: 1, kind: "jpeg", orientation: 4, data: Buffer.from([9, 9, 9]) },
      { id: 2, kind: "jpeg", orientation: 1, data: Buffer.from([8]) },
    ]);
    stream.drawn(1);
    stream.drawn(1);
    expect(await orders()).toEqual([{ do: "frame" }]);
    stream.drawn(2);
    expect(await orders()).toEqual([{ do: "frame" }]);
  });

  it("types what has keys, and pastes the rest through the simulator's clipboard in order", async () => {
    const { stream, orders } = open();
    await orders();
    tools.answer = (file) => (file === "/Xcode/simctl" ? "" : null);
    await Promise.all([
      stream.input({ kind: "text", text: "aé" }),
      stream.input({ kind: "text", text: "A" }),
      stream.input({ kind: "key", key: "enter" }),
    ]);
    const clipboard = tools.children[1];
    expect(clipboard.args).toEqual(["pbcopy", UDID]);
    expect(clipboard.written).toBe("aé");
    expect(await orders()).toEqual([
      { do: "keys", keys: [[25, 1]] },
      { do: "keys", keys: [[4, 2]] },
      { do: "keys", keys: [[40, 0]] },
    ]);
  });

  it("lifts a finger that is still down before it ends", async () => {
    const { stream, viewer, orders } = open();
    await orders();
    await stream.input({ kind: "touch", phase: "down", points: [[0.5, 0.5]] });
    stream.stop();
    expect((await orders()).at(-1)).toEqual({ do: "touch", phase: "up", points: [[0.5, 0.5]] });
    await vi.waitFor(() => expect(viewer.running).toBe(false));
  });

  it("answers with the full picture, or says that there was none", async () => {
    const { stream, viewer } = open();
    const first = stream.picture();
    viewer.stdout.write(message("p", "png"));
    expect((await first).toString()).toBe("png");
    const second = stream.picture();
    viewer.stdout.write(message("p", ""));
    await expect(second).rejects.toThrow("no picture");
    const third = stream.picture();
    stream.stop();
    await expect(third).rejects.toThrow("no picture");
    expect(viewer.running).toBe(false);
  });

  it.each([
    ['{"event":"off"}', { kind: "off" }],
    ['{"event":"error","code":"off","message":"m"}', { kind: "off" }],
    ['{"event":"error","code":"gone","message":"m"}', { kind: "lost" }],
    [
      '{"event":"error","code":"unsupported","message":"m"}',
      { kind: "failed", reason: "unsupported_xcode", detail: "m" },
    ],
    [
      '{"event":"error","code":"failed","message":"m"}',
      { kind: "failed", reason: "viewer", detail: "m" },
    ],
  ])("ends once, and leaves nothing running: %s", async (event, end) => {
    const { viewer, ends } = open();
    viewer.stdout.write(message("e", event));
    await settle();
    expect(ends).toEqual([end]);
    expect(tools.running()).toEqual([]);
  });

  it("notices a viewer that crashed or talks nonsense, but not one it stopped", async () => {
    const crashed = open();
    crashed.viewer.end(null);
    expect(crashed.ends).toMatchObject([{ kind: "failed", reason: "viewer" }]);
    const nonsense = open();
    nonsense.viewer.stdout.write("Segmentation fault");
    await settle();
    expect(nonsense.ends).toMatchObject([{ kind: "failed", reason: "viewer" }]);
    const stopped = open();
    stopped.stream.stop();
    expect(stopped.ends).toEqual([]);
    expect(tools.running()).toEqual([]);
  });
});
