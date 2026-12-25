import type { PermissionRule } from "../../../shared/types";
import {
  RUN_COMMAND_AUTO_APPROVE_KEY,
  VISUAL_ANALYSIS_AUTO_APPROVE_KEY,
} from "../../../shared/command-auto-approve";
import { visualConsentScopes } from "../runtime/visual-standing-consent";

/** The allow rules that the saved `toolAutoApprove` settings stand for. */
export function buildAutoApproveRules(isOn: (key: string) => boolean): PermissionRule[] {
  const rules: PermissionRule[] = [];
  if (isOn(RUN_COMMAND_AUTO_APPROVE_KEY)) {
    rules.push({
      source: "legacy_builtin_settings",
      effect: "allow",
      scope: { kind: "tool", toolName: "run_command" },
    });
  }
  if (isOn(VISUAL_ANALYSIS_AUTO_APPROVE_KEY)) {
    for (const scope of visualConsentScopes()) {
      rules.push({ source: "legacy_builtin_settings", effect: "allow", scope });
    }
  }
  return rules;
}
