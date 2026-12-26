/** What the task's access profile lets Claude Code do, checked on every turn and every request. */
import {
  CLAUDE_CODE_ACCESS_MESSAGE,
  claudeCodeAccessFor,
  type ClaudeCodeAccess,
} from "../../../shared/claude-code-runtime";
import type { WorkspacePermissions } from "../../../shared/types";
import type { AdminPolicies } from "../../admin/policies";
import { ClaudeCodeError } from "./errors";

/**
 * The program runs outside CoWork's sandbox, so a profile with folder or site rules, or an
 * administrator who requires the sandbox or limits the network, is refused in every mode:
 * a command can't be held to those limits, whoever approves it.
 */
export function resolveClaudeCodeAccess(
  permissions: WorkspacePermissions,
  runtimePolicy: AdminPolicies["runtime"],
): ClaudeCodeAccess {
  const access = claudeCodeAccessFor({
    sandbox: permissions.accessSandboxMode,
    approval: permissions.accessApprovalPolicy,
    reviewer: permissions.accessReviewer,
  });
  if (
    !access ||
    permissions.accessProfileScoped ||
    permissions.accessFilesystemScoped ||
    permissions.accessProfileUnavailable ||
    permissions.shell !== true ||
    permissions.read !== true ||
    permissions.write !== true ||
    permissions.network !== true ||
    !permissions.accessNetworkMode ||
    permissions.accessNetworkMode === "disabled" ||
    (access === "full" && permissions.accessNetworkMode !== "enabled") ||
    (permissions.accessFilesystemRules?.length || 0) > 0 ||
    (permissions.accessDomainRules?.length || 0) > 0 ||
    runtimePolicy.requireSandboxForShell ||
    runtimePolicy.network.defaultAction !== "allow" ||
    runtimePolicy.network.allowedDomains.length > 0 ||
    runtimePolicy.network.blockedDomains.length > 0
  ) {
    throw new ClaudeCodeError("mode", CLAUDE_CODE_ACCESS_MESSAGE);
  }
  return access;
}
