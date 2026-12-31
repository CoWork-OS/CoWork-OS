/** What the task's access profile lets Claude Code do, checked on every turn and every request. */
import {
  CLAUDE_CODE_ACCESS_MESSAGE,
  CLAUDE_CODE_REVIEW_ACCESS_MESSAGE,
  claudeCodeAccessFor,
  type ClaudeCodeAccess,
} from "../../../shared/claude-code-runtime";
import { isClaudeCodeReview } from "../../../shared/second-opinion";
import type { Task, WorkspacePermissions } from "../../../shared/types";
import type { AdminPolicies } from "../../admin/policies";
import { ClaudeCodeError } from "./errors";

/** Refuses an administrator's limits that nothing holds the program to. */
const adminLimits = (runtimePolicy: AdminPolicies["runtime"]): boolean =>
  runtimePolicy.requireSandboxForShell ||
  runtimePolicy.network.defaultAction !== "allow" ||
  runtimePolicy.network.allowedDomains.length > 0 ||
  runtimePolicy.network.blockedDomains.length > 0;

/** The check for this task: a second opinion only reads, every other task may do more. */
export function resolveClaudeCodeTaskAccess(
  task: Task,
  permissions: WorkspacePermissions,
  runtimePolicy: AdminPolicies["runtime"],
): ClaudeCodeAccess {
  if (!isClaudeCodeReview(task)) return resolveClaudeCodeAccess(permissions, runtimePolicy);
  // It starts without the tools that write, run commands or go online, so it doesn't need
  // them allowed. Folder and site rules are refused as elsewhere.
  if (
    permissions.read !== true ||
    permissions.accessProfileScoped ||
    permissions.accessFilesystemScoped ||
    permissions.accessProfileUnavailable ||
    (permissions.accessFilesystemRules?.length || 0) > 0 ||
    (permissions.accessDomainRules?.length || 0) > 0 ||
    adminLimits(runtimePolicy)
  ) {
    throw new ClaudeCodeError("mode", CLAUDE_CODE_REVIEW_ACCESS_MESSAGE);
  }
  return "ask";
}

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
    adminLimits(runtimePolicy)
  ) {
    throw new ClaudeCodeError("mode", CLAUDE_CODE_ACCESS_MESSAGE);
  }
  return access;
}
