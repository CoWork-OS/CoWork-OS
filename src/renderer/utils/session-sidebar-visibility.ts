import type { SessionShareSnapshot } from "../../shared/types";

/**
 * A work context always has one local owner. Treat it as shared only when the
 * user has invited someone, another member joined, or the current actor is a
 * non-owner participant.
 */
export function hasSharedSessionActivity(
  snapshot: Pick<SessionShareSnapshot, "members" | "invites" | "actor">,
): boolean {
  const activeMembers = snapshot.members.filter((member) => member.status === "active");
  const pendingInvites = snapshot.invites.some((invite) => invite.expiresAt > Date.now());
  return activeMembers.length > 1 || pendingInvites || snapshot.actor.role !== "owner";
}

export { hasLocalPreviewDevScript } from "../../shared/local-preview";
