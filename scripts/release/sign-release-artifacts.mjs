/**
 * Sign each release artifact with the release key set, producing a detached
 * `<artifact>.sig` JSON envelope next to it that carries BOTH an Ed25519 and an
 * ML-DSA-87 signature. The app requires both to verify.
 *
 * Run in CI after packaging, before uploading assets:
 *   RELEASE_SIGNING_PRIVATE_KEY="$SECRET" node scripts/release/sign-release-artifacts.mjs
 *
 * RELEASE_SIGNING_PRIVATE_KEY is JSON, as printed by
 * scripts/release/generate-release-signing-keys.mjs:
 *   { "keySet": "<id>", "ed25519": "<pkcs8 pem>", "ml-dsa-87": "<pkcs8 pem>" }
 *
 * No-op with a clear message when the secret is absent, so a fork or a
 * pre-key-generation build still completes — the app treats a missing signature
 * as unverifiable and refuses to auto-install only once a key set is embedded,
 * which is the same condition under which this secret should exist. When the
 * secret IS set, anything wrong with it fails the job.
 *
 * The message encoding below must stay byte-identical to
 * encodeReleaseSignedMessage in src/electron/updater/release-signature.ts;
 * src/electron/updater/__tests__/release-signature.test.ts checks that.
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign as cryptoSign,
  verify as cryptoVerify,
} from "node:crypto";
import { createReadStream, existsSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const RELEASE_SIGNATURE_FORMAT_VERSION = 1;
export const RELEASE_SIGNATURE_DOMAIN = "CoWork-OS release artifact signature";
export const RELEASE_SIGNING_ALGORITHMS = ["ed25519", "ml-dsa-87"];
export const KEY_SET_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
// GitHub rewrites some characters in uploaded asset names. The asset name is
// part of the signed message, so only names that upload unchanged are signed.
const SAFE_ASSET_NAME = /^[A-Za-z0-9._-]+$/;
const SIGNABLE = /\.(exe|dmg|zip|AppImage|deb|rpm|blockmap|yml)$/i;

/**
 * domain || 0x00 || u32be(version) || field(keySetId) || field(assetName) || field(sha512)
 * where field(x) = u32be(byteLength(x)) || x and strings are UTF-8.
 */
export function encodeReleaseSignedMessage({ version, keySetId, assetName, artifactSha512 }) {
  if (!Number.isInteger(version) || version < 0 || version > 0xffffffff) {
    throw new Error("invalid signature format version");
  }
  if (artifactSha512.length !== 64) {
    throw new Error("artifact digest must be a 64-byte SHA-512");
  }
  const field = (bytes) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length, 0);
    return Buffer.concat([length, bytes]);
  };
  const versionBytes = Buffer.alloc(4);
  versionBytes.writeUInt32BE(version, 0);
  return Buffer.concat([
    Buffer.from(RELEASE_SIGNATURE_DOMAIN, "utf8"),
    Buffer.from([0]),
    versionBytes,
    field(Buffer.from(keySetId, "utf8")),
    field(Buffer.from(assetName, "utf8")),
    field(artifactSha512),
  ]);
}

export async function sha512File(filePath) {
  const hash = createHash("sha512");
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest();
}

export function assertMlDsaSupport() {
  try {
    generateKeyPairSync("ml-dsa-87");
  } catch {
    throw new Error(
      `This Node.js (${process.version}) cannot create ML-DSA-87 keys. ` +
        "Release signing needs a Node.js 24 build with ML-DSA support.",
    );
  }
}

/** Parse and check the secret. Never echoes key material in errors. */
export function loadSigningKeys(secret) {
  let parsed;
  try {
    parsed = JSON.parse(secret);
  } catch {
    throw new Error(
      "RELEASE_SIGNING_PRIVATE_KEY is not valid JSON. Expected " +
        '{"keySet":"<id>","ed25519":"<pkcs8 pem>","ml-dsa-87":"<pkcs8 pem>"}.',
    );
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("RELEASE_SIGNING_PRIVATE_KEY must be a JSON object.");
  }
  const keySetId = parsed.keySet;
  if (typeof keySetId !== "string" || !KEY_SET_ID_PATTERN.test(keySetId)) {
    throw new Error(
      "RELEASE_SIGNING_PRIVATE_KEY.keySet is missing or not a valid id ([A-Za-z0-9._-], 1-64 chars).",
    );
  }
  const keys = [];
  for (const algorithm of RELEASE_SIGNING_ALGORITHMS) {
    const pem = parsed[algorithm];
    if (typeof pem !== "string" || pem.trim().length === 0) {
      throw new Error(`RELEASE_SIGNING_PRIVATE_KEY is missing the "${algorithm}" private key.`);
    }
    let privateKey;
    try {
      privateKey = createPrivateKey(pem);
    } catch {
      throw new Error(`RELEASE_SIGNING_PRIVATE_KEY "${algorithm}" is not a parsable private key.`);
    }
    if (privateKey.asymmetricKeyType !== algorithm) {
      throw new Error(
        `RELEASE_SIGNING_PRIVATE_KEY "${algorithm}" holds a ${privateKey.asymmetricKeyType} key.`,
      );
    }
    keys.push({ algorithm, privateKey, publicKey: createPublicKey(privateKey) });
  }
  return { keySetId, keys };
}

/** SHA-256 of the SPKI DER: public, short, and comparable with the embedded key. */
export function publicKeyFingerprint(publicKey) {
  return createHash("sha256")
    .update(publicKey.export({ type: "spki", format: "der" }))
    .digest("hex")
    .slice(0, 16);
}

/** Sign one file; self-verifies every signature before returning the envelope. */
export async function signArtifact(filePath, assetName, { keySetId, keys }) {
  const message = encodeReleaseSignedMessage({
    version: RELEASE_SIGNATURE_FORMAT_VERSION,
    keySetId,
    assetName,
    artifactSha512: await sha512File(filePath),
  });
  const signatures = {};
  for (const { algorithm, privateKey, publicKey } of keys) {
    const signature = cryptoSign(null, message, privateKey);
    if (!cryptoVerify(null, message, publicKey, signature)) {
      throw new Error(
        `Self-check failed: the ${algorithm} signature for ${assetName} did not verify.`,
      );
    }
    signatures[algorithm] = signature.toString("base64");
  }
  return { version: RELEASE_SIGNATURE_FORMAT_VERSION, keySet: keySetId, signatures };
}

async function main() {
  const releaseDir = process.env.RELEASE_DIR || "release";
  const secret = process.env.RELEASE_SIGNING_PRIVATE_KEY;
  if (!secret || secret.trim().length === 0) {
    console.log(
      "RELEASE_SIGNING_PRIVATE_KEY is not set; skipping artifact signing. " +
        "Releases will not carry detached signatures.",
    );
    return;
  }

  assertMlDsaSupport();
  const signingKeys = loadSigningKeys(secret);

  if (!existsSync(releaseDir)) {
    throw new Error(`Release directory not found: ${releaseDir}`);
  }

  const entries = readdirSync(releaseDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && SIGNABLE.test(entry.name))
    .map((entry) => entry.name);
  if (entries.length === 0) {
    throw new Error(`No signable artifacts found in ${releaseDir}`);
  }
  const unsafe = entries.filter((name) => !SAFE_ASSET_NAME.test(name));
  if (unsafe.length > 0) {
    throw new Error(
      `These artifact names would change on upload, breaking the signed name: ${unsafe.join(", ")}`,
    );
  }

  console.log(
    `Signing with key set ${signingKeys.keySetId} (` +
      signingKeys.keys
        .map(({ algorithm, publicKey }) => `${algorithm} ${publicKeyFingerprint(publicKey)}`)
        .join(", ") +
      ")",
  );
  for (const name of entries) {
    const filePath = join(releaseDir, name);
    const envelope = await signArtifact(filePath, name, signingKeys);
    writeFileSync(`${filePath}.sig`, `${JSON.stringify(envelope)}\n`, "utf8");
    console.log(`Signed ${name}`);
  }
  console.log(`Signed ${entries.length} artifact(s).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
