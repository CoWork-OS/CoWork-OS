/**
 * Public keys used to verify release artifacts before installing them.
 *
 * Every release artifact is signed twice, with Ed25519 and with ML-DSA-87
 * (a post-quantum signature), and this app requires BOTH signatures to verify
 * against one key set below. Forging an update then means breaking both
 * algorithms, not just one. Keys are SPKI PEM strings.
 *
 * EMPTY = signature enforcement is OFF. The verification code path is complete
 * and inert; nothing checks signatures until a key set is put here.
 *
 * To turn it on, once, run locally (never in CI):
 *
 *   node scripts/release/generate-release-signing-keys.mjs <key-set-id>
 *
 * It prints a key-set entry (paste it into the array below, commit it) and a
 * private JSON blob (store it as the `RELEASE_SIGNING_PRIVATE_KEY` GitHub
 * Actions secret, never commit it). The release workflow then signs each
 * artifact and uploads a matching `.sig` file, and this app refuses to install
 * an artifact whose signatures are missing or invalid. See
 * docs/release-signing.md.
 *
 * Rotation: more than one key set may be listed. A `.sig` file names the key
 * set that signed it, and verification uses only that set. To rotate, add the
 * new set NEXT TO the old one and ship a release (still signed with the old
 * key) so existing installs learn the new keys; only then switch the CI secret
 * to the new set. Remove the old set in a later release, once installs that
 * only know it are no longer expected to update. Removing the only set an
 * install knows leaves that install unable to verify any newer release.
 *
 * Every listed set must be complete and parsable. A broken entry fails all
 * verification closed rather than silently weakening it.
 */
export type ReleaseSigningAlgorithm = "ed25519" | "ml-dsa-87";

export interface ReleaseSigningKeySet {
  /** Short identifier written into each `.sig` file, e.g. "2026-12". */
  id: string;
  /** SPKI PEM public key per algorithm. Both are required. */
  keys: Record<ReleaseSigningAlgorithm, string>;
}

export const RELEASE_SIGNING_KEY_SETS: readonly ReleaseSigningKeySet[] = [];
