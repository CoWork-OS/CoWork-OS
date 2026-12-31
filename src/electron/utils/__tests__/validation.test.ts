import { describe, expect, it } from "vitest";
import {
  BuiltinToolsSettingsSaveSchema,
  AgentRoleDesktopGroupSchema,
  AgentRoleDesktopHostSchema,
  AgentRoleWorksOnSchema,
  validateInput,
  AgentConfigSchema,
  WorkspaceCreateSchema,
  WorkspacePermissionsUpdateSchema,
  TaskCreateSchema,
  TaskWorkspaceUpdateSchema,
  TaskModelSelectionSchema,
  TaskRecoverySchema,
  AgentRoleModelFieldsSchema,
  TaskMessageSchema,
  ApprovalResponseSchema,
  GuardrailSettingsSchema,
  ChannelConfigSchema,
  EmailChannelConfigSchema,
  AddEmailChannelSchema,
  AddBlueBubblesChannelSchema,
  AddGoogleChatChannelSchema,
  AddFeishuChannelSchema,
  AddWeComChannelSchema,
  AddChannelSchema,
  PersonalityConfigV2Schema,
} from "../validation";
import { z } from "zod";
import { DEFAULT_GUARDRAIL_SETTINGS } from "../../../shared/guardrail-defaults";
import { MAX_CONNECTORS_OFF, MAX_CONNECTOR_ID_LENGTH } from "../../../shared/connectors-off";

describe("SPACE workspace configuration", () => {
  it("preserves explicit file selection and strips legacy shell switches", () => {
    const selection = {
      sandboxType: "space",
      spaceConfig: {
        template: "offline:latest",
        inputPaths: ["input.csv"],
        outputPaths: ["result.csv"],
      },
    };
    expect(WorkspacePermissionsUpdateSchema.parse({ ...selection, shell: true })).toEqual(
      selection,
    );
    expect(
      WorkspaceCreateSchema.parse({ name: "test", path: "/tmp/test", permissions: selection })
        .permissions,
    ).toMatchObject(selection);
  });
  it("refuses credentials, traversal, and oversized selections", () => {
    for (const spaceConfig of [
      { template: "test", token: "secret" },
      { template: "bad@tag" },
      { template: "test", inputPaths: ["input", "input"] },
      { template: "test", outputPaths: [".git /config"] },
      { template: "test", inputPaths: ["../secret"] },
      { template: "test", outputPaths: [".cowork/policy/local.json"] },
      { template: "test", inputPaths: Array(65).fill("a") },
    ])
      expect(
        WorkspacePermissionsUpdateSchema.safeParse({ sandboxType: "space", spaceConfig }).success,
      ).toBe(false);
  });
});

describe("task checkout configuration", () => {
  it("preserves valid per-task worktree options", () => {
    expect(
      AgentConfigSchema.parse({ worktreeMode: "worktree", worktreeBaseBranch: "feature/base" }),
    ).toEqual({ worktreeMode: "worktree", worktreeBaseBranch: "feature/base" });
    expect(AgentConfigSchema.parse({ worktreeMode: "local" }).worktreeMode).toBe("local");
  });
  it("rejects invalid modes and empty starting branches", () => {
    expect(AgentConfigSchema.safeParse({ worktreeMode: "elsewhere" }).success).toBe(false);
    expect(AgentConfigSchema.safeParse({ worktreeBaseBranch: " " }).success).toBe(false);
  });
});

describe("validateInput", () => {
  const simpleSchema = z.object({
    name: z.string().min(1),
    age: z.number().int().positive(),
  });

  it("returns parsed data for valid input", () => {
    const result = validateInput(simpleSchema, { name: "Alice", age: 30 });
    expect(result).toEqual({ name: "Alice", age: 30 });
  });

  it("throws on invalid input with error details", () => {
    expect(() => validateInput(simpleSchema, { name: "", age: -1 })).toThrow("Invalid input:");
  });

  it("includes context in error message when provided", () => {
    expect(() => validateInput(simpleSchema, { name: "" }, "user profile")).toThrow(
      "Invalid user profile:",
    );
  });

  it("includes field paths in error message", () => {
    try {
      validateInput(simpleSchema, { name: "ok", age: "not a number" });
    } catch (e: Any) {
      expect(e.message).toContain("age");
    }
  });
});

describe("BuiltinToolsSettingsSaveSchema", () => {
  const save = (settings: unknown) => validateInput(BuiltinToolsSettingsSaveSchema, settings);

  it("keeps the other fields and the switches that let tools run without asking", () => {
    const settings = { version: "1", toolAutoApprove: { analyze_image: true, run_command: false } };
    expect(save(settings)).toEqual(settings);
    expect(save({ version: "1" })).toEqual({ version: "1" });
  });

  it.each([
    null,
    "settings",
    { toolAutoApprove: { analyze_image: "true" } },
    { toolAutoApprove: { analyze_image: 1 } },
    { toolAutoApprove: ["analyze_image"] },
    { toolAutoApprove: { ["x".repeat(201)]: true } },
    {
      toolAutoApprove: Object.fromEntries(
        Array.from({ length: 501 }, (_, index) => [`tool_${index}`, true]),
      ),
    },
  ])("refuses a malformed value (case %#)", (settings) => {
    expect(() => save(settings)).toThrow();
  });
});

describe("PersonalityConfigV2Schema", () => {
  it("accepts every communication style value exposed by the Personality UI", () => {
    const result = PersonalityConfigV2Schema.safeParse({
      version: 2,
      style: {
        emojiUsage: "expressive",
        responseLength: "detailed",
        codeCommentStyle: "verbose",
        explanationDepth: "teaching",
        formality: "formal",
        structurePreference: "headers",
        proactivity: "proactive",
        errorHandling: "detailed",
      },
    });

    expect(result.success).toBe(true);
  });

  it("normalizes legacy communication style values before saving", () => {
    const result = PersonalityConfigV2Schema.safeParse({
      version: 2,
      style: {
        codeCommentStyle: "thorough",
        explanationDepth: "minimal",
        structurePreference: "prose",
        errorHandling: "technical",
      },
      contextOverrides: [
        {
          mode: "coding",
          styleOverrides: {
            explanationDepth: "thorough",
            structurePreference: "mixed",
          },
        },
      ],
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.style).toMatchObject({
      codeCommentStyle: "verbose",
      explanationDepth: "expert",
      structurePreference: "freeform",
      errorHandling: "detailed",
    });
    expect(result.data.contextOverrides?.[0]?.styleOverrides).toMatchObject({
      explanationDepth: "teaching",
      structurePreference: "structured",
    });
  });
});

describe("WorkspaceCreateSchema", () => {
  it("validates a minimal workspace", () => {
    const result = WorkspaceCreateSchema.safeParse({
      name: "My Workspace",
      path: "/home/user/workspace",
    });
    expect(result.success).toBe(true);
  });

  it("rejects empty name", () => {
    const result = WorkspaceCreateSchema.safeParse({
      name: "",
      path: "/home/user/workspace",
    });
    expect(result.success).toBe(false);
  });

  it("rejects empty path", () => {
    const result = WorkspaceCreateSchema.safeParse({
      name: "Test",
      path: "",
    });
    expect(result.success).toBe(false);
  });

  it("validates with permissions", () => {
    const result = WorkspaceCreateSchema.safeParse({
      name: "Test",
      path: "/tmp/test",
      permissions: {
        read: true,
        write: false,
        delete: false,
        network: true,
        shell: false,
        unrestrictedFileAccess: false,
      },
    });
    expect(result.success).toBe(true);
  });

  it("rejects name exceeding max length", () => {
    const result = WorkspaceCreateSchema.safeParse({
      name: "x".repeat(501),
      path: "/tmp/test",
    });
    expect(result.success).toBe(false);
  });
});

describe("the runtime of a session", () => {
  const agentId = "11111111-1111-4111-8111-111111111111";
  const accepts = (externalRuntime: object) =>
    AgentConfigSchema.safeParse({ externalRuntime }).success;

  it("takes an added agent by its id, never a command or a permission of its own", () => {
    expect(accepts({ kind: "agent", agentId, options: { model: "a/b" } })).toBe(true);
    for (const more of [
      { agentId: "opencode" },
      { command: "/tmp/evil" },
      { permissionMode: "approve-all" },
      { options: { model: 1 } },
      { options: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`o${i}`, "x"])) },
    ]) {
      expect(accepts({ kind: "agent", agentId, ...more })).toBe(false);
    }
  });
});

describe("TaskCreateSchema", () => {
  it("accepts a stable UUID submission id and refuses malformed request identities", () => {
    const input = {
      title: "First task",
      prompt: "Write a brief.",
      workspaceId: "11111111-1111-4111-8111-111111111111",
      submissionId: "22222222-2222-4222-8222-222222222222",
    };
    expect(TaskCreateSchema.parse(input).submissionId).toBe(input.submissionId);
    expect(TaskCreateSchema.safeParse({ ...input, submissionId: "bad-id" }).success).toBe(false);
  });

  it("accepts bounded role choices only for ordinary task creation and rejects raw IDs", () => {
    const input = {
      title: "Task",
      prompt: "@QA check this",
      workspaceId: "11111111-1111-4111-8111-111111111111",
    };
    const qa = { id: "qa", label: "QA", source: "agent", iconKey: "agent" };
    const selected = { ...input, agentMentions: [qa] };
    expect(TaskCreateSchema.parse(selected).agentMentions).toEqual([qa]);
    expect(TaskCreateSchema.parse({ ...input, mentionedAgentRoleIds: ["qa"] })).not.toHaveProperty(
      "mentionedAgentRoleIds",
    );
    for (const agentMentions of [
      [{ ...qa, id: "" }],
      [{ ...qa, source: "everyone" }],
      [{ ...qa, source: "builtin" }],
      [{ ...qa, permissions: ["shell"] }],
      Array(65).fill(qa),
    ]) {
      expect(TaskCreateSchema.safeParse({ ...input, agentMentions }).success).toBe(false);
    }
    expect(
      TaskCreateSchema.safeParse({
        ...selected,
        submissionId: "22222222-2222-4222-8222-222222222222",
      }).success,
    ).toBe(false);
  });

  it("preserves first-turn connector exclusions and rejects malformed or oversized lists", () => {
    const task = { title: "Test", prompt: "Review notes", workspaceId: "__temp_workspace__" };
    const parse = (connectorsOff: unknown) =>
      TaskCreateSchema.safeParse({ ...task, agentConfig: { connectorsOff } });
    const result = parse([" server-a ", "server-b", "server-a"]);
    expect(result.success && result.data.agentConfig?.connectorsOff).toEqual([
      "server-a",
      "server-b",
    ]);
    expect(parse([]).success).toBe(true);
    for (const invalid of [
      [""],
      [1],
      ["x".repeat(MAX_CONNECTOR_ID_LENGTH + 1)],
      Array.from({ length: MAX_CONNECTORS_OFF + 1 }, (_, index) => String(index)),
    ]) {
      expect(parse(invalid).success).toBe(false);
    }
  });

  it("preserves the Build composer origin through task creation validation", () => {
    const result = TaskCreateSchema.parse({
      title: "Build tracker",
      prompt: "x".repeat(1100),
      workspaceId: "__temp_workspace__",
      agentConfig: { taskOrigin: "build" },
    });
    expect(result.agentConfig?.taskOrigin).toBe("build");
    expect(
      TaskCreateSchema.safeParse({ ...result, agentConfig: { taskOrigin: "unknown" } }).success,
    ).toBe(false);
  });
  it("validates with UUID workspaceId", () => {
    const result = TaskCreateSchema.safeParse({
      title: "Test Task",
      prompt: "Do something",
      workspaceId: "550e8400-e29b-41d4-a716-446655440000",
    });
    expect(result.success).toBe(true);
  });

  it("validates with temp workspace ID", () => {
    const result = TaskCreateSchema.safeParse({
      title: "Test Task",
      prompt: "Do something",
      workspaceId: "__temp_workspace__",
    });
    expect(result.success).toBe(true);
  });

  it("validates with session temp workspace ID", () => {
    const result = TaskCreateSchema.safeParse({
      title: "Test Task",
      prompt: "Do something",
      workspaceId: "__temp_workspace__:session-123",
    });
    expect(result.success).toBe(true);
  });

  it("rejects invalid workspaceId", () => {
    const result = TaskCreateSchema.safeParse({
      title: "Test Task",
      prompt: "Do something",
      workspaceId: "not-a-uuid",
    });
    expect(result.success).toBe(false);
  });

  it("rejects empty title", () => {
    const result = TaskCreateSchema.safeParse({
      title: "",
      prompt: "Do something",
      workspaceId: "__temp_workspace__",
    });
    expect(result.success).toBe(false);
  });

  it("rejects empty prompt", () => {
    const result = TaskCreateSchema.safeParse({
      title: "Test",
      prompt: "",
      workspaceId: "__temp_workspace__",
    });
    expect(result.success).toBe(false);
  });

  it("accepts optional budgetTokens", () => {
    const result = TaskCreateSchema.safeParse({
      title: "Test",
      prompt: "Do it",
      workspaceId: "__temp_workspace__",
      budgetTokens: 50000,
    });
    expect(result.success).toBe(true);
  });

  it("accepts the optional asynchronous title-generation flag", () => {
    const result = TaskCreateSchema.safeParse({
      title: "Fallback title",
      prompt: "Do it",
      workspaceId: "__temp_workspace__",
      generateTitle: true,
    });
    expect(result.success).toBe(true);
  });

  it("accepts the execution mode source persisted by task strategy", () => {
    const result = TaskCreateSchema.safeParse({
      title: "Strategy task",
      prompt: "Do it",
      workspaceId: "__temp_workspace__",
      agentConfig: {
        executionMode: "plan",
        executionModeSource: "strategy",
      },
    });
    expect(result.success).toBe(true);
  });
});

describe("TaskWorkspaceUpdateSchema", () => {
  it("validates a task workspace update with a persistent workspace", () => {
    const result = TaskWorkspaceUpdateSchema.safeParse({
      taskId: "550e8400-e29b-41d4-a716-446655440000",
      workspaceId: "550e8400-e29b-41d4-a716-446655440001",
    });

    expect(result.success).toBe(true);
  });

  it("validates a task workspace update with a temp workspace", () => {
    const result = TaskWorkspaceUpdateSchema.safeParse({
      taskId: "550e8400-e29b-41d4-a716-446655440000",
      workspaceId: "__temp_workspace__:session-123",
    });

    expect(result.success).toBe(true);
  });

  it("rejects an invalid task ID", () => {
    const result = TaskWorkspaceUpdateSchema.safeParse({
      taskId: "not-a-task-id",
      workspaceId: "550e8400-e29b-41d4-a716-446655440001",
    });

    expect(result.success).toBe(false);
  });
});

describe("TaskMessageSchema", () => {
  it("accepts only known surface-action origins", () => {
    const base = { taskId: "550e8400-e29b-41d4-a716-446655440000", message: "Book it" };
    for (const surfaceOrigin of ["answer", "page"]) {
      expect(TaskMessageSchema.safeParse({ ...base, surfaceOrigin }).success).toBe(true);
    }
    expect(TaskMessageSchema.safeParse({ ...base, surfaceOrigin: "agent" }).success).toBe(false);
  });

  it("accepts a boolean waitForTurn and nothing else", () => {
    const base = { taskId: "550e8400-e29b-41d4-a716-446655440000", message: "Then this" };
    expect(TaskMessageSchema.safeParse({ ...base, waitForTurn: true }).data?.waitForTurn).toBe(
      true,
    );
    expect(TaskMessageSchema.safeParse({ ...base, waitForTurn: "yes" }).success).toBe(false);
  });

  it("accepts a quoted assistant message payload", () => {
    const result = TaskMessageSchema.safeParse({
      taskId: "550e8400-e29b-41d4-a716-446655440000",
      message: "Can you revise this?",
      quotedAssistantMessage: {
        eventId: "event-123",
        taskId: "550e8400-e29b-41d4-a716-446655440000",
        message: "Here is the earlier assistant reply.",
      },
    });
    expect(result.success).toBe(true);
  });

  it("rejects an empty quoted assistant message", () => {
    const result = TaskMessageSchema.safeParse({
      taskId: "550e8400-e29b-41d4-a716-446655440000",
      message: "Can you revise this?",
      quotedAssistantMessage: {
        message: "",
      },
    });
    expect(result.success).toBe(false);
  });

  it("accepts supported mp4 video attachments by file path", () => {
    const result = TaskMessageSchema.safeParse({
      taskId: "550e8400-e29b-41d4-a716-446655440000",
      message: "Review this recording",
      images: [
        {
          filePath: "/tmp/example.mp4",
          mimeType: "video/mp4",
          filename: "example.mp4",
          sizeBytes: 1024,
        },
      ],
    });

    expect(result.success).toBe(true);
  });

  it("accepts quicktime mov video attachments by file path", () => {
    const result = TaskMessageSchema.safeParse({
      taskId: "550e8400-e29b-41d4-a716-446655440000",
      message: "Review this recording",
      images: [
        {
          filePath: "/tmp/example.mov",
          mimeType: "video/quicktime",
          filename: "example.mov",
          sizeBytes: 1024,
        },
      ],
    });

    expect(result.success).toBe(true);
  });

  it("rejects video attachments with unsupported file extensions", () => {
    const result = TaskMessageSchema.safeParse({
      taskId: "550e8400-e29b-41d4-a716-446655440000",
      message: "Review this recording",
      images: [
        {
          filePath: "/tmp/example.avi",
          mimeType: "video/mp4",
          filename: "example.avi",
          sizeBytes: 1024,
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it("rejects video attachments sent as base64 payloads", () => {
    const result = TaskMessageSchema.safeParse({
      taskId: "550e8400-e29b-41d4-a716-446655440000",
      message: "Review this recording",
      images: [
        {
          data: "AA==",
          mimeType: "video/mp4",
          filename: "example.mp4",
          sizeBytes: 1024,
        },
      ],
    });

    expect(result.success).toBe(false);
  });
});

describe("ApprovalResponseSchema", () => {
  it("validates correct approval response", () => {
    const result = ApprovalResponseSchema.safeParse({
      approvalId: "550e8400-e29b-41d4-a716-446655440000",
      approved: true,
    });
    expect(result.success).toBe(true);
  });

  it("rejects non-UUID approvalId", () => {
    const result = ApprovalResponseSchema.safeParse({
      approvalId: "invalid",
      approved: true,
    });
    expect(result.success).toBe(false);
  });

  it("rejects non-boolean approved", () => {
    const result = ApprovalResponseSchema.safeParse({
      approvalId: "550e8400-e29b-41d4-a716-446655440000",
      approved: "yes",
    });
    expect(result.success).toBe(false);
  });

  it("accepts action-only approval responses", () => {
    const result = ApprovalResponseSchema.safeParse({
      approvalId: "550e8400-e29b-41d4-a716-446655440000",
      action: "allow_workspace",
    });
    expect(result.success).toBe(true);
  });

  it("rejects responses without approved or action", () => {
    const result = ApprovalResponseSchema.safeParse({
      approvalId: "550e8400-e29b-41d4-a716-446655440000",
    });
    expect(result.success).toBe(false);
  });
});

describe("GuardrailSettingsSchema", () => {
  it("validates with all defaults", () => {
    const result = GuardrailSettingsSchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      // Defaults are derived from the manager's defaults, never a separate copy.
      expect(result.data).toEqual(DEFAULT_GUARDRAIL_SETTINGS);
    }
  });

  it("rejects maxTokensPerTask below minimum", () => {
    const result = GuardrailSettingsSchema.safeParse({ maxTokensPerTask: 100 });
    expect(result.success).toBe(false);
  });

  it("rejects maxIterationsPerTask above maximum", () => {
    const result = GuardrailSettingsSchema.safeParse({ maxIterationsPerTask: 501 });
    expect(result.success).toBe(false);
  });

  it("validates custom blocked patterns", () => {
    const result = GuardrailSettingsSchema.safeParse({
      customBlockedPatterns: ["rm -rf", "DROP TABLE"],
    });
    expect(result.success).toBe(true);
  });

  it("rejects out-of-range continuation thresholds", () => {
    const result = GuardrailSettingsSchema.safeParse({
      defaultMinProgressScore: 1.5,
    });
    expect(result.success).toBe(false);
  });

  it("rejects invalid web search mode values", () => {
    const result = GuardrailSettingsSchema.safeParse({
      webSearchMode: "archive",
    });
    expect(result.success).toBe(false);
  });

  it("rejects negative web search usage caps", () => {
    const result = GuardrailSettingsSchema.safeParse({
      webSearchMaxUsesPerTask: -1,
    });
    expect(result.success).toBe(false);
  });

  it("rejects oversized web search domain lists", () => {
    const result = GuardrailSettingsSchema.safeParse({
      webSearchAllowedDomains: Array.from({ length: 101 }, () => "example.com"),
    });
    expect(result.success).toBe(false);
  });

  it("accepts web search usage caps at upper bounds", () => {
    const result = GuardrailSettingsSchema.safeParse({
      webSearchMaxUsesPerTask: 500,
      webSearchMaxUsesPerStep: 100,
    });
    expect(result.success).toBe(true);
  });
});

describe("gateway channel schemas", () => {
  it("validates a BlueBubbles add-channel request with a webhook secret", () => {
    const result = AddBlueBubblesChannelSchema.safeParse({
      type: "bluebubbles",
      name: "BlueBubbles",
      blueBubblesServerUrl: "https://bluebubbles.example.test",
      blueBubblesPassword: "server_password",
      blueBubblesWebhookPort: 3101,
      blueBubblesWebhookSecret: "webhook_secret_123",
    });
    expect(result.success).toBe(true);
  });

  it("validates a Google Chat add-channel request with a required webhook secret", () => {
    const result = AddGoogleChatChannelSchema.safeParse({
      type: "googlechat",
      name: "Google Chat Bot",
      serviceAccountKeyPath: "/tmp/service-account.json",
      projectId: "project-123",
      webhookPort: 3979,
      webhookPath: "/googlechat/webhook",
      webhookSecret: "webhook_secret_123",
    });
    expect(result.success).toBe(true);
  });

  it("rejects Google Chat add-channel requests without a webhook secret", () => {
    const result = AddChannelSchema.safeParse({
      type: "googlechat",
      name: "Google Chat Bot",
      serviceAccountKeyPath: "/tmp/service-account.json",
      webhookPort: 3979,
      webhookPath: "/googlechat/webhook",
    });
    expect(result.success).toBe(false);
  });

  it("validates a Feishu add-channel request", () => {
    const result = AddFeishuChannelSchema.safeParse({
      type: "feishu",
      name: "Feishu Bot",
      feishuAppId: "cli_123",
      feishuAppSecret: "secret_123",
      feishuVerificationToken: "token_123",
      webhookPort: 3980,
      webhookPath: "/feishu/webhook",
    });
    expect(result.success).toBe(true);
  });

  it("validates a WeCom add-channel request", () => {
    const result = AddWeComChannelSchema.safeParse({
      type: "wecom",
      name: "WeCom Bot",
      wecomCorpId: "wx123456",
      wecomAgentId: 1000002,
      wecomSecret: "secret_123",
      wecomToken: "token_123",
      wecomEncodingAESKey: "abcdefghijklmnopqrstuvwxyzABCDEFG1234567890",
      webhookPort: 3981,
      webhookPath: "/wecom/webhook",
    });
    expect(result.success).toBe(true);
  });

  it("rejects invalid WeCom encoding AES key length", () => {
    const result = AddWeComChannelSchema.safeParse({
      type: "wecom",
      name: "WeCom Bot",
      wecomCorpId: "wx123456",
      wecomAgentId: 1000002,
      wecomSecret: "secret_123",
      wecomToken: "token_123",
      wecomEncodingAESKey: "too-short",
    });
    expect(result.success).toBe(false);
  });

  it("validates WhatsApp Cloud and Twilio SMS add-channel requests", () => {
    expect(
      AddChannelSchema.safeParse({
        type: "whatsapp_cloud",
        name: "WhatsApp Business",
        whatsappCloudPhoneNumberId: "123456789012345",
        whatsappCloudAccessToken: "EAAG".padEnd(40, "x"),
        whatsappCloudAppSecret: "0123456789abcdef0123",
        whatsappCloudVerifyToken: "verify-token",
        whatsappCloudFallbackTemplateName: "follow_up",
      }).success,
    ).toBe(true);
    expect(
      AddChannelSchema.safeParse({
        type: "twilio_sms",
        name: "SMS",
        twilioAccountSid: `AC${"0".repeat(32)}`,
        twilioAuthToken: "0123456789abcdef0123",
        twilioFromNumber: "+15551234567",
        twilioWebhookPublicUrl: "https://sms.example.com",
      }).success,
    ).toBe(true);
  });

  it("rejects Twilio requests without a sender, with national numbers, or with http URLs", () => {
    const base = {
      type: "twilio_sms",
      name: "SMS",
      twilioAccountSid: `AC${"0".repeat(32)}`,
      twilioAuthToken: "0123456789abcdef0123",
      twilioWebhookPublicUrl: "https://sms.example.com",
    };
    expect(AddChannelSchema.safeParse(base).success).toBe(false);
    expect(AddChannelSchema.safeParse({ ...base, twilioFromNumber: "5551234567" }).success).toBe(
      false,
    );
    expect(
      AddChannelSchema.safeParse({
        ...base,
        twilioFromNumber: "+15551234567",
        twilioWebhookPublicUrl: "http://sms.example.com",
      }).success,
    ).toBe(false);
  });
});

describe("EmailChannelConfigSchema", () => {
  it("accepts valid IMAP/SMTP configuration", () => {
    const result = EmailChannelConfigSchema.safeParse({
      protocol: "imap-smtp",
      email: "agent@example.com",
      password: "secret",
      imapHost: "imap.example.com",
      smtpHost: "smtp.example.com",
    });

    expect(result.success).toBe(true);
  });

  it("accepts follow-up permission overrides", () => {
    const result = TaskMessageSchema.safeParse({
      taskId: "550e8400-e29b-41d4-a716-446655440000",
      message: "Continue with full access.",
      permissionMode: "bypass_permissions",
      shellAccess: true,
    });

    expect(result.success).toBe(true);
    expect(result.data).toEqual(
      expect.objectContaining({
        permissionMode: "bypass_permissions",
        shellAccess: true,
      }),
    );
  });

  it("accepts unknown legacy keys for forward compatibility", () => {
    const result = EmailChannelConfigSchema.safeParse({
      protocol: "imap-smtp",
      email: "agent@example.com",
      password: "secret",
      imapHost: "imap.example.com",
      smtpHost: "smtp.example.com",
      pluginMetadata: "legacy-plugin-state",
      legacyFlag: true,
    });

    expect(result.success).toBe(true);
    expect((result.data as Record<string, unknown>).pluginMetadata).toBe("legacy-plugin-state");
    expect((result.data as Record<string, unknown>).legacyFlag).toBe(true);
  });

  it("requires credentials for IMAP/SMTP mode", () => {
    const result = EmailChannelConfigSchema.safeParse({
      protocol: "imap-smtp",
    });

    expect(result.success).toBe(false);
  });

  it("requires LOOM base URL over HTTPS or localhost", () => {
    const result = EmailChannelConfigSchema.safeParse({
      protocol: "loom",
      loomAccessToken: "token",
      loomBaseUrl: "http://example.com",
    });

    expect(result.success).toBe(false);
  });

  it("validates LOOM mailbox folder characters", () => {
    const result = EmailChannelConfigSchema.safeParse({
      protocol: "loom",
      loomBaseUrl: "http://127.0.0.1:8787",
      loomAccessToken: "token",
      loomMailboxFolder: "INBOX/../Work",
    });

    expect(result.success).toBe(false);
  });
});

describe("AddEmailChannelSchema", () => {
  it("validates IMAP/SMTP add payload using prefixed fields", () => {
    const result = AddEmailChannelSchema.safeParse({
      type: "email",
      name: "Mailbox",
      emailProtocol: "imap-smtp",
      emailAddress: "agent@example.com",
      emailPassword: "secret",
      emailImapHost: "imap.example.com",
      emailSmtpHost: "smtp.example.com",
    });

    expect(result.success).toBe(true);
  });

  it("defaults IMAP/SMTP protocol on add when protocol is omitted", () => {
    const result = AddEmailChannelSchema.safeParse({
      type: "email",
      name: "Mailbox",
      emailAddress: "agent@example.com",
      emailPassword: "secret",
      emailImapHost: "imap.example.com",
      emailSmtpHost: "smtp.example.com",
    });

    expect(result.success).toBe(true);
  });

  it("validates LOOM add payload requiring LOOM fields and optional display alias", () => {
    const result = AddEmailChannelSchema.safeParse({
      type: "email",
      name: "Mailbox",
      emailProtocol: "loom",
      emailLoomBaseUrl: "https://mail.example.com",
      emailLoomAccessToken: "token",
      emailLoomMailboxFolder: "INBOX",
    });

    expect(result.success).toBe(true);
  });

  it("validates LOOM add mailbox folder path characters", () => {
    const result = AddEmailChannelSchema.safeParse({
      type: "email",
      name: "Mailbox",
      emailProtocol: "loom",
      emailLoomBaseUrl: "https://mail.example.com",
      emailLoomAccessToken: "token",
      emailLoomMailboxFolder: "INBOX/../Work",
    });

    expect(result.success).toBe(false);
  });

  it("rejects IMAP/SMTP add payload missing required mapped hosts and credentials", () => {
    const result = AddEmailChannelSchema.safeParse({
      type: "email",
      name: "Mailbox",
      emailProtocol: "imap-smtp",
    });

    expect(result.success).toBe(false);
  });

  it("shares protocol validation behavior with update schema for IMAP/SMTP mode", () => {
    const result = AddEmailChannelSchema.safeParse({
      type: "email",
      name: "Mailbox",
      emailProtocol: "imap-smtp",
      emailAddress: "agent@example.com",
      emailPassword: "secret",
      emailImapHost: "imap.example.com",
    });

    expect(result.success).toBe(false);
  });
});

describe("ChannelConfigSchema", () => {
  it("allows extra keys from future channel plugins", () => {
    const result = ChannelConfigSchema.safeParse({
      selfChatMode: true,
      trustedGroupMemoryOptIn: false,
      pluginVersion: "2.0",
    });

    expect(result.success).toBe(true);
    expect((result.data as Record<string, unknown>).pluginVersion).toBe("2.0");
  });
});

describe("ChannelConfigSchema ownerUserIds", () => {
  it("normalizes owner account ids and rejects malformed ones", () => {
    expect(
      validateInput(ChannelConfigSchema, { ownerUserIds: [" U01ABC ", "U01ABC", "42"] }, "test"),
    ).toMatchObject({ ownerUserIds: ["U01ABC", "42"] });
    expect(() =>
      validateInput(ChannelConfigSchema, { ownerUserIds: ["two words"] }, "test"),
    ).toThrow();
    expect(() => validateInput(ChannelConfigSchema, { ownerUserIds: "42" }, "test")).toThrow();
  });
});

describe("bot Works on setting", () => {
  it("accepts the known places and null, and refuses anything else", () => {
    expect(AgentRoleWorksOnSchema.parse("browser")).toBe("browser");
    expect(AgentRoleWorksOnSchema.parse(null)).toBeNull();
    expect(() => AgentRoleWorksOnSchema.parse("cloud")).toThrow();
    expect(() => AgentRoleWorksOnSchema.parse(1)).toThrow();
  });
});

describe("TaskRecoverySchema", () => {
  const taskId = "9de646a6-471c-4708-be0a-1e5052c8a9cd";
  const command = { taskId, runId: taskId, runRevision: 0, action: "inspect" };
  it("binds exact operator commands to persisted run references", () => {
    for (const action of ["inspect", "retry_verification", "finish_review"]) {
      expect(TaskRecoverySchema.safeParse({ ...command, action }).success).toBe(true);
    }
    const resolve = {
      ...command,
      runId: "0123456789abcdef".repeat(2),
      action: "resolve",
      attemptId: taskId,
      operationId: taskId,
      decision: "observed",
    };
    expect(TaskRecoverySchema.safeParse(resolve).success).toBe(true);
    for (const input of [
      { ...resolve, operationId: "" },
      { ...resolve, attemptId: undefined },
      { ...resolve, decision: "resend" },
      { ...command, actorPrincipalId: "spoofed" },
      { ...command, runRevision: -1 },
      { ...command, runRevision: 0.1 },
      { ...command, runRevision: 2 ** 53 },
      { ...command, runId: "anything" },
      { ...command, action: "retry" },
    ]) {
      expect(TaskRecoverySchema.safeParse(input).success).toBe(false);
    }
  });
});

describe("TaskModelSelectionSchema", () => {
  const taskId = "123e4567-e89b-42d3-a456-426614174000";

  it("accepts a provider, model and optional effort for a task", () => {
    expect(
      TaskModelSelectionSchema.parse({
        taskId,
        providerType: "anthropic",
        modelKey: " opus-4-5 ",
        reasoningEffort: "high",
      }),
    ).toEqual({ taskId, providerType: "anthropic", modelKey: "opus-4-5", reasoningEffort: "high" });
  });

  it("rejects unknown providers, empty models, bad ids and extra fields", () => {
    const base = { taskId, providerType: "anthropic", modelKey: "opus-4-5" };
    expect(() => TaskModelSelectionSchema.parse({ ...base, providerType: "nope" })).toThrow();
    expect(() => TaskModelSelectionSchema.parse({ ...base, modelKey: "   " })).toThrow();
    expect(() => TaskModelSelectionSchema.parse({ ...base, taskId: "x" })).toThrow();
    expect(() => TaskModelSelectionSchema.parse({ ...base, modelPinned: false })).toThrow();
    expect(() => TaskModelSelectionSchema.parse({ ...base, reasoningEffort: "huge" })).toThrow();
  });

  it("lets task agent configs carry the pin", () => {
    expect(AgentConfigSchema.parse({ modelKey: "opus-4-5", modelPinned: true })).toMatchObject({
      modelPinned: true,
    });
  });
});

describe("AgentRoleModelFieldsSchema", () => {
  it("accepts a known provider and model, or a cleared choice", () => {
    expect(
      AgentRoleModelFieldsSchema.parse({ providerType: "anthropic", modelKey: " opus-4-5 " }),
    ).toEqual({ providerType: "anthropic", modelKey: "opus-4-5" });
    expect(AgentRoleModelFieldsSchema.parse({ providerType: "", modelKey: "" })).toEqual({
      providerType: "",
      modelKey: "",
    });
    expect(AgentRoleModelFieldsSchema.parse({ providerType: null, modelKey: null })).toEqual({
      providerType: null,
      modelKey: null,
    });
    expect(AgentRoleModelFieldsSchema.parse({})).toEqual({});
  });

  it("rejects unknown providers and oversized model keys", () => {
    expect(() => AgentRoleModelFieldsSchema.parse({ providerType: "nope" })).toThrow();
    expect(() => AgentRoleModelFieldsSchema.parse({ modelKey: "x".repeat(201) })).toThrow();
    expect(() => AgentRoleModelFieldsSchema.parse({ modelKey: 42 })).toThrow();
  });
});

describe("bot desktop server", () => {
  it("accepts SSH hosts from your config and clears on empty", () => {
    expect(AgentRoleDesktopHostSchema.parse("my-server")).toBe("my-server");
    expect(AgentRoleDesktopHostSchema.parse(" me@example.com ")).toBe("me@example.com");
    expect(AgentRoleDesktopHostSchema.parse("")).toBeNull();
    expect(AgentRoleDesktopHostSchema.parse(null)).toBeNull();
  });

  it("refuses anything that could become an SSH option or a command", () => {
    for (const bad of ["-oProxyCommand=evil", "a b", "host;rm -rf ~", "host:22", "x".repeat(101)]) {
      expect(() => AgentRoleDesktopHostSchema.parse(bad)).toThrow();
    }
  });
});

describe("bot shared desktop name", () => {
  it("accepts simple names, lowercased, and clears on empty", () => {
    expect(AgentRoleDesktopGroupSchema.parse("Research-Team")).toBe("research-team");
    expect(AgentRoleDesktopGroupSchema.parse("")).toBeNull();
    expect(AgentRoleDesktopGroupSchema.parse(null)).toBeNull();
  });

  it("refuses anything else", () => {
    for (const bad of ["-team", "a b", "team/../x", "x".repeat(41)]) {
      expect(() => AgentRoleDesktopGroupSchema.parse(bad)).toThrow();
    }
  });
});
