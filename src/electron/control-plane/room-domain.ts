import { Resolver } from "node:dns/promises";
import type { Member } from "../../shared/team-room";

// Local display evidence only. A matching DNS entry never changes permissions.
export async function checkRoomDomain(
  member: Member,
  lookup?: (name: string) => Promise<string[][]>,
) {
  const domain = member.org.toLowerCase();
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain))
    throw new Error("Use a domain as the organization label.");
  const resolve =
    lookup ?? ((name: string) => new Resolver({ timeout: 2000, tries: 2 }).resolveTxt(name));
  const rows = await resolve("_cowork." + domain + ".").catch(() => []);
  return {
    slot: member.slot,
    matched: rows.some((row) => row.join("") === "cowork-room-key=" + member.key),
    time: Date.now(),
  };
}
