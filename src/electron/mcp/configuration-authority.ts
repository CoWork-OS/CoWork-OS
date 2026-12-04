import { createHash, createHmac, randomBytes } from "node:crypto";
import type { MCPServerConfig } from "./types";
import { isProvenOAuthRefresh } from "../security/oauth-refresh-proof";
/** All noncredential configuration remains exact; only trusted OAuth receipt chains vary auth. */
export function mcpConfigurationCurrent(
  admitted: MCPServerConfig | undefined,
  current: MCPServerConfig | undefined,
): boolean {
  if (JSON.stringify(admitted ?? null) === JSON.stringify(current ?? null)) return true;
  if (!admitted || !current) return false;
  const { auth: before, ...fixedBefore } = admitted;
  const { auth: after, ...fixedAfter } = current;
  return (
    JSON.stringify(fixedBefore) === JSON.stringify(fixedAfter) &&
    isProvenOAuthRefresh(before, after)
  );
}

/** Bind a local tool review to the actual connector launch or destination. */
export function mcpReadReviewRoute(server: MCPServerConfig): string {
  const entries = (object?: Record<string, string>) => Object.entries(object ?? {}).sort();
  return createHash("sha256")
    .update(
      JSON.stringify([
        server.id,
        server.transport,
        server.command,
        server.args ?? [],
        server.cwd,
        entries(server.env),
        server.url,
        entries(server.headers),
      ]),
    )
    .digest("hex");
}

const readReviewVersionKey = randomBytes(32);

/** An opaque editor version changes when either the reviewed route or list changes. */
export function mcpReadReviewVersion(server: MCPServerConfig): string {
  return createHmac("sha256", readReviewVersionKey)
    .update(JSON.stringify([mcpReadReviewRoute(server), server.reviewedReadOnlyTools ?? []]))
    .digest("hex");
}
