/**
 * Tests for step failure/verification behavior in TaskExecutor.executeStep
 */

import { CitationTracker } from "../citation/CitationTracker";
import { FileTools } from "../tools/file-tools";
import { testToolAttemptStore } from "./helpers/tool-attempt-store";
import { GENERATED_HANDOFF_STEP_DESCRIPTION } from "../executor-verification-repair-utils";
import { AGENT_DISPATCH_STEP_DESCRIPTION } from "../../../shared/generated-plan-steps";
import { FinishHookGate, MAX_FINISH_HOOK_ROUNDS } from "../executor-finish-hooks";
import { describe, it, expect, vi, beforeAll, afterAll, afterEach, beforeEach } from "vitest";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import { checkpointCrashRoundTrip } from "../../../../tests/helpers/checkpoint-crash-roundtrip";
import { AwaitingUserInputError, CANVAS_EXPORT_STEP_DESCRIPTION, TaskExecutor } from "../executor";
import type { LLMMessage, LLMResponse } from "../llm";
import {
  FileOperationTracker,
  ToolCallDeduplicator,
  ToolFailureTracker,
} from "../executor-helpers";
import { fromOpenAICompatibleResponse } from "../llm/openai-compatible";
import { ContextCapacityExhaustedError } from "../runtime/SessionRuntime";
import { PictureConsentCards } from "../picture-consent-cards";
import {
  PICTURE_CHANGED_MESSAGE,
  PictureConsentRefusedError,
  picturePathMessage,
} from "../sub-agent-picture-question";
import { ToolRegistry } from "../tools/registry";
import { VisionTools } from "../tools/vision-tools";
import { LLMProviderFactory } from "../llm/provider-factory";
import { normalizeToolOutcome, projectToolResult } from "../runtime/tool-outcome";
import { createTimelineEmitter } from "../timeline-emitter";
import { resolveMemoryInjection } from "../../memory/MemoryInjectionPolicy";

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

function toolUseResponse(name: string, input: Record<string, Any>): LLMResponse {
  return {
    stopReason: "tool_use",
    content: [
      {
        type: "tool_use",
        id: `tool-${name}`,
        name,
        input,
      },
    ],
  };
}

function multiToolUseResponse(
  calls: Array<{ name: string; input: Record<string, Any> }>,
): LLMResponse {
  return {
    stopReason: "tool_use",
    content: calls.map((call, index) => ({
      type: "tool_use" as const,
      id: `tool-${index}-${call.name}`,
      name: call.name,
      input: call.input,
    })),
  };
}

const factualAnswers = [
  [
    "Which export formats does this plan support?",
    "The plan only supports CSV. PDF is not supported.",
  ],
  ["How can I create a PDF with this plan?", "The plan only supports CSV. PDF is not supported."],
  ["Can this plan create a PDF?", "The plan only supports CSV. PDF is not supported."],
  ["Explain the instruction “Create a PDF report named export.pdf.”", "It asks for a PDF export."],
  ["Do not create a PDF. Which formats are available?", "The plan only supports CSV."],
  ["Que formatos este plano suporta?", "O plano só permite CSV. PDF não está disponível."],
  ["Hangi biçimler destekleniyor?", "Plan yalnızca CSV'yi destekliyor. PDF desteklenmiyor."],
  ["Quote the limitation as written.", "The guide says “I cannot run this in this environment.”"],
] as const;
const unsupportedActionAnswers = [
  ...factualAnswers.map(([, answer]) => answer),
  "# Export options\n## Constraints\n" + "Only CSV is supported. PDF is not supported. ".repeat(24),
];

function textResponse(text: string): LLMResponse {
  return {
    stopReason: "end_turn",
    content: [
      {
        type: "text",
        text,
      },
    ],
  };
}

function applyExecutorFieldDefaults(executor: Any): void {
  const store = testToolAttemptStore();
  executor.daemon.getToolAttemptRepository = () => store;
  executor.testRunObserved = false;
  executor.executionToolRunObserved = false;
  executor.executionToolAttemptObserved = false;
  executor.executionToolLastError = "";
  executor.allowExecutionWithoutShell = false;
  executor.totalToolCallCount = 0;
  executor.webSearchToolCallCount = 0;
  executor.webSearchMode = "live";
  executor.webSearchMaxUsesPerTask = 8;
  executor.webSearchMaxUsesPerStep = 3;
  executor.webSearchAllowedDomains = [];
  executor.webSearchBlockedDomains = [];
  executor.toolSemanticsV2Enabled = true;
  executor.mutationEvidenceV2Enabled = true;
  executor.providerRetryV2Enabled = true;
  executor.mutationLoopStopV2Enabled = true;
  executor.planCompletedEffectively = false;
  executor.cancelled = false;
  executor.cancelReason = null;
  executor.paused = false;
  executor.taskCompleted = false;
  executor.waitingForUserInput = false;
  executor.workspacePreflightAcknowledged = false;
  executor.lastPauseReason = null;
  executor.conversationHistory = [];
  executor.systemPrompt = "";
  executor.recoveryRequestActive = false;
  executor.capabilityUpgradeRequested = false;
  executor.toolResultMemory = [];
  executor.toolUsageCounts = new Map();
  executor.toolUsageEventsSinceDecay = 0;
  executor.toolSelectionEpoch = 0;
  executor.lastAssistantOutput = null;
  executor.lastNonVerificationOutput = null;
  executor.filesReadTracker = new Map();
  executor.artifactMutationLedger = Object.create(null);
  executor.stepContractReconciliationLedger = Object.create(null);
  executor.reliabilityContractReconciliationV3Enabled = true;
  executor.reliabilityStepMutationDedupeV3Enabled = true;
  executor.reliabilityBrowserChecklistV3Enabled = true;
  executor.currentStepId = null;
  executor.lastRecoveryFailureSignature = "";
  executor.recoveredFailureStepIds = new Set();
  executor.budgetConstrainedFailedStepIds = new Set();
  executor.nonBlockingVerificationFailedStepIds = new Set();
  executor.blockingVerificationFailedStepIds = new Set();
  executor.crossStepToolFailures = new Map();
  executor.dispatchedMentionedAgents = false;
  executor.lastAssistantText = null;
  executor.lastPreCompactionFlushAt = 0;
  executor.lastPreCompactionFlushTokenCount = 0;
  executor.observedOutputTokensPerSecond = null;
  executor.journalIntervalHandle = undefined;
  executor.journalEntryCount = 0;
  executor.pendingFollowUps = [];
  executor._suppressNextUserMessageEvent = false;
  executor.planRevisionCount = 0;
  executor.maxPlanRevisions = 5;
  executor.totalInputTokens = 0;
  executor.totalOutputTokens = 0;
  executor.totalCost = 0;
  executor.usageOffsetInputTokens = 0;
  executor.usageOffsetOutputTokens = 0;
  executor.usageOffsetCost = 0;
  executor.iterationCount = 0;
  executor.globalTurnCount = 0;
  executor.maxGlobalTurns = 100;
  executor.turnSoftLandingReserve = 2;
  executor.budgetSoftLandingInjected = false;
  executor.llmCallSequence = 0;
  executor.softDeadlineTriggered = false;
  executor.wrapUpRequested = false;
  executor.logTag = "[Executor:test]";
}

function createExecutorWithStubs(responses: LLMResponse[], toolResults: Record<string, Any>) {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  const fallbackTextResponse =
    [...responses]
      .reverse()
      .find(
        (response) =>
          response?.stopReason === "end_turn" &&
          Array.isArray(response?.content) &&
          response.content.some((block: Any) => block?.type === "text"),
      ) || null;

  executor.task = {
    id: "task-1",
    title: "Test Task",
    prompt: "Test prompt",
    createdAt: Date.now() - 1000,
  };
  executor.workspace = {
    id: "workspace-1",
    path: "/tmp",
    permissions: { read: true, write: true, delete: true, network: true, shell: true },
  };
  executor.daemon = {
    logEvent: vi.fn(),
    getTaskEvents: vi.fn().mockReturnValue([]),
    updateTask: vi.fn(),
    failTask: vi.fn().mockReturnValue(true),
    updateTaskStatus: vi.fn(),
  };
  applyExecutorFieldDefaults(executor);
  executor.contextManager = {
    compactMessagesWithMeta: vi.fn((messages: Any) => ({
      messages,
      meta: {
        availableTokens: 1_000_000,
        originalTokens: 0,
        truncatedToolResults: { didTruncate: false, count: 0, tokensAfter: 0 },
        removedMessages: { didRemove: false, count: 0, tokensAfter: 0, messages: [] },
        kind: "none",
      },
    })),
    getContextUtilization: vi.fn().mockReturnValue({ utilization: 0 }),
    getAvailableTokens: vi.fn().mockReturnValue(1_000_000),
  };
  executor.checkBudgets = vi.fn();
  executor.updateTracking = vi.fn();
  executor.getAvailableTools = vi.fn().mockReturnValue([
    { name: "run_command", description: "", input_schema: { type: "object", properties: {} } },
    { name: "glob", description: "", input_schema: { type: "object", properties: {} } },
    { name: "read_file", description: "", input_schema: { type: "object", properties: {} } },
    { name: "parse_document", description: "", input_schema: { type: "object", properties: {} } },
    { name: "read_pdf_visual", description: "", input_schema: { type: "object", properties: {} } },
    { name: "list_directory", description: "", input_schema: { type: "object", properties: {} } },
    { name: "get_file_info", description: "", input_schema: { type: "object", properties: {} } },
    { name: "system_info", description: "", input_schema: { type: "object", properties: {} } },
    { name: "web_search", description: "", input_schema: { type: "object", properties: {} } },
    { name: "web_fetch", description: "", input_schema: { type: "object", properties: {} } },
    { name: "write_file", description: "", input_schema: { type: "object", properties: {} } },
    { name: "create_document", description: "", input_schema: { type: "object", properties: {} } },
    {
      name: "generate_document",
      description: "",
      input_schema: { type: "object", properties: {} },
    },
    {
      name: "create_spreadsheet",
      description: "",
      input_schema: { type: "object", properties: {} },
    },
    {
      name: "generate_spreadsheet",
      description: "",
      input_schema: { type: "object", properties: {} },
    },
    {
      name: "create_presentation",
      description: "",
      input_schema: { type: "object", properties: {} },
    },
    {
      name: "generate_presentation",
      description: "",
      input_schema: { type: "object", properties: {} },
    },
    { name: "create_diagram", description: "", input_schema: { type: "object", properties: {} } },
    { name: "edit_file", description: "", input_schema: { type: "object", properties: {} } },
  ]);
  executor.handleCanvasPushFallback = vi.fn();
  executor.getToolTimeoutMs = vi.fn().mockReturnValue(1000);
  executor.checkFileOperation = vi.fn().mockReturnValue({ blocked: false });
  executor.recordFileOperation = vi.fn();
  executor.fileOperationTracker = {
    getKnowledgeSummary: vi.fn().mockReturnValue(""),
    getCreatedFiles: vi.fn().mockReturnValue([]),
  };
  executor.toolFailureTracker = {
    isDisabled: vi.fn().mockReturnValue(false),
    getLastError: vi.fn().mockReturnValue(""),
    recordSuccess: vi.fn(),
    recordFailure: vi.fn().mockReturnValue(false),
  };
  executor.toolCallDeduplicator = {
    checkDuplicate: vi.fn().mockReturnValue({ isDuplicate: false }),
    recordCall: vi.fn(),
    resetMutationHistoryForNewStep: vi.fn(),
  };
  executor.toolResultMemoryLimit = 8;
  executor.toolRegistry = {
    executeTool: vi.fn(async (name: string) => {
      if (name in toolResults) return toolResults[name];
      return { success: true };
    }),
  };
  executor.toolExecutionCoordinator = {
    executeTool: vi.fn(async (name: string, input: Any) => {
      const result = await executor.toolRegistry.executeTool(name, input);
      return {
        result,
        durationMs: 0,
        resultJson: JSON.stringify(result),
        envelope: undefined,
        policyTrace: undefined,
      };
    }),
  };
  executor.callLLMWithRetry = vi.fn().mockImplementation(async () => {
    const response = responses.shift();
    if (!response && fallbackTextResponse) {
      return fallbackTextResponse;
    }
    if (!response) {
      throw new Error("No more LLM responses configured");
    }
    return response;
  });
  executor.abortController = new AbortController();

  return executor as TaskExecutor & {
    daemon: { logEvent: ReturnType<typeof vi.fn>; updateTaskStatus: ReturnType<typeof vi.fn> };
    toolRegistry: { executeTool: ReturnType<typeof vi.fn> };
  };
}

function createExecutorWithLLMHandler(handler: (messages: Any[]) => LLMResponse) {
  const executor = Object.create(TaskExecutor.prototype) as Any;

  executor.task = {
    id: "task-1",
    title: "Today F1 news",
    prompt: "Search for the latest Formula 1 news from today and summarize.",
    createdAt: Date.now() - 1000,
  };
  executor.workspace = {
    id: "workspace-1",
    path: "/tmp",
    permissions: { read: true, write: true, delete: true, network: true, shell: true },
  };
  executor.daemon = {
    logEvent: vi.fn(),
    getTaskEvents: vi.fn().mockReturnValue([]),
    updateTask: vi.fn(),
    updateTaskStatus: vi.fn(),
  };
  applyExecutorFieldDefaults(executor);
  executor.contextManager = {
    compactMessagesWithMeta: vi.fn((messages: Any) => ({
      messages,
      meta: {
        availableTokens: 1_000_000,
        originalTokens: 0,
        truncatedToolResults: { didTruncate: false, count: 0, tokensAfter: 0 },
        removedMessages: { didRemove: false, count: 0, tokensAfter: 0, messages: [] },
        kind: "none",
      },
    })),
    getContextUtilization: vi.fn().mockReturnValue({ utilization: 0 }),
    getAvailableTokens: vi.fn().mockReturnValue(1_000_000),
  };
  executor.checkBudgets = vi.fn();
  executor.updateTracking = vi.fn();
  executor.getAvailableTools = vi.fn().mockReturnValue([]);
  executor.handleCanvasPushFallback = vi.fn();
  executor.getToolTimeoutMs = vi.fn().mockReturnValue(1000);
  executor.checkFileOperation = vi.fn().mockReturnValue({ blocked: false });
  executor.recordFileOperation = vi.fn();
  executor.fileOperationTracker = {
    getKnowledgeSummary: vi.fn().mockReturnValue(""),
    getCreatedFiles: vi.fn().mockReturnValue([]),
  };
  executor.toolFailureTracker = {
    isDisabled: vi.fn().mockReturnValue(false),
    getLastError: vi.fn().mockReturnValue(""),
    recordSuccess: vi.fn(),
    recordFailure: vi.fn().mockReturnValue(false),
  };
  executor.toolCallDeduplicator = {
    checkDuplicate: vi.fn().mockReturnValue({ isDuplicate: false }),
    recordCall: vi.fn(),
    resetMutationHistoryForNewStep: vi.fn(),
  };
  executor.toolResultMemoryLimit = 8;
  executor.toolRegistry = {
    executeTool: vi.fn(async () => ({ success: true })),
  };
  executor.toolExecutionCoordinator = {
    executeTool: vi.fn(async (name: string, input: Any) => {
      const result = await executor.toolRegistry.executeTool(name, input);
      return {
        result,
        durationMs: 0,
        resultJson: JSON.stringify(result),
        envelope: undefined,
        policyTrace: undefined,
      };
    }),
  };
  executor.provider = {
    createMessage: vi.fn(async (args: Any) => handler(args.messages)),
  };
  executor.callLLMWithRetry = vi.fn().mockImplementation(async (requestFn: Any) => {
    return requestFn();
  });
  executor.abortController = new AbortController();

  return executor as TaskExecutor & {
    daemon: { logEvent: ReturnType<typeof vi.fn> };
  };
}

const HONEST_PICTURE_ANSWER = "I could not look at the pages. The text of the report is complete.";

/**
 * Makes the executor a sub-agent in a workspace with an open picture card. The offered tools, the
 * wait and the card are the registry's own code; the rules only know whether consent was saved.
 */
function openPictureCard(child: Any) {
  const cards = new PictureConsentCards();
  const open = () =>
    cards.open("workspace-1", () => "parent", "data_export", {
      tool: "read_pdf_visual",
      permissionPrompt: { suggestedActions: [{ action: "allow_workspace", scopes: [{}] }] },
    });
  const close = open();
  let saved = false;
  const allTools = child.getAvailableTools();
  child.task.parentTaskId = "parent";
  const registry = child.toolRegistry;
  const real = ToolRegistry.prototype as Any;
  Object.assign(registry, {
    taskId: child.task.id,
    workspace: { id: "workspace-1", permissions: { accessApprovalPolicy: "never" } },
    daemon: {
      pictureConsentCards: cards,
      getRootTaskId: () => "parent",
      getTaskById: async () => child.task,
      evaluateToolPermission: async () => ({ decision: saved ? "allow" : "ask" }),
      couldRuleAllowTool: async () => false,
    },
    unreachableTools: new Set(),
    heldPictureTools: new Set(),
    withheldPictureTools: new Set(),
    pictureCardsVersion: 0,
    pictureWaitMs: 0,
    pictureWaits: 0,
    pictureConsentCards: real.pictureConsentCards,
    pictureRootTaskId: real.pictureRootTaskId,
    wasPictureDeclined: real.wasPictureDeclined,
    canAskAboutPicture: real.canAskAboutPicture,
    outsideTimeLimits: real.outsideTimeLimits,
    withoutPictureTime: real.withoutPictureTime,
    pictureHeldUpMs: real.pictureHeldUpMs,
    picturePathProblem: async () => undefined,
    hasOwnPictureCard: real.hasOwnPictureCard,
    refreshUnreachableTools: real.refreshUnreachableTools,
    refreshForPictureCards: real.refreshForPictureCards,
    isPictureToolHeld: real.isPictureToolHeld,
    isPictureToolWithheld: real.isPictureToolWithheld,
    pictureConsentWaitMs: real.pictureConsentWaitMs,
    waitForPictureConsent: real.waitForPictureConsent,
    getTools: () => allTools.filter((tool: Any) => !registry.unreachableTools.has(tool.name)),
    executeTool: vi.fn(async (name: string) => {
      if (name === "read_pdf_visual" && !saved)
        throw new Error('Tool "read_pdf_visual" blocked by policy');
      return { success: true, text: "A page" };
    }),
  });
  child.getAvailableTools = registry.getTools;
  return {
    answer: (label: "Always allow" | "Deny") => {
      saved = label === "Always allow";
      close();
    },
    openAnother: open,
    waiting: () => vi.waitFor(() => expect(cards.isWaiting(child.task.id)).toBe(true)),
  };
}

const lookAtPages = () =>
  multiToolUseResponse(
    ["1", "2", "3"].map((pages) => ({
      name: "read_pdf_visual",
      input: { path: "report.pdf", pages },
    })),
  );

describe("a sub-agent's step while a picture consent card is open", () => {
  function createLookingChild(responses: LLMResponse[], requiredTools?: string[]) {
    const child = createExecutorWithStubs(responses, {}) as Any;
    const step: Any = {
      id: "look",
      description: "Check how the pages look",
      kind: "primary",
      status: "pending",
      requiredTools,
    };
    child.plan = { description: "Plan", steps: [step] };
    return { child, step, card: openPictureCard(child) };
  }

  it("runs every call after Always allow, outside the tool's own time limit", async () => {
    const { child, step, card } = createLookingChild(
      [lookAtPages(), textResponse("The pages look right.")],
      ["read_pdf_visual"],
    );
    const run = child.executeStep(step);
    await card.waiting();
    // The tool may take one second; the person takes longer.
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(child.toolRegistry.executeTool).not.toHaveBeenCalled();
    card.answer("Always allow");
    await run;
    expect(child.toolRegistry.executeTool).toHaveBeenCalledTimes(3);
    expect(step.status, String(step.error)).toBe("completed");
  });

  it.each([
    ["", undefined],
    [", also when the plan requires the tool", ["read_pdf_visual"]],
  ])("finishes with an honest answer when no consent came%s", async (_name, requiredTools) => {
    const { child, step, card } = createLookingChild(
      [lookAtPages(), textResponse(HONEST_PICTURE_ANSWER)],
      requiredTools,
    );
    const run = child.executeStep(step);
    await card.waiting();
    card.answer("Deny");
    await run;
    expect(child.toolRegistry.executeTool).not.toHaveBeenCalled();
    expect(step.status, String(step.error)).toBe("completed");
    expect(JSON.stringify(child.conversationHistory).match(/could not check/g)).toHaveLength(3);
  });

  it.each([
    ["calls the tool", [lookAtPages(), textResponse(HONEST_PICTURE_ANSWER)]],
    ["answers without it", [textResponse(HONEST_PICTURE_ANSWER)]],
  ])("finishes when the card closes while the model %s", async (_name, responses) => {
    const { child, step, card } = createLookingChild(responses, ["read_pdf_visual"]);
    const respond = child.callLLMWithRetry;
    child.callLLMWithRetry = vi.fn(async (...args: Any[]) => {
      card.answer("Deny");
      return respond(...args);
    });
    await child.executeStep(step);
    expect(child.toolRegistry.executeTool).not.toHaveBeenCalled();
    expect(step.status, String(step.error)).toBe("completed");
  });

  it("does not require the refused tool again when another card opens", async () => {
    const { child, step, card } = createLookingChild(
      [lookAtPages(), textResponse(HONEST_PICTURE_ANSWER)],
      ["read_pdf_visual"],
    );
    const respond = child.callLLMWithRetry;
    let requests = 0;
    child.callLLMWithRetry = vi.fn(async (...args: Any[]) => {
      if (++requests === 2) card.openAnother();
      return respond(...args);
    });
    const run = child.executeStep(step);
    await card.waiting();
    card.answer("Deny");
    await run;
    expect(requests).toBe(2);
    expect(step.status, String(step.error)).toBe("completed");
  });

  it("finishes with an honest answer when the call itself asked and got no consent", async () => {
    const { child, step } = createLookingChild(
      [lookAtPages(), textResponse(HONEST_PICTURE_ANSWER)],
      ["read_pdf_visual"],
    );
    // No card is open; the registry's own question (picture-consent-wait.test.ts) was declined.
    child.toolRegistry.waitForPictureConsent = async () => true;
    child.toolRegistry.executeTool.mockImplementation(async () => {
      throw new PictureConsentRefusedError();
    });
    await child.executeStep(step);
    expect(child.toolRegistry.executeTool).toHaveBeenCalledTimes(3);
    expect(step.status, String(step.error)).toBe("completed");
    expect(JSON.stringify(child.conversationHistory).match(/could not check/g)).toHaveLength(3);
  });

  it.each([
    ["changed while its card was open", PICTURE_CHANGED_MESSAGE],
    ["has a wrong path", picturePathMessage("page.pdf", "there is no such file")],
  ])("calls the required tool again for a picture that %s", async (_name, message) => {
    const look = () =>
      multiToolUseResponse([{ name: "read_pdf_visual", input: { path: "a.pdf" } }]);
    const { child, step } = createLookingChild(
      [look(), look(), textResponse("The pages look right.")],
      ["read_pdf_visual"],
    );
    child.toolRegistry.waitForPictureConsent = async () => true;
    child.toolRegistry.executeTool.mockRejectedValueOnce(new Error(message));
    child.toolRegistry.executeTool.mockResolvedValueOnce({ success: true, text: "A page" });
    await child.executeStep(step);
    expect(child.toolRegistry.executeTool).toHaveBeenCalledTimes(2);
    expect(step.status, String(step.error)).toBe("completed");
  });

  it("still requires a planned tool that is available and was not used", async () => {
    const { child, step, card } = createLookingChild(
      [textResponse(HONEST_PICTURE_ANSWER)],
      ["read_pdf_visual"],
    );
    card.answer("Always allow");
    await child.executeStep(step).catch(() => undefined);
    expect(step.status).toBe("failed");
    expect(step.error).toContain("Missing successful calls for: read_pdf_visual");
  });
});

describe("TaskExecutor executeStep failure handling", () => {
  let executor: ReturnType<typeof createExecutorWithStubs>;
  let originalConsoleLog: typeof console.log;
  let originalConsoleError: typeof console.error;

  beforeAll(() => {
    originalConsoleLog = console.log;
    originalConsoleError = console.error;
    console.log = () => {};
    console.error = () => {};
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ["Call the video generation tool and capture the returned job ID.", "completed"],
    ["Use the video generation tool to generate a short video and save clip.mp4.", "failed"],
  ] as const)(
    "distinguishes an accepted request from a saved video for %s",
    async (description, expected) => {
      const { VideoTools } = await import("../tools/video-tools");
      const runtime = createExecutorWithStubs(
        [
          toolUseResponse("generate_video", { provider: "gemini", prompt: "A sailboat at dusk" }),
          textResponse(
            expected === "completed" ? "The submitted video has job ID job-12." : "Saved clip.mp4.",
          ),
        ],
        {
          generate_video: {
            success: false,
            pending: true,
            status: "queued",
            provider: "gemini",
            jobId: "job-12",
          },
        },
      ) as Any;
      runtime.getAvailableTools = () => VideoTools.getToolDefinitions();
      const step: Any = { id: "video", description, status: "pending" };
      await runtime.executeStep(step);
      expect(step.status, String(step.error)).toBe(expected);
      expect(runtime.recordFileOperation).not.toHaveBeenCalled();
      expect([...runtime.daemon.getToolAttemptRepository().rows.values()]).toMatchObject([
        { toolName: "generate_video", status: "unknown", reason: "awaiting_receipt" },
      ]);
    },
  );

  it("keeps a video job pollable through the executor and records only the final local download", async () => {
    const { VideoTools } = await import("../tools/video-tools");
    const { ToolExecutionCoordinator } = await import("../runtime/ToolExecutionCoordinator");
    const { LLMProviderFactory } = await import("../llm/provider-factory");
    const { DatabaseManager } = await import("../../database/schema");
    const { WorkspaceStore, TaskStore } = await import("../../database/repositories");
    const { ToolAttemptRepository } = await import("../../database/repository-facades");
    const pinnedTransport = await import("../../security/pinned-fetch");
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "video-receipt-step-")));
    const manager = new DatabaseManager({ dbPath: path.join(dir, "test.db") });
    const provider = "openai-compatible";
    const jobId = "job-567";
    const poll = { provider, jobId, filename: "clip.mp4" };
    const settings = vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      videoGeneration: {
        defaultProvider: provider,
        openaiCompatible: {
          apiKey: "fake",
          baseUrl: "https://video.example.com/v1",
          model: "test",
        },
      },
    } as never);
    const runningPolls = 6;
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ id: jobId, status: "queued" }));
    for (let i = 0; i < runningPolls; i++) {
      fetch.mockResolvedValueOnce(Response.json({ id: jobId, status: "running" }));
    }
    fetch
      .mockResolvedValueOnce(Response.json({ id: jobId, status: "completed" }))
      .mockResolvedValueOnce(
        new Response(Uint8Array.from([0, 0, 0, 12, 102, 116, 121, 112, 105, 115, 111, 109])),
      );
    vi.stubGlobal("fetch", fetch);
    const mediaFetch = vi.spyOn(pinnedTransport, "pinnedFetch").mockImplementation(fetch);
    try {
      const description =
        "Use the video generation tool to generate a short video and save clip.mp4.";
      const workspace = new WorkspaceStore(manager.getDatabase()).create("Video", dir, {
        read: true,
        write: true,
        delete: false,
        network: true,
        shell: false,
      });
      const task = new TaskStore(manager.getDatabase()).create({
        title: "Video",
        prompt: description,
        workspaceId: workspace.id,
        status: "executing",
      });
      const store = new ToolAttemptRepository(manager.getDatabase());
      const runtime = createExecutorWithStubs(
        [
          toolUseResponse("generate_video", { provider, prompt: "A sailboat at dusk" }),
          ...Array.from({ length: runningPolls + 1 }, () =>
            toolUseResponse("get_video_generation_job", poll),
          ),
          textResponse("Saved the completed video to clip.mp4."),
        ],
        {},
      ) as Any;
      runtime.workspace = workspace;
      runtime.task = task;
      runtime.daemon.getToolAttemptRepository = () => store;
      runtime.fileOperationTracker = new FileOperationTracker();
      runtime.recordFileOperation = (TaskExecutor.prototype as Any).recordFileOperation;
      runtime.toolCallDeduplicator = new ToolCallDeduplicator();
      runtime.getAvailableTools = () => VideoTools.getToolDefinitions();
      const video = new VideoTools(workspace, runtime.daemon, task.id, () => runtime.toolAttempts);
      runtime.toolExecutionCoordinator = new ToolExecutionCoordinator({
        executeToolWithRuntime: async (name: string, input: Any, context: Any) => ({
          result:
            name === "generate_video"
              ? await video.generateVideo(input, context.toolAttempt)
              : await video.getVideoGenerationJob(input, context),
        }),
      } as never);
      const step: Any = {
        id: "video",
        description,
        outputs: ["clip.mp4"],
        requiredTools: ["generate_video"],
        status: "pending",
      };
      await runtime.executeStep(step);
      expect(fetch).toHaveBeenCalledTimes(runningPolls + 3);
      expect(
        runtime.daemon.logEvent.mock.calls.filter(([, type]: Any[]) => type === "tool_error"),
      ).toEqual([]);
      expect(step.status, String(step.error)).toBe("completed");
      const results = runtime.conversationHistory.flatMap((message: Any) =>
        Array.isArray(message.content)
          ? message.content.filter((part: Any) => part.type === "tool_result")
          : [],
      );
      expect(results).toHaveLength(runningPolls + 2);
      for (const result of results.slice(0, -1)) {
        expect(result.is_error).toBe(false);
        expect(result.content).toContain(jobId);
        expect(result.content).toContain(provider);
      }
      const outputPath = path.join(dir, "clip.mp4");
      expect(fs.existsSync(outputPath)).toBe(true);
      expect(runtime.fileOperationTracker.getCreatedFiles()).toEqual([outputPath]);
      expect(await store.listForTask(task.id)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            toolName: "generate_video",
            status: "completed",
            resolution: "job_receipt",
          }),
          expect.objectContaining({
            toolName: "write_file",
            target: outputPath,
            status: "completed",
          }),
        ]),
      );
    } finally {
      mediaFetch.mockRestore();
      settings.mockRestore();
      vi.unstubAllGlobals();
      manager.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps retry budgets finite when a retry callback omits its attempt number", () => {
    const executor = createExecutorWithStubs([], {});
    const timeout = (executor as Any).getRetryTimeoutMs(120_000, undefined, false, 8_192);
    const tokenCap = (executor as Any).applyRetryTokenCap(16_000, undefined, 120_000, false);

    // An 8K text budget needs more than the 120 s base at the fallback throughput.
    expect(timeout).toBeGreaterThanOrEqual(120_000);
    expect(timeout).toBeLessThanOrEqual(600_000);
    expect(Number.isFinite(timeout)).toBe(true);
    expect(Number.isFinite(tokenCap)).toBe(true);
    expect(tokenCap).toBeGreaterThan(0);
  });

  afterAll(() => {
    console.log = originalConsoleLog;
    console.error = originalConsoleError;
  });

  it("recognizes a missing future output probe without masking source or permission failures", () => {
    executor = createExecutorWithStubs([], {});
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-future-artifact-"));
    const sourcePath = path.join(tempDir, "meeting-notes.txt");
    const outputPath = path.join(tempDir, "action-items.md");
    (executor as Any).workspace.path = tempDir;
    (executor as Any).task = {
      id: "task-future-artifact",
      title: `Create ${outputPath}`,
      prompt: `Read ${sourcePath} and create ${outputPath}. Leave ${sourcePath} unchanged.`,
      createdAt: Date.now() - 1000,
    };
    (executor as Any).plan = {
      steps: [
        {
          id: "future-artifact-step",
          description: `Extract the action items from ${sourcePath}.`,
          status: "pending",
        },
      ],
    };

    const contract = { mode: "analysis_only", requiresMutation: false };
    try {
      expect(
        (executor as Any).getExpectedUnmaterializedArtifactProbe(
          (executor as Any).plan.steps[0],
          contract,
          "get_file_info",
          { path: outputPath },
          `Failed to get file info: ENOENT: no such file or directory, stat '${outputPath}'`,
        ),
      ).toEqual({ path: outputPath, tool: "get_file_info" });

      expect(
        (executor as Any).getExpectedUnmaterializedArtifactProbe(
          (executor as Any).plan.steps[0],
          contract,
          "get_file_info",
          { path: sourcePath },
          `Failed to get file info: ENOENT: no such file or directory, stat '${sourcePath}'`,
        ),
      ).toBeNull();

      expect(
        (executor as Any).getExpectedUnmaterializedArtifactProbe(
          (executor as Any).plan.steps[0],
          contract,
          "get_file_info",
          { path: outputPath },
          `Failed to get file info: EACCES: permission denied, stat '${outputPath}'`,
        ),
      ).toBeNull();
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("reconciles a no-file-changes summary when the requested output was created", () => {
    executor = createExecutorWithStubs([], {});
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-summary-output-"));
    (executor as Any).workspace.path = tempDir;
    (executor as Any).fileOperationTracker.getCreatedFiles = vi
      .fn()
      .mockReturnValue([path.join(tempDir, "action-items.md")]);

    try {
      expect(
        (executor as Any).reconcileSummaryWithWorkspaceOutputs(
          "No file changes were necessary; the source remains unchanged.",
        ),
      ).toBe("Created the output file `action-items.md`; the source remains unchanged.");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("keeps the step failed when run_command fails even if a direct completion text follows", async () => {
    executor = createExecutorWithStubs(
      [toolUseResponse("run_command", { command: "exit 1" }), textResponse("done")],
      {
        run_command: { success: false, exitCode: 1 },
      },
    );

    const step: Any = { id: "1", description: "Execute a command", status: "pending" };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("failed");
    expect(step.error).toBeDefined();
  });

  it.each(factualAnswers)(
    "accepts a factual answer without artificial tool use for %s",
    async (question, answer) => {
      executor = createExecutorWithStubs([textResponse(answer)], {});
      Object.assign((executor as Any).task, { title: "Export options", prompt: question });
      const step: Any = { id: "facts", description: question, status: "pending" };
      await (executor as Any).executeStep(step);
      expect(step.status, String(step.error)).toBe("completed");
      expect(executor.toolRegistry.executeTool).not.toHaveBeenCalled();
    },
  );

  it.each(unsupportedActionAnswers)(
    "requires a PDF even if the answer contains limitations %#",
    async (answer) => {
      executor = createExecutorWithStubs([textResponse(answer)], {});
      const prompt = "Create a PDF report named export.pdf.";
      Object.assign((executor as Any).task, { title: "Export", prompt });
      const step: Any = { id: "pdf", description: prompt, status: "pending" };
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("failed");
      expect(step.error).not.toMatch(/limitation statement/i);
    },
  );

  it("ends the step on a provider safety refusal instead of re-asking until the loop budget", async () => {
    executor = createExecutorWithStubs([], {});
    // Exercise the real retry path so the provider outcome is classified.
    executor.callLLMWithRetry = (TaskExecutor.prototype as Any).callLLMWithRetry;
    const createMessageWithTimeout = vi.fn().mockResolvedValue({
      content: [{ type: "text", text: "" }],
      stopReason: "refusal",
      usage: { inputTokens: 10, outputTokens: 0 },
    });
    (executor as Any).createMessageWithTimeout = createMessageWithTimeout;

    const step: Any = { id: "1", description: "Summarize the findings", status: "pending" };
    let thrown: Any;
    try {
      await (executor as Any).executeStep(step);
    } catch (error) {
      thrown = error;
    }

    expect(createMessageWithTimeout).toHaveBeenCalledTimes(1);
    expect(String(thrown?.message || step.error)).toMatch(/declined/i);
  });

  it("retries a truncated tool call instead of failing the step on the first max_tokens", async () => {
    const truncatedWrite: LLMResponse = {
      stopReason: "max_tokens",
      content: [
        { type: "text", text: "Writing the notes now." },
        {
          type: "tool_use",
          id: "t1",
          name: "write_file",
          input: { path: "notes.md", content: "# Notes\npartial" },
        },
      ],
    };
    executor = createExecutorWithStubs(
      [
        truncatedWrite,
        toolUseResponse("write_file", { path: "notes.md", content: "# Notes\nshort" }),
        textResponse("Saved the notes to notes.md."),
      ],
      {},
    );
    const step: Any = { id: "1", description: "Write notes.md", status: "pending" };

    await (executor as Any).executeStep(step);

    expect(step.status).not.toBe("failed");
    expect((executor as Any).callLLMWithRetry).toHaveBeenCalledTimes(3);
    // The truncated call never ran; only the re-issued write did.
    const writes = (executor as Any).toolRegistry.executeTool.mock.calls.filter(
      ([name]: [string]) => name === "write_file",
    );
    expect(writes).toHaveLength(1);
    expect(writes[0][1]).toMatchObject({ content: "# Notes\nshort" });
  });

  it("does not claim repeated recovery attempts when a truncation cannot be retried", async () => {
    executor = createExecutorWithStubs(
      [{ stopReason: "max_tokens", content: [{ type: "text", text: "partial" }] }],
      {},
    );
    (executor as Any).getRemainingTurnBudget = vi.fn().mockReturnValue(0);
    const step: Any = { id: "1", description: "Summarize the findings", status: "pending" };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("failed");
    expect(String(step.error)).toContain("output token limit");
    expect(String(step.error)).not.toMatch(/\(\d+ recovery attempts\)/);
  });

  it("fails before provider dispatch when retained context exceeds the hard budget", async () => {
    executor = createExecutorWithStubs([textResponse("provider must not run")], {});
    const contextError = new ContextCapacityExhaustedError({
      phase: "step",
      contextLabel: "step:context-overflow",
      availableTokens: 100,
      tokensBefore: 240,
      tokensAfter: 220,
    });
    const prepareMessages = vi
      .spyOn(executor as Any, "prepareMessagesForTurnIteration")
      .mockRejectedValue(contextError);
    const providerRequest = (executor as Any).callLLMWithRetry;
    const step: Any = {
      id: "context-overflow",
      description: "Answer using the retained task context",
      status: "pending",
    };

    await expect((executor as Any).executeStep(step)).rejects.toBe(contextError);

    expect(prepareMessages).toHaveBeenCalledTimes(1);
    expect(providerRequest).not.toHaveBeenCalled();
    expect(step.status).toBe("failed");
    expect(step.error).toBe(contextError.message);
  });

  it("returns a direct completion response after duplicate non-idempotent tool calls are blocked", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("run_command", { command: "echo test" }),
        textResponse("Completed with existing context after duplicate tool call was blocked."),
      ],
      {},
    );
    (executor as Any).toolCallDeduplicator.checkDuplicate = vi.fn().mockReturnValue({
      isDuplicate: true,
      reason: "duplicate_call",
      cachedResult: null,
    });

    const step: Any = { id: "1b", description: "Execute command once", status: "pending" };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("completed");
    expect(step.error).toBeUndefined();
  });

  it.each([
    {
      kind: "rate_limit",
      reason: "rate_limit_exceeded",
      usage: { duplicatesBlocked: 0, rateLimitBlocked: 1 },
      hint: "per-minute call limit",
    },
    {
      kind: "exact",
      reason: "duplicate_call",
      usage: { duplicatesBlocked: 1, rateLimitBlocked: 0 },
      hint: "duplicate call loop",
    },
  ])("reports and counts a blocked call as $reason", async (expected) => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("web_fetch", { url: "https://example.com/entry/21" }),
        textResponse("Summarized the entries already fetched."),
      ],
      {},
    );
    const runtime = executor as Any;
    runtime.duplicatesBlockedCount = 0;
    runtime.rateLimitBlockedCount = 0;
    runtime.toolCallDeduplicator.checkDuplicate = vi.fn().mockReturnValue({
      isDuplicate: true,
      kind: expected.kind,
      reason: "Blocked for the test.",
    });
    const step: Any = { id: "fetch", description: "Look up the entries", status: "pending" };

    await runtime.executeStep(step);

    const blocks = runtime.daemon.logEvent.mock.calls.filter(
      (call: Any[]) => call[1] === "tool_blocked",
    );
    expect(blocks.map((call: Any[]) => call[2])).toEqual([
      expect.objectContaining({ tool: "web_fetch", reason: expected.reason }),
    ]);
    expect(runtime.getBudgetUsage()).toMatchObject(expected.usage);

    const history = JSON.stringify(runtime.conversationHistory);
    expect(history).toContain(expected.hint);
    // Once stale, the refusal is dropped from context whichever kind it was.
    expect(history).not.toContain('"suggestion"');
    expect(history).toContain("pruned");
  });

  it("suggests write_file as the fallback when create_document is unavailable for html output", () => {
    executor = createExecutorWithStubs([], {});

    const alternatives = (executor as Any).getUnavailableToolAlternatives(
      "create_document",
      { filename: "index.html" },
      new Set(["write_file", "read_file"]),
    );

    expect(alternatives).toEqual(["write_file"]);
  });

  it("allows a short direct-result final step after a prior successful run_command step", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("run_command", { command: "echo hello world" }),
        textResponse("Captured stdout."),
        textResponse("hello world"),
      ],
      {
        run_command: { success: true, stdout: "hello world\n", stderr: "", exitCode: 0 },
      },
    );

    const step1: Any = {
      id: "cmd-1",
      description: "Execute `echo hello world`.",
      status: "pending",
    };
    const step2: Any = {
      id: "cmd-2",
      description: "Return the result directly.",
      status: "pending",
    };
    (executor as Any).plan = { description: "Plan", steps: [step1, step2] };

    await (executor as Any).executeStep(step1);
    await (executor as Any).executeStep(step2);

    expect(step1.status).toBe("completed");
    expect(step2.status).toBe("completed");
    expect(String(step2.error || "")).toBe("");
  });

  it("allows one duplicate-bypass mutation attempt for mutation-required steps", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("write_file", {
          path: "script.js",
          content: "console.log('timeline');\n",
        }),
        textResponse("Implemented rendering logic."),
      ],
      {},
    );
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-dup-bypass-"));
    (executor as Any).workspace.path = tempDir;
    (executor as Any).toolCallDeduplicator.checkDuplicate = vi
      .fn()
      .mockReturnValue({ isDuplicate: true, reason: "duplicate_call" });
    (executor as Any).toolRegistry.executeTool = vi.fn(async (name: string, input: Any) => {
      if (name === "write_file") {
        const filePath = path.resolve(tempDir, String(input?.path || "script.js"));
        fs.writeFileSync(filePath, String(input?.content || ""), "utf8");
        return { success: true, path: "script.js" };
      }
      return { success: true };
    });

    const step: Any = {
      id: "dup-bypass-step",
      description: "Implement horizontal timeline rendering in `script.js`.",
      status: "pending",
    };

    try {
      await (executor as Any).executeStep(step);
      expect(step.status, String(step.error || "")).toBe("completed");
      expect((executor as Any).daemon.logEvent).toHaveBeenCalledWith(
        "task-1",
        "mutation_duplicate_bypass_applied",
        expect.objectContaining({
          stepId: "dup-bypass-step",
          tool: "write_file",
        }),
      );
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("blocks create_document for watch-skip recommendation prompts and continues with a text answer", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("create_document", {
          filename: "Dan_Koe_Video_Review.docx",
          format: "docx",
          content: [{ type: "paragraph", text: "placeholder" }],
        }),
        textResponse(
          "Watch it only if you want to improve your creator-economy positioning; otherwise skip it.",
        ),
      ],
      {},
    );
    (executor as Any).task.title = "Video review";
    (executor as Any).task.prompt =
      "Transcribe this YouTube video and create a document so I can review it, then tell me if I should watch it.";

    const step: Any = {
      id: "watch-skip-1",
      description: "Transcribe and decide watchability",
      status: "pending",
    };

    await (executor as Any).executeStep(step);

    expect(step.status, String(step.error || "")).toBe("completed");
    expect(executor.daemon.logEvent).toHaveBeenCalledWith(
      "task-1",
      "tool_blocked",
      expect.objectContaining({
        tool: "create_document",
        reason: "watch_skip_recommendation_task",
      }),
    );
    expect(executor.toolRegistry.executeTool).not.toHaveBeenCalled();
  });

  it("does not reference follow-up lock state when step tool calls are soft-blocked by turn budget", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("web_search", { query: "latest tech earnings" }),
        textResponse("Using current evidence only."),
      ],
      {},
    );
    (executor as Any).guardrailPhaseAEnabled = true;
    (executor as Any).getRemainingTurnBudget = vi.fn().mockReturnValue(0);
    (executor as Any).crossStepToolFailures = new Map();
    (executor as Any).pendingFollowUps = [];

    const step: Any = {
      id: "step-turn-budget",
      description: "Search for source links",
      status: "pending",
    };

    await expect((executor as Any).executeStep(step)).resolves.toBeUndefined();
    expect(String(step.error || "")).not.toContain("followUpToolCallsLocked");
  });

  it("fails fast after repeated policy-blocked tool-only turns with no text output", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("web_search", { query: "first blocked call" }),
        toolUseResponse("web_search", { query: "second blocked call" }),
        toolUseResponse("web_search", { query: "third blocked call" }),
      ],
      {},
    );
    (executor as Any).guardrailPhaseAEnabled = true;
    (executor as Any).getRemainingTurnBudget = vi.fn().mockReturnValue(0);
    (executor as Any).crossStepToolFailures = new Map();
    (executor as Any).pendingFollowUps = [];

    const step: Any = {
      id: "step-blocked-loop",
      description: "Find sources",
      status: "pending",
    };

    await expect((executor as Any).executeStep(step)).resolves.toBeUndefined();
    expect(step.status).toBe("failed");
    expect(String(step.error || "")).toContain("repeated tool-only turns");
  });

  it("marks verification step failed when no new image is found", async () => {
    const oldTimestamp = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    executor = createExecutorWithStubs(
      [toolUseResponse("glob", { pattern: "**/*.{png,jpg,jpeg,webp}" }), textResponse("checked")],
      {
        glob: {
          success: true,
          matches: [{ path: "old.png", modified: oldTimestamp }],
        },
      },
    );

    const step: Any = {
      id: "2",
      description: "Verify: Confirm the generated image file exists and report the result",
      status: "pending",
    };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("failed");
    expect(step.error).toContain("no newly generated image");
  });

  it("uses browser_session verification for in-browser UI checks even when mission images are mentioned", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("browser_navigate", { url: "http://localhost:3000" }),
        toolUseResponse("browser_get_content", {}),
        textResponse("OK"),
      ],
      {
        browser_navigate: { success: true, url: "http://localhost:3000" },
        browser_get_content: { success: true, content: "<html>timeline</html>" },
      },
    );
    (executor as Any).getAvailableTools = vi.fn().mockReturnValue([
      {
        name: "browser_navigate",
        description: "",
        input_schema: { type: "object", properties: {} },
      },
      {
        name: "browser_get_content",
        description: "",
        input_schema: { type: "object", properties: {} },
      },
      { name: "read_file", description: "", input_schema: { type: "object", properties: {} } },
    ]);

    const step: Any = {
      id: "verify-browser-session",
      description:
        "Final verification: test the site in-browser to confirm smooth horizontal scrolling, working toggles, and correctly sourced mission images.",
      status: "pending",
    };

    expect((executor as Any).resolveVerificationModeForStep(step)).toBe("browser_session");
    await (executor as Any).executeStep(step);

    expect(step.status).toBe("completed");
    expect(String(step.error || "")).toBe("");
  });

  it.each([
    ["Open index.html in the browser and verify the buttons work.", true, "completed"],
    ["Open index.html in the browser and verify the buttons work.", false, "failed"],
    ["Test the site in-browser at http://localhost:3000 and verify it.", true, "failed"],
  ])("lets the page preview stand in for the browser: %s (%s)", async (description, ok, status) => {
    executor = createExecutorWithStubs(
      [toolUseResponse("preview_web_page", { path: "index.html" }), textResponse("OK")],
      { preview_web_page: { success: ok, note: "Rendered index.html. Visible text: Add" } },
    );
    (executor as Any).getAvailableTools = vi.fn().mockReturnValue([
      {
        name: "preview_web_page",
        description: "",
        input_schema: { type: "object", properties: {} },
      },
    ]);
    const step: Any = { id: "verify-page", kind: "verification", description, status: "pending" };

    expect((executor as Any).resolveVerificationModeForStep(step)).toBe("browser_session");
    await (executor as Any).executeStep(step);
    expect(step.status, String(step.error)).toBe(status);
  });

  it("does not require create_directory for root-file scaffold steps", () => {
    executor = createExecutorWithStubs([], {});

    const step: Any = {
      id: "root-scaffold",
      description:
        "Create the project scaffold in the workspace: add/overwrite index.html, styles.css, and script.js with a minimal layout.",
      status: "pending",
    };

    const contract = (executor as Any).resolveStepExecutionContract(step);
    expect(Array.from(contract.requiredTools)).toContain("write_file");
    expect(Array.from(contract.requiredTools)).not.toContain("create_directory");
  });

  it("does not infer folder creation from a macOS absolute file path", () => {
    executor = createExecutorWithStubs([], {});

    const step: Any = {
      id: "temp-file",
      description:
        "Create `/var/folders/ts/session/qa-file-roundtrip.md` with exactly three lines.",
      status: "pending",
    };

    const contract = (executor as Any).resolveStepExecutionContract(step);
    expect(Array.from(contract.requiredTools)).toContain("write_file");
    expect(Array.from(contract.requiredTools)).not.toContain("create_directory");
  });

  it("does not infer a separate edit from a negated pre-write modification constraint", () => {
    executor = createExecutorWithStubs([], {});
    const step: Any = {
      id: "delayed-shell-write",
      description:
        "Wait 3 seconds, then run `sleep 3 && printf %s MARKER > qa-shell-write-contract.txt`. After the command completes, use `read_file` to read the file. Do not create or modify it before the wait.",
      status: "pending",
    };

    const contract = (executor as Any).resolveStepExecutionContract(step);

    expect(Array.from(contract.requiredTools)).toContain("write_file");
    expect(Array.from(contract.requiredTools)).not.toContain("edit_file");
  });

  // Live 2026-10-19 (task e17e79b3): the step only read a pack reference outside
  // the workspace, yet a bootstrap stub appeared at "Support/cowork-os/...".
  it("keeps a step that reads an absolute path with spaces read-only", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    const packFile =
      "/Users/alex/Library/Application Support/cowork-os/extensions/unity/skills/implement-in-app-purchases/references/pre-check.md";
    const step: Any = {
      id: "read-pack-reference",
      description: `Read the skill instructions and ${packFile}, check repository status, and scan existing purchasing integrations to resolve the required implementation route before reading other references or changing files.`,
      status: "pending",
    };

    const contract = (executor as Any).resolveStepExecutionContract(step);

    expect(contract.mode).toBe("analysis_only");
    expect(contract.requiresMutation).toBe(false);
    expect(contract.requiresArtifactEvidence).toBe(false);
    expect(Array.from(contract.requiredTools)).not.toContain("write_file");
    expect(contract.targetPaths).toEqual([packFile]);
  });

  // Live 2026-10-19 (task 34ca9a3e): the contract forced a write and the model
  // appended a blank line to ProjectSettings/ProjectVersion.txt.
  it("does not require a write for an inspection step that names project files", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    const step: Any = {
      id: "inspect-project",
      description:
        "Inspect Git status, ProjectSettings/ProjectVersion.txt, Packages/manifest.json, and existing purchase, wallet, save, UI, and test code under Assets to identify the Unity version and integration points without overwriting uncommitted changes.",
      status: "pending",
    };

    const contract = (executor as Any).resolveStepExecutionContract(step);

    expect(contract.mode).toBe("analysis_only");
    expect(contract.requiresMutation).toBe(false);
    expect(Array.from(contract.requiredTools)).not.toContain("write_file");
    expect(Array.from(contract.requiredTools)).not.toContain("edit_file");

    const editStep: Any = {
      ...step,
      id: "edit-manifest",
      description:
        "Inspect ProjectSettings/ProjectVersion.txt and update Packages/manifest.json to add com.unity.purchasing.",
    };
    expect((executor as Any).resolveStepExecutionContract(editStep).mode).toBe("mutation_required");
  });

  it("treats existing files a question names as inputs, not write targets", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-ws-"));
    fs.writeFileSync(path.join(workspaceDir, "README.md"), "# Project\n");
    fs.writeFileSync(path.join(workspaceDir, "notes.txt"), "- ship the sidebar\n");
    (executor as Any).workspace.path = workspaceDir;
    (executor as Any).task.title = "Read my project files";
    (executor as Any).task.prompt = "Tell me what's in README.md and notes.txt.";
    const explain: Any = {
      id: "explain",
      status: "pending",
      description: "Explain what README.md covers",
    };
    const pullOut: Any = {
      id: "pull-out",
      status: "pending",
      description: "Go through notes.txt and pull out action items",
    };
    const newFile: Any = {
      id: "new",
      status: "pending",
      description: "Explain the plan in plan.md",
    };
    (executor as Any).plan = { description: "Read files", steps: [explain, pullOut, newFile] };

    try {
      expect((executor as Any).stepRequiresArtifactEvidence(explain)).toBe(false);
      expect((executor as Any).resolveStepExecutionContract(explain).mode).not.toBe(
        "mutation_required",
      );
      expect((executor as Any).resolveStepExecutionContract(pullOut).mode).not.toBe(
        "mutation_required",
      );
      // A file that does not exist yet is still a deliverable.
      expect((executor as Any).stepRequiresArtifactEvidence(newFile)).toBe(true);

      // A request that asks for a change keeps the write contract.
      (executor as Any).task.prompt = "Clean up README.md.";
      expect((executor as Any).stepRequiresArtifactEvidence(explain)).toBe(true);
    } finally {
      fs.rmSync(workspaceDir, { recursive: true, force: true });
    }
  });

  // Live 2026-11-09: "Count the lines in notes.txt" in a folder without the file made the
  // only step "mutation_required" with write_file on notes.txt, so the model created it.
  it("does not require a write to count what a file holds", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-ws-"));
    (executor as Any).workspace.path = workspaceDir;
    (executor as Any).task.title = "Count the lines in notes.txt";
    (executor as Any).task.prompt = "Count the lines in notes.txt";
    const count: Any = { id: "1", status: "pending", description: "Count the lines in notes.txt" };
    (executor as Any).plan = { description: "Execute task", steps: [count] };

    try {
      const contract = (executor as Any).resolveStepExecutionContract(count);
      expect(contract.mode).not.toBe("mutation_required");
      expect(Array.from(contract.requiredTools)).not.toContain("write_file");

      const write: Any = {
        id: "1",
        status: "pending",
        description: "Count the lines in notes.txt and write the total to count.md",
      };
      (executor as Any).plan = { description: "Execute task", steps: [write] };
      expect((executor as Any).resolveStepExecutionContract(write).mode).toBe("mutation_required");
    } finally {
      fs.rmSync(workspaceDir, { recursive: true, force: true });
    }
  });

  it("never bootstraps a stub for a write target outside the workspace", async () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-ws-"));
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork outside-"));
    // Even broad workspace grants never authorize implicit scaffolding.
    (executor as Any).workspace.path = workspaceDir;
    (executor as Any).workspace.permissions.unrestrictedFileAccess = true;
    const escapedName = `${path.basename(workspaceDir)}-escaped.md`;
    const escapedFile = path.join(path.dirname(workspaceDir), escapedName);
    const outsideFile = path.join(outsideDir, "Application Support", "notes.md");
    const step: Any = {
      id: "write-outside",
      description: `Write the findings to ${outsideFile}.`,
      status: "pending",
    };

    try {
      const contract = (executor as Any).resolveStepExecutionContract(step);
      expect(contract.targetPaths).toEqual([outsideFile]);
      await (executor as Any).executeStep(step);
      expect(fs.readdirSync(workspaceDir)).toEqual([]);
      expect(fs.readdirSync(outsideDir)).toEqual([]);
      expect(fs.existsSync(escapedFile)).toBe(false);
    } finally {
      fs.rmSync(workspaceDir, { recursive: true, force: true });
      fs.rmSync(outsideDir, { recursive: true, force: true });
      fs.rmSync(escapedFile, { force: true });
    }
  });

  it("does not turn a read-only guardrail step into a required file mutation", () => {
    executor = createExecutorWithStubs([], {});
    const step: Any = {
      id: "read-only-guardrail",
      description: "Do not create, modify, move, delete, or access any other file or directory.",
      status: "pending",
    };

    const contract = (executor as Any).resolveStepExecutionContract(step);

    expect(contract.mode).toBe("analysis_only");
    expect(contract.requiresMutation).toBe(false);
    expect(Array.from(contract.requiredTools)).not.toContain("delete_file");
    expect(Array.from(contract.requiredTools)).not.toContain("write_file");
  });

  it("drops a prohibition-only plan step while keeping executable analysis steps", () => {
    executor = createExecutorWithStubs([], {});
    const analysisStep: Any = {
      id: "verify-files",
      description: "Read both named CSV files and compare their totals.",
      status: "pending",
    };
    const guardrailStep: Any = {
      id: "do-not-write",
      description: "Do not create, modify, move, delete, or access any other file or directory.",
      status: "pending",
    };

    expect((executor as Any).dropNonExecutablePlanSteps([analysisStep, guardrailStep])).toEqual([
      analysisStep,
    ]);
  });

  it("requires rename_file without an unrelated write_file for rename-and-move steps", () => {
    executor = createExecutorWithStubs([], {});

    const step: Any = {
      id: "rename-files",
      description:
        "Rename each file to a clean, descriptive filename and move it into its appropriate category folder.",
      status: "pending",
    };

    const contract = (executor as Any).resolveStepExecutionContract(step);
    expect(contract.mode).toBe("mutation_required");
    expect(Array.from(contract.requiredTools)).toContain("rename_file");
    expect(Array.from(contract.requiredTools)).not.toContain("write_file");
    expect(contract.requiresArtifactEvidence).toBe(false);
  });

  it("completes a rename-and-move step after rename_file succeeds", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("rename_file", {
          oldPath: "inbox/meeting notes copy.txt",
          newPath: "inbox/meetings/meeting-notes.txt",
        }),
        textResponse("Renamed and moved the file."),
      ],
      { rename_file: { success: true } },
    );
    (executor as Any).getAvailableTools = vi.fn().mockReturnValue([
      {
        name: "rename_file",
        description: "",
        input_schema: { type: "object", properties: {} },
      },
    ]);

    const step: Any = {
      id: "rename-and-move",
      description: "Rename the file and move it into the meetings category folder.",
      status: "pending",
    };

    await (executor as Any).executeStep(step);

    expect(step.status, String(step.error || "")).toBe("completed");
    expect((executor as Any).callLLMWithRetry).toHaveBeenCalledTimes(2);
  });

  it("requires create_directory for ordinary folder-creation steps", () => {
    executor = createExecutorWithStubs([], {});

    const step: Any = {
      id: "create-category-folders",
      description: "Create category folders inside inbox as needed.",
      outputs: [],
      requiredTools: ["create_directory"],
      status: "pending",
    };

    const contract = (executor as Any).resolveStepExecutionContract(step);
    expect(contract.mode).toBe("mutation_required");
    expect(Array.from(contract.requiredTools)).toContain("create_directory");
    expect(Array.from(contract.requiredTools)).not.toContain("write_file");
  });

  it("passes browser-session final verification via deterministic checklist even when text is not OK", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("browser_navigate", { url: "http://localhost:3000" }),
        toolUseResponse("browser_get_content", {}),
        textResponse(
          "Browser session checks are complete: navigation succeeded, timeline container is visible, and toggle controls are present.",
        ),
      ],
      {
        browser_navigate: { success: true, url: "http://localhost:3000" },
        browser_get_content: {
          success: true,
          content:
            "<div id='timelineViewport'></div><div id='timelineTrack'></div><input id='whatIfToggle' type='checkbox' />",
        },
      },
    );
    (executor as Any).getAvailableTools = vi.fn().mockReturnValue([
      {
        name: "browser_navigate",
        description: "",
        input_schema: { type: "object", properties: {} },
      },
      {
        name: "browser_get_content",
        description: "",
        input_schema: { type: "object", properties: {} },
      },
    ]);

    const step: Any = {
      id: "verify-browser-checklist",
      description:
        "Final verification: test in-browser horizontal scroll, timeline track, and What If toggle behavior.",
      status: "pending",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };
    expect((executor as Any).resolveVerificationModeForStep(step)).toBe("browser_session");

    await (executor as Any).executeStep(step);

    expect(step.status, String(step.error || "")).toBe("completed");
    expect((executor as Any).daemon.logEvent).toHaveBeenCalledWith(
      "task-1",
      "verification_checklist_evaluated",
      expect.objectContaining({
        stepId: "verify-browser-checklist",
        passed: true,
      }),
    );
  });

  it("does not infer browser_session for file verification steps that only mention browser names", () => {
    executor = createExecutorWithStubs([], {});

    const step: Any = {
      id: "verify-markdown-browser-names",
      description:
        "Verify: confirm the target markdown file exists and contains the strings Browser and Microsoft Edge in the recommendations section.",
      status: "pending",
    };

    expect((executor as Any).resolveVerificationModeForStep(step)).toBe("artifact_file");
  });

  it("does not require a file when the verify step only forbids file writes", () => {
    executor = createExecutorWithStubs([], {});
    const step: Any = {
      id: "verify-native-no-files",
      description:
        "Verify: Confirm from a fresh observation of the same Calculator window that its final display equals 400, and confirm the action record contains only background native_app operations and no file-writing operations.",
      status: "pending",
    };
    expect((executor as Any).resolveVerificationModeForStep(step)).toBe("none");
    step.description = "Verify: confirm the report file exists and does not contain placeholders.";
    expect((executor as Any).resolveVerificationModeForStep(step)).toBe("artifact_file");
  });

  it.each([
    [
      "the PATH variable",
      "Verify: a new shell resolves sqlite3 on its PATH, sqlite3 executes a SQL query successfully, and running it produces gcov coverage data for the instrumented build.",
    ],
    [
      "JSON in a response",
      "Verify: confirm the saved model files exist and send objective valid and invalid POST requests to `http://127.0.0.1:5000/sentiment`, checking for the required JSON keys, numeric confidence values, and a 400 error response for invalid input.",
    ],
  ])("does not ask for a file when a check only mentions %s", async (_what, description) => {
    const runner = createExecutorWithStubs(
      [toolUseResponse("run_command", { command: "./check.sh" }), textResponse("OK")],
      { run_command: { success: true, stdout: "passed\n", stderr: "", exitCode: 0 } },
    ) as Any;
    const step: Any = { id: "verify", kind: "verification", description, status: "pending" };
    runner.plan = { description: "Check the result", steps: [step] };

    await runner.executeStep(step);

    expect(step.status, String(step.error || "")).toBe("completed");
  });

  it.each([
    "Verify: confirm the file path printed by the script is correct.",
    "Verify: confirm the results JSON was saved and has the required JSON keys.",
    "Verify: confirm the report file exists and the tool is on PATH.",
    "Verify: the JSON fields are present.",
    "Verify: confirm results.json fields match the API response.",
    "Verify: the exported JSON payload from the API exists.",
  ])("still asks for the file in: %s", (description) => {
    const runner = createExecutorWithStubs([], {}) as Any;
    const step = { id: "verify", kind: "verification", description, status: "pending" };
    expect(runner.resolveVerificationModeForStep(step)).toBe("artifact_file");
  });

  it("asks for the file when the plan saves the JSON that a response returned", () => {
    const runner = createExecutorWithStubs([], {}) as Any;
    const step = {
      id: "verify",
      kind: "verification",
      description: "Verify: the saved API response has the required JSON fields.",
      status: "pending",
    };
    const save = { id: "save", description: "Save it", outputs: ["out.json"], status: "completed" };
    runner.plan = { description: "Save the response", steps: [save, step] };
    expect(runner.resolveVerificationModeForStep(step)).toBe("artifact_file");
  });

  it("verifies inline CRM sections without interpreting the verb report as a file", async () => {
    const runner = createExecutorWithStubs([textResponse("OK")], {}) as Any;
    runner.task.prompt = runner.task.rawPrompt =
      "Prepare a Salesforce account brief. Answer in chat without creating files.";
    const step: Any = {
      id: "verify-brief",
      kind: "verification",
      description:
        "Verify that all requested sections (contacts/stakeholders, opportunities/deals, cases/issues, tasks/next actions) are present and report any unavailable or truncated sections with their record links.",
      status: "pending",
    };
    runner.plan = { description: "Account brief", steps: [step] };
    expect(runner.resolveVerificationModeForStep(step)).toBe("none");
    await runner.executeStep(step);
    expect(step.status, step.error).toBe("completed");
    expect(runner.toolRegistry.executeTool).not.toHaveBeenCalled();
    for (const description of [
      "Verify that the report exists and report missing sections.",
      "Verify that the CSV was saved, then report any missing records.",
      "Verify the report file is present and report results in chat.",
    ]) {
      expect(runner.resolveVerificationModeForStep({ ...step, description })).toBe("artifact_file");
    }
  });

  it("accepts artifact verification evidence from file inspection tools when step text is generic", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("get_file_info", { path: "inner_world.docx" }),
        toolUseResponse("read_file", { path: "inner_world.docx" }),
        textResponse("OK"),
      ],
      {
        get_file_info: { success: true, path: "inner_world.docx", size: 1234 },
        read_file: { success: true, path: "inner_world.docx", content: "The Quiet Atlas" },
      },
    );
    (executor as Any).fileOperationTracker = {
      getKnowledgeSummary: vi.fn().mockReturnValue(""),
      getCreatedFiles: vi.fn().mockReturnValue(["inner_world.docx"]),
    };

    const step: Any = {
      id: "verify-artifact-generic",
      description:
        "Verify completion: ensure file exists, is DOCX, content length matches short target (roughly 120–160 words), and report the final path to the user.",
      status: "pending",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("completed");
    expect(String(step.error || "")).toBe("");
  });

  it("accepts an unchanged target read in the immediately preceding step", async () => {
    const workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-prior-read-"));
    try {
      const targetPath = path.join(workspacePath, "marker.txt");
      fs.writeFileSync(targetPath, "POSTFIX_DELAYED_WRITE");
      const stat = fs.statSync(targetPath);
      executor = createExecutorWithStubs([textResponse("OK")], {});
      (executor as Any).workspace.path = workspacePath;
      (executor as Any).task.prompt = "Write marker.txt and read it back.";
      // Shell-created files need not appear in the file-operation tracker.
      (executor as Any).fileOperationTracker.getCreatedFiles.mockReturnValue([]);
      (executor as Any).filesReadTracker.set("marker.txt", {
        step: "write-and-read",
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
        fileSize: stat.size,
      });
      const step: Any = {
        id: "verify-marker",
        description: "Verify that the target file contains exactly `POSTFIX_DELAYED_WRITE`.",
        kind: "verification",
        status: "pending",
      };
      (executor as Any).plan = {
        description: "Plan",
        steps: [
          {
            id: "write-and-read",
            description: "Run `printf %s POSTFIX_DELAYED_WRITE > marker.txt` and read the file.",
            status: "completed",
          },
          step,
        ],
      };

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
    } finally {
      fs.rmSync(workspacePath, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32")(
    "reuses unchanged artifact read evidence across intervening verification steps and symlink paths",
    async () => {
      const workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-prior-read-chain-"));
      const aliasWorkspacePath = `${workspacePath}-alias`;
      try {
        const targetPath = path.join(workspacePath, "marker.txt");
        const aliasedTargetPath = path.join(aliasWorkspacePath, "marker.txt");
        fs.symlinkSync(workspacePath, aliasWorkspacePath, "dir");
        fs.writeFileSync(targetPath, "CROSS_STEP_OK");
        const stat = fs.statSync(targetPath);
        executor = createExecutorWithStubs([textResponse("OK")], {});
        (executor as Any).workspace.path = workspacePath;
        (executor as Any).task.prompt = "Create marker.txt and read it back.";
        (executor as Any).fileOperationTracker.getCreatedFiles.mockReturnValue([]);
        (executor as Any).filesReadTracker.set("marker.txt", {
          step: "tool_lane:step:read-file-call",
          sizeBytes: stat.size,
          mtimeMs: stat.mtimeMs,
          fileSize: stat.size,
        });
        const step: Any = {
          id: "verify-exact-text",
          description: "Verify that the file contains exactly `CROSS_STEP_OK`.",
          kind: "verification",
          status: "pending",
        };
        (executor as Any).plan = {
          description: "Plan",
          steps: [
            {
              id: "create-and-read",
              description: `Create ${targetPath} and read the file.`,
              status: "completed",
            },
            {
              id: "intermediate-check",
              description: `Confirm ${aliasedTargetPath} remains available.`,
              kind: "verification",
              status: "completed",
            },
            step,
          ],
        };

        await (executor as Any).executeStep(step);

        expect(step.status, String(step.error || "")).toBe("completed");
      } finally {
        fs.rmSync(aliasWorkspacePath, { force: true });
        fs.rmSync(workspacePath, { recursive: true, force: true });
      }
    },
  );

  it("rejects prior read evidence after the target changes", async () => {
    const workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-stale-read-"));
    try {
      const targetPath = path.join(workspacePath, "marker.txt");
      fs.writeFileSync(targetPath, "original");
      const stat = fs.statSync(targetPath);
      fs.writeFileSync(targetPath, "changed content");
      executor = createExecutorWithStubs([textResponse("OK")], {});
      (executor as Any).workspace.path = workspacePath;
      (executor as Any).task.prompt = "Write marker.txt and read it back.";
      (executor as Any).fileOperationTracker.getCreatedFiles.mockReturnValue([]);
      (executor as Any).filesReadTracker.set("marker.txt", {
        step: "write-and-read",
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
        fileSize: stat.size,
      });
      const step: Any = {
        id: "verify-marker",
        description: "Verify that the target file contains exactly `original`.",
        kind: "verification",
        status: "pending",
      };
      (executor as Any).plan = {
        description: "Plan",
        steps: [
          {
            id: "write-and-read",
            description: "Run `printf %s original > marker.txt` and read the file.",
            status: "completed",
          },
          step,
        ],
      };

      await (executor as Any).executeStep(step);

      expect(step.status).toBe("failed");
      expect(String(step.error || "")).toContain("expected artifact file evidence");
    } finally {
      fs.rmSync(workspacePath, { recursive: true, force: true });
    }
  });

  it("rejects an unchanged prior read whose bytes differ from explicit exact text", async () => {
    const workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-exact-read-"));
    try {
      const targetPath = path.join(workspacePath, "marker.txt");
      fs.writeFileSync(targetPath, "CROSS_STEP_OK\n");
      const stat = fs.statSync(targetPath);
      executor = createExecutorWithStubs([textResponse("OK")], {});
      (executor as Any).workspace.path = workspacePath;
      (executor as Any).task.prompt = "Write marker.txt and read it back.";
      (executor as Any).fileOperationTracker.getCreatedFiles.mockReturnValue([]);
      (executor as Any).filesReadTracker.set("marker.txt", {
        step: "write-and-read",
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
        fileSize: stat.size,
      });
      const step: Any = {
        id: "verify-marker",
        description: "Verify that the target file contains exactly `CROSS_STEP_OK`.",
        kind: "verification",
        status: "pending",
      };
      (executor as Any).plan = {
        description: "Plan",
        steps: [
          {
            id: "write-and-read",
            description: "Run `printf %s CROSS_STEP_OK > marker.txt` and read the file.",
            status: "completed",
          },
          step,
        ],
      };

      await (executor as Any).executeStep(step);

      expect(step.status).toBe("failed");
      expect(String(step.error || "")).toContain("requested exact text");
    } finally {
      fs.rmSync(workspacePath, { recursive: true, force: true });
    }
  });

  it("rejects an artifact that violates the user's exact line-count request", async () => {
    const workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-exact-lines-"));
    try {
      const targetPath = path.join(workspacePath, "qa-roundtrip.txt");
      fs.writeFileSync(targetPath, "CoWork OS task round-trip\n\nprofile-safe QA\n");
      const stat = fs.statSync(targetPath);
      const originalPrompt =
        "Use write_file to create qa-roundtrip.txt with exactly two lines: CoWork OS task round-trip, then profile-safe QA. Use read_file on the same path to verify it.";
      executor = createExecutorWithStubs([textResponse("OK")], {});
      (executor as Any).workspace.path = workspacePath;
      (executor as Any).task.prompt = originalPrompt;
      (executor as Any).task.rawPrompt = originalPrompt;
      (executor as Any).fileOperationTracker.getCreatedFiles.mockReturnValue([]);
      (executor as Any).filesReadTracker.set("qa-roundtrip.txt", {
        step: "create-file",
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
        fileSize: stat.size,
      });
      const step: Any = {
        id: "verify-qa-roundtrip",
        description: "Use read_file to verify qa-roundtrip.txt and report its exact contents.",
        kind: "verification",
        status: "pending",
      };
      (executor as Any).plan = {
        description: "Plan",
        steps: [
          {
            id: "create-file",
            description:
              "Create qa-roundtrip.txt with exactly two lines: 'CoWork OS task round-trip' followed by a blank line, then 'profile-safe QA'.",
            status: "completed",
          },
          step,
        ],
      };

      await (executor as Any).executeStep(step);

      expect(step.status).toBe("failed");
      expect(String(step.error || "")).toContain("has 3 lines; exactly 2 were requested");
    } finally {
      fs.rmSync(workspacePath, { recursive: true, force: true });
    }
  });

  it("accepts explicit exact text followed by one requested newline", async () => {
    const workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-exact-read-newline-"));
    try {
      const targetPath = path.join(workspacePath, "marker.txt");
      fs.writeFileSync(targetPath, "CROSS_STEP_OK\n");
      const stat = fs.statSync(targetPath);
      executor = createExecutorWithStubs([textResponse("OK")], {});
      (executor as Any).workspace.path = workspacePath;
      (executor as Any).task.prompt = "Write marker.txt and read it back.";
      (executor as Any).fileOperationTracker.getCreatedFiles.mockReturnValue([]);
      (executor as Any).filesReadTracker.set("marker.txt", {
        step: "write-and-read",
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
        fileSize: stat.size,
      });
      const step: Any = {
        id: "verify-marker-newline",
        description:
          "Verify that the target file contains exactly `CROSS_STEP_OK` followed by one newline.",
        kind: "verification",
        status: "pending",
      };
      (executor as Any).plan = {
        description: "Plan",
        steps: [
          {
            id: "write-and-read",
            description: "Run `printf 'CROSS_STEP_OK\\n' > marker.txt` and read the file.",
            status: "completed",
          },
          step,
        ],
      };

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
    } finally {
      fs.rmSync(workspacePath, { recursive: true, force: true });
    }
  });

  it("does not rewrite a verification OK response through the quality pass", async () => {
    const workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-verify-quality-"));
    try {
      fs.writeFileSync(path.join(workspacePath, "marker.txt"), "CLEAN_READ_OK");
      executor = createExecutorWithStubs([textResponse("OK")], {});
      (executor as Any).workspace.path = workspacePath;
      (executor as Any).task.prompt = "Verify marker.txt.";
      const qualityPass = vi.fn(async ({ response }: Any) => response);
      (executor as Any).maybeApplyQualityPasses = qualityPass;
      const step: Any = {
        id: "verify-marker-quality",
        description: "Read marker.txt and verify that it contains exactly `CLEAN_READ_OK`.",
        kind: "verification",
        status: "pending",
      };
      (executor as Any).plan = { description: "Plan", steps: [step] };

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
      expect(qualityPass).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
    } finally {
      fs.rmSync(workspacePath, { recursive: true, force: true });
    }
  });

  it("completes a final verification that answers WARN_NON_BLOCKING and keeps the warning", async () => {
    const workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-verify-warn-"));
    try {
      fs.writeFileSync(path.join(workspacePath, "meetup-budget.xlsx"), "PK");
      const warning =
        "WARN_NON_BLOCKING — meetup-budget.xlsx exists, but the amount cells use General format instead of euro formatting. Download: [meetup-budget.xlsx](meetup-budget.xlsx)";
      executor = createExecutorWithStubs([textResponse(warning)], {});
      (executor as Any).workspace.path = workspacePath;
      (executor as Any).task.prompt = "Create meetup-budget.xlsx and check the saved workbook.";
      const step: Any = {
        id: "verify-workbook-warn",
        description:
          "Verify the saved workbook meetup-budget.xlsx exists and uses euro formatting.",
        kind: "verification",
        status: "pending",
      };
      (executor as Any).plan = { description: "Plan", steps: [step] };

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
      expect((executor as Any).completionVerificationMetadata).toMatchObject({
        verificationOutcome: "warn_non_blocking",
      });
      expect(
        (executor as Any).applyVerificationOutcomeToTerminalStatus("ok", undefined).terminalStatus,
      ).toBe("partial_success");
    } finally {
      fs.rmSync(workspacePath, { recursive: true, force: true });
    }
  });

  it("replaces a denial of a created, existing file with its link in the final summary", () => {
    const workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-output-claims-"));
    try {
      fs.writeFileSync(path.join(workspacePath, "meetup-budget.xlsx"), "PK");
      fs.writeFileSync(path.join(workspacePath, "repair.py"), "print(1)");
      const reconciler = Object.create(TaskExecutor.prototype) as Any;
      reconciler.workspace = { path: workspacePath };
      reconciler.task = {
        id: "task-1",
        title: "Meetup budget",
        prompt:
          "Create meetup-budget.xlsx. In your reply give me the totals and a link to the workbook.",
      };
      reconciler.fileOperationTracker = {
        getCreatedFiles: () => ["meetup-budget.xlsx", "repair.py"],
      };
      reconciler.daemon = { getTaskEvents: () => [] };

      const summary = reconciler.reconcileSummaryWithWorkspaceOutputs(
        "Final total: €320.25. Venue €150.00, Catering €96.50.\n\nI can’t verify or provide a saved workbook from here, so I can’t confirm that `meetup-budget.xlsx` is available to download. The euro number format could not be confirmed.",
      );

      expect(summary).not.toMatch(/can’t verify or provide/);
      expect(summary).toContain("Final total: €320.25");
      expect(summary).toContain("The euro number format could not be confirmed.");
      expect(summary).toContain("[meetup-budget.xlsx](meetup-budget.xlsx)");
      expect(summary).not.toContain("repair.py");
    } finally {
      fs.rmSync(workspacePath, { recursive: true, force: true });
    }
  });

  it("skips realignment and decomposition LLM rewrites once plan revisions are spent", async () => {
    const planner = Object.create(TaskExecutor.prototype) as Any;
    planner.task = {
      id: "synthesis-1",
      title: "Synthesis",
      prompt: "Plan a workshop",
      agentConfig: { deepWorkMode: true },
    };
    planner.plan = { description: "Plan", steps: [] };
    planner.emitEvent = vi.fn();
    planner.findMisalignedSteps = vi.fn().mockResolvedValue([]);
    const longStep: Any = {
      id: "2",
      description: Array.from({ length: 95 }, (_, index) => `word${index}`).join(" "),
      kind: "primary",
      status: "pending",
    };

    planner.planRevisionCount = 5;
    planner.maxPlanRevisions = 5;
    expect(await planner.maybeRealignLowAlignmentStep(longStep)).toBe(false);
    expect(await planner.maybeDecomposeComplexStep(0, longStep)).toBe(false);

    planner.planRevisionCount = 0;
    const revisedStep = { ...longStep, id: "revised-1791477497086-0" };
    expect(await planner.maybeRealignLowAlignmentStep(revisedStep)).toBe(false);
    expect(await planner.maybeDecomposeComplexStep(0, revisedStep)).toBe(false);
    expect(planner.findMisalignedSteps).not.toHaveBeenCalled();
  });

  it("gives the last visible step of a chat-only plan every earlier section to assemble", () => {
    const assembler = Object.create(TaskExecutor.prototype) as Any;
    assembler.task = {
      id: "synthesis-1",
      title: "Workshop plan",
      prompt:
        "Give me one coherent workshop plan in this chat. Keep it in chat; do not create files.",
    };
    const steps: Any[] = [
      { id: "1", description: "Draft the timed agenda", kind: "primary", status: "completed" },
      {
        id: "2",
        description: "Assign volunteer responsibilities",
        kind: "primary",
        status: "completed",
      },
      {
        id: "3",
        description: "List risks and open decisions",
        kind: "primary",
        status: "in_progress",
      },
      { id: "4", description: "Verify the plan", kind: "verification", status: "pending" },
    ];
    assembler.plan = { description: "Plan", steps };
    assembler.fileOperationTracker = { getCreatedFiles: () => [] };
    assembler.recordAssistantOutput(
      [{ role: "assistant", content: [{ type: "text", text: "## Agenda\n18:00 Welcome" }] }],
      steps[0],
    );
    assembler.recordAssistantOutput(
      [{ role: "assistant", content: [{ type: "text", text: "## Roles\nAna: check-in" }] }],
      steps[1],
    );

    const earlier = assembler.buildEarlierStepOutputsForFinalAssembly(steps[2]);
    expect(earlier).toContain("## Agenda");
    expect(earlier).toContain("## Roles");
    expect(earlier.indexOf("## Agenda")).toBeLessThan(earlier.indexOf("## Roles"));
    expect(assembler.buildEarlierStepOutputsForFinalAssembly(steps[1])).toBe("");
    expect(assembler.buildEarlierStepOutputsForFinalAssembly(steps[3])).toBe("");

    assembler.fileOperationTracker = { getCreatedFiles: () => ["plan.md"] };
    expect(assembler.buildEarlierStepOutputsForFinalAssembly(steps[2])).toBe("");
  });

  it("does not let a failed step's refusal replace an earlier complete answer", () => {
    const recorder = Object.create(TaskExecutor.prototype) as Any;
    recorder.task = {
      id: "research-1",
      title: "Coworking comparison",
      prompt: "Compare three Lisbon coworking day passes in one table and recommend the best fit.",
    };
    recorder.plan = { description: "Plan", steps: [] };
    const table = [
      "| Option | Price | Hours | Calls |",
      "|---|---|---|---|",
      "| Heden | €20 + VAT | 09:00–19:00 | Phone booths |",
      "| Second Home | €35 | 09:00–20:00 | Bookable rooms |",
      "| Ávila Spaces | unknown | 08:30–19:00 | Meeting rooms |",
      "",
      "Recommendation: Heden is the best fit because it lists quiet phone booths for video calls; ask whether booths can be reserved.",
    ].join("\n");
    const compareStep: Any = { id: "3", description: "Compare the options", status: "completed" };
    recorder.recordAssistantOutput(
      [{ role: "assistant", content: [{ type: "text", text: table }] }],
      compareStep,
    );

    const failedStep: Any = { id: "5", description: "Create the final file", status: "failed" };
    recorder.recordAssistantOutput(
      [
        {
          role: "assistant",
          content: [
            { type: "text", text: "I couldn't create a valid file with the available tool." },
          ],
        },
      ],
      failedStep,
      true,
    );

    expect(recorder.lastNonVerificationOutput).toBe(table);
  });

  it("keeps a verifier worker's evidence-backed draft out of the text-only refiner", async () => {
    const verifier = Object.create(TaskExecutor.prototype) as Any;
    verifier.task = { id: "verify-1", title: "Verify: checklist", workerRole: "verifier" };
    verifier.getQualityPassCount = vi.fn(() => 2);
    verifier.applyQualityPassesToDraft = vi.fn();
    const response = { content: [{ type: "text", text: "VERDICT: PASS\n- Read the checklist." }] };

    const result = await verifier.maybeApplyQualityPasses({
      response,
      enabled: true,
      contextLabel: "step:1",
      userIntent: "Verify the checklist against the completion summary.",
    });

    expect(result).toBe(response);
    expect(verifier.applyQualityPassesToDraft).not.toHaveBeenCalled();
  });

  it.each([
    ["empty", undefined],
    ["max_tokens", undefined],
    ["refusal", "refusal"],
  ])("keeps a finished answer when its optional rewrite ends as %s", async (stop, expected) => {
    const polished = Object.create(TaskExecutor.prototype) as Any;
    polished.task = { id: "task-1", title: "Report", runId: "run-1" };
    polished.daemon = { updateTask: vi.fn() };
    polished.emitEvent = vi.fn();
    polished.getQualityPassCount = vi.fn(() => 2);
    polished.applyQualityPassesToDraft = vi.fn(async ({ draft }: { draft: string }) => {
      polished.recordProviderStop({ providerStop: stop });
      return { text: draft, accepted: false };
    });
    const response = {
      stopReason: "end_turn",
      content: [{ type: "text", text: "The service window starts at 07:40 UTC." }],
    };

    const result = await polished.maybeApplyQualityPasses({
      response,
      enabled: true,
      contextLabel: "step:1",
      userIntent: "Report the service window.",
    });

    expect(result).toBe(response);
    expect(polished.task.providerStop).toBe(expected);
    expect(polished.daemon.updateTask).toHaveBeenLastCalledWith(
      "task-1",
      { providerStop: expected },
      "run-1",
    );
  });

  it("leaves a newer run's stop alone when an old rewrite ends late", async () => {
    const polished = Object.create(TaskExecutor.prototype) as Any;
    polished.task = { id: "task-1", title: "Report", runId: "run-1" };
    polished.daemon = { updateTask: vi.fn() };
    polished.getQualityPassCount = vi.fn(() => 2);
    polished.applyQualityPassesToDraft = vi.fn(async ({ draft }: { draft: string }) => {
      polished.task.runId = "run-2";
      polished.task.providerStop = "max_tokens";
      return { text: draft, accepted: false };
    });

    await polished.maybeApplyQualityPasses({
      response: { stopReason: "end_turn", content: [{ type: "text", text: "Done." }] },
      enabled: true,
      contextLabel: "step:1",
      userIntent: "Report.",
    });

    expect(polished.task.providerStop).toBe("max_tokens");
    expect(polished.daemon.updateTask).not.toHaveBeenCalled();
  });

  it("rejects unrelated artifact inspection for generic verification steps", async () => {
    executor = createExecutorWithStubs(
      [toolUseResponse("read_file", { path: "other.docx" }), textResponse("OK")],
      {
        read_file: { success: true, path: "other.docx", content: "Unrelated content" },
      },
    );
    (executor as Any).fileOperationTracker = {
      getKnowledgeSummary: vi.fn().mockReturnValue(""),
      getCreatedFiles: vi.fn().mockReturnValue(["inner_world.docx"]),
    };

    const step: Any = {
      id: "verify-artifact-unrelated",
      description:
        "Verify completion: ensure file exists, is DOCX, content length matches short target (roughly 120–160 words), and report the final path to the user.",
      status: "pending",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("failed");
    expect(String(step.error || "")).toContain("expected artifact file evidence");
  });

  it("rejects same-basename artifact inspection from a different directory", async () => {
    executor = createExecutorWithStubs(
      [toolUseResponse("read_file", { path: "tmp/report.docx" }), textResponse("OK")],
      {
        read_file: { success: true, path: "tmp/report.docx", content: "Wrong artifact" },
      },
    );
    (executor as Any).fileOperationTracker = {
      getKnowledgeSummary: vi.fn().mockReturnValue(""),
      getCreatedFiles: vi.fn().mockReturnValue(["deliverables/report.docx"]),
    };

    const step: Any = {
      id: "verify-artifact-same-name-different-dir",
      description: "Verify completion: ensure the Word document is present and readable.",
      status: "pending",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("failed");
    expect(String(step.error || "")).toContain("expected artifact file evidence");
  });

  it("requires all prompt-required artifact types during artifact verification", async () => {
    executor = createExecutorWithStubs(
      [toolUseResponse("read_file", { path: "report.csv" }), textResponse("OK")],
      {
        read_file: { success: true, path: "report.csv", content: "col\n1" },
      },
    );
    (executor as Any).task.prompt = "Create both a CSV and JSON report file from this data.";
    expect((executor as Any).inferRequiredArtifactExtensions()).toEqual(
      expect.arrayContaining([".csv", ".json"]),
    );
    (executor as Any).fileOperationTracker = {
      getKnowledgeSummary: vi.fn().mockReturnValue(""),
      getCreatedFiles: vi.fn().mockReturnValue(["misc.json", "report.csv"]),
    };

    const step: Any = {
      id: "verify-artifact-missing-type",
      description:
        "Verify completion: ensure all requested artifact files were produced and are readable.",
      status: "pending",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("failed");
    expect(String(step.error || "")).toContain("missing required artifact types");
    expect(String(step.error || "")).toContain(".json");
  });

  describe("artifact verification inspection evidence", () => {
    let workspaceDir: string;

    beforeEach(() => {
      workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-artifact-evidence-"));
    });

    afterEach(() => {
      fs.rmSync(workspaceDir, { recursive: true, force: true });
    });

    const runVerification = async (opts: {
      calls: Array<[string, Record<string, Any>]>;
      results: (name: string, input: Any) => Any;
      createdFiles: string[];
      prompt?: string;
      description?: string;
      files?: string[];
      priorOutput?: string;
    }) => {
      for (const file of opts.files || []) {
        const target = path.join(workspaceDir, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, "artifact");
        // Artifacts were produced by an earlier step, so an inspection command
        // must not look like a fresh mutation in the verification step.
        const earlier = new Date(Date.now() - 60 * 60 * 1000);
        fs.utimesSync(target, earlier, earlier);
      }
      executor = createExecutorWithStubs(
        [...opts.calls.map(([name, input]) => toolUseResponse(name, input)), textResponse("OK")],
        {},
      );
      (executor as Any).workspace.path = workspaceDir;
      if (opts.prompt) (executor as Any).task.prompt = opts.prompt;
      if (opts.priorOutput) (executor as Any).lastNonVerificationOutput = opts.priorOutput;
      (executor as Any).toolRegistry.executeTool = vi.fn(async (name: string, input: Any) =>
        opts.results(name, input),
      );
      (executor as Any).fileOperationTracker = {
        getKnowledgeSummary: vi.fn().mockReturnValue(""),
        getCreatedFiles: vi.fn().mockReturnValue(opts.createdFiles),
      };
      const step: Any = {
        id: "verify-artifact-inspection",
        description:
          opts.description ||
          "Verify completion: ensure the output file exists, opens correctly, and has the requested structure.",
        status: "pending",
      };
      (executor as Any).plan = { description: "Plan", steps: [step] };
      await (executor as Any).executeStep(step);
      return step;
    };

    const parsed = (filePath: string, detectedType: string) => ({
      content: "Northstar brief",
      format: "text",
      detected_type: detectedType,
      truncated: false,
      char_count: 15,
      provenance: { path: path.join(workspaceDir, filePath), sourceKind: "workspace_native" },
    });

    it("accepts successful parse_document results for both requested document formats", async () => {
      const step = await runVerification({
        prompt: "Create the client brief as both a DOCX file and a PDF file.",
        createdFiles: ["Northstar-brief.docx", "Northstar-brief-pdf.pdf"],
        priorOutput: "Created Northstar-brief.docx and Northstar-brief-pdf.pdf.",
        calls: [
          ["parse_document", { path: "Northstar-brief.docx" }],
          ["parse_document", { path: "Northstar-brief-pdf.pdf" }],
        ],
        results: (_name, input) =>
          parsed(String(input.path), path.extname(String(input.path)).slice(1)),
      });

      expect(String(step.error || "")).toBe("");
      expect(step.status).toBe("completed");
    });

    it("rejects a parse_document failure reported in the result body", async () => {
      const step = await runVerification({
        createdFiles: ["brief.docx"],
        calls: [["parse_document", { path: "brief.docx" }]],
        results: () => ({
          content: "",
          format: "text",
          detected_type: "unknown",
          truncated: false,
          char_count: 0,
          error: "Corrupt zip: end of central directory record signature not found",
        }),
      });

      expect(step.status).toBe("failed");
      expect(String(step.error || "")).toContain("expected artifact file evidence");
    });

    it("rejects parser evidence whose detected format does not match the artifact", async () => {
      const step = await runVerification({
        createdFiles: ["brief.pdf"],
        calls: [["parse_document", { path: "brief.pdf" }]],
        results: () => parsed("brief.pdf", "txt"),
      });

      expect(step.status).toBe("failed");
      expect(String(step.error || "")).toContain("expected artifact file evidence");
    });

    it("rejects parse_document of an unrelated file", async () => {
      const step = await runVerification({
        createdFiles: ["brief.docx"],
        calls: [["parse_document", { path: "notes.docx" }]],
        results: () => parsed("notes.docx", "docx"),
      });

      expect(step.status).toBe("failed");
      expect(String(step.error || "")).toContain("expected artifact file evidence");
    });

    it("accepts a glob listing of the exact artifact path as presence evidence", async () => {
      const step = await runVerification({
        createdFiles: ["brief.docx"],
        calls: [["glob", { pattern: "brief*", path: "." }]],
        results: () => ({
          success: true,
          pattern: "brief*",
          matches: [{ path: "brief.docx", size: 10, modified: new Date().toISOString() }],
          totalMatches: 1,
          truncated: false,
        }),
      });

      expect(String(step.error || "")).toBe("");
      expect(step.status).toBe("completed");
    });

    it("does not treat a glob pattern or unrelated matches as artifact evidence", async () => {
      const step = await runVerification({
        createdFiles: ["brief.docx"],
        calls: [["glob", { pattern: "brief.docx", path: "." }]],
        results: () => ({
          success: true,
          pattern: "brief.docx",
          matches: [{ path: "archive/brief.docx", size: 10, modified: new Date().toISOString() }],
          totalMatches: 1,
          truncated: false,
        }),
      });

      expect(step.status).toBe("failed");
      expect(String(step.error || "")).toContain("expected artifact file evidence");
    });

    it("accepts a successful command that inspects the exact artifact path", async () => {
      const step = await runVerification({
        createdFiles: ["Northstar-brief-pdf.pdf"],
        files: ["Northstar-brief-pdf.pdf"],
        calls: [
          [
            "run_command",
            { command: "pdfinfo Northstar-brief-pdf.pdf 2>/dev/null | grep '^Pages:' || true" },
          ],
        ],
        results: () => ({
          success: true,
          stdout: "Pages:           2\n",
          stderr: "",
          exitCode: 0,
          terminationReason: "normal",
        }),
      });

      expect(String(step.error || "")).toBe("");
      expect(step.status).toBe("completed");
    });

    it("accepts a script that opens the exact workbook path from the workspace", async () => {
      const step = await runVerification({
        createdFiles: ["Northstar-pilot-costs.xlsx"],
        files: ["Northstar-pilot-costs.xlsx"],
        description:
          "Verify the workbook exists, opens as a valid .xlsx file, contains both sheets, and includes the required formulas and formatting.",
        calls: [
          [
            "run_command",
            {
              command:
                "python3 - <<'PY'\nimport openpyxl\np='Northstar-pilot-costs.xlsx'\nwb=openpyxl.load_workbook(p)\nprint('both sheets PASS')\nPY",
              cwd: workspaceDir,
            },
          ],
        ],
        results: () => ({
          success: true,
          stdout: "zip_integrity OK\nboth sheets PASS\n",
          stderr: "",
          exitCode: 0,
          terminationReason: "normal",
        }),
      });

      expect(String(step.error || "")).toBe("");
      expect(step.status).toBe("completed");
    });

    describe("files a shell command wrote", () => {
      const certificatePrompt =
        "Create a self-signed certificate with OpenSSL. Combine the key and the certificate in " +
        "`ssl/server.pem`, create a file called `ssl/verification.txt` with the certificate " +
        "details, and create a Python script `check_cert.py` that checks it.";
      const makeCertificate =
        "set -eu\ncat ssl/server.key ssl/server.crt > ssl/server.pem\n" +
        "{ openssl x509 -in ssl/server.crt -noout -subject; } > ssl/verification.txt";
      const checkCertificate =
        'for f in ssl/server.pem ssl/verification.txt; do test -s "$f" && echo "$f ok"; done';

      /** Runs one step per command; a command writes the given files into the workspace. */
      const runCommands = async (opts: {
        prompt: string;
        steps: Array<{ description: string; command: string; writes?: string[] }>;
        createdFiles?: string[];
      }) => {
        executor = createExecutorWithStubs(
          opts.steps.flatMap(({ command }) => [
            toolUseResponse("run_command", { command }),
            textResponse("OK"),
          ]),
          {},
        );
        const run = executor as Any;
        run.workspace.path = workspaceDir;
        run.task.prompt = opts.prompt;
        run.fileOperationTracker.getCreatedFiles.mockReturnValue(opts.createdFiles || []);
        run.toolRegistry.executeTool = vi.fn(async (_name: string, input: Any) => {
          const writes = opts.steps.find((step) => step.command === input.command)?.writes || [];
          for (const file of writes) {
            const target = path.join(workspaceDir, file);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, "line\n");
          }
          return { success: true, stdout: "all ok\n", stderr: "", exitCode: 0 };
        });
        const steps: Any[] = opts.steps.map(({ description }, index) => ({
          id: String(index + 1),
          description,
          status: "pending",
        }));
        run.plan = { description: "Plan", steps };
        for (const [index, step] of steps.entries()) {
          await run.executeStep(step);
          // The check must not pass only because the files are a moment old.
          if (index === steps.length - 1) break;
          const earlier = new Date(Date.now() - 5_000);
          step.startedAt = Date.now() - 10_000;
          for (const file of opts.steps[index].writes || []) {
            fs.utimesSync(path.join(workspaceDir, file), earlier, earlier);
          }
        }
        return steps[steps.length - 1];
      };

      const certificateCheck =
        "Verify: confirm the key, certificate, PEM bundle, verification report, and Python " +
        "script exist and are valid.";

      it.each([
        ["next to a file from a file tool", ["check_cert.py"]],
        ["when commands wrote everything", []],
      ])("accepts a requested file %s", async (_name, createdFiles) => {
        const step = await runCommands({
          prompt: certificatePrompt,
          createdFiles,
          steps: [
            {
              description: "Generate the certificate files.",
              command: makeCertificate,
              writes: ["ssl/server.pem", "ssl/verification.txt", "check_cert.py"],
            },
            { description: certificateCheck, command: checkCertificate },
          ],
        });
        expect(String(step.error || "")).toBe("");
        expect(step.status).toBe("completed");
      });

      it("accepts every file of a command when the request names only their types", async () => {
        const step = await runCommands({
          prompt: "Create both a CSV and JSON report file from this data.",
          steps: [
            {
              description: "Export the data.",
              command: "node export.mjs --csv sales.csv --json sales.json",
              writes: ["sales.csv", "sales.json"],
            },
            {
              description: "Verify completion: ensure all requested artifact files were produced.",
              command: "head -2 sales.csv sales.json",
            },
          ],
        });
        expect(String(step.error || "")).toBe("");
        expect(step.status).toBe("completed");
      });

      it("still fails when the requested file is missing and only a log was written", async () => {
        const step = await runCommands({
          prompt: "Create a file called `ssl/verification.txt` with the certificate details.",
          steps: [
            {
              description: "Generate the certificate details.",
              command: "openssl version > build-log.txt",
              writes: ["build-log.txt"],
            },
            {
              description: "Verify: confirm the verification report exists.",
              command: "cat build-log.txt",
            },
          ],
        });
        expect(step.status).toBe("failed");
        expect(String(step.error || "")).toContain("missing required artifact types: .txt");
      });

      it("still fails when commands wrote nothing", async () => {
        const step = await runCommands({
          prompt: certificatePrompt,
          steps: [
            { description: "Look at the folder.", command: "ls -la" },
            { description: certificateCheck, command: checkCertificate },
          ],
        });
        expect(step.status).toBe("failed");
      });
    });

    const verifyProgram = (files: string[]) =>
      runVerification({
        createdFiles: [],
        files,
        description: `Verify: confirm ${workspaceDir}/build/sqlite3 exists, reports a version, and is discoverable by a fresh shell through PATH.`,
        calls: [["run_command", { command: "stat build/sqlite3 && build/sqlite3 --version" }]],
        results: () => ({ success: true, stdout: "3.50.4\n", stderr: "", exitCode: 0 }),
      });

    it("accepts a check of a program that has no file extension", async () => {
      const step = await verifyProgram(["build/sqlite3"]);

      expect(String(step.error || "")).toBe("");
      expect(step.status).toBe("completed");
    });

    it("fails a check of a program that was never built", async () => {
      const step = await verifyProgram(["build/README"]);

      expect(step.status).toBe("failed");
      expect(String(step.error || "")).toContain("expected artifact file evidence");
    });

    const verifyCalendar = (files: string[]) =>
      runVerification({
        createdFiles: [],
        files,
        description: `Verify: ${workspaceDir}/meeting.ics starts with BEGIN:VCALENDAR and does not change any input calendar file.`,
        calls: [["run_command", { command: "head -1 meeting.ics" }]],
        results: () => ({ success: true, stdout: "BEGIN:VCALENDAR\n", stderr: "", exitCode: 0 }),
      });

    it("accepts a check of a file whose type is not a listed document type", async () => {
      const step = await verifyCalendar(["meeting.ics"]);

      expect(String(step.error || "")).toBe("");
      expect(step.status).toBe("completed");
    });

    it("does not take an existing input as proof of another file", () => {
      fs.writeFileSync(path.join(workspaceDir, "meeting.ics"), "BEGIN:VCALENDAR");
      executor = createExecutorWithStubs([], {});
      (executor as Any).workspace.path = workspaceDir;
      const provesFile = (description: string) =>
        (executor as Any).stepReferencesExistingUnlistedFile({ description });

      expect(provesFile(`Verify: ${workspaceDir}/meeting.ics is valid.`)).toBe(true);
      expect(provesFile(`Verify: agenda.pdf matches ${workspaceDir}/meeting.ics.`)).toBe(false);
      expect(provesFile(`Verify: the report file covers ${workspaceDir}/meeting.ics.`)).toBe(false);
    });

    it("accepts a program when the check also says that another file is gone", () => {
      fs.writeFileSync(path.join(workspaceDir, "server"), "program");
      executor = createExecutorWithStubs([], {});
      (executor as Any).workspace.path = workspaceDir;
      const description = `Verify: ${workspaceDir}/server exists and ${workspaceDir}/server.lock is gone.`;
      expect((executor as Any).stepReferencesExistingUnlistedFile({ description })).toBe(true);
    });

    it("fails that check when the file was never written", async () => {
      const step = await verifyCalendar(["other.ics"]);

      expect(step.status).toBe("failed");
      expect(String(step.error || "")).toContain("expected artifact file evidence");
    });

    it("does not accept a generic successful command that never names the artifact", async () => {
      const step = await runVerification({
        createdFiles: ["brief.pdf"],
        files: ["brief.pdf"],
        calls: [["run_command", { command: "ls -la" }]],
        results: () => ({
          success: true,
          stdout: "total 8\n-rw-r--r-- 1 user staff 8 brief.pdf\n",
          stderr: "",
          exitCode: 0,
          terminationReason: "normal",
        }),
      });

      expect(step.status).toBe("failed");
      expect(String(step.error || "")).toContain("expected artifact file evidence");
    });

    it("does not accept an artifact command with empty or error output", async () => {
      const emptyOutput = await runVerification({
        createdFiles: ["brief.pdf"],
        files: ["brief.pdf"],
        calls: [["run_command", { command: "pdfinfo brief.pdf 2>/dev/null | grep Pages || true" }]],
        results: () => ({ success: true, stdout: "", stderr: "", exitCode: 0 }),
      });
      expect(emptyOutput.status).toBe("failed");
      expect(String(emptyOutput.error || "")).toContain("expected artifact file evidence");

      const errorOutput = await runVerification({
        createdFiles: ["brief.pdf"],
        files: ["brief.pdf"],
        calls: [["run_command", { command: "pdfinfo brief.pdf 2>&1 || true" }]],
        results: () => ({
          success: true,
          stdout: "Syntax Error: Couldn't find trailer dictionary\nError: May not be a PDF file\n",
          stderr: "",
          exitCode: 0,
        }),
      });
      expect(errorOutput.status).toBe("failed");
      expect(String(errorOutput.error || "")).toContain("expected artifact file evidence");
    });

    it("does not accept a command for a missing file or a same-named file elsewhere", async () => {
      const missing = await runVerification({
        createdFiles: ["brief.pdf"],
        calls: [["run_command", { command: "pdfinfo brief.pdf" }]],
        results: () => ({ success: true, stdout: "Pages: 2\n", stderr: "", exitCode: 0 }),
      });
      expect(missing.status).toBe("failed");
      expect(String(missing.error || "")).toContain("expected artifact file evidence");

      const elsewhere = await runVerification({
        createdFiles: ["deliverables/brief.pdf"],
        files: ["deliverables/brief.pdf", "old/brief.pdf"],
        calls: [["run_command", { command: "pdfinfo old/brief.pdf" }]],
        results: () => ({ success: true, stdout: "Pages: 2\n", stderr: "", exitCode: 0 }),
      });
      expect(elsewhere.status).toBe("failed");
      expect(String(elsewhere.error || "")).toContain("expected artifact file evidence");
    });
  });

  it("ignores strategy-context docx cues when inferring required artifact types", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    (executor as Any).task.prompt = `Create a fully working website simulating the Windows 95 UI.

[AGENT_STRATEGY_CONTEXT_V1]
relationship_memory:
- Completed task: create a short word document ... Outcome: inner_world.docx created.
[/AGENT_STRATEGY_CONTEXT_V1]`;

    expect((executor as Any).inferRequiredArtifactExtensions()).not.toContain(".docx");
  });

  it("still infers docx when the user explicitly requests a DOCX report", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    (executor as Any).task.prompt =
      "Create a DOCX report for this quarter and include a short executive summary.";

    expect((executor as Any).inferRequiredArtifactExtensions()).toContain(".docx");
  });

  describe("required Live Canvas export step", () => {
    const step = (id: string, description: string, kind = "primary") => ({
      id,
      description,
      kind,
      status: "pending",
    });

    it("adds an export step before the final check when the canvas shows generated media", () => {
      executor = createExecutorWithStubs([textResponse("OK")], {});
      (executor as Any).task.prompt = "Use the pdf-storybook skill on guide.pdf.";
      const plan = (executor as Any).ensureRequiredPlanSteps({
        description: "Storybook",
        steps: [
          step("1", "Create the Live Canvas story with five chapters and media placeholders."),
          step("2", "Generate the five chapter pictures and animate two of them."),
          step("3", "Verify: confirm the story has five chapters and its media.", "verification"),
        ],
      });
      const descriptions = plan.steps.map((s: Any) => s.description);
      const exportIndex = descriptions.findIndex((d: string) => /canvas_export/.test(d));
      expect(exportIndex).toBeGreaterThan(1);
      expect(descriptions[exportIndex + 1]).toMatch(/^Verify:/);
    });

    it("leaves plans alone that already export or never use the Live Canvas", () => {
      executor = createExecutorWithStubs([textResponse("OK")], {});
      (executor as Any).task.prompt = "Build a drawing app.";
      const exporting = (executor as Any).ensureRequiredPlanSteps({
        description: "P",
        steps: [
          step("1", "Create the Live Canvas page with the pictures."),
          step("2", "Export the page with canvas_export."),
        ],
      });
      expect(exporting.steps.filter((s: Any) => /canvas_export/.test(s.description))).toHaveLength(
        1,
      );
      const webApp = (executor as Any).ensureRequiredPlanSteps({
        description: "P",
        steps: [step("1", "Build an HTML canvas drawing game that loads sprite images.")],
      });
      expect(webApp.steps.some((s: Any) => /canvas_export/.test(s.description))).toBe(false);
    });

    it("does not require a new canvas once the task already has one", () => {
      executor = createExecutorWithStubs([textResponse("OK")], {});
      const addPicture: Any = step(
        "2",
        "Add the chapter picture to the Live Canvas page with canvas_add_asset and canvas_push.",
      );
      addPicture.requiredTools = ["canvas_create", "canvas_push"];
      (executor as Any).toolRegistry.getLatestCanvasSessionId = () => null;
      expect(
        Array.from((executor as Any).resolveStepExecutionContract(addPicture).requiredTools),
      ).toContain("canvas_create");
      (executor as Any).toolRegistry.getLatestCanvasSessionId = () => "canvas-1";
      const required = Array.from(
        (executor as Any).resolveStepExecutionContract(addPicture).requiredTools,
      );
      expect(required).not.toContain("canvas_create");
      expect(required).toContain("canvas_push");
    });

    it("does not require writing a file when a canvas step names an input picture", () => {
      executor = createExecutorWithStubs([textResponse("OK")], {});
      (executor as Any).toolRegistry.getLatestCanvasSessionId = () => "canvas-1";
      const required = Array.from(
        (executor as Any).resolveStepExecutionContract({
          ...step("2", "Add the chapter picture scene.png to the Live Canvas page."),
          outputs: [],
          requiredTools: ["canvas_push"],
        }).requiredTools,
      );
      expect(required).toEqual(["canvas_push"]);
      const savesFile = Array.from(
        (executor as Any).resolveStepExecutionContract({
          ...step("5", "Push the page to the Live Canvas and save the outline as outline.md."),
          outputs: ["outline.md"],
          requiredTools: ["canvas_push"],
        }).requiredTools,
      );
      expect(savesFile).toContain("write_file");
    });

    it("requires canvas_export, not a new canvas, in the export step", () => {
      executor = createExecutorWithStubs([textResponse("OK")], {});
      const contract = (executor as Any).resolveStepExecutionContract({
        ...step("4", CANVAS_EXPORT_STEP_DESCRIPTION),
        outputs: [],
        requiredTools: ["canvas_export"],
      });
      const required = Array.from(contract.requiredTools);
      expect(required).toEqual(["canvas_export"]);
      expect((executor as Any).isMutationSatisfyingTool("canvas_export")).toBe(true);
    });
  });

  it("does not require in-app canvas tools for app-internal canvas gameplay wording", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    const step: Any = {
      id: "mini-app-canvas-wording",
      kind: "primary",
      description:
        "Implement Paint-lite or Minesweeper-style mini app with interactive canvas/grid gameplay.",
      status: "pending",
    };

    const contract = (executor as Any).resolveStepExecutionContract(step);
    expect(Array.from(contract.requiredTools)).not.toContain("canvas_create");
    expect(Array.from(contract.requiredTools)).not.toContain("canvas_push");
  });

  it("does not classify canvas/web verification wording as image verification", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    const step: Any = {
      id: "verify-canvas-mode",
      kind: "verification",
      description:
        "Verify: run through at least one full test attempt to confirm timer behavior, scoring accuracy, results rendering, and restart/reset functionality.",
      status: "pending",
    };

    // The words alone do not say there is a canvas; the task's own canvas does.
    expect((executor as Any).resolveVerificationModeForStep(step)).toBe("none");
    (executor as Any).toolRegistry.getLatestCanvasSessionId = () => "canvas-1";
    expect((executor as Any).resolveVerificationModeForStep(step)).toBe("canvas_session");
  });

  describe("checks of pictures and of the canvas", () => {
    const check = (description: string, fields: Any = { outputs: [], requiredTools: [] }): Any => ({
      id: "check",
      kind: "verification",
      description,
      status: "pending",
      ...fields,
    });
    const english =
      "Verify: Challenge apparent visual quality by checking for floating marbles, intersecting geometry, detached shadows, implausible refraction, excessive blur and rendering artifacts.";
    const pictureChecks = [
      english,
      "Verify: look at the two generated frames for any rendering artifact and answer with a written report.",
      "Verify: the painted canvas texture on the wall has no rendering artifacts.",
      "Doğrula: havada duran bilyeleri, kesişen geometriyi, kopuk gölgeleri ve rendering hatalarını iki karede kontrol et, bulguları metin olarak raporla.",
      "Doğrula: canvas dokusunda ve görsel kalitede rendering kusuru var mı kontrol et.",
    ];
    const withTools = (exec: Any, names: string[]) => {
      exec.getAvailableTools = vi.fn().mockReturnValue(
        names.map((name) => ({
          name,
          description: "",
          input_schema: { type: "object", properties: {} },
        })),
      );
      return exec;
    };

    it.each(pictureChecks)("accepts a text report on frames: %s", async (description) => {
      executor = withTools(
        createExecutorWithStubs(
          [toolUseResponse("analyze_image", { path: "frame-1.png" }), textResponse("OK")],
          { analyze_image: { success: true, description: "Marbles rest on the floor." } },
        ),
        ["analyze_image", "read_file"],
      );
      const step = check(description);
      (executor as Any).plan = { description: "Check the frames", steps: [step] };
      expect((executor as Any).resolveVerificationModeForStep(step)).toBe("none");
      await (executor as Any).executeStep(step);
      expect(step.status, String(step.error)).toBe("completed");
    });

    it("does not ask for a canvas when a plain-text plan only has rendering words", () => {
      executor = createExecutorWithStubs([textResponse("OK")], {});
      expect((executor as Any).resolveVerificationModeForStep(check(english, {}))).toBe("none");
    });

    it("still looks for the file when the plan saves one", () => {
      executor = createExecutorWithStubs([textResponse("OK")], {});
      const step = check("Verify the rendering report was written.");
      (executor as Any).plan = {
        description: "Report",
        steps: [
          { id: "write", description: "Write it", outputs: ["report.md"], status: "completed" },
          step,
        ],
      };
      expect((executor as Any).resolveVerificationModeForStep(step)).toBe("artifact_file");
    });

    it("does not count a canvas that a later step makes", () => {
      executor = createExecutorWithStubs([textResponse("OK")], {});
      const step = check(english);
      (executor as Any).plan = {
        description: "Pictures, then a page",
        steps: [
          step,
          { id: "page", description: "Page", requiredTools: ["canvas_push"], status: "pending" },
        ],
      };
      expect((executor as Any).resolveVerificationModeForStep(step)).toBe("none");
    });

    it.each([
      ["English, named", check("Verify the Live Canvas page shows the chart.")],
      ["plain-text plan", check("Verify the canvas shows the chart.", {})],
      [
        "Turkish, required tool",
        check("Doğrula: sayfadaki düğmeler çalışıyor.", {
          outputs: [],
          requiredTools: ["canvas_snapshot"],
        }),
      ],
    ])("fails a canvas check without canvas evidence (%s)", async (_name, step) => {
      executor = withTools(createExecutorWithStubs([textResponse("OK")], {}), [
        "canvas_snapshot",
        "read_file",
      ]);
      expect((executor as Any).resolveVerificationModeForStep(step)).toBe("canvas_session");
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("failed");
      expect(step.error).toContain("no canvas session interaction evidence");
    });

    it("fails the check of a page that an earlier step had to put on the canvas but did not", async () => {
      executor = createExecutorWithStubs([textResponse("OK")], {});
      const step = check("Verify timer behavior and results rendering.");
      (executor as Any).plan = {
        description: "Quiz",
        steps: [
          { id: "page", description: "Page", requiredTools: ["canvas_push"], status: "failed" },
          step,
        ],
      };
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("failed");
      expect(step.error).toContain("no canvas session interaction evidence");
    });

    it("counts canvas work done before a restart", async () => {
      executor = createExecutorWithStubs([textResponse("OK")], {});
      (executor as Any).successfulToolUsageCounts = new Map([["canvas_push", 1]]);
      const step = check("Verify timer behavior and results rendering.");
      expect((executor as Any).resolveVerificationModeForStep(step)).toBe("canvas_session");
      await (executor as Any).executeStep(step);
      expect(step.status, String(step.error)).toBe("completed");
    });
  });

  describe("full-tier game verification", () => {
    const gameStep = () =>
      ({
        id: "verify-game-takes",
        kind: "verification",
        description: "Verify gameplay: play Run A and Run B",
        status: "pending",
      }) as Any;

    function gameExecutor(previewResult: Any, surface: "web" | "native" = "web") {
      const gameExec = createExecutorWithStubs(
        [toolUseResponse("preview_web_page", { path: "index.html" }), textResponse("OK")],
        { preview_web_page: previewResult },
      );
      (gameExec as Any).gameActivationState = {
        active: true,
        tier: "full",
        surface,
        briefPresent: true,
        reasons: ["text:strong"],
      };
      (gameExec as Any).getAvailableTools = vi.fn().mockReturnValue([
        {
          name: "preview_web_page",
          description: "",
          input_schema: { type: "object", properties: {} },
        },
        { name: "read_file", description: "", input_schema: { type: "object", properties: {} } },
      ]);
      return gameExec;
    }

    it("passes a web game's takes with a preview that sent an ok key action", async () => {
      executor = gameExecutor({
        success: true,
        note: "Rendered index.html; Run A ended at x=120",
        actions: [
          { action: { type: "key", key: "ArrowRight", hold_ms: 400 }, ok: true },
          { action: { type: "state" }, ok: true, state: '{"x":120}' },
        ],
      });
      const step = gameStep();
      expect((executor as Any).resolveVerificationModeForStep(step)).toBe("canvas_session");
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("completed");
    });

    it("fails a web game's takes when a key ran but no game state was read after it", async () => {
      executor = gameExecutor({
        success: true,
        note: "Rendered index.html",
        actions: [{ action: { type: "key", key: "ArrowRight", hold_ms: 400 }, ok: true }],
      });
      const step = gameStep();
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("failed");
    });

    it("fails a web game's takes when the state did not change after the key", async () => {
      executor = gameExecutor({
        success: true,
        note: "Rendered index.html",
        actions: [
          { action: { type: "state" }, ok: true, state: '{"x":0}' },
          { action: { type: "key", key: "ArrowRight", hold_ms: 400 }, ok: true },
          { action: { type: "state" }, ok: true, state: '{"x":0}' },
        ],
      });
      const step = gameStep();
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("failed");
    });

    it("fails a web game's takes when the preview played nothing", async () => {
      executor = gameExecutor({ success: true, note: "Rendered index.html", actions: [] });
      const step = gameStep();
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("failed");
      expect(step.error).toContain("no canvas session interaction evidence");
    });

    it("fails a web game's canvas check when nothing was played", async () => {
      executor = gameExecutor({ success: true, note: "Rendered index.html", actions: [] });
      const step = {
        ...gameStep(),
        description: "Verify the player moves on the canvas and responds to keys",
        outputs: [],
        requiredTools: [],
      };
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("failed");
      expect(step.error).toContain("no canvas session interaction evidence");
    });

    it("does not route a native game's verification to the in-app canvas", () => {
      executor = gameExecutor({ success: true }, "native");
      expect((executor as Any).resolveVerificationModeForStep(gameStep())).toBe("none");
      expect(
        (executor as Any).resolveVerificationModeForStep({
          ...gameStep(),
          description: "Verify gameplay in the app canvas",
        }),
      ).toBe("canvas_session");
    });
  });

  it("detects follow-up requests that require an in-app canvas action", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    expect(
      (executor as Any).followUpRequiresCanvasAction(
        "open the generated html inside this app canvas, not outside",
      ),
    ).toBe(true);
    expect((executor as Any).followUpRequiresCanvasAction("show it in app canvas")).toBe(true);
  });

  it("does not classify informational canvas follow-ups as required canvas actions", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    expect((executor as Any).followUpRequiresCanvasAction("what is in-app canvas?")).toBe(false);
    expect((executor as Any).followUpRequiresCanvasAction("ok thanks")).toBe(false);
  });

  it("treats inline Mermaid flowchart steps as diagram output rather than file artifacts", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    const step: Any = {
      id: "diagram-contract",
      kind: "primary",
      outputs: [],
      requiredTools: ["create_diagram"],
      description: "Create a Mermaid flowchart of a typical CI/CD pipeline and display it inline.",
      status: "pending",
    };

    const contract = (executor as Any).resolveStepExecutionContract(step);

    expect(Array.from(contract.requiredTools)).toContain("create_diagram");
    expect(contract.requiresArtifactEvidence).toBe(false);
    expect(contract.requiresMutation).toBe(true);
    expect(contract.artifactKind).toBe("diagram");
  });

  it("does not force artifact-file verification for Mermaid verification wording", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    const step: Any = {
      id: "diagram-verify",
      kind: "verification",
      description:
        "Verify the Mermaid flowchart is displayed inline and includes the main CI/CD stages.",
      status: "pending",
    };

    expect((executor as Any).resolveVerificationModeForStep(step)).toBe("none");
  });

  it("does not classify command stdout and exit-code verification as artifact-file verification", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    (executor as Any).task.prompt = 'run command "echo hello world"';

    const step: Any = {
      id: "verify-command-output",
      kind: "verification",
      description: "Verify the output is exactly `hello world` and the exit code is `0`.",
      status: "pending",
    };

    expect((executor as Any).resolveVerificationModeForStep(step)).toBe("none");
  });

  it("does not classify standard-output verification as artifact-file verification", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    (executor as Any).task.prompt = 'run command "echo hello world"';

    const step: Any = {
      id: "verify-stdout-output",
      kind: "verification",
      description: "Verify that standard output is exactly `hello world`.",
      status: "pending",
    };

    expect((executor as Any).resolveVerificationModeForStep(step)).toBe("none");
  });

  it("does not classify heartbeat evidence review steps as artifact-file verification", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});

    const step: Any = {
      id: "verify-heartbeat-review",
      kind: "verification",
      description: "Review the most recent heartbeat evidence for Project Manager.",
      status: "pending",
    };

    expect((executor as Any).resolveVerificationModeForStep(step)).toBe("none");
  });

  it("accepts create_diagram as satisfying a diagram step mutation contract", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("create_diagram", {
          title: "CI/CD Pipeline",
          diagram: "flowchart TD\nA[Code] --> B[Build]\nB --> C[Test]\nC --> D[Deploy]",
        }),
        textResponse("Displayed the CI/CD pipeline as a Mermaid flowchart."),
      ],
      {
        create_diagram: {
          success: true,
          message: 'Diagram "CI/CD Pipeline" is now displayed in the UI.',
        },
      },
    );

    const step: Any = {
      id: "diagram-step",
      kind: "primary",
      description: "Create a Mermaid flowchart of a typical CI/CD pipeline and display it inline.",
      status: "pending",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };

    await (executor as Any).executeStep(step);

    expect(step.status, String(step.error || "")).toBe("completed");
    expect((executor as Any).toolRegistry.executeTool).toHaveBeenCalledWith(
      "create_diagram",
      expect.objectContaining({
        title: "CI/CD Pipeline",
      }),
    );
  });

  it("enforces required-tool contract when create_document is required but never called", async () => {
    executor = createExecutorWithStubs(
      Array.from({ length: 6 }, () => textResponse("Draft ready, final text prepared.")),
      {},
    );
    const step: Any = {
      id: "doc-contract",
      description:
        "Generate the DOCX via create_document with filename sample_inner_world.docx and validated content.",
      status: "pending",
    };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("failed");
    expect(String(step.error || "")).toMatch(
      /Missing successful calls for: create_document|artifact_write_checkpoint_failed|written artifact/i,
    );
  });

  it("accepts generate_document when create_document is required by step wording", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("generate_document", {
          filename: "sample_inner_world.docx",
          markdown: "# Sample\n\nBody",
        }),
        textResponse("Generated sample_inner_world.docx"),
      ],
      {
        generate_document: {
          success: true,
          path: "sample_inner_world.docx",
          size: 1024,
        },
      },
    );
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-doc-alias-"));
    (executor as Any).workspace.path = tempDir;
    fs.writeFileSync(path.join(tempDir, "sample_inner_world.docx"), "docx-bytes");

    const step: Any = {
      id: "doc-contract-generate-alias",
      description:
        "Generate the DOCX via create_document with filename sample_inner_world.docx and validated content.",
      status: "pending",
    };

    try {
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("completed");
      expect(String(step.error || "")).toBe("");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("accepts canvas verification via canvas evidence without requiring image files", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("canvas_create", { title: "Mental Agility Test" }),
        toolUseResponse("canvas_push", {
          session_id: "session-1",
          content: "<!DOCTYPE html><html><body>app</body></html>",
        }),
        textResponse("OK"),
      ],
      {
        canvas_create: { success: true, session_id: "session-1" },
        canvas_push: { success: true },
      },
    );

    (executor as Any).getAvailableTools = vi.fn().mockReturnValue([
      { name: "canvas_create", description: "", input_schema: { type: "object", properties: {} } },
      { name: "canvas_push", description: "", input_schema: { type: "object", properties: {} } },
      { name: "read_file", description: "", input_schema: { type: "object", properties: {} } },
      { name: "glob", description: "", input_schema: { type: "object", properties: {} } },
    ]);

    const step: Any = {
      id: "verify-canvas-interaction",
      description:
        "Verify: run through at least one full test attempt to confirm timer behavior, scoring accuracy, results rendering, and restart/reset functionality.",
      status: "pending",
    };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("completed");
    expect(String(step.error || "")).toBe("");
    expect((executor as Any).toolRegistry.executeTool).toHaveBeenCalledWith(
      "canvas_push",
      expect.any(Object),
    );
  });

  it("fails executePlan when a step remains unfinished", async () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    const step: Any = { id: "plan-1", description: "Do the work", status: "pending" };
    (executor as Any).plan = { description: "Plan", steps: [step] };
    (executor as Any).executeStep = vi.fn(async (target: Any) => {
      // Simulate a broken executor path that never finalizes to completed/failed.
      target.status = "in_progress";
    });

    await expect((executor as Any).executePlan()).rejects.toThrow("Task incomplete");
  });

  it("emits failed-step progress instead of completed-step progress when step execution fails", async () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    const step: Any = { id: "plan-2", description: "Fetch transcript", status: "pending" };
    (executor as Any).plan = { description: "Plan", steps: [step] };
    (executor as Any).executeStep = vi.fn(async (target: Any) => {
      target.status = "failed";
      target.error = "All required tools are unavailable or failed. Unable to complete this step.";
      target.completedAt = Date.now();
    });

    await expect((executor as Any).executePlan()).rejects.toThrow("Task failed");

    const progressMessages = (executor as Any).daemon.logEvent.mock.calls
      .filter((call: Any[]) => call[1] === "progress_update")
      .map((call: Any[]) => String(call[2]?.message || ""));

    expect(progressMessages.some((message: string) => message.includes("Step failed"))).toBe(true);
    expect(progressMessages.some((message: string) => message.includes("Completed step"))).toBe(
      false,
    );
  });

  // Live 2026-11-09: Plan mode + "Build a newsletter signup page in index.html" failed with
  // "Task failed: mutation-required contract unmet - ..." and no hint to switch to Do.
  it("says Plan mode does not change files when a user-locked plan blocks a write step", async () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    const step: Any = {
      id: "1",
      description: "Build a newsletter signup page in index.html",
      status: "pending",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };
    (executor as Any).executeStep = vi.fn(async (target: Any) => {
      target.status = "failed";
      target.error =
        'Plan contract conflict: step "1" requires mutation, but execution mode "plan" is user-locked and blocks required tools (write_file). Switch to execute mode and retry.';
      target.completedAt = Date.now();
    });

    const failure = await (executor as Any).executePlan().catch((error: Error) => error);
    expect(failure.message).toBe(
      "Plan mode doesn't create or change files, so this step was not run: Build a newsletter signup page in index.html. Switch the mode under the message box to Do, then send your request again.",
    );
    expect((executor as Any).classifyFailure(failure)).toBe("contract_unmet_write_required");
  });

  // Live 2026-11-09: "Ask a helper agent ..." failed with "Task failed: 1 step(s) failed - Use
  // orchestrate_agents to dispatch the explicitly requested independent scopes ...".
  it("names a runtime-written step by its label when it fails", async () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    const step: Any = { id: "1", description: AGENT_DISPATCH_STEP_DESCRIPTION, status: "pending" };
    (executor as Any).plan = { description: "Plan", steps: [step] };
    (executor as Any).executeStep = vi.fn(async (target: Any) => {
      target.status = "failed";
      target.error = "No child agent was started.";
      target.completedAt = Date.now();
    });

    const failure = await (executor as Any).executePlan().catch((error: Error) => error);
    expect(failure.message).toBe(
      "Task failed: 1 step(s) failed - Hand the separate parts to sub-agents",
    );
  });

  it("fails executePlan when a verification-labeled step fails", async () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    const step: Any = {
      id: "plan-verify-1",
      description: "Verify: Read the created document and present recommendation",
      status: "pending",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };
    (executor as Any).executeStep = vi.fn(async (target: Any) => {
      target.status = "failed";
      target.error = "Verification failed";
      target.completedAt = Date.now();
    });

    await expect((executor as Any).executePlan()).rejects.toThrow("Task failed");
  });

  it("reconciles create_directory-only contract misses when equivalent artifacts were written later", async () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    const step1: Any = {
      id: "plan-scaffold-1",
      description:
        "Create scaffold: add/overwrite index.html, styles.css, script.js with timeline structure.",
      status: "pending",
    };
    const step2: Any = {
      id: "plan-impl-2",
      description: "Implement timeline rendering in script.js and wire controls.",
      status: "pending",
    };
    (executor as Any).plan = { description: "Plan", steps: [step1, step2] };
    (executor as Any).executeStep = vi.fn(async (target: Any) => {
      if (target.id === "plan-scaffold-1") {
        target.status = "failed";
        target.error =
          "Step required tool contract was not satisfied. Missing successful calls for: create_directory.";
        target.completedAt = Date.now();
        return;
      }

      target.status = "completed";
      target.completedAt = Date.now();
      const record = (executor as Any).recordArtifactMutationLedgerEntry.bind(executor);
      for (const relPath of ["index.html", "styles.css", "script.js"]) {
        record(relPath, {
          stepId: target.id,
          tool: "write_file",
          evidence: {
            tool_success: true,
            canonical_tool: "write_file",
            reported_path: path.resolve("/tmp", relPath),
            artifact_registered: true,
            fs_exists: true,
            mtime_after_step_start: true,
            size_bytes: 42,
          },
        });
      }
    });

    await expect((executor as Any).executePlan()).resolves.toBeUndefined();
    expect((executor as Any).daemon.logEvent).toHaveBeenCalledWith(
      "task-1",
      "step_contract_reconciled_posthoc",
      expect.objectContaining({
        stepId: "plan-scaffold-1",
      }),
    );
  });

  it("reconciles a missing artifact-presence reference when a later step writes the same target", async () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    const prepareStep: Any = {
      id: "plan-prepare-1",
      description: "Prepare final summary document for attendees-summary-confirmed.md.",
      status: "pending",
      error: "Step expected an artifact reference/presence but none was detected.",
    };
    const writeStep: Any = {
      id: "plan-write-2",
      description: "Write attendees-summary-confirmed.md with the verified totals.",
      status: "pending",
    };
    (executor as Any).plan = { description: "Plan", steps: [prepareStep, writeStep] };
    expect((executor as Any).resolveStepExecutionContract(prepareStep).mode).toBe(
      "artifact_presence_required",
    );
    expect((executor as Any).resolveStepExecutionContract(prepareStep).targetPaths).toContain(
      "attendees-summary-confirmed.md",
    );
    (executor as Any).executeStep = vi.fn(async (target: Any) => {
      if (target.id === "plan-prepare-1") {
        target.status = "failed";
        target.error = "Step expected an artifact reference/presence but none was detected.";
        target.completedAt = Date.now();
        return;
      }

      target.status = "completed";
      target.completedAt = Date.now();
      (executor as Any).recordArtifactMutationLedgerEntry("attendees-summary-confirmed.md", {
        stepId: target.id,
        tool: "write_file",
        evidence: {
          tool_success: true,
          canonical_tool: "write_file",
          reported_path: path.resolve("/tmp", "attendees-summary-confirmed.md"),
          artifact_registered: true,
          fs_exists: true,
          mtime_after_step_start: true,
          size_bytes: 453,
        },
      });
    });

    await expect((executor as Any).executePlan()).resolves.toBeUndefined();
    expect((executor as Any).daemon.logEvent).toHaveBeenCalledWith(
      "task-1",
      "step_contract_reconciled_posthoc",
      expect.objectContaining({
        stepId: "plan-prepare-1",
        reconciledBy: "equivalent_artifact_evidence_presence_required",
        details: expect.objectContaining({ matchedTargets: ["attendees-summary-confirmed.md"] }),
      }),
    );
    expect((executor as Any).getResolvedRecoveredFailureStepIds()).toEqual(["plan-prepare-1"]);
  });

  it("returns from executePlan without emitting a timeout when the task was cancelled by the user", async () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    const step: Any = { id: "plan-cancel-1", description: "Keep working", status: "pending" };
    (executor as Any).plan = { description: "Plan", steps: [step] };
    (executor as Any).executeStep = vi.fn(async () => {
      (executor as Any).cancelled = true;
      (executor as Any).cancelReason = "user";
      throw new Error("Request cancelled");
    });

    await expect((executor as Any).executePlan()).resolves.toBeUndefined();

    expect(step.status).not.toBe("failed");
    expect((executor as Any).daemon.logEvent).not.toHaveBeenCalledWith(
      "task-1",
      "step_timeout",
      expect.anything(),
    );
  });

  it("pauses the plan after the step that began to wait for an event", async () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    const steps: Any[] = [
      { id: "wait-1", description: "Start the render and wait for it", status: "pending" },
      { id: "wait-2", description: "Download the video", status: "pending" },
    ];
    let waiting = false;
    Object.assign((executor as Any).daemon, { parkForEventWait: vi.fn(() => waiting) });
    (executor as Any).plan = { description: "Plan", steps };
    (executor as Any).executeStep = vi.fn(async (target: Any) => {
      target.status = "completed";
      waiting = target.id === "wait-1";
    });

    await expect((executor as Any).executePlan()).resolves.toBeUndefined();
    expect((executor as Any).executeStep).toHaveBeenCalledTimes(1);
    expect(steps.map((step) => step.status)).toEqual(["completed", "pending"]);

    // The event arrived: the plan goes on with the step that needed it.
    waiting = false;
    await expect((executor as Any).executePlan()).resolves.toBeUndefined();
    expect(steps.map((step) => step.status)).toEqual(["completed", "completed"]);
  });

  describe("a step whose work runs on a GPU machine", () => {
    let folder: string;
    beforeEach(() => {
      folder = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "cowork-gpu-step-"));
    });
    afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

    const renderStep = (): Any => ({
      id: "render",
      description: "Render the frames on the machine and show four of them",
      kind: "primary",
      outputs: ["previews/frame-01.png"],
      requiredTools: ["gpu_job_start", "gpu_job_wait"],
      status: "pending",
    });

    function createGpuExecutor(responses: LLMResponse[]): { executor: Any; calls: string[] } {
      const gpuExecutor = createExecutorWithStubs(responses, {}) as Any;
      const calls: string[] = [];
      gpuExecutor.workspace.path = folder;
      gpuExecutor.getAvailableTools = vi
        .fn()
        .mockReturnValue(
          ["gpu_job_start", "gpu_job_wait", "gpu_run_command", "gpu_download", "write_file"].map(
            (name) => ({ name, description: "", input_schema: { type: "object", properties: {} } }),
          ),
        );
      gpuExecutor.toolRegistry.executeTool = vi.fn(async (name: string, input: Any) => {
        calls.push(name);
        if (name !== "gpu_download") return { success: true, machine: "box" };
        const file = path.join("previews", path.basename(input.path));
        fs.mkdirSync(path.join(folder, "previews"), { recursive: true });
        fs.writeFileSync(path.join(folder, file), "png");
        return { success: true, machine: "box", files: [file], file_count: 1, bytes: 3 };
      });
      return { executor: gpuExecutor, calls };
    }

    it("counts a downloaded file as the file the step had to make", async () => {
      const { executor: gpuExecutor } = createGpuExecutor([
        toolUseResponse("gpu_job_start", { command: "./render" }),
        ...Array.from({ length: 7 }, (_, index) =>
          toolUseResponse("gpu_run_command", { command: `ls frames/${index}` }),
        ),
        toolUseResponse("gpu_download", { path: "out/frame-01.png", to: "previews" }),
        toolUseResponse("gpu_job_wait", { job_id: "job-1" }),
        textResponse("The frames are rendered."),
      ]);
      const step = renderStep();
      await gpuExecutor.executeStep(step);
      expect(step.status, String(step.error)).toBe("completed");
    });

    it("still fails when nothing came to the workspace", async () => {
      const { executor: gpuExecutor } = createGpuExecutor([
        toolUseResponse("gpu_job_start", { command: "./render" }),
        toolUseResponse("gpu_job_wait", { job_id: "job-1" }),
        textResponse("The frames are rendered."),
      ]);
      const step = renderStep();
      await gpuExecutor.executeStep(step);
      expect(step.status).toBe("failed");
      expect(step.error).toContain("written artifact");
    });

    it("finishes without a download when its files stay on the machine", async () => {
      const { executor: gpuExecutor, calls } = createGpuExecutor([
        toolUseResponse("gpu_run_command", { command: "make marble_preview && ls -l" }),
        textResponse("marble_preview is built on the machine and runs."),
      ]);
      const step: Any = {
        id: "build",
        description:
          "Build marble_preview on the GPU machine and render frames/test-01.exr there with it",
        kind: "primary",
        outputs: [],
        requiredTools: ["gpu_run_command"],
        status: "pending",
      };
      gpuExecutor.plan = { description: "Plan", steps: [step, renderStep()] };
      await gpuExecutor.executeStep(step);
      expect(step.status, String(step.error)).toBe("completed");
      expect(calls).toEqual(["gpu_run_command"]);
      const logged = gpuExecutor.daemon.logEvent.mock.calls.map((call: Any[]) => call[1]);
      expect(logged).not.toContain("step_contract_escalated");
    });

    it("does not miss a remote frame in the workspace before a check that renders it", async () => {
      const { executor: gpuExecutor, calls } = createGpuExecutor([
        toolUseResponse("gpu_run_command", { command: "./marble_preview --frame 1" }),
        textResponse("OK"),
      ]);
      const step: Any = {
        id: "compare",
        description:
          "Run marble_preview on the GPU machine to render frames/test-01.png and compare it with the reference",
        kind: "verification",
        outputs: [],
        requiredTools: [],
        status: "pending",
      };
      gpuExecutor.plan = { description: "Plan", steps: [step, renderStep()] };
      await gpuExecutor.executeStep(step);
      expect(String(step.error ?? "")).not.toContain("missing_required_workspace_artifact");
      expect(calls).toEqual(["gpu_run_command"]);
      expect(step.status, String(step.error)).toBe("completed");
    });

    it.each([
      "Verify the final PDF about remote work is readable",
      "Compare docs/gpu-guide.md with the source and list gaps",
      "Verify the video file rendered on the GPU machine was saved for the user",
    ])("still misses a file that is not in the workspace: %s", async (description) => {
      const { executor: gpuExecutor } = createGpuExecutor([textResponse("OK")]);
      const step: Any = {
        id: "check-film",
        description,
        kind: "verification",
        outputs: [],
        requiredTools: [],
        status: "pending",
      };
      gpuExecutor.plan = { description: "Plan", steps: [step, renderStep()] };
      await gpuExecutor.executeStep(step);
      expect(step.status).toBe("failed");
    });

    it("is not pushed or failed while its job is waited for", async () => {
      const { executor: gpuExecutor } = createGpuExecutor([
        toolUseResponse("gpu_job_start", { command: "./render" }),
        toolUseResponse("gpu_job_wait", { job_id: "job-1" }),
        textResponse("The job runs. I go on when it ends."),
      ]);
      gpuExecutor.daemon.isWaitingForEvent = vi.fn(
        () => gpuExecutor.toolRegistry.executeTool.mock.calls.length === 2,
      );
      const step = renderStep();
      await gpuExecutor.executeStep(step);
      expect(step.status).toBe("in_progress");
      const logged = gpuExecutor.daemon.logEvent.mock.calls.map((call: Any[]) => call[1]);
      expect(logged).not.toContain("step_contract_escalated");
      expect(logged).not.toContain("step_failed");
    });

    it.each([
      ["names the GPU tools", ["gpu_job_start", "gpu_job_wait"]],
      // Then the contract asks for write_file, which the downloaded file stands for.
      ["names no tools", []],
    ])("goes on after its wait without starting the job again: plan %s", async (_case, tools) => {
      const { executor: gpuExecutor, calls } = createGpuExecutor([
        textResponse("Both halves are rendered and four frames are in previews."),
      ]);
      fs.mkdirSync(path.join(folder, "previews"));
      fs.writeFileSync(path.join(folder, "previews", "frame-01.png"), "png");
      const now = Date.now();
      const step = { ...renderStep(), requiredTools: tools };
      const history: Any[] = [
        { type: "step_started", payload: { step: { id: step.id } } },
        // The timeline also starts tool groups as steps.
        { type: "step_started", payload: { groupId: "tools:step:render:1" } },
        { type: "step_started", payload: { step: { id: "tool_lane:step:c1" } } },
        { type: "tool_result", payload: { tool: "gpu_job_start", result: { success: true } } },
        { type: "file_created", payload: { path: "previews/frame-01.png" } },
        { type: "tool_result", payload: { tool: "gpu_job_wait", result: { success: true } } },
        { type: "event_wait_parked", payload: {} },
      ].map((event, index) => ({ id: `e${index}`, taskId: "task-1", timestamp: now, ...event }));
      gpuExecutor.daemon.getTaskEvents = vi.fn((_id: string, options?: { types?: string[] }) =>
        history.filter((event) => !options?.types || options.types.includes(event.type)),
      );

      await gpuExecutor.executeStep(step);

      expect(step.status, String(step.error)).toBe("completed");
      expect(calls).toEqual([]);
      const sent = JSON.stringify(gpuExecutor.conversationHistory);
      expect(sent).toContain("CONTINUING AFTER A WAIT");
    });

    describe("the contract the model reads", () => {
      const createStep = (overrides: Any = {}): Any => ({
        id: "source",
        description: "Create render.py and scene.json in the shared root, saving preview.png there",
        kind: "primary",
        outputs: [],
        requiredTools: ["gpu_run_command"],
        status: "pending",
        ...overrides,
      });
      const contractFor = (step: Any, agentConfig?: Any, prompt?: string): Any => {
        const { executor: gpuExecutor } = createGpuExecutor([]);
        if (agentConfig) gpuExecutor.task.agentConfig = agentConfig;
        if (prompt) gpuExecutor.task.prompt = gpuExecutor.task.rawPrompt = prompt;
        gpuExecutor.plan = { description: "Plan", steps: [step, renderStep()] };
        return gpuExecutor.resolveStepExecutionContract(step);
      };

      it.each([
        ["declares no local outputs", []],
        ["leaves the outputs out", undefined],
      ])("lets a remote write act without a local file: plan %s", (_case, outputs) => {
        expect(contractFor(createStep({ outputs }))).toMatchObject({
          mode: "analysis_only",
          contractReason: "remote_machine_action_required",
          requiresMutation: false,
          requiresArtifactEvidence: false,
          targetPaths: [],
          requiredExtensions: [],
          artifactKind: "none",
        });
      });

      it("tells the model to act on the machine, and finishes without a local file", async () => {
        const { executor: gpuExecutor, calls } = createGpuExecutor([
          toolUseResponse("gpu_run_command", { command: "tee render.py" }),
          textResponse("render.py, scene.json and preview.png are in the shared root."),
        ]);
        const step = createStep();
        gpuExecutor.plan = { description: "Plan", steps: [step, renderStep()] };
        await gpuExecutor.executeStep(step);
        expect(step.status, String(step.error)).toBe("completed");
        expect(calls).toEqual(["gpu_run_command"]);
        const sent = JSON.stringify(gpuExecutor.conversationHistory);
        expect(sent).toContain("Contract mode: remote_action");
        expect(sent).toContain("It is not read-only");
        expect(sent).not.toContain("analysis_or_readonly_step");
        expect(sent).not.toContain("Contract mode: analysis_only");
      });

      it.each([
        "Inspect render.py in the shared root",
        "Verify render.py exists in the shared root",
      ])("keeps a step that only looks read-only: %s", (description) => {
        expect(contractFor(createStep({ description })).contractReason).toBe(
          "analysis_or_readonly_step",
        );
      });

      it("keeps a check, a read-only request and a restricted role as they were", () => {
        expect(contractFor(createStep({ kind: "verification" })).contractReason).toBe(
          "analysis_or_readonly_step",
        );
        expect(
          contractFor(createStep(), undefined, "Review the renderer. Do not modify any files.")
            .contractReason,
        ).toBe("readonly_constraint_detected");
        const restricted = { toolRestrictions: ["group:write"] };
        expect(contractFor(createStep(), restricted).contractReason).toBe(
          "readonly_constraint_detected",
        );
        expect(contractFor(createStep({ outputs: undefined }), restricted).contractReason).toBe(
          "mutation_tools_restricted_by_role",
        );
      });

      it("still requires the local file a step declares", () => {
        expect(contractFor(renderStep())).toMatchObject({
          mode: "mutation_required",
          contractReason: "step_requires_artifact_mutation",
          targetPaths: ["previews/frame-01.png"],
        });
      });
    });
  });

  it("does not convert an in-flight cancellation into an incomplete-step failure", async () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    const step: Any = { id: "plan-cancel-2", description: "Run the command", status: "pending" };
    (executor as Any).plan = { description: "Plan", steps: [step] };
    (executor as Any).executeStep = vi.fn(async (target: Any) => {
      target.status = "in_progress";
      (executor as Any).cancelled = true;
      (executor as Any).cancelReason = "user";
    });

    await expect((executor as Any).executePlan()).resolves.toBeUndefined();

    expect((executor as Any).daemon.logEvent).not.toHaveBeenCalledWith(
      "task-1",
      "progress_update",
      expect.objectContaining({ message: expect.stringContaining("Execution incomplete") }),
    );
    expect((executor as Any).daemon.logEvent).not.toHaveBeenCalledWith(
      "task-1",
      "progress_update",
      expect.objectContaining({ message: expect.stringContaining("Step failed") }),
    );
  });

  it("still emits step_timeout when the abort came from an execution timeout", async () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    const step: Any = { id: "plan-timeout-1", description: "Keep working", status: "pending" };
    (executor as Any).plan = { description: "Plan", steps: [step] };
    (executor as Any).executeStep = vi.fn(async () => {
      (executor as Any).cancelled = true;
      (executor as Any).cancelReason = "timeout";
      throw new Error("Request cancelled");
    });

    await expect((executor as Any).executePlan()).rejects.toThrow("Task failed");

    expect(step.status).toBe("failed");
    expect((executor as Any).daemon.logEvent).toHaveBeenCalledWith(
      "task-1",
      "step_timeout",
      expect.objectContaining({
        timeout: 900000,
        message: "Step timed out after 900s",
      }),
    );
  });

  it("requires a direct answer when prompt asks for a decision and summary is artifact-only", () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    (executor as Any).task.title = "Review YouTube video";
    (executor as Any).task.prompt =
      "Transcribe this YouTube video and let me know if I should spend my time watching it or skip it.";
    (executor as Any).fileOperationTracker.getCreatedFiles.mockReturnValue([
      "Dan_Koe_Video_Review.pdf",
    ]);
    (executor as Any).lastNonVerificationOutput = "Created: Dan_Koe_Video_Review.pdf";
    (executor as Any).lastAssistantOutput = "Created document successfully.";

    const guardError = (executor as Any).getFinalResponseGuardError();
    expect(guardError).toContain("missing direct answer");
  });

  it("allows completion when recommendation is explicitly present for decision prompts", () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    (executor as Any).task.title = "Review YouTube video";
    (executor as Any).task.prompt =
      "Transcribe this YouTube video and let me know if I should spend my time watching it or skip it.";
    (executor as Any).fileOperationTracker.getCreatedFiles.mockReturnValue([
      "Dan_Koe_Video_Review.pdf",
    ]);
    (executor as Any).lastNonVerificationOutput =
      "Recommendation: Skip this video unless you are new to creator-economy basics; it is likely not worth your time.";
    (executor as Any).toolResultMemory = [{ tool: "web_fetch", summary: "Fetched the transcript" }];
    (executor as Any).plan = {
      description: "Plan",
      steps: [{ id: "1", description: "Review transcript and recommend", status: "completed" }],
    };

    const guardError = (executor as Any).getFinalResponseGuardError();
    expect(guardError).toBeNull();
  });

  it("does not require direct answer for artifact-only tasks without question intent", () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    (executor as Any).task.title = "Generate PDF report";
    (executor as Any).task.prompt = "Create a PDF report from the attached data.";
    (executor as Any).fileOperationTracker.getCreatedFiles.mockReturnValue(["report.pdf"]);
    (executor as Any).lastNonVerificationOutput = "Created: report.pdf";

    const guardError = (executor as Any).getFinalResponseGuardError();
    expect(guardError).toBeNull();
  });

  it("accepts a concise operational status when the prompt explicitly asks whether execution succeeded", () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    (executor as Any).task.title = "Create and verify a file";
    (executor as Any).task.prompt =
      "Create exactly one file at /tmp/result.txt containing ok. Report whether the operation succeeded.";
    (executor as Any).fileOperationTracker.getCreatedFiles.mockReturnValue(["/tmp/result.txt"]);
    (executor as Any).lastNonVerificationOutput = "The file was successfully created and verified.";
    (executor as Any).toolResultMemory = [
      { tool: "read_file", summary: "Read back /tmp/result.txt: ok" },
    ];
    (executor as Any).plan = {
      description: "Plan",
      steps: [{ id: "1", description: "Create and verify the file", status: "completed" }],
    };

    const contract = (executor as Any).buildCompletionContract();

    expect(contract.allowsOperationalStatus).toBe(true);
    expect(contract.requiresDecisionSignal).toBe(false);
    expect((executor as Any).getFinalResponseGuardError()).toBeNull();
  });

  it("requires direct answer for non-video advisory prompts too", () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    (executor as Any).task.title = "Stack choice";
    (executor as Any).task.prompt =
      "Compare option A and option B and tell me which one I should choose.";
    (executor as Any).lastNonVerificationOutput = "Created: comparison.md";

    const guardError = (executor as Any).getFinalResponseGuardError();
    expect(guardError).toContain("missing direct answer");
  });

  it("pauses when assistant asks blocking questions", async () => {
    executor = createExecutorWithStubs(
      [
        textResponse(
          "Please choose the required input file path:\n1) inputs/demand-letter.txt\n2) inputs/buyer-demand-letter.txt\nReply with 1 or 2.",
        ),
      ],
      {},
    );
    (executor as Any).shouldPauseForQuestions = true;
    (executor as Any).shouldPauseForRequiredDecision = true;

    const step: Any = { id: "3", description: "Clarify requirements", status: "pending" };

    await expect((executor as Any).executeStep(step)).rejects.toMatchObject({
      name: "AwaitingUserInputError",
    });
  });

  it.each([
    ["request_takeover", "Structured input request dismissed by user"],
    [
      "write_file",
      "The person has taken over this computer. Do not use computer or browser tools until they hand it back",
    ],
  ])(
    "pauses a mutation step immediately after %s is blocked by human control",
    async (tool, error) => {
      executor = createExecutorWithStubs(
        [
          toolUseResponse(
            tool,
            tool === "write_file"
              ? { path: "report.txt", content: "Verified" }
              : { reason: "Verify the dashboard" },
          ),
        ],
        {},
      );
      executor.shouldPauseForQuestions = true;
      executor.shouldPauseForRequiredDecision = true;
      executor.getAvailableTools.mockReturnValue([
        { name: tool, description: "", input_schema: { type: "object", properties: {} } },
      ]);
      executor.toolRegistry.executeTool = vi.fn(async () => {
        throw new Error(error);
      });
      const step: Any = {
        id: "takeover-report",
        description: "Write report.txt after human verification",
        status: "pending",
      };

      await expect(executor.executeStep(step)).rejects.toMatchObject({
        name: "AwaitingUserInputError",
        message: expect.stringContaining("hand the computer back"),
      });
      expect(executor.toolRegistry.executeTool).toHaveBeenCalledTimes(1);
      expect(executor.callLLMWithRetry).toHaveBeenCalledTimes(1);
      expect(step.status).not.toBe("completed");
      expect(
        executor.conversationHistory.some(
          (message: Any) =>
            Array.isArray(message.content) &&
            message.content.some((block: Any) => block.type === "tool_result" && block.is_error),
        ),
      ).toBe(true);
    },
  );

  it("uses the last assistant explanation when finalizing a required-decision pause", () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    (executor as Any).daemon.updateTaskStatus = vi.fn();
    (executor as Any).lastAwaitingUserInputReasonCode = "required_decision";
    (executor as Any).lastAssistantText =
      "Please choose the required input file path:\n1) inputs/demand-letter.txt\n2) inputs/buyer-demand-letter.txt\nReply with 1 or 2.";
    (executor as Any).lastAssistantOutput = (executor as Any).lastAssistantText;
    (executor as Any).lastNonVerificationOutput = "required_decision";
    (executor as Any).buildResultSummary = vi.fn().mockReturnValue("required_decision");
    (executor as Any).getContentFallback = vi.fn().mockReturnValue("required_decision");

    (executor as Any).pauseForOutstandingRequiredDecision();

    expect((executor as Any).daemon.logEvent).toHaveBeenCalledWith(
      "task-1",
      "task_paused",
      expect.objectContaining({
        message: expect.stringContaining("Please choose the required input file path"),
        reason: "required_decision",
      }),
    );
  });

  it.each([
    ["strict", [{ stepId: "1", reason: "Left the universe", replacements: [] }], 1],
    ["strict", [], 0],
    ["balanced", [{ stepId: "1", reason: "Left the universe", replacements: [] }], 0],
  ])(
    "under the %s policy, findings %j after a step add %i recovery steps",
    async (policy, findings, added) => {
      executor = createExecutorWithStubs([], {});
      const step: Any = { id: "1", description: "Draft chapter one", status: "pending" };
      (executor as Any).task.agentConfig = { stepIntentAlignmentPolicy: policy };
      (executor as Any).plan = { description: "Plan", steps: [step] };
      (executor as Any).planRevisionCount = 0;
      (executor as Any).maxPlanRevisions = 5;
      (executor as Any).preflightWorkspaceCheck = vi.fn().mockReturnValue(false);
      (executor as Any).maybeRealignLowAlignmentStep = vi.fn().mockResolvedValue(false);
      (executor as Any).maybeDecomposeComplexStep = vi.fn().mockResolvedValue(false);
      (executor as Any).buildObservedStepAlignmentText = vi.fn().mockReturnValue("Wrote a chapter");
      (executor as Any).findMisalignedSteps = vi.fn().mockResolvedValue(findings);
      (executor as Any).executeStep = vi.fn(async (current: Any) => {
        current.status = "completed";
      });
      const revise = vi.fn().mockReturnValue(true);
      (executor as Any).requestPlanRevision = revise;

      await (executor as Any).executePlan();

      const drift = revise.mock.calls.filter(
        (call) => call[1] === "post_execution_step_intent_drift",
      );
      expect(drift).toHaveLength(added);
      expect((executor as Any).findMisalignedSteps).toHaveBeenCalledTimes(
        policy === "strict" ? 1 : 0,
      );
    },
  );

  it("does not render internal user-action reason codes as pause messages", async () => {
    executor = createExecutorWithStubs([], {});
    const step: Any = {
      id: "verify-release",
      description: "Verify the release event",
      status: "pending",
    };
    const userMessage =
      "I could not fetch the deployment safety page needed to verify the release. Reply with whether I should continue using the available OpenAI announcement or stop here.";

    (executor as Any).plan = { steps: [step] };
    (executor as Any).preflightWorkspaceCheck = vi.fn().mockReturnValue(false);
    (executor as Any).maybeRealignLowAlignmentStep = vi.fn().mockResolvedValue(false);
    (executor as Any).maybeDecomposeComplexStep = vi.fn().mockResolvedValue(false);
    (executor as Any).executeStep = vi.fn().mockRejectedValue(
      new AwaitingUserInputError("user_action_required_failure", {
        reasonCode: "user_action_required_failure",
        userMessage,
      }),
    );

    await (executor as Any).executePlan();

    expect((executor as Any).daemon.logEvent).toHaveBeenCalledWith(
      "task-1",
      "task_paused",
      expect.objectContaining({
        message: userMessage,
        reason: "user_action_required_failure",
      }),
    );
    expect((executor as Any).daemon.logEvent).not.toHaveBeenCalledWith(
      "task-1",
      "task_paused",
      expect.objectContaining({
        message: "user_action_required_failure",
      }),
    );
  });

  it("planning guidance tells the model to collect missing user-specific facts", () => {
    executor = createExecutorWithStubs([], {});

    const prompt = (executor as Any).buildPlanningTurnGuidancePrompt({
      toolDescriptions: "",
      planningGuidance: "",
    });

    expect(prompt).toContain("user-specific facts");
    expect(prompt).toContain("exact dates, years, amounts, identifiers");
    expect(prompt).toContain("collect those facts from the user instead of inventing them");
  });

  it("pauses when verification feedback requires the user's exact dates", async () => {
    executor = createExecutorWithStubs(
      [
        textResponse(
          'This is not the requested deliverable.\n\nWhat needs to change:\n- Include the user’s actual dates or tax years, not "8+ years".\n- Keep it framed as the legal question, not the answer.',
        ),
      ],
      {},
    );
    (executor as Any).shouldPauseForQuestions = true;
    (executor as Any).shouldPauseForRequiredDecision = true;

    const step: Any = {
      id: "3-dates",
      description: "Verification: one written problem statement with your dates.",
      status: "pending",
      kind: "verification",
    };

    await expect((executor as Any).executeStep(step)).rejects.toMatchObject({
      name: "AwaitingUserInputError",
    });
  });

  it.each([
    {
      tool: "run_command",
      error: { status: 429 },
      message: "HTTP 429 Too Many Requests",
      pauses: false,
    },
    { tool: "web_fetch", error: { status: 403 }, message: "HTTP 403 Forbidden", pauses: false },
    { tool: "read_file", error: { code: "EACCES" }, message: "Permission denied", pauses: false },
    { tool: "web_fetch", error: { code: "EAUTH" }, message: "認証に失敗しました", pauses: true },
    {
      tool: "web_fetch",
      error: { code: "INTEGRATION_DISCONNECTED" },
      message: "接続不可",
      returnsFailure: true,
      pauses: true,
    },
  ])(
    "routes $tool failures using the actual tool error: $message",
    async ({ tool, error, message, pauses, returnsFailure }) => {
      const input =
        tool === "run_command"
          ? { command: "node script.js" }
          : tool === "web_fetch"
            ? { url: "https://example.test/data" }
            : { path: "data.txt" };
      const executor = createExecutorWithStubs(
        [toolUseResponse(tool, input), textResponse("Could not retrieve the source data.")],
        {},
      ) as Any;
      executor.shouldPauseForQuestions = true;
      executor.maxPlanRevisions = 0;
      executor.toolRegistry.executeTool = vi.fn(async () => {
        if (returnsFailure) return { success: false, error: message, ...error };
        throw Object.assign(new Error(message), error);
      });

      const step: Any = {
        id: "typed-tool-failure",
        description: "Retrieve the source data",
        status: "pending",
      };
      const execution = executor.executeStep(step);
      if (pauses) {
        await expect(execution).rejects.toMatchObject({
          name: "AwaitingUserInputError",
          reasonCode: "user_action_required_failure",
        });
      } else {
        await execution;
        expect(step.status).toBe("failed");
      }
      expect(executor.toolRegistry.executeTool).toHaveBeenCalledTimes(1);
    },
  );

  it("fails with user_action_required when required-input pauses are disabled", async () => {
    executor = createExecutorWithStubs(
      [
        textResponse(
          "Please choose the required input file path:\n1) inputs/demand-letter.txt\n2) inputs/buyer-demand-letter.txt\nReply with 1 or 2.",
        ),
        textResponse(
          "Please choose the required input file path:\n1) inputs/demand-letter.txt\n2) inputs/buyer-demand-letter.txt\nReply with 1 or 2.",
        ),
        textResponse(
          "Please choose the required input file path:\n1) inputs/demand-letter.txt\n2) inputs/buyer-demand-letter.txt\nReply with 1 or 2.",
        ),
      ],
      {},
    );
    (executor as Any).shouldPauseForQuestions = false;
    (executor as Any).shouldPauseForRequiredDecision = false;

    const step: Any = { id: "3b", description: "Clarify requirements", status: "pending" };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("failed");
    expect(String(step.error || "")).toContain("User action required");
  });

  it("does not treat non-blocking exploratory questions as required-decision blockers", async () => {
    executor = createExecutorWithStubs(
      [textResponse("Who is the primary user for this feature and what outcomes matter most?")],
      {},
    );
    (executor as Any).shouldPauseForQuestions = false;
    (executor as Any).shouldPauseForRequiredDecision = true;

    const step: Any = { id: "3d", description: "Explore product context", status: "pending" };

    await (executor as Any).executeStep(step);
    expect(step.status).toBe("completed");
  });

  it("does not pause on optional follow-up offers phrased as questions", async () => {
    executor = createExecutorWithStubs(
      [
        textResponse(
          "I finished the scaffold and can keep going. If you want, I can run a quick compile-safety pass next.",
        ),
      ],
      {},
    );
    (executor as Any).shouldPauseForQuestions = true;
    (executor as Any).shouldPauseForRequiredDecision = true;

    const step: Any = { id: "3d2", description: "Continue implementation", status: "pending" };

    await (executor as Any).executeStep(step);
    expect(step.status).toBe("completed");
  });

  it("pauses when the assistant explicitly states it cannot continue without required input", async () => {
    executor = createExecutorWithStubs(
      [
        textResponse(
          "I cannot continue until you provide the required App Group ID. Reply with the value to proceed.",
        ),
      ],
      {},
    );
    (executor as Any).shouldPauseForQuestions = true;
    (executor as Any).shouldPauseForRequiredDecision = true;

    const step: Any = { id: "3d3", description: "Configure app group", status: "pending" };

    await expect((executor as Any).executeStep(step)).rejects.toMatchObject({
      name: "AwaitingUserInputError",
    });
  });

  it("does not pause on non-question progress text that mentions integration availability", async () => {
    executor = createExecutorWithStubs(
      [
        textResponse(
          "Captured command context and integration availability scope. Ready to proceed with the lightweight health checks.",
        ),
      ],
      {},
    );
    (executor as Any).shouldPauseForQuestions = true;
    (executor as Any).shouldPauseForRequiredDecision = true;

    const step: Any = { id: "3e", description: "Capture mention context", status: "pending" };

    await (executor as Any).executeStep(step);
    expect(step.status).toBe("completed");
  });

  it("pauses for required decisions even when autonomous question pausing is disabled", async () => {
    executor = createExecutorWithStubs(
      [
        textResponse(
          "1) Which counterparty demand file should I use?\n2) Confirm the agreement path.",
        ),
      ],
      {},
    );
    (executor as Any).shouldPauseForQuestions = false;
    (executor as Any).shouldPauseForRequiredDecision = true;

    const step: Any = { id: "3c", description: "Resolve required documents", status: "pending" };

    await expect((executor as Any).executeStep(step)).rejects.toMatchObject({
      name: "AwaitingUserInputError",
    });
  });

  it("does not fail a step as limitation-only when tools already ran and only input-dependent errors occurred", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("glob", { pattern: "**/*" }),
        toolUseResponse("read_file", { path: "." }),
        textResponse(
          "I cannot run deeper telemetry in this environment, but fallback checks completed with current evidence.",
        ),
      ],
      {
        glob: { success: true, matches: ["tmp.txt"] },
      },
    );
    (executor as Any).toolRegistry.executeTool = vi.fn(async (name: string) => {
      if (name === "read_file") {
        throw new Error("Failed to read file: EISDIR: illegal operation on a directory, read");
      }
      if (name === "glob") {
        return { success: true, matches: ["tmp.txt"] };
      }
      return { success: true };
    });

    const step: Any = { id: "3f", description: "Fallback lane checks", status: "pending" };

    await (executor as Any).executeStep(step);
    expect(step.status).toBe("completed");
    expect(String(step.error || "")).not.toContain("limitation statement");
  });

  it("skips quality refine passes for recovery steps even when qualityPasses=2", async () => {
    executor = createExecutorWithStubs([textResponse("Fallback path complete.")], {});
    (executor as Any).task.agentConfig = { qualityPasses: 2 };
    const step: Any = {
      id: "3g",
      description: "Summary fallback lane outcome",
      status: "pending",
      kind: "recovery",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("completed");
    expect((executor as Any).callLLMWithRetry).toHaveBeenCalledTimes(1);
  });

  it("skips workspace preflight pauses when user input is disabled", () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    (executor as Any).shouldPauseForQuestions = false;
    (executor as Any).classifyWorkspaceNeed = vi.fn().mockReturnValue("needs_existing");
    (executor as Any).pauseForUserInput = vi.fn();

    const shouldPause = (executor as Any).preflightWorkspaceCheck();

    expect(shouldPause).toBe(false);
    expect((executor as Any).pauseForUserInput).not.toHaveBeenCalled();
  });

  it("treats provider cancellation messages as abort-like errors", () => {
    executor = createExecutorWithStubs([textResponse("done")], {});

    expect((executor as Any).isAbortLikeError(new Error("Request cancelled"))).toBe(true);
    expect((executor as Any).isAbortLikeError(new Error("Request canceled"))).toBe(true);
  });

  it("does not infer write_file content from assistant narration fallback", () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    (executor as Any).lastAssistantText = "Now let me write the full whitepaper:";
    (executor as Any).lastNonVerificationOutput = "Now let me write the full whitepaper:";
    (executor as Any).lastAssistantOutput = "Now let me write the full whitepaper:";

    const inferred = (executor as Any).inferMissingParameters("write_file", {
      path: "NexusChain-Whitepaper.md",
    });

    expect(inferred.input.content).toBeUndefined();
  });

  it("does not infer create_document content from assistant narration fallback", () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    (executor as Any).lastAssistantText = "Now let me write the full whitepaper:";
    (executor as Any).lastNonVerificationOutput = "Now let me write the full whitepaper:";
    (executor as Any).lastAssistantOutput = "Now let me write the full whitepaper:";

    const inferred = (executor as Any).inferMissingParameters("create_document", {
      filename: "spec.docx",
      format: "docx",
    });

    expect(inferred.input.content).toBeUndefined();
  });

  it("normalizes web_search region EU to ALL for Brave API compatibility", () => {
    executor = createExecutorWithStubs([], {});

    const inferred = (executor as Any).inferMissingParameters("web_search", {
      query: "AI Act legal personhood",
      region: "EU",
    });

    expect(inferred.modified).toBe(true);
    expect(inferred.input.region).toBe("ALL");
    expect(inferred.inference).toMatch(/EU.*ALL/);
  });

  it("fails write/create deliverable steps when no file mutation evidence exists", async () => {
    executor = createExecutorWithStubs(
      Array.from({ length: 6 }, () =>
        textResponse("I wrote the complete whitepaper and it is ready."),
      ),
      {},
    );

    const step: Any = {
      id: "artifact-1",
      description: "Write the complete KARU founding whitepaper document",
      status: "pending",
    };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("failed");
    expect(String(step.error || "")).toMatch(
      /Missing successful calls for: write_file|artifact_write_checkpoint_failed|written artifact/i,
    );
  });

  it("re-prompts mutation-required steps that try to finish with text-only output before writing", async () => {
    const responses: LLMResponse[] = [
      textResponse("I wrote the complete whitepaper and it is ready."),
      toolUseResponse("write_file", {
        path: "KARU_Whitepaper.md",
        content: "# KARU founding whitepaper\n",
      }),
      textResponse("Done."),
    ];

    executor = createExecutorWithStubs(responses, {
      write_file: {
        success: true,
        path: "/tmp/KARU_Whitepaper.md",
      },
    });

    const step: Any = {
      id: "artifact-end-turn-1",
      description: "Write the complete KARU founding whitepaper document",
      status: "pending",
    };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("completed");
    expect((executor.toolRegistry.executeTool as Any).mock.calls).toEqual([
      [
        "write_file",
        {
          path: "KARU_Whitepaper.md",
          content: "# KARU founding whitepaper\n",
        },
      ],
    ]);
    expect((executor.callLLMWithRetry as Any).mock.calls.length).toBeGreaterThanOrEqual(3);

    const finalUserMessage = (executor.conversationHistory as Any[])
      .filter((entry) => entry.role === "user")
      .map((entry) => entry.content)
      .flat()
      .filter((block: Any) => block?.type === "text")
      .map((block: Any) => String(block.text || ""))
      .find((text: string) => text.includes("Do not finalize this step with text-only output."));

    expect(finalUserMessage).toContain("workspace/canvas mutation is still required");
  });

  it("does not treat directory-only mutation evidence as satisfying write contract", () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-dir-evidence-"));
    (executor as Any).workspace.path = tempDir;
    const dirPath = path.join(tempDir, "backend/src/services/ais");
    fs.mkdirSync(dirPath, { recursive: true });

    try {
      const satisfies = (executor as Any).mutationEvidenceSatisfiesWriteContract({
        tool_success: true,
        canonical_tool: "create_directory",
        reported_path: dirPath,
        artifact_registered: true,
        fs_exists: true,
        mtime_after_step_start: true,
        size_bytes: null,
      });
      expect(satisfies).toBe(false);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it.each([
    "Remove the unused lodash import from src/utils.ts.",
    "Move the formatDate helper into helpers.ts and update imports.",
    "Edit config.yaml to set retries=3; don't remove existing keys.",
  ])("requires edit_file, not delete/rename, for in-file edits: %s", (description) => {
    executor = createExecutorWithStubs([], {});
    const step: Any = { id: "in-file-edit", description, status: "pending" };
    const tools = Array.from((executor as Any).resolveStepExecutionContract(step).requiredTools);
    expect(tools).toContain("edit_file");
    expect(tools).not.toContain("delete_file");
    expect(tools).not.toContain("rename_file");
  });

  it.each([
    ["Delete src/utils.ts from the workspace.", "delete_file"],
    ["Rename a.ts to b.ts.", "rename_file"],
  ])("requires the file-level tool when the verb targets the file: %s", (description, tool) => {
    executor = createExecutorWithStubs([], {});
    const step: Any = { id: "file-level-op", description, status: "pending" };
    const tools = Array.from((executor as Any).resolveStepExecutionContract(step).requiredTools);
    expect(tools).toContain(tool);
    expect(tools).not.toContain("edit_file");
  });

  it("does not infer an edit from a filename inside a negated clause", () => {
    executor = createExecutorWithStubs([], {});
    const step: Any = {
      id: "negated-filename",
      description: "Update the changelog summary in your reply. Do not modify package.json.",
      status: "pending",
    };
    const tools = Array.from((executor as Any).resolveStepExecutionContract(step).requiredTools);
    expect(tools).not.toContain("edit_file");
  });

  it("accepts an edit of a named artifact without requiring an unrelated write_file call", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-named-artifact-edit-"));
    const targetPath = path.join(tempDir, "native-probe.txt");
    fs.writeFileSync(targetPath, "alpha=1\nbeta=1\n");
    executor = createExecutorWithStubs(
      [
        toolUseResponse("edit_file", {
          file_path: "native-probe.txt",
          old_string: "alpha=1",
          new_string: "alpha=2",
        }),
        toolUseResponse("read_file", { path: "native-probe.txt" }),
        textResponse("Updated native-probe.txt and verified alpha=2 and beta=1."),
      ],
      {},
    );
    executor.workspace.path = tempDir;
    executor.toolRegistry.executeTool = vi.fn(async (name: string) => {
      if (name === "edit_file") {
        fs.writeFileSync(targetPath, "alpha=2\nbeta=1\n");
        return { success: true, file_path: "native-probe.txt", replacements: 1 };
      }
      if (name === "read_file") {
        return { content: fs.readFileSync(targetPath, "utf8"), path: "native-probe.txt" };
      }
      throw new Error(`Unexpected tool: ${name}`);
    });
    const step: Any = {
      id: "named-artifact-edit",
      description:
        "Edit native-probe.txt by replacing alpha=1 with alpha=2, preserving beta=1. Read it back to check it, then finish. Do not use other files or network tools.",
      status: "pending",
    };
    executor.task.prompt = step.description;
    try {
      const contract = executor.resolveStepExecutionContract(step);
      expect(Array.from(contract.requiredTools)).toContain("edit_file");
      expect(Array.from(contract.requiredTools)).not.toContain("write_file");
      await executor.executeStep(step);
      expect(step.status, String(step.error || "")).toBe("completed");
      expect(fs.readFileSync(targetPath, "utf8")).toBe("alpha=2\nbeta=1\n");
      expect(executor.toolRegistry.executeTool.mock.calls.map((call: Any[]) => call[0])).toEqual([
        "edit_file",
        "read_file",
      ]);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("treats verified run_command workspace writes as satisfying write_file contract", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("run_command", {
          command: "mkdir -p research/wiki && printf '# Research Wiki\\n' > research/wiki/index.md",
        }),
        textResponse("Saved research/wiki/index.md"),
      ],
      {},
    );
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-run-command-write-"));
    (executor as Any).workspace.path = tempDir;
    (executor as Any).toolRegistry.executeTool = vi.fn(async (name: string) => {
      if (name === "run_command") {
        const targetPath = path.join(tempDir, "research/wiki/index.md");
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.writeFileSync(targetPath, "# Research Wiki\n");
        return { success: true, stdout: "", stderr: "", exitCode: 0 };
      }
      return { success: true };
    });

    const step: Any = {
      id: "artifact-run-command-write",
      description: "Write the research vault home note to `research/wiki/index.md`.",
      status: "pending",
    };

    try {
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("completed");
      expect(String(step.error || "")).toBe("");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("treats a verified run_command file update as satisfying edit_file contract", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-run-command-edit-"));
    const targetPath = path.join(tempDir, "marker.txt");
    fs.writeFileSync(targetPath, "BEFORE");
    executor = createExecutorWithStubs(
      [
        toolUseResponse("run_command", {
          command: "printf %s AFTER > marker.txt",
        }),
        textResponse("Updated marker.txt."),
      ],
      {},
    );
    (executor as Any).workspace.path = tempDir;
    (executor as Any).toolRegistry.executeTool = vi.fn(async (name: string) => {
      if (name === "run_command") {
        fs.writeFileSync(targetPath, "AFTER");
        return { success: true, stdout: "", stderr: "", exitCode: 0 };
      }
      return { success: true };
    });

    const step: Any = {
      id: "artifact-run-command-edit",
      description: "Modify the existing file `marker.txt` using `printf %s AFTER > marker.txt`.",
      status: "pending",
    };

    try {
      const contract = (executor as Any).resolveStepExecutionContract(step);
      expect(Array.from(contract.requiredTools)).toContain("edit_file");

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
      expect(fs.readFileSync(targetPath, "utf8")).toBe("AFTER");
      expect((executor.toolRegistry.executeTool as Any).mock.calls).toEqual([
        ["run_command", { command: "printf %s AFTER > marker.txt" }],
      ]);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("treats run_command task file events as satisfying write_file contract when the command mutates a workspace file", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("run_command", { command: "node scripts/build-wiki.js" }),
        textResponse("Saved the research wiki home note."),
      ],
      {},
    );
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-run-command-event-write-"));
    const mutationEvents: Any[] = [];
    (executor as Any).workspace.path = tempDir;
    (executor as Any).daemon.getTaskEvents = vi.fn((_taskId: string, opts?: Any) => {
      const requestedTypes = Array.isArray(opts?.types) ? new Set(opts.types) : null;
      return mutationEvents.filter((event) => !requestedTypes || requestedTypes.has(event.type));
    });
    (executor as Any).toolRegistry.executeTool = vi.fn(async (name: string) => {
      if (name === "run_command") {
        const relativePath = "research/wiki/home.md";
        const targetPath = path.join(tempDir, relativePath);
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.writeFileSync(targetPath, "# Home\n");
        mutationEvents.push({
          id: "evt-1",
          taskId: "task-1",
          type: "file_created",
          timestamp: Date.now(),
          payload: { path: relativePath },
        });
        return { success: true, stdout: "", stderr: "", exitCode: 0 };
      }
      return { success: true };
    });

    const step: Any = {
      id: "artifact-run-command-event-write",
      description: "Write the research wiki home note.",
      status: "pending",
    };

    try {
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("completed");
      expect(String(step.error || "")).toBe("");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  describe("steps that run a script", () => {
    const invoicePrompt =
      "Turn the invoices in this folder into a spreadsheet with a total per vendor, " +
      "then run the check script.";
    const checkCommand = "python3 check_totals.py vendor-totals.xlsx";
    let workspaceDir: string;

    beforeEach(() => {
      workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-script-step-"));
      fs.mkdirSync(path.join(workspaceDir, "scripts"));
      for (const file of ["check_totals.py", "scripts/build.sh", "vendor-totals.xlsx"]) {
        fs.writeFileSync(path.join(workspaceDir, file), "content");
        ageFile(file, 60_000);
      }
    });

    afterEach(() => {
      fs.rmSync(workspaceDir, { recursive: true, force: true });
    });

    const ageFile = (file: string, ageMs: number) => {
      // An odd number: a whole second is how a drive without finer times stamps a file.
      const time = new Date(Math.floor((Date.now() - ageMs) / 2) * 2 + 1);
      fs.utimesSync(path.join(workspaceDir, file), time, time);
      return time;
    };

    /** The last step of a plan whose earlier step made the spreadsheet. */
    const prepareStep = (description: string, responses: LLMResponse[] = []) => {
      executor = createExecutorWithStubs([...responses, textResponse("All totals match.")], {});
      const run = executor as Any;
      run.workspace.path = workspaceDir;
      run.task.prompt = invoicePrompt;
      const step: Any = { id: "3", description, kind: "primary", status: "pending" };
      run.plan = {
        description: "Plan",
        steps: [
          {
            id: "2",
            description: "Create vendor-totals.xlsx with a total per vendor",
            kind: "primary",
            status: "completed",
          },
          step,
        ],
      };
      return { run, step };
    };

    /** Runs the step; its one command does what `onCommand` does. */
    const runStep = async (description: string, onCommand: () => void = () => {}) => {
      const { run, step } = prepareStep(description, [
        toolUseResponse("run_command", { command: checkCommand }),
      ]);
      run.toolRegistry.executeTool = vi.fn(async () => {
        onCommand();
        return { success: true, stdout: "All 4 vendor totals match.\n", stderr: "", exitCode: 0 };
      });
      await run.executeStep(step);
      return { run, step };
    };

    /** What an earlier step leaves behind when it writes a file with a file tool. */
    const recordEarlierWrite = (run: Any, file: string) => {
      const stats = fs.statSync(path.join(workspaceDir, file));
      run.currentStepId = "2";
      const evidence = run.collectMutationEvidence({
        toolName: "create_spreadsheet",
        input: { filename: file },
        result: { success: true, path: file },
        stepStartedAt: stats.mtimeMs - 10,
      });
      run.recordArtifactMutationLedgerEntry(evidence.reported_path, {
        stepId: "2",
        tool: "create_spreadsheet",
        evidence,
      });
      run.currentStepId = "3";
    };

    it.each([
      "Run check_totals.py on the spreadsheet",
      "Run check_totals.py on vendor-totals.xlsx",
      "Run the validation script on vendor-totals.xlsx",
      "Run `python3 check_totals.py vendor-totals.xlsx`",
      "Execute scripts/build.sh",
      "Verify the totals with check_totals.py",
      "Run check_totals.py on the spreadsheet created in step 2 and make sure the totals match",
    ])("does not require a file change: %s", (description) => {
      const { run, step } = prepareStep(description);
      const contract = run.resolveStepExecutionContract(step);
      expect(contract.requiresMutation).toBe(false);
      expect(contract.requiresArtifactEvidence).toBe(false);
      expect(Array.from(contract.requiredTools)).toEqual(["run_command"]);
    });

    it.each([
      "Run check_totals.py and save the result to result.txt",
      "Run check_totals.py > result.txt",
      "Run check_totals.py, with the result in result.txt",
      "Run check_totals.py, then add a grand total to vendor-totals.xlsx",
      "Write scripts/report.py and run it",
      "Fix check_totals.py and run it on vendor-totals.xlsx",
      "Run check_totals.py and correct vendor-totals.xlsx",
      "Run check_totals.py and highlight mismatches in vendor-totals.xlsx",
      "Run check_totals.py to fill in the totals in vendor-totals.xlsx",
    ])("still requires the file change a step asks for: %s", (description) => {
      const { run, step } = prepareStep(description);
      expect(run.resolveStepExecutionContract(step).mode).toBe("mutation_required");
    });

    it("does not complete a step that only said it corrected the file", async () => {
      const { step } = await runStep("Run check_totals.py and correct vendor-totals.xlsx");
      expect(step.status).toBe("failed");
      expect(String(step.error)).toContain("contract_unmet_write_required");
    });

    it.each([
      "Run check_totals.py on the spreadsheet",
      "Run check_totals.py on vendor-totals.xlsx",
      "Verify the totals with the check script",
    ])("does not complete without running the script: %s", async (description) => {
      const { run, step } = prepareStep(description, [textResponse("All totals match.")]);
      await run.executeStep(step);
      expect(step.status).toBe("failed");
      expect(String(step.error)).toContain("Missing successful calls for: run_command");
    });

    it("reminds the model once to run the script", async () => {
      const { run, step } = prepareStep("Run check_totals.py on the spreadsheet", [
        textResponse("All totals match."),
        toolUseResponse("run_command", { command: checkCommand }),
      ]);
      run.toolRegistry.executeTool = vi.fn(async () => ({
        success: true,
        stdout: "All 4 vendor totals match.\n",
        stderr: "",
        exitCode: 0,
      }));
      await run.executeStep(step);
      expect(String(step.error || "")).toBe("");
      expect(step.status).toBe("completed");
      expect(run.toolRegistry.executeTool).toHaveBeenCalledTimes(1);
    });

    it("does not ask for a command the task can't run", async () => {
      const description = "Run check_totals.py on the spreadsheet";
      const noShell = prepareStep(description);
      noShell.run.toolRegistry.getTools = () => [{ name: "read_file" }];
      const restricted = prepareStep(description);
      restricted.run.task.agentConfig = { toolRestrictions: ["run_command"] };
      for (const { run, step } of [noShell, restricted]) {
        const contract = run.resolveStepExecutionContract(step);
        expect(contract.requiresMutation).toBe(false);
        expect(Array.from(contract.requiredTools)).toEqual([]);
      }
    });

    it("leaves the tools to a plan that declared its outputs or tools", () => {
      const { run, step } = prepareStep("Run check_totals.py on the spreadsheet");
      const requiredTools = (fields: Any) =>
        Array.from(run.resolveStepExecutionContract({ ...step, ...fields }).requiredTools);
      expect(requiredTools({ outputs: [] })).toEqual([]);
      expect(requiredTools({ requiredTools: ["read_file"] })).toEqual(["read_file"]);
    });

    it("counts a script that ran before the step paused for an event", async () => {
      const { run, step } = prepareStep("Run check_totals.py on the spreadsheet");
      run.getStepWorkBeforeWait = () => ({
        startedAt: Date.now() - 5_000,
        tools: ["run_command"],
      });
      await run.executeStep(step);
      expect(String(step.error || "")).toBe("");
      expect(step.status).toBe("completed");
    });

    it("completes once the script ran, without asking for a write", async () => {
      const { run, step } = await runStep("Run check_totals.py on the spreadsheet");
      expect(String(step.error || "")).toBe("");
      expect(step.status).toBe("completed");
      expect(run.toolRegistry.executeTool).toHaveBeenCalledTimes(1);
      const events = run.daemon.logEvent.mock.calls.map((call: Any[]) => call[1]);
      expect(events).not.toContain("step_contract_escalated");
    });

    it("lets the script a check step runs write its own files", async () => {
      const { step } = await runStep("Run the check script on vendor-totals.xlsx", () =>
        fs.writeFileSync(path.join(workspaceDir, "vendor-totals.xlsx"), "recalculated"),
      );
      expect(String(step.error || "")).toBe("");
      expect(step.status).toBe("completed");
    });

    it("still fails a check step that edits the script it should run", async () => {
      const { run, step } = prepareStep("Verify the totals with the check script", [
        toolUseResponse("edit_file", { file_path: "check_totals.py", old: "a", new: "b" }),
      ]);
      run.toolRegistry.executeTool = vi.fn(async () => {
        fs.writeFileSync(path.join(workspaceDir, "check_totals.py"), "always passes");
        return { success: true, path: "check_totals.py" };
      });
      await run.executeStep(step);
      expect(step.status).toBe("failed");
      expect(String(step.error)).toContain("performed a workspace mutation");
    });

    it("still fails a check step that edits the script through the shell", async () => {
      const { run, step } = prepareStep("Verify the totals with the check script", [
        toolUseResponse("run_command", { command: "sed -i '' 's/a/b/' check_totals.py" }),
      ]);
      run.toolRegistry.executeTool = vi.fn(async () => {
        fs.writeFileSync(path.join(workspaceDir, "check_totals.py"), "always passes");
        return { success: true, stdout: "", stderr: "", exitCode: 0 };
      });
      await run.executeStep(step);
      expect(String(step.error)).toContain("performed a workspace mutation");
    });

    it("requires a script that does not exist yet, but finds one in a subfolder", () => {
      const missing = prepareStep("Run split_vendors.py on vendor-totals.xlsx");
      expect(missing.run.resolveStepExecutionContract(missing.step).mode).toBe("mutation_required");
      const nested = prepareStep("Run build.sh on vendor-totals.xlsx");
      expect(nested.run.resolveStepExecutionContract(nested.step).requiresMutation).toBe(false);
    });

    it("does not blame a check for a file the step before it just wrote", async () => {
      ageFile("vendor-totals.xlsx", 400);
      const { step } = await runStep("Check that the totals in vendor-totals.xlsx are right");
      expect(String(step.error || "")).toBe("");
      expect(step.status).toBe("completed");
    });

    it("does not credit a step with a file the step before it just wrote", () => {
      ageFile("vendor-totals.xlsx", 400);
      const { run, step } = prepareStep("Update vendor-totals.xlsx with a grand total");
      const stepContract = run.resolveStepExecutionContract(step);
      expect(stepContract.mode).toBe("mutation_required");
      run.daemon.getTaskEvents = vi.fn().mockReturnValue([
        {
          id: "evt-1",
          taskId: "task-1",
          type: "file_created",
          timestamp: Date.now() - 390,
          payload: { path: "vendor-totals.xlsx" },
        },
      ]);
      const collect = () =>
        run.collectMutationEvidence({
          toolName: "run_command",
          input: { command: checkCommand },
          result: { success: true, exitCode: 0 },
          stepStartedAt: Date.now(),
          stepContract,
        });
      expect(collect()).toBeNull();
    });

    // A coarse clock can give both writes the same time. The times here are set, not read from the
    // clock: a pause between the write and a Date.now() made the new write look too old.
    it.each([
      { differs: "only the size", content: "with a grand total", laterMs: 0 },
      { differs: "only the time", content: "changed", laterMs: 4 },
    ])(
      "tells its own write from an earlier one however close together they are: $differs differs",
      ({ content, laterMs }) => {
        const { run, step } = prepareStep("Update vendor-totals.xlsx with a grand total");
        const stepContract = run.resolveStepExecutionContract(step);
        const file = path.join(workspaceDir, "vendor-totals.xlsx");
        const earlier = ageFile("vendor-totals.xlsx", 0);
        const before = fs.statSync(file);
        recordEarlierWrite(run, "vendor-totals.xlsx");
        const collect = () =>
          run.collectMutationEvidence({
            toolName: "run_command",
            input: { command: checkCommand },
            result: { success: true, exitCode: 0 },
            stepStartedAt: earlier.getTime() + 2,
            stepContract,
          });
        expect(collect()).toBeNull();

        fs.writeFileSync(file, content);
        const later = new Date(earlier.getTime() + laterMs);
        fs.utimesSync(file, later, later);
        const after = fs.statSync(file);
        expect(after.mtimeMs === before.mtimeMs).toBe(laterMs === 0);
        expect(after.size === before.size).toBe(laterMs !== 0);
        expect(collect()?.reported_path).toBe(file);
      },
    );
  });

  it("does not treat run_command path mentions without a real file write as mutation evidence", () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-run-command-path-only-"));
    (executor as Any).workspace.path = tempDir;

    try {
      const evidence = (executor as Any).collectMutationEvidence({
        toolName: "run_command",
        input: {
          command: "printf 'planned output: research/wiki/index.md\\n'",
        },
        result: {
          success: true,
          stdout: "planned output: research/wiki/index.md\n",
          stderr: "",
          exitCode: 0,
        },
        stepStartedAt: Date.now(),
      });
      expect(evidence).toBeNull();
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("does not treat directory-only run_command mutations as satisfying write contract", () => {
    executor = createExecutorWithStubs([textResponse("done")], {});
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-run-command-dir-only-"));
    (executor as Any).workspace.path = tempDir;

    try {
      fs.mkdirSync(path.join(tempDir, "research/wiki"), { recursive: true });
      const evidence = (executor as Any).collectMutationEvidence({
        toolName: "run_command",
        input: { command: "mkdir -p research/wiki" },
        result: { success: true, stdout: "", stderr: "", exitCode: 0 },
        stepStartedAt: Date.now(),
      });
      expect(evidence).toBeNull();
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("fails fast with write checkpoint when required write_file is never attempted", async () => {
    const responses: LLMResponse[] = Array.from({ length: 16 }, (_, i) =>
      toolUseResponse("create_directory", { path: `backend/src/services/ais/p${i}` }),
    );
    executor = createExecutorWithStubs(responses, {});
    (executor as Any).getAvailableTools = vi.fn().mockReturnValue([
      {
        name: "create_directory",
        description: "",
        input_schema: { type: "object", properties: {} },
      },
      { name: "write_file", description: "", input_schema: { type: "object", properties: {} } },
      { name: "list_directory", description: "", input_schema: { type: "object", properties: {} } },
      { name: "read_file", description: "", input_schema: { type: "object", properties: {} } },
    ]);
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-required-write-checkpoint-"));
    (executor as Any).workspace.path = tempDir;
    (executor as Any).toolRegistry.executeTool = vi.fn(async (name: string, input: Any) => {
      if (name === "create_directory") {
        const relPath = String(input?.path || "");
        fs.mkdirSync(path.resolve(tempDir, relPath), { recursive: true });
        return { success: true, path: relPath };
      }
      return { success: true };
    });

    const step: Any = {
      id: "ais-ingestion-write-checkpoint",
      description:
        "Implement AIS ingestion in `/backend/src/services/ais/` with separate connectors (`backend/marinetrafficClient.ts`, `backend/unAisClient.ts`) and a normalizer (`backend/normalizeAisRecord.ts`) that outputs a unified schema.",
      status: "pending",
    };

    try {
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("failed");
      expect(String(step.error || "")).toMatch(
        /artifact_write_checkpoint_failed|tool-only turns with policy-blocked/i,
      );
      expect((executor as Any).callLLMWithRetry.mock.calls.length).toBeLessThanOrEqual(7);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("does not treat reported artifact path alone as successful mutation evidence", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("generate_presentation", {
          filename: "contract_negotiation_training.pptx",
          slides: [{ title: "Intro", bullets: ["A"] }],
        }),
        ...Array.from({ length: 6 }, () =>
          textResponse("Saved contract_negotiation_training.pptx"),
        ),
      ],
      {
        generate_presentation: {
          success: true,
          path: "contract_negotiation_training.pptx",
          slideCount: 1,
        },
      },
    );
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-pptx-missing-"));
    (executor as Any).workspace.path = tempDir;

    const step: Any = {
      id: "artifact-generate-pptx-missing",
      description:
        "Create output file contract_negotiation_training.pptx and ensure the presentation is written",
      status: "pending",
    };

    try {
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("failed");
      expect(String(step.error || "")).toMatch(
        /missing successful calls for: write_file|artifact_write_checkpoint_failed|written artifact/i,
      );
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("keeps write/create deliverable steps completed when a file mutation succeeds", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("write_file", { path: "KARU_Whitepaper.md", content: "# KARU" }),
        textResponse("Saved the complete whitepaper to KARU_Whitepaper.md"),
      ],
      {
        write_file: { success: true, path: "KARU_Whitepaper.md" },
      },
    );
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-write-file-"));
    (executor as Any).workspace.path = tempDir;
    fs.writeFileSync(path.join(tempDir, "KARU_Whitepaper.md"), "# KARU");

    const step: Any = {
      id: "artifact-2",
      description: "Write the complete KARU founding whitepaper document",
      status: "pending",
    };

    try {
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("completed");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("keeps discovery and native app resolution available to office verification steps", () => {
    executor = createExecutorWithStubs([], {});
    executor.task.prompt = "Verify the actual two-page Word handout with Pages.";
    const step = {
      id: "verify-office",
      description: "Verify handout.docx pagination",
      kind: "verification",
      status: "pending",
    };
    const contract = executor.resolveStepExecutionContract(step);
    const allowed = executor.buildStepToolAllowlist(
      contract,
      "verification",
      "auto",
      step.description,
    );
    expect(allowed.has("tool_search")).toBe(true);
    expect(allowed.has("resolve_app_bundle_id")).toBe(true);
  });

  it("keeps read-only constraints when the task also requests a shell command", () => {
    executor = createExecutorWithStubs([], {});
    const request =
      "In this workspace, use the run_command tool to run the read-only command wc -l orders.csv. Report the output and whether it includes the header. Do not modify files.";
    executor.task.title = "Count orders.csv lines";
    executor.task.rawPrompt = request;
    executor.task.prompt = request;
    (executor as Any).getEffectiveTaskDomain = vi.fn().mockReturnValue("code");
    (executor as Any).isExecuteLikeToolMode = vi.fn().mockReturnValue(true);
    (executor as Any).followUpRequiresCommandExecution = vi.fn().mockReturnValue(true);

    const step: Any = {
      id: "read-only-command",
      description: "Run 'wc -l /tmp/orders.csv' via the shell to get line count and filename.",
      status: "pending",
    };

    const contract = (executor as Any).resolveStepExecutionContract(step);
    const requiredTools = Array.from(contract.requiredTools);

    expect((executor as Any).promptHasReadOnlyConstraint(request)).toBe(true);
    expect((executor as Any).detectExecutionRequirement(request)).toBe(true);
    expect(contract.mode).toBe("analysis_only");
    expect(contract.requiresMutation).toBe(false);
    expect(contract.requiresArtifactEvidence).toBe(false);
    expect(requiredTools).not.toContain("write_file");
    expect(requiredTools).not.toContain("edit_file");
  });

  it("keeps the requested spreadsheet mutation when only other files are protected", () => {
    executor = createExecutorWithStubs([], {});
    const request =
      "Read only source.csv, create output.xlsx, and do not access or modify any other files.";
    executor.task.title = "Create a spreadsheet from source.csv";
    executor.task.rawPrompt = request;
    executor.task.prompt = request;

    const contract = (executor as Any).resolveStepExecutionContract({
      id: "create-output-workbook",
      description:
        "Invoke `create_spreadsheet` exactly once to create output.xlsx with the verified source data.",
      outputs: ["output.xlsx"],
      requiredTools: ["create_spreadsheet"],
      status: "pending",
    });

    expect((executor as Any).promptHasReadOnlyConstraint(request)).toBe(false);
    expect(contract.mode).toBe("mutation_required");
    expect(contract.requiresMutation).toBe(true);
    expect(Array.from(contract.requiredTools)).toContain("create_spreadsheet");
  });

  it("fails a required build that the worker role forbids rather than completing an analysis substitute", async () => {
    executor = createExecutorWithStubs(
      [textResponse("I am read-only and cannot create index.html. No files were created.")],
      {},
    );
    executor.task.workerRole = "researcher";
    executor.task.prompt = "Build kickoff-planner/index.html. Create the actual offline app.";
    executor.task.agentConfig = {
      readOnlyExecution: true,
      executionMode: "verified",
      permissionMode: "plan",
      toolRestrictions: ["group:write"],
    };
    const step = {
      id: "build",
      description: "Create kickoff-planner/index.html using write_file.",
      status: "pending",
    };
    expect(executor.resolveStepExecutionContract(step).contractReason).toBe(
      "mutation_tools_restricted_by_role",
    );
    await executor.executeStep(step);
    expect(step.status).toBe("failed");
    expect((step as Any).error).toContain("worker role forbids");
  });

  describe("a read-only final check", () => {
    // A trimmed final-check prompt: role text, the quoted request, then guidance on tools.
    const finalCheckPrompt = (request: string) =>
      [
        "WORKER ROLE: Verifier",
        "Require command, test, or build output only for actions the Task prompt itself asked for.",
        `Task prompt: ${request}`,
        "## Instructions",
        "8. Do not modify project files.",
        "12. To inspect .xlsx, .xlsm, .docx, .pptx or .pdf files use parse_document.",
      ].join("\n");
    const sceneRequest = "Bir vadi sahnesi hazırla, iki kareyi karşılaştır ve iyisini seç.";
    const deckRequest = "Create a PowerPoint presentation about our launch plan.";
    let folder: string;

    beforeEach(() => {
      folder = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-final-check-"));
    });
    afterEach(() => {
      fs.rmSync(folder, { recursive: true, force: true });
    });

    async function runCheck(opts: {
      request: string;
      description: string;
      responses: LLMResponse[];
      results: Record<string, Any>;
      readOnly?: boolean;
    }): Promise<Any> {
      executor = createExecutorWithStubs(opts.responses, opts.results);
      const runtime = executor as Any;
      runtime.getAvailableTools = () =>
        ["analyze_image", "glob", "parse_document", "read_file", "list_directory"].map((name) => ({
          name,
          description: "",
          input_schema: { type: "object", properties: {} },
        }));
      runtime.workspace.path = folder;
      runtime.task.prompt = finalCheckPrompt(opts.request);
      if (opts.readOnly !== false) {
        runtime.task.workerRole = "verifier";
        runtime.task.agentConfig = {
          readOnlyExecution: true,
          executionMode: "verified",
          permissionMode: "plan",
          toolRestrictions: ["group:write"],
        };
      }
      const step: Any = {
        id: "check",
        description: opts.description,
        kind: "verification",
        outputs: [],
        status: "pending",
      };
      runtime.plan = { description: "Plan", steps: [step] };
      await runtime.executeStep(step);
      return step;
    }

    const comparePictures = {
      description: "Verify: Compare green.png and purple.png visually, checking their palettes.",
      results: { analyze_image: { success: true, analysis: "Green and purple." } },
    };
    const compareResponses = () => [
      toolUseResponse("analyze_image", { path: "green.png", prompt: "Describe the palette." }),
      textResponse("OK\nThe two pictures have different palettes."),
    ];

    it("passes a picture comparison without asking for a presentation", async () => {
      fs.writeFileSync(path.join(folder, "green.png"), "g");
      fs.writeFileSync(path.join(folder, "purple.png"), "p");
      const step = await runCheck({
        ...comparePictures,
        request: sceneRequest,
        responses: compareResponses(),
      });
      expect(step.status, String(step.error || "")).toBe("completed");
    });

    it("passes a check of one deliverable when the request also asked for another type", async () => {
      fs.writeFileSync(path.join(folder, "green.png"), "g");
      const step = await runCheck({
        ...comparePictures,
        request: `${deckRequest} Also make two pictures.`,
        responses: compareResponses(),
      });
      expect(step.status, String(step.error || "")).toBe("completed");
    });

    it("accepts a file it read when the step names only the type", async () => {
      const step = await runCheck({
        request: sceneRequest,
        description: "Verify the PDF document has three pages.",
        responses: [
          toolUseResponse("parse_document", { path: "out/launch.pdf" }),
          textResponse("OK\nThree pages."),
        ],
        results: { parse_document: { success: true, detected_type: "pdf", page_count: 3 } },
      });
      expect(step.status, String(step.error || "")).toBe("completed");
    });

    it("fails when the presentation it checks is missing", async () => {
      const description = "Verify the presentation file exists and has five slides.";
      const lookForDeck = () => toolUseResponse("glob", { pattern: "**/*.pptx" });
      const reported = await runCheck({
        request: deckRequest,
        description,
        responses: [lookForDeck(), textResponse("FAIL_BLOCKING\nThere is no presentation file.")],
        results: { glob: { success: true, matches: [] } },
      });
      expect(reported.status).toBe("failed");

      const overlooked = await runCheck({
        request: deckRequest,
        description,
        responses: [lookForDeck(), textResponse("OK")],
        results: { glob: { success: true, matches: [] } },
      });
      expect(overlooked.status).toBe("failed");
      expect(String(overlooked.error)).toContain("expected artifact file evidence");
    });

    it("still fails a normal task's own check when the requested presentation is missing", async () => {
      fs.writeFileSync(path.join(folder, "green.png"), "g");
      const step = await runCheck({
        ...comparePictures,
        request: deckRequest,
        responses: compareResponses(),
        readOnly: false,
      });
      expect(step.status).toBe("failed");
      expect(String(step.error)).toContain("missing required artifact types: .pptx");
    });
  });

  it("does not fail descriptive meta steps for mutation when they do not express read-only intent", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("write_file", { path: "report.md", content: "# Findings" }),
        textResponse("Saved the markdown report."),
      ],
      {
        write_file: { success: true, path: "report.md" },
      },
    );
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-meta-step-"));
    (executor as Any).workspace.path = tempDir;
    fs.writeFileSync(path.join(tempDir, "report.md"), "# Findings");

    const step: Any = {
      id: "meta-output-step",
      description:
        "Output should be a written Markdown report unless you want a different format later.",
      status: "pending",
    };

    try {
      expect((executor as Any).resolveStepExecutionContract(step).mode).toBe("analysis_only");
      await (executor as Any).executeStep(step);
      expect(step.status, String(step.error || "")).toBe("completed");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  async function runSingleFileMutationStep(opts: {
    description: string;
    tool: "edit_file" | "write_file";
    relPath: string;
    responses?: LLMResponse[];
  }): Promise<{ step: Any; fileNow: string }> {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-equivalent-mutation-"));
    const target = path.join(tempDir, opts.relPath);
    fs.writeFileSync(target, "value = 1");
    const input =
      opts.tool === "edit_file"
        ? { file_path: opts.relPath, old_string: "value = 1", new_string: "value = 2" }
        : { path: opts.relPath, content: "value = 2" };
    executor = createExecutorWithStubs(
      opts.responses || [
        toolUseResponse(opts.tool, input),
        textResponse(`Updated ${opts.relPath} as requested.`),
      ],
      {},
    );
    (executor as Any).toolRegistry.getTools = () => (executor as Any).getAvailableTools();
    (executor as Any).workspace.path = tempDir;
    (executor as Any).task.prompt = opts.description;
    executor.toolRegistry.executeTool = vi.fn(async (name: string) => {
      if (name === "edit_file" || name === "write_file") {
        fs.writeFileSync(target, "value = 2");
        return name === "edit_file"
          ? { success: true, file_path: opts.relPath, replacements: 1 }
          : { success: true, path: opts.relPath, bytesWritten: 9 };
      }
      return { success: true };
    });
    const step: Any = {
      id: "equivalent-mutation",
      description: opts.description,
      status: "pending",
    };
    try {
      await (executor as Any).executeStep(step);
      return { step, fileNow: fs.readFileSync(target, "utf8") };
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  it.each([
    ["Fix the failing assertion in parser.test.ts", "edit_file", "parser.test.ts"],
    ["Remove the unused import from a.ts", "edit_file", "a.ts"],
    ["Fix the null check in parser.ts", "write_file", "parser.ts"],
    ["Make the xlsx parser in xlsx.ts handle merged cells", "edit_file", "xlsx.ts"],
    ["Implement the PDF export feature in pdf-export.ts", "write_file", "pdf-export.ts"],
  ] as const)(
    "accepts an equivalent file mutation for %s (via %s)",
    async (description, tool, relPath) => {
      const { step, fileNow } = await runSingleFileMutationStep({ description, tool, relPath });
      expect(step.status, String(step.error || "")).toBe("completed");
      expect(fileNow).toBe("value = 2");
    },
  );

  describe("steps whose plan states their outputs and tools", () => {
    const contractFor = (fields: Any) =>
      (executor as Any).resolveStepExecutionContract({
        id: "declared",
        kind: "primary",
        status: "pending",
        ...fields,
      });

    it("requires the declared file in any language, whatever the wording", () => {
      executor = createExecutorWithStubs([], {});
      const contract = contractFor({
        description: "Die wichtigsten Punkte zusammenfassen",
        outputs: ["zusammenfassung.md"],
        requiredTools: [],
      });
      expect(contract.mode).toBe("mutation_required");
      expect(contract.targetPaths).toEqual(["zusammenfassung.md"]);
      expect(Array.from(contract.requiredTools)).toEqual(["write_file"]);
    });

    it("requires no write when the plan says the step changes nothing", () => {
      executor = createExecutorWithStubs([], {});
      const contract = contractFor({
        description: "Work out how to fix the import in src/a.ts and write up the options",
        outputs: [],
        requiredTools: [],
      });
      expect(contract.mode).toBe("analysis_only");
      expect(Array.from(contract.requiredTools)).toEqual([]);
    });

    it("lets a declared command produce the file", () => {
      executor = createExecutorWithStubs([], {});
      const contract = contractFor({
        description: "Run the export script",
        outputs: ["out/data.csv"],
        requiredTools: ["run_command"],
      });
      expect(contract.requiresMutation).toBe(true);
      expect(Array.from(contract.requiredTools)).toEqual(["run_command"]);
    });

    it("ignores declared tools that do not exist", () => {
      executor = createExecutorWithStubs([], {});
      (executor as Any).toolRegistry.getTools = () => [{ name: "grep" }];
      const contract = contractFor({
        description: "Find usages",
        outputs: [],
        requiredTools: ["grep", "made_up_tool"],
      });
      expect(Array.from(contract.requiredTools)).toEqual(["grep"]);
    });

    it("keeps a read-only task read-only even when the plan declares a write", () => {
      executor = createExecutorWithStubs([], {});
      executor.task.prompt = executor.task.rawPrompt =
        "Review src/a.ts and do not modify any files.";
      const contract = contractFor({
        description: "Fix the import",
        outputs: ["src/a.ts"],
        requiredTools: ["edit_file"],
      });
      expect(contract.mode).toBe("analysis_only");
      expect(Array.from(contract.requiredTools)).toEqual([]);
    });
  });

  it("never requires both write_file and edit_file", () => {
    executor = createExecutorWithStubs([], {});
    (executor as Any).toolRegistry.getTools = () => (executor as Any).getAvailableTools();
    const required = (description: string): string[] =>
      Array.from(
        (executor as Any).resolveStepExecutionContract({
          id: "contract",
          description,
          status: "pending",
        }).requiredTools,
      );

    for (const description of [
      "Fix the failing test in parser.test.ts",
      "Remove the unused import from src/a.ts",
      "Update config.json to add the timeout key",
      "Write unit tests for the CSV importer in csv.test.ts",
    ]) {
      const tools = required(description);
      expect(tools.includes("write_file") && tools.includes("edit_file"), description).toBe(false);
    }
    expect(required("Fix the failing test in parser.test.ts")).toEqual(["edit_file"]);
  });

  it("completes a new workbook's inspection without requiring a file edit", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("list_directory", { path: "." }),
        textResponse("No source document was supplied and workshop-budget.xlsx does not exist."),
      ],
      { list_directory: { success: true, files: [] } },
    );
    (executor as Any).toolRegistry.getTools = () => (executor as Any).getAvailableTools();
    (executor as Any).task.prompt = "Create workshop-budget.xlsx with a total formula.";
    const description =
      "Inspect the supplied fields: item names Venue, Catering, Materials, and Credit; EUR amounts 900, 450, 125, and -50; and budget cap 2000. Confirm that this is a new workbook with no source document to modify, and check whether workshop-budget.xlsx already exists in the session workspace before writing.";
    const step: Any = {
      id: "inspect",
      description,
      status: "pending",
    };
    const contract = (executor as Any).resolveStepExecutionContract(step);
    expect([...contract.requiredTools]).not.toContain("edit_file");
    expect([...contract.requiredTools]).not.toContain("write_file");
    expect([...contract.requiredTools]).not.toContain("create_spreadsheet");
    expect(contract.mode).toBe("analysis_only");
    await (executor as Any).executeStep(step);
    expect(step.status, String(step.error || "")).toBe("completed");
  });

  it.each([
    ["search_files", { query: "getUser", path: "src" }],
    ["run_command", { command: "rg -n getUser src" }],
  ] as const)("satisfies an explicit grep requirement with %s", async (tool, input) => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse(tool, input),
        textResponse("Found 2 usages of getUser: src/a.ts:10 and src/b.ts:22."),
      ],
      {},
    );
    (executor as Any).toolRegistry.getTools = () => [
      { name: "grep" },
      { name: "search_files" },
      { name: "run_command" },
      { name: "read_file" },
    ];
    executor.toolRegistry.executeTool = vi.fn(async () => ({
      success: true,
      matches: [{ path: "src/a.ts", line: 10 }],
      stdout: "src/a.ts:10:getUser",
      exitCode: 0,
    }));
    const step: Any = {
      id: "grep-equivalent",
      description: "Use grep to find all usages of getUser in src",
      requiredTools: ["grep"],
      status: "pending",
    };
    expect(Array.from((executor as Any).resolveStepExecutionContract(step).requiredTools)).toEqual([
      "grep",
    ]);
    await (executor as Any).executeStep(step);
    expect(step.status, String(step.error || "")).toBe("completed");
  });

  it("names the file-change group instead of write_file when nudging an edit step", async () => {
    const { step } = await runSingleFileMutationStep({
      description: "Remove the unused import from a.ts",
      tool: "edit_file",
      relPath: "a.ts",
      responses: [
        textResponse("I removed the unused import."),
        toolUseResponse("edit_file", {
          file_path: "a.ts",
          old_string: "value = 1",
          new_string: "value = 2",
        }),
        textResponse("Removed the unused import from a.ts."),
      ],
    });
    expect(step.status, String(step.error || "")).toBe("completed");
    const nudge = ((executor as Any).conversationHistory as Any[])
      .filter((entry) => entry.role === "user")
      .flatMap((entry) => (Array.isArray(entry.content) ? entry.content : []))
      .map((block: Any) => String(block?.text || ""))
      .find((text: string) => text.includes("Do not finalize this step with text-only output."));
    expect(nudge).toContain("edit_file for targeted edits to an existing file");
    expect(nudge).not.toMatch(/required mutation tools now: write_file/);
  });

  it("names the file-change group when the mutation starvation guard fires", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-existing-target-"));
    fs.writeFileSync(path.join(tempDir, "README.md"), "# Project\n\nExisting docs.\n");
    executor = createExecutorWithStubs(
      [
        toolUseResponse("read_file", { path: "README.md" }),
        toolUseResponse("list_directory", { path: "." }),
        toolUseResponse("read_file", { path: "README.md" }),
        toolUseResponse("list_directory", { path: "." }),
        toolUseResponse("read_file", { path: "README.md" }),
        toolUseResponse("edit_file", {
          file_path: "README.md",
          old_string: "Existing docs.",
          new_string: "Existing docs.\n\n## Usage\n\nRun the app.",
        }),
        textResponse("Added a usage section to README.md."),
      ],
      {},
    );
    (executor as Any).workspace.path = tempDir;
    executor.toolRegistry.executeTool = vi.fn(async (name: string) => {
      if (name === "edit_file") {
        fs.appendFileSync(path.join(tempDir, "README.md"), "\n## Usage\n\nRun the app.\n");
        return { success: true, file_path: "README.md", replacements: 1 };
      }
      if (name === "read_file") {
        return { success: true, path: "README.md", content: "# Project" };
      }
      return { success: true, files: ["README.md"] };
    });
    const step: Any = {
      id: "existing-target",
      description: "Add a usage section to README.md",
      status: "pending",
    };
    try {
      expect(
        Array.from((executor as Any).resolveStepExecutionContract(step).requiredTools),
      ).toEqual(["write_file"]);
      await (executor as Any).executeStep(step);
      // edit_file satisfies the write_file requirement.
      expect(step.status, String(step.error || "")).toBe("completed");
      const starvationNudge = ((executor as Any).conversationHistory as Any[])
        .filter((entry) => entry.role === "user")
        .flatMap((entry) => (Array.isArray(entry.content) ? entry.content : []))
        .map((block: Any) => String(block?.text || ""))
        .find((text: string) => text.includes("Mutation starvation guard"));
      expect(starvationNudge).toContain("edit_file for targeted edits to an existing file");
      expect(starvationNudge).not.toContain("Pending required mutation tools: write_file");

      // The first-write checkpoint must not ask for starter content in an existing file.
      const existingHint = (executor as Any).buildFirstWriteCheckpointHint(
        ["write_file"],
        "README.md",
      );
      expect(existingHint).toContain(
        '"README.md" already exists: change it in place with edit_file',
      );
      expect(existingHint).not.toContain("starter content");
      expect(
        (executor as Any).buildFirstWriteCheckpointHint(["write_file"], "docs/NEW.md"),
      ).toContain("minimal valid starter content");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("still fails true inspection steps when they mutate the workspace", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("write_file", { path: "report.md", content: "# Findings" }),
        textResponse("Saved the markdown report."),
      ],
      {
        write_file: { success: true, path: "report.md" },
      },
    );
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-inspection-step-"));
    (executor as Any).workspace.path = tempDir;
    fs.writeFileSync(path.join(tempDir, "report.md"), "# Findings");

    const step: Any = {
      id: "inspection-step",
      description:
        "Inspect the current landing page structure and review the existing files before changing anything.",
      status: "pending",
    };

    try {
      expect((executor as Any).resolveStepExecutionContract(step).mode).toBe("analysis_only");
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("failed");
      expect(String(step.error || "")).toContain(
        "Analysis/inspection step performed a workspace mutation",
      );
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("allows OCR scratch output during an image inspection without treating it as a project edit", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("run_command", {
          command: "printf recognized > .cowork/tmp/ocr.txt",
        }),
        textResponse("The dialog says the app was not opened."),
      ],
      {},
    );
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-ocr-inspection-"));
    (executor as Any).workspace.path = tempDir;
    fs.mkdirSync(path.join(tempDir, ".cowork", "tmp"), { recursive: true });
    executor.toolRegistry.executeTool = vi.fn(async () => {
      fs.writeFileSync(path.join(tempDir, ".cowork", "tmp", "ocr.txt"), "recognized\n");
      return { success: true, stdout: "", exitCode: 0 };
    });
    const step: Any = {
      id: "inspect-image",
      description: "Inspect the attached screenshot before changing any project files.",
      status: "pending",
    };

    try {
      expect((executor as Any).resolveStepExecutionContract(step).mode).toBe("analysis_only");
      await (executor as Any).executeStep(step);
      expect(step.status, String(step.error || "")).toBe("completed");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("fails an inspection command that writes both OCR scratch and a project file", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("run_command", {
          command: "printf recognized > .cowork/tmp/ocr.txt && printf changed > package.json",
        }),
        textResponse("Inspection completed."),
      ],
      {},
    );
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-ocr-mixed-write-"));
    (executor as Any).workspace.path = tempDir;
    fs.mkdirSync(path.join(tempDir, ".cowork", "tmp"), { recursive: true });
    executor.toolRegistry.executeTool = vi.fn(async () => {
      fs.writeFileSync(path.join(tempDir, ".cowork", "tmp", "ocr.txt"), "recognized\n");
      fs.writeFileSync(path.join(tempDir, "package.json"), '{"changed":true}\n');
      return { success: true, stdout: "", exitCode: 0 };
    });
    const step: Any = {
      id: "inspect-image-mixed-write",
      description: "Inspect the attached screenshot before changing any project files.",
      status: "pending",
    };

    try {
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("failed");
      expect(String(step.error || "")).toContain("Analysis/inspection step performed");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32")(
    "does not exempt an OCR scratch symlink that writes into a project file",
    async () => {
      executor = createExecutorWithStubs(
        [
          toolUseResponse("run_command", {
            command: "printf changed > .cowork/tmp/ocr.txt",
          }),
          textResponse("Inspection completed."),
        ],
        {},
      );
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-ocr-symlink-write-"));
      (executor as Any).workspace.path = tempDir;
      fs.mkdirSync(path.join(tempDir, ".cowork", "tmp"), { recursive: true });
      fs.writeFileSync(path.join(tempDir, "package.json"), "{}\n");
      fs.symlinkSync(
        path.join(tempDir, "package.json"),
        path.join(tempDir, ".cowork", "tmp", "ocr.txt"),
      );
      executor.toolRegistry.executeTool = vi.fn(async () => {
        fs.writeFileSync(path.join(tempDir, ".cowork", "tmp", "ocr.txt"), '{"changed":true}\n');
        return { success: true, stdout: "", exitCode: 0 };
      });
      const step: Any = {
        id: "inspect-image-symlink-write",
        description: "Inspect the attached screenshot before changing any project files.",
        status: "pending",
      };

      try {
        await (executor as Any).executeStep(step);
        expect(step.status).toBe("failed");
        expect(String(step.error || "")).toContain("Analysis/inspection step performed");
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(process.platform === "win32")(
    "does not exempt a scratch directory symlinked to the workspace root",
    async () => {
      executor = createExecutorWithStubs(
        [
          toolUseResponse("run_command", {
            command: "printf changed > .cowork/tmp/package.json",
          }),
          textResponse("Inspection completed."),
        ],
        {},
      );
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-ocr-dir-symlink-"));
      (executor as Any).workspace.path = tempDir;
      fs.mkdirSync(path.join(tempDir, ".cowork"), { recursive: true });
      fs.symlinkSync(tempDir, path.join(tempDir, ".cowork", "tmp"), "dir");
      executor.toolRegistry.executeTool = vi.fn(async () => {
        fs.writeFileSync(
          path.join(tempDir, ".cowork", "tmp", "package.json"),
          '{"changed":true}\n',
        );
        return { success: true, stdout: "", exitCode: 0 };
      });
      const step: Any = {
        id: "inspect-image-dir-symlink-write",
        description: "Inspect the attached screenshot before changing any project files.",
        status: "pending",
      };

      try {
        await (executor as Any).executeStep(step);
        expect(step.status).toBe("failed");
        expect(String(step.error || "")).toContain("Analysis/inspection step performed");
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    },
  );

  it("records the final answer of a finished run instead of a longer earlier text", () => {
    executor = createExecutorWithStubs([], {});
    (executor as Any).persistBestKnownOutcome(
      `No files were modified, and no tests were run. ${"Details of the inspection. ".repeat(20)}`,
    );
    (executor as Any).persistBestKnownOutcome("Fixed the total. All 3 tests pass.", "ok");
    expect((executor as Any).bestKnownOutcome.resultSummary).toBe(
      "Fixed the total. All 3 tests pass.",
    );
  });

  it("does not require a file write for an existing packaging audit", () => {
    executor = createExecutorWithStubs([], {});
    const step: Any = {
      id: "audit-packaging",
      description:
        "Audit the current packaging and signing setup: check git status, read package.json and build scripts if present, and dump the code signature of any existing .app.",
      status: "pending",
    };
    const contract = (executor as Any).resolveStepExecutionContract(step);
    expect(contract.mode).toBe("analysis_only");
    expect(Array.from(contract.requiredTools)).not.toContain("write_file");
  });

  it("selects the existing member of an alternate config path for an audit", () => {
    executor = createExecutorWithStubs([], {});
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-config-alternatives-"));
    (executor as Any).workspace.path = tempDir;
    fs.writeFileSync(path.join(tempDir, "electron-builder.json"), "{}\n");
    const step: Any = {
      id: "audit-config-alternative",
      description: "Read electron-builder.yml/.json and report which config exists.",
      status: "pending",
    };
    try {
      const contract = (executor as Any).resolveStepExecutionContract(step);
      expect(contract.mode).toBe("analysis_only");
      expect(contract.targetPaths).toEqual(["electron-builder.json"]);
      expect(contract.requiredExtensions).toContain(".json");
      expect(contract.requiredExtensions).not.toContain(".yml");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  async function runInspectThenEditStep(opts: {
    description: string;
    relPath: string;
    before: string;
    after: string;
    taskPrompt?: string;
    outputs?: string[];
  }): Promise<{ step: Any; contract: Any; fileNow: string }> {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-inspect-edit-"));
    const target = path.join(tempDir, opts.relPath);
    fs.writeFileSync(target, opts.before);
    executor = createExecutorWithStubs(
      [
        toolUseResponse("read_file", { path: opts.relPath }),
        toolUseResponse("edit_file", {
          file_path: opts.relPath,
          old_string: opts.before,
          new_string: opts.after,
        }),
        textResponse(`Found the problem in ${opts.relPath} and corrected it.`),
      ],
      {},
    );
    (executor as Any).workspace.path = tempDir;
    (executor as Any).task.prompt = opts.taskPrompt || opts.description;
    executor.toolRegistry.executeTool = vi.fn(async (name: string) => {
      if (name === "edit_file") {
        fs.writeFileSync(target, opts.after);
        return { success: true, file_path: opts.relPath, replacements: 1 };
      }
      if (name === "read_file") {
        return { success: true, path: opts.relPath, content: fs.readFileSync(target, "utf8") };
      }
      return { success: true };
    });
    const step: Any = {
      id: "inspect-edit",
      description: opts.description,
      status: "pending",
      ...(opts.outputs ? { kind: "primary", outputs: opts.outputs, requiredTools: [] } : {}),
    };
    try {
      const contract = (executor as Any).resolveStepExecutionContract(step);
      await (executor as Any).executeStep(step);
      return { step, contract, fileNow: fs.readFileSync(target, "utf8") };
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  it.each([
    ["Investigate the root cause of the crash in parser.ts and patch it", "parser.ts"],
    ["Check the config in server.ts and correct the port number", "server.ts"],
    ["Look into the flaky test in retry.test.ts and stabilize it", "retry.test.ts"],
    ["Analyze the slow query in repo.ts and optimize it", "repo.ts"],
    ["Inspect the migration in 001.sql and change the column type", "001.sql"],
    ["Review the CSS in app.css and adjust the spacing", "app.css"],
    ["Investigate the crash and patch the null check", "parser.ts"],
  ])(
    "does not fail an inspect-then-fix step for its requested edit: %s",
    async (description, relPath) => {
      const { step, contract, fileNow } = await runInspectThenEditStep({
        description,
        relPath,
        before: "value = 1",
        after: "value = 2",
      });
      expect(step.status, String(step.error || "")).toBe("completed");
      expect(fileNow).toBe("value = 2");
      if (/\.\w+\b/.test(description)) {
        expect(contract.mode).toBe("mutation_required");
      }
    },
  );

  it.each([
    "Investigate the root cause of the crash in parser.ts",
    "Investigate the crash and propose a fix",
    "Look into the parser crash but do not modify any files yet",
  ])("still fails a purely inspective step that edits files: %s", async (description) => {
    const { step } = await runInspectThenEditStep({
      description,
      relPath: "parser.ts",
      before: "value = 1",
      after: "value = 2",
    });
    expect(step.status).toBe("failed");
    expect(String(step.error || "")).toContain(
      "Analysis/inspection step performed a workspace mutation",
    );
  });

  it.each([
    ["Fix the failing test, then verify all tests pass and tell me how many ran.", "completed"],
    ["Find out why the test fails. Do not change any files.", "failed"],
  ])("judges an edit the plan did not list by the task: %s", async (taskPrompt, status) => {
    const { step } = await runInspectThenEditStep({
      description:
        "Apply the smallest justified correction to the affected implementation or test without weakening assertions or changing unrelated code; identify the changed paths once the failure is diagnosed.",
      relPath: "sum.js",
      before: "value = 1",
      after: "value = 2",
      taskPrompt,
      outputs: [],
    });
    expect(step.status, String(step.error || "")).toBe(status);
  });

  it("reuses prior mutation evidence for refinement steps when current-step target verification is present", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("read_file", { path: "styles.css" }),
        textResponse("Validated existing style changes."),
      ],
      {
        read_file: { success: true, path: "styles.css", content: "/* styles */" },
      },
    );
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-prior-mutation-"));
    (executor as Any).workspace.path = tempDir;
    (executor as Any).task.prompt = "Refine the landing page styles.";
    fs.writeFileSync(path.join(tempDir, "styles.css"), "/* previous */");
    const normalizedTarget = path.resolve(tempDir, "styles.css").replace(/\\/g, "/").toLowerCase();
    (executor as Any).artifactMutationLedger = {
      [normalizedTarget]: {
        stepId: "step-previous",
        ts: Date.now() - 5000,
        tool: "write_file",
        evidence: {
          tool_success: true,
          canonical_tool: "write_file",
          reported_path: path.resolve(tempDir, "styles.css"),
          artifact_registered: true,
          fs_exists: true,
          mtime_after_step_start: true,
          size_bytes: 12,
        },
      },
    };

    const step: Any = {
      id: "style-refinement",
      description: "Style interactions in `styles.css`: refine hover states and spacing.",
      status: "pending",
    };

    try {
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("completed");
      expect(executor.daemon.logEvent).toHaveBeenCalledWith(
        "task-1",
        "step_contract_satisfied_by_prior_mutation",
        expect.objectContaining({
          stepId: "style-refinement",
        }),
      );
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("does not reuse prior mutation evidence when step explicitly requires new delta creation", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("read_file", { path: "styles.css" }),
        ...Array.from({ length: 6 }, () => textResponse("Reviewed styles file.")),
      ],
      {
        read_file: { success: true, path: "styles.css", content: "/* styles */" },
      },
    );
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-prior-mutation-explicit-"));
    (executor as Any).workspace.path = tempDir;
    fs.writeFileSync(path.join(tempDir, "styles.css"), "/* previous */");
    const normalizedTarget = path.resolve(tempDir, "styles.css").replace(/\\/g, "/").toLowerCase();
    (executor as Any).artifactMutationLedger = {
      [normalizedTarget]: {
        stepId: "step-previous",
        ts: Date.now() - 5000,
        tool: "write_file",
        evidence: {
          tool_success: true,
          canonical_tool: "write_file",
          reported_path: path.resolve(tempDir, "styles.css"),
          artifact_registered: true,
          fs_exists: true,
          mtime_after_step_start: true,
          size_bytes: 12,
        },
      },
    };

    const step: Any = {
      id: "style-explicit-delta",
      description: "Implement new interactions in `styles.css` and add new animation classes.",
      status: "pending",
    };

    try {
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("failed");
      expect(String(step.error || "")).toMatch(
        /missing successful calls for: write_file|artifact_write_checkpoint_failed|written artifact/i,
      );
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it.each([
    ["report.txt", undefined],
    ["report.md", undefined],
    ["styles.css", ""],
    ["styles.css", "body {color:red}"],
    ["data.json", undefined],
    ["data.csv", undefined],
    ["page.html", undefined],
    ["src/index.ts", undefined],
    ["src/view.tsx", undefined],
    ["analysis.py", undefined],
    ["settings.yaml", undefined],
    ["report.sql", undefined],
  ] as const)(
    "never creates, overwrites or credits %s from a text-only claim",
    async (name, before) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-write-proof-"));
      executor = createExecutorWithStubs(
        Array.from({ length: 10 }, () => textResponse("Created and checked " + name)),
        {},
      );
      const runtime = executor as Any;
      runtime.workspace.path = dir;
      const target = path.join(dir, name);
      if (before !== undefined) fs.writeFileSync(target, before);
      const step: Any = {
        id: "missing-write",
        description: "Create `" + name + "` containing the requested report. Read it back.",
        status: "pending",
      };
      try {
        await runtime.executeStep(step);
        expect(fs.readdirSync(dir)).toEqual(before === undefined ? [] : [name]);
        if (before !== undefined) expect(fs.readFileSync(target, "utf8")).toBe(before);
        expect(Object.keys(runtime.artifactMutationLedger ?? {})).toHaveLength(0);
        expect(runtime.daemon.logEvent).not.toHaveBeenCalledWith(
          expect.anything(),
          "file_created",
          expect.anything(),
        );
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it("does not bootstrap a future file while executing a structural folder step", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    const step: Any = {
      id: "create-folders",
      description: "Create category folders inside `inbox` as needed.",
      outputs: [],
      requiredTools: ["create_directory"],
      status: "pending",
    };

    const contract = (executor as Any).resolveStepExecutionContract(step);

    expect(contract.requiresMutation).toBe(true);
    expect(contract.requiresArtifactEvidence).toBe(false);
    expect(contract.requiredTools.has("create_directory")).toBe(true);
  });

  it("does not pre-create a file when the step defers its write until after a wait", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    const delayedStep: Any = {
      id: "delayed-write",
      description:
        "Wait 55 seconds and only then overwrite `qa-cancel-mid-shell.txt` with the marker. Do not create or modify the file before the wait.",
      status: "pending",
    };
    const contract = (executor as Any).resolveStepExecutionContract(delayedStep);

    expect(contract.requiresMutation).toBe(true);
    expect(contract.requiresArtifactEvidence).toBe(true);
    expect(contract.targetPaths).toContain("qa-cancel-mid-shell.txt");
  });

  it("leaves a delayed-write target absent when no write tool has run", async () => {
    executor = createExecutorWithStubs(
      Array.from({ length: 8 }, () => textResponse("Waiting to perform the command.")),
      {},
    );
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-delayed-bootstrap-"));
    (executor as Any).workspace.path = tempDir;
    const target = path.join(tempDir, "qa-cancel-mid-shell.txt");
    const step: Any = {
      id: "delayed-write-no-tool",
      description:
        "Wait 55 seconds and only then write `qa-cancel-mid-shell.txt`. Do not create or modify the file before the wait.",
      status: "pending",
    };

    try {
      await (executor as Any).executeStep(step);
      expect(fs.existsSync(target)).toBe(false);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("keeps file editing available for a CSV row step that omits the filename", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    (executor as Any).task.prompt =
      "Create qa-event-budget.csv using local files only; no network or messages.";
    const step: Any = {
      id: "populate-csv",
      description:
        "Add the supplied items and calculate: Add a `TOTAL` row with quantity `25` and grand total `131.5`; leave `unit_cost` blank because it does not apply to the aggregate.",
      status: "pending",
    };
    const contract = (executor as Any).resolveStepExecutionContract(step);
    expect(contract.requiresMutation).toBe(true);
    expect(contract.mode).toBe("mutation_required");
    const tools = (executor as Any).buildStepToolAllowlist(
      contract,
      "mutation_required",
      "writing",
      step.description,
    );
    expect(tools.has("write_file")).toBe(true);
    expect(tools.has("edit_file")).toBe(true);
  });

  it.each([
    "Read the CSV rows and calculate the total",
    "Verify the totals without modifying any rows",
    "Do not add any rows",
    "Explain how to add a total row",
  ])("does not turn a CSV analysis step into a mutation: %s", (description) => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    (executor as Any).task.prompt = "Create qa-event-budget.csv";
    const contract = (executor as Any).resolveStepExecutionContract({
      id: "inspect-csv",
      description,
      status: "pending",
    });
    expect(contract.requiresMutation).toBe(false);
  });

  it("does not turn an exclusion-only filename mention into an artifact write", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    const step: Any = {
      id: "protect-existing-file",
      description:
        "Explicitly exclude onboarding-checklist.md and all paths outside the workspace from consideration.",
      status: "pending",
    };

    const contract = (executor as Any).resolveStepExecutionContract(step);

    expect(contract.mode).toBe("analysis_only");
    expect(contract.requiresMutation).toBe(false);
    expect(contract.requiresArtifactEvidence).toBe(false);
    expect(contract.requiredTools.has("write_file")).toBe(false);
  });

  it("suggests the right directory and basename without writing either", async () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-bootstrap-synth-"));
    (executor as Any).workspace.path = tempDir;

    const step: Any = {
      id: "bootstrap-synth",
      description:
        "Create chokepoint analytics module in `server/src/chokepoints/` and write `chokepointMonitor.ts`.",
      status: "pending",
    };
    const stepContract: Any = {
      requiredTools: new Set(["write_file"]),
      mode: "mutation_required",
      requiresMutation: true,
      requiresArtifactEvidence: true,
      targetPaths: ["server/src/chokepoints/", "chokepointMonitor.ts"],
      requiredExtensions: [".ts"],
      enforcementLevel: "strict",
      contractReason: "step_requires_artifact_mutation",
      verificationMode: "none",
      artifactKind: "file",
    };

    try {
      const preferred = (executor as Any).getPreferredMutationTargetPath(step, stepContract);
      expect(preferred).toBe(path.join("server/src/chokepoints", "chokepointMonitor.ts"));

      expect(fs.readdirSync(tempDir)).toEqual([]);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("builds write-recovery hints with preferred writable file target instead of directory token", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    const step: Any = {
      id: "write-recovery-path",
      description:
        "Create chokepoint analytics module in `server/src/chokepoints/` and write `chokepointMonitor.ts`.",
      status: "pending",
    };
    const stepContract: Any = {
      requiredTools: new Set(["write_file"]),
      mode: "mutation_required",
      requiresMutation: true,
      requiresArtifactEvidence: true,
      targetPaths: ["server/src/chokepoints/", "chokepointMonitor.ts"],
      requiredExtensions: [".ts"],
      enforcementLevel: "strict",
      contractReason: "step_requires_artifact_mutation",
      verificationMode: "none",
      artifactKind: "file",
    };

    const template = (executor as Any).buildWriteRecoveryTemplate(step, stepContract);
    expect(template.templateId).toContain("write_recovery");
    expect(JSON.stringify(template.steps)).toContain("server/src/chokepoints/chokepointMonitor.ts");
    expect(JSON.stringify(template.steps)).not.toContain('"server/src/chokepoints/"');
  });

  it("uses create_diagram recovery for inline diagram mutation steps", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    const step: Any = {
      id: "diagram-recovery-step",
      description: "Build your personal tax timeline",
      status: "pending",
    };
    const stepContract: Any = {
      requiredTools: new Set(["create_diagram"]),
      mode: "mutation_required",
      requiresMutation: true,
      requiresArtifactEvidence: true,
      targetPaths: [],
      requiredExtensions: [],
      enforcementLevel: "strict",
      contractReason: "step_requires_artifact_mutation",
      verificationMode: "none",
      artifactKind: "diagram",
    };

    const template = (executor as Any).buildWriteRecoveryTemplate(step, stepContract);
    expect(template.templateId).toBe("write_recovery:create_diagram");
    expect(JSON.stringify(template.steps)).toContain("create_diagram");
    expect(JSON.stringify(template.steps)).not.toContain("write_file");
  });

  it("treats generate_presentation as valid mutation evidence for write-required steps", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("generate_presentation", {
          filename: "contract_negotiation_training.pptx",
          slides: [{ title: "Intro", bullets: ["A"] }],
        }),
        textResponse("Saved contract_negotiation_training.pptx"),
      ],
      {
        generate_presentation: {
          success: true,
          path: "contract_negotiation_training.pptx",
          slideCount: 1,
        },
      },
    );
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-pptx-alias-"));
    (executor as Any).workspace.path = tempDir;
    fs.writeFileSync(path.join(tempDir, "contract_negotiation_training.pptx"), "pptx-bytes");

    const step: Any = {
      id: "artifact-generate-pptx-1",
      description:
        "Create output file contract_negotiation_training.pptx and ensure the presentation is written",
      status: "pending",
    };

    try {
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("completed");
      expect(String(step.error || "")).not.toContain("artifact_write_checkpoint_failed");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("requires the presentation generator for slide authoring steps in presentation tasks", () => {
    executor = createExecutorWithStubs([], {});
    (executor as Any).task.title = "CoWork OS presentation";
    (executor as Any).task.prompt = "Create a concise presentation about CoWork OS.";

    const step: Any = {
      id: "draft-slide-outline",
      description: "Draft slide outline",
      status: "pending",
    };

    const contract = (executor as Any).resolveStepExecutionContract(step);

    expect(contract.mode).toBe("mutation_required");
    expect(contract.artifactKind).toBe("presentation");
    expect(Array.from(contract.requiredTools)).toContain("create_presentation");
    expect(contract.requiredExtensions).toContain(".pptx");
  });

  it("uses presentation-specific write recovery instead of generic file writes", () => {
    executor = createExecutorWithStubs([], {});
    const step: Any = {
      id: "presentation-recovery",
      description: "Create a concise presentation about CoWork OS.",
      status: "pending",
    };
    const stepContract = (executor as Any).resolveStepExecutionContract(step);

    const template = (executor as Any).buildWriteRecoveryTemplate(step, stepContract);

    expect(template.templateId).toBe("write_recovery:create_presentation");
    expect(JSON.stringify(template.steps)).toContain("create_presentation");
    expect(JSON.stringify(template.steps)).toContain("generate_presentation");
  });

  it("does not trigger first-write checkpoint failure after repeated successful generate_presentation calls", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("generate_presentation", {
          filename: "contract_negotiation_training_v1.pptx",
          slides: [{ title: "Intro", bullets: ["A"] }],
        }),
        toolUseResponse("generate_presentation", {
          filename: "contract_negotiation_training_v2.pptx",
          slides: [{ title: "Scope", bullets: ["B"] }],
        }),
        toolUseResponse("generate_presentation", {
          filename: "contract_negotiation_training_v3.pptx",
          slides: [{ title: "Close", bullets: ["C"] }],
        }),
        textResponse("Completed the presentation outline and generated the deck."),
      ],
      {
        generate_presentation: {
          success: true,
          path: "contract_negotiation_training.pptx",
          slideCount: 3,
        },
      },
    );
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-pptx-retry-"));
    (executor as Any).workspace.path = tempDir;
    fs.writeFileSync(path.join(tempDir, "contract_negotiation_training.pptx"), "pptx-bytes");

    const step: Any = {
      id: "artifact-generate-pptx-2",
      description:
        "Set up workspace and create output file contract_negotiation_training.pptx with a full presentation draft",
      status: "pending",
    };

    try {
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("completed");
      expect(String(step.error || "")).not.toContain("first_write_checkpoint_no_attempt");
      expect(String(step.error || "")).not.toContain("artifact_write_checkpoint_failed");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("inserts a deterministic recovery plan before artifact breaker skips remaining steps", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    (executor as Any).autoRecoveryStepsPlanned = 0;
    (executor as Any).budgetContract = { maxAutoRecoverySteps: 2 };
    (executor as Any).requestPlanRevision = vi.fn().mockReturnValue(true);
    (executor as Any).recoveredFailureStepIds = new Set<string>();

    const failedStep: Any = {
      id: "failed-artifact-step",
      description:
        "Create chokepoint analytics module in `server/src/chokepoints/` and write `chokepointMonitor.ts`.",
      status: "failed",
      error:
        "Step contract failure [contract_unmet_write_required][artifact_write_checkpoint_failed]: iteration 7 reached without successful file/canvas mutation.",
    };

    const inserted = (executor as Any).tryInjectArtifactRecoveryBeforeCircuitBreaker(failedStep, 2);
    expect(inserted).toBe(true);
    expect((executor as Any).requestPlanRevision).toHaveBeenCalledTimes(1);
    expect((executor as Any).autoRecoveryStepsPlanned).toBe(1);
    expect((executor as Any).recoveredFailureStepIds.has("failed-artifact-step")).toBe(true);
  });

  it("keeps breaker behavior when recovery insertion is blocked by budget", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    (executor as Any).autoRecoveryStepsPlanned = 1;
    (executor as Any).budgetContract = { maxAutoRecoverySteps: 1 };
    (executor as Any).requestPlanRevision = vi.fn().mockReturnValue(true);
    (executor as Any).recoveredFailureStepIds = new Set<string>();

    const failedStep: Any = {
      id: "failed-artifact-step-budget",
      description: "Expose backend services in `server/src/api/` and write `routes.ts`.",
      status: "failed",
      error:
        "Step contract failure [contract_unmet_write_required][artifact_write_checkpoint_failed]: iteration 7 reached without successful file/canvas mutation.",
    };

    const inserted = (executor as Any).tryInjectArtifactRecoveryBeforeCircuitBreaker(failedStep, 2);
    expect(inserted).toBe(false);
    expect((executor as Any).requestPlanRevision).not.toHaveBeenCalled();
  });

  it("allows distinct file writes after first mutation success in the same step", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("write_file", {
          path: "win95-ui/scripts/main.js",
          content: "export const start = true;\n",
        }),
        toolUseResponse("write_file", {
          path: "win95-ui/scripts/apps.js",
          content: "export const apps = [];\n",
        }),
        textResponse("Scaffolded launcher scripts."),
      ],
      {},
    );

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-multi-write-"));
    (executor as Any).workspace.path = tempDir;
    (executor as Any).toolRegistry.executeTool = vi.fn(async (name: string, input: Any) => {
      if (name === "write_file") {
        const relPath = String(input?.path || "").trim();
        const absolutePath = path.resolve(tempDir, relPath);
        fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
        fs.writeFileSync(absolutePath, String(input?.content || ""), "utf8");
        return { success: true, path: relPath };
      }
      return { success: true };
    });

    const step: Any = {
      id: "artifact-multi-write-1",
      description:
        "Create `win95-ui/scripts/main.js` and `win95-ui/scripts/apps.js` with starter code.",
      status: "pending",
    };

    try {
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("completed");
      const writeCalls = ((executor as Any).toolRegistry.executeTool as Any).mock.calls.filter(
        (call: Any[]) => call[0] === "write_file",
      );
      expect(writeCalls.length).toBe(2);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("accepts artifact presence for compile/summary steps without requiring new writes", async () => {
    executor = createExecutorWithStubs([textResponse("Compiled summary is complete.")], {});
    // Its own folder: in a shared one, another run of this file removes the artifact mid-test.
    const workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-artifact-presence-"));
    (executor as Any).workspace.path = workspacePath;
    fs.writeFileSync(path.join(workspacePath, "KARU_Whitepaper.md"), "# Existing artifact\n");
    (executor as Any).fileOperationTracker = {
      getKnowledgeSummary: vi.fn().mockReturnValue(""),
      getCreatedFiles: vi.fn().mockReturnValue(["KARU_Whitepaper.md"]),
    };

    const step: Any = {
      id: "artifact-presence-1",
      description: "Prepare final summary document for KARU_Whitepaper.md",
      status: "pending",
    };

    try {
      await (executor as Any).executeStep(step);
      expect(step.status).toBe("completed");
    } finally {
      fs.rmSync(workspacePath, { recursive: true, force: true });
    }
  });

  it("requires step-local artifact evidence for compile/summary steps", async () => {
    executor = createExecutorWithStubs([textResponse("Prepared final summary.")], {});
    (executor as Any).fileOperationTracker = {
      getKnowledgeSummary: vi.fn().mockReturnValue(""),
      // Simulate a previously created file from earlier steps, with no new writes in this step.
      getCreatedFiles: vi.fn().mockReturnValue(["earlier_artifact.md"]),
    };

    const step: Any = {
      id: "artifact-presence-2",
      description: "Prepare final summary document",
      status: "pending",
    };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("failed");
    expect(step.error).toContain("artifact reference/presence");
  });

  it("accepts current-step target inspection evidence for compile/summary steps", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("read_file", { path: "deliverables/final-summary.md" }),
        textResponse("Prepared final summary from the inspected artifact."),
      ],
      {
        read_file: {
          success: true,
          path: "deliverables/final-summary.md",
          content: "# Final summary\n",
        },
      },
    );
    (executor as Any).fileOperationTracker = {
      getKnowledgeSummary: vi.fn().mockReturnValue(""),
      getCreatedFiles: vi.fn().mockReturnValue(["earlier_artifact.md"]),
    };

    const step: Any = {
      id: "artifact-presence-inspected",
      description: "Prepare final summary document in deliverables/final-summary.md",
      status: "pending",
    };

    await (executor as Any).executeStep(step);

    expect(step.status, String(step.error || "")).toBe("completed");
  });

  it("does not require artifact evidence when step explicitly allows inline output", async () => {
    executor = createExecutorWithStubs([textResponse("Here is the inventory inline.")], {});

    const step: Any = {
      id: "artifact-inline-1",
      description: "Compile final output into artifacts/box_file_inventory.md (or return inline)",
      status: "pending",
    };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("completed");
    expect(step.error).toBeUndefined();
  });

  it("enforces hard tool-call budget contracts", () => {
    executor = createExecutorWithStubs([], {});
    (executor as Any).budgetContractsEnabled = true;
    (executor as Any).budgetContract = {
      maxTurns: 20,
      maxToolCalls: 1,
      maxWebSearchCalls: 1,
      maxConsecutiveSearchSteps: 2,
      maxAutoRecoverySteps: 1,
    };
    (executor as Any).totalToolCallCount = 1;
    (executor as Any).webSearchToolCallCount = 1;
    (executor as Any).webSearchMaxUsesPerTask = 4;
    (executor as Any).webSearchMaxUsesPerStep = 3;

    expect(() => (executor as Any).enforceToolBudget("write_file")).toThrow("Tool-call budget");
    (executor as Any).totalToolCallCount = 0;
    expect(() => (executor as Any).enforceToolBudget("web_search")).not.toThrow();
    const webSearchBudgetCheck = (executor as Any).evaluateWebSearchPolicyAndBudget(
      { query: "x" },
      0,
    );
    expect(webSearchBudgetCheck.blocked).toBe(true);
    expect(webSearchBudgetCheck.failureClass).toBe("budget_exhausted");
    expect(webSearchBudgetCheck.scope).toBe("task");
  });

  it("stops after a fatal tool dispatch and does not request another model turn", async () => {
    executor = createExecutorWithStubs(
      [
        multiToolUseResponse([
          { name: "read_file", input: { path: "first.txt" } },
          { name: "list_directory", input: { path: "." } },
        ]),
        textResponse("This response must never be requested."),
      ],
      {},
    );
    (executor as Any).fileOperationTracker = new FileOperationTracker();
    (executor as Any).budgetContractsEnabled = true;
    (executor as Any).budgetContract = {
      maxTurns: 20,
      maxToolCalls: 1,
      maxWebSearchCalls: 8,
      maxConsecutiveSearchSteps: 2,
      maxAutoRecoverySteps: 0,
    };
    const appendToolResults = vi.spyOn(
      (executor as Any).getToolBatchExecutor(),
      "appendOrderedToolResults",
    );
    const step: Any = {
      id: "dispatch-budget-stop",
      description: "Inspect the workspace files",
      status: "pending",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };

    await expect((executor as Any).executeStep(step)).rejects.toMatchObject({
      name: "BudgetLimitExceededError",
      message: expect.stringContaining("Tool-call budget exhausted"),
    });

    const snapshots = (executor as Any).daemon.logEvent.mock.calls.filter(
      (call: Any[]) => call[1] === "conversation_snapshot",
    );
    expect(snapshots.length).toBeGreaterThan(0);
    const snapshot = snapshots.at(-1)[2];
    const persistedResults = snapshot.conversationHistory.flatMap((message: Any) =>
      Array.isArray(message.content)
        ? message.content.filter((block: Any) => block.type === "tool_result")
        : [],
    );
    expect(persistedResults.map((result: Any) => result.tool_use_id)).toEqual([
      "tool-0-read_file",
      "tool-1-list_directory",
    ]);
    expect(persistedResults[1].is_error).toBe(true);
    const diskWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-fatal-snapshot-"));
    try {
      const recovered = await checkpointCrashRoundTrip(diskWorkspace, snapshot);
      const restarted = createExecutorWithStubs([], {}) as Any;
      restarted.fileOperationTracker = new FileOperationTracker();
      restarted.rebuildConversationFromEvents([
        {
          id: "durable-failure",
          taskId: "task-1",
          type: "conversation_snapshot",
          timestamp: Date.now(),
          payload: recovered,
        },
      ]);
      expect(restarted.conversationHistory.length).toBeGreaterThan(0);
      const recoveredResults = restarted.conversationHistory.flatMap((message: Any) =>
        Array.isArray(message.content)
          ? message.content.filter((block: Any) => block.type === "tool_result")
          : [],
      );
      expect(recoveredResults).toEqual(persistedResults);
      expect(restarted.toolRegistry.executeTool).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(diskWorkspace, { recursive: true, force: true });
    }

    expect((executor as Any).callLLMWithRetry).toHaveBeenCalledTimes(1);
    expect((executor as Any).toolRegistry.executeTool).toHaveBeenCalledTimes(1);
    expect((executor as Any).toolRegistry.executeTool).toHaveBeenCalledWith("read_file", {
      path: "first.txt",
    });
    expect(appendToolResults).toHaveBeenCalledWith(
      expect.any(Array),
      expect.arrayContaining([
        expect.objectContaining({ tool_use_id: "tool-0-read_file" }),
        expect.objectContaining({ tool_use_id: "tool-1-list_directory", is_error: true }),
      ]),
      undefined,
    );
  });

  it("runs eight distinct edit_file calls across two turns without loop blocking", async () => {
    const files = Array.from({ length: 8 }, (_, i) => `src/feature${i}.ts`);
    const editTurn = (paths: string[]) =>
      multiToolUseResponse(
        paths.map((file_path) => ({
          name: "edit_file",
          input: { file_path, old_string: "getUser(", new_string: "fetchUser(" },
        })),
      );
    executor = createExecutorWithStubs(
      [
        editTurn(files.slice(0, 4)),
        editTurn(files.slice(4)),
        textResponse("Renamed getUser to fetchUser in all 8 files."),
      ],
      {},
    );
    const runtime = executor as Any;
    runtime.toolCallDeduplicator = new ToolCallDeduplicator(3, 120_000, 4);
    const step: Any = {
      id: "rename-across-files",
      description: "Rename getUser to fetchUser across the src/ files",
      status: "pending",
    };

    await runtime.executeStep(step);

    const edits = runtime.toolRegistry.executeTool.mock.calls.filter(
      (call: Any[]) => call[0] === "edit_file",
    );
    expect(edits.map((call: Any[]) => call[1].file_path)).toEqual(files);
    const blocked = runtime.daemon.logEvent.mock.calls.filter(
      (call: Any[]) => call[1] === "tool_blocked",
    );
    expect(blocked).toEqual([]);
  });

  it("re-runs a failing test command after edits instead of reporting it as a duplicate success", async () => {
    const testRun = { command: "pytest tests/test_login.py -x" };
    const edit = (from: string, to: string) => ({
      file_path: "app/login.py",
      old_string: from,
      new_string: to,
    });
    executor = createExecutorWithStubs(
      [
        toolUseResponse("run_command", testRun),
        toolUseResponse("edit_file", edit("a", "b")),
        toolUseResponse("run_command", testRun),
        toolUseResponse("edit_file", edit("b", "c")),
        toolUseResponse("run_command", testRun),
        toolUseResponse("edit_file", edit("c", "d")),
        toolUseResponse("run_command", testRun),
        textResponse("The login test still fails after three fixes."),
      ],
      {},
    );
    const runtime = executor as Any;
    runtime.toolCallDeduplicator = new ToolCallDeduplicator(3, 120_000, 4);
    runtime.fileOperationTracker = new FileOperationTracker();
    delete runtime.recordFileOperation;
    runtime.toolRegistry.executeTool = vi.fn(async (name: string) =>
      name === "run_command"
        ? { success: false, exitCode: 1, stdout: "1 failed", stderr: "AssertionError" }
        : { success: true, file_path: "app/login.py", replacements: 1 },
    );
    const step: Any = {
      id: "fix-login-test",
      description: "Make the failing login test pass",
      status: "pending",
    };

    await runtime.executeStep(step).catch(() => undefined);

    const testRuns = runtime.toolRegistry.executeTool.mock.calls.filter(
      (call: Any[]) => call[0] === "run_command",
    );
    expect(testRuns).toHaveLength(4);
    const duplicateBlocks = runtime.daemon.logEvent.mock.calls.filter(
      (call: Any[]) => call[1] === "tool_blocked" && call[2]?.reason === "duplicate_call",
    );
    expect(duplicateBlocks).toEqual([]);
  });

  it("blocks only an identical repeated change once a step's mutation is satisfied", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-repeat-mutation-"));
    fs.writeFileSync(path.join(tempDir, "app.js"), "const a = 1;\nconst b = 2;\n", "utf8");
    const editA = { file_path: "app.js", old_string: "const a = 1;", new_string: "const a = 10;" };
    const editB = { file_path: "app.js", old_string: "const b = 2;", new_string: "const b = 20;" };
    executor = createExecutorWithStubs(
      [
        toolUseResponse("edit_file", editA),
        toolUseResponse("edit_file", editB),
        toolUseResponse("edit_file", editB),
        textResponse("Updated both constants in app.js."),
      ],
      {},
    );
    const runtime = executor as Any;
    runtime.workspace.path = tempDir;
    runtime.toolRegistry.executeTool = vi.fn(async (name: string, input: Any) => {
      if (name !== "edit_file") return { success: true };
      const filePath = path.join(tempDir, String(input.file_path));
      const current = fs.readFileSync(filePath, "utf8");
      if (!current.includes(input.old_string)) {
        return { success: false, file_path: input.file_path, error: "old_string not found" };
      }
      fs.writeFileSync(filePath, current.replace(input.old_string, input.new_string), "utf8");
      return { success: true, file_path: input.file_path, replacements: 1 };
    });
    const step: Any = {
      id: "update-constants",
      description: "Implement the new constant values in `app.js`.",
      status: "pending",
    };

    try {
      await runtime.executeStep(step);

      const edits = runtime.toolRegistry.executeTool.mock.calls.filter(
        (call: Any[]) => call[0] === "edit_file",
      );
      expect(edits.map((call: Any[]) => call[1])).toEqual([editA, editB]);
      expect(fs.readFileSync(path.join(tempDir, "app.js"), "utf8")).toBe(
        "const a = 10;\nconst b = 20;\n",
      );
      expect(runtime.daemon.logEvent).toHaveBeenCalledWith(
        "task-1",
        "tool_blocked",
        expect.objectContaining({ tool: "edit_file", reason: "mutation_already_satisfied" }),
      );
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("runs a read that follows an edit of the same file in one batch instead of serving cached content", async () => {
    executor = createExecutorWithStubs(
      [
        multiToolUseResponse([
          {
            name: "edit_file",
            input: { file_path: "src/app.ts", old_string: "old();", new_string: "fresh();" },
          },
          { name: "read_file", input: { path: "src/app.ts" } },
        ]),
        textResponse("Updated src/app.ts to call fresh()."),
      ],
      {},
    );
    const runtime = executor as Any;
    const staleRead = JSON.stringify({ content: "old();\n", size: 7, path: "src/app.ts" });
    runtime.fileOperationTracker = new FileOperationTracker();
    runtime.fileOperationTracker.recordFileRead("src/app.ts", staleRead, { path: "src/app.ts" });
    runtime.fileOperationTracker.recordFileRead("src/app.ts", staleRead, { path: "src/app.ts" });
    runtime.toolCallDeduplicator = new ToolCallDeduplicator(3, 120_000, 4);
    delete runtime.checkFileOperation;
    delete runtime.recordFileOperation;
    runtime.toolRegistry.executeTool = vi.fn(async (name: string) => {
      if (name === "edit_file") return { success: true, file_path: "src/app.ts", replacements: 1 };
      if (name === "read_file") return { content: "fresh();\n", size: 9, path: "src/app.ts" };
      return { success: true };
    });
    const step: Any = {
      id: "edit-then-read",
      description: "Update src/app.ts to call fresh() and check the result",
      status: "pending",
    };

    await runtime.executeStep(step);

    const executedTools = runtime.toolRegistry.executeTool.mock.calls.map((call: Any[]) => call[0]);
    expect(executedTools).toEqual(["edit_file", "read_file"]);
    const results = runtime.conversationHistory.flatMap((message: Any) =>
      Array.isArray(message.content)
        ? message.content.filter((block: Any) => block.type === "tool_result")
        : [],
    );
    const readResult = results.find((result: Any) => result.tool_use_id === "tool-1-read_file");
    expect(JSON.parse(readResult.content).content).toBe("fresh();\n");
  });

  it("rejects malformed provider calls while executing valid siblings and preserving the snapshot", async () => {
    const response = fromOpenAICompatibleResponse({
      choices: [
        {
          finish_reason: "tool_calls",
          message: {
            tool_calls: [
              {
                type: "function",
                id: "bad-write",
                function: { name: "write_file", arguments: '{"path":' },
              },
              {
                type: "function",
                id: "good-read",
                function: { name: "read_file", arguments: '{"path":"source.txt"}' },
              },
            ],
          },
        },
      ],
    });
    executor = createExecutorWithStubs(
      [response, textResponse("Read the source successfully.")],
      {},
    );
    const runtime = executor as Any;
    runtime.fileOperationTracker = new FileOperationTracker();
    const step: Any = {
      id: "malformed-call",
      description: "Inspect the source file",
      status: "pending",
    };
    runtime.plan = { description: "Plan", steps: [step] };

    await runtime.executeStep(step);

    expect(runtime.toolRegistry.executeTool).toHaveBeenCalledTimes(1);
    expect(runtime.toolRegistry.executeTool).toHaveBeenCalledWith("read_file", {
      path: "source.txt",
    });
    expect(
      runtime.checkFileOperation.mock.calls.every((call: Any[]) => call[0] !== "write_file"),
    ).toBe(true);
    const results = runtime.conversationHistory.flatMap((message: Any) =>
      Array.isArray(message.content)
        ? message.content.filter((block: Any) => block.type === "tool_result")
        : [],
    );
    expect(results.map((result: Any) => result.tool_use_id)).toEqual(["bad-write", "good-read"]);
    expect(results[0].is_error).toBe(true);
    expect(JSON.parse(results[0].content)).toMatchObject({
      rejected: true,
      reason: "invalid_tool_arguments",
    });

    runtime.saveConversationSnapshot();
    const snapshots = runtime.daemon.logEvent.mock.calls.filter(
      (call: Any[]) => call[1] === "conversation_snapshot",
    );
    const snapshot = JSON.parse(JSON.stringify(snapshots.at(-1)[2]));
    const restored = createExecutorWithStubs([], {}) as Any;
    restored.fileOperationTracker = new FileOperationTracker();
    restored.rebuildConversationFromEvents([
      {
        id: "malformed-snapshot",
        taskId: "task-1",
        type: "conversation_snapshot",
        timestamp: Date.now(),
        payload: snapshot,
      },
    ]);
    expect(restored.conversationHistory.length).toBeGreaterThan(0);
    const blocks = restored.conversationHistory.flatMap((message: Any) =>
      Array.isArray(message.content) ? message.content : [],
    );
    expect(blocks.find((block: Any) => block.id === "bad-write").inputError).toMatchObject({
      code: "malformed_json",
    });
    expect(blocks.filter((block: Any) => block.type === "tool_result")).toEqual(results);
    expect(restored.toolRegistry.executeTool).not.toHaveBeenCalled();
  });

  it("rejects malformed Ollama mutations instead of reporting them as deferred successes", async () => {
    const response = fromOpenAICompatibleResponse({
      choices: [
        {
          finish_reason: "tool_calls",
          message: {
            tool_calls: [
              {
                type: "function",
                id: "ollama-bad-write",
                function: { name: "write_file", arguments: '{"path":' },
              },
              {
                type: "function",
                id: "ollama-good-read",
                function: { name: "read_file", arguments: '{"path":"source.txt"}' },
              },
            ],
          },
        },
      ],
    });
    executor = createExecutorWithStubs(
      [response, textResponse("Read the source successfully.")],
      {},
    );
    const runtime = executor as Any;
    runtime.provider = { type: "ollama" };
    runtime.fileOperationTracker = new FileOperationTracker();
    const step: Any = {
      id: "ollama-malformed-mutation",
      description: "Inspect the source file",
      status: "pending",
    };
    runtime.plan = { description: "Plan", steps: [step] };

    await runtime.executeStep(step);

    expect(runtime.toolRegistry.executeTool).toHaveBeenCalledTimes(1);
    expect(runtime.toolRegistry.executeTool).toHaveBeenCalledWith(
      "read_file",
      expect.objectContaining({ path: "source.txt" }),
    );
    expect(
      runtime.checkFileOperation.mock.calls.every((call: Any[]) => call[0] !== "write_file"),
    ).toBe(true);
    const results = runtime.conversationHistory.flatMap((message: Any) =>
      Array.isArray(message.content)
        ? message.content.filter((block: Any) => block.type === "tool_result")
        : [],
    );
    const malformedResult = results.find(
      (result: Any) => result.tool_use_id === "ollama-bad-write",
    );
    expect(malformedResult?.is_error).toBe(true);
    expect(JSON.parse(malformedResult?.content || "{}")).toMatchObject({
      rejected: true,
      reason: "invalid_tool_arguments",
    });
    expect(JSON.parse(malformedResult?.content || "{}")).not.toHaveProperty("deferred");
  });

  it("clamps per-call web_search maxUses by task and step policy limits", () => {
    executor = createExecutorWithStubs([], {});
    (executor as Any).budgetContractsEnabled = true;
    (executor as Any).budgetContract = {
      maxTurns: 20,
      maxToolCalls: 10,
      maxWebSearchCalls: 4,
      maxConsecutiveSearchSteps: 2,
      maxAutoRecoverySteps: 1,
    };
    (executor as Any).webSearchMaxUsesPerTask = 5;
    (executor as Any).webSearchMaxUsesPerStep = 3;

    const taskLimit = (executor as Any).getEffectiveWebSearchTaskLimit();
    const stepLimit = (executor as Any).getEffectiveWebSearchStepLimit({ maxUses: 10 });

    expect(taskLimit).toBe(4);
    expect(stepLimit).toBe(3);
  });

  it("accepts structured checklist verification responses when all required checks pass", async () => {
    executor = createExecutorWithStubs(
      [
        textResponse(
          [
            "Final editorial checklist:",
            "- Sections: PASS (all mandatory sections present)",
            "- Claims sourced: PASS (all claims cite sources)",
            "- Links valid: PASS (all links verified)",
            "- Word count: PASS (within target range)",
            "- Style: PASS (tone and style align with template)",
          ].join("\n"),
        ),
        textResponse("OK"),
      ],
      {},
    );

    const step: Any = {
      id: "verify-checklist-pass",
      description:
        "Verification step: run final editorial checklist in newsletter/weekly/YYYY-WW/final-checklist.md confirming all mandatory template sections exist, claims are sourced, links are valid, and word count and style match target.",
      status: "pending",
      kind: "verification",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };

    await (executor as Any).executeStep(step);

    expect(step.status, String(step.error || "")).toBe("completed");
  });

  it("completes a final run-tests-and-fix step that reports the tests now pass", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-verify-fix-"));
    const target = path.join(tempDir, "sum.ts");
    fs.writeFileSync(target, "export const sum = (a, b) => a - b;");
    executor = createExecutorWithStubs(
      [
        toolUseResponse("run_command", { command: "npm test" }),
        toolUseResponse("edit_file", {
          file_path: "sum.ts",
          old_string: "a - b",
          new_string: "a + b",
        }),
        toolUseResponse("run_command", { command: "npm test" }),
        textResponse(
          "The first test run showed sum() subtracting; I fixed sum.ts to add, re-ran npm test and all 12 tests now pass.",
        ),
      ],
      {},
    );
    (executor as Any).workspace.path = tempDir;
    (executor as Any).task.prompt = "Fix the sum bug and make sure the tests pass.";
    let runs = 0;
    executor.toolRegistry.executeTool = vi.fn(async (name: string) => {
      if (name === "run_command") {
        runs += 1;
        return runs === 1
          ? { success: false, exitCode: 1, stdout: "1 failing: expected 3 got -1", stderr: "" }
          : { success: true, exitCode: 0, stdout: "12 passing", stderr: "" };
      }
      if (name === "edit_file") {
        fs.writeFileSync(target, "export const sum = (a, b) => a + b;");
        return { success: true, file_path: "sum.ts", replacements: 1 };
      }
      return { success: true };
    });
    const step: Any = {
      id: "2",
      description: "Run the test suite to verify the fix and address any failures",
      status: "pending",
    };
    (executor as Any).plan = {
      description: "Plan",
      steps: [{ id: "1", description: "Fix the sum bug in sum.ts", status: "completed" }, step],
    };

    try {
      expect((executor as Any).isVerificationStep(step)).toBe(false);
      await (executor as Any).executeStep(step);
      expect(step.status, String(step.error || "")).toBe("completed");
      expect(fs.readFileSync(target, "utf8")).toContain("a + b");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it.each([
    ["All 12 tests now pass.", "OK", "completed"],
    ["OK — all 12 tests pass.", "OK", "completed"],
    ["12 tests passed, 2 failed: test_a and test_b.", "FAIL_BLOCKING", "failed"],
    // These read as a pass when single words are counted.
    [
      "The report is complete and verified, but the totals are off by 400.",
      "FAIL_BLOCKING",
      "failed",
    ],
    ["OK, except that the totals are off by 400.", "FAIL_BLOCKING", "failed"],
    ["Everything matches; the footer could use a larger font.", "WARN_NON_BLOCKING", "completed"],
    ["Verified and confirmed, all good.", "I am not sure.", "failed"],
    ["Verified and confirmed, all good.", "OK, but the totals are off.", "failed"],
  ])("asks what a reply without a verdict says: %s -> %s", async (report, verdict, expected) => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("run_command", { command: "npm test" }),
        textResponse(report),
        textResponse(verdict),
      ],
      { run_command: { success: true, exitCode: 0, stdout: "test output" } },
    );
    const step: Any = {
      id: "verify-tests",
      description: "Verify that the test suite passes",
      status: "pending",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };

    await (executor as Any).executeStep(step);

    expect(step.status, String(step.error || "")).toBe(expected);
    expect((executor as Any).callLLMWithRetry).toHaveBeenCalledTimes(3);
    if (expected === "failed") {
      expect(String(step.error || "")).toContain("Verification failed");
      expect(String(step.error || "")).toContain(report);
    }
  });

  it.each([
    ["OK", "completed"],
    ["**OK**.", "completed"],
    ["FAIL_BLOCKING — The chat report accurately reflects that incomplete state.", "failed"],
  ])("uses a stated verdict without asking again: %s", async (reply, expected) => {
    executor = createExecutorWithStubs([textResponse(reply)], {});
    const step: Any = {
      id: "verify-stated",
      description: "Final verification: Review the completed whitepaper",
      status: "pending",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };

    await (executor as Any).executeStep(step);

    expect(step.status, String(step.error || "")).toBe(expected);
    expect((executor as Any).callLLMWithRetry).toHaveBeenCalledTimes(1);
  });

  // Live 2026-12-26: the plan wanted the reviewer who had asked for a correction to approve it too.
  // Another reviewer did, and the final check failed finished work for a rule nobody had set.
  it.each([
    ["OK\nThe new frame was approved.", "completed"],
    ["FAIL_BLOCKING\nThe last review found the new frame faulty.", "failed"],
  ])(
    "holds a check to the request and not to rules only the plan added: %s",
    async (reply, end) => {
      let context = "";
      const runner = createExecutorWithLLMHandler((messages) => {
        context ||= String(messages?.[0]?.content || "");
        return textResponse(reply);
      }) as Any;
      const request =
        "A third sub-agent reviews the frame. Apply its correction and have it checked.";
      runner.task.rawPrompt = runner.task.prompt = runner.lastUserMessage = request;
      const step: Any = {
        id: "1",
        description: "Verify that the third sub-agent itself approved the corrected frame",
        kind: "verification",
        status: "pending",
      };
      runner.plan = { description: "Plan", steps: [step] };

      await runner.executeStep(step);

      expect(step.status, String(step.error || "")).toBe(end);
      expect(context).toContain(`Task context: ${request}`);
      expect(context).toContain("When the user's request sets no such rule");
      expect(context).toContain("a review that found the final version faulty");
    },
  );

  it("passes what a check measured on to the step that writes the final message", async () => {
    const contexts: string[] = [];
    const replies = ["OK\n440 words; all 6 headings covered.", "summary.md is ready (440 words)."];
    const runner = createExecutorWithLLMHandler((messages) => {
      contexts.push(String(messages?.[0]?.content || ""));
      return textResponse(replies[contexts.length - 1]!);
    }) as Any;
    const check: Any = {
      id: "1",
      description: "Verify: summary.md covers every heading",
      status: "pending",
      kind: "verification",
    };
    const handoff: Any = {
      id: "2",
      description: GENERATED_HANDOFF_STEP_DESCRIPTION,
      status: "pending",
      kind: "primary",
    };
    runner.plan = { description: "Plan", steps: [check, handoff] };

    await runner.executeStep(check);
    await runner.executeStep(handoff);

    expect(check.status, String(check.error || "")).toBe("completed");
    expect(contexts).toHaveLength(2);
    expect(contexts[0]).toContain("After OK, give the figures you measured");
    expect(contexts[1]).toContain("440 words; all 6 headings covered.");
  });

  it.each([
    ["VERDICT: PASS\nBoth frames show the rain that was asked for.", "ok"],
    ["VERDICT: PARTIAL\nFrame 2 is missing, so only frame 1 was judged.", "partial_success"],
  ])(
    "ends a verifier's run by its verdict when a check only warned: %s",
    async (answer, status) => {
      const runner = createExecutorWithStubs(
        [textResponse("WARN_NON_BLOCKING\nThe sky is slightly dark."), textResponse(answer)],
        {},
      ) as Any;
      runner.task.workerRole = "verifier";
      const steps: Any[] = [
        { id: "1", description: "Verify the rain in both frames", kind: "verification" },
        { id: "2", description: GENERATED_HANDOFF_STEP_DESCRIPTION, kind: "primary" },
      ].map((step) => ({ ...step, status: "pending" }));
      runner.plan = { description: "Plan", steps };
      for (const step of steps) await runner.executeStep(step);
      expect(steps.map((step) => step.status)).toEqual(["completed", "completed"]);

      runner.daemon.completeTask = vi.fn(async () => undefined);
      runner.getFinalResponseGuardError = () => null;
      runner.finalizeTask(answer);
      const [, summary, metadata] = runner.daemon.completeTask.mock.calls[0];
      expect(metadata.terminalStatus).toBe(status);
      expect(summary.startsWith(answer)).toBe(true);
      expect(summary).toContain("- Verification warning: The sky is slightly dark.");
    },
  );

  // The runtime and the real tool both write to the event log the verdict is checked against.
  it.each([
    ["shown", "ok"],
    ["shown on a retry", "ok"],
    ["never shown", "partial_success"],
    ["withheld by a consent card", "partial_success"],
  ])("judges a warned pass by its real looks: second frame %s", async (frame, status) => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-frames-")));
    try {
      for (const name of ["a.png", "b.png"]) fs.writeFileSync(path.join(root, name), name);
      const answer = "VERDICT: PASS\nBoth frames show the rain that was asked for.";
      const look = (round: number) =>
        multiToolUseResponse(
          ["a.png", "b.png"].map((name) => ({
            name: "analyze_image",
            input: { path: name, prompt: `Look ${round}` },
          })),
        );
      const runner = createExecutorWithStubs(
        [
          look(1),
          look(2),
          textResponse("WARN_NON_BLOCKING\nThe sky is slightly dark."),
          textResponse(answer),
        ],
        {},
      ) as Any;
      runner.task.workerRole = "verifier";
      runner.workspace.path = root;
      runner.getAvailableTools = vi.fn(() => VisionTools.getToolDefinitions());
      const events: Any[] = [];
      runner.daemon.logEvent = vi.fn((taskId: string, type: string, payload: Any) =>
        events.push({ taskId, type, payload }),
      );
      runner.daemon.getTaskEvents = (_id: string, { types }: { types: string[] }) =>
        events.filter((event) => types.includes(event.type));
      const vision = new VisionTools(runner.workspace, runner.daemon, "task-1") as Any;
      vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
        providerType: "openai",
        openai: { apiKey: "test-key" },
      } as Any);
      vi.spyOn(vision, "analyzeWithOpenAI").mockImplementation(async (request: Any) => {
        const second = Buffer.from(request.base64, "base64").toString() === "b.png";
        if (
          second &&
          (frame === "never shown" || (frame !== "shown" && request.prompt === "Look 1"))
        )
          throw new Error("The model did not take the picture");
        return "Rain";
      });
      runner.toolRegistry.executeTool = vi.fn((_name: string, input: Any) =>
        vision.analyzeImage(input),
      );
      if (frame === "withheld by a consent card") {
        runner.task.parentTaskId = "parent";
        runner.toolRegistry.isPictureToolHeld = () => true;
        runner.toolRegistry.waitForPictureConsent = async (_name: string, input: Any) =>
          input.path === "a.png";
      }
      const steps: Any[] = [
        { id: "1", description: "Verify the rain in both frames", kind: "verification" },
        { id: "2", description: GENERATED_HANDOFF_STEP_DESCRIPTION, kind: "primary" },
      ].map((step) => ({ ...step, status: "pending" }));
      runner.plan = { description: "Plan", steps };
      for (const step of steps) await runner.executeStep(step);
      expect(steps.map((step) => step.status)).toEqual(["completed", "completed"]);
      // Both writers are in the log, so the check is not made on one of them alone.
      const calls = events.filter((event) => event.type === "tool_call");
      expect(calls.some((event) => event.payload.toolUseId)).toBe(true);
      expect(calls.some((event) => !event.payload.toolUseId)).toBe(true);

      runner.daemon.completeTask = vi.fn(async () => undefined);
      runner.getFinalResponseGuardError = () => null;
      runner.finalizeTask(answer);
      expect(runner.daemon.completeTask.mock.calls[0][2].terminalStatus).toBe(status);
    } finally {
      vi.restoreAllMocks();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it.each([
    ["stated", ["PENDING_USER_ACTION\nSign in to the portal to confirm the upload."]],
    ["read", ["Sign in to the portal to confirm the upload.", "PENDING_USER_ACTION"]],
  ])("ends as needing the user when only they can finish a check (%s)", async (_name, replies) => {
    const runner = createExecutorWithStubs(replies.map(textResponse), {}) as Any;
    const step: Any = {
      id: "verify-upload",
      description: "Final verification: confirm the upload",
      status: "pending",
      kind: "verification",
    };
    runner.plan = { description: "Plan", steps: [step] };

    await runner.executeStep(step);

    expect(step.status, String(step.error || "")).toBe("completed");
    expect(runner.applyVerificationOutcomeToTerminalStatus("ok", undefined)).toEqual({
      terminalStatus: "needs_user_action",
      failureClass: undefined,
    });
    expect(
      runner.buildCompletionNotes({ terminalStatus: "needs_user_action", waivedStepIds: [] }),
    ).toBe("Left for you to do: Sign in to the portal to confirm the upload.");
    // Once a later step has written the message from these findings, they are not repeated.
    runner.plan.steps.push({
      id: "2",
      description: GENERATED_HANDOFF_STEP_DESCRIPTION,
      status: "completed",
      kind: "primary",
    });
    expect(
      runner.buildCompletionNotes({ terminalStatus: "needs_user_action", waivedStepIds: [] }),
    ).toBe("");
    expect(runner.daemon.logEvent).toHaveBeenCalledWith(
      "task-1",
      "verification_pending_user_action",
      expect.objectContaining({ stepId: "verify-upload" }),
    );
  });

  it("keeps a stated failure blocking even when its text mentions a warning", () => {
    const runner = createExecutorWithStubs([], {}) as Any;
    expect(
      runner.classifyVerificationOutcomeV2("FAIL_BLOCKING — The warning banner is missing.", ""),
    ).toBe("required_fail");
  });

  it("fails final verification steps unless the response is exactly OK", async () => {
    executor = createExecutorWithStubs(
      [textResponse("The whitepaper is missing required sections.")],
      {},
    );

    const step: Any = {
      id: "verify-1",
      description: "Final verification: Review the completed whitepaper for completeness",
      status: "pending",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("failed");
    expect(step.error).toContain("Verification failed");
  });

  it.each([
    ["verified", textResponse("OK"), "completed"],
    ["verified", textResponse("FAIL_BLOCKING"), "failed"],
    ["verified", textResponse("OK but the fields differ"), "failed"],
    ["verified", toolUseResponse("mcp_salesforce.update_record", {}), "failed"],
    ["unavailable", textResponse("OK"), "failed"],
  ] as const)(
    "rechecks a malformed Salesforce verdict without tools (%s, %#)",
    async (receipt, reply, status) => {
      const draft = "The built-in read-back confirmed the Description matches.\n\nOK";
      const runner = createExecutorWithStubs([textResponse(draft)], {}) as Any;
      runner.task.prompt = "Update only the Salesforce Account Description.";
      runner.getSalesforceUpdateAudit = () =>
        receipt === "verified" ? "Read-back matched 1 requested field." : "";
      runner.createMessageWithTimeout = vi.fn().mockResolvedValue(reply);
      runner.callLLMWithRetry
        .mockImplementationOnce(async () => textResponse(draft))
        .mockImplementationOnce((send: () => Promise<LLMResponse>) => send());
      const step: Any = {
        id: "verify-update",
        description: "Final verification: confirm the read-back matches Description.",
        status: "pending",
        kind: "verification",
      };
      runner.plan = { description: "Plan", steps: [step] };

      await runner.executeStep(step);

      expect(step.status, String(step.error || "")).toBe(status);
      expect(runner.createMessageWithTimeout).toHaveBeenCalledTimes(receipt === "verified" ? 1 : 0);
      expect(runner.createMessageWithTimeout.mock.calls[0]?.[0].tools).toBeUndefined();
      expect(runner.toolRegistry.executeTool).not.toHaveBeenCalled();
    },
  );

  it("grounds intermediate Salesforce output before reuse and checkpoint recovery", () => {
    const runner = createExecutorWithStubs([], {}) as Any;
    runner.lastUserMessage = "In Salesforce, is a subscription blocking the deal? Read only.";
    runner.citationTracker = new CitationTracker("review");
    const url = "https://demo.my.salesforce.com/lightning/r/Opportunity/006000000000001/view";
    runner.citationTracker.addFromConnector("salesforce.work_queue", [
      { url, title: "Opportunity", sourceLabel: "Salesforce", snippet: "" },
    ]);
    runner.citationTracker.salesforceFacts.add(
      url,
      "Opportunity",
      { StageName: "Prospecting" },
      false,
    );
    const draft = "No subscription exists. The renewal has stalled because the invoice is unpaid.";
    const step = { id: "1", description: "Find the opportunity", status: "completed" };
    runner.plan = { description: "Plan", steps: [step] };
    runner.recordAssistantOutput(
      [{ role: "assistant", content: [{ type: "text", text: draft }] }],
      step,
    );
    for (const text of [
      runner.lastNonVerificationOutput,
      runner.stepDeliverableOutputs.get(step.id).text,
      runner.buildBestKnownOutcomeSnapshot(draft).resultSummary,
    ]) {
      expect(text).toContain("Prospecting");
      expect(text).toContain("unverified");
      expect(text).not.toContain("unpaid");
    }
  });

  it("rejects a contradictory initial Salesforce read-back without repeating the write", async () => {
    const runner = createExecutorWithStubs(
      [textResponse("OK but the read-back returned the wrong Description.")],
      {},
    ) as Any;
    runner.task.prompt = "Update only the Salesforce Account Description.";
    runner.getSalesforceUpdateAudit = () => "Read-back matched 1 requested field.";
    const step: Any = {
      id: "verify-update",
      description: "Final verification: confirm the read-back matches Description.",
      status: "pending",
      kind: "verification",
    };
    runner.plan = { description: "Plan", steps: [step] };
    await runner.executeStep(step);
    expect(step.status).toBe("failed");
    expect(runner.toolRegistry.executeTool).not.toHaveBeenCalled();
  });

  describe("live Salesforce fact finding", () => {
    const prompt =
      "In Salesforce, is the Northwind subscription blocking the Northwind renewal opportunity? Check the live subscription and open deal. Give a brief answer in this chat with the status and record links. Read only.";
    const description =
      "Verify if the status or dates of the live subscription record contain a block (e.g., Closed/Lost, Expired, Active with an expiry before the renewal close date) on the opportunity.";
    const org = "https://demo.my.salesforce.com";
    const dealUrl = org + "/lightning/r/Opportunity/006000000000001/view";
    const planUrl = org + "/lightning/r/Subscription__c/a00000000000001/view";

    function prepare(text: string) {
      const runner = createExecutorWithStubs([textResponse(text)], {}) as Any;
      runner.task.rawPrompt = runner.task.prompt = runner.lastUserMessage = prompt;
      runner.citationTracker = new CitationTracker("inquiry");
      const facts = runner.citationTracker.salesforceFacts;
      facts.add(
        dealUrl,
        "Opportunity",
        { Name: "Northwind renewal", StageName: "Prospecting" },
        false,
      );
      facts.add(
        planUrl,
        "Subscription__c",
        { Name: "Northwind subscription", Status__c: "Trial42" },
        false,
      );
      runner.citationTracker.addFromConnector(
        "salesforce.search_crm",
        [dealUrl, planUrl].map((url) => ({
          url,
          title: "Record",
          snippet: "",
          sourceLabel: "Salesforce",
        })),
      );
      const step: Any = {
        id: "verify-finding",
        description,
        kind: "verification",
        status: "pending",
      };
      runner.plan = { description: "Plan", steps: [step] };
      return { runner, step, facts };
    }

    it("accepts a supported unknown even when the planner speculates about expiry", async () => {
      const { runner, step } = prepare(
        "The subscription status is Trial42. No relationship or expiry is shown. A blocker is unverified.",
      );
      expect(runner.isReadOnlyFactFindingVerificationStep(step)).toBe(true);
      const ask = vi.spyOn(runner, "requestLLMResponseWithAdaptiveBudget");
      await runner.executeStep(step);
      expect(step.status, String(step.error || "")).toBe("completed");
      const request = JSON.stringify(ask.mock.calls);
      expect(request).toContain("READ-ONLY FACT-FINDING RESPONSE");
      expect(ask).toHaveBeenCalledWith(expect.objectContaining({ forceNoTools: true }));
      for (const value of ["Trial42", "Prospecting", planUrl, dealUrl]) {
        expect(request).toContain(value);
      }
      expect(request).not.toMatch(/VERIFICATION MODE:|INTERNAL VERIFICATION RESPONSE/);
      const answer = runner.prepareAnswerCitations("[Deal](" + dealUrl + ")").text;
      for (const field of ["unverified", "Trial42", "Prospecting", dealUrl, planUrl])
        expect(answer).toContain(field);
      expect(runner.toolRegistry.executeTool).not.toHaveBeenCalled();
    });

    it("keeps an explicit failed lookup blocking", async () => {
      const { runner, step } = prepare("FAIL_BLOCKING: Salesforce access denied.");
      await runner.executeStep(step);
      expect(step.status).toBe("failed");
    });

    it.each([true, false])(
      "verifies the live status and links directly (match = %s)",
      async (valid) => {
        const { runner, step, facts } = prepare("A model verdict is not expected.");
        step.description =
          "Verification: Confirm that both records were found and that all cited statuses and links are from the live search results; flag any unavailable or ambiguous fields.";
        const answer = runner.prepareAnswerCitations("[Deal](" + dealUrl + ")").text;
        const matches = (text: string) => facts.matchesDealAnswer(prompt, text);
        expect(matches(answer)).toBe(true);
        expect(matches(answer.replace(dealUrl, planUrl))).toBe(false);
        expect(matches(answer.replace("Trial42", "Expired"))).toBe(false);
        expect(matches(answer + " This definitely caused a delay.")).toBe(false);
        runner.lastNonVerificationOutput = valid ? answer : answer.replace("Trial42", "Expired");
        const ask = vi.spyOn(runner, "requestLLMResponseWithAdaptiveBudget");
        await runner.executeStep(step);
        expect(step.status, String(step.error || "")).toBe(valid ? "completed" : "failed");
        expect(ask).not.toHaveBeenCalled();
        if (!valid) expect(step.error).toContain("does not match the live Salesforce records");
        expect(
          facts.verifyDealCitations(prompt, step.description + " Verify the expiry date.", answer),
        ).toBeUndefined();
      },
    );

    it("keeps incomplete Salesforce results subject to verification", () => {
      const { runner, step, facts } = prepare("");
      expect(facts.hasRequestedDealFields(prompt)).toBe(true);
      expect(facts.hasRequestedDealFields(prompt + " Include the account owner.")).toBe(false);
      expect(facts.hasRequestedDealFields(prompt + " Check the expiry date.")).toBe(false);
      runner.lastUserMessage =
        "Using Salesforce, check the current Northwind subscription and deal. Why is the deal stalled? Read-only.";
      step.description = "Verify whether the subscription caused the deal to stall.";
      expect(runner.isReadOnlyFactFindingVerificationStep(step)).toBe(true);
      facts.noteSection({ object: "Subscription__c", hasMore: true }, true);
      expect(facts.hasRequestedDealFields(prompt)).toBe(false);
      expect(runner.isReadOnlyFactFindingVerificationStep(step)).toBe(false);
      expect(facts.dealObservations(runner.lastUserMessage)).toBeUndefined();
    });

    it("does not excuse an explicit expiry request, deliverable check, or write", () => {
      const { runner, step } = prepare("");
      const check = (description: string) =>
        runner.isReadOnlyFactFindingVerificationStep({ ...step, description });
      expect(check("Verify if the answer correctly cites the subscription blocker.")).toBe(false);
      expect(check("Verify if the opportunity blocker update succeeded.")).toBe(false);
      runner.lastUserMessage = prompt + " Check the expiry date.";
      expect(check(description)).toBe(false);
      runner.lastUserMessage = "In Salesforce, update the live subscription blocking the deal.";
      expect(check(description)).toBe(false);
    });

    it("requires complete, unique evidence for the requested records in the same org and turn", () => {
      const { runner, step, facts } = prepare("");
      const check = () => runner.isReadOnlyFactFindingVerificationStep(step);
      const addPlan = (url: string, name: string, status?: string) =>
        facts.add(url, "Subscription__c", { Name: name, Status__c: status }, false);
      addPlan(planUrl, "Northwind subscription");
      expect(check()).toBe(false);
      addPlan(planUrl, "Other subscription", "Active");
      expect(check()).toBe(false);
      addPlan(planUrl, "Northwind subscription", "Trial42");
      expect(check()).toBe(true);
      addPlan(planUrl.replace("demo.", "other."), "Northwind subscription", "Trial42");
      expect(check()).toBe(false);
      facts.clear();
      expect(check()).toBe(false);
      addPlan(planUrl, "Northwind subscription", "Trial42");
      expect(check()).toBe(false);
      facts.add(
        dealUrl.replace("demo.", "other."),
        "Opportunity",
        { Name: "Northwind", StageName: "Open" },
        false,
      );
      expect(check()).toBe(false);
    });
  });

  it("accepts an evidence-based finding from a read-only factual verification step", async () => {
    const request =
      "Read the first line of orders.csv and report whether it is a header row. Do not modify any files.";
    executor = createExecutorWithStubs(
      [
        toolUseResponse("run_command", { command: "head -n 1 orders.csv" }),
        textResponse("Based on the first line, orders.csv includes a header row."),
      ],
      { run_command: { success: true, stdout: "order_id,region,amount,units\n", exitCode: 0 } },
    );
    executor.task.title = "Check the orders.csv header";
    executor.task.rawPrompt = request;
    executor.task.prompt = request;

    const step: Any = {
      id: "verify-header",
      description: "Read the first line of orders.csv to verify whether it is a header row.",
      status: "pending",
      kind: "verification",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };

    await (executor as Any).executeStep(step);

    expect(step.status, String(step.error || "")).toBe("completed");
  });

  it.each([
    "Show the captured command output in the final reply, or report the execution error or permission denial if the command did not succeed.",
    "Provide Almarion with the captured command output and exit status, or the denial reason.",
  ])("reports captured command output without a second invocation: %s", async (description) => {
    executor = createExecutorWithStubs(
      [textResponse("The exact command ran once with exit code 0. Output: synthetic greeting.")],
      {},
    );
    const step: Any = {
      id: "report-output",
      description,
      status: "pending",
    };
    (executor as Any).plan = { description: "Report the previous result", steps: [step] };

    await (executor as Any).executeStep(step);

    expect(step.status, String(step.error || "")).toBe("completed");
    expect((executor as Any).toolRegistry.executeTool).not.toHaveBeenCalled();
  });

  it("completes analysis steps when PDF vision config is missing but text extraction succeeded", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("read_file", { path: "Sens_et_Dieu_finale.pdf" }),
        toolUseResponse("read_pdf_visual", { path: "Sens_et_Dieu_finale.pdf", pages: "1-3" }),
        textResponse(
          "Metinden yeterli içerik çıkarıldı. Bu belge felsefi değerlendirme için yeterli metinsel kapsam sağlıyor.",
        ),
      ],
      {
        read_file: {
          success: true,
          content:
            "Sens et Dieu\n-- 1 of 130 --\n...\n-- 10 of 130 --\nMetnin orta kısımlarından örnek içerik.",
          format: "pdf",
        },
        read_pdf_visual: {
          success: false,
          error:
            "OpenAI API key not configured (OpenAI OAuth sign-in does not support image analysis here yet).",
          nonBlocking: true,
          recoverableFallback: true,
          fallbackHint:
            "Vision analysis is unavailable. Continue with read_file or parse_document if the task can be completed from extracted text.",
        },
      },
    );

    const step: Any = {
      id: "pdf-analysis-fallback",
      description:
        "PDF dosyasından çıkan metne dayanarak kitap değerlendirmesi için yeterli içerik olup olmadığını belirle.",
      status: "pending",
      kind: "primary",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };

    await (executor as Any).executeStep(step);

    expect(step.status, String(step.error || "")).toBe("completed");
  });

  it("blocks browser fallback for local PDFs and still completes from extracted text", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("read_file", { path: "Sens_et_Dieu_finale.pdf" }),
        toolUseResponse("browser_navigate", { url: "file:///tmp/Sens_et_Dieu_finale.pdf" }),
        textResponse("Metinsel çıkarım yeterli olduğu için değerlendirmeyi tamamladım."),
      ],
      {
        read_file: {
          success: true,
          content:
            "Sens et Dieu\n-- 1 of 130 --\n...\n-- 12 of 130 --\nKitabın temel argümanları metinsel olarak çıkarıldı.",
          format: "pdf",
        },
      },
    );
    (executor as Any).getAvailableTools = vi.fn().mockReturnValue([
      { name: "read_file", description: "", input_schema: { type: "object", properties: {} } },
      {
        name: "browser_navigate",
        description: "",
        input_schema: { type: "object", properties: {} },
      },
    ]);

    const step: Any = {
      id: "pdf-analysis-browser-fallback",
      description: "PDF metnine dayanarak belgeyi değerlendir.",
      status: "pending",
      kind: "primary",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };

    await (executor as Any).executeStep(step);

    expect(step.status, String(step.error || "")).toBe("completed");
    expect(executor.toolRegistry.executeTool).toHaveBeenCalledTimes(1);
    expect(executor.toolRegistry.executeTool).toHaveBeenCalledWith("read_file", {
      path: "Sens_et_Dieu_finale.pdf",
    });
  });

  it("blocks running another extractor after reliable PDF extraction already succeeded", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("read_file", { path: "Sens_et_Dieu_finale.pdf" }),
        toolUseResponse("run_command", { command: "pdftotext Sens_et_Dieu_finale.pdf -" }),
        textResponse(
          "PDF metni zaten güvenilir biçimde çıkarıldı; değerlendirmeyi bu metne dayanarak tamamladım.",
        ),
      ],
      {
        read_file: {
          success: true,
          content:
            "[PDF Metadata: Pages: 66 | Extraction: complete via embedded text layer; OCR not needed]\n\nKitabın metni burada.",
          format: "pdf",
          pdf_extraction: {
            status: "complete",
            mode: "pdf-parse",
            used_fallback: false,
            preview_limited: false,
            note: "complete via embedded text layer; OCR not needed",
            page_count: 66,
          },
        },
      },
    );

    const step: Any = {
      id: "pdf-no-probe",
      description: "PDF metnine dayanarak kitabı değerlendir.",
      status: "pending",
      kind: "primary",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };

    await (executor as Any).executeStep(step);

    expect(step.status, String(step.error || "")).toBe("completed");
    expect(executor.toolRegistry.executeTool).toHaveBeenCalledTimes(1);
    expect(executor.toolRegistry.executeTool).toHaveBeenCalledWith("read_file", {
      path: "Sens_et_Dieu_finale.pdf",
    });
  });

  it("lets a command look up PDF tools after reliable PDF extraction already succeeded", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("read_file", { path: "Sens_et_Dieu_finale.pdf" }),
        toolUseResponse("run_command", {
          command: "command -v convert || true; tesseract --version | head -1",
        }),
        textResponse(
          "PDF metni zaten güvenilir biçimde çıkarıldı; değerlendirmeyi bu metne dayanarak tamamladım.",
        ),
      ],
      {
        read_file: {
          success: true,
          content:
            "[PDF Metadata: Pages: 66 | Extraction: complete via embedded text layer; OCR not needed]\n\nKitabın metni burada.",
          format: "pdf",
          pdf_extraction: {
            status: "complete",
            mode: "pdf-parse",
            used_fallback: false,
            preview_limited: false,
            note: "complete via embedded text layer; OCR not needed",
            page_count: 66,
          },
        },
        run_command: { success: true, stdout: "tesseract 5.3.4", exitCode: 0 },
      },
    );

    const step: Any = {
      id: "pdf-tool-lookup",
      description: "PDF metnine dayanarak kitabı değerlendir.",
      status: "pending",
      kind: "primary",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };

    await (executor as Any).executeStep(step);

    expect(step.status, String(step.error || "")).toBe("completed");
    expect(executor.toolRegistry.executeTool).toHaveBeenCalledTimes(2);
    expect(executor.toolRegistry.executeTool).toHaveBeenCalledWith("run_command", {
      command: "command -v convert || true; tesseract --version | head -1",
    });
  });

  it("retries final verification once via rewind and completes after returning OK", async () => {
    executor = createExecutorWithStubs(
      [
        textResponse("FAIL_BLOCKING — The whitepaper is missing required sections."),
        textResponse("OK"),
      ],
      {},
    );
    (executor as Any).verificationOutcomeV2Enabled = true;

    const step: Any = {
      id: "verify-rewind-1",
      description: "Final verification: Review the completed whitepaper for completeness",
      status: "pending",
    };
    (executor as Any).plan = { description: "Plan", steps: [step] };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("completed");
    expect(String(step.error || "")).toBe("");
    expect((executor as Any).callLLMWithRetry).toHaveBeenCalledTimes(2);
    expect((executor as Any).daemon.logEvent).toHaveBeenCalledWith(
      "task-1",
      "log",
      expect.objectContaining({
        checkpointId: "verify:verify-rewind-1:rewind_attempt_1",
        checkpointType: "rewind",
      }),
    );
    expect((executor as Any).blockingVerificationFailedStepIds.has("verify-rewind-1")).toBe(false);
  });

  it("rethrows abort-like errors without marking step as failed inside executeStep", async () => {
    executor = createExecutorWithStubs([], {});
    (executor as Any).callLLMWithRetry = vi.fn(async () => {
      throw new Error("Request cancelled");
    });

    const step: Any = {
      id: "abort-1",
      description: "Generate a large document",
      status: "pending",
    };

    await expect((executor as Any).executeStep(step)).rejects.toThrow("Request cancelled");
    expect(step.status).not.toBe("failed");
    expect(step.error).toBeUndefined();
    expect((executor as Any).daemon.logEvent).not.toHaveBeenCalledWith(
      "task-1",
      "step_failed",
      expect.objectContaining({ reason: "Request cancelled" }),
    );
  });

  it("does not fail step when only web_search errors occur after a successful tool", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("glob", { pattern: "**/*.md" }),
        toolUseResponse("web_search", { query: "test", searchType: "web" }),
        textResponse("summary"),
      ],
      {
        glob: { success: true, matches: [], totalMatches: 0 },
        web_search: { success: false, error: "timeout" },
      },
    );

    const step: Any = { id: "4", description: "Search and summarize", status: "pending" };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("completed");
  });

  it("soft-blocks web_search on budget exhaustion and still completes the step with prior evidence", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("run_command", { command: "echo ready" }),
        toolUseResponse("web_search", { query: "latest news", maxUses: 2 }),
        toolUseResponse("list_directory", { path: "." }),
        textResponse("Completed from existing evidence."),
      ],
      {
        run_command: { success: true, output: "ready" },
        list_directory: { success: true, path: ".", items: [] },
      },
    );
    (executor as Any).webSearchMaxUsesPerTask = 1;
    (executor as Any).webSearchMaxUsesPerStep = 1;
    (executor as Any).webSearchToolCallCount = 1; // Exhaust before the requested call

    const step: Any = {
      id: "budget-soft-1",
      description: "Research and summarize",
      status: "pending",
    };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("completed");
    expect((executor as Any).toolRegistry.executeTool).toHaveBeenCalledWith("list_directory", {
      path: ".",
    });
    expect((executor as Any).toolRegistry.executeTool).not.toHaveBeenCalledWith(
      "web_search",
      expect.anything(),
    );
    expect(executor.daemon.logEvent).toHaveBeenCalledWith(
      "task-1",
      "log",
      expect.objectContaining({
        metric: "web_search_budget_hit",
      }),
    );
  });

  it("says that a used step limit leaves searches for later steps", async () => {
    const search = (query: string) => toolUseResponse("web_search", { query });
    executor = createExecutorWithStubs(
      [
        search("a"),
        search("b"),
        textResponse("Completed from the first search."),
        search("c"),
        textResponse("Completed from the second search."),
      ],
      { web_search: { success: true, results: [] } },
    );
    (executor as Any).webSearchMaxUsesPerTask = 25;
    (executor as Any).webSearchMaxUsesPerStep = 1;
    const run = (id: string) =>
      (executor as Any).executeStep({
        id,
        description: "Research and summarize",
        status: "pending",
      });

    await run("first");
    const refused = (executor.daemon.logEvent as Any).mock.calls.find(
      ([, type, payload]: Any[]) => type === "tool_error" && payload?.blocked,
    )?.[2];
    expect(refused.scope).toBe("step");
    expect(refused.error).toMatch(/^web_search step budget exhausted: 1\/1\./);
    expect(refused.error).toContain("current step only");
    expect(refused.error).toContain("24 of 25 searches remain for the task");

    await run("second");
    expect((executor as Any).toolRegistry.executeTool).toHaveBeenCalledTimes(2);
  });

  it("holds the task limit when one reply asks for several searches at once", async () => {
    executor = createExecutorWithStubs(
      [
        multiToolUseResponse(
          ["a", "b", "c"].map((query) => ({ name: "web_search", input: { query } })),
        ),
        textResponse("Completed from the one search that ran."),
      ],
      { web_search: { success: true, results: [] } },
    );
    (executor as Any).webSearchMaxUsesPerTask = 2;
    (executor as Any).webSearchToolCallCount = 1;

    await (executor as Any).executeStep({
      id: "batch-search-1",
      description: "Research and summarize",
      status: "pending",
    });

    expect((executor as Any).toolRegistry.executeTool).toHaveBeenCalledTimes(1);
    expect((executor as Any).webSearchToolCallCount).toBe(2);
  });

  it("blocks autonomous web_fetch in cached mode when user did not explicitly request a URL", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("list_directory", { path: "." }),
        toolUseResponse("web_fetch", { url: "https://example.com/article" }),
        textResponse("Completed from local evidence."),
      ],
      {
        list_directory: { success: true, path: ".", items: [] },
      },
    );
    (executor as Any).webSearchMode = "cached";
    (executor as Any).task.prompt = "Research the latest updates and summarize findings.";
    (executor as Any).lastUserMessage = "Research the latest updates and summarize findings.";

    const step: Any = {
      id: "cached-fetch-1",
      description: "Research and summarize",
      status: "pending",
    };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("completed");
    expect((executor as Any).toolRegistry.executeTool).toHaveBeenCalledWith("list_directory", {
      path: ".",
    });
    expect((executor as Any).toolRegistry.executeTool).not.toHaveBeenCalledWith(
      "web_fetch",
      expect.anything(),
    );
    expect(executor.daemon.logEvent).toHaveBeenCalledWith(
      "task-1",
      "tool_error",
      expect.objectContaining({
        tool: "web_fetch",
        blocked: true,
        scope: "mode",
      }),
    );
  });

  it("allows web_fetch in cached mode when user explicitly requested the exact URL", async () => {
    const targetUrl = "https://example.com/article";
    executor = createExecutorWithStubs(
      [toolUseResponse("web_fetch", { url: targetUrl }), textResponse("Fetched requested URL.")],
      {
        web_fetch: { success: true, url: targetUrl, content: "Article body" },
      },
    );
    (executor as Any).webSearchMode = "cached";
    (executor as Any).task.prompt = `Read this exact URL and summarize it: ${targetUrl}`;
    (executor as Any).lastUserMessage = `Read this exact URL and summarize it: ${targetUrl}`;

    const step: Any = {
      id: "cached-fetch-2",
      description: "Fetch requested page",
      status: "pending",
    };

    await (executor as Any).executeStep(step);

    expect(step.status).toBe("completed");
    expect((executor as Any).toolRegistry.executeTool).toHaveBeenCalledWith("web_fetch", {
      url: targetUrl,
    });
  });

  it("fails fast when tool returns unrecoverable failure (Skill not currently executable)", async () => {
    const executorWithTools = createExecutorWithStubs(
      [
        toolUseResponse("Skill", {
          skill: "audio-transcribe",
          args: JSON.stringify({ inputPath: "/tmp/audio.mp3" }),
        }),
      ],
      {
        Skill: {
          success: false,
          error: "Skill 'audio-transcribe' is not currently executable",
          reason: "Missing or invalid skill prerequisites.",
          missing_requirements: {
            bins: ["ffmpeg"],
          },
        },
      },
    );
    executorWithTools.getAvailableTools = vi.fn().mockReturnValue([
      { name: "run_command", description: "", input_schema: { type: "object", properties: {} } },
      { name: "glob", description: "", input_schema: { type: "object", properties: {} } },
      { name: "Skill", description: "", input_schema: { type: "object", properties: {} } },
    ]);

    const step: Any = { id: "7", description: "Create transcript and summary", status: "pending" };

    await (executorWithTools as Any).executeStep(step);

    expect(step.status).toBe("failed");
    expect((executorWithTools as Any).callLLMWithRetry).toHaveBeenCalledTimes(1);
    expect(step.error).toMatch(
      /not currently executable|All required tools are unavailable or failed/,
    );
  });

  it("normalizes namespaced tool names like functions.web_search", async () => {
    const toolSpy = vi.fn(async () => ({ success: true, results: [] }));
    executor = createExecutorWithStubs(
      [
        toolUseResponse("functions.web_search", { query: "test", searchType: "web" }),
        textResponse("summary"),
      ],
      {
        web_search: { success: true, results: [] },
      },
    );
    (executor as Any).toolRegistry.executeTool = toolSpy;

    const step: Any = { id: "5", description: "Search for info", status: "pending" };

    await (executor as Any).executeStep(step);

    expect(toolSpy).toHaveBeenCalledWith("web_search", { query: "test", searchType: "web" });
    expect(step.status).toBe("completed");
  });

  it("includes recap context for final verify step in today news tasks", async () => {
    let callCount = 0;
    let verifyContextHasFinalStep = false;
    let verifyContextHasDeliverable = false;
    let verifyContextIncludesSummary = false;

    const executor = createExecutorWithLLMHandler((messages) => {
      callCount += 1;
      const stepContext = String(messages?.[0]?.content || "");

      if (callCount === 1) {
        return textResponse("Summary: Key F1 headlines from today.");
      }

      // The reply below states no verdict, so the model is asked what it says.
      if (callCount === 3) return textResponse("OK");

      verifyContextHasFinalStep = stepContext.includes("FINAL step");
      verifyContextHasDeliverable = stepContext.includes("MOST RECENT DELIVERABLE");
      verifyContextIncludesSummary = stepContext.includes("Summary: Key F1 headlines from today.");

      return textResponse(
        "Recap: Summary: Key F1 headlines from today. Verification: Sources dated today.",
      );
    });

    const summaryStep: Any = {
      id: "1",
      description: "Write a concise summary of today’s F1 news",
      status: "pending",
    };
    const verifyStep: Any = {
      id: "2",
      description: "Verify: Ensure all summary items are from today’s news",
      status: "pending",
    };

    (executor as Any).plan = { description: "Plan", steps: [summaryStep, verifyStep] };

    await (executor as Any).executeStep(summaryStep);
    await (executor as Any).executeStep(verifyStep);

    expect((executor as Any).lastNonVerificationOutput).toContain(
      "Summary: Key F1 headlines from today.",
    );
    expect(verifyContextHasFinalStep).toBe(true);
    expect(verifyContextHasDeliverable).toBe(true);
    expect(verifyContextIncludesSummary).toBe(true);
  });

  it("shows upcoming plan steps so an analysis step does not run ahead", async () => {
    let activeStepContext = "";
    const executor = createExecutorWithLLMHandler((messages) => {
      activeStepContext = String(messages?.[0]?.content || "");
      return textResponse("5 records, 13 units, and $33.00 total revenue.");
    });
    const request =
      "Read orders.csv and create daily-orders-summary.md. Use write_file exactly once, then read_file to verify it. Do not use shell commands.";
    executor.task.title = "Create an orders summary";
    executor.task.prompt = request;
    executor.task.rawPrompt = request;
    executor.task.userPrompt = request;
    executor.workspace.path = "/workspace";
    executor.recordWebEvidence = vi.fn();
    executor.trackFileRead = vi.fn();
    executor.summarizeToolResult = vi.fn().mockReturnValue("");
    executor.recordToolResult(
      "read_file",
      {
        success: true,
        path: "orders.csv",
        content: [
          "order_id,region,amount,units",
          "A101,Lisbon,10.00,2",
          "A102,Lisbon,5.00,1",
          "A103,Porto,7.50,3",
          "A104,Porto,3.00,2",
          "A105,,7.50,5",
        ].join("\n"),
        truncated: false,
      },
      { path: "orders.csv" },
    );

    const readStep: Any = {
      id: "1",
      description: "Read orders.csv and calculate the requested metrics.",
      status: "pending",
    };
    const writeStep: Any = {
      id: "2",
      description: "Create daily-orders-summary.md with the calculated metrics using write_file.",
      status: "pending",
    };
    const verifyStep: Any = {
      id: "3",
      description: "Verify the new report by reading it back.",
      status: "pending",
    };
    executor.plan = {
      description: "Create and verify the report",
      steps: [readStep, writeStep, verifyStep],
    };

    await executor.executeStep(readStep);

    expect(activeStepContext).toContain("UPCOMING PLAN STEPS");
    expect(activeStepContext).toContain("Step 2: Create daily-orders-summary.md");
    expect(activeStepContext).toContain("Step 3: Verify the new report");
    expect(activeStepContext).toContain("Complete only the active step");
    expect(activeStepContext).toContain("DATA EVIDENCE AND UNITS (REQUIRED)");
    expect(activeStepContext).toContain("Do not claim profit, margins, costs, causation");
    expect(activeStepContext).toContain(
      "Only group records by date when the source has a date field",
    );
    expect(activeStepContext).toContain("use bare numeric amounts");
    expect(activeStepContext).toContain("currency is unspecified");
    expect(activeStepContext).toContain("Do not infer currency from locale");
    expect(activeStepContext).toContain("SOURCE CSV CALCULATIONS");
    expect(activeStepContext).toContain("5 data rows; sum(amount)=33.00; sum(units)=13");
    expect(activeStepContext).toContain("Unspecified (1 rows, amount=7.50, units=5)");
    expect(activeStepContext).toContain(
      "Example: a source value of 33.00 with no currency marker must remain 33.00, never $33.00 or €33.00.",
    );
    expect(activeStepContext).toContain(
      "Do not infer currency from locale, country, region, language, or a person's location.",
    );
    expect(readStep.status).toBe("completed");
  });

  it("does not add data unit guidance to an unrelated conversational task", () => {
    const executor = createExecutorWithStubs([], {}) as Any;
    executor.task.prompt = "Tell me a short joke about a lighthouse.";
    executor.task.rawPrompt = executor.task.prompt;
    executor.task.userPrompt = executor.task.prompt;

    expect(executor.getDataUnitGuidance("Tell a short joke.")).toBeUndefined();
  });

  it.each([
    ["The amounts are in US dollars.", "Total amount: $15."],
    ["Give the team actionable advice.", "## Recommendations\nPrioritize the larger North orders."],
    ["Focus on North.", "| Region | Amount |\n| --- | ---: |\n| North | 10 |\n| Total | 10 |"],
    ["Refer to net_earnings as Profit.", "Profit: 7."],
  ])("allows the requested CSV report to reach write_file: %s", async (instruction, report) => {
    const executor = createExecutorWithStubs([], {}) as Any;
    const request = "Read orders.csv and write a Markdown report. " + instruction;
    executor.task.title = "Orders report";
    executor.task.prompt = request;
    executor.task.rawPrompt = undefined;
    executor.task.userPrompt = undefined;
    executor.workspace.path = "/workspace";
    executor.recordWebEvidence = vi.fn();
    executor.trackFileRead = vi.fn();
    executor.summarizeToolResult = vi.fn().mockReturnValue("");
    executor.recordToolResult(
      "read_file",
      {
        success: true,
        path: "orders.csv",
        truncated: false,
        content: "order_id,region,amount,net_earnings\n1,North,10,5\n2,South,5,2",
      },
      { path: "orders.csv" },
    );
    const check = await executor.preflightToolInvocation({
      content: { id: "report", name: "write_file", input: { path: "report.md", content: report } },
      contextText: request,
      stepMode: "mutation_required",
      stepId: "2",
      rewriteReason: "tool_pre_execution",
    });
    expect(check.status).toBe("ok");
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-csv-report-"));
    try {
      const files = new FileTools(
        { ...executor.workspace, path: directory },
        executor.daemon,
        executor.task.id,
      );
      await files.writeFile(check.inputValidation.input.path, check.inputValidation.input.content);
      expect(fs.readFileSync(path.join(directory, "report.md"), "utf8")).toBe(report);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("blocks unsupported CSV report claims before write_file mutates the workspace", async () => {
    const executor = createExecutorWithStubs([], {}) as Any;
    const request =
      "Read orders.csv and create daily-orders-summary.md. Use write_file exactly once.";
    executor.task.title = "Create a daily orders summary";
    executor.task.prompt = request;
    executor.task.rawPrompt = request;
    executor.task.userPrompt = request;
    executor.workspace.path = "/workspace";
    executor.recordWebEvidence = vi.fn();
    executor.trackFileRead = vi.fn();
    executor.summarizeToolResult = vi.fn().mockReturnValue("");
    executor.recordToolResult(
      "read_file",
      {
        success: true,
        path: "orders.csv",
        content: ["order_id,region,amount,units", "A101,Lisbon,10.00,2", "A102,Porto,5.00,1"].join(
          "\n",
        ),
        truncated: false,
      },
      { path: "orders.csv" },
    );

    const preflight = await executor.preflightToolInvocation({
      content: {
        id: "tool-write-report",
        name: "write_file",
        input: {
          path: "daily-orders-summary.md",
          content: [
            "# Daily Orders Summary",
            "| Day | Total Revenue |",
            "| Day 1 | €15.00 |",
            "Lisbon has lower margins.",
            "## Recommendations",
          ].join("\n"),
        },
      },
      contextText: request,
      stepMode: "mutation_required",
      stepId: "2",
      rewriteReason: "tool_pre_execution",
    });

    expect(preflight.status).toBe("blocked");
    expect(preflight.blockedReason).toBe("source_evidence");
    expect(preflight.blockedMessage).toContain("no date column");
    expect(preflight.blockedMessage).toContain("generic amount field");
    expect(preflight.blockedMessage).toContain("no cost or profit fields");
    expect(executor.toolRegistry.executeTool).not.toHaveBeenCalled();
  });

  it("explains plan-scoped tools and does not suggest shell workarounds when forbidden", () => {
    const executor = createExecutorWithStubs([], {}) as Any;
    const request =
      "Create daily-orders-summary.md with write_file. Do not use shell commands or take external actions.";
    executor.task.prompt = request;
    executor.task.rawPrompt = request;
    executor.task.userPrompt = request;
    executor.plan = {
      steps: [
        {
          id: "1",
          description: "Read orders.csv and calculate the requested metrics.",
          status: "in_progress",
        },
        {
          id: "2",
          description:
            "Create daily-orders-summary.md with the calculated metrics using write_file.",
          status: "pending",
        },
      ],
    };
    executor.currentStepId = "1";

    const deferredHint = executor.getDeferredPlanToolHint("write_file");
    const recovery = executor.buildToolRecoveryInstruction({
      disabled: false,
      duplicate: false,
      unavailable: true,
      hardFailure: false,
      errors: ["Tool write_file is reserved for a later plan step."],
      failingTools: ["write_file"],
    });

    expect(deferredHint).toContain("planned step 2");
    expect(recovery).toContain("PLAN-ORDER RECOVERY");
    expect(recovery).toContain("Do not use shell commands or external actions");
    expect(recovery).not.toContain("safe workaround in-repo");

    executor.plan = undefined;
    executor.currentStepId = null;
    const alternatives = executor.getUnavailableToolAlternatives(
      "write_file",
      { path: "daily-orders-summary.md" },
      new Set(["edit_file", "run_command"]),
    );
    expect(alternatives).toEqual(["edit_file"]);
  });

  it("completes an analysis step after a useful answer to a deferred planned-tool attempt", async () => {
    const metricsText =
      "Calculated from orders.csv: 5 records, 13 units, and €33.00 revenue. Lisbon totals €15.00, Porto totals €10.50, and Unknown totals €7.50. These values come from the five source rows and are ready for the planned report step. ".repeat(
        2,
      );
    const executor = createExecutorWithStubs(
      [
        toolUseResponse("write_file", {
          path: "daily-orders-summary.md",
          content: "The calculated summary.",
        }),
        textResponse(metricsText),
      ],
      {},
    ) as Any;
    const request =
      "Read orders.csv and create daily-orders-summary.md. Use write_file once, then read_file to verify. Do not use shell commands.";
    executor.task.title = "Create an orders summary";
    executor.task.prompt = request;
    executor.task.rawPrompt = request;
    executor.task.userPrompt = request;
    executor.getAvailableTools = vi
      .fn()
      .mockReturnValue([{ name: "read_file", description: "Read a workspace file." }]);
    executor.hasSubstantivePartialSuccessEvidence = vi.fn().mockReturnValue(true);

    const analysisStep: Any = {
      id: "2",
      description:
        "Calculate the record count, total units, total revenue, and revenue grouped by region.",
      status: "pending",
    };
    const writeStep: Any = {
      id: "3",
      description:
        "Create daily-orders-summary.md with the calculated statistics using write_file.",
      status: "pending",
    };
    executor.plan = { description: "Create and verify report", steps: [analysisStep, writeStep] };

    await executor.executeStep(analysisStep);

    expect(analysisStep.status).toBe("completed");
    expect(analysisStep.error).toBeUndefined();
    expect(writeStep.status).toBe("pending");
    expect(executor.daemon.logEvent).toHaveBeenCalledWith(
      "task-1",
      "log",
      expect.objectContaining({
        metric: "deferred_plan_tool_attempt_recovered",
        stepId: "2",
      }),
    );
  });

  it("injects runtime mutation events into verification context for negative constraints", async () => {
    let verifyContext = "";
    const executor = createExecutorWithLLMHandler((messages) => {
      verifyContext = String(messages?.[0]?.content || "");
      return textResponse("OK");
    });
    (executor as Any).workspace.path = "/tmp/cowork-audit-workspace";
    (executor as Any).daemon.getTaskEvents = vi.fn().mockReturnValue([
      {
        id: "event-directory",
        taskId: "task-1",
        timestamp: 1,
        type: "file_created",
        payload: { path: "inbox/Finance", type: "directory" },
      },
      {
        id: "event-rename",
        taskId: "task-1",
        timestamp: 2,
        type: "file_modified",
        payload: {
          action: "rename",
          from: "inbox/invoice_final_FINAL.txt",
          to: "inbox/Finance/invoice.txt",
        },
      },
      {
        id: "event-readme",
        taskId: "task-1",
        timestamp: 3,
        type: "file_created",
        payload: { path: "README.md" },
      },
    ]);
    const verifyStep: Any = {
      id: "verify",
      kind: "verification",
      description: "Check the organized files and confirm the protected file was untouched.",
      status: "pending",
    };
    (executor as Any).plan = { description: "Plan", steps: [verifyStep] };

    await (executor as Any).executeStep(verifyStep);

    expect(verifyContext).toContain("RUNTIME MUTATION AUDIT");
    expect(verifyContext).toContain(
      "renamed inbox/invoice_final_FINAL.txt -> inbox/Finance/invoice.txt",
    );
    expect(verifyContext).toContain("created directory inbox/Finance");
    expect(verifyContext).toContain("All 4 recorded mutation path(s) resolve inside the workspace");
    expect(verifyContext).toContain("absence of X from the recorded mutation paths is evidence");
    expect(verifyContext).toContain("Do not inspect parent directories");
  });

  it("gives the verifier the host-recorded native action ledger", async () => {
    let verifyContext = "";
    const executor = createExecutorWithLLMHandler((messages) => {
      verifyContext = String(messages?.[0]?.content || "");
      return textResponse("OK");
    });
    const preservation = {
      frontmostUnchanged: true,
      pointerUnchanged: true,
      globalInput: false,
      clipboardUsed: false,
      before: { frontmostPid: 45899 },
      after: { frontmostPid: 45899 },
    };
    const attempt = (attemptId: string, status: string, extra: Any = {}) => ({
      id: `${attemptId}-${status}`,
      taskId: "task-1",
      timestamp: 1,
      type: "log",
      payload: {
        kind: "native_app_attempt",
        attemptId,
        status,
        action: "press",
        pid: 6632,
        windowId: 221212,
        ...extra,
      },
    });
    (executor as Any).daemon.getTaskEvents = vi
      .fn()
      .mockReturnValue([
        attempt("a1", "dispatching"),
        attempt("a1", "acknowledged", { preservation }),
        attempt("a2", "dispatching"),
        attempt("a2", "acknowledged", { preservation }),
      ]);
    const verifyStep: Any = {
      id: "verify",
      kind: "verification",
      description:
        "Verify the display shows 400 and that the foreground app and pointer were untouched.",
      status: "pending",
    };
    (executor as Any).plan = { description: "Plan", steps: [verifyStep] };

    await (executor as Any).executeStep(verifyStep);

    expect(verifyContext).toContain("NATIVE ACTION LEDGER");
    expect(verifyContext).toContain(
      "- press pid=6632 window=221212: acknowledged; frontmost unchanged (pid 45899 -> 45899), pointer unchanged",
    );
    expect(verifyContext).toContain(
      "pointer, keyboard and clipboard untouched: 2; with an exception: 0; unresolved: 0.",
    );
  });

  it("detects recovery intent from user messaging in simple phrases", () => {
    const executor = createExecutorWithStubs([textResponse("done")], {});
    expect((executor as Any).isRecoveryIntent("I need you to find another way")).toBe(true);
    expect((executor as Any).isRecoveryIntent("Can't do this in this environment")).toBe(true);
    expect((executor as Any).isRecoveryIntent("Please continue")).toBe(false);
  });

  it("does not treat unrelated phrases as recovery intent", () => {
    const executor = createExecutorWithStubs([textResponse("done")], {});
    expect(
      (executor as Any).isRecoveryIntent(
        "Consider an alternative approach for this design, then resume",
      ),
    ).toBe(false);
    expect(
      (executor as Any).isRecoveryIntent("This is not possible with the current configuration"),
    ).toBe(false);
    expect((executor as Any).isRecoveryIntent("Another approach may be better later")).toBe(false);
  });

  it("resets attempt-level plan revision state on retry", () => {
    const executor = createExecutorWithStubs([textResponse("done")], {});
    (executor as Any).conversationHistory = [];
    const stepOne: Any = {
      id: "1",
      description: "Step one",
      status: "completed",
      startedAt: 1,
      completedAt: 2,
      error: "old",
    };
    const stepTwo: Any = {
      id: "2",
      description: "Step two",
      status: "failed",
      startedAt: 1,
      completedAt: 2,
      error: "old",
    };
    executor.task.currentAttempt = 2;
    executor.plan = { description: "Plan", steps: [stepOne, stepTwo] };
    executor.lastAssistantOutput = "summary";
    executor.lastNonVerificationOutput = "summary";
    executor.planRevisionCount = 3;

    (executor as Any).resetForRetry();

    expect(executor.plan!.steps[0].status).toBe("pending");
    expect(executor.plan!.steps[0].startedAt).toBeUndefined();
    expect(executor.plan!.steps[0].error).toBeUndefined();
    expect(executor.plan!.steps[1].status).toBe("pending");
    expect(executor.toolResultMemory).toEqual([]);
    expect(executor.lastAssistantOutput).toBeNull();
    expect(executor.lastNonVerificationOutput).toBeNull();
    expect(executor.planRevisionCount).toBe(0);
    expect((executor as Any).conversationHistory.at(-1)?.content).toContain("This is attempt 2");
  });

  it("inserts local-runtime recovery steps when recovery mode is active", async () => {
    const executor = createExecutorWithStubs(
      [
        toolUseResponse("run_command", { command: "exit 1" }),
        textResponse(""),
        toolUseResponse("run_command", { command: "exit 1" }),
        textResponse(""),
      ],
      {
        run_command: { success: false, error: "cannot complete this task without a workaround" },
      },
    );
    const handlePlanRevisionSpy = vi.spyOn(executor as Any, "handlePlanRevision");
    const failedStep: Any = { id: "1", description: "Run baseline task", status: "pending" };
    const retainedPendingStep: Any = { id: "2", description: "Validate output", status: "pending" };

    executor.plan = { description: "Plan", steps: [failedStep, retainedPendingStep] };
    executor.maxPlanRevisions = 5;
    executor.planRevisionCount = 0;
    executor.recoveryRequestActive = true;

    await (executor as Any).executeStep(failedStep);
    await (executor as Any).executeStep(failedStep);

    expect(handlePlanRevisionSpy).toHaveBeenCalledTimes(1);
    expect(executor.planRevisionCount).toBe(1);
    const planDescriptions = executor.plan.steps.map((step: Any) => step.description);
    expect(
      planDescriptions.some((desc: string) => desc.includes("local-runtime remediation path")),
    ).toBe(true);
    expect(planDescriptions.length).toBeGreaterThan(2);
  });

  it.each([
    {
      tool: "web_search",
      input: { query: "source of the public figures" },
      result: { status: 429, error: "一時的に利用できません" },
      recoveryText: "Use an alternate source or provider for this step",
    },
    {
      tool: "run_command",
      input: { command: "node script.js" },
      result: { status: 429, error: "一時的に利用できません" },
      recoveryText: "Use an alternate source or provider for this step",
    },
    {
      tool: "web_search",
      input: { query: "source of the public figures" },
      result: { status: 429, error: "一時的に利用できません" },
      recoveryText: null,
      recoveryBudgetExhausted: true,
    },
    {
      tool: "read_file",
      input: { path: "data.txt" },
      result: { code: "EACCES", error: "アクセスに失敗しました" },
      recoveryText: "Try a local-runtime remediation path",
    },
    {
      tool: "read_file",
      input: { path: "data.txt" },
      result: { error: "アクセスに失敗しました" },
      recoveryText: null,
    },
  ])(
    "plans bounded automatic recovery from the $tool failure code",
    async ({ tool, input, result, recoveryText, recoveryBudgetExhausted }) => {
      const executor = createExecutorWithStubs(
        [toolUseResponse(tool, input), textResponse("Could not retrieve the source data.")],
        { [tool]: { success: false, ...result } },
      ) as Any;
      executor.shouldPauseForQuestions = true;
      const failedStep: Any = { id: "1", description: "Retrieve source data", status: "pending" };
      const pendingStep: Any = { id: "2", description: "Validate output", status: "pending" };
      executor.plan = { description: "Plan", steps: [failedStep, pendingStep] };
      executor.maxPlanRevisions = 1;
      const initialRevisions = recoveryBudgetExhausted ? 1 : 0;
      executor.planRevisionCount = initialRevisions;

      await executor.executeStep(failedStep);
      expect(failedStep.status).toBe("failed");
      const plannedRecovery = executor.plan.steps
        .filter((step: Any) => step.kind === "recovery")
        .map((step: Any) => step.description);
      if (recoveryText) {
        expect(plannedRecovery).toEqual(
          expect.arrayContaining([expect.stringContaining(recoveryText)]),
        );
        expect(executor.planRevisionCount).toBe(1);
      } else {
        expect(plannedRecovery).toEqual([]);
        expect(executor.planRevisionCount).toBe(initialRevisions);
      }
    },
  );

  it("allows a new recovery revision when the failure signature changes between retries", async () => {
    const executor = createExecutorWithStubs(
      [
        toolUseResponse("run_command", { command: "exit 1" }),
        textResponse(""),
        toolUseResponse("run_command", { command: "exit 1" }),
        textResponse(""),
      ],
      {},
    );

    let runAttempt = 0;
    (executor as Any).toolRegistry.executeTool = vi.fn(async () => {
      runAttempt += 1;
      return {
        success: false,
        exitCode: 1,
        error:
          runAttempt === 1
            ? "cannot complete this task because of a temporary blocker"
            : "cannot complete this task because a different blocker appeared",
      };
    });

    const handlePlanRevisionSpy = vi.spyOn(executor as Any, "handlePlanRevision");
    const failedStep: Any = { id: "1", description: "Run baseline task", status: "pending" };
    const retainedPendingStep: Any = { id: "2", description: "Validate output", status: "pending" };
    executor.plan = { description: "Plan", steps: [failedStep, retainedPendingStep] };
    executor.maxPlanRevisions = 5;
    executor.planRevisionCount = 0;
    executor.recoveryRequestActive = true;

    await (executor as Any).executeStep(failedStep);
    await (executor as Any).executeStep(failedStep);

    expect(handlePlanRevisionSpy).toHaveBeenCalledTimes(2);
    const planDescriptions = executor.plan.steps.map((step: Any) => step.description);
    expect(
      planDescriptions.some((desc: string) => desc.includes("local-runtime remediation path")),
    ).toBe(true);
    expect(planDescriptions.length).toBeGreaterThan(2);
    expect(executor.planRevisionCount).toBe(2);
  });

  it("inserts generic recovery steps when recovery mode is active for non-runtime failures", async () => {
    const executor = createExecutorWithStubs(
      [toolUseResponse("run_command", { command: "exit 1" }), textResponse("")],
      {
        run_command: { success: false, error: "exit code 1" },
      },
    );

    const failedStep: Any = { id: "1", description: "Run baseline task", status: "pending" };
    const retainedPendingStep: Any = { id: "2", description: "Validate output", status: "pending" };
    executor.plan = { description: "Plan", steps: [failedStep, retainedPendingStep] };
    executor.maxPlanRevisions = 5;
    executor.recoveryRequestActive = true;
    executor.planRevisionCount = 0;

    await (executor as Any).executeStep(failedStep);

    expect(failedStep.status).toBe("failed");
    const planDescriptions = executor.plan.steps.map((step: Any) => step.description);
    expect(planDescriptions).toContain("Validate output");
    expect(planDescriptions.length).toBe(4);
  });

  it("keeps generic recovery read-only for non-mutating steps", async () => {
    const executor = createExecutorWithStubs(
      [
        toolUseResponse("write_file", {
          path: "notes/recommendations.md",
          content: "placeholder",
        }),
        textResponse(""),
      ],
      {
        write_file: { success: false, error: "Tool not available" },
      },
    );

    const failedStep: Any = {
      id: "1",
      description: "Research the current workspace context and summarize the findings.",
      status: "pending",
    };
    const retainedPendingStep: Any = { id: "2", description: "Validate output", status: "pending" };
    executor.plan = { description: "Plan", steps: [failedStep, retainedPendingStep] };
    executor.maxPlanRevisions = 5;
    executor.recoveryRequestActive = true;
    executor.planRevisionCount = 0;

    await (executor as Any).executeStep(failedStep);

    const planDescriptions = executor.plan.steps.map((step: Any) => step.description);
    expect(planDescriptions).toContain(
      "If normal tools are blocked, continue with a read-only fallback path and complete the goal from existing evidence and tool outputs.",
    );
    expect(planDescriptions).not.toContain(
      "If normal tools are blocked, implement the smallest safe code/feature change needed to continue and complete the goal.",
    );
  });

  it("triggers recovery planning when the failure reason itself signals recovery intent", async () => {
    const executor = createExecutorWithStubs(
      [toolUseResponse("run_command", { command: "exit 1" }), textResponse("")],
      {
        run_command: { success: false, error: "cannot complete this task without a workaround" },
      },
    );
    executor.recoveryRequestActive = false;
    const failedStep: Any = { id: "1", description: "Run baseline task", status: "pending" };
    const retainedPendingStep: Any = { id: "2", description: "Validate output", status: "pending" };
    executor.plan = { description: "Plan", steps: [failedStep, retainedPendingStep] };
    executor.maxPlanRevisions = 5;
    executor.planRevisionCount = 0;
    (executor as Any).isRecoveryIntent = vi.fn((reason: string) =>
      reason.includes("cannot complete this task"),
    );

    await (executor as Any).executeStep(failedStep);

    const planDescriptions = executor.plan.steps.map((step: Any) => step.description);
    expect(planDescriptions.length).toBeGreaterThan(2);
    expect(planDescriptions).toContain("Validate output");
    expect(failedStep.status).toBe("failed");
  });

  it("prunes the generic blocked-tools fallback after alternative recovery succeeds", () => {
    const executor: Any = Object.create(TaskExecutor.prototype);
    executor.logTag = "[Executor:test]";
    const completedRecovery = {
      id: "recovery-1",
      description:
        "Try an alternative toolchain or different input strategy for: Create the seed record",
      kind: "recovery",
      status: "completed",
    };
    executor.plan = {
      description: "Plan",
      steps: [
        completedRecovery,
        {
          id: "recovery-2",
          description:
            "If normal tools are blocked, continue with a read-only fallback path and complete the goal from existing evidence and tool outputs.",
          kind: "recovery",
          status: "pending",
        },
        {
          id: "next-primary",
          description: "Continue drafting the novel foundation",
          kind: "primary",
          status: "pending",
        },
      ],
    };

    (TaskExecutor as Any).prototype.pruneSatisfiedGenericRecoverySteps.call(
      executor,
      completedRecovery,
    );

    expect(executor.plan.steps.map((step: Any) => step.id)).toEqual(["recovery-1", "next-primary"]);
  });

  it("keeps a content draft analysis-only when a later step writes the same artifact", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");

    const draftStep: Any = {
      id: "draft-report-content",
      description:
        "Draft the reconciliation report content for /tmp/receiving-reconciliation.md, preserving source units and noting limitations.",
      status: "pending",
    };
    const writeStep: Any = {
      id: "write-report",
      description: "Create /tmp/receiving-reconciliation.md in exactly one write operation.",
      status: "pending",
    };
    executor.plan = {
      description: "Create and verify a receiving report",
      steps: [draftStep, writeStep],
    };

    const draftContract = (executor as Any).resolveStepExecutionContract(draftStep);
    const writeContract = (executor as Any).resolveStepExecutionContract(writeStep);

    expect(draftContract.mode).toBe("analysis_only");
    expect(draftContract.requiresArtifactEvidence).toBe(false);
    expect(Array.from(draftContract.requiredTools)).not.toContain("write_file");
    expect(writeContract.mode).toBe("mutation_required");
    expect(Array.from(writeContract.requiredTools)).toContain("write_file");
  });

  it("reserves a prepared artifact path for the later explicit create step", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");

    const prepareStep: Any = {
      id: "prepare-report",
      description:
        "Prepare receiving-reconciliation-final.md with the classifications, order-level reconciliation details, quantity totals, and source-field limitations.",
      status: "pending",
    };
    const createStep: Any = {
      id: "create-report",
      description:
        "Create receiving-reconciliation-final.md exactly once while leaving the input CSV files unchanged.",
      status: "pending",
    };
    executor.plan = {
      description: "Create and verify a receiving report",
      steps: [prepareStep, createStep],
    };

    const prepareContract = (executor as Any).resolveStepExecutionContract(prepareStep);
    const createContract = (executor as Any).resolveStepExecutionContract(createStep);

    expect(prepareContract.mode).toBe("analysis_only");
    expect(prepareContract.requiresArtifactEvidence).toBe(false);
    expect(Array.from(prepareContract.requiredTools)).not.toContain("write_file");
    expect(createContract.mode).toBe("mutation_required");
    expect(Array.from(createContract.requiredTools)).toContain("write_file");
  });

  it("requires artifact_write_required for summary/report steps with a concrete target path and write intent", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});

    // This mirrors the exact step that failed: "Write a comprehensive markdown
    // report ... to /tmp/new/ai-agent-trends-2026-03-08.md"
    const step: Any = {
      id: "write-report-concrete-path",
      description:
        "Write a comprehensive markdown report with sources and summaries to /tmp/new/ai-agent-trends-2026-03-08.md.",
      status: "pending",
    };

    const contractMode = (executor as Any).resolveStepArtifactContractMode(step);
    expect(contractMode).toBe("artifact_write_required");
  });

  it("requires artifact_write_required for report steps phrased as saved-as targets", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});

    const step: Any = {
      id: "write-report-saved-as-path",
      description:
        "Synthesize the findings into a report saved as `/tmp/new/ai-agent-trends-2026-03-08.md`.",
      status: "pending",
    };

    expect((executor as Any).isSummaryStep(step)).toBe(false);
    expect((executor as Any).resolveStepArtifactContractMode(step)).toBe("artifact_write_required");
  });

  it("returns artifact_presence_required for summary steps without a concrete target path", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});

    const step: Any = {
      id: "compile-summary-no-path",
      description: "Compile and summarize the key findings into a comprehensive report.",
      status: "pending",
    };

    const contractMode = (executor as Any).resolveStepArtifactContractMode(step);
    expect(contractMode).toBe("artifact_presence_required");
  });

  it("does not require the final report during an intermediate issue-scope discovery step", () => {
    executor = createExecutorWithStubs([textResponse("Retrieved issue scope established.")], {});
    const scope: Any = {
      id: "scope",
      status: "pending",
      description:
        "Establish the report scope from the retrieved issues, grouping by project where project fields are available. Retrieve remaining pages where supported, and identify missing fields or inaccessible records that limit the update.",
    };
    const write: Any = {
      id: "write",
      status: "pending",
      description: "Write the project update to project-update.md.",
    };
    (executor as Any).plan = { description: "Project update", steps: [scope, write] };
    expect((executor as Any).stepRequiresArtifactEvidence(scope)).toBe(false);
    expect((executor as Any).stepRequiresArtifactEvidence(write)).toBe(true);
  });

  it("does not classify write-to-file report steps as summary steps", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});

    const writeReportStep: Any = {
      id: "write-report-file",
      description: "Write a comprehensive markdown report to /tmp/output/trends-report.md.",
      status: "pending",
    };

    // Step with write intent + concrete path should NOT be a summary step
    expect((executor as Any).isSummaryStep(writeReportStep)).toBe(false);

    // Step without a path SHOULD be a summary step
    const pureSummaryStep: Any = {
      id: "pure-summary",
      description: "Compile and summarize the research findings.",
      status: "pending",
    };
    expect((executor as Any).isSummaryStep(pureSummaryStep)).toBe(true);
  });

  it("requires artifact_write_required for save/create steps with explicit file targets", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});

    // "save" is an explicit write verb, so write intent + concrete path → artifact_write_required
    const saveStep: Any = {
      id: "save-to-file",
      description: "Save the compiled analysis to /workspace/output/final-analysis.json.",
      status: "pending",
    };

    const contractMode = (executor as Any).resolveStepArtifactContractMode(saveStep);
    expect(contractMode).toBe("artifact_write_required");
  });

  it("requires artifact_write_required for research steps that also specify a concrete output file", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});

    const researchWriteStep: Any = {
      id: "research-write-file",
      description:
        "Review changes in this release, shortlist the useful ones for Cowork OS, and write the findings to research/cowork_os_showcase_shortlist.md.",
      status: "pending",
    };

    expect((executor as Any).resolveStepArtifactContractMode(researchWriteStep)).toBe(
      "artifact_write_required",
    );
  });

  it("returns artifact_presence_required for compile-only steps even with a file target", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});

    // "compile" is not a write verb, so even with a concrete path it stays presence_required
    const compileStep: Any = {
      id: "compile-to-file",
      description: "Compile the analysis into /workspace/output/final-analysis.json.",
      status: "pending",
    };

    const contractMode = (executor as Any).resolveStepArtifactContractMode(compileStep);
    expect(contractMode).toBe("artifact_presence_required");
  });

  it("extracts file_path from input when recording file creation", () => {
    executor = createExecutorWithStubs([textResponse("OK")], {});
    const mockTracker = {
      getKnowledgeSummary: vi.fn().mockReturnValue(""),
      getCreatedFiles: vi.fn().mockReturnValue([]),
      recordFileCreation: vi.fn(),
      invalidateFileRead: vi.fn(),
      invalidateDirectoryListing: vi.fn(),
      recordDirectoryListing: vi.fn(),
    };
    (executor as Any).fileOperationTracker = mockTracker;
    (executor as Any).toolCallDeduplicator = {
      checkDuplicate: vi.fn().mockReturnValue({ isDuplicate: false }),
      recordCall: vi.fn(),
      resetMutationHistoryForNewStep: vi.fn(),
      clearHistoryAfterWorkspaceMutation: vi.fn(),
    };

    // Call the real recordFileOperation (restore it from prototype)
    const realRecordFileOperation =
      TaskExecutor.prototype["recordFileOperation" as keyof TaskExecutor];
    (executor as Any).recordFileOperation = realRecordFileOperation;

    // Simulate recordFileOperation with file_path in input (no path/filename)
    (executor as Any).recordFileOperation(
      "write_file",
      { file_path: "/tmp/test-output.md" },
      { success: true },
    );

    expect(mockTracker.recordFileCreation).toHaveBeenCalledWith("/tmp/test-output.md");
  });
});

describe("TaskExecutor step loop control", () => {
  let originalConsoleLog: typeof console.log;
  let originalConsoleError: typeof console.error;
  const tempDirs: string[] = [];

  beforeAll(() => {
    originalConsoleLog = console.log;
    originalConsoleError = console.error;
    console.log = () => {};
    console.error = () => {};
  });

  afterAll(() => {
    console.log = originalConsoleLog;
    console.error = originalConsoleError;
    for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
  });

  function toolCall(name: string, input: Record<string, Any>, id: string): LLMResponse {
    return { stopReason: "tool_use", content: [{ type: "tool_use", id, name, input }] };
  }

  /**
   * An executor whose workspace holds src/auth/login.ts, so an edit_file call
   * leaves real mutation evidence. `handlers` overrides individual tool results.
   */
  function createCodeStepExecutor(
    responses: LLMResponse[],
    handlers: Record<string, (input: Any) => Any> = {},
  ) {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-loop-control-"));
    tempDirs.push(tempDir);
    fs.mkdirSync(path.join(tempDir, "src", "auth"), { recursive: true });
    const target = path.join(tempDir, "src", "auth", "login.ts");
    fs.writeFileSync(target, "export const login = (user) => user.name;\n");
    // An mtime after the step started would make any successful run_command
    // look like a verified workspace write of the target.
    const anHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    fs.utimesSync(target, anHourAgo, anHourAgo);
    const executor = createExecutorWithStubs(responses, {});
    (executor as Any).workspace.path = tempDir;
    executor.toolRegistry.executeTool = vi.fn(async (name: string, input: Any) => {
      if (handlers[name]) return handlers[name](input);
      if (name === "edit_file") {
        fs.writeFileSync(target, "export const login = (user) => user?.name;\n");
        return { success: true, file_path: "src/auth/login.ts", replacements: 1 };
      }
      if (name === "read_file") {
        return {
          success: true,
          path: input?.path,
          content: "export const login = (user) => user.name;",
        };
      }
      return { success: true };
    });
    return executor;
  }

  it("does not fetch timeline receipts to review an ordinary source edit", () => {
    const executor: Any = createCodeStepExecutor([]);
    executor.toolRegistry.canReviewLocalArtifact = vi.fn(async () => true);
    executor.daemon.getWorkspaceMutationEvents = vi.fn(() => []);
    executor.beginNativeOutputCheck("Improve the login screen");
    const outputs = executor.nativeOutputCheck.outputs;
    expect(outputs.reviews).toBeDefined();
    for (const tool of ["write_file", "edit_file"])
      executor.observeTurnOutputs(outputs, Date.now(), {
        tool_success: true,
        canonical_tool: tool,
        reported_path: "src/auth/login.ts",
      });
    expect(executor.daemon.getWorkspaceMutationEvents).not.toHaveBeenCalled();
    expect(executor.toolRegistry.canReviewLocalArtifact).not.toHaveBeenCalled();
  });

  it("accepts a targeted rewrite in the next batch and reconciles the previous CSV verification", async () => {
    const file = "order.csv";
    const bad = "item,quantity,unit_cost,total\nCotton,2,12,23\n";
    const good = bad.replace(",23", ",24");
    const request = "Create order.csv and calculate the totals. Leave formatting unchanged.";
    const executor: Any = createCodeStepExecutor(
      [
        toolUseResponse("write_file", { path: file, content: bad }),
        toolUseResponse("read_file", { path: file }),
        toolUseResponse("write_file", { path: file, content: good }),
        textResponse("Saved order.csv."),
      ],
      {
        write_file: ({ content }) => {
          fs.writeFileSync(path.join(executor.workspace.path, file), content);
          return { success: true, path: file };
        },
        read_file: () => ({ success: true, path: file, content: bad }),
      },
    );
    executor.task.prompt = request;
    executor.fileOperationTracker = new FileOperationTracker();
    executor.toolCallDeduplicator = new ToolCallDeduplicator();
    executor.recordFileOperation = (TaskExecutor.prototype as Any).recordFileOperation;
    executor.toolRegistry.canReviewLocalArtifact = vi.fn(async () => true);
    executor.beginNativeOutputCheck(request);
    await executor.executeStep({ id: "order", description: request, status: "pending" });
    expect(fs.readFileSync(path.join(executor.workspace.path, file), "utf8")).toBe(good);
    expect(executor.csvArithmeticVerifier.getWarning()).toBeNull();
    const result = executor.checkNativeOutput("Saved order.csv.", "ok");
    expect(result.terminalStatus).toBe("ok");
    expect((await result.reviewMetadata.resolveArtifactReviews())[0].resolved.findings).toEqual([
      { code: "csvMath", at: "Row 2" },
    ]);
  });

  it.each([
    ["reads the file", "cat notes.txt", "ok"],
    ["does something else", "echo done", "ok"],
    ["rewrites the file", "echo SET > notes.txt", "ok"],
    ["removes the file", "rm notes.txt", "partial_success"],
  ])("knows whether a saved file is there after a command that %s", async (_, command, status) => {
    const request = "Create notes.txt containing READY.";
    const executor: Any = createCodeStepExecutor(
      [
        toolUseResponse("write_file", { path: "notes.txt", content: "READY\n" }),
        toolUseResponse("run_command", { command }),
        textResponse("Created notes.txt."),
      ],
      {
        write_file: async ({ content }) => {
          fs.writeFileSync(path.join(executor.workspace.path, "notes.txt"), content);
          // The command must start clearly later than the file's time stamp.
          await new Promise((resolve) => setTimeout(resolve, 120));
          return { success: true, path: "notes.txt" };
        },
        run_command: () => {
          const saved = path.join(executor.workspace.path, "notes.txt");
          if (command.startsWith("rm")) fs.rmSync(saved);
          if (command.includes(">")) fs.writeFileSync(saved, "SET\n");
          return { success: true, stdout: "", stderr: "", exitCode: 0 };
        },
      },
    );
    executor.task.prompt = request;
    executor.toolRegistry.canReviewLocalArtifact = vi.fn(async () => true);
    executor.beginNativeOutputCheck(request);
    await executor.executeStep({ id: "notes", description: request, status: "pending" });
    const result = executor.checkNativeOutput("Created notes.txt.", "ok");
    expect(result.terminalStatus).toBe(status);
    if (status !== "ok") return;
    const reviews = await result.reviewMetadata.resolveArtifactReviews();
    expect(reviews).toHaveLength(1);
    expect(reviews[0].limit).toBeUndefined();
  });

  it.each([
    "single use",
    "verbatim",
    "leave untouched",
    "copywriting",
    "restoring",
    "different run",
  ])("limits correction and rechecks durable receipts for %s", async (mode) => {
    const executor: Any = createCodeStepExecutor([]);
    const request =
      mode === "verbatim"
        ? "Create order.csv verbatim."
        : mode === "leave untouched"
          ? "Create order.csv. Do not fix the mistakes."
          : mode === "copywriting"
            ? "Write the product copy and create order.csv."
            : "Create order.csv.";
    const filename = "order.csv";
    const data = "item,quantity,unit_cost,total\nPaper,2,3,7\n";
    const sha256 = createHash("sha256").update(data).digest("hex");
    fs.writeFileSync(path.join(executor.workspace.path, filename), data);
    executor.task.prompt = request;
    executor.task.runId = "current";
    executor.daemon.getWorkspaceMutationEvents = vi.fn(() => [
      {
        timestamp: Date.now(),
        type: "file_created",
        payload: {
          path: filename,
          taskRunId: mode === "different run" ? "previous" : "current",
          sha256,
        },
      },
    ]);
    executor.toolRegistry.canReviewLocalArtifact = vi.fn(async () => true);
    const restoring = mode === "restoring" || mode === "different run";
    executor.beginNativeOutputCheck(request, restoring);
    const outputs = executor.nativeOutputCheck.outputs;
    if (!restoring) executor.observeTurnOutputs(outputs, executor.task.createdAt, null);
    executor.getExplicitSingleUseWorkspaceMutationTool = () =>
      mode === "single use" ? "write_file" : null;
    const messages: Any[] = [];
    const reservations = new Set(["order.csv", "other.csv", "demo.mp4"]);
    await executor.appendArtifactReview(messages, outputs, true, reservations);
    expect(reservations.has("order.csv")).toBe(mode !== "copywriting");
    expect(reservations.has("demo.mp4") && reservations.has("other.csv")).toBe(true);
    if (mode === "different run") {
      expect(messages).toEqual([]);
      expect(executor.toolRegistry.canReviewLocalArtifact).not.toHaveBeenCalled();
      return;
    }
    expect(messages[0].content[0].text).toContain(
      mode === "copywriting" ? "Check now" : "Report only",
    );
    expect(executor.checkNativeOutput("Saved order.csv.", "ok").terminalStatus).toBe(
      mode === "verbatim" || mode === "leave untouched" ? "ok" : "partial_success",
    );
    expect(executor.toolRegistry.executeTool).not.toHaveBeenCalled();
  });

  const nativeWriteKinds = [
    "valid",
    "coarse clock",
    "stale",
    "replaced",
    "digest mismatch",
    "other case",
    "other path",
  ];
  it.each(nativeWriteKinds)(
    "checks the initial native write and the exact bytes at finalization (%s)",
    async (kind) => {
      const filename =
        kind === "other case"
          ? "Result.txt"
          : kind === "other path"
            ? "unrelated.txt"
            : "result.txt";
      const request = "Create result.txt with the answer.";
      let beforeStep = 0;
      const executor: Any = createCodeStepExecutor(
        [
          toolUseResponse("write_file", { path: filename, content: "42" }),
          textResponse("I saved the answer."),
        ],
        {
          write_file: () => {
            const target = path.join(executor.workspace.path, filename);
            fs.writeFileSync(target, "42");
            if (kind === "stale") {
              // Stay stale even if the timestamp lands on a whole second.
              const stale = new Date(beforeStep - 2_000);
              fs.utimesSync(target, stale, stale);
            }
            if (kind === "coarse clock") {
              // Linux stamps a fresh write from its coarse clock, up to a tick behind Date.now().
              const tick = new Date(Date.now() - 10);
              fs.utimesSync(target, tick, tick);
            }
            return {
              success: true,
              path: filename,
              ...(kind === "digest mismatch" ? { sha256: "0".repeat(64) } : {}),
            };
          },
        },
      );
      executor.task.prompt = request;
      executor.beginNativeOutputCheck(request);
      beforeStep = Date.now();
      await executor.executeStep({ id: "save", description: request, status: "pending" });
      expect(executor.toolRegistry.executeTool).toHaveBeenCalledOnce();
      if (kind === "replaced") fs.writeFileSync(path.join(executor.workspace.path, filename), "12");
      const result = executor.checkNativeOutput("I saved the answer.", "ok");
      const accepted = kind === "valid" || kind === "coarse clock";
      expect(result.terminalStatus).toBe(accepted ? "ok" : "partial_success");
      if (!accepted) expect(result.summary).toContain("result.txt");
    },
  );

  it.each(["current", "unscoped", "previous run", "changed bytes", "newest write"])(
    "only restores native output evidence pinned to the current run and bytes (%s)",
    (kind) => {
      const executor: Any = createCodeStepExecutor([]);
      executor.task.createdAt = Date.now() - 3_600_000;
      executor.task.runId = "active";
      fs.writeFileSync(path.join(executor.workspace.path, "result.txt"), "42");
      const event = (contents: string, timestamp: number) => ({
        type: "file_created",
        timestamp,
        payload: {
          path: "result.txt",
          projectWrite: {
            taskRunId:
              kind === "previous run" ? "previous" : kind === "unscoped" ? undefined : "active",
            sha256: createHash("sha256").update(contents).digest("hex"),
          },
        },
      });
      executor.daemon.getTaskEvents = vi.fn(() => [
        ...(kind === "newest write" ? [event("original", Date.now() - 1000)] : []),
        event(kind === "changed bytes" ? "12" : "42", Date.now()),
      ]);
      executor.beginNativeOutputCheck("Create result.txt", true);
      const result = executor.checkNativeOutput("I saved the answer.", "ok");
      expect(result.terminalStatus).toBe(
        ["current", "newest write"].includes(kind) ? "ok" : "partial_success",
      );
    },
  );

  const userTexts = (executor: Any): string[] =>
    ((executor.conversationHistory || []) as Any[])
      .filter((entry) => entry.role === "user")
      .flatMap((entry) => (Array.isArray(entry.content) ? entry.content : [entry.content]))
      .map((block: Any) => (typeof block === "string" ? block : String(block?.text || "")));

  const fixLoginEdit = {
    file_path: "src/auth/login.ts",
    old_string: "user.name",
    new_string: "user?.name",
  };

  describe("mutation starvation guard", () => {
    const fixStep = (id: string): Any => ({
      id,
      description: "Fix the null check bug in src/auth/login.ts",
      status: "pending",
    });
    const starvationBlocks = (executor: Any) =>
      executor.daemon.logEvent.mock.calls.filter(
        (call: Any[]) =>
          call[1] === "tool_blocked" && call[2]?.reason === "mutation_starvation_guard",
      );
    const executedTools = (executor: Any): string[] =>
      executor.toolRegistry.executeTool.mock.calls.map((call: Any[]) => call[0]);
    function enableCodeInspectionTools(executor: Any) {
      executor.getAvailableTools.mockReturnValue([
        ...executor.getAvailableTools(),
        ...["grep", "git_status", "git_diff"].map((name) => ({
          name,
          description: "",
          input_schema: { type: "object", properties: {} },
        })),
      ]);
    }

    it("lets a fix step investigate with reads and a test run before its first edit", async () => {
      const executor = createCodeStepExecutor([
        toolCall("read_file", { path: "src/auth/login.ts" }, "r1"),
        toolCall("read_file", { path: "src/auth/session.ts" }, "r2"),
        toolCall("run_command", { command: "npm test -- login" }, "c1"),
        toolCall("read_file", { path: "src/auth/token.ts" }, "r3"),
        toolCall("glob", { path: "src", pattern: "**/*auth*" }, "g1"),
        toolCall("read_file", { path: "src/auth/__tests__/login.test.ts" }, "r4"),
        toolCall("edit_file", fixLoginEdit, "e1"),
        textResponse("Fixed the null check in src/auth/login.ts."),
      ]);
      const step = fixStep("investigate-then-fix");

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
      expect(executedTools(executor)).toEqual([
        "read_file",
        "read_file",
        "run_command",
        "read_file",
        "glob",
        "read_file",
        "edit_file",
      ]);
      expect(starvationBlocks(executor)).toEqual([]);
    });

    it("blocks exploration for at most one turn after the guard fires", async () => {
      const executor = createCodeStepExecutor([
        toolCall("read_file", { path: "src/auth/login.ts" }, "r1"),
        toolCall("list_directory", { path: "src/auth" }, "l1"),
        toolCall("read_file", { path: "src/auth/login.ts" }, "r2"),
        toolCall("read_file", { path: "src/auth/login.ts" }, "r3"),
        toolCall("read_file", { path: "src/auth/token.ts" }, "r4"),
        toolCall("edit_file", fixLoginEdit, "e1"),
        textResponse("Fixed the null check in src/auth/login.ts."),
      ]);
      const step = fixStep("starvation-one-turn");

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
      expect(starvationBlocks(executor)).toHaveLength(1);
      expect(executedTools(executor)).toEqual([
        "read_file",
        "list_directory",
        "read_file",
        "read_file",
        "edit_file",
      ]);
      expect(userTexts(executor).some((text) => text.includes("Mutation starvation guard"))).toBe(
        true,
      );
    });

    it("credits grep, glob and Git evidence before the first edit", async () => {
      const executor = createCodeStepExecutor(
        [
          toolCall("grep", { path: "src", pattern: "login" }, "g1"),
          toolCall("glob", { path: "src", pattern: "**/*auth*" }, "g2"),
          toolCall("grep", { path: "src", pattern: "session" }, "g3"),
          toolCall("glob", { path: "test", pattern: "**/*token*" }, "g4"),
          toolCall("grep", { path: "src", pattern: "refreshToken" }, "g5"),
          toolCall("git_status", {}, "s1"),
          toolCall("git_diff", { file: "src/auth/login.ts" }, "d1"),
          toolCall("run_command", { command: "git log -1 -- src/auth" }, "c1"),
          toolCall("edit_file", fixLoginEdit, "e1"),
          textResponse("Fixed the null check in src/auth/login.ts."),
        ],
        {
          grep: ({ pattern }) => ({ success: true, matches: [{ file: pattern + ".ts", line: 7 }] }),
          glob: ({ path }) => ({ success: true, matches: [{ path: path + "/auth.ts" }] }),
          git_status: () => "On branch: main\n M src/auth/login.ts",
          git_diff: () => "-return null\n+return user.name",
          run_command: () => ({ success: true, exitCode: 0, stdout: "a1b2 Fix login flow" }),
        },
      );
      const step = fixStep("inspect-then-edit");
      enableCodeInspectionTools(executor);
      await (executor as Any).executeStep(step);
      expect(step.status, String(step.error || "")).toBe("completed");
      expect(executedTools(executor)).toEqual([
        "grep",
        "glob",
        "grep",
        "glob",
        "grep",
        "git_status",
        "git_diff",
        "run_command",
        "edit_file",
      ]);
      expect(starvationBlocks(executor)).toHaveLength(0);
    });

    it("keeps the first-write deadline for scans returning the same match", async () => {
      const executor = createCodeStepExecutor(
        Array.from({ length: 14 }, (_, i) =>
          toolCall("grep", { path: "src", pattern: "login" + "?".repeat(i) }, "scan" + i),
        ),
        { grep: () => ({ success: true, matches: [{ file: "login.ts", line: 7 }] }) },
      );
      const step = fixStep("repeated-scan");
      enableCodeInspectionTools(executor);
      await (executor as Any).executeStep(step);
      expect(String(step.error)).toContain("artifact_write_checkpoint_failed");
      // Only the first match earns a turn, even as the query changes.
      expect(executedTools(executor).length).toBeLessThanOrEqual(7);
    });

    it("gives a fix step that keeps investigating extra turns before the first-write checkpoint", async () => {
      let runs = 0;
      const executor = createCodeStepExecutor(
        [
          toolCall("read_file", { path: "src/auth/login.ts" }, "r1"),
          toolCall("read_file", { path: "src/auth/session.ts" }, "r2"),
          toolCall("run_command", { command: "npm test -- login" }, "c1"),
          toolCall("read_file", { path: "src/auth/token.ts" }, "r3"),
          toolCall("run_command", { command: "npm test -- login --verbose" }, "c2"),
          toolCall("read_file", { path: "src/auth/util.ts" }, "r4"),
          toolCall("read_file", { path: "src/auth/types.ts" }, "r5"),
          toolCall("glob", { path: "src", pattern: "**/*.ts" }, "g1"),
          toolCall("edit_file", fixLoginEdit, "e1"),
          toolCall("run_command", { command: "npm test -- login" }, "c3"),
          textResponse("Fixed the null check in src/auth/login.ts; npm test -- login passes."),
        ],
        {
          run_command: () =>
            ++runs < 3
              ? { success: false, exitCode: 1, stdout: "1 failing", stderr: "" }
              : { success: true, exitCode: 0, stdout: "12 passing", stderr: "" },
        },
      );
      const step = fixStep("long-investigation");

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
      expect(executedTools(executor)).toContain("edit_file");
    });

    it("still fails a fix step that only keeps reading, at a bounded checkpoint", async () => {
      const executor = createCodeStepExecutor(
        Array.from({ length: 30 }, (_, index) =>
          toolCall("read_file", { path: `src/auth/file${index}.ts` }, `r${index}`),
        ),
      );
      const step = fixStep("read-only-fix");

      await (executor as Any).executeStep(step);

      expect(step.status).toBe("failed");
      expect(String(step.error || "")).toContain("artifact_write_checkpoint_failed");
      expect((executor as Any).callLLMWithRetry.mock.calls.length).toBeLessThanOrEqual(13);
    });

    it("counts a file the step names outside the workspace, though the script then fails", async () => {
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-outside-"));
      tempDirs.push(outside);
      const installed = path.join(outside, "app.cfg");
      const executor = createCodeStepExecutor(
        [
          ...Array.from({ length: 7 }, (_, i) =>
            toolCall("run_command", { command: `make stage${i}` }, `c${i}`),
          ),
          toolCall("run_command", { command: "./install.sh; missing-tool" }, "w1"),
          toolCall("run_command", { command: "app --check" }, "v1"),
          textResponse(`Wrote ${installed}.`),
        ],
        {
          run_command: ({ command }) => {
            if (!command.startsWith("./install.sh"))
              return { success: true, exitCode: 0, stdout: command };
            fs.writeFileSync(installed, "port = 1\n");
            return { success: false, exitCode: 127, stderr: "missing-tool: command not found" };
          },
        },
      );
      Object.assign((executor as Any).workspace.permissions, {
        accessProfileId: "full_access",
        accessSandboxMode: "danger-full-access",
        accessApprovalPolicy: "never",
        unrestrictedFileAccess: true,
      });
      const step: Any = {
        id: "outside",
        description: `Create \`${installed}\` with the server settings.`,
        outputs: [installed],
        status: "pending",
      };

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
      expect(executedTools(executor)).toHaveLength(9);
    });

    it.each([
      { written: true, status: "completed" },
      { written: false, status: "failed" },
    ])("checks a folder the step names (written: $written)", async ({ written, status }) => {
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-outside-"));
      tempDirs.push(outside);
      const repo = path.join(outside, "server");
      fs.mkdirSync(repo);
      const old = path.join(repo, "old.txt");
      fs.writeFileSync(old, "before");
      fs.utimesSync(old, new Date(0), new Date(0));
      const executor = createCodeStepExecutor(
        [
          toolCall("run_command", { command: "git init --bare server" }, "w1"),
          ...Array.from({ length: 4 }, () => textResponse(`The repository is ready at ${repo}.`)),
        ],
        {
          run_command: () => {
            if (written) {
              fs.mkdirSync(path.join(repo, "refs"));
              fs.writeFileSync(path.join(repo, "refs", "HEAD"), "ref: refs/heads/main\n");
            }
            return { success: true, exitCode: 0, stdout: "" };
          },
        },
      );
      Object.assign((executor as Any).workspace.permissions, {
        accessProfileId: "full_access",
        accessSandboxMode: "danger-full-access",
        accessApprovalPolicy: "never",
        unrestrictedFileAccess: true,
      });
      const step: Any = {
        id: "folder",
        description: `Create the bare Git repository at ${repo}.`,
        outputs: [repo],
        status: "pending",
      };

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe(status);
    });

    it.each([
      { sandbox: "danger-full-access", suggestsShell: true },
      { sandbox: "workspace-write", suggestsShell: false },
      { sandbox: undefined, suggestsShell: false },
    ])("suggests the shell outside the workspace only in Full access ($sandbox)", (opts) => {
      const executor = createCodeStepExecutor([]);
      (executor as Any).workspace.permissions.accessSandboxMode = opts.sandbox;
      const hint = (executor as Any).buildFirstWriteCheckpointHint(
        ["write_file"],
        "/etc/cowork-test/app.cfg",
      );
      expect(hint.includes("run_command")).toBe(opts.suggestsShell);
    });

    it.each([
      { leftBehind: "", what: "empty" },
      { leftBehind: '{"rows": [1, 2', what: "partial" },
    ])("fails when the last command failed and left an $what file", async ({ leftBehind }) => {
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-outside-"));
      tempDirs.push(outside);
      const target = path.join(outside, "app.cfg");
      const executor = createCodeStepExecutor(
        [
          toolCall("run_command", { command: `render > ${target}` }, "w1"),
          textResponse(`Wrote ${target}.`),
          textResponse(`Wrote ${target}.`),
        ],
        {
          run_command: () => {
            fs.writeFileSync(target, leftBehind);
            return { success: false, exitCode: 1, stderr: "render: failed" };
          },
        },
      );
      Object.assign((executor as Any).workspace.permissions, {
        accessProfileId: "full_access",
        accessSandboxMode: "danger-full-access",
        accessApprovalPolicy: "never",
        unrestrictedFileAccess: true,
      });
      const step: Any = {
        id: "empty",
        description: `Create \`${target}\` with the server settings.`,
        outputs: [target],
        status: "pending",
      };

      await (executor as Any).executeStep(step);

      expect(step.status).toBe("failed");
    });

    it("does not block a test run while the guard is active", async () => {
      const executor = createCodeStepExecutor([
        toolCall("read_file", { path: "src/auth/login.ts" }, "r1"),
        toolCall("list_directory", { path: "src/auth" }, "l1"),
        toolCall("read_file", { path: "src/auth/session.ts" }, "r2"),
        toolCall("run_command", { command: "npm test -- login" }, "c1"),
        toolCall("edit_file", fixLoginEdit, "e1"),
        textResponse("Fixed the null check in src/auth/login.ts."),
      ]);
      const step = fixStep("starvation-allows-tests");

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
      expect(starvationBlocks(executor)).toEqual([]);
      expect(executedTools(executor)).toContain("run_command");
    });
  });

  describe("unexecuted actions", () => {
    const inspectStep = (id: string): Any => ({
      id,
      description: "Inspect the project structure and list the main modules",
      status: "pending",
    });
    const actionNudges = (executor: Any) =>
      userTexts(executor).filter((text) =>
        text.includes("You described a next action but didn't call a tool"),
      );
    const listing = {
      success: true,
      path: ".",
      items: [
        { name: "api", type: "directory" },
        { name: "core", type: "directory" },
      ],
    };

    it("runs the tool after a textual tool call instead of ending the step", async () => {
      const executor = createExecutorWithStubs(
        [
          textResponse(
            '<tool_call>\n{"name": "list_directory", "arguments": {"path": "."}}\n</tool_call>',
          ),
          toolCall("list_directory", { path: "." }, "l1"),
          textResponse("The main modules are api (HTTP handlers) and core (domain logic)."),
        ],
        { list_directory: listing },
      );
      const step = inspectStep("textual-tool-call");

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
      expect(executor.toolRegistry.executeTool).toHaveBeenCalledWith("list_directory", {
        path: ".",
      });
      expect(actionNudges(executor)).toHaveLength(1);
    });

    it("nudges once when the step ends on a stated intent without calling a tool", async () => {
      const executor = createExecutorWithStubs(
        [
          textResponse("I'll start by listing the project files."),
          toolCall("list_directory", { path: "." }, "l1"),
          textResponse("The main modules are api (HTTP handlers) and core (domain logic)."),
        ],
        { list_directory: listing },
      );
      const step = inspectStep("intent-only");

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
      expect(executor.toolRegistry.executeTool).toHaveBeenCalledTimes(1);
      expect(actionNudges(executor)).toHaveLength(1);
    });

    it("stops nudging after one intent-only reminder", async () => {
      const executor = createExecutorWithStubs(
        [
          textResponse("Let me check the project structure first."),
          textResponse("Let me check the project structure first."),
          textResponse("Let me check the project structure first."),
        ],
        {},
      );
      const step = inspectStep("intent-only-bounded");

      await (executor as Any).executeStep(step);

      expect((executor as Any).callLLMWithRetry).toHaveBeenCalledTimes(2);
      expect(actionNudges(executor)).toHaveLength(1);
    });

    it("does not nudge a direct answer", async () => {
      const executor = createExecutorWithStubs(
        [textResponse("The project has two main modules: api and core.")],
        {},
      );
      const step = inspectStep("direct-answer");

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
      expect((executor as Any).callLLMWithRetry).toHaveBeenCalledTimes(1);
      expect(actionNudges(executor)).toEqual([]);
    });
  });

  describe("step turn limit", () => {
    it("warns two turns before the step's turn limit and plans a continuation after progress", async () => {
      const responses: LLMResponse[] = Array.from({ length: 33 }, (_, index) =>
        toolCall("read_file", { path: `src/module${index}.ts` }, `r${index}`),
      );
      const executor = createCodeStepExecutor(responses);
      const step: Any = {
        id: "long-step",
        description: "Inspect the project modules and describe how they are organized",
        status: "pending",
      };
      const nextStep: Any = {
        id: "next-step",
        description: "Write the summary",
        status: "pending",
      };
      (executor as Any).plan = { description: "Plan", steps: [step, nextStep] };
      (executor as Any).maxPlanRevisions = 5;
      (executor as Any).planRevisionCount = 0;

      await (executor as Any).executeStep(step);

      const llmCalls = (executor as Any).callLLMWithRetry.mock.calls.length;
      expect(llmCalls).toBe(32);
      const warnings = userTexts(executor).filter((text) =>
        text.includes("turns left in this step"),
      );
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("You have 2 turns left in this step");
      // The warning arrives before the last two model turns.
      const history = (executor as Any).conversationHistory as Any[];
      const warningIndex = history.findIndex(
        (entry) =>
          entry.role === "user" &&
          JSON.stringify(entry.content).includes("turns left in this step"),
      );
      expect(
        history.slice(warningIndex).filter((entry) => entry.role === "assistant"),
      ).toHaveLength(2);

      expect(step.status).toBe("failed");
      const planDescriptions = (executor as Any).plan.steps.map((entry: Any) => entry.description);
      expect(
        planDescriptions.some((description: string) =>
          description.startsWith("Continue the unfinished step"),
        ),
      ).toBe(true);
      expect(planDescriptions).toContain("Write the summary");
    });

    it("lets a step use the task's turns when the task has no step limit", async () => {
      const responses: LLMResponse[] = Array.from({ length: 60 }, (_, index) =>
        toolCall("read_file", { path: `src/module${index}.ts` }, `r${index}`),
      );
      responses.push(textResponse("The project is organized into 60 small modules under src/."));
      const executor = createCodeStepExecutor(responses);
      (executor as Any).task.agentConfig = { noStepLimit: true };
      (executor as Any).maxLifetimeTurns = 2000;
      const step: Any = {
        id: "unlimited-step",
        description: "Inspect the project modules and describe how they are organized",
        status: "pending",
      };
      (executor as Any).plan = { description: "Plan", steps: [step] };

      await (executor as Any).executeStep(step);

      expect((executor as Any).callLLMWithRetry).toHaveBeenCalledTimes(61);
      expect(step.status, String(step.error || "")).toBe("completed");
      expect(userTexts(executor).some((text) => text.includes("turns left in this step"))).toBe(
        false,
      );
    });

    it("keeps a dead stop for a step that hit its turn limit without any progress", async () => {
      const responses: LLMResponse[] = Array.from({ length: 33 }, (_, index) =>
        toolCall("read_file", { path: `src/missing${index}.ts` }, `r${index}`),
      );
      const executor = createCodeStepExecutor(responses, {
        read_file: (input: Any) => ({
          success: false,
          error: `ENOENT: no such file or directory, open '${input?.path}'`,
        }),
      });
      const step: Any = {
        id: "long-step-no-progress",
        description: "Inspect the project modules and describe how they are organized",
        status: "pending",
      };
      (executor as Any).plan = { description: "Plan", steps: [step] };
      (executor as Any).maxPlanRevisions = 5;
      (executor as Any).planRevisionCount = 0;

      await (executor as Any).executeStep(step);

      expect(step.status).toBe("failed");
      expect((executor as Any).plan.steps).toHaveLength(1);
    });
  });

  describe("follow-up turns", () => {
    /** Drives the real follow-up loop (sendMessageUnified) with the step harness stubs. */
    function createFollowUpExecutor(
      responses: LLMResponse[],
      handlers: Record<string, (input: Any) => Any> = {},
    ) {
      const executor = createCodeStepExecutor(responses, handlers) as Any;
      executor.task.status = "completed";
      executor.task.agentConfig = { executionMode: "execute", retainMemory: false };
      executor.daemon.getTask = vi.fn(() => executor.task);
      executor.provider = { type: "openai" };
      executor.toolRegistry.setCanvasSessionCutoff = vi.fn();
      executor.toolRegistry.beginTaskProposalTurn = vi.fn();
      executor.toolCallDeduplicator.reset = vi.fn();
      executor.turnSuccessfulToolUsageCounts = new Map();
      executor.finalizeSuccessfulFollowUp = vi.fn();
      return executor;
    }
    const sendFollowUp = (executor: Any, message: string) =>
      executor.sendMessageUnified(message, undefined, undefined, {
        suppressUserMessageEvent: true,
      });

    it.each(factualAnswers)(
      "accepts the factual follow-up answer for %s",
      async (question, answer) => {
        const executor = createFollowUpExecutor([textResponse(answer)]);
        await sendFollowUp(executor, question);
        expect(executor.finalizeSuccessfulFollowUp).toHaveBeenCalledOnce();
        expect(executor.toolRegistry.executeTool).not.toHaveBeenCalled();
      },
    );

    it.each([
      ["Always allow", 3],
      ["Deny", 0],
    ] as const)("answers several picture calls held by a card: %s", async (label, runs) => {
      const executor = createFollowUpExecutor([
        lookAtPages(),
        textResponse(runs ? "The pages look right." : HONEST_PICTURE_ANSWER),
      ]);
      const card = openPictureCard(executor);
      await executor.toolRegistry.refreshUnreachableTools();
      const turn = sendFollowUp(executor, "How do the pages of report.pdf look?");
      await card.waiting();
      card.answer(label);
      await turn;
      expect(executor.toolRegistry.executeTool).toHaveBeenCalledTimes(runs);
      const errors = executor.daemon.logEvent.mock.calls.filter(
        ([, type]: Any[]) => type === "tool_error",
      );
      expect(errors).toHaveLength(0);
      expect(executor.finalizeSuccessfulFollowUp).toHaveBeenCalledOnce();
    });

    describe("the limits on web tools", () => {
      const searches = (...queries: string[]) =>
        multiToolUseResponse(queries.map((query) => ({ name: "web_search", input: { query } })));
      const runs = (executor: Any, tool: string) =>
        executor.toolRegistry.executeTool.mock.calls.filter(([name]: Any[]) => name === tool);
      const blocked = (executor: Any) =>
        executor.daemon.logEvent.mock.calls
          .filter(([, type, payload]: Any[]) => type === "tool_error" && payload?.blocked)
          .map(([, , payload]: Any[]) => payload);
      /** The results the model was sent for its calls of one tool. */
      const sentResults = (executor: Any) =>
        executor.conversationHistory
          .flatMap((message: Any) => (Array.isArray(message.content) ? message.content : []))
          .filter((block: Any) => block.type === "tool_result");
      function createSearchingExecutor(responses: LLMResponse[], perTask: number, perStep: number) {
        const executor = createFollowUpExecutor(responses, {
          web_search: () => ({ success: true, results: [] }),
          web_fetch: () => ({ success: true, content: "A page" }),
        });
        executor.webSearchMaxUsesPerTask = perTask;
        executor.webSearchMaxUsesPerStep = perStep;
        return executor;
      }

      it("runs and counts searches that are within them", async () => {
        const executor = createSearchingExecutor(
          [searches("alpha"), searches("beta"), textResponse("Both are out.")],
          4,
          3,
        );
        executor.webSearchToolCallCount = 1;
        await sendFollowUp(executor, "Look up alpha and beta.");
        expect(runs(executor, "web_search")).toHaveLength(2);
        // The total for the usage report still includes the earlier search.
        expect(executor.webSearchToolCallCount).toBe(3);
        expect(blocked(executor)).toEqual([]);
      });

      it("refuses a search once the message has used its task limit", async () => {
        const executor = createSearchingExecutor(
          [searches("alpha"), searches("beta"), textResponse("Alpha is out.")],
          1,
          3,
        );
        await sendFollowUp(executor, "Look up alpha and beta.");
        expect(runs(executor, "web_search")).toHaveLength(1);
        expect(executor.webSearchToolCallCount).toBe(1);
        expect(blocked(executor)).toEqual([
          expect.objectContaining({
            tool: "web_search",
            failureClass: "budget_exhausted",
            scope: "task",
          }),
        ]);
        const refusal = JSON.parse(sentResults(executor).at(-1).content);
        expect(refusal).toMatchObject({
          reason: "web_search_budget_exhausted",
          budget: { used: 1, limit: 1, remaining: 0 },
        });
      });

      it.each([
        ["step", 8, 1],
        ["task", 1, 8],
      ])("gives each message a fresh %s allowance", async (scope, perTask, perStep) => {
        const executor = createSearchingExecutor(
          [
            searches("a"),
            searches("b"),
            textResponse("First answer."),
            searches("c"),
            searches("d"),
            textResponse("Second answer."),
          ],
          perTask,
          perStep,
        );
        await sendFollowUp(executor, "Look up a and b.");
        expect(blocked(executor)).toEqual([expect.objectContaining({ scope })]);
        await sendFollowUp(executor, "Look up c and d.");
        expect(runs(executor, "web_search").map(([, input]: Any[]) => input.query)).toEqual([
          "a",
          "c",
        ]);
        expect(executor.webSearchToolCallCount).toBe(2);
      });

      it("holds when one reply asks for several searches at once", async () => {
        const executor = createSearchingExecutor(
          [searches("a", "b", "c"), textResponse("Only one was looked up.")],
          1,
          3,
        );
        await sendFollowUp(executor, "Look up a, b and c.");
        expect(runs(executor, "web_search")).toHaveLength(1);
        expect(blocked(executor)).toHaveLength(2);
      });

      it("compares the model's own maxUses with this message only", async () => {
        const search = (query: string) => toolUseResponse("web_search", { query, maxUses: 1 });
        const executor = createSearchingExecutor(
          [search("a"), search("b"), textResponse("Only a was looked up.")],
          25,
          8,
        );
        executor.webSearchToolCallCount = 5;
        await sendFollowUp(executor, "Look up a and b.");
        expect(runs(executor, "web_search")).toHaveLength(1);
        expect(blocked(executor)).toEqual([expect.objectContaining({ scope: "step" })]);
      });

      it.each([
        ["opens a page an earlier message named", "https://example.com/article", 1],
        ["refuses another page on that site", "https://example.com/other", 0],
      ])("in cached mode, %s", async (_rule, url, fetches) => {
        const executor = createSearchingExecutor(
          [toolUseResponse("web_fetch", { url }), textResponse("Here is the answer.")],
          8,
          3,
        );
        executor.webSearchMode = "cached";
        executor.daemon.getTaskEvents = vi.fn((_id: string, options?: { types?: string[] }) =>
          options?.types?.includes("user_message")
            ? [
                {
                  type: "user_message",
                  payload: { message: "Read https://example.com/article for me." },
                },
              ]
            : [],
        );
        await sendFollowUp(executor, "Check the second section again.");
        expect(runs(executor, "web_fetch")).toHaveLength(fetches);
        expect(blocked(executor)).toHaveLength(1 - fetches);
      });

      it.each([
        ["refuses a page nobody asked for", "What changed this week?", 0],
        ["opens a page the follow-up names", "Read https://example.com/article for me.", 1],
      ])("in cached mode, %s", async (_rule, message, fetches) => {
        const executor = createSearchingExecutor(
          [
            toolUseResponse("web_fetch", { url: "https://example.com/article" }),
            textResponse("Here is the answer."),
          ],
          8,
          3,
        );
        executor.webSearchMode = "cached";
        await sendFollowUp(executor, message);
        expect(runs(executor, "web_fetch")).toHaveLength(fetches);
        expect(blocked(executor)).toHaveLength(1 - fetches);
      });
    });

    describe("with finish hooks", () => {
      const failedHook = {
        hook: { event: "before_finish", command: "npm test", timeoutSeconds: 30 },
        exitCode: 1,
        timedOut: false,
        output: "expected 2, got 3",
      };
      function withFinishHooks(executor: Any, results: Any[][]) {
        let changed = false;
        const executeTool = executor.toolRegistry.executeTool;
        executor.toolRegistry.executeTool = vi.fn(async (name: string, input: Any) => {
          if (name === "write_file") changed = true;
          return executeTool(name, input);
        });
        executor.toolRegistry.hasFinishHooks = () => true;
        executor.toolRegistry.takeWorkspaceChanged = () => {
          const was = changed;
          changed = false;
          return was;
        };
        executor.toolRegistry.runFinishHooks = vi.fn(async () => results.shift() ?? []);
        executor.finishHookGate = new FinishHookGate();
        executor.failedFinishHookStepIds = [];
        return executor;
      }
      const write = (content: string) =>
        toolUseResponse("write_file", { path: "src/sum.ts", content });
      const writeHandler = { write_file: () => ({ success: true, path: "src/sum.ts" }) };

      it("holds a follow-up until they pass, and the new answer is the final one", async () => {
        const executor = withFinishHooks(
          createFollowUpExecutor(
            [
              write("export const sum = 3;"),
              textResponse("Changed sum.ts as asked; it now returns 3."),
              write("export const sum = 2;"),
              textResponse("Changed sum.ts as asked; it now returns 2 and the tests pass."),
            ],
            writeHandler,
          ),
          [[failedHook]],
        );
        await sendFollowUp(executor, "Change src/sum.ts so that sum is right");
        expect(executor.toolRegistry.runFinishHooks).toHaveBeenCalledTimes(2);
        expect(JSON.stringify(executor.conversationHistory)).toContain("expected 2, got 3");
        expect(executor.finalizeSuccessfulFollowUp).toHaveBeenCalledOnce();
        expect(executor.getLatestAssistantConversationText()).toContain("returns 2");
        expect(executor.finishHookGate.note()).toBe("");
      });

      it("doesn't run them for a follow-up that changed nothing", async () => {
        const executor = withFinishHooks(
          createFollowUpExecutor([textResponse("sum.ts adds two numbers and returns the total.")]),
          [[failedHook]],
        );
        await sendFollowUp(executor, "What does src/sum.ts do?");
        expect(executor.toolRegistry.runFinishHooks).not.toHaveBeenCalled();
        expect(executor.finalizeSuccessfulFollowUp).toHaveBeenCalledOnce();
      });

      it("works on the report in extra plan steps and stops after the last round", async () => {
        const executor = withFinishHooks(
          createFollowUpExecutor([], writeHandler),
          Array.from({ length: 9 }, () => [failedHook]),
        );
        executor.task.status = "executing";
        executor.finishHookGate.resumeTurn();
        const requests: Any[] = [];
        executor.callLLMWithRetry = vi.fn(async (request: Any) => request());
        executor.createMessageWithTimeout = vi.fn(async (request: Any) => {
          requests.push({ messages: JSON.stringify(request.messages), tools: request.tools });
          return requests.length % 2 === 1
            ? write(`export const sum = ${requests.length};`)
            : textResponse("Changed sum.ts; the test still expects another value.");
        });
        const steps: Any[] = [];
        const executeStep = executor.executeStep.bind(executor);
        executor.executeStep = async (step: Any) => {
          steps.push(step);
          await executeStep(step);
        };
        await expect(executor.passFinishHooks()).resolves.toBe(true);
        expect(executor.toolRegistry.runFinishHooks).toHaveBeenCalledTimes(
          MAX_FINISH_HOOK_ROUNDS + 1,
        );
        expect(steps.map((step) => step.status)).toEqual(["completed", "completed", "completed"]);
        expect(requests[0].messages).toContain("expected 2, got 3");
        expect(requests[0].tools.map((tool: Any) => tool.name)).toContain("write_file");
        expect(executor.failedFinishHookStepIds).toEqual([]);
        expect(executor.finishHookFix).toBeUndefined();
        expect(executor.finishHookGate.note()).toContain("`npm test` failed");
      });

      it("skips sub-agents and temporary chats", async () => {
        for (const task of [
          { parentTaskId: "parent" },
          { agentType: "sub" },
          { agentConfig: { temporary: true } },
        ]) {
          const executor = withFinishHooks(createFollowUpExecutor([]), [[failedHook]]);
          Object.assign(executor.task, task);
          executor.finishHookGate.resumeTurn();
          await expect(executor.passFinishHooks()).resolves.toBe(true);
          expect(executor.toolRegistry.runFinishHooks).not.toHaveBeenCalled();
        }
      });
    });

    it.each(["empty", "malformed", "refusal"] as const)(
      "stops on %s without executing a rejected payload or reusing the prior answer",
      async (stopReason) => {
        const executor = createFollowUpExecutor([]);
        executor.lastAssistantOutput = "# Prior work\n" + "Old answer ".repeat(80);
        executor.lastNonVerificationOutput = executor.lastAssistantOutput;
        executor.refreshProviderIfSettingsChanged = vi.fn();
        executor.isKnownContextInformationalFollowUp = () => false;
        executor.emitEvent = vi.fn();
        executor.daemon.beginFollowUpRun = () => ({
          ...executor.task,
          runId: "new-run",
          status: "executing",
        });
        executor.daemon.failTask = vi.fn(() => true);
        executor.callLLMWithRetry = (TaskExecutor.prototype as Any).callLLMWithRetry;
        executor.createMessageWithTimeout = vi.fn().mockResolvedValue({
          content:
            stopReason === "empty"
              ? []
              : toolUseResponse("write_file", { path: "export.pdf" }).content,
          stopReason,
          providerStopReason: stopReason === "refusal" ? "SAFETY" : stopReason,
        });
        await sendFollowUp(executor, "Which export formats are supported?");
        expect(executor.createMessageWithTimeout).toHaveBeenCalledOnce();
        expect(executor.task.providerStop).toBe(stopReason);
        expect(executor.toolRegistry.executeTool).not.toHaveBeenCalled();
        expect(executor.finalizeSuccessfulFollowUp).not.toHaveBeenCalled();
        expect(executor.daemon.failTask).toHaveBeenCalledWith(
          executor.task.id,
          expect.any(String),
          expect.objectContaining({ expectedRunId: "new-run" }),
        );
        expect(executor.daemon.updateTaskStatus).not.toHaveBeenCalledWith(
          executor.task.id,
          "completed",
        );
        expect(executor.emitEvent).toHaveBeenCalledWith("follow_up_failed", expect.anything());
      },
    );

    it("fails at once, without a model request, when the project's folder is gone", async () => {
      const executor = createFollowUpExecutor([]);
      const folder = "/nowhere/moved-project";
      executor.workspace = { ...executor.workspace, path: folder, isTemp: false };
      executor.refreshProviderIfSettingsChanged = vi.fn();
      executor.isKnownContextInformationalFollowUp = () => false;
      executor.emitEvent = vi.fn();
      executor.daemon.beginFollowUpRun = () => ({
        ...executor.task,
        runId: "new-run",
        status: "executing",
      });
      executor.daemon.failTask = vi.fn(() => true);
      executor.callLLMWithRetry = vi.fn();
      await sendFollowUp(executor, "Write a short note to notes.md");
      expect(executor.callLLMWithRetry).not.toHaveBeenCalled();
      expect(executor.emitEvent).toHaveBeenCalledWith(
        "follow_up_failed",
        expect.objectContaining({
          userMessage: expect.stringMatching(
            /^This session's folder isn't there any more: \/nowhere\/moved-project\./,
          ),
        }),
      );
    });

    it.each(["cancelled", "interrupted", "replaced", "cancelling"])(
      "ignores a late refusal after the run is %s",
      async (status) => {
        const executor = createFollowUpExecutor([]);
        executor.refreshProviderIfSettingsChanged = vi.fn();
        executor.isKnownContextInformationalFollowUp = () => false;
        executor.emitEvent = vi.fn();
        executor.daemon.beginFollowUpRun = () => ({
          ...executor.task,
          runId: "first",
          status: "executing",
        });
        executor.daemon.failTask = vi.fn(() => true);
        executor.daemon.updateTask = vi.fn();
        executor.callLLMWithRetry = (TaskExecutor.prototype as Any).callLLMWithRetry;
        executor.createMessageWithTimeout = vi.fn(async () => {
          executor.daemon.getTask = () => ({
            ...executor.task,
            status: status === "replaced" || status === "cancelling" ? "executing" : status,
            runId: status === "replaced" ? "second" : "first",
            outcomeReason: status === "cancelling" ? "cancelling" : undefined,
          });
          return { stopReason: "refusal", content: [], providerStopReason: "SAFETY" };
        });
        await sendFollowUp(executor, "Which export formats are supported?");
        expect(executor.createMessageWithTimeout).toHaveBeenCalledOnce();
        expect(executor.daemon.failTask).not.toHaveBeenCalled();
        expect(executor.daemon.updateTask).not.toHaveBeenCalledWith(
          executor.task.id,
          expect.objectContaining({ providerStop: "refusal" }),
        );
        expect(executor.finalizeSuccessfulFollowUp).not.toHaveBeenCalled();
        expect(executor.emitEvent).not.toHaveBeenCalledWith("follow_up_failed", expect.anything());
      },
    );

    it.each(unsupportedActionAnswers)("requires a fresh PDF on follow-up %#", async (answer) => {
      const executor = createFollowUpExecutor([textResponse(answer)]);
      executor.finalizeFollowUpCompletion = vi.fn();
      executor.fileOperationTracker.getCreatedFiles.mockReturnValue(["export.pdf"]);
      await sendFollowUp(executor, "Create a PDF report named export.pdf.");
      expect(executor.finalizeSuccessfulFollowUp).not.toHaveBeenCalled();
      expect(executor.finalizeFollowUpCompletion).toHaveBeenCalledWith(
        expect.stringMatching(/pdf/i),
        expect.objectContaining({
          terminalStatus: "partial_success",
          failureClass: "contract_error",
        }),
      );
    });

    it.each(["valid", "stale", "corrupt", "wrong path", "wrong case", "wrong digest"])(
      "checks a follow-up PDF write against the user's request (%s)",
      async (kind) => {
        const document = await PDFDocument.create();
        document.addPage();
        const bytes = await document.save();
        const filename =
          kind === "wrong path"
            ? "unrelated.pdf"
            : kind === "wrong case"
              ? "Export.pdf"
              : "export.pdf";
        const executor = createFollowUpExecutor(
          [
            toolUseResponse("write_file", { path: filename, content: "document" }),
            textResponse("The PDF is ready."),
          ],
          {
            write_file: () => {
              if (kind !== "stale") {
                fs.writeFileSync(
                  path.join(executor.workspace.path, filename),
                  kind === "corrupt" ? "not a PDF" : bytes,
                );
              }
              return {
                success: true,
                path: filename,
                ...(kind === "wrong digest" ? { sha256: "0".repeat(64) } : {}),
              };
            },
          },
        );
        if (kind === "stale") {
          const stale = path.join(executor.workspace.path, filename);
          fs.writeFileSync(stale, bytes);
          const old = new Date(Date.now() - 3_600_000);
          fs.utimesSync(stale, old, old);
        }
        executor.finalizeFollowUpCompletion = vi.fn();
        await sendFollowUp(executor, "Create a PDF report named export.pdf.");
        expect(executor.toolRegistry.executeTool).toHaveBeenCalledOnce();
        expect(executor.finalizeSuccessfulFollowUp).toHaveBeenCalledTimes(kind === "valid" ? 1 : 0);
        expect(executor.finalizeFollowUpCompletion).toHaveBeenCalledTimes(kind === "valid" ? 0 : 1);
      },
    );

    const workbookSortPrompt = "Sort the rows by Due date, earliest first.";

    async function prepareTrackerWorkbook(executor: Any) {
      const filename = "project_tracker.xlsx";
      const workbookPath = path.join(executor.workspace.path, filename);
      const workbook = new ExcelJS.Workbook();
      workbook.addWorksheet("Tracker").addRows([
        ["Task", "Owner", "Due date"],
        ["Write the launch checklist", "Maya", new Date("2026-03-06")],
        ["Book the venue", "Leo", new Date("2026-02-27")],
        ["Order event banners", "Ravi", new Date("2026-03-13")],
        ["Send the invitations", "Ana", new Date("2026-03-11")],
      ]);
      workbook.addWorksheet("Keep").getCell("A1").value = "Unrelated sheet";
      await workbook.xlsx.writeFile(workbookPath);
      executor.daemon.getTaskEvents = vi.fn(() => [
        { type: "file_created", payload: { path: filename } },
      ]);
      return workbookPath;
    }

    it("retries a text-only workbook sort and completes once the original file is saved", async () => {
      const prematureClaim = "Here are the rows sorted by Due date.";
      const executor = createFollowUpExecutor([
        textResponse(prematureClaim),
        toolCall("run_command", { command: "node sort-tracker.cjs" }, "sort-workbook"),
        textResponse("Saved the sorted workbook."),
      ]);
      const workbookPath = await prepareTrackerWorkbook(executor);
      const runTool = executor.toolRegistry.executeTool.getMockImplementation();
      executor.toolRegistry.executeTool.mockImplementation(async (name: string, input: Any) => {
        if (name !== "run_command") return runTool(name, input);
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.readFile(workbookPath);
        const tracker = workbook.getWorksheet("Tracker")!;
        const rows = [3, 2, 5, 4].map((row) => tracker.getRow(row).values);
        rows.forEach((values, index) => {
          tracker.getRow(index + 2).values = values;
        });
        await workbook.xlsx.writeFile(workbookPath);
        return { success: true, exitCode: 0, stdout: "Saved project_tracker.xlsx" };
      });

      await sendFollowUp(executor, workbookSortPrompt);

      const saved = new ExcelJS.Workbook();
      await saved.xlsx.readFile(workbookPath);
      expect(
        [2, 3, 4, 5].map((row) => saved.getWorksheet("Tracker")!.getCell(`B${row}`).value),
      ).toEqual(["Leo", "Maya", "Ana", "Ravi"]);
      expect(saved.getWorksheet("Keep")!.getCell("A1").value).toBe("Unrelated sheet");
      expect(userTexts(executor).join("\n")).toContain("using the available workspace tools");
      expect(userTexts(executor).join("\n")).toContain("has no verified change for this request");
      expect(JSON.stringify(executor.conversationHistory)).not.toContain(prematureClaim);
      expect(executor.finalizeSuccessfulFollowUp).toHaveBeenCalled();
    });

    it("reports an unverified workbook sort when the model keeps replying without saving", async () => {
      const claim = "The workbook has been sorted by Due date.";
      const executor = createFollowUpExecutor([textResponse(claim), textResponse(claim)]);
      executor.finalizeFollowUpCompletion = vi.fn();
      const workbookPath = await prepareTrackerWorkbook(executor);
      const originalBytes = fs.readFileSync(workbookPath);

      await sendFollowUp(executor, workbookSortPrompt);

      expect(fs.readFileSync(workbookPath)).toEqual(originalBytes);
      expect(JSON.stringify(executor.conversationHistory)).not.toContain(claim);
      expect(executor.finalizeFollowUpCompletion).toHaveBeenCalledWith(
        'I couldn\'t verify a saved sort in "project_tracker.xlsx".',
        expect.objectContaining({ terminalStatus: "partial_success" }),
      );
      expect(executor.finalizeSuccessfulFollowUp).not.toHaveBeenCalled();
    });

    it("does not count touching the file as a saved workbook sort", async () => {
      const executor = createFollowUpExecutor([
        toolCall("run_command", { command: "touch project_tracker.xlsx" }, "touch-workbook"),
        textResponse("The workbook has been sorted by Due date."),
        textResponse("The workbook has been sorted by Due date."),
      ]);
      executor.finalizeFollowUpCompletion = vi.fn();
      const workbookPath = await prepareTrackerWorkbook(executor);
      executor.toolRegistry.executeTool.mockImplementation(async () => {
        const changedTime = new Date(Date.now() + 10_000);
        fs.utimesSync(workbookPath, changedTime, changedTime);
        return { success: true, exitCode: 0 };
      });

      await sendFollowUp(executor, workbookSortPrompt);

      expect(executor.toolRegistry.executeTool).toHaveBeenCalledTimes(1);
      expect(executor.finalizeSuccessfulFollowUp).not.toHaveBeenCalled();
      expect(executor.finalizeFollowUpCompletion).toHaveBeenCalledWith(
        expect.stringContaining("couldn't verify a saved sort"),
        expect.objectContaining({ terminalStatus: "partial_success" }),
      );
    });

    it("allows users to ask for a workbook sort in chat without writing a file", async () => {
      const answer = "The first task by due date is Book the venue.";
      const executor = createFollowUpExecutor([textResponse(answer)]);
      await prepareTrackerWorkbook(executor);

      await sendFollowUp(executor, "Sort the rows by Due date in chat without saving.");

      expect(userTexts(executor).join("\n")).not.toContain("Save the requested row order");
      expect(JSON.stringify(executor.conversationHistory)).toContain(answer);
      expect(executor.toolRegistry.executeTool).not.toHaveBeenCalled();
      expect(executor.finalizeSuccessfulFollowUp).toHaveBeenCalled();
    });

    it("reloads authorized project guidance between actual follow-up dispatches", async () => {
      const executor = createFollowUpExecutor([
        textResponse("The login module checks the account."),
        textResponse("The second review found the same behavior."),
        textResponse("The restricted review is complete."),
      ]);
      executor.resolveMemoryInjectionForPrompt = async () => resolveMemoryInjection({});
      const rules = path.join(executor.workspace.path, "AGENTS.md");
      executor.canReadWorkspacePath = (candidate: string) => candidate === rules;
      fs.writeFileSync(rules, "# Project\nParser guide revision one.");
      await sendFollowUp(executor, "Inspect the login module");
      expect(executor.systemPrompt.split("Parser guide revision one.")).toHaveLength(2);
      fs.writeFileSync(rules, "# Project\nParser guide revision two.");
      await sendFollowUp(executor, "Explain the login module again");
      expect(executor.systemPrompt.split("Parser guide revision two.")).toHaveLength(2);
      expect(executor.systemPrompt).not.toContain("Parser guide revision one.");
      executor.canReadWorkspacePath = () => false;
      await sendFollowUp(executor, "Explain the login module for the restricted workspace");
      expect(executor.systemPrompt).not.toMatch(/Parser guide revision/);
    });

    it.each(["distinct", "identical", "failed"])(
      "counts %s fetch results during a research follow-up",
      async (mode) => {
        const responses = Array.from({ length: 12 }, (_, i) =>
          toolCall("web_fetch", { url: "https://source" + i + ".fixture.test/page" }, "fetch" + i),
        );
        responses.push(textResponse("Compared the sources and recorded their findings."));
        const executor = createFollowUpExecutor(responses, {
          web_fetch: ({ url }) =>
            mode === "failed"
              ? { success: false, error: "Source unavailable", url }
              : {
                  success: true,
                  url,
                  content: mode === "distinct" ? "Finding " + url : "Mirror page",
                },
        });
        executor.guardrailPhaseAEnabled = true;
        await sendFollowUp(executor, "Inspect the twelve sources and compare them.");
        const locked = executor.daemon.logEvent.mock.calls.some(
          (call: Any[]) => call[1] === "tool_use_lock_enabled",
        );
        expect(
          locked,
          JSON.stringify(
            executor.daemon.logEvent.mock.calls
              .map((c: Any[]) => [c[1], c[2]?.metric, c[2]?.reason, c[2]?.error, c[2]?.message])
              .slice(-25),
          ),
        ).toBe(mode !== "distinct");
        if (mode === "distinct") {
          expect(executor.toolRegistry.executeTool).toHaveBeenCalledTimes(12);
          expect(executor.finalizeSuccessfulFollowUp).toHaveBeenCalled();
        }
      },
    );

    it.each([true, false])(
      "lets an agent hand its result over after a tool lock only in a crew (%s)",
      async (inCrew) => {
        // Every call fails: tool use that gets nowhere still locks the tools, at the tenth turn.
        const responses = Array.from({ length: 9 }, (_, i) =>
          toolCall("web_fetch", { url: "https://source" + i + ".fixture.test/page" }, "fetch" + i),
        );
        responses.push(
          toolCall("web_fetch", { url: "https://late.fixture.test/page" }, "late"),
          toolCall("studio_send", { to: ["scenes"], body: "Shot s1 passes." }, "verdict"),
          textResponse("I sent the verdict."),
        );
        const executor = createFollowUpExecutor(responses, {
          web_fetch: () => ({ success: false, error: "Source unavailable" }),
          studio_send: () => "Sent to @scenes.",
        });
        executor.guardrailPhaseAEnabled = true;
        executor.toolRegistry.hasStudioSeat = () => inCrew;
        executor.getAvailableTools.mockReturnValue([
          ...executor.getAvailableTools(),
          {
            name: "studio_send",
            description: "",
            input_schema: { type: "object", properties: {} },
          },
        ]);
        await sendFollowUp(executor, "Check shot s1 and tell the others.");
        const ran = executor.toolRegistry.executeTool.mock.calls.map((call: Any[]) => call[0]);
        expect(executor.daemon.logEvent.mock.calls.map((call: Any[]) => call[1])).toContain(
          "tool_use_lock_enabled",
        );
        expect(ran.filter((name: string) => name === "studio_send")).toHaveLength(inCrew ? 1 : 0);
        expect(JSON.stringify(executor.toolRegistry.executeTool.mock.calls)).not.toContain("late");
        expect(userTexts(executor).join("\n").includes("Only studio_send and studio_submit")).toBe(
          inCrew,
        );
      },
    );

    it.each(["step", "follow-up"])(
      "records %s loop guidance after the exchange that triggered it",
      async (phase) => {
        const responses = Array.from({ length: 5 }, (_, i) =>
          toolCall("read_file", { path: "src/module.ts", offset: i }, `read-${i}`),
        );
        responses.push(textResponse("The module handles login."));
        const executor = createFollowUpExecutor(responses);
        executor.guardrailPhaseAEnabled = true;
        const config = executor.getLoopGuardrailForMode("analysis_only");
        executor.getLoopGuardrailForMode = () => ({
          ...config,
          stopReasonToolUseStreak: 2,
          followUpLockMinStreak: 3,
          followUpLockMinToolCalls: 2,
        });
        if (phase === "follow-up") {
          await sendFollowUp(executor, "Inspect the module and explain login");
        } else {
          await executor.executeStep({
            id: "inspect-module",
            description: "Inspect the module and explain login",
            status: "pending",
          });
        }

        const history = executor.conversationHistory as LLMMessage[];
        function expectGuidanceAfterResult(guidance: string, id: string) {
          const nudge = history.findIndex((message) =>
            JSON.stringify(message.content).includes(guidance),
          );
          const result = history.findIndex(
            (message) =>
              Array.isArray(message.content) &&
              message.content.some(
                (block) => block.type === "tool_result" && block.tool_use_id === id,
              ),
          );
          expect(result).toBeGreaterThan(0);
          expect(nudge).toBeGreaterThan(result);
        }
        // The first read makes progress. The second starts a fresh tool-use streak.
        expectGuidanceAfterResult("You have been in repeated tool-use turns", "read-2");
        if (phase === "follow-up") {
          expectGuidanceAfterResult("Tool calls are now disabled for this follow-up", "read-3");
          expect(executor.toolRegistry.executeTool).toHaveBeenCalledTimes(3);
        }
      },
    );

    it.each(["step", "follow-up"])(
      "can read another file and fetch another origin after %s failures",
      async (phase) => {
        const missing = "billing/429.txt";
        const goodFile = "src/auth/login.ts";
        const limitedUrl = "https://limited.example/first";
        const throttledUrl = "https://limited.example/second";
        const goodUrl = "https://available.example/second";
        const executor = createFollowUpExecutor(
          [
            toolCall("read_file", { path: missing }, "missing"),
            toolCall("read_file", { path: goodFile }, "present"),
            toolCall("web_fetch", { url: limitedUrl }, "throttled"),
            toolCall("web_fetch", { url: throttledUrl }, "cooldown"),
            toolCall("web_fetch", { url: goodUrl }, "available"),
            textResponse("Read the available file and source."),
          ],
          {
            read_file: ({ path }) => {
              if (path === missing)
                throw Object.assign(new Error("could not read billing/429.txt"), {
                  code: "ENOENT",
                });
              return { success: true, path, content: "local evidence" };
            },
            web_fetch: ({ url }) =>
              url === limitedUrl
                ? { success: false, error: "service throttled", status: 429, retryAfterMs: 60_000 }
                : { success: true, url, content: "remote evidence" },
          },
        );
        executor.toolFailureTracker = new ToolFailureTracker();
        const description = "Read the local files and inspect the external sources.";
        if (phase === "follow-up") await sendFollowUp(executor, description);
        else await executor.executeStep({ id: "read-sources", description, status: "pending" });
        expect(
          executor.toolRegistry.executeTool.mock.calls.map(
            ([, input]: [string, Any]) => input.path || input.url,
          ),
        ).toEqual([missing, goodFile, limitedUrl, goodUrl]);
        expect(executor.toolFailureTracker.getDisabledTools()).toEqual([]);
      },
    );

    it.each(["User denied command execution", "Approval request timed out"])(
      "does not replay the paused plan after a successful explicit retry: %s",
      async (approvalError) => {
        const executor = createFollowUpExecutor(
          [
            toolCall("run_command", { command: "node greeting.js" }, "retry"),
            textResponse("The command ran once and returned the greeting."),
          ],
          { run_command: () => ({ success: true, stdout: "synthetic greeting", exitCode: 0 }) },
        );
        executor.task.status = "paused";
        executor.waitingForUserInput = true;
        executor.lastAwaitingUserInputReasonCode = executor.getApprovalBlockMessage(
          "run_command",
          approvalError,
        );
        executor.plan = {
          description: "Run once",
          steps: [{ id: "original", description: "Run node greeting.js once", status: "pending" }],
        };
        executor.resumeAfterPause = vi.fn();

        await sendFollowUp(executor, "Run node greeting.js once again and show its output.");

        expect(executor.toolRegistry.executeTool).toHaveBeenCalledTimes(1);
        expect(executor.resumeAfterPause).not.toHaveBeenCalled();
        expect(executor.finalizeSuccessfulFollowUp).toHaveBeenCalled();
      },
    );

    describe("after a wrong skill name", () => {
      /** Answers as the Skill tool does, with the outcome fields the coordinator adds. */
      const skillTool =
        (closeMatches: string[]) =>
        ({ skill }: Any) => {
          const answer =
            skill === "cloud-gpu"
              ? { success: true, skill, message: "Skill 'cloud-gpu' loaded." }
              : {
                  success: false,
                  error: `Skill '${skill}' not found`,
                  ...(closeMatches.length > 0
                    ? { did_you_mean: closeMatches, retryable: true }
                    : {}),
                  available_skills: ["summarize"],
                };
          return projectToolResult(
            answer,
            normalizeToolOutcome(answer, undefined, { toolName: "Skill", effect: "unknown" }),
          );
        };
      const createSkillExecutor = (responses: LLMResponse[], closeMatches = ["cloud-gpu"]) => {
        const executor = createFollowUpExecutor(responses, { Skill: skillTool(closeMatches) });
        const tools = [
          { name: "Skill", description: "", input_schema: { type: "object", properties: {} } },
          { name: "read_file", description: "", input_schema: { type: "object", properties: {} } },
        ];
        executor.getAvailableTools = vi.fn(() => tools);
        executor.toolRegistry.getTools = () => tools;
        executor.toolFailureTracker = new ToolFailureTracker();
        executor.toolCallDeduplicator = new ToolCallDeduplicator();
        return executor;
      };
      const calledSkills = (executor: Any) =>
        executor.toolRegistry.executeTool.mock.calls
          .filter(([name]: [string]) => name === "Skill")
          .map(([, input]: [string, Any]) => input.skill);
      const skillStep = (fields: Any = {}): Any => ({
        id: "load-skill",
        description: "Load the skill for GPU machines and summarize what it covers.",
        status: "pending",
        ...fields,
      });
      const answer = "The skill covers renting a GPU machine, running a job on it and stopping it.";

      it.each(["step", "follow-up"])("lets a %s retry with the suggested name", async (phase) => {
        const executor = createSkillExecutor([
          toolCall("Skill", { skill: "gpu-machines" }, "wrong"),
          toolCall("Skill", { skill: "cloud-gpu" }, "right"),
          textResponse(answer),
        ]);
        const step = skillStep();

        if (phase === "follow-up") await sendFollowUp(executor, step.description);
        else await executor.executeStep(step);

        expect(calledSkills(executor)).toEqual(["gpu-machines", "cloud-gpu"]);
        expect(executor.callLLMWithRetry).toHaveBeenCalledTimes(3);
        expect(executor.getLatestAssistantConversationText()).toContain("renting a GPU machine");
        if (phase === "follow-up") {
          expect(executor.finalizeSuccessfulFollowUp).toHaveBeenCalledOnce();
        } else {
          expect(step.status, String(step.error || "")).toBe("completed");
          expect(step.error).toBeUndefined();
        }
      });

      it("counts the second call for a step that requires Skill", async () => {
        const executor = createSkillExecutor([
          toolCall("Skill", { skill: "gpu-machines" }, "wrong"),
          toolCall("Skill", { skill: "cloud-gpu" }, "right"),
          textResponse(answer),
        ]);
        const step = skillStep({ kind: "primary", outputs: [], requiredTools: ["Skill"] });
        expect(Array.from(executor.resolveStepExecutionContract(step).requiredTools)).toEqual([
          "Skill",
        ]);

        await executor.executeStep(step);

        expect(step.status, String(step.error || "")).toBe("completed");
        expect(step.error).toBeUndefined();
        expect(executor.daemon.logEvent).toHaveBeenCalledWith(
          "task-1",
          "log",
          expect.objectContaining({ metric: "required_tool_satisfied", tool: "Skill" }),
        );
      });

      it.each([
        ["wrong name first", ["gpu-machines", "cloud-gpu"]],
        ["right name first", ["cloud-gpu", "gpu-machines"]],
      ])("completes when both names come in one turn, %s", async (_label, names) => {
        const executor = createSkillExecutor([
          multiToolUseResponse(names.map((skill) => ({ name: "Skill", input: { skill } }))),
          textResponse(answer),
        ]);
        const step = skillStep();

        await executor.executeStep(step);

        expect(calledSkills(executor).sort()).toEqual(["cloud-gpu", "gpu-machines"]);
        expect(step.status, String(step.error || "")).toBe("completed");
        expect(step.error).toBeUndefined();
      });

      it.each(["step", "follow-up"])(
        "stops a %s that keeps guessing different names",
        async (phase) => {
          const executor = createSkillExecutor(
            Array.from({ length: 30 }, (_, index) =>
              toolCall("Skill", { skill: `gpu-guess-${index}` }, `guess-${index}`),
            ),
          );
          const step = skillStep();

          if (phase === "follow-up") await sendFollowUp(executor, step.description);
          else await executor.executeStep(step);

          // The tracker switches a tool off after eight calls with wrong input.
          expect(calledSkills(executor)).toHaveLength(8);
          expect(executor.toolFailureTracker.isDisabled("Skill")).toBe(true);
          if (phase === "step") {
            expect(step.status).toBe("failed");
            expect(step.error).toContain("not found");
          }
        },
      );

      it("still ends the step at once when no skill is close to the name", async () => {
        const executor = createSkillExecutor(
          [
            toolCall("Skill", { skill: "gpu-machines" }, "wrong"),
            toolCall("Skill", { skill: "cloud-gpu" }, "unused"),
            textResponse(answer),
          ],
          [],
        );
        const step = skillStep();

        await executor.executeStep(step);

        expect(calledSkills(executor)).toEqual(["gpu-machines"]);
        expect(step.status).toBe("failed");
        expect(step.error).toContain("Skill 'gpu-machines' not found");
      });
    });

    function createParkedExecutor(answer: string) {
      const executor = createFollowUpExecutor([textResponse(answer)]);
      executor.task.status = "paused";
      executor.plan = {
        description: "Render",
        steps: [{ id: "render", description: "Render the film", status: "completed" }],
      };
      executor.lastNonVerificationOutput =
        "Both halves of the film are rendering. I continue when the first one ends.";
      executor.lastAssistantText = executor.lastNonVerificationOutput;
      executor.lastAssistantOutput = executor.lastNonVerificationOutput;
      executor.resumeAfterPause = vi.fn();
      return executor;
    }

    it("ends a resumed task with its new answer, not with what it said before it waited", async () => {
      const answer = "The film is ready: video/dew-drop.mp4, a drop landing on a leaf.";
      const executor = createParkedExecutor(answer);

      await sendFollowUp(executor, "The gpu_job event you were waiting for arrived.");

      expect(executor.resumeAfterPause).toHaveBeenCalledOnce();
      expect(executor.buildResultSummary()).toBe(answer);
    });

    it("keeps the plan's own last answer while it still has steps to run", async () => {
      const executor = createParkedExecutor(
        "The first half is done, so I go on with the next step.",
      );
      executor.plan.steps.push({ id: "copy", description: "Copy the film", status: "pending" });

      await sendFollowUp(executor, "The gpu_job event you were waiting for arrived.");

      expect(executor.resumeAfterPause).toHaveBeenCalledOnce();
      expect(executor.buildResultSummary()).toContain("Both halves of the film are rendering");
    });

    it("pauses again when the resumed task begins to wait for another event", async () => {
      const executor = createParkedExecutor("The first half is done. I wait for the second one.");
      executor.daemon.parkForEventWait = vi.fn(() => true);

      await sendFollowUp(executor, "The gpu_job event you were waiting for arrived.");

      expect(executor.resumeAfterPause).not.toHaveBeenCalled();
      expect(executor.finalizeSuccessfulFollowUp).not.toHaveBeenCalled();
      expect(executor.waitingForUserInput).toBe(true);
    });

    describe("the answer a follow-up is stored with", () => {
      const EARLIER = "Three tickets are open. The oldest is the badge printer.";

      /** A session whose first turn answered EARLIER. Its follow-ups end as in the app. */
      function createAnsweredExecutor(
        responses: LLMResponse[],
        handlers: Record<string, (input: Any) => Any> = {},
      ) {
        const executor = createFollowUpExecutor(responses, handlers);
        delete executor.finalizeSuccessfulFollowUp;
        executor.conversationHistory = [
          { role: "user", content: [{ type: "text", text: "Which tickets are open?" }] },
          { role: "assistant", content: [{ type: "text", text: EARLIER }] },
        ];
        executor.lastAssistantText = EARLIER;
        executor.lastAssistantOutput = EARLIER;
        executor.lastNonVerificationOutput = EARLIER;
        executor.task.runId = "run-1";
        let runs = 1;
        executor.daemon.beginFollowUpRun = vi.fn(() => ({
          ...executor.task,
          status: "executing",
          resultSummary: undefined,
          runId: `run-${++runs}`,
        }));
        executor.daemon.completeTask = vi.fn(async (_id: string, resultSummary?: string) => ({
          ...executor.task,
          status: "completed",
          resultSummary,
        }));
        return executor;
      }
      const storedAnswers = (executor: Any) =>
        executor.daemon.completeTask.mock.calls.map(([, summary]: Any[]) => summary);

      it.each(["Close T-2 first.", "Paris.", "42", "Done.", "OK"])(
        "is its own, however short: %s",
        async (answer) => {
          const executor = createAnsweredExecutor([textResponse(answer)]);
          await sendFollowUp(executor, "Which one first? Answer briefly.");
          expect(storedAnswers(executor)).toEqual([answer]);
        },
      );

      it("changes with every follow-up", async () => {
        const executor = createAnsweredExecutor([
          textResponse("Berlin is the capital of Germany."),
          textResponse("Paris."),
          textResponse("Rome."),
        ]);
        for (const country of ["Germany", "France", "Italy"])
          await sendFollowUp(executor, `And the capital of ${country}?`);
        expect(storedAnswers(executor)).toEqual([
          "Berlin is the capital of Germany.",
          "Paris.",
          "Rome.",
        ]);
      });

      it.each([
        ["a stray OK does not replace it", "login() reads user.name without a null check.", "OK"],
        ["a closing Done does not replace it", "It reads user.name.", "Done."],
        ["words about the next action are not it", "Let me check the file first.", "Yes."],
      ])("in one turn, %s", async (_rule, first, last) => {
        const executor = createAnsweredExecutor([
          multiToolUseResponse([{ name: "read_file", input: { path: "src/auth/login.ts" } }]),
          textResponse(last),
        ]);
        const withTool = executor.callLLMWithRetry;
        let calls = 0;
        executor.callLLMWithRetry = vi.fn(async (...args: Any[]) => {
          const response = await withTool(...args);
          return calls++ === 0
            ? { ...response, content: [{ type: "text", text: first }, ...response.content] }
            : response;
        });
        await sendFollowUp(executor, "Is there a null check problem in login?");
        expect(storedAnswers(executor)).toEqual([last === "Yes." ? last : first]);
      });

      it("is not one from before a finish check had the work changed", async () => {
        const executor = createAnsweredExecutor([
          textResponse("sum.ts now returns 3 for every input."),
          textResponse("Done."),
        ]);
        executor.checkFinishHooks = vi
          .fn()
          .mockResolvedValueOnce("`npm test` failed: expected 2, received 3.")
          .mockResolvedValue(undefined);
        await sendFollowUp(executor, "Fix the sum in sum.ts.");
        expect(executor.checkFinishHooks).toHaveBeenCalledTimes(2);
        expect(storedAnswers(executor)).toEqual(["Done."]);
      });

      it("is never the earlier one when the turn itself says nothing", async () => {
        const executor = createAnsweredExecutor([]);
        executor.turnReplies = [];
        await executor.finalizeFollowUpCompletion("Follow-up completed (status safety net)");
        expect(storedAnswers(executor)).toEqual([undefined]);
      });

      it("does not bring back an earlier turn's picture", async () => {
        const executor = createAnsweredExecutor([textResponse("Paris.")]);
        executor.simpleImageGenerationCompleted = true;
        executor.createdImageAnswer = "Here is the poster: ![poster](poster.png)";
        await sendFollowUp(executor, "And the capital of France?");
        expect(executor.buildResultSummary()).toBeUndefined();
      });

      it("forgets the earlier run's answer when a new run starts", () => {
        const executor = createAnsweredExecutor([]);
        executor.acceptFollowUpRun({ ...executor.task, runId: "run-2" });
        expect(executor.buildResultSummary()).toBeUndefined();
        expect(executor.getContentFallback()).toBeUndefined();
        expect(executor.getBestFinalResponseCandidate()).toBe("");
      });
    });

    it.each(["User denied command execution", "Approval request timed out"])(
      "does not complete a follow-up whose shell approval failed: %s",
      async (approvalError) => {
        const executor = createFollowUpExecutor(
          [
            toolCall("run_command", { command: "python3 repair_workbook.py" }, "c1"),
            textResponse("The repair command was not run."),
          ],
          {
            run_command: () => {
              throw new Error(approvalError);
            },
          },
        );
        executor.finalizeFollowUpCompletion = vi.fn();

        await sendFollowUp(executor, "Please fix the workbook so its formula totals are visible.");

        expect(executor.finalizeSuccessfulFollowUp).not.toHaveBeenCalled();
        expect(executor.finalizeFollowUpCompletion).toHaveBeenCalledWith(
          expect.stringContaining("Follow-up blocked"),
          expect.objectContaining({
            clearTerminalFailure: false,
            terminalStatus: "needs_user_action",
            failureClass: "user_blocker",
          }),
        );
      },
    );

    it("nudges a follow-up that only states its next action, then runs the tool", async () => {
      const executor = createFollowUpExecutor([
        textResponse("Let me check src/auth/login.ts first."),
        toolCall("read_file", { path: "src/auth/login.ts" }, "r1"),
        textResponse("login() reads user.name without a null check."),
      ]);

      await sendFollowUp(executor, "Is there a null check problem in login?");

      expect(executor.toolRegistry.executeTool).toHaveBeenCalledWith("read_file", {
        path: "src/auth/login.ts",
      });
      expect(
        userTexts(executor).filter((text) =>
          text.includes("You described a next action but didn't call a tool"),
        ),
      ).toHaveLength(1);
    });

    it("warns two turns before the follow-up's turn limit", async () => {
      const responses: LLMResponse[] = Array.from({ length: 31 }, (_, index) =>
        toolCall("read_file", { path: `src/module${index}.ts` }, `r${index}`),
      );
      responses.push(textResponse("The modules split request handling from domain logic."));
      const executor = createFollowUpExecutor(responses);

      await sendFollowUp(executor, "Walk through every module and explain how they connect");

      const warnings = userTexts(executor).filter((text) =>
        text.includes("turns left in this follow-up"),
      );
      expect(warnings).toEqual([
        "[TURN_LIMIT] You have 2 turns left in this follow-up. Finish the current change, then summarize what is done and what remains.",
      ]);
    });

    it("does not lock follow-up tool calls while the turns keep reading new files", async () => {
      const responses: LLMResponse[] = Array.from({ length: 14 }, (_, index) =>
        toolCall("read_file", { path: `src/module${index}.ts` }, `r${index}`),
      );
      responses.push(textResponse("The modules split request handling from domain logic."));
      const executor = createFollowUpExecutor(responses);
      executor.guardrailPhaseAEnabled = true;

      await sendFollowUp(executor, "Walk through every module and explain how they connect");

      expect(executor.toolRegistry.executeTool).toHaveBeenCalledTimes(14);
      const locks = executor.daemon.logEvent.mock.calls.filter(
        (call: Any[]) => call[1] === "tool_use_lock_enabled",
      );
      expect(locks).toEqual([]);
    });

    it("still locks follow-up tool calls when the same file is read over and over", async () => {
      const responses: LLMResponse[] = Array.from({ length: 14 }, (_, index) =>
        toolCall("read_file", { path: "src/module0.ts", offset: index }, `r${index}`),
      );
      responses.push(textResponse("The module exports the request handlers."));
      const executor = createFollowUpExecutor(responses);
      executor.guardrailPhaseAEnabled = true;

      await sendFollowUp(executor, "Walk through every module and explain how they connect");

      const locks = executor.daemon.logEvent.mock.calls.filter(
        (call: Any[]) => call[1] === "tool_use_lock_enabled",
      );
      expect(locks).toHaveLength(1);
    });

    it("gives each follow-up message its own token budget", async () => {
      const executor = createFollowUpExecutor([
        textResponse("The login handler reads user.name without a null check."),
      ]);
      // Run the real budget checks against the default guardrails.
      executor.checkBudgets = (TaskExecutor.prototype as Any).checkBudgets;
      executor.lifetimeTurnCount = 0;
      executor.maxLifetimeTurns = 3000;
      executor.maxGlobalTurns = null;
      executor.iterationCount = 0;
      executor.unpricedModelIds = new Set();
      // Earlier turns of this thread already used 3,000,000 tokens, more than
      // one turn's budget. Before the cap was per turn, this message failed
      // with "Token budget exceeded" before reaching the model.
      executor.usageOffsetInputTokens = 2_800_000;
      executor.usageOffsetOutputTokens = 200_000;

      await sendFollowUp(executor, "Is there a null check problem in login?");

      expect(executor.callLLMWithRetry).toHaveBeenCalledTimes(1);
      expect(executor.tokenBudgetTurnStartTokens).toBe(3_000_000);
    });
  });

  it("finalizes a resumed run whose plan ends with failed steps instead of leaving it executing", async () => {
    const executor = createExecutorWithStubs([], {}) as Any;
    executor.toolRegistry.cleanup = vi.fn().mockResolvedValue(undefined);
    executor.plan = {
      description: "Plan",
      steps: [{ id: "1", description: "Verify", status: "failed" }],
    };
    executor.executePlan = vi
      .fn()
      .mockRejectedValue(
        new Error("Task failed: 3 step(s) failed - Verify: the Word page count is unconfirmed"),
      );
    executor.lastAssistantText = "Both files are saved; the Word page count is unconfirmed.";
    const partial = vi.spyOn(executor, "maybeFinalizeAsPartialSuccess").mockReturnValue(true);

    await expect(executor.resumeAfterPause()).resolves.toBeUndefined();

    expect(partial).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining("3 step(s) failed") }),
    );
  });

  it("fails a resumed run whose project folder is gone instead of leaving it executing", async () => {
    const executor = createExecutorWithStubs([], {}) as Any;
    executor.toolRegistry.cleanup = vi.fn().mockResolvedValue(undefined);
    executor.workspace = {
      ...executor.workspace,
      path: "/nowhere/moved-project",
      isTemp: false,
    };
    executor.plan = {
      description: "Plan",
      steps: [{ id: "1", description: "Build", status: "pending" }],
    };
    executor.waitingForUserInput = true;
    executor.executePlan = vi.fn();
    executor.lastAssistantText = "The first file is saved. Which name should the second one have?";

    await expect(executor.resume()).resolves.toBeUndefined();

    expect(executor.executePlan).not.toHaveBeenCalled();
    expect(executor.daemon.failTask).toHaveBeenCalledWith(
      executor.task.id,
      expect.stringMatching(/^This session's folder isn't there any more: /),
      expect.anything(),
    );
  });

  it("marks a resumed run failed when the error is not a partial result", async () => {
    const executor = createExecutorWithStubs([], {}) as Any;
    executor.toolRegistry.cleanup = vi.fn().mockResolvedValue(undefined);
    executor.plan = {
      description: "Plan",
      steps: [{ id: "1", description: "Build", status: "failed" }],
    };
    executor.executePlan = vi.fn().mockRejectedValue(new Error("provider exploded"));
    vi.spyOn(executor, "maybeFinalizeAsPartialSuccess").mockReturnValue(false);
    vi.spyOn(executor, "maybeFinalizeAsNeedsUserAction").mockReturnValue(false);

    await expect(executor.resumeAfterPause()).resolves.toBeUndefined();

    expect(executor.daemon.failTask).toHaveBeenCalledWith(
      executor.task.id,
      "provider exploded",
      expect.objectContaining({ expectedRunId: executor.task.runId ?? executor.task.id }),
    );
    expect(executor.daemon.updateTask).not.toHaveBeenCalledWith(
      executor.task.id,
      expect.objectContaining({ status: "failed" }),
    );
  });

  describe("verification repair pass", () => {
    const pdfFinding =
      "FAIL_BLOCKING — The PDF has 3 pages, not 2; the open decisions section overflows onto page 3.";

    let workspacePath = "";

    beforeEach(() => {
      workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-verify-repair-"));
      for (const name of ["Northstar-brief.docx", "Northstar-brief.pdf"]) {
        fs.writeFileSync(path.join(workspacePath, name), "PK");
      }
    });

    afterEach(() => {
      fs.rmSync(workspacePath, { recursive: true, force: true });
    });

    function createBriefPlanExecutor(responses: LLMResponse[]) {
      const executor = createExecutorWithStubs(responses, {}) as Any;
      executor.workspace.path = workspacePath;
      executor.fileOperationTracker.getCreatedFiles = vi.fn(() => [
        path.join(workspacePath, "Northstar-brief.docx"),
        path.join(workspacePath, "Northstar-brief.pdf"),
      ]);
      executor.task.prompt =
        "Prepare a two-page client brief and save Northstar-brief.docx and Northstar-brief.pdf.";
      executor.plan = {
        description: "Plan",
        steps: [
          {
            id: "1",
            description: "Draft the brief content.",
            kind: "primary",
            status: "completed",
          },
          {
            id: "2",
            description:
              "Verify both files exist and the PDF has exactly two pages with every required section.",
            kind: "verification",
            status: "pending",
          },
        ],
      };
      return executor;
    }

    async function runPendingSteps(executor: Any): Promise<Map<string, string>> {
      // Mirrors executePlan's loop: run steps in order, including steps the
      // failure path appends while the loop is running.
      const stepContexts = new Map<string, string>();
      for (let index = 0; index < executor.plan.steps.length; index += 1) {
        const step = executor.plan.steps[index];
        if (step.status !== "pending") continue;
        await executor.executeStep(step);
        stepContexts.set(
          step.id,
          JSON.stringify(
            (executor.conversationHistory as Any[]).find((entry) => entry.role === "user")?.content,
          ),
        );
      }
      return stepContexts;
    }

    it("runs exactly one repair and one re-check after a blocking final verification", async () => {
      const executor = createBriefPlanExecutor([
        textResponse(pdfFinding),
        textResponse(
          "Tightened the open decisions section and regenerated Northstar-brief.pdf; it now has two pages. " +
            "The brief is saved as Northstar-brief.docx and Northstar-brief.pdf.",
        ),
        textResponse("OK"),
      ]);

      const stepContexts = await runPendingSteps(executor);

      const steps = executor.plan.steps;
      expect(steps.map((step: Any) => step.description)).toEqual([
        "Draft the brief content.",
        "Verify both files exist and the PDF has exactly two pages with every required section.",
        "Repair the delivered work so it resolves the blocking issues found by the final check.",
        "Verify the repaired deliverable against the task requirements and the issues the final check reported.",
      ]);
      expect(steps[1].status).toBe("failed");
      expect(steps[2]).toMatchObject({ kind: "recovery", status: "completed" });
      expect(steps[3]).toMatchObject({ kind: "verification", status: "completed" });
      expect(executor.callLLMWithRetry).toHaveBeenCalledTimes(3);
      expect(executor.verificationRepairPassesUsed).toBe(1);

      // The repair step got the findings and the write tools; the re-check got the findings.
      expect(stepContexts.get(steps[2].id)).toContain("VERIFICATION REPAIR PASS");
      expect(stepContexts.get(steps[2].id)).toContain("The PDF has 3 pages, not 2");
      expect(stepContexts.get(steps[3].id)).toContain("ISSUES REPORTED BY THE PREVIOUS CHECK");
      executor.currentStepId = steps[2].id;
      const repairTools = executor
        .applyStepScopedToolPolicy(executor.getAvailableTools())
        .map((tool: Any) => tool.name);
      expect(repairTools).toEqual(expect.arrayContaining(["write_file", "generate_document"]));
      executor.currentStepId = null;

      // The repaired answer, not the pre-repair claim, becomes the final summary candidate.
      expect(executor.buildResultSummary()).toContain("it now has two pages");

      // The original failure is recovered by the completed repair, so the plan completes.
      expect(executor.getResolvedRecoveredFailureStepIds()).toContain("2");
      executor.executeStep = vi.fn();
      await expect(executor.executePlan()).resolves.toBeUndefined();
    });

    it("repairs before the generated handoff summary that follows the final verification", async () => {
      const executor = createBriefPlanExecutor([
        textResponse(pdfFinding),
        textResponse(
          "Tightened the content and regenerated Northstar-brief.pdf; it now has two pages.",
        ),
        textResponse("OK"),
        textResponse(
          "The brief is saved as Northstar-brief.docx and Northstar-brief.pdf, two pages each.",
        ),
      ]);
      executor.plan.steps.push({
        id: "3",
        description: GENERATED_HANDOFF_STEP_DESCRIPTION,
        kind: "primary",
        status: "pending",
      });

      await runPendingSteps(executor);

      expect(executor.plan.steps.map((step: Any) => step.description)).toEqual([
        "Draft the brief content.",
        "Verify both files exist and the PDF has exactly two pages with every required section.",
        "Repair the delivered work so it resolves the blocking issues found by the final check.",
        "Verify the repaired deliverable against the task requirements and the issues the final check reported.",
        GENERATED_HANDOFF_STEP_DESCRIPTION,
      ]);
      expect(executor.verificationRepairPassesUsed).toBe(1);
      expect(executor.plan.steps[4].status).toBe("completed");
    });

    it("finishes as partial success with the unmet requirement first when the re-check fails", async () => {
      const executor = createBriefPlanExecutor([
        textResponse(pdfFinding),
        textResponse("Shortened the risks section and regenerated Northstar-brief.pdf."),
        textResponse("FAIL_BLOCKING — The PDF still has 3 pages."),
        textResponse("STOP"),
      ]);

      await runPendingSteps(executor);

      // The model saw no point in a second repair: the plan ends with the failed re-check,
      // and the repair it refuted is not shown as done.
      expect(executor.plan.steps).toHaveLength(4);
      expect(executor.plan.steps[2]).toMatchObject({
        status: "failed",
        error: "The re-check still found: The PDF still has 3 pages.",
      });
      expect(executor.plan.steps[3].status).toBe("failed");
      expect(executor.verificationRepairPassesUsed).toBe(1);
      expect(executor.daemon.logEvent).toHaveBeenCalledWith(
        "task-1",
        "log",
        expect.objectContaining({
          metric: "verification_repair_skipped",
          reason: "no_progress",
        }),
      );

      executor.executeStep = vi.fn();
      executor.buildResultSummary = vi.fn(
        () =>
          "Created Northstar-brief.docx and Northstar-brief.pdf with the overview, schedule, budget, risks, and open decisions for the onboarding pilot.",
      );
      const error = await executor.executePlan().catch((caught: unknown) => caught);
      expect(String((error as Error)?.message)).toMatch(/^Task failed: 1 step\(s\) failed/);
      expect(executor.shouldFinalizeAsPartialSuccess(error)).toBe(true);

      const waived = executor.getWaivableFailedStepIdsAtCompletion();
      const notes = executor.buildCompletionNotes({
        terminalStatus: "partial_success",
        reason: "Execution completed with partial results.",
        cause: String((error as Error)?.message),
        waivedStepIds: waived,
      });
      expect(notes).not.toContain("Cause:");
      expect(waived).toEqual([]);
      expect(notes).not.toContain("(waived)");
      expect(notes).toBe("The PDF still has 3 pages.");
      const summary = executor.appendCompletionFooters(
        "Created both files with pagination.",
        notes,
      );
      expect(summary).toMatch(/^The PDF still has 3 pages\.\n\nCreated both files/);
    });

    it("repairs again while the re-check still fails, and finishes clean once it passes", async () => {
      const executor = createBriefPlanExecutor([
        textResponse(pdfFinding),
        textResponse("Shortened the risks section; the page margins are what pushes text over."),
        textResponse("FAIL_BLOCKING — The PDF still has 3 pages."),
        textResponse("CONTINUE"),
        textResponse("Narrowed the margins and regenerated both files; the PDF now has two pages."),
        textResponse("OK"),
      ]);

      const stepContexts = await runPendingSteps(executor);

      const steps = executor.plan.steps;
      expect(steps.map((step: Any) => [step.kind, step.status])).toEqual([
        ["primary", "completed"],
        ["verification", "failed"],
        ["recovery", "failed"],
        ["verification", "failed"],
        ["recovery", "completed"],
        ["verification", "completed"],
      ]);
      expect(executor.daemon.logEvent).toHaveBeenCalledWith(
        "task-1",
        "step_failed",
        expect.objectContaining({ step: expect.objectContaining({ id: steps[2].id }) }),
      );

      // The second repair starts from the latest findings and what the first one learned.
      const secondRepair = stepContexts.get(steps[4].id);
      expect(secondRepair).toContain(
        "reported these blocking issues:\\nThe PDF still has 3 pages.",
      );
      expect(secondRepair).toContain("the page margins are what pushes text over");

      // Every failure is made up for, so the task completes.
      expect(executor.getResolvedRecoveredFailureStepIds().sort()).toEqual(
        [steps[1].id, steps[2].id, steps[3].id].sort(),
      );
      expect(executor.getUnmetVerificationRequirements()).toEqual([]);
      executor.executeStep = vi.fn();
      await expect(executor.executePlan()).resolves.toBeUndefined();
    });

    it("stops repairing at the plan revision limit and reports only the last check", async () => {
      const executor = createBriefPlanExecutor([]);
      let checks = 0;
      executor.callLLMWithRetry = vi.fn(async (_call: unknown, operation: string) => {
        if (operation === "Review the repair progress") return textResponse("CONTINUE");
        const step = executor.plan.steps.find((item: Any) => item.id === executor.currentStepId);
        if (step.kind === "recovery") return textResponse("Changed the layout again.");
        checks += 1;
        return textResponse(`FAIL_BLOCKING — Check ${checks} found the PDF has 3 pages.`);
      });

      await runPendingSteps(executor);

      expect(executor.verificationRepairPassesUsed).toBe(executor.maxPlanRevisions);
      expect(executor.plan.steps).toHaveLength(2 + 2 * executor.maxPlanRevisions);
      expect(
        executor.getUnmetVerificationRequirements().map((unmet: Any) => unmet.finding),
      ).toEqual([`Check ${checks} found the PDF has 3 pages.`]);
    });

    it("recovers the findings from the failed verification step after a resume", () => {
      const executor = createBriefPlanExecutor([]);
      executor.plan.steps[1].status = "failed";
      executor.plan.steps[1].error = `Verification failed: ${pdfFinding}`;
      const repairStep = {
        id: "revised-1",
        description:
          "Repair the delivered work so it resolves the blocking issues found by the final check.",
        kind: "recovery",
        status: "pending",
      };
      executor.plan.steps.push(repairStep);

      expect(executor.getVerificationRepairFindingsForStep(repairStep)).toBe(
        "The PDF has 3 pages, not 2; the open decisions section overflows onto page 3.",
      );
      expect(executor.getVerificationRepairFindingsForStep(executor.plan.steps[0])).toBeUndefined();
    });

    it("does not repair after a WARN_NON_BLOCKING verdict", async () => {
      const executor = createBriefPlanExecutor([
        toolUseResponse("get_file_info", { path: "Northstar-brief.pdf" }),
        toolUseResponse("get_file_info", { path: "Northstar-brief.docx" }),
        textResponse("WARN_NON_BLOCKING — The PDF title page could use a larger heading."),
      ]);

      await runPendingSteps(executor);

      expect(executor.plan.steps).toHaveLength(2);
      expect(executor.plan.steps[1].status, String(executor.plan.steps[1].error || "")).toBe(
        "completed",
      );
      expect(executor.verificationRepairPassesUsed ?? 0).toBe(0);
    });

    it("does not repair a blocking verdict that needs the user's input", async () => {
      const executor = createBriefPlanExecutor([
        textResponse(
          "FAIL_BLOCKING — The user must provide the client's legal name before the brief can be finalized.",
        ),
      ]);

      await runPendingSteps(executor);

      expect(executor.plan.steps).toHaveLength(2);
      expect(executor.plan.steps[1].status).toBe("failed");
      expect(executor.daemon.logEvent).toHaveBeenCalledWith(
        "task-1",
        "log",
        expect.objectContaining({
          metric: "verification_repair_skipped",
          reason: "needs_user_or_external_access",
        }),
      );
    });

    it("does not repair a blocking verdict about a source the task cannot reach", async () => {
      const executor = createBriefPlanExecutor([
        textResponse(
          "FAIL_BLOCKING — The vendor pricing page could not be fetched (403 Forbidden).",
        ),
      ]);

      await runPendingSteps(executor);

      expect(executor.plan.steps).toHaveLength(2);
    });

    it("does not repair when the task has no turns left for it", async () => {
      const executor = createBriefPlanExecutor([textResponse(pdfFinding)]);
      executor.getRemainingTurnBudget = vi.fn(() => 2);

      await runPendingSteps(executor);

      expect(executor.plan.steps).toHaveLength(2);
      expect(executor.daemon.logEvent).toHaveBeenCalledWith(
        "task-1",
        "log",
        expect.objectContaining({
          metric: "verification_repair_skipped",
          reason: "budget_exhausted",
        }),
      );
    });

    it("tells an Office-file verification step to read the file with parse_document", async () => {
      const executor = createExecutorWithStubs([textResponse("OK")], {}) as Any;
      executor.task.prompt = "Create Northstar-pilot-costs.xlsx with an Expenses sheet.";
      const step: Any = {
        id: "verify-xlsx",
        description: "Verify the workbook opens and keeps the invoice IDs as text.",
        kind: "verification",
        status: "pending",
      };
      executor.plan = { description: "Plan", steps: [step] };

      await executor.executeStep(step);

      const stepContext = JSON.stringify(
        (executor.conversationHistory as Any[]).find((entry) => entry.role === "user")?.content,
      );
      expect(stepContext).toContain("read them with parse_document");
      expect(stepContext).toContain("Do not unzip the file or parse its XML with a custom script");
    });

    const northstarPrompt =
      "Prepare a two-page client brief. Save both an editable Word document and a matching PDF: " +
      "Northstar-brief.docx and Northstar-brief.pdf. Give me links to both files.";

    it("treats a difference between the matching files as blocking and repairs both", async () => {
      const mismatch =
        "FAIL_BLOCKING — The DOCX lists the three budget allowances as «Por definir» while the PDF lists €150, €120 and €80.";
      const executor = createBriefPlanExecutor([
        textResponse(mismatch),
        textResponse(
          "Updated Northstar-brief.docx with the €150, €120 and €80 allowances and regenerated Northstar-brief.pdf from it. " +
            "[Northstar-brief.docx](Northstar-brief.docx) · [Northstar-brief.pdf](Northstar-brief.pdf)",
        ),
        textResponse("OK"),
      ]);
      executor.task.prompt = northstarPrompt;

      const stepContexts = await runPendingSteps(executor);

      const steps = executor.plan.steps;
      expect(stepContexts.get("2")).toContain(
        "Any difference between them in facts, figures, names, dates, or sections is FAIL_BLOCKING, not a warning",
      );
      expect(stepContexts.get("2")).toContain(
        "a requested file the answer does not link is FAIL_BLOCKING",
      );
      expect(steps).toHaveLength(4);
      expect(steps[2]).toMatchObject({ kind: "recovery", status: "completed" });
      expect(stepContexts.get(steps[2].id)).toContain("«Por definir»");
      expect(stepContexts.get(steps[2].id)).toContain(
        "regenerate every other copy from that corrected content",
      );
      expect(steps[3]).toMatchObject({ kind: "verification", status: "completed" });
      expect(executor.verificationRepairPassesUsed).toBe(1);
    });

    it("adds the missing link to a requested file to the final answer once", () => {
      const executor = createBriefPlanExecutor([]);
      executor.task.prompt = northstarPrompt;
      const answer =
        "Criei o PDF do brief.\n\n" +
        `[Transferir Northstar-brief.pdf](sandbox:${path.join(workspacePath, "Northstar-brief.pdf")})`;

      const reconciled = executor.reconcileSummaryWithWorkspaceOutputs(answer);

      expect(reconciled).toContain("Transferir Northstar-brief.pdf");
      expect(reconciled).toContain("[Northstar-brief.docx](Northstar-brief.docx)");
      expect(reconciled).not.toContain("[Northstar-brief.pdf](Northstar-brief.pdf)");
      // A second pass over the reconciled answer adds nothing.
      expect(executor.reconcileSummaryWithWorkspaceOutputs(reconciled)).toBe(reconciled);
    });

    describe("unlinked cells in a sourced comparison", () => {
      const researchPrompt =
        "Look up official documentation for Teams, Zoom and Google Meet transcript exports. " +
        "Compare licensing and limitations, with links, in chat.";
      const unlinkedAnswer = [
        "| Platform | Transcript and export | Key limitations |",
        "|---|---|---|",
        "| **Microsoft Teams** | Download as .docx or .vtt after the meeting. [Microsoft](https://support.microsoft.com/teams-transcripts) | Transcripts are stored in the organizer's OneDrive for Business. |",
        "| **Google Meet** | Saved to the organizer's Drive. [Google](https://support.google.com/meet/answer/12849897) | Transcription stops when everyone leaves and cannot be paused. |",
      ].join("\n");
      const linkedAnswer = unlinkedAnswer.replace(/ \|$/gm, " [1] |");

      function createResearchPlanExecutor(responses: LLMResponse[]) {
        const executor = createExecutorWithStubs(responses, {}) as Any;
        executor.task.prompt = researchPrompt;
        executor.lastNonVerificationOutput = unlinkedAnswer;
        executor.plan = {
          description: "Plan",
          steps: [
            {
              id: "1",
              description: "Write a concise, linked comparison of the three platforms in chat.",
              kind: "primary",
              status: "completed",
            },
            {
              id: "2",
              description:
                "Verify the final answer covers every requested item and that each sourced fact in it carries a direct link to an official source fetched in this task.",
              kind: "verification",
              status: "pending",
            },
          ],
        };
        return executor;
      }

      it("schedules one repair when the check passes an answer with unlinked factual cells", async () => {
        const executor = createResearchPlanExecutor([
          textResponse("OK"),
          textResponse(linkedAnswer),
          textResponse("OK"),
        ]);

        const stepContexts = await runPendingSteps(executor);

        const steps = executor.plan.steps;
        expect(stepContexts.get("2")).toContain(
          "A factual cell or bullet with neither is FAIL_BLOCKING",
        );
        expect(steps).toHaveLength(4);
        expect(steps[1].status).toBe("failed");
        expect(String(steps[1].error)).toContain("Microsoft Teams / Key limitations");
        expect(String(steps[1].error)).toContain("Google Meet / Key limitations");
        expect(stepContexts.get(steps[2].id)).toContain("Never invent, guess, or construct URLs");
        expect(steps[2]).toMatchObject({ kind: "recovery", status: "completed" });
        expect(steps[3]).toMatchObject({ kind: "verification", status: "completed" });
        expect(executor.verificationRepairPassesUsed).toBe(1);
        expect(executor.getResolvedRecoveredFailureStepIds()).toContain("2");
      });

      it("does not schedule a second repair when the repaired answer still has gaps", async () => {
        const executor = createResearchPlanExecutor([
          textResponse("OK"),
          textResponse(unlinkedAnswer),
          textResponse("OK"),
        ]);

        await runPendingSteps(executor);

        expect(executor.plan.steps).toHaveLength(4);
        expect(executor.plan.steps[3].status).toBe("completed");
        expect(executor.verificationRepairPassesUsed).toBe(1);
      });

      it("leaves a fully linked answer alone", async () => {
        const executor = createResearchPlanExecutor([textResponse("OK")]);
        executor.lastNonVerificationOutput = linkedAnswer;

        await runPendingSteps(executor);

        expect(executor.plan.steps).toHaveLength(2);
        expect(executor.plan.steps[1].status).toBe("completed");
        expect(executor.verificationRepairPassesUsed ?? 0).toBe(0);
      });
    });
  });

  describe("verification rewind", () => {
    it("gives the rewound verification step the failed checks to fix", async () => {
      const executor = createExecutorWithStubs(
        [
          textResponse(
            "FAIL_BLOCKING: the whitepaper is missing the required Tokenomics and Roadmap sections.",
          ),
          textResponse("OK"),
        ],
        {},
      );
      (executor as Any).verificationOutcomeV2Enabled = true;
      const step: Any = {
        id: "verify-rewind-context",
        description: "Final verification: Review the completed whitepaper for completeness",
        status: "pending",
      };
      (executor as Any).plan = { description: "Plan", steps: [step] };

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
      const rerunStepContext = JSON.stringify(
        ((executor as Any).conversationHistory as Any[]).find((entry) => entry.role === "user")
          ?.content,
      );
      expect(rerunStepContext).toContain("VERIFICATION REWIND");
      expect(rerunStepContext).toContain("fix only the required checklist gaps");
      expect(rerunStepContext).toContain("missing the required Tokenomics and Roadmap sections");
    });
  });

  describe("context capacity exhaustion", () => {
    it("reports how many recovery attempts actually ran when recovery stops early", async () => {
      const executor = createExecutorWithStubs([], {});
      (executor as Any).callLLMWithRetry = vi.fn(async () => {
        throw new Error("prompt is too long: 250000 tokens > 200000 maximum");
      });
      (executor as Any).recoverFromContextCapacityOverflow = vi.fn(async (opts: Any) => ({
        recovered: false,
        exhausted: true,
        messages: opts.messages,
      }));
      const step: Any = { id: "ctx-early", description: "Summarize the logs", status: "pending" };

      await (executor as Any).executeStep(step);

      expect(step.status).toBe("failed");
      expect(String(step.error || "")).toContain("after 1 recovery attempt");
      expect(String(step.error || "")).not.toContain("after 2 attempts");
    });
  });

  describe("step soft deadline", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("lets the in-flight turn finish, then asks for a summary and leaves later steps unstarted", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const executor = createCodeStepExecutor([]);
      const originalController: AbortController = (executor as Any).abortController;
      const requests: Any[][] = [];
      let call = 0;
      (executor as Any).callLLMWithRetry = vi.fn(async (...args: Any[]) => {
        requests.push(args);
        call += 1;
        if (call === 1) {
          // A slow model turn that is still running when the soft deadline passes.
          return await new Promise((resolve, reject) => {
            const signal: AbortSignal = (executor as Any).abortController.signal;
            signal.addEventListener("abort", () => reject(new Error("Request cancelled")));
            setTimeout(
              () => resolve(toolCall("read_file", { path: "src/auth/login.ts" }, "r1")),
              14 * 60 * 1000,
            );
          });
        }
        return textResponse(
          "Read src/auth/login.ts and found the unguarded user.name access; the fix itself is still to do.",
        );
      });
      const step: Any = {
        id: "slow-step",
        description: "Inspect src/auth/login.ts and explain the null check problem",
        status: "pending",
      };
      const laterStep: Any = {
        id: "later-step",
        description: "Write the report",
        status: "pending",
      };
      (executor as Any).plan = { description: "Plan", steps: [step, laterStep] };

      const run = (executor as Any).executePlan();
      await vi.advanceTimersByTimeAsync(14 * 60 * 1000);
      await run;

      expect(originalController.signal.aborted).toBe(false);
      expect(executor.toolRegistry.executeTool).toHaveBeenCalledWith("read_file", {
        path: "src/auth/login.ts",
      });
      expect(userTexts(executor).some((text) => text.includes("[STEP_TIME_LIMIT]"))).toBe(true);
      expect(step.status, String(step.error || "")).toBe("completed");
      expect(laterStep.status).toBe("pending");
      expect((executor as Any).softDeadlineTriggered).toBe(true);
      expect(requests).toHaveLength(2);
    });

    it("completes normally when the final step finishes in the turn that was running", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const executor = createCodeStepExecutor([]);
      (executor as Any).callLLMWithRetry = vi.fn(
        () =>
          new Promise((resolve) => {
            setTimeout(
              () =>
                resolve(
                  textResponse(
                    "login() reads user.name without checking that user exists, so a missing user throws.",
                  ),
                ),
              14 * 60 * 1000,
            );
          }),
      );
      const step: Any = {
        id: "slow-final-step",
        description: "Inspect src/auth/login.ts and explain the null check problem",
        status: "pending",
      };
      (executor as Any).plan = { description: "Plan", steps: [step] };

      const run = (executor as Any).executePlan();
      await vi.advanceTimersByTimeAsync(14 * 60 * 1000);
      await run;

      expect(step.status, String(step.error || "")).toBe("completed");
      expect((executor as Any).softDeadlineTriggered).toBe(false);
      expect(userTexts(executor).some((text) => text.includes("[STEP_TIME_LIMIT]"))).toBe(false);
    });

    it("keeps a step going past every time limit when the task has no step limit", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const executor = createCodeStepExecutor([]);
      (executor as Any).task.agentConfig = { noStepLimit: true };
      (executor as Any).maxLifetimeTurns = 2000;
      const originalController: AbortController = (executor as Any).abortController;
      let call = 0;
      (executor as Any).callLLMWithRetry = vi.fn(
        () =>
          new Promise((resolve) => {
            call += 1;
            const reply =
              call <= 2
                ? toolCall("read_file", { path: `src/module${call}.ts` }, `r${call}`)
                : textResponse(
                    "login() reads user.name without checking that user exists, so a missing user throws.",
                  );
            setTimeout(() => resolve(reply), 60 * 60 * 1000);
          }),
      );
      const step: Any = {
        id: "hours-long-step",
        description: "Inspect src/auth/login.ts and explain the null check problem",
        status: "pending",
      };
      (executor as Any).plan = { description: "Plan", steps: [step] };

      const run = (executor as Any).executePlan();
      await vi.advanceTimersByTimeAsync(3 * 60 * 60 * 1000);
      await run;

      expect(originalController.signal.aborted).toBe(false);
      expect(step.status, String(step.error || "")).toBe("completed");
      expect((executor as Any).softDeadlineTriggered).toBe(false);
      expect(call).toBe(3);
    });
  });

  describe("progress-aware loop guards", () => {
    it("flags only identical repeated edits of one file as a tool loop", () => {
      const executor = Object.create(TaskExecutor.prototype) as Any;
      const hunks: Any[] = [];
      const hunkHits = [1, 2, 3, 4, 5, 6].map((index) =>
        executor.detectToolLoop(hunks, "edit_file", {
          file_path: "src/api/client.ts",
          old_string: `getUser${index}`,
          new_string: `fetchUser${index}`,
        }),
      );
      expect(hunkHits).toEqual([false, false, false, false, false, false]);

      const repeats: Any[] = [];
      const repeatHits = [1, 2, 3, 4, 5].map(() =>
        executor.detectToolLoop(repeats, "edit_file", {
          file_path: "src/api/client.ts",
          old_string: "getUser",
          new_string: "fetchUser",
        }),
      );
      expect(repeatHits).toEqual([false, false, false, false, true]);
    });

    it("tells different tests written to one scratch file from the same command repeated", () => {
      const executor = Object.create(TaskExecutor.prototype) as Any;
      const probe = (expression: string) => ({
        command:
          `cat > .cowork/tmp/quote-debug.scm <<'EOF'\n${expression}\nEOF\n` +
          `printf '.cowork/tmp/quote-debug.scm\\n' | python3 interp.py eval.scm > /tmp/debug.out\n` +
          "cat /tmp/debug.out",
      });
      const run = (expressions: string[]) => {
        const calls: Any[] = [];
        return expressions.map((expression) =>
          executor.detectToolLoop(calls, "run_command", probe(expression)),
        );
      };

      expect(
        run([
          "(display (eq? (car (read)) '+))",
          "(display (= (car (read)) '+))",
          "(let ((line (read))) (cond ((= (car line) '+) (display line))))",
          '(cond (#t (display "ok")))',
          "(let ((line (read))) (display (= (car line) '+)))",
        ]),
      ).toEqual([false, false, false, false, false]);
      expect(run(Array(5).fill("(display 1)"))).toEqual([false, false, false, false, true]);
    });

    it("does not send the repeated-failure stop nudge during a red-green fix loop", async () => {
      const responses: LLMResponse[] = [];
      for (let attempt = 1; attempt <= 6; attempt += 1) {
        responses.push(toolCall("run_command", { command: "npm test -- login" }, `c${attempt}`));
        responses.push(
          toolCall(
            "edit_file",
            {
              file_path: "src/auth/login.ts",
              old_string: `v${attempt}`,
              new_string: `v${attempt + 1}`,
            },
            `e${attempt}`,
          ),
        );
      }
      responses.push(toolCall("run_command", { command: "npm test -- login" }, "c-final"));
      responses.push(textResponse("Fixed the null check; npm test -- login passes."));
      let runs = 0;
      const executor = createCodeStepExecutor(responses, {
        run_command: () =>
          ++runs <= 6
            ? { success: false, exitCode: 1, stdout: "1 failing", stderr: "" }
            : { success: true, exitCode: 0, stdout: "5 passing", stderr: "" },
      });
      executor.toolFailureTracker = new ToolFailureTracker();
      const step: Any = {
        id: "red-green-loop",
        description: "Fix the null check bug in src/auth/login.ts",
        status: "pending",
      };

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
      expect(runs).toBe(7);
      expect(executor.toolFailureTracker.isDisabled("run_command")).toBe(false);
      const variedFailureEvents = (executor as Any).daemon.logEvent.mock.calls.filter(
        (call: Any[]) => call[1] === "varied_failure_loop_detected",
      );
      expect(variedFailureEvents).toEqual([]);
    });

    it("still sends the repeated-failure nudge when the same failing run repeats unchanged", async () => {
      const responses: LLMResponse[] = Array.from({ length: 6 }, (_, index) =>
        toolCall("run_command", { command: "npm test -- login" }, `c${index}`),
      );
      responses.push(
        textResponse("The login test keeps failing; the blocker is the missing fixture."),
      );
      const executor = createCodeStepExecutor(responses, {
        run_command: () => ({ success: false, exitCode: 1, stdout: "1 failing", stderr: "" }),
      });
      executor.toolFailureTracker = new ToolFailureTracker();
      const step: Any = {
        id: "unchanged-red-runs",
        description: "Run the login tests and report the result",
        status: "pending",
      };

      await (executor as Any).executeStep(step);

      const variedFailureEvents = (executor as Any).daemon.logEvent.mock.calls.filter(
        (call: Any[]) => call[1] === "varied_failure_loop_detected",
      );
      expect(variedFailureEvents).toHaveLength(1);
    });

    it("does not tell a step to stop calling tools while each turn reads a new file", async () => {
      const executor = createCodeStepExecutor([]);
      (executor as Any).guardrailPhaseAEnabled = true;
      const threshold = (executor as Any).getLoopGuardrailForMode("analysis_only")
        .stopReasonToolUseStreak as number;
      const responses: LLMResponse[] = Array.from({ length: threshold + 2 }, (_, index) =>
        toolCall("read_file", { path: `src/module${index}.ts` }, `r${index}`),
      );
      responses.push(textResponse("The modules split request handling from domain logic."));
      (executor as Any).callLLMWithRetry = vi.fn(async () => responses.shift());
      const step: Any = {
        id: "read-many-files",
        description: "Inspect the project modules and describe how they are organized",
        status: "pending",
      };

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
      expect(
        userTexts(executor).some((text) =>
          text.includes("You have been in repeated tool-use turns"),
        ),
      ).toBe(false);
    });
  });

  describe("recovery from tool failures", () => {
    it("completes a step that recovers from an unavailable tool through an available alternative", async () => {
      const executor = createExecutorWithStubs(
        [
          toolCall("browser_navigate", { url: "https://example.com" }, "b1"),
          toolCall("web_fetch", { url: "https://example.com" }, "f1"),
          textResponse(
            "Example Domain is a reserved illustrative domain; the page says it may be used in documentation without permission.",
          ),
        ],
        {
          web_fetch: {
            success: true,
            content: "Example Domain. This domain is for use in illustrative examples.",
          },
        },
      );
      const step: Any = {
        id: "unavailable-then-alternative",
        description: "Summarize what https://example.com says",
        status: "pending",
      };

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
      expect(executor.toolRegistry.executeTool.mock.calls.map((call: Any[]) => call[0])).toEqual([
        "web_fetch",
      ]);
    });

    it("still stops a step that calls the same unavailable tool again instead of the alternative", async () => {
      const executor = createExecutorWithStubs(
        [
          toolCall("browser_navigate", { url: "https://example.com" }, "b1"),
          toolCall("browser_navigate", { url: "https://example.com" }, "b2"),
          textResponse("Example Domain is a reserved illustrative domain."),
        ],
        {},
      );
      const step: Any = {
        id: "unavailable-repeated",
        description: "Summarize what https://example.com says",
        status: "pending",
      };

      await (executor as Any).executeStep(step);

      expect(step.status).toBe("failed");
      expect((executor as Any).callLLMWithRetry).toHaveBeenCalledTimes(2);
      expect(executor.toolRegistry.executeTool).not.toHaveBeenCalled();
    });

    it("keeps researching after a site-specific fetch block and completes on the next source", async () => {
      let fetches = 0;
      const executor = createExecutorWithStubs(
        [
          toolCall("web_fetch", { url: "https://a.example.com/release" }, "f1"),
          toolCall("web_fetch", { url: "https://b.example.com/release-notes" }, "f2"),
          textResponse(
            "According to the release notes on b.example.com, the widget ships in Q3 and supports offline mode.",
          ),
        ],
        {},
      );
      executor.toolRegistry.executeTool = vi.fn(async () =>
        ++fetches === 1
          ? {
              success: false,
              error: "Request blocked by the site's bot protection (HTTP 403)",
            }
          : { success: true, content: "Release notes: ships in Q3 with offline mode." },
      );
      const step: Any = {
        id: "blocked-fetch-then-success",
        description: "Find when the widget ships",
        status: "pending",
      };

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
      expect(fetches).toBe(2);
    });

    it("still fails a step whose hard tool failure is never followed by a successful tool", async () => {
      const executor = createExecutorWithStubs(
        [
          {
            stopReason: "tool_use",
            content: [
              { type: "tool_use", id: "r1", name: "read_file", input: { path: "notes.md" } },
              {
                type: "tool_use",
                id: "s1",
                name: "web_search",
                input: { query: "widget ship date" },
              },
            ],
          },
          textResponse("The widget ships in Q3."),
        ],
        {
          read_file: { success: true, content: "Widget planning notes" },
          web_search: { success: false, error: "web_search is not configured for this workspace" },
        },
      );
      const step: Any = {
        id: "unrecovered-hard-failure",
        description: "Find when the widget ships",
        status: "pending",
      };

      await (executor as Any).executeStep(step);

      expect(step.status).toBe("failed");
      expect(String(step.error || "")).toContain("not configured");
    });

    it("does not count edit mismatches or site-specific HTTP errors toward the cross-step tool block", async () => {
      const executor = createExecutorWithStubs(
        [
          {
            stopReason: "tool_use",
            content: [
              ...Array.from({ length: 4 }, (_, index) => ({
                type: "tool_use" as const,
                id: `e${index}`,
                name: "edit_file",
                input: { file_path: "notes.md", old_string: `missing ${index}`, new_string: "x" },
              })),
              ...Array.from({ length: 4 }, (_, index) => ({
                type: "tool_use" as const,
                id: `f${index}`,
                name: "web_fetch",
                input: { url: `https://site${index}.example.com` },
              })),
            ],
          },
          textResponse("Could not apply the edits; none of the sources were reachable."),
        ],
        {},
      );
      executor.toolRegistry.executeTool = vi.fn(async (name: string) =>
        name === "edit_file"
          ? {
              success: false,
              error:
                "old_string found 2 times in file. Use replace_all: true to replace all occurrences.",
            }
          : { success: false, error: "HTTP 403: Forbidden" },
      );
      const step: Any = {
        id: "cross-step-input-errors",
        description: "Review the notes and the vendor pages",
        status: "pending",
      };

      await (executor as Any).executeStep(step).catch(() => undefined);

      expect((executor as Any).crossStepToolFailures.get("edit_file") || 0).toBe(0);
      expect((executor as Any).crossStepToolFailures.get("web_fetch") || 0).toBe(0);
    });

    it("clears cross-step tool failure counts when a new follow-up message starts", async () => {
      const executor = createExecutorWithStubs([], {});
      (executor as Any).crossStepToolFailures = new Map([["web_fetch", 9]]);
      const sentinel = new Error("stop after follow-up setup");
      (executor as Any).daemon.getTask = vi.fn(() => {
        throw sentinel;
      });

      await expect((executor as Any).sendMessageUnified("Try the vendor site again")).rejects.toBe(
        sentinel,
      );

      expect((executor as Any).crossStepToolFailures.size).toBe(0);
    });
  });

  describe("run_command failures", () => {
    it("does not treat a later read as recovery from a failing test run", async () => {
      const executor = createCodeStepExecutor(
        [
          toolCall("edit_file", fixLoginEdit, "e1"),
          toolCall("run_command", { command: "npm test -- login" }, "c1"),
          toolCall("read_file", { path: "src/auth/login.ts" }, "r1"),
          textResponse("Fixed the null check in login.ts; the login flow works now."),
        ],
        {
          run_command: () => ({ success: false, exitCode: 1, stdout: "1 failing", stderr: "" }),
        },
      );
      const step: Any = {
        id: "fix-red-tests",
        description: "Fix the null check bug in src/auth/login.ts",
        status: "pending",
      };

      await (executor as Any).executeStep(step);

      expect(step.status).toBe("failed");
      expect(String(step.error || "")).toContain(
        "run_command failed: the last test run did not pass",
      );
      expect(userTexts(executor).some((text) => text.includes("has not been re-run"))).toBe(true);
      // The failure is recoverable like any other failed command.
      expect((executor as Any).shouldAutoPlanRecovery(step, String(step.error || ""))).toBe(true);
    });

    it("clears a failing test run once the tests pass after the fix", async () => {
      let runs = 0;
      const executor = createCodeStepExecutor(
        [
          toolCall("run_command", { command: "npm test -- login" }, "c1"),
          toolCall("edit_file", fixLoginEdit, "e1"),
          toolCall("run_command", { command: "npm test" }, "c2"),
          textResponse("Fixed the null check in login.ts; npm test passes."),
        ],
        {
          run_command: () =>
            ++runs === 1
              ? { success: false, exitCode: 1, stdout: "1 failing", stderr: "" }
              : { success: true, exitCode: 0, stdout: "12 passing", stderr: "" },
        },
      );
      const step: Any = {
        id: "fix-green-tests",
        description: "Fix the null check bug in src/auth/login.ts",
        status: "pending",
      };

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
    });

    it("still lets a later tool recover from a failed search command", async () => {
      const executor = createCodeStepExecutor(
        [
          toolCall("run_command", { command: "grep -rn nullCheck src" }, "c1"),
          toolCall("read_file", { path: "src/auth/login.ts" }, "r1"),
          toolCall("edit_file", fixLoginEdit, "e1"),
          textResponse("Fixed the null check in login.ts."),
        ],
        {
          run_command: () => ({ success: false, exitCode: 1, stdout: "", stderr: "" }),
        },
      );
      const step: Any = {
        id: "fix-after-grep",
        description: "Fix the null check bug in src/auth/login.ts",
        status: "pending",
      };

      await (executor as Any).executeStep(step);

      expect(step.status, String(step.error || "")).toBe("completed");
    });

    describe("diagnostic test runs", () => {
      const redTestRun = () => ({
        success: false,
        exitCode: 1,
        terminationReason: "normal",
        stdout: "1 passing\n1 failing\n  average() returned NaN for [2, 4]",
        stderr: "npm ERR! Test failed.",
      });

      it("completes a step that runs the tests to identify the failing behavior", async () => {
        const executor = createCodeStepExecutor(
          [
            toolCall("read_file", { path: "src/math.js" }, "r1"),
            toolCall("run_command", { command: "npm test" }, "c1"),
            textResponse(
              "npm test exits 1: the average() test fails because average divides by a hard-coded 2 instead of the array length.",
            ),
          ],
          { run_command: redTestRun },
        );
        const step: Any = {
          id: "2",
          description:
            "Read src/math.js and the related tests, then run the configured test suite to identify the failing behavior.",
          status: "pending",
          kind: "primary",
        };

        await (executor as Any).executeStep(step);

        expect(step.status, String(step.error || "")).toBe("completed");
      });

      it("completes a reproduce step whose only call is a red test run from the tool runtime", async () => {
        const result = redTestRun();
        const executor = createCodeStepExecutor(
          [
            toolCall("run_command", { command: "node --test test/cart.test.js" }, "c1"),
            textResponse("Reproduced: total() ignores the quantity."),
          ],
          { run_command: () => projectToolResult(result, normalizeToolOutcome(result)) },
        );
        const step: Any = {
          id: "2",
          description: "Run the relevant tests to reproduce the failure and trace its cause.",
          status: "pending",
          kind: "primary",
          outputs: [],
          requiredTools: ["run_command"],
        };

        await (executor as Any).executeStep(step);

        expect(step.status, String(step.error || "")).toBe("completed");
      });

      it("completes a reproduce step whose test run is red", async () => {
        const executor = createCodeStepExecutor(
          [
            toolCall("run_command", { command: "npx vitest run src/math.test.js" }, "c1"),
            textResponse("Reproduced: the average test fails with NaN for [2, 4]."),
          ],
          { run_command: redTestRun },
        );
        const step: Any = {
          id: "repro",
          description: "Reproduce the bug by running the math tests",
          status: "pending",
        };

        await (executor as Any).executeStep(step);

        expect(step.status, String(step.error || "")).toBe("completed");
      });

      it("still fails a diagnostic step when the test command could not run", async () => {
        const executor = createCodeStepExecutor(
          [
            toolCall("run_command", { command: "npm test" }, "c1"),
            textResponse("The test run timed out."),
          ],
          {
            run_command: () => ({
              success: false,
              exitCode: null,
              terminationReason: "timeout",
              stdout: "",
              stderr: "",
              error: "Command timed out",
            }),
          },
        );
        const step: Any = {
          id: "2",
          description: "Run the test suite to identify the failing behavior.",
          status: "pending",
        };

        await (executor as Any).executeStep(step);

        expect(step.status).toBe("failed");
      });

      it("still fails a verification step whose test run is red", async () => {
        const executor = createCodeStepExecutor(
          [
            toolCall("run_command", { command: "npm test" }, "c1"),
            textResponse("npm test still fails."),
          ],
          { run_command: redTestRun },
        );
        const step: Any = {
          id: "4",
          description:
            "Verify: Run the complete configured test suite and confirm a zero exit code.",
          status: "pending",
          kind: "verification",
        };

        await (executor as Any).executeStep(step);

        expect(step.status).toBe("failed");
      });

      it("completes a test run that precedes a planned fix", async () => {
        const executor = createCodeStepExecutor(
          [
            toolCall("run_command", { command: "npm test" }, "c1"),
            textResponse("npm test exits 1 with one failing login test."),
          ],
          { run_command: redTestRun },
        );
        const runStep: Any = { id: "1", description: "Run the test suite", status: "pending" };
        const fixStep: Any = {
          id: "2",
          description: "Fix the null check bug in src/auth/login.ts",
          status: "pending",
        };
        (executor as Any).plan = { description: "Plan", steps: [runStep, fixStep] };

        await (executor as Any).executeStep(runStep);

        expect(runStep.status, String(runStep.error || "")).toBe("completed");
      });

      it("still fails a red check of errors that runs after the fix", async () => {
        const executor = createCodeStepExecutor(
          [
            toolCall("run_command", { command: "npm run build" }, "c1"),
            textResponse("The build reports a type error in login.ts."),
          ],
          { run_command: redTestRun },
        );
        const fixStep: Any = {
          id: "1",
          description: "Fix the null check bug in src/auth/login.ts",
          status: "completed",
        };
        const checkStep: Any = {
          id: "2",
          description: "Run the build and check for errors",
          status: "pending",
        };
        (executor as Any).plan = { description: "Plan", steps: [fixStep, checkStep] };

        await (executor as Any).executeStep(checkStep);

        expect(checkStep.status).toBe("failed");
      });
    });

    describe("failed verification resolved by a later passing run", () => {
      const red = {
        success: false,
        exitCode: 1,
        terminationReason: "normal",
        stdout: "",
        stderr: "Error: no test specified",
      };
      const green = {
        success: true,
        exitCode: 0,
        terminationReason: "normal",
        stdout: "2 passing",
        stderr: "",
      };
      const verifyStep = (): Any => ({
        id: "4",
        description:
          "Verify: Run the complete configured test suite and confirm a zero exit code for the math tests.",
        status: "pending",
        kind: "verification",
      });
      const recoveryStep = (id: string): Any => ({
        id,
        description:
          "Apply a corrected local tool/input strategy without external research and continue.",
        status: "pending",
        kind: "recovery",
      });
      const fixedStep = (): Any => ({
        id: "3",
        description: "Apply a minimal fix in src/auth/login.ts",
        status: "completed",
        kind: "primary",
      });

      async function finishPlan(executor: Any): Promise<unknown> {
        executor.executeStep = vi.fn(async () => {});
        try {
          await executor.executePlan();
          return null;
        } catch (error) {
          return error;
        }
      }

      it("marks the verification failure recovered when a later step re-runs the tests green", async () => {
        const runs = [red, green];
        const executor = createCodeStepExecutor(
          [
            toolCall("run_command", { command: "npm test" }, "c1"),
            textResponse("npm test fails: the test script is broken."),
            toolCall("edit_file", fixLoginEdit, "e1"),
            toolCall("run_command", { command: "npm test" }, "c2"),
            textResponse("Fixed the test script; npm test passes with 2 tests."),
          ],
          { run_command: () => runs.shift() },
        );
        const verify = verifyStep();
        const recovery = recoveryStep("revised-1");
        (executor as Any).plan = {
          description: "Plan",
          steps: [fixedStep(), verify, recovery],
        };

        await (executor as Any).executeStep(verify);
        expect(verify.status).toBe("failed");
        expect(String(verify.error || "")).toMatch(/run_command failed/);
        await (executor as Any).executeStep(recovery);
        expect(recovery.status, String(recovery.error || "")).toBe("completed");

        expect(await finishPlan(executor)).toBeNull();
        expect((executor as Any).getResolvedRecoveredFailureStepIds()).toContain("4");
        expect((executor as Any).getWaivableFailedStepIdsAtCompletion()).toEqual([]);
        const notes = (executor as Any).buildCompletionNotes({
          terminalStatus: "partial_success",
          waivedStepIds: [],
        });
        expect(notes).not.toContain("Verify");
        expect((executor as Any).daemon.logEvent).toHaveBeenCalledWith(
          "task-1",
          "step_contract_reconciled_posthoc",
          expect.objectContaining({
            stepId: "4",
            reconciledBy: "later_passing_verification_command",
          }),
        );
      });

      it("notes a configured test command that only passed as a different command", async () => {
        const runs = [red, green];
        const executor = createCodeStepExecutor(
          [
            toolCall("run_command", { command: "npm test" }, "c1"),
            textResponse("npm test fails: the test script is broken."),
            toolCall("run_command", { command: "node --test test/math.test.js" }, "c2"),
            textResponse("Ran node --test test/math.test.js; both tests pass."),
          ],
          { run_command: () => runs.shift() },
        );
        const verify = verifyStep();
        const recovery = recoveryStep("revised-1");
        (executor as Any).plan = {
          description: "Plan",
          steps: [fixedStep(), verify, recovery],
        };

        await (executor as Any).executeStep(verify);
        await (executor as Any).executeStep(recovery);

        expect((executor as Any).getUnresolvedTestCommandFailures()).toEqual({
          failingCommands: ["npm test"],
          passingCommand: "node --test test/math.test.js",
        });
        const note = (executor as Any).buildUnresolvedTestCommandNote();
        expect(note).toContain("`npm test` failed and did not pass in a later run");
        expect(note).toContain("`node --test test/math.test.js`");
        expect((executor as Any).appendCompletionFooters("Fixed average().", "")).toContain(
          "Test notes:",
        );

        (executor as Any).requiresTestRun = true;
        (executor as Any).daemon.completeTask = vi.fn(async () => undefined);
        (executor as Any).finalizeTask("Fixed average(); both tests pass.");
        expect((executor as Any).daemon.completeTask).toHaveBeenCalledWith(
          "task-1",
          expect.stringContaining("Test notes:"),
          expect.objectContaining({ terminalStatus: "partial_success" }),
        );
        expect((executor as Any).task.terminalStatus).toBe("partial_success");
        expect((executor as Any).task.failureClass).toBe("required_verification");
        expect((executor as Any).task.resultSummary).toContain("Test notes:");
      });

      it("adds no test note when the configured command itself passes later", async () => {
        const runs = [red, green];
        const executor = createCodeStepExecutor(
          [
            toolCall("run_command", { command: "npm test" }, "c1"),
            textResponse("npm test fails."),
            toolCall("run_command", { command: "CI=1 npm test -- --reporter=dot" }, "c2"),
            textResponse("npm test passes."),
          ],
          { run_command: () => runs.shift() },
        );
        const verify = verifyStep();
        const recovery = recoveryStep("revised-1");
        (executor as Any).plan = {
          description: "Plan",
          steps: [fixedStep(), verify, recovery],
        };

        await (executor as Any).executeStep(verify);
        await (executor as Any).executeStep(recovery);

        expect((executor as Any).getUnresolvedTestCommandFailures()).toBeNull();
        expect((executor as Any).buildUnresolvedTestCommandNote()).toBe("");
      });

      it("keeps the verification failure when the final re-run also fails", async () => {
        const runs = [red, red];
        const executor = createCodeStepExecutor(
          [
            toolCall("run_command", { command: "npm test" }, "c1"),
            textResponse("npm test fails: the test script is broken."),
            toolCall("edit_file", fixLoginEdit, "e1"),
            toolCall("run_command", { command: "npm test" }, "c2"),
            textResponse("Tried another approach; npm test still fails."),
          ],
          { run_command: () => runs.shift() },
        );
        const verify = verifyStep();
        const recovery = recoveryStep("revised-1");
        (executor as Any).plan = {
          description: "Plan",
          steps: [fixedStep(), verify, recovery],
        };

        await (executor as Any).executeStep(verify);
        await (executor as Any).executeStep(recovery);

        expect(await finishPlan(executor)).toBeInstanceOf(Error);
        expect((executor as Any).getResolvedRecoveredFailureStepIds()).not.toContain("4");
      });

      it("keeps the verification failure when files change after the passing run", async () => {
        const runs = [red, green];
        const executor = createCodeStepExecutor(
          [
            toolCall("run_command", { command: "npm test" }, "c1"),
            textResponse("npm test fails: the test script is broken."),
            toolCall("run_command", { command: "npm test" }, "c2"),
            toolCall("edit_file", fixLoginEdit, "e1"),
            textResponse("npm test passed; then tidied login.ts."),
          ],
          { run_command: () => runs.shift() },
        );
        const verify = verifyStep();
        const recovery = recoveryStep("revised-1");
        (executor as Any).plan = {
          description: "Plan",
          steps: [fixedStep(), verify, recovery],
        };

        await (executor as Any).executeStep(verify);
        await (executor as Any).executeStep(recovery);

        expect(await finishPlan(executor)).toBeInstanceOf(Error);
        expect((executor as Any).getResolvedRecoveredFailureStepIds()).not.toContain("4");
      });
    });
  });
});

describe("a step's tool list once its change is made", () => {
  let executor: Any;

  function availableTools(names: string[]) {
    return names.map((name) => ({
      name,
      description: "",
      input_schema: { type: "object", properties: {} },
    }));
  }

  it("fails a step whose mail was never sent, though the draft was written", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("write_file", { path: "/tmp/update.md", content: "The weekly update." }),
        textResponse("Draft written."),
      ],
      { write_file: { success: true, path: "/tmp/update.md" } },
    );
    executor.getAvailableTools = vi
      .fn()
      .mockReturnValue(availableTools(["write_file", "gmail_action"]));

    const step: Any = {
      id: "send-update",
      description: "Write the weekly update and email it to the team.",
      outputs: [],
      requiredTools: ["write_file", "gmail_action"],
      status: "pending",
    };

    await executor.executeStep(step);

    expect(step.status).toBe("failed");
    expect(String(step.error)).toContain("gmail_action");
  });

  it("fails a step whose mail was tried and did not send", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("write_file", { path: "/tmp/update.md", content: "The weekly update." }),
        toolUseResponse("gmail_action", { action: "send", to: "team@example.com" }),
        textResponse("The draft is saved; sending failed."),
      ],
      {
        write_file: { success: true, path: "/tmp/update.md" },
        gmail_action: { success: false, error: "Gmail rejected the message" },
      },
    );
    executor.getAvailableTools = vi
      .fn()
      .mockReturnValue(availableTools(["write_file", "gmail_action"]));

    const step: Any = {
      id: "send-update-failed",
      description: "Write the weekly update and email it to the team.",
      outputs: [],
      requiredTools: ["write_file", "gmail_action"],
      status: "pending",
    };

    await executor.executeStep(step);

    expect(step.status).toBe("failed");
    expect(String(step.error)).toContain("gmail_action");
  });

  it("fails a step whose tests were never run, though the code was edited", async () => {
    executor = createExecutorWithStubs(
      [
        toolUseResponse("write_file", {
          path: "/tmp/parser.py",
          content: "def parse():\n    pass\n",
        }),
        textResponse("The fix is in."),
      ],
      { write_file: { success: true, path: "/tmp/parser.py" } },
    );
    executor.getAvailableTools = vi
      .fn()
      .mockReturnValue(availableTools(["write_file", "run_command"]));

    const step: Any = {
      id: "fix-and-test",
      description: "Fix the parser and run the test suite to confirm it passes.",
      outputs: [],
      requiredTools: ["write_file", "run_command"],
      status: "pending",
    };

    await executor.executeStep(step);

    expect(step.status).toBe("failed");
    expect(String(step.error)).toContain("run_command");
  });

  it.each([
    {
      name: "a scan that was never opened",
      tool: "analyze_image",
      description: "Read the totals in the scanned invoice and write them to a file.",
      attempts: [],
    },
    {
      name: "a scan that could not be analyzed",
      tool: "analyze_image",
      description: "Read the totals in the scanned invoice and write them to a file.",
      attempts: [toolUseResponse("analyze_image", { path: "/tmp/invoice.png" })],
    },
    {
      name: "a PDF that was never opened",
      tool: "parse_document",
      description: "Read the contract PDF and write a summary of it.",
      attempts: [],
    },
  ])("fails a step that wrote its file from $name", async ({ tool, description, attempts }) => {
    executor = createExecutorWithStubs(
      [
        ...attempts,
        toolUseResponse("write_file", { path: "/tmp/result.md", content: "Total: 100" }),
        textResponse("The file is written."),
      ],
      {
        write_file: { success: true, path: "/tmp/result.md" },
        analyze_image: { success: false, error: "No vision model is configured" },
      },
    );
    executor.getAvailableTools = vi.fn().mockReturnValue(availableTools(["write_file", tool]));

    const step: Any = {
      id: "write-from-source",
      description,
      outputs: [],
      requiredTools: ["write_file", tool],
      status: "pending",
    };

    await executor.executeStep(step);

    expect(step.status).toBe("failed");
    expect(String(step.error)).toContain(tool);
  });
});

// Live 2026-12-25: a task delivered everything and still ended "failed", because its steps had to
// call wait_for_agent and that call is unsuccessful unless the sub-agent has fully succeeded.
describe("a step that has to check on a sub-agent", () => {
  const asSeenByStep = (raw: Any, toolName = "wait_for_agent") =>
    projectToolResult(raw, normalizeToolOutcome(raw, undefined, { toolName, effect: "read" }));
  const running = asSeenByStep({
    success: true,
    status: "running",
    task_id: "child-1",
    message: "Running; its result will arrive automatically.",
  });
  const partial = asSeenByStep({
    success: false,
    status: "partial",
    task_id: "child-1",
    message: "Delegated work blocked",
    result_summary: "Frame 1 is fine; frame 2 could not be opened.",
    error: "Frame 2 was not checked",
  });
  const failedWithoutResult = asSeenByStep({
    success: false,
    status: "failed",
    task_id: "child-1",
    error: "The sub-agent crashed",
  });
  const unknownAgent = asSeenByStep({
    success: false,
    status: "not_found",
    task_id: "child-9",
    error: "TASK_NOT_FOUND",
  });
  const spawned = {
    success: true,
    task_id: "child-1",
    title: "Frame checker",
    message: "Sub-agent completed",
    result: "Both frames are fine.",
  };
  const wrote = { success: true, path: "/tmp/report.md" };

  const write = () =>
    toolUseResponse("write_file", { path: "/tmp/report.md", content: "Frames checked." });
  const wait = () => toolUseResponse("wait_for_agent", { task_id: "child-1" });
  const spawnAndWait = () => toolUseResponse("spawn_agent", { prompt: "Check it", wait: true });

  function build(responses: LLMResponse[], results: Record<string, Any>): Any {
    const executor: Any = createExecutorWithStubs(responses, results);
    executor.getAvailableTools = vi.fn().mockReturnValue(
      ["write_file", "wait_for_agent", "get_agent_status", "spawn_agent", "orchestrate_agents"].map(
        (name) => ({
          name,
          description: "",
          input_schema: { type: "object", properties: {} },
        }),
      ),
    );
    return executor;
  }

  const reportStep = (): Any => ({
    id: "2",
    description: "Write the report on the frames to /tmp/report.md.",
    outputs: [],
    requiredTools: ["write_file", "wait_for_agent"],
    status: "pending",
  });
  const collectStep = (): Any => ({
    id: "1",
    description: "Collect the result of the sub-agent.",
    outputs: [],
    requiredTools: ["wait_for_agent"],
    status: "pending",
  });

  it.each([
    ["still runs", running],
    ["did part of its work", partial],
    ["failed without a result", failedWithoutResult],
  ])("completes with its file made when the sub-agent %s", async (_case, answer) => {
    for (const responses of [
      [wait(), write(), textResponse("The report is written.")],
      [write(), wait(), textResponse("The report is written.")],
    ]) {
      const executor = build(responses, { write_file: wrote, wait_for_agent: answer });
      const step = reportStep();
      await executor.executeStep(step);
      expect(step.status, String(step.error || "")).toBe("completed");
    }
  });

  it("completes when spawn_agent with wait already brought the result", async () => {
    const executor = build([spawnAndWait(), write(), textResponse("The report is written.")], {
      write_file: wrote,
      spawn_agent: spawned,
    });
    const step = reportStep();
    await executor.executeStep(step);
    expect(step.status, String(step.error || "")).toBe("completed");
  });

  it("completes when an earlier step already has the only sub-agent's result", async () => {
    const executor = build([write(), textResponse("The report is written.")], {
      write_file: wrote,
    });
    executor.recordToolResult("spawn_agent", spawned, { wait: true });
    const step = reportStep();
    await executor.executeStep(step);
    expect(step.status, String(step.error || "")).toBe("completed");
  });

  it("still has to ask when another sub-agent has not reported", async () => {
    const executor = build([write(), textResponse("The report is written.")], {
      write_file: wrote,
    });
    executor.recordToolResult("spawn_agent", spawned, { wait: true });
    executor.recordToolResult("spawn_agent", { success: true, task_id: "child-2" }, {});
    const step = reportStep();
    await executor.executeStep(step);
    expect(step.status).toBe("failed");
    expect(String(step.error)).toContain("wait_for_agent");
  });

  it("completes when the result arrives as an event", async () => {
    const executor = build([write(), textResponse("The report is written.")], {
      write_file: wrote,
    });
    expect(
      executor.recordSubAgentEvent(
        { notificationKind: "agent_output", messageId: "agent-result-child-1" },
        "Sub-agent finished: both frames are fine.",
      ),
    ).toBe(true);
    const step = reportStep();
    await executor.executeStep(step);
    expect(step.status, String(step.error || "")).toBe("completed");
  });

  it("completes when the result arrives while the step is at work", async () => {
    const executor = build([write(), textResponse("The report is written.")], {
      write_file: wrote,
    });
    // Another sub-agent is still out, so only this event can settle the check.
    executor.recordToolResult("spawn_agent", { success: true, task_id: "child-2" }, {});
    const queue: Any[] = [
      {
        message: "Sub-agent finished: both frames are fine.",
        messageId: "agent-result-child-1",
        notificationKind: "agent_output",
      },
    ];
    executor.drainPendingFollowUp = vi.fn(() => queue.shift());
    const step = reportStep();
    await executor.executeStep(step);
    expect(step.status, String(step.error || "")).toBe("completed");
  });

  it("does not have to ask again after a pause in which the sub-agent was still running", async () => {
    const executor = build([write(), textResponse("The report is written.")], {
      write_file: wrote,
    });
    const now = Date.now();
    executor.daemon.getTaskEvents = vi.fn(() =>
      [
        { type: "step_started", payload: { step: { id: "2" } } },
        { type: "tool_result", payload: { tool: "wait_for_agent", result: running } },
        { type: "event_wait_parked", payload: {} },
      ].map((event, index) => ({ id: `e${index}`, taskId: "task-1", timestamp: now, ...event })),
    );
    const step = reportStep();
    executor.plan = { description: "Plan", steps: [step] };
    await executor.executeStep(step);
    expect(step.status, String(step.error || "")).toBe("completed");
  });

  it.each([
    ["never asked", [textResponse("The sub-agent found nothing wrong.")]],
    ["asked after an unknown sub-agent", [wait(), textResponse("Nothing wrong.")]],
  ])("fails a step that only had to collect a result and %s", async (_case, responses) => {
    const executor = build(responses, { wait_for_agent: unknownAgent });
    const step = collectStep();
    await executor.executeStep(step);
    expect(step.status).toBe("failed");
    expect(String(step.error)).toContain("wait_for_agent");
  });

  it("fails a step that made its file without asking or getting a result", async () => {
    const executor = build([write(), textResponse("The report is written.")], {
      write_file: wrote,
    });
    const step = reportStep();
    await executor.executeStep(step);
    expect(step.status).toBe("failed");
    expect(String(step.error)).toContain("wait_for_agent");
  });

  it("does not turn a failed sub-agent into a success for a step that only collected it", async () => {
    const executor = build([wait(), textResponse("The sub-agent crashed.")], {
      wait_for_agent: failedWithoutResult,
    });
    const step = collectStep();
    await executor.executeStep(step);
    expect(step.status).toBe("failed");
    expect(String(step.error)).toContain("The sub-agent crashed");
  });

  it("fails a step that made its file after asking only about an unknown sub-agent", async () => {
    for (const responses of [
      [wait(), write(), textResponse("The report is written.")],
      [write(), wait(), textResponse("The report is written.")],
    ]) {
      const executor = build(responses, { write_file: wrote, wait_for_agent: unknownAgent });
      const step = reportStep();
      await executor.executeStep(step);
      expect(step.status).toBe("failed");
      expect(String(step.error)).toContain("wait_for_agent");
    }
  });

  it("fails a step that only had to collect a result and got none", async () => {
    const status = () => toolUseResponse("get_agent_status", { task_ids: ["child-1"] });
    const executor = build([status(), wait(), textResponse("It crashed.")], {
      wait_for_agent: failedWithoutResult,
      get_agent_status: {
        success: true,
        agents: [{ task_id: "child-1", status: "failed", error: "The sub-agent crashed" }],
      },
    });
    const step = collectStep();
    await executor.executeStep(step);
    expect(step.status).toBe("failed");
    expect(String(step.error)).toContain("The sub-agent");
  });

  it("completes a step that had to collect a result which will arrive later", async () => {
    const executor = build([wait(), textResponse("It is still at work.")], {
      wait_for_agent: running,
    });
    const step = collectStep();
    await executor.executeStep(step);
    expect(step.status, String(step.error || "")).toBe("completed");
  });

  it.each([
    ["is running", [{ task_id: "child-1", status: "running" }]],
    ["crashed", [{ task_id: "child-1", status: "failed", error: "The sub-agent crashed" }]],
    ["does not exist", []],
  ])("completes a step that only asks for the status when the sub-agent %s", async (_c, agents) => {
    const executor = build(
      [toolUseResponse("get_agent_status", {}), textResponse("That is how it is doing.")],
      { get_agent_status: { success: true, agents } },
    );
    const step = {
      ...collectStep(),
      description: "Check how the sub-agent is doing.",
      requiredTools: ["get_agent_status"],
    };
    await executor.executeStep(step);
    expect(step.status, String(step.error || "")).toBe("completed");
  });

  it("completes a step that only had to collect a result and got part of it", async () => {
    const executor = build([wait(), textResponse("Frame 1 is fine; frame 2 was not checked.")], {
      wait_for_agent: partial,
    });
    const step = collectStep();
    await executor.executeStep(step);
    expect(step.status, String(step.error || "")).toBe("completed");
  });

  it.each([
    ["leaves tasks waiting to start", 1, true],
    ["ends with every task started", 0, false],
  ])("offers get_orchestration_status when a batch %s", async (_case, queued, offered) => {
    const batch = asSeenByStep(
      {
        success: false,
        run_id: "run-1",
        ...(queued ? { queued } : {}),
        results: [
          { task_id: "child-1", status: "running" },
          ...(queued ? [{ title: "Frame 2", status: "queued" }] : []),
        ],
        message: "Orchestration incomplete. 0/2 succeeded.",
      },
      "orchestrate_agents",
    );
    const executor = build(
      [toolUseResponse("orchestrate_agents", { tasks: [] }), textResponse("They are at work.")],
      { orchestrate_agents: batch },
    );
    const offerTool = vi.fn();
    const runtime = executor.getSessionRuntime();
    runtime.offerTool = offerTool;
    await executor.executeStep({ ...collectStep(), requiredTools: [] });
    expect(executor.toolRegistry.executeTool).toHaveBeenCalled();
    expect(offerTool.mock.calls).toEqual(offered ? [["get_orchestration_status"]] : []);
  });

  it("does not count the answer against the tool and tells later steps of the failure", async () => {
    const executor = build([wait(), write(), textResponse("The report is written.")], {
      write_file: wrote,
      wait_for_agent: partial,
    });
    await executor.executeStep(reportStep());
    expect(executor.crossStepToolFailures.get("wait_for_agent") ?? 0).toBe(0);
    const evidence = Array.from(executor.crossStepEvidence.values()).join("\n");
    expect(evidence).toContain("frame 2 could not be opened");
    expect(evidence).toContain("Frame 2 was not checked");
  });

  it("ends the task as completed, with no failed step for the completion check", async () => {
    const executor = build(
      [
        wait(),
        write(),
        textResponse("The first report is written."),
        wait(),
        toolUseResponse("write_file", { path: "/tmp/second.md", content: "Second report." }),
        textResponse("The second report is written."),
      ],
      { write_file: wrote, wait_for_agent: partial },
    );
    const steps = [
      reportStep(),
      {
        ...reportStep(),
        id: "4",
        description: "Write the second report on the frames to /tmp/second.md.",
      },
    ];
    executor.plan = { description: "Plan", steps };
    await expect(executor.executePlan()).resolves.toBeUndefined();
    expect(steps.map((step) => step.status)).toEqual(["completed", "completed"]);

    executor.daemon.completeTask = vi.fn(async () => undefined);
    executor.finalizeTask("Both reports are written; frame 2 was not checked.");
    expect(executor.task.status).toBe("completed");
    const metadata = executor.daemon.completeTask.mock.calls[0][2];
    expect(metadata.terminalStatus).toBe("ok");
    expect(metadata.failedMutationRequiredStepIds ?? []).toEqual([]);
  });
});

// Live 2026-12-26: a step started a sub-agent and needed its picture. It was judged, and the later
// steps ran, minutes before the sub-agent was done.
describe("a step that needs the result of a sub-agent it started", () => {
  const spawn = () => toolUseResponse("spawn_agent", { prompt: "Build the scene" });
  const wait = () => toolUseResponse("wait_for_agent", { task_id: "child-1", timeout_seconds: 15 });
  const preview = () => toolUseResponse("gpu_preview", { path: "/scene/frame.png" });
  const running = {
    success: true,
    status: "running",
    task_id: "child-1",
    message: "Running; its result will arrive automatically.",
  };
  const results = {
    spawn_agent: { success: true, task_id: "child-1", message: "Sub-agent spawned" },
    wait_for_agent: projectToolResult(
      running,
      normalizeToolOutcome(running, undefined, { toolName: "wait_for_agent", effect: "read" }),
    ),
    gpu_preview: { success: true, path: "/tmp/frame.png" },
    write_file: { success: true, path: "/tmp/report.md" },
  };
  const sceneStep = (requiredTools = ["spawn_agent", "wait_for_agent", "gpu_preview"]): Any => ({
    id: "2",
    description: "Assign the first sub-agent to build the scene and show its single test frame.",
    outputs: [],
    requiredTools,
    status: "pending",
  });
  const resultEvent = {
    message: "Agent Scene (task child-1) finished with status completed.",
    messageId: "agent-result-child-1",
    messageSource: "agent",
    notificationKind: "agent_output",
  };

  /** `during` stands for what happens while the step waits. */
  function build(
    responses: LLMResponse[],
    during: (executor: Any) => "news" | "limit" | "gone",
  ): { executor: Any; waits: string[][]; calls: string[] } {
    const executor: Any = createExecutorWithStubs(responses, results);
    executor.getAvailableTools = vi.fn().mockReturnValue(
      Object.keys(results).map((name) => ({
        name,
        description: "",
        input_schema: { type: "object", properties: {} },
      })),
    );
    const waits: string[][] = [];
    const calls: string[] = [];
    const executeTool = executor.toolRegistry.executeTool;
    executor.toolRegistry.executeTool = vi.fn(async (name: string, input: Any) => {
      calls.push(name);
      return executeTool(name, input);
    });
    executor.toolRegistry.findPushedAgents = vi.fn(async (handles: string[]) => handles);
    executor.toolRegistry.waitForStepAgents = vi.fn(async (handles: string[], host: Any) => {
      expect(host.hasNews()).toBe(false);
      waits.push(handles);
      calls.push("WAIT");
      const reason = during(executor);
      if (reason === "news") expect(host.hasNews()).toBe(true);
      // As the registry does: it gives up on a sub-agent that ran past the limit.
      if (reason === "limit") executor.toolRegistry.findPushedAgents = vi.fn(async () => []);
      return { reason, countedMs: 1000 };
    });
    return { executor, waits, calls };
  }
  const finish = (executor: Any) => {
    executor.pendingFollowUps.push({ ...resultEvent });
    return "news" as const;
  };

  it("waits for the sub-agent, gives the model its result and lets it do the rest", async () => {
    const { executor, waits, calls } = build(
      [
        spawn(),
        wait(),
        textResponse("The sub-agent is at work."),
        preview(),
        textResponse("Done."),
      ],
      finish,
    );
    const step = sceneStep();
    await executor.executeStep(step);
    expect(step.status, String(step.error || "")).toBe("completed");
    expect(waits).toEqual([["child-1"]]);
    expect(calls).toEqual(["spawn_agent", "wait_for_agent", "WAIT", "gpu_preview"]);
    expect(executor.callLLMWithRetry).toHaveBeenCalledTimes(5);
    expect(JSON.stringify(executor.conversationHistory)).toContain("RUNTIME NOTICE: Agent Scene");
  });

  // Live 2026-12-26: the wait was shown as "Using wait for agent failed".
  it.each([
    [
      "still works",
      undefined,
      "completed",
      "completed",
      "Sub-agent still running",
      "1 still running",
    ],
    [
      "failed",
      { success: false, status: "failed", task_id: "child-1", error: "It crashed" },
      "failed",
      "failed",
      "wait_for_agent finished with issues",
      "0 succeeded, 1 failed",
    ],
  ])(
    "shows a wait as what it was when the sub-agent %s",
    async (_case, answer, laneStatus, groupStatus, laneMessage, groupMessage) => {
      const { executor } = build(
        [wait(), textResponse("The sub-agent is at work."), preview(), textResponse("Done.")],
        finish,
      );
      if (answer) {
        executor.toolRegistry.executeTool = vi.fn(async (name: string) =>
          name === "wait_for_agent" ? answer : { success: true },
        );
      }
      const emit = vi.fn();
      executor.timelineEmitter = createTimelineEmitter("task-1", emit);
      await executor.executeStep(sceneStep(["wait_for_agent", "gpu_preview"]));

      const first = (type: string) => emit.mock.calls.find(([name]) => name === type)?.[1];
      expect(first("timeline_step_finished")).toMatchObject({
        status: laneStatus,
        legacyType: laneStatus === "failed" ? "step_failed" : "step_completed",
        message: laneMessage,
      });
      const group = first("timeline_group_finished");
      expect(group.status).toBe(groupStatus);
      expect(group.message).toMatch(new RegExp(`: ${groupMessage}$`));
    },
  );

  it("counts a wait for a running sub-agent neither as a failure nor as work done", async () => {
    const { executor, waits } = build(
      [wait(), textResponse("It is at work."), textResponse("Nothing else to do.")],
      () => "limit",
    );
    const failures = vi.spyOn(ToolFailureTracker.prototype, "recordFailure");
    const successes = vi.spyOn(ToolFailureTracker.prototype, "recordSuccess");
    const step = sceneStep(["wait_for_agent", "gpu_preview"]);
    await executor.executeStep(step);
    expect(waits).toEqual([["child-1"]]);
    expect(step.status).toBe("failed");
    expect(String(step.error)).toContain("gpu_preview");
    expect(failures).not.toHaveBeenCalled();
    expect(successes).not.toHaveBeenCalled();
    failures.mockRestore();
    successes.mockRestore();
    expect(executor.crossStepToolFailures.get("wait_for_agent") ?? 0).toBe(0);
    expect(executor.taskHadAnyToolSuccess).not.toBe(true);
    expect([...executor.unfinishedSubAgents]).toEqual(["child-1"]);
    expect(JSON.stringify(executor.conversationHistory)).toContain("Running; its result will");
  });

  it("does not start a later step before the sub-agent is done", async () => {
    const { executor, calls } = build(
      [
        spawn(),
        wait(),
        textResponse("The sub-agent is at work."),
        preview(),
        textResponse("The frame is shown."),
        toolUseResponse("write_file", { path: "/tmp/report.md", content: "Rendered." }),
        textResponse("The report is written."),
      ],
      finish,
    );
    const steps = [
      sceneStep(),
      {
        id: "3",
        description: "Write the report to /tmp/report.md.",
        requiredTools: ["write_file"],
        status: "pending",
      },
    ];
    executor.plan = { description: "Plan", steps };
    await executor.executePlan();
    expect(steps.map((step) => step.status)).toEqual(["completed", "completed"]);
    expect(calls).toEqual(["spawn_agent", "wait_for_agent", "WAIT", "gpu_preview", "write_file"]);
  });

  it("waits without a call of wait_for_agent when a required tool is still open", async () => {
    const { executor, waits } = build(
      [spawn(), textResponse("The sub-agent is at work."), preview(), textResponse("Done.")],
      finish,
    );
    const step = sceneStep(["spawn_agent", "gpu_preview"]);
    await executor.executeStep(step);
    expect(step.status, String(step.error || "")).toBe("completed");
    expect(waits).toHaveLength(1);
  });

  it("does not press a step to write its file while the sub-agent still works on it", async () => {
    const { executor, waits, calls } = build(
      [
        spawn(),
        wait(),
        textResponse("The sub-agent is at work."),
        toolUseResponse("write_file", { path: "/tmp/report.md", content: "Findings." }),
        textResponse("The report is written."),
      ],
      finish,
    );
    const step = {
      ...sceneStep(["spawn_agent", "write_file"]),
      description: "Have a sub-agent research it and write the report to /tmp/report.md.",
    };
    await executor.executeStep(step);
    expect(step.status, String(step.error || "")).toBe("completed");
    expect(waits).toHaveLength(1);
    expect(calls).toEqual(["spawn_agent", "wait_for_agent", "WAIT", "write_file"]);
    expect(
      executor.daemon.logEvent.mock.calls.filter((call: Any[]) =>
        JSON.stringify(call).includes("step_contract_escalated"),
      ),
    ).toEqual([]);
  });

  // Live 2026-12-26: a reviewer had to name a correction before the step could make its picture.
  // The model asked after it with task_get, and the step failed for not having written yet.
  describe("when the model keeps asking after the sub-agent", () => {
    const ask = (turn: number, tool = "task_get") => toolUseResponse(tool, { turn });
    const write = () =>
      toolUseResponse("write_file", { path: "/tmp/report.md", content: "Corrected." });
    const reviewStep = () => ({
      ...sceneStep(["spawn_agent", "write_file"]),
      description: "Have a sub-agent review it, then write the correction to /tmp/report.md.",
    });
    const askTimes = (count: number, tool?: string) =>
      Array.from({ length: count }, (_, turn) => ask(turn, tool));
    const escalations = (executor: Any) =>
      executor.daemon.logEvent.mock.calls.filter((call: Any[]) =>
        JSON.stringify(call).includes("step_contract_escalated"),
      );
    /** The sub-agent's result arrives with the given call of a tool that only looks. */
    function buildAsking(responses: LLMResponse[], doneAtCall: number) {
      const built = build(responses, finish);
      const executeTool = built.executor.toolRegistry.executeTool;
      let asked = 0;
      built.executor.getAvailableTools = vi.fn().mockReturnValue(
        [...Object.keys(results), "task_get", "list_directory"].map((name) => ({
          name,
          description: "",
          input_schema: { type: "object", properties: {} },
        })),
      );
      built.executor.toolRegistry.executeTool = vi.fn(async (name: string, input: Any) => {
        if (name in results) return executeTool(name, input);
        asked += 1;
        if (asked === doneAtCall) finish(built.executor);
        return { success: true, summary: `Look ${asked}` };
      });
      return built;
    }

    it.each(["task_get", "list_directory"])("lets the step look on with %s", async (tool) => {
      const { executor } = buildAsking(
        [spawn(), ...askTimes(9, tool), write(), textResponse("The correction is written.")],
        9,
      );
      const step = reviewStep();
      await executor.executeStep(step);
      expect(step.status, String(step.error || "")).toBe("completed");
      expect(escalations(executor)).toEqual([]);
    });

    it("still fails a step that does not write once the sub-agent is done", async () => {
      const { executor } = buildAsking([spawn(), ...askTimes(24)], 2);
      const step = reviewStep();
      await executor.executeStep(step);
      expect(step.status).toBe("failed");
      expect(String(step.error)).toContain("artifact_write_checkpoint_failed");
    });
  });

  it("goes on with a step that only started a sub-agent", async () => {
    const { executor, waits } = build([spawn(), textResponse("It is at work.")], finish);
    const step = {
      ...sceneStep(["spawn_agent"]),
      description: "Start a sub-agent that builds the scene in the background.",
    };
    await executor.executeStep(step);
    expect(step.status, String(step.error || "")).toBe("completed");
    expect(waits).toEqual([]);
  });

  it("does not wait for a sub-agent whose result will not come as an event", async () => {
    const { executor, waits } = build([wait(), textResponse("Still at work.")], finish);
    executor.toolRegistry.findPushedAgents = vi.fn(async () => []);
    await executor.executeStep(sceneStep(["wait_for_agent"]));
    expect(waits).toEqual([]);
  });

  it("answers a message that comes during the wait, then waits on", async () => {
    let turn = 0;
    const { executor, waits } = build(
      [
        spawn(),
        wait(),
        textResponse("The sub-agent is at work."),
        textResponse("Noted: the frame will be blue."),
        preview(),
        textResponse("Done."),
      ],
      (current) => {
        if (turn++ > 0) return finish(current);
        current.pendingFollowUps.push({ message: "Make it blue", messageSource: "user" });
        return "news";
      },
    );
    const step = sceneStep();
    await executor.executeStep(step);
    expect(step.status, String(step.error || "")).toBe("completed");
    expect(waits).toHaveLength(2);
  });

  it("ends the step without another model call when the person wraps up", async () => {
    const { executor } = build(
      [spawn(), wait(), textResponse("The sub-agent is at work.")],
      (current) => {
        current.wrapUpRequested = true;
        return "news";
      },
    );
    await executor.executeStep(sceneStep());
    expect(executor.callLLMWithRetry).toHaveBeenCalledTimes(3);
  });

  it("does not count the wait against the step's own time limit", async () => {
    vi.useFakeTimers();
    try {
      const { executor } = build(
        [
          spawn(),
          wait(),
          textResponse("The sub-agent is at work."),
          preview(),
          textResponse("Ok."),
        ],
        finish,
      );
      const hold = executor.toolRegistry.waitForStepAgents;
      let since: number | undefined;
      let total = 0;
      executor.toolRegistry.stepAgentWaitMs = () => total + (since ? Date.now() - since : 0);
      executor.toolRegistry.waitForStepAgents = vi.fn(async (handles: string[], host: Any) => {
        since = Date.now();
        await new Promise((resolve) => setTimeout(resolve, 40 * 60_000));
        total = Date.now() - since;
        since = undefined;
        expect(host.signal.aborted).toBe(false);
        return hold(handles, host);
      });
      const step = sceneStep();
      executor.plan = { description: "Plan", steps: [step] };
      const run = executor.executePlan();
      await vi.advanceTimersByTimeAsync(41 * 60_000);
      await run;
      expect(step.status, String(step.error || "")).toBe("completed");
      expect(executor.softDeadlineTriggered).toBeFalsy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops waiting at the limit and tells the model, once", async () => {
    const { executor, waits } = build(
      [
        spawn(),
        wait(),
        textResponse("The sub-agent is at work."),
        textResponse("The sub-agent is not done, so there is no frame."),
      ],
      () => "limit",
    );
    const step = sceneStep();
    await executor.executeStep(step);
    expect(waits).toHaveLength(1);
    expect(JSON.stringify(executor.conversationHistory)).toContain("no longer waits for it");
    expect(step.status).toBe("failed");
    expect(String(step.error)).toContain("gpu_preview");
  });
});

describe("a step that starts a session for its work", () => {
  const handOver = "Open a new session that writes the comparison table to venues.md";
  const run = async (
    result: Record<string, Any>,
    description = handOver,
    prompt = "Open a new session and write a comparison table to venues.md.",
  ) => {
    const executor = createExecutorWithStubs(
      [
        toolUseResponse("start_session", { title: "Venues", task: "Write the table to venues.md" }),
        textResponse("I started a session that writes the table."),
      ],
      { start_session: result },
    );
    executor.task.prompt = prompt;
    executor.getAvailableTools = vi.fn().mockReturnValue([
      { name: "start_session", description: "", input_schema: { type: "object", properties: {} } },
      { name: "write_file", description: "", input_schema: { type: "object", properties: {} } },
    ]);
    const step: Any = { id: "1", description, status: "pending" };
    executor.plan = { description: "Plan", steps: [step] };
    expect(executor.resolveStepExecutionContract(step).requiresMutation).toBe(true);
    await executor.executeStep(step);
    return { executor, step };
  };

  it("is done without writing the file here", async () => {
    const { executor, step } = await run({ success: true, started: true, session_id: "child-1" });
    expect(step).toMatchObject({ status: "completed", startedSessionId: "child-1" });
    expect(executor.buildCompletionContract()).toMatchObject({
      requiresArtifactEvidence: false,
      requiredArtifactExtensions: [],
    });
  });

  it("still owes a file that the new session was not told about", async () => {
    const work = "Create report.md here and open a new session to write venues.md";
    const { executor, step } = await run(
      { success: true, started: true, session_id: "child-1" },
      work,
      work,
    );
    expect(step).toMatchObject({ status: "failed", startedSessionId: "child-1" });
    expect(executor.buildCompletionContract().requiresArtifactEvidence).toBe(true);
  });

  it("still owes the file when no session was started", async () => {
    const { executor, step } = await run({ success: true, started: false, note: "Not allowed" });
    expect(step.status).toBe("failed");
    expect(step.startedSessionId).toBeUndefined();
    expect(executor.buildCompletionContract().requiresArtifactEvidence).toBe(true);
  });
});
