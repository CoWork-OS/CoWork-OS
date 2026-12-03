/**
 * Detached release-artifact signatures.
 *
 * Why this exists: the desktop build is not code-signed on either shipped
 * platform (macOS packages ad-hoc via COWORK_MAC_UNSIGNED=1, and Windows has no
 * `publisherName`, which makes electron-updater's own `verifySignature` return
 * early without checking anything). That leaves the `sha512` in `latest.yml` as
 * the only integrity control — and that file is uploaded to the same GitHub
 * release as the artifact it describes, so anyone able to replace one can
 * replace both.
 *
 * This module verifies a hybrid signature over the downloaded artifact using
 * public keys embedded in the app, so tampering requires the private keys
 * rather than release-asset write access. Each artifact carries an Ed25519 AND
 * an ML-DSA-87 signature, and both must verify: the classical one keeps the
 * well-studied guarantee, the post-quantum one keeps the guarantee if Ed25519
 * ever falls. It uses only Node's crypto — no external signing tool to install.
 *
 * Enforcement is conditional on a key set being embedded: see
 * RELEASE_SIGNING_KEY_SETS. Until keys are generated and embedded (see
 * docs/release-signing.md) this is inert and the updater behaves as before,
 * logging a warning. Once a key set is embedded, an artifact whose signatures
 * are missing or invalid is refused.
 *
 * Wire format of `<artifact>.sig` (UTF-8 JSON, at most
 * MAX_SIGNATURE_ENVELOPE_BYTES):
 *
 *   {"version":1,"keySet":"<id>","signatures":{"ed25519":"<b64>","ml-dsa-87":"<b64>"}}
 *
 * Both algorithms sign the same message, built by encodeReleaseSignedMessage.
 * scripts/release/sign-release-artifacts.mjs carries a byte-identical copy of
 * that encoder; a test pins the two together.
 */
import { createHash, createPublicKey, verify as cryptoVerify, type KeyObject } from "crypto";
import { createReadStream } from "fs";
import { createLogger } from "../utils/logger";
import {
  RELEASE_SIGNING_KEY_SETS,
  type ReleaseSigningAlgorithm,
  type ReleaseSigningKeySet,
} from "./release-signing-key";

const log = createLogger("ReleaseSignature");

export const RELEASE_SIGNATURE_FORMAT_VERSION = 1;
/** Domain separator: these bytes never start any other message we sign. */
export const RELEASE_SIGNATURE_DOMAIN = "CoWork-OS release artifact signature";
/** Every algorithm an embedded key set must carry, in verification order. */
export const RELEASE_SIGNING_ALGORITHMS: readonly ReleaseSigningAlgorithm[] = [
  "ed25519",
  "ml-dsa-87",
];
/** Two base64 signatures (ML-DSA-87 is 4627 bytes) fit in under 7 KB. */
export const MAX_SIGNATURE_ENVELOPE_BYTES = 32 * 1024;
const KEY_SET_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * The exact bytes both algorithms sign:
 *
 *   domain || 0x00 || u32be(version) || field(keySetId) || field(assetName) || field(sha512)
 *
 * where field(x) = u32be(byteLength(x)) || x, and strings are UTF-8. Every
 * variable-length part is length-prefixed, so no two distinct inputs encode to
 * the same bytes. Binding the asset name stops an older signed artifact being
 * replayed under a newer asset name; binding the key-set id stops a signature
 * being re-labelled as coming from another key set.
 */
export function encodeReleaseSignedMessage(input: {
  version: number;
  keySetId: string;
  assetName: string;
  artifactSha512: Buffer;
}): Buffer {
  if (!Number.isInteger(input.version) || input.version < 0 || input.version > 0xffffffff) {
    throw new Error("invalid signature format version");
  }
  if (input.artifactSha512.length !== 64) {
    throw new Error("artifact digest must be a 64-byte SHA-512");
  }
  const field = (bytes: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length, 0);
    return Buffer.concat([length, bytes]);
  };
  const version = Buffer.alloc(4);
  version.writeUInt32BE(input.version, 0);
  return Buffer.concat([
    Buffer.from(RELEASE_SIGNATURE_DOMAIN, "utf8"),
    Buffer.from([0]),
    version,
    field(Buffer.from(input.keySetId, "utf8")),
    field(Buffer.from(input.assetName, "utf8")),
    field(input.artifactSha512),
  ]);
}

/** SHA-512 of a file, streamed so a large installer is never held in memory. */
export async function sha512File(filePath: string): Promise<Buffer> {
  const hash = createHash("sha512");
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest();
}

export function isReleaseSignatureEnforced(
  keySets: readonly ReleaseSigningKeySet[] = RELEASE_SIGNING_KEY_SETS,
): boolean {
  return keySets.length > 0;
}

/**
 * Three distinct outcomes, deliberately not collapsed into a boolean:
 *
 * - `verified`  — a signature was checked and it matched.
 * - `unverified` — nothing was checked (no key embedded in this build).
 * - `failed`    — a check ran and the artifact did not pass.
 *
 * `unverified` must never read as success. A boolean `verified: true` for the
 * no-key case let every caller treat "we did not look" as "it is fine".
 */
export type ReleaseSignatureStatus = "verified" | "unverified" | "failed";

export interface ReleaseSignatureResult {
  status: ReleaseSignatureStatus;
  reason?: string;
}

export interface VerifyReleaseArtifactOptions {
  /** Test seam; production uses the embedded RELEASE_SIGNING_KEY_SETS. */
  keySets?: readonly ReleaseSigningKeySet[];
}

type ParsedKeySet = { id: string; keys: Map<ReleaseSigningAlgorithm, KeyObject> };

/**
 * Parse every embedded key set. Any incomplete, unparsable or duplicate entry
 * makes the whole configuration invalid: a broken key set must fail closed,
 * never quietly verify with fewer algorithms or read as "no key configured".
 */
function parseEmbeddedKeySets(
  keySets: readonly ReleaseSigningKeySet[],
): { ok: true; sets: Map<string, ParsedKeySet> } | { ok: false; reason: string } {
  const sets = new Map<string, ParsedKeySet>();
  for (const [index, set] of keySets.entries()) {
    const label = typeof set?.id === "string" && set.id ? set.id : `#${index}`;
    if (typeof set?.id !== "string" || !KEY_SET_ID_PATTERN.test(set.id)) {
      return { ok: false, reason: `embedded_key_set_invalid: ${label}: bad id` };
    }
    if (sets.has(set.id)) {
      return { ok: false, reason: `embedded_key_set_invalid: ${label}: duplicate id` };
    }
    if (!set.keys || typeof set.keys !== "object") {
      return { ok: false, reason: `embedded_key_set_invalid: ${label}: no keys` };
    }
    const extra = Object.keys(set.keys).filter(
      (name) => !RELEASE_SIGNING_ALGORITHMS.includes(name as ReleaseSigningAlgorithm),
    );
    if (extra.length > 0) {
      return {
        ok: false,
        reason: `embedded_key_set_invalid: ${label}: unsupported algorithm ${extra.join(", ")}`,
      };
    }
    const keys = new Map<ReleaseSigningAlgorithm, KeyObject>();
    for (const algorithm of RELEASE_SIGNING_ALGORITHMS) {
      const pem = Object.hasOwn(set.keys, algorithm) ? set.keys[algorithm] : undefined;
      if (typeof pem !== "string" || pem.trim().length === 0) {
        return { ok: false, reason: `embedded_key_set_invalid: ${label}: missing ${algorithm}` };
      }
      let key: KeyObject;
      try {
        key = createPublicKey(pem);
      } catch {
        return {
          ok: false,
          reason: `embedded_key_set_invalid: ${label}: unparsable ${algorithm} key`,
        };
      }
      if (key.asymmetricKeyType !== algorithm) {
        return {
          ok: false,
          reason: `embedded_key_set_invalid: ${label}: ${algorithm} key is ${key.asymmetricKeyType}`,
        };
      }
      keys.set(algorithm, key);
    }
    sets.set(set.id, { id: set.id, keys });
  }
  return { ok: true, sets };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Verify the `.sig` envelope `signatureFile` against the bytes of
 * `artifactPath`, which must have been published under `assetName`.
 *
 * Returns `status: "unverified"` only when no key set is embedded, so callers
 * can log the gap explicitly rather than inferring it from a success value.
 * The algorithms that must verify come from the embedded key set, never from
 * the `.sig` file; extra entries in `signatures` are ignored.
 */
export async function verifyReleaseArtifact(
  artifactPath: string,
  assetName: string,
  signatureFile: string | undefined,
  options: VerifyReleaseArtifactOptions = {},
): Promise<ReleaseSignatureResult> {
  const keySets = options.keySets ?? RELEASE_SIGNING_KEY_SETS;
  if (!isReleaseSignatureEnforced(keySets)) {
    return { status: "unverified", reason: "no_public_key_configured" };
  }

  const embedded = parseEmbeddedKeySets(keySets);
  if (!embedded.ok) {
    log.error(`Release signing keys embedded in this build are invalid: ${embedded.reason}`);
    return { status: "failed", reason: embedded.reason };
  }

  if (typeof assetName !== "string" || assetName.length === 0 || /[/\\]/.test(assetName)) {
    return { status: "failed", reason: "asset_name_invalid" };
  }

  if (typeof signatureFile !== "string" || signatureFile.trim().length === 0) {
    return { status: "failed", reason: "signature_missing" };
  }
  if (Buffer.byteLength(signatureFile, "utf8") > MAX_SIGNATURE_ENVELOPE_BYTES) {
    return { status: "failed", reason: "signature_envelope_too_large" };
  }

  let envelope: unknown;
  try {
    envelope = JSON.parse(signatureFile);
  } catch {
    return { status: "failed", reason: "signature_envelope_not_json" };
  }
  if (!isPlainObject(envelope)) {
    return { status: "failed", reason: "signature_envelope_malformed: not an object" };
  }

  const { version, keySet, signatures } = envelope;
  if (typeof version !== "number") {
    return { status: "failed", reason: "signature_envelope_malformed: version" };
  }
  if (version !== RELEASE_SIGNATURE_FORMAT_VERSION) {
    return { status: "failed", reason: `signature_version_unsupported: ${String(version)}` };
  }
  if (typeof keySet !== "string") {
    return { status: "failed", reason: "signature_envelope_malformed: keySet" };
  }
  if (!isPlainObject(signatures)) {
    return { status: "failed", reason: "signature_envelope_malformed: signatures" };
  }
  const set = embedded.sets.get(keySet);
  if (!set) {
    return {
      status: "failed",
      reason: `signature_key_set_unknown: ${KEY_SET_ID_PATTERN.test(keySet) ? keySet : "(invalid id)"}`,
    };
  }

  const decoded = new Map<ReleaseSigningAlgorithm, Buffer>();
  for (const algorithm of set.keys.keys()) {
    const value = Object.hasOwn(signatures, algorithm) ? signatures[algorithm] : undefined;
    if (value === undefined) {
      return { status: "failed", reason: `signature_missing: ${algorithm}` };
    }
    if (typeof value !== "string") {
      return { status: "failed", reason: `signature_envelope_malformed: ${algorithm}` };
    }
    if (value.length % 4 !== 0 || !BASE64_PATTERN.test(value)) {
      return { status: "failed", reason: `signature_encoding_invalid: ${algorithm}` };
    }
    decoded.set(algorithm, Buffer.from(value, "base64"));
  }

  let digest: Buffer;
  try {
    digest = await sha512File(artifactPath);
  } catch (error) {
    return {
      status: "failed",
      reason: `artifact_unreadable: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const message = encodeReleaseSignedMessage({
    version: RELEASE_SIGNATURE_FORMAT_VERSION,
    keySetId: set.id,
    assetName,
    artifactSha512: digest,
  });

  for (const [algorithm, key] of set.keys) {
    let ok: boolean;
    try {
      ok = cryptoVerify(null, message, key, decoded.get(algorithm) as Buffer);
    } catch (error) {
      return {
        status: "failed",
        reason: `verify_failed: ${algorithm}: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    if (!ok) {
      log.warn(
        `Release ${algorithm} signature did not verify for ${assetName} ` +
          `(key set ${set.id}, sha512 ${digest.toString("hex").slice(0, 16)})`,
      );
      return { status: "failed", reason: `signature_invalid: ${algorithm}` };
    }
  }
  return { status: "verified" };
}

/**
 * Fetch the detached signature envelope published alongside an artifact.
 * Returns undefined when the release has no `.sig` asset. The body is read
 * only up to one byte past MAX_SIGNATURE_ENVELOPE_BYTES, so an oversized
 * response is never buffered whole and still fails verification as too large.
 */
export async function fetchArtifactSignature(artifactUrl: string): Promise<string | undefined> {
  try {
    const response = await fetch(`${artifactUrl}.sig`, {
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok || !response.body) return undefined;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (total <= MAX_SIGNATURE_ENVELOPE_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
    const body = Buffer.concat(chunks);
    if (total > MAX_SIGNATURE_ENVELOPE_BYTES) {
      await reader.cancel().catch(() => undefined);
      // Untrimmed, so the verifier still sees it as over the limit.
      return body.subarray(0, MAX_SIGNATURE_ENVELOPE_BYTES + 1).toString("utf8");
    }
    return body.toString("utf8").trim();
  } catch {
    return undefined;
  }
}
