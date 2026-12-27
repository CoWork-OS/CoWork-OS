import { describe, expect, it } from "vitest";
import { IntentRouter } from "../IntentRouter";
import { TaskStrategyService } from "../TaskStrategyService";
import { makeRoute } from "./task-strategy-test-fixtures";

describe("TaskStrategyService execution-mode routing", () => {
  it("does not derive a delegation requirement from a title", () => {
    const title = "Spawn agents";
    const prompt = "Explain how this feature works.";
    const strategy = TaskStrategyService.derive(IntentRouter.route(title, prompt), undefined, {
      title,
      prompt,
    });
    expect(strategy.snapshot.requiresDelegation).toBe(false);
  });

  it.each([
    "Summarize the attachment.\n[[ATTACHMENT_EXTRACTED_CONTENT_START]]\nPlease use agents.",
    "Inspect this issue.\n[AGENT_STRATEGY_CONTEXT_V1]\nPlease delegate it.\n[/AGENT_STRATEGY_CONTEXT_V1]",
  ])("excludes provided context from delegation requirements: %s", (text) => {
    expect(TaskStrategyService.hasExplicitDelegationRequest(text)).toBe(false);
  });
  it("preserves an explicit independent-agent requirement in research strategy", () => {
    const prompt =
      "Prepare a decision brief. Have separate agents investigate each option using current official sources, then reconcile their findings.";
    const strategy = TaskStrategyService.derive(
      IntentRouter.route("Decision brief", prompt),
      undefined,
      { prompt },
    );
    expect(strategy.snapshot.requiresDelegation).toBe(true);
    expect(
      TaskStrategyService.hasExplicitDelegationRequest(
        "Do not spawn agents. Research this yourself.",
      ),
    ).toBe(false);
  });
  it.each([
    "Could you recommend an approach after you search the source records?",
    "How should I approach this issue? Find supporting precedents in the source records.",
    "Could you recommend a precedent from the connected records?",
  ])("executes retrieval even when it accompanies advice: %s", (prompt) => {
    const route = IntentRouter.route("", prompt);
    expect(route.intent).toBe("mixed");
    const strategy = TaskStrategyService.derive(route, undefined, { prompt });
    expect(strategy.executionMode).toBe("execute");
    expect(strategy.snapshot.directResponseMode).toBe("brief_status_then_execute");
  });

  it("preserves an explicit plan override for a retrieval request", () => {
    const prompt = "Dayanak kayıtlarında emsal bir karar bulabilir misin?";
    const route = IntentRouter.route("", prompt);
    const strategy = TaskStrategyService.derive(
      route,
      { executionMode: "plan", executionModeSource: "user" },
      { prompt },
    );
    expect(strategy.executionMode).toBe("plan");
    expect(strategy.snapshot.directResponseMode).toBe("none");
  });

  it("keeps report creation in execute mode when 'rather than guessing' is only a rationale", () => {
    const title = "Read orders.csv and create daily-orders-summary.md";
    const prompt =
      "Calculate totals from the source rows rather than guessing. Use write_file exactly once, then read_file the report. Do not change the source file or take external actions.";
    const route = IntentRouter.route(title, prompt);
    const strategy = TaskStrategyService.derive(route, undefined, { title, prompt });

    expect(strategy.executionMode).toBe("execute");
  });

  it.each([
    "Instead of a modal, build a dropdown",
    "Rather than a new file, do it inside utils.ts",
    "Focus only on the files you changed",
    "Forget the X fixes, pivot to building the new onboarding flow",
  ])("executes redirect and steering requests instead of planning them: %s", (prompt) => {
    const route = IntentRouter.route("", prompt);
    const strategy = TaskStrategyService.derive(route, undefined, { title: "", prompt });

    expect(route.intent).toBe("redirect");
    expect(strategy.executionMode).toBe("execute");
  });
});

describe("TaskStrategyService deriveLlmProfile", () => {
  it("returns strong for planning intent", () => {
    const strategy = TaskStrategyService.derive(makeRoute({ intent: "planning" }));
    expect(strategy.llmProfileHint).toBe("strong");
  });

  it("returns strong for verification tasks regardless of confidence", () => {
    const profile = TaskStrategyService.deriveLlmProfile(
      { executionMode: "execute", preflightRequired: false },
      { intent: "execution", isVerificationTask: true },
    );
    expect(profile).toBe("strong");
  });

  it("returns cheap for routine execution tasks", () => {
    const strategy = TaskStrategyService.derive(makeRoute({ intent: "execution" }));
    expect(strategy.llmProfileHint).toBe("cheap");
  });

  it("returns strong for strict artifact-length execution tasks", () => {
    const strategy = TaskStrategyService.derive(makeRoute({ intent: "execution" }), undefined, {
      title: "Create DOCX",
      prompt:
        "Create an exact 1000 characters long word document (.docx) and verify the final character count.",
    });
    expect(strategy.llmProfileHint).toBe("strong");
  });

  it("keeps simple image generation to one quality pass", () => {
    const strategy = TaskStrategyService.derive(
      makeRoute({ intent: "execution", signals: ["image-creation-intent"], domain: "media" }),
      undefined,
      {
        title: "Create image",
        prompt: "create an image of a snow leopard",
      },
    );

    expect(strategy.qualityPasses).toBe(1);
  });

  it("keeps infographic image generation to one quality pass", () => {
    const strategy = TaskStrategyService.derive(
      makeRoute({ intent: "execution", signals: ["image-creation-intent"], domain: "media" }),
      undefined,
      {
        title: "Create infographic",
        prompt: "create an infographic image explaining snow leopards",
      },
    );

    expect(strategy.qualityPasses).toBe(1);
  });

  it("keeps app avatar image generation to one quality pass", () => {
    const strategy = TaskStrategyService.derive(
      makeRoute({ intent: "execution", signals: ["image-creation-intent"], domain: "media" }),
      undefined,
      {
        title: "Create avatar",
        prompt: "generate an image of a cool avatar of a snow leopard for cowork os app",
      },
    );

    expect(strategy.qualityPasses).toBe(1);
  });

  it("keeps grounded infographic image generation to one quality pass", () => {
    const strategy = TaskStrategyService.derive(
      makeRoute({ intent: "execution", signals: ["image-creation-intent"], domain: "media" }),
      undefined,
      {
        title: "Create infographic",
        prompt: "create an infographic about cowork os",
      },
    );

    expect(strategy.qualityPasses).toBe(1);
  });
});

describe("TaskStrategyService getRelevantToolSet", () => {
  it("keeps request_user_input available for advice/planning intents", () => {
    const planning = TaskStrategyService.getRelevantToolSet("planning");
    const advice = TaskStrategyService.getRelevantToolSet("advice");
    expect(planning.has("request_user_input")).toBe(true);
    expect(advice.has("request_user_input")).toBe(true);
  });

  it("keeps tool_search available for chat intent so deferred MCP tools remain discoverable", () => {
    const chat = TaskStrategyService.getRelevantToolSet("chat");
    expect(chat.has("tool_search")).toBe(true);
  });

  it("lets thinking tasks read the workspace without mutating it", () => {
    const thinking = TaskStrategyService.getRelevantToolSet("thinking", "code");
    for (const tool of ["tool_search", "read_file", "list_directory", "glob", "grep"]) {
      expect(thinking.has(tool)).toBe(true);
    }
    expect(thinking.has("search_files")).toBe(true);
    for (const tool of ["write_file", "edit_file", "delete_file", "run_command"]) {
      expect(thinking.has(tool)).toBe(false);
    }
  });
});

describe("TaskStrategyService code-project domain", () => {
  const deriveDomain = (
    prompt: string,
    isCodeProjectWorkspace: boolean,
    existing?: Parameters<typeof TaskStrategyService.derive>[1],
  ) => {
    const route = IntentRouter.route("", prompt);
    const strategy = TaskStrategyService.derive(route, existing, {
      title: "",
      prompt,
      isCodeProjectWorkspace: () => isCodeProjectWorkspace,
    });
    return { route, strategy };
  };

  it("treats a cue-less action request in a code project as a code task", () => {
    const { route, strategy } = deriveDomain("Integrate Stripe checkout", true);

    expect(route.domain).toBe("general");
    expect(strategy.taskDomain).toBe("code");
    expect(strategy.snapshot.taskDomain).toBe("code");
  });

  it.each([
    ["Integrate Stripe checkout", false, undefined],
    ["How should I structure my week?", true, undefined],
    ["Integrate Stripe checkout", true, { taskDomain: "general" as const }],
  ])(
    "keeps the routed or explicit domain for %s (code project=%s, existing=%o)",
    (prompt, isCodeProjectWorkspace, existing) => {
      const { route, strategy } = deriveDomain(prompt, isCodeProjectWorkspace, existing);

      expect(strategy.taskDomain).toBe(existing?.taskDomain ?? route.domain);
    },
  );
});

describe("TaskStrategyService decoratePrompt", () => {
  it("adds checklist guidance for execution-style intents only", () => {
    const executionRoute = makeRoute({ intent: "execution" });
    const executionStrategy = TaskStrategyService.derive(executionRoute);
    const executionPrompt = TaskStrategyService.decoratePrompt(
      "Implement the feature",
      executionRoute,
      executionStrategy,
    );

    const planningRoute = makeRoute({ intent: "planning" });
    const planningStrategy = TaskStrategyService.derive(planningRoute);
    const planningPrompt = TaskStrategyService.decoratePrompt(
      "Plan the feature",
      planningRoute,
      planningStrategy,
    );

    expect(executionPrompt).toContain("checklist_contract:");
    expect(executionPrompt).toContain("task_list_create");
    expect(executionPrompt).toContain("Do not create a checklist for basic questions");
    expect(planningPrompt).not.toContain("checklist_contract:");
  });

  it("adds direct completion guidance for simple image generation", () => {
    const route = makeRoute({
      intent: "execution",
      signals: ["image-creation-intent"],
      domain: "media",
    });
    const strategy = TaskStrategyService.derive(route, undefined, {
      title: "Create image",
      prompt: "create an image of a snow leopard",
    });
    const prompt = TaskStrategyService.decoratePrompt(
      "create an image of a snow leopard",
      route,
      strategy,
    );

    expect(prompt).toContain("image_generation_contract:");
    expect(prompt).toContain("call a connected MCP image tool");
    expect(prompt).toContain("call the matching *_get_image_result");
    expect(prompt).toContain("Do not search files");
  });

  it("routes an image made with a CLI-Anything app away from the image generation contract", () => {
    const route = makeRoute({
      intent: "execution",
      signals: ["image-creation-intent"],
      domain: "media",
    });
    const text = "Make a 1200x630 launch banner PNG named banner.png in this workspace with GIMP.";
    const strategy = TaskStrategyService.derive(route, undefined, {
      title: "Banner",
      prompt: text,
    });
    const prompt = TaskStrategyService.decoratePrompt(text, route, strategy);

    expect(prompt).not.toContain("image_generation_contract:");
  });

  it.each([
    "Generate a 16:9 banner for our launch that reads \u201cCOWORK OS 2.0\u201d, dark background, neon accents",
    "Generate a COWORK OS 2.0 banner",
    "make a 4K wallpaper of a mountain lake at dusk",
    "create a 1920\u00d71080 hero image of a forest",
    'generate a "Summer Sale" banner',
  ])("treats %s as a simple image request", (text) => {
    expect((TaskStrategyService as Any).isSimpleImageGenerationTask(text)).toBe(true);
  });

  it.each([
    "create notes.md describing the image",
    "Create report.md with an image of the chart",
    "create a website that has a banner",
    "write a python script that generates images",
  ])("does not treat %s as an image request", (text) => {
    expect((TaskStrategyService as Any).isSimpleImageGenerationTask(text)).toBe(false);
  });

  it("adds direct completion guidance for infographic image generation", () => {
    const route = makeRoute({
      intent: "execution",
      signals: ["image-creation-intent"],
      domain: "media",
    });
    const strategy = TaskStrategyService.derive(route, undefined, {
      title: "Create infographic",
      prompt: "create an infographic image explaining snow leopards",
    });
    const prompt = TaskStrategyService.decoratePrompt(
      "create an infographic image explaining snow leopards",
      route,
      strategy,
    );

    expect(prompt).toContain("image_generation_contract:");
    expect(prompt).toContain("call a connected MCP image tool");
  });

  it("keeps direct image guidance when strategy context is already present", () => {
    const rawPrompt = 'generate an image of a cool avatar of a snow leopard for "cowork os" app';
    const decoratedPrompt = `${rawPrompt}

[AGENT_STRATEGY_CONTEXT_V1]
image_generation_contract:
- Do not run analyze_image unless explicitly requested.
[/AGENT_STRATEGY_CONTEXT_V1]`;
    const route = makeRoute({
      intent: "execution",
      signals: ["image-creation-intent"],
      domain: "media",
    });
    const strategy = TaskStrategyService.derive(route, undefined, {
      title: "Create avatar",
      prompt: decoratedPrompt,
    });

    expect(strategy.qualityPasses).toBe(1);
    expect(strategy.autoReportEnabled).toBe(false);
  });

  it("allows bounded context gathering for grounded infographic requests", () => {
    const route = makeRoute({
      intent: "execution",
      signals: ["image-creation-intent"],
      domain: "media",
    });
    const strategy = TaskStrategyService.derive(route, undefined, {
      title: "Create infographic",
      prompt: "create an infographic about cowork os",
    });
    const prompt = TaskStrategyService.decoratePrompt(
      "create an infographic about cowork os",
      route,
      strategy,
    );

    expect(prompt).toContain("gather only the information needed");
    expect(prompt).toContain("call a connected MCP image tool");
    expect(prompt).not.toContain("Do not search files");
  });
});

describe("TaskStrategyService buildExecutionStrategyPrompt", () => {
  it("renders nothing for a routine execution task", () => {
    expect(
      TaskStrategyService.buildExecutionStrategyPrompt({
        taskIntent: "execution",
        executionMode: "execute",
        taskDomain: "code",
      }),
    ).toBe("");
  });

  it("renders the deep-work contract without pointing steps at checklist tools", () => {
    const prompt = TaskStrategyService.buildExecutionStrategyPrompt({
      taskIntent: "deep_work",
      deepWorkMode: true,
      executionMode: "execute",
      taskDomain: "research",
    });

    expect(prompt).toContain("TASK STRATEGY:");
    expect(prompt).toContain("scratchpad_write");
    expect(prompt).toContain("Validate deliverables against the request");
    expect(prompt).not.toContain("task_list_");
  });

  it("renders the workflow and simple image contracts", () => {
    expect(
      TaskStrategyService.buildExecutionStrategyPrompt({
        taskIntent: "workflow",
        executionMode: "execute",
        taskDomain: "general",
      }),
    ).toContain("Multi-phase workflow");
    expect(
      TaskStrategyService.buildExecutionStrategyPrompt({
        taskIntent: "execution",
        executionMode: "execute",
        taskDomain: "media",
        imageGeneration: "simple",
      }),
    ).toContain("call a connected MCP image tool");
  });

  it("only advertises the debug ingest endpoint in debug mode", () => {
    const ingestUrl = "http://127.0.0.1:4000/cowork-debug/t1/ingest?token=abc";
    expect(
      TaskStrategyService.buildExecutionStrategyPrompt({
        executionMode: "debug",
        taskDomain: "code",
        debugIngestUrl: ingestUrl,
      }),
    ).toContain(ingestUrl);
    expect(
      TaskStrategyService.buildExecutionStrategyPrompt({
        executionMode: "execute",
        taskDomain: "code",
        debugIngestUrl: ingestUrl,
      }),
    ).toBe("");
  });
});

describe("TaskStrategyService applyToAgentConfig", () => {
  it("adds llmProfileHint when no explicit model override exists", () => {
    const strategy = TaskStrategyService.derive(makeRoute({ intent: "planning" }));
    const config = TaskStrategyService.applyToAgentConfig({}, strategy);
    expect(config.llmProfileHint).toBe("strong");
  });

  it("does not keep llmProfileHint when explicit model override is present", () => {
    const strategy = TaskStrategyService.derive(makeRoute({ intent: "planning" }));
    const config = TaskStrategyService.applyToAgentConfig({ modelKey: "gpt-4o" }, strategy);
    expect(config.llmProfileHint).toBeUndefined();
  });

  it("downshifts stale execute mode for advice intent", () => {
    const route = makeRoute({ intent: "advice" });
    const strategy = TaskStrategyService.derive(route, { executionMode: "execute" });
    expect(strategy.executionMode).toBe("plan");

    const config = TaskStrategyService.applyToAgentConfig({ executionMode: "execute" }, strategy);
    expect(config.executionMode).toBe("plan");
  });

  it("keeps execute mode for chat intent so chat-like tasks still use the task pipeline", () => {
    const route = makeRoute({ intent: "chat" });
    const strategy = TaskStrategyService.derive(route, { executionMode: "execute" });
    expect(strategy.executionMode).toBe("execute");

    const config = TaskStrategyService.applyToAgentConfig({ executionMode: "execute" }, strategy);
    expect(config.executionMode).toBe("execute");
    expect(config.executionModeSource).toBe("strategy");
  });

  it("preserves explicit non-execute override for execution intent", () => {
    const route = makeRoute({ intent: "execution" });
    const strategy = TaskStrategyService.derive(route, { executionMode: "plan" });
    expect(strategy.executionMode).toBe("plan");

    const config = TaskStrategyService.applyToAgentConfig({ executionMode: "plan" }, strategy);
    expect(config.executionMode).toBe("plan");
    expect(config.executionModeSource).toBe("user");
  });

  it("keeps mixed intent in plan mode without hard execution signals", () => {
    const route = makeRoute({
      intent: "mixed",
      signals: ["strategy-language", "planning-language", "action-verb"],
    });
    const strategy = TaskStrategyService.derive(route);
    expect(strategy.executionMode).toBe("plan");
  });

  it("allows mixed intent to execute with hard execution signals", () => {
    const route = makeRoute({
      intent: "mixed",
      signals: ["action-verb", "execution-target", "path-or-command"],
    });
    const strategy = TaskStrategyService.derive(route);
    expect(strategy.executionMode).toBe("execute");
  });

  it("allows mixed intent to execute with shell troubleshooting signals", () => {
    const route = makeRoute({
      intent: "mixed",
      signals: ["planning-language", "shell-troubleshooting", "terminal-transcript"],
      domain: "operations",
    });
    const strategy = TaskStrategyService.derive(route);
    expect(strategy.executionMode).toBe("execute");
  });

  it("forces mixed intent into execute mode with artifact creation signal", () => {
    const route = makeRoute({
      intent: "mixed",
      signals: ["planning-language", "action-verb"],
    });
    const strategy = TaskStrategyService.derive(route, undefined, {
      title: "Website build",
      prompt: "Make an interactive website with timeline controls and ship the project files.",
    });
    expect(strategy.executionMode).toBe("execute");
  });

  it("does not inject maxTurns for mixed execution signals", () => {
    const route = makeRoute({
      intent: "mixed",
      complexity: "medium",
      signals: ["action-verb", "path-or-command"],
    });

    const strategy = TaskStrategyService.derive(route, undefined, {
      title: "Apply quick fix",
      prompt: "Open src/main.ts and update the config.",
    });

    expect(strategy.maxTurns).toBeUndefined();
  });

  it("does not inject maxTurns for workflow-like mixed prompts", () => {
    const route = makeRoute({
      intent: "mixed",
      complexity: "high",
      signals: ["planning-language", "action-verb"],
    });

    const strategy = TaskStrategyService.derive(route, undefined, {
      title: "Ship release patch",
      prompt:
        "Run tests, then update configuration, and then deploy the worker. Finally summarize the rollout.",
    });

    expect(strategy.maxTurns).toBeUndefined();
  });

  it("marks strategy-derived execution mode source when no override is provided", () => {
    const route = makeRoute({ intent: "execution" });
    const strategy = TaskStrategyService.derive(route);
    const config = TaskStrategyService.applyToAgentConfig({}, strategy);
    expect(config.executionMode).toBe("execute");
    expect(config.executionModeSource).toBe("strategy");
  });

  it("leaves turn budget unset by default while keeping recovery defaults", () => {
    const route = makeRoute({ intent: "execution" });
    const strategy = TaskStrategyService.derive(route);
    const config = TaskStrategyService.applyToAgentConfig({}, strategy);
    expect(config.maxTurns).toBeUndefined();
    expect(config.turnBudgetPolicy).toBeUndefined();
    expect(config.followUpAutoRecovery).toBe(true);
    expect(config.workspacePathAliasPolicy).toBe("rewrite_and_retry");
    expect(config.taskPathRootPolicy).toBe("pin_and_rewrite");
    expect(config.pathDriftRetryBudget).toBe(3);
    expect(config.suppressToolDisableOnRecoverablePathDrift).toBe(true);
    expect(config.mutationCheckpointRetryBudget).toBe(1);
  });

  it("keeps chat intent conversationMode but leaves executionMode on execute", () => {
    const route = makeRoute({ intent: "chat" });
    const strategy = TaskStrategyService.derive(route);
    expect(strategy.conversationMode).toBe("chat");
    expect(strategy.executionMode).toBe("execute");
    expect(strategy.answerFirst).toBe(false);
  });

  it("forces execute mode for build+verify+render artifact prompts without injecting maxTurns", () => {
    const route = makeRoute({
      intent: "mixed",
      complexity: "medium",
      signals: ["planning-language", "action-verb"],
    });

    const strategy = TaskStrategyService.derive(route, undefined, {
      title: "Build and verify widget artifact",
      prompt:
        "Build the widget project, verify it compiles, then render and show the canvas artifact preview.",
    });

    expect(strategy.executionMode).toBe("execute");
    expect(strategy.maxTurns).toBeUndefined();
    expect(strategy.llmProfileHint).toBe("strong");
  });

  it("forces execute mode and strong profile for build+render artifact prompts without explicit verify", () => {
    const route = makeRoute({
      intent: "execution",
      complexity: "medium",
      signals: ["action-verb"],
    });

    const strategy = TaskStrategyService.derive(route, undefined, {
      title: "Build widget and show canvas",
      prompt: "Build a macOS widget and show it in canvas.",
    });

    expect(strategy.executionMode).toBe("execute");
    expect(strategy.maxTurns).toBeUndefined();
    expect(strategy.llmProfileHint).toBe("strong");
  });

  it("preserves explicit maxTurns and hard-window policy", () => {
    const route = makeRoute({ intent: "advice" });
    const strategy = TaskStrategyService.derive(route, {
      maxTurns: 25,
      turnBudgetPolicy: "hard_window",
    });
    const config = TaskStrategyService.applyToAgentConfig(
      { maxTurns: 25, turnBudgetPolicy: "hard_window" },
      strategy,
    );

    expect(strategy.maxTurns).toBeUndefined();
    expect(config.maxTurns).toBe(25);
    expect(config.turnBudgetPolicy).toBe("hard_window");
  });

  it("escalates llm profile from cheap to strong for low-progress mutation-heavy artifact retries", () => {
    const route = makeRoute({
      intent: "execution",
      complexity: "medium",
      signals: ["action-verb", "path-or-command"],
    });

    const strategy = TaskStrategyService.derive(route, undefined, {
      title: "Retry artifact generation",
      prompt:
        "Create and render a canvas artifact in artifacts/system-metrics-widget-preview.html and verify it updates.",
      lastProgressScore: 0.1,
    });

    expect(strategy.llmProfileHint).toBe("strong");
  });

  it("never grants command approval or autonomy from the prompt's wording", () => {
    const prompt =
      "Build the page from scratch, but ask me before you run, install or delete anything";
    const route = IntentRouter.route("", prompt);
    expect(route.intent).toBe("deep_work");

    const strategy = TaskStrategyService.derive(route, undefined, { prompt });
    const config = TaskStrategyService.applyToAgentConfig(undefined, strategy);

    expect(config.deepWorkMode).toBe(true);
    expect(config.autonomousMode).toBeUndefined();
    expect(config.autoApproveTypes).toBeUndefined();
  });

  it("keeps autonomy the user or an operator policy set on a deep-work task", () => {
    const strategy = TaskStrategyService.derive(makeRoute({ intent: "deep_work" }));
    const config = TaskStrategyService.applyToAgentConfig(
      { autonomousMode: true, autoApproveTypes: ["run_command"] },
      strategy,
    );

    expect(config.autonomousMode).toBe(true);
    expect(config.autoApproveTypes).toEqual(["run_command"]);
  });

  it("applies research workflow defaults when researchWorkflow.enabled", () => {
    const route = makeRoute({ intent: "chat" });
    const strategy = TaskStrategyService.derive(route);
    const config = TaskStrategyService.applyToAgentConfig(
      {
        researchWorkflow: { enabled: true, emitSemanticProgress: true },
      },
      strategy,
    );
    expect(config.qualityPasses).toBe(3);
    expect(config.deepWorkMode).toBe(true);
    expect(config.autoReportEnabled).toBe(true);
    expect(config.progressJournalEnabled).toBe(true);
    expect(config.taskDomain).toBe("research");
    expect(config.capabilityHint).toBe("research");
    expect(config.researchWorkflow?.emitSemanticProgress).toBe(true);
    expect(config.verificationAgent).toBe(true);
  });

  it("uses strong profile for debug execution mode", () => {
    const profile = TaskStrategyService.deriveLlmProfile(
      { executionMode: "debug", preflightRequired: false },
      { intent: "execution" },
    );
    expect(profile).toBe("strong");
  });

  it("includes debug_contract when strategy execution mode is debug", () => {
    const route = makeRoute({ intent: "execution" });
    const strategy = TaskStrategyService.derive(route, { executionMode: "debug" });
    expect(strategy.executionMode).toBe("debug");
    const decorated = TaskStrategyService.decoratePrompt("Find the race", route, strategy);
    expect(decorated).toContain("debug_contract:");
    expect(decorated).toContain("cowork-debug");
  });

  it.each(["advice", "planning"])(
    "offers diagrams for %s, which needs no other action",
    (intent) => {
      expect(TaskStrategyService.getRelevantToolSet(intent).has("create_diagram")).toBe(true);
    },
  );
});
