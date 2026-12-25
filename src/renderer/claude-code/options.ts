import {
  CLAUDE_CODE_EFFORT_LABELS,
  CLAUDE_CODE_MODEL_LABELS,
  type ClaudeCodeOptions,
} from "../../shared/claude-code-runtime";
import { CLAUDE_CODE_EFFORTS, CLAUDE_CODE_MODELS } from "../../shared/types";

const STORAGE_KEY = "cowork:claude-code-options";

/** "Opus · High", or "" when Claude Code's own settings decide both. */
export function describeClaudeCodeOptions(options: ClaudeCodeOptions): string {
  return [
    options.model && CLAUDE_CODE_MODEL_LABELS[options.model],
    options.effort && CLAUDE_CODE_EFFORT_LABELS[options.effort],
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The choice of the last new session, so it need not be made again for each one. */
export function loadClaudeCodeOptions(): ClaudeCodeOptions {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as ClaudeCodeOptions | null;
    const model = CLAUDE_CODE_MODELS.find((name) => name === saved?.model);
    const effort = CLAUDE_CODE_EFFORTS.find((name) => name === saved?.effort);
    return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
  } catch {
    return {};
  }
}

export function saveClaudeCodeOptions(options: ClaudeCodeOptions): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(options));
  } catch {
    // Only a convenience: the choice still holds for this session.
  }
}
