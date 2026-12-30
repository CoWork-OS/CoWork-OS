import * as fs from "node:fs/promises";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StudioCut, StudioCutState } from "../../../../shared/studio";
import { FilmCuts, withFile } from "../film-cuts";
import { filmOf, MemoryStore, put, tempFolder } from "./helpers";

let root: string;
let store: MemoryStore;
let cuts: FilmCuts;

beforeEach(async () => {
  root = await tempFolder();
  await put(root, { "film.mp4": "content-A" });
  store = new MemoryStore();
  store.cuts.set("cut", {
    id: "cut",
    filmId: "film-1",
    shotId: null,
    path: "film.mp4",
    label: "First cut",
    fromSeatId: null,
    state: "new",
    createdAt: 1,
  });
  cuts = new FilmCuts({
    store: store.asStore(),
    publish: () => undefined,
    now: () => 1,
    place: async () => ({ film: filmOf(), workspaceRoot: root, filmRoot: root }),
    shot: async () => null,
    lock: (_filmId, work) => work(),
    signal: new AbortController().signal,
  });
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

const file = () => path.join(root, "film.mp4");
/** What a window that is opened now has on screen. */
const shown = async (): Promise<StudioCut> => {
  const stored = store.cuts.get("cut")!;
  return withFile(stored, (await cuts.files([stored], root)) ?? undefined);
};
const decide = (state: StudioCutState, seen: StudioCut) =>
  cuts.setState("film-1", "cut", state, seen);
/** Times on Linux advance in steps of some milliseconds. */
const aMoment = () => new Promise((resolve) => setTimeout(resolve, 30));

describe("taking a decision back", () => {
  it("leaves a newer decision about the same file alone", async () => {
    await decide("approved", await shown());
    const [first, second] = [await shown(), await shown()];
    await decide("changes", second);
    await expect(decide("new", first)).rejects.toThrow("The newer decision was kept");
    expect((await shown()).state).toBe("changes");
    await decide("new", await shown());
    expect((await shown()).state).toBe("new");
    // The other window asks for the same a moment later.
    await decide("new", second);
    expect((await shown()).state).toBe("new");
  });

  it("works without the file, but not on a decision made after it came back", async () => {
    await decide("approved", await shown());
    await fs.rm(file());
    const gone = await shown();
    expect(gone).toMatchObject({ state: "approved", missing: true });
    await put(root, { "film.mp4": "another picture" });
    await decide("approved", await shown());
    await expect(decide("new", gone)).rejects.toThrow("The newer decision was kept");
    await fs.rm(file());
    await decide("new", await shown());
    expect((await shown()).state).toBe("new");
  });
});

describe("the version of a file", () => {
  it("is another one after the file was rewritten in place with its size and date kept", async () => {
    const saved = new Date("2026-01-03T08:30:00Z");
    await fs.utimes(file(), saved, saved);
    await decide("approved", await shown());
    expect(await shown()).not.toHaveProperty("changed");
    await aMoment();
    await fs.writeFile(file(), "content-B");
    await fs.utimes(file(), saved, saved);
    expect((await shown()).changed).toBe(true);
  });

  it("keeps a legacy decision as history until the current file is reviewed", async () => {
    const { size, mtimeMs } = await fs.stat(file());
    const decidedVersion = `${size}-${Math.round(mtimeMs)}`;
    store.cuts.set("cut", { ...store.cuts.get("cut")!, state: "approved", decidedVersion });
    const old = await shown();
    expect(old).toMatchObject({ state: "approved", versionUnverified: true });
    await decide("approved", old);
    expect(await shown()).not.toHaveProperty("versionUnverified");
    expect((await shown()).decision).not.toBe(old.decision);
    await expect(decide("new", old)).rejects.toThrow("The newer decision was kept");
  });

  it("stays the same when only something about the file changed", async () => {
    await decide("approved", await shown());
    const before = await shown();
    const { ctimeMs } = await fs.stat(file());
    await aMoment();
    // As a tag in Finder or opening it in QuickTime does.
    await fs.chmod(file(), 0o600);
    expect((await fs.stat(file())).ctimeMs).not.toBe(ctimeMs);
    const after = await shown();
    expect(after.fileVersion).toBe(before.fileVersion);
    expect(after).not.toHaveProperty("changed");
  });

  it("keeps a large video approved after a metadata-only change, but checks unsampled bytes", async () => {
    const saved = new Date("2026-01-03T08:30:00Z");
    const video = Buffer.alloc(10 * 1024 * 1024, 1);
    await fs.writeFile(file(), video);
    await fs.utimes(file(), saved, saved);
    const first = await shown();
    await decide("approved", first);
    const approved = await shown();
    expect(approved.fileVersion).toBe(first.fileVersion);
    expect(approved.decision!.length).toBeLessThanOrEqual(80);
    const { ctimeMs } = await fs.stat(file());
    await aMoment();
    await fs.chmod(file(), 0o600);
    expect((await fs.stat(file())).ctimeMs).not.toBe(ctimeMs);
    expect(await shown()).toEqual(approved);
    await decide("changes", approved);
    const after = await shown();
    expect(after).toMatchObject({ state: "changes", fileVersion: first.fileVersion });
    await expect(decide("new", approved)).rejects.toThrow("The newer decision was kept");
    video[100_000] = 2;
    await fs.writeFile(file(), video);
    await fs.utimes(file(), saved, saved);
    expect((await shown()).changed).toBe(true);
    await expect(decide("approved", after)).rejects.toThrow("Look at the new version first");
    await decide("approved", await shown());
    expect(await shown()).not.toHaveProperty("changed");
  });

  it("tells large files apart by a part of their contents", async () => {
    const saved = new Date("2026-01-03T08:30:00Z");
    const film = Buffer.alloc(5 * 1024 * 1024, 1);
    const write = async () => {
      await aMoment();
      await fs.writeFile(file(), film);
      await fs.utimes(file(), saved, saved);
      return (await shown()).fileVersion;
    };
    const first = await write();
    expect(await write()).toBe(first);
    film[film.length - 1] = 2;
    expect(await write()).not.toBe(first);
  });

  it("invalidates a decision for a large video edited between two sampled blocks", async () => {
    const saved = new Date("2026-01-03T08:30:00Z");
    const video = Buffer.alloc(10 * 1024 * 1024, 1);
    await fs.writeFile(file(), video);
    await fs.utimes(file(), saved, saved);
    await decide("approved", await shown());
    const before = await shown();
    await aMoment();
    const handle = await fs.open(file(), "r+");
    try {
      await handle.write(Buffer.from([2]), 0, 1, 100_000);
    } finally {
      await handle.close();
    }
    await fs.utimes(file(), saved, saved);
    expect((await shown()).changed).toBe(true);
    await expect(decide("approved", before)).rejects.toThrow("Look at the new version first");
  });

  it("still matches a decision that was kept with only a size and a date", async () => {
    const { size, mtimeMs } = await fs.stat(file());
    const decidedVersion = `${size}-${Math.round(mtimeMs)}`;
    store.cuts.set("cut", { ...store.cuts.get("cut")!, state: "approved", decidedVersion });
    const before = await shown();
    expect(before).toMatchObject({ state: "approved" });
    expect(before).not.toHaveProperty("changed");
    await put(root, { "film.mp4": "another picture" });
    expect((await shown()).changed).toBe(true);
    await put(root, { "film.mp4": "content-A" });
    await decide("new", before);
    expect((await shown()).state).toBe("new");
  });
});
