import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { copyRecipeFiles } from "../worktree-recipe-files";

const dirs: string[] = [];
const tmp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "recipe-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("copyRecipeFiles", () => {
  it("copies untracked files into the new worktree, keeping their folders", () => {
    const repo = tmp();
    const worktree = tmp();
    fs.writeFileSync(path.join(repo, ".env"), "KEY=1\n");
    fs.mkdirSync(path.join(repo, "apps/web"), { recursive: true });
    fs.writeFileSync(path.join(repo, "apps/web/.env.local"), "B=2\n");
    const result = copyRecipeFiles(repo, worktree, [".env", "apps/web/.env.local", "missing"]);
    expect(result.copied).toEqual([".env", "apps/web/.env.local"]);
    expect(result.skipped).toEqual([{ path: "missing", reason: "missing" }]);
    expect(fs.readFileSync(path.join(worktree, "apps/web/.env.local"), "utf8")).toBe("B=2\n");
  });

  it("never overwrites, follows symlinks out, or copies folders and big files", () => {
    const repo = tmp();
    const worktree = tmp();
    const outside = tmp();
    fs.writeFileSync(path.join(outside, "secret"), "s");
    fs.symlinkSync(path.join(outside, "secret"), path.join(repo, "link"));
    fs.symlinkSync(outside, path.join(repo, "linkdir"));
    fs.mkdirSync(path.join(repo, "folder"));
    fs.writeFileSync(path.join(repo, "big"), Buffer.alloc(1024 * 1024 + 1));
    fs.writeFileSync(path.join(repo, ".env"), "new");
    fs.writeFileSync(path.join(worktree, ".env"), "kept");
    const result = copyRecipeFiles(repo, worktree, [
      "link",
      "linkdir/secret",
      "folder",
      "big",
      ".env",
    ]);
    expect(result.copied).toEqual([]);
    expect(Object.fromEntries(result.skipped.map((s) => [s.path, s.reason]))).toEqual({
      link: "not_a_file",
      "linkdir/secret": "outside",
      folder: "not_a_file",
      big: "too_large",
      ".env": "exists",
    });
    expect(fs.readFileSync(path.join(worktree, ".env"), "utf8")).toBe("kept");
  });

  it("skips files git would track, and anything that leads into .git", () => {
    const repo = tmp();
    const worktree = tmp();
    fs.mkdirSync(path.join(repo, ".git"));
    fs.writeFileSync(path.join(repo, ".git", "config"), "token");
    fs.symlinkSync(path.join(repo, ".git"), path.join(repo, "docs"));
    fs.writeFileSync(path.join(repo, ".env"), "KEY=1");
    fs.writeFileSync(path.join(repo, "tracked.env"), "KEY=2");
    const result = copyRecipeFiles(
      repo,
      worktree,
      [".env", "tracked.env", "docs/config"],
      (p) => p !== "tracked.env",
    );
    expect(result.copied).toEqual([".env"]);
    expect(Object.fromEntries(result.skipped.map((s) => [s.path, s.reason]))).toEqual({
      "tracked.env": "not_ignored",
      "docs/config": "outside",
    });
  });

  it("makes no folder outside the worktree for a path through a symlink", () => {
    const repo = tmp();
    const worktree = tmp();
    const outside = tmp();
    fs.mkdirSync(path.join(repo, "cfg", "a"), { recursive: true });
    fs.writeFileSync(path.join(repo, "cfg", "a", ".env"), "x");
    fs.symlinkSync(outside, path.join(worktree, "cfg"));
    const result = copyRecipeFiles(repo, worktree, ["cfg/a/.env"]);
    expect(result.skipped).toEqual([{ path: "cfg/a/.env", reason: "outside" }]);
    expect(fs.existsSync(path.join(outside, "a"))).toBe(false);
  });
});
