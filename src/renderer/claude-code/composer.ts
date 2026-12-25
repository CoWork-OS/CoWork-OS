import {
  CLAUDE_CODE_FULL_ACCESS_MESSAGE,
  CLAUDE_CODE_SIGN_IN_COMMAND,
  type ClaudeCodeState,
} from "../../shared/claude-code-runtime";
import type { InteractionModeSelection } from "../../shared/interaction-mode";

/** Why Claude Code can't be picked now. Null when it can, undefined when it isn't offered. */
export function describeClaudeCodeOffer(state: ClaudeCodeState | null): string | null | undefined {
  if (!state?.enabled) return undefined;
  const status = state.status;
  if (!status) return "Checking your installed Claude Code…";
  if (!status.installed) return "Claude Code isn't installed on this computer.";
  if (!status.supported) return "Your Claude Code is too old. Update it, then check again.";
  if (!status.signedIn)
    return `Sign in with ${CLAUDE_CODE_SIGN_IN_COMMAND} in your terminal first.`;
  return null;
}

/**
 * Why the session being written can't start in Claude Code. The main process refuses all of these
 * again; saying it here keeps the draft and explains the fix. Nothing is changed for the person.
 */
export function describeClaudeCodeDraftProblem(draft: {
  /** Whether the chosen access profile is Full access. */
  fullAccess: boolean;
  mode?: InteractionModeSelection;
  collaborative?: boolean;
  autonomous?: boolean;
  temporary?: boolean;
  /** The message mentions CoWork agents or integrations. */
  mentions?: boolean;
  /** The message starts with a CoWork command that runs a task of its own. */
  command?: boolean;
}): string | null {
  if (!draft.fullAccess) return CLAUDE_CODE_FULL_ACCESS_MESSAGE;
  const cannot =
    draft.mode?.mode === "chat"
      ? "a chat-only session"
      : draft.mode?.mode === "smart" && draft.mode.executionOverride === "plan"
        ? "a planning session"
        : draft.collaborative
          ? "a team session"
          : draft.autonomous
            ? "an autonomous session"
            : draft.temporary
              ? "a temporary session, because it keeps its own transcript"
              : null;
  if (cannot) return `Claude Code can't run ${cannot}. Change that, or pick another model.`;
  if (draft.command)
    return "Claude Code can't run CoWork commands. Pick another model for this one.";
  if (draft.mentions) {
    return "Claude Code can't use CoWork's agents or integrations. Remove the @mention, or pick another model.";
  }
  return null;
}
