import { EventEmitter } from "node:events";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FramePictures, type FramePicturesDeps, type PictureProcess } from "../frame-picture";
import { put, tempFolder } from "./helpers";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

let root: string;
beforeEach(async () => {
  root = await tempFolder();
});
afterEach(async () => {
  vi.useRealTimers();
  await fs.rm(root, { recursive: true, force: true });
});

class FakeProcess extends EventEmitter implements PictureProcess {
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed = false;
  kill() {
    this.killed = true;
    this.end(null);
    return true;
  }
  end(code: number | null, output?: Buffer) {
    if (output) this.stdout.write(output);
    setImmediate(() => this.emit("close", code));
  }
}

function setup(extra: Partial<FramePicturesDeps> = {}) {
  const started: Array<{ command: string; args: string[]; process: FakeProcess }> = [];
  const pictures = new FramePictures({
    dir: path.join(root, "pictures"),
    now: Date.now,
    imageThumbnail: vi.fn(async () => JPEG),
    findProgram: async () => "/opt/homebrew/bin/ffmpeg",
    spawn: (command, args) => {
      const process = new FakeProcess();
      started.push({ command, args, process });
      return process;
    },
    ...extra,
  });
  return { pictures, started };
}

const file = (name: string) => path.join(root, name);
const waitForProcesses = (started: unknown[], count: number) =>
  vi.waitFor(() => expect(started).toHaveLength(count));

describe("FramePictures", () => {
  it("shows PNG through the system once and then from its folder", async () => {
    await put(root, { "0001.png": "picture" });
    const imageThumbnail = vi.fn(async () => JPEG);
    const { pictures } = setup({ imageThumbnail });
    const first = await pictures.get(file("0001.png"), 320);
    expect(first).toEqual({ dataUrl: `data:image/jpeg;base64,${JPEG.toString("base64")}` });
    expect(await pictures.get(file("0001.png"), 320)).toEqual(first);
    expect(imageThumbnail).toHaveBeenCalledTimes(1);
    // The frame was drawn again.
    await put(root, { "0001.png": "another picture" });
    await pictures.get(file("0001.png"), 320);
    expect(imageThumbnail).toHaveBeenCalledTimes(2);
  });

  it("converts OpenEXR with ffmpeg, at most two at once and each frame only once", async () => {
    await put(root, { "1.exr": "a", "2.exr": "b", "3.exr": "c" });
    const { pictures, started } = setup();
    const all = ["1.exr", "1.exr", "2.exr", "3.exr"].map((name) => pictures.get(file(name), 200));
    await waitForProcesses(started, 2);
    expect(started[0].command).toBe("/opt/homebrew/bin/ffmpeg");
    expect(started[0].args.join(" ")).toContain("min(200,iw)");
    started[0].process.end(0, JPEG);
    await waitForProcesses(started, 3);
    started[1].process.end(0, JPEG);
    started[2].process.end(0, JPEG);
    const results = await Promise.all(all);
    expect(results.every((result) => "dataUrl" in result)).toBe(true);
    expect(started).toHaveLength(3);
  });

  it("tries the layer of a multilayer file, then remembers that a frame is unreadable", async () => {
    await put(root, { "1.exr": "broken" });
    const { pictures, started } = setup();
    const result = pictures.get(file("1.exr"), 200);
    await waitForProcesses(started, 1);
    started[0].process.stderr.write("/private/path: Invalid data");
    started[0].process.end(1);
    await waitForProcesses(started, 2);
    expect(started[1].args).toContain("ViewLayer.Combined");
    started[1].process.end(0);
    const problem = { problem: expect.stringContaining("could not be read") };
    expect(await result).toEqual(problem);
    expect(JSON.stringify(await result)).not.toContain("/private");
    expect(await pictures.get(file("1.exr"), 200)).toEqual(problem);
    expect(started).toHaveLength(2);
  });

  it("does not call a file damaged that ffmpeg has no decoder for", async () => {
    await put(root, { "1.dpx": "whole" });
    const { pictures, started } = setup();
    const result = pictures.get(file("1.dpx"), 200);
    await waitForProcesses(started, 1);
    started[0].process.stderr.write("Not yet implemented in FFmpeg, patches welcome");
    started[0].process.end(1);
    expect(await result).toEqual({
      problem: expect.stringContaining("DPX of a kind that ffmpeg can't read"),
    });
  });

  it("asks for ffmpeg, and works as soon as it is installed", async () => {
    await put(root, { "1.exr": "a" });
    let ffmpeg: string | null = null;
    const { pictures, started } = setup({ findProgram: async () => ffmpeg });
    expect(await pictures.get(file("1.exr"), 200)).toEqual({
      problem: "Install ffmpeg to see OpenEXR frames.",
    });
    ffmpeg = "/usr/bin/ffmpeg";
    const again = pictures.get(file("1.exr"), 200);
    await waitForProcesses(started, 1);
    started[0].process.end(0, JPEG);
    expect(await again).toHaveProperty("dataUrl");
  });

  it("ends a converter that hangs and a running one when the app closes", async () => {
    await put(root, { "1.exr": "a", "2.exr": "b" });
    const { pictures, started } = setup();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const hanging = pictures.get(file("1.exr"), 200);
    while (started.length < 1) await new Promise((resolve) => setImmediate(resolve));
    vi.advanceTimersByTime(20_000);
    expect(await hanging).toHaveProperty("problem");
    expect(started).toHaveLength(1);
    vi.useRealTimers();

    const open = pictures.get(file("2.exr"), 200);
    await waitForProcesses(started, 2);
    await pictures.close();
    expect(started[1].process.killed).toBe(true);
    expect(await open).toHaveProperty("problem");
  });

  it("tries a frame again that ffmpeg did not get to", async () => {
    await put(root, { "1.exr": "a" });
    let busy = true;
    const { pictures, started } = setup();
    const start = pictures["deps"].spawn!;
    pictures["deps"].spawn = (command, args) => {
      if (busy) throw Object.assign(new Error("spawn EAGAIN"), { code: "EAGAIN" });
      return start(command, args);
    };
    expect(await pictures.get(file("1.exr"), 200)).toEqual({
      problem: expect.stringContaining("busy"),
    });
    busy = false;
    const killed = pictures.get(file("1.exr"), 200);
    await waitForProcesses(started, 1);
    started[0].process.end(null);
    expect(await killed).toEqual({ problem: expect.stringContaining("busy") });
    const again = pictures.get(file("1.exr"), 200);
    await waitForProcesses(started, 2);
    started[1].process.end(0, JPEG);
    expect(await again).toHaveProperty("dataUrl");
  });

  it("takes a frame of a video with ffmpeg, and the system's picture without it", async () => {
    await put(root, { "1.mp4": "video", "2.mp4": "video", "3.mp4": "broken" });
    const imageThumbnail = vi.fn(async (): Promise<Buffer | null> => JPEG);
    const { pictures, started } = setup({ imageThumbnail });
    const result = pictures.get(file("1.mp4"), 320);
    await waitForProcesses(started, 1);
    expect(started[0].args.join(" ")).toContain("thumbnail=");
    started[0].process.end(0, JPEG);
    expect(await result).toHaveProperty("dataUrl");
    expect(imageThumbnail).not.toHaveBeenCalled();

    const without = setup({ findProgram: async () => null });
    expect(await without.pictures.get(file("2.mp4"), 320)).toHaveProperty("dataUrl");

    imageThumbnail.mockResolvedValue(null);
    const broken = pictures.get(file("3.mp4"), 320);
    await waitForProcesses(started, 2);
    started[1].process.end(1);
    const problem = { problem: expect.stringContaining("could not be read") };
    expect(await broken).toEqual(problem);
    expect(await pictures.get(file("3.mp4"), 320)).toEqual(problem);
    expect(started).toHaveLength(2);
  });

  it("says what is wrong with files that are empty, gone or no pictures", async () => {
    await put(root, { "1.exr": null, "a.txt": "x" });
    const { pictures, started } = setup();
    expect(await pictures.get(file("1.exr"), 200)).toEqual({
      problem: "This frame is still empty.",
    });
    expect(await pictures.get(file("2.exr"), 200)).toHaveProperty("problem");
    expect(await pictures.get(file("a.txt"), 200)).toHaveProperty("problem");
    expect(started).toHaveLength(0);
  });

  it("removes the oldest pictures above its limit and nothing that is not its own", async () => {
    const kept = path.join(root, "pictures");
    const name = (letter: string) => `${letter.repeat(64)}.jpg`;
    await put(kept, { [name("a")]: "x".repeat(60), [name("b")]: "x".repeat(60), "note.txt": "x" });
    await fs.utimes(path.join(kept, name("a")), 1_000, 1_000);
    await put(root, { "1.png": "picture" });
    const { pictures } = setup({ maxCacheBytes: 100 });
    await pictures.get(file("1.png"), 200);
    await vi.waitFor(async () => {
      const names = await fs.readdir(kept);
      expect(names).not.toContain(name("a"));
      expect(names).toEqual(expect.arrayContaining([name("b"), "note.txt"]));
    });
  });
});
