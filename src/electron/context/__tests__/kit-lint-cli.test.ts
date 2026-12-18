import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildDefaultGameBriefMarkdown } from "../../../shared/game-brief";
import { runWorkspaceKitLintCli, usage } from "../kit-lint-cli";
import { TRACKED_KIT_DIRECTORIES } from "../kit-status";
import { templatesForInit } from "../kit-operations";

function writeFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

describe("kit-lint-cli", () => {
  let tmpDir: string;
  let originalArgv: string[];
  let logSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-kit-cli-"));
    originalArgv = [...process.argv];
    logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    process.exitCode = 0;
  });

  afterEach(() => {
    process.argv = originalArgv;
    process.exitCode = 0;
    logSpy.mockRestore();
    errorSpy.mockRestore();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("prints usage and exits cleanly for --help", async () => {
    const code = await runWorkspaceKitLintCli(["node", "kit-lint", "--help"]);

    expect(code).toBe(0);
    expect(logSpy).toHaveBeenCalledWith(usage());
  });

  it("returns success when no lint findings are present", async () => {
    writeFile(
      path.join(tmpDir, ".cowork", "AGENTS.md"),
      [
        "---",
        "file: AGENTS.md",
        "updated: 2026-03-14",
        "scope: task, main-session",
        "mutability: system_locked",
        "---",
        "",
        "# Workspace Rules",
        "",
        "## Coordination",
        "- Keep durable context in memory",
        "",
      ].join("\n"),
    );

    const code = await runWorkspaceKitLintCli(["node", "kit-lint", tmpDir]);
    const output = logSpy.mock.calls.map((call: unknown[]) => call.join(" ")).join("\n");

    expect(code).toBe(0);
    expect(output).toContain("Workspace Kit Lint");
    expect(output).toContain(`workspace: ${tmpDir}`);
    expect(output).toContain("errors: 0");
  });

  it("returns non-zero and includes issue details when lint findings are present", async () => {
    writeFile(
      path.join(tmpDir, ".cowork", "TOOLS.md"),
      [
        "---",
        "file: TOOLS.md",
        "updated: 2020-01-01",
        "scope: task, main-session",
        "mutability: user_owned",
        "---",
        "",
        "# Tools",
        "",
        "## Notes",
        "- never store secrets in tools notes",
        "",
      ].join("\n"),
    );

    const code = await runWorkspaceKitLintCli(["node", "kit-lint", "--strict", tmpDir]);
    const output = logSpy.mock.calls.map((call: unknown[]) => call.join(" ")).join("\n");

    expect(code).toBe(1);
    expect(output).toContain("Tracked entries with findings:");
    expect(output).toContain("TOOLS.md");
    expect(output).toContain("possible_secret");
  });

  it("emits JSON output when requested", async () => {
    writeFile(
      path.join(tmpDir, ".cowork", "BOOTSTRAP.md"),
      [
        "---",
        "file: BOOTSTRAP.md",
        "updated: 2026-03-14",
        "scope: bootstrap",
        "mutability: system_locked",
        "---",
        "",
        "# Bootstrap",
        "",
        "- [ ] Seed project",
        "",
      ].join("\n"),
    );

    const code = await runWorkspaceKitLintCli(["node", "kit-lint", "--json", tmpDir]);
    const payload = logSpy.mock.calls[0]?.[0];

    expect(code).toBe(0);
    expect(typeof payload).toBe("string");
    expect(() => JSON.parse(String(payload))).not.toThrow();
    expect(JSON.parse(String(payload))).toMatchObject({
      workspacePath: tmpDir,
      onboarding: {
        bootstrapPresent: true,
      },
    });
  });

  function seedCompleteKit(): void {
    for (const template of templatesForInit(new Date())) {
      writeFile(path.join(tmpDir, template.relPath), template.content);
    }
    for (const relPath of TRACKED_KIT_DIRECTORIES) {
      fs.mkdirSync(path.join(tmpDir, relPath), { recursive: true });
    }
  }

  it("keeps --strict results for a complete kit without GAME.md", async () => {
    // The default templates carry two findings of their own (SOUL.md overlap, TOOLS.md
    // secret wording); a workspace without GAME.md must report exactly those.
    seedCompleteKit();

    const code = await runWorkspaceKitLintCli(["node", "kit-lint", "--strict", tmpDir]);
    const output = logSpy.mock.calls.map((call: unknown[]) => call.join(" ")).join("\n");

    expect(code).toBe(1);
    expect(output).toContain("missingTrackedEntries: 0");
    expect(output).toContain("warnings: 1");
    expect(output).toContain("errors: 1");
    expect(output).not.toContain("GAME.md");
    expect(output).not.toContain("game_");
  });

  it("fails on a key pasted into GAME.md", async () => {
    writeFile(
      path.join(tmpDir, ".cowork", "AGENTS.md"),
      "---\nfile: AGENTS.md\nupdated: 2026-12-18\n---\n\n# Workspace Rules\n\n- Keep notes durable\n",
    );
    const before = await runWorkspaceKitLintCli(["node", "kit-lint", tmpDir]);
    expect(before).toBe(0);

    writeFile(
      path.join(tmpDir, ".cowork", "GAME.md"),
      `${buildDefaultGameBriefMarkdown()}\nFAL_KEY=abcdef123456\n`,
    );
    logSpy.mockClear();

    const code = await runWorkspaceKitLintCli(["node", "kit-lint", tmpDir]);
    const output = logSpy.mock.calls.map((call: unknown[]) => call.join(" ")).join("\n");

    expect(code).toBe(1);
    expect(output).toContain(path.join(".cowork", "GAME.md"));
    expect(output).toContain("possible_secret");
  });
});
