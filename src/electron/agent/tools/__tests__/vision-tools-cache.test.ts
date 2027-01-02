import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentConfig, Workspace } from "../../../../shared/types";
import { VisionTools } from "../vision-tools";
import { LLMProviderFactory } from "../../llm/provider-factory";

function createVisionTools(agentConfig?: AgentConfig) {
  const workspace: Workspace = {
    id: "w1",
    name: "Test",
    path: "/tmp",
    createdAt: Date.now(),
    permissions: {
      read: true,
      write: true,
      delete: true,
      network: true,
      shell: true,
    },
    isTemp: true,
  };
  const daemon = {
    logEvent: vi.fn(),
    getTask: () => (agentConfig ? { id: "task-1", agentConfig } : undefined),
  } as Any;
  return new VisionTools(workspace, daemon, "task-1") as Any;
}

describe("VisionTools cache and page range guards", () => {
  it("uses request-specific cache keys (prompt changes should not collide)", () => {
    const vision = createVisionTools();
    const keyA = vision.buildCacheKey({
      tool: "read_pdf_visual",
      absPath: "/tmp/a.pdf",
      mtimeMs: 100,
      pages: "1-2",
      prompt: "describe layout",
      provider: "bedrock",
    });
    const keyB = vision.buildCacheKey({
      tool: "read_pdf_visual",
      absPath: "/tmp/a.pdf",
      mtimeMs: 100,
      pages: "1-2",
      prompt: "extract typography only",
      provider: "bedrock",
    });

    expect(keyA).not.toBe(keyB);
  });

  it("evicts oldest entries once cache exceeds configured max", () => {
    const vision = createVisionTools();

    for (let i = 0; i < 140; i++) {
      vision.setCachedResult(`k-${i}`, { ok: true, i });
    }

    expect(vision.visionCache.size).toBeLessThanOrEqual(128);
    expect(vision.visionCache.has("k-0")).toBe(false);
    expect(vision.visionCache.has("k-139")).toBe(true);
  });

  it("retries only transient vision errors", () => {
    const vision = createVisionTools();

    expect(vision.shouldRetryVisionError("OpenAI API key not configured")).toBe(false);
    expect(vision.shouldRetryVisionError("401 Unauthorized")).toBe(false);
    expect(vision.shouldRetryVisionError({ status: 401, message: "Unauthorized" })).toBe(false);
    expect(vision.shouldRetryVisionError("429 rate limit exceeded")).toBe(true);
    expect(vision.shouldRetryVisionError({ statusCode: 503, message: "Service Unavailable" })).toBe(
      true,
    );
    expect(vision.shouldRetryVisionError("503 Service Unavailable")).toBe(true);
    expect(vision.shouldRetryVisionError("network timeout while calling provider")).toBe(true);
  });

  it("emits both tool_result and tool_error for aggregate PDF failures", () => {
    const vision = createVisionTools();
    const daemon = vision.daemon;

    vision.logReadPdfVisualFailure("p1 failed", { pagesAnalyzed: 0, pagesFailed: 1 });

    expect(daemon.logEvent).toHaveBeenCalledWith(
      "task-1",
      "tool_result",
      expect.objectContaining({
        tool: "read_pdf_visual",
        success: false,
        error: "p1 failed",
        pagesAnalyzed: 0,
        pagesFailed: 1,
      }),
    );
    expect(daemon.logEvent).toHaveBeenCalledWith(
      "task-1",
      "tool_error",
      expect.objectContaining({
        tool: "read_pdf_visual",
        error: "p1 failed",
        pagesAnalyzed: 0,
        pagesFailed: 1,
      }),
    );
  });

  it("can suppress per-page tool_error emission when aggregate handling is used", async () => {
    const vision = createVisionTools();
    const daemon = vision.daemon;
    const loadSettingsSpy = vi
      .spyOn(LLMProviderFactory, "loadSettings")
      .mockReturnValue({ providerType: "openai", openai: { apiKey: "" } } as Any);

    try {
      const result = await vision.analyzeBuffer({
        base64: "AA==",
        mimeType: "image/png",
        prompt: "test",
        maxTokens: 64,
        providerOverride: "openai",
        toolName: "read_pdf_visual",
        emitToolError: false,
      });
      expect(result.success).toBe(false);
      const emittedToolError = daemon.logEvent.mock.calls.some(
        (call: Any[]) => call[1] === "tool_error",
      );
      expect(emittedToolError).toBe(false);
    } finally {
      loadSettingsSpy.mockRestore();
    }
  });

  it("uses Azure OpenAI for vision when Azure is the active provider", async () => {
    const vision = createVisionTools();
    const loadSettingsSpy = vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "azure",
      azure: {
        apiKey: "azure-key",
        endpoint: "https://example.openai.azure.com/openai/v1/responses",
        deployment: "gpt-4.1-mini",
        apiVersion: "2024-12-01-preview",
      },
    } as Any);
    const azureSpy = vi
      .spyOn(vision, "analyzeWithAzureOpenAI")
      .mockResolvedValue("Azure vision result");

    try {
      const result = await vision.analyzeBuffer({
        base64: "AA==",
        mimeType: "image/png",
        prompt: "describe the page",
        maxTokens: 64,
        toolName: "read_pdf_visual",
      });

      expect(azureSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          endpoint: "https://example.openai.azure.com/openai/v1/responses",
          deployment: "gpt-4.1-mini",
          model: "gpt-4.1-mini",
        }),
      );
      expect(result).toEqual({
        success: true,
        provider: "azure",
        model: "gpt-4.1-mini",
        text: "Azure vision result",
      });
    } finally {
      azureSpy.mockRestore();
      loadSettingsSpy.mockRestore();
    }
  });

  it("aliases provider=openai to Azure when Azure is configured and no direct OpenAI key exists", async () => {
    const vision = createVisionTools();
    const loadSettingsSpy = vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "azure",
      azure: {
        apiKey: "azure-key",
        endpoint: "https://example.openai.azure.com",
        deployment: "gpt-4.1-mini",
      },
      openai: {
        apiKey: "",
      },
    } as Any);
    const azureSpy = vi
      .spyOn(vision, "analyzeWithAzureOpenAI")
      .mockResolvedValue("Azure alias result");

    try {
      const result = await vision.analyzeBuffer({
        base64: "AA==",
        mimeType: "image/png",
        prompt: "describe the page",
        maxTokens: 64,
        providerOverride: "openai",
        toolName: "read_pdf_visual",
      });

      expect(azureSpy).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
        success: true,
        provider: "azure",
        model: "gpt-4.1-mini",
        text: "Azure alias result",
      });
    } finally {
      azureSpy.mockRestore();
      loadSettingsSpy.mockRestore();
    }
  });

  it("does not fall back to Gemini when the active vision provider is unavailable", async () => {
    const vision = createVisionTools();
    const loadSettingsSpy = vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "openai",
      openai: { apiKey: "" },
      gemini: { apiKey: "gemini-key", model: "gemini-2.0-flash" },
    } as Any);

    try {
      const result = await vision.analyzeBuffer({
        base64: "AA==",
        mimeType: "image/png",
        prompt: "describe the page",
        maxTokens: 64,
        toolName: "analyze_image",
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain("OpenAI credentials not configured");
      expect(result.error).not.toContain("Gemini");
    } finally {
      loadSettingsSpy.mockRestore();
    }
  });

  it("uses ChatGPT subscription OAuth tokens for OpenAI vision when no API key is configured", async () => {
    const vision = createVisionTools();
    const loadSettingsSpy = vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "openai",
      openai: {
        apiKey: "",
        authMethod: "oauth",
        accessToken: "access-token",
        refreshToken: "refresh-token",
        tokenExpiresAt: Date.now() + 60_000,
        model: "gpt-5.5",
      },
    } as Any);
    const oauthSpy = vi
      .spyOn(vision, "analyzeWithOpenAIOAuth")
      .mockResolvedValue("ChatGPT subscription vision result");

    try {
      const result = await vision.analyzeBuffer({
        base64: "AA==",
        mimeType: "image/png",
        prompt: "describe the image",
        maxTokens: 64,
        toolName: "analyze_image",
      });

      expect(oauthSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          accessToken: "access-token",
          refreshToken: "refresh-token",
          model: "gpt-5.5",
          mimeType: "image/png",
        }),
      );
      expect(result).toEqual({
        success: true,
        provider: "openai",
        model: "gpt-5.5",
        text: "ChatGPT subscription vision result",
      });
    } finally {
      oauthSpy.mockRestore();
      loadSettingsSpy.mockRestore();
    }
  });

  it("does not look at pictures with the model for automated tasks", () => {
    const spy = vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "openai",
      modelKey: "gpt-main",
      openai: {
        apiKey: "test-key",
        profileRoutingEnabled: true,
        automatedTaskModelKey: "text-only",
      },
    } as Any);
    try {
      const vision = createVisionTools();
      vision.daemon.getTask = () => ({ id: "task-1", title: "Digest", source: "cron" });
      expect(vision.ownModel()).toEqual({ providerType: "openai" });
    } finally {
      spy.mockRestore();
    }
  });

  it("asks the user to switch when Gemini is the active provider for image analysis", async () => {
    const vision = createVisionTools();
    const loadSettingsSpy = vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "gemini",
      gemini: { apiKey: "gemini-key", model: "gemini-2.0-flash" },
    } as Any);

    try {
      const result = await vision.analyzeBuffer({
        base64: "AA==",
        mimeType: "image/png",
        prompt: "describe the page",
        maxTokens: 64,
        providerOverride: "gemini",
        toolName: "analyze_image",
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain("Switch to an image-capable model/provider");
      expect(result.nonBlocking).toBe(true);
      expect(result.actionHint).toBeUndefined();
    } finally {
      loadSettingsSpy.mockRestore();
    }
  });

  describe("in a task on another provider than the app's default", () => {
    const request = {
      base64: "AA==",
      mimeType: "image/png",
      prompt: "describe the image",
      maxTokens: 64,
      toolName: "analyze_image",
    };
    const signedIn = {
      authMethod: "oauth",
      accessToken: "access-token",
      refreshToken: "refresh-token",
      model: "gpt-5.5",
    };
    afterEach(() => vi.restoreAllMocks());

    it("sends the picture to the task's own provider and model only", async () => {
      // One default that can't take pictures here, and one that can but nobody chose for this task.
      for (const providerType of ["openrouter", "anthropic"]) {
        const vision = createVisionTools({
          providerType: "openai",
          modelKey: "gpt-6.3-astra",
          modelPinned: true,
        });
        vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
          providerType,
          modelKey: "x",
          openai: signedIn,
          anthropic: { apiKey: "other-company" },
        } as Any);
        const openai = vi.spyOn(vision, "analyzeWithOpenAIOAuth").mockResolvedValue("A square");
        const anthropic = vi.spyOn(vision, "analyzeWithAnthropic").mockResolvedValue("No");
        expect(await vision.analyzeBuffer(request)).toMatchObject({
          success: true,
          provider: "openai",
          model: "gpt-6.3-astra",
        });
        expect(openai).toHaveBeenCalledOnce();
        expect(anthropic).not.toHaveBeenCalled();
      }
    });

    it("sends it to no other company when its own can't be used, and doesn't blame the model", async () => {
      const vision = createVisionTools({
        providerType: "openrouter",
        modelKey: "some/vision-model",
        modelPinned: true,
      });
      vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
        providerType: "openai",
        modelKey: "x",
        openai: signedIn,
        openrouter: { apiKey: "key" },
      } as Any);
      const openai = vi.spyOn(vision, "analyzeWithOpenAIOAuth").mockResolvedValue("No");
      const result = await vision.analyzeBuffer(request);
      expect(openai).not.toHaveBeenCalled();
      expect(result).toMatchObject({ success: false, nonBlocking: true });
      expect(result.error).toContain('the provider "openrouter"');
      expect(result.error).toContain("not of the model");
      expect(result.error).not.toContain("model cannot analyze");
    });
  });
});
