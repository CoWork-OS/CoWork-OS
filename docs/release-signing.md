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

**Verification is enforced in releases after 0.5.63.**
`RELEASE_SIGNING_KEY_SETS` in `src/electron/updater/release-signing-key.ts`
holds key set `2026-12` (public-key fingerprints: Ed25519 `3de9083daca0d612`,
ML-DSA-87 `ac508dfbe8c48577`). An install that carries it refuses an artifact
whose signatures are missing or invalid, and `installUpdate` throws rather than
handing an unverified file to `quitAndInstall`.

The release job must therefore sign every release from now on, with the
`RELEASE_SIGNING_PRIVATE_KEY` secret holding the private half of that set. Its
log line `Signing with key set 2026-12 (…)` must show the two fingerprints
above.

0.5.63 and earlier carry no key set. For them `isReleaseSignatureEnforced()`
returns `false`, verification reports `unverified`, and they update as before,
so they can still reach the first release that carries keys. An empty array
would put a build back in that state.

## Enabling it

These steps were done for key set `2026-12`. They are kept as the procedure for
generating a new set (see [Rotating keys](#rotating-keys)).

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

## Risks and mitigations

Switching enforcement on is a one-way step for every install that takes the
release: from then on it refuses any update it cannot verify, and there is no
user setting to turn that off. A rejected update never damages an install, since
the running version and the profile are left alone, but it does stop that
install updating until the release is fixed or the user installs by hand.

| Risk                                                                                                     | What happens                                                                                                             | Mitigation                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keys are embedded but the `RELEASE_SIGNING_PRIVATE_KEY` secret is missing (deleted, renamed, or a build from a fork) | The signing step prints a message and exits `0`, the release has no `.sig` files, and every enforcing install rejects it with `signature_missing` | Check the release for `.sig` assets before announcing it. Restore the secret and publish again (a re-run of the job, or a patch release)                                                                      |
| The secret holds a different key set from the one embedded                                               | Installs reject with `signature_key_set_unknown` (different id) or `signature_invalid` (same id, different keys)          | Do steps 2 and 3 from the same run of the generator. Compare the fingerprints the generator printed with the `Signing with key set …` line in the release job log                        |
| A release asset is replaced or renamed by hand after the job signed it                                   | The signature covers the file bytes and the asset name, so the install rejects it                                         | Never edit release assets by hand. Re-run the job                                                                                                                                        |
| The private keys are lost                                                                                | No further release can be signed for installs that know only that set; their users must install by hand once              | Keep an encrypted offline backup. Embed a second, standby key set early (see [Rotating keys](#rotating-keys)) so a replacement is already trusted                                        |
| The private keys leak                                                                                    | Someone who can also replace release assets can ship an update that verifies                                              | Limit who can read repository secrets. Remove the leaked set in the next release, signed with the standby set. Installs that never update keep trusting the leaked set                  |
| The `.sig` cannot be fetched (offline, proxy, GitHub unavailable)                                        | The update is rejected with `signature_missing` although the artifact is fine                                             | The user retries later. Nothing to fix in the release                                                                                                                                    |
| The rejection message tells every user to download from GitHub, whatever the reason                      | After `signature_invalid`, a manual download fetches the same, possibly modified, file                                    | The user docs say not to install by hand in that case. Tightening the in-app wording per reason is open work                                                                             |
| The enforced path has only run in tests so far                                                           | A packaging detail (asset names, the downloaded file path on a platform) could make a real install reject a good release  | Follow the rollout checklist below before announcing the first signed release                                                                                                            |

What this control does not cover: source checkouts, npm installs, files a user
downloads by hand, and Gatekeeper or SmartScreen warnings. npm publishing has
its own provenance, and code signing is still worth doing.

## Rollout checklist

For the release that first embeds a key set, and the one after it:

1. Generate the key set, embed the public entry and store the secret in one
   sitting, from one run of the generator. Note the printed fingerprints.
2. Store the encrypted offline backup before the first signed release, not
   after.
3. Publish the release that embeds the keys. Its job log must show
   `Signing with key set <id> (…)` with the fingerprints from step 1, and the
   release must list a `.sig` next to every installer, `.blockmap` and `.yml`.
4. Install that release on one Mac and one Windows machine. Nothing is checked
   yet on the way in, because the previous version carried no keys.
5. Publish the next release and update to it from the machines in step 4. This
   is the first update that is really verified. Expect "Update downloaded. Ready
   to install." and no rejection.
6. If you can stage it safely (a fork with its own release feed), confirm a
   rejection is clean: against a release with no `.sig`, the app must show the
   "Update rejected" message and still start the current version normally
   afterwards. Do not publish an unsigned release to the main feed to test this.
7. Only then announce it. Tell users what the rejection message means and link
   [What Signed Updates Mean for You](security-guide.md#what-signed-updates-mean-for-you).

## Related

- [Security Hardening Record](security-hardening.md) — why this control was
  added, and the other findings from the same review.
- [Security Guide](security-guide.md) — the user-facing view of update handling.
