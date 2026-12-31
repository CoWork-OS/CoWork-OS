import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RevisionSnapshotStore } from "../../annotations/revision-snapshots";
import { FIRST_TURN_KEY } from "../../../shared/turn-changes";
import { diffHunks } from "../../../shared/line-diff";
import {
  TurnChangeJournal,
  countLineChanges,
  recordFileBytesChange,
  setActiveTurnChangeJournal,
  watchFileChanges,
  type TurnStart,
} from "../turn-change-journal";

describe("countLineChanges", () => {
  it("counts added and removed lines regardless of order", () => {
    expect(countLineChanges("a\nb\nc", "a\nc\nd\ne")).toEqual({ added: 2, removed: 1 });
    expect(countLineChanges("", "one\ntwo")).toEqual({ added: 2, removed: 0 });
    expect(countLineChanges("", "one\n")).toEqual({ added: 1, removed: 0 });
    expect(countLineChanges("one\r\ntwo", "one\ntwo")).toEqual({ added: 0, removed: 0 });
  });
});

describe("TurnChangeJournal", () => {
  let tmp: string;
  let workspace: string;
  let clock: number;
  let trashed: string[];
  let journal: TurnChangeJournal;
  const taskId = "task-1";

  const file = (name: string) => path.join(workspace, name);
  const write = (name: string, text: string) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), text);
  };
  const read = (name: string) => fs.readFileSync(file(name), "utf8");
  /** Change a file the way a file tool does: watch, write, commit. */
  const toolWrite = async (name: string, text: string | null) => {
    const watch = await watchFileChanges(taskId, [file(name)]);
    if (text === null) fs.rmSync(file(name));
    else write(name, text);
    await watch.commit();
  };

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "turn-changes-"));
    workspace = path.join(tmp, "work");
    fs.mkdirSync(workspace);
    clock = 1_000;
    trashed = [];
    journal = new TurnChangeJournal({
      root: path.join(tmp, "journal"),
      snapshots: new RevisionSnapshotStore(path.join(tmp, "blobs")),
      trash: async (filePath) => {
        trashed.push(filePath);
        fs.rmSync(filePath);
      },
      now: () => clock,
    });
    setActiveTurnChangeJournal(journal);
  });

  afterEach(() => {
    setActiveTurnChangeJournal(null);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  describe("putting back one file or one change", () => {
    const original = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].join("\n") + "\n";
    const edited = ["a", "B", "c", "d", "e", "f", "g", "h", "i", "j", "k"].join("\n") + "\n";

    it("shows a file's two versions for review", async () => {
      write("code.ts", original);
      await toolWrite("code.ts", edited);
      const diff = await journal.fileDiff(taskId, FIRST_TURN_KEY, file("code.ts"), [], workspace);
      expect(diff).toMatchObject({
        displayPath: "code.ts",
        kind: "modified",
        before: original,
        after: edited,
      });
    });

    it("puts back one change, keeps the rest, and lets the turn still be undone", async () => {
      write("code.ts", original);
      await toolWrite("code.ts", edited);
      const [first] = diffHunks(original, edited)!;
      const result = await journal.revertFile(
        taskId,
        FIRST_TURN_KEY,
        file("code.ts"),
        [],
        workspace,
        {
          index: 0,
          key: first.key,
        },
      );
      expect(result.ok).toBe(true);
      expect(read("code.ts")).toBe(original + "k\n");
      const [set] = await journal.list(taskId, [], workspace);
      expect(set.files[0]).toMatchObject({ added: 1, removed: 0 });
      expect(set.canUndo).toBe(true);
      expect((await journal.untoldUndos(taskId))[0]).toMatchObject({
        paths: [file("code.ts")],
        partial: true,
      });
      await journal.undo(taskId, FIRST_TURN_KEY, [], workspace);
      expect(read("code.ts")).toBe(original);
    });

    it("refuses a stale change and a file edited since", async () => {
      write("code.ts", original);
      await toolWrite("code.ts", edited);
      const stale = await journal.revertFile(
        taskId,
        FIRST_TURN_KEY,
        file("code.ts"),
        [],
        workspace,
        {
          index: 0,
          key: "0-1-1-deadbeef",
        },
      );
      expect(stale.ok).toBe(false);
      fs.writeFileSync(file("code.ts"), "someone else\n");
      const changed = await journal.revertFile(
        taskId,
        FIRST_TURN_KEY,
        file("code.ts"),
        [],
        workspace,
      );
      expect(changed.ok).toBe(false);
      expect(read("code.ts")).toBe("someone else\n");
    });

    it("puts back a whole file, and a created one goes to the Trash; the others stay", async () => {
      write("keep.ts", "keep\n");
      write("code.ts", original);
      await toolWrite("code.ts", edited);
      await toolWrite("keep.ts", "kept change\n");
      await toolWrite("new.ts", "fresh\n");
      expect(
        (await journal.revertFile(taskId, FIRST_TURN_KEY, file("code.ts"), [], workspace)).ok,
      ).toBe(true);
      expect(
        (await journal.revertFile(taskId, FIRST_TURN_KEY, file("new.ts"), [], workspace)).ok,
      ).toBe(true);
      expect(read("code.ts")).toBe(original);
      expect(trashed.map((p) => path.basename(p))).toEqual(["new.ts"]);
      expect(read("keep.ts")).toBe("kept change\n");
      const [set] = await journal.list(taskId, [], workspace);
      expect(set.files.map((f) => f.displayPath)).toEqual(["keep.ts"]);
    });

    it("never touches a path the turn didn't change", async () => {
      write("code.ts", original);
      await toolWrite("code.ts", edited);
      write("other.ts", "x\n");
      const result = await journal.revertFile(
        taskId,
        FIRST_TURN_KEY,
        file("other.ts"),
        [],
        workspace,
      );
      expect(result.ok).toBe(false);
      expect(read("other.ts")).toBe("x\n");
    });
  });

  it("lists each turn's net change per file, cut at user messages", async () => {
    write("notes.md", "one\ntwo\n");
    write("old.txt", "bye\n");
    await toolWrite("notes.md", "one\ntwo\nthree\n");
    clock = 1_100;
    await toolWrite("notes.md", "one\nTWO\nthree\n");
    await toolWrite("new.md", "fresh\n");
    await toolWrite("old.txt", null);
    clock = 3_000;
    await toolWrite("notes.md", "final\n");
    const starts: TurnStart[] = [{ key: "msg-2", at: 2_000 }];

    const sets = await journal.list(taskId, starts, workspace);
    expect(sets.map((set) => set.turnKey)).toEqual([FIRST_TURN_KEY, "msg-2"]);
    const first = sets[0];
    expect(first.files.map((f) => [f.displayPath, f.kind, f.added, f.removed])).toEqual([
      ["new.md", "created", 1, 0],
      ["notes.md", "modified", 2, 1],
      ["old.txt", "deleted", 0, 1],
    ]);
    // A later turn changed notes.md, so the first turn can no longer be put back.
    expect(first.files.find((f) => f.displayPath === "notes.md")?.blocked).toBe("changed_since");
    expect(first.canUndo).toBe(false);
    expect(sets[1].canUndo).toBe(true);
  });

  it("undoes the latest turn, then the one before it", async () => {
    write("a.txt", "v1");
    await toolWrite("a.txt", "v2");
    clock = 3_000;
    await toolWrite("a.txt", "v3");
    await toolWrite("made.txt", "new");
    const starts = [{ key: "msg-2", at: 2_000 }];

    const second = await journal.undo(taskId, "msg-2", starts, workspace);
    expect(second.ok).toBe(true);
    expect(read("a.txt")).toBe("v2");
    expect(trashed).toEqual([path.join(fs.realpathSync(workspace), "made.txt")]);
    expect(second.changeSet?.undoneAt).toBeDefined();
    expect(second.changeSet?.canUndo).toBe(false);

    const again = await journal.undo(taskId, "msg-2", starts, workspace);
    expect(again).toMatchObject({ ok: false, error: "These changes were already undone." });

    const first = await journal.undo(taskId, FIRST_TURN_KEY, starts, workspace);
    expect(first.ok).toBe(true);
    expect(read("a.txt")).toBe("v1");
  });

  it("restores a deleted file, recreating its folder", async () => {
    write("docs/keep.md", "keep me");
    await toolWrite("docs/keep.md", null);
    fs.rmdirSync(file("docs"));
    const result = await journal.undo(taskId, FIRST_TURN_KEY, [], workspace);
    expect(result.ok).toBe(true);
    expect(read("docs/keep.md")).toBe("keep me");
  });

  it("refuses when a file changed after the turn, and changes nothing", async () => {
    write("a.txt", "v1");
    write("b.txt", "b1");
    await toolWrite("a.txt", "v2");
    await toolWrite("b.txt", "b2");
    write("b.txt", "edited by hand");
    const result = await journal.undo(taskId, FIRST_TURN_KEY, [], workspace);
    expect(result.ok).toBe(false);
    expect(result.restored).toEqual([]);
    expect(result.changeSet?.files.find((f) => f.displayPath === "b.txt")?.blocked).toBe(
      "changed_since",
    );
    expect(read("a.txt")).toBe("v2");
  });

  it("blocks files outside the workspace or in protected folders, and skips scratch files", async () => {
    // Files in temp folders are scratch, so a path elsewhere stands in for one outside.
    const outside = "/Users/someone-else/outside.txt";
    await journal.record(
      taskId,
      outside,
      { exists: false },
      { exists: true, sha256: "a".repeat(64), size: 1, kept: true },
    );
    await toolWrite(".git/config", "[core]");
    await toolWrite(".cowork/tmp/scratch.txt", "scratch");
    await toolWrite("node_modules/pkg/index.js", "x");

    const [set] = await journal.list(taskId, [], workspace);
    expect(set.files.map((f) => [f.displayPath, f.blocked])).toEqual([
      [outside, "outside_workspace"],
    ]);
    expect(set.canUndo).toBe(false);
  });

  it("does not record unchanged files, and records bytes it is given", async () => {
    write("same.txt", "same");
    await toolWrite("same.txt", "same");
    await recordFileBytesChange(
      taskId,
      file("edited.ts"),
      Buffer.from("let a = 1;\n"),
      Buffer.from("let a = 2;\n"),
    );
    write("edited.ts", "let a = 2;\n");
    const [set] = await journal.list(taskId, [], workspace);
    expect(set.files.map((f) => [f.displayPath, f.kind, f.added, f.removed])).toEqual([
      ["edited.ts", "modified", 1, 1],
    ]);
  });

  it("keeps a turn undoable after an undo stops part way", async () => {
    for (const name of ["1.txt", "2.txt", "3.txt", "4.txt", "5.txt"]) write(name, "v1");
    for (const name of ["1.txt", "2.txt", "3.txt", "4.txt", "5.txt"]) await toolWrite(name, "v2");
    // Edited by hand after the list was made but before the undo reached it.
    // The first check of 3.txt is the list; the second is the undo's check right before writing.
    type Check = (filePath: string, expected: unknown) => Promise<boolean>;
    const internals = journal as unknown as { matchesNow: Check };
    const realMatches = internals.matchesNow.bind(journal);
    let checks = 0;
    internals.matchesNow = async (filePath, expected) => {
      if (filePath.endsWith("3.txt") && ++checks === 2) write("3.txt", "by hand");
      return realMatches(filePath, expected);
    };
    const result = await journal.undo(taskId, FIRST_TURN_KEY, [], workspace);
    internals.matchesNow = realMatches;
    expect(result.ok).toBe(false);
    expect(result.restored).toEqual([file("1.txt"), file("2.txt")]);
    expect(["1.txt", "2.txt", "3.txt", "4.txt", "5.txt"].map(read)).toEqual([
      "v1",
      "v1",
      "by hand",
      "v2",
      "v2",
    ]);

    // Not marked undone: the files put back drop out, the hand-edited one is blocked.
    const [set] = await journal.list(taskId, [], workspace);
    expect(set.undoneAt).toBeUndefined();
    expect(set.files.map((f) => [f.displayPath, f.blocked])).toEqual([
      ["3.txt", "changed_since"],
      ["4.txt", undefined],
      ["5.txt", undefined],
    ]);
    expect(result.changeSet).toEqual(set);
    expect(await journal.untoldUndos(taskId)).toEqual([
      { turnKey: expect.stringContaining("revise:"), paths: [file("1.txt")] },
      { turnKey: expect.stringContaining("revise:"), paths: [file("2.txt")] },
    ]);

    // Once the hand edit is reverted, the rest of the turn can be undone.
    write("3.txt", "v2");
    const retry = await journal.undo(taskId, FIRST_TURN_KEY, [], workspace);
    expect(retry).toMatchObject({
      ok: true,
      restored: [file("3.txt"), file("4.txt"), file("5.txt")],
    });
    expect(["1.txt", "2.txt", "3.txt", "4.txt", "5.txt"].map(read)).toEqual(Array(5).fill("v1"));
  });

  it("tells the agent about each undo once it is marked as told", async () => {
    write("a.txt", "v1");
    await toolWrite("a.txt", "v2");
    await journal.undo(taskId, FIRST_TURN_KEY, [], workspace);
    const untold = await journal.untoldUndos(taskId);
    expect(untold).toEqual([{ turnKey: FIRST_TURN_KEY, paths: [file("a.txt")] }]);
    // Not told until the message carrying the note is accepted.
    expect(await journal.untoldUndos(taskId)).toEqual(untold);
    await journal.markUndosTold(taskId, [FIRST_TURN_KEY]);
    expect(await journal.untoldUndos(taskId)).toEqual([]);
  });

  it("never copies secret-like files, so their changes can't be undone", async () => {
    write(".env", "TOKEN=old");
    await toolWrite(".env", "TOKEN=new");
    const [set] = await journal.list(taskId, [], workspace);
    expect(set.files).toMatchObject([{ displayPath: ".env", blocked: "secret" }]);
    const blobs = path.join(tmp, "blobs");
    expect(fs.existsSync(blobs) ? fs.readdirSync(blobs, { recursive: true }) : []).toEqual([]);
  });

  it("brings a deleted file back with its permissions", async () => {
    if (process.platform === "win32") return;
    write("run.sh", "#!/bin/sh\n");
    fs.chmodSync(file("run.sh"), 0o750);
    await toolWrite("run.sh", null);
    expect((await journal.undo(taskId, FIRST_TURN_KEY, [], workspace)).ok).toBe(true);
    expect(fs.statSync(file("run.sh")).mode & 0o777).toBe(0o750);
  });

  it("stops before writing when a folder became a symlink out of the workspace", async () => {
    if (process.platform === "win32") return;
    write("docs/a.md", "v1");
    await toolWrite("docs/a.md", "v2");
    const outside = path.join(tmp, "outside");
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "a.md"), "v2");
    fs.rmSync(file("docs"), { recursive: true });
    fs.symlinkSync(outside, file("docs"));
    const result = await journal.undo(taskId, FIRST_TURN_KEY, [], workspace);
    expect(result.ok).toBe(false);
    expect(fs.readFileSync(path.join(outside, "a.md"), "utf8")).toBe("v2");
  });

  it("records a write over the task's own scaffolding against the file's real earlier state", async () => {
    // A bootstrap stub the task wrote before its real write: the file did not exist before.
    write("notes.md", "# Draft\n\nBootstrap artifact stub.\n");
    const watch = await watchFileChanges(
      taskId,
      [file("notes.md")],
      new Map([[file("notes.md"), null]]),
    );
    write("notes.md", "# Launch notes\n\n- Voice\n");
    await watch.commit();
    const [set] = await journal.list(taskId, [], workspace);
    expect(set.files).toHaveLength(1);
    expect(set.files[0]).toMatchObject({ displayPath: "notes.md", added: 3, removed: 0 });
    expect((await journal.undo(taskId, set.turnKey, [], workspace)).ok).toBe(true);
    expect(trashed.map((p) => path.basename(p))).toEqual(["notes.md"]);
  });

  it("records nothing without an active journal or with an unsafe task id", async () => {
    setActiveTurnChangeJournal(null);
    const watch = await watchFileChanges(taskId, [file("a.txt")]);
    write("a.txt", "x");
    await watch.commit();
    setActiveTurnChangeJournal(journal);
    const unsafe = await watchFileChanges("../escape", [file("b.txt")]);
    write("b.txt", "y");
    await unsafe.commit();
    expect(await journal.list(taskId, [], workspace)).toEqual([]);
    expect(fs.existsSync(path.join(tmp, "escape.jsonl"))).toBe(false);
  });

  describe("putting back everything since a message", () => {
    const starts: TurnStart[] = [
      { key: "second", at: 2_000 },
      { key: "third", at: 3_000 },
    ];
    /** Three turns: the first writes a.txt, the later two change it and make new files. */
    const threeTurns = async () => {
      await toolWrite("a.txt", "one\n");
      clock = 2_100;
      await toolWrite("a.txt", "two\n");
      await toolWrite("b.txt", "b\n");
      clock = 3_100;
      await toolWrite("a.txt", "three\n");
      await toolWrite("c.txt", "c\n");
    };

    it("joins the later turns into one change per file and leaves earlier ones out", async () => {
      await threeTurns();
      const set = await journal.listSince(taskId, 2_000, starts, workspace);
      expect(set?.files.map((change) => [change.displayPath, change.kind])).toEqual([
        ["a.txt", "modified"],
        ["b.txt", "created"],
        ["c.txt", "created"],
      ]);
      expect(set?.canUndo).toBe(true);
      expect(await journal.listSince(taskId, 4_000, starts, workspace)).toBeNull();
    });

    it("puts the files back as they were at the message and marks each turn undone", async () => {
      await threeTurns();
      const result = await journal.undoSince(taskId, 2_000, starts, workspace);
      expect(result.ok).toBe(true);
      expect(read("a.txt")).toBe("one\n");
      expect(trashed.map((name) => path.basename(name)).sort()).toEqual(["b.txt", "c.txt"]);
      expect(await journal.listSince(taskId, 2_000, starts, workspace)).toBeNull();
      const sets = await journal.list(taskId, starts, workspace);
      expect(sets.map((set) => [set.turnKey, Boolean(set.undoneAt)])).toEqual([
        [FIRST_TURN_KEY, false],
        ["second", true],
        ["third", true],
      ]);
      // The first turn is on top again, so it can be undone too.
      expect(sets[0].canUndo).toBe(true);
    });

    it("skips a turn that was already undone", async () => {
      await threeTurns();
      expect((await journal.undo(taskId, "third", starts, workspace)).ok).toBe(true);
      const set = await journal.listSince(taskId, 2_000, starts, workspace);
      expect(set?.files.map((change) => change.displayPath)).toEqual(["a.txt", "b.txt"]);
      expect((await journal.undoSince(taskId, 2_000, starts, workspace)).ok).toBe(true);
      expect(read("a.txt")).toBe("one\n");
    });

    it("writes nothing when one of the files has changed since", async () => {
      await threeTurns();
      write("c.txt", "mine\n");
      const result = await journal.undoSince(taskId, 2_000, starts, workspace);
      expect(result).toMatchObject({ ok: false, restored: [] });
      expect(read("a.txt")).toBe("three\n");
      expect(trashed).toEqual([]);
    });

    it("keeps an accurate record when it stops part way", async () => {
      await threeTurns();
      const failing = new TurnChangeJournal({
        root: path.join(tmp, "journal"),
        snapshots: new RevisionSnapshotStore(path.join(tmp, "blobs")),
        trash: async () => {
          throw new Error("no Trash here");
        },
        now: () => clock,
      });
      const result = await failing.undoSince(taskId, 2_000, starts, workspace);
      expect(result.ok).toBe(false);
      expect(result.restored).toEqual([file("a.txt")]);
      expect(read("a.txt")).toBe("one\n");
      const left = await journal.listSince(taskId, 2_000, starts, workspace);
      expect(left?.files.map((change) => change.displayPath)).toEqual(["b.txt", "c.txt"]);
      expect(left?.canUndo).toBe(true);
    });
  });
});
