import * as fs from "node:fs/promises";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isShotCode } from "../../../../shared/studio";
import { detectCuts } from "../cut-detect";
import { FrameFolders } from "../frame-scan";
import { detectShots, suggestShotCode } from "../shot-detect";
import { frames, put, tempFolder } from "./helpers";

let root: string;
beforeEach(async () => {
  root = await tempFolder();
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

const now = () => Date.now();
const detect = (existing: Array<{ code: string; framesDir: string }> = [], clock = now) =>
  detectShots({ root, folders: new FrameFolders({ now }), existing, now: clock });

async function age(folder: string, minutes: number) {
  const at = Date.now() / 1_000 - minutes * 60;
  for (const name of await fs.readdir(path.join(root, folder))) {
    await fs.utimes(path.join(root, folder, name), at, at);
  }
}

describe("detectShots", () => {
  it("finds the shots of a film with second passes, notes beside frames and older renders", async () => {
    await put(root, {
      ...frames("kareler2/s1", 0, 9),
      ...frames("kareler2/s1", 0, 9, (n) => `${n}.json`),
      // The wipe between two looks: at both ends only one of them is drawn.
      ...frames("kareler2/s2", 10, 16),
      ...frames("kareler2/s2", 13, 19, (n) => `${n}_y.exr`),
      ...frames("kareler2/s10", 20, 29),
      ...frames("kareler/s1", 0, 9),
      ...frames("kareler2/s1_old-20261229-1200", 0, 9),
      ...frames(".cowork/cache", 0, 9),
      ...frames("node_modules/pictures", 0, 9),
      "qa/v1.jpg": "x",
      "src/film.py": "x",
    });
    await age("kareler/s1", 60);
    await age("kareler2/s10", 5);
    const shots = await detect();
    expect(shots.map(({ modifiedAt: _at, ...shot }) => shot)).toEqual([
      shot("s1", "kareler2/s1", 0, 9, 10),
      shot("s2", "kareler2/s2", 10, 19, 10),
      shot("s10", "kareler2/s10", 20, 29, 10),
      shot("kareler-s1", "kareler/s1", 0, 9, 10),
    ]);
    expect(shots[0].modifiedAt).toBeGreaterThan(shots[3].modifiedAt);
  });

  const shot = (
    code: string,
    framesDir: string,
    frameStart: number,
    frameEnd: number,
    count: number,
  ) => ({ code, framesDir, frameStart, frameEnd, frames: count, extension: "exr" });

  it("keeps the codes of a render alike and gives the short ones to the fullest", async () => {
    await put(root, {
      ...frames("test/s2", 0, 5),
      ...frames("final/s1", 0, 19),
      ...frames("final/s2", 20, 39),
      ...frames("old/s1", 0, 9),
      ...frames("old/s3", 0, 9),
    });
    const codes = Object.fromEntries((await detect()).map((shot) => [shot.framesDir, shot.code]));
    expect(codes).toEqual({
      "test/s2": "test-s2",
      "final/s1": "s1",
      "final/s2": "s2",
      "old/s1": "old-s1",
      "old/s3": "old-s3",
    });
  });

  it("counts claims for the range and not as frames, and leaves out known folders", async () => {
    await put(root, {
      ...frames("s1", 0, 5),
      "s1/0006.exr": null,
      ...frames("s2", 0, 5),
    });
    expect(await detect([{ code: "S1", framesDir: "s2" }])).toMatchObject([
      { code: "s1-2", framesDir: "s1", frameStart: 0, frameEnd: 6, frames: 6 },
    ]);
  });

  it("finds frames in the film's own folder", async () => {
    await put(
      root,
      frames(".", 1, 8, (n) => `shot.${n}.png`),
    );
    expect(await detect()).toMatchObject([{ framesDir: ".", code: "shot", frameEnd: 8 }]);
  });

  it("does not follow links and stops when its time is over", async () => {
    await put(root, frames("a/deep", 0, 9));
    await fs.symlink(root, path.join(root, "a", "loop"));
    expect(await detect()).toHaveLength(1);
    let calls = 0;
    expect(await detect([], () => (calls += 2_000))).toEqual([]);
  });
});

describe("suggestShotCode", () => {
  const code = (parts: string[], taken: string[] = []) => suggestShotCode(parts, new Set(taken));

  it("makes valid codes out of any folder name", () => {
    expect(code(["Çekim ığdır 3"])).toBe("Cekim-igdir-3");
    expect(code(["cache", "5"])).toBe("cache-5");
    expect(code(["5"])).toBe("5");
    expect(code(["日本"])).toBe("shot");
    expect(code(["s1"], ["s1"])).toBe("s1-2");
    const long = code(["a-very-long-name-of-a-render-folder-shot-12"]);
    expect(isShotCode(long)).toBe(true);
    expect(long).toMatch(/shot-12$/);
  });
});

describe("detectCuts", () => {
  it("finds finished videos, newest first, and none beside frames", async () => {
    await put(root, {
      "v1.jpg": "x",
      "Film.mp4": "x",
      "out/Film_v2.MOV": "x",
      "out/_Film_v3.mp4": "half",
      "out/Film.tmp.mp4": "half",
      "out/empty.mp4": null,
      ...frames("kareler/s1", 0, 9),
      "kareler/s1/test.mp4": "x",
      "1/2/3/4/5/deep.mp4": "x",
    });
    const old = Date.now() / 1_000 - 600;
    await fs.utimes(path.join(root, "Film.mp4"), old, old);
    const cuts = await detectCuts({ root, now });
    expect(cuts.map((cut) => path.relative(root, cut.absolute))).toEqual([
      path.join("out", "Film_v2.MOV"),
      "Film.mp4",
    ]);
  });
});
