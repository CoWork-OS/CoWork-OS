import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  areScattered,
  clearEmptyFrames,
  listRemoteFrames,
  secondsPerFrame,
  slowerThanBefore,
  selectFrames,
} from "../remote-frames";
import { readRemoteStat } from "../remote-stat";
import { LocalMachine, machine } from "./local-machine";

const place = { workFolder: "cowork/film", remoteDir: "out/s 1", start: 1, end: 10 };
let box: LocalMachine;

beforeEach(() => {
  box = new LocalMachine();
});
afterEach(() => box.remove());

const frame = (name: string, content = "x", age = 100) =>
  box.write(`home/cowork/film/out/s 1/${name}`, content, age);

describe("frames on a machine", () => {
  it.each([
    "8 100.5000000000-53-18446744073709551615-101.0000000000 gün ışığı 0001.exr",
    "8 100.5-53-7-101.75 ./gün ışığı 0001.exr",
  ])("separates the time used for frame age from the file identity in %s", (row) => {
    const stat = readRemoteStat(row);
    const found = selectFrames([stat], { start: 1, end: 1 }, 200);
    expect(found.newestAge).toBe(99.5);
    expect(found.frames).toMatchObject([{ age: 99.5, bytes: 8, name: "gün ışığı 0001.exr" }]);
    expect(found.frames[0].stamp).toBe(stat.stamp);
  });

  it("counts finished frames of the range and names the empty ones", async () => {
    frame("0001.exr", "abc", 300);
    frame("0002.exr", "abcd", 20);
    frame("0003.exr", "", 500);
    frame("0011.exr");
    frame("0001_depth.exr");
    frame("_0004.exr");
    frame("0005.tmp.exr");
    frame("render.log", "log", 2);
    const found = await listRemoteFrames(box.run, machine, place);
    expect(found.frames.map(({ frame: number, bytes }) => [number, bytes])).toEqual([
      [1, 3],
      [2, 4],
    ]);
    expect(found.empty).toEqual(["0003.exr"]);
    // The depth of frame 1 is no frame, but it must not be lost with the machine.
    expect(found.beside.map((file) => file.name)).toContain("0001_depth.exr");
    expect(found.frames[1].age).toBeGreaterThanOrEqual(19);
    expect(found.frames[1].age).toBeLessThan(60);
    expect(found.newestAge).toBeLessThan(15);
  });

  it("finds nothing in a folder that is not there, and does not hide a failure", async () => {
    expect(await listRemoteFrames(box.run, machine, place)).toEqual({
      frames: [],
      empty: [],
      beside: [],
    });
    box.offline = true;
    await expect(listRemoteFrames(box.run, machine, place)).rejects.toThrow("Could not reach");
  });

  it("takes the frames as one sequence, not small previews beside them", () => {
    const files = ["a_0001.exr", "a_0002.exr", "p_0001.png"].map((name) => ({
      name,
      bytes: 1,
      stamp: "100.5",
    }));
    const found = selectFrames(files, { start: 1, end: 2 }, 200);
    expect(found.frames.map((entry) => entry.name)).toEqual(["a_0001.exr", "a_0002.exr"]);
    expect(found.newestAge).toBe(99.5);
  });

  it("counts what a job drew, and keeps the earlier render in another file type beside it", () => {
    const drawn = (type: string, count: number, from: number) =>
      Array.from({ length: count }, (_, index) => ({
        name: `${String(index + 1).padStart(4, "0")}.${type}`,
        bytes: 1,
        stamp: String(from + index),
      }));
    const files = [...drawn("png", 144, 1_000), ...drawn("exr", 100, 5_000)];
    const range = { start: 1, end: 144 };
    const later = selectFrames(files, range, 6_000, { startedAgo: 1_010 });
    expect(later.frames).toHaveLength(100);
    expect(later.frames[0].name).toBe("0001.exr");
    // The old ones still come back before the machine ends.
    expect(later.beside).toHaveLength(144);
    // The job that drew those keeps them, also the last one, written as its command ended.
    const first = selectFrames(files, range, 6_000, { startedAgo: 5_010, endedAgo: 4_860 });
    expect(first.frames).toHaveLength(144);
    expect(first.frames[0].name).toBe("0001.png");
  });

  it("finds the frames a job reserved, whatever was drawn in their place later", () => {
    const file = (name: string, bytes: number, at: number) => ({ name, bytes, stamp: String(at) });
    const files = [
      ...[1, 2, 3].map((n) => file(`000${n}.png`, 1, 1_000)),
      file("0004.png", 0, 1_000),
      ...[1, 2, 3, 4].map((n) => file(`000${n}.exr`, 1, 5_000)),
    ];
    const job = { startedAgo: 5_010, endedAgo: 4_900 };
    expect(selectFrames(files, { start: 1, end: 4 }, 6_000, job).empty).toEqual(["0004.png"]);
    // Also when it failed before it finished one.
    const failed = [
      ...[1, 2, 3, 4].map((n) => file(`000${n}.png`, 1, 1_000)),
      ...[1, 2].map((n) => file(`000${n}.exr`, 0, 5_000)),
    ];
    const again = selectFrames(failed, { start: 1, end: 4 }, 6_000, { startedAgo: 1_010 });
    expect(again.empty).toEqual(["0001.exr", "0002.exr"]);
  });

  it("does not count old PNGs for a job with only empty EXR reservations", () => {
    const files = [
      ...[1, 2, 3, 4].map((n) => ({ name: "000" + n + ".png", bytes: 42, stamp: "1000" })),
      ...[1, 2].map((n) => ({ name: "000" + n + ".exr", bytes: 0, stamp: "5000" })),
    ];
    const result = selectFrames(files, { start: 1, end: 4 }, 6000, { startedAgo: 1010 });
    expect(result.empty).toHaveLength(2);
    expect(result.frames.map((f) => f.name)).toEqual([]);
    expect(result.beside).toHaveLength(4);
  });

  it("keeps a completed PNG run separate from a failed render with mixed-age previews", () => {
    const files = [
      { name: "0001.png", stamp: "40", bytes: 42 },
      { name: "0002.png", stamp: "120", bytes: 42 },
      { name: "0001.exr", stamp: "110", bytes: 0 },
    ];
    const range = { start: 1, end: 2 };
    const span = { startedAgo: 100, endedAgo: 60 };
    const aborted = { ...span, interrupted: true };
    expect(selectFrames(files, range, 200, span).frames).toHaveLength(2);
    const mixed = selectFrames(files, range, 200, aborted);
    expect(mixed.frames).toHaveLength(0);
    expect(mixed.beside).toHaveLength(2);
    // Both PNGs are this job's own, or the EXR belongs to a later job.
    expect(selectFrames(files, range, 200, { ...aborted, nextAgo: 95 }).frames).toHaveLength(2);
    files[0].stamp = "115";
    expect(selectFrames(files, range, 200, aborted).frames).toHaveLength(2);
  });

  it("keeps layer files with multiple numbers", () => {
    const files = ["0101_CryptoObject00.exr", "s1_beauty_0101_depth.exr"].map((name) => ({
      name,
      bytes: 42,
      stamp: "110",
    }));
    const result = selectFrames(files, { start: 101, end: 120 }, 200);
    expect(result.frames).toHaveLength(0);
    expect(result.beside.map((f) => f.name)).toEqual(files.map((f) => f.name));
  });

  it("keeps the first job stable when the next one starts in four seconds", () => {
    const files = [
      ...[1, 2, 3, 4].map((n) => ({ name: "000" + n + ".png", bytes: 42, stamp: String(99 + n) })),
      ...[1, 2].map((n) => ({ name: "000" + n + ".exr", bytes: 42, stamp: String(107 + n) })),
    ];
    const span = { startedAgo: 101, endedAgo: 96 };
    const range = { start: 1, end: 4 };
    const first = selectFrames(files.slice(0, 4), range, 200, span);
    expect(first.frames).toHaveLength(4);
    expect(selectFrames(files, range, 200, span).frames).toEqual(first.frames);
  });

  it("knows the usual time per frame only from three frames on", () => {
    const at = (age: number) => ({ frame: 1, name: "", bytes: 1, stamp: "", age });
    expect(secondsPerFrame([at(10), at(70)])).toBeUndefined();
    expect(secondsPerFrame([at(130), at(10), at(70)])).toBe(60);
  });

  it("keeps all data passes for transfer without counting a longer prefix as the render", () => {
    const files = ["depth_0001.exr", "depth_0002.exr", "mask_0002.exr"].map((name) => ({
      name,
      bytes: 42,
      stamp: "100.5",
    }));
    const alone = selectFrames(files, place, 200);
    expect(alone.frames).toEqual([]);
    expect(alone.beside.map((file) => file.name)).toEqual(files.map((file) => file.name));
    files.push({ name: "beauty_0001.exr", bytes: 42, stamp: "110" });
    const mixed = selectFrames(files, place, 200);
    expect(mixed.frames.map((file) => file.name)).toEqual(["beauty_0001.exr"]);
    expect(mixed.beside).toEqual(alone.beside);
  });

  it("clears only old, empty files it was asked for", async () => {
    frame("0001.exr", "", 300);
    frame("0002.exr", "", 1);
    frame("0003.exr", "full", 300);
    frame("0004.exr", "", 300);
    const names = ["0001.exr", "0002.exr", "0003.exr"];
    await clearEmptyFrames(box.run, machine, { ...place, names });
    const left = ["0001", "0002", "0003", "0004"].filter((name) =>
      box.exists(`home/cowork/film/out/s 1/${name}.exr`),
    );
    expect(left).toEqual(["0002", "0003", "0004"]);
  });
});

describe("frames far apart", () => {
  const at = (...frames: number[]) => frames.map((frame) => ({ frame }));

  it("are those of a job for some frames, not of one that draws a whole range", () => {
    expect(areScattered(at(3515, 5000, 6200, 7800, 9000, 11000, 14697))).toBe(true);
    expect(areScattered(at(250, 125, 165))).toBe(true);
    expect(areScattered(at())).toBe(false);
    expect(areScattered(at(3515))).toBe(false);
    // Eight workers in turn, and two cards with a half each.
    expect(areScattered(at(1, 9, 17, 25, 2, 10, 18, 26))).toBe(false);
    expect(areScattered(at(1, 2, 3, 5000, 5001, 5002))).toBe(false);
  });
});

describe("a job that became slower", () => {
  /** Frames that took this many seconds each, the newest one last, and the newest just finished. */
  const drawn = (...seconds: number[]) => {
    let age = 0;
    return [...seconds].reverse().map((took) => {
      const frame = { age };
      age += took;
      return frame;
    });
  };
  const steady = Array<number>(12).fill(21);
  const job = { startedAgo: 1e6, cards: 1 };

  it("sees the pace of the Mars flame: 21 s a frame, then 80 to 190 s", () => {
    const found = slowerThanBefore(drawn(...steady, 80, 120, 190, 150, 90), job);
    expect(found?.before).toBe(21);
    expect(found?.now).toBeGreaterThan(100);
    // It stays slow: most of its frames are slow ones by now.
    expect(slowerThanBefore(drawn(...steady, ...Array<number>(60).fill(100)), job)).toEqual({
      before: 21,
      now: 100,
    });
  });

  it("says nothing of a steady job, one slow frame, short frames or too few of them", () => {
    expect(slowerThanBefore(drawn(...steady, 25, 30, 28, 24), job)).toBeUndefined();
    expect(slowerThanBefore(drawn(...steady, 90), job)).toBeUndefined();
    expect(slowerThanBefore(drawn(...steady.map(() => 1), 5, 5, 5, 5), job)).toBeUndefined();
    expect(slowerThanBefore(drawn(21, 21, 21, 100, 100, 100), job)).toBeUndefined();
  });

  it.each([
    { cards: 8, workers: 8 },
    { cards: 8, workers: 16 },
    { cards: 4, workers: 8 },
    { cards: 1, workers: 3 },
    { cards: 1, workers: 5 },
    { cards: 1, workers: 7 },
    { cards: 1, workers: 12 },
  ])("keeps $workers workers that finish together on $cards cards apart from a change", (on) => {
    const burst = (seconds: number, count = on.workers) =>
      [seconds, ...Array<number>(on.workers).fill(0)].slice(0, count);
    const before = Array.from({ length: 20 }, () => burst(240)).flat();
    for (let done = 1; done <= on.workers; done += 1) {
      const frames = drawn(...before, ...burst(240, done));
      expect(slowerThanBefore(frames, { startedAgo: 1e6, cards: on.cards })).toBeUndefined();
    }
    const slow = Array.from({ length: 12 }, () => burst(1_200)).flat();
    const found = slowerThanBefore(drawn(...before, ...slow), {
      startedAgo: 1e6,
      cards: on.cards,
    });
    expect(found!.now / found!.before).toBeGreaterThan(3);
  });

  it("does not take the bursts of several cards or an earlier run for a change", () => {
    const bursts = Array.from({ length: 12 }, () => [84, 0, 0, 0]).flat();
    expect(slowerThanBefore(drawn(...bursts), { startedAgo: 1e6, cards: 4 })).toBeUndefined();
    const fastRunBefore = drawn(...steady, ...Array<number>(8).fill(100));
    expect(slowerThanBefore(fastRunBefore, { startedAgo: 790, cards: 1 })).toBeUndefined();
  });
});
