import * as fs from "fs/promises";
import * as path from "path";
import * as os from "os";
import { createHash } from "crypto";
import { execFile } from "child_process";
import { promisify } from "util";
import type Anthropic from "@anthropic-ai/sdk";
import type { BedrockRuntimeClientConfig } from "@aws-sdk/client-bedrock-runtime";
import { SensitiveSourceRef, Workspace } from "../../../shared/types";
import { visualPdfPageRange } from "../../../shared/visual-consent";
import { AgentDaemon } from "../daemon";
import { LLMTool, MODELS } from "../llm/types";
import { LLMProviderFactory, type LLMSettings } from "../llm/provider-factory";
import { effectiveTaskModelConfig } from "../task-model-config";
import {
  createAnthropicClient,
  loadAwsIniCredentialProvider,
  loadBedrockRuntimeSdk,
} from "../llm/sdk-loaders";
import { OpenAIProvider } from "../llm/openai-provider";
import type { OpenAIOAuthTokens } from "../llm/openai-oauth";
import { getOpenAISiwcClientId } from "../llm/openai-siwc-oauth";
import { downscaleImage } from "./image-utils";
import { createLogger } from "../../utils/logger";
import { buildSensitiveSourceRefForPath } from "../security/export-permission-context";
import {
  assertWorkspaceReadableFileAccessWithApproval,
  FileInputError,
} from "../../security/access-profile-paths";
import { evaluateNetworkPolicy } from "../../security/network-policy";
import { visualAnalysisMayUseNetwork } from "../../security/visual-analysis-network";
import { resolveSecretValue } from "../../security/secret-references/resolver";
import { ANTHROPIC_SUBSCRIPTION_TOKEN_REMOVED } from "../../../shared/anthropic-subscription-token";

type VisionProvider = "azure" | "openai" | "anthropic" | "bedrock";

const DEFAULT_MAX_TOKENS = 900;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024; // 20MB
const IMAGE_DOWNSCALE_THRESHOLD = 2 * 1024 * 1024; // 2MB — auto-downscale above this
const VISION_CACHE_MAX_ENTRIES = 128;
const logger = createLogger("VisionTools");

const execFileAsync = promisify(execFile);

function normalizeAzureBaseEndpoint(endpoint: string): string {
  const trimmed = endpoint.trim();
  const idx = trimmed.indexOf("/openai/");
  if (idx !== -1) return trimmed.slice(0, idx);
  return trimmed.replace(/\/+$/, "");
}

function guessImageMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".gif":
      return "image/gif";
    case ".bmp":
      return "image/bmp";
    default:
      return "application/octet-stream";
  }
}

function buildSetupHint(provider: VisionProvider): {
  type: string;
  label: string;
  target: string;
} {
  switch (provider) {
    case "azure":
      return {
        type: "open_settings",
        label: "Set up Azure OpenAI",
        target: "azure",
      };
    case "openai":
      return {
        type: "open_settings",
        label: "Set up OpenAI API key",
        target: "openai",
      };
    case "anthropic":
      return {
        type: "open_settings",
        label: "Set up Claude credentials",
        target: "anthropic",
      };
    case "bedrock":
      return {
        type: "open_settings",
        label: "Set up Amazon Bedrock credentials",
        target: "bedrock",
      };
  }
}

export class VisionTools {
  /**
   * Cache for vision analysis results keyed by file identity + request parameters.
   * Prevents redundant (expensive) LLM vision calls for the same file
   * across different steps within one task execution.
   */
  private visionCache = new Map<string, { result: Any; cachedAt: number }>();

  constructor(
    private workspace: Workspace,
    private daemon: AgentDaemon,
    private taskId: string,
  ) {}

  setWorkspace(workspace: Workspace): void {
    this.workspace = workspace;
  }

  /**
   * Vision providers are SDK-backed and therefore do not pass through the
   * generic browser/fetch tool classifier. Apply the active profile's network
   * and domain boundary to the concrete provider endpoint before invoking an
   * SDK or direct fetch.
   */
  private assertNetworkAccess(url: string, toolName = "analyze_image"): void {
    const { permissions } = this.workspace;
    // A verifier has no network except this one endpoint; domain rules still apply to it.
    const allowed = visualAnalysisMayUseNetwork(toolName, permissions);
    const decision = evaluateNetworkPolicy({
      url,
      toolName,
      networkEnabled: allowed || permissions.network,
      accessNetworkMode: allowed ? "enabled" : permissions.accessNetworkMode,
      profileDomainRules: permissions.accessDomainRules,
    });
    if (decision.action !== "allow") {
      throw new Error(`Network access denied for ${decision.url}: ${decision.reason}`);
    }
  }

  /** The path to read, or why it cannot be read. `kind` names the file in that message. */
  private async resolveReadablePath(
    inputPath: string,
    kind: "Image" | "PDF",
  ): Promise<{ path: string } | { error: string }> {
    const outsideAccess = { error: `${kind} path is outside the active access profile boundary` };
    if (this.workspace.permissions.read === false) return outsideAccess;
    try {
      const daemon = this.daemon as unknown as {
        requestApproval?: (
          taskId: string,
          type: "external_file_access",
          description: string,
          details: Record<string, unknown>,
        ) => Promise<boolean>;
        consumeExternalFileApproval?: (
          taskId: string,
          filePath: string,
          operation: "read" | "write" | "delete",
        ) => boolean;
      };
      const readablePath = await assertWorkspaceReadableFileAccessWithApproval(
        this.workspace,
        inputPath,
        "vision input",
        {
          ...(typeof daemon.requestApproval === "function"
            ? {
                request: ({ path: approvedPath, operation, label }) =>
                  daemon.requestApproval!(
                    this.taskId,
                    "external_file_access",
                    `Allow ${operation} access to external ${label}: ${approvedPath}`,
                    { path: approvedPath, operation, tool: "analyze_image" },
                  ),
              }
            : {}),
          ...(typeof daemon.consumeExternalFileApproval === "function"
            ? {
                consume: (approvedPath: string, operation: "read" | "write" | "delete") =>
                  daemon.consumeExternalFileApproval!(this.taskId, approvedPath, operation),
              }
            : {}),
        },
      );
      return { path: readablePath };
    } catch (error) {
      // A missing file is not an access problem: nobody has to change the access for it.
      if (!(error instanceof FileInputError)) return outsideAccess;
      return {
        error:
          error.problem === "missing"
            ? `${kind} not found: ${inputPath}`
            : `Not a file: ${inputPath}`,
      };
    }
  }

  private buildCacheKey(parts: Record<string, unknown>): string {
    const raw = JSON.stringify(parts);
    const digest = createHash("sha1").update(raw).digest("hex");
    return digest;
  }

  private getCachedResult(cacheKey: string): Any | null {
    const cached = this.visionCache.get(cacheKey);
    return cached ? cached.result : null;
  }

  private setCachedResult(cacheKey: string, result: Any): void {
    this.visionCache.set(cacheKey, { result, cachedAt: Date.now() });

    if (this.visionCache.size <= VISION_CACHE_MAX_ENTRIES) return;
    const entries = Array.from(this.visionCache.entries()).sort(
      (a, b) => a[1].cachedAt - b[1].cachedAt,
    );
    const overflow = this.visionCache.size - VISION_CACHE_MAX_ENTRIES;
    for (let i = 0; i < overflow; i++) {
      this.visionCache.delete(entries[i][0]);
    }
  }

  private shouldRetryVisionError(error: unknown): boolean {
    const asAny = (error ?? {}) as Any;
    const statusRaw =
      asAny?.status ??
      asAny?.statusCode ??
      asAny?.response?.status ??
      asAny?.response?.statusCode ??
      asAny?.cause?.status ??
      asAny?.cause?.statusCode;
    const status = Number(statusRaw);
    if (Number.isFinite(status)) {
      if ([408, 409, 425, 429, 500, 502, 503, 504].includes(status)) return true;
      if ([400, 401, 403, 404, 405, 406, 410, 411, 413, 414, 415, 422].includes(status))
        return false;
    }

    const code = String(asAny?.code || asAny?.name || asAny?.type || "").toLowerCase();
    if (code) {
      const retryableCodes = [
        "etimedout",
        "econnreset",
        "econnrefused",
        "eai_again",
        "enotfound",
        "timeout",
        "throttl",
        "rate_limit",
      ];
      if (retryableCodes.some((frag) => code.includes(frag))) return true;

      const nonRetryableCodes = [
        "invalid_request",
        "unauthorized",
        "forbidden",
        "permission_denied",
        "not_found",
        "unsupported",
        "invalid_argument",
      ];
      if (nonRetryableCodes.some((frag) => code.includes(frag))) return false;
    }

    const text = String(asAny?.message || error || "").toLowerCase();
    if (!text) return false;

    const deterministicPatterns = [
      /api key not configured/,
      /credentials not configured/,
      /authentication/i,
      /unauthorized/i,
      /forbidden/i,
      /invalid api key/,
      /insufficient quota/,
      /billing/i,
      /unsupported model/,
      /model.*not found/,
      /invalid request/,
      /bad request/,
      /path must be within the current workspace/,
      /missing required "path"/,
      /must be a pdf/,
      /pdftoppm is not installed/,
    ];
    if (deterministicPatterns.some((re) => re.test(text))) return false;

    const transientPatterns = [
      /timeout/,
      /timed out/,
      /etimedout/,
      /econnreset/,
      /econnrefused/,
      /eai_again/,
      /enotfound/,
      /socket hang up/,
      /network/i,
      /connection/i,
      /temporar/i,
      /rate limit/,
      /too many requests/,
      /\b429\b/,
      /throttl/i,
      /internal server error/,
      /service unavailable/,
      /bad gateway/,
      /gateway timeout/,
      /\b5\d{2}\b/,
      /overloaded/i,
    ];
    return transientPatterns.some((re) => re.test(text));
  }

  private logReadPdfVisualFailure(error: string, details: Record<string, unknown> = {}): void {
    this.daemon.logEvent(this.taskId, "tool_result", {
      tool: "read_pdf_visual",
      success: false,
      error,
      ...details,
    });
    this.daemon.logEvent(this.taskId, "tool_error", {
      tool: "read_pdf_visual",
      error,
      ...details,
    });
  }

  static getToolDefinitions(): LLMTool[] {
    return [
      {
        name: "analyze_image",
        description:
          "Analyze an image file from the workspace using a vision-capable LLM. " +
          "Use this for screenshots/photos: extract text, describe items, answer questions, or summarize what is shown. " +
          "Uses the active image-capable LLM provider; if the active model cannot accept images, ask the user to switch models.",
        input_schema: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description:
                'Path to an image file within the current workspace (e.g., "screenshot.png" or ".cowork/inbox/.../photo.jpg").',
            },
            prompt: {
              type: "string",
              description:
                'Optional instructions or question about the image (default: "Describe this image in detail.").',
            },
            provider: {
              type: "string",
              enum: ["azure", "openai", "anthropic", "bedrock"],
              description: "Optional provider override for a non-Gemini vision provider.",
            },
            model: {
              type: "string",
              description: "Optional model override (provider-specific model ID).",
            },
            max_tokens: {
              type: "number",
              description: `Optional max output tokens (default: ${DEFAULT_MAX_TOKENS}).`,
            },
          },
          required: ["path"],
        },
      },
      {
        name: "read_pdf_visual",
        description:
          "Visually analyze a PDF document's layout, design, and content using a vision-capable LLM. " +
          "Converts PDF pages to images and analyzes them in one step. Use this only when you need to understand " +
          "a PDF's visual layout, design, formatting, colors, scanned/image-based content, or page appearance — not just its text content. " +
          "For ordinary text PDFs, use read_file or parse_document instead.",
        input_schema: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description: "Path to a PDF file within the current workspace.",
            },
            prompt: {
              type: "string",
              description:
                'What to analyze about the PDF (default: "Describe the layout, design, content, and visual structure of this document in detail.").',
            },
            pages: {
              type: "string",
              description:
                'Page range to analyze: "1", "1-3", or "all" (default: "1-2"). Max 5 pages.',
            },
            provider: {
              type: "string",
              enum: ["azure", "openai", "anthropic", "bedrock"],
              description: "Optional vision provider override.",
            },
          },
          required: ["path"],
        },
      },
    ];
  }

  async analyzeImage(input: {
    path: unknown;
    prompt?: unknown;
    provider?: unknown;
    model?: unknown;
    max_tokens?: unknown;
  }): Promise<
    | {
        success: true;
        provider: VisionProvider;
        model: string;
        text: string;
        source_path: string;
        provenance: SensitiveSourceRef;
      }
    | {
        success: false;
        error: string;
        actionHint?: { type: string; label: string; target: string };
      }
  > {
    const relPath = typeof input?.path === "string" ? input.path.trim() : "";
    const prompt =
      typeof input?.prompt === "string" && input.prompt.trim().length > 0
        ? input.prompt.trim()
        : "Describe this image in detail.";
    const providerOverride =
      typeof input?.provider === "string" ? input.provider.trim().toLowerCase() : "";
    const modelOverride = typeof input?.model === "string" ? input.model.trim() : "";
    const maxTokensRaw = typeof input?.max_tokens === "number" ? input.max_tokens : undefined;
    const maxTokens = Math.min(Math.max(maxTokensRaw ?? DEFAULT_MAX_TOKENS, 64), 4096);

    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "analyze_image",
      path: relPath,
      provider: providerOverride || undefined,
      model: modelOverride || undefined,
      maxTokens,
    });

    if (!relPath) {
      return { success: false, error: 'Missing required "path"' };
    }

    const readable = await this.resolveReadablePath(relPath, "Image");
    if ("error" in readable) return { success: false, error: readable.error };
    const absPath = readable.path;

    let stat;
    try {
      stat = await fs.stat(absPath);
    } catch {
      return { success: false, error: `Image not found: ${relPath}` };
    }

    if (!stat.isFile()) {
      return { success: false, error: `Not a file: ${relPath}` };
    }

    if (stat.size > MAX_IMAGE_BYTES) {
      return {
        success: false,
        error: `Image is too large (${stat.size} bytes). Max allowed is ${MAX_IMAGE_BYTES} bytes.`,
      };
    }
    const provenance = buildSensitiveSourceRefForPath(this.workspace, absPath);

    // Check vision cache with request-specific key to avoid cross-prompt/page/provider contamination.
    const cacheKey = this.buildCacheKey({
      tool: "analyze_image",
      absPath,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      ctimeMs: stat.ctimeMs,
      prompt,
      provider: providerOverride || null,
      model: modelOverride || null,
      maxTokens,
    });
    const cached = this.getCachedResult(cacheKey);
    if (cached) {
      logger.debug(`[VisionTools] Cache hit for ${relPath} — skipping duplicate vision call`);
      return cached;
    }

    const buffer = await fs.readFile(absPath);
    let processedBuffer: Buffer = buffer;
    let mimeType = guessImageMimeType(absPath);

    // Auto-downscale large images to prevent vision API timeouts
    if (buffer.length > IMAGE_DOWNSCALE_THRESHOLD) {
      try {
        const result = await downscaleImage(buffer, mimeType, {
          maxDimension: 1600,
          quality: 80,
        });
        processedBuffer = result.buffer;
        mimeType = result.mimeType;
        logger.debug(
          `[VisionTools] Downscaled image from ${buffer.length} to ${processedBuffer.length} bytes`,
        );
      } catch (err) {
        logger.warn(`[VisionTools] Image downscale failed, using original:`, err);
      }
    }

    const base64 = processedBuffer.toString("base64");

    const result = await this.analyzeBuffer({
      base64,
      mimeType,
      prompt,
      maxTokens,
      providerOverride: providerOverride || undefined,
      modelOverride: modelOverride || undefined,
      toolName: "analyze_image",
    });

    // Store successful results in cache (keyed by file path + mtime).
    if (result.success) {
      this.setCachedResult(cacheKey, {
        ...result,
        source_path: relPath,
        provenance,
      });
    }

    if (!result.success) {
      return result;
    }

    return {
      ...result,
      source_path: relPath,
      provenance,
    };
  }

  /**
   * The provider this task runs on, and the model when it was picked for the task. The app's default
   * can be another company, which nobody chose for these pictures.
   */
  private ownModel(): { providerType: string; pinnedModel?: string } | undefined {
    const task = this.daemon.getTask?.(this.taskId);
    if (!task) return undefined;
    const role = task.assignedAgentRoleId
      ? this.daemon.getAgentRoleById(task.assignedAgentRoleId)
      : undefined;
    const { providerType, modelId, modelSource } = LLMProviderFactory.resolveTaskModelSelection(
      // Without the model for automated tasks: nobody chose that one for pictures, and it may
      // not see them. It is on the same provider as the default.
      effectiveTaskModelConfig(task.agentConfig, role),
    );
    return {
      providerType,
      ...(modelSource === "explicit_override" ? { pinnedModel: modelId } : {}),
    };
  }

  /**
   * Core vision analysis method that takes a base64-encoded image and routes to
   * the appropriate provider. Used by both analyzeImage and readPdfVisual.
   */
  private async analyzeBuffer(args: {
    base64: string;
    mimeType: string;
    prompt: string;
    maxTokens: number;
    providerOverride?: string;
    modelOverride?: string;
    toolName: string;
    emitToolError?: boolean;
  }): Promise<
    | { success: true; provider: VisionProvider; model: string; text: string }
    | {
        success: false;
        error: string;
        retryable: boolean;
        nonBlocking?: boolean;
        recoverableFallback?: boolean;
        fallbackHint?: string;
        actionHint?: { type: string; label: string; target: string };
      }
  > {
    const {
      base64,
      mimeType,
      prompt,
      maxTokens,
      providerOverride,
      modelOverride,
      toolName,
      emitToolError = true,
    } = args;

    const settings = LLMProviderFactory.loadSettings();
    const own = this.ownModel();
    const rawProviderType = String(own?.providerType || settings.providerType || "");
    const normalizedProviderType =
      rawProviderType === "amazon-bedrock" ? "bedrock" : rawProviderType;
    const ownModelOf = (provider: VisionProvider) =>
      provider === normalizedProviderType ? own?.pinnedModel : undefined;
    const hasAzureVisionConfig = Boolean(
      settings.azure?.apiKey?.trim() &&
      settings.azure?.endpoint?.trim() &&
      settings.azure?.deployment?.trim(),
    );
    const hasDirectOpenAIVisionConfig = Boolean(settings.openai?.apiKey?.trim());
    const hasOpenAIOAuthVisionConfig = Boolean(
      settings.openai?.accessToken?.trim() && settings.openai?.refreshToken?.trim(),
    );
    const hasOpenAIVisionConfig = hasDirectOpenAIVisionConfig || hasOpenAIOAuthVisionConfig;
    const normalizedProviderOverride =
      providerOverride === "openai" &&
      normalizedProviderType === "azure" &&
      hasAzureVisionConfig &&
      !hasOpenAIVisionConfig
        ? "azure"
        : providerOverride;
    const preferred =
      normalizedProviderOverride === "azure" ||
      normalizedProviderOverride === "openai" ||
      normalizedProviderOverride === "anthropic" ||
      normalizedProviderOverride === "bedrock"
        ? (normalizedProviderOverride as VisionProvider)
        : undefined;

    const tryOrder: VisionProvider[] = preferred
      ? [preferred]
      : (() => {
          const order: VisionProvider[] = [];
          if (normalizedProviderType === "azure") order.push("azure");
          if (normalizedProviderType === "bedrock") order.push("bedrock");
          if (normalizedProviderType === "openai") order.push("openai");
          if (normalizedProviderType === "anthropic") order.push("anthropic");
          return order;
        })();

    let lastError: string | undefined;
    let lastErrorRaw: unknown;

    for (const provider of tryOrder) {
      try {
        if (provider === "azure") {
          const apiKey = await resolveSecretValue(settings.azure?.apiKey?.trim());
          const endpoint = settings.azure?.endpoint?.trim();
          const deployment = settings.azure?.deployment?.trim();
          if (!apiKey || !endpoint || !deployment) {
            lastError =
              "Azure OpenAI vision requires apiKey, endpoint, and deployment to be configured.";
            continue;
          }
          this.assertNetworkAccess(normalizeAzureBaseEndpoint(endpoint), toolName);
          const model = modelOverride || ownModelOf("azure") || deployment;
          const text = await this.analyzeWithAzureOpenAI({
            apiKey,
            endpoint,
            deployment,
            apiVersion: settings.azure?.apiVersion?.trim(),
            model,
            prompt,
            base64,
            mimeType,
            maxTokens,
          });
          this.daemon.logEvent(this.taskId, "tool_result", {
            tool: toolName,
            success: true,
            provider,
            model,
          });
          return { success: true, provider, model, text };
        }

        if (provider === "openai") {
          const apiKey = await resolveSecretValue(settings.openai?.apiKey?.trim());
          const accessToken = settings.openai?.accessToken?.trim();
          const refreshToken = settings.openai?.refreshToken?.trim();
          const canUseOAuth = Boolean(accessToken && refreshToken);
          const useOAuth = settings.openai?.authMethod === "oauth" && canUseOAuth;
          const siwcClientId = getOpenAISiwcClientId(settings);
          const model =
            modelOverride || ownModelOf("openai") || settings.openai?.model || "gpt-6-astra";
          this.assertNetworkAccess(
            useOAuth && !siwcClientId
              ? "https://chatgpt.com/backend-api"
              : "https://api.openai.com/v1",
            toolName,
          );
          let text: string;
          if (useOAuth) {
            text = await this.analyzeWithOpenAIOAuth({
              accessToken: accessToken!,
              refreshToken: refreshToken!,
              tokenExpiresAt: settings.openai?.tokenExpiresAt,
              siwcClientId,
              model,
              prompt,
              base64,
              mimeType,
              maxTokens,
            });
          } else if (apiKey) {
            text = await this.analyzeWithOpenAI({
              apiKey,
              model,
              prompt,
              base64,
              mimeType,
              maxTokens,
            });
          } else if (canUseOAuth) {
            text = await this.analyzeWithOpenAIOAuth({
              accessToken: accessToken!,
              refreshToken: refreshToken!,
              tokenExpiresAt: settings.openai?.tokenExpiresAt,
              siwcClientId,
              model,
              prompt,
              base64,
              mimeType,
              maxTokens,
            });
          } else {
            lastError =
              "OpenAI credentials not configured. Sign in with ChatGPT subscription access or add an OpenAI API key.";
            continue;
          }
          this.daemon.logEvent(this.taskId, "tool_result", {
            tool: toolName,
            success: true,
            provider,
            model,
          });
          return { success: true, provider, model, text };
        }

        if (provider === "anthropic") {
          const apiKey = await resolveSecretValue(settings.anthropic?.apiKey?.trim());
          if (!apiKey) {
            lastError = settings.anthropic?.legacySignInRemoved
              ? ANTHROPIC_SUBSCRIPTION_TOKEN_REMOVED
              : "Claude API key not configured.";
            continue;
          }
          this.assertNetworkAccess("https://api.anthropic.com/v1", toolName);
          const defaultModel = MODELS["sonnet-4-6"]?.anthropic || "claude-sonnet-4-6";
          const model = modelOverride || ownModelOf("anthropic") || defaultModel;
          const text = await this.analyzeWithAnthropic({
            apiKey,
            model,
            prompt,
            base64,
            mimeType,
            maxTokens,
          });
          this.daemon.logEvent(this.taskId, "tool_result", {
            tool: toolName,
            success: true,
            provider,
            model,
          });
          return { success: true, provider, model, text };
        }

        if (provider === "bedrock") {
          const hasCredentials =
            (settings.bedrock?.accessKeyId && settings.bedrock?.secretAccessKey) ||
            settings.bedrock?.profile ||
            settings.bedrock?.useDefaultCredentials;
          if (!hasCredentials) {
            lastError = "Amazon Bedrock credentials not configured.";
            continue;
          }
          const region = settings.bedrock?.region?.trim() || "us-east-1";
          this.assertNetworkAccess(`https://bedrock-runtime.${region}.amazonaws.com`, toolName);
          const defaultModel = MODELS["sonnet-4-6"]?.bedrock || "anthropic.claude-sonnet-4-6";
          const model =
            modelOverride || ownModelOf("bedrock") || settings.bedrock?.model || defaultModel;
          const text = await this.analyzeWithBedrock({
            settings,
            model,
            prompt,
            base64,
            mimeType,
            maxTokens,
          });
          this.daemon.logEvent(this.taskId, "tool_result", {
            tool: toolName,
            success: true,
            provider,
            model,
          });
          return { success: true, provider, model, text };
        }
      } catch (error: Any) {
        lastErrorRaw = error;
        lastError = error?.message || String(error);
      }
    }

    const fallbackProvider = preferred || tryOrder[0];
    const actionHint = fallbackProvider ? buildSetupHint(fallbackProvider) : undefined;

    const fallbackError =
      lastError ||
      // No provider was asked. That is no statement about the model, which may see pictures well.
      `${toolName} does not support image analysis here yet with the provider "${providerOverride || rawProviderType || "none"}". This is a limit of the tool, not of the model. Switch to an image-capable model/provider it can use (Azure OpenAI, OpenAI, Anthropic or Amazon Bedrock), then resend the image.`;
    const retryable = this.shouldRetryVisionError(lastErrorRaw ?? fallbackError);
    const configurationMissing =
      /not configured|does not support image analysis here yet|no vision-capable provider configured|vision requires|cannot analyze images directly|switch to an image-capable model/i.test(
        fallbackError,
      );

    if (emitToolError) {
      this.daemon.logEvent(this.taskId, "tool_error", {
        tool: toolName,
        error: fallbackError,
        actionHint,
      });
    }

    return {
      success: false,
      error: fallbackError,
      retryable,
      nonBlocking: configurationMissing,
      recoverableFallback: configurationMissing,
      fallbackHint: configurationMissing
        ? "Vision analysis is unavailable. Continue with read_file or parse_document if the task can be completed from extracted text."
        : undefined,
      actionHint,
    };
  }

  async readPdfVisual(input: {
    path: unknown;
    prompt?: unknown;
    pages?: unknown;
    provider?: unknown;
  }): Promise<
    | {
        success: true;
        pages: Array<{ page: number; analysis: string }>;
        pageCount: number;
        source_path: string;
        provenance: SensitiveSourceRef;
      }
    | { success: false; error: string }
  > {
    const relPath = typeof input?.path === "string" ? input.path.trim() : "";
    const prompt =
      typeof input?.prompt === "string" && input.prompt.trim().length > 0
        ? input.prompt.trim()
        : "Describe the layout, design, content, and visual structure of this document page in detail.";
    const pagesSpec = typeof input?.pages === "string" ? input.pages.trim() : "1-2";
    const providerOverride =
      typeof input?.provider === "string" ? input.provider.trim().toLowerCase() : undefined;

    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "read_pdf_visual",
      path: relPath,
      pages: pagesSpec,
    });

    if (!relPath) {
      return { success: false, error: 'Missing required "path"' };
    }

    if (!relPath.toLowerCase().endsWith(".pdf")) {
      return {
        success: false,
        error: "File must be a PDF. For images, use analyze_image instead.",
      };
    }

    const readable = await this.resolveReadablePath(relPath, "PDF");
    if ("error" in readable) return { success: false, error: readable.error };
    const absPath = readable.path;

    let pdfStat;
    try {
      pdfStat = await fs.stat(absPath);
    } catch {
      return { success: false, error: `PDF not found: ${relPath}` };
    }
    const provenance = buildSensitiveSourceRefForPath(this.workspace, absPath);

    // Parse and canonicalize page range up front so equivalent specs share cache entries.
    const { firstPage, lastPage } = visualPdfPageRange(pagesSpec);
    const normalizedPages = `${firstPage}-${lastPage}`;

    // Check vision cache with request-specific key so different page-ranges/prompts don't collide.
    const cacheKey = this.buildCacheKey({
      tool: "read_pdf_visual",
      absPath,
      size: pdfStat.size,
      mtimeMs: pdfStat.mtimeMs,
      ctimeMs: pdfStat.ctimeMs,
      pages: normalizedPages,
      prompt,
      provider: providerOverride || null,
    });
    const cached = this.getCachedResult(cacheKey);
    if (cached) {
      logger.debug(`[VisionTools] Cache hit for PDF ${relPath} — skipping duplicate vision call`);
      return cached;
    }

    // Check pdftoppm availability
    let hasPdftoppm = false;
    try {
      await execFileAsync("which", ["pdftoppm"]);
      hasPdftoppm = true;
    } catch {
      // pdftoppm not available
    }

    if (!hasPdftoppm) {
      return {
        success: false,
        error:
          "pdftoppm is not installed. Install poppler (brew install poppler) for PDF visual analysis. " +
          "As an alternative, use read_file to extract text content from the PDF.",
      };
    }

    // Convert PDF pages to images at 72 DPI (sufficient for layout analysis, keeps images small)
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-pdf-"));
    const outputPrefix = path.join(tmpDir, "page");

    try {
      const args = [
        "-png",
        "-r",
        "72",
        "-f",
        String(firstPage),
        "-l",
        String(lastPage),
        absPath,
        outputPrefix,
      ];

      await execFileAsync("pdftoppm", args, { timeout: 30_000 });

      // Find generated page images
      const files = await fs.readdir(tmpDir);
      const pageFiles = files.filter((f) => f.startsWith("page-") && f.endsWith(".png")).sort();

      if (pageFiles.length === 0) {
        return {
          success: false,
          error: "PDF conversion produced no images. The PDF may be empty or corrupt.",
        };
      }

      // Analyze each page
      const results: Array<{ page: number; analysis: string }> = [];
      const pageFailures: Array<{ page: number; error: string }> = [];

      for (let i = 0; i < pageFiles.length; i++) {
        const pageFile = pageFiles[i];
        const pageNum = firstPage + i;
        const pagePath = path.join(tmpDir, pageFile);

        // Read and optionally downscale the page image
        let pageBuffer: Buffer = await fs.readFile(pagePath);
        let pageMime = "image/png";

        if (pageBuffer.length > IMAGE_DOWNSCALE_THRESHOLD) {
          try {
            const downscaled = await downscaleImage(pageBuffer, pageMime, {
              maxDimension: 1600,
              quality: 80,
            });
            pageBuffer = downscaled.buffer;
            pageMime = downscaled.mimeType;
          } catch {
            // Use original if downscale fails
          }
        }

        const pagePrompt =
          pageFiles.length > 1 ? `Page ${pageNum} of ${lastPage}: ${prompt}` : prompt;

        const pageBase64 = pageBuffer.toString("base64");
        let analysisResult = await this.analyzeBuffer({
          base64: pageBase64,
          mimeType: pageMime,
          prompt: pagePrompt,
          maxTokens: 1500,
          providerOverride,
          toolName: "read_pdf_visual",
          emitToolError: false,
        });

        // Retry once only for transient model/provider failures.
        if (!analysisResult.success && analysisResult.retryable) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          analysisResult = await this.analyzeBuffer({
            base64: pageBase64,
            mimeType: pageMime,
            prompt: pagePrompt,
            maxTokens: 1500,
            providerOverride,
            toolName: "read_pdf_visual",
            emitToolError: false,
          });
        }

        if (analysisResult.success) {
          results.push({ page: pageNum, analysis: analysisResult.text });
        } else {
          pageFailures.push({ page: pageNum, error: analysisResult.error });
        }
      }

      // Requirement: all requested pages must be analyzed successfully.
      // Do not cache partial outputs.
      if (pageFailures.length > 0) {
        const details = pageFailures.map((f) => `p${f.page}: ${f.error}`).join(" | ");
        this.logReadPdfVisualFailure(details, {
          pagesAnalyzed: results.length,
          pagesFailed: pageFailures.length,
        });
        return {
          success: false,
          error:
            `Failed to analyze all requested PDF pages (${pageFailures.length}/${pageFiles.length} failed). ` +
            details,
        };
      }

      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "read_pdf_visual",
        success: true,
        pagesAnalyzed: results.length,
      });

      const pdfResult = {
        success: true as const,
        pages: results,
        pageCount: results.length,
        source_path: relPath,
        provenance,
      };
      // Cache the successful PDF analysis result.
      this.setCachedResult(cacheKey, pdfResult);
      return pdfResult;
    } catch (error: Any) {
      const errorMessage = error?.message || String(error);
      this.logReadPdfVisualFailure(errorMessage);
      return {
        success: false,
        error: `PDF conversion failed: ${errorMessage}`,
      };
    } finally {
      try {
        await fs.rm(tmpDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  private async analyzeWithOpenAI(args: {
    apiKey: string;
    model: string;
    prompt: string;
    base64: string;
    mimeType: string;
    maxTokens: number;
  }): Promise<string> {
    const provider = new OpenAIProvider({
      type: "openai",
      model: args.model,
      openaiApiKey: args.apiKey,
    });
    const response = await provider.createMessage({
      model: args.model,
      maxTokens: args.maxTokens,
      system: "",
      toolChoice: "none",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: args.prompt },
            {
              type: "image",
              data: args.base64,
              mimeType: args.mimeType as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
            },
          ],
        },
      ],
    });

    return response.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("\n")
      .trim();
  }

  private async analyzeWithOpenAIOAuth(args: {
    accessToken: string;
    refreshToken: string;
    tokenExpiresAt?: number;
    siwcClientId?: string;
    model: string;
    prompt: string;
    base64: string;
    mimeType: string;
    maxTokens: number;
  }): Promise<string> {
    const provider = new OpenAIProvider({
      type: "openai",
      model: args.model,
      openaiAccessToken: args.accessToken,
      openaiRefreshToken: args.refreshToken,
      openaiTokenExpiresAt: args.tokenExpiresAt,
      openaiSiwcClientId: args.siwcClientId,
      openaiOAuthTokenUpdater: (tokens) => this.persistOpenAIOAuthTokens(tokens),
    });

    const response = await provider.createMessage({
      model: args.model,
      maxTokens: args.maxTokens,
      system: "",
      toolChoice: "none",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: args.prompt },
            {
              type: "image",
              data: args.base64,
              mimeType: args.mimeType as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
            },
          ],
        },
      ],
    });

    return response.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("\n")
      .trim();
  }

  private persistOpenAIOAuthTokens(tokens: OpenAIOAuthTokens & { id_token?: string }): void {
    LLMProviderFactory.persistOpenAIOAuthTokens(tokens);
  }

  private async analyzeWithAzureOpenAI(args: {
    apiKey: string;
    endpoint: string;
    deployment: string;
    apiVersion?: string;
    model: string;
    prompt: string;
    base64: string;
    mimeType: string;
    maxTokens: number;
  }): Promise<string> {
    const base = normalizeAzureBaseEndpoint(args.endpoint);
    const url =
      `${base}/openai/deployments/${encodeURIComponent(args.deployment)}/chat/completions` +
      `?api-version=${encodeURIComponent(args.apiVersion || "2024-12-01-preview")}`;

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "api-key": args.apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: args.model || args.deployment,
        max_tokens: args.maxTokens,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: args.prompt },
              {
                type: "image_url",
                image_url: {
                  url: `data:${args.mimeType};base64,${args.base64}`,
                },
              },
            ],
          },
        ],
      }),
    });

    if (!response.ok) {
      const errorBody = await response.text().catch(() => String(response.status));
      throw new Error(`Azure OpenAI vision error ${response.status}: ${errorBody}`);
    }

    const data = (await response.json()) as {
      choices?: Array<{
        message?: {
          content?:
            | string
            | Array<{
                type?: string;
                text?: string;
              }>;
        };
      }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (typeof content === "string") {
      return content.trim();
    }
    if (Array.isArray(content)) {
      return content
        .map((item) => (typeof item?.text === "string" ? item.text : ""))
        .join("\n")
        .trim();
    }
    return "";
  }

  private async analyzeWithAnthropic(args: {
    apiKey: string;
    model: string;
    prompt: string;
    base64: string;
    mimeType: string;
    maxTokens: number;
  }): Promise<string> {
    const client = await createAnthropicClient(args.apiKey);

    const response = await client.messages.create({
      model: args.model,
      max_tokens: args.maxTokens,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: args.prompt },
            {
              type: "image",
              source: {
                type: "base64",
                media_type: args.mimeType as
                  | "image/gif"
                  | "image/jpeg"
                  | "image/png"
                  | "image/webp",
                data: args.base64,
              },
            },
          ],
        },
      ],
    });

    return response.content
      .filter((b) => b.type === "text")
      .map((b) => (b as Anthropic.TextBlock).text)
      .join("\n")
      .trim();
  }

  private async analyzeWithBedrock(args: {
    settings: LLMSettings;
    model: string;
    prompt: string;
    base64: string;
    mimeType: string;
    maxTokens: number;
  }): Promise<string> {
    const { BedrockRuntimeClient, ConverseCommand } = await loadBedrockRuntimeSdk();
    const bedrock = args.settings.bedrock;
    const clientConfig: BedrockRuntimeClientConfig = {
      region: bedrock?.region || "us-east-1",
    };

    if (bedrock?.accessKeyId && bedrock?.secretAccessKey) {
      clientConfig.credentials = {
        accessKeyId: bedrock.accessKeyId,
        secretAccessKey: bedrock.secretAccessKey,
        ...(bedrock.sessionToken && { sessionToken: bedrock.sessionToken }),
      };
    } else if (bedrock?.profile) {
      const { fromIni } = await loadAwsIniCredentialProvider();
      clientConfig.credentials = fromIni({ profile: bedrock.profile });
    }

    const client = new BedrockRuntimeClient(clientConfig);
    const format = args.mimeType.split("/")[1] as "jpeg" | "png" | "gif" | "webp";

    const command = new ConverseCommand({
      modelId: args.model,
      messages: [
        {
          role: "user",
          content: [
            { text: args.prompt },
            {
              image: {
                format,
                source: {
                  bytes: new Uint8Array(Buffer.from(args.base64, "base64")),
                },
              },
            },
          ],
        },
      ],
      inferenceConfig: {
        maxTokens: args.maxTokens,
      },
    });

    const response = await client.send(command);
    const outputBlocks = response.output?.message?.content ?? [];
    return outputBlocks
      .filter((b) => "text" in b && b.text)
      .map((b) => (b as { text: string }).text)
      .join("\n")
      .trim();
  }
}
