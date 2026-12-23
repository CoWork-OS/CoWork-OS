import type { TaskProviderStop } from "../../../shared/types";
import type { LLMResponse } from "./types";
import type { ProviderErrorClassification } from "./provider-error-classifier";

/** Never log vendor messages, rejected function arguments or echoed prompts as a stop reason. */
const KNOWN_REASONS = new Set([
  "SAFETY",
  "RECITATION",
  "LANGUAGE",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
  "IMAGE_SAFETY",
  "IMAGE_PROHIBITED_CONTENT",
  "IMAGE_RECITATION",
  "IMAGE_OTHER",
  "OTHER",
  "MALFORMED_FUNCTION_CALL",
  "MALFORMED_MODEL_OUTPUT",
  "MALFORMED_TOOL_USE",
  "UNEXPECTED_TOOL_CALL",
  "TOO_MANY_TOOL_CALLS",
  "NO_IMAGE",
  "INVALID_FUNCTION_ARGUMENTS",
  "NO_CANDIDATES",
  "NO_CHOICES",
  "STOP",
  "MAX_TOKENS",
  "MAX_OUTPUT_TOKENS",
  "LENGTH",
  "CONTENT_FILTER",
  "CONTENT_FILTERED",
  "GUARDRAIL_INTERVENED",
  "MODEL_REFUSAL",
  "CONTENT_POLICY_VIOLATION",
  "RESPONSIBLEAIPOLICYVIOLATION",
  "PROMPT_BLOCKED",
  "REFUSAL",
  "MALFORMED",
  "EMPTY",
]);

export function safeProviderReason(raw: unknown): string {
  return typeof raw === "string" && KNOWN_REASONS.has(raw.toUpperCase()) ? raw : "UNKNOWN";
}

// Both Gemini text and image generation use the same candidate finish reasons.
const geminiRefusals = new Set([
  "SAFETY",
  "RECITATION",
  "LANGUAGE",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
  "IMAGE_SAFETY",
  "IMAGE_PROHIBITED_CONTENT",
  "IMAGE_RECITATION",
  "OTHER",
]);

export function isGeminiRefusal(reason: unknown): boolean {
  return typeof reason === "string" && geminiRefusals.has(reason);
}

export interface ProviderStopDiagnostic {
  providerStop: Exclude<TaskProviderStop, "end_turn">;
  providerStopReason: string;
  providerBlock?: "prompt" | "response";
}

// An enumerable symbol survives in-process result projection but cannot be
// supplied by a connector, model, or any serialized tool payload.
const builtInRefusal = Symbol("builtInProviderRefusal");

export function builtInProviderRefusal(error: ProviderErrorClassification) {
  const stop = providerErrorStop(error);
  if (stop?.providerStop !== "refusal") return undefined;
  return { providerStop: "refusal" as const, [builtInRefusal]: stop };
}

export function readBuiltInProviderRefusal(result: unknown): ProviderStopDiagnostic | undefined {
  if (!result || typeof result !== "object" || !(builtInRefusal in result)) return undefined;
  return result[builtInRefusal] as ProviderStopDiagnostic;
}

/** Normal text, including quoted limitations in any language, carries no stop authority. */
export function providerResponseStop(response: LLMResponse): ProviderStopDiagnostic | undefined {
  if (!response || typeof response !== "object") {
    return { providerStop: "malformed", providerStopReason: "MALFORMED_MODEL_OUTPUT" };
  }
  const { stopReason, providerStopReason } = response;
  const reason = safeProviderReason(providerStopReason ?? stopReason);
  if (
    stopReason !== "refusal" &&
    stopReason !== "empty" &&
    stopReason !== "malformed" &&
    (!Array.isArray(response.content) ||
      response.content.some((part) => !part || typeof part.type !== "string"))
  ) {
    return { providerStop: "malformed", providerStopReason: "MALFORMED_MODEL_OUTPUT" };
  }
  switch (stopReason) {
    case "refusal":
      return {
        providerStop: "refusal",
        providerStopReason: reason,
        providerBlock: response.providerBlock === "prompt" ? "prompt" : "response",
      };
    case "max_tokens":
    case "malformed":
    case "empty":
      return { providerStop: stopReason, providerStopReason: reason };
    case "tool_use":
      if (!response.content?.some((part) => part.type === "tool_use")) {
        return { providerStop: "malformed", providerStopReason: "MALFORMED_FUNCTION_CALL" };
      }
      return undefined;
    default:
      if (
        !response.content?.some(
          (part) =>
            part.type === "tool_use" ||
            (part.type === "text" && typeof part.text === "string" && part.text.trim()) ||
            part.type === "image",
        )
      ) {
        return { providerStop: "empty", providerStopReason: "EMPTY" };
      }
      return undefined;
  }
}

export function providerErrorStop(
  error: ProviderErrorClassification,
): ProviderStopDiagnostic | undefined {
  if (error.reason === "refusal") {
    return {
      providerStop: "refusal",
      providerStopReason: safeProviderReason(error.code ?? "model_refusal"),
      providerBlock: error.providerBlock ?? "prompt",
    };
  }
  switch (error.reason) {
    case "malformed":
      // Adapter errors can report malformed Bedrock calls before a response object exists.
      if (error.code === "malformed_model_output" || error.code === "malformed_tool_use") {
        return { providerStop: "malformed", providerStopReason: error.code };
      }
      return undefined;
    case "server_error":
    case "timeout":
    case "connection":
    case "overloaded":
      return { providerStop: "transport_error", providerStopReason: error.reason };
    default:
      return undefined;
  }
}

export class ProviderResponseError extends Error {
  readonly retryable = false;
  readonly code: "model_malformed" | "model_empty";

  constructor(kind: "malformed" | "empty") {
    super(
      kind === "malformed"
        ? "The provider returned an invalid response. No tool was dispatched from this response."
        : "The provider returned no usable text or tool calls.",
    );
    this.name = "ProviderResponseError";
    this.code = kind === "malformed" ? "model_malformed" : "model_empty";
  }
}
