import { execFile } from "child_process";
import { createPublicKey, generateKeyPairSync, sign, type KeyObject } from "crypto";
import { mkdtemp, readFile, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { pathToFileURL } from "url";
import { promisify } from "util";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../utils/logger", () => ({
  createLogger: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

import {
  encodeReleaseSignedMessage,
  isReleaseSignatureEnforced,
  MAX_SIGNATURE_ENVELOPE_BYTES,
  RELEASE_SIGNATURE_FORMAT_VERSION,
  sha512File,
  verifyReleaseArtifact,
} from "../release-signature";
import {
  RELEASE_SIGNING_KEY_SETS,
  type ReleaseSigningAlgorithm,
  type ReleaseSigningKeySet,
} from "../release-signing-key";

const execFileAsync = promisify(execFile);
const SIGN_SCRIPT = path.resolve(
  __dirname,
  "../../../../scripts/release/sign-release-artifacts.mjs",
);
const ASSET = "CoWork-OS-0.5.99-arm64-mac.zip";

type KeyPairs = Record<
  ReleaseSigningAlgorithm,
  { publicPem: string; privatePem: string; privateKey: KeyObject }
>;

function makeKeys(): KeyPairs {
  const pair = (algorithm: ReleaseSigningAlgorithm) => {
    const { publicKey, privateKey } = generateKeyPairSync(algorithm as "ed25519");
    return {
      publicPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
      privatePem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      privateKey,
    };
  };
  return { ed25519: pair("ed25519"), "ml-dsa-87": pair("ml-dsa-87") };
}

function keySet(id: string, keys: KeyPairs): ReleaseSigningKeySet {
  return {
    id,
    keys: { ed25519: keys.ed25519.publicPem, "ml-dsa-87": keys["ml-dsa-87"].publicPem },
  };
}

async function envelopeFor(
  filePath: string,
  assetName: string,
  id: string,
  keys: KeyPairs,
): Promise<{ version: number; keySet: string; signatures: Record<string, string> }> {
  const message = encodeReleaseSignedMessage({
    version: RELEASE_SIGNATURE_FORMAT_VERSION,
    keySetId: id,
    assetName,
    artifactSha512: await sha512File(filePath),
  });
  return {
    version: RELEASE_SIGNATURE_FORMAT_VERSION,
    keySet: id,
    signatures: {
      ed25519: sign(null, message, keys.ed25519.privateKey).toString("base64"),
      "ml-dsa-87": sign(null, message, keys["ml-dsa-87"].privateKey).toString("base64"),
    },
  };
}

let dir: string;
let artifact: string;
let primary: KeyPairs;
let secondary: KeyPairs;
let keySets: ReleaseSigningKeySet[];
let good: Awaited<ReturnType<typeof envelopeFor>>;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "release-signature-"));
  artifact = path.join(dir, ASSET);
  await writeFile(artifact, Buffer.from("pretend this is an installer ".repeat(5000)));
  primary = makeKeys();
  secondary = makeKeys();
  keySets = [keySet("2026-12", primary)];
  good = await envelopeFor(artifact, ASSET, "2026-12", primary);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const verify = (
  envelope: unknown,
  options: { assetName?: string; sets?: ReleaseSigningKeySet[] } = {},
) =>
  verifyReleaseArtifact(
    artifact,
    options.assetName ?? ASSET,
    typeof envelope === "string" ? envelope : JSON.stringify(envelope),
    { keySets: options.sets ?? keySets },
  );

describe("verifyReleaseArtifact", () => {
  it("verifies when both signatures match", async () => {
    await expect(verify(good)).resolves.toEqual({ status: "verified" });
  });

  it("is unverified, not verified, when no key set is embedded", async () => {
    expect(isReleaseSignatureEnforced([])).toBe(false);
    await expect(verify(good, { sets: [] })).resolves.toEqual({
      status: "unverified",
      reason: "no_public_key_configured",
    });
    await expect(
      verifyReleaseArtifact(artifact, ASSET, undefined, { keySets: [] }),
    ).resolves.toMatchObject({
      status: "unverified",
    });
  });

  it.each(["ed25519", "ml-dsa-87"] as const)(
    "fails when the %s signature is missing",
    async (algorithm) => {
      const signatures = { ...good.signatures };
      delete signatures[algorithm];
      await expect(verify({ ...good, signatures })).resolves.toEqual({
        status: "failed",
        reason: `signature_missing: ${algorithm}`,
      });
    },
  );

  it.each(["ed25519", "ml-dsa-87"] as const)(
    "fails when the %s signature is invalid",
    async (algorithm) => {
      const bytes = Buffer.from(good.signatures[algorithm], "base64");
      bytes[10] ^= 0xff;
      const signatures = { ...good.signatures, [algorithm]: bytes.toString("base64") };
      await expect(verify({ ...good, signatures })).resolves.toEqual({
        status: "failed",
        reason: `signature_invalid: ${algorithm}`,
      });
    },
  );

  it.each(["ed25519", "ml-dsa-87"] as const)(
    "fails when the %s signature comes from another key",
    async (algorithm) => {
      const other = await envelopeFor(artifact, ASSET, "2026-12", secondary);
      const signatures = { ...good.signatures, [algorithm]: other.signatures[algorithm] };
      await expect(verify({ ...good, signatures })).resolves.toEqual({
        status: "failed",
        reason: `signature_invalid: ${algorithm}`,
      });
    },
  );

  it("fails when the artifact bytes were changed", async () => {
    const tampered = path.join(dir, "tampered", ASSET);
    await rm(path.dirname(tampered), { recursive: true, force: true });
    await import("fs/promises").then((fs) => fs.mkdir(path.dirname(tampered)));
    const bytes = await readFile(artifact);
    bytes[bytes.length - 1] ^= 1;
    await writeFile(tampered, bytes);
    await expect(
      verifyReleaseArtifact(tampered, ASSET, JSON.stringify(good), { keySets }),
    ).resolves.toEqual({ status: "failed", reason: "signature_invalid: ed25519" });
  });

  it("fails when the signature is replayed under another asset name", async () => {
    await expect(verify(good, { assetName: "CoWork-OS-0.6.0-arm64-mac.zip" })).resolves.toEqual({
      status: "failed",
      reason: "signature_invalid: ed25519",
    });
  });

  it("rejects an asset name with a path separator", async () => {
    await expect(verify(good, { assetName: `../${ASSET}` })).resolves.toEqual({
      status: "failed",
      reason: "asset_name_invalid",
    });
  });

  it("fails for an unknown key set id", async () => {
    await expect(verify({ ...good, keySet: "2030-01" })).resolves.toEqual({
      status: "failed",
      reason: "signature_key_set_unknown: 2030-01",
    });
    await expect(verify({ ...good, keySet: "__proto__" })).resolves.toMatchObject({
      status: "failed",
      reason: "signature_key_set_unknown: __proto__",
    });
  });

  it("fails for an unknown version", async () => {
    await expect(verify({ ...good, version: 2 })).resolves.toEqual({
      status: "failed",
      reason: "signature_version_unsupported: 2",
    });
  });

  it("requires the algorithms from the embedded set, not from the envelope", async () => {
    // An envelope that only lists one algorithm, even a valid one, is not enough.
    await expect(
      verify({ ...good, signatures: { ed25519: good.signatures.ed25519 } }),
    ).resolves.toEqual({ status: "failed", reason: "signature_missing: ml-dsa-87" });
  });

  it("ignores unknown extra signature entries", async () => {
    await expect(
      verify({ ...good, signatures: { ...good.signatures, "slh-dsa": "AAAA", other: 5 } }),
    ).resolves.toEqual({ status: "verified" });
  });

  it.each([
    ["empty", "", "signature_missing"],
    ["not JSON", "bm90IGpzb24=", "signature_envelope_not_json"],
    ["an array", "[]", "signature_envelope_malformed: not an object"],
    ["null", "null", "signature_envelope_malformed: not an object"],
    [
      "missing version",
      JSON.stringify({ keySet: "2026-12", signatures: {} }),
      "signature_envelope_malformed: version",
    ],
    [
      "string version",
      JSON.stringify({ version: "1", keySet: "2026-12", signatures: {} }),
      "signature_envelope_malformed: version",
    ],
    [
      "numeric keySet",
      JSON.stringify({ version: 1, keySet: 7, signatures: {} }),
      "signature_envelope_malformed: keySet",
    ],
    [
      "signatures array",
      JSON.stringify({ version: 1, keySet: "2026-12", signatures: [] }),
      "signature_envelope_malformed: signatures",
    ],
    [
      "numeric signature",
      JSON.stringify({
        version: 1,
        keySet: "2026-12",
        signatures: { ed25519: 1, "ml-dsa-87": "AAAA" },
      }),
      "signature_envelope_malformed: ed25519",
    ],
    [
      "non-base64 signature",
      JSON.stringify({
        version: 1,
        keySet: "2026-12",
        signatures: { ed25519: "not base64!", "ml-dsa-87": "AAAA" },
      }),
      "signature_encoding_invalid: ed25519",
    ],
  ])("fails for a malformed envelope (%s)", async (_label, body, reason) => {
    await expect(verify(body)).resolves.toEqual({ status: "failed", reason });
  });

  it("fails for an oversized envelope", async () => {
    const body = JSON.stringify({ ...good, padding: "x".repeat(MAX_SIGNATURE_ENVELOPE_BYTES) });
    await expect(verify(body)).resolves.toEqual({
      status: "failed",
      reason: "signature_envelope_too_large",
    });
  });

  it("verifies with a second embedded key set during rotation", async () => {
    const sets = [keySet("2026-12", primary), keySet("2027-06", secondary)];
    const rotated = await envelopeFor(artifact, ASSET, "2027-06", secondary);
    await expect(verify(rotated, { sets })).resolves.toEqual({ status: "verified" });
    await expect(verify(good, { sets })).resolves.toEqual({ status: "verified" });
    // A signature cannot be relabelled as coming from the other set.
    await expect(verify({ ...rotated, keySet: "2026-12" }, { sets })).resolves.toEqual({
      status: "failed",
      reason: "signature_invalid: ed25519",
    });
  });

  it.each<[string, () => ReleaseSigningKeySet[]]>([
    [
      "a missing ml-dsa-87 key",
      () => [{ id: "2026-12", keys: { ed25519: primary.ed25519.publicPem } as never }],
    ],
    [
      "an unparsable key",
      () => [
        { id: "2026-12", keys: { ed25519: primary.ed25519.publicPem, "ml-dsa-87": "garbage" } },
      ],
    ],
    [
      "keys under the wrong algorithm",
      () => [
        {
          id: "2026-12",
          keys: { ed25519: primary["ml-dsa-87"].publicPem, "ml-dsa-87": primary.ed25519.publicPem },
        },
      ],
    ],
    [
      "an unsupported extra algorithm",
      () => [{ id: "2026-12", keys: { ...keySet("x", primary).keys, rsa: "x" } as never }],
    ],
    ["a duplicate id", () => [keySet("2026-12", primary), keySet("2026-12", secondary)]],
    ["a bad id", () => [keySet("has space", primary)]],
    // Even a broken set the envelope does not name blocks verification.
    [
      "a broken second set",
      () => [keySet("2026-12", primary), { id: "2027-06", keys: {} as never }],
    ],
  ])("fails closed for an embedded key set with %s", async (_label, sets) => {
    const result = await verify(good, { sets: sets() });
    expect(result.status).toBe("failed");
    expect(result.reason).toMatch(/^embedded_key_set_invalid: /);
  });
});

describe("release signing script interop", () => {
  it("encodes the signed message byte-identically to the app", async () => {
    const script = (await import(pathToFileURL(SIGN_SCRIPT).href)) as {
      encodeReleaseSignedMessage: typeof encodeReleaseSignedMessage;
      RELEASE_SIGNATURE_DOMAIN: string;
    };
    const digest = await sha512File(artifact);
    for (const input of [
      { version: 1, keySetId: "2026-12", assetName: ASSET, artifactSha512: digest },
      { version: 1, keySetId: "a", assetName: "latest-mac.yml", artifactSha512: Buffer.alloc(64) },
      {
        version: 7,
        keySetId: "k.2_x-y",
        assetName: "CoWork OS ünïcode.dmg",
        artifactSha512: digest,
      },
    ]) {
      expect(
        script.encodeReleaseSignedMessage(input).equals(encodeReleaseSignedMessage(input)),
      ).toBe(true);
    }
  });

  it("signs a release directory that the app then verifies", async () => {
    const releaseDir = await mkdtemp(path.join(tmpdir(), "release-sign-script-"));
    try {
      const names = ["CoWork-OS-0.5.99-arm64.dmg", "latest-mac.yml"];
      for (const name of names) await writeFile(path.join(releaseDir, name), `contents of ${name}`);
      await writeFile(path.join(releaseDir, "notes.txt"), "not signable");
      const secret = JSON.stringify({
        keySet: "2026-12",
        ed25519: primary.ed25519.privatePem,
        "ml-dsa-87": primary["ml-dsa-87"].privatePem,
      });
      const { stdout } = await execFileAsync(process.execPath, [SIGN_SCRIPT], {
        env: { ...process.env, RELEASE_DIR: releaseDir, RELEASE_SIGNING_PRIVATE_KEY: secret },
      });
      expect(stdout).toContain("Signed 2 artifact(s).");
      expect(stdout).not.toContain("PRIVATE KEY");

      for (const name of names) {
        const sig = await readFile(path.join(releaseDir, `${name}.sig`), "utf8");
        expect(JSON.parse(sig)).toMatchObject({ version: 1, keySet: "2026-12" });
        await expect(
          verifyReleaseArtifact(path.join(releaseDir, name), name, sig.trim(), { keySets }),
        ).resolves.toEqual({ status: "verified" });
      }
      // The name is bound: one artifact's envelope does not verify another.
      const dmgSig = await readFile(path.join(releaseDir, `${names[0]}.sig`), "utf8");
      await expect(
        verifyReleaseArtifact(path.join(releaseDir, names[1]), names[1], dmgSig, { keySets }),
      ).resolves.toMatchObject({ status: "failed" });
    } finally {
      await rm(releaseDir, { recursive: true, force: true });
    }
  });

  it("is a no-op without the secret", async () => {
    const env: NodeJS.ProcessEnv = { ...process.env, RELEASE_DIR: dir };
    delete env.RELEASE_SIGNING_PRIVATE_KEY;
    const { stdout } = await execFileAsync(process.execPath, [SIGN_SCRIPT], { env });
    expect(stdout).toContain("skipping artifact signing");
  });

  it.each([
    ["malformed JSON", () => "{not json", /not valid JSON/],
    [
      "a missing ml-dsa-87 key",
      () => JSON.stringify({ keySet: "2026-12", ed25519: primary.ed25519.privatePem }),
      /missing the "ml-dsa-87" private key/,
    ],
    [
      "swapped keys",
      () =>
        JSON.stringify({
          keySet: "2026-12",
          ed25519: primary["ml-dsa-87"].privatePem,
          "ml-dsa-87": primary.ed25519.privatePem,
        }),
      /"ed25519" holds a ml-dsa-87 key/,
    ],
    [
      "a bad key set id",
      () =>
        JSON.stringify({
          keySet: "no spaces allowed",
          ed25519: primary.ed25519.privatePem,
          "ml-dsa-87": primary["ml-dsa-87"].privatePem,
        }),
      /keySet is missing or not a valid id/,
    ],
  ])("fails loudly with %s", async (_label, secret, message) => {
    const error = (await execFileAsync(process.execPath, [SIGN_SCRIPT], {
      env: { ...process.env, RELEASE_DIR: dir, RELEASE_SIGNING_PRIVATE_KEY: secret() },
    }).catch((caught: unknown) => caught)) as { code?: number; stderr?: string };
    expect(error.code).toBe(1);
    expect(error.stderr).toMatch(message);
    expect(error.stderr).not.toContain("PRIVATE KEY");
  });
});

describe("embedded release signing key sets", () => {
  it("are complete, parsable and of the right key type", () => {
    const ids = RELEASE_SIGNING_KEY_SETS.map((set) => set.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const set of RELEASE_SIGNING_KEY_SETS) {
      for (const algorithm of ["ed25519", "ml-dsa-87"] as const) {
        expect(createPublicKey(set.keys[algorithm]).asymmetricKeyType).toBe(algorithm);
      }
    }
  });

  it("keep enforcement on: the default path refuses an unsigned artifact", async () => {
    // An empty array would silently switch verification off for every install.
    expect(isReleaseSignatureEnforced()).toBe(true);
    await expect(verifyReleaseArtifact(artifact, ASSET, undefined)).resolves.toEqual({
      status: "failed",
      reason: "signature_missing",
    });
  });

  it("refuse an envelope signed by other keys under an embedded key-set id", async () => {
    const result = await verifyReleaseArtifact(artifact, ASSET, JSON.stringify(good));
    expect(result.status).toBe("failed");
    expect(result.reason).toMatch(/^signature_invalid: /);
  });
});
