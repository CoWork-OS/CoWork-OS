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
        "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEARAgOnDqENEhWxOErS0/uGoRpSfpe4QTXYGF29W9oMZk=\n-----END PUBLIC KEY-----\n",
      "ml-dsa-87":
        "-----BEGIN PUBLIC KEY-----\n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\nSh7bqRfeYJON9Vf4CRbPScd3Zj2+Mg==\n-----END PUBLIC KEY-----\n",
    },
  },
];
