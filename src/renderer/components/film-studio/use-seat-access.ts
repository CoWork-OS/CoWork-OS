/** The access an agent of the crew gets on this computer. */
import {
  BUILTIN_ACCESS_PROFILE_IDS,
  BUILTIN_ACCESS_PROFILES,
  resolveAccessProfileDefinition,
  type AccessProfileDefinition,
} from "../../../shared/access-profiles";
import type { StudioRuntime } from "../../../shared/studio";
import {
  describeClaudeCodeAccess,
  describeClaudeCodeDraftProblem,
} from "../../claude-code/composer";
import { useBuildAccessProfile } from "../calm/BuildAccessPicker";
import { getAccessProfilePresentation } from "../MainContent/access-profile-presentation";

/**
 * Access of a session on this computer. An added agent takes only Full access, a server has its
 * own setting. The person's usual choice is shown, never changed.
 */
export function useSeatAccess(runtime: StudioRuntime | null, chosen: string | null) {
  const { profileId, customProfiles, approvalPromptsEnabled } = useBuildAccessProfile();
  const profiles: AccessProfileDefinition[] = [...BUILTIN_ACCESS_PROFILES, ...customProfiles];
  const none = { profileId: undefined, profiles, isFull: false, problem: null, description: "" };
  if (runtime?.kind === "server") return none;
  if (runtime?.kind === "agent") {
    return { ...none, profileId: BUILTIN_ACCESS_PROFILE_IDS.fullAccess, isFull: true };
  }
  // With what the profile inherits, which decides what a program may be asked to keep to.
  const profile = resolveAccessProfileDefinition(chosen ?? profileId, customProfiles);
  const forClaude = runtime?.kind === "claude_code";
  return {
    profiles,
    profileId: profile.id,
    isFull: profile.sandbox === "danger-full-access",
    problem: forClaude ? describeClaudeCodeDraftProblem({ access: profile }) : null,
    description: forClaude
      ? describeClaudeCodeAccess(profile)
      : getAccessProfilePresentation(profile, approvalPromptsEnabled).description,
  };
}
