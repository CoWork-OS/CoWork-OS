import { BuiltinToolsSettingsManager } from "../electron/agent/tools/builtin-settings";

export const COMMAND_AUTO_APPROVE_USAGE = "Usage: cowork tools auto-approve run_command on|off";

/** `cowork tools auto-approve`: the saved setting that lets shell commands run without asking. */
export function setCommandAutoApprove(
  tool: string | undefined,
  state: string | undefined,
): { tool: string; enabled: boolean } {
  // The permission engine reads this setting for run_command only.
  if (tool !== "run_command" || (state !== "on" && state !== "off")) {
    throw new Error(COMMAND_AUTO_APPROVE_USAGE);
  }
  const enabled = state === "on";
  BuiltinToolsSettingsManager.setToolAutoApprove(tool, enabled);
  return { tool, enabled };
}

export function describeCommandAutoApprove(enabled: boolean): string {
  return enabled
    ? "Shell commands now run without asking, including rm. Discarding Git changes, force pushes, publishing and destroying infrastructure still need your consent, and guardrails still apply. Turn this off with: cowork tools auto-approve run_command off"
    : "Shell commands follow the access profile again.";
}
