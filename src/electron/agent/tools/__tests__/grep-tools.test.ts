import "./file-discovery-test-worker";
/**
 * Tests for GrepTools - regex content search
 */

import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { execFile } from "child_process";

// Pass-through spy so the .gitignore tests can see which repository git is pointed at.
vi.mock("child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("child_process")>();
  return { ...actual, execFile: vi.fn(actual.execFile) };
});

// Mock electron
vi.mock("electron", () => ({
  app: {
    getPath: vi.fn().mockReturnValue("/mock/user/data"),
  },
}));

// Import after mocking
import { GrepDiscovery } from "../grep-discovery";
import { GrepTools } from "../grep-tools";
import { BoundedRegex, RegexDeadlineError } from "../bounded-regex";
import { Workspace } from "../../../../shared/types";

// Mock daemon
const mockDaemon = {
  logEvent: vi.fn(),
  registerArtifact: vi.fn(),
};

// Mock workspace
const mockWorkspace: Workspace = {
  id: "test-workspace",
  name: "Test Workspace",
  path: "/test/workspace",
  permissions: {
    fileRead: true,
    fileWrite: true,
    shell: false,
  },
  createdAt: new Date().toISOString(),
  lastAccessed: new Date().toISOString(),
};

describe("GrepTools", () => {
  it.each(["content", "files_only", "count"] as const)(
    "terminates catastrophic regex in %s mode while the parent remains responsive",
    async (outputMode) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-grep-deadline-"));
      try {
        fs.writeFileSync(path.join(dir, "sample.txt"), "a".repeat(80) + "!");
        const tool = new GrepTools(
          { ...mockWorkspace, path: dir },
          mockDaemon as Any,
          "test-task-id",
        );
        let ticks = 0;
        const timer = setInterval(() => ticks++, 20);
        try {
          const result = await tool.grep({ pattern: "(a+)+$", outputMode });
          expect(result.success).toBe(false);
          expect(result.error).toContain("deadline");
          expect(ticks).toBeGreaterThan(3);
        } finally {
          clearInterval(timer);
        }
        fs.writeFileSync(path.join(dir, "sample.txt"), "one\nAlpha alpha\nthree");
        const control = await tool.grep({
          pattern: "alpha",
          ignoreCase: true,
          outputMode,
          contextLines: 1,
        });
        expect(control.success).toBe(true);
        expect(control.totalMatches).toBe(outputMode === "count" ? 2 : 1);
        if (outputMode === "content")
          expect(control.matches[0]).toMatchObject({
            line: 2,
            context: { before: ["one"], after: ["three"] },
          });
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  );
  it("bounds combinatorial glob expansion", async () => {
    expect(() => (new GrepDiscovery(mockWorkspace) as Any).globToRegex("{a,b}".repeat(20))).toThrow(
      "expansion limit",
    );
  });
  let grepTools: GrepTools;

  beforeEach(() => {
    vi.clearAllMocks();
    grepTools = new GrepTools(mockWorkspace, mockDaemon as Any, "test-task-id");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("getToolDefinitions", () => {
    it("should return grep tool definition", () => {
      const tools = GrepTools.getToolDefinitions();

      expect(tools).toHaveLength(1);
      expect(tools[0].name).toBe("grep");
      expect(tools[0].description).toContain("regex");
      expect(tools[0].input_schema.required).toContain("pattern");
    });

    it("should have correct input schema properties", () => {
      const tools = GrepTools.getToolDefinitions();
      const schema = tools[0].input_schema;

      expect(schema.properties).toHaveProperty("pattern");
      expect(schema.properties).toHaveProperty("path");
      expect(schema.properties).toHaveProperty("glob");
      expect(schema.properties).toHaveProperty("ignoreCase");
      expect(schema.properties).toHaveProperty("contextLines");
      expect(schema.properties).toHaveProperty("maxResults");
      expect(schema.properties).toHaveProperty("outputMode");
    });
  });

  describe("regex validation", () => {
    it("should reject invalid regex patterns", async () => {
      const result = await grepTools.grep({
        pattern: "[invalid(regex",
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain("Invalid regex");
    });

    it("should accept valid regex patterns", async () => {
      await grepTools.grep({ pattern: "async\\s+function" });

      expect(mockDaemon.logEvent).toHaveBeenCalledWith("test-task-id", "log", {
        message: expect.stringContaining("async\\s+function"),
      });
    });
  });

  describe("path validation", () => {
    it("should reject paths outside workspace", async () => {
      const result = await grepTools.grep({
        pattern: "test",
        path: "../../../etc",
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain("within workspace");
    });

    it("should return error for non-existent paths", async () => {
      const result = await grepTools.grep({
        pattern: "test",
        path: "nonexistent-path-that-does-not-exist",
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain("does not exist");
    });

    it("should skip a directory denied by the active access profile", async () => {
      const workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-grep-profile-"));
      const deniedPath = path.join(workspacePath, "private");
      fs.mkdirSync(deniedPath);
      fs.writeFileSync(path.join(workspacePath, "public.txt"), "needle\n");
      fs.writeFileSync(path.join(deniedPath, "secret.txt"), "needle\n");

      try {
        const tools = new GrepTools(
          {
            ...mockWorkspace,
            path: workspacePath,
            permissions: {
              read: true,
              write: true,
              delete: true,
              network: false,
              shell: false,
              accessFilesystemRules: [{ path: deniedPath, access: "deny" }],
            },
          } as Workspace,
          mockDaemon as Any,
          "test-task-id",
        );
        const result = await tools.grep({ pattern: "needle" });

        expect(result.success).toBe(true);
        expect(result.matches.map((match) => match.file)).toEqual(["public.txt"]);
      } finally {
        fs.rmSync(workspacePath, { recursive: true, force: true });
      }
    });
  });

  describe("parameter handling", () => {
    it("should accept ignoreCase parameter", async () => {
      await grepTools.grep({
        pattern: "test",
        ignoreCase: true,
      });

      expect(mockDaemon.logEvent).toHaveBeenCalled();
    });

    it("should accept contextLines parameter", async () => {
      await grepTools.grep({
        pattern: "test",
        contextLines: 3,
      });

      expect(mockDaemon.logEvent).toHaveBeenCalled();
    });

    it("should accept outputMode parameter", async () => {
      await grepTools.grep({
        pattern: "test",
        outputMode: "files_only",
      });

      expect(mockDaemon.logEvent).toHaveBeenCalled();
    });

    it("should accept glob filter parameter", async () => {
      await grepTools.grep({
        pattern: "test",
        glob: "*.ts",
      });

      expect(mockDaemon.logEvent).toHaveBeenCalledWith("test-task-id", "log", {
        message: expect.stringContaining("*.ts"),
      });
    });
  });

  describe("glob pattern conversion", () => {
    it("should handle double-star and extensions", () => {
      const regex = (new GrepDiscovery(mockWorkspace) as Any).globToRegex("**/*.md");

      expect(regex.test("README.md")).toBe(true);
      expect(regex.test("docs/guide.md")).toBe(true);
      expect(regex.test("docs/guide.mdx")).toBe(false);
    });

    it("should handle brace expansion", () => {
      const regex = (new GrepDiscovery(mockWorkspace) as Any).globToRegex("**/*.{md,txt}");

      expect(regex.test("docs/readme.md")).toBe(true);
      expect(regex.test("docs/readme.txt")).toBe(true);
      expect(regex.test("docs/readme.pdf")).toBe(false);
    });

    it("should handle nested directories with double-star", () => {
      const regex = (new GrepDiscovery(mockWorkspace) as Any).globToRegex("**/src/**/*.ts");

      expect(regex.test("src/index.ts")).toBe(true);
      expect(regex.test("packages/core/src/utils/helper.ts")).toBe(true);
      expect(regex.test("src/components/Button.tsx")).toBe(false);
    });

    it("should handle single-star wildcard", () => {
      const regex = (new GrepDiscovery(mockWorkspace) as Any).globToRegex("*.ts");

      expect(regex.test("index.ts")).toBe(true);
      expect(regex.test("src/index.ts")).toBe(false);
    });

    it("should handle question mark wildcard", () => {
      const regex = (new GrepDiscovery(mockWorkspace) as Any).globToRegex("file?.ts");

      expect(regex.test("file1.ts")).toBe(true);
      expect(regex.test("fileA.ts")).toBe(true);
      expect(regex.test("file12.ts")).toBe(false);
    });

    it("should escape special regex characters", () => {
      const regex = (new GrepDiscovery(mockWorkspace) as Any).globToRegex("test[1].ts");

      expect(regex.test("test[1].ts")).toBe(true);
      expect(regex.test("test1.ts")).toBe(false);
    });
  });

  describe("globPatternToRegex", () => {
    it("should convert double-star followed by slash correctly", () => {
      const result = (new GrepDiscovery(mockWorkspace) as Any).globPatternToRegex("**/foo");

      expect(result).toBe("(?:.*/)?foo");
    });

    it("should convert double-star at end correctly", () => {
      const result = (new GrepDiscovery(mockWorkspace) as Any).globPatternToRegex("src/**");

      expect(result).toBe("src/.*");
    });

    it("should convert single-star correctly", () => {
      const result = (new GrepDiscovery(mockWorkspace) as Any).globPatternToRegex("*.ts");

      expect(result).toBe("[^/]*\\.ts");
    });

    it("should handle double-star alone", () => {
      const result = (new GrepDiscovery(mockWorkspace) as Any).globPatternToRegex("**");

      expect(result).toBe(".*");
    });

    it("should handle empty pattern", () => {
      const result = (new GrepDiscovery(mockWorkspace) as Any).globPatternToRegex("");

      expect(result).toBe("");
    });

    it("should handle pattern with multiple double-stars", () => {
      const regex = (new GrepDiscovery(mockWorkspace) as Any).globToRegex("**/src/**/test/**/*.ts");

      expect(regex.test("src/test/file.ts")).toBe(true);
      expect(regex.test("pkg/src/utils/test/unit/spec.ts")).toBe(true);
    });
  });

  describe("document-heavy workspace detection", () => {
    // Note: isDocumentHeavyWorkspace reads the workspace.path directory
    // Since we can't mock fs.readdirSync in ESM, we test the logic indirectly
    // through the grep method which triggers the heuristic

    it("should return false for non-existent workspace paths", async () => {
      // The workspace path doesn't exist, so readdirSync will throw
      // and the method should return false
      const testGrepTools = new GrepTools(
        { ...mockWorkspace, path: "/non-existent-path-12345" },
        mockDaemon as Any,
        "test-task-id",
      );

      const result = await (testGrepTools as Any).isDocumentHeavyWorkspace();

      expect(result).toBe(false);
    });

    it("should check files in the workspace root directory", async () => {
      // This tests that the method runs without throwing
      // The actual test workspace likely has few or no PDF files
      const result = await (grepTools as Any).isDocumentHeavyWorkspace();

      // Since /test/workspace doesn't exist, it should return false
      expect(result).toBe(false);
    });
  });

  describe("logging", () => {
    it("should log grep search event", async () => {
      await grepTools.grep({ pattern: "test" });

      expect(mockDaemon.logEvent).toHaveBeenCalledWith("test-task-id", "log", {
        message: expect.stringContaining("Grep search"),
      });
    });

    it("should log tool result", async () => {
      await grepTools.grep({ pattern: "test" });

      expect(mockDaemon.logEvent).toHaveBeenCalledWith(
        "test-task-id",
        "tool_result",
        expect.objectContaining({
          tool: "grep",
        }),
      );
    });
  });
});

/** Lets the first `allowed` regex evaluations run, then reports an exhausted time budget. */
class BudgetLimitedGrepTools extends GrepTools {
  constructor(
    workspace: Workspace,
    private readonly allowed: number,
  ) {
    super(workspace, mockDaemon as Any, "test-task-id");
  }

  protected override createRegexEvaluator(): BoundedRegex {
    const evaluator = new BoundedRegex();
    const evaluate = evaluator.evaluate.bind(evaluator);
    let remaining = this.allowed;
    evaluator.evaluate = async (...args: Parameters<BoundedRegex["evaluate"]>) => {
      if (remaining <= 0) {
        throw new RegexDeadlineError("Regex search exceeded its total execution budget");
      }
      remaining -= 1;
      return evaluate(...args);
    };
    return evaluator;
  }
}

describe("GrepTools regex budget exhaustion", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  const workspaceWithMatches = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-grep-budget-"));
    dirs.push(dir);
    for (const name of ["a.txt", "b.txt", "c.txt"]) {
      fs.writeFileSync(path.join(dir, name), `intro\nneedle in ${name}\noutro\n`);
    }
    return { ...mockWorkspace, path: dir };
  };

  it.each(["content", "files_only", "count"] as const)(
    "returns matches found before the budget ran out in %s mode",
    async (outputMode) => {
      const tool = new BudgetLimitedGrepTools(workspaceWithMatches(), 1);

      const result = await tool.grep({ pattern: "needle", outputMode });

      expect(result.success).toBe(true);
      expect(result.matches).toHaveLength(1);
      expect(result.totalMatches).toBe(1);
      expect(result.truncated).toBe(true);
      expect(result.truncationReason).toMatch(/budget/);
      expect(result.truncationReason).toMatch(/1 of 3 files/);
    },
  );

  it("still fails, with progress, when the budget runs out before any match", async () => {
    const tool = new BudgetLimitedGrepTools(workspaceWithMatches(), 0);

    const result = await tool.grep({ pattern: "needle" });

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/budget/);
    expect(result.error).toMatch(/0 of 3 files/);
  });
});

describe("GrepTools serialized output budget", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  const search = async (lines: string[], contextLines = 0) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-grep-output-"));
    dirs.push(root);
    fs.writeFileSync(path.join(root, "sample.txt"), lines.join("\n"));
    const tool = new GrepTools({ ...mockWorkspace, path: root }, mockDaemon as Any, "task");
    const result = await tool.grep({
      pattern: "needle",
      path: "sample.txt",
      maxResults: 200,
      contextLines,
    });
    expect(result.success).toBe(true);
    expect(result.truncated).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(result.matches))).toBeLessThanOrEqual(50_000);
    return result.matches;
  };

  it("keeps a short first result and its context intact when later results are dropped", async () => {
    const matches = await search(
      [
        "before one",
        "before two",
        "before three",
        "short needle",
        "after one",
        "after two",
        "after three",
        ...Array.from({ length: 70 }, (_, index) => "needle " + index + "x".repeat(900)),
      ],
      3,
    );
    expect(matches.length).toBeGreaterThan(1);
    expect(matches[0]).toEqual({
      file: "sample.txt",
      line: 4,
      content: "short needle",
      context: {
        before: ["before one", "before two", "before three"],
        after: ["after one", "after two", "after three"],
      },
    });
  });

  it("retains a complete prefix that fits the byte limit exactly, including its comma", async () => {
    const row = (content: string, line: number) => ({ file: "sample.txt", line, content });
    const first =
      "needle" +
      "x".repeat(50_000 - Buffer.byteLength(JSON.stringify([row("needle", 1), row("needle", 2)])));
    const matches = await search([first, "needle", "needle"]);
    expect(matches).toEqual([row(first, 1), row("needle", 2)]);
  });

  it("keeps counting matches after context fills the output budget", async () => {
    const lines = Array.from({ length: 400 }, (_, i) => "needle " + i + "x".repeat(220));
    const matches = await search(lines, 300);
    expect(matches).toHaveLength(1);
    expect(matches[0].line).toBe(1);
    expect(mockDaemon.logEvent).toHaveBeenLastCalledWith("task", "tool_result", {
      tool: "grep",
      result: expect.objectContaining({ matchCount: 200, totalMatches: 200, truncated: true }),
    });
  });

  it("clips an oversized match on a Unicode boundary, counting its JSON escapes", async () => {
    const original = "needle " + '👋"\\\u0001'.repeat(12_000);
    const [match] = await search([original]);
    const marker = "\n[... truncated grep match ...]";
    expect(match.content?.endsWith(marker)).toBe(true);
    const retained = match.content!.slice(0, -marker.length);
    expect(original.startsWith(retained)).toBe(true);
    expect(Buffer.from(retained).toString("utf8")).toBe(retained);
    expect(Buffer.byteLength(JSON.stringify(match))).toBeGreaterThan(45_000);
  });

  it("keeps the matched line and nearest context when distant context alone is oversized", async () => {
    const [match] = await search(
      ["界".repeat(22_000), "near before", "needle", "near after", '"'.repeat(27_000)],
      2,
    );
    expect(match.content).toBe("needle");
    expect(match.context?.before.at(-1)).toBe("near before");
    expect(match.context?.after[0]).toBe("near after");
  });
});

describe("GrepTools document-heavy directories", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  const documentHeavyWorkspace = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-grep-documents-"));
    dirs.push(dir);
    for (let index = 0; index < 6; index += 1) {
      fs.writeFileSync(path.join(dir, `report-${index}.pdf`), "%PDF-1.4 placeholder");
    }
    fs.writeFileSync(path.join(dir, "notes.txt"), "first\nneedle in notes\n");
    fs.mkdirSync(path.join(dir, "src"));
    fs.writeFileSync(path.join(dir, "src", "app.ts"), "export const needle = 1;\n");
    return new GrepTools({ ...mockWorkspace, path: dir }, mockDaemon as Any, "test-task-id");
  };

  it("judges the requested path, not the workspace root", async () => {
    const result = await documentHeavyWorkspace().grep({ pattern: "needle", path: "src" });

    expect(result.success).toBe(true);
    expect(result.matches).toEqual([
      { file: "src/app.ts", line: 1, content: "export const needle = 1;" },
    ]);
    expect(result.warning).toBeUndefined();
  });

  it("still searches the text files of a document-heavy directory and warns about the rest", async () => {
    const result = await documentHeavyWorkspace().grep({
      pattern: "needle",
      outputMode: "files_only",
    });

    expect(result.success).toBe(true);
    expect(result.matches.map((match) => match.file).sort()).toEqual(["notes.txt", "src/app.ts"]);
    expect(result.warning).toMatch(/document-heavy/);
  });

  it("skips the search when the glob only targets PDF or DOCX files", async () => {
    const result = await documentHeavyWorkspace().grep({ pattern: "needle", glob: "*.pdf" });

    expect(result.success).toBe(true);
    expect(result.matches).toEqual([]);
    expect(result.warning).toMatch(/read_file/);
  });
});

describe("GrepTools single-file paths", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  const workspaceWithFiles = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-grep-file-path-"));
    dirs.push(dir);
    fs.mkdirSync(path.join(dir, "src"));
    fs.writeFileSync(path.join(dir, "src", "app.ts"), "const a = 1;\nconst needle = 2;\n");
    fs.writeFileSync(path.join(dir, "src", "other.ts"), "const needle = 3;\n");
    fs.writeFileSync(path.join(dir, "brief.pdf"), "%PDF-1.4 needle");
    fs.writeFileSync(path.join(dir, "big.log"), `${"x".repeat(1024 * 1024)}\nneedle\n`);
    return new GrepTools({ ...mockWorkspace, path: dir }, mockDaemon as Any, "test-task-id");
  };

  it("searches only the file named by path", async () => {
    const result = await workspaceWithFiles().grep({ pattern: "needle", path: "src/app.ts" });

    expect(result.success).toBe(true);
    expect(result.filesSearched).toBe(1);
    expect(result.matches).toEqual([{ file: "src/app.ts", line: 2, content: "const needle = 2;" }]);
  });

  it.each(["brief.pdf", "big.log"])(
    "explains why a named file %s cannot be searched",
    async (name) => {
      const result = await workspaceWithFiles().grep({ pattern: "needle", path: name });

      expect(result.success).toBe(true);
      expect(result.matches).toEqual([]);
      expect(result.warning).toMatch(/read_file/);
    },
  );
});

const gitAvailable = spawnSync("git", ["--version"]).status === 0;

describe.skipIf(!gitAvailable)("GrepTools .gitignore support", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  const gitRepository = (root: string, ignore: string) => {
    execFileSync("git", ["-c", "init.defaultBranch=main", "init", "-q", root]);
    fs.writeFileSync(path.join(root, ".gitignore"), ignore);
  };

  const tempDir = (prefix: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    dirs.push(dir);
    return dir;
  };

  const toolFor = (workspacePath: string) =>
    new GrepTools({ ...mockWorkspace, path: workspacePath }, mockDaemon as Any, "test-task-id");

  const ignoredFilesWorkspace = () => {
    const dir = tempDir("cowork-grep-gitignore-");
    gitRepository(dir, "vendor/\n*.min.js\n");
    fs.mkdirSync(path.join(dir, "src"));
    fs.mkdirSync(path.join(dir, "vendor"));
    fs.writeFileSync(path.join(dir, "src", "app.ts"), "const needle = 1;\n");
    fs.writeFileSync(path.join(dir, "src", "app.min.js"), "var needle=1;\n");
    fs.writeFileSync(path.join(dir, "vendor", "lib.js"), "var needle = 2; var vendorOnly = 3;\n");
    return dir;
  };

  const workspaceWithIgnoredFiles = () => toolFor(ignoredFilesWorkspace());

  const gitCalls = () => vi.mocked(execFile).mock.calls.filter(([file]) => file === "git");

  // A repository outside the workspace whose excludes would hide every .ts file.
  const outsideRepositoryIgnoringTs = (options: { bare?: boolean } = {}) => {
    const repo = path.join(tempDir("cowork-grep-outside-repo-"), "repo.git");
    const init = ["-c", "init.defaultBranch=main", "init", "-q"];
    execFileSync("git", [...init, ...(options.bare ? ["--bare"] : []), repo]);
    const gitDir = options.bare ? repo : path.join(repo, ".git");
    fs.mkdirSync(path.join(gitDir, "info"), { recursive: true });
    fs.appendFileSync(path.join(gitDir, "info", "exclude"), "*.ts\n");
    return gitDir;
  };

  // A repository outside the workspace with a commit and a linked worktree checked out at
  // `worktreePath`, as the isolated-worktree task mode creates them.
  const outsideRepositoryWithWorktree = (worktreePath: string) => {
    const repo = tempDir("cowork-grep-main-repo-");
    gitRepository(repo, "ignored.txt\n");
    const identity = ["-c", "user.email=t@example.com", "-c", "user.name=t"];
    const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...identity, ...args]);
    git("add", ".gitignore");
    git("commit", "-q", "-m", "init");
    git("worktree", "add", "-q", "-b", `wt-${path.basename(worktreePath)}`, worktreePath);
    return path.join(repo, ".git", "worktrees", path.basename(worktreePath));
  };

  beforeEach(() => {
    vi.mocked(execFile).mockClear();
  });

  const matchedFiles = (result: { matches: Array<{ file: string }> }) =>
    result.matches.map((match) => match.file.split(path.sep).join("/")).sort();

  it("skips gitignored files and directories", async () => {
    const result = await workspaceWithIgnoredFiles().grep({
      pattern: "needle",
      outputMode: "files_only",
    });

    expect(result.success).toBe(true);
    expect(matchedFiles(result)).toEqual(["src/app.ts"]);
  });

  it("searches an ignored directory that is requested explicitly", async () => {
    const result = await workspaceWithIgnoredFiles().grep({
      pattern: "needle",
      path: "vendor",
      outputMode: "files_only",
    });

    expect(matchedFiles(result)).toEqual(["vendor/lib.js"]);
  });

  it("says ignored entries were skipped when nothing matches", async () => {
    const result = await workspaceWithIgnoredFiles().grep({ pattern: "vendorOnly" });

    expect(result.success).toBe(true);
    expect(result.matches).toEqual([]);
    expect(result.warning).toMatch(/\.gitignore/);
  });

  it("ignores the rules of a repository that contains the workspace", async () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-grep-parent-repo-"));
    dirs.push(parent);
    gitRepository(parent, "*.ts\n");
    const workspacePath = path.join(parent, "workspace");
    fs.mkdirSync(workspacePath);
    fs.writeFileSync(path.join(workspacePath, "app.ts"), "const needle = 1;\n");
    const tool = new GrepTools({ ...mockWorkspace, path: workspacePath }, mockDaemon as Any, "t");

    const result = await tool.grep({ pattern: "needle", outputMode: "files_only" });

    expect(matchedFiles(result)).toEqual(["app.ts"]);
  });

  it("points git at the workspace repository explicitly", async () => {
    const dir = ignoredFilesWorkspace();
    const root = fs.realpathSync(dir);

    const result = await toolFor(dir).grep({
      pattern: "needle",
      path: "src",
      outputMode: "files_only",
    });

    expect(matchedFiles(result)).toEqual(["src/app.ts"]);
    await (new GrepDiscovery({ ...mockWorkspace, path: dir }) as Any).listGitIgnoredPaths(
      path.join(dir, "src"),
    );
    expect(gitCalls()).toHaveLength(1);
    const [, args, options] = gitCalls()[0] as unknown as [string, string[], { cwd: string }];
    expect(args.slice(0, 2)).toEqual([
      `--git-dir=${path.join(root, ".git")}`,
      `--work-tree=${root}`,
    ]);
    expect(options.cwd).toBe(path.join(root, "src"));
  });

  it("keeps core.worktree from moving git outside the workspace", async () => {
    const outside = tempDir("cowork-grep-outside-worktree-");
    const dir = ignoredFilesWorkspace();
    execFileSync("git", ["-C", dir, "config", "core.worktree", outside]);

    const result = await toolFor(dir).grep({ pattern: "needle", outputMode: "files_only" });

    // The workspace's own .gitignore still applies; nothing is resolved against `outside`.
    expect(matchedFiles(result)).toEqual(["src/app.ts"]);
  });

  it.each([
    [
      "a .git file names a git directory outside the workspace",
      (dir: string) => {
        fs.writeFileSync(path.join(dir, ".git"), `gitdir: ${outsideRepositoryIgnoringTs()}\n`);
      },
    ],
    [
      "a .git file names an outside git directory relatively",
      (dir: string) => {
        const target = path.relative(dir, outsideRepositoryIgnoringTs());
        fs.writeFileSync(path.join(dir, ".git"), `gitdir: ${target}\n`);
      },
    ],
    [
      ".git is a symlink to a git directory outside the workspace",
      (dir: string) => fs.symlinkSync(outsideRepositoryIgnoringTs(), path.join(dir, ".git")),
    ],
    [
      "a .git file names another worktree's git directory",
      (dir: string) => {
        const otherWorktree = path.join(tempDir("cowork-grep-other-worktree-"), "other");
        const gitDir = outsideRepositoryWithWorktree(otherWorktree);
        fs.appendFileSync(path.join(gitDir, "..", "..", "info", "exclude"), "*.ts\n");
        fs.writeFileSync(path.join(dir, ".git"), `gitdir: ${gitDir}\n`);
      },
    ],
    [
      "the .git directory's commondir points outside the workspace",
      (dir: string) => {
        gitRepository(dir, "");
        const common = outsideRepositoryIgnoringTs({ bare: true });
        fs.writeFileSync(path.join(dir, ".git", "commondir"), `${common}\n`);
      },
    ],
  ])("does not run git when %s", async (_name, plant) => {
    const dir = tempDir("cowork-grep-planted-git-");
    fs.writeFileSync(path.join(dir, "app.ts"), "const needle = 1;\n");
    plant(dir);

    const result = await toolFor(dir).grep({ pattern: "needle", outputMode: "files_only" });

    expect(result.success).toBe(true);
    expect(matchedFiles(result)).toEqual(["app.ts"]);
    await (new GrepDiscovery({ ...mockWorkspace, path: dir }) as Any).listGitIgnoredPaths(dir);
    expect(gitCalls()).toEqual([]);
  });

  it("uses a linked worktree whose repository is outside the workspace", async () => {
    const worktree = path.join(tempDir("cowork-grep-worktree-parent-"), "task-worktree");
    const gitDir = outsideRepositoryWithWorktree(worktree);
    fs.writeFileSync(path.join(worktree, "kept.txt"), "needle\n");
    fs.writeFileSync(path.join(worktree, "ignored.txt"), "needle\n");

    const result = await toolFor(worktree).grep({ pattern: "needle", outputMode: "files_only" });

    expect(matchedFiles(result)).toEqual(["kept.txt"]);
    await (new GrepDiscovery({ ...mockWorkspace, path: worktree }) as Any).listGitIgnoredPaths(
      worktree,
    );
    expect(gitCalls()).toHaveLength(1);
    expect(gitCalls()[0][1]).toEqual(
      expect.arrayContaining([
        `--git-dir=${fs.realpathSync(gitDir)}`,
        `--work-tree=${fs.realpathSync(worktree)}`,
      ]),
    );
  });

  it("uses a .git file whose git directory is inside the workspace", async () => {
    const dir = tempDir("cowork-grep-gitfile-inside-");
    const sub = path.join(dir, "sub");
    const gitDir = path.join(dir, "modules", "sub.git");
    fs.mkdirSync(path.dirname(gitDir));
    execFileSync("git", [
      "-c",
      "init.defaultBranch=main",
      "init",
      "-q",
      `--separate-git-dir=${gitDir}`,
      sub,
    ]);
    // Submodules record their git directory relative to the .git file.
    fs.writeFileSync(path.join(sub, ".git"), "gitdir: ../modules/sub.git\n");
    fs.writeFileSync(path.join(sub, ".gitignore"), "ignored.txt\n");
    fs.writeFileSync(path.join(sub, "kept.txt"), "needle\n");
    fs.writeFileSync(path.join(sub, "ignored.txt"), "needle\n");
    const root = fs.realpathSync(dir);

    const result = await toolFor(dir).grep({
      pattern: "needle",
      path: "sub",
      outputMode: "files_only",
    });

    expect(matchedFiles(result)).toEqual(["sub/kept.txt"]);
    await (new GrepDiscovery({ ...mockWorkspace, path: dir }) as Any).listGitIgnoredPaths(sub);
    expect(gitCalls()).toHaveLength(1);
    expect(gitCalls()[0][1]).toEqual(
      expect.arrayContaining([
        `--git-dir=${path.join(root, "modules", "sub.git")}`,
        `--work-tree=${path.join(root, "sub")}`,
      ]),
    );
  });
});
