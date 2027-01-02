import type { LLMTool } from "../llm/types";

export interface ToolSearchMatch {
  name: string;
  score: number;
  description: string;
}

function tokenize(value: string): string[] {
  return (
    String(value || "")
      .toLowerCase()
      .match(/[a-z0-9]{2,}/g) ?? []
  );
}

// Registry cache hits return a new array of the same definitions. Cache only
// tokenization and recheck all searchable fields, including in-place tag edits.
// Each search still scores only the tools in the current filtered catalog.
const searchTokens = new WeakMap<
  LLMTool,
  { name: string; description: string; tags: string; tokens: string[] }
>();
function tokensFor(tool: LLMTool) {
  const { name, description } = tool;
  const tags = (tool.runtime?.capabilityTags || []).join(" ");
  const cached = searchTokens.get(tool);
  if (cached && cached.name === name && cached.description === description && cached.tags === tags)
    return cached.tokens;
  const tokens = tokenize(`${name} ${description} ${tags}`);
  searchTokens.set(tool, { name, description, tags, tokens });
  return tokens;
}

/**
 * Whether the query writes out the tool's name, as the Studio's media requests do. A connector's
 * own name for it counts too: here it has a prefix such as `mcp_`. Names of one word are left to
 * the scores, because "search" in a sentence is seldom a tool.
 */
function nameCheck(query: string): (tool: LLMTool) => boolean {
  const written = query
    .toLowerCase()
    .split(/[^a-z0-9_-]+/)
    .filter((word) => /[a-z0-9][_-]+[a-z0-9]/.test(word));
  return ({ name }) => {
    const full = name.toLowerCase();
    return written.some((word) => full === word || full.endsWith(`_${word}`));
  };
}

export class ToolSearchService {
  constructor(private readonly tools: LLMTool[]) {}
  /** Tools that the query names come first. The others follow by the words they share with it. */
  search(query: string, limit = 10): ToolSearchMatch[] {
    const queryTokens = new Set(tokenize(query));
    if (queryTokens.size === 0) return [];
    const isNamed = nameCheck(query);
    const named = new Set<string>();
    const matches: ToolSearchMatch[] = [];
    for (const tool of this.tools) {
      let score = 0;
      for (const token of tokensFor(tool)) if (queryTokens.has(token)) score++;
      if (score > 0) matches.push({ name: tool.name, description: tool.description, score });
      if (isNamed(tool)) named.add(tool.name);
    }
    return matches
      .sort(
        (a, b) =>
          Number(named.has(b.name)) - Number(named.has(a.name)) ||
          b.score - a.score ||
          a.name.localeCompare(b.name),
      )
      .slice(0, limit);
  }
}
