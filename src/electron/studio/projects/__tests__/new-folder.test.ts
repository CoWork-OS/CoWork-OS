import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { folderNameFor, makeProjectFolder } from "../new-folder";

let root: string;
beforeEach(() => {
  root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "new-folder-")), "CoWork Projects");
});
afterEach(() => fs.rmSync(path.dirname(root), { recursive: true, force: true }));

describe("folderNameFor", () => {
  it.each([
    ["Write a guide", "Write a guide"],
    ["Tren yolculuğu rehberi", "Tren yolculuğu rehberi"],
    ["A/B test: results?", "A B test results"],
    ["../../etc", "etc"],
    [".ssh", "ssh"],
    ["Write a long guide…", "Write a long guide"],
    ["con", "Project con"],
    ["...", "Project"],
    ["///", "Project"],
  ])("%s", (name, folder) => {
    expect(folderNameFor(name)).toBe(folder);
  });

  it("keeps a long name short without cutting a character in two", () => {
    expect(folderNameFor("🎬".repeat(80))).toBe("🎬".repeat(60));
  });
});

describe("makeProjectFolder", () => {
  it("never takes a folder that is there already", async () => {
    await expect(makeProjectFolder(root, "Guide")).resolves.toBe(path.join(root, "Guide"));
    fs.writeFileSync(path.join(root, "Guide", "draft.md"), "mine");
    await expect(makeProjectFolder(root, "Guide")).resolves.toBe(path.join(root, "Guide 2"));
    expect(fs.readdirSync(path.join(root, "Guide 2"))).toEqual([]);
  });

  it("says in words why there is no folder", async () => {
    fs.writeFileSync(root, "a file in its place");
    await expect(makeProjectFolder(root, "Guide")).rejects.toThrow(
      "The project folder could not be made.",
    );
  });
});
