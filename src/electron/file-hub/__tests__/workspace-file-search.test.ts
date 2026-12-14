import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SCAN_LIMITS,
  WORKSPACE_INDEX_TTL_MS,
  WorkspaceFileIndex,
  isSkippedFolderPath,
  matchWorkspaceFiles,
  scanWorkspaceFiles,
  workspaceFileMatchScore,
} from "../workspace-file-search";

let root: string;

function write(relative: string, content = "x"): void {
  const full = path.join(root, ...relative.split("/"));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "workspace-file-search-"));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("scanWorkspaceFiles", () => {
  it("lists files in every folder, nearest first, with / separators", async () => {
    write("README.md");
    write("docs/plan.md");
    write("docs/notes/2026/q4-review.md");
    const scan = await scanWorkspaceFiles(root);
    expect(scan.partial).toBe(false);
    expect(scan.files).toEqual(["README.md", "docs/plan.md", "docs/notes/2026/q4-review.md"]);
  });

  it("skips hidden names and dependency, build and cache folders", async () => {
    write("src/app.ts");
    write(".env", "SECRET=1");
    write(".git/config");
    write(".cowork/policy/rules.json");
    write("src/.hidden.ts");
    write("node_modules/left-pad/index.js");
    write("packages/web/node_modules/react/index.js");
    write("dist/app.js");
    write("Build/out.txt");
    write("__pycache__/mod.pyc");
    const scan = await scanWorkspaceFiles(root);
    expect(scan.files).toEqual(["src/app.ts"]);
  });

  it("does not follow or list symbolic links", async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "workspace-file-search-outside-"));
    try {
      fs.writeFileSync(path.join(outside, "secret.txt"), "x");
      write("inside.txt");
      fs.symlinkSync(outside, path.join(root, "linked-folder"));
      fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, "linked-file.txt"));
      // A link back to the root would loop if followed.
      fs.symlinkSync(root, path.join(root, "loop"));
      const scan = await scanWorkspaceFiles(root);
      expect(scan.files).toEqual(["inside.txt"]);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it("stops at the file limit and says the list is partial", async () => {
    for (let index = 0; index < 10; index += 1) write(`f${index}.txt`);
    const scan = await scanWorkspaceFiles(root, {
      limits: { ...DEFAULT_SCAN_LIMITS, maxFiles: 4 },
    });
    expect(scan.files).toHaveLength(4);
    expect(scan.partial).toBe(true);
  });

  it("stops below the depth limit and says the list is partial", async () => {
    write("a/b/c/deep.txt");
    write("a/shallow.txt");
    const scan = await scanWorkspaceFiles(root, {
      limits: { ...DEFAULT_SCAN_LIMITS, maxDepth: 2 },
    });
    expect(scan.files).toEqual(["a/shallow.txt"]);
    expect(scan.partial).toBe(true);
  });

  it("stops when the time budget runs out", async () => {
    write("top.txt");
    write("later/inner.txt");
    let clock = 0;
    const now = () => {
      clock += 600;
      return clock;
    };
    const scan = await scanWorkspaceFiles(root, {
      limits: { ...DEFAULT_SCAN_LIMITS, maxDurationMs: 1_000 },
      now,
    });
    expect(scan.files).toEqual(["top.txt"]);
    expect(scan.partial).toBe(true);
  });

  it("also stops inside one very large folder when time runs out", async () => {
    for (let index = 0; index < 600; index += 1) write(`f${index}.txt`);
    let clock = 0;
    const scan = await scanWorkspaceFiles(root, {
      limits: { ...DEFAULT_SCAN_LIMITS, maxDurationMs: 150 },
      now: () => (clock += 100),
    });
    expect(scan.partial).toBe(true);
    expect(scan.files.length).toBeLessThan(600);
  });

  it("counts skipped names toward the entry limit", async () => {
    for (let index = 0; index < 10; index += 1) write(`.hidden-${index}`);
    write("visible.txt");
    const scan = await scanWorkspaceFiles(root, {
      limits: { ...DEFAULT_SCAN_LIMITS, maxEntries: 5 },
    });
    expect(scan.partial).toBe(true);
  });

  it("leaves out folders the skip rule names, and everything when it names the root", async () => {
    write("keep/a.txt");
    write("system/b.txt");
    const skipFolder = (absolute: string) => absolute === path.join(root, "system");
    expect((await scanWorkspaceFiles(root, { skipFolder })).files).toEqual(["keep/a.txt"]);
    expect((await scanWorkspaceFiles(root, { skipFolder: () => true })).files).toEqual([]);
  });

  it("skips operating-system folders and the home Library by default", () => {
    expect(isSkippedFolderPath("/System/Library")).toBe(true);
    expect(isSkippedFolderPath("/usr")).toBe(true);
    expect(isSkippedFolderPath(path.join(os.homedir(), "Library"))).toBe(true);
    expect(isSkippedFolderPath(path.join(os.homedir(), "Documents"))).toBe(false);
    expect(isSkippedFolderPath(root)).toBe(false);
  });

  it("returns nothing for a folder that does not exist", async () => {
    const scan = await scanWorkspaceFiles(path.join(root, "missing"));
    expect(scan).toEqual({ files: [], partial: false });
  });
});

describe("matching", () => {
  it("needs every word somewhere in the path", () => {
    expect(workspaceFileMatchScore("docs/plan.md", "docs plan")).toBeGreaterThan(0);
    expect(workspaceFileMatchScore("docs/plan.md", "plan budget")).toBe(0);
    expect(workspaceFileMatchScore("docs/plan.md", "   ")).toBe(0);
  });

  it("ranks an exact name, then a name prefix, then name words, then the path", () => {
    expect(workspaceFileMatchScore("a/plan.md", "plan.md")).toBe(5);
    expect(workspaceFileMatchScore("a/plan.md", "PLAN")).toBe(5);
    expect(workspaceFileMatchScore("a/planning.md", "plan")).toBe(4);
    expect(workspaceFileMatchScore("a/q4-plan.md", "q4 plan")).toBe(3);
    expect(workspaceFileMatchScore("a/myplan.md", "plan")).toBe(2);
    expect(workspaceFileMatchScore("plans/readme.md", "plan")).toBe(1);
  });

  it("breaks ties by the shorter path, then alphabetically, and caps the count", () => {
    const files = ["z/deep/plan-b.md", "plan-a.md", "x/plan-c.md", "notes.txt", "y/plan-c.md"];
    expect(matchWorkspaceFiles(files, "plan", 10)).toEqual([
      "plan-a.md",
      "x/plan-c.md",
      "y/plan-c.md",
      "z/deep/plan-b.md",
    ]);
    expect(matchWorkspaceFiles(files, "plan", 2)).toEqual(["plan-a.md", "x/plan-c.md"]);
  });

  it("admits late exact matches and breaks ties after repeatedly trimming the candidate list", () => {
    const files = Array.from({ length: 200 }, (_, i) => `plan/${200 - i}.md`);
    files.push("plan-a.md", "plan.bak.md", "z/plan.md", "b/PLAN.md", "a/plan.md", "plan");
    expect(matchWorkspaceFiles(files, " PlAn ", 3)).toEqual(["plan", "a/plan.md", "b/PLAN.md"]);
    expect(workspaceFileMatchScore("a.b/plan.bak.md", "plan")).toBe(4);
    expect(workspaceFileMatchScore("a.b/plan.bak.md", "PLAN.bak")).toBe(5);
    expect(workspaceFileMatchScore("a/plan.bak.md", "plan\t bak")).toBe(3);
  });
});

describe("WorkspaceFileIndex", () => {
  it("refreshes case-insensitive matches when the file list expires", async () => {
    let now = 0;
    const index = new WorkspaceFileIndex(
      async () => ({ files: [now ? "NEW.ts" : "OLD.ts"], partial: false }),
      () => now,
    );
    expect((await index.search(root, "old", 5)).hits[0].name).toBe("OLD.ts");
    now += WORKSPACE_INDEX_TTL_MS;
    expect((await index.search(root, "old", 5)).hits).toEqual([]);
    expect((await index.search(root, "new", 5)).hits[0].name).toBe("NEW.ts");
  });

  it("returns absolute paths under the root with the name and relative path", async () => {
    write("docs/plan.md");
    const index = new WorkspaceFileIndex();
    const result = await index.search(root, "plan", 10);
    expect(result).toEqual({
      root: path.resolve(root),
      partial: false,
      hits: [
        {
          path: path.join(path.resolve(root), "docs", "plan.md"),
          relativePath: "docs/plan.md",
          name: "plan.md",
        },
      ],
    });
  });

  it("walks once, shares a walk in progress, and walks again after it goes stale", async () => {
    let clock = 0;
    const scan = vi.fn(async () => ({ files: ["a.txt"], partial: false }));
    const index = new WorkspaceFileIndex(scan, () => clock);
    await Promise.all([index.search(root, "a", 5), index.search(root, "a", 5)]);
    await index.search(root, "txt", 5);
    expect(scan).toHaveBeenCalledTimes(1);
    clock = WORKSPACE_INDEX_TTL_MS + 1;
    await index.search(root, "a", 5);
    expect(scan).toHaveBeenCalledTimes(2);
  });

  it("walks one workspace at a time", async () => {
    let running = 0;
    let most = 0;
    const scan = vi.fn(async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return { files: ["a.txt"], partial: false };
    });
    const index = new WorkspaceFileIndex(scan, () => 0);
    await Promise.all(["/w1", "/w2", "/w3"].map((root) => index.search(root, "a", 5)));
    expect(scan).toHaveBeenCalledTimes(3);
    expect(most).toBe(1);
  });

  it("does not keep a failed walk", async () => {
    const scan = vi
      .fn()
      .mockRejectedValueOnce(new Error("busy"))
      .mockResolvedValueOnce({ files: ["a.txt"], partial: false });
    const index = new WorkspaceFileIndex(scan, () => 0);
    await expect(index.search(root, "a", 5)).rejects.toThrow("busy");
    await expect(index.search(root, "a", 5)).resolves.toMatchObject({
      hits: [{ relativePath: "a.txt" }],
    });
  });

  it("caps hits at the shared maximum", async () => {
    const files = Array.from({ length: 80 }, (_, index) => `file-${index}.txt`);
    const index = new WorkspaceFileIndex(
      async () => ({ files, partial: true }),
      () => 0,
    );
    const result = await index.search(root, "file", 500);
    expect(result.hits).toHaveLength(50);
    expect(result.partial).toBe(true);
  });

  it("keeps only a few workspaces at once", async () => {
    const scan = vi.fn(async () => ({ files: [], partial: false }));
    const index = new WorkspaceFileIndex(scan, () => 0);
    for (const name of ["w1", "w2", "w3", "w4", "w5"]) await index.search(`/${name}`, "a", 5);
    await index.search("/w5", "a", 5);
    expect(scan).toHaveBeenCalledTimes(5);
    await index.search("/w1", "a", 5);
    expect(scan).toHaveBeenCalledTimes(6);
  });
});
