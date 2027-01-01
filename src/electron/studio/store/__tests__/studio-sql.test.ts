import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StudioClaim, StudioShot, StudioTurnEvent } from "../../../../shared/studio";
import type { NewMessage, StoredJob, StoredRental, StoredSeat, StoredTurn } from "../../contracts";
import { budgetVersion, MONTH_LIMIT_KEY } from "../../rentals/policy";
import { claimsOverlap } from "../claim-targets";
import { detachStudioSeatsFromTask, STUDIO_SCHEMA } from "../studio-schema";
import { StudioSqlStore, TURN_EVENTS_KEPT } from "../studio-sql";

const nativeSqliteAvailable = (() => {
  try {
    new Database(":memory:").close();
    return true;
  } catch {
    return false;
  }
})();
const describeWithSqlite = nativeSqliteAvailable ? describe : describe.skip;

const film = (id: string, extra = {}) => ({
  id,
  workspaceId: "ws",
  name: id,
  brief: "",
  folder: "",
  fps: 23.976,
  width: 1920,
  height: 1080,
  paused: false,
  crewMachineIds: ["m1"],
  createdAt: 1,
  updatedAt: 1,
  ...extra,
});
const shot = (id: string, code: string, extra: Partial<StudioShot> = {}): StudioShot => ({
  id,
  filmId: "f1",
  code,
  title: "",
  notes: "",
  frameStart: 0,
  frameEnd: 143,
  framesDir: "",
  status: "todo",
  ownerSeatId: null,
  position: 0,
  updatedAt: 1,
  ...extra,
});
const seat = (id: string, extra: Partial<StoredSeat> = {}): StoredSeat => ({
  id,
  filmId: "f1",
  handle: id,
  role: "",
  color: 0,
  runtime: { kind: "provider", providerType: "openai", modelKey: "m" },
  taskId: null,
  createdAt: 1,
  ...extra,
});
const message = (id: string, extra: Partial<NewMessage> = {}): NewMessage => ({
  id,
  filmId: "f1",
  kind: "message",
  fromSeatId: "a",
  toSeatIds: ["b"],
  toEveryone: false,
  forDirector: false,
  body: id,
  createdAt: 10,
  recipients: ["b"],
  hop: 1,
  ...extra,
});
const claim = (seatId: string, target: string, extra: Partial<StudioClaim> = {}): StudioClaim => ({
  id: `${seatId}:${target}`,
  filmId: "f1",
  seatId,
  target,
  note: "",
  createdAt: 0,
  expiresAt: 100,
  ...extra,
});
const job = (id: string, extra: Partial<StoredJob> = {}): StoredJob => ({
  id,
  filmId: "f1",
  shotId: null,
  seatId: null,
  machineId: "m1",
  remoteJobId: `r-${id}`,
  name: id,
  command: "python3 render.py",
  gpus: [0, 1],
  upload: [],
  sendCode: false,
  state: "running",
  startedAt: 1,
  limitSeconds: 3600,
  sync: { state: "none", same: 0, total: 0, conflicts: [] },
  bringBack: true,
  ...extra,
});
const rental = (id: string, extra: Partial<StoredRental> = {}): StoredRental => ({
  id,
  cloud: "lambda",
  name: id,
  title: "4 × RTX A6000",
  region: "r",
  hourlyUsd: 4.36,
  state: "requested",
  requestedAt: 1,
  endsAt: 100,
  capUsd: 34.88,
  endWhenDone: true,
  tag: `cowork-${id}`,
  ...extra,
});
const turn = (id: string, extra: Partial<StoredTurn> = {}): StoredTurn => ({
  id,
  filmId: "f1",
  seatId: "a",
  machineId: "m1",
  remoteJobId: "r",
  prompt: "go",
  state: "running",
  startedAt: 1,
  linesRead: 0,
  ...extra,
});

describe("claim targets", () => {
  it.each([
    ["path:src", "path:src/a.py", true],
    ["path:src/a.py", "path:src/", true],
    ["path:./src//a.py", "path:src/a.py", true],
    ["path:SRC/A.py", "path:src/a.py", true],
    ["path:src/x/../a.py", "path:src/a.py", true],
    ["path:.", "path:src/a.py", true],
    ["path:src", "path:src2/a.py", false],
    ["path:src/a.py", "path:src/a.pyc", false],
    ["shot:s3", "shot:s3", true],
    ["shot:s3", "shot:s30", false],
    ["shot:s3", "path:s3", false],
  ])("%s and %s overlap: %s", (first, second, expected) => {
    expect(claimsOverlap(first, second)).toBe(expected);
    expect(claimsOverlap(second, first)).toBe(expected);
  });
});

describeWithSqlite("StudioSqlStore", () => {
  let db: Database.Database;
  let store: StudioSqlStore;

  beforeEach(() => {
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    db.exec("CREATE TABLE workspaces (id TEXT PRIMARY KEY); INSERT INTO workspaces VALUES ('ws')");
    db.exec(STUDIO_SCHEMA);
    store = new StudioSqlStore(db);
    store.putFilm(film("f1"));
    store.putFilm(film("f2"));
    store.putSeat(seat("a"));
    store.putSeat(seat("b"));
    store.putSeat(seat("other", { filmId: "f2" }));
  });
  afterEach(() => db.close());

  it("upgrades an existing film database without rewriting films, shots or seats", () => {
    store.putShots([shot("1", "s1")]);
    db.exec(
      "DROP TABLE studio_outputs; DROP TABLE studio_retired_item_codes; DROP TABLE studio_items; DROP TABLE studio_project_profiles;",
    );
    db.exec(STUDIO_SCHEMA);
    db.exec(STUDIO_SCHEMA);
    expect(store.getFilm("f1")).toEqual(film("f1"));
    expect(store.listShots("f1")).toEqual([shot("1", "s1")]);
    expect(store.getSeat("a")).toMatchObject({ filmId: "f1", handle: "a" });
    const project = {
      id: "book",
      workspaceId: "ws",
      kind: "writing" as const,
      name: "Book",
      brief: "",
      folder: "",
      paused: false,
      crewMachineIds: [],
      createdAt: 1,
      updatedAt: 1,
    };
    store.putFilm(project);
    store.putItem({
      projectId: "book",
      id: "ch1",
      revision: 1,
      code: "chapter",
      ownerSeatId: null,
      title: "Chapter",
      notes: "",
      status: "todo",
      updatedAt: 1,
    });
    const reopened = new StudioSqlStore(db);
    expect(reopened.getFilm("book")).toEqual(project);
    expect(reopened.listItems("book")).toHaveLength(1);
    expect(reopened.listItems("f1")).toEqual([]);
    db.exec("DELETE FROM studio_films WHERE id='book'");
    expect(reopened.listItems("book")).toEqual([]);
    expect(reopened.listShots("f1")).toHaveLength(1);
    expect(db.pragma("foreign_key_check")).toEqual([]);
  });

  it("adds pictures of messages to an existing database and keeps its messages", () => {
    store.appendMessage(message("old"));
    db.exec("DROP TABLE studio_message_pictures");
    db.exec(STUDIO_SCHEMA);
    store.appendMessage(message("new", { pictures: ["picture-2.png", "picture-1.png"] }));
    const [old, added] = store.listMessages("f1", null, 9);
    expect(old).toMatchObject({ id: "old", body: "old" });
    expect(old).not.toHaveProperty("pictures");
    expect(added.pictures).toEqual(["picture-2.png", "picture-1.png"]);
    expect(store.getMessage("new")?.pictures).toEqual(added.pictures);
    db.exec("DELETE FROM studio_messages");
    expect(db.prepare("SELECT * FROM studio_message_pictures").all()).toEqual([]);
  });

  it("keeps retired revisions across reopening and forgets them with the project", () => {
    const item = {
      projectId: "f1",
      id: "original",
      revision: 1,
      code: "scene",
      ownerSeatId: null,
      title: "First",
      notes: "",
      status: "todo",
      updatedAt: 1,
    } as const;
    expect(store.putItem(item)).toBe(1);
    store.deleteItem("f1", item.id, 1);
    db.exec(STUDIO_SCHEMA);
    const reopened = new StudioSqlStore(db);
    expect(reopened.putItem({ ...item, id: "sibling", projectId: "f2" })).toBe(1);
    expect(reopened.putItem({ ...item, id: "replacement" })).toBe(2);
    reopened.deleteItem("f1", "replacement", 2);
    db.exec("DELETE FROM studio_films WHERE id='f1'");
    expect(db.prepare("SELECT * FROM studio_retired_item_codes").all()).toEqual([]);
    expect(db.pragma("foreign_key_check")).toEqual([]);
  });

  it("does not commit an older window's project edit after a different writer wins", () => {
    const first = store.getFilm("f1")!;
    const second = { ...first, updatedAt: first.updatedAt + 1, brief: "Updated" };
    new StudioSqlStore(db).putFilm(second, first.updatedAt);
    expect(() => store.putFilm({ ...first, brief: "Outdated" }, first.updatedAt)).toThrow(
      "changed",
    );
    expect(store.getFilm("f1")).toEqual(second);
  });

  it("lets messages start agents on the person's plans only in a project that says so", () => {
    expect(store.getFilm("f1")).not.toHaveProperty("planStarts");
    store.putFilm(film("f1", { planStarts: true }));
    store.putFilm(film("f1", { planStarts: true, paused: true }));
    expect(store.getFilm("f1")).toMatchObject({ planStarts: true, paused: true });
    expect(store.listFilms(false).filter((entry) => entry.planStarts)).toHaveLength(1);
    store.putFilm(film("f1", { planStarts: false }));
    expect(store.getFilm("f1")).not.toHaveProperty("planStarts");
  });

  it("keeps a film's rows when the film is saved again, and separates archived films", () => {
    store.putShots([shot("1", "s1")]);
    store.putFilm(film("f1", { name: "New", paused: true, archivedAt: 5 }));
    expect(store.getFilm("f1")).toEqual(film("f1", { name: "New", paused: true, archivedAt: 5 }));
    expect(store.listShots("f1")).toHaveLength(1);
    expect(store.listFilms(true).map((entry) => entry.id)).toEqual(["f1"]);
    expect(store.listFilms(false).map((entry) => entry.id)).toEqual(["f2"]);
  });

  it("lets shots swap codes, refuses a code twice and changes nothing then", () => {
    store.putShots([shot("1", "s1"), shot("2", "s2")]);
    store.putShots([shot("1", "s2"), shot("2", "s1")]);
    const codes = () => Object.fromEntries(store.listShots("f1").map((s) => [s.id, s.code]));
    expect(codes()).toEqual({ "1": "s2", "2": "s1" });
    expect(() => store.putShots([shot("3", "s3"), shot("4", "s1")])).toThrow(
      "There is already a shot named s1.",
    );
    expect(() => store.putShots([shot("3", "s3"), shot("4", "s3")])).toThrow("used twice");
    expect(codes()).toEqual({ "1": "s2", "2": "s1" });
    store.putShots([shot("5", "s1", { filmId: "f2" })]);
    expect(() => store.putShots([shot("5", "s9")])).toThrow("another project");
    expect(store.listShots("f2")[0].code).toBe("s1");
  });

  it("puts shots an order does not name behind the others", () => {
    store.putShots([
      shot("1", "s1", { position: 0 }),
      shot("2", "s2", { position: 1 }),
      shot("3", "s3", { position: 2 }),
    ]);
    store.reorderShots("f1", ["3", "gone", "1", "3"], 50);
    expect(store.listShots("f1").map((s) => [s.id, s.position])).toEqual([
      ["3", 0],
      ["1", 1],
      ["2", 2],
    ]);
  });

  it("moves shot reservations through a rename or swap without changing the owner or expiry", () => {
    store.putShots([shot("1", "s1"), shot("2", "s2"), shot("3", "s1", { filmId: "f2" })]);
    const first = claim("a", "shot:s1", { note: "Rendering", expiresAt: 80 });
    const second = claim("b", "shot:s2");
    const path = claim("b", "path:s1");
    const other = claim("other", "shot:s1", { filmId: "f2" });
    for (const entry of [first, second, path, other]) store.tryClaim(entry, 0);

    store.putShots([shot("1", "s2"), shot("2", "s1")]);
    expect(store.listClaims("f1", 1)).toEqual([
      { ...first, target: "shot:s2" },
      { ...second, target: "shot:s1" },
      path,
    ]);
    expect(store.listClaims("f2", 1)).toEqual([other]);
    store.putShots([shot("1", "s02")]);
    expect(store.tryClaim(claim("b", "shot:s02"), 2)).toEqual({
      holder: { ...first, target: "shot:s02" },
    });
    expect(() => store.putShots([shot("1", "s1")])).toThrow("already a shot");
    expect(store.listClaims("f1", 3)[0]).toEqual({ ...first, target: "shot:s02" });
    store.putShots([shot("4", "s2")]);
    expect(store.tryClaim(claim("b", "shot:s2", { id: "new" }), 4)).toHaveProperty("claim");
  });

  it("keeps jobs, cuts and messages of a deleted shot, also when an old copy is written back", () => {
    store.putShots([shot("1", "s1")]);
    store.putJob(job("j", { shotId: "1" }));
    store.putCut({
      id: "c",
      filmId: "f1",
      shotId: "1",
      path: "a.mp4",
      label: "",
      fromSeatId: null,
      state: "new",
      createdAt: 1,
    });
    store.appendMessage(message("m", { shotId: "1" }));
    store.tryClaim(claim("a", "shot:s1"), 0);
    store.deleteShot("f2", "1");
    expect(store.listShots("f1")).toHaveLength(1);
    store.deleteShot("f1", "1");
    store.putJob(job("j", { shotId: "1", framesDone: 3 }));
    expect(store.getJob("j")).toMatchObject({ shotId: null, framesDone: 3 });
    expect(store.listCuts("f1")[0].shotId).toBeNull();
    expect(store.getMessage("m")?.shotId).toBeUndefined();
    expect(store.listClaims("f1", 0)).toEqual([]);
  });

  it("frees the name of a removed agent and stops finding it by its session", () => {
    store.putSeat(seat("a", { taskId: "t" }));
    expect(store.seatByTask("t")?.id).toBe("a");
    expect(() => store.putSeat(seat("c", { handle: "a" }))).toThrow(
      "There is already an agent named @a.",
    );
    store.putSeat(seat("a", { taskId: "t", removedAt: 9 }));
    expect(store.seatByTask("t")).toBeNull();
    store.putSeat(seat("c", { handle: "a" }));
    expect(store.listSeats("f1", false).map((s) => s.id)).toEqual(["b", "c"]);
    expect(store.listSeats("f1", true)).toHaveLength(3);
  });

  it("releases a departing agent's shot and shared GPU in the same commit, even before a restart", () => {
    const owned = shot("s", "s1", { ownerSeatId: "a" });
    store.putShots([owned, shot("t", "s2", { ownerSeatId: "b" })]);
    store.tryClaim(claim("a", "mac-gpu"), 0);
    store.tryClaim(claim("a", "shot:s1"), 0);
    store.tryClaim(claim("b", "shot:s2"), 0);
    store.putSeat(seat("a", { removedAt: 2 }));
    const reopened = new StudioSqlStore(db);
    expect(reopened.listClaims("f2", 3)).toEqual([]);
    expect(reopened.listClaims("f1", 3).map((c) => c.target)).toEqual(["shot:s2"]);
    expect(reopened.listShots("f1").map((row) => row.ownerSeatId)).toEqual([null, "b"]);
    expect(() => reopened.putShots([owned])).toThrow(/active agent/);
    expect(reopened.tryClaim(claim("other", "mac-gpu", { filmId: "f2" }), 3)).toHaveProperty(
      "claim",
    );
  });

  it("cannot revive a removed agent or let a delayed claim block another project", () => {
    store.putSeat(seat("a", { removedAt: 2 }));
    expect(() => store.tryClaim(claim("a", "mac-gpu"), 3)).toThrow(/active agent/);
    expect(() => store.putSeat(seat("a", { role: "late edit" }))).toThrow(/removed/);
    expect(store.getSeat("a")?.removedAt).toBe(2);
    expect(store.listClaims("f2", 3)).toEqual([]);
  });

  it("does not give a new reservation to an archived project or a reassigned work item", () => {
    store.putItem({
      projectId: "f1",
      id: "p",
      code: "draft",
      title: "Draft",
      notes: "",
      status: "todo",
      ownerSeatId: "b",
      revision: 1,
      updatedAt: 1,
    });
    expect(() => store.tryClaim(claim("a", "item:draft"), 1)).toThrow(/assigned/);
    store.putFilm(film("f1", { archivedAt: 2 }));
    expect(() => store.tryClaim(claim("b", "mac-gpu"), 3)).toThrow(/archived/);
    expect(store.listClaims("f1", 4)).toEqual([]);
  });

  it("keeps historical receipts but rejects a new message when a participant has left", () => {
    store.putSeat(seat("c"));
    const old = store.appendMessage(message("already"));
    store.putSeat(seat("b", { removedAt: 2 }));
    expect(store.appendMessage(message("already"))).toEqual(old);
    expect(() =>
      store.appendMessage(message("multi", { toSeatIds: ["c", "b"], recipients: ["c", "b"] })),
    ).toThrow();
    expect(store.getMessage("multi")).toBeNull();
    expect(store.unreadFor("c", ["waiting"])).toEqual([]);
    expect(() =>
      store.appendMessage(
        message("late", { fromSeatId: "b", toSeatIds: ["a"], recipients: ["a"] }),
      ),
    ).toThrow();
    expect(store.listMessages("f1", null, 10)).toEqual([old]);
  });

  it("keeps late job notices in history without targeting a removed agent or a deleted shot", () => {
    store.putShots([shot("s", "s1")]);
    store.deleteShot("f1", "s");
    store.putSeat(seat("b", { removedAt: 2 }));
    const alert = store.appendMessage(
      message("system", { kind: "system", shotId: "s", fromSeatId: null }),
    );
    expect(alert.toSeatIds).toEqual([]);
    expect(alert.deliveries).toEqual([]);
    expect(alert.shotId).toBeUndefined();
    expect(store.listMessages("f1", null, 10)).toEqual([alert]);
  });

  it("cancels a delayed send when its shot is removed or its project is archived", () => {
    store.putShots([shot("s", "s1")]);
    store.deleteShot("f1", "s");
    expect(() => store.appendMessage(message("old", { shotId: "s" }))).toThrow(/shot/);
    store.putFilm(film("f1", { archivedAt: 2 }));
    expect(() => store.appendMessage(message("late"))).toThrow(/archived/);
    expect(store.listMessages("f1", null, 10)).toEqual([]);
  });

  it("does not restore a deleted session when an earlier edit to the agent arrives", () => {
    const before = seat("a", { taskId: "old" });
    store.putSeat(before);
    detachStudioSeatsFromTask(db, "old");
    store.putSeat({ ...before, role: "New role" });
    expect(store.seatByTask("old")).toBeNull();
    const detached = store.getSeat("a")!;
    expect(detached).toMatchObject({ taskId: null, sessionDeleted: true, role: "New role" });
    store.putSeat({ ...detached, taskId: "next" });
    expect(store.getSeat("a")).toEqual({ ...before, taskId: "next", role: "New role" });
  });

  it("numbers messages per film and delivers to everyone but the sender", () => {
    const first = store.appendMessage(message("m1", { recipients: ["a", "b", "b"] }));
    expect(first).toMatchObject({
      seq: 1,
      deliveries: [{ seatId: "b", state: "waiting", at: 10 }],
    });
    expect(first).not.toHaveProperty("recipients");
    expect(store.appendMessage(message("m2")).seq).toBe(2);
    const other = message("m3", { filmId: "f2", fromSeatId: null, recipients: ["other"] });
    expect(store.appendMessage(other).seq).toBe(1);
    expect(store.waitingCounts("f1")).toEqual({ a: 0, b: 2 });
  });

  it("takes the same message once and refuses recipients of another film as a whole", () => {
    const first = store.appendMessage(message("m1"));
    store.setDeliveries("b", ["m1"], "read", 20);
    expect(store.appendMessage(message("m1", { body: "again" }))).toMatchObject({
      seq: first.seq,
      body: "m1",
      deliveries: [{ state: "read" }],
    });
    expect(() => store.appendMessage(message("m2", { recipients: ["b", "other"] }))).toThrow(
      "not in this project",
    );
    expect(store.getMessage("m2")).toBeNull();
    expect(store.waitingCounts("f1").b).toBe(0);
  });

  it("pages messages backwards in ascending order", () => {
    for (let index = 1; index <= 5; index += 1) store.appendMessage(message(`m${index}`));
    expect(store.listMessages("f1", null, 2).map((m) => m.seq)).toEqual([4, 5]);
    expect(store.listMessages("f1", 4, 2).map((m) => m.seq)).toEqual([2, 3]);
    expect(store.listMessages("f1", 4, 2)[0].deliveries).toHaveLength(1);
  });

  it("lets a handed-over message wait again, but never a read one", () => {
    store.appendMessage(message("m1"));
    store.appendMessage(message("m2"));
    store.setDeliveries("b", ["m1", "m2"], "delivered", 11);
    expect(store.unreadFor("b", ["waiting"])).toEqual([]);
    store.setDeliveries("b", ["m1"], "read", 12);
    store.setDeliveries("b", ["m1", "m2"], "waiting", 13);
    expect(store.unreadFor("b", ["waiting", "delivered"]).map((m) => [m.id, m.hop])).toEqual([
      ["m2", 1],
    ]);
    expect(store.getMessage("m1")?.deliveries).toEqual([{ seatId: "b", state: "read", at: 12 }]);
  });

  it("counts wakes from a time on and forgets old ones", () => {
    const day = 24 * 60 * 60 * 1000;
    store.recordWake("a", 1);
    store.recordWake("a", day);
    store.recordWake("a", day + 5);
    store.recordWake("b", day);
    expect(store.countWakes("a", day)).toBe(2);
    expect(store.countWakes("a", 0)).toBe(2);
  });

  it("gives a claim to one agent, below and above a folder, until it runs out", () => {
    expect(store.tryClaim(claim("a", "path:src"), 0)).toHaveProperty("claim");
    expect(store.tryClaim(claim("b", "path:src/a.py"), 50)).toMatchObject({
      holder: { seatId: "a", target: "path:src" },
    });
    expect(store.tryClaim(claim("other", "path:src", { filmId: "f2" }), 50)).toHaveProperty(
      "claim",
    );
    // The time that was given counts as over at its end.
    expect(store.tryClaim(claim("b", "path:src/a.py", { expiresAt: 200 }), 100)).toHaveProperty(
      "claim",
    );
    expect(store.listClaims("f1", 100).map((c) => c.seatId)).toEqual(["b"]);
    expect(store.tryClaim(claim("a", "path:src", { expiresAt: 300 }), 100)).toHaveProperty(
      "holder",
    );
  });

  it("renews an agent's own claim without shortening it", () => {
    store.tryClaim(claim("a", "path:src"), 0);
    expect(
      store.tryClaim(claim("a", "path:./src/", { id: "new", expiresAt: 150, note: "more" }), 1),
    ).toMatchObject({ claim: { id: "a:path:src", expiresAt: 150, note: "more" } });
    expect(store.tryClaim(claim("a", "path:src", { id: "x", expiresAt: 20 }), 2)).toMatchObject({
      claim: { expiresAt: 150 },
    });
    expect(store.listClaims("f1", 0)).toHaveLength(1);
    expect(store.releaseClaim("f1", { seatId: "b", target: "path:src" })).toBe(false);
    expect(store.releaseClaim("f1", { seatId: "a", target: "path:src/" })).toBe(true);
    expect(store.releaseClaim("f1", { seatId: "a", target: "path:src" })).toBe(false);
  });

  it("has one graphics card for all films, which any film's page shows and can release", () => {
    store.tryClaim(claim("a", "mac-gpu"), 0);
    expect(store.tryClaim(claim("other", "mac-gpu", { filmId: "f2" }), 1)).toMatchObject({
      holder: { seatId: "a", filmId: "f1" },
    });
    expect(store.listClaims("f2", 1).map((c) => c.id)).toEqual(["a:mac-gpu"]);
    expect(store.releaseClaim("f2", { id: "a:mac-gpu" })).toBe(true);
    store.tryClaim(claim("a", "shot:s1"), 1);
    expect(store.releaseClaim("f2", { id: "a:shot:s1" })).toBe(false);
  });

  it("filters jobs by film, machine, openness and time", () => {
    store.putJob(job("open"));
    store.putJob(job("cut-off", { state: "unreachable", startedAt: 2, machineId: "m2" }));
    store.putJob(job("old", { state: "finished", startedAt: 3, endedAt: 10 }));
    store.putJob(job("new", { state: "failed", startedAt: 4, endedAt: 90 }));
    store.putJob(job("no-end", { state: "lost", startedAt: 60 }));
    const ids = (filter: Parameters<StudioSqlStore["listJobs"]>[0]) =>
      store.listJobs(filter).map((entry) => entry.id);
    expect(ids({ openOnly: true })).toEqual(["cut-off", "open"]);
    expect(ids({ since: 50 })).toEqual(["no-end", "new", "cut-off", "open"]);
    expect(ids({ machineId: "m1", openOnly: true })).toEqual(["open"]);
    expect(ids({ filmId: "f2" })).toEqual([]);
    const full = job("full", {
      frames: { remoteDir: "out", start: 0, end: 9 },
      exitCode: 0,
      stalled: false,
      hourlyUsd: 4.36,
      upload: ["scene.blend", "textures"],
      sendCode: true,
      keptHere: ["private/plan.md"],
      againOf: "old",
      sync: { state: "verified", same: 10, total: 10, conflicts: [], at: 5 },
    });
    store.putJob(full);
    expect(store.getJob("full")).toEqual(full);
  });

  it("checks an increase against the still-current budget in the database transaction", () => {
    store.insertRental(rental("r1", { capUsd: 25 }));
    store.insertRental(rental("r2", { capUsd: 25 }));
    store.setValue(MONTH_LIMIT_KEY, "65");
    const version = () => budgetVersion(store.listRentals(0), store.getValue(MONTH_LIMIT_KEY));
    const seen = version();
    store.putRental(rental("r1", { capUsd: 40 }), seen);
    expect(() => store.putRental(rental("r2", { capUsd: 40 }), seen)).toThrow(
      "monthly budget changed",
    );
    const updated = version();
    store.setValue(MONTH_LIMIT_KEY, "60");
    expect(() => store.putRental(rental("r2", { capUsd: 30 }), updated)).toThrow(
      "monthly budget changed",
    );
    expect(store.getRental("r2")?.capUsd).toBe(25);
  });

  it("writes a rental down once and always lists the ones that may cost money", () => {
    store.insertRental(rental("r1"));
    expect(() => store.insertRental(rental("r1", { state: "ready" }))).toThrow("already");
    expect(store.getRental("r1")).toEqual(rental("r1"));
    store.insertRental(rental("r2", { state: "ended", endedAt: 20 }));
    store.insertRental(rental("r3", { state: "ended", endedAt: 80, requestedAt: 2 }));
    store.insertRental(rental("r4", { state: "unknown", requestedAt: 3, filmId: "gone" }));
    expect(store.listRentals(50).map((entry) => entry.id)).toEqual(["r4", "r3", "r1"]);
  });

  it("sums a whole conversation without including the current turn, later rows or other agents", () => {
    const paid = { sessionId: "s", usage: { costUsd: 1 }, state: "done" as const };
    for (let n = 1; n <= 202; n++) store.putTurn(turn(String(n), paid));
    store.putTurn(turn("elsewhere", { ...paid, machineId: "other" }));
    store.putTurn(turn("other-agent", { ...paid, seatId: "b" }));
    store.putTurn(turn("fresh", { ...paid, sessionId: "new" }));
    store.putTurn(turn("current", paid));
    store.putTurn(turn("later", paid));
    for (const n of [200, 201, 202]) expect(store.earlierTurnCost(String(n), "s")).toBe(n - 1);
    expect(store.earlierTurnCost("current", "s")).toBe(202);
    expect(store.earlierTurnCost("current", "new")).toBe(1);
    expect(store.earlierTurnCost("current", "brand-new")).toBe(0);
  });

  it("reconciles old windowed costs once and keeps the reported total across reads", () => {
    const paid = (id: string, costUsd: number) =>
      turn(id, { sessionId: "s", state: "done", usage: { costUsd } });
    store.putTurn(paid("first", 0.5));
    for (let i = 0; i < 200; i++) store.putTurn(paid(String(i), 0.001));
    store.putTurn(paid("legacy", 0.55));
    store.putTurn(turn("current"));
    expect(store.earlierTurnCost("legacy", "s", 0.75)).toBeCloseTo(0.7);
    expect(store.earlierTurnCost("current", "s", 0.8)).toBeCloseTo(0.75);
    // A lower reading than either possible total is a new counter.
    expect(store.earlierTurnCost("current", "s", 0.2)).toBe(0);
    const usage = { costUsd: 0.05, sessionTotalUsd: 0.8 };
    store.putTurn({ ...paid("current", 0.05), usage });
    const reopened = new StudioSqlStore(db);
    expect(reopened.getTurn("current")?.usage).toEqual(usage);
    reopened.putTurn(turn("next"));
    expect(reopened.earlierTurnCost("next", "s", 0.89)).toBe(0.8);
    expect(reopened.getTurn("legacy")?.usage).toEqual({ costUsd: 0.55 });
  });

  it("reads the lines of a turn once, whoever comes first", () => {
    store.putTurn(turn("t"));
    const say = (text: string): StudioTurnEvent => ({ type: "text", text });
    expect(store.appendTurnEvents("t", 0, 2, [say("one")])).toBe(true);
    expect(store.appendTurnEvents("t", 0, 2, [say("one")])).toBe(false);
    expect(store.appendTurnEvents("t", 2, 1, [say("back")])).toBe(false);
    expect(store.appendTurnEvents("gone", 0, 1, [say("x")])).toBe(false);
    // A copy from before the read is saved with the turn's end.
    store.putTurn(turn("t", { state: "done", endedAt: 9, sessionId: "s", usage: { turns: 2 } }));
    expect(store.getTurn("t")).toMatchObject({ state: "done", linesRead: 2, sessionId: "s" });
    expect(store.appendTurnEvents("t", 2, 3, [])).toBe(true);
    expect(store.turnEvents("t")).toEqual([say("one")]);
    expect(store.openTurns()).toEqual([]);
  });

  it("keeps the beginning and the end of a very long turn and says what is missing", () => {
    store.putTurn(turn("t"));
    const total = TURN_EVENTS_KEPT.first + TURN_EVENTS_KEPT.last + 1_300;
    const all = Array.from({ length: total }, (_, n): StudioTurnEvent => ({
      type: "text",
      text: String(n),
    }));
    // In uneven parts, one of them larger than what is kept.
    let line = 0;
    for (const size of [150, 100, 2_900, total - 3_150]) {
      expect(store.appendTurnEvents("t", line, line + size, all.slice(line, line + size))).toBe(
        true,
      );
      line += size;
    }
    const events = store.turnEvents("t");
    expect(events).toEqual([
      ...all.slice(0, 200),
      { type: "notice", text: "1,300 steps are not kept here." },
      ...all.slice(-2_000),
    ]);
    expect(db.prepare("SELECT COUNT(*) FROM studio_turn_events").pluck().get()).toBe(2_200);
  });

  it("keeps notes with their cut and in their film", () => {
    const cut = {
      id: "c",
      filmId: "f1",
      shotId: null,
      path: "a.mp4",
      label: "Cut",
      fromSeatId: "a",
      state: "new" as const,
      createdAt: 1,
    };
    store.putCut(cut);
    const note = { id: "n", cutId: "c", frame: 296, body: "x", done: false, createdAt: 1 };
    expect(() => store.putNote("f2", note)).toThrow("no longer in the film");
    store.putNote("f1", note);
    store.putNote("f1", { ...note, done: true, messageId: "m" });
    expect(store.listNotes("f1")).toEqual([{ ...note, done: true, messageId: "m" }]);
    store.deleteCut("f2", "c");
    expect(store.listCuts("f1")).toEqual([cut]);
    // The decision keeps the file it was about, and loses it with the decision or the cut.
    const decided = { ...cut, state: "approved" as const, decidedVersion: "5-1700" };
    store.putCut(decided);
    expect(store.listCuts("f1")).toEqual([decided]);
    expect(store.listNotes("f1")).toHaveLength(1);
    store.putCut(cut);
    expect(store.listCuts("f1")).toEqual([cut]);
    store.putCut(decided);
    store.deleteCut("f1", "c");
    expect(store.listNotes("f1")).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) FROM studio_cut_decisions").pluck().get()).toBe(0);
  });

  it("binds a new server seat to the sign-in at commit time in both write orders", () => {
    const first = {
      id: "account",
      machineId: "m1",
      program: "codex",
      label: "Work",
      configDir: "",
      status: {},
    } as const;
    const next = { ...first, configDir: ".other" };
    const choice = JSON.stringify([first.id, first.machineId, first.program, first.configDir]);
    const remote = seat("remote", {
      runtime: { kind: "server", accountId: "account", access: "full" },
    });
    store.putAccount(first);
    store.putAccount(next);
    expect(() => store.putSeat(remote, choice)).toThrow("sign-in");
    expect(store.getSeat(remote.id)).toBeNull();
    store.putAccount(first);
    store.putSeat(remote, choice);
    store.putAccount({ ...first, label: "New label" });
    expect(() => store.putAccount(next)).toThrow("sign-in");
    expect(store.listAccounts()[0]).toMatchObject({ label: "New label", configDir: "" });
    store.putSeat({ ...remote, removedAt: 2 });
    store.putAccount(next);
    store.deleteAccount(first.id);
    expect(() => store.putSeat(remote, choice)).toThrow("sign-in");
  });

  it("keeps sign-ins and small values", () => {
    const account = {
      id: "x",
      machineId: "m1",
      program: "codex" as const,
      label: "Work",
      configDir: "",
      status: { signedIn: true, plan: "ChatGPT" },
    };
    store.putAccount(account);
    expect(store.listAccounts()).toEqual([account]);
    store.deleteAccount("x");
    expect(store.listAccounts()).toEqual([]);
    store.setValue("month-limit", "100");
    store.setValue("month-limit", "200");
    expect(store.getValue("month-limit")).toBe("200");
    store.setValue("month-limit", null);
    expect(store.getValue("month-limit")).toBeNull();
  });

  it("reads damaged rows as the careful choice instead of failing", () => {
    store.putJob(job("j", { sync: { state: "verified", same: 1, total: 1, conflicts: [] } }));
    store.insertRental(rental("r"));
    store.putTurn(turn("t"));
    store.putAccount({
      id: "x",
      machineId: "m1",
      program: "claude",
      label: "",
      configDir: "",
      status: {},
    });
    store.appendTurnEvents("t", 0, 1, [{ type: "text", text: "ok" }]);
    db.exec(`
      UPDATE studio_films SET crew_machine_ids = '{"a":1}';
      UPDATE studio_seats SET runtime = '{broken' WHERE id = 'a';
      UPDATE studio_seats SET runtime = '{"kind":"provider"}' WHERE id = 'b';
      UPDATE studio_jobs SET sync = 'null', gpus = '[1,"x"]', frames = '[]', state = 'paused';
      UPDATE studio_rentals SET state = 'hibernating';
      UPDATE studio_accounts SET program = 'newer';
      INSERT INTO studio_turn_events VALUES ('t', 1, '{"type":"video"}');
    `);
    expect(store.getFilm("f1")?.crewMachineIds).toEqual([]);
    for (const entry of store.listSeats("f1", false)) {
      expect(entry.runtime).toEqual({ kind: "agent", agentId: "" });
    }
    expect(store.getJob("j")).toMatchObject({
      state: "unreachable",
      gpus: [1],
      sync: { state: "none", conflicts: [] },
    });
    expect(store.getJob("j")).not.toHaveProperty("frames");
    expect(store.listRentals(1_000).map((entry) => entry.state)).toEqual(["unknown"]);
    expect(store.listAccounts()).toEqual([]);
    expect(store.turnEvents("t")).toEqual([{ type: "text", text: "ok" }]);
  });
});
