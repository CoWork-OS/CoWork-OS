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

export class ToolSearchService {
  constructor(private readonly tools: LLMTool[]) {}
  search(query: string, limit = 10): ToolSearchMatch[] {
    const queryTokens = new Set(tokenize(query));
    if (queryTokens.size === 0) return [];
    const matches: ToolSearchMatch[] = [];
    for (const tool of this.tools) {
      let score = 0;
      for (const token of tokensFor(tool)) if (queryTokens.has(token)) score++;
      if (score > 0) matches.push({ name: tool.name, description: tool.description, score });
    }
    return matches
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
      .slice(0, limit);
  }
}
