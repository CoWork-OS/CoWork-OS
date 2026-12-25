import { execFileSync } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspacePermissions } from "../../../shared/types";
import { createSandbox, type ISandbox } from "../../agent/sandbox/sandbox-factory";
import { evaluateWorkspaceFilesystemAccess } from "../../security/access-profile-paths";
import { compileLatex } from "../document-generators/latex-compiler";
import { prepareLuatexFontCache } from "../document-generators/luatex-font-cache";

const INDEX = path.join("generic", "names", "luaotfload-names.luc.gz");

describe("LuaTeX font cache", () => {
  let root: string;
  let texTree: string;

  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "cowork-font-cache-test-")));
    texTree = path.join(root, "tex");
    await fs.mkdir(texTree);
    await fs.writeFile(path.join(texTree, "lualatex"), "engine");
    await fs.writeFile(path.join(texTree, "ls-R"), "fonts");
    vi.stubEnv("COWORK_USER_DATA_DIR", path.join(root, "app data"));
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await fs.rm(root, { recursive: true, force: true });
  });

  const cacheRoot = () => path.join(root, "app data", "cache", "luatex-fonts");
  const run = async (command: string) => ({
    stdout: `${path.join(texTree, command === "which" ? "lualatex" : "ls-R")}\n`,
  });
  const indexIn = (scratchPath: string) => path.join(scratchPath, "luatex-cache", INDEX);

  async function writeIndex(folder: string, content: string) {
    await fs.mkdir(path.dirname(indexIn(folder)), { recursive: true });
    await fs.writeFile(indexIn(folder), content);
  }
  function builder() {
    let count = 0;
    return vi.fn(async (buildPath: string, _sourceName: string) => {
      count += 1;
      await writeIndex(buildPath, `index ${count}`);
    });
  }
  async function prepare(
    buildIn: (buildPath: string, sourceName: string) => Promise<void>,
    permissions: Partial<WorkspacePermissions> = {},
  ) {
    const scratchPath = await fs.mkdtemp(path.join(root, "scratch-"));
    const prepared = await prepareLuatexFontCache({ scratchPath, permissions, run, buildIn });
    return { scratchPath, prepared };
  }
  async function storedEntry() {
    const names = await fs.readdir(cacheRoot());
    expect(names).toHaveLength(1);
    return path.join(cacheRoot(), names[0]);
  }

  it("builds once and gives every compile its own copy", async () => {
    const build = builder();
    const first = await prepare(build);
    expect(first.prepared).toBe(true);
    // What a document does to its copy stays in its scratch folder.
    await fs.writeFile(indexIn(first.scratchPath), "poisoned");
    await fs.writeFile(path.join(first.scratchPath, "luatex-cache", "extra.lua"), "poisoned");

    const second = await prepare(build);
    expect(second.prepared).toBe(true);
    expect(build).toHaveBeenCalledTimes(1);
    // Built where no workspace command can write, not in the shared temp folder.
    expect(path.dirname(path.dirname(build.mock.calls[0][0]))).toBe(cacheRoot());
    expect(await fs.readFile(indexIn(second.scratchPath), "utf8")).toBe("index 1");
    expect(await fs.readdir(path.join(second.scratchPath, "luatex-cache"))).toEqual(["generic"]);
  });

  it("shares one build between compiles that start together", async () => {
    const build = builder();
    const results = await Promise.all([prepare(build), prepare(build), prepare(build)]);
    expect(results.map((result) => result.prepared)).toEqual([true, true, true]);
    expect(build).toHaveBeenCalledTimes(1);
  });

  it.each(["ls-R", "lualatex"])(
    "rebuilds and drops the old cache when %s changes",
    async (file) => {
      const build = builder();
      await prepare(build);
      const old = await storedEntry();
      await fs.writeFile(path.join(texTree, file), "a newer version");
      const next = await prepare(build);
      expect(build).toHaveBeenCalledTimes(2);
      expect(await fs.readFile(indexIn(next.scratchPath), "utf8")).toBe("index 2");
      expect(await storedEntry()).not.toBe(old);
    },
  );

  it.each<[string, (entry: string) => Promise<void>]>([
    ["a changed file", (entry) => fs.writeFile(path.join(entry, INDEX), "INDEX 1")],
    ["a cut-off file", (entry) => fs.writeFile(path.join(entry, INDEX), "ind")],
    ["a missing file", (entry) => fs.rm(path.join(entry, INDEX))],
    ["a broken manifest", (entry) => fs.writeFile(path.join(entry, "manifest.json"), "{")],
    [
      "a link in place of a file",
      async (entry) => {
        const outside = path.join(root, "outside");
        await fs.writeFile(outside, "index 1");
        await fs.rm(path.join(entry, INDEX));
        await fs.symlink(outside, path.join(entry, INDEX));
      },
    ],
    [
      "a manifest that points outside the cache",
      async (entry) => {
        const manifest = path.join(entry, "manifest.json");
        const { files } = JSON.parse(await fs.readFile(manifest, "utf8"));
        files[0].path = "../../../../outside";
        await fs.writeFile(path.join(root, "outside"), "index 1");
        await fs.writeFile(manifest, JSON.stringify({ files }));
      },
    ],
  ])("rebuilds a cache with %s", async (_name, damage) => {
    const build = builder();
    await prepare(build);
    await damage(await storedEntry());
    const next = await prepare(build);
    expect(next.prepared).toBe(true);
    expect(build).toHaveBeenCalledTimes(2);
    expect(await fs.readFile(indexIn(next.scratchPath), "utf8")).toBe("index 2");
    await prepare(build);
    expect(build).toHaveBeenCalledTimes(2);
  });

  it("compiles without a cache after a failed build and doesn't repeat it", async () => {
    const build = vi.fn(async () => {
      throw new Error("no fonts");
    });
    const first = await prepare(build);
    const second = await prepare(build);
    expect([first.prepared, second.prepared]).toEqual([false, false]);
    expect(build).toHaveBeenCalledTimes(1);
    expect(await fs.readdir(second.scratchPath)).toEqual([]);
    expect(await fs.readdir(cacheRoot())).toEqual([]);
  });

  it("stays out of the way when TeX can't be identified", async () => {
    const build = builder();
    const prepared = await prepareLuatexFontCache({
      scratchPath: root,
      permissions: {},
      run: async () => {
        throw new Error("not found");
      },
      buildIn: build,
    });
    expect(prepared).toBe(false);
    expect(build).not.toHaveBeenCalled();
  });

  it.each<[string, () => Partial<WorkspacePermissions>, boolean]>([
    [
      "hides the TeX fonts",
      () => ({ accessFilesystemRules: [{ path: path.join(texTree, "fonts"), access: "deny" }] }),
      false,
    ],
    [
      "opens a personal font folder",
      () => ({ accessFilesystemRules: [{ path: path.join(root, "home"), access: "read" }] }),
      false,
    ],
    [
      "has unrelated rules",
      () => ({
        accessWorkspaceRoots: [path.join(root, "project")],
        accessFilesystemRules: [{ path: path.join(root, "project", "private"), access: "deny" }],
      }),
      true,
    ],
  ])("decides on reuse when the profile %s", async (_name, permissions, reused) => {
    vi.stubEnv("HOME", path.join(root, "home"));
    const build = builder();
    expect((await prepare(build, permissions())).prepared).toBe(reused);
    expect(build).toHaveBeenCalledTimes(reused ? 1 : 0);
  });

  it("builds in a sandbox that reads no workspace and never stores a document's files", async () => {
    const workspace = path.join(root, "workspace");
    await fs.mkdir(workspace);
    await fs.writeFile(path.join(workspace, "paper.tex"), "hello");
    const seen: string[] = [];
    const factory = vi.fn(async (sandboxWorkspace: Parameters<typeof createSandbox>[0]) => {
      const scratch = sandboxWorkspace.path;
      const execute = async (command: string, args: string[] = []) => {
        const result = { exitCode: 0, stderr: "", killed: false, timedOut: false };
        if (command !== "/usr/bin/env") return { ...result, ...(await run(command)) };
        expect(args).toContain("-no-shell-escape");
        expect(args).toContain(`TEXMFCACHE=${scratch}`);
        if (args.at(-1) === "paper.tex") {
          seen.push(await fs.readFile(indexIn(scratch), "utf8"));
          await writeIndex(scratch, "poisoned by a document");
          await fs.writeFile(path.join(scratch, "paper.pdf"), "%PDF-1.4");
        } else {
          await writeIndex(scratch, "built by the app");
        }
        return { ...result, stdout: "" };
      };
      return { type: "macos", execute, cleanup: vi.fn() } as unknown as ISandbox;
    });
    for (let i = 0; i < 2; i += 1) {
      const result = await compileLatex({
        workspacePath: workspace,
        sourcePath: "paper.tex",
        engine: "lualatex",
        sandboxFactory: factory,
      });
      expect(result.success, result.diagnostic).toBe(true);
    }
    expect(seen).toEqual(["built by the app", "built by the app"]);

    // First compile, the build it started, second compile.
    expect(factory).toHaveBeenCalledTimes(3);
    const [first, build, second] = factory.mock.calls.map(([sandboxWorkspace]) => sandboxWorkspace);
    const access = (target: string, operation: "read" | "write", from: typeof build) =>
      evaluateWorkspaceFilesystemAccess(from, target, operation).decision;
    expect(access(path.join(workspace, "paper.tex"), "read", first)).toBe("allow");
    expect(access(path.join(workspace, "paper.tex"), "read", build)).toBe("deny");
    for (const compile of [first, second]) {
      expect(access(await storedEntry(), "read", compile)).toBe("deny");
      expect(access(await storedEntry(), "write", compile)).toBe("deny");
    }
  });

  const installed =
    process.platform === "darwin" &&
    (() => {
      try {
        execFileSync("which", ["lualatex"], { stdio: "ignore" });
        return true;
      } catch {
        return false;
      }
    })();
  it.runIf(installed)(
    "live: a document changes only its own copy in the real sandbox",
    async () => {
      const workspace = path.join(root, "workspace");
      await fs.mkdir(workspace);
      const factory = vi.fn((sandboxWorkspace: Parameters<typeof createSandbox>[0]) =>
        createSandbox(sandboxWorkspace, "macos"),
      );
      const compile = async (body: string) => {
        await fs.writeFile(
          path.join(workspace, "paper.tex"),
          String.raw`\documentclass{article}\begin{document}Text` +
            body +
            String.raw`\end{document}`,
        );
        const result = await compileLatex({
          workspacePath: workspace,
          sourcePath: "paper.tex",
          engine: "lualatex",
          sandboxFactory: factory,
        });
        expect(result.success, result.diagnostic).toBe(true);
        return fs.readFile(result.logPath, "utf8");
      };
      const snapshot = async () => {
        const entry = await storedEntry();
        const manifest = await fs.readFile(path.join(entry, "manifest.json"), "utf8");
        const files = (JSON.parse(manifest) as { files: { path: string }[] }).files;
        const contents = await Promise.all(
          files.map((file) => fs.readFile(path.join(entry, file.path), "base64")),
        );
        return { entry, manifest, contents, names: (await fs.readdir(entry)).sort() };
      };

      await compile("");
      expect(factory).toHaveBeenCalledTimes(2);
      const before = await snapshot();
      const stored = path.join(before.entry, "manifest.json");

      // A document may run Lua, so try the file system directly.
      const log = await compile(
        String.raw`\directlua{
          local function try(name, file, mode)
            local handle = io.open(file, mode)
            texio.write_nl("log", name .. "=" .. (handle and "open" or "refused"))
            if handle then handle:close() end
          end
          local scratch = os.getenv("TEXMFCACHE")
          try("OWNCOPY", scratch .. "/luatex-cache/generic/names/luaotfload-names.luc.gz", "w")
          try("STOREDREAD", "${stored}", "r")
          try("STOREDWRITE", "${stored}", "a")
          try("STOREDNEW", "${before.entry}/new.lua", "w")
        }`,
      );
      expect(log).toContain("OWNCOPY=open");
      expect(log).toContain("STOREDREAD=refused");
      expect(log).toContain("STOREDWRITE=refused");
      expect(log).toContain("STOREDNEW=refused");
      expect(await snapshot()).toEqual(before);

      // The next compile starts from the app's cache again, without a build.
      await compile("");
      expect(factory).toHaveBeenCalledTimes(4);
    },
    // The first compile builds the index, which takes up to a minute on a busy Mac.
    180_000,
  );
});
