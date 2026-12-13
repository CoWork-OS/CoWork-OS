import { describe, expect, it, vi } from "vitest";
import { TaskExecutor } from "../executor";

describe("TaskExecutor tool allow-list semantics", () => {
  function reviewExecutor(agentConfig: Record<string, unknown> = {}, policy: unknown = null) {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = { id: "test", agentConfig };
    executor.agentPolicyConfig = policy;
    executor.getToolPolicyContext = () => ({});
    executor.toolRegistry = { canReviewLocalArtifact: vi.fn(async () => true) };
    return executor;
  }
  it.each([
    { allowedTools: ["write_file"] },
    { allowedTools: [] },
    { allowedTools: ["write_file", "read_file"] },
    { toolRestrictions: ["*"] },
    { toolRestrictions: ["get_file_info"] },
    { allowedTools: ["*"], toolRestrictions: ["read_file"] },
  ])("does not grant automated artifact reads beyond the active task %o", async (config) => {
    const executor = reviewExecutor(config);
    expect(await executor.authorizeArtifactReview("order.csv")).toBe(false);
    expect(executor.toolRegistry.canReviewLocalArtifact).not.toHaveBeenCalled();
  });
  it.each([
    { toolDenylist: ["read_file"] },
    { toolDenylist: [], toolAllowlist: ["write_file"] },
    {
      toolDenylist: [],
      hooks: { on_pre_tool_use: [{ whenTool: "get_file_info", action: "block_with_feedback" }] },
    },
  ])("respects agent read restrictions %o", async (policy) => {
    const executor = reviewExecutor({ allowedTools: ["*"] }, policy);
    expect(await executor.authorizeArtifactReview("order.csv")).toBe(false);
    expect(executor.toolRegistry.canReviewLocalArtifact).not.toHaveBeenCalled();
  });
  it.each([["*"], ["write_file", "read_file", "get_file_info"]])(
    "still checks per-file permission for allowed reads %s",
    async (...allowedTools) => {
      const executor = reviewExecutor({ allowedTools });
      expect(await executor.authorizeArtifactReview("order.csv")).toBe(true);
      expect(executor.toolRegistry.canReviewLocalArtifact).toHaveBeenCalledWith("order.csv", {});
    },
  );

  function nativeGuiPreflight(guest: boolean) {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = { title: "Build dashboard", agentConfig: {} };
    executor.getExecutionTaskPrompt = () => "Verify the dashboard in the guest browser";
    executor.isCodeFirstUiTask = () => false;
    executor.getCurrentStepNativeGuiGuard = () => ({
      nativeGuiIntent: true,
      explicitShellIntent: false,
      explicitAppleScriptIntent: false,
    });
    executor.toolRegistry = { isTaskComputerSelected: () => guest };
    executor.getEffectiveTaskDomain = () => "code";
    executor.sanitizeFallbackInstruction = (text: string) => text;
    executor.emitEvent = vi.fn();
    return executor;
  }

  it("lets a guest command start its web server even when the step includes GUI work", () => {
    const executor = nativeGuiPreflight(true);
    expect(
      executor.applyPreToolUsePolicyHook({
        toolName: "run_command",
        input: { command: "python3 -m http.server 8765 --bind 127.0.0.1" },
      }),
    ).toEqual({});
  });

  it("keeps the native GUI guard on host commands despite model-supplied guest claims", () => {
    const executor = nativeGuiPreflight(false);
    const result = executor.applyPreToolUsePolicyHook({
      toolName: "run_command",
      input: { command: "pwd", guest: true },
    });
    expect(result.blockedResult.error).toMatch(/Native GUI step detected/);
  });

  it("still applies explicit pre-tool policy denials to guest commands", () => {
    const executor = nativeGuiPreflight(true);
    executor.agentPolicyConfig = {
      hooks: {
        on_pre_tool_use: [
          {
            whenTool: "run_command",
            action: "block_with_feedback",
            feedback: "Commands denied by policy",
          },
        ],
      },
    };
    const result = executor.applyPreToolUsePolicyHook({
      toolName: "run_command",
      input: { command: "pwd" },
    });
    expect(result.blockedResult.error).toBe("Commands denied by policy");
  });

  it("does not exempt host AppleScript when a task computer is selected", () => {
    const executor = nativeGuiPreflight(true);
    const result = executor.applyPreToolUsePolicyHook({ toolName: "run_applescript", input: {} });
    expect(result.blockedResult.error).toMatch(/Native GUI step detected/);
  });

  it("retains guest commands and recovery tools when task-computer work mentions a desktop", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      title: "Open Calculator",
      prompt: "Open Calculator on the task computer",
      agentConfig: {},
    };
    executor.toolRegistry = { isTaskComputerSelected: () => true };
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");
    const allowed = executor.buildStepToolAllowlist(
      { requiredTools: new Set() },
      "mutation_required",
      "general",
      "Open Calculator and create the result",
    );
    for (const name of ["run_command", "computer_environment", "process_output", "stop_process"])
      expect(allowed.has(name)).toBe(true);
  });
  it("offers process_output and stop_process wherever run_command is offered", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = { title: "Start the dev server", prompt: "Run the build", agentConfig: {} };
    executor.toolRegistry = { isTaskComputerSelected: () => false };
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");
    for (const kind of ["analysis", "mutation_required", "verification"] as const) {
      const allowed = executor.buildStepToolAllowlist(
        { requiredTools: new Set() },
        kind,
        "code",
        "Start the dev server in the background and check its output",
      );
      expect(allowed.has("run_command")).toBe(true);
      expect(allowed.has("process_output")).toBe(true);
      expect(allowed.has("stop_process")).toBe(true);
    }
    // A native GUI step without explicit shell intent drops run_command and its helpers.
    const gui = executor.buildStepToolAllowlist(
      { requiredTools: new Set() },
      "mutation_required",
      "general",
      "Open Calculator and press the buttons",
      "Open Calculator on this Mac and press the buttons",
    );
    expect(gui.has("run_command")).toBe(false);
    expect(gui.has("process_output")).toBe(false);
  });

  it("keeps phone tools and the durable gateway together for Android steps", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = { agentConfig: {} };
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");
    const allowed = executor.buildStepToolAllowlist(
      { requiredTools: new Set() },
      "mutation_required",
      "general",
      "Open Settings",
      "Open Settings on my Android phone",
    );
    for (const name of [
      "application_operation",
      "android_phone_devices",
      "android_phone_observe",
      "android_phone_authorize",
      "android_phone_dispatch",
      "android_phone_readback",
    ])
      expect(allowed.has(name), name).toBe(true);
  });
  function createExecutor(allowedTools?: string[]) {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = { agentConfig: { allowedTools } };
    executor.toolRegistry = {
      getTools: vi
        .fn()
        .mockReturnValue([
          { name: "read_file" },
          { name: "write_file" },
          { name: "canvas_push" },
          { name: "create_diagram" },
          { name: "generate_video" },
          { name: "get_video_generation_job" },
        ]),
    };
    executor.toolFailureTracker = {
      getDisabledTools: vi.fn().mockReturnValue([]),
    };
    executor.isVisualCanvasTask = vi.fn().mockReturnValue(false);
    executor.isCanvasTool = vi.fn((toolName: string) => toolName.startsWith("canvas_"));
    executor.workspace = { permissions: { shell: true } };
    executor.logTag = "[Executor:test]";
    return executor;
  }

  it("treats an explicitly configured empty allow-list as deny-all", () => {
    const executor = createExecutor([]);
    const availableTools = (executor as Any).getAvailableTools();

    expect(availableTools).toEqual([]);
    expect((executor as Any).isToolRestrictedByPolicy("read_file")).toBe(true);
  });

  it("does not enforce allow-list when it is not configured", () => {
    const executor = createExecutor(undefined);
    const availableTools = (executor as Any).getAvailableTools();

    expect(availableTools).toEqual([
      { name: "read_file" },
      { name: "write_file" },
      { name: "create_diagram" },
      { name: "generate_video" },
      { name: "get_video_generation_job" },
    ]);
    expect((executor as Any).isToolRestrictedByPolicy("read_file")).toBe(false);
  });

  it("keeps context tools for a standalone bot whose startup prohibits delegation", () => {
    const executor = createExecutor();
    executor.task = {
      id: "bot-context",
      title: "Private Coordinator",
      prompt: "Start chatting with Private Coordinator",
      agentConfig: {
        botConversation: true,
        conversationMode: "task",
        executionMode: "execute",
        taskIntent: "execution",
        taskDomain: "research",
      },
    };
    executor.lastUserMessage =
      "Run STARTUP. Identify available sources and missing access. Do not create\nschedules, delegate work, or launch project tasks yet.";
    executor.daemon = { logEvent: vi.fn() };

    expect(executor.getAvailableTools().map((tool: Any) => tool.name)).toContain("read_file");
  });

  it("routes the current turn independently of an earlier delegation request", () => {
    const executor = createExecutor();
    executor.task = {
      id: "bot-context",
      title: "Delegate research",
      prompt: "Delegate research to another bot.",
      agentConfig: { botConversation: true, executionMode: "execute", taskIntent: "execution" },
    };
    executor.lastUserMessage = "Read my notes yourself and give a sourced answer.";
    executor.userAuthoredTaskText = executor.task.prompt;
    executor.lastUserTypedText = executor.lastUserMessage;
    executor.daemon = { logEvent: vi.fn() };
    expect(executor.getAvailableTools().map((tool: Any) => tool.name)).toContain("read_file");
    expect(executor.hasExplicitBotTeamDelegationRequest("Delegate work to a teammate")).toBe(false);
    executor.lastUserMessage = "Please delegate this research to another bot.";
    executor.lastUserTypedText = "";
    expect(executor.hasExplicitBotTeamDelegationRequest()).toBe(false);
    executor.lastUserTypedText = executor.lastUserMessage;
    expect(executor.hasExplicitBotTeamDelegationRequest()).toBe(true);
  });

  it("does not recurse through getAvailableTools when resolving via tool hints", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("plan");
    executor.normalizeToolName = vi.fn((name: string) => ({ name }));
    executor.toolRegistry = {
      getTools: vi.fn().mockReturnValue([{ name: "custom_picker" }]),
    };
    executor.getAvailableTools = vi.fn(() => {
      throw new Error("getAvailableTools should not be called");
    });

    const requiredTools = (executor as Any).extractRequiredToolsFromStepDescription(
      "Ask clarifying questions via custom_picker before drafting.",
    ) as Set<string>;

    expect(requiredTools.has("custom_picker")).toBe(true);
    expect(executor.getAvailableTools).not.toHaveBeenCalled();
  });

  it("chat-intent tasks in execute mode use the standard analysis allowlist", () => {
    // Chat tasks no longer get a special empty allowlist — they receive the full
    // analysis toolset so that scratchpad, text analysis, and search tools work
    // during inline answer delivery.
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      agentConfig: {
        taskIntent: "chat",
      },
    };
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");

    const allowlist = (TaskExecutor as Any).prototype.buildStepToolAllowlist.call(
      executor,
      { requiredTools: new Set<string>() },
      "analysis",
      "general",
    );

    // Standard analysis tools are present for chat tasks.
    expect(allowlist.has("scratchpad_write")).toBe(true);
    expect(allowlist.has("count_text")).toBe(true);
    expect(allowlist.has("text_metrics")).toBe(true);
    expect(allowlist.size).toBeGreaterThan(0);
  });

  it("keeps memory recall and memory_remember in every plan-step allowlist", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = { agentConfig: {} };
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");

    for (const stepKind of ["analysis", "mutation_required", "verification"] as const) {
      const allowlist = (TaskExecutor as Any).prototype.buildStepToolAllowlist.call(
        executor,
        { requiredTools: new Set<string>() },
        stepKind,
        "code",
        "Update the config loader",
      ) as Set<string>;
      for (const tool of ["memory_recall", "context_recall", "memory_remember"]) {
        expect(allowlist.has(tool), `${stepKind}: ${tool}`).toBe(true);
      }
      // Retired memory tool names are not allowlisted.
      for (const tool of ["search_memories", "search_sessions", "context_grep"]) {
        expect(allowlist.has(tool), `${stepKind}: ${tool}`).toBe(false);
      }
      // memory_forget deletes (and asks first), so it stays step-scoped.
      expect(allowlist.has("memory_forget"), `${stepKind}: memory_forget`).toBe(false);
    }
  });

  it("keeps selected Gmail integration tools in step-scoped analysis allowlists", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      title: "@Gmail show my last received email",
      agentConfig: {
        integrationMentions: [
          {
            id: "builtin:gmail",
            label: "Gmail",
            providerKey: "google-workspace:gmail",
            tools: ["gmail_search_emails", "gmail_batch_read_email", "gmail_action"],
          },
        ],
      },
    };

    const allowlist = (TaskExecutor as Any).prototype.buildStepToolAllowlist.call(
      executor,
      { requiredTools: new Set<string>() },
      "analysis",
      "general",
      "Access Gmail through the connected Gmail integration.",
    );

    expect(allowlist.has("gmail_search_emails")).toBe(true);
    expect(allowlist.has("gmail_batch_read_email")).toBe(true);
    expect(allowlist.has("gmail_read_email_thread")).toBe(true);
    expect(allowlist.has("gmail_action")).toBe(true);
  });

  it("keeps local channel history tools available for WhatsApp message steps", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      title: "Summarize my WhatsApp messages",
      prompt: "Check my WhatsApp messages and summarize them.",
      agentConfig: { taskIntent: "execution" },
    };
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");

    const allowlist = (TaskExecutor as Any).prototype.buildStepToolAllowlist.call(
      executor,
      { requiredTools: new Set<string>() },
      "analysis",
      "general",
      "Access WhatsApp through the connected message channel and review the requested messages.",
    );

    expect(allowlist.has("channel_list_chats")).toBe(true);
    expect(allowlist.has("channel_history")).toBe(true);
  });

  it("offers session_read to steps whose text links a session", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = { title: "Go on", prompt: "Go on", agentConfig: { taskIntent: "execution" } };
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");
    const build = (text: string) =>
      (TaskExecutor as Any).prototype.buildStepToolAllowlist.call(
        executor,
        { requiredTools: new Set<string>() },
        "analysis",
        "general",
        text,
      );
    expect(
      build(
        "Continue from [Fix the login bug](cowork://tasks/0b8f6a52-6f0e-4c4f-9a59-1d2a3b4c5d6e)",
      ).has("session_read"),
    ).toBe(true);
    expect(build("Fix the login bug").has("session_read")).toBe(false);
  });

  it("offers the secret request tool to steps that call an API", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      title: "Issues",
      prompt: "List my issues",
      agentConfig: { taskIntent: "execution" },
    };
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");
    const build = (text: string) =>
      (TaskExecutor as Any).prototype.buildStepToolAllowlist.call(
        executor,
        { requiredTools: new Set<string>() },
        "analysis",
        "general",
        text,
      );
    expect(build("Call the GitHub API with my token").has("request_protected_credential")).toBe(
      true,
    );
    expect(build("Summarise the README").has("request_protected_credential")).toBe(false);
  });

  it("keeps the meeting transcript tools in every step of a notes task", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      title: "Notes: Meeting recording, 30 Nov 2026, 14:05",
      prompt: "Write notes for the meeting. Read its transcript with meeting_artifact_get.",
      agentConfig: { taskIntent: "execution" },
    };
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");
    const allowlist = (TaskExecutor as Any).prototype.buildStepToolAllowlist.call(
      executor,
      { requiredTools: new Set<string>() },
      "mutation_required",
      "general",
      "Notes: Meeting recording\nWrite notes for the meeting. Read its transcript with meeting_artifact_get.",
    );
    expect(allowlist.has("meeting_artifact_get")).toBe(true);
    expect(allowlist.has("meeting_artifacts_list")).toBe(true);

    const other = (TaskExecutor as Any).prototype.buildStepToolAllowlist.call(
      executor,
      { requiredTools: new Set<string>() },
      "analysis",
      "general",
      "Fix the login bug",
    );
    expect(other.has("meeting_artifact_get")).toBe(false);
  });

  it("ignores unrecognized integration mention tool names in step-scoped allowlists", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      title: "@Gmail show my last received email",
      agentConfig: {
        integrationMentions: [
          {
            id: "builtin:gmail",
            label: "Gmail",
            providerKey: "google-workspace:gmail",
            tools: ["gmail_search_emails", "run_command"],
          },
        ],
      },
    };

    const allowlist = (TaskExecutor as Any).prototype.buildStepToolAllowlist.call(
      executor,
      { requiredTools: new Set<string>() },
      "analysis",
      "general",
      "Access Gmail through the connected Gmail integration.",
    );

    expect(allowlist.has("gmail_search_emails")).toBe(true);
    expect(allowlist.has("run_command")).toBe(true);
    const mentionedTools = (TaskExecutor as Any).prototype.getIntegrationMentionToolAllowlist.call(
      executor,
    );
    expect(mentionedTools.has("gmail_search_emails")).toBe(true);
    expect(mentionedTools.has("run_command")).toBe(false);
  });

  it("adds native desktop GUI tools for calculator-style steps", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      title: "Open Calculator",
      prompt: "Open Calculator and show me the 159th Fibonacci number.",
      agentConfig: {
        taskIntent: "execution",
      },
    };
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");

    const allowlist = (TaskExecutor as Any).prototype.buildStepToolAllowlist.call(
      executor,
      { requiredTools: new Set<string>() },
      "mutation_required",
      "general",
      "Open Calculator and clear any existing value so the display starts from a clean state.",
    );

    expect(allowlist.has("open_application")).toBe(true);
    expect(allowlist.has("screenshot")).toBe(true);
    expect(allowlist.has("click")).toBe(true);
    expect(allowlist.has("type_text")).toBe(true);
    expect(allowlist.has("keypress")).toBe(true);
    expect(allowlist.has("move_mouse")).toBe(true);
    expect(allowlist.has("run_command")).toBe(false);
    expect(allowlist.has("run_applescript")).toBe(false);
  });

  it("keeps run_command available for terminal-style native steps with explicit shell intent", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      title: "Open Terminal",
      prompt: "Open Terminal and run git status.",
      agentConfig: {
        taskIntent: "execution",
      },
    };
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");

    const allowlist = (TaskExecutor as Any).prototype.buildStepToolAllowlist.call(
      executor,
      { requiredTools: new Set<string>() },
      "analysis",
      "operations",
      "Open Terminal and run git status in the current repo.",
    );

    expect(allowlist.has("run_command")).toBe(true);
  });

  it("keeps Python data analysis on the command lane instead of desktop computer use", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      title: "Review expenses.csv and create summary.md",
      prompt: "Use Python for the calculations, create summary.md, and do not modify expenses.csv.",
      agentConfig: {
        taskIntent: "execution",
      },
    };
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");

    const allowlist = (TaskExecutor as Any).prototype.buildStepToolAllowlist.call(
      executor,
      { requiredTools: new Set<string>() },
      "analysis",
      "general",
      "Use Python to parse the CSV and calculate totals before creating the summary.",
    );

    expect(allowlist.has("run_command")).toBe(true);
    expect(allowlist.has("open_application")).toBe(false);
    expect(allowlist.has("screenshot")).toBe(false);
    expect(allowlist.has("keypress")).toBe(false);
  });

  it("includes parse_document but not read_pdf_visual for ordinary PDF reading steps", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      title: "PDF summary",
      prompt: "Read the attached PDF and summarize its philosophy.",
      agentConfig: {
        taskIntent: "execution",
      },
    };
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");

    const allowlist = (TaskExecutor as Any).prototype.buildStepToolAllowlist.call(
      executor,
      { requiredTools: new Set<string>() },
      "analysis",
      "writing",
      "Read the attached PDF and summarize the argument in Turkish.",
    );

    expect(allowlist.has("parse_document")).toBe(true);
    expect(allowlist.has("read_pdf_visual")).toBe(false);
  });

  it("keeps parse_document available for attached PDF question-answering", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      title: "PDF Q&A",
      prompt:
        "Based on the attached PDF at .cowork/uploads/123/report.pdf, answer what the contract says about renewal.",
      agentConfig: {
        taskIntent: "execution",
      },
    };
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");

    const allowlist = (TaskExecutor as Any).prototype.buildStepToolAllowlist.call(
      executor,
      { requiredTools: new Set<string>() },
      "analysis",
      "writing",
      "Answer the user's question from the attached PDF content.",
    );

    expect(allowlist.has("parse_document")).toBe(true);
    expect(allowlist.has("read_pdf_visual")).toBe(false);
  });

  it("recognizes Turkish document review steps as read-only analysis", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;

    expect(
      (executor as Any).isReadOnlyDocumentAnalysisStepDescription(
        "Metni bölüm bölüm oku ve karakter tutarlılığını incele.",
      ),
    ).toBe(true);
    expect(
      (executor as Any).isReadOnlyDocumentAnalysisStepDescription(
        "İnceleme sonuçlarını yeni bir DOCX dosyasına yaz ve kaydet.",
      ),
    ).toBe(false);
  });

  it("adds read_pdf_visual only for explicit PDF layout analysis steps", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      title: "PDF layout review",
      prompt: "Review the scanned PDF layout.",
      agentConfig: {
        taskIntent: "execution",
      },
    };
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");

    const allowlist = (TaskExecutor as Any).prototype.buildStepToolAllowlist.call(
      executor,
      { requiredTools: new Set<string>() },
      "analysis",
      "writing",
      "Inspect this PDF layout, formatting, and scanned page appearance.",
    );

    expect(allowlist.has("read_pdf_visual")).toBe(true);
  });

  it("infers create_diagram for inline diagram steps", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");
    executor.normalizeToolName = vi.fn((name: string) => ({ name }));
    executor.toolRegistry = {
      getTools: vi.fn().mockReturnValue([{ name: "create_diagram" }]),
    };

    const requiredTools = (executor as Any).extractRequiredToolsFromStepDescription(
      "Create a Mermaid flowchart showing the CI/CD pipeline stages.",
    ) as Set<string>;

    expect(requiredTools.has("create_diagram")).toBe(true);
  });

  it("infers generate_video for steps that explicitly call the video generation tool", () => {
    const executor = createExecutor();
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");
    executor.normalizeToolName = vi.fn((name: string) => ({ name }));

    const requiredTools = (executor as Any).extractRequiredToolsFromStepDescription(
      "Call the video generation tool with the armadillo prompt and capture the returned job ID or output reference.",
    ) as Set<string>;

    expect(requiredTools.has("generate_video")).toBe(true);
  });

  it("does not infer generate_video for local ffmpeg video inspection steps", () => {
    const executor = createExecutor();
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");
    executor.normalizeToolName = vi.fn((name: string) => ({ name }));

    const requiredTools = (executor as Any).extractRequiredToolsFromStepDescription(
      "Use ffprobe/ffmpeg to read each video's duration.",
    ) as Set<string>;

    expect(requiredTools.has("generate_video")).toBe(false);
    expect(requiredTools.has("run_command")).toBe(true);
  });

  it("infers get_video_generation_job for polling steps", () => {
    const executor = createExecutor();
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");
    executor.normalizeToolName = vi.fn((name: string) => ({ name }));

    const requiredTools = (executor as Any).extractRequiredToolsFromStepDescription(
      "If the generation is asynchronous, poll the job status until it reaches succeeded, then save the generated video asset to outputs/armadillo.mp4.",
    ) as Set<string>;

    expect(requiredTools.has("get_video_generation_job")).toBe(true);
  });

  it("treats pure video job submission steps as non-write steps without forcing write_file", () => {
    const executor = createExecutor();
    executor.agentPolicyConfig = null;
    executor.workspace = { path: process.cwd() };
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");

    const step = {
      id: "video-step",
      description:
        "Call the video generation tool with the armadillo prompt and capture the returned job ID or output reference.",
      kind: "primary",
      status: "pending",
    };

    const contract = (executor as Any).resolveStepExecutionContract(step);

    expect(contract.mode).toBe("analysis_only");
    expect(Array.from(contract.requiredTools)).toContain("generate_video");
    expect(Array.from(contract.requiredTools)).not.toContain("write_file");
  });

  it("treats video polling steps that save the final asset as mutation-required without forcing write_file", () => {
    const executor = createExecutor();
    executor.agentPolicyConfig = null;
    executor.workspace = { path: process.cwd() };
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");

    const step = {
      id: "video-poll-step",
      description:
        "If the generation is asynchronous, poll the job until it succeeds, then save the generated video asset to outputs/armadillo.mp4.",
      kind: "primary",
      status: "pending",
    };

    const contract = (executor as Any).resolveStepExecutionContract(step);

    expect(contract.mode).toBe("mutation_required");
    expect(Array.from(contract.requiredTools)).toContain("get_video_generation_job");
    expect(Array.from(contract.requiredTools)).not.toContain("write_file");
  });

  it("promotes a single-step research report task to mutation-required when the task prompt asks for a report artifact", () => {
    const executor = createExecutor();
    executor.agentPolicyConfig = null;
    executor.workspace = { path: process.cwd() };
    executor.task = {
      title: "Daily AI Agent Trends Research",
      prompt:
        "Research the latest trends in AI agents from the last 1 day and summarize findings. Search for AI agent trends across Reddit, X, and tech news sources. Compile and summarize the key findings, trends, and notable developments into a comprehensive report.",
      agentConfig: {},
    };

    const step = {
      id: "research-report",
      description:
        "I'll research the latest AI agent trends from the last 24 hours. Let me first check the existing report format from previous days to maintain consistency, then execute the research.",
      kind: "primary",
      status: "pending",
    };

    executor.plan = {
      description: "Plan",
      steps: [step],
    };

    const contract = (executor as Any).resolveStepExecutionContract(step);

    expect(contract.requiresArtifactEvidence).toBe(true);
    expect(contract.mode).toBe("mutation_required");
  });
});
