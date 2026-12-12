import {
  normalizeStructuredWriteOutcome,
  normalizeToolOutcome,
  type CanonicalToolOutcome,
} from "./tool-outcome";
import type { MCPCallResult } from "../../mcp/types";

/** Some MCP servers put the machine-readable result in a JSON text block only. */
export function normalizeMcpWriteOutcome(
  result: MCPCallResult | null | undefined,
): CanonicalToolOutcome {
  const context = { effect: "unknown" } as const;
  const unconfirmed = () =>
    normalizeToolOutcome(
      {
        status: "unknown",
        message:
          "The connector did not return a final receipt. Check the original action before retrying.",
      },
      undefined,
      context,
    );
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const text = blocks.flatMap((block) =>
    block?.type === "text" && typeof block.text === "string" && block.text.trim()
      ? [block.text.trim()]
      : [],
  );
  const raw = normalizeToolOutcome(
    result?.isError && text.length ? { ...result, message: text.join("\n") } : result,
    undefined,
    context,
  );
  if (!raw.success) return raw;
  const structured = result?.structuredContent;
  let hasContent = blocks.some(
    (block) =>
      block?.type === "resource" ||
      block?.type === "resource_link" ||
      (block && "data" in block && Boolean(block.data)),
  );
  const inspect = (value: unknown) => {
    if (!value || typeof value !== "object" || Object.keys(value).length === 0) return;
    hasContent = true;
    const outcome = normalizeStructuredWriteOutcome(value);
    if (!outcome.success) return outcome;
  };
  const failure = inspect(structured);
  if (failure) return failure;
  for (const part of text) {
    const candidate = part.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    let parsed: unknown;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      if (/^(?:error:|failed:|outcome unknown|timed? out\b)/i.test(candidate)) return unconfirmed();
      if (!candidate.startsWith("[") && !candidate.startsWith("{")) hasContent = true;
      continue;
    }
    const error = inspect(parsed);
    if (error) return error;
  }
  return hasContent ? raw : unconfirmed();
}
