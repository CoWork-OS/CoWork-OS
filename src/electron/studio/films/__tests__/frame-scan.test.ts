import * as fs from "node:fs/promises";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FrameFolders, measureShot, readFolderNames, type FolderReading } from "../frame-scan";
import { frames, put, shotOf, tempFolder } from "./helpers";

let root: string;
let now: number;
beforeEach(async () => {
  root = await tempFolder();
  now = Date.now();
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

const folder = () => path.join(root, "s1");
const measure = (reading: FolderReading, extra = {}) =>
  measureShot(shotOf(extra), reading, (name) => `s1/${name}`, now);

async function setDate(name: string, at: number) {
  await fs.utimes(path.join(folder(), name), at / 1_000, at / 1_000);
}

describe("FrameFolders", () => {
  it("counts finished frames, claims, gaps and leaves notes and temporary files out", async () => {
    await put(root, {
      ...frames("s1", 0, 2),
      ...frames("s1", 5, 6),
      ...frames("s1", 0, 9, (n) => `${n}.json`),
      ...frames("s1", 0, 1, (n) => `${n}_y.exr`),
      "s1/0003.exr": null,
      "s1/_0004.exr": "half",
      "s1/0007.exr.tmp": "half",
      "s1/0040.exr": "another shot",
    });
    await setDate("0005.exr", now + 1_000);
    const progress = measure(await new FrameFolders({ now: () => now }).read(folder(), 0));
    expect(progress).toMatchObject({
      done: 5,
      total: 10,
      empty: 1,
      first: 0,
      last: 6,
      gaps: [[3, 4]],
      gapCount: 1,
      newest: { frame: 5, path: "s1/0005.exr" },
    });
    expect(progress.coverage).toHaveLength(60);
    expect(progress.coverage.slice(0, 18)).toEqual(Array.from({ length: 18 }, () => 1));
    expect(progress.coverage.slice(18, 30)).toEqual(Array.from({ length: 12 }, () => 0));
    expect(progress.error).toBeUndefined();
  });

  it("sees a claimed frame become finished although the date of the folder stays", async () => {
    await put(root, { ...frames("s1", 0, 1), "s1/0002.exr": null });
    const old = now - 60 * 60_000;
    await fs.utimes(folder(), old / 1_000, old / 1_000);
    const folders = new FrameFolders({ now: () => now });
    expect(measure(await folders.read(folder(), 0))).toMatchObject({ done: 2, empty: 1 });
    await fs.writeFile(path.join(folder(), "0002.exr"), "picture");
    now += 5_000;
    expect(measure(await folders.read(folder(), 0))).toMatchObject({ done: 3, empty: 0 });
  });

  it("answers from memory while the reading is young, and reads again when told to forget", async () => {
    await put(root, frames("s1", 0, 1));
    const folders = new FrameFolders({ now: () => now });
    await folders.read(folder(), 10_000);
    await put(root, frames("s1", 2, 2));
    expect(measure(await folders.read(folder(), 10_000)).done).toBe(2);
    folders.forget(folder());
    expect(measure(await folders.read(folder(), 10_000)).done).toBe(3);
  });

  it("does not keep a reading that began before it was told to forget", async () => {
    await put(root, frames("s1", 0, 1));
    const folders = new FrameFolders({ now: () => now });
    const early = folders.read(folder(), 10_000);
    folders.forget(folder());
    await early;
    await put(root, frames("s1", 2, 2));
    expect(measure(await folders.read(folder(), 10_000)).done).toBe(3);
  });

  it("follows frames that are replaced and removed", async () => {
    await put(root, frames("s1", 0, 4));
    const folders = new FrameFolders({ now: () => now });
    await folders.read(folder(), 0);
    await fs.rm(path.join(folder(), "0002.exr"));
    now += 5_000;
    expect(measure(await folders.read(folder(), 0))).toMatchObject({ done: 4, gaps: [[2, 2]] });
  });

  it("ignores empty EXR files when picking the main sequence", async () => {
    await put(root, {
      ...frames("s1", 0, 9, (n) => `${n}.png`),
      ...frames("s1", 0, 5),
      "s1/0006.exr": null,
      "s1/0007.exr": null,
      "s1/0008.exr": null,
      "s1/0009.exr": null,
    });
    for (let n = 0; n < 10; n += 1) await setDate(`000${n}.png`, now - 60 * 60_000 + n * 1_000);
    const folders = new FrameFolders({ now: () => now });
    const again = measure(await folders.read(folder(), 0));
    expect(again).toMatchObject({
      done: 10,
      uncounted: "6 newer EXR frames in this folder are not counted.",
    });
    // The folder itself was read without a problem.
  });

  it("names the frames of a shot that is drawn again in another file type", async () => {
    await put(root, {
      ...frames("s1", 0, 9, (n) => `${n}.png`),
      ...frames("s1", 0, 5),
      "s1/0006.exr": null,
    });
    for (let n = 0; n < 10; n += 1) await setDate(`000${n}.png`, now - 60 * 60_000 + n * 1_000);
    const folders = new FrameFolders({ now: () => now });
    const again = measure(await folders.read(folder(), 0));
    expect(again).toMatchObject({
      done: 10,
      uncounted: "6 newer EXR frames in this folder are not counted.",
    });
    // The folder itself was read without a problem.
    expect(again).not.toHaveProperty("error");

    await put(root, frames("s1", 6, 9));
    now += 5_000;
    const whole = measure(await folders.read(folder(), 0));
    expect(whole).toMatchObject({ done: 10, newest: { path: "s1/0009.exr" } });
    expect(whole).not.toHaveProperty("uncounted");
  });

  it("tells a missing folder from an unreadable one", async () => {
    const folders = new FrameFolders({ now: () => now });
    expect((await folders.read(folder(), 0)).exists).toBe(false);
    await put(root, { s2: "a file" });
    await expect(folders.read(path.join(root, "s2"), 0)).rejects.toThrow("not a folder");
  });

  it("stops when the app closes and at the limit of files", async () => {
    await put(root, frames("s1", 0, 20));
    const closing = new AbortController();
    const folders = new FrameFolders({ now: () => now, signal: closing.signal });
    closing.abort();
    await expect(folders.read(folder(), 0)).rejects.toThrow();
    const names = await readFolderNames(folder(), { maxFiles: 10 });
    expect(names.truncated).toBe(true);
    expect(names.sequences[0].frames.size).toBe(10);
  });

  it("lets the rest of the app work while a large folder is read", async () => {
    await fs.mkdir(folder());
    const names = Object.keys(frames("s1", 0, 3_999));
    for (let start = 0; start < names.length; start += 200) {
      await Promise.all(
        names.slice(start, start + 200).map((name) => fs.writeFile(path.join(root, name), "x")),
      );
    }
    let turns = 0;
    const ticking = setInterval(() => (turns += 1), 1);
    try {
      const reading = await new FrameFolders({ now: () => now }).read(folder(), 0);
      expect(measure(reading, { frameEnd: 3_999 }).done).toBe(4_000);
    } finally {
      clearInterval(ticking);
    }
    expect(turns).toBeGreaterThan(2);
  });
});

describe("measureShot", () => {
  const reading = (dates: Record<number, number>): FolderReading => ({
    exists: true,
    truncated: false,
    at: now,
    sequences: [
      {
        prefix: "",
        extension: "exr",
        digits: 4,
        frames: new Map(
          Object.entries(dates).map(([number, mtimeMs]) => [
            Number(number),
            { number: Number(number), name: `${number}.exr`, size: 1, mtimeMs },
          ]),
        ),
      },
    ],
  });

  it("works out the speed from the last ten minutes only", () => {
    const before = now - 3 * 60 * 60_000;
    const minute = 60_000;
    const running = reading({
      0: before,
      1: before,
      2: now - 3 * minute,
      3: now - 2.5 * minute,
      4: now - 2 * minute,
      5: now - 1.5 * minute,
    });
    expect(measure(running).perMinute).toBe(2);
  });

  it("gives no speed after the render stopped or when frames were copied at once", () => {
    const minute = 60_000;
    const stopped = reading({ 0: now - 9 * minute, 1: now - 8.5 * minute, 2: now - 8 * minute });
    expect(measure(stopped).perMinute).toBeUndefined();
    const copied = reading({ 0: now - 900, 1: now - 600, 2: now - 300, 3: now });
    expect(measure(copied).perMinute).toBeUndefined();
    expect(measure(reading({ 0: now - 60_000, 1: now })).perMinute).toBeUndefined();
  });

  it("fills the coverage of short, long and huge shots", () => {
    const one = measure(reading({ 3: now }), { frameStart: 3, frameEnd: 3 });
    expect(one.coverage).toEqual(Array.from({ length: 60 }, () => 1));
    const all = Object.fromEntries(Array.from({ length: 97 }, (_, i) => [i + 96, now]));
    expect(measure(reading(all), { frameStart: 96, frameEnd: 192 }).coverage).toEqual(
      Array.from({ length: 60 }, () => 1),
    );
    const huge = measure(reading({ 0: now, 999_999: now }), { frameEnd: 999_999 });
    expect(huge.gaps).toEqual([[1, 999_998]]);
    expect(huge.coverage[0]).toBeGreaterThan(0);
  });

  it("names the first fifty gaps, and says how many there are and where the frames end", () => {
    const every = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [i * 2 + 4, now]));
    const { gaps, gapCount, first, last } = measure(reading(every), { frameEnd: 200 });
    expect(gaps).toHaveLength(50);
    expect(gaps[0]).toEqual([5, 5]);
    expect({ gapCount, first, last }).toEqual({ gapCount: 79, first: 4, last: 162 });
    const nothing = measure(reading({}));
    expect(nothing).toMatchObject({ done: 0, gapCount: 0 });
    expect(nothing).not.toHaveProperty("first");
    expect(nothing).not.toHaveProperty("last");
  });
});
