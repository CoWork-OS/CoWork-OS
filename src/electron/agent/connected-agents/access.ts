/** What a session's access lets an added agent do, checked on every turn and every request. */
import {
  canAskFirst,
  connectedAgentAccessMessage,
  type ConnectedAgentAccess,
  type ConnectedAgentKind,
} from "../../../shared/connected-agents";
import type { WorkspacePermissions } from "../../../shared/types";
import type { AdminPolicies } from "../../admin/policies";
import { assertAcpxExecutionAuthority } from "../AcpxRuntimeRunner";
import { resolveClaudeCodeAccess } from "../claude-code/access";
import { ConnectedAgentError } from "./errors";

/** Folder and site rules, or an administrator's limits, are refused in both. */
function asksFirst(
  permissions: WorkspacePermissions,
  runtimePolicy: AdminPolicies["runtime"],
): boolean {
  try {
    return resolveClaudeCodeAccess(permissions, runtimePolicy) === "ask";
  } catch {
    return false;
  }
}

/**
 * "full" is Full access without limits, for every agent. "ask" is Ask for approval, only for the
 * programs that CoWork can start so that they ask before every change (ask-first.ts). It is a
 * promise of the program: nothing holds it to that from outside.
 */
export function resolveConnectedAgentAccess(
  agent: { name: string; program: ConnectedAgentKind },
  permissions: WorkspacePermissions,
  runtimePolicy: AdminPolicies["runtime"],
): ConnectedAgentAccess {
  if (canAskFirst(agent.program) && asksFirst(permissions, runtimePolicy)) return "ask";
  try {
    assertAcpxExecutionAuthority(permissions, runtimePolicy);
    return "full";
  } catch {
    throw new ConnectedAgentError("mode", connectedAgentAccessMessage(agent.name, agent.program));
  }
}
