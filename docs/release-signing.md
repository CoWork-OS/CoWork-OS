# Release Signing

How CoWork OS verifies that a downloaded update is the artifact the maintainers
published, and how to switch that verification on.

## Why this exists

Neither shipped desktop platform is code-signed today:

- macOS packages with `COWORK_MAC_UNSIGNED=1`, which sets an ad-hoc signing
  identity (`identity: "-"`) and disables notarization.
- Windows has no `publisherName` in the build config. The installed
  `electron-updater` short-circuits its own check when that field is absent —
  `verifySignature` returns `null` without validating anything.

That leaves the `sha512` in `latest.yml` as the only integrity control. Because
`latest.yml` is uploaded to the same GitHub release as the artifact it describes,
anyone who can replace one asset can replace both, and the checksum still
matches.

The detached-signature scheme below closes that without requiring an Apple
Developer ID or a Windows certificate. Signing an artifact requires the private
keys, which live only in CI secrets, so replacing a release asset is no longer
sufficient to ship a modified update.

Code signing remains worth doing — it also satisfies Gatekeeper and SmartScreen,
which this does not. Treat this as the integrity control that works today, not a
replacement.

## Two algorithms, both required

Every artifact is signed twice over the same message:

- **Ed25519** — a classical signature with a long track record.
- **ML-DSA-87** — a post-quantum signature (FIPS 204, the highest parameter
  set).

The app requires **both** to verify. A forged update then has to break both
algorithms: if a large quantum computer ever breaks Ed25519, ML-DSA-87 still
holds, and if a flaw is found in the much younger ML-DSA, Ed25519 still holds.
Accepting either one alone would give only the strength of the weaker one.

The algorithms the app requires come from the key set embedded in the app, never
from the downloaded `.sig` file, so an attacker cannot drop one signature and
ask the app to check only the other.

Both algorithms are built into Node's `crypto` (Node 24) and into the Node that
ships with Electron, so there is no external signing tool or dependency.

## Current state

**Verification is inert until a key set is generated.**
`RELEASE_SIGNING_KEY_SETS` in `src/electron/updater/release-signing-key.ts` is
an empty array, so `isReleaseSignatureEnforced()` returns `false`, verification
reports `unverified`, the updater behaves exactly as before, and it logs a
warning noting that no key is embedded.

This default was chosen so existing installs do not lose the ability to update
before a key exists. Once a key set is embedded, an artifact whose signatures
are missing or invalid is **refused**, and `installUpdate` throws rather than
handing an unverified file to `quitAndInstall`.

## Enabling it

### 1. Generate a key set (once, locally)

On a machine you trust, with Node 24:

```sh
node scripts/release/generate-release-signing-keys.mjs 2026-12
```

The argument is the key-set id (1-64 characters of `A-Z a-z 0-9 . _ -`); a date
is a good choice. The script refuses to run on a Node without ML-DSA support.

It prints two things to stdout and writes nothing to disk:

1. a key-set entry with the two **public** keys (SPKI PEM), and
2. one line of JSON with the two **private** keys (PKCS#8 PEM):
   `{"keySet":"2026-12","ed25519":"…","ml-dsa-87":"…"}`.

Run it locally, not in CI, and clear the terminal scrollback afterwards.

### 2. Embed the public keys

Paste the printed entry into the array in
`src/electron/updater/release-signing-key.ts`:

```ts
export const RELEASE_SIGNING_KEY_SETS: readonly ReleaseSigningKeySet[] = [
  {
    id: "2026-12",
    keys: {
      ed25519: "-----BEGIN PUBLIC KEY-----\n...",
      "ml-dsa-87": "-----BEGIN PUBLIC KEY-----\n...",
    },
  },
];
```

Commit it. Public keys are not secrets; they must ship inside the app so the
updater can verify against them. Every embedded set must be complete and
parsable — a broken entry makes every verification fail rather than silently
checking less.

### 3. Store the private keys as a CI secret

Add the printed JSON line as the `RELEASE_SIGNING_PRIVATE_KEY` GitHub Actions
secret, and keep an encrypted offline backup. Losing it means you cannot ship a
verifiable update to existing installs without a key rotation.

### 4. Verify the release job signs

`.github/workflows/release.yml` runs `scripts/release/sign-release-artifacts.mjs`
after packaging and before uploading. It writes a detached `<artifact>.sig` next
to each `.exe`, `.dmg`, `.zip`, `.AppImage`, `.deb`, `.rpm`, `.blockmap`, and
`.yml`, and the upload step includes `release/*.sig`. It verifies every
signature it makes against the derived public keys before writing it, and logs
the key-set id and a short fingerprint of each public key (never the keys
themselves) so you can check the job signs with the set the app embeds.

Without the secret set, the script prints a message and exits `0` rather than
failing the build — so a fork or a pre-key-generation build still completes.
With the secret set, the job fails on malformed JSON, a missing or mismatched
key, a Node without ML-DSA, or an artifact name GitHub would rewrite on upload.
Confirm the `.sig` assets are present on the release before trusting
enforcement.

## Signature file format

`<artifact>.sig` is a small UTF-8 JSON envelope (about 6 KB; the app refuses
anything over 32 KB):

```json
{
  "version": 1,
  "keySet": "2026-12",
  "signatures": {
    "ed25519": "<base64>",
    "ml-dsa-87": "<base64>"
  }
}
```

Unknown extra entries in `signatures` are ignored; a missing required one fails.
An unknown `version` or `keySet`, non-JSON, an oversized body, or a field of the
wrong type each fail with their own reason.

Both algorithms sign the same message bytes:

```
"CoWork-OS release artifact signature" || 0x00
|| u32be(version)
|| u32be(len) || key-set id (UTF-8)
|| u32be(len) || asset file name (UTF-8)
|| u32be(64)  || SHA-512 of the artifact bytes
```

The domain string keeps these signatures from being valid for anything else, and
every variable-length part is length-prefixed so no two inputs encode alike.
Binding the **asset file name** stops an older signed artifact being replayed
under a newer asset name; binding the **key-set id** stops a signature being
relabelled as coming from another set. The artifact is hashed by streaming, so a
large installer is never held in memory.

The encoder exists twice — in the signing script and in the app — and
`src/electron/updater/__tests__/release-signature.test.ts` checks they produce
identical bytes and that a directory signed by the script verifies in the app.

## How verification runs

1. `autoUpdater.autoDownload` is `false`; the download is explicit.
2. On `update-downloaded`, `verifyDownloadedArtifact` reads the local
   `downloadedFile` path, takes the asset name from it, fetches `<asset>.sig`
   from the release (reading at most 32 KB), looks up the embedded key set the
   envelope names, and verifies both signatures over the message above.
3. A failure clears `updateReadyToInstall`, reports the reason to the renderer,
   and logs it. `installUpdate` then refuses, directing the user to download
   manually.
4. When no key set is embedded, verification returns `unverified` with reason
   `no_public_key_configured` and the updater logs a warning.

Implementation: `src/electron/updater/release-signature.ts`, wired in
`src/electron/updater/update-manager.ts`.

## Rotating keys

More than one key set can be embedded, and each `.sig` names the set that signed
it, so a new key can ship before it is used:

1. Generate a new set with a new id.
2. Add it to `RELEASE_SIGNING_KEY_SETS` **next to** the current one and ship a
   release, still signed with the current secret. Installs that take it now know
   both sets.
3. Switch the `RELEASE_SIGNING_PRIVATE_KEY` secret to the new set. Later
   releases verify on every install that took step 2.
4. In a later release, remove the old set once installs that only know it are no
   longer expected to update.

An install that only knows a set that is no longer used to sign cannot verify
newer releases; its users must download a release manually. If a private key
leaks, remove its set in the next release (signed with the other set) so a
signature made with the leaked key stops verifying.

## Related

- [Security Hardening Record](security-hardening.md) — why this control was
  added, and the other findings from the same review.
- [Security Guide](security-guide.md) — the user-facing view of update handling.
