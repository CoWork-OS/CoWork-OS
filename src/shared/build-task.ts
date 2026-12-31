/** Stable opening used to identify legacy Build prompts in persisted task rows. */
export const BUILD_PROMPT_MARKER = "Build this as a self-contained interactive web app (HTML";

/**
 * Appended to every prompt started from the Build view. It steers the agent
 * toward a self-contained web app it verifies with the sandboxed page preview
 * (the app shows the user a live preview on its own). It is also how a task is
 * recognised for older tasks without persisted taskOrigin metadata.
 */
export const BUILD_INSTRUCTIONS =
  "Build this as a self-contained interactive web app (HTML, CSS and JavaScript, no external libraries or network requests) and keep it clean and usable by non-developers. " +
  "When a version is ready, check it with the preview_web_page tool instead of a browser: confirm there are no console errors and click through the main interactions. Fix what you find, then summarise what you built.";

/** When either builder is a separate program, give both the same brief without
 * assuming that the program has access to CoWork's preview tool. */
export const PROGRAM_COMPARISON_INSTRUCTIONS =
  "Build this as a self-contained interactive web app (HTML, CSS and JavaScript, no external libraries or network requests) and keep it clean and usable by non-developers. " +
  "Work only in this checkout. Summarise what you built and any interactions that still need checking.";

export const GUEST_BUILD_INSTRUCTIONS =
  "Build this as a self-contained interactive web app (HTML, CSS and JavaScript, no external libraries or network requests) and keep it clean and usable by non-developers. " +
  "Create the files in the task computer. When a version is ready, serve it on guest loopback (127.0.0.1) and use the guest browser tools to inspect the page and click through the main interactions. " +
  "Fix what you find, export the selected result files before finishing, then summarise what you built. The host page-preview tool cannot access guest files or guest loopback.";

/** Remove only the exact automatic suffix when classifying a Build draft's workspace needs. */
export function buildWorkspaceRequest(text: string): string {
  const request = text.trimEnd();
  for (const instructions of [
    BUILD_INSTRUCTIONS,
    GUEST_BUILD_INSTRUCTIONS,
    PROGRAM_COMPARISON_INSTRUCTIONS,
  ]) {
    const suffix = `\n\n${instructions}`;
    if (request.endsWith(suffix)) return request.slice(0, -suffix.length);
  }
  return text;
}
