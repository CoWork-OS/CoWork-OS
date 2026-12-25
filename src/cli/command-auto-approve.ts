import { BuiltinToolsSettingsManager } from "../electron/agent/tools/builtin-settings";

export const COMMAND_AUTO_APPROVE_USAGE =
  "Usage: cowork tools auto-approve run_command|analyze_image on|off";

/** `cowork tools auto-approve`: the saved settings that let these tools run without asking. */
export function setCommandAutoApprove(
  tool: string | undefined,
  state: string | undefined,
): { tool: string; enabled: boolean } {
  // The daemon makes a permission rule from this setting for these tools only.
  if ((tool !== "run_command" && tool !== "analyze_image") || (state !== "on" && state !== "off")) {
    throw new Error(COMMAND_AUTO_APPROVE_USAGE);
  }
  const enabled = state === "on";
  if (tool === "analyze_image") BuiltinToolsSettingsManager.setImageAnalysisAutoApprove(enabled);
  else BuiltinToolsSettingsManager.setCommandAutoApprove(enabled);
  return { tool, enabled };
}

export function describeCommandAutoApprove(tool: string, enabled: boolean): string {
  if (tool === "analyze_image") {
    return enabled
      ? "analyze_image now runs without asking, in every run and in the desktop app. Each image it opens is sent to your model provider. Turn this off with: cowork tools auto-approve analyze_image off"
      : "analyze_image asks before it sends an image again. Runs where nobody can answer do not get it.";
  }
  return enabled
    ? "Shell commands now run without asking, including rm. Discarding Git changes, force pushes, publishing and destroying infrastructure still need your consent, and guardrails still apply. Turn this off with: cowork tools auto-approve run_command off"
    : "Shell commands follow the access profile again.";
}
