/**
 * Keys in the saved `toolAutoApprove` map for shell commands.
 *
 * The desktop switch "Auto-approve safe commands" saves only the first key, and promises to cover
 * non-destructive commands. `cowork tools auto-approve run_command on` saves both, so `rm` runs
 * without asking only for someone who was told it would.
 */
export const RUN_COMMAND_AUTO_APPROVE_KEY = "run_command";
export const RUN_COMMAND_RM_AUTO_APPROVE_KEY = "run_command:rm";

/**
 * Key for looking at pictures and PDF pages, which sends them to the model provider. It covers
 * `analyze_image` and `read_pdf_visual`. The desktop switch "Look at pictures and PDF pages
 * without asking" and `cowork tools auto-approve analyze_image on` both save it.
 */
export const VISUAL_ANALYSIS_AUTO_APPROVE_KEY = "analyze_image";

/** The map after the desktop switch changes. It never grants `rm`, and off withdraws it too. */
export function withSafeCommandAutoApprove(
  current: Record<string, boolean> | undefined,
  enabled: boolean,
): Record<string, boolean> {
  const next = { ...current };
  delete next[RUN_COMMAND_RM_AUTO_APPROVE_KEY];
  if (enabled) next[RUN_COMMAND_AUTO_APPROVE_KEY] = true;
  else delete next[RUN_COMMAND_AUTO_APPROVE_KEY];
  return next;
}

/** The map after the switch for pictures and PDF pages changes. */
export function withVisualAnalysisAutoApprove(
  current: Record<string, boolean> | undefined,
  enabled: boolean,
): Record<string, boolean> {
  const next = { ...current };
  if (enabled) next[VISUAL_ANALYSIS_AUTO_APPROVE_KEY] = true;
  else delete next[VISUAL_ANALYSIS_AUTO_APPROVE_KEY];
  return next;
}
