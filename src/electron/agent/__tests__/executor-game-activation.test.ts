import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskExecutor } from "../executor";
import { MemoryService } from "../../memory/MemoryService";
import { BUILD_INSTRUCTIONS } from "../../../shared/build-task";
import { GAME_BRIEF_MEMORY_USED_REF } from "../../../shared/memory-used";

const dirs: string[] = [];

function tempWorkspace(files: Record<string, string> = {}): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "game-exec-")));
  dirs.push(dir);
  // Enough root entries that an empty folder does not read as a fresh web game.
  for (const name of ["a.txt", "b.txt", "c.txt", "d.txt"]) {
    fs.writeFileSync(path.join(dir, name), "x");
  }
  for (const [rel, text] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  }
  return dir;
}

const FILLED_BRIEF = [
  "# Game brief",
  "",
  "## The game",
  "- Engine: Godot 4.3",
  "- Controls: arrows move, space jumps",
  "",
  "## Core loop",
  "- Player fantasy: a courier fox racing storms",
  "- Key choice: take the short cliff path or the safe bridge",
  "",
  "## Two takes",
  "- Start: lantern 1",
  "- Run A: hold right, jump at the gap",
  "- Run B: walk to the bridge",
  "",
].join("\n");

const BRIEF_MARKER = "### Game brief (";

function makeExecutor(options: {
  title: string;
  prompt?: string;
  workspacePath?: string;
  agentConfig?: Record<string, unknown>;
}): Any {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  const prompt = options.prompt ?? options.title;
  executor.task = {
    id: "task-game",
    title: options.title,
    prompt,
    agentConfig: { taskDomain: "code", ...options.agentConfig },
  };
  if (options.workspacePath) {
    executor.workspace = {
      id: "ws-game",
      path: options.workspacePath,
      permissions: { read: true, write: true, delete: false, network: false, shell: false },
    };
  }
  executor.getContractPrompt = () => prompt;
  executor.canReadWorkspacePath = () => true;
  executor.appliedSkills = [];
  executor.emitEvent = vi.fn();
  executor.getMemoryContextBuilder = () => ({ markUsed: vi.fn() });
  executor.toolRegistry = {
    latchGameSpendGuard: vi.fn(),
    isTaskComputerSelected: () => false,
  };
  executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");
  return executor;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("TaskExecutor game activation", () => {
  it("is off for an Object.create executor without a workspace", () => {
    const executor = makeExecutor({ title: "Build a tiny platformer" });
    expect(executor.getGameActivation().tier).toBe("off");
    expect(executor.toolRegistry.latchGameSpendGuard).not.toHaveBeenCalled();
  });

  it("turns on for a game task and latches the spend guard", () => {
    const executor = makeExecutor({
      title: "Build a tiny platformer with a jump button",
      workspacePath: tempWorkspace(),
    });
    const game = executor.getGameActivation();
    expect(game).toMatchObject({ active: true, tier: "full" });
    expect(executor.toolRegistry.latchGameSpendGuard).toHaveBeenCalledTimes(1);
    expect(executor.toolRegistry.latchGameSpendGuard.mock.calls[0][0]).toContain("text:strong");
  });

  it("stays on for a follow-up that does not mention the game", () => {
    const executor = makeExecutor({
      title: "Build a tiny platformer",
      workspacePath: tempWorkspace(),
    });
    expect(executor.getGameActivation().tier).toBe("full");
    executor.noteGameActivationInput("make the jump floatier");
    expect(executor.getGameActivation().tier).toBe("full");
  });

  it("upgrades a non-game task from a follow-up", () => {
    const executor = makeExecutor({
      title: "Fix the settings page button layout",
      workspacePath: tempWorkspace(),
    });
    expect(executor.getGameActivation().tier).toBe("off");
    executor.noteGameActivationInput("make it a platformer");
    expect(executor.getGameActivation().tier).toBe("full");
    expect(executor.toolRegistry.latchGameSpendGuard).toHaveBeenCalledTimes(1);
  });

  it("upgrades when the game-md skill is applied", () => {
    const executor = makeExecutor({
      title: "Tidy the readme",
      workspacePath: tempWorkspace(),
      agentConfig: { taskDomain: "general" },
    });
    expect(executor.getGameActivation().tier).toBe("off");
    executor.appliedSkills.push({ skillId: "game-md", skillName: "Playable Game Loop" });
    executor.noteGameActivationInput("");
    expect(executor.getGameActivation()).toMatchObject({ tier: "full" });
    expect(executor.getGameActivation().reasons).toContain("skill:game-md");
  });

  it("resets after a redirect compacts the history", () => {
    const executor = makeExecutor({
      title: "Fix the settings page button layout",
      workspacePath: tempWorkspace(),
    });
    executor.noteGameActivationInput("make it a platformer");
    expect(executor.getGameActivation().tier).toBe("full");
    executor.conversationHistory = [];
    executor.getRedirectCarryOverSummary = () => "";
    executor.getRecentWorkspaceChanges = () => [];
    executor.compactHistoryForRedirect();
    expect(executor.gameActivationState).toBeUndefined();
    expect(executor.getGameActivation().tier).toBe("off");
  });

  it("is off in companion mode", () => {
    const executor = makeExecutor({
      title: "Build a tiny platformer",
      workspacePath: tempWorkspace(),
      agentConfig: { taskDomain: "code", conversationMode: "think" },
    });
    expect(executor.getGameActivation().tier).toBe("off");
  });
});

describe("TaskExecutor full-tier game exemptions", () => {
  it("is not code-first for game tasks, and still is for a settings page", () => {
    const ws = tempWorkspace();
    const platformer = makeExecutor({
      title: "Build a tiny platformer with a jump button",
      workspacePath: ws,
    });
    expect(platformer.isCodeFirstUiTask()).toBe(false);
    const godot = makeExecutor({
      title: "fix the pause menu button in my Godot game",
      workspacePath: ws,
    });
    expect(godot.isCodeFirstUiTask()).toBe(false);
    const settings = makeExecutor({
      title: "fix the settings page button layout",
      workspacePath: ws,
    });
    expect(settings.isCodeFirstUiTask()).toBe(true);
  });

  it("adds the page preview to web game steps and play tools to verification", () => {
    const executor = makeExecutor({
      title: "Build a tiny platformer in HTML",
      workspacePath: tempWorkspace(),
    });
    for (const kind of ["analysis", "mutation_required", "verification"] as const) {
      const allowed = executor.buildStepToolAllowlist({ requiredTools: new Set() }, kind, "code");
      expect(allowed.has("preview_web_page")).toBe(true);
    }
    const verification = executor.buildStepToolAllowlist(
      { requiredTools: new Set() },
      "verification",
      "code",
    );
    expect(verification.has("browser_press")).toBe(true);
  });

  it("still offers the page preview after the availability filter", () => {
    const offered = (title: string, prompt = title) => {
      const executor = makeExecutor({ title, prompt, workspacePath: tempWorkspace() });
      executor.hasTaskToolAllowlistConfigured = () => false;
      executor.getToolPolicyContext = () => ({ executionMode: "execute", taskDomain: "code" });
      executor.emitEvent = vi.fn();
      const step = executor.buildStepToolAllowlist(
        { requiredTools: new Set() },
        "analysis",
        "code",
      );
      const kept = executor.applyAdaptiveToolAvailabilityFilter([
        { name: "read_file" },
        { name: "preview_web_page" },
      ]);
      return [
        step.has("preview_web_page"),
        kept.some((tool: Any) => tool.name === "preview_web_page"),
      ];
    };
    // A game whose words never mention a page, and a page that is not a game.
    expect(offered("Build a tiny platformer game for the browser")).toEqual([true, true]);
    expect(offered("Tip calculator", `Make a tip calculator.\n\n${BUILD_INSTRUCTIONS}`)).toEqual([
      true,
      true,
    ]);
    expect(offered("Write the quarterly report")).toEqual([false, false]);
  });

  it("keeps computer use for a native game's verification", () => {
    const executor = makeExecutor({
      title: "fix the pause menu in my game",
      workspacePath: tempWorkspace({ "project.godot": "[application]\n" }),
    });
    expect(executor.getGameActivation()).toMatchObject({ tier: "full", surface: "native" });
    const verification = executor.buildStepToolAllowlist(
      { requiredTools: new Set() },
      "verification",
      "code",
    );
    expect(verification.has("screenshot")).toBe(true);
    expect(verification.has("keypress")).toBe(true);
    expect(
      executor.shouldExcludeDesktopGuiToolsForStep(
        { id: "v", description: "Verify gameplay", status: "pending" },
        true,
      ),
    ).toBe(false);
  });

  it("leaves a non-game task's allowlists unchanged", () => {
    const ws = tempWorkspace();
    const plain = makeExecutor({ title: "Write the quarterly report", workspacePath: ws });
    const baseline = Object.create(TaskExecutor.prototype) as Any;
    Object.assign(baseline, plain, { workspace: undefined });
    for (const kind of ["analysis", "mutation_required", "verification"] as const) {
      const withWorkspace = plain.buildStepToolAllowlist(
        { requiredTools: new Set() },
        kind,
        "code",
      );
      const without = baseline.buildStepToolAllowlist({ requiredTools: new Set() }, kind, "code");
      expect([...withWorkspace].sort()).toEqual([...without].sort());
      expect(withWorkspace.has("preview_web_page")).toBe(false);
    }
  });

  it("names the engine in the environment prompt", () => {
    const executor = makeExecutor({
      title: "fix the pause menu in my game",
      workspacePath: tempWorkspace({ "project.godot": "[application]\n" }),
    });
    executor.getWorkspaceGitInfo = () => ({ isRepo: false });
    expect(executor.buildExecutionEnvironmentPrompt()).toContain(
      "Game project: Godot (project.godot at the workspace root).",
    );
  });
});

describe("TaskExecutor game brief section", () => {
  const decision = { layers: { projectGuidance: true }, gatewayContext: "private" };

  it("adds the brief for a game code task and records it as memory used", () => {
    const ws = tempWorkspace({
      "project.godot": "[application]\n",
      ".cowork/GAME.md": FILLED_BRIEF,
    });
    const executor = makeExecutor({ title: "fix the jump in my game", workspacePath: ws });
    const guidance = executor.buildAuthorizedWorkspaceGuidance("fix the jump", decision);
    expect(guidance.gameBriefContext.split(BRIEF_MARKER)).toHaveLength(2);
    expect(guidance.gameBriefContext).toContain("Key choice: take the short cliff path");
    expect(executor.emitEvent).toHaveBeenCalledWith(
      "memory_used",
      expect.objectContaining({ surface: "game_brief", refs: [GAME_BRIEF_MEMORY_USED_REF] }),
    );
    // Editing GAME.md is picked up by the next build.
    fs.writeFileSync(
      path.join(ws, ".cowork", "GAME.md"),
      FILLED_BRIEF.replace("short cliff path", "rope bridge"),
    );
    expect(
      executor.buildAuthorizedWorkspaceGuidance("fix the jump", decision).gameBriefContext,
    ).toContain("rope bridge");
  });

  it("leaves the brief out without project guidance or for a writing task", () => {
    const ws = tempWorkspace({ ".cowork/GAME.md": FILLED_BRIEF });
    const executor = makeExecutor({ title: "fix the jump", workspacePath: ws });
    expect(
      executor.buildAuthorizedWorkspaceGuidance("fix the jump", {
        layers: { projectGuidance: false },
        gatewayContext: "private",
      }).gameBriefContext,
    ).toBeUndefined();
    const writing = makeExecutor({
      title: "Write the quarterly report",
      workspacePath: ws,
      agentConfig: { taskDomain: "writing" },
    });
    expect(
      writing.buildAuthorizedWorkspaceGuidance("Write the report", decision).gameBriefContext,
    ).toBeUndefined();
    expect(writing.emitEvent).not.toHaveBeenCalled();
  });

  it("appends the paid generation footer after the Not checked block", () => {
    const executor = makeExecutor({ title: "x" });
    executor.getUnmetVerificationRequirements = () => [];
    executor.buildUnresolvedTestCommandNote = () => "";
    executor.notCheckedLedgerState = { render: () => "Not checked:\n- sound" };
    executor.toolRegistry = {
      takePaidGenerationFooter: () =>
        "Paid generation in this task (recorded by CoWork OS):\n- one",
    };
    const text = executor.appendCompletionFooters("Done.", "");
    expect(text).toBe(
      "Done.\n\nNot checked:\n- sound\n\nPaid generation in this task (recorded by CoWork OS):\n- one",
    );
  });
});

describe("TaskExecutor kit recall lane", () => {
  it("keeps GAME.md out of the kit recall slots for any task", async () => {
    const ws = tempWorkspace({ ".cowork/GAME.md": FILLED_BRIEF, ".cowork/USER.md": "jump" });
    const executor = makeExecutor({ title: "Write the quarterly report", workspacePath: ws });
    vi.spyOn(MemoryService, "getSettings").mockResolvedValue({ enabled: true } as Any);
    vi.spyOn(MemoryService, "searchForPromptRecallFastAsync").mockResolvedValue([]);
    const search = vi.spyOn(MemoryService, "searchWorkspaceMarkdown").mockResolvedValue([
      {
        id: "game",
        path: "GAME.md",
        source: "markdown",
        snippet: "cliff path jump",
        startLine: 1,
        endLine: 3,
      },
      {
        id: "user",
        path: "USER.md",
        source: "markdown",
        snippet: "likes jump puzzles",
        startLine: 1,
        endLine: 1,
      },
    ] as Any);

    const block = await executor.buildHybridMemoryRecallBlock("ws-game", "jump");
    const guard = search.mock.calls[0]![4] as (candidate: string) => boolean;
    expect(guard(path.join(ws, ".cowork", "GAME.md"))).toBe(false);
    expect(guard(path.join(ws, ".cowork", "USER.md"))).toBe(true);
    expect(guard(path.join(ws, ".cowork", "projects", "x", "GAME.md"))).toBe(true);
    expect(block).toContain(".cowork/USER.md");
    expect(block).not.toContain("GAME.md");
  });
});
