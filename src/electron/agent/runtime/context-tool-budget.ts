import { estimateToolSchemaTokens } from "../context-manager";
import type { LLMTool } from "../llm/types";

type BudgetedTool = Pick<LLMTool, "name" | "description" | "input_schema">;

export interface ToolBudgetFit<T extends BudgetedTool> {
  tools: T[];
  droppedToolNames: string[];
  /** estimateTokens() units of the tools kept. */
  keptTokens: number;
  /** estimateTokens() units of the tools passed in. */
  inputTokens: number;
}

/**
 * Keep the tool definitions one request carries within `limit` estimated tokens.
 *
 * Pinned tools are always kept. The rest are kept by relevance (highest first, then
 * catalog order), skipping any tool that no longer fits so a smaller one can still be
 * offered. The result keeps the input order, so the request prefix stays stable while
 * the same tools are offered. This only narrows a list that already passed policy:
 * it never offers a tool the caller did not.
 */
export function fitToolsToTokenBudget<T extends BudgetedTool>(input: {
  tools: T[];
  limit: number;
  pinnedToolNames?: Iterable<string>;
  relevance?: (tool: T) => number;
}): ToolBudgetFit<T> {
  const tools = Array.isArray(input.tools) ? input.tools : [];
  const sizes = tools.map((tool) => estimateToolSchemaTokens([tool]));
  const inputTokens = sizes.reduce((sum, size) => sum + size, 0);
  const limit = Number.isFinite(input.limit) ? Math.max(0, Math.floor(input.limit)) : Infinity;
  if (inputTokens <= limit) {
    return { tools, droppedToolNames: [], keptTokens: inputTokens, inputTokens };
  }

  const pinned = new Set(input.pinnedToolNames ?? []);
  const scores = tools.map((tool) => {
    const score = input.relevance?.(tool);
    return typeof score === "number" && Number.isFinite(score) ? score : 0;
  });
  const order = tools.map((_, index) => index);
  order.sort((left, right) => {
    const leftPinned = pinned.has(tools[left].name) ? 1 : 0;
    const rightPinned = pinned.has(tools[right].name) ? 1 : 0;
    if (leftPinned !== rightPinned) return rightPinned - leftPinned;
    if (scores[left] !== scores[right]) return scores[right] - scores[left];
    return left - right;
  });

  const kept = new Set<number>();
  let keptTokens = 0;
  for (const index of order) {
    const isPinned = pinned.has(tools[index].name);
    if (!isPinned && keptTokens + sizes[index] > limit) continue;
    kept.add(index);
    keptTokens += sizes[index];
  }

  return {
    tools: tools.filter((_, index) => kept.has(index)),
    droppedToolNames: tools.filter((_, index) => !kept.has(index)).map((tool) => tool.name),
    keptTokens,
    inputTokens,
  };
}
