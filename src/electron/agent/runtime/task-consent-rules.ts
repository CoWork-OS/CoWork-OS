import type { ApprovalType, PermissionRule } from "../../../shared/types";
import { isComputerUseToolName } from "../../../shared/computer-use-contract";
import { isGpuToolName } from "../../../shared/gpu-machines";
import { normalizePermissionScope } from "../../security/permission-utils";
import { canonicalizeToolName } from "../tool-semantics";

/** Tools that act on one consent together, so a rule for one of them concerns the others. */
function toolFamily(toolName: string): string {
  const name = canonicalizeToolName(toolName);
  if (isGpuToolName(name)) return "gpu";
  if (name === "native_app" || name === "computer_use" || isComputerUseToolName(name))
    return "computer_use";
  return name;
}

/**
 * Security: the permission rules that a consent for the rest of a task depends on. A change to
 * any of them ends the consent.
 *
 * Only one kind of rule is left out: an allow that names a single other tool, such as "Always
 * allow" on a picture. It can neither restrict nor answer for the consented tool. Every deny and
 * ask counts, whatever it names, because it shows the person tightening what the task may do. So
 * does every allow that names no tool (a path, domain, command prefix, tool prefix or server) or
 * names the approval type.
 */
export function rulesForTaskConsent(
  rules: readonly PermissionRule[],
  toolName: string,
  approvalType: ApprovalType | undefined,
  approvalTypeToolName: string,
): PermissionRule[] {
  const consented = new Set(
    [toolName, approvalTypeToolName, approvalType ?? ""].filter(Boolean).map(toolFamily),
  );
  return rules.filter((rule) => {
    if (rule.effect !== "allow") return true;
    const scope = normalizePermissionScope(rule.scope);
    const named = "toolName" in scope ? scope.toolName : undefined;
    return !named || consented.has(toolFamily(named));
  });
}
