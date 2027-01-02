import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FIRST_TURN_KEY } from "../../../shared/turn-changes";
import { RevisionSnapshotStore } from "../../annotations/revision-snapshots";
import { AgentFileChanges } from "../agent-file-changes";
import { filesNamedByDeletes, MAX_DELETED_FILES } from "../files-named-by-deletes";
import { setActiveTurnChangeJournal, TurnChangeJournal } from "../turn-change-journal";

describe("what an agent program changes", () => {
  let tmp: string;
  let workspace: string;
  let journal: TurnChangeJournal;
  let turn: AgentFileChanges;

  const file = (name: string) => path.join(workspace, name);
  const read = (name: string) => fs.readFileSync(file(name), "utf8");
  /** A file from long before the turn. */
  const old = (name: string, text: string) => {
    fs.writeFileSync(file(name), text);
    const then = new Date(Date.now() - 3_600_000);
    fs.utimesSync(file(name), then, then);
  };
  const recorded = async () => (await journal.list("t", [], workspace))[0]?.files ?? [];
  const undo = () => journal.undo("t", FIRST_TURN_KEY, [], workspace);

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agent-changes-")));
    workspace = path.join(tmp, "work");
    fs.mkdirSync(workspace);
    journal = new TurnChangeJournal({
      root: path.join(tmp, "journal"),
      snapshots: new RevisionSnapshotStore(path.join(tmp, "blobs")),
      trash: async (target) => fs.rmSync(target),
    });
    setActiveTurnChangeJournal(journal);
    turn = new AgentFileChanges("t");
  });
  afterEach(() => {
    setActiveTurnChangeJournal(null);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("puts back what an allowed action changed, made and deleted", async () => {
    old("a.txt", "one");
    old("gone.txt", "bye");
    await turn.allowed("c1", [file("a.txt"), file("new.txt"), file("gone.txt")]);
    fs.writeFileSync(file("a.txt"), "two");
    fs.writeFileSync(file("new.txt"), "hi");
    fs.rmSync(file("gone.txt"));
    turn.finished("c1", true);
    await turn.settle();
    expect((await recorded()).map(({ kind }) => kind).sort()).toEqual([
      "created",
      "deleted",
      "modified",
    ]);
    expect(await undo()).toMatchObject({ ok: true });
    expect([read("a.txt"), read("gone.txt")]).toEqual(["one", "bye"]);
    expect(fs.existsSync(file("new.txt"))).toBe(false);
  });

  it("keeps the first state over several actions, also while they are recorded", async () => {
    old("a.txt", "one");
    for (const text of ["two", "three", "four"]) {
      await turn.allowed(text, [file("a.txt")]);
      fs.writeFileSync(file("a.txt"), text);
      turn.finished(text, true);
    }
    await turn.settle();
    expect(await undo()).toMatchObject({ ok: true });
    expect(read("a.txt")).toBe("one");
  });

  it.each(["the later one ends first", "neither says that it ended"])(
    "goes back to before both of two overlapping actions when %s",
    async (how) => {
      old("a.txt", "one");
      await turn.allowed("first", [file("a.txt")]);
      fs.writeFileSync(file("a.txt"), "two");
      await turn.allowed("second", [file("a.txt")]);
      fs.writeFileSync(file("a.txt"), "three");
      if (how === "the later one ends first") {
        turn.finished("second", true);
        turn.finished("first", true);
      }
      await turn.settle();
      expect(await undo()).toMatchObject({ ok: true });
      expect(read("a.txt")).toBe("one");
    },
  );

  it("leaves out what the person changed before they said no", async () => {
    old("a.txt", "one");
    turn.reported("c1", [file("a.txt")]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    fs.writeFileSync(file("a.txt"), "the person's");
    turn.refused("c1");
    turn.reported("c1", [file("a.txt")]);
    turn.finished("c1", false);
    await turn.settle();
    expect(await recorded()).toEqual([]);
  });

  it("records nothing for an action that changed nothing", async () => {
    old("a.txt", "one");
    await turn.allowed("c1", [file("a.txt")]);
    turn.finished("c1", false);
    await turn.settle();
    expect(await recorded()).toEqual([]);
  });

  it("records an action that failed or was stopped after it wrote", async () => {
    old("a.txt", "one");
    old("b.txt", "one");
    await turn.allowed("failed", [file("a.txt")]);
    await turn.allowed("stopped", [file("b.txt")]);
    fs.writeFileSync(file("a.txt"), "half");
    fs.writeFileSync(file("b.txt"), "half");
    turn.finished("failed", false);
    await turn.settle();
    expect(await undo()).toMatchObject({ ok: true });
    expect([read("a.txt"), read("b.txt")]).toEqual(["one", "one"]);
  });

  it("trusts a report only when nobody wrote the file since the turn began", async () => {
    old("early.txt", "one");
    old("late.txt", "one");
    turn.reported("early", [file("early.txt")]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    fs.writeFileSync(file("early.txt"), "two");
    turn.finished("early", true);
    // This one had written before it said so.
    fs.writeFileSync(file("late.txt"), "two");
    turn.reported("late", [file("late.txt")]);
    turn.finished("late", true);
    await turn.settle();
    const blocks = Object.fromEntries(
      (await recorded()).map(({ displayPath, blocked }) => [displayPath, blocked]),
    );
    expect(blocks).toEqual({ "early.txt": undefined, "late.txt": "no_copy" });
    expect(await undo()).toMatchObject({ ok: false });
    expect(read("late.txt")).toBe("two");
  });

  it("knows a file again that the turn itself left like this", async () => {
    turn.reported("first", [file("a.txt")]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    fs.writeFileSync(file("a.txt"), "one");
    turn.finished("first", true);
    turn.reported("second", [file("a.txt")]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    fs.writeFileSync(file("a.txt"), "two");
    turn.finished("second", true);
    await turn.settle();
    const [change] = await recorded();
    expect(change.kind).toBe("created");
    expect(change.blocked).toBeUndefined();
  });

  it("does not claim a change after a late report of an action that failed", async () => {
    fs.writeFileSync(file("a.txt"), "just saved by the person");
    turn.reported("c1", [file("a.txt")]);
    turn.finished("c1", false);
    await turn.settle();
    expect(await recorded()).toEqual([]);
  });

  it("takes the state at the yes over an earlier report", async () => {
    fs.writeFileSync(file("a.txt"), "saved a moment ago");
    turn.reported("c1", [file("a.txt")]);
    await turn.allowed("c1", [file("a.txt")]);
    fs.writeFileSync(file("a.txt"), "changed");
    turn.finished("c1", true);
    await turn.settle();
    expect(await undo()).toMatchObject({ ok: true });
    expect(read("a.txt")).toBe("saved a moment ago");
  });

  it("never keeps the content of a file that may hold secrets", async () => {
    old(".env", "KEY=value");
    await turn.allowed("c1", [file(".env")]);
    fs.writeFileSync(file(".env"), "KEY=other");
    turn.finished("c1", true);
    await turn.settle();
    expect(await recorded()).toMatchObject([{ blocked: "secret" }]);
    expect(
      fs.existsSync(path.join(tmp, "blobs")) ? fs.readdirSync(path.join(tmp, "blobs")) : [],
    ).toEqual([]);
  });

  it("does nothing without a journal", async () => {
    setActiveTurnChangeJournal(null);
    await turn.allowed("c1", [file("a.txt")]);
    turn.reported("c2", [file("a.txt")]);
    turn.finished("c1", true);
    await expect(turn.settle()).resolves.toBeUndefined();
  });

  describe.skipIf(process.platform === "win32")("files that a command deletes", () => {
    /** The turn begins now. Linux doesn't let a test change when a file was made. */
    const begin = async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      turn = new AgentFileChanges("t");
    };
    const make = (name: string, text: string) => fs.writeFileSync(file(name), text);
    const rm = async (command: string, ...gone: string[]) => {
      await turn.allowedCommand(command, workspace);
      for (const name of gone) fs.rmSync(file(name), { recursive: true });
    };
    const paths = async () => (await recorded()).map(({ displayPath }) => displayPath);

    it("puts back named files, a folder and what a wildcard matched", async () => {
      fs.mkdirSync(file("notes/deep"), { recursive: true });
      fs.mkdirSync(file("app/[id]"), { recursive: true });
      const names = ["a b.txt", "x.log", "y.log", "notes/1.md", "notes/deep/2.md", "app/[id]/p.ts"];
      for (const name of names) make(name, name);
      make("stays.txt", "stays");
      fs.chmodSync(file("x.log"), 0o755);
      await begin();
      await rm(
        'rm -rf "a b.txt" *.log notes/ "app/[id]/p.ts" stays.txt && echo done',
        "a b.txt",
        "x.log",
        "y.log",
        "notes",
        "app",
      );
      await turn.settle();
      expect(await paths()).toEqual([...names].sort((a, b) => a.localeCompare(b)));
      expect(await undo()).toMatchObject({ ok: true });
      expect(names.map(read)).toEqual(names);
      expect(fs.statSync(file("x.log")).mode & 0o777).toBe(0o755);
    });

    it("finds a file named by its full path, also through a linked workspace", async () => {
      make("a.txt", "one");
      const link = path.join(tmp, "link");
      fs.symlinkSync(workspace, link);
      await begin();
      await turn.allowedCommand(`rm ${file("a.txt")}`, link);
      fs.rmSync(file("a.txt"));
      await turn.settle();
      expect(await journal.undo("t", FIRST_TURN_KEY, [], link)).toMatchObject({ ok: true });
      expect(read("a.txt")).toBe("one");
    });

    it("does not follow a linked folder out of the workspace", async () => {
      const outside = path.join(tmp, "outside");
      fs.mkdirSync(outside);
      fs.writeFileSync(path.join(outside, "o.txt"), "o");
      fs.symlinkSync(outside, file("link"));
      make("a.txt", "one");
      const named = await filesNamedByDeletes("rm -rf link link/ link/* a.txt", workspace);
      expect([...named.keys()]).toEqual([file("a.txt")]);
    });

    it("records nothing when the command did not delete the file", async () => {
      make("a.txt", "one");
      await begin();
      await rm("rm a.txt");
      await turn.settle();
      expect(await recorded()).toEqual([]);
    });

    it("leaves out a file that a command of the same turn had made", async () => {
      await begin();
      make("probe.js", "1");
      await rm("rm probe.js", "probe.js");
      await turn.settle();
      expect(await recorded()).toEqual([]);
    });

    it("goes back to the start of the turn when the agent also wrote the file", async () => {
      make("changed.txt", "one");
      make("again.txt", "one");
      await begin();
      await turn.allowed("c1", [file("changed.txt"), file("made.txt")]);
      fs.writeFileSync(file("changed.txt"), "two");
      fs.writeFileSync(file("made.txt"), "new");
      turn.finished("c1", true);
      await rm("rm changed.txt made.txt again.txt", "changed.txt", "made.txt", "again.txt");
      await turn.allowed("c2", [file("again.txt")]);
      fs.writeFileSync(file("again.txt"), "two");
      turn.finished("c2", true);
      await turn.settle();
      expect((await recorded()).map(({ displayPath, kind }) => [displayPath, kind])).toEqual([
        ["again.txt", "modified"],
        ["changed.txt", "deleted"],
      ]);
      expect(await undo()).toMatchObject({ ok: true });
      expect([read("changed.txt"), read("again.txt")]).toEqual(["one", "one"]);
      expect(fs.existsSync(file("made.txt"))).toBe(false);
    });

    it("does not let what it can't keep or what is back stand in the way", async () => {
      fs.mkdirSync(file("dist"));
      fs.mkdirSync(file("many"));
      fs.mkdirSync(file("node_modules"));
      fs.mkdirSync(path.join(tmp, "outside"));
      fs.writeFileSync(path.join(tmp, "outside/o.txt"), "o");
      fs.symlinkSync(path.join(tmp, "outside"), file("link"));
      for (const name of ["a.txt", "dist/app.js", ".env", "node_modules/m.js"]) make(name, "one");
      for (let n = 0; n <= MAX_DELETED_FILES; n += 1) make(`many/${n}.txt`, "x");
      const names = ["many", "dist", ".env", "node_modules", "link", "a.txt"];
      await begin();
      await rm(`rm -rf ${names.join(" ")} ../outside link/o.txt`, ...names);
      await turn.settle();
      expect(await paths()).toEqual(["a.txt", "dist/app.js"]);
      // A later build makes it again.
      fs.mkdirSync(file("dist"));
      fs.writeFileSync(file("dist/app.js"), "two");
      expect(await paths()).toEqual(["a.txt"]);
      expect(await undo()).toMatchObject({ ok: true, restored: [file("a.txt")] });
      expect([read("a.txt"), read("dist/app.js")]).toEqual(["one", "two"]);
      expect(await recorded()).toHaveLength(2);
    });
  });
});
