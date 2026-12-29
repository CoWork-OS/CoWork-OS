import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PhoneFrame } from "../../../shared/phone-screen";
import { AndroidStream, parseScreenSize, recordCommand, recordingSize } from "../android-stream";
import type { StreamEnd } from "../phone-stream";
import type { FakeChild } from "./fake-tools";

const tools = await vi.hoisted(async () => (await import("./fake-tools")).fakeTools());
vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawn: tools.spawn,
}));

const SETTINGS = Buffer.from([0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x2a, 9, 0, 0, 0, 1, 0x68, 5]);
const KEY = Buffer.from([0, 0, 0, 1, 0x65, 0x88, 1, 2]);
const NEXT = Buffer.from([0, 0, 0, 1, 0x41, 0x9a, 7, 7]);
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** A phone whose shell answers what the stream asks it. */
function phone({ fingers = 1, unlimited = 1, size = "1080x2220", emulator = false } = {}) {
  const state = { size, commands: [] as string[], settings: { automatic: "1", rotation: "0" } };
  const answers = (command: string): string => {
    if (command.includes("grep -c motionevent")) {
      return `${fingers}\n${unlimited}\n  init=1x1 cur=${state.size} app=1x1\n`;
    }
    if (command.startsWith("dumpsys")) return `  cur=${state.size}\n`;
    if (command.startsWith("settings get"))
      return `${state.settings.automatic}\n${state.settings.rotation}\n`;
    return "";
  };
  tools.started = (shell: FakeChild) => {
    // A recording gets a command; the shell is told its commands later.
    if (shell.args.length > 4) return;
    shell.stdin.on("data", (chunk: Buffer) => {
      const [, command, mark] = /^([\s\S]*)\necho (\S+)\n$/.exec(chunk.toString())!;
      state.commands.push(command);
      shell.stdout.write(`${answers(command)}${mark}\n`);
    });
  };
  const frames: PhoneFrame[] = [];
  const ends: StreamEnd[] = [];
  const stream = new AndroidStream(
    { adb: "/sdk/adb", serial: "R58M", emulator, wake: true },
    { frame: (frame) => frames.push(frame), ended: (end) => ends.push(end) },
  );
  const recordings = () => tools.children.slice(1);
  return {
    commands: state.commands,
    state,
    stream,
    frames,
    ends,
    recordings,
    shell: tools.children[0],
  };
}

describe("an Android screen's stream", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    tools.children.length = 0;
  });
  afterEach(() => vi.useRealTimers());

  it("wakes the phone, asks what it can do and records in its shape", async () => {
    const { commands, frames, recordings, shell, stream } = phone();
    await wait(1);
    expect(shell.args).toEqual(["-s", "R58M", "shell", "-T"]);
    expect(commands[0]).toBe("input keyevent 224");
    const [recording] = recordings();
    expect(recording.args.slice(0, 4)).toEqual(["-s", "R58M", "shell", "-T"]);
    expect(recording.args[4]).toContain("--time-limit 0 --bit-rate 8M --size 784x1612 -");
    recording.stdout.write(Buffer.concat([SETTINGS, KEY]));
    await wait(20);
    recording.stdout.write(NEXT);
    await wait(20);
    expect(frames).toEqual([
      {
        id: 1,
        kind: "h264",
        key: true,
        codec: "avc1.42c02a",
        data: Buffer.concat([SETTINGS, KEY]),
      },
      { id: 2, kind: "h264", key: false, data: NEXT },
    ]);
    stream.stop();
    expect(tools.running()).toEqual([]);
  });

  it("lifts a finger that is still down before it ends", async () => {
    const { commands, stream } = phone();
    await wait(1);
    void stream.input({ kind: "touch", phase: "down", points: [[0.5, 0.5]] });
    void stream.input({ kind: "touch", phase: "move", points: [[0.5, 0.25]] });
    stream.stop();
    await wait(20);
    expect(commands.at(-1)).toBe("input motionevent UP 540 555");
    expect(tools.running()).toEqual([]);
  });

  it("records again when a recording ends, and in the new shape when the phone turned", async () => {
    const { state, recordings, frames, ends } = phone({ unlimited: 0 });
    await wait(1);
    expect(recordings()[0].args[4]).not.toContain("--time-limit");
    recordings()[0].stdout.write(Buffer.concat([SETTINGS, KEY]));
    await wait(20);
    recordings()[0].end(0);
    expect(recordings()).toHaveLength(2);
    state.size = "2220x1080";
    recordings()[1].stdout.write(Buffer.concat([SETTINGS, KEY]));
    await wait(1_500);
    expect(recordings()).toHaveLength(3);
    expect(recordings()[1].running).toBe(false);
    expect(recordings()[2].args[4]).toContain("--size 1600x778");
    // A still screen is not asked about.
    const asked = state.commands.length;
    await wait(5_000);
    expect(state.commands).toHaveLength(asked);
    expect(frames).toHaveLength(2);
    expect(ends).toEqual([]);
  });

  it("starts again instead of leaving pictures out, once the window is back", async () => {
    const { stream, recordings, frames } = phone();
    await wait(1);
    recordings()[0].stdout.write(Buffer.concat([SETTINGS, KEY]));
    for (let i = 0; i < 200; i += 1) recordings()[0].stdout.write(NEXT);
    await wait(20);
    expect(frames).toHaveLength(120);
    expect(recordings()).toHaveLength(1);
    expect(recordings()[0].running).toBe(false);
    stream.drawn(60, false);
    expect(recordings()).toHaveLength(2);
    recordings()[1].stdout.write(Buffer.concat([SETTINGS, KEY]));
    await wait(20);
    expect(frames.at(-1)).toMatchObject({ id: 121, key: true, codec: "avc1.42c02a" });
  });

  it("starts again after half a picture, and waits longer from then on", async () => {
    const { recordings, frames } = phone();
    await wait(1);
    recordings()[0].stdout.write(Buffer.concat([SETTINGS, KEY.subarray(0, 7)]));
    await wait(9);
    expect(frames).toHaveLength(1);
    recordings()[0].stdout.write(KEY.subarray(7));
    await wait(1);
    expect(recordings()).toHaveLength(2);
    recordings()[1].stdout.write(Buffer.concat([SETTINGS, KEY.subarray(0, 7)]));
    await wait(20);
    recordings()[1].stdout.write(KEY.subarray(7));
    await wait(40);
    expect(recordings()).toHaveLength(2);
    expect(frames).toHaveLength(2);
  });

  it("gives up when the window can't read the video again and again", async () => {
    const { stream, recordings, ends } = phone();
    await wait(1);
    for (let i = 0; i < 3; i += 1) stream.drawn(1, true);
    expect(recordings()).toHaveLength(4);
    expect(ends).toEqual([]);
    stream.drawn(1, true);
    expect(ends).toMatchObject([{ kind: "failed", reason: "stream" }]);
    expect(tools.running()).toEqual([]);
  });

  it("tries smaller sizes on phones that refuse one, then says what is wrong", async () => {
    const { recordings, ends } = phone();
    await wait(1);
    recordings()[0].end(1);
    expect(recordings()[1].args[4]).toContain("--size 624x1282");
    recordings()[1].end(1);
    expect(recordings()[2].args[4]).not.toContain("--size");
    recordings()[2].stderr.write("ERROR: unable to configure codec");
    await wait(1);
    recordings()[2].end(1);
    await wait(1);
    expect(ends).toEqual([
      { kind: "failed", reason: "stream", detail: "ERROR: unable to configure codec" },
    ]);
  });

  it("ends with the connection, and tells a phone that is too old", async () => {
    const pulled = phone();
    await wait(1);
    pulled.shell.end(1);
    expect(pulled.ends).toEqual([{ kind: "lost" }]);
    expect(tools.running()).toEqual([]);
    tools.children.length = 0;
    const old = phone();
    old.shell.stderr.write("error: target doesn't support PTY args -Tt");
    await wait(1);
    old.shell.end(1);
    expect(old.ends).toMatchObject([{ kind: "failed", reason: "stream" }]);
  });

  it("turns emulators and puts their own turning back, but never touches a phone's settings", async () => {
    const turn = { kind: "button", button: "turn" } as const;
    const emulator = phone({ emulator: true });
    await wait(1);
    const before = emulator.commands.length;
    await emulator.stream.input(turn);
    emulator.state.settings = { automatic: "0", rotation: "1" };
    await emulator.stream.input(turn);
    expect(emulator.commands.slice(before).filter((one) => one.includes("put"))).toEqual([
      "settings put system accelerometer_rotation 0\nsettings put system user_rotation 1",
      "settings put system user_rotation 0\nsettings put system accelerometer_rotation 1",
    ]);
    emulator.stream.stop();
    tools.children.length = 0;
    const real = phone();
    await wait(1);
    await real.stream.input(turn);
    expect(real.commands.join()).not.toContain("settings");
  });
});

it("asks the encoder for sizes it takes, in the phone's proportions", () => {
  expect(recordingSize({ width: 1080, height: 2220 }, 1600)).toBe("784x1612");
  expect(recordingSize({ width: 2560, height: 1600 }, 1600)).toBe("1600x1000");
  expect(recordingSize({ width: 720, height: 1280 }, 1600)).toBe("720x1280");
  expect(parseScreenSize("  init=1080x2220 440dpi cur=2220x1080 app=2220x1014")).toEqual({
    width: 2220,
    height: 1080,
  });
  expect(parseScreenSize("")).toBeUndefined();
  expect(recordCommand(undefined, false)).not.toMatch(/--size|--time-limit/);
});
