import * as fs from "node:fs/promises";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isShotCounted,
  STUDIO_LIMITS,
  type StudioChange,
  type StudioFilmInput,
  type StudioMessage,
  type StudioShot,
  type StudioShotInput,
} from "../../../../shared/studio";
import type { StoredSeat } from "../../contracts";
import { FilmService, type FilmServiceDeps } from "../film-service";
import { getTempWorkspaceRoot } from "../../../utils/temp-workspace";
import { describePathProblem } from "../../projects/project-paths";
import { filmOf, frames, MemoryStore, put, shotOf, tempFolder } from "./helpers";

let root: string;
let workspace: string;
let outside: string;
let store: MemoryStore;
let changes: StudioChange[];
let films: FilmService;
const service = (extra: Partial<FilmServiceDeps> = {}) =>
  new FilmService({
    store: store.asStore(),
    publish: (change) => changes.push(change),
    now: Date.now,
    dataDir: path.join(root, "data"),
    workspace: async (id) => (id === "ws" ? { id, name: "Films", path: workspace } : null),
    imageThumbnail: async (file) => Buffer.from(path.basename(file)),
    findProgram: async () => null,
    watchIntervalMs: 20,
    ...extra,
  });

beforeEach(async () => {
  root = await tempFolder();
  workspace = path.join(root, "workspace");
  outside = path.join(root, "outside");
  await put(workspace, { "foundry/README.md": "x", "other/out.mp4": "x" });
  await put(outside, { "secret.mp4": "x", ...frames("frames", 0, 9, (n) => `${n}.png`) });
  store = new MemoryStore();
  store.films.set("film-1", filmOf());
  changes = [];
  films = service();
});
afterEach(async () => {
  await films.close();
  await fs.rm(root, { recursive: true, force: true });
});

const film = (name = "") => path.join(workspace, "foundry", name);
const shotInput = (extra: Partial<StudioShotInput> = {}): StudioShotInput => {
  const { position: _p, updatedAt: _u, id: _id, ...input } = shotOf();
  return { ...input, ...extra };
};
const filmInput = (extra: Partial<StudioFilmInput> = {}): StudioFilmInput => ({
  workspaceId: "ws",
  name: "Foundry",
  brief: "",
  folder: "foundry",
  fps: 24,
  width: 1920,
  height: 1080,
  ...extra,
});

describe("paths of a film", () => {
  it("accepts existing and new paths inside the film", async () => {
    expect(await films.pathInProject(filmOf(), "README.md")).toBe(film("README.md"));
    expect(await films.pathInProject(filmOf(), "out/new/film.mp4")).toBe(film("out/new/film.mp4"));
    expect(await films.pathInProject(filmOf(), "..notes")).toBe(film("..notes"));
  });

  it("refuses paths and links that lead out of it", async () => {
    await fs.symlink(outside, film("link"));
    await fs.symlink(path.join(root, "nowhere"), film("dangling"));
    for (const bad of [
      "../other/out.mp4",
      "/etc/passwd",
      "a/../../other",
      "link/secret.mp4",
      "link/new/file.exr",
      "dangling",
      "dangling/0001.exr",
      "a\0b",
    ]) {
      await expect(films.pathInProject(filmOf(), bad), bad).rejects.toThrow();
    }
  });

  it("shows a picture of a session only from inside the workspace", async () => {
    await fs.writeFile(path.join(workspace, "seen.png"), "picture");
    await fs.writeFile(path.join(outside, "secret.png"), "picture");
    await fs.symlink(outside, path.join(workspace, "way-out"));
    for (const inside of ["seen.png", path.join(workspace, "seen.png")]) {
      expect(await films.workspacePicture("film-1", inside, 320), inside).toHaveProperty("dataUrl");
    }
    const secret = path.join(outside, "secret.png");
    for (const bad of [secret, path.relative(workspace, secret), "way-out/secret.png"]) {
      expect(await films.workspacePicture("film-1", bad, 320), bad).toEqual({
        problem: "This picture is outside the project's folder.",
      });
    }
  });

  it("looks in the project's own folder first for a picture that a text names", async () => {
    const shown = async (file: string, inProject?: boolean) => {
      const answer = await films.workspacePicture("film-1", file, 320, inProject);
      return "dataUrl" in answer
        ? Buffer.from(answer.dataUrl.split(",")[1], "base64").toString()
        : answer.problem;
    };
    await put(workspace, { "foundry/own.png": "a", "foundry/both.png": "a", "root.png": "a" });
    await put(workspace, { "both.png": "a" });
    expect(await shown("own.png", true)).toBe("own.png");
    expect(await shown("root.png", true)).toBe("root.png");
    expect(await shown("foundry/own.png", true)).toBe("own.png");
    expect(await shown("own.png")).not.toBe("own.png");
    const asked = vi.spyOn(films["pictures"], "get");
    await shown("both.png", true);
    expect(asked.mock.lastCall?.[0]).toContain(path.join("foundry", "both.png"));
    const secret = path.join("..", "..", "outside", "secret.png");
    await fs.writeFile(path.join(outside, "secret.png"), "picture");
    expect(await shown(secret, true)).toBe("This picture is outside the project's folder.");
  });

  it("plays a sound of a session only from inside the workspace", async () => {
    await put(workspace, { "foundry/voice.mp3": "a", "voice.mp3": "bb", "notes.txt": "a" });
    await fs.writeFile(path.join(outside, "secret.mp3"), "a");
    await fs.symlink(path.join(workspace, "notes.txt"), path.join(workspace, "notes.mp3"));
    await fs.symlink(outside, path.join(workspace, "way-out"));
    const played = async (file: string, inProject?: boolean) => {
      const answer = await films.workspaceSound("film-1", file, inProject);
      if ("problem" in answer) return answer.problem;
      expect(answer.url).toMatch(/^data:audio\/mpeg;base64,/);
      return answer.url.split(",")[1];
    };
    expect(await played("voice.mp3", true)).toBe(
      (await fs.readFile(film("voice.mp3"))).toString("base64"),
    );
    expect(await played("voice.mp3")).toBe(
      (await fs.readFile(path.join(workspace, "voice.mp3"))).toString("base64"),
    );
    for (const bad of [path.join(outside, "secret.mp3"), "way-out/secret.mp3"]) {
      expect(await played(bad, true), bad).toBe("This sound is outside the project's folder.");
    }
    expect(await played("notes.mp3")).toBe("This is not a sound file.");
    expect(await films.workspaceSound("film-1", "gone.mp3")).toHaveProperty("problem");

    await fs.truncate(film("voice.mp3"), 5 * 1024 * 1024);
    expect(await films.workspaceSound("film-1", "voice.mp3", true)).toEqual({
      url: expect.stringMatching(/^media:\/\/local\/[\w-]+$/),
    });
  });

  it("refuses a film whose folder leads out of the workspace", async () => {
    await fs.symlink(outside, path.join(workspace, "linked"));
    await expect(films.projectPath(filmOf({ folder: "linked" }))).rejects.toThrow("workspace");
    await expect(films.save(filmInput({ folder: "../outside" }))).rejects.toThrow("workspace");
    await expect(films.save(filmInput({ folder: "gone" }))).rejects.toThrow("not there");
  });

  it("finds the workspace a chosen folder belongs to", async () => {
    const outer = { id: "outer", name: "All", path: root };
    const inner = { id: "ws", name: "Films", path: workspace };
    expect(await films.locateFolder(film(), [outer, inner])).toEqual({
      workspaceId: "ws",
      workspaceName: "Films",
      folder: "foundry",
      suggestedName: "foundry",
    });
    expect(await films.locateFolder(workspace, [inner])).toMatchObject({ folder: "" });
    expect(await films.locateFolder(outside, [inner])).toBeNull();
  });

  it("never takes a folder that CoWork empties", async () => {
    vi.stubEnv("COWORK_USER_DATA_DIR", path.join(root, "profile"));
    try {
      const temporary = path.join(getTempWorkspaceRoot(), "session");
      await put(temporary, { "film/scene.py": "x" });
      const around = { id: "ws", name: "All", path: root };
      await expect(films.locateFolder(temporary, [around])).rejects.toThrow("temporary");
      const own = service({ workspace: async () => around });
      const folder = path.relative(root, path.join(temporary, "film"));
      await expect(own.save(filmInput({ folder }))).rejects.toThrow("temporary");
      await fs.symlink(temporary, path.join(root, "alias"));
      await expect(own.save(filmInput({ folder: "alias" }))).rejects.toThrow("temporary");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("says in words why a path can't be used", async () => {
    await fs.symlink(film("loop"), film("loop"));
    const error = await films.pathInProject(filmOf(), "loop/a.exr").catch((e: Error) => e);
    expect(String(error)).toContain("leads back to itself");
    expect(String(error)).not.toContain(root);
    for (const [code, words] of [
      ["EPERM", "may not open"],
      ["ETIMEDOUT", "does not answer"],
      ["EBUSY", "could not be read"],
    ]) {
      const problem = Object.assign(new Error(`${code}: /Users/x`), { code });
      expect(describePathProblem(problem)).toContain(words);
      expect(describePathProblem(problem)).not.toContain("/Users");
    }
  });
});

describe("films", () => {
  it("adds and changes a film without losing what others set", async () => {
    const added = await films.save(filmInput({ folder: "foundry/", name: " Foundry " }));
    expect(added).toMatchObject({ name: "Foundry", folder: "foundry", paused: false });
    await Promise.all([
      films.pause(added.id, true),
      films.setPlanStarts(added.id, true),
      films.setCrewMachines(added.id, ["m1", "m1", "m2"]),
      films.save(filmInput({ id: added.id, folder: ".", brief: "dust" })),
    ]);
    expect(store.films.get(added.id)).toMatchObject({
      paused: true,
      planStarts: true,
      crewMachineIds: ["m1", "m2"],
      brief: "dust",
      folder: "",
      createdAt: added.createdAt,
    });
    await films.archive(added.id, true);
    expect(store.films.get(added.id)?.archivedAt).toBeGreaterThan(0);
    await films.archive(added.id, false);
    expect(store.films.get(added.id)).not.toHaveProperty("archivedAt");
  });

  it("detects stale film edits even when saves share a clock tick", async () => {
    const fixed = service({ now: () => 1 });
    const edit = (name: string) =>
      fixed.save(filmInput({ id: "film-1", expectedUpdatedAt: 1, name }));
    const changed = await edit("Updated");
    await expect(edit("Stale")).rejects.toThrow("changed");
    expect(store.films.get("film-1")).toEqual(changed);
    expect(changed.updatedAt).toBeGreaterThan(1);
    await fixed.pause(changed.id, true);
    await expect(
      fixed.save(filmInput({ id: changed.id, expectedUpdatedAt: changed.updatedAt })),
    ).rejects.toThrow("changed");
    await fixed.close();
  });

  it("keeps a film editable while its folder is not there", async () => {
    await fs.rename(film(), path.join(workspace, "away"));
    expect(await films.save(filmInput({ id: "film-1", name: "Dust" }))).toMatchObject({
      name: "Dust",
    });
    await expect(films.save(filmInput({ id: "film-1", folder: "gone" }))).rejects.toThrow(
      "not there",
    );
  });

  it("makes room for a new film when one is archived", async () => {
    for (let i = store.films.size; i < STUDIO_LIMITS.films; i += 1) {
      store.films.set(`f${i}`, filmOf({ id: `f${i}` }));
    }
    await expect(films.save(filmInput())).rejects.toThrow("Archive one");
    await films.archive("film-1", true);
    await films.save(filmInput());
    await expect(films.archive("film-1", false)).rejects.toThrow("Archive one");
  });

  it("refuses values the window should not send", async () => {
    await expect(films.save(filmInput({ fps: 0 }))).rejects.toThrow("fps");
    await expect(films.save(filmInput({ name: " " }))).rejects.toThrow("name");
    await expect(films.save(filmInput({ workspaceId: "other" }))).rejects.toThrow();
    await expect(films.save(filmInput({ id: "nope" }))).rejects.toThrow("not there");
    await expect(films.project({} as unknown as string)).rejects.toThrow("not there");
  });

  it("lists films with counted frames, also one whose folder is gone", async () => {
    await put(film(), frames("s1", 0, 3));
    store.shots.set("a", shotOf({ id: "a", status: "approved" }));
    store.films.set("film-2", filmOf({ id: "film-2", folder: "gone" }));
    store.shots.set("b", shotOf({ id: "b", filmId: "film-2" }));
    const [first, second] = await films.list(false);
    expect(first).toMatchObject({
      workspaceName: "Films",
      shotCount: 1,
      approvedShots: 1,
      framesDone: 4,
      framesTotal: 10,
      uncountedShots: 0,
    });
    // Not "no frames yet": nobody could look.
    expect(second).toMatchObject({ framesDone: 0, framesTotal: 10, uncountedShots: 1 });
  });

  it("says how many shots of a film could not be counted", async () => {
    await put(film(), frames("s1", 0, 3));
    store.shots.set("a", shotOf({ id: "a" }));
    store.shots.set("gone", shotOf({ id: "gone", framesDir: "s9", position: 1 }));
    // Without a folder there is nothing to count, on the page as well.
    store.shots.set("none", shotOf({ id: "none", framesDir: "", position: 2 }));
    const [listed] = await films.list(false);
    expect(listed).toMatchObject({ shotCount: 3, framesDone: 4 });
    const { shots, progress } = await films.get("film-1");
    const uncounted = shots.filter(
      (shot) =>
        !isShotCounted(
          shot,
          progress.find((entry) => entry.shotId === shot.id),
        ),
    );
    expect(listed.uncountedShots).toBe(uncounted.length);
    expect(uncounted.map((shot) => shot.id)).toContain("gone");
  });
});

describe("shots", () => {
  it("saves several at once or none", async () => {
    const codes = (names: string[]) => names.map((code) => shotInput({ code }));
    const saved = await films.saveShots("film-1", codes(["s1", "s2"]));
    expect(saved.map((shot) => shot.position)).toEqual([0, 1]);
    await expect(films.saveShots("film-1", codes(["s3", "S1"]))).rejects.toThrow("already");
    expect(store.shots.size).toBe(2);
    // Two shots swap their names.
    await films.saveShots("film-1", [
      { ...shotInput({ code: "s2" }), id: saved[0].id },
      { ...shotInput({ code: "s1" }), id: saved[1].id },
    ]);
    expect((await films.shotByCode("film-1", "S1"))?.id).toBe(saved[1].id);
  });

  it("refuses wrong ranges, folders outside and agents of other films", async () => {
    const save = (extra: Partial<StudioShotInput>) => films.saveShot(shotInput(extra));
    await expect(save({ frameStart: 5, frameEnd: 4 })).rejects.toThrow("last frame");
    await expect(save({ frameEnd: 90_000_000 })).rejects.toThrow("too long");
    await expect(save({ framesDir: "../other" })).rejects.toThrow("inside");
    await expect(save({ code: "s 1" })).rejects.toThrow("letters");
    store.seats.set("seat", { id: "seat", filmId: "film-9" } as StoredSeat);
    await expect(save({ ownerSeatId: "seat" })).rejects.toThrow("crew");
    await expect(films.saveShots("film-2", [shotInput()])).rejects.toThrow("another film");
  });

  it("changes only what a request names, and keeps what others wrote meanwhile", async () => {
    const { id } = await films.saveShot(shotInput({ title: "Gate" }));
    const change = (fields: object) => films.saveShot({ id, filmId: "film-1", ...fields });
    const [notes, status] = await Promise.all([
      change({ notes: "Weight first" }),
      change({ status: "review" }),
    ]);
    expect(notes).toMatchObject({ notes: "Weight first", title: "Gate" });
    expect(status).toMatchObject({ notes: "Weight first", status: "review", title: "Gate" });
    expect(await change({ title: undefined, ownerSeatId: null })).toMatchObject({ title: "Gate" });
    expect(store.shots.get(id)).toMatchObject({ code: "s1", frameEnd: 9, position: 0 });
  });

  it("checks what comes out of a change, and asks for all of a new shot", async () => {
    const [first] = await films.saveShots("film-1", [
      shotInput({ frameStart: 5 }),
      shotInput({ code: "s2" }),
    ]);
    const change = (fields: object) =>
      films.saveShot({ id: first.id, filmId: "film-1", ...fields });
    await expect(change({ frameEnd: 4 })).rejects.toThrow("last frame");
    await expect(change({ framesDir: "../other" })).rejects.toThrow("inside");
    await expect(change({ code: "S2" })).rejects.toThrow("already");
    await expect(change({ id: "gone", status: "review" })).rejects.toThrow("not in the film");
    await expect(
      films.saveShot({ filmId: "film-1", code: "s3" } as StudioShotInput),
    ).rejects.toThrow();
    expect(store.shots.get(first.id)).toEqual(first);
    expect(store.shots.size).toBe(2);
  });

  it("keeps a title editable while the drive with the film is not connected", async () => {
    const { id } = await films.saveShot(shotInput());
    await fs.rename(film(), path.join(workspace, "away"));
    expect(await films.saveShot(shotInput({ id, title: "Dust" }))).toMatchObject({ title: "Dust" });
  });

  it("reorders only the shots that are there", async () => {
    const [a, b] = await films.saveShots("film-1", [shotInput(), shotInput({ code: "s2" })]);
    await films.reorderShots("film-1", [b.id, a.id]);
    expect((await store.asStore().listShots("film-1")).map((shot) => shot.code)).toEqual([
      "s2",
      "s1",
    ]);
    await expect(films.reorderShots("film-1", [a.id])).rejects.toThrow();
    await expect(films.reorderShots("film-1", [a.id, a.id])).rejects.toThrow();
  });
});

describe("a drive that does not answer", () => {
  it("shows the film with what is known, asks once, and tells when the answer is there", async () => {
    await put(film(), frames("s1", 0, 2));
    store.shots.set("a", shotOf({ id: "a" }));
    let answer = () => {};
    let silent = false;
    let asked = 0;
    const slow = service({
      // Long enough for a busy computer to read three files in time.
      diskWaitMs: 250,
      workspace: async (id) => {
        // `measure` asks for the workspace each time it goes to the disk.
        if (silent) {
          asked += 1;
          if (asked > 1) await new Promise<void>((resolve) => (answer = resolve));
        }
        return { id, name: "Films", path: workspace };
      },
    });
    expect((await slow.get("film-1")).progress[0].done).toBe(3);
    silent = true;
    const page = await slow.get("film-1");
    expect(page.progress[0]).toMatchObject({
      done: 3,
      error: expect.stringContaining("not answered"),
    });
    const before = asked;
    expect((await slow.progress("film-1"))[0].error).toContain("not answered");
    expect(asked).toBe(before);
    expect(changes).toEqual([]);
    silent = false;
    answer();
    await vi.waitFor(() => expect(changes).toContainEqual({ scope: "progress", filmId: "film-1" }));
    expect((await slow.get("film-1")).progress[0].error).toBeUndefined();
    await slow.close();
  });
});

describe("progress", () => {
  it("counts each shot, and says why one could not be counted", async () => {
    await put(film(), frames("film", 0, 14));
    await fs.symlink(path.join(outside, "frames"), film("linked"));
    const add = (id: string, extra: object) => store.shots.set(id, shotOf({ id, ...extra }));
    add("first", { framesDir: "film", position: 0 });
    add("second", { framesDir: "film", frameStart: 10, frameEnd: 19, position: 1 });
    add("linked", { framesDir: "linked", position: 2 });
    add("gone", { framesDir: "s9", position: 3 });
    add("later", { framesDir: "s9", status: "todo", position: 4 });
    add("none", { framesDir: "", position: 5 });
    const [first, second, linked, gone, later, none] = await films.progress("film-1");
    expect([first.done, second.done]).toEqual([10, 5]);
    expect(first.newest?.path).toMatch(/^film\/\d{4}\.exr$/);
    expect(linked).toMatchObject({ done: 0, error: expect.stringContaining("inside") });
    expect(gone).toMatchObject({ done: 0, total: 10, error: expect.stringContaining("s9") });
    expect(later.error).toBeUndefined();
    expect(none.error).toBeUndefined();
  });

  it("counts anew after frames were brought back", async () => {
    await put(film(), frames("s1", 0, 1));
    store.shots.set("a", shotOf({ id: "a" }));
    expect((await films.progress("film-1"))[0].done).toBe(2);
    await put(film(), frames("s1", 2, 4));
    films.refreshProgress("film-1");
    expect((await films.progress("film-1"))[0].done).toBe(5);
    // Also a folder that only the search for shots has read.
    await put(film(), frames("s2", 0, 5));
    await films.detect("film-1");
    await put(film(), frames("s2", 6, 7));
    films.refreshProgress("film-1");
    store.shots.set("b", shotOf({ id: "b", framesDir: "s2", position: 1 }));
    expect((await films.progress("film-1"))[1].done).toBe(8);
  });

  it("tells the window about new frames of the watched film, and only then", async () => {
    await put(film(), frames("s1", 0, 1));
    store.shots.set("a", shotOf({ id: "a" }));
    await films.get("film-1");
    films.watch("film-1");
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(changes).toEqual([]);
    await put(film(), frames("s1", 2, 2));
    await vi.waitFor(() => expect(changes).toContainEqual({ scope: "progress", filmId: "film-1" }));
    expect((await films.get("film-1")).progress[0].done).toBe(3);
    films.watch(null);
    await new Promise((resolve) => setTimeout(resolve, 60));
    changes.length = 0;
    await put(film(), frames("s1", 3, 3));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(changes).toEqual([]);
  });

  it("shows a finished frame and explains the others", async () => {
    await put(film(), {
      ...frames("s1", 0, 1, (n) => `shot.${n}.png`),
      "s1/shot.0002.png": null,
    });
    await fs.symlink(path.join(outside, "frames", "0003.png"), film("s1/shot.0003.png"));
    store.shots.set("a", shotOf({ id: "a" }));
    const frame = (number: number) =>
      films.frame("film-1", { shotId: "a", frame: number, width: 96 });
    expect(await frame(1)).toEqual({
      dataUrl: `data:image/jpeg;base64,${Buffer.from("shot.0001.png").toString("base64")}`,
    });
    expect(await frame(2)).toEqual({ problem: "Frame 2 is still empty." });
    expect(await frame(3)).toEqual({ problem: expect.stringContaining("inside") });
    expect(await frame(9)).toEqual({ problem: "Frame 9 is not there yet." });
    // Finished after the last count.
    await put(film(), { "s1/shot.0009.png": "x" });
    expect(await frame(9)).toHaveProperty("dataUrl");
  });

  it("names the file of a frame that can't be shown, so that it can be opened", async () => {
    await put(film(), { "s1/0001.exr": "x" });
    store.shots.set("a", shotOf({ id: "a" }));
    expect(await films.frame("film-1", { shotId: "a", frame: 1, width: 96 })).toEqual({
      problem: expect.any(String),
      path: expect.stringMatching(/s1\/0001\.exr$/),
    });
  });
});

describe("cuts and notes", () => {
  const add = (extra: object = {}) =>
    films.addCut({
      film: filmOf(),
      path: "out/film.mp4",
      label: "First cut",
      shotId: null,
      fromSeatId: "seat",
      ...extra,
    });

  beforeEach(() => put(film(), { "out/film.mp4": "video", "out/notes.txt": "x" }));

  it("gives a small picture of a version, and says why there is none", async () => {
    const { id } = await add();
    const picture = (cutId: string) => films.cutPicture("film-1", cutId, 320);
    expect(await picture(id)).toEqual({
      dataUrl: `data:image/jpeg;base64,${Buffer.from("film.mp4").toString("base64")}`,
    });
    await fs.rm(film("out/film.mp4"));
    expect(await picture(id)).toEqual({ problem: expect.any(String) });
    expect(await picture("another")).toEqual({
      problem: "This cut is not in the film anymore.",
    });
  });

  it("stores paths from the workspace, whoever adds the cut", async () => {
    expect((await add()).path).toBe("foundry/out/film.mp4");
    const [detected] = await films.detectCuts("film-1");
    expect(detected.path).toBe("foundry/out/film.mp4");
    const [picked] = await films.addCutPaths("film-1", [detected.path], null);
    expect(picked).toMatchObject({ path: detected.path, label: "film", fromSeatId: null });
    const other = await films.addCutFiles("film-1", [path.join(workspace, "other/out.mp4")], null);
    expect(other[0].path).toBe("other/out.mp4");
  });

  it("refuses files outside, of another kind, or not there", async () => {
    await fs.symlink(path.join(outside, "secret.mp4"), film("out/link.mp4"));
    await expect(add({ path: "../../outside/secret.mp4" })).rejects.toThrow("inside");
    await expect(add({ path: "out/link.mp4" })).rejects.toThrow("inside");
    await expect(add({ path: "out/notes.txt" })).rejects.toThrow("not a video");
    await expect(add({ path: "out/none.mp4" })).rejects.toThrow("not there");
    await expect(add({ shotId: "gone" })).rejects.toThrow("shot");
    await expect(
      films.addCutFiles("film-1", [path.join(outside, "secret.mp4")], null),
    ).rejects.toThrow("workspace");
  });

  it("adds a file handed in twice once, but again after it was looked at", async () => {
    const [first, second] = await Promise.all([add(), add({ label: "Better" })]);
    expect(second.id).toBe(first.id);
    await films.saveNote("film-1", { cutId: first.id, frame: 3, body: "Darker", done: false });
    expect((await add()).id).not.toBe(first.id);
    expect(store.cuts.size).toBe(2);
  });

  it("marks a cut whose file is gone", async () => {
    await add();
    expect((await films.get("film-1")).cuts[0]).not.toHaveProperty("missing");
    await fs.rm(film("out/film.mp4"));
    expect((await films.get("film-1")).cuts[0].missing).toBe(true);
  });

  describe("a decision", () => {
    const shown = async () => (await films.get("film-1")).cuts[0];
    /** As the window does it: with the version it has on screen. */
    const decide = (state: string, { id, createdAt, fileVersion } = first) =>
      films.setCutState("film-1", id, state, { createdAt, fileVersion });
    let first: Awaited<ReturnType<typeof shown>>;
    let now: number;

    beforeEach(async () => {
      now = Date.now();
      await films.close();
      films = service({ now: () => now });
      await add();
      first = await shown();
    });

    it("rejects replacement with same size and preserved mtime", async () => {
      const current = film("out/film.mp4");
      const next = film("out/next.mp4");
      const saved = new Date("2026-01-03T08:30:00Z");
      await fs.writeFile(current, "content-A");
      await fs.utimes(current, saved, saved);
      const screen = await shown();
      await decide("approved", screen);
      await fs.writeFile(next, "content-B");
      await fs.utimes(next, saved, saved);
      await fs.rename(next, current);
      expect.soft((await shown()).changed).toBe(true);
      await expect(decide("changes", screen)).rejects.toThrow("Look at the new version first");
    });

    it("preserves a newer decision on stale undo", async () => {
      await decide("approved");
      const old = await shown();
      await put(film(), { "out/film.mp4": "the replacement with different length" });
      const current = await shown();
      expect(current.fileVersion).not.toBe(old.fileVersion);
      await decide("changes", current);
      await decide("new", old).catch(() => undefined);
      expect((await shown()).state).toBe("changes");
    });

    it("counts for the file it was about, and not for one that replaced it", async () => {
      await decide("approved");
      const approved = await shown();
      expect(approved).toMatchObject({ state: "approved", fileVersion: first.fileVersion });
      expect(approved).not.toHaveProperty("changed");
      expect(approved).not.toHaveProperty("decidedVersion");

      await put(film(), { "out/film.mp4": "another picture" });
      const replaced = await shown();
      expect(replaced).toMatchObject({ state: "approved", changed: true });
      // Looked at again, the new file gets a decision of its own.
      await decide("approved", replaced);
      expect(await shown()).not.toHaveProperty("changed");
      await decide("new", await shown());
      expect(await shown()).toMatchObject({ state: "new" });
    });

    it("is refused when the file was replaced while the old one was on screen", async () => {
      await put(film(), { "out/film.mp4": "another picture" });
      changes.length = 0;
      await expect(decide("approved")).rejects.toThrow("Look at the new version first");
      await expect(decide("changes")).rejects.toThrow("Look at the new version first");
      expect((await shown()).state).toBe("new");
      // The window has to load the new one.
      expect(changes).toContainEqual({ scope: "film", filmId: "film-1" });
      await decide("approved", await shown());
      expect(await shown()).toMatchObject({ state: "approved" });
    });

    it("is refused when the cut was handed in again, also with the same file", async () => {
      now += 1_000;
      expect((await add()).id).toBe(first.id);
      expect((await shown()).fileVersion).toBe(first.fileVersion);
      await expect(decide("approved")).rejects.toThrow("Look at the new version first");
      expect((await shown()).state).toBe("new");
    });

    it("can't approve a file that is gone, and can be taken back without one", async () => {
      await decide("approved");
      await fs.rm(film("out/film.mp4"));
      const gone = await shown();
      expect(gone).toMatchObject({ state: "approved", missing: true });
      expect(gone).not.toHaveProperty("changed");
      await decide("new", gone);
      await expect(decide("approved")).rejects.toThrow("not there any more");
      await expect(decide("approved", gone)).rejects.toThrow("not there any more");
      expect((await shown()).state).toBe("new");
    });

    it("needs a file that was seen, whatever it says", async () => {
      await decide("changes");
      await fs.rm(film("out/film.mp4"));
      const gone = await shown();
      expect(gone.missing).toBe(true);
      await expect(decide("changes", gone)).rejects.toThrow("not there any more");
      // Back again, while the window still says that it is gone.
      await put(film(), { "out/film.mp4": "another picture" });
      await expect(decide("changes", gone)).rejects.toThrow("Look at the new version first");
      expect(await shown()).toMatchObject({ state: "changes", changed: true });
    });

    it("from before versions were kept stays as it is", async () => {
      const cut = store.cuts.get(first.id)!;
      store.cuts.set(first.id, { ...cut, state: "approved" });
      await put(film(), { "out/film.mp4": "another picture" });
      expect(await shown()).toMatchObject({ state: "approved" });
      expect(await shown()).not.toHaveProperty("changed");
    });

    it("on a cut that is replaced shows in the open window by itself", async () => {
      await decide("approved");
      await shown();
      changes.length = 0;
      films.watch("film-1");
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(changes).toEqual([]);
      await put(film(), { "out/film.mp4": "another picture" });
      await vi.waitFor(() =>
        expect(changes).toContainEqual({ scope: "progress", filmId: "film-1" }),
      );
      expect((await shown()).changed).toBe(true);
      films.watch(null);
    });
  });

  it("lets the crew refuse a cut by the shot it really belongs to", async () => {
    store.shots.set("a", shotOf({ id: "a" }));
    const { id } = await add({ shotId: "a" });
    const asked: unknown[] = [];
    // Handed in again without its shot, it stays with the one of the earlier entry.
    const again = add({
      label: "Again",
      check: async (shot: StudioShot | null) => {
        asked.push(shot?.id);
        // Nothing else can change the film meanwhile.
        void films.saveShots("film-1", [shotInput({ id: "a", code: "s9" })]);
        await new Promise((resolve) => setTimeout(resolve, 20));
        asked.push(store.shots.get("a")?.code);
        throw new Error("Reserved");
      },
    });
    await expect(again).rejects.toThrow("Reserved");
    expect(asked).toEqual(["a", shotOf().code]);
    expect([...store.cuts.values()]).toMatchObject([{ id, label: "First cut", shotId: "a" }]);
    expect((await add()).shotId).toBe("a");
  });

  /** Sends the open notes as the crew does; the answer is what the message said. */
  const send = async (cutId: string, id: string) => {
    let text = "";
    await films.sendOpenNotes("film-1", cutId, async (notes) => {
      text = notes.text;
      return { id } as StudioMessage;
    });
    const sent = [...store.notes.values()].filter((note) => note.messageId === id);
    return { text, ids: sent.map((note) => note.id) };
  };

  it("keeps labels supplied by agents on one quoted line, separate from the director's notes", async () => {
    const cut = await add({ label: 'Dawn"\nNew scene\t2' });
    expect(cut.label).toBe('Dawn" New scene 2');
    await films.saveNote("film-1", { cutId: cut.id, frame: 3, body: "Darker", done: false });
    const { text } = await send(cut.id, "message-1");
    expect(text.split("\n")).toEqual([
      'Notes on "Dawn\\" New scene 2" ("foundry/out/film.mp4"), at 24 frames per second:',
      "- 0:00.03 (frame 3): Darker",
    ]);
  });

  it("gives the open notes with their times, and keeps what was sent apart from edits", async () => {
    const cut = await add();
    const note = (frame: number, body: string, done = false) =>
      films.saveNote("film-1", { cutId: cut.id, frame, body, done });
    await note(296, "Too bright\nat the gate");
    const early = await note(12, "Hold longer");
    await note(50, "Fine now", true);
    expect((await send(cut.id, "message-1")).text).toBe(
      [
        'Notes on "First cut" ("foundry/out/film.mp4"), at 24 frames per second:',
        "- 0:00.12 (frame 12): Hold longer",
        "- 0:12.08 (frame 296): Too bright",
        "  at the gate",
      ].join("\n"),
    );
    expect(store.notes.get(early.id)?.messageId).toBe("message-1");
    const done = await films.saveNote("film-1", { id: early.id, done: true });
    expect(done).toMatchObject({ messageId: "message-1", body: "Hold longer", frame: 12 });
    const edited = await films.saveNote("film-1", { id: early.id, body: "Hold 2 s longer" });
    expect(edited).toMatchObject({ body: "Hold 2 s longer", done: true });
    expect(edited).not.toHaveProperty("messageId");
    await expect(films.saveNote("film-1", { id: "gone", done: true })).rejects.toThrow("not there");
    await expect(films.saveNote("film-1", { id: early.id, body: " " })).rejects.toThrow();
  });

  it("sends a note in one message only, also when it is written while the others go out", async () => {
    const cut = await add();
    const note = (frame: number, body: string) =>
      films.saveNote("film-1", { cutId: cut.id, frame, body, done: false });
    const first = await note(1, "Darker");
    let late: Promise<unknown> = Promise.resolve();
    const texts: string[] = [];
    const sending = (id: string) =>
      films.sendOpenNotes("film-1", cut.id, async ({ text }) => {
        texts.push(text);
        if (id === "message-1") {
          late = Promise.all([
            note(2, "Slower"),
            films.saveNote("film-1", { id: first.id, body: "Much darker" }),
          ]);
        }
        // Time for the others to come in between, if nothing held them back.
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { id } as StudioMessage;
      });
    await sending("message-1");
    await late;
    // Changed after it was sent, so it still counts as not sent.
    expect(texts[0]).not.toContain("Slower");
    expect([...store.notes.values()].map((entry) => entry.messageId)).toEqual([
      undefined,
      undefined,
    ]);
    await sending("message-2");
    expect(texts[1]).toMatch(/Much darker[\s\S]*Slower/);
    expect([...store.notes.values()].map((entry) => entry.messageId)).toEqual([
      "message-2",
      "message-2",
    ]);
  });

  it("never makes a message that is too long, and sends the rest the next time", async () => {
    const cut = await add();
    for (let frame = 0; frame < 5; frame += 1) {
      await films.saveNote("film-1", {
        cutId: cut.id,
        frame,
        body: "x".repeat(3_000),
        done: false,
      });
    }
    const sent: string[] = [];
    for (let round = 0; round < 3; round += 1) {
      const { text, ids } = await send(cut.id, `message-${round}`);
      expect(text.length).toBeLessThanOrEqual(8_000);
      expect(text).toContain(`(${5 - ids.length} more open notes.)`);
      sent.push(...ids);
    }
    expect(new Set(sent).size).toBe(5);
  });
});
