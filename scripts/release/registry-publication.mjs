import { createHash } from "node:crypto";
import { mkdtemp, readFile, stat, lstat, rm, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { join, resolve, basename } from "node:path";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";

export const TARGETS = Object.freeze([
  Object.freeze({ id: "npm", name: "cowork-os", registry: "https://registry.npmjs.org" }),
  Object.freeze({
    id: "github",
    name: "@cowork-os/cowork-os",
    registry: "https://npm.pkg.github.com",
  }),
]);

const MAX_REDIRECTS = 3;
const VERIFY_ATTEMPTS = 5;
const VERIFY_DELAY_MS = 500;
// 0.5.70 took about 15 minutes to appear after npm accepted the upload.
const NPM_VISIBILITY_MS = 30 * 60_000;
const NPM_POLL_MS = 30_000;
class BundleMismatch extends Error {}
const GITHUB_DOWNLOAD_HOSTS = new Set([
  "codeload.github.com",
  "github.com",
  "objects.githubusercontent.com",
  "pkg-containers.githubusercontent.com",
  "pkg-npm.githubusercontent.com",
  "raw.githubusercontent.com",
]);

function fail(message) {
  throw new Error(message);
}

function trustedUrl(value, { registryHost, allowDownload = false } = {}) {
  let url;
  try {
    url = new URL(value);
  } catch {
    fail("Registry response contains an invalid URL");
  }
  if (url.protocol !== "https:") fail("Registry URLs must use HTTPS");
  if (url.username || url.password || url.port)
    fail("Registry URL contains forbidden credentials or port");
  if (
    registryHost &&
    url.hostname !== registryHost &&
    !(allowDownload && GITHUB_DOWNLOAD_HOSTS.has(url.hostname))
  ) {
    fail(`Registry response points to an untrusted host: ${url.hostname}`);
  }
  return url;
}

function validateTarget(entry) {
  if (
    !TARGETS.some(
      (target) =>
        target.id === entry?.id && target.name === entry.name && target.registry === entry.registry,
    )
  ) {
    fail("Unexpected package or registry target");
  }
  if (
    typeof entry.version !== "string" ||
    !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(entry.version)
  ) {
    fail("Invalid package version");
  }
}

async function request(
  url,
  { token, fetchImpl, registryHost, allowDownload = false, accept = "application/json" },
) {
  let current = trustedUrl(url, { registryHost, allowDownload });
  let authorization = token && current.hostname === registryHost ? `Bearer ${token}` : undefined;
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    const headers = { accept };
    if (authorization) headers.authorization = authorization;
    let response;
    try {
      response = await fetchImpl(current.href, {
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new Error("Registry request failed or timed out");
    }
    if (response.status >= 300 && response.status < 400) {
      if (redirect === MAX_REDIRECTS) fail("Registry redirect limit exceeded");
      const location = response.headers?.get?.("location");
      if (!location) fail("Registry redirect has no location");
      const next = trustedUrl(new URL(location, current).href, { registryHost, allowDownload });
      if (next.hostname !== current.hostname) authorization = undefined;
      current = next;
      continue;
    }
    return response;
  }
  fail("Registry request failed");
}

function parseIntegrity(value) {
  if (typeof value !== "string" || !/^sha512-[A-Za-z0-9+/=]+$/.test(value))
    fail("Invalid SHA512 integrity");
  const encoded = value.slice("sha512-".length);
  let decoded;
  try {
    decoded = Buffer.from(encoded, "base64");
  } catch {
    fail("Invalid SHA512 integrity");
  }
  if (decoded.length !== 64 || decoded.toString("base64") !== encoded)
    fail("Invalid SHA512 integrity");
  return encoded;
}

async function verifyTarball(entry, tarball, options) {
  const response = await request(tarball, {
    ...options,
    accept: "application/octet-stream",
    allowDownload: true,
  });
  if (response.status !== 200) fail(`Tarball request returned HTTP ${response.status}`);
  let bytes;
  try {
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch {
    throw new Error("Could not read registry tarball");
  }
  if (bytes.byteLength !== entry.size)
    throw new BundleMismatch("Registry tarball size does not match bundle");
  const actual = createHash("sha512").update(bytes).digest("base64");
  if (actual !== parseIntegrity(entry.integrity))
    throw new BundleMismatch("Registry tarball integrity does not match bundle");
}

/** Return only absent or matching; all uncertainty and malformed responses throw. */
export async function inspectRegistry(
  entry,
  { token, fetchImpl = globalThis.fetch, requireLatest = false } = {},
) {
  validateTarget(entry);
  if (typeof fetchImpl !== "function") fail("fetch implementation is required");
  const registry = trustedUrl(entry.registry);
  const packageUrl = `${registry.origin}/${encodeURIComponent(entry.name)}`;
  const response = await request(packageUrl, { token, fetchImpl, registryHost: registry.hostname });
  if (response.status === 404) fail("Registry package lookup returned an indeterminate 404");
  if (response.status !== 200) fail(`Registry package lookup returned HTTP ${response.status}`);
  let packument;
  try {
    packument = await response.json();
  } catch {
    fail("Registry package metadata is malformed");
  }
  if (
    !packument ||
    typeof packument !== "object" ||
    Array.isArray(packument) ||
    packument.name !== entry.name ||
    !packument.versions ||
    typeof packument.versions !== "object" ||
    Array.isArray(packument.versions)
  ) {
    fail("Registry package metadata is malformed");
  }
  const published = packument.versions[entry.version];
  if (published === undefined) return "absent";
  if (
    !published ||
    published.name !== entry.name ||
    published.version !== entry.version ||
    !published.dist ||
    published.dist.integrity !== entry.integrity ||
    typeof published.dist.tarball !== "string"
  ) {
    throw new BundleMismatch("Registry version does not match bundle");
  }
  if (requireLatest && packument["dist-tags"]?.latest !== entry.version)
    fail(`npm latest does not point to ${entry.version}`);
  await verifyTarball(entry, published.dist.tarball, {
    token,
    fetchImpl,
    registryHost: registry.hostname,
  });
  return "matching";
}

const PUBLISH_TIMEOUT_MS = 10 * 60_000;
const PUBLISH_OUTPUT_LIMIT = 4_000;

/**
 * Keeps the end of npm's output for the failure message, with the publish token and
 * anything shaped like an npm or GitHub token masked.
 */
export function redactPublishOutput(text, token) {
  let out = String(text ?? "");
  if (token) out = out.split(token).join("[redacted]");
  out = out
    .replace(/\bnpm_[A-Za-z0-9]{20,}\b/g, "[redacted]")
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, "[redacted]")
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[redacted]")
    .replace(/(_authToken=)[^\s]+/g, "$1[redacted]");
  out = out.trim();
  return out.length > PUBLISH_OUTPUT_LIMIT ? out.slice(-PUBLISH_OUTPUT_LIMIT) : out;
}

/**
 * True when the job can mint a GitHub Actions OIDC token (the workflow grants
 * `id-token: write`). npm then publishes through trusted publishing, with a
 * short-lived credential npm exchanges itself, instead of a stored token.
 */
export function githubOidcAvailable(env = process.env) {
  return Boolean(env.ACTIONS_ID_TOKEN_REQUEST_URL && env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);
}

/** Chooses how `npm publish` authenticates for one registry entry. */
export function publishAuthMode(entry, token, env = process.env) {
  if (entry.id === "npm" && githubOidcAvailable(env)) return "oidc";
  if (token) return "token";
  return null;
}

async function defaultPublish({ entry, directory, token, distTag }) {
  const authMode = publishAuthMode(entry, token);
  if (!authMode)
    fail(
      entry.id === "npm"
        ? "npm publishing requires GitHub OIDC (id-token: write)"
        : "GitHub Packages requires a token",
    );
  const file = join(resolve(directory), entry.filename);
  const args = [
    "publish",
    file,
    "--registry",
    entry.registry,
    "--ignore-scripts",
    "--tag",
    distTag,
  ];
  if (entry.id === "npm") args.splice(5, 0, "--access", "public");
  const temp = await mkdtemp(join(tmpdir(), "cowork-publish-"));
  const npmrc = join(temp, ".npmrc");
  const host = new URL(entry.registry).host;
  const scopeConfig = entry.name.startsWith("@")
    ? `${entry.name.split("/")[0]}:registry=${entry.registry}\n`
    : "";
  const authLine = authMode === "token" ? "//" + host + "/:_authToken=${NODE_AUTH_TOKEN}\n" : "";
  await writeFile(npmrc, scopeConfig + authLine, { mode: 0o600 });
  try {
    await new Promise((resolvePromise, reject) => {
      const child = spawn("npm", args, {
        cwd: temp,
        timeout: PUBLISH_TIMEOUT_MS,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          NPM_CONFIG_USERCONFIG: npmrc,
          npm_config_userconfig: npmrc,
          // With OIDC, leave no token for npm to fall back to, so a missing or
          // misconfigured trusted publisher fails visibly instead of silently.
          NODE_AUTH_TOKEN: authMode === "token" ? token : "",
        },
      });
      let output = "";
      const collect = (chunk) => {
        output = (output + chunk.toString("utf8")).slice(-PUBLISH_OUTPUT_LIMIT * 2);
      };
      child.stdout.on("data", collect);
      child.stderr.on("data", collect);
      child.once("error", () => reject(new Error("npm publish could not start")));
      child.once("close", (code, signal) => {
        if (code === 0) return resolvePromise();
        const reason = signal ? `signal ${signal}` : `exit ${code}`;
        const detail = redactPublishOutput(output, token);
        reject(new Error(`npm publish failed (${reason})${detail ? `:\n${detail}` : ""}`));
      });
    });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function verifyLocal(entry, directory) {
  const file = join(resolve(directory), entry.filename);
  if (
    basename(entry.filename) !== entry.filename ||
    entry.filename.includes("..") ||
    (await lstat(file)).isSymbolicLink()
  )
    fail("Invalid local bundle filename");
  const info = await stat(file);
  if (!info.isFile() || info.size !== entry.size) fail("Local bundle size does not match manifest");
  const bytes = await readFile(file);
  if (createHash("sha512").update(bytes).digest("base64") !== parseIntegrity(entry.integrity))
    fail("Local bundle integrity does not match manifest");
  return file;
}

export async function publishPackage(
  entry,
  {
    directory,
    token,
    fetchImpl = globalThis.fetch,
    publishImpl = defaultPublish,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    distTag = "latest",
    requireLatest = false,
    log = () => {},
  } = {},
) {
  validateTarget(entry);
  if (!/^[A-Za-z][A-Za-z0-9._-]*$/.test(distTag)) fail("Invalid publication distribution tag");
  await verifyLocal(entry, directory);
  const before = await inspectRegistry(entry, { token, fetchImpl });
  if (before === "matching") return { status: "skipped", id: entry.id, version: entry.version };
  let publishError;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await publishImpl({ entry, directory, token, distTag });
      break;
    } catch (error) {
      // ENEEDAUTH is npm's pre-upload authentication failure. Only this error
      // allows a fresh OIDC exchange. A lost response must never trigger a second upload.
      if (
        entry.id !== "npm" ||
        token ||
        !/^npm error code ENEEDAUTH\s*$/m.test(error?.message ?? "")
      ) {
        publishError = error;
        break;
      }
      if (attempt > 0) {
        publishError = new Error(
          `${error.message}\nCheck the npm trusted publisher for the exact workflow and id-token: write.`,
        );
        break;
      }
      log("npm returned ENEEDAUTH. Rechecking the registry before one fresh OIDC attempt.");
      await sleep(30_000);
      if ((await inspectRegistry(entry, { token, fetchImpl, requireLatest })) === "matching")
        return { status: "skipped", id: entry.id, version: entry.version };
      await verifyLocal(entry, directory);
    }
  }
  // Only an accepted npm upload gets the long visibility window.
  const waitForNpm = entry.id === "npm" && !publishError;
  const attempts = waitForNpm ? 1 + NPM_VISIBILITY_MS / NPM_POLL_MS : VERIFY_ATTEMPTS;
  const deadline = Date.now() + NPM_VISIBILITY_MS;
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      if ((await inspectRegistry(entry, { token, fetchImpl, requireLatest })) === "matching")
        return { status: "published", id: entry.id, version: entry.version };
      lastError = undefined;
    } catch (error) {
      if (error instanceof BundleMismatch) throw error;
      lastError = error;
    }
    if (attempt + 1 === attempts) break;
    if (waitForNpm && attempt % 4 === 0)
      log(`npm accepted ${entry.name}@${entry.version}. Waiting for public verification.`);
    const delay = waitForNpm
      ? Math.min(NPM_POLL_MS, deadline - Date.now())
      : VERIFY_DELAY_MS * (attempt + 1);
    if (delay <= 0) break;
    await sleep(delay);
  }
  if (publishError)
    throw new Error(`Publication failed and could not be verified: ${publishError.message}`);
  throw new Error(
    `Publication could not be verified: ${lastError?.message ?? "version not visible"}`,
  );
}

export async function verifyPackages(entries, options = {}) {
  const results = [];
  for (const entry of entries)
    results.push({ id: entry.id, status: await inspectRegistry(entry, options) });
  return results;
}

export async function runCli({
  argv = process.argv,
  env = process.env,
  readBundleImpl,
  fetchImpl = globalThis.fetch,
  publishImpl,
  sleep,
  log = console.log,
} = {}) {
  const command = argv[2];
  if (command !== "publish" && command !== "verify")
    fail("Usage: registry-publication.mjs <publish|verify>");
  const { readBundle } = readBundleImpl
    ? { readBundle: readBundleImpl }
    : await import("./package-bundle.mjs");
  const directory = env.RELEASE_BUNDLE_DIR || "release";
  const manifest = await readBundle(directory, { tag: env.RELEASE_TAG, sha: env.RELEASE_SHA });
  if (!TARGETS.some((target) => target.id === env.RELEASE_TARGET))
    fail("RELEASE_TARGET must be npm or github");
  const selected = manifest.packages.filter((entry) => entry.id === env.RELEASE_TARGET);
  if (!selected.length) fail("No release package matches RELEASE_TARGET");
  const token = env.RELEASE_TARGET === "github" ? env.NODE_AUTH_TOKEN : undefined;
  for (const entry of selected) {
    const result =
      command === "verify"
        ? {
            status: await inspectRegistry(entry, {
              token,
              fetchImpl,
              requireLatest: entry.id === "npm" && env.RELEASE_DIST_TAG === "latest",
            }),
          }
        : await publishPackage(entry, {
            directory,
            token,
            fetchImpl,
            publishImpl,
            sleep,
            log,
            distTag: env.RELEASE_DIST_TAG || "latest",
            requireLatest: entry.id === "npm" && (env.RELEASE_DIST_TAG || "latest") === "latest",
          });
    if (command === "verify" && result.status !== "matching")
      fail(`Verification failed for ${entry.id}`);
    log(`${result.status} ${entry.id} ${entry.name}@${entry.version}`);
  }
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] || "")).href)
  runCli().catch((error) => {
    console.error(`Registry publication failed: ${error.message}`);
    process.exitCode = 1;
  });
