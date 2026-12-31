import type { Plan } from "../../shared/types";
import type { CompletionContract } from "./executor-helpers";

/**
 * Work the person asked to have in a session of its own is owed by that session. The step that
 * started it, and the task it belongs to, must not be failed for files, commands or checks that
 * happen over there.
 */

/** The id of the session a `start_session` call started; undefined when it started none. */
export function startedSessionId(toolName: string, result: unknown): string | undefined {
  if (toolName !== "start_session" || !result || typeof result !== "object") return undefined;
  const { started, session_id: id } = result as { started?: unknown; session_id?: unknown };
  return started === true && typeof id === "string" && id ? id : undefined;
}

/** What a step still owes once it has started the session that does its work: nothing. */
export function handedOverStepContract() {
  return {
    requiredTools: new Set<string>(),
    mode: "analysis_only" as const,
    requiresMutation: false,
    requiresArtifactEvidence: false,
    targetPaths: [] as string[],
    requiredExtensions: [] as string[],
    enforcementLevel: "standard" as const,
    contractReason: "work_handed_to_new_session",
    runsScript: false,
    verificationMode: "none" as const,
    artifactKind: "none" as const,
    verificationPathDecisions: [],
  };
}

/** The task's own contract, without what it handed over. Its other steps keep theirs. */
export function withoutHandedOverWork(
  contract: CompletionContract,
  plan: Pick<Plan, "steps"> | undefined,
): CompletionContract {
  if (!plan?.steps.some((step) => step.startedSessionId)) return contract;
  return {
    ...contract,
    requiresExecutionEvidence: false,
    requiresArtifactEvidence: false,
    requiredArtifactExtensions: [],
    requiresVerificationEvidence: false,
    artifactKind: "none",
    requiredSuccessfulTools: [],
  };
}
