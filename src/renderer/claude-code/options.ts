import {
  CLAUDE_CODE_EFFORT_LABELS,
  CLAUDE_CODE_MODEL_LABELS,
  type ClaudeCodeOptions,
} from "../../shared/claude-code-runtime";

/** "Opus · High", or "" when Claude Code's own settings decide both. */
export function describeClaudeCodeOptions(options: ClaudeCodeOptions): string {
  return [
    options.model && CLAUDE_CODE_MODEL_LABELS[options.model],
    options.effort && CLAUDE_CODE_EFFORT_LABELS[options.effort],
  ]
    .filter(Boolean)
    .join(" · ");
}
