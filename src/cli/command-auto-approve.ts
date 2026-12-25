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
  if (tool === "analyze_image") BuiltinToolsSettingsManager.setVisualAnalysisAutoApprove(enabled);
  else BuiltinToolsSettingsManager.setCommandAutoApprove(enabled);
  return { tool, enabled };
}

export function describeCommandAutoApprove(
  tool: string,
  enabled: boolean,
  dataFolder: string,
): string {
  // The desktop app can use another data folder, so name the one that changed.
  const saved = ` This applies to runs that use the data folder ${dataFolder}`;
  if (tool === "analyze_image") {
    return enabled
      ? `analyze_image and read_pdf_visual now look at pictures and PDF pages without asking. Each one is sent to your model provider.${saved}. Turn this off with: cowork tools auto-approve analyze_image off`
      : `analyze_image and read_pdf_visual ask before they send a picture or PDF page again. Runs where nobody can answer do not get them.${saved}.`;
  }
  return enabled
    ? `Shell commands now run without asking, including rm. Discarding Git changes, force pushes, publishing and destroying infrastructure still need your consent, and guardrails still apply.${saved}. Turn this off with: cowork tools auto-approve run_command off`
    : `Shell commands follow the access profile again.${saved}.`;
}
