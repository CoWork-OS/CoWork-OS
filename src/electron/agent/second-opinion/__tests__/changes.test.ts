import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TaskEvent, Workspace } from "../../../../shared/types";
import {
  collectChanges,
  diffOfChanges,
  fileEventsBehindReply,
  filesChangedSince,
} from "../changes";

let root: string;
let workspace: Workspace;

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "second-opinion-")));
  workspace = {
    id: "w",
    name: "w",
    path: root,
    createdAt: 0,
    permissions: { read: true, write: true, delete: false, network: false, shell: false },
  } as Workspace;
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

let seq = 0;
const event = (type: string, payload: object = {}, id = `e${(seq += 1)}`): TaskEvent =>
  ({ id, eventId: id, taskId: "t", timestamp: seq, type, payload }) as unknown as TaskEvent;
const file = (type: string, name: string) => event(type, { path: name });
const write = (name: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
  fs.writeFileSync(path.join(root, name), text);
};
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root });

describe("fileEventsBehindReply", () => {
  it("takes the turn of the reply, with files reported after it", () => {
    const events = [
      event("user_message"),
      file("file_created", "old.ts"),
      event("assistant_message", {}, "first"),
      event("task_completed"),
      event("user_message"),
      file("file_modified", "a.ts"),
      event("user_message"),
      event("assistant_message", {}, "second"),
      file("file_created", "b.ts"),
      event("follow_up_completed"),
      file("file_created", "later.ts"),
    ];
    const paths = (id: string) =>
      fileEventsBehindReply(events, id).map((item) => (item.payload as { path: string }).path);
    // A message the person added while it worked doesn't cut the turn in two.
    expect(paths("second")).toEqual(["a.ts", "b.ts"]);
    expect(paths("first")).toEqual(["old.ts"]);
    expect(paths("unknown")).toEqual([]);
  });

  it("falls back to the last earlier turn with changes", () => {
    const events = [
      file("file_created", "a.ts"),
      event("task_completed"),
      event("assistant_message", {}, "talk"),
      event("follow_up_completed"),
    ];
    expect(fileEventsBehindReply(events, "talk")).toHaveLength(1);
  });
});

describe("collectChanges", () => {
  it("keeps each file once and leaves out secrets, other folders and denied paths", async () => {
    write("src/a.ts", "a");
    write("b.ts", "b");
    write(".env", "TOKEN=x");
    write("private/c.ts", "c");
    workspace.permissions = {
      ...workspace.permissions,
      accessFilesystemRules: [{ path: "private", access: "deny" }],
    } as Workspace["permissions"];
    const events = [
      file("file_created", "src/a.ts"),
      file("file_modified", "src/a.ts"),
      file("file_modified", path.join(root, "b.ts")),
      file("file_modified", ".env"),
      file("file_modified", "../elsewhere.ts"),
      file("file_modified", "private/c.ts"),
      file("file_created", "passing.tmp"),
      file("file_deleted", "gone.ts"),
      file("file_created", "src"),
      event("assistant_message", {}, "reply"),
    ];
    const changes = await collectChanges(events, "reply", workspace);
    expect(changes.files.map(({ path: name, state }) => [name, state])).toEqual([
      ["src/a.ts", "created"],
      ["b.ts", "changed"],
      ["gone.ts", "deleted"],
    ]);
    expect(changes.leftOut).toBe(3);
  });

  it("keeps the 40 newest files and counts the rest", async () => {
    const events = Array.from({ length: 45 }, (_, index) => {
      write(`f${index}.ts`, String(index));
      return file("file_created", `f${index}.ts`);
    });
    const changes = await collectChanges(
      [...events, event("assistant_message", {}, "reply")],
      "reply",
      workspace,
    );
    expect(changes.files).toHaveLength(40);
    expect(changes.files[0].path).toBe("f5.ts");
    expect(changes.leftOut).toBe(5);
  });
});

describe("filesChangedSince", () => {
  it("notices an edit, a deletion and nothing else", async () => {
    write("a.ts", "one");
    const { files } = await collectChanges(
      [file("file_created", "a.ts"), event("assistant_message", {}, "reply")],
      "reply",
      workspace,
    );
    expect(await filesChangedSince(root, files)).toBe(false);
    write("a.ts", "one");
    expect(await filesChangedSince(root, files)).toBe(false);
    write("a.ts", "two");
    expect(await filesChangedSince(root, files)).toBe(true);
    fs.rmSync(path.join(root, "a.ts"));
    expect(await filesChangedSince(root, files)).toBe(true);
  });
});

describe("diffOfChanges", () => {
  const changed = (name: string) => ({ path: name, state: "changed" as const, hash: "x" });

  it("gives what differs from the last commit, staged or not, without secrets", async () => {
    git("init", "-q");
    write("a.ts", "const a = 1;\n");
    write("b.ts", "const b = 1;\n");
    git("add", ".");
    git("commit", "-qm", "start");
    write("a.ts", `const a = 2;\nconst key = "sk-ant-api03-${"a1B2".repeat(20)}";\n`);
    write("b.ts", "const b = 2;\n");
    git("add", "b.ts");
    write("other.ts", "not asked for");
    const diff = await diffOfChanges(root, [changed("a.ts"), changed("b.ts")]);
    expect(diff).toContain("+const a = 2;");
    expect(diff).toContain("+const b = 2;");
    expect(diff).not.toContain("a1B2a1B2");
    expect(diff).not.toContain("not asked for");
  });

  it("cuts a long difference and is empty outside a repository", async () => {
    expect(await diffOfChanges(root, [changed("a.ts")])).toBe("");
    git("init", "-q");
    write("a.ts", "");
    // No commit yet: there is nothing to compare with.
    expect(await diffOfChanges(root, [changed("a.ts")])).toBe("");
    git("add", ".");
    git("commit", "-qm", "start");
    write("a.ts", "line of text\n".repeat(5_000));
    const diff = await diffOfChanges(root, [changed("a.ts")]);
    expect(diff.length).toBeLessThan(20_200);
    expect(diff).toContain("[cut here; read a.ts for the rest]");
  });
});
