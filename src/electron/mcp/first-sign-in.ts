import type { MCPServerConfig } from "./types";

/**
 * True for a server a person signs in to and nobody has yet. Connecting could only fail, and each
 * start would then notify them about a sign-in they never made. One that has connected before is
 * not included when it has no token: its sign-in was lost, and they need to hear about it.
 */
export function awaitsFirstSignIn({
  auth,
  lastConnectedAt,
}: Pick<MCPServerConfig, "auth" | "lastConnectedAt">): boolean {
  return (
    !lastConnectedAt &&
    auth?.oauth?.grant === "authorization_code" &&
    !auth.token?.trim() &&
    !auth.refreshToken?.trim()
  );
}
