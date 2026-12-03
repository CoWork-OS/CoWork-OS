/**
 * Public keys used to verify release artifacts before installing them.
 *
 * Every release artifact is signed twice, with Ed25519 and with ML-DSA-87
 * (a post-quantum signature), and this app requires BOTH signatures to verify
 * against one key set below. Forging an update then means breaking both
 * algorithms, not just one. Keys are SPKI PEM strings.
 *
 * A key set is embedded below, so enforcement is ON: an update whose signatures
 * are missing or invalid is refused. An EMPTY array would switch enforcement
 * OFF, and nothing would check signatures.
 *
 * To make a new key set, run locally (never in CI):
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

export const RELEASE_SIGNING_KEY_SETS: readonly ReleaseSigningKeySet[] = [
  {
    id: "2026-12",
    keys: {
      ed25519:
        "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAfTN+HIzFRXqqQ0usue1/MfQ08ETgu3UOlcl2oBp7dZ8=\n-----END PUBLIC KEY-----\n",
      "ml-dsa-87":
        "-----BEGIN PUBLIC KEY-----\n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\nfnCcZZNe9bPKxJJ8x37thqDs7i8lXQ==\n-----END PUBLIC KEY-----\n",
    },
  },
];
