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
 * Key for `analyze_image`, which sends the image to the model provider. Only
 * `cowork tools auto-approve analyze_image on` saves it; the desktop app has no switch for it.
 */
export const ANALYZE_IMAGE_AUTO_APPROVE_KEY = "analyze_image";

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
