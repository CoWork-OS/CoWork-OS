import { estimateToolSchemaTokens, estimateTotalTokens } from "./context-manager";
import type { LLMContent, LLMMessage, LLMResponse, LLMTool } from "./llm/types";

/** True when the endpoint reported no token use, or only zeros. */
export function lacksReportedUsage(response: LLMResponse): boolean {
  return !(response.usage?.inputTokens || response.usage?.outputTokens);
}

/**
 * Estimates the tokens of one request whose endpoint reported none. Runs before the response
 * is validated, so malformed content must not throw here.
 */
export function estimateUnreportedUsage(
  request: { messages: LLMMessage[]; system: string; tools?: LLMTool[] },
  response: LLMResponse,
): NonNullable<LLMResponse["usage"]> {
  const content = (Array.isArray(response.content) ? response.content : []).filter(
    (part): part is LLMContent => typeof part?.type === "string",
  );
  const answer = estimateTotalTokens([{ role: "assistant", content }]);
  const withReasoning = estimateTotalTokens([
    { role: "assistant", content, reasoning: response.reasoning },
  ]);
  return {
    inputTokens:
      estimateTotalTokens(request.messages, request.system) +
      estimateToolSchemaTokens(request.tools || []),
    // Saved reasoning and unreportedReasoningChars can describe the same text.
    outputTokens: Math.max(
      withReasoning,
      answer + Math.ceil((response.unreportedReasoningChars ?? 0) / 4),
    ),
  };
}
