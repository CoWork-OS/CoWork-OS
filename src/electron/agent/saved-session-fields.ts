/**
 * Where a task's log keeps an agent's own id for its conversation. Kept apart from the runners, so
 * the database worker can look these up without loading them.
 */
export const CLAUDE_CODE_SESSION_FIELD = "claudeCodeSession";
export const CONNECTED_AGENT_SESSION_FIELD = "connectedAgentSession";
export const ACPX_SESSION_FIELD = "acpxAgentSession";
