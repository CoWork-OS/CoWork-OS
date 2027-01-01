/** Profiles that are the person's own signed-in Chrome, not a browser of CoWork OS. */
const PERSONAL_BROWSER_PROFILES = new Set(["user", "chrome-relay"]);

/**
 * Whether a browser call wants the person's own, signed-in browser. The browser tools accept the
 * model's own word that the person agreed to it, so permission checks must know about it.
 */
export function wantsPersonalBrowser(toolName: string, input: unknown): boolean {
  if (toolName === "browser_attach") return true;
  if (!input || typeof input !== "object") return false;
  const { debugger_url: debuggerUrl, profile, personalBrowser } = input as Record<string, unknown>;
  return (
    personalBrowser === true ||
    Boolean(debuggerUrl) ||
    (typeof profile === "string" && PERSONAL_BROWSER_PROFILES.has(profile.trim().toLowerCase()))
  );
}
