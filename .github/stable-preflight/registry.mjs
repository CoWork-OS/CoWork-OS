import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const { PACKAGE_NAMES, REGISTRIES, readBundle, validatePackageTarball } = await import(
  pathToFileURL(join(root, "scripts/release/package-bundle.mjs")).href
);
const packageFile = join(root, "package.json");
const original = readFileSync(packageFile, "utf8");
const pkg = JSON.parse(original);
const version = process.env.STABLE_VERSION;
const sourceSha = process.env.STABLE_SOURCE;
const tag = process.env.RELEASE_TAG;
const directory = resolve(process.env.RELEASE_BUNDLE_DIR);
assert.equal(pkg.name, PACKAGE_NAMES.npm);
assert.equal(pkg.version, version);
assert.equal(tag, `v${version}`);
assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), sourceSha);
mkdirSync(directory);

const packages = [];
try {
  for (const id of ["npm", "github"]) {
    const name = PACKAGE_NAMES[id];
    if (id === "github") {
      writeFileSync(packageFile, `${JSON.stringify({ ...pkg, name }, null, 2)}\n`);
    }
    const stdout = execFileSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", directory], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 4 * 1024 * 1024,
    });
    const [result] = JSON.parse(stdout);
    assert.match(result.filename, /^[A-Za-z0-9._@+-]+\.tgz$/);
    assert(!result.filename.includes(".."));
    const { size, integrity } = validatePackageTarball(join(directory, result.filename), {
      name,
      version,
    });
    assert.equal(result.size, size);
    assert.equal(result.integrity, integrity);
    packages.push({
      id,
      name,
      registry: REGISTRIES[id],
      version,
      filename: result.filename,
      size,
      integrity,
    });
  }
} finally {
  writeFileSync(packageFile, original);
}

const manifest = {
  schemaVersion: 1,
  tag,
  version,
  sourceSha,
  sourceRunId: Number(process.env.GITHUB_RUN_ID),
  sourceRunAttempt: Number(process.env.GITHUB_RUN_ATTEMPT),
  packages,
};
writeFileSync(join(directory, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
readBundle(directory, { tag, sha: sourceSha });
