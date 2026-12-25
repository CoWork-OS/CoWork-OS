import type { PermissionRule } from "../../../shared/types";
import {
  ANALYZE_IMAGE_AUTO_APPROVE_KEY,
  RUN_COMMAND_AUTO_APPROVE_KEY,
} from "../../../shared/command-auto-approve";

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
  if (isOn(ANALYZE_IMAGE_AUTO_APPROVE_KEY)) {
    rules.push({
      source: "legacy_builtin_settings",
      effect: "allow",
      // The effect class is what lets a rule cover an export; one without it never does.
      scope: { kind: "tool", toolName: "analyze_image", effectClass: "data_export" },
    });
  }
  return rules;
}
