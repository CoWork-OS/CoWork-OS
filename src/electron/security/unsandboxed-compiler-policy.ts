import { loadPolicies, type AdminPolicies } from "../admin/policies";
import type { WorkspacePermissions } from "../../shared/types";
import { hasEffectiveFilesystemScope } from "./access-profile-paths";
import { canEnableSubprocessNetwork } from "./subprocess-network-policy";

/**
 * Whether a compiler may run directly when the computer has no OS sandbox. True only in
 * Full access, where run_command already starts the same programs unsandboxed without
 * asking, so a refusal would protect nothing. Any limit that needs a sandbox to hold
 * (paths, domains, networking off, an administrator's rule) keeps the answer false.
 */
export function mayCompileWithoutSandbox(
  workspacePath: string,
  permissions: WorkspacePermissions | undefined,
  policies: AdminPolicies = loadPolicies(),
): boolean {
  return (
    permissions?.shell === true &&
    permissions.accessSandboxMode === "danger-full-access" &&
    permissions.accessApprovalPolicy === "never" &&
    permissions.sandboxType !== "space" &&
    !hasEffectiveFilesystemScope(workspacePath, permissions) &&
    canEnableSubprocessNetwork(permissions, policies) &&
    !policies.runtime.requireSandboxForShell &&
    policies.runtime.allowUnsandboxedShell === true
  );
}
