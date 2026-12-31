import { posix } from "node:path";
import type { StudioClaim } from "../../../shared/studio";

const PATH_PREFIX = "path:";

/**
 * The form in which two targets are compared. The same file can be written as `./src/a.py`,
 * `src//a.py` or, on a disk that ignores case, `SRC/a.py`; one of these must not slip past a
 * reservation of another.
 */
export function claimKey(target: string): string {
  const trimmed = target.trim();
  if (!trimmed.startsWith(PATH_PREFIX)) return trimmed;
  const raw = trimmed.slice(PATH_PREFIX.length).trim().replace(/\\/g, "/");
  const path = posix.normalize(raw || ".").replace(/^\/+|\/+$/g, "");
  return PATH_PREFIX + (path === "." ? "" : path.normalize("NFC").toLowerCase());
}

/** Whether two targets reserve the same thing. A folder covers everything below it. */
export function claimsOverlap(first: string, second: string): boolean {
  const a = claimKey(first);
  const b = claimKey(second);
  if (a === b) return true;
  if (!a.startsWith(PATH_PREFIX) || !b.startsWith(PATH_PREFIX)) return false;
  // `path:` alone is the film's whole folder.
  if (a === PATH_PREFIX || b === PATH_PREFIX) return true;
  return a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

/** Check before the copy and again at commit time, since a reservation can start in between. */
export function assertAvailable(
  claims: StudioClaim[],
  projectId: string,
  seatId: string,
  targets: string[],
) {
  if (
    claims.some(
      (claim) =>
        claim.filmId === projectId &&
        claim.seatId !== seatId &&
        targets.some((target) => claimsOverlap(target, claim.target)),
    )
  )
    throw new Error("Another agent reserved this work. Coordinate with them before continuing.");
}
