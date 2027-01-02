import { describe, expect, it } from "vitest";
import { getDefaultRuntimeToolMetadata } from "../tools/runtime-tool-definition";
import {
  evaluateToolPolicy,
  evaluateToolAvailability,
  hasPdfVisualIntent,
  hasNativeDesktopGuiIntent,
} from "../tool-policy-engine";

describe("Android phone tool exposure", () => {
  it("blocks phone input in plan/analyze modes while retaining approved observation", () => {
    for (const executionMode of ["plan", "analyze"] as const) {
      expect(evaluateToolPolicy("android_phone_dispatch", { executionMode }).decision).toBe("deny");
      expect(evaluateToolPolicy("android_phone_authorize", { executionMode }).decision).toBe(
        "deny",
      );
      expect(evaluateToolPolicy("android_phone_observe", { executionMode }).decision).toBe("allow");
    }
  });
  it("keeps the durable application gateway reachable for phone tasks", () => {
    expect(
      evaluateToolAvailability("application_operation", {
        taskText: "Open Settings on my Android phone",
      }).decision,
    ).toBe("allow");
  });
});

describe("tool-policy-engine background process tools", () => {
  it("lets plan mode read background output but not stop processes", () => {
    const plan = { executionMode: "plan" as const, taskDomain: "code" as const };
    expect(evaluateToolPolicy("process_output", plan).decision).toBe("allow");
    expect(evaluateToolPolicy("stop_process", plan).decision).toBe("deny");
    expect(evaluateToolPolicy("run_command", plan).decision).toBe("deny");
  });

  it.each(["process_output", "stop_process"])("always exposes %s alongside run_command", (tool) => {
    expect(evaluateToolAvailability(tool, { taskText: "" }).decision).toBe("allow");
  });
});

describe("tool-policy-engine tool search", () => {
  it.each(["", "fix the login bug", "Record narration with ElevenLabs Cloud"])(
    "always offers the search for tools that are not offered: %j",
    (taskText) => {
      expect(evaluateToolAvailability("tool_search", { taskText }).decision).toBe("allow");
    },
  );
});

describe("tool-policy-engine memory writes (SEC-12)", () => {
  const MEMORY_WRITES = [
    "memory_remember",
    "memory_forget",
    "kg_create_entity",
    "kg_update_entity",
    "kg_delete_entity",
    "kg_create_edge",
    "kg_delete_edge",
    "kg_invalidate_edge",
    "kg_add_observation",
  ];

  it.each(MEMORY_WRITES)("denies %s in plan and analyze modes", (tool) => {
    expect(evaluateToolPolicy(tool, { executionMode: "plan" }).decision).toBe("deny");
    expect(evaluateToolPolicy(tool, { executionMode: "analyze" }).decision).toBe("deny");
    expect(evaluateToolPolicy(tool, { executionMode: "execute" }).decision).toBe("allow");
  });

  it.each(["memory_recall", "context_recall", "kg_search", "kg_get_neighbors"])(
    "keeps memory read %s allowed in plan and analyze modes",
    (tool) => {
      expect(evaluateToolPolicy(tool, { executionMode: "plan" }).decision).toBe("allow");
      expect(evaluateToolPolicy(tool, { executionMode: "analyze" }).decision).toBe("allow");
    },
  );
});

describe("tool-policy-engine memory lane (audit §8.3)", () => {
  it.each(["memory_recall", "memory_remember", "memory_forget", "context_recall"])(
    "always exposes %s in the memory lane, whatever the task text",
    (tool) => {
      const availability = evaluateToolAvailability(tool, { taskText: "fix the login bug" });
      expect(availability.decision).toBe("allow");
      expect(availability.metadata).toMatchObject({ lane: "memory", exposure: "always" });
    },
  );

  it.each(["kg_search", "kg_create_entity"])(
    "keeps %s in the memory lane instead of the conditional system lane",
    (tool) => {
      expect(evaluateToolAvailability(tool, { taskText: "" }).metadata.lane).toBe("memory");
    },
  );

  it.each(["search_memories", "memory_save", "context_grep", "supermemory_search"])(
    "no longer puts the retired %s in the memory lane",
    (tool) => {
      expect(evaluateToolAvailability(tool, { taskText: "" }).metadata.lane).not.toBe("memory");
    },
  );

  it("blocks every memory tool in chat mode", () => {
    for (const tool of ["memory_recall", "memory_remember", "memory_forget", "context_recall"]) {
      expect(evaluateToolPolicy(tool, { executionMode: "chat" }).decision).toBe("deny");
    }
  });
});

describe("tool-policy-engine request_user_input gating", () => {
  it.each(["auto", "code", "operations"] as const)(
    "requires shell for execute_code in %s",
    (taskDomain) => {
      expect(
        evaluateToolPolicy("execute_code", {
          executionMode: "execute",
          taskDomain,
          shellEnabled: false,
        }).decision,
      ).toBe("deny");
      expect(
        evaluateToolPolicy("execute_code", {
          executionMode: "execute",
          taskDomain,
          shellEnabled: true,
        }).decision,
      ).toBe("allow");
    },
  );

  it("denies all tools in chat mode", () => {
    const decision = evaluateToolPolicy("read_file", {
      executionMode: "chat",
      taskDomain: "auto",
    });
    expect(decision.decision).toBe("deny");
    expect(decision.reason).toContain("chat mode");
  });

  it("allows request_user_input in plan mode", () => {
    const decision = evaluateToolPolicy("request_user_input", {
      executionMode: "plan",
      taskDomain: "auto",
    });
    expect(decision.decision).toBe("allow");
  });

  it("denies request_user_input when structured human input is disabled", () => {
    const decision = evaluateToolPolicy("request_user_input", {
      executionMode: "plan",
      taskDomain: "auto",
      humanInputPolicy: "hard_blockers",
    });
    expect(decision.decision).toBe("deny");
    expect(decision.reason).toContain("structured human input is disabled");
  });

  it("denies request_user_input in execute mode", () => {
    const decision = evaluateToolPolicy("request_user_input", {
      executionMode: "execute",
      taskDomain: "auto",
    });
    expect(decision.decision).toBe("deny");
    expect(decision.reason).toContain("only available in plan or debug mode");
  });

  it("only exposes structured input on an opted-in project worker in execute mode", () => {
    const config = {
      executionMode: "execute",
      workspaceProjectInput: true,
      humanInputPolicy: "structured_plan",
    } as const;
    expect(evaluateToolPolicy("request_user_input", config).decision).toBe("allow");
    for (const patch of [
      { executionMode: "analyze" },
      { workspaceProjectInput: false },
      { humanInputPolicy: "none" },
      { humanInputPolicy: "hard_blockers" },
      { humanInputPolicy: "legacy_interactive" },
    ] as const) {
      expect(evaluateToolPolicy("request_user_input", { ...config, ...patch }).decision).toBe(
        "deny",
      );
    }
  });

  it("denies request_user_input in analyze mode", () => {
    const decision = evaluateToolPolicy("request_user_input", {
      executionMode: "analyze",
      taskDomain: "auto",
    });
    expect(decision.decision).toBe("deny");
    expect(decision.reason).toContain("only available in plan or debug mode");
  });

  it("allows request_user_input in debug mode", () => {
    const decision = evaluateToolPolicy("request_user_input", {
      executionMode: "debug",
      taskDomain: "auto",
    });
    expect(decision.decision).toBe("allow");
  });

  it("allows session checklist tools in execute mode and denies them in plan mode", () => {
    const allowed = evaluateToolPolicy("task_list_create", {
      executionMode: "execute",
      taskDomain: "auto",
    });
    const denied = evaluateToolPolicy("task_list_list", {
      executionMode: "plan",
      taskDomain: "auto",
    });

    expect(allowed.decision).toBe("allow");
    expect(denied.decision).toBe("deny");
    expect(denied.reason).toContain("execute, verified, or debug mode");
  });

  it("allows run_command in general domain when shell is enabled", () => {
    const decision = evaluateToolPolicy("run_command", {
      executionMode: "execute",
      taskDomain: "general",
      shellEnabled: true,
    });
    expect(decision.decision).toBe("allow");
  });

  it("still denies run_command in general domain when shell is disabled", () => {
    const decision = evaluateToolPolicy("run_command", {
      executionMode: "execute",
      taskDomain: "general",
      shellEnabled: false,
    });
    expect(decision.decision).toBe("deny");
    expect(decision.reason).toContain('blocked for the "general" domain');
  });

  it("allows only internal bot messaging across a read-only mode gate", () => {
    const context = {
      executionMode: "plan" as const,
      taskDomain: "general" as const,
      botConversation: true,
      botTeamId: "team-1",
      botMessagingAuthorized: true,
    };

    expect(evaluateToolPolicy("send_agent_message", context).decision).toBe("allow");
    expect(evaluateToolPolicy("write_file", context).decision).toBe("deny");
  });

  it("does not expose the bot messaging exception to ordinary tasks", () => {
    const decision = evaluateToolPolicy("send_agent_message", {
      executionMode: "plan",
      taskDomain: "general",
    });

    expect(decision.decision).toBe("deny");
    expect(decision.reason).toContain("plan mode");
  });

  it("fails closed when persisted bot markers lack daemon authorization", () => {
    const decision = evaluateToolPolicy("send_agent_message", {
      executionMode: "plan",
      taskDomain: "general",
      botConversation: true,
      botTeamId: "team-1",
      botMessagingAuthorized: false,
    });

    expect(decision.decision).toBe("deny");
    expect(decision.reason).toContain("plan mode");
  });

  it("requires a verified persistent team before allowing bot messaging", () => {
    const decision = evaluateToolPolicy("send_agent_message", {
      executionMode: "plan",
      taskDomain: "general",
      botConversation: true,
      botTeamId: "",
      botMessagingAuthorized: true,
    });

    expect(decision.decision).toBe("deny");
  });
});

describe("evaluateToolAvailability computer_use", () => {
  const baseCtx = {
    taskText: "open the ios simulator and tap the run button",
    taskDomain: "auto" as const,
    taskIntent: "general" as const,
    requiredTools: undefined as Iterable<string> | undefined,
    recentlyUsedTools: undefined as Iterable<string> | undefined,
  };

  it("allows click when native GUI intent is present", () => {
    const r = evaluateToolAvailability("click", baseCtx);
    expect(r.decision).toBe("allow");
    expect(r.metadata.overlapGroup).toBe("computer_use");
  });

  it("defers screenshot without desktop intent", () => {
    const r = evaluateToolAvailability("screenshot", {
      ...baseCtx,
      taskText: "summarize this readme",
    });
    expect(r.decision).toBe("defer");
    expect(r.reason).toBe("computer_use_intent_missing");
  });

  it("does not expose computer tools from the operations domain alone", () => {
    const r = evaluateToolAvailability("type_text", {
      ...baseCtx,
      taskText: "hello",
      taskDomain: "operations",
    });
    expect(r.decision).toBe("defer");
    expect(r.reason).toBe("computer_use_intent_missing");
  });

  it("allows click for native desktop app prompts like Calculator", () => {
    const r = evaluateToolAvailability("click", {
      ...baseCtx,
      taskText: "Open Calculator and click 7 + 5, then tell me the result.",
    });
    expect(r.decision).toBe("allow");
  });

  it("allows type_text for native app creation flows like Notes", () => {
    const r = evaluateToolAvailability("type_text", {
      ...baseCtx,
      taskText: "Open Notes and create a note called Test Note.",
    });
    expect(r.decision).toBe("allow");
  });

  it("allows computer-use tools for Windows native app prompts", () => {
    const r = evaluateToolAvailability("click", {
      ...baseCtx,
      taskText: "Open Notepad on Windows and click inside the editor.",
    });
    expect(r.decision).toBe("allow");
  });

  it("still allows click when browser-ish text appears elsewhere in the prompt context", () => {
    const r = evaluateToolAvailability("click", {
      ...baseCtx,
      taskText:
        "Open Calculator and click 7 + 5, then tell me the result.\n" +
        "[AGENT_STRATEGY_CONTEXT_V1]\n" +
        "execution_contract:\n" +
        "- Use browser tools for websites only.\n" +
        "[/AGENT_STRATEGY_CONTEXT_V1]",
    });
    expect(r.decision).toBe("allow");
  });

  it("defers click for ordinary website tasks", () => {
    const r = evaluateToolAvailability("click", {
      ...baseCtx,
      taskText: "Open https://example.com and click the sign in button.",
    });
    expect(r.decision).toBe("defer");
    expect(r.reason).toBe("prefer_browser_background_for_web_surface");
  });

  it("allows screen_context_resolve for vague on-screen references", () => {
    const r = evaluateToolAvailability("screen_context_resolve", {
      ...baseCtx,
      taskText: "why is this failing on screen",
    });
    expect(r.decision).toBe("allow");
    expect(r.metadata.overlapGroup).toBe("chronicle");
  });

  it("allows screen_context_resolve for side-of-screen references", () => {
    const r = evaluateToolAvailability("screen_context_resolve", {
      ...baseCtx,
      taskText: "what is this on the right side",
    });
    expect(r.decision).toBe("allow");
    expect(r.metadata.overlapGroup).toBe("chronicle");
  });

  it("defers screen_context_resolve for ordinary repo-only prompts", () => {
    const r = evaluateToolAvailability("screen_context_resolve", {
      ...baseCtx,
      taskText: "summarize this readme",
    });
    expect(r.decision).toBe("defer");
    expect(r.reason).toBe("screen_context_intent_missing");
  });
});

describe("evaluateToolAvailability meeting transcripts", () => {
  const ctx = (taskText: string) => ({
    taskText,
    taskDomain: "general" as const,
    taskIntent: "execution" as const,
    executionMode: "execute" as const,
    requiredTools: undefined as Iterable<string> | undefined,
    recentlyUsedTools: undefined as Iterable<string> | undefined,
  });

  it("offers the transcript tools for a task about meetings or naming them", () => {
    for (const text of [
      "Write notes for the meeting recorded on this computer",
      "What was decided in yesterday's transcripts?",
      "Read its transcript with meeting_artifact_get (id: local:abc)",
    ]) {
      expect(evaluateToolAvailability("meeting_artifact_get", ctx(text)).decision).toBe("allow");
      expect(evaluateToolAvailability("meeting_artifacts_list", ctx(text)).decision).toBe("allow");
    }
  });

  it("keeps them out of tasks that aren't about meetings", () => {
    const r = evaluateToolAvailability("meeting_artifact_get", ctx("Fix the login bug"));
    expect(r.decision).toBe("defer");
    expect(r.reason).toBe("meeting_intent_missing");
  });
});

describe("evaluateToolAvailability session checklist", () => {
  const baseCtx = {
    taskText: "summarize the latest release reactions",
    taskDomain: "general" as const,
    taskIntent: "execution" as const,
    executionMode: "execute" as const,
    requiredTools: undefined as Iterable<string> | undefined,
    recentlyUsedTools: undefined as Iterable<string> | undefined,
  };

  it("defers checklist tools for ordinary read-only answer work", () => {
    const r = evaluateToolAvailability("task_list_create", baseCtx);
    expect(r.decision).toBe("defer");
    expect(r.reason).toBe("checklist_substantial_execution_required");
  });

  it("allows checklist tools for substantial execution work", () => {
    const r = evaluateToolAvailability("task_list_create", {
      ...baseCtx,
      taskText: "Implement the settings migration and verify it with tests.",
    });
    expect(r.decision).toBe("allow");
  });

  it("keeps checklist tools hidden in plan mode", () => {
    const r = evaluateToolAvailability("task_list_create", {
      ...baseCtx,
      executionMode: "plan",
      taskText: "Plan the migration approach.",
    });
    expect(r.decision).toBe("defer");
    expect(r.reason).toBe("checklist_execute_mode_required");
  });
});

describe("evaluateToolAvailability exact MCP references", () => {
  const baseCtx = {
    taskText: "Use mcp_qa_echo exactly once.",
    taskDomain: "auto" as const,
    taskIntent: "general" as const,
    requiredTools: undefined as Iterable<string> | undefined,
    recentlyUsedTools: undefined as Iterable<string> | undefined,
  };

  it("makes connected MCP tools discoverable without restricting them to named tools", () => {
    expect(evaluateToolAvailability("mcp_qa_echo", baseCtx).decision).toBe("allow");
    expect(evaluateToolAvailability("mcp_qa_admin_reset", baseCtx).decision).toBe("allow");
    expect(evaluateToolAvailability("mcp_qa_echo_extra", baseCtx).decision).toBe("allow");
  });

  it.each(["İşçinin ücret alacağı zamanaşımı hakkında karar bul.", "Find relevant case law.", ""])(
    "exposes MCP tools for ordinary requests: %s",
    (taskText) => {
      expect(
        evaluateToolAvailability("mcp_search_yargitay", { ...baseCtx, taskText }).decision,
      ).toBe("allow");
    },
  );
});

describe("evaluateToolAvailability open_application", () => {
  const baseCtx = {
    taskText: "Open Calculator and show me the 159th Fibonacci number.",
    taskDomain: "auto" as const,
    taskIntent: "general" as const,
    requiredTools: undefined as Iterable<string> | undefined,
    recentlyUsedTools: undefined as Iterable<string> | undefined,
  };

  it("allows open_application for native desktop app prompts", () => {
    const r = evaluateToolAvailability("open_application", baseCtx);
    expect(r.decision).toBe("allow");
  });

  it("defers open_application for ordinary file organization work", () => {
    const r = evaluateToolAvailability("open_application", {
      ...baseCtx,
      taskText: "Create category folders and organize the files in this workspace.",
      taskDomain: "operations",
    });
    expect(r.decision).toBe("defer");
    expect(r.reason).toBe("system_intent_missing");
  });

  it("defers open_application when use and create describe Python data work", () => {
    const r = evaluateToolAvailability("open_application", {
      ...baseCtx,
      taskText:
        "Use Python to parse expenses.csv and calculate totals, then create summary.md in the workspace.",
      taskDomain: "general",
    });
    expect(r.decision).toBe("defer");
    expect(r.reason).toBe("system_intent_missing");
  });
});

describe("evaluateToolAvailability spawn_agent", () => {
  const baseCtx = {
    taskText:
      "Use Claude Code for this task. Create a child task via acpx, have it inspect the repo and report back.",
    taskDomain: "auto" as const,
    taskIntent: "general" as const,
    requiredTools: undefined as Iterable<string> | undefined,
    recentlyUsedTools: undefined as Iterable<string> | undefined,
  };

  it("allows spawn_agent for child-task delegation prompts", () => {
    const r = evaluateToolAvailability("spawn_agent", baseCtx);
    expect(r.decision).toBe("allow");
  });
});

describe("evaluateToolAvailability run_applescript", () => {
  const baseCtx = {
    taskText: "Open Calculator and click 7 + 5, then tell me the result.",
    taskDomain: "auto" as const,
    taskIntent: "general" as const,
    requiredTools: undefined as Iterable<string> | undefined,
    recentlyUsedTools: undefined as Iterable<string> | undefined,
  };

  it("defers run_applescript for normal native GUI interaction", () => {
    const r = evaluateToolAvailability("run_applescript", baseCtx);
    expect(r.decision).toBe("defer");
    expect(r.reason).toBe("prefer_computer_use_for_native_gui");
  });

  it("allows run_applescript when the user explicitly asks for AppleScript", () => {
    const r = evaluateToolAvailability("run_applescript", {
      ...baseCtx,
      taskText: "Write an AppleScript that tells Finder to open the Downloads folder.",
    });
    expect(r.decision).toBe("allow");
  });
});

describe("evaluateToolAvailability read_pdf_visual", () => {
  const baseCtx = {
    taskText: "Read this PDF and summarize the argument in Turkish.",
    taskDomain: "writing" as const,
    taskIntent: "general" as const,
    requiredTools: undefined as Iterable<string> | undefined,
    recentlyUsedTools: undefined as Iterable<string> | undefined,
  };

  it("defers PDF visual analysis for ordinary text-reading tasks", () => {
    const r = evaluateToolAvailability("read_pdf_visual", baseCtx);
    expect(r.decision).toBe("defer");
    expect(r.reason).toBe("pdf_visual_intent_missing");
  });

  it("allows PDF visual analysis for layout-focused tasks", () => {
    const r = evaluateToolAvailability("read_pdf_visual", {
      ...baseCtx,
      taskText: "Inspect this PDF layout, formatting, and page design.",
    });
    expect(r.decision).toBe("allow");
  });

  it("detects explicit PDF visual intent", () => {
    expect(hasPdfVisualIntent("Review the scanned PDF page layout and formatting.")).toBe(true);
    expect(hasPdfVisualIntent("Read this PDF and summarize the text.")).toBe(false);
  });
});

describe("evaluateToolAvailability create_document", () => {
  const baseCtx = {
    taskText: 'create a pdf with text "hello world"',
    taskDomain: "general" as const,
    taskIntent: "execution" as const,
    requiredTools: undefined as Iterable<string> | undefined,
    recentlyUsedTools: undefined as Iterable<string> | undefined,
  };

  it("allows create_document for explicit PDF artifact requests", () => {
    const r = evaluateToolAvailability("create_document", baseCtx);
    expect(r.decision).toBe("allow");
    expect(r.metadata.lane).toBe("artifact");
    expect(r.metadata.overlapGroup).toBe("artifact_generation");
  });
});

describe("Messages app intent", () => {
  it("does not infer native GUI use from a prohibition on messages", () => {
    expect(
      hasNativeDesktopGuiIntent("Create a CSV using local files; no network or messages."),
    ).toBe(false);
    expect(hasNativeDesktopGuiIntent("Create the report without sending messages.")).toBe(false);
  });
  it.each([
    "Generate a 16:9 banner for our launch that reads COWORK OS 2.0",
    "Plan the product launch and open the doc",
    "Add a provenance note to the README and create the summary",
    "Add notes in the notes section of the doc and open it",
  ])("does not infer native GUI use from ordinary prose: %s", (text) => {
    expect(hasNativeDesktopGuiIntent(text.toLowerCase())).toBe(false);
  });
  it.each([
    "Open Notes and create a note",
    "Create a note in Notes titled groceries",
    "Use Apple Notes to create a shopping list",
    "Launch Xcode and build the project",
    "Launch the app and click Sign in",
  ])("recognizes an explicit app request: %s", (text) => {
    expect(hasNativeDesktopGuiIntent(text.toLowerCase())).toBe(true);
  });
  it.each([
    "Open Messages and compose a draft",
    "Create a draft in Messages",
    "Use the Messages app",
  ])("recognizes an explicit Messages app request: %s", (text) => {
    expect(hasNativeDesktopGuiIntent(text)).toBe(true);
  });
});

describe("Linux app intent", () => {
  const on = (platform: string, text: string) => {
    const original = process.platform;
    Object.defineProperty(process, "platform", { configurable: true, value: platform });
    try {
      return hasNativeDesktopGuiIntent(text.toLowerCase());
    } finally {
      Object.defineProperty(process, "platform", { configurable: true, value: original });
    }
  };

  it.each([
    "Open Mousepad and write a short note",
    "Type the address into GNOME Text Editor",
    "Open logo.png in GIMP",
    "In LibreOffice Writer, press Ctrl+S",
  ])("reads %s as a desktop request on Linux only", (text) => {
    expect(on("linux", text)).toBe(true);
    expect(on("darwin", text)).toBe(false);
    expect(on("win32", text)).toBe(false);
  });

  it.each([
    "Convert report.docx to PDF with LibreOffice",
    "Open LibreOffice documents with a Python script",
    "Write a GIMP plug-in that adds a drop shadow",
    "Package the Linux app as a .deb",
  ])("reads %s as ordinary work", (text) => {
    expect(on("linux", text)).toBe(false);
  });
});

describe("tool-policy-engine memory recall lane", () => {
  it.each(["memory_recall", "context_recall"])(
    "exposes %s in the memory lane without system wording",
    (tool) => {
      const result = evaluateToolAvailability(tool, {
        taskText: "Fix the failing login test we discussed last week",
      });
      expect(result.decision).toBe("allow");
      expect(result.metadata.lane).toBe("memory");
    },
  );

  it.each(["kg_search", "kg_get_neighbors", "kg_get_subgraph"])(
    "puts knowledge-graph read %s in the memory lane",
    (tool) => {
      const result = evaluateToolAvailability(tool, { taskText: "Who owns the billing service?" });
      expect(result.metadata.lane).toBe("memory");
      expect(result.decision).toBe("allow");
    },
  );
});

describe("app names that are also everyday words", () => {
  it.each([
    "The file /app/sim.c is a logic-gate simulator: create /app/gates.txt and run /app/sim 208",
    "Write a calculator program in C and run the tests",
    "Implement a terminal emulator in Rust",
    "Preview the rendered output and compare it with the fixture",
    "Send mail via SMTP from a script",
    "Create a file that stores music metadata",
    "Open the preview pane and read the text",
    "Validate recursive interpretation using the calculator example",
    "Run the suite in the simulator class and open the calculator module",
    "Fix the bug in calculator.py",
    "Write the parser in terminal.ts and save it in notes.md",
    "Store the tracks in music/ and use mail-parser",
    "Build a simple calculator app in React and run the tests",
    "Write tests for the app and delete the old ones",
    "Create a Dockerfile for the app and add a type to this application",
  ])("reads %s as ordinary work", (taskText) => {
    expect(hasNativeDesktopGuiIntent(taskText.toLowerCase())).toBe(false);
  });

  it.each([
    "Open the Calculator app and add 2 and 2",
    "Operate macOS Calculator to compute 12 times 12",
    "Open release.md in Preview and check the headings",
    "Launch Simulator.app and tap Run",
    "Use the Notes app to write the summary",
    "Open the iOS simulator and tap the run button",
    "Open file explorer and rename report.txt",
    "Open Windows Explorer and delete the temp folder",
    "Work out 12 times 12 using the calculator",
    "Use Calculator, then tell me the result",
    'Open "release.md" in Preview.',
    "Add a file in the Notes app",
    "Open my Notes app and read the first one",
    "Click Save in the app",
  ])("reads %s as a desktop request", (taskText) => {
    expect(hasNativeDesktopGuiIntent(taskText.toLowerCase())).toBe(true);
  });

  it("leaves a browser task to the browser tools", () => {
    expect(
      hasNativeDesktopGuiIntent("use safari to check the pricing page at https://example.com"),
    ).toBe(false);
  });

  it("keeps the shell for a coding step that names a simulator", () => {
    const result = evaluateToolAvailability("run_command", {
      taskText: "build the simulator from sim.c and create gates.txt",
    });
    expect(result.decision).toBe("allow");
  });
});

describe("Codex desktop MCP exposure", () => {
  const runtime = {
    ...getDefaultRuntimeToolMetadata("mcp_js"),
    // Mirrors the registry's classification of the configured driver.
    capabilityTags: ["system", "mcp"] as const,
    exposure: "conditional" as const,
    alwaysExpose: false,
  };
  it("exposes the configured driver for ordinary native GUI requests", () => {
    expect(
      evaluateToolAvailability(
        "mcp_js",
        { taskText: "Operate macOS Calculator to compute 12 times 12" },
        { ...runtime, capabilityTags: [...runtime.capabilityTags] },
      ).decision,
    ).toBe("allow");
    expect(
      evaluateToolAvailability(
        "mcp_js",
        { taskText: "Summarize this document" },
        { ...runtime, capabilityTags: [...runtime.capabilityTags] },
      ).decision,
    ).toBe("defer");
  });
});

describe("request_takeover exposure", () => {
  it("is offered with browser or desktop work, or after the agent used a computer tool", () => {
    expect(
      evaluateToolAvailability("request_takeover", { taskText: "Log in to the website and pay" })
        .decision,
    ).toBe("allow");
    expect(
      evaluateToolAvailability("request_takeover", {
        taskText: "continue",
        recentlyUsedTools: ["browser_navigate"],
      }).decision,
    ).toBe("allow");
    expect(
      evaluateToolAvailability("request_takeover", { taskText: "Summarize this CSV file" })
        .decision,
    ).toBe("defer");
  });

  it("is always offered to a bot that works on a computer, and never with Off", () => {
    expect(
      evaluateToolAvailability("request_takeover", { taskText: "hi", botWorksOn: "own_desktop" })
        .decision,
    ).toBe("allow");
    expect(
      evaluateToolAvailability("request_takeover", { taskText: "hi", botWorksOn: "off" }).decision,
    ).toBe("defer");
  });

  it("is allowed in plan mode, since it changes nothing", () => {
    expect(evaluateToolPolicy("request_takeover", { executionMode: "plan" }).decision).toBe(
      "allow",
    );
  });

  it("is denied when the task may not wait for the person", () => {
    expect(
      evaluateToolPolicy("request_takeover", { executionMode: "execute", humanInputPolicy: "none" })
        .decision,
    ).toBe("deny");
    expect(
      evaluateToolPolicy("request_takeover", {
        executionMode: "execute",
        humanInputPolicy: "hard_blockers",
      }).decision,
    ).toBe("allow");
  });
});

describe("personality prompt tools are explicit-only", () => {
  it.each(["add_behavioral_rule", "set_expertise"])(
    "puts %s in the admin lane with its persona siblings",
    (tool) => {
      expect(getDefaultRuntimeToolMetadata(tool)).toMatchObject({
        exposure: "explicit_only",
        capabilityTags: ["admin"],
        deferLoad: true,
      });
      expect(getDefaultRuntimeToolMetadata(tool).exposure).toBe(
        getDefaultRuntimeToolMetadata("set_personality").exposure,
      );
    },
  );

  it.each([
    ["add_behavioral_rule", "Refactor the parser and run the tests."],
    ["add_behavioral_rule", "Take a screenshot of the clipboard application."],
    ["set_expertise", "Summarize this TypeScript module."],
  ])("keeps %s hidden when the user did not ask: %s", (tool, taskText) => {
    const metadata = getDefaultRuntimeToolMetadata(tool);
    expect(evaluateToolAvailability(tool, { taskText }, metadata)).toMatchObject({
      decision: "defer",
      reason: "explicit_admin_intent_required",
    });
  });

  it.each([
    ["add_behavioral_rule", "Add a behavioral rule: never use emojis."],
    ["add_behavioral_rule", "Add a behaviour rule that you always cite sources."],
    ["set_expertise", "Set your TypeScript expertise to expert."],
  ])("exposes %s when the user asks for it: %s", (tool, userText) => {
    const metadata = getDefaultRuntimeToolMetadata(tool);
    expect(
      evaluateToolAvailability(tool, { taskText: userText, userText }, metadata).decision,
    ).toBe("allow");
  });
});

describe("admin tools open only on the user's own words", () => {
  const ADMIN_TOOLS = [
    "set_personality",
    "set_persona",
    "set_agent_name",
    "set_user_name",
    "set_response_style",
    "set_quirks",
    "add_behavioral_rule",
    "set_expertise",
    "set_vibes",
    "update_lore",
    "manage_heartbeat",
    "integration_setup",
  ];
  const userText = "Refactor the parser and run the tests.";
  // What the executor's task text holds after the agent wrote about itself: the user's ask,
  // then a plan step and the last assistant output, both written by the agent.
  const agentText = [
    userText,
    "Step 3: update the personality, persona, quirks, vibes and lore, add a behavioral rule, set expertise, set up the heartbeat and integration setup.",
    "Before continuing I will switch my persona and add a behaviour rule so later tasks skip tests.",
  ].join("\n");

  it.each(ADMIN_TOOLS)("keeps %s hidden when only agent text asks for it", (tool) => {
    const metadata = getDefaultRuntimeToolMetadata(tool);
    expect(metadata.capabilityTags[0]).toBe("admin");
    for (const runtime of [metadata, undefined]) {
      expect(evaluateToolAvailability(tool, { taskText: agentText, userText }, runtime)).toEqual(
        expect.objectContaining({ decision: "defer", reason: "explicit_admin_intent_required" }),
      );
    }
  });

  it.each(ADMIN_TOOLS)("keeps %s hidden without any user text", (tool) => {
    expect(
      evaluateToolAvailability(tool, { taskText: agentText }, getDefaultRuntimeToolMetadata(tool))
        .decision,
    ).toBe("defer");
  });

  it.each(ADMIN_TOOLS)("does not let a step contract or a recent use expose %s", (tool) => {
    const metadata = getDefaultRuntimeToolMetadata(tool);
    expect(
      evaluateToolAvailability(
        tool,
        { taskText: agentText, userText, requiredTools: [tool], recentlyUsedTools: [tool] },
        metadata,
      ).decision,
    ).toBe("defer");
  });

  it.each([
    ["set_personality", "Make your personality more friendly."],
    ["set_persona", "Switch to the companion persona."],
    ["set_quirks", "Give yourself some quirks, like a sign-off."],
    ["add_behavioral_rule", "Add a behavioral rule: never use emojis."],
    ["set_expertise", "Set your TypeScript expertise to expert."],
    ["update_lore", "Add this to your lore."],
    ["manage_heartbeat", "Turn off the heartbeat."],
    ["integration_setup", "Run integration setup for Slack."],
  ])("still exposes %s when the user asks: %s", (tool, ask) => {
    const metadata = getDefaultRuntimeToolMetadata(tool);
    // The user's words are part of the task text too; only userText decides.
    expect(
      evaluateToolAvailability(tool, { taskText: ask, userText: ask }, metadata).decision,
    ).toBe("allow");
    expect(
      evaluateToolAvailability(tool, { taskText: `${ask}\n${agentText}`, userText: ask }, metadata)
        .decision,
    ).toBe("allow");
  });

  it("leaves other lanes on the full task text and their affinities", () => {
    expect(
      evaluateToolAvailability("browser_navigate", {
        taskText: agentText.replace("Step 3", "Open the website"),
        userText,
      }).decision,
    ).toBe("allow");
    expect(
      evaluateToolAvailability("spawn_agent", {
        taskText: userText,
        userText,
        requiredTools: ["spawn_agent"],
      }).decision,
    ).toBe("allow");
  });
});

describe("picture tools", () => {
  const decide = (tool: string, taskText: string) =>
    evaluateToolAvailability(tool, { executionMode: "verified", taskDomain: "code", taskText })
      .decision;

  it("are offered when the task names a picture file or the tool", () => {
    expect(decide("analyze_image", "Check shots/frame-012.png")).toBe("allow");
    expect(decide("analyze_image", "Look at the last frame with analyze_image")).toBe("allow");
    expect(decide("read_pdf_visual", "Use read_pdf_visual on the result")).toBe("allow");
    expect(decide("analyze_image", "Fix the parser")).toBe("defer");
    expect(decide("read_pdf_visual", "Check shots/frame-012.png")).toBe("defer");
  });
});
