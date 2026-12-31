import { beforeEach, describe, expect, it, vi } from "vitest";

const rankModelInvocableSkillsForQuery = vi.fn();
const listSkills = vi.fn();
const getSkill = vi.fn();
const listModelInvocableSkills = vi.fn();

vi.mock("../custom-skill-loader", () => ({
  getCustomSkillLoader: () => ({
    forWorkspace() {
      return this;
    },
    rankModelInvocableSkillsForQuery,
    listSkills,
    getSkill,
    listModelInvocableSkills,
  }),
}));

import { TaskExecutor } from "../executor";

describe("TaskExecutor skill shortlist routing", () => {
  function createExecutor(prompt: string, taskOverrides: Any = {}) {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    const resolvedInvocations = new Map<string, Any>();
    let pending: Any = null;
    let primaryHandled = false;
    const runtime = {
      getPendingSkillParameterCollection: vi.fn(() => (pending ? { ...pending } : null)),
      setPendingSkillParameterCollection: vi.fn((next: Any) => {
        pending = next ? { ...next } : null;
        return pending ? { ...pending } : null;
      }),
      markPrimarySlashCommandHandled: vi.fn(() => {
        primaryHandled = true;
      }),
      hasHandledPrimarySlashCommand: vi.fn(() => primaryHandled),
      get pending() {
        return pending;
      },
    };

    executor.task = {
      id: "task-skill-route-1",
      title: "Routing test",
      prompt,
      rawPrompt: taskOverrides.rawPrompt ?? prompt,
      userPrompt: taskOverrides.userPrompt ?? prompt,
      createdAt: Date.now() - 1000,
      ...taskOverrides,
    };
    executor.appliedSkills = [];
    executor.taskContextNotes = [];
    executor.workspace = {
      id: "workspace-1",
      name: "Workspace",
      path: "/tmp/workspace",
      createdAt: Date.now() - 1000,
      permissions: {
        read: true,
        write: true,
        delete: false,
        shell: true,
        network: false,
        unrestrictedFileAccess: false,
      },
      isTemp: false,
    };
    executor.emitEvent = vi.fn();
    executor.appendConversationHistory = vi.fn();
    executor.saveConversationSnapshot = vi.fn();
    executor.daemon = {
      updateTask: vi.fn(),
    };
    executor.getSessionRuntime = vi.fn(() => runtime);
    executor.getAvailableTools = vi.fn(() => [{ name: "Skill" }]);
    executor.toolRegistry = {
      executeTool: vi.fn(async (_name: string, _input: Any) => {
        throw new Error("Unexpected tool execution");
      }),
      takeResolvedSkillInvocation: vi.fn((invocationId: string) => {
        const resolved = resolvedInvocations.get(invocationId) || null;
        resolvedInvocations.delete(invocationId);
        return resolved;
      }),
    };
    executor.__resolvedInvocations = resolvedInvocations;
    executor.__runtime = runtime;

    return executor as TaskExecutor & {
      emitEvent: ReturnType<typeof vi.fn>;
      appendConversationHistory: ReturnType<typeof vi.fn>;
      saveConversationSnapshot: ReturnType<typeof vi.fn>;
      daemon: {
        updateTask: ReturnType<typeof vi.fn>;
      };
      getSessionRuntime: ReturnType<typeof vi.fn>;
      getAvailableTools: ReturnType<typeof vi.fn>;
      toolRegistry: {
        executeTool: ReturnType<typeof vi.fn>;
        takeResolvedSkillInvocation: ReturnType<typeof vi.fn>;
      };
      __resolvedInvocations: Map<string, Any>;
      __runtime: typeof runtime;
    };
  }

  beforeEach(() => {
    rankModelInvocableSkillsForQuery.mockReset();
    listSkills.mockReset();
    getSkill.mockReset();
    listModelInvocableSkills.mockReset();
    listSkills.mockReturnValue([]);
    listModelInvocableSkills.mockReturnValue([]);
    getSkill.mockReturnValue(undefined);
  });

  it("ranks candidate skills for planning but does not auto-apply them", async () => {
    rankModelInvocableSkillsForQuery.mockReturnValue([
      {
        skill: {
          id: "codex-cli",
          name: "Codex CLI Agent",
          description: "Review a PR with Codex CLI.",
          metadata: { routing: { useWhen: "Use when a coding task needs Codex." } },
        },
        score: 0.93,
      },
      {
        skill: {
          id: "code-review",
          name: "Code Review",
          description: "Review a code change.",
          metadata: { routing: { useWhen: "Use when reviewing code." } },
        },
        score: 0.61,
      },
    ]);

    const prompt = "We need to review PR #55 on cowork os repo. Spin up Codex to review it.";
    const executor = createExecutor(prompt);

    const handled = await (
      TaskExecutor as Any
    ).prototype.maybeHandleHighConfidenceSkillRouting.call(executor);

    expect(handled).toBe(false);
    expect(executor.toolRegistry.executeTool).not.toHaveBeenCalled();
    expect(executor.task.prompt).toBe(prompt);
    expect(executor.emitEvent).toHaveBeenCalledWith(
      "skill_candidates_ranked",
      expect.objectContaining({
        candidates: expect.arrayContaining([
          expect.objectContaining({
            skillId: "codex-cli",
            score: 0.93,
          }),
        ]),
      }),
    );
  });

  it("does not let quoted pasted text hijack the task into a skill", async () => {
    rankModelInvocableSkillsForQuery.mockReturnValue([
      {
        skill: {
          id: "frontend",
          name: "Frontend",
          description: "Implement frontend work.",
          metadata: { routing: { useWhen: "Use for UI implementation tasks." } },
        },
        score: 0.21,
      },
    ]);

    const prompt = [
      "Summarize Karpathy's post and extract the repo names he mentioned.",
      "",
      'Pasted text: I use Obsidian as the IDE "frontend" for most notes.',
    ].join("\n");
    const executor = createExecutor(prompt);

    const handled = await (
      TaskExecutor as Any
    ).prototype.maybeHandleHighConfidenceSkillRouting.call(executor);

    expect(handled).toBe(false);
    expect(executor.toolRegistry.executeTool).not.toHaveBeenCalled();
    expect(executor.task.prompt).toBe(prompt);
    expect(executor.emitEvent).toHaveBeenCalledWith(
      "skill_candidates_ranked",
      expect.objectContaining({
        candidates: expect.any(Array),
      }),
    );
  });

  it.each([
    ["gemini", "Gemini", "Do not use Gemini. The Gemini skill requires a key."],
    [
      "codex-cli",
      "Codex CLI Agent",
      "Do not use the codex-cli skill. The codex-cli skill is unavailable.",
    ],
    [
      "codex-cli",
      "Codex CLI Agent",
      "Do not use codex-cli. The Codex CLI Agent skill requires a key.",
    ],
    ["gemini", "Gemini", "Use Gemini to summarize this text. Actually do not use Gemini."],
    [
      "codex-cli",
      "Codex CLI Agent",
      "Use Codex CLI Agent to summarize this text. Actually do not use codex-cli.",
    ],
  ])(
    "does not auto-apply an excluded skill from a descriptive mention: %s",
    async (id, name, prompt) => {
      listSkills.mockReturnValue([{ id, name, enabled: true }]);
      const executor = createExecutor(prompt);

      const handled = await (
        TaskExecutor as Any
      ).prototype.maybeAutoApplyExplicitSkillInvocation.call(
        executor,
        prompt,
        "task",
        "the explicitly requested task skill",
      );

      expect(handled).toBe(false);
      expect(executor.toolRegistry.executeTool).not.toHaveBeenCalled();
      expect(executor.appliedSkills).toEqual([]);
    },
  );

  it("auto-applies explicitly requested skills from plain-English step text", async () => {
    listSkills.mockReturnValue([
      {
        id: "novelist",
        name: "Novelist",
        description: "Write a novel end-to-end.",
        enabled: true,
      },
    ]);

    const executor = createExecutor("Write a novel from this brief.");
    executor.currentStepId = "step-3";
    executor.toolRegistry.executeTool.mockImplementation(async (name: string, input: Any) => {
      expect(name).toBe("Skill");
      expect(input).toEqual({
        skill: "novelist",
        args: "",
        trigger: "explicit_hint",
      });
      const invocationId = "skill-invocation-1";
      executor.__resolvedInvocations.set(invocationId, {
        skillId: "novelist",
        skillName: "Novelist",
        trigger: "explicit_hint",
        args: "",
        parameters: {},
        content: "Expanded novelist instructions",
        reason: "Applied as additive skill context while preserving the original task.",
        appliedAt: Date.now(),
      });
      return {
        success: true,
        skill: "novelist",
        skill_name: "Novelist",
        skill_invocation_id: invocationId,
        message: "Loaded skill 'Novelist' for this task.",
      };
    });

    const handled = await (
      TaskExecutor as Any
    ).prototype.maybeAutoApplyExplicitSkillInvocation.call(
      executor,
      "Apply the 'novelist' skill to draft and package the novel from the approved brief.",
      "step",
      "the skill requested by step",
    );

    expect(handled).toBe(true);
    expect(executor.appliedSkills).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          skillId: "novelist",
          trigger: "explicit_hint",
          content: "Expanded novelist instructions",
        }),
      ]),
    );
    expect(executor.taskContextNotes).toEqual(
      expect.arrayContaining([
        expect.stringContaining("The explicitly requested skill 'novelist' is already active"),
      ]),
    );
  });

  it("auto-applies explicitly requested skills from the task prompt before planning", async () => {
    listSkills.mockReturnValue([
      {
        id: "novelist",
        name: "Novelist",
        description: "Write a novel end-to-end.",
        enabled: true,
      },
    ]);

    const prompt =
      "Use the novelist skill to develop, draft, revise, and package a novel from the approved brief.";
    const executor = createExecutor(prompt);
    executor.toolRegistry.executeTool.mockImplementation(async (name: string, input: Any) => {
      expect(name).toBe("Skill");
      expect(input).toEqual({
        skill: "novelist",
        args: "",
        trigger: "explicit_hint",
      });
      const invocationId = "skill-invocation-task";
      executor.__resolvedInvocations.set(invocationId, {
        skillId: "novelist",
        skillName: "Novelist",
        trigger: "explicit_hint",
        args: "",
        parameters: {},
        content: "Expanded novelist instructions",
        reason: "Applied as additive skill context while preserving the original task.",
        appliedAt: Date.now(),
      });
      return {
        success: true,
        skill: "novelist",
        skill_name: "Novelist",
        skill_invocation_id: invocationId,
        message: "Loaded skill 'Novelist' for this task.",
      };
    });

    const handled = await (
      TaskExecutor as Any
    ).prototype.maybeAutoApplyExplicitSkillInvocation.call(
      executor,
      executor.task.prompt,
      "task",
      "the explicitly requested task skill",
    );

    expect(handled).toBe(true);
    expect(executor.appliedSkills).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          skillId: "novelist",
          trigger: "explicit_hint",
        }),
      ]),
    );
  });

  it("auto-applies explicitly requested hyphenated skill ids from the task prompt", async () => {
    listSkills.mockReturnValue([
      {
        id: "imagegen-frontend-web",
        name: "Imagegen Frontend Web",
        description: "Generate frontend website section reference images.",
        enabled: true,
      },
    ]);

    const prompt =
      "Use imagegen-frontend-web skill and with that skill generate images for a website.";
    const executor = createExecutor(prompt);
    executor.toolRegistry.executeTool.mockImplementation(async (name: string, input: Any) => {
      expect(name).toBe("Skill");
      expect(input).toEqual({
        skill: "imagegen-frontend-web",
        args: "",
        trigger: "explicit_hint",
      });
      const invocationId = "skill-invocation-imagegen";
      executor.__resolvedInvocations.set(invocationId, {
        skillId: "imagegen-frontend-web",
        skillName: "Imagegen Frontend Web",
        trigger: "explicit_hint",
        args: "",
        parameters: {},
        content: "Expanded imagegen frontend web instructions",
        reason: "Applied as additive skill context while preserving the original task.",
        appliedAt: Date.now(),
      });
      return {
        success: true,
        skill: "imagegen-frontend-web",
        skill_name: "Imagegen Frontend Web",
        skill_invocation_id: invocationId,
        message: "Loaded skill 'Imagegen Frontend Web' for this task.",
      };
    });

    const handled = await (
      TaskExecutor as Any
    ).prototype.maybeAutoApplyExplicitSkillInvocation.call(
      executor,
      executor.task.prompt,
      "task",
      "the explicitly requested task skill",
    );

    expect(handled).toBe(true);
    expect(executor.appliedSkills).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          skillId: "imagegen-frontend-web",
          skillName: "Imagegen Frontend Web",
          trigger: "explicit_hint",
          content: "Expanded imagegen frontend web instructions",
        }),
      ]),
    );
  });

  it("blocks code review skill invocation in a temporary workspace", async () => {
    const executor = createExecutor("/review all uncommitted fixes");
    executor.workspace = {
      ...executor.workspace,
      id: "__temp_workspace__",
      name: "Temporary Workspace",
      isTemp: true,
    };

    await expect(
      (TaskExecutor as Any).prototype.executeSkillInvocation.call(
        executor,
        "code-reviewer",
        "all uncommitted fixes",
        "/review",
        "slash",
      ),
    ).rejects.toThrow("requires a regular workspace");

    expect(executor.toolRegistry.executeTool).not.toHaveBeenCalled();
  });

  it("deterministically routes natural research-vault prompts into llm-wiki", async () => {
    listSkills.mockReturnValue([
      {
        id: "llm-wiki",
        name: "LLM Wiki",
        description: "Build and maintain a persistent research vault.",
        enabled: true,
        parameters: [
          { name: "objective", type: "string", required: false, default: "" },
          { name: "mode", type: "string", required: false, default: "auto" },
          { name: "path", type: "string", required: false, default: "research/wiki" },
          { name: "obsidian", type: "string", required: false, default: "auto" },
        ],
      },
    ]);

    const prompt = "Build a persistent Obsidian-friendly research vault for agent memory systems.";
    const executor = createExecutor(prompt);
    executor.toolRegistry.executeTool.mockImplementation(async (name: string, input: Any) => {
      expect(name).toBe("Skill");
      expect(input).toEqual({
        skill: "llm-wiki",
        args: '"agent memory systems" --obsidian on',
        trigger: "explicit_hint",
      });
      const invocationId = "skill-invocation-llm-wiki";
      executor.__resolvedInvocations.set(invocationId, {
        skillId: "llm-wiki",
        skillName: "LLM Wiki",
        trigger: "explicit_hint",
        args: '"agent memory systems" --obsidian on',
        parameters: {
          objective: "agent memory systems",
          obsidian: "on",
        },
        content: "Expanded llm-wiki instructions",
        reason: "Applied as additive skill context while preserving the original task.",
        appliedAt: Date.now(),
      });
      return {
        success: true,
        skill: "llm-wiki",
        skill_name: "LLM Wiki",
        skill_invocation_id: invocationId,
        message: "Loaded skill 'LLM Wiki' for this task.",
      };
    });

    const handled = await (TaskExecutor as Any).prototype.maybeHandleNaturalLlmWikiPrompt.call(
      executor,
    );

    expect(handled).toBe(true);
    expect(executor.appliedSkills).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          skillId: "llm-wiki",
          trigger: "explicit_hint",
          parameters: expect.objectContaining({
            objective: "agent memory systems",
            obsidian: "on",
          }),
        }),
      ]),
    );
  });

  it("routes starter-style research-vault prompts even before the user supplies a topic", async () => {
    listSkills.mockReturnValue([
      {
        id: "llm-wiki",
        name: "LLM Wiki",
        description: "Build and maintain a persistent research vault.",
        enabled: true,
        parameters: [
          { name: "objective", type: "string", required: false, default: "" },
          { name: "mode", type: "string", required: false, default: "auto" },
          { name: "path", type: "string", required: false, default: "research/wiki" },
          { name: "obsidian", type: "string", required: false, default: "auto" },
        ],
      },
    ]);
    getSkill.mockReturnValue({
      id: "llm-wiki",
      name: "LLM Wiki",
      description: "Build and maintain a persistent research vault.",
      parameters: [
        {
          name: "objective",
          type: "string",
          description: "The topic, question, or research objective for the wiki run",
          required: false,
        },
      ],
    });

    const prompt =
      "Build a persistent Obsidian-friendly research vault in this workspace. If I have not given the topic yet, ask me for it first.";
    const executor = createExecutor(prompt);

    const handled = await (TaskExecutor as Any).prototype.maybeHandleNaturalLlmWikiPrompt.call(
      executor,
    );

    expect(handled).toBe(true);
    expect(executor.toolRegistry.executeTool).not.toHaveBeenCalled();
    expect(executor.appliedSkills).toEqual([]);
    expect(executor.__runtime.pending).toEqual(
      expect.objectContaining({
        skillId: "llm-wiki",
        skillName: "LLM Wiki",
        trigger: "explicit_hint",
        parameters: {
          obsidian: "on",
        },
        requiredParameterNames: ["objective"],
        currentParameterIndex: 0,
      }),
    );
    expect(executor.daemon.updateTask).toHaveBeenCalledWith(
      "task-skill-route-1",
      expect.objectContaining({
        status: "paused",
        awaitingUserInputReasonCode: "skill_parameters",
      }),
    );
    expect(executor.emitEvent).toHaveBeenCalledWith(
      "assistant_message",
      expect.objectContaining({
        message: expect.stringContaining("Reply with objective"),
      }),
    );
  });

  it("does not auto-apply a skill from planner tool transcript text embedded in a step", async () => {
    listSkills.mockReturnValue([
      {
        id: "twitter",
        name: "Twitter / X Writer",
        description: "Write optimized X content.",
        enabled: true,
      },
    ]);

    const executor = createExecutor("Research AI agent trends.");
    executor.currentStepId = "step-1";

    const handled = await (
      TaskExecutor as Any
    ).prototype.maybeAutoApplyExplicitSkillInvocation.call(
      executor,
      [
        "I'll create an execution plan for researching daily AI agent trends across Reddit, X, and tech news sources.",
        "<minimax:tool_call>",
        "task_list_create",
        'goal: "Complete Daily AI Agent Trends Research"',
        '{ ActiveForm: "Searching X/Twitter for AI agent trends" }',
      ].join("\n"),
      "step",
      "the skill requested by step",
    );

    expect(handled).toBe(false);
    expect(executor.toolRegistry.executeTool).not.toHaveBeenCalled();
    expect(executor.appliedSkills).toEqual([]);
  });

  it("does not auto-apply a skill from unrelated activation and skill words inside pasted content", async () => {
    listSkills.mockReturnValue([
      {
        id: "learn",
        name: "Learn",
        description: "Record a durable insight.",
        enabled: true,
        parameters: [{ name: "what", type: "string", required: true }],
      },
    ]);

    const executor = createExecutor("Summarize this article.");

    const handled = await (
      TaskExecutor as Any
    ).prototype.maybeAutoApplyExplicitSkillInvocation.call(
      executor,
      [
        "I need 3-4 diagrams to be added to this article in related places, write me text to image prompts for each so that I can create them one by one.",
        "",
        "You can swap providers, change models, or run local models.",
        "A lot of agent systems learn only from success stories.",
      ].join("\n"),
      "task",
      "the explicitly requested task skill",
    );

    expect(handled).toBe(false);
    expect(executor.toolRegistry.executeTool).not.toHaveBeenCalled();
    expect(executor.appliedSkills).toEqual([]);
  });

  it("does not auto-apply explicit skills that require mandatory parameters", async () => {
    listSkills.mockReturnValue([
      {
        id: "learn",
        name: "Learn",
        description: "Record a durable insight.",
        enabled: true,
        parameters: [{ name: "what", type: "string", required: true }],
      },
    ]);

    const executor = createExecutor("Use the learn skill for this request.");

    const handled = await (
      TaskExecutor as Any
    ).prototype.maybeAutoApplyExplicitSkillInvocation.call(
      executor,
      executor.task.prompt,
      "task",
      "the explicitly requested task skill",
    );

    expect(handled).toBe(false);
    expect(executor.toolRegistry.executeTool).not.toHaveBeenCalled();
    expect(executor.appliedSkills).toEqual([]);
  });

  it("injects a planning hint for a clear lead below 0.7 and omits contested ones", () => {
    const pack = (id: string, score: number, pluginSource?: string) => ({
      skill: {
        id,
        name: id,
        description: `Handle ${id}.`,
        metadata: pluginSource ? { pluginSource } : {},
      },
      score,
    });
    const executor = createExecutor("Add in-app purchases so players can buy a coin pack");
    const hints = (query: string) =>
      (TaskExecutor as Any).prototype.getHighConfidenceSkillHints.call(executor, query);

    rankModelInvocableSkillsForQuery.mockReturnValue([
      pack("unity:implement-in-app-purchases", 0.61, "unity"),
      pack("employment-legal-investigation-add", 0.45, "employment-legal-pack"),
    ]);
    const clear = hints(executor.task.prompt);
    expect(clear).toContain('- Skill "unity:implement-in-app-purchases"');
    expect(clear).not.toContain("employment-legal-investigation-add");
    // Below 0.7 the hint is tentative: no primed example step, and an explicit way out.
    expect(clear).toContain("Possibly relevant skills (matched on wording only");
    expect(clear).toContain("Otherwise ignore this list and plan normally.");
    expect(clear).not.toContain("Example step:");
    expect(rankModelInvocableSkillsForQuery).toHaveBeenLastCalledWith(
      executor.task.prompt,
      expect.not.objectContaining({ limit: expect.anything() }),
    );
    expect(executor.emitEvent).toHaveBeenCalledWith(
      "log",
      expect.objectContaining({
        message: "[skill-routing] planning hints: clear_lead",
        strength: "tentative",
        hintedSkillIds: ["unity:implement-in-app-purchases"],
      }),
    );

    rankModelInvocableSkillsForQuery.mockReturnValue([
      pack("unity:optimize-web", 0.57, "unity"),
      pack("unity:implement-in-app-purchases", 0.56, "unity"),
      pack("web-research-plus", 0.52, "web-search-plus"),
    ]);
    expect(hints("Set up Stripe checkout for my web store")).toBe("");

    rankModelInvocableSkillsForQuery.mockReturnValue([
      pack("translate", 0.82),
      pack("summarize", 0.5),
    ]);
    const strong = hints("Translate these release notes into Japanese");
    expect(strong).toContain("Relevant skills for this task:");
    expect(strong).toContain(`Example step: "Apply the 'translate' skill`);
    expect(strong).not.toContain("Possibly relevant skills");

    executor.getAvailableTools.mockReturnValue([{ name: "read_file" }]);
    rankModelInvocableSkillsForQuery.mockReturnValue([pack("translate", 0.9)]);
    expect(hints("Translate this")).toBe("");
  });

  describe("step tools for a paraphrased hinted skill", () => {
    const prompt = "Add in-app purchases so players can buy a coin pack";
    const paraphrased =
      "Apply the Unity in-app purchases skill to determine the supported purchasing API.";
    const match = (id: string, score: number, pluginSource?: string) => ({
      skill: {
        id,
        name: id,
        description: `Handle ${id}.`,
        metadata: pluginSource ? { pluginSource } : {},
      },
      score,
    });
    const clearLead = [
      match("unity:implement-in-app-purchases", 0.61, "unity"),
      match("employment-legal-investigation-add", 0.45, "employment-legal-pack"),
    ];
    const stepTools = (executor: Any, stepText: string) =>
      (TaskExecutor as Any).prototype.buildStepToolAllowlist.call(
        executor,
        { requiredTools: new Set() },
        "analysis",
        "code",
        stepText,
      ) as Set<string>;
    const plan = (executor: Any) =>
      (TaskExecutor as Any).prototype.getHighConfidenceSkillHints.call(executor, prompt);

    it("offers Skill to the step that applies the hinted skill, not to other steps", () => {
      const executor = createExecutor(prompt);
      executor.getEffectiveExecutionMode = vi.fn(() => "execute");
      rankModelInvocableSkillsForQuery.mockReturnValue(clearLead);
      expect(plan(executor)).toContain('- Skill "unity:implement-in-app-purchases"');

      expect(stepTools(executor, paraphrased).has("Skill")).toBe(true);
      expect(stepTools(executor, "Implement the coin-pack purchase service.").has("Skill")).toBe(
        false,
      );
    });

    it("keeps Skill out of skill-worded steps when planning gave no hint", () => {
      const executor = createExecutor("Set up Stripe checkout for my web store");
      executor.getEffectiveExecutionMode = vi.fn(() => "execute");
      rankModelInvocableSkillsForQuery.mockReturnValue([
        match("unity:optimize-web", 0.57, "unity"),
        match("unity:implement-in-app-purchases", 0.56, "unity"),
        match("web-research-plus", 0.52, "web-search-plus"),
      ]);
      expect(plan(executor)).toBe("");

      expect(stepTools(executor, "Apply the checkout skill to the store.").has("Skill")).toBe(
        false,
      );
    });

    it("rebuilds the hint for a step that runs without planning, e.g. after a restart", () => {
      const executor = createExecutor(prompt);
      executor.getEffectiveExecutionMode = vi.fn(() => "execute");
      rankModelInvocableSkillsForQuery.mockReturnValue(clearLead);

      expect(stepTools(executor, paraphrased).has("Skill")).toBe(true);
      expect(rankModelInvocableSkillsForQuery).toHaveBeenCalledWith(
        `Routing test\n${prompt}`,
        expect.objectContaining({ includePrereqBlockedSkills: true }),
      );
    });
  });

  describe("the project's own skills", () => {
    const prompt =
      "Write a short report of the sales in sales-december.csv: every sale with its date and amount, and the total. Save it as report-december.md";
    const saved = {
      id: "report-formatting-conventions",
      name: "Report Formatting Conventions",
      description:
        "When writing a short report or summary file (sales, figures, itemised records).",
      prompt: "Write dates as DD.MM.YYYY. Put the total first.",
      source: "workspace",
    };
    const match = (id: string, score: number) => ({
      skill: { id, name: id, description: `Handle ${id}.`, metadata: {}, source: "bundled" },
      score,
    });
    const offer = `- Skill "${saved.id}" (${saved.name}): ${saved.description}`;
    const call = (executor: Any, method: string, ...args: Any[]) =>
      (TaskExecutor as Any).prototype[method].call(executor, ...args);
    const planned = (executor: Any) => call(executor, "getHighConfidenceSkillHints", prompt);
    /** An executor in the middle of one step, as after a restart: nothing is left of planning. */
    const inStep = (description: string) => {
      const executor = createExecutor(prompt) as Any;
      executor.task.agentConfig = {};
      executor.plan = { description, steps: [{ id: "1", description, status: "in_progress" }] };
      executor.currentStepId = "1";
      executor.lastUserMessage = prompt;
      executor.toolUsageCounts = new Map();
      executor.planningHintedSkillIds = null;
      return executor;
    };
    const catalog = ["read_file", "list_directory", "write_file", "Skill"].map((name) => ({
      name,
      description: "",
      input_schema: { type: "object", properties: {} },
    }));
    const stepTools = (executor: Any, tools: Any[] = catalog) =>
      call(executor, "applyStepScopedToolPolicy", tools).map((tool: Any) => tool.name);

    beforeEach(() => {
      listModelInvocableSkills.mockReturnValue([saved]);
      rankModelInvocableSkillsForQuery.mockReturnValue([]);
    });

    it("shows a saved skill to the planner when bundled skills score the same", () => {
      const executor = createExecutor(prompt);
      rankModelInvocableSkillsForQuery.mockReturnValue([
        match("analyze-csv", 0.469),
        { skill: saved, score: 0.454 },
      ]);
      const hint = planned(executor);
      expect(hint).toContain(offer);
      expect(hint).toContain("add a plan step that applies it with Skill");
      expect(hint).not.toContain("analyze-csv");
      expect(hint).not.toContain("Put the total first");
      expect(executor.emitEvent).toHaveBeenCalledWith(
        "log",
        expect.objectContaining({ hintedSkillIds: [], savedSkillIds: [saved.id] }),
      );
    });

    it("leaves the hints for bundled skills as they are without it", () => {
      const executor = createExecutor(prompt);
      for (const lead of [0.61, 0.82]) {
        const bundled = [match("analyze-csv", lead), match("summarize", 0.45)];
        listModelInvocableSkills.mockReturnValue([]);
        rankModelInvocableSkillsForQuery.mockReturnValue(bundled);
        const before = planned(executor);
        expect(before).toContain('Skill "analyze-csv"');

        listModelInvocableSkills.mockReturnValue([saved]);
        rankModelInvocableSkillsForQuery.mockReturnValue([
          { skill: saved, score: lead + 0.01 },
          ...bundled,
        ]);
        const after = planned(executor);
        expect(after).toContain(offer);
        expect(after.endsWith(`\n\n${before}`)).toBe(true);
      }
      executor.getAvailableTools.mockReturnValue([{ name: "read_file" }]);
      expect(planned(executor)).toBe("");
    });

    it.each([
      "Write report-december.md with every sale and the total",
      "Kaydedilen rapor kurallarını uygula ve raporu yaz",
      "List the files in the project folder",
    ])("lets a step call it whatever the plan says: %s", (description) => {
      expect(stepTools(inStep(description))).toContain("Skill");
    });

    it("adds no tool for other work, to a check or against an earlier filter", () => {
      const step = "Write report-december.md with every sale and the total";
      expect(
        stepTools(
          inStep(step),
          catalog.filter(({ name }) => name !== "Skill"),
        ),
      ).not.toContain("Skill");
      expect(
        stepTools(inStep("Verify that report-december.md has every sale and the total")),
      ).not.toContain("Skill");
      listModelInvocableSkills.mockReturnValue([{ ...saved, source: "managed" }]);
      expect(stepTools(inStep(step))).not.toContain("Skill");
    });

    it("gives a step and a follow-up its ID, a step only until it is active", () => {
      const executor = inStep("Write the file");
      expect(call(executor, "buildSavedSkillTurnGuidance")).toContain(offer);
      executor.appliedSkills = [{ skillId: saved.id }];
      expect(call(executor, "buildSavedSkillTurnGuidance")).toBe("");

      executor.currentStepId = null;
      executor.lastUserMessage = "Now write the same report for January";
      expect(call(executor, "buildSavedSkillTurnGuidance")).toContain(offer);
      executor.getAvailableTools.mockReturnValue([{ name: "read_file" }]);
      expect(call(executor, "buildSavedSkillTurnGuidance")).toBe("");
      executor.getAvailableTools.mockReturnValue([{ name: "Skill" }]);
      executor.lastUserMessage = "What's the weather in Izmir?";
      expect(call(executor, "buildSavedSkillTurnGuidance")).toBe("");
    });

    it("returns what a called skill says with its result, and keeps it out of the event", () => {
      const executor = inStep("Write the file");
      const callSkill = (invocationId: string) => {
        const result = { success: true, skill: saved.id, skill_invocation_id: invocationId };
        executor.__resolvedInvocations.set(invocationId, {
          skillId: saved.id,
          skillName: saved.name,
          trigger: "model",
          content: saved.prompt,
          reason: "test",
        });
        call(executor, "consumeResolvedSkillInvocationResult", result, saved.id, "model");
        return call(executor, "emitNormalizedToolExecutionResult", {
          toolName: "Skill",
          toolUseId: invocationId,
          result,
          rawResult: JSON.stringify(result),
          correlation: {},
        });
      };
      // The second call finds the skill active already, as in a follow-up.
      for (const id of ["one", "two"]) expect(callSkill(id).content).toContain(saved.prompt);
      const results = executor.emitEvent.mock.calls.filter(
        ([type]: Any[]) => type === "tool_result",
      );
      expect(results).toHaveLength(2);
      expect(JSON.stringify(results)).not.toContain(saved.prompt);
    });
  });
});
