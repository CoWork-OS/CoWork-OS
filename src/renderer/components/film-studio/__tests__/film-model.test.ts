import { describe, expect, it } from "vitest";
import type { StudioShotProgress } from "../../../../shared/studio";
import {
  changedFields,
  countedProgress,
  coverageRuns,
  detectedInputs,
  filmHourlyUsd,
  filmNeedsYou,
  filmTotals,
  finishedFrames,
  meanLoad,
  missingFrames,
  nextShotCode,
  pictureVersion,
  shotVersions,
  shotWithoutClick,
  stripWidths,
  suggestedFolders,
} from "../film-model";
import { coverageOf, detectedShots, filmSnapshot, FILM_ID, machinesSnapshot } from "./fixtures";

/** What the main process would report for a shot whose finished frames are `done`. */
function counted(start: number, end: number, done: number[], newest = done.at(-1)) {
  const total = end - start + 1;
  const have = new Set(done);
  const gaps: Array<[number, number]> = [];
  for (let frame = done[0] ?? 0; frame <= (done.at(-1) ?? -1); frame += 1) {
    if (have.has(frame)) continue;
    const last = gaps.at(-1);
    if (last && last[1] === frame - 1) last[1] = frame;
    else gaps.push([frame, frame]);
  }
  const progress: StudioShotProgress = {
    shotId: "x",
    done: done.length,
    total,
    ...(done.length === 0 ? {} : { first: done[0], last: done.at(-1) }),
    // The main process lists the first 50.
    gaps: gaps.slice(0, 50),
    gapCount: gaps.length,
    empty: 0,
    coverage: coverageOf(total, (index) => have.has(start + index)),
    ...(newest === undefined ? {} : { newest: { frame: newest, path: "", at: 1 } }),
  };
  return { shot: { frameStart: start, frameEnd: end }, progress };
}

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

describe("finished and missing frames", () => {
  it.each([
    ["all", counted(0, 95, range(0, 95))],
    ["from the start", counted(312, 455, range(312, 359))],
    ["one frame", counted(0, 143, [0])],
    ["two frames in one stretch", counted(0, 143, [0, 1])],
    ["with gaps", counted(204, 311, [...range(204, 243), ...range(247, 263), ...range(265, 294)])],
    ["started in the middle", counted(0, 239, range(101, 180))],
    ["split between two workers", counted(0, 239, [...range(7, 60), ...range(120, 170)], 60)],
    ["a short shot", counted(10, 33, [...range(12, 15), ...range(20, 30)])],
  ])("finds them all: %s", (_, { shot, progress }) => {
    const { ranges, more } = missingFrames(shot, progress);
    expect(more).toBeUndefined();
    const missing = new Set(ranges.flatMap(([from, to]) => range(from, to)));
    const finished = finishedFrames(progress);
    expect(finished).toHaveLength(progress.done);
    expect([...finished, ...missing].sort((a, b) => a - b)).toEqual(
      range(shot.frameStart, shot.frameEnd),
    );
  });

  it("says how many gaps and frames are behind the last one that is listed", () => {
    // Every second frame, so 80 gaps, and the newest in the middle of those that are not listed.
    const done = Array.from({ length: 81 }, (_, index) => 10 + index * 2);
    const { shot, progress } = counted(0, 199, done, 130);
    const { ranges, more } = missingFrames(shot, progress);
    expect(ranges[0]).toEqual([0, 9]);
    expect(ranges.at(-1)).toEqual([171, 199]);
    expect(ranges).toHaveLength(52);
    expect(more).toEqual({ gaps: 30, frames: 30, after: 110 });
    expect(finishedFrames(progress).slice(-3)).toEqual([110, 130, 170]);
  });

  it("misses everything when nothing was counted", () => {
    const { shot, progress } = counted(456, 551, []);
    expect(missingFrames(shot, progress)).toEqual({ ranges: [[456, 551]] });
    expect(finishedFrames(progress)).toEqual([]);
    expect(finishedFrames(undefined)).toEqual([]);
  });

  it("never calls a missing frame finished, however many gaps there are", () => {
    // A small generator with a fixed start, so that a failure can be repeated.
    let state = 7;
    const random = () => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
      return state / 2_147_483_648;
    };
    for (let round = 0; round < 200; round += 1) {
      const start = Math.floor(random() * 500);
      const total = 1 + Math.floor(random() * 700);
      const share = random();
      const done = range(start, start + total - 1).filter(() => random() < share);
      const { shot, progress } = counted(start, start + total - 1, done);
      const have = new Set(done);
      const finished = finishedFrames(progress);
      const { ranges, more } = missingFrames(shot, progress);
      const missing = ranges.flatMap(([from, to]) => range(from, to));
      expect(finished.filter((frame) => !have.has(frame))).toEqual([]);
      expect(missing.filter((frame) => have.has(frame))).toEqual([]);
      expect(missing.length + (more?.frames ?? 0)).toBe(total - done.length);
      expect(Boolean(more)).toBe(progress.gapCount > 50);
      if (!more) expect(finished).toEqual(done);
    }
  });

  it("does not call a folder empty that was not read", () => {
    const { progress } = counted(0, 9, [1, 2]);
    const none = counted(0, 9, []).progress;
    const shot = { framesDir: "frames/s1" };
    expect(countedProgress(shot, none)).toBe(none);
    expect(countedProgress(shot, { ...none, error: "No answer." })).toBeUndefined();
    expect(countedProgress({ framesDir: "" }, none)).toBeUndefined();
    // Older counts are better than none.
    const old = { ...progress, error: "No answer." };
    expect(countedProgress(shot, old)).toBe(old);
  });

  it("asks for a new picture when a frame may have been drawn again", () => {
    const { progress } = counted(0, 9, [1, 2]);
    const shot = { framesDir: "a" };
    const again = { ...progress, newest: { frame: 1, path: "", at: 2 } };
    expect(pictureVersion(shot, again)).not.toBe(pictureVersion(shot, progress));
    expect(pictureVersion({ framesDir: "b" }, progress)).not.toBe(pictureVersion(shot, progress));
    const more = { ...progress, done: 3 };
    expect(pictureVersion(shot, more)).toBe(pictureVersion(shot, progress));
    expect(pictureVersion(shot, more, true)).not.toBe(pictureVersion(shot, progress, true));
  });

  it("joins equal stretches of the bar and never shows an unfinished one as full", () => {
    expect(coverageRuns([1, 1, 0.99, 0.01, 0, 0, 1])).toEqual([
      { start: 0, length: 2, share: 1 },
      { start: 2, length: 1, share: 0.75 },
      { start: 3, length: 1, share: 0.25 },
      { start: 6, length: 1, share: 1 },
    ]);
  });
});

describe("a film", () => {
  it("adds up its shots", () => {
    expect(filmTotals(filmSnapshot())).toEqual({
      frames: 720,
      done: 339,
      approved: 1,
      uncounted: 1,
    });
  });

  it("counts agents that wait and notes nobody answered", () => {
    const film = filmSnapshot();
    expect(filmNeedsYou(film)).toBe(2);
    expect(filmNeedsYou(film, { upTo: 0, ids: ["message-5"] })).toBe(1);
    const answer = { ...film.messages[0], id: "answer", seq: 7, toEveryone: false };
    expect(
      filmNeedsYou({
        ...film,
        messages: [...film.messages, { ...answer, toSeatIds: ["seat-light"] }],
      }),
    ).toBe(1);
    expect(
      filmNeedsYou({
        ...film,
        messages: [...film.messages, { ...answer, toSeatIds: ["seat-opus"] }],
      }),
    ).toBe(2);
  });

  it("says no price when one of its machines has none", () => {
    const machines = machinesSnapshot();
    expect(filmHourlyUsd(machines, FILM_ID)).toBeNull();
    const priced = { ...machines, jobs: machines.jobs.filter((job) => job.id !== "job-s3") };
    expect(filmHourlyUsd(priced, FILM_ID)).toBe(4.36);
    expect(filmHourlyUsd(priced, "another")).toBeNull();
    const one = (rentalId: string | undefined) => ({
      ...priced,
      machines: priced.machines.map((machine) => ({ ...machine, rentalId, hourlyUsd: 0 })),
    });
    expect(filmHourlyUsd(one("recovered"), FILM_ID)).toBeNull();
    expect(filmHourlyUsd(one(undefined), FILM_ID)).toBe(0);
  });

  it("leaves cards without a reading out of the mean load", () => {
    expect(meanLoad(machinesSnapshot())).toBeCloseTo((91 + 88 + 93 + 2) / 4);
    expect(meanLoad(machinesSnapshot({ machines: [] }))).toBeNull();
  });
});

describe("a shot handed in as videos", () => {
  const { shots, cuts } = filmSnapshot();
  const sound = { ...shots[0], id: "sound", code: "soundtrack", framesDir: "", frameEnd: 719 };
  const handedIn = [1, 3, 2].map((n) => ({
    ...cuts[0],
    id: `v${n}`,
    shotId: "sound",
    createdAt: n,
  }));

  it("lists its own videos, newest first, only while it has no frames folder", () => {
    const all = [...cuts, ...handedIn];
    expect(shotVersions(sound, all).map(({ id }) => id)).toEqual(["v3", "v2", "v1"]);
    expect(shotVersions({ ...sound, framesDir: "kareler/sound" }, all)).toEqual([]);
    expect(shotVersions(shots[0], all)).toEqual([]);
  });

  it("is as wide in the strip as the others usually are", () => {
    const drawn = [
      { ...shots[0], id: "short", framesDir: "a", frameStart: 1, frameEnd: 72 },
      { ...shots[0], id: "long", framesDir: "b", frameStart: 1, frameEnd: 144 },
    ];
    expect([...stripWidths([sound, ...drawn])]).toEqual([
      ["sound", 108],
      ["short", 72],
      ["long", 144],
    ]);
    // Nothing to go by yet: the planned lengths.
    expect([...stripWidths([{ ...sound, frameStart: 1, frameEnd: 50 }])]).toEqual([["sound", 50]]);
  });
});

describe("shots to save", () => {
  it("finds what the person changed in the form", () => {
    const [, shot] = filmSnapshot().shots;
    const { code, title, frameStart, frameEnd, framesDir } = shot;
    const form = { code, title, frameStart, frameEnd, framesDir };
    expect(changedFields(shot, form)).toEqual({});
    expect(changedFields(shot, { ...form, title: "Beans", frameEnd: 210 })).toEqual({
      title: "Beans",
      frameEnd: 210,
    });
    expect(changedFields(shot, { ...form, framesDir: "" })).toEqual({ framesDir: "" });
  });

  it("suggests the next code", () => {
    expect(nextShotCode([])).toBe("s1");
    expect(nextShotCode([{ code: "s1" }, { code: "s2" }])).toBe("s3");
    expect(nextShotCode([{ code: "sh020" }, { code: "sh009" }])).toBe("sh010");
    expect(nextShotCode([{ code: "S3" }, { code: "s2" }])).toBe("s4");
    expect(nextShotCode([{ code: "opening" }])).toBe("s1");
  });

  it("opens a shot beside the list, and closes only that one when the list needs the room", () => {
    expect(shotWithoutClick(true, undefined, "one", null)).toBe("one");
    expect(shotWithoutClick(true, "two", "one", null)).toBeUndefined();
    expect(shotWithoutClick(false, "one", "one", "one")).toBeNull();
    expect(shotWithoutClick(false, "two", "one", "one")).toBeUndefined();
    expect(shotWithoutClick(false, "one", "one", null)).toBeUndefined();
    expect(shotWithoutClick(false, undefined, "one", null)).toBeUndefined();
    expect(shotWithoutClick(true, undefined, undefined, null)).toBeUndefined();
  });

  it("checks the newest folder of each shot the film does not have", () => {
    const found = detectedShots();
    expect([...suggestedFolders(found, [])].sort()).toEqual([
      "kareler2/s10",
      "kareler4/s1",
      "kareler4/s2",
    ]);
    expect([...suggestedFolders(found, [{ code: "s1", framesDir: "kareler2/s1" }])].sort()).toEqual(
      ["kareler2/s10", "kareler4/s2"],
    );
  });

  it("adds folders in film order with codes that are free", () => {
    const inputs = detectedInputs(FILM_ID, detectedShots(), [{ code: "s1" }]);
    expect(inputs.map((shot) => shot.code)).toEqual(["s1-2", "s1-3", "s2", "s2-2", "s10"]);
    expect(new Set(inputs.map((shot) => shot.framesDir)).size).toBe(5);
  });
});
