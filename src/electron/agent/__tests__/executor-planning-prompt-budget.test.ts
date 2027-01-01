import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { TaskExecutor } from "../executor";
import { resolveMemoryInjection } from "../../memory/MemoryInjectionPolicy";
import { QueryOrchestrator } from "../orchestration/QueryOrchestrator";
import { GAME_BRIEF_SECTION_TOKENS } from "../content/prompt-budgets";

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn().mockReturnValue("/tmp"),
  },
}));

vi.mock("../custom-skill-loader", () => ({
  getCustomSkillLoader: () => ({
    forWorkspace() {
      return this;
    },
    getEnabledGuidelinesPrompt: () => "",
  }),
}));

vi.mock("../../settings/memory-features-manager", () => ({
  MemoryFeaturesManager: {
    loadSettings: vi.fn().mockReturnValue({ contextPackInjectionEnabled: false }),
  },
}));

// Production identity/personality prompts are a few thousand characters, which
// leaves the planning guidance roughly 13K characters of the system budget.
vi.mock("../../settings/personality-manager", () => ({
  PersonalityManager: {
    getPersonalityPrompt: vi.fn().mockReturnValue("Be warm and direct. ".repeat(45)),
    getPersonalityPromptById: vi.fn().mockReturnValue(""),
    getIdentityPrompt: vi.fn().mockReturnValue("You are CoWork OS. ".repeat(200)),
  },
}));

const TOOL_COUNT = 140;
const SKILL_COUNT = 20;

function buildCatalog() {
  const tools = Array.from({ length: TOOL_COUNT }, (_, index) => ({
    name: `catalog_tool_${index}`,
    description: `Does task number ${index}. `.repeat(12),
    input_schema: { type: "object" as const, properties: {} },
  }));
  const toolLines = tools.map(
    (tool) => `- ${tool.name}: ${tool.description.slice(0, 177).trim()}...`,
  );
  const skillLines = Array.from(
    { length: SKILL_COUNT },
    (_, index) => `- skill-${index}: Produces deliverable ${index} with a guided workflow.`,
  );
  const toolDescriptions = [
    `Available tools:\n${toolLines.join("\n")}`,
    `Skills Available Through The Skill Tool:\n${skillLines.join("\n")}`,
  ].join("\n\n");
  return { tools, toolDescriptions };
}

function createPlanExecutor(response: Any): Any {
  const { tools, toolDescriptions } = buildCatalog();
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.task = {
    id: "task-plan",
    title: "Fix failing parseDate test",
    prompt: "Fix the failing parseDate test in src/utils/date.ts and run the test suite.",
    rawPrompt: "Fix the failing parseDate test in src/utils/date.ts and run the test suite.",
    createdAt: Date.now() - 1000,
  };
  executor.workspace = {
    id: "ws-1",
    path: "/tmp",
    isTemp: false,
    permissions: { read: true, write: true, delete: true, network: true, shell: true },
  };
  executor.daemon = { logEvent: vi.fn() };
  executor.modelId = "gpt-5.3-codex-spark";
  executor.provider = { type: "openai" };
  executor.cachedLlmSettings = {
    promptCaching: {
      mode: "off",
      ttl: "5m",
      strictStablePrefix: true,
      surfaceCoverage: { executor: true, followUps: true, chatMode: true, sideCalls: false },
    },
  };
  executor.initialImages = [];
  executor.emitEvent = vi.fn();
  executor.stableSystemBlocks = [];
  executor.systemPromptBlocks = [];
  executor.currentPromptCacheContext = null;
  executor.promptSectionCache = new Map();
  executor.getRoleContextPrompt = vi.fn().mockReturnValue("");
  executor.getInfraContextPrompt = vi.fn().mockReturnValue("");
  executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");
  executor.getAvailableTools = vi.fn().mockReturnValue(tools);
  executor.applyIntentFilter = vi.fn((candidateTools: Any[]) => candidateTools);
  executor.toolRegistry = { getToolDescriptions: vi.fn().mockReturnValue(toolDescriptions) };
  executor.checkBudgets = vi.fn();
  executor.updateTracking = vi.fn();
  executor.buildUserContent = vi.fn().mockResolvedValue("test-user-content");
  executor.resolveLLMMaxTokens = vi.fn().mockReturnValue(8192);
  executor.createMessageWithTimeout = vi.fn().mockResolvedValue(response);
  executor.callLLMWithRetry = vi.fn(async (requestFn: Any) => requestFn(0));
  executor.requiresVisualQARun = false;
  executor.refreshProviderIfSettingsChanged = vi.fn();
  executor.llmProfileUsed = "cheap";
  return executor;
}

describe("planning prompt budget", () => {
  it("uses the same project and design blocks for the dispatched plan", async () => {
    const workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-planning-guide-"));
    try {
      fs.mkdirSync(path.join(workspacePath, ".cowork"));
      fs.writeFileSync(
        path.join(workspacePath, "AGENTS.md"),
        "# Project\nPlan fixture project rule.",
      );
      fs.writeFileSync(
        path.join(workspacePath, ".cowork/DESIGN.md"),
        "# Design\nPlan fixture design rule.",
      );
      const executor = createPlanExecutor({
        content: [
          {
            type: "text",
            text: '{"description":"Plan","steps":[{"id":"1","description":"Inspect the dashboard"}]}',
          },
        ],
      });
      executor.workspace.path = workspacePath;
      executor.task.title = "Improve the dashboard UI";
      executor.task.prompt = executor.task.rawPrompt = "Improve the dashboard UI.";
      executor.resolveMemoryInjectionForPrompt = async () => resolveMemoryInjection({});
      executor.canReadWorkspacePath = () => true;
      await executor.createPlan();
      const request = executor.createMessageWithTimeout.mock.calls[0][0];
      expect(String(request.system).split("Plan fixture project rule.")).toHaveLength(2);
      expect(String(request.system).split("Plan fixture design rule.")).toHaveLength(2);
      expect(
        executor.systemPromptBlocks.some((block: Any) =>
          block.stableKey.startsWith("project_guidance:"),
        ),
      ).toBe(true);
    } finally {
      fs.rmSync(workspacePath, { recursive: true, force: true });
    }
  });

  it("adds the game brief once, its budget and the game planning hints only for a game task", async () => {
    const workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-planning-game-"));
    const planResponse = {
      content: [
        {
          type: "text",
          text: '{"description":"Plan","steps":[{"id":"1","description":"Make the jump playable"}]}',
        },
      ],
    };
    try {
      fs.mkdirSync(path.join(workspacePath, ".cowork"));
      fs.writeFileSync(path.join(workspacePath, "project.godot"), "[application]\n");
      fs.writeFileSync(
        path.join(workspacePath, ".cowork/GAME.md"),
        "# Game brief\n\n## The game\n- Engine: Godot 4.3\n\n## Core loop\n- Key choice: cliff or bridge\n",
      );
      const spy = vi.spyOn(QueryOrchestrator.prototype, "buildExecutionPrompt");
      const run = async (title: string, domain: string) => {
        const executor = createPlanExecutor(planResponse);
        executor.workspace.path = workspacePath;
        executor.task.title = title;
        executor.task.prompt = executor.task.rawPrompt = `${title}.`;
        executor.task.agentConfig = { taskDomain: domain };
        executor.resolveMemoryInjectionForPrompt = async () => resolveMemoryInjection({});
        executor.canReadWorkspacePath = () => true;
        await executor.createPlan();
        return {
          system: String(executor.createMessageWithTimeout.mock.calls[0][0].system),
          params: spy.mock.calls[spy.mock.calls.length - 1]![0] as Any,
        };
      };
      const game = await run("Fix the jump in my game", "code");
      const plain = await run("Write the quarterly report", "writing");
      expect(game.system.split("### Game brief (")).toHaveLength(2);
      expect(game.system).toContain("GAME TASK PLANNING:");
      expect(game.system).toContain("two recorded takes from the same start");
      expect(plain.system).not.toContain("### Game brief (");
      expect(plain.system).not.toContain("GAME TASK PLANNING:");
      expect(game.params.gameBriefContext).toBeTruthy();
      expect(plain.params.gameBriefContext).toBeUndefined();
      expect(game.params.totalBudgetTokens - plain.params.totalBudgetTokens).toBe(
        GAME_BRIEF_SECTION_TOKENS,
      );
    } finally {
      vi.restoreAllMocks();
      fs.rmSync(workspacePath, { recursive: true, force: true });
    }
  });

  it("has an agent of a Studio crew read the project's files first and answer its crew last", async () => {
    const plan = async (seat: boolean) => {
      const executor = createPlanExecutor({
        content: [
          {
            type: "text",
            text: '{"description":"Plan","steps":[{"id":"1","description":"Read"}]}',
          },
        ],
      });
      executor.toolRegistry.hasStudioSeat = () => seat;
      await executor.createPlan();
      return String(executor.createMessageWithTimeout.mock.calls[0][0].system);
    };
    const crew = await plan(true);
    expect(crew).toContain("CREW SEAT PLANNING");
    expect(crew).toContain("Never invent a name.");
    expect(crew).toContain("answer every question an agent asked you");
    // The general rules and the answer's format still fit beside it.
    expect(crew).toContain("Return ONLY a JSON object");
    expect(await plan(false)).not.toContain("CREW SEAT PLANNING");
  });

  it("keeps the planning rules and JSON contract with a large tool and skill catalog", async () => {
    const response = {
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [
        {
          type: "text",
          text: '{"description":"Fix","steps":[{"id":"1","description":"Fix the parser"}]}',
        },
      ],
    };
    const executor = createPlanExecutor(response);

    await executor.createPlan();

    const system = String(executor.createMessageWithTimeout.mock.calls[0][0].system);
    expect(system).toContain("PLANNING RULES:");
    expect(system).toContain("Include one final verification step");
    expect(system).toContain("Return ONLY a JSON object");
    expect(system).toContain('"steps": [');
    // Every tool stays visible to the planner, at least by name.
    expect(system).toContain("catalog_tool_0");
    expect(system).toContain(`catalog_tool_${TOOL_COUNT - 1}`);
    expect(system).toContain("skill-0");
  });
});
