import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildDefaultGameBriefMarkdown } from "../../../shared/game-brief";
import { computeWorkspaceKitStatus } from "../kit-status";
import { writeKitFileWithSnapshot } from "../kit-revisions";

function writeFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

function kitPath(root: string, ...parts: string[]): string {
  return path.join(root, ".cowork", ...parts);
}

describe("kit-status", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-kit-status-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("reports missing tracked kit files when the workspace kit is absent", async () => {
    const status = await computeWorkspaceKitStatus(tmpDir, "workspace-1");

    expect(status.workspaceId).toBe("workspace-1");
    expect(status.workspacePath).toBe(tmpDir);
    expect(status.hasKitDir).toBe(false);
    expect(status.missingCount).toBeGreaterThan(0);
    expect(status.lintWarningCount).toBe(0);
    expect(status.lintErrorCount).toBe(0);
    expect(status.files.some((entry) => entry.relPath === path.join(".cowork", "AGENTS.md"))).toBe(
      true,
    );
    expect(status.onboarding?.bootstrapPresent).toBe(false);
  });

  it("does not report kit ready when only automated output folders exist under .cowork", async () => {
    fs.mkdirSync(kitPath(tmpDir, "automated-outputs", "task-123"), { recursive: true });
    writeFile(kitPath(tmpDir, "automated-outputs", "task-123", "report.md"), "# Auto output\n");

    const status = await computeWorkspaceKitStatus(tmpDir, "workspace-outputs-only");

    expect(status.hasKitDir).toBe(false);
    expect(status.onboarding?.bootstrapPresent).toBe(false);
    expect(status.missingCount).toBeGreaterThan(0);
  });

  it("surfaces stale files, secret lint errors, special handling, and revision counts", async () => {
    writeFile(
      kitPath(tmpDir, "TOOLS.md"),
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
        "- never store secrets in kit files",
        "",
      ].join("\n"),
    );
    writeFile(
      kitPath(tmpDir, "BOOTSTRAP.md"),
      [
        "---",
        "file: BOOTSTRAP.md",
        "updated: 2026-03-01",
        "scope: bootstrap",
        "mutability: system_locked",
        "---",
        "",
        "# Bootstrap",
        "",
        "- [ ] Create initial project context",
        "",
      ].join("\n"),
    );
    writeFile(
      kitPath(tmpDir, "DESIGN.md"),
      [
        "---",
        "name: Test Design System",
        "colors:",
        '  primary: "#22d3ee"',
        "---",
        "",
        "# Design System",
        "",
        "- Use project tokens for UI work",
        "",
      ].join("\n"),
    );

    const agentsPath = kitPath(tmpDir, "AGENTS.md");
    writeKitFileWithSnapshot(
      agentsPath,
      [
        "---",
        "file: AGENTS.md",
        "updated: 2026-03-10",
        "scope: task, main-session",
        "mutability: system_locked",
        "---",
        "",
        "# Workspace Rules",
        "",
        "## Coordination",
        "- First version",
        "",
      ].join("\n"),
      "system",
      "seed",
    );
    writeKitFileWithSnapshot(
      agentsPath,
      [
        "---",
        "file: AGENTS.md",
        "updated: 2026-03-11",
        "scope: task, main-session",
        "mutability: system_locked",
        "---",
        "",
        "# Workspace Rules",
        "",
        "## Coordination",
        "- Second version",
        "",
      ].join("\n"),
      "agent",
      "refresh",
    );

    const status = await computeWorkspaceKitStatus(tmpDir, "workspace-2");
    const tools = status.files.find((entry) => entry.relPath === path.join(".cowork", "TOOLS.md"));
    const agents = status.files.find(
      (entry) => entry.relPath === path.join(".cowork", "AGENTS.md"),
    );
    const bootstrap = status.files.find(
      (entry) => entry.relPath === path.join(".cowork", "BOOTSTRAP.md"),
    );
    const design = status.files.find(
      (entry) => entry.relPath === path.join(".cowork", "DESIGN.md"),
    );

    expect(tools?.exists).toBe(true);
    expect(tools?.stale).toBe(true);
    expect(tools?.issues?.some((issue) => issue.code === "stale")).toBe(true);
    expect(tools?.issues?.some((issue) => issue.code === "possible_secret")).toBe(true);

    expect(agents?.revisionCount).toBe(1);
    expect(bootstrap?.specialHandling).toBe("bootstrap");
    expect(design?.specialHandling).toBe("design-system");
    expect(design?.issues).toEqual([]);
    expect(status.lintWarningCount).toBeGreaterThan(0);
    expect(status.lintErrorCount).toBeGreaterThan(0);
    expect(status.onboarding?.bootstrapPresent).toBe(true);
    expect(typeof status.onboarding?.bootstrapSeededAt).toBe("number");
  });

  it("marks onboarding complete after BOOTSTRAP.md is removed", async () => {
    const bootstrapPath = kitPath(tmpDir, "BOOTSTRAP.md");
    writeFile(
      bootstrapPath,
      [
        "---",
        "file: BOOTSTRAP.md",
        "updated: 2026-03-01",
        "scope: bootstrap",
        "mutability: system_locked",
        "---",
        "",
        "# Bootstrap",
        "",
        "- [ ] Finish onboarding",
        "",
      ].join("\n"),
    );

    const first = await computeWorkspaceKitStatus(tmpDir, "workspace-3");
    expect(first.onboarding?.bootstrapPresent).toBe(true);
    expect(typeof first.onboarding?.bootstrapSeededAt).toBe("number");
    expect(first.onboarding?.onboardingCompletedAt).toBeUndefined();

    fs.unlinkSync(bootstrapPath);

    const second = await computeWorkspaceKitStatus(tmpDir, "workspace-3");
    expect(second.onboarding?.bootstrapPresent).toBe(false);
    expect(typeof second.onboarding?.bootstrapSeededAt).toBe("number");
    expect(typeof second.onboarding?.onboardingCompletedAt).toBe("number");
  });

  describe("optional GAME.md", () => {
    const gameRel = path.join(".cowork", "GAME.md");
    const filledBrief = buildDefaultGameBriefMarkdown()
      .replace("- Engine:", "- Engine: Godot 4")
      .replace("- Player fantasy:", "- Player fantasy: a courier dodging storms")
      .replace("- Key choice:", "- Key choice: jump the gap or take the long road")
      .replace("- Feedback:", "- Feedback: the parcel glows when it is safe");

    function seedBaseKit(): void {
      writeFile(kitPath(tmpDir, "AGENTS.md"), "# Workspace Rules\n\n- Keep notes durable\n");
    }

    it("leaves the file list and missing count unchanged without GAME.md", async () => {
      seedBaseKit();
      const status = await computeWorkspaceKitStatus(tmpDir, "workspace-game-0");

      expect(status.files.some((entry) => entry.relPath === gameRel)).toBe(false);
      expect(status.gameBrief).toEqual({
        present: false,
        relPath: ".cowork/GAME.md",
        rootGuidePresent: false,
      });

      writeFile(kitPath(tmpDir, "GAME.md"), filledBrief);
      const withGame = await computeWorkspaceKitStatus(tmpDir, "workspace-game-0");
      expect(withGame.missingCount).toBe(status.missingCount);
      expect(withGame.files.filter((entry) => entry.relPath !== gameRel)).toEqual(status.files);
    });

    it("lists a present GAME.md as optional with issues, revisions and a summary", async () => {
      writeKitFileWithSnapshot(kitPath(tmpDir, "GAME.md"), filledBrief, "system", "seed");
      writeKitFileWithSnapshot(
        kitPath(tmpDir, "GAME.md"),
        `${filledBrief}\nFAL_KEY=abcdef123456\n`,
        "user",
        "edit",
      );

      const status = await computeWorkspaceKitStatus(tmpDir, "workspace-game-1");
      const game = status.files.find((entry) => entry.relPath === gameRel);

      expect(game).toMatchObject({
        exists: true,
        optional: true,
        stale: false,
        specialHandling: "game-brief",
        revisionCount: 1,
      });
      expect(game?.issues?.some((issue) => issue.code === "possible_secret")).toBe(true);
      expect(status.lintErrorCount).toBeGreaterThan(0);
      expect(status.gameBrief?.present).toBe(true);
      expect(status.gameBrief?.summary?.fiveLinesFilled).toBe(3);
      expect(status.gameBrief?.summary?.engine).toBe("Godot 4");
    });

    it("notes a root GAME.md without parsing it", async () => {
      writeFile(path.join(tmpDir, "GAME.md"), "FAL_KEY=abcdef123456\n# A long guide\n");

      const status = await computeWorkspaceKitStatus(tmpDir, "workspace-game-2");

      expect(status.gameBrief).toMatchObject({ present: false, rootGuidePresent: true });
      expect(status.files.some((entry) => entry.relPath === "GAME.md")).toBe(false);
      expect(status.lintErrorCount).toBe(0);
    });

    it("does not follow a symlinked GAME.md", async () => {
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-kit-outside-"));
      try {
        fs.writeFileSync(path.join(outside, "GAME.md"), filledBrief, "utf8");
        fs.mkdirSync(kitPath(tmpDir), { recursive: true });
        fs.symlinkSync(path.join(outside, "GAME.md"), kitPath(tmpDir, "GAME.md"));

        const status = await computeWorkspaceKitStatus(tmpDir, "workspace-game-3");
        const game = status.files.find((entry) => entry.relPath === gameRel);

        expect(game?.optional).toBe(true);
        expect(game?.issues).toEqual([
          { level: "warning", code: "game_unreadable", message: "symbolic link not followed" },
        ]);
        expect(status.gameBrief).toMatchObject({ present: true, unreadable: "symlink" });
        expect(status.gameBrief?.summary).toBeUndefined();
      } finally {
        fs.rmSync(outside, { recursive: true, force: true });
      }
    });

    it("does not read a GAME.md over the size cap", async () => {
      writeFile(kitPath(tmpDir, "GAME.md"), `${filledBrief}\n${"x".repeat(70 * 1024)}\n`);

      const status = await computeWorkspaceKitStatus(tmpDir, "workspace-game-4");
      const game = status.files.find((entry) => entry.relPath === gameRel);

      expect(game?.issues?.map((issue) => issue.message)).toEqual(["over 64 KB, not read"]);
      expect(status.gameBrief).toMatchObject({ present: true, unreadable: "too_large" });
      expect(status.gameBrief?.summary).toBeUndefined();
    });

    it("does not count GAME.md alone as a kit", async () => {
      writeFile(kitPath(tmpDir, "GAME.md"), filledBrief);

      const status = await computeWorkspaceKitStatus(tmpDir, "workspace-game-5");

      expect(status.hasKitDir).toBe(false);
      expect(status.gameBrief?.present).toBe(true);
    });
  });
});
