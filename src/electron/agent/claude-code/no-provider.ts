import type { LLMProvider, LLMProviderType } from "../llm/types";

/**
 * The model client of a task that runs in Claude Code or another added agent. CoWork's own model
 * does none of its work, so the task needs no configured provider, and a code path that tries one
 * anyway fails here instead of quietly sending the conversation somewhere else.
 */
export function createNoProvider(type: LLMProviderType, name = "Claude Code"): LLMProvider {
  const refusal = `This session runs in ${name}, so CoWork OS doesn't use another model for it.`;
  return {
    type,
    createMessage: async () => {
      throw new Error(refusal);
    },
    testConnection: async () => ({ success: false, error: refusal }),
  };
}
