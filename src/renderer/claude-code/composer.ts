import {
  CLAUDE_CODE_ACCESS_MESSAGE,
  CLAUDE_CODE_NOTICE_CHANGED_MESSAGE,
  CLAUDE_CODE_SIGN_IN_COMMAND,
  CLAUDE_CODE_ACCESS_DESCRIPTIONS,
  claudeCodeAccessFor,
  type ClaudeCodeAccess,
  type ClaudeCodeState,
} from "../../shared/claude-code-runtime";
import { hasAccessProfileScope, type AccessProfileDefinition } from "../../shared/access-profiles";
import { agentCannotPlanMessage } from "../../shared/connected-agents";
import { isPlanMode, type InteractionModeSelection } from "../../shared/interaction-mode";

/** Why Claude Code can't be picked now. Null when it can, undefined when it isn't offered. */
export function describeClaudeCodeOffer(state: ClaudeCodeState | null): string | null | undefined {
  if (state?.noticeChanged) return CLAUDE_CODE_NOTICE_CHANGED_MESSAGE;
  if (!state?.enabled) return undefined;
  const status = state.status;
  if (!status) return "Checking your installed Claude Code…";
  if (!status.installed) return "Claude Code isn't installed on this computer.";
  if (!status.supported) return "Your Claude Code is too old. Update it, then check again.";
  if (!status.signedIn)
    return `Sign in with ${CLAUDE_CODE_SIGN_IN_COMMAND} in your terminal first.`;
  return null;
}

/** What a profile means for Claude Code, or null when Claude Code can't keep to its limits. */
function claudeCodeAccessOf(profile: AccessProfileDefinition): ClaudeCodeAccess | null {
  const limited =
    hasAccessProfileScope(profile) ||
    profile.network === "disabled" ||
    profile.shellAccess === false;
  return limited ? null : claudeCodeAccessFor(profile);
}

/** The access menu's text for a profile while Claude Code is selected. */
export function describeClaudeCodeAccess(profile: AccessProfileDefinition): string {
  const access = claudeCodeAccessOf(profile);
  return access ? CLAUDE_CODE_ACCESS_DESCRIPTIONS[access] : CLAUDE_CODE_ACCESS_MESSAGE;
}

/**
 * Why the session being written can't start in Claude Code. The main process refuses all of these
 * again; saying it here keeps the draft and explains the fix. Nothing is changed for the person.
 */
export function describeClaudeCodeDraftProblem(
  draft: { access: AccessProfileDefinition } & AgentDraft,
): string | null {
  if (!claudeCodeAccessOf(draft.access)) return CLAUDE_CODE_ACCESS_MESSAGE;
  return describeUnsupportedDraft("Claude Code", draft, true);
}

interface AgentDraft {
  mode?: InteractionModeSelection;
  collaborative?: boolean;
  autonomous?: boolean;
  temporary?: boolean;
  /** The message mentions CoWork agents or integrations. */
  mentions?: boolean;
  /** The message starts with a CoWork command that runs a task of its own. */
  command?: boolean;
}

/** What Claude Code and other agents the person installed can't run, whatever the access. */
export function describeUnsupportedDraft(
  name: string,
  draft: AgentDraft,
  canPlan: boolean,
): string | null {
  if (!canPlan && isPlanMode(draft.mode)) return agentCannotPlanMessage(name);
  const cannot =
    draft.mode?.mode === "chat"
      ? "a chat-only session"
      : draft.collaborative
        ? "a team session"
        : draft.autonomous
          ? "an autonomous session"
          : draft.temporary
            ? "a temporary session, because it keeps its own transcript"
            : null;
  if (cannot) return `${name} can't run ${cannot}. Change that, or pick another model.`;
  if (draft.command)
    return `${name} can't run CoWork OS commands. Pick another model for this one.`;
  if (draft.mentions) {
    return `${name} can't use CoWork OS's agents or integrations. Remove the @mention, or pick another model.`;
  }
  return null;
}
