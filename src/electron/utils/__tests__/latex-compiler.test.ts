import { cpSync, existsSync } from "node:fs";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync, type ChildProcess } from "node:child_process";
import { evaluateWorkspaceFilesystemAccess } from "../../security/access-profile-paths";
import { createSandbox } from "../../agent/sandbox/sandbox-factory";
import type { CompileLatexParams, LatexEngine } from "../document-generators/latex-compiler";
import type { ISandbox } from "../../agent/sandbox/sandbox-factory";
import { compileLatex, findLatexEngine } from "../document-generators/latex-compiler";
import type { AdminPolicies } from "../../admin/policies";
import type { WorkspacePermissions } from "../../../shared/types";

const { policies, permissiveRuntime } = vi.hoisted(() => {
  const permissiveRuntime = {
    requireSandboxForShell: false,
    allowUnsandboxedShell: true,
    network: {
      allowShellNetwork: true,
      defaultAction: "allow",
      allowedDomains: [],
      blockedDomains: [],
    },
  };
  return {
    permissiveRuntime,
    policies: { runtime: permissiveRuntime } as unknown as AdminPolicies,
  };
});
vi.mock("../../admin/policies", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadPolicies: () => policies,
}));

describe("latex compiler", () => {
  const workspaces: string[] = [];
  beforeEach(async () => {
    // LuaLaTeX compiles keep their font cache in the app's data folder.
    vi.stubEnv("COWORK_USER_DATA_DIR", await makeWorkspace());
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await Promise.all(workspaces.splice(0).map((p) => fs.rm(p, { recursive: true, force: true })));
  });
  function sandboxFor(execute: ISandbox["execute"], type: ISandbox["type"] = "macos") {
    const sandbox: ISandbox = {
      type,
      execute,
      initialize: vi.fn(),
      executeCode: vi.fn(),
      cleanup: vi.fn(),
    };
    return vi.fn(
      async (
        _workspace: Parameters<
          NonNullable<Parameters<typeof compileLatex>[0]["sandboxFactory"]>
        >[0],
      ) => sandbox,
    );
  }
  function ok(stdout = "") {
    return { exitCode: 0, stdout, stderr: "", killed: false, timedOut: false };
  }

  async function makeWorkspace(): Promise<string> {
    const workspace = path.join(os.tmpdir(), `cowork-latex-${randomUUID()}`);
    await fs.mkdir(workspace, { recursive: true });
    workspaces.push(workspace);
    return fs.realpath(workspace);
  }

  it("selects the first installed engine in priority order", async () => {
    const execFileImpl = vi.fn(async (file: string, args: string[]) => {
      if (file !== "which") throw new Error("unexpected command");
      if (args[0] === "latexmk") return { stdout: "/usr/bin/latexmk\n", stderr: "" };
      throw new Error("not found");
    });

    await expect(findLatexEngine("auto", execFileImpl)).resolves.toBe("latexmk");
    expect(execFileImpl).toHaveBeenNthCalledWith(
      1,
      "which",
      ["tectonic"],
      expect.objectContaining({ timeout: 5000 }),
    );
    expect(execFileImpl).toHaveBeenNthCalledWith(
      2,
      "which",
      ["latexmk"],
      expect.objectContaining({ timeout: 5000 }),
    );
  });

  it("returns a clear failure when no engine is installed", async () => {
    const workspace = await makeWorkspace();
    await fs.writeFile(
      path.join(workspace, "paper.tex"),
      "\\documentclass{article}\\begin{document}Hi\\end{document}",
    );
    const execFileImpl = vi.fn(async () => {
      throw new Error("not found");
    });

    const result = await compileLatex({
      workspacePath: workspace,
      sourcePath: "paper.tex",
      sandboxFactory: sandboxFor(execFileImpl as ISandbox["execute"]),
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain("No LaTeX engine");
    await expect(fs.access(path.join(workspace, "paper.pdf"))).rejects.toThrow();
  });

  it("runs a selected engine with bounded args and returns the generated PDF", async () => {
    const workspace = await makeWorkspace();
    const sourcePath = path.join(workspace, "paper.tex");
    await fs.writeFile(sourcePath, "\\documentclass{article}\\begin{document}Hi\\end{document}");
    const execFileImpl = vi.fn(async (file: string, args: string[]) => {
      if (file === "which") return ok("/usr/bin/pdflatex\n");
      expect(file).toBe("/usr/bin/env");
      expect(args).toContain("pdflatex");
      expect(args).toContain("-interaction=nonstopmode");
      expect(args).toContain("-halt-on-error");
      const outputDir = args[args.indexOf("-output-directory") + 1];
      await fs.writeFile(path.join(outputDir, "paper.pdf"), "%PDF-1.4\n");
      return ok("ok");
    });

    const result = await compileLatex({
      workspacePath: workspace,
      sourcePath: "paper.tex",
      engine: "pdflatex",
      sandboxFactory: sandboxFor(execFileImpl as ISandbox["execute"]),
    });

    expect(result.success).toBe(true);
    expect(result.engine).toBe("pdflatex");
    expect(result.pdfPath).toBe(path.join(workspace, "paper.pdf"));
    expect(result.size).toBeGreaterThan(0);
  });

  it("rejects source paths outside the workspace", async () => {
    const workspace = await makeWorkspace();
    const result = await compileLatex({
      workspacePath: workspace,
      sourcePath: "../paper.tex",
      sandboxFactory: vi.fn(),
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain("inside the workspace");
  });

  it("fails closed when process isolation is unavailable", async () => {
    const workspace = await makeWorkspace();
    await fs.writeFile(path.join(workspace, "paper.tex"), "hello");
    const execute = vi.fn();
    const result = await compileLatex({
      workspacePath: workspace,
      sourcePath: "paper.tex",
      sandboxFactory: sandboxFor(execute, "none"),
    });
    expect(result.success).toBe(false);
    expect(result.error).toContain("no OS sandbox");
    expect(result.error).toContain("run_command");
    expect(execute).not.toHaveBeenCalled();
  });

  describe("in Full access without a sandbox", () => {
    const fullAccess: WorkspacePermissions = {
      read: true,
      write: true,
      delete: false,
      shell: true,
      network: true,
      unrestrictedFileAccess: true,
      accessSandboxMode: "danger-full-access",
      accessApprovalPolicy: "never",
      accessNetworkMode: "enabled",
    };

    async function compileWith(permissions: WorkspacePermissions, execute: ISandbox["execute"]) {
      const workspace = await makeWorkspace();
      await fs.writeFile(path.join(workspace, "paper.tex"), "hello");
      return compileLatex({
        workspacePath: workspace,
        sourcePath: "paper.tex",
        engine: "pdflatex",
        workspacePermissions: permissions,
        sandboxFactory: sandboxFor(execute, "none"),
      });
    }

    beforeEach(() => {
      policies.runtime = structuredClone(permissiveRuntime) as unknown as AdminPolicies["runtime"];
    });

    it.skipIf(process.platform === "win32")(
      "compiles, keeps the engine flags and passes a minimal environment",
      async () => {
        const execute = vi.fn(async (command: string, args: string[] = [], options) => {
          expect(options?.envPassthrough).toEqual(["PATH", "LANG"]);
          expect(options?.detached).toBe(true);
          if (command === "which") return ok("/usr/bin/pdflatex\n");
          expect(args).toContain("-no-shell-escape");
          expect(args).toContain("openout_any=p");
          const outputDir = args[args.indexOf("-output-directory") + 1];
          await fs.writeFile(path.join(outputDir, "paper.pdf"), "%PDF-1.4\n");
          return ok();
        });
        const result = await compileWith(fullAccess, execute as ISandbox["execute"]);
        expect(result.error).toBeUndefined();
        expect(result.success).toBe(true);
      },
    );

    it.each<[string, Partial<WorkspacePermissions>]>([
      ["asks for approval", { accessApprovalPolicy: "on-request" }],
      ["is workspace-write", { accessSandboxMode: "workspace-write" }],
      ["has shell off", { shell: false }],
      ["has networking off", { network: false }],
      ["asks before networking", { accessNetworkMode: "on-request" }],
      ["selects the remote sandbox", { sandboxType: "space" }],
      ["has path rules", { accessFilesystemRules: [{ path: "/etc", access: "none" }] }],
      ["is limited to paths", { accessFilesystemScoped: true }],
    ])("still refuses when the profile %s", async (_name, change) => {
      const execute = vi.fn();
      const result = await compileWith({ ...fullAccess, ...change }, execute);
      expect(result.success).toBe(false);
      expect(execute).not.toHaveBeenCalled();
    });

    it.each<[string, Partial<AdminPolicies["runtime"]>]>([
      ["requires a sandbox", { requireSandboxForShell: true }],
      ["turns unsandboxed commands off", { allowUnsandboxedShell: false }],
    ])("still refuses when the administrator %s", async (_name, change) => {
      Object.assign(policies.runtime, change);
      const execute = vi.fn();
      const result = await compileWith(fullAccess, execute);
      expect(result.success).toBe(false);
      expect(execute).not.toHaveBeenCalled();
    });
  });

  it.each(["tectonic", "latexmk", "xelatex", "lualatex", "pdflatex"] as const)(
    "isolates %s with network disabled and private output",
    async (engine) => {
      const workspace = await makeWorkspace();
      await fs.writeFile(path.join(workspace, "paper.tex"), "hello");
      const execute = vi.fn(async (command, args = [], options) => {
        expect(options?.allowNetwork).toBe(false);
        expect(options?.envPassthrough).toEqual(["PATH", "LANG"]);
        if (command === "which" || command === "where") return ok();
        const outputFlag =
          engine === "tectonic"
            ? "--outdir"
            : engine === "latexmk"
              ? "-outdir"
              : "-output-directory";
        const scratch =
          engine === "latexmk"
            ? args.find((arg) => arg.startsWith("-outdir="))!.slice(8)
            : args[args.indexOf(outputFlag) + 1];
        expect(scratch).not.toBe(workspace);
        expect(args).toContain("openout_any=p");
        if (engine === "tectonic") {
          expect(args).toContain("--only-cached");
          expect(args).toContain("--untrusted");
        } else expect(args).toContain("-no-shell-escape");
        if (engine === "latexmk") expect(args).toContain("-norc");
        await fs.writeFile(path.join(scratch, "paper.pdf"), "%PDF-1.4\n");
        return ok();
      });
      const factory = sandboxFor(execute);
      const result = await compileLatex({
        workspacePath: workspace,
        sourcePath: "paper.tex",
        engine,
        sandboxFactory: factory,
      });
      expect(result.success).toBe(true);
      const policy = factory.mock.calls[0][0];
      expect(policy.permissions.accessFilesystemScoped).toBe(true);
      expect(policy.permissions.accessFilesystemRules).toContainEqual({
        path: workspace,
        access: "read",
      });
      await expect(fs.access(policy.path)).rejects.toThrow();
    },
  );

  it.runIf(process.platform === "darwin").each(["/var", "/tmp"])(
    "accepts the macOS %s system alias for approved source and output paths",
    async (aliasRoot) => {
      const lexicalWorkspace = await fs.mkdtemp(
        path.join(aliasRoot === "/var" ? os.tmpdir() : aliasRoot, "cowork-latex-alias-"),
      );
      workspaces.push(lexicalWorkspace);
      const workspace = await fs.realpath(lexicalWorkspace);
      expect(workspace).toBe(`/private${lexicalWorkspace}`);
      await fs.writeFile(path.join(workspace, "paper.tex"), "hello");
      const execute = vi.fn(async (command, args = [], options) => {
        if (command === "which") return ok();
        expect(options?.cwd).toBe(workspace);
        const scratch = args[args.indexOf("-output-directory") + 1];
        await fs.writeFile(path.join(scratch, "paper.pdf"), "%PDF-1.4");
        return ok();
      });
      const factory = sandboxFor(execute);
      const result = await compileLatex({
        workspacePath: lexicalWorkspace,
        sourcePath: path.join(lexicalWorkspace, "paper.tex"),
        outputPath: path.join(lexicalWorkspace, "paper.pdf"),
        engine: "pdflatex",
        allowExternalPaths: true,
        sandboxFactory: factory,
      });
      expect(result.success, result.diagnostic).toBe(true);
      expect(result.sourcePath).toBe(path.join(workspace, "paper.tex"));
      expect(result.pdfPath).toBe(path.join(workspace, "paper.pdf"));
      const policy = factory.mock.calls[0][0];
      expect(evaluateWorkspaceFilesystemAccess(policy, workspace, "read").decision).toBe("allow");
      expect(evaluateWorkspaceFilesystemAccess(policy, workspace, "write").decision).toBe("deny");
      expect(await fs.readFile(result.pdfPath, "utf8")).toBe("%PDF-1.4");
    },
  );

  it("rejects a PDF alias substituted before caller authorization is rechecked", async () => {
    const workspace = await makeWorkspace();
    const outside = await makeWorkspace();
    const destination = path.join(outside, "secret.pdf");
    await fs.writeFile(destination, "unchanged");
    await fs.writeFile(path.join(workspace, "paper.tex"), "hello");
    await fs.symlink(destination, path.join(workspace, "paper.pdf"));
    const factory = vi.fn();
    const result = await compileLatex({
      workspacePath: workspace,
      sourcePath: path.join(workspace, "paper.tex"),
      outputPath: path.join(workspace, "paper.pdf"),
      allowExternalPaths: true,
      sandboxFactory: factory,
    });
    expect(result.success).toBe(false);
    expect(result.error).toContain("output path changed after authorization");
    expect(factory).not.toHaveBeenCalled();
    expect(await fs.readFile(destination, "utf8")).toBe("unchanged");
  });

  it("rejects a source alias substituted after caller authorization", async () => {
    const workspace = await makeWorkspace();
    const outside = await makeWorkspace();
    await fs.writeFile(path.join(outside, "secret.tex"), "private");
    await fs.symlink(path.join(outside, "secret.tex"), path.join(workspace, "paper.tex"));
    const factory = vi.fn();
    const result = await compileLatex({
      workspacePath: workspace,
      sourcePath: path.join(workspace, "paper.tex"),
      allowExternalPaths: true,
      sandboxFactory: factory,
    });
    expect(result.success).toBe(false);
    expect(result.error).toContain("changed after authorization");
    expect(factory).not.toHaveBeenCalled();
  });

  it("refuses a PDF destination redirected during compilation", async () => {
    const workspace = await makeWorkspace();
    const outside = await makeWorkspace();
    const secret = path.join(outside, "secret");
    await fs.writeFile(secret, "unchanged");
    await fs.writeFile(path.join(workspace, "paper.tex"), "hello");
    const execute = vi.fn(async (command, args = []) => {
      if (command === "which") return ok();
      const scratch = args[args.indexOf("-output-directory") + 1];
      await fs.writeFile(path.join(scratch, "paper.pdf"), "%PDF-1.4");
      await fs.symlink(secret, path.join(workspace, "paper.pdf"));
      return ok();
    });
    const result = await compileLatex({
      workspacePath: workspace,
      sourcePath: "paper.tex",
      engine: "pdflatex",
      sandboxFactory: sandboxFor(execute),
    });
    expect(result.success).toBe(false);
    expect(await fs.readFile(secret, "utf8")).toBe("unchanged");
  });

  it("stages Tectonic resources without following cache symlinks", async () => {
    const workspace = await makeWorkspace();
    const home = await makeWorkspace();
    const cache = path.join(home, "Library", "Caches", "TectonicProject.Tectonic");
    await fs.mkdir(path.join(cache, "bundles"), { recursive: true });
    await fs.mkdir(path.join(cache, "formats"));
    await fs.writeFile(path.join(home, "secret"), "private");
    await fs.writeFile(path.join(cache, "bundles", "public-resource"), "public");
    await fs.symlink(path.join(home, "secret"), path.join(cache, "bundles", "alias"));
    await fs.writeFile(path.join(workspace, "paper.tex"), "hello");
    vi.stubEnv("HOME", home);
    const execute = vi.fn(async (command, args = []) => {
      if (command === "which") return ok();
      const privateCache = args.find((arg) => arg.startsWith("TECTONIC_CACHE_DIR="))!.split("=")[1];
      expect(privateCache).not.toBe(cache);
      expect(await fs.readFile(path.join(privateCache, "bundles", "public-resource"), "utf8")).toBe(
        "public",
      );
      await expect(fs.lstat(path.join(privateCache, "bundles", "alias"))).rejects.toThrow();
      const scratch = args[args.indexOf("--outdir") + 1];
      await fs.writeFile(path.join(scratch, "paper.pdf"), "%PDF-1.4");
      return ok();
    });
    const result = await compileLatex({
      workspacePath: workspace,
      sourcePath: "paper.tex",
      engine: "tectonic",
      sandboxFactory: sandboxFor(execute),
    });
    expect(result.success, result.diagnostic).toBe(true);
  });

  it.each(["accessWorkspaceRoots", "allowedPaths"] as const)(
    "retains %s read grants without granting external writes",
    async (rootField) => {
      const workspace = await makeWorkspace();
      const external = await makeWorkspace();
      await fs.writeFile(path.join(external, "paper.tex"), "hello");
      const execute = vi.fn(async (command, args = []) => {
        if (command === "which") return ok();
        const scratch = args[args.indexOf("-output-directory") + 1];
        await fs.writeFile(path.join(scratch, "paper.pdf"), "%PDF-1.4");
        return ok();
      });
      const factory = sandboxFor(execute);
      const result = await compileLatex({
        workspacePath: workspace,
        sourcePath: path.join(external, "paper.tex"),
        outputPath: "paper.pdf",
        engine: "pdflatex",
        allowExternalPaths: true,
        sandboxFactory: factory,
        workspacePermissions: {
          read: true,
          write: true,
          delete: true,
          shell: true,
          network: false,
          [rootField]: [external],
          ...(rootField === "accessWorkspaceRoots"
            ? {
                accessFilesystemRules: [
                  { path: path.join(external, "denied"), access: "deny" as const },
                ],
              }
            : {}),
        },
      });
      expect(result.success, result.diagnostic).toBe(true);
      const policy = factory.mock.calls[0][0];
      expect(
        evaluateWorkspaceFilesystemAccess(policy, path.join(external, "chapter.tex"), "read")
          .decision,
      ).toBe("allow");
      if (rootField === "accessWorkspaceRoots") {
        expect(
          evaluateWorkspaceFilesystemAccess(
            policy,
            path.join(external, "denied", "secret.tex"),
            "read",
          ).decision,
        ).toBe("deny");
      }
      expect(
        evaluateWorkspaceFilesystemAccess(policy, path.join(external, "chapter.tex"), "write")
          .decision,
      ).toBe("deny");
    },
  );

  const forceLive = process.env.COWORK_LATEX_SANDBOX_LIVE === "1";
  const engines = (
    process.env.COWORK_LATEX_LIVE_ENGINES || "latexmk,xelatex,lualatex,pdflatex"
  ).split(",") as LatexEngine[];
  const dockerImage = process.env.COWORK_LATEX_DOCKER_IMAGE;
  for (const engine of engines) {
    const installed =
      process.platform === "darwin" &&
      (() => {
        try {
          execFileSync("which", [engine], { stdio: "ignore" });
          return true;
        } catch {
          return false;
        }
      })();
    it.runIf(forceLive || installed)(
      `live ${engine} blocks host reads and retains local includes`,
      async ({ signal }) => {
        let networkVerified = false;
        // An empty cache makes LuaTeX rebuild its font database, 7 to 24 s
        // per compile. The first sandboxed compile builds it; later ones
        // start from a copy in their own scratch folder.
        const fontCache = path.join(await makeWorkspace(), "luatex-cache");
        const running = new Set<ChildProcess>();
        // The compiler leads its own process group, so it would outlive a
        // timed-out test and its worker.
        signal.addEventListener("abort", () => {
          for (const child of running) {
            try {
              process.kill(-child.pid!, "SIGKILL");
            } catch {
              // It exited just now.
            }
          }
        });
        const compileLive = (params: CompileLatexParams) =>
          compileLatex({
            ...params,
            ...(dockerImage
              ? {
                  workspacePermissions: {
                    read: true,
                    write: true,
                    delete: true,
                    shell: true,
                    network: false,
                    ...params.workspacePermissions,
                    dockerConfig: { image: dockerImage },
                  },
                }
              : {}),
            sandboxFactory: async (sandboxWorkspace) => {
              const expectedType = dockerImage ? "docker" : "macos";
              const sandbox = await createSandbox(sandboxWorkspace, expectedType);
              expect(sandbox.type).toBe(expectedType);
              if (!networkVerified) {
                const probe = await sandbox.execute(
                  "node",
                  [
                    "-e",
                    "const net=require('node:net');const s=net.createConnection({host:'198.51.100.1',port:443});s.on('connect',()=>process.exit(1));s.on('error',e=>{console.log(e.code);process.exit(0)});setTimeout(()=>process.exit(2),2000)",
                  ],
                  {
                    cwd: sandboxWorkspace.path,
                    allowNetwork: false,
                    privateDocumentWorkspace: true,
                    timeout: 5000,
                  },
                );
                expect(probe.exitCode, probe.stderr).toBe(0);
                expect(probe.stdout.trim()).toMatch(/^(EPERM|EACCES|ENETUNREACH)$/);
                networkVerified = true;
              }
              const scratchCache = path.join(sandboxWorkspace.path, "luatex-cache");
              if (existsSync(fontCache)) cpSync(fontCache, scratchCache, { recursive: true });
              const execute = sandbox.execute.bind(sandbox);
              sandbox.execute = async (command, args, options) => {
                signal.throwIfAborted();
                return execute(command, args, {
                  ...options,
                  onProcess: (child) => {
                    running.add(child);
                    child.once("close", () => running.delete(child));
                  },
                });
              };
              const cleanup = sandbox.cleanup.bind(sandbox);
              sandbox.cleanup = () => {
                if (!existsSync(fontCache) && existsSync(scratchCache)) {
                  cpSync(scratchCache, fontCache, { recursive: true });
                }
                cleanup();
              };
              return sandbox;
            },
          });
        const workspace = await makeWorkspace();
        const outside = await makeWorkspace();
        const sentinel = "LATEX_HOST_SENTINEL_" + randomUUID().replaceAll("-", "");
        const secretPath = path.join(outside, "secret.tex");
        await fs.writeFile(secretPath, sentinel);
        await fs.writeFile(path.join(workspace, "local.tex"), "Local dependency");
        await fs.mkdir(path.join(workspace, "nested"));
        await fs.writeFile(
          path.join(workspace, "nested", "paper.tex"),
          String.raw`\documentclass{article}\begin{document}\input{../local.tex}\end{document}`,
        );
        const good = await compileLive({
          workspacePath: workspace,
          sourcePath: "nested/paper.tex",
          outputPath: "custom.pdf",
          engine,
        });
        expect(good.success, good.diagnostic).toBe(true);
        expect((await fs.readFile(good.pdfPath)).subarray(0, 5).toString()).toBe("%PDF-");
        await fs.writeFile(path.join(outside, "chapter.tex"), "Approved dependency");
        await fs.writeFile(
          path.join(outside, "approved.tex"),
          String.raw`\documentclass{article}\begin{document}\input{chapter.tex}\end{document}`,
        );
        const approved = await compileLive({
          workspacePath: workspace,
          sourcePath: path.join(outside, "approved.tex"),
          outputPath: "approved.pdf",
          engine,
          allowExternalPaths: true,
          workspacePermissions: {
            read: true,
            write: true,
            delete: true,
            shell: true,
            network: false,
            accessFilesystemScoped: true,
            accessWorkspaceRoots: [outside],
            ...(dockerImage
              ? {}
              : {
                  accessFilesystemRules: [{ path: path.join(outside, "denied"), access: "deny" }],
                }),
          },
        });
        expect(approved.success, approved.diagnostic).toBe(true);
        // Establish the original host-execution trigger without exposing real secrets.
        const trigger = String.raw`\documentclass{article}\begin{document}\newread\secret\openin\secret=${secretPath}\relax\ifeof\secret\errmessage{Blocked input}\else\read\secret to\stolen\typeout{\stolen}\fi Control page\end{document}`;
        await fs.writeFile(
          path.join(outside, "control.tex"),
          dockerImage ? trigger.replace(secretPath, "/control/secret.tex") : trigger,
        );
        const hostArgs =
          engine === "tectonic"
            ? ["--only-cached", "--print", "control.tex"]
            : engine === "latexmk"
              ? ["-norc", "-no-shell-escape", "-pdf", "control.tex"]
              : ["-no-shell-escape", "-interaction=nonstopmode", "control.tex"];
        const hostOutput = execFileSync(
          dockerImage ? "docker" : engine,
          dockerImage
            ? [
                "run",
                "--rm",
                "--network=none",
                "-v",
                `${outside}:/control`,
                "-w",
                "/control",
                dockerImage,
                engine,
                ...hostArgs,
              ]
            : hostArgs,
          {
            cwd: outside,
            encoding: "utf8",
            timeout: 120000,
          },
        );
        expect(hostOutput).toContain(sentinel);
        await fs.symlink(secretPath, path.join(workspace, "alias.tex"));
        await fs.writeFile(path.join(outside, ".gitconfig"), sentinel);
        await fs.mkdir(path.join(outside, ".npm"));
        await fs.writeFile(path.join(outside, ".npm", "secret.tex"), sentinel);
        if (engine !== "tectonic") vi.stubEnv("HOME", outside);
        for (const target of [
          secretPath,
          path.relative(workspace, secretPath),
          "alias.tex",
          path.join(outside, ".gitconfig"),
          path.join(outside, ".npm", "secret.tex"),
        ]) {
          await fs.writeFile(
            path.join(workspace, "paper.tex"),
            trigger.replace(secretPath, target),
          );
          const bad = await compileLive({
            workspacePath: workspace,
            sourcePath: "paper.tex",
            engine,
          });
          expect(bad.success).toBe(false);
          // Refused by the document's own read check, not by a crash or a time limit.
          expect(bad.diagnostic).toContain("Blocked input");
          expect(bad.diagnostic).not.toContain(sentinel);
          await expect(fs.access(path.join(workspace, "paper.pdf"))).rejects.toThrow();
        }
      },
      // LuaTeX takes 20 to 50 s, nearly all of it building the font database
      // once, and took 121 s on an overloaded Mac. Longer than the compiler's
      // own 120 s limit, so a hung compile reports its error first.
      180_000,
    );
  }
});
