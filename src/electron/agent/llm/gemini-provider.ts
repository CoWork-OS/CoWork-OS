import {
  GoogleGenerativeAI,
  type RequestOptions,
  GenerativeModel as _GenerativeModel,
  Content,
  Part,
  Tool,
  FunctionDeclaration,
  FunctionCallingMode,
  SchemaType,
} from "@google/generative-ai";
import {
  GEMINI_MODELS,
  LLMProvider,
  LLMProviderConfig,
  LLMRequest,
  LLMResponse,
  LLMContent,
  LLMMessage,
  LLMTool,
} from "./types";
import { imageToTextFallback } from "./image-utils";
import { isGeminiRefusal, safeProviderReason } from "./provider-outcome";
import {
  GEMINI_DEFAULT_MODEL,
  GEMINI_NEON_MODEL,
  isGeminiNeonModel,
} from "../../../shared/llm-provider-catalog";

/** Schema keywords Gemini function declarations accept (an OpenAPI subset). */
const GEMINI_SCHEMA_KEYS = new Set([
  "type",
  "format",
  "title",
  "description",
  "nullable",
  "enum",
  "items",
  "minItems",
  "maxItems",
  "properties",
  "required",
  "minimum",
  "maximum",
  "minLength",
  "maxLength",
  "pattern",
  "propertyOrdering",
]);

/**
 * Gemini 1.5 and later (and Gemma 3 above 1B) accept image parts. The original
 * Gemini 1.0 Pro, Gemma 3 1B, and embedding/AQA models are text-only, so they
 * keep the text placeholder instead of a request the API would reject.
 */
const GEMINI_TEXT_ONLY_MODEL_PATTERNS = [
  /^gemini-1\.0-pro(?!-vision)/,
  /^gemini-pro$/,
  /^gemma-3-1b/,
  /embedding/,
  /^aqa/,
];

export function geminiModelAcceptsImages(model: string): boolean {
  const name = String(model || "")
    .trim()
    .toLowerCase()
    .replace(/^models\//, "");
  return !GEMINI_TEXT_ONLY_MODEL_PATTERNS.some((pattern) => pattern.test(name));
}

/**
 * Google AI Studio (Gemini) provider implementation
 */
export class GeminiProvider implements LLMProvider {
  readonly type = "gemini" as const;
  private client: GoogleGenerativeAI;
  private defaultModel: string;

  constructor(
    config: LLMProviderConfig,
    private readonly requestOptions?: RequestOptions,
  ) {
    const apiKey = config.geminiApiKey;
    if (!apiKey) {
      throw new Error(
        "Gemini API key is required. Configure it in Settings or get one from https://aistudio.google.com/apikey",
      );
    }

    this.client = new GoogleGenerativeAI(apiKey);
    this.defaultModel = config.model || GEMINI_DEFAULT_MODEL;
  }

  async createMessage(request: LLMRequest): Promise<LLMResponse> {
    const modelName = request.model || this.defaultModel;
    const model = this.client.getGenerativeModel(
      {
        model: modelName,
        systemInstruction: request.system,
      },
      this.requestOptions,
    );

    const isNeon = isGeminiNeonModel(modelName);
    const effort = request.reasoningEffort;
    const thinkingLevel =
      effort === "none"
        ? "LOW"
        : effort === "max" || effort === "ultra"
          ? "XHIGH"
          : effort?.toUpperCase();
    const contents = this.convertMessages(request.messages, modelName);
    const tools = request.tools ? this.convertTools(request.tools) : undefined;

    try {
      console.log(`[Gemini] Calling API with model: ${request.model || this.defaultModel}`);

      const result = await model.generateContent(
        {
          contents,
          generationConfig: {
            maxOutputTokens: isNeon
              ? Math.min(request.maxTokens, GEMINI_NEON_MODEL.maxOutputTokens)
              : request.maxTokens,
            ...(isNeon && thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
          },
          ...(tools && {
            tools,
            toolConfig: {
              functionCallingConfig: {
                mode: FunctionCallingMode.AUTO,
              },
            },
          }),
        },
        // Pass abort signal to allow cancellation
        request.signal ? { signal: request.signal } : undefined,
      );

      const response = result.response;
      return this.convertResponse(response);
    } catch (error: Any) {
      // Handle abort errors gracefully
      if (error.name === "AbortError" || error.message?.includes("aborted")) {
        console.log(`[Gemini] Request aborted`);
        throw new Error("Request cancelled");
      }

      console.error(`[Gemini] API error:`, {
        message: error.message,
        status: error.status,
        statusText: error.statusText,
      });
      throw error;
    }
  }

  async testConnection(): Promise<{ success: boolean; error?: string }> {
    try {
      const model = this.client.getGenerativeModel(
        { model: this.defaultModel },
        this.requestOptions,
      );
      await model.generateContent({
        contents: [{ role: "user", parts: [{ text: "Hi" }] }],
        generationConfig: { maxOutputTokens: isGeminiNeonModel(this.defaultModel) ? 1_024 : 10 },
      });
      return { success: true };
    } catch (error: Any) {
      return {
        success: false,
        error: error.message || "Failed to connect to Gemini API",
      };
    }
  }

  static getDefaultModels(): Array<{ name: string; displayName: string; description: string }> {
    return Object.values(GEMINI_MODELS).map(({ id, ...model }) => ({ name: id, ...model }));
  }

  private convertMessages(messages: LLMMessage[], modelName = this.defaultModel): Content[] {
    const acceptsImages = geminiModelAcceptsImages(modelName);
    const functionCallIds = new Map<string, string>();
    return messages.map((msg) => {
      const parts: Part[] = [];

      if (typeof msg.content === "string") {
        parts.push({ text: msg.content });
      } else {
        // Handle array content (tool results or mixed content)
        for (const item of msg.content) {
          if (item.type === "tool_result") {
            // Gemini uses functionResponse for tool results
            const id = functionCallIds.get(item.tool_use_id);
            parts.push({
              functionResponse: {
                name:
                  (item as Any).providerMetadata?.geminiFunctionName ||
                  this.getToolNameFromId(item.tool_use_id),
                ...(id ? { id } : {}),
                response: {
                  result: item.content,
                  is_error: item.is_error || false,
                },
              },
            });
          } else if (item.type === "tool_use") {
            // Gemini uses functionCall for tool invocations
            // Rebuild these maps from persisted assistant content so a fresh
            // provider instance can replay a restored conversation losslessly.
            this.toolIdToName.set(item.id, item.name);
            if (item.providerMetadata?.geminiThoughtSignature) {
              this.toolIdToThoughtSignature.set(
                item.id,
                item.providerMetadata.geminiThoughtSignature,
              );
            }
            const thoughtSignature =
              item.providerMetadata?.geminiThoughtSignature ||
              this.getThoughtSignatureFromId(item.id);
            const id = item.providerMetadata?.geminiFunctionCallId;
            if (id) functionCallIds.set(item.id, id);
            const functionCallPart: Any = {
              functionCall: {
                name: item.name,
                args: item.input,
                ...(id ? { id } : {}),
              },
            };
            // Include thought signature if present (required for Gemini 3 models)
            if (thoughtSignature) {
              functionCallPart.thoughtSignature = thoughtSignature;
            }
            parts.push(functionCallPart);
          } else if (item.type === "text") {
            parts.push({ text: item.text });
          } else if (item.type === "image") {
            parts.push(
              acceptsImages
                ? { inlineData: { mimeType: item.mimeType, data: item.data } }
                : { text: imageToTextFallback(item) },
            );
          }
        }
      }

      return {
        role: msg.role === "assistant" ? "model" : "user",
        parts,
      };
    });
  }

  // Track tool names and thought signatures for result mapping
  private toolIdToName: Map<string, string> = new Map();
  private toolIdToThoughtSignature: Map<string, string> = new Map();

  private getToolNameFromId(toolUseId: string): string {
    return this.toolIdToName.get(toolUseId) || toolUseId;
  }

  private getThoughtSignatureFromId(toolUseId: string): string | undefined {
    return this.toolIdToThoughtSignature.get(toolUseId);
  }

  /**
   * Recursively sanitize schema for Gemini API compatibility.
   * Gemini requires all nested objects/arrays to have explicit 'type' fields,
   * and its function declarations accept only an OpenAPI subset: keywords such
   * as additionalProperties, oneOf, const or $ref make the whole request fail.
   */
  private sanitizeSchemaForGemini(schema: Any): Any {
    if (!schema || typeof schema !== "object") {
      return schema;
    }

    const result: Any = {};
    for (const [key, value] of Object.entries(schema)) {
      if (GEMINI_SCHEMA_KEYS.has(key)) result[key] = value;
    }
    // oneOf has the same meaning for a single tool argument; Gemini only knows anyOf.
    const alternatives = Array.isArray(schema.anyOf) ? schema.anyOf : schema.oneOf;
    if (Array.isArray(alternatives)) {
      result.anyOf = alternatives.map((entry: Any) => this.sanitizeSchemaForGemini(entry));
    }
    if (
      result.enum === undefined &&
      ["string", "number", "boolean"].includes(typeof schema.const)
    ) {
      result.enum = [schema.const];
    }
    if (typeof result.format === "string") {
      const type = String(result.type || "").toLowerCase();
      const allowed =
        type === "string"
          ? ["enum", "date-time"]
          : type === "number" || type === "integer"
            ? ["int32", "int64", "float", "double"]
            : [];
      if (!allowed.includes(result.format)) delete result.format;
    }

    // Ensure type field exists
    if (!result.type) {
      if (result.properties) {
        result.type = SchemaType.OBJECT;
      } else if (result.items) {
        result.type = SchemaType.ARRAY;
      } else if (typeof result.enum !== "undefined") {
        result.type = SchemaType.STRING;
      }
    }

    // Convert string type names to SchemaType enum values
    if (typeof result.type === "string") {
      const typeMap: Record<string, SchemaType> = {
        string: SchemaType.STRING,
        number: SchemaType.NUMBER,
        integer: SchemaType.INTEGER,
        boolean: SchemaType.BOOLEAN,
        array: SchemaType.ARRAY,
        object: SchemaType.OBJECT,
      };
      result.type = typeMap[result.type.toLowerCase()] || result.type;
    }

    // Recursively process properties
    if (result.properties) {
      const sanitizedProperties: Any = {};
      for (const [key, value] of Object.entries(result.properties)) {
        sanitizedProperties[key] = this.sanitizeSchemaForGemini(value);
      }
      result.properties = sanitizedProperties;
    }

    // Handle array types - ensure items exists and has a type
    if (result.type === SchemaType.ARRAY || result.type === "array") {
      if (!result.items) {
        // Add default items if missing for array type
        result.items = { type: SchemaType.STRING };
      } else {
        result.items = this.sanitizeSchemaForGemini(result.items);
        // Ensure items has a type
        if (!result.items.type) {
          result.items.type = SchemaType.STRING;
        }
      }
    }

    return result;
  }

  private convertTools(tools: LLMTool[]): Tool[] {
    const functionDeclarations: FunctionDeclaration[] = tools.map((tool) => {
      // Sanitize the entire parameters schema for Gemini compatibility
      const sanitizedProperties: Any = {};
      if (tool.input_schema.properties) {
        for (const [key, value] of Object.entries(tool.input_schema.properties)) {
          sanitizedProperties[key] = this.sanitizeSchemaForGemini(value);
        }
      }

      return {
        name: tool.name,
        description: tool.description,
        parameters: {
          type: SchemaType.OBJECT,
          properties: sanitizedProperties,
          required: tool.input_schema.required || [],
        },
      };
    });

    return [{ functionDeclarations }];
  }

  private convertResponse(response: Any): LLMResponse {
    const content: LLMContent[] = [];
    const candidate = response?.candidates?.[0];
    const metadata = response?.usageMetadata;
    const usage = metadata
      ? {
          inputTokens: metadata.promptTokenCount || 0,
          outputTokens: (metadata.candidatesTokenCount || 0) + (metadata.thoughtsTokenCount || 0),
          ...(Number.isFinite(metadata.cachedContentTokenCount) &&
          Number(metadata.cachedContentTokenCount) > 0
            ? { cachedTokens: metadata.cachedContentTokenCount }
            : {}),
        }
      : undefined;
    const blocked = response?.promptFeedback?.blockReason;
    if (blocked && blocked !== "BLOCK_REASON_UNSPECIFIED") {
      return {
        content: [],
        stopReason: "refusal",
        providerStopReason: safeProviderReason(blocked),
        providerBlock: "prompt",
        usage,
      };
    }
    if (!candidate) {
      return { content: [], stopReason: "empty", providerStopReason: "NO_CANDIDATES", usage };
    }

    const providerStopReason = safeProviderReason(candidate.finishReason || "STOP");
    const stopReason = this.mapStopReason(candidate.finishReason);
    if (stopReason === "refusal" || stopReason === "malformed" || stopReason === "empty") {
      return { content: [], stopReason, providerStopReason, usage };
    }
    const parts = candidate.content?.parts ?? [];
    if (!Array.isArray(parts))
      return { content: [], stopReason: "malformed", providerStopReason, usage };
    for (const part of parts) {
      if (!part || typeof part !== "object") continue;
      if (part.thought) continue;
      if (typeof part.text === "string" && part.text.trim()) {
        content.push({
          type: "text",
          text: part.text,
        });
      } else if (part.functionCall && stopReason !== "max_tokens") {
        const { name, args } = part.functionCall;
        if (
          typeof name !== "string" ||
          !name.trim() ||
          (args !== undefined && (!args || typeof args !== "object" || Array.isArray(args)))
        ) {
          return {
            content: [],
            stopReason: "malformed",
            providerStopReason: "INVALID_FUNCTION_ARGUMENTS",
            usage,
          };
        }
        const toolUseId = `gemini_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
        this.toolIdToName.set(toolUseId, part.functionCall.name);
        // Capture thought signature if present (required for Gemini 3 models)
        if (part.thoughtSignature) {
          this.toolIdToThoughtSignature.set(toolUseId, part.thoughtSignature);
        }
        content.push({
          type: "tool_use",
          id: toolUseId,
          name: part.functionCall.name,
          input: part.functionCall.args || {},
          providerMetadata: {
            geminiFunctionName: part.functionCall.name,
            ...(part.functionCall.id ? { geminiFunctionCallId: part.functionCall.id } : {}),
            ...(part.thoughtSignature ? { geminiThoughtSignature: part.thoughtSignature } : {}),
          },
        });
      }
    }

    if (stopReason === "max_tokens") return { content, stopReason, providerStopReason, usage };
    if (content.length === 0) return { content, stopReason: "empty", providerStopReason, usage };
    // A normal STOP may still include complete function calls.
    return {
      content,
      stopReason: content.some((block) => block.type === "tool_use") ? "tool_use" : "end_turn",
      usage,
    };
  }

  private mapStopReason(finishReason?: string): LLMResponse["stopReason"] {
    if (isGeminiRefusal(finishReason)) return "refusal";
    switch (finishReason) {
      case undefined:
      case "STOP":
        return "end_turn";
      case "MAX_TOKENS":
        return "max_tokens";
      case "NO_IMAGE":
        return "empty";
      default:
        // Includes MALFORMED_FUNCTION_CALL and UNEXPECTED_TOOL_CALL. An unknown
        // finish reason must never turn a partial tool payload into a dispatch.
        return "malformed";
    }
  }

  /**
   * Fetch available models from Gemini API
   */
  async getAvailableModels(): Promise<
    Array<{ name: string; displayName: string; description: string }>
  > {
    try {
      // Use the REST API to list models since the SDK doesn't expose listModels well
      const apiKey = (this.client as Any).apiKey;
      const maskedKey = apiKey
        ? `${apiKey.substring(0, 8)}...${apiKey.substring(apiKey.length - 4)}`
        : "undefined";
      console.log(`[Gemini] Fetching models with API key: ${maskedKey}`);

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&key=${apiKey}`,
      );

      if (!response.ok) {
        const errorBody = await response.text();
        console.error(
          `[Gemini] Failed to fetch models - Status: ${response.status} ${response.statusText}`,
        );
        console.error(`[Gemini] Error response body:`, errorBody);
        return GeminiProvider.getDefaultModels();
      }

      const data = (await response.json()) as { models?: Any[] };

      // Patterns to exclude non-text models
      const excludePatterns = [
        /imagen/i, // Imagen models
        /-image(?:$|-generation|-preview|-\d)/i, // Gemini image-generation models
        /embedding/i, // Embedding models
        /aqa/i, // Attributed question answering
        /vision/i, // Vision-only models
        /audio/i, // Audio models
        /speech/i, // Speech models
        /tts/i, // Text-to-speech models
        /robot/i, // Robotics models
        /learnlm/i, // Learning models
        /native-audio/i, // Native audio models
        /live/i, // Live/streaming models (not for text generation)
        /nano/i, // Nano models (on-device/specialized)
        /veo/i, // Video generation models
        /diffusion/i, // Diffusion models (image generation)
      ];

      const isTextModel = (modelName: string): boolean => {
        const name = modelName.toLowerCase();
        // Must be a gemini model
        if (!name.includes("gemini")) return false;
        // Exclude non-text models
        for (const pattern of excludePatterns) {
          if (pattern.test(name)) return false;
        }
        // Gemini 4 Neon uses an element name rather than a Pro or Flash tier.
        return isGeminiNeonModel(name) || /(?:pro|flash|ultra)/.test(name);
      };

      const models = (data.models || [])
        .filter(
          (model: Any) =>
            model.supportedGenerationMethods?.includes("generateContent") &&
            isTextModel(model.name || ""),
        )
        .map((model: Any) => ({
          name: model.name?.replace("models/", "") || "",
          displayName: model.displayName || model.name?.replace("models/", "") || "",
          description: model.description || "",
        }))
        .filter((model: Any) => model.name);

      // Sort models: newer versions first, pro before flash
      // Dynamically extract version numbers (e.g., "3.0", "2.5", "2.0", "1.5")
      const sortedModels = models.sort((a: Any, b: Any) => {
        const extractVersion = (name: string): number => {
          // Match patterns like "gemini-3.0", "gemini-2.5", "gemini-1.5-pro"
          const versionMatch = name.match(/gemini-?(\d+\.?\d*)/i);
          if (versionMatch) {
            return parseFloat(versionMatch[1]);
          }
          return 0;
        };
        const getTypeScore = (name: string): number => {
          if (name.includes("pro")) return 0.03;
          if (name.includes("flash-lite") || name.includes("lite")) return 0.01;
          if (name.includes("flash")) return 0.02;
          return 0;
        };
        // Combine version (major sort) + type (minor sort)
        const scoreA = extractVersion(a.name) + getTypeScore(a.name);
        const scoreB = extractVersion(b.name) + getTypeScore(b.name);
        return scoreB - scoreA;
      });

      return sortedModels.length > 0 ? sortedModels : GeminiProvider.getDefaultModels();
    } catch (error) {
      console.error("Failed to fetch Gemini models:", error);
      return GeminiProvider.getDefaultModels();
    }
  }
}
