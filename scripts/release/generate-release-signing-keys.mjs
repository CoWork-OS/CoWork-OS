/**
 * Generate a release signing key set (Ed25519 + ML-DSA-87). Run locally, once
 * per key set, never in CI:
 *
 *   node scripts/release/generate-release-signing-keys.mjs <key-set-id>
 *
 * Prints to stdout:
 *   1. a key-set entry to paste into RELEASE_SIGNING_KEY_SETS in
 *      src/electron/updater/release-signing-key.ts (public keys; commit it);
 *   2. one line of JSON to store as the RELEASE_SIGNING_PRIVATE_KEY GitHub
 *      Actions secret (private keys; never commit it).
 *
 * Nothing is written to disk. Clear your terminal scrollback afterwards.
 */
import { generateKeyPairSync } from "node:crypto";
import {
  KEY_SET_ID_PATTERN,
  RELEASE_SIGNING_ALGORITHMS,
  assertMlDsaSupport,
  loadSigningKeys,
  publicKeyFingerprint,
} from "./sign-release-artifacts.mjs";

const keySetId = process.argv[2];
if (!keySetId || !KEY_SET_ID_PATTERN.test(keySetId)) {
  console.error(
    "Usage: node scripts/release/generate-release-signing-keys.mjs <key-set-id>\n" +
      "The id is 1-64 characters of [A-Za-z0-9._-], e.g. 2026-12.",
  );
  process.exit(1);
}

try {
  assertMlDsaSupport();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

const publicKeys = {};
const secret = { keySet: keySetId };
for (const algorithm of RELEASE_SIGNING_ALGORITHMS) {
  const { publicKey, privateKey } = generateKeyPairSync(algorithm, {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  publicKeys[algorithm] = publicKey;
  secret[algorithm] = privateKey;
}

// Round-trip through the signing script's own loader so a secret this prints
// is one the release job will accept.
const loaded = loadSigningKeys(JSON.stringify(secret));
const fingerprints = loaded.keys
  .map(({ algorithm, publicKey }) => `${algorithm} ${publicKeyFingerprint(publicKey)}`)
  .join(", ");

const snippet = [
  "  {",
  `    id: ${JSON.stringify(keySetId)},`,
  "    keys: {",
  `      ed25519: ${JSON.stringify(publicKeys["ed25519"])},`,
  `      "ml-dsa-87": ${JSON.stringify(publicKeys["ml-dsa-87"])},`,
  "    },",
  "  },",
].join("\n");

console.log(
  `# 1. Public key set ${keySetId} (${fingerprints}).\n` +
    "#    Add this entry to RELEASE_SIGNING_KEY_SETS in\n" +
    "#    src/electron/updater/release-signing-key.ts and commit it:\n",
);
console.log(snippet);
console.log(
  "\n# 2. PRIVATE. Store the next line as the RELEASE_SIGNING_PRIVATE_KEY GitHub Actions\n" +
    "#    secret and keep an encrypted offline backup. Never commit it.\n",
);
console.log(JSON.stringify(secret));
