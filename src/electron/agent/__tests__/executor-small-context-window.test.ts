import { describe, expect, it, vi } from "vitest";

import { ContextManager, estimateTokens, estimateToolSchemaTokens } from "../context-manager";
import { TaskExecutor } from "../executor";

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn().mockReturnValue("/tmp"),
  },
}));

vi.mock("../../settings/personality-manager", () => ({
  PersonalityManager: {
    getPersonalityPrompt: vi.fn().mockReturnValue(""),
    getIdentityPrompt: vi.fn().mockReturnValue(""),
  },
}));

vi.mock("../../memory/MemoryService", () => ({
  MemoryService: {},
}));

function tool(name: string, description: string, padding = 0) {
  return {
    name,
    description: `${description} ${"detail ".repeat(padding)}`.trim(),
    input_schema: {
      type: "object",
      properties: { path: { type: "string", description: "Workspace-relative path." } },
    },
  };
}

/** An executor around a 16K local window, the setup the report used (Ollama num_ctx 16384). */
function createSmallWindowExecutor(): Any {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  const step = {
    id: "step-1",
    description: "Create release assets spreadsheet plus summary document",
    status: "in_progress",
  };
  executor.task = {
    id: "task-1",
    title: "Release assets report",
    prompt: "Make an XLSX spreadsheet of release assets plus a DOCX summary document.",
    agentConfig: {},
  };
  executor.plan = { description: "Report", steps: [step] };
  executor.currentStepId = step.id;
  executor.lastUserMessage = "";
  executor.lastAssistantOutput = null;
  executor.toolUsageCounts = new Map();
  executor.turnSuccessfulToolUsageCounts = new Map();
  executor.logTag = "[Executor:test]";
  executor.getExecutionTaskPrompt = () => executor.task.prompt;
  executor.resolveStepExecutionContract = () => ({
    requiredTools: new Set(["create_spreadsheet"]),
  });
  executor.contextManager = new ContextManager("qwen3:8b", { contextWindowLimit: () => 16_384 });
  // About the size of the execution system prompt in the report (4.3K estimated tokens).
  executor.systemPrompt = "You are CoWork OS. ".repeat(1_074);
  return executor;
}

describe("small local context windows", () => {
  it("leaves the reported step enough room for its retained context", () => {
    const executor = createSmallWindowExecutor();
    // A file-producing step offers about 14K tokens of tool definitions.
    const tools = Array.from({ length: 50 }, (_, index) =>
      tool(`tool_${index}`, "A tool used by file-producing steps.", 130),
    );
    expect(estimateToolSchemaTokens(tools)).toBeGreaterThan(13_000);
    executor.getAvailableTools = () => tools;

    const systemAndTools = executor.estimateSystemAndToolTokens();
    const conversation = executor.contextManager.getAvailableTokens(systemAndTools);

    expect(estimateTokens(executor.systemPrompt)).toBeGreaterThan(4_200);
    // The reported run had 2,044 tokens for 2,863 tokens of retained context.
    expect(conversation).toBeGreaterThanOrEqual(2_863);
  });

  it("offers at most the window's tool-definition limit, keeping the step's tools", () => {
    const executor = createSmallWindowExecutor();
    const tools = [
      tool("schedule_task", "Schedule a reminder or recurring job.", 3_600),
      tool("read_file", "Read a file from a workspace."),
      tool("generate_video", "Generate a video clip from a prompt.", 3_600),
      tool("create_spreadsheet", "Create an Excel spreadsheet (.xlsx) with sheets.", 80),
      tool("android_phone_dispatch", "Send an action to a paired phone.", 3_600),
      tool("create_document", "Create a Word document (.docx) or PDF document.", 120),
    ];
    const limit = executor.getOfferedToolSchemaTokenLimit();
    expect(limit).toBe(
      executor.contextManager.getToolSchemaBudget(estimateTokens(executor.systemPrompt)).offered,
    );
    expect(estimateToolSchemaTokens(tools)).toBeGreaterThan(limit);

    const offered = executor.applyContextToolBudget(tools, limit) as Any[];

    expect(offered.map((candidate) => candidate.name)).toEqual([
      "read_file",
      "create_spreadsheet",
      "create_document",
    ]);
    expect(estimateToolSchemaTokens(offered)).toBeLessThanOrEqual(limit);
  });

  it("keeps a tool the person names even when it scores low", () => {
    const executor = createSmallWindowExecutor();
    executor.lastUserMessage = "Use generate_video for the teaser.";
    const tools = [
      tool("generate_video", "Generate a video clip from a prompt.", 400),
      tool("create_document", "Create a Word document (.docx) or PDF document.", 400),
      tool("create_spreadsheet", "Create an Excel spreadsheet (.xlsx).", 400),
    ];

    const offered = executor.applyContextToolBudget(
      tools,
      estimateToolSchemaTokens([tools[0], tools[2]]),
    ) as Any[];

    expect(offered.map((candidate) => candidate.name)).toEqual([
      "generate_video",
      "create_spreadsheet",
    ]);
  });

  it("keeps Skill while one of the project's own skills fits", () => {
    const executor = createSmallWindowExecutor();
    const saved = {
      id: "release-report",
      name: "Release assets report",
      description: "When a report of release assets is asked for.",
      source: "workspace",
    };
    executor.getSkillLoader = () => ({ listModelInvocableSkills: () => [saved] });
    const tools = [
      tool("create_document", "Create a Word document (.docx) or PDF document.", 400),
      tool("create_spreadsheet", "Create an Excel spreadsheet (.xlsx).", 400),
      tool("Skill", "Load instructions.", 500),
    ];
    const limit = estimateToolSchemaTokens([tools[1], tools[2]]);
    const offered = () =>
      (executor.applyContextToolBudget(tools, limit) as Any[]).map((candidate) => candidate.name);

    expect(offered()).toEqual(["create_spreadsheet", "Skill"]);
    saved.source = "bundled";
    expect(offered()).toEqual(["create_document", "create_spreadsheet"]);
  });
});
