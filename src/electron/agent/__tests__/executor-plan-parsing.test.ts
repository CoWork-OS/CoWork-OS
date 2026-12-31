import { beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { TaskExecutor } from "../executor";
import { AGENT_DISPATCH_STEP_DESCRIPTION } from "../../../shared/generated-plan-steps";
import { salesforceMorningReview } from "../../../shared/salesforce";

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

vi.mock("../../settings/personality-manager", () => ({
  PersonalityManager: {
    getPersonalityPrompt: vi.fn().mockReturnValue(""),
    getPersonalityPromptById: vi.fn().mockReturnValue(""),
    getIdentityPrompt: vi.fn().mockReturnValue("You are Cowork."),
  },
}));

function createPlanExecutor(response: Any): Any {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.task = {
    id: "task-plan",
    title: "Build project",
    prompt: "Build something to win this competition and show in canvas.",
    createdAt: Date.now() - 1000,
  };
  executor.workspace = {
    id: "ws-1",
    path: "/tmp",
    isTemp: true,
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
      surfaceCoverage: {
        executor: true,
        followUps: true,
        chatMode: true,
        sideCalls: false,
      },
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
  executor.getAvailableTools = vi.fn().mockReturnValue([]);
  executor.applyIntentFilter = vi.fn((tools: Any[]) => tools);
  executor.toolRegistry = {
    getToolDescriptions: vi.fn().mockReturnValue(""),
  };
  executor.budgetPromptSection = vi.fn((content: string) => ({
    content,
    budget: 100,
    label: "test",
    hard: false,
    priority: 1,
  }));
  executor.composePromptWithBudget = vi.fn().mockReturnValue("test-system-prompt");

  executor.checkBudgets = vi.fn();
  executor.updateTracking = vi.fn();
  executor.buildUserContent = vi.fn().mockResolvedValue("test-user-content");
  executor.resolveLLMMaxTokens = vi.fn().mockReturnValue(8192);
  executor.callLLMWithRetry = vi.fn().mockResolvedValue(response);
  executor.requiresVisualQARun = false;
  executor.refreshProviderIfSettingsChanged = vi.fn();
  executor.llmProfileUsed = "cheap";

  return executor;
}

describe("TaskExecutor plan parsing", () => {
  it("requires real delegation before independent research and a fresh final handoff after checks", () => {
    const executor = createPlanExecutor({ content: [] });
    const prompt =
      "Have separate agents investigate each option using official sources. Save a comparison spreadsheet.";
    executor.userAuthoredTaskText = prompt;
    executor.task.prompt = prompt;
    executor.task.rawPrompt = prompt;
    executor.getContractPrompt = vi.fn().mockReturnValue(prompt);
    executor.promptRequiresDirectAnswer = vi.fn().mockReturnValue(false);
    executor.promptRequestsDecision = vi.fn().mockReturnValue(false);
    executor.promptIsWatchSkipRecommendationTask = vi.fn().mockReturnValue(false);
    const result = executor.ensureRequiredPlanSteps({
      steps: [
        {
          id: "step-1",
          description: "Verify the comparison spreadsheet",
          kind: "verification",
          status: "pending",
        },
      ],
    });
    expect(result.steps[0].description).toContain("Use orchestrate_agents");
    expect(result.steps[1].description).toContain("Create the final Excel workbook");
    expect(result.steps[2].description).toBe("Verify the comparison spreadsheet");
    expect(result.steps.at(-1).description).toContain("Summarize completed work");
    expect(executor.ensureRequiredPlanSteps(result).steps).toHaveLength(result.steps.length);
  });

  describe("requests for sub-agents", () => {
    const ENGLISH =
      "Spawn two sub-agents: the first prepares the scene and renders it, the second checks the frames.";
    const TURKISH =
      "İki alt ajan başlat: ilki sahneyi hazırlayıp render alsın, ikincisi kareleri kontrol etsin.";

    function planFor(
      prompt: string,
      steps: Array<{ description: string; requiredTools?: string[] }>,
    ): Any[] {
      const executor = createPlanExecutor({ content: [] });
      executor.userAuthoredTaskText = prompt;
      executor.task.title = "Scene";
      executor.task.prompt = prompt;
      executor.task.rawPrompt = prompt;
      return executor.ensureRequiredPlanSteps({
        description: "Plan",
        steps: steps.map((step, index) => ({ id: String(index + 1), status: "pending", ...step })),
      }).steps;
    }

    it.each([
      [
        "Turkish",
        TURKISH,
        [
          {
            description:
              "Makineyi kontrol et ve iki alt ajan başlat: ilki sahne ve render, ikincisi kare kontrolü için.",
            requiredTools: ["Skill", "gpu_machines", "gpu_run_command", "spawn_agent"],
          },
          {
            description: "İlk ajana sahneyi hazırlat, ikinci ajana bu kareyi kontrol ettir.",
            requiredTools: ["gpu_preview", "wait_for_agent"],
          },
        ],
      ],
      [
        "English",
        ENGLISH,
        [
          { description: "Look at the machine and the scene.", requiredTools: ["read_file"] },
          {
            description: "Have one helper prepare the scene and another check the frame.",
            requiredTools: ["functions.orchestrate_agents"],
          },
        ],
      ],
    ])(
      "adds no dispatch step to a %s plan that declares the tool in a step",
      (_language, prompt, steps) => {
        expect(planFor(prompt, steps).map((step) => step.description)).toEqual(
          steps.map((step) => step.description),
        );
      },
    );

    it.each([
      ["Turkish", TURKISH, "Sahneyi hazırla."],
      ["English", ENGLISH, "Prepare the scene."],
    ])(
      "puts one before a %s plan in which no step starts an agent",
      (_language, prompt, description) => {
        // Waiting for an agent does not start one.
        const steps = planFor(prompt, [{ description, requiredTools: ["wait_for_agent"] }]);
        expect(steps.map((step) => step.description)).toEqual([
          AGENT_DISPATCH_STEP_DESCRIPTION,
          description,
        ]);
        expect(planFor(prompt, steps)).toHaveLength(2);
      },
    );

    it("adds none to a saved plan with the dispatch step of an earlier version", () => {
      const saved = [
        {
          description:
            "Use orchestrate_agents to dispatch the explicitly requested independent scopes to actual child agents and collect their results. Assign public official-source research to web_researcher. Do not replace agents with serial passes; preserve the original task scope and memory exclusions.",
        },
        { description: "Prepare the scene." },
      ];
      expect(planFor(ENGLISH, saved).map((step) => step.description)).toEqual(
        saved.map((step) => step.description),
      );
    });
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not append a duplicate workbook step for an explicit create_spreadsheet plan step", () => {
    const prompt =
      "Read only attendees.csv and create attendee-audit.xlsx with create_spreadsheet exactly once. Do not access other files.";
    const executor = createPlanExecutor({ content: [] });
    executor.task.title = "Attendee audit workbook";
    executor.task.prompt = prompt;
    executor.task.rawPrompt = prompt;
    executor.getContractPrompt = vi.fn().mockReturnValue(prompt);
    executor.promptRequiresDirectAnswer = vi.fn().mockReturnValue(false);
    executor.promptRequestsDecision = vi.fn().mockReturnValue(false);
    executor.promptIsWatchSkipRecommendationTask = vi.fn().mockReturnValue(false);

    const explicitCreateStep = {
      id: "4",
      description: "Call `create_spreadsheet` exactly once to create:",
      kind: "primary",
      status: "pending",
    };
    const result = (executor as Any).ensureRequiredPlanSteps({
      description: "Create and verify the attendee audit workbook",
      steps: [explicitCreateStep],
    });

    expect(result.steps).toHaveLength(1);
    expect(result.steps[0]).toEqual(explicitCreateStep);
  });

  it("still appends a workbook step when the plan omits the required spreadsheet creation", () => {
    const prompt = "Create attendee-audit.xlsx from attendees.csv.";
    const executor = createPlanExecutor({ content: [] });
    executor.task.title = "Attendee audit workbook";
    executor.task.prompt = prompt;
    executor.task.rawPrompt = prompt;
    executor.getContractPrompt = vi.fn().mockReturnValue(prompt);
    executor.promptRequiresDirectAnswer = vi.fn().mockReturnValue(false);
    executor.promptRequestsDecision = vi.fn().mockReturnValue(false);
    executor.promptIsWatchSkipRecommendationTask = vi.fn().mockReturnValue(false);

    const result = (executor as Any).ensureRequiredPlanSteps({
      description: "Inspect the attendee rows",
      steps: [
        {
          id: "1",
          description: "Read and summarize attendees.csv.",
          kind: "primary",
          status: "pending",
        },
      ],
    });

    expect(result.steps).toHaveLength(2);
    expect(result.steps[1].description).toContain("final Excel workbook");
  });

  it("ends a linked research comparison plan with a verification step", () => {
    const prompt =
      "Look up official documentation for Teams, Zoom and Google Meet transcript exports. Compare licensing and limitations, with links, in chat.";
    const executor = createPlanExecutor({ content: [] });
    executor.task.title = prompt;
    executor.task.prompt = prompt;
    executor.task.rawPrompt = prompt;

    const result = (executor as Any).ensureRequiredPlanSteps({
      description: "Compare transcript exports",
      steps: [
        {
          id: "1",
          description:
            "Identify the official documentation pages for transcript export and licensing.",
          kind: "primary",
          status: "pending",
        },
        {
          id: "2",
          description:
            "Extract each platform's export options, eligibility requirements, and documented limitations, preserving links to official sources.",
          kind: "primary",
          status: "pending",
        },
        {
          id: "3",
          description:
            "Write a concise, linked comparison of the three platforms in chat, noting any differences in terminology or availability.",
          kind: "primary",
          status: "pending",
        },
      ],
    });

    expect(result.steps).toHaveLength(5);
    expect(result.steps[3]).toMatchObject({ id: "4", kind: "verification", status: "pending" });
    expect(result.steps[3].description).toContain("direct link to an official source");
    expect((executor as Any).isVerificationStep(result.steps[3])).toBe(true);
    expect((executor as Any).isReadOnlyFactFindingVerificationStep(result.steps[3])).toBe(false);

    // A plan that already ends with a check keeps it as the only one.
    const again = (executor as Any).ensureRequiredPlanSteps(result);
    expect(again.steps).toHaveLength(5);
    expect(again.steps.at(-1).description).toContain("Summarize completed work");
  });

  describe("matching-file requests", () => {
    // Live task 03c4b609: an English brief, planned in Portuguese.
    const northstarPrompt =
      "Prepare a polished two-page client brief in Portuguese (Portugal) for the Northstar onboarding pilot. " +
      "Save both an editable Word document and a matching PDF: Northstar-brief.docx and Northstar-brief.pdf.\n\n" +
      "Facts: 8 customer-success staff; start 26 October 2026; two trainers; three 45-minute sessions on 26, 28 and 30 October; " +
      "€350 maximum materials spend. Page 1: title, concise overview, goals, and a schedule table. Page 2: responsibilities, " +
      "budget allowances totaling at most €350, risks, and open decisions. Give me links to both files.";
    const northstarPlanSteps = [
      "Procurar no espaço de trabalho um documento de origem do brief ou materiais do piloto; se existir, inspecionar o conteúdo e a estrutura antes de o adaptar.",
      "Se não houver documento de origem, usar os factos fornecidos para preparar o brief, assinalando como TBD o responsável pela FAQ e quem aprova o email de lançamento.",
      "Criar Northstar-brief.docx com título, visão geral, objetivos e tabela de calendário na página 1; incluir responsabilidades, verbas propostas até €350, riscos e decisões em aberto na página 2.",
      "Exportar Northstar-brief.pdf a partir do documento Word, preservando o conteúdo e a paginação de duas páginas.",
      "Verificar que ambos os ficheiros existem e são válidos, que o PDF tem duas páginas e que os documentos incluem as datas, valores, responsáveis, decisões em aberto, acentos, símbolo € e numeração de páginas esperados.",
    ].map((description, index) => ({
      id: String(index + 1),
      description,
      status: "pending",
    }));

    function createMatchingExecutor(prompt: string): Any {
      const executor = createPlanExecutor({ content: [] });
      executor.task.title = "Northstar brief";
      executor.task.prompt = prompt;
      executor.task.rawPrompt = prompt;
      executor.getContractPrompt = vi.fn().mockReturnValue(prompt);
      executor.getEffectiveTaskPathRootPolicy = vi.fn().mockReturnValue("disabled");
      executor.taskPinnedRootSource = "unset";
      return executor;
    }

    it("recognises the Portuguese final check of the live plan as verification", () => {
      const executor = createMatchingExecutor(northstarPrompt);

      const sanitized = executor.sanitizePlan({
        description: "Preparar um brief de cliente",
        steps: northstarPlanSteps,
      });

      expect(sanitized.steps.map((step: Any) => step.kind)).toEqual([
        "primary",
        "primary",
        "primary",
        "primary",
        "verification",
        "primary",
      ]);
      expect(sanitized.steps[4].description).toBe(northstarPlanSteps[4].description);
      expect((executor as Any).isVerificationStep(sanitized.steps[4])).toBe(true);
      expect((executor as Any).isReadOnlyFactFindingVerificationStep(sanitized.steps[4])).toBe(
        false,
      );
    });

    it("only treats a Portuguese check as verification when it is the final step", () => {
      const executor = createMatchingExecutor("Escreve um resumo em notas.md.");
      const check = northstarPlanSteps[4];

      const sanitized = executor.sanitizePlan({
        description: "Plano",
        steps: [check, { ...northstarPlanSteps[2], id: "2" }],
      });

      expect(sanitized.steps.map((step: Any) => step.kind)).toEqual(["primary", "primary"]);
    });

    it("adds a final file check when the plan ends with creation work", () => {
      const executor = createMatchingExecutor(northstarPrompt);

      const result = executor.ensureRequiredPlanSteps({
        description: "Northstar",
        steps: northstarPlanSteps.slice(0, 4),
      });

      expect(result.steps).toHaveLength(6);
      expect(result.steps[4]).toMatchObject({ id: "5", kind: "verification", status: "pending" });
      expect(result.steps[4].description).toContain("carry the same content");
      expect((executor as Any).descriptionIndicatesVerification(result.steps[4].description)).toBe(
        true,
      );

      const again = executor.ensureRequiredPlanSteps(result);
      expect(again.steps).toHaveLength(6);
    });

    it("does not add a second check after the plan's own Portuguese check", () => {
      const executor = createMatchingExecutor(northstarPrompt);

      const sanitized = executor.sanitizePlan({
        description: "Preparar um brief de cliente",
        steps: northstarPlanSteps,
      });

      expect(sanitized.steps).toHaveLength(6);
    });

    it("adds no file check to a single-file request", () => {
      const executor = createMatchingExecutor(
        "Create a two-page brief as Northstar-brief.docx and give me a link to the file.",
      );

      const result = executor.ensureRequiredPlanSteps({
        description: "Northstar",
        steps: [northstarPlanSteps[2]],
      });

      expect(result.steps).toHaveLength(1);
    });
  });

  it("does not add a verification step to a plain chat question", () => {
    const executor = createPlanExecutor({ content: [] });
    for (const prompt of [
      "Explain how Teams meeting transcripts work.",
      "Compare Teams and Zoom for a small team.",
    ]) {
      executor.task.title = prompt;
      executor.task.prompt = prompt;
      executor.task.rawPrompt = prompt;
      const result = (executor as Any).ensureRequiredPlanSteps({
        description: "Answer",
        steps: [
          {
            id: "1",
            description: "Answer the question in chat.",
            kind: "primary",
            status: "pending",
          },
        ],
      });
      expect(result.steps).toHaveLength(1);
    }
  });

  it("uses a deterministic dependency-ordered plan for Turkish manuscript analysis", async () => {
    const executor = createPlanExecutor({ content: [] });
    executor.task.title = "Yapay_Zeka_Yan_Koltukta_Baski_Hazir_v7_word_pass4";
    executor.task.rawPrompt =
      "Bu kitabı detaylı incele; eksik ve çelişkili noktaları, bölüm geçişlerini ve karakter devamlılığını listele.";
    executor.task.userPrompt = executor.task.rawPrompt;
    executor.task.prompt = executor.task.rawPrompt;

    await executor.createPlan();

    expect(executor.callLLMWithRetry).not.toHaveBeenCalled();
    expect(executor.plan.steps).toHaveLength(3);
    expect(executor.plan.steps.map((step: Any) => step.description)).toEqual([
      expect.stringMatching(/locate and extract the requested source document/i),
      expect.stringMatching(/every bounded document segment/i),
      expect.stringMatching(/synthesize/i),
    ]);
  });

  it("does not route a request for one document section through the full-document pipeline", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.task.title = "README.md summary";
    executor.task.rawPrompt =
      "Read README.md and summarize the first section in three concise bullets. Do not modify any files.";
    executor.task.userPrompt = executor.task.rawPrompt;
    executor.task.prompt = executor.task.rawPrompt;

    expect((executor as Any).isBoundedDocumentAnalysisTask()).toBe(false);
  });

  it("reads a short text file with the regular plan, not the full-document pipeline", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-short-doc-"));
    try {
      fs.writeFileSync(path.join(directory, "README.md"), "# QA project\n\nA small project.\n");
      fs.writeFileSync(path.join(directory, "novel.md"), "Chapter one.\n".repeat(3_000));
      const executor = createPlanExecutor({ content: [] });
      executor.workspace.path = directory;
      executor.task.title = "Summarize README";
      executor.task.rawPrompt = "Summarize README.md";
      executor.task.userPrompt = executor.task.rawPrompt;
      executor.task.prompt = executor.task.rawPrompt;
      expect((executor as Any).isBoundedDocumentAnalysisTask()).toBe(false);

      executor.task.title = "Review the novel";
      executor.task.rawPrompt = "Review novel.md for contradictions and character continuity.";
      executor.task.userPrompt = executor.task.rawPrompt;
      executor.task.prompt = executor.task.rawPrompt;
      expect((executor as Any).isBoundedDocumentAnalysisTask()).toBe(true);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("keeps composer attachments out of the full-document pipeline unless one long file is under review", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-attached-doc-"));
    try {
      const uploads = path.join(directory, ".cowork", "uploads", "1");
      fs.mkdirSync(uploads, { recursive: true });
      fs.writeFileSync(path.join(uploads, "meeting notes.md"), "# Meeting\n\n- ship v2\n");
      fs.writeFileSync(path.join(uploads, "long-notes.md"), "A line of notes.\n".repeat(3_000));
      const attach = (typed: string, ...names: string[]) =>
        [
          typed,
          "",
          "Attached files (relative to workspace):",
          names
            .map((name) =>
              [
                `- ${name} (.cowork/uploads/1/${name})`,
                "  Extracted content:",
                "  [[ATTACHMENT_EXTRACTED_CONTENT_START]]",
                "    Review every chapter for character continuity.",
                "  [[ATTACHMENT_EXTRACTED_CONTENT_END]]",
              ].join("\n"),
            )
            .join("\n\n"),
        ].join("\n");
      const executor = createPlanExecutor({ content: [] });
      executor.workspace.path = directory;
      const route = (title: string, prompt: string) => {
        executor.task.title = title;
        executor.task.rawPrompt = prompt;
        executor.task.userPrompt = prompt;
        executor.task.prompt = prompt;
        return (executor as Any).isBoundedDocumentAnalysisTask();
      };

      // Several files, one of them markdown: the pipeline would read only one source.
      expect(
        route(
          "Attachment check",
          attach("Summarize the attached files", "sales_q3.csv", "config.json", "meeting notes.md"),
        ),
      ).toBe(false);
      // One short note whose name has a space, and whose text talks about chapters.
      expect(route("Attachment check", attach("Summarize this", "meeting notes.md"))).toBe(false);
      // One long attached file still gets the full-document pipeline.
      expect(route("Notes summary", attach("Summarize this", "long-notes.md"))).toBe(true);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("keeps verifier workers out of the full-document pipeline", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.task.title = "Verify: Review the release checklist...";
    executor.task.rawPrompt = [
      "WORKER ROLE: Verifier",
      "Inspect files, tests, and supplied or already-captured outputs.",
      "Task prompt: Review the release checklist for a small macOS desktop app.",
      "Parent summary:",
      "Drafted `macos-app-release-checklist.md` with practical checks; review the document.",
    ].join("\n");
    executor.task.userPrompt = executor.task.rawPrompt;
    executor.task.prompt = executor.task.rawPrompt;

    executor.task.workerRole = undefined;
    expect((executor as Any).isBoundedDocumentAnalysisTask()).toBe(true);
    executor.task.workerRole = "verifier";
    expect((executor as Any).isBoundedDocumentAnalysisTask()).toBe(false);
  });

  it.each([
    "Read pilot-brief.md and both complete handover.txt files. Create a six-slide pilot-review.pptx and reconcile contradictions in the speaker notes.",
    "Review notes.md completely and create estimates.xlsx with the findings.",
    "Analyze requirements.txt and create prototype.html from the results.",
    "Review notes.md and produce a PowerPoint presentation for the partners.",
    "Review notes.md completely and produce findings.csv.",
    "Review pilot-brief.md and engineering-handover.txt completely and reconcile their launch decisions in chat.",
    "Analyze first.md and second.md together without modifying either source.",
  ])("keeps artifact-producing document workflows on the tool-backed route: %s", (prompt) => {
    const executor = createPlanExecutor({ content: [] });
    executor.task.title = "Client pilot review";
    executor.task.rawPrompt = prompt;
    executor.task.userPrompt = prompt;
    executor.task.prompt = prompt;

    expect((executor as Any).isBoundedDocumentAnalysisTask()).toBe(false);
  });

  it("does not rewrite steps that mention documents as a personal-folder search", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.task.rawPrompt = "Plan a small community meetup in Lisbon.";
    executor.task.prompt = executor.task.rawPrompt;
    const steps = [
      { id: "1", description: "Identify the planning documents the organizers will need." },
      { id: "2", description: "Search Desktop and Downloads for the venue contract." },
    ];
    const normalized = (executor as Any).normalizeOutOfWorkspaceDiscoveryPlanSteps(steps);
    expect(normalized[0].description).toBe(steps[0].description);
    expect(normalized[1].description).toMatch(/search the selected workspace/i);
  });

  it("merges noun-phrase continuations into the preceding answer-list step", async () => {
    const executor = createPlanExecutor({
      content: [
        {
          type: "text",
          text: JSON.stringify({
            description: "Read package metadata and answer the request",
            steps: [
              { id: "1", description: "Read `package.json` without modifying any files." },
              { id: "2", description: "Apply the summarize skill to the file." },
              {
                id: "3",
                description:
                  "Return exactly three concise bullets covering: What the project is; Its version.",
              },
              { id: "4", description: "The test command" },
            ],
          }),
        },
      ],
    });
    executor.task.title = "Package summary";
    executor.task.rawPrompt =
      "Read package.json and summarize what this project is, its version, and the test command in three bullets. Do not modify files.";
    executor.task.userPrompt = executor.task.rawPrompt;
    executor.task.prompt = executor.task.rawPrompt;

    await executor.createPlan();

    expect(executor.plan.steps).toHaveLength(3);
    expect(executor.plan.steps[2].description).toContain("The test command");
  });

  it("analyzes referenced long documents through bounded independent turns", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-bounded-review-"));
    try {
      const documentName = "sample_manuscript_review.txt";
      fs.writeFileSync(
        path.join(directory, documentName),
        Array.from({ length: 700 }, (_, index) => `Bölüm ${index}\n${"metin ".repeat(20)}`).join(
          "\n\n",
        ),
      );
      const executor = createPlanExecutor({ content: [] });
      executor.workspace.path = directory;
      executor.task.title = documentName;
      executor.task.rawPrompt =
        "Bu kitabı detaylı incele; eksik ve çelişkili noktaları ve karakter devamlılığını listele.";
      executor.task.userPrompt = executor.task.rawPrompt;
      executor.task.prompt = executor.task.rawPrompt;
      executor.recordToolResult = vi.fn();
      executor.cancelled = false;
      executor.wrapUpRequested = false;
      executor.requestBoundedDocumentAnalysisTurn = vi.fn(async ({ label }: Any) =>
        label === "Document review synthesis"
          ? `## İnceleme\n${"Somut ve kanıta dayalı bulgu. ".repeat(12)}`
          : "Bu aralıkta karakter devamlılığı ve bölüm geçişi için kanıt notu.",
      );

      await executor.createPlan();
      const completed = await executor.executeBoundedDocumentAnalysisPlan();

      expect(completed).toBe(true);
      expect(executor.plan.steps.every((step: Any) => step.status === "completed")).toBe(true);
      expect(executor.lastAssistantOutput).toContain("Kapsama doğrulaması:");
      expect(executor.requestBoundedDocumentAnalysisTurn).toHaveBeenCalledWith(
        expect.objectContaining({ label: "Document review synthesis" }),
      );
      expect(
        executor.requestBoundedDocumentAnalysisTurn.mock.calls.filter(([call]: Any[]) =>
          call.label.startsWith("Document chunk "),
        ).length,
      ).toBeGreaterThan(1);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("preserves complete chunk evidence when final document synthesis times out", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-bounded-fallback-"));
    try {
      const documentName = "fallback_manuscript_review.txt";
      fs.writeFileSync(
        path.join(directory, documentName),
        "Bölüm 1\nAyşe burada.\n\nBölüm 2\nDeniz burada.",
      );
      const executor = createPlanExecutor({ content: [] });
      executor.workspace.path = directory;
      executor.task.title = documentName;
      executor.task.rawPrompt = "Bu kitabı incele ve karakter devamlılığını listele.";
      executor.task.userPrompt = executor.task.rawPrompt;
      executor.task.prompt = executor.task.rawPrompt;
      executor.recordToolResult = vi.fn();
      executor.cancelled = false;
      executor.wrapUpRequested = false;
      executor.requestBoundedDocumentAnalysisTurn = vi.fn(async ({ label }: Any) => {
        if (label === "Document review synthesis") {
          throw new Error("Document review synthesis timed out after 120s");
        }
        return `Karakter aralığına bağlı somut bulgu: ${"kanıt ".repeat(20)}`;
      });

      await executor.createPlan();
      const completed = await executor.executeBoundedDocumentAnalysisPlan();

      expect(completed).toBe(true);
      expect(executor.terminalStatus).toBe("partial_success");
      expect(executor.failureClass).toBe("budget_exhausted");
      expect(executor.lastAssistantOutput).toContain("kanıt dökümü");
      expect(executor.lastAssistantOutput).toContain("Kapsama doğrulaması:");
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects token-capped document turns instead of accepting truncated text", async () => {
    const executor = createPlanExecutor({
      stopReason: "max_tokens",
      content: [{ type: "text", text: "## Incomplete heading" }],
    });
    executor.createMessageWithTimeout = vi.fn();

    await expect(
      executor.requestBoundedDocumentAnalysisTurn({
        system: "test",
        prompt: "test",
        label: "Document review synthesis",
        maxTokens: 10,
        rejectMaxTokens: true,
      }),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/output token limit/i),
      retryable: false,
    });
  });

  it("routes execution plan creation through the strong model profile when using profile routing", async () => {
    const response = {
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [
        {
          type: "text",
          text: '{"description":"P","steps":[{"id":"1","description":"Do the thing"}]}',
        },
      ],
    };
    const executor = createPlanExecutor(response);
    await executor.createPlan();
    expect(executor.refreshProviderIfSettingsChanged).toHaveBeenCalledWith("strong");
  });

  it("does not emit llm_error when plan creation is aborted by user cancellation", async () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [],
    });
    executor.cancelled = true;
    executor.cancelReason = "user";
    executor.callLLMWithRetry = vi.fn().mockRejectedValue(new Error("Request cancelled"));

    await expect(executor.createPlan()).rejects.toThrow("Request cancelled");

    expect(executor.emitEvent).not.toHaveBeenCalledWith("llm_error", expect.anything());
  });

  it("uses a direct one-step plan for simple image generation prompts", async () => {
    const response = {
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [
        {
          type: "text",
          text: '{"description":"P","steps":[{"id":"1","description":"Do the thing"}]}',
        },
      ],
    };
    const executor = createPlanExecutor(response);
    executor.task.title = "Create image";
    executor.task.prompt = "create an image of a snow leopard";
    executor.task.rawPrompt = "create an image of a snow leopard";

    await executor.createPlan();

    expect(executor.callLLMWithRetry).not.toHaveBeenCalled();
    expect(executor.plan.steps).toHaveLength(1);
    expect(executor.plan.steps[0].description).toBe(
      "Generate the requested image and share the resulting file.",
    );
  });

  it("uses a direct one-step plan for infographic image generation prompts", async () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [
        {
          type: "text",
          text: '{"description":"P","steps":[{"id":"1","description":"Do the thing"}]}',
        },
      ],
    });
    executor.task.title = "Create infographic";
    executor.task.prompt = "create an infographic image explaining snow leopards";
    executor.task.rawPrompt = "create an infographic image explaining snow leopards";

    await executor.createPlan();

    expect(executor.callLLMWithRetry).not.toHaveBeenCalled();
    expect(executor.plan.steps).toHaveLength(1);
  });

  it("uses a direct one-step plan for simple Markdown file creation prompts", async () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [
        {
          type: "text",
          text: '{"description":"P","steps":[{"id":"1","description":"Do the thing"}]}',
        },
      ],
    });
    executor.task.title = "Create sample files";
    executor.task.prompt = "create 2 sample md files";
    executor.task.rawPrompt = "create 2 sample md files";

    await executor.createPlan();

    expect(executor.callLLMWithRetry).not.toHaveBeenCalled();
    expect(executor.plan.steps).toHaveLength(1);
    expect(executor.plan.steps[0].description).toContain("sample-1.md");
    expect(executor.plan.steps[0].description).toContain("sample-2.md");

    const contract = executor.resolveStepExecutionContract(executor.plan.steps[0]);
    expect(Array.from(contract.requiredTools)).toContain("write_file");
  });

  it("keeps the step fields the planner returns", async () => {
    const steps = [
      { id: "1", description: "Write it", kind: "primary", outputs: ["a.md"], requiredTools: [] },
      { id: "2", description: "Compare the totals", kind: "verification", outputs: [] },
    ];
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [{ type: "text", text: JSON.stringify({ description: "P", steps }) }],
    });
    executor.task.title = "Build app";
    executor.task.prompt = "create a web app and write README.md documentation";
    executor.task.rawPrompt = executor.task.prompt;

    await executor.createPlan();

    expect(executor.plan.steps[0]).toMatchObject(steps[0]);
    expect(executor.plan.steps[1]).toMatchObject(steps[1]);
  });

  it("keeps non-trivial file requests on the normal planning path", async () => {
    const response = {
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [
        {
          type: "text",
          text: '{"description":"P","steps":[{"id":"1","description":"Do the thing"}]}',
        },
      ],
    };
    const executor = createPlanExecutor(response);
    executor.task.title = "Build app";
    executor.task.prompt = "create a web app and write README.md documentation";
    executor.task.rawPrompt = "create a web app and write README.md documentation";

    await executor.createPlan();

    expect(executor.callLLMWithRetry).toHaveBeenCalled();
    expect(executor.plan.steps[0].description).toBe("Do the thing");
  });

  it("allows longer plan generation for local Ollama models", async () => {
    const response = {
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [
        {
          type: "text",
          text: '{"description":"Summarize CSV","steps":[{"id":"1","description":"Read and summarize budget.csv"}]}',
        },
      ],
    };
    const executor = createPlanExecutor(response);
    executor.provider = { type: "ollama" };
    executor.modelId = "qwen3.5:latest";
    executor.createMessageWithTimeout = vi.fn().mockResolvedValue(response);
    executor.callLLMWithRetry = vi.fn(async (requestFn: Any) => requestFn(0));

    await executor.createPlan();

    expect(executor.createMessageWithTimeout).toHaveBeenCalledWith(
      expect.any(Object),
      4 * 60_000,
      "Plan creation",
    );
  });

  it("adds a final XLSX workbook step when a spreadsheet plan only contains research steps", async () => {
    const response = {
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [
        {
          type: "text",
          text: JSON.stringify({
            description: "Research OpenAI text models",
            steps: [
              { id: "1", description: "Define the model scope" },
              { id: "2", description: "Exclude image-only and deprecated models" },
            ],
          }),
        },
      ],
    };
    const executor = createPlanExecutor(response);
    const prompt = "create a spreadsheet of all OpenAI text models and exclude non-text models";
    executor.task.title = "OpenAI text model spreadsheet";
    executor.task.prompt = prompt;
    executor.task.rawPrompt = prompt;

    await executor.createPlan();

    expect(executor.plan.steps).toHaveLength(3);
    expect(executor.plan.steps[2].description).toContain(".xlsx");
    expect(executor.plan.steps[2].description).toContain("Excel workbook");
  });

  it("offers only generate_image tools for simple image generation prompts", () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [],
    });
    executor.task.title = "Create infographic";
    executor.task.prompt = "create an infographic image explaining snow leopards";
    executor.task.rawPrompt = "create an infographic image explaining snow leopards";

    const scoped = executor.applyStepScopedToolPolicy([
      { name: "generate_image" },
      { name: "write_file" },
      { name: "web_search" },
      { name: "task_list_create" },
    ]);

    expect(scoped.map((tool: Any) => tool.name)).toEqual(["generate_image"]);
  });

  it.each(["mcp_", "dayanak_"])(
    "retains connected MCP tools in Turkish plan steps with prefix %s",
    (prefix) => {
      const executor = createPlanExecutor({ content: [] });
      executor.task.title = "Ücret alacağı kararını doğrula";
      executor.task.prompt = "Dayanak araçlarını kullan. İşçinin ücret alacağı için karar bul.";
      executor.task.rawPrompt = executor.task.prompt;
      executor.currentStepId = "1";
      executor.plan = {
        steps: [
          {
            id: "1",
            description: "Kararın ilgili paragrafını getir ve alıntıyı doğrula.",
            status: "pending",
          },
        ],
      };
      const mcp = ["search_yargitay", "get_yargitay_passage", "check_yargitay_citations"].map(
        (name) => ({
          name: `${prefix}${name}`,
          runtime: { alwaysExpose: true, capabilityTags: ["mcp"] },
        }),
      );
      const scoped = executor.applyStepScopedToolPolicy([{ name: "read_file" }, ...mcp]);
      for (const tool of mcp) expect(scoped).toContain(tool);
    },
  );

  it("keeps a built-in attention routine on one admitted read without constraining a custom review", async () => {
    const executor = createPlanExecutor({ content: [] });
    const tools = [
      "mcp_salesforce.attention",
      "mcp_salesforce.search_crm",
      "mcp_salesforce.update_record",
    ].map((name) => ({ name }));
    executor.task.rawPrompt =
      "You are running a saved CoWork OS Routine.\nRoutine: team\nSaved instructions:\n" +
      salesforceMorningReview +
      "\n---\nSource task: morning";
    await executor.createPlan();
    expect(executor.plan.steps).toHaveLength(1);
    expect(executor.applyStepScopedToolPolicy(tools)).toEqual(tools.slice(0, 1));
    executor.lastUserMessage = salesforceMorningReview + " Also search for Apex.";
    expect(executor.applyStepScopedToolPolicy(tools)).toEqual(tools.slice(0, 2));
  });

  it("limits an explicit Salesforce-only review to already available CRM reads", () => {
    const executor = createPlanExecutor({ content: [] });
    const tools = [
      "read_file",
      "memory_recall",
      "mcp_salesforce.update_record",
      "mcp_salesforce.attention",
      "mcp_europe_123abc__salesforce.find_records",
    ].map((name) => ({ name }));
    executor.lastUserMessage = "Use only the Salesforce connector. Read only.";
    expect(executor.applyStepScopedToolPolicy(tools)).toEqual(tools.slice(3));
    executor.lastUserMessage = "Use Salesforce read tools only. Answer in chat.";
    expect(executor.applyStepScopedToolPolicy(tools)).toEqual(tools.slice(3));
    executor.lastUserMessage = "Compare Salesforce to a local file.";
    expect(executor.applyStepScopedToolPolicy(tools)).toEqual(tools);
  });

  it.each([
    "Locate the book files in the workspace.",
    "List the documents in the selected folder.",
    "Find the shopping list file in the workspace.",
  ])("offers only discovery tools for: %s", (description) => {
    const executor = createPlanExecutor({ content: [] });
    executor.task.title = "Review manuscript";
    executor.task.prompt = "Review the manuscript in this workspace.";
    executor.task.rawPrompt = executor.task.prompt;
    executor.provider = { type: "ollama" };
    executor.currentStepId = "1";
    executor.plan = {
      description: "Review manuscript",
      steps: [
        {
          id: "1",
          description,
          status: "pending",
        },
      ],
    };

    const scoped = executor.applyStepScopedToolPolicy([
      { name: "list_directory" },
      { name: "search_files" },
      { name: "read_file" },
      { name: "run_command" },
      { name: "request_user_input" },
    ]);

    expect(scoped.map((tool: Any) => tool.name)).toEqual([
      "list_directory",
      "search_files",
      "request_user_input",
    ]);
  });

  it.each([
    {
      description:
        "Verify that both output files exist and are nonempty, the PDF is valid and contains exactly one page, and both versions contain the three shopping groups, 250 g pasta to buy, 500 g yogurt, 19:00 arrival, 19:30 service, and separate dairy-free serving instructions. Confirm that kitchen staples are absent from the shopping list and provide links to both files.",
      kind: undefined,
    },
    { description: "Confirm both documents contain the shopping list.", kind: "verification" },
    { description: "Compare the shopping list in both documents.", kind: "verification" },
    { description: "Validate the shopping list in both documents.", kind: "verification" },
    { description: "List the generated document files.", kind: "verification" },
  ])("keeps document readers available for: $description", ({ description, kind }) => {
    const executor = createPlanExecutor({ content: [] });
    executor.task.title = "Dinner plan";
    executor.task.prompt = "Create dinner-plan.md and dinner-plan.pdf from the attached notes.";
    executor.task.rawPrompt = executor.task.prompt;
    executor.currentStepId = "verify";
    executor.getEffectiveTaskDomain = vi.fn().mockReturnValue("general");
    executor.plan = {
      steps: [{ id: "verify", description, kind, status: "pending" }],
    };
    if (!description.startsWith("List")) {
      expect(executor.isFileDiscoveryOnlyStepDescription(description)).toBe(false);
    }

    const scoped = executor.applyStepScopedToolPolicy(
      [
        "list_directory",
        "search_files",
        "get_file_info",
        "read_file",
        "read_files",
        "parse_document",
        "tool_search",
        "request_user_input",
        "write_file",
        "edit_file",
        "create_document",
      ].map((name) => ({ name })),
    );
    const names = scoped.map((tool: Any) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "get_file_info",
        "read_file",
        "read_files",
        "parse_document",
        "tool_search",
      ]),
    );
    expect(names).not.toContain("write_file");
    expect(names).not.toContain("edit_file");
    expect(names).not.toContain("create_document");
  });

  it("keeps the configured desktop MCP driver in native GUI steps", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.task.title = "Operate Calculator";
    executor.task.prompt = "Operate macOS Calculator in the background to compute 12 times 12.";
    executor.task.rawPrompt = executor.task.prompt;
    executor.lastUserMessage = executor.task.prompt;
    executor.currentStepId = "1";
    executor.plan = {
      steps: [
        { id: "1", description: "Verify Calculator displays the result.", status: "pending" },
      ],
    };
    executor.hasTaskToolAllowlistConfigured = vi.fn().mockReturnValue(false);
    executor.resolveStepExecutionContract = vi
      .fn()
      .mockReturnValue({ requiredTools: new Set(), requiresMutation: false });
    executor.toolUsageCounts = new Map();
    const tools = [
      { name: "mcp_js", runtime: { capabilityTags: ["system", "mcp"] } },
      { name: "mcp_other" },
    ];
    expect(executor.applyStepScopedToolPolicy(tools).map((tool: Any) => tool.name)).toContain(
      "mcp_js",
    );
  });

  it("retains available MCP tools through step and adaptive filtering", () => {
    const executor = createPlanExecutor({ content: [] });
    const prompt = "Call mcp_qa_echo with the text 'fixture ping'.";
    executor.task.title = "Call mcp_qa_echo";
    executor.task.prompt = prompt;
    executor.task.rawPrompt = prompt;
    executor.lastUserMessage = prompt;
    executor.currentStepId = "1";
    executor.plan = {
      description: "Call mcp_qa_echo with the provided text.",
      steps: [{ id: "1", description: "Call mcp_qa_echo with fixture ping.", status: "pending" }],
    };
    executor.hasTaskToolAllowlistConfigured = vi.fn().mockReturnValue(false);
    executor.resolveStepExecutionContract = vi.fn().mockReturnValue({
      requiredTools: new Set(),
      requiresMutation: false,
    });
    executor.getToolPolicyContext = vi.fn().mockReturnValue({
      executionMode: "execute",
      taskDomain: "general",
      taskIntent: "execution",
    });
    executor.toolUsageCounts = new Map();

    const availableTools = [
      { name: "read_file" },
      { name: "mcp_qa_echo" },
      { name: "mcp_qa_admin_reset" },
    ];
    const stepScopedTools = executor.applyStepScopedToolPolicy(availableTools);
    expect(stepScopedTools.map((tool: Any) => tool.name)).toEqual([
      "read_file",
      "mcp_qa_echo",
      "mcp_qa_admin_reset",
    ]);
    expect(
      executor.applyAdaptiveToolAvailabilityFilter(stepScopedTools).map((tool: Any) => tool.name),
    ).toEqual(["read_file", "mcp_qa_echo", "mcp_qa_admin_reset"]);

    executor.task.prompt = "Use the configured MCP server to inspect the result.";
    executor.task.rawPrompt = executor.task.prompt;
    executor.task.title = "Inspect the result through MCP";
    executor.lastUserMessage = executor.task.prompt;
    executor.plan.steps[0].description = "Use the configured MCP server.";
    expect(
      executor
        .applyStepScopedToolPolicy(availableTools)
        .map((tool: Any) => tool.name)
        .filter((name: string) => name.startsWith("mcp_")),
    ).toEqual(["mcp_qa_echo", "mcp_qa_admin_reset"]);

    expect(
      executor.applyStepScopedToolPolicy([{ name: "read_file" }]).map((tool: Any) => tool.name),
    ).toEqual(["read_file"]);
  });

  it("keeps file mutations on the explicitly requested single-use tool", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.task.title = "Create invoice summary";
    executor.task.prompt =
      "Read qa-invoice.csv. Calculate totals. Create invoice-summary.md with each SKU, quantity, unit price, line total, and subtotal. Use write_file once; read_file verifies it. Do not edit the source CSV; use exact cents.";
    executor.task.rawPrompt = executor.task.prompt;
    executor.currentStepId = "1";
    executor.plan = {
      description: "Create invoice summary",
      steps: [
        { id: "1", description: "Locate and read qa-invoice.csv.", status: "pending" },
        {
          id: "2",
          description:
            "Use write_file once to create invoice-summary.md with the calculated totals.",
          status: "pending",
        },
      ],
    };
    const toolCatalog = [
      { name: "glob" },
      { name: "read_file" },
      { name: "write_file" },
      { name: "edit_file" },
      { name: "delete_file" },
      { name: "run_command" },
      { name: "run_applescript" },
    ];

    const discoveryTools = executor.applyStepScopedToolPolicy(toolCatalog);

    expect(discoveryTools.map((tool: Any) => tool.name)).toContain("read_file");
    expect(discoveryTools.map((tool: Any) => tool.name)).not.toContain("run_command");
    expect(discoveryTools.map((tool: Any) => tool.name)).not.toContain("write_file");

    executor.currentStepId = "2";
    const mutationTools = executor.applyStepScopedToolPolicy(toolCatalog);

    expect(mutationTools.map((tool: Any) => tool.name)).toContain("write_file");
    expect(mutationTools.map((tool: Any) => tool.name)).not.toContain("run_command");
    expect(mutationTools.map((tool: Any) => tool.name)).not.toContain("edit_file");
    expect(mutationTools.map((tool: Any) => tool.name)).not.toContain("delete_file");

    executor.successfulToolUsageCounts = new Map([["write_file", 1]]);
    executor.turnSuccessfulToolUsageCounts = new Map([["write_file", 1]]);
    const toolsAfterSingleWrite = executor.applyStepScopedToolPolicy(toolCatalog);
    expect(toolsAfterSingleWrite.map((tool: Any) => tool.name)).not.toContain("write_file");
  });

  it("recognizes single-use tools phrased as using the tool exactly once", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.task.title = "Merge attendee CSVs";
    executor.task.prompt =
      "Merge the source files and create attendees-merged.csv using write_file exactly once, then verify it with read_file.";
    executor.task.rawPrompt = executor.task.prompt;
    executor.task.userPrompt = executor.task.prompt;
    executor.currentStepId = "1";
    executor.plan = {
      description: "Merge attendee CSVs",
      steps: [
        { id: "1", description: "Read and inspect the two input CSVs.", status: "pending" },
        { id: "2", description: "Merge duplicate attendee records by email.", status: "pending" },
        {
          id: "3",
          description: "Create attendees-merged.csv using write_file exactly once.",
          status: "pending",
        },
      ],
    };
    const toolCatalog = [
      { name: "parse_document" },
      { name: "read_file" },
      { name: "write_file" },
      { name: "edit_file" },
      { name: "run_command" },
    ];

    const inspectionTools = executor.applyStepScopedToolPolicy(toolCatalog);
    expect(inspectionTools.map((tool: Any) => tool.name)).toContain("read_file");
    expect(inspectionTools.map((tool: Any) => tool.name)).not.toContain("write_file");
    expect(inspectionTools.map((tool: Any) => tool.name)).not.toContain("run_command");

    executor.currentStepId = "3";
    const outputTools = executor.applyStepScopedToolPolicy(toolCatalog);
    expect(outputTools.map((tool: Any) => tool.name)).toContain("write_file");
    expect(outputTools.map((tool: Any) => tool.name)).not.toContain("run_command");
    expect(outputTools.map((tool: Any) => tool.name)).not.toContain("edit_file");
  });

  it("defers a single-use file-info check to a later artifact verification step", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.task.title = "Create attendee workbook";
    executor.task.prompt =
      "Create attendees.xlsx using create_spreadsheet exactly once, then call get_file_info exactly once on the workbook.";
    executor.task.rawPrompt = executor.task.prompt;
    executor.lastUserMessage = executor.task.prompt;
    executor.plan = {
      description: "Create and verify attendee workbook",
      steps: [
        {
          id: "1",
          description: "Create attendees.xlsx using create_spreadsheet.",
          status: "pending",
        },
        { id: "2", description: "Verify file creation", kind: "verification", status: "pending" },
      ],
    };
    const toolCatalog = [
      { name: "read_file" },
      { name: "create_spreadsheet" },
      { name: "get_file_info" },
    ];

    executor.currentStepId = "1";
    const creationTools = executor.applyStepScopedToolPolicy(toolCatalog);
    expect(creationTools.map((tool: Any) => tool.name)).toContain("create_spreadsheet");
    expect(creationTools.map((tool: Any) => tool.name)).not.toContain("get_file_info");

    executor.currentStepId = "2";
    const verificationTools = executor.applyStepScopedToolPolicy(toolCatalog);
    expect(verificationTools.map((tool: Any) => tool.name)).toContain("get_file_info");

    executor.turnSuccessfulToolUsageCounts = new Map([["get_file_info", 1]]);
    const toolsAfterSingleCheck = executor.applyStepScopedToolPolicy(toolCatalog);
    expect(toolsAfterSingleCheck.map((tool: Any) => tool.name)).not.toContain("get_file_info");
  });

  it("restricts an exact-once spreadsheet request to the named creation tool", () => {
    const executor = createPlanExecutor({ content: [] });
    const prompt =
      "Create attendees.xlsx. Call create_spreadsheet exactly once, then verify the returned path.";
    executor.task.title = "Create attendee workbook";
    executor.task.prompt = prompt;
    executor.task.rawPrompt = prompt;
    executor.task.userPrompt = prompt;
    executor.lastUserMessage = prompt;
    executor.currentStepId = "1";
    executor.plan = {
      description: "Create attendee workbook",
      steps: [
        {
          id: "1",
          description: "Create attendees.xlsx using create_spreadsheet exactly once.",
          status: "pending",
        },
      ],
    };

    const scoped = executor.applyStepScopedToolPolicy([
      { name: "read_file" },
      { name: "create_spreadsheet" },
      { name: "generate_spreadsheet" },
      { name: "write_file" },
      { name: "edit_file" },
      { name: "get_file_info" },
    ]);

    expect(executor.getExplicitSingleUseWorkspaceMutationTool()).toBe("create_spreadsheet");
    expect(
      scoped
        .map((tool: Any) => tool.name)
        .filter((name: string) =>
          ["create_spreadsheet", "generate_spreadsheet", "write_file", "edit_file"].includes(name),
        ),
    ).toEqual(["create_spreadsheet"]);
  });

  it("starts a fresh single-use mutation allowance for an explicit follow-up request", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.task.title = "Create invoice summary";
    executor.task.prompt = "Use write_file once to create invoice-summary.md.";
    executor.task.rawPrompt = executor.task.prompt;
    executor.lastUserMessage =
      "Create qa-check.md from invoice-summary.md. Use write_file exactly once and verify with read_file.";
    executor.successfulToolUsageCounts = new Map([["write_file", 1]]);
    executor.turnSuccessfulToolUsageCounts = new Map();
    executor.currentStepId = "1";
    executor.plan = {
      description: "Create invoice summary",
      steps: [{ id: "1", description: "Create qa-check.md with write_file.", status: "pending" }],
    };

    const toolCatalog = [
      { name: "read_file" },
      { name: "write_file" },
      { name: "edit_file" },
      { name: "run_command" },
    ];

    const followUpTools = executor.applyStepScopedToolPolicy(toolCatalog);
    expect(followUpTools.map((tool: Any) => tool.name)).toContain("write_file");
    expect(followUpTools.map((tool: Any) => tool.name)).not.toContain("edit_file");
    expect(followUpTools.map((tool: Any) => tool.name)).not.toContain("run_command");

    executor.turnSuccessfulToolUsageCounts.set("write_file", 1);
    const toolsAfterFollowUpWrite = executor.applyStepScopedToolPolicy(toolCatalog);
    expect(toolsAfterFollowUpWrite.map((tool: Any) => tool.name)).not.toContain("write_file");
  });

  it("keeps explicitly requested shell commands available alongside a single-use file tool", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.task.title = "Create and test report";
    executor.task.prompt =
      "Use write_file once to create report.md, then run npm test using run_command.";
    executor.task.rawPrompt = executor.task.prompt;
    executor.currentStepId = "1";
    executor.plan = {
      description: "Create and test report",
      steps: [{ id: "1", description: "Create report.md using write_file.", status: "pending" }],
    };

    const scoped = executor.applyStepScopedToolPolicy([
      { name: "write_file" },
      { name: "run_command" },
    ]);

    expect(scoped.map((tool: Any) => tool.name)).toContain("write_file");
    expect(scoped.map((tool: Any) => tool.name)).toContain("run_command");
  });

  it("keeps verified bot messaging available during discovery-scoped teammate work", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.task.agentConfig = { botConversation: true, botTeamId: "team-1" };
    executor.getToolPolicyContext = vi.fn(() => ({
      botConversation: true,
      botTeamId: "team-1",
      botMessagingAuthorized: true,
    }));
    executor.task.title = "Forge repository inspection";
    executor.task.prompt = "Inspect the local repository and report the package name.";
    executor.task.rawPrompt = executor.task.prompt;
    executor.currentStepId = "1";
    executor.plan = {
      description: "Inspect the repository",
      steps: [
        {
          id: "1",
          description: "Locate the repository files in the workspace.",
          status: "pending",
        },
      ],
    };

    const scoped = executor.applyStepScopedToolPolicy([
      { name: "list_directory" },
      { name: "search_files" },
      { name: "read_file" },
      { name: "request_user_input" },
      { name: "send_agent_message" },
    ]);

    expect(scoped.map((tool: Any) => tool.name)).toEqual([
      "list_directory",
      "search_files",
      "request_user_input",
      "send_agent_message",
    ]);
  });

  it("does not strip mutation tools from a step that finds and deletes files", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.currentStepId = "1";
    executor.plan = {
      description: "Clean stale build files",
      steps: [
        {
          id: "1",
          description: "Find and delete the stale build files in the workspace.",
          status: "pending",
        },
      ],
    };

    const scoped = executor.applyStepScopedToolPolicy([
      { name: "list_directory" },
      { name: "search_files" },
      { name: "delete_file" },
      { name: "run_command" },
    ]);

    expect(scoped.map((tool: Any) => tool.name)).toEqual([
      "list_directory",
      "search_files",
      "delete_file",
      "run_command",
    ]);
  });

  it("falls back to the existing tools when discovery scoping has no matching tool", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.currentStepId = "1";
    executor.plan = {
      description: "Locate files",
      steps: [{ id: "1", description: "Locate the files in the workspace.", status: "pending" }],
    };

    const scoped = executor.applyStepScopedToolPolicy([{ name: "read_file" }]);

    expect(scoped).toEqual([{ name: "read_file" }]);
  });

  it("leaves the bounded plan untouched when no source document is found", async () => {
    const workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-empty-document-plan-"));
    try {
      const executor = createPlanExecutor({ content: [] });
      executor.workspace.path = workspacePath;
      executor.task.title = "missing_manuscript_review";
      executor.task.rawPrompt = "Review the manuscript for contradictions and continuity.";
      executor.task.userPrompt = executor.task.rawPrompt;
      executor.task.prompt = executor.task.rawPrompt;
      await executor.createPlan();

      const handled = await executor.executeBoundedDocumentAnalysisPlan();

      expect(handled).toBe(false);
      expect(executor.plan.steps.map((step: Any) => step.status)).toEqual([
        "pending",
        "pending",
        "pending",
      ]);
      expect(executor.emitEvent).not.toHaveBeenCalledWith("step_failed", expect.anything());
    } finally {
      fs.rmSync(workspacePath, { recursive: true, force: true });
    }
  });

  it("splits failed long document chunks at the preceding paragraph boundary", async () => {
    const executor = createPlanExecutor({ content: [] });
    const content = `${"a".repeat(3_990)}\n\n${"b".repeat(5_010)}`;
    executor.requestBoundedDocumentAnalysisTurn = vi
      .fn()
      .mockRejectedValueOnce(new Error("chunk failed"))
      .mockResolvedValueOnce("first")
      .mockResolvedValueOnce("second");

    const result = await executor.analyzeBoundedDocumentChunk({
      chunk: {
        index: 0,
        start: 100,
        end: 100 + content.length,
        total: content.length + 100,
        content,
      },
      chunkCount: 1,
      sourceName: "book.txt",
      userRequest: "Review the manuscript",
      useTurkish: false,
    });

    expect(executor.requestBoundedDocumentAnalysisTurn.mock.calls[1][0].prompt).toContain(
      "Subrange: 100-4090",
    );
    expect(result).toBe("first\n\nsecond");
  });

  it("keeps local-model document review steps on built-in read tools", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.provider = { type: "ollama" };
    executor.currentStepId = "2";
    executor.plan = {
      description: "Review manuscript",
      steps: [
        {
          id: "2",
          description: "Metni bölüm bölüm oku ve karakter tutarlılığını incele.",
          status: "pending",
        },
      ],
    };

    const scoped = executor.applyStepScopedToolPolicy([
      { name: "parse_document" },
      { name: "read_file" },
      { name: "get_file_info" },
      { name: "scratchpad_write" },
      { name: "run_command" },
      { name: "write_file" },
      { name: "web_search" },
    ]);

    expect(scoped.map((tool: Any) => tool.name)).toEqual([
      "parse_document",
      "read_file",
      "get_file_info",
      "scratchpad_write",
    ]);
  });

  it("requires generate_image instead of write_file for terminal image generation contracts", () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [],
    });
    executor.task.title = "Create image";
    executor.task.prompt = "create a similar image as a snow leopard";
    executor.task.rawPrompt = "create a similar image as a snow leopard";
    executor.plan = {
      description: "Create image",
      steps: [
        {
          id: "1",
          description: "Generate the requested image and share the resulting file.",
          status: "pending",
        },
      ],
    };

    const contract = executor.resolveStepExecutionContract(executor.plan.steps[0]);

    expect(Array.from(contract.requiredTools)).toContain("generate_image");
    expect(Array.from(contract.requiredTools)).not.toContain("write_file");
  });

  it("keeps dashboard UI polish prompts on code tools unless live verification is requested", () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [],
    });
    const prompt =
      "Improve the dashboard UI. Keep the existing design system and make the buttons more consistent.";
    executor.task.title = "Improve dashboard UI";
    executor.task.prompt = prompt;
    executor.task.rawPrompt = prompt;
    executor.currentStepId = "1";
    executor.plan = {
      description: "Plan",
      steps: [
        {
          id: "1",
          description: "Update dashboard button variants and call sites.",
          status: "pending",
        },
      ],
    };
    executor.resolveStepExecutionContract = vi.fn().mockReturnValue({
      requiresMutation: true,
      requiredTools: new Set<string>(),
      requiredExtensions: [],
      requiresArtifactEvidence: false,
    });
    executor.isVerificationStepForCompletion = vi.fn().mockReturnValue(false);
    executor.getEffectiveTaskDomain = vi.fn().mockReturnValue("code");

    const scoped = executor
      .applyStepScopedToolPolicy([
        { name: "read_file" },
        { name: "edit_file" },
        { name: "write_file" },
        { name: "browser_navigate" },
        { name: "browser_screenshot" },
        { name: "open_application" },
        { name: "screenshot" },
        { name: "open_url" },
        { name: "run_command" },
      ])
      .map((tool: Any) => tool.name);

    expect(scoped).toEqual(["read_file", "edit_file", "write_file", "run_command"]);
  });

  it("allows browser tools for UI prompts that explicitly request browser verification", () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [],
    });
    const prompt =
      "Improve the dashboard UI and verify in browser that the buttons look consistent.";
    executor.task.title = "Improve dashboard UI";
    executor.task.prompt = prompt;
    executor.task.rawPrompt = prompt;
    executor.currentStepId = "1";
    executor.plan = {
      description: "Plan",
      steps: [
        {
          id: "1",
          description: "Update dashboard button variants and verify in browser.",
          status: "pending",
        },
      ],
    };
    executor.resolveStepExecutionContract = vi.fn().mockReturnValue({
      requiresMutation: true,
      requiredTools: new Set<string>(),
      requiredExtensions: [],
      requiresArtifactEvidence: false,
    });
    executor.isVerificationStepForCompletion = vi.fn().mockReturnValue(false);
    executor.getEffectiveTaskDomain = vi.fn().mockReturnValue("code");

    const scoped = executor
      .applyStepScopedToolPolicy([{ name: "read_file" }, { name: "browser_navigate" }])
      .map((tool: Any) => tool.name);

    expect(scoped).toContain("browser_navigate");
  });

  it("blocks native and browser tools before use for code-first UI prompts", () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [],
    });
    const prompt =
      "Improve the dashboard UI. Keep the existing design system and make the buttons more consistent.";
    executor.task.title = "Improve dashboard UI";
    executor.task.prompt = prompt;
    executor.task.rawPrompt = prompt;
    executor.currentStepId = "1";
    executor.plan = {
      description: "Plan",
      steps: [
        {
          id: "1",
          description: "Update dashboard button variants and call sites.",
          status: "pending",
        },
      ],
    };

    const result = executor.applyPreToolUsePolicyHook({
      toolName: "browser_navigate",
      input: { url: "http://localhost:5173" },
      stepMode: undefined,
    });

    expect(result.blockedResult?.error).toContain("Code-first UI task mode is active");
  });

  it("allows browser tools for web page design and troubleshooting prompts", () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [],
    });
    const prompt =
      "Edit the React landing page, start the app, open it in the browser, and troubleshoot the hero layout.";
    executor.task.title = "Improve React landing page";
    executor.task.prompt = prompt;
    executor.task.rawPrompt = prompt;
    executor.currentStepId = "1";
    executor.plan = {
      description: "Plan",
      steps: [
        {
          id: "1",
          description: "Edit the React landing page and verify it in the browser.",
          status: "pending",
        },
      ],
    };

    const result = executor.applyPreToolUsePolicyHook({
      toolName: "browser_navigate",
      input: { url: "http://localhost:5173" },
      stepMode: undefined,
    });

    expect(result.blockedResult).toBeUndefined();
  });

  it("adds web page preview guidance for frontend page work", () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [],
    });

    const guidance = executor.buildWebPagePreviewGuidancePrompt(
      "Design a React web page and troubleshoot it in the browser.",
    );

    expect(guidance).toContain("WEB PAGE PREVIEW GUIDANCE");
    expect(guidance).toContain("visible in-app browser");
    expect(guidance).toContain("browser_screenshot");
  });

  it("uses the simple image path for app avatar image prompts", async () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [
        {
          type: "text",
          text: '{"description":"P","steps":[{"id":"1","description":"Do the thing"}]}',
        },
      ],
    });
    const prompt = "generate an image of a cool avatar of a snow leopard for cowork os app";
    executor.task.title = "Create avatar";
    executor.task.prompt = prompt;
    executor.task.rawPrompt = prompt;

    await executor.createPlan();

    expect(executor.callLLMWithRetry).not.toHaveBeenCalled();
    expect(executor.plan.steps).toHaveLength(1);
    expect(
      executor
        .applyStepScopedToolPolicy([
          { name: "generate_image" },
          { name: "write_file" },
          { name: "task_list_create" },
        ])
        .map((tool: Any) => tool.name),
    ).toEqual(["generate_image"]);
  });

  it("keeps the simple image path when task prompt includes strategy context", async () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [
        {
          type: "text",
          text: '{"description":"P","steps":[{"id":"1","description":"Do the thing"}]}',
        },
      ],
    });
    const rawPrompt = 'generate an image of a cool avatar of a snow leopard for "cowork os" app';
    executor.task.title = "Create snow leopard avatar";
    executor.task.rawPrompt = undefined;
    executor.task.userPrompt = undefined;
    executor.task.prompt = `${rawPrompt}

[AGENT_STRATEGY_CONTEXT_V1]
image_generation_contract:
- For a simple text-to-image request, call generate_image once, share the generated output, and finish.
- Do not search files, use scratchpad, ask for art direction, or run analyze_image unless the user explicitly asks for those extra steps.
[/AGENT_STRATEGY_CONTEXT_V1]`;

    await executor.createPlan();

    expect(executor.callLLMWithRetry).not.toHaveBeenCalled();
    expect(executor.plan.steps).toHaveLength(1);
    expect(
      executor
        .applyStepScopedToolPolicy([
          { name: "generate_image" },
          { name: "analyze_image" },
          { name: "write_file" },
          { name: "web_search" },
        ])
        .map((tool: Any) => tool.name),
    ).toEqual(["generate_image"]);
  });

  it("does not use the direct image path for grounded infographic prompts", async () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [
        {
          type: "text",
          text: '{"description":"P","steps":[{"id":"1","description":"Research CoWork OS context"},{"id":"2","description":"Generate the infographic image"}]}',
        },
      ],
    });
    const prompt = "create an infographic about cowork os";
    executor.task.title = "Create CoWork OS infographic";
    executor.task.prompt = prompt;
    executor.task.rawPrompt = prompt;
    const planningTurnGuidance = vi.spyOn(executor, "buildPlanningTurnGuidancePrompt");

    await executor.createPlan();

    expect(executor.callLLMWithRetry).toHaveBeenCalled();
    // Image tasks get no mandatory verification step.
    const planningSections = String(
      planningTurnGuidance.mock.calls[0]?.[0]?.planningGuidance || "",
    );
    expect(planningSections).toContain("Skip dedicated verification steps");
    expect(planningSections).not.toContain("Include one final verification step");
    expect(executor.plan.steps).toHaveLength(2);
    expect(
      executor
        .applyStepScopedToolPolicy([
          { name: "generate_image" },
          { name: "web_search" },
          { name: "read_file" },
          { name: "task_list_create" },
          { name: "analyze_image" },
        ])
        .map((tool: Any) => tool.name),
    ).toEqual(["generate_image", "web_search", "read_file"]);
  });

  it("rewrites broad personal-folder file discovery back to the selected workspace", async () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [
        {
          type: "text",
          text: JSON.stringify({
            description: "Combine videos",
            steps: [
              { id: "1", description: "Locate the two source videos" },
              {
                id: "2",
                description:
                  "Search the current workspace and likely media folders such as Desktop, Downloads, and Movies for video files.",
              },
              { id: "3", description: "Create the combined video file" },
            ],
          }),
        },
      ],
    });
    const prompt = 'can you combine two videos and save it as a new video named "Cowork OS Gmail"';
    executor.task.title = prompt;
    executor.task.prompt = prompt;
    executor.task.rawPrompt = prompt;

    await executor.createPlan();

    expect(executor.plan.steps[1].description).toBe(
      "Search the selected workspace for the required source files; ask for a path if they are not present there.",
    );
  });

  it("keeps explicit user-requested personal-folder discovery locations", async () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [
        {
          type: "text",
          text: JSON.stringify({
            description: "Find videos",
            steps: [
              {
                id: "1",
                description: "Search Downloads and Movies for the source video files.",
              },
            ],
          }),
        },
      ],
    });
    const prompt = "Find the videos in Downloads and Movies, then combine them.";
    executor.task.title = prompt;
    executor.task.prompt = prompt;
    executor.task.rawPrompt = prompt;

    await executor.createPlan();

    expect(executor.plan.steps[0].description).toBe(
      "Search Downloads and Movies for the source video files.",
    );
  });

  it("drops non-action supported-format plan steps and requires an mp4 output for video saves", async () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [
        {
          type: "text",
          text: JSON.stringify({
            description: "Combine videos",
            steps: [
              { id: "1", description: "Find the two source videos" },
              {
                id: "2",
                description: "Supported likely formats: `.mp4`, `.mov`, `.m4v`, `.webm`, `.avi`.",
              },
              { id: "3", description: "Inspect video durations" },
            ],
          }),
        },
      ],
    });
    const prompt =
      'can you combine two videos and save it as a new video named "Cowork OS Gmail"\n\n' +
      "the longer video should be the first and the other should come after it";
    executor.task.title = prompt;
    executor.task.prompt = prompt;
    executor.task.rawPrompt = prompt;

    await executor.createPlan();

    expect(executor.plan.steps.map((step: Any) => step.description)).not.toContain(
      "Supported likely formats: `.mp4`, `.mov`, `.m4v`, `.webm`, `.avi`.",
    );
    expect(executor.plan.steps.at(-1).description).toBe(
      "Create the final combined video file `Cowork OS Gmail.mp4` with the longer source video first.",
    );
  });

  it("drops Turkish format-only notes before deriving step contracts", async () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [
        {
          type: "text",
          text: JSON.stringify({
            description: "Kitabı incele",
            steps: [
              { id: "1", description: "Kitap dosyasını çalışma alanında bul." },
              {
                id: "2",
                description: "Olası biçimler: `.docx`, `.md`, `.txt`, `.epub`, `.pdf`.",
              },
              { id: "3", description: "Metni bölüm bölüm oku ve tutarlılığı incele." },
            ],
          }),
        },
      ],
    });
    const prompt = "Kitap dosyasını bul, bölüm bölüm oku ve karakter tutarlılığını incele.";
    executor.task.title = prompt;
    executor.task.prompt = prompt;
    executor.task.rawPrompt = prompt;

    await executor.createPlan();

    expect(executor.plan.steps.map((step: Any) => step.description)).toEqual([
      "Kitap dosyasını çalışma alanında bul.",
      "Metni bölüm bölüm oku ve tutarlılığı incele.",
    ]);
  });

  it("does not classify gather-and-verify work steps as verification checkpoints", () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [],
    });

    expect(executor.descriptionIndicatesVerification("Gather and verify core facts")).toBe(false);
    expect(
      executor.descriptionIndicatesVerification(
        "Draft a compact release checklist covering build validation, signing and notarization, packaging, release notes, distribution preparation, and post-release monitoring, with any Apple-specific details treated as items to verify against current requirements.",
      ),
    ).toBe(false);
    expect(executor.descriptionIndicatesVerification("Verify: generated image file exists")).toBe(
      true,
    );
    expect(executor.descriptionIndicatesVerification("Leave `meeting-notes.txt` unchanged.")).toBe(
      true,
    );
  });

  it("does not classify reviewing supplied inputs as a verification checkpoint", () => {
    const executor = createPlanExecutor({ content: [] });
    expect(
      executor.descriptionIndicatesVerification(
        "Review the four provided team analyses and identify their shared recommendations, any differences in proposed agenda timing or emphasis, and unresolved inputs. Do not use tools or external sources.",
      ),
    ).toBe(false);
    expect(
      executor.descriptionIndicatesVerification(
        "Review only the team analyses provided in the prompt. Extract their venue and logistics recommendations.",
      ),
    ).toBe(false);
    expect(
      executor.descriptionIndicatesVerification("Review the final checklist for accuracy"),
    ).toBe(true);
    expect(
      executor.descriptionIndicatesVerification(
        "Review the report and identify any missing sections",
      ),
    ).toBe(true);
  });

  it("uses compact step-count guidance for plan and advice tasks", () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [],
    });
    executor.task.agentConfig = { executionMode: "plan", taskIntent: "advice" };
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("plan");
    executor.getExecutionTaskPrompt = vi.fn().mockReturnValue("What are the tradeoffs?");

    expect(executor.getPlanningStepCountRule()).toContain("1-3 high-level steps");
  });

  it("keeps broader step-count guidance for deep workflows", () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [],
    });
    executor.task.agentConfig = { deepWorkMode: true, taskIntent: "deep_work" };
    executor.getExecutionTaskPrompt = vi.fn().mockReturnValue("Run the full migration workflow.");

    expect(executor.getPlanningStepCountRule()).toContain("4-7 specific steps");
  });

  it("does not force strong profile for execution plan when a task model override is set", async () => {
    const response = {
      usage: { inputTokens: 1, outputTokens: 2 },
      content: [
        { type: "text", text: '{"description":"P","steps":[{"id":"1","description":"Do"}]}' },
      ],
    };
    const executor = createPlanExecutor(response);
    executor.task.agentConfig = { modelKey: "gpt-5.4-mini" };
    await executor.createPlan();
    expect(executor.refreshProviderIfSettingsChanged).not.toHaveBeenCalled();
  });

  it("routes plan creation through the prompt-cache request path for Azure profile routing", async () => {
    const response = {
      usage: { inputTokens: 1, outputTokens: 2, cachedTokens: 0 },
      content: [
        { type: "text", text: '{"description":"P","steps":[{"id":"1","description":"Do"}]}' },
      ],
    };
    const executor = createPlanExecutor(response);
    executor.modelId = "gpt-5.4";
    executor.provider = { type: "azure" };
    executor.task.agentConfig = { taskIntent: "execution" };
    executor.cachedLlmSettings = {
      promptCaching: {
        mode: "auto",
        ttl: "5m",
        strictStablePrefix: true,
        surfaceCoverage: {
          executor: true,
          followUps: true,
          chatMode: true,
          sideCalls: false,
        },
      },
    };
    executor.getAvailableTools = vi.fn().mockReturnValue([
      {
        name: "write_file",
        description: "Write a file",
        input_schema: {
          type: "object",
          properties: { path: { type: "string" }, content: { type: "string" } },
          required: ["path", "content"],
        },
      },
    ]);
    executor.createMessageWithTimeout = vi.fn().mockResolvedValue(response);
    executor.callLLMWithRetry = vi.fn(async (requestFn: Any) => requestFn(0));

    await executor.createPlan();

    expect(executor.createMessageWithTimeout).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "gpt-5.4",
        toolChoice: "none",
        tools: expect.arrayContaining([
          expect.objectContaining({
            name: "write_file",
          }),
        ]),
        systemBlocks: expect.any(Array),
        promptCache: expect.objectContaining({
          mode: "openai_key",
          cacheKey: expect.any(String),
        }),
      }),
      expect.any(Number),
      "Plan creation",
    );
  });

  it("parses step-header plans spread across multiple text blocks", async () => {
    const response = {
      usage: { inputTokens: 10, outputTokens: 20 },
      content: [
        { type: "text", text: "Step 1" },
        { type: "text", text: "Research the competition constraints and judging criteria." },
        { type: "text", text: "Step 2" },
        { type: "text", text: "Build and save a prototype in index.html." },
        {
          type: "text",
          text: "Step 3\nVerify: run through one complete flow and report findings.",
        },
      ],
    };
    const executor = createPlanExecutor(response);

    await executor.createPlan();

    expect(executor.plan?.steps?.length).toBe(4);
    expect(executor.plan.steps[0].description).toContain("Research the competition constraints");
    expect(executor.plan.steps[1].description).toContain("Build and save a prototype");
    expect(executor.plan.steps[2].kind).toBe("verification");
  });

  it("uses numbered task prompt steps when a local model returns freeform planning prose", async () => {
    const response = {
      usage: { inputTokens: 10, outputTokens: 20 },
      content: [
        {
          type: "text",
          text: [
            "I'll research both repos, gather star history and growth events, and build the comparison dashboard for you.",
            "Let's get started.",
            "First, I'll locate the repositories and gather their core stats and growth history.",
            "searching for repositories...",
          ].join("\n"),
        },
      ],
    };
    const executor = createPlanExecutor(response);
    const prompt = [
      "Research and compare two GitHub repositories: Hermes Agent and OpenClaw.",
      "Step 1: Find their GitHub pages and collect current stats.",
      "Step 2: Get the full star history for both projects.",
      "Step 3: Search the web for key events that caused growth spikes.",
      "Step 4: Build a beautiful HTML dashboard and save it.",
    ].join("\n");
    executor.provider = { type: "ollama" };
    executor.modelId = "qwen3.6:35b";
    executor.task.prompt = prompt;
    executor.getExecutionTaskPrompt = vi.fn().mockReturnValue(prompt);
    executor.getContractPrompt = vi.fn().mockReturnValue(prompt);

    await executor.createPlan();

    const descriptions = executor.plan?.steps?.map((step: Any) => step.description) || [];
    expect(descriptions).toEqual(
      expect.arrayContaining([
        "Find their GitHub pages and collect current stats.",
        "Get the full star history for both projects.",
        "Search the web for key events that caused growth spikes.",
        "Build a beautiful HTML dashboard and save it.",
      ]),
    );
    expect(descriptions.join("\n")).not.toMatch(/searching for repositories|let'?s get started/i);
    expect(executor.emitEvent).toHaveBeenCalledWith(
      "log",
      expect.objectContaining({ metric: "plan_text_fallback_used_task_steps" }),
    );
  });

  it("excludes internal strategy context from local-model prompt plan recovery", async () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 10, outputTokens: 20 },
      content: [{ type: "text", text: "I'll inspect the manuscript and report the findings." }],
    });
    const rawPrompt = [
      "Review the manuscript in detail.",
      "Step 1: Read the complete manuscript.",
      "Step 2: Report contradictions and editorial risks.",
    ].join("\n");
    const decoratedPrompt = `${rawPrompt}

[AGENT_STRATEGY_CONTEXT_V1]
execution_contract:
- Directly answer the user before doing anything else.
- Keep research and tool loops bounded.
relationship_memory:
- Preferred name: Almarion.
- Click the link in the mailbox.
[/AGENT_STRATEGY_CONTEXT_V1]`;

    executor.provider = { type: "ollama" };
    executor.modelId = "qwen3.8:27b-q8_0";
    executor.task.rawPrompt = rawPrompt;
    executor.task.userPrompt = rawPrompt;
    executor.task.prompt = decoratedPrompt;
    executor.getExecutionTaskPrompt = vi.fn().mockReturnValue(decoratedPrompt);
    executor.getContractPrompt = vi.fn().mockReturnValue(decoratedPrompt);

    await executor.createPlan();

    const descriptions = executor.plan?.steps?.map((step: Any) => step.description) || [];
    expect(descriptions).toEqual([
      "Read the complete manuscript.",
      "Report contradictions and editorial risks.",
    ]);
    expect(descriptions.join("\n")).not.toMatch(
      /directly answer|research and tool loops|preferred name|click the link/i,
    );
  });

  it("removes literal cowork tool_use markup from local-model plan text", async () => {
    const executor = createPlanExecutor({
      usage: { inputTokens: 10, outputTokens: 20 },
      content: [
        {
          type: "text",
          text: '1. Bu kitap için bir inceleme planı oluşturuyorum.\n\n<cowork:tool_use name="list_files" input="{&quot;path&quot;: &quot;/Users/alex/Downloads/app/kitap&quot;}">',
        },
      ],
    });
    executor.provider = { type: "ollama" };
    executor.modelId = "qwen3.8:27b-q8_0";
    executor.task.rawPrompt =
      "Bu kitabı detaylı incele; eksik ve çelişkili noktaları ve karakter devamlılığını raporla.";
    executor.task.userPrompt = executor.task.rawPrompt;

    await executor.createPlan();

    expect(executor.plan.steps).toHaveLength(1);
    expect(executor.plan.steps[0].description).toBe(
      "Bu kitabı detaylı incele; eksik ve çelişkili noktaları ve karakter devamlılığını raporla.",
    );
    expect(executor.plan.steps[0].description).not.toMatch(/cowork:tool_use|list_files|\/kitap/);
  });

  it("keeps projected Salesforce queues and a lookup together within a bounded local batch", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.provider = { type: "ollama" };
    const calls = ["work_queue", "work_queue", "work_queue", "work_queue", "find_records"].map(
      (name, index) => ({ index, toolUse: { id: String(index), name: "mcp_salesforce." + name } }),
    );
    expect(executor.limitLocalModelToolBatch(calls, "follow_up").executableCalls).toEqual(calls);
    for (const name of ["update_record", "search_records", "create_record"]) {
      const mixed = [
        ...calls.slice(0, 4),
        { index: 4, toolUse: { id: "4", name: "mcp_salesforce." + name } },
      ];
      expect(executor.limitLocalModelToolBatch(mixed, "follow_up").executableCalls).toEqual(
        calls.slice(0, 3),
      );
    }
    expect(
      executor.limitLocalModelToolBatch([...calls, calls[0]], "step").executableCalls,
    ).toHaveLength(4);
  });

  it("limits local-model tool batches and defers same-turn writes after reads", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.provider = { type: "ollama" };
    const calls = [
      { index: 0, toolUse: { id: "t1", name: "web_search", input: { query: "a" } } },
      {
        index: 1,
        toolUse: { id: "t2", name: "http_request", input: { url: "https://example.com/a" } },
      },
      { index: 2, toolUse: { id: "t3", name: "web_search", input: { query: "b" } } },
      {
        index: 3,
        toolUse: { id: "t4", name: "web_fetch", input: { url: "https://example.com/b" } },
      },
      { index: 4, toolUse: { id: "t5", name: "web_search", input: { query: "c" } } },
      { index: 5, toolUse: { id: "t6", name: "edit_file", input: { file_path: "out.html" } } },
    ];

    const limited = executor.limitLocalModelToolBatch(calls, "step", "s1");

    expect(limited.executableCalls.map((call: Any) => call.toolUse.id)).toEqual([
      "t1",
      "t2",
      "t3",
      "t4",
    ]);
    expect(limited.deferredToolResults).toHaveLength(2);
    expect(limited.deferredToolResults.every((result: Any) => result.is_error === false)).toBe(
      true,
    );
    expect(JSON.parse(limited.deferredToolResults[0].content).reason).toBe("batch_limit");
    expect(JSON.parse(limited.deferredToolResults[1].content).reason).toBe(
      "mixed_read_write_batch",
    );
    expect(executor.emitEvent).toHaveBeenCalledWith(
      "log",
      expect.objectContaining({
        metric: "local_model_tool_batch_deferred",
        requested: 6,
        executed: 4,
        deferred: 2,
      }),
    );
  });

  it("clamps local-model web searches to five results", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.provider = { type: "ollama" };
    const input = { query: "Hermes Agent", maxResults: 10 };

    executor.applyLocalModelNetworkInputLimits("web_search", input);

    expect(input.maxResults).toBe(5);
    expect(executor.emitEvent).toHaveBeenCalledWith(
      "log",
      expect.objectContaining({
        metric: "local_model_web_search_max_results_clamped",
        maxResults: 5,
      }),
    );
  });

  it("summarizes GitHub http_request repo payloads without keeping full JSON bodies", () => {
    const executor = createPlanExecutor({ content: [] });

    const summary = executor.summarizeToolResult(
      "http_request",
      {
        url: "https://api.github.com/repos/NousResearch/hermes-agent",
        status: 200,
        body: JSON.stringify({
          full_name: "NousResearch/hermes-agent",
          stargazers_count: 123,
          forks_count: 45,
          open_issues_count: 6,
          created_at: "2025-01-02T00:00:00Z",
          pushed_at: "2026-05-16T00:00:00Z",
          html_url: "https://github.com/NousResearch/hermes-agent",
        }),
      },
      { url: "https://api.github.com/repos/NousResearch/hermes-agent" },
    );

    expect(summary).toContain("repo=NousResearch/hermes-agent");
    expect(summary).toContain("stars=123");
    expect(summary).toContain("forks=45");
    expect(summary).toContain("created=2025-01-02T00:00:00Z");
    expect(summary).not.toContain("stargazers_count");
  });

  it("does not discard a large document result before the local model can analyze it", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.provider = { type: "ollama" };
    const messages = [
      {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "t1",
            content: "x".repeat(200_000),
            is_error: false,
          },
        ],
      },
    ];

    const shouldFinalize = executor.shouldForceLocalModelStepFinalization({
      iterationCount: 2,
      stepStartedAt: Date.now(),
      stepToolCallCount: 2,
      messages,
      stepContract: { mode: "analysis_only", requiresMutation: false },
      isVerificationStep: false,
      isSummaryStep: false,
      hadAnyToolSuccess: true,
    });

    expect(shouldFinalize).toBe(false);
  });

  it("finalizes a file-location step after successful directory discovery", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.provider = { type: "ollama" };

    const shouldFinalize = executor.shouldForceLocalModelStepFinalization({
      iterationCount: 2,
      stepStartedAt: Date.now(),
      stepToolCallCount: 1,
      messages: [],
      stepDescription: "Locate the book files in the workspace.",
      successfulToolNames: new Set(["list_directory"]),
      stepContract: { mode: "analysis_only", requiresMutation: false },
      isVerificationStep: false,
      isSummaryStep: false,
      hadAnyToolSuccess: true,
    });

    expect(shouldFinalize).toBe(true);
  });

  it("summarizes discovered workspace files for local-model finalization", () => {
    const executor = createPlanExecutor({ content: [] });

    const summary = executor.summarizeToolResult("list_directory", {
      files: [
        { name: "manuscript.docx", type: "file", size: 1234 },
        { name: "notes", type: "directory", size: 64 },
      ],
      totalCount: 2,
    });

    expect(summary).toBe("2 workspace entries: manuscript.docx (file), notes (directory)");
  });

  it("keeps rename destinations in cross-step tool summaries", () => {
    const executor = createPlanExecutor({ content: [] });

    const summary = executor.summarizeToolResult(
      "rename_file",
      { success: true },
      {
        oldPath: "inbox/invoice_final_FINAL.txt",
        newPath: "inbox/Invoices/invoice.txt",
      },
    );

    expect(summary).toBe("renamed inbox/invoice_final_FINAL.txt -> inbox/Invoices/invoice.txt");
  });

  it("forces local-model analysis finalization after eight successful tool calls", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.provider = { type: "ollama" };

    const shouldFinalize = executor.shouldForceLocalModelStepFinalization({
      iterationCount: 9,
      stepStartedAt: Date.now(),
      stepToolCallCount: 8,
      messages: [],
      stepContract: { mode: "analysis_only", requiresMutation: false },
      isVerificationStep: false,
      isSummaryStep: false,
      hadAnyToolSuccess: true,
    });

    expect(shouldFinalize).toBe(true);
  });

  it("keeps local-model mutation-required steps open for artifact creation", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.provider = { type: "ollama" };

    const shouldFinalize = executor.shouldForceLocalModelStepFinalization({
      iterationCount: 8,
      stepStartedAt: Date.now() - 500_000,
      stepToolCallCount: 20,
      messages: [],
      stepContract: { mode: "mutation_required", requiresMutation: true },
      isVerificationStep: false,
      isSummaryStep: false,
      hadAnyToolSuccess: true,
    });

    expect(shouldFinalize).toBe(false);
  });

  it("does not force local-model finalization on low-evidence analysis loops", () => {
    const executor = createPlanExecutor({ content: [] });
    executor.provider = { type: "ollama" };

    const shouldFinalize = executor.shouldForceLocalModelStepFinalization({
      iterationCount: 4,
      stepStartedAt: Date.now() - 500_000,
      stepToolCallCount: 2,
      messages: [],
      stepContract: { mode: "analysis_only", requiresMutation: false },
      isVerificationStep: false,
      isSummaryStep: false,
      hadAnyToolSuccess: true,
    });

    expect(shouldFinalize).toBe(false);
  });

  it("keeps verification bullet checks attached to the same numbered step", async () => {
    const response = {
      usage: { inputTokens: 10, outputTokens: 20 },
      content: [
        {
          type: "text",
          text: [
            "1. Run the command `echo hello world`.",
            "2. Verify success by confirming:",
            "- output is exactly `hello world`",
            "- exit status is `0`",
            "3. Report the command result clearly.",
          ].join("\n"),
        },
      ],
    };
    const executor = createPlanExecutor(response);

    await executor.createPlan();

    expect(executor.plan?.steps?.length).toBe(3);
    expect(executor.plan?.steps?.[1]?.description).toContain("Verify success by confirming:");
    expect(executor.plan?.steps?.[1]?.description).toContain("output is exactly `hello world`");
    expect(executor.plan?.steps?.[1]?.description).toContain("exit status is `0`");
    expect(executor.plan?.steps?.[1]?.kind).toBe("verification");
  });

  it("does not execute answer bullets appended to a numbered plan", () => {
    const executor = createPlanExecutor({ content: [] });
    const steps = executor.extractPlanStepsFromText(
      [
        "1. Add the three costs for each plan.",
        "2. Compare the resulting totals.",
        "3. Calculate the difference as the savings.",
        "Answer:",
        "- **Plan A:** €120 + €35 + €45 = **€200**",
        "- **Plan B:** €80 + €20 + €60 = **€160**",
        "- **Savings:** **€40** with Plan B",
      ].join("\n"),
    );
    expect(steps.map((step: Any) => step.description)).toEqual([
      "Add the three costs for each plan.",
      "Compare the resulting totals.",
      "Calculate the difference as the savings.",
    ]);
  });

  it("still recovers bullet-only plans", () => {
    const executor = createPlanExecutor({ content: [] });
    expect(
      executor.extractPlanStepsFromText("- Read the input file.\n- Write the summary."),
    ).toHaveLength(2);
  });

  it("merges noun-phrase calculation fragments into their colon-led JSON plan step", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    const steps = [
      { id: "1", description: "Inspect expenses.csv without modifying it.", kind: "primary" },
      { id: "2", description: "Use Python to calculate:", kind: "primary" },
      { id: "3", description: "Overall expense total", kind: "primary" },
      { id: "4", description: "Totals grouped by category", kind: "primary" },
      {
        id: "5",
        description: "The top single expense, including its relevant details",
        kind: "primary",
      },
      {
        id: "6",
        description: "Create summary.md with the calculated results.",
        kind: "primary",
      },
      { id: "7", description: "Verify every number in summary.md.", kind: "verification" },
    ];

    const descriptions = executor
      .mergeColonLedPlanFragments(steps)
      .map((step: Any) => step.description);
    expect(descriptions).toHaveLength(4);
    expect(descriptions[1]).toContain("Use Python to calculate:");
    expect(descriptions[1]).toContain("Overall expense total");
    expect(descriptions[1]).toContain("Totals grouped by category");
    expect(descriptions[1]).toContain("The top single expense");
    expect(descriptions).not.toContain("Overall expense total");
  });

  it("classifies final confirm-that constraints as verification without reclassifying inspection", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;

    expect(
      executor.descriptionIndicatesVerification(
        "Confirm that only summary.md changed and expenses.csv was untouched.",
      ),
    ).toBe(true);
    expect(
      executor.descriptionIndicatesVerification(
        "Confirm the CSV structure and identify the amount and category columns.",
      ),
    ).toBe(false);
  });

  it.each([
    "Run the test suite to verify the fix and address any failures",
    "Run npm test to verify nothing broke; fix any regressions",
    "Re-run the linter to verify the cleanup and resolve remaining warnings",
    "Test the endpoint with curl to verify it returns 200 and adjust the handler if needed",
    "Verify the build and fix any type errors",
    "Confirm that the totals match and then update the summary",
  ])("does not classify a step that also remediates as verification: %s", (description) => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    expect(executor.descriptionIndicatesVerification(description)).toBe(false);
  });

  it.each([
    "Verify the fix works",
    "Verifying the generated files exist",
    "Verify that the totals are correct",
    "Verify: generated image file exists",
    "Validate the output JSON against the schema",
    "Double-check the totals in report.csv",
    "Final verification: the report includes every section",
    "Open index.html in the browser to verify the layout renders",
    "Run the tests to verify the update did not break anything",
  ])("keeps classifying a pure check as verification: %s", (description) => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    expect(executor.descriptionIndicatesVerification(description)).toBe(true);
  });

  it("parses JSON plans split across multiple text blocks", async () => {
    const response = {
      usage: { inputTokens: 10, outputTokens: 20 },
      content: [
        { type: "text", text: '{"description":"Execution plan","steps":[' },
        { type: "text", text: '{"id":"1","description":"Create app shell in canvas."},' },
        {
          type: "text",
          text: '{"id":"2","description":"Verify: test interaction flow end-to-end."}]}',
        },
      ],
    };
    const executor = createPlanExecutor(response);

    await executor.createPlan();

    expect(executor.plan?.steps?.length).toBe(3);
    expect(executor.plan.steps[0].description).toContain("Create app shell in canvas");
    expect(executor.plan.steps[1].kind).toBe("verification");
  });

  it("skips leading empty objects and malformed transcript noise before the real plan JSON", async () => {
    const response = {
      usage: { inputTokens: 10, outputTokens: 20 },
      content: [
        {
          type: "text",
          text: '{}【analysis to=skill_list code:\n{"description":"Compare the most recent OpenClaw changes against CoWork OS and identify a short list of feasible updates to adopt.","steps":[{"id":"1","description":"Inspect available project assistance capabilities.","status":"pending"}]}',
        },
      ],
    };
    const executor = createPlanExecutor(response);

    await executor.createPlan();

    expect(executor.plan?.description).toBe(
      "Compare the most recent OpenClaw changes against CoWork OS and identify a short list of feasible updates to adopt.",
    );
    expect(executor.plan?.steps?.[0]?.description).toBe(
      "Inspect available project assistance capabilities.",
    );
  });

  it("anchors subsequent relative file paths to detected scaffold root", async () => {
    const response = {
      usage: { inputTokens: 10, outputTokens: 20 },
      content: [
        {
          type: "text",
          text: JSON.stringify({
            description: "Execution plan",
            steps: [
              {
                id: "1",
                description:
                  "Create project scaffold under `./win95-ui/` with files: `index.html`, `styles/win95.css`, `scripts/main.js`.",
              },
              {
                id: "2",
                description:
                  "Implement core window manager in `scripts/window-manager.js` and wire launcher in `scripts/main.js`.",
              },
              {
                id: "3",
                description: "Add shell polish in `styles/win95.css`.",
              },
            ],
          }),
        },
      ],
    };
    const executor = createPlanExecutor(response);

    await executor.createPlan();

    expect(executor.plan?.steps?.[1]?.description).toContain(
      "`win95-ui/scripts/window-manager.js`",
    );
    expect(executor.plan?.steps?.[1]?.description).toContain("`win95-ui/scripts/main.js`");
    expect(executor.plan?.steps?.[2]?.description).toContain("`win95-ui/styles/win95.css`");
  });

  it("sanitizes raw tool-call markup from plan descriptions and steps", async () => {
    const response = {
      usage: { inputTokens: 10, outputTokens: 20 },
      content: [
        {
          type: "text",
          text: JSON.stringify({
            description:
              'Execution plan [TOOL_CALL]{tool => "glob", args => {"pattern":"**/*community*pack*"}}[/TOOL_CALL]',
            steps: [
              {
                id: "1",
                description:
                  'I will analyze the workspace brief. [TOOL_CALL]{tool => "read_file", args => {"path":".cowork/workspace-example-community-packs.md"}}[/TOOL_CALL]',
              },
              {
                id: "2",
                description:
                  '[TOOL_CALL]{tool => "glob", args => {"pattern":"**/*community*pack*"}}[/TOOL_CALL]',
              },
            ],
          }),
        },
      ],
    };
    const executor = createPlanExecutor(response);

    await executor.createPlan();

    expect(executor.plan?.description).toBe("Execution plan");
    expect(executor.plan?.steps?.[0]?.description).toBe("I will analyze the workspace brief.");
    expect(executor.plan?.steps?.[1]?.description).toBe("Step 2");
  });

  it("appends a Playwright QA verification step for web-app shipping prompts", async () => {
    const response = {
      usage: { inputTokens: 10, outputTokens: 20 },
      content: [
        {
          type: "text",
          text: JSON.stringify({
            description: "Execution plan",
            steps: [
              {
                id: "1",
                description:
                  "Inspect the workspace and determine whether to scaffold or reuse files.",
              },
              { id: "2", description: "Implement the React todo app." },
              { id: "3", description: "Run tests and build the app." },
            ],
          }),
        },
      ],
    };
    const executor = createPlanExecutor(response);
    executor.task.title = "Build a simple todo app in React";
    executor.task.prompt =
      "Build a simple todo app in React, test it to catch any bugs before shipping.";
    executor.requiresVisualQARun = true;

    await executor.createPlan();

    expect(
      executor.plan?.steps?.some((step: Any) =>
        /visual qa with playwright/i.test(step.description),
      ),
    ).toBe(true);
    const qaStep = executor.plan.steps.find((step: Any) =>
      /visual qa with playwright/i.test(step.description),
    );
    expect(qaStep?.kind).toBe("verification");
  });

  it("does not append a Playwright QA step when the plan does not actually build a web app", async () => {
    const response = {
      usage: { inputTokens: 10, outputTokens: 20 },
      content: [
        {
          type: "text",
          text: JSON.stringify({
            description: "Execution plan",
            steps: [
              {
                id: "1",
                description: "Research examples of successful citizen portals and dashboards.",
              },
              { id: "2", description: "Write the implementation brief in README.md." },
            ],
          }),
        },
      ],
    };
    const executor = createPlanExecutor(response);
    executor.task.title = "Design a portal concept";
    executor.task.prompt = "Design a portal concept and make sure it is ready to ship.";
    executor.requiresVisualQARun = true;

    await executor.createPlan();

    expect(
      executor.plan?.steps?.some((step: Any) =>
        /visual qa with playwright/i.test(step.description),
      ),
    ).toBe(false);
  });

  it("does not infer browser QA from Electron renderer Vite details alone", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;

    expect(
      executor.detectVisualQARequirement(
        "CoWork OS is an Electron app with a Vite renderer. Make sure the app works correctly.",
      ),
    ).toBe(false);
  });

  it("does not infer browser QA from build-status and KPI-dashboard checks", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;

    expect(
      executor.detectVisualQARequirement(
        "Check CI/CD pipeline health (last build status, any failures), review the KPI dashboard, and check for security advisories.",
      ),
    ).toBe(false);
  });

  it("still infers browser QA for explicit Vite web app shipping prompts", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;

    expect(
      executor.detectVisualQARequirement(
        "Build a Vite app for the customer dashboard and test it before shipping.",
      ),
    ).toBe(true);
  });

  it("sanitizes contradictory novelist franchise plans instead of reframing to original IP", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.workspace = { path: "/tmp/workspace" };
    executor.task = {
      id: "task-novelist",
      title: "Write a very interesting novel in Dune universe",
      prompt: "write a very interesting novel in Dune universe, use novelist skill",
      agentConfig: {},
    };
    executor.appliedSkills = [
      {
        skillId: "novelist",
        skillName: "Novelist",
        trigger: "slash",
        parameters: {
          canon_mode: "fanfiction",
          seed: "Write a very interesting novel in Dune universe.",
        },
        content: "novelist prompt",
        reason: "Applied via /novelist",
        appliedAt: Date.now(),
        contextDirectives: {
          artifactDirectories: [
            "/tmp/workspace/artifacts/skills/task-novelist/novelist",
            "/tmp/workspace/artifacts",
          ],
        },
      },
    ];
    executor.getContractPrompt = vi
      .fn()
      .mockReturnValue("write a very interesting novel in Dune universe, use novelist skill");
    executor.emitEvent = vi.fn();
    executor.getEffectiveTaskPathRootPolicy = vi.fn().mockReturnValue("disabled");
    executor.taskPinnedRootSource = "unset";
    executor.normalizeOverlappingPlanSteps = vi.fn((steps: Any[]) => steps);
    executor.normalizeWorkspaceAliasPathsInPlanSteps = vi.fn((steps: Any[]) => steps);
    executor.normalizeTaskPinnedRootPathsInPlanSteps = vi.fn((steps: Any[]) => steps);
    executor.ensureRequiredPlanSteps = vi.fn((plan: Any) => plan);
    executor.inferScaffoldRootFromPlanSteps = vi.fn().mockReturnValue(null);

    const sanitized = executor.sanitizePlan({
      description: "Build a legally distinct setting rather than using Dune canon.",
      steps: [
        {
          id: "1",
          description: "Reframe the project into an original universe.",
          kind: "primary",
          status: "pending",
        },
        {
          id: "2",
          description: "Write artifacts/world.md and artifacts/canon.md.",
          kind: "primary",
          status: "pending",
        },
      ],
    });

    expect(sanitized.description).toContain("Dune");
    expect(sanitized.description).not.toMatch(/legally distinct|original IP/i);
    expect(sanitized.steps[0].description).toContain("Dune universe");
    expect(sanitized.steps[0].description).not.toMatch(/original universe|legally distinct/i);
    expect(sanitized.steps[1].description).toContain(
      "/tmp/workspace/artifacts/skills/task-novelist/novelist/world.md",
    );
    expect(sanitized.steps[1].description).toContain(
      "/tmp/workspace/artifacts/skills/task-novelist/novelist/canon.md",
    );
  });

  it("forces strict step-intent alignment for novelist franchise runs", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      id: "task-novelist",
      title: "Write a very interesting novel in Dune universe",
      prompt: "write a very interesting novel in Dune universe, use novelist skill",
      agentConfig: {},
    };
    executor.appliedSkills = [
      {
        skillId: "novelist",
        skillName: "Novelist",
        trigger: "slash",
        parameters: {
          canon_mode: "fanfiction",
          seed: "Write a very interesting novel in Dune universe.",
        },
        content: "novelist prompt",
        reason: "Applied via /novelist",
        appliedAt: Date.now(),
        contextDirectives: {
          artifactDirectories: ["/tmp/workspace/artifacts/skills/task-novelist/novelist"],
        },
      },
    ];
    executor.getContractPrompt = vi
      .fn()
      .mockReturnValue("write a very interesting novel in Dune universe, use novelist skill");

    expect(executor.getStepIntentAlignmentPolicy()).toBe("strict");
  });
});
