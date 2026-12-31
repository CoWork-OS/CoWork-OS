import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { QA_TEMP_NAME, qaTempFolder } from "./qa-temp.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
let base;
let checkout;
const git = (...args) => execFileSync("git", ["-C", checkout, ...args], { stdio: "ignore" });
const onMac = (repo) => qaTempFolder({ repo, platform: "darwin", ci: false });

beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "qa-temp-")));
  checkout = path.join(base, "projects", "checkout");
  fs.mkdirSync(checkout, { recursive: true });
  git("init", "-q");
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

test("a checkout and its worktrees share one folder beside the main checkout", () => {
  const expected = path.join(base, "projects", QA_TEMP_NAME);
  assert.equal(onMac(checkout), expected);
  assert.equal(fs.statSync(expected).mode & 0o777, 0o700);

  const identity = ["-c", "user.name=QA", "-c", "user.email=qa@example.invalid"];
  git(...identity, "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "start");
  const worktree = path.join(base, "elsewhere", "worktree");
  git("worktree", "add", "-q", "--detach", worktree);
  assert.equal(onMac(worktree), expected);
});

test("other systems, CI and a copy without git keep the system's folder", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  assert.equal(qaTempFolder({ repo: checkout, platform: "linux", ci: false }), os.tmpdir());
  assert.equal(qaTempFolder({ repo: checkout, platform: "darwin", ci: true }), os.tmpdir());
  assert.equal(warn.mock.callCount(), 0);
  assert.equal(onMac(path.join(base, "missing")), os.tmpdir());
  assert.match(warn.mock.calls[0].arguments[0], /system's temporary folder/);
  assert.equal(fs.existsSync(path.join(base, "projects", QA_TEMP_NAME)), false);
});

test("removes only old runs", () => {
  const folder = onMac(checkout);
  const old = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000);
  for (const name of ["cowork-old", "cowork-new", "other-old", "other-new"]) {
    fs.mkdirSync(path.join(folder, name));
    if (name.endsWith("old")) fs.utimesSync(path.join(folder, name), old, old);
  }
  onMac(checkout);
  assert.deepEqual(fs.readdirSync(folder).sort(), ["cowork-new", "other-new"]);
});

test("a git hook's GIT_DIR doesn't choose the folder", (t) => {
  const other = path.join(base, "hook", "other");
  execFileSync("git", ["init", "-q", other]);
  const before = process.env.GIT_DIR;
  t.after(() => {
    if (before === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = before;
  });
  process.env.GIT_DIR = path.join(other, ".git");
  assert.equal(onMac(checkout), path.join(base, "projects", QA_TEMP_NAME));
});

test("a folder that can't be used is left for the system's, with the reason", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const folder = onMac(checkout);
  // Root, as in some containers, may write anywhere.
  if (process.platform !== "win32" && process.getuid() !== 0) {
    fs.chmodSync(folder, 0o500);
    assert.equal(onMac(checkout), os.tmpdir());
    assert.match(warn.mock.calls.at(-1).arguments[0], /EACCES/);
    fs.chmodSync(folder, 0o700);
  }
  execFileSync("git", ["init", "-q", base]);
  assert.equal(onMac(checkout), os.tmpdir());
  assert.match(warn.mock.calls.at(-1).arguments[0], /inside another repository/);
});

test("every test and script with throwaway files uses the folder", () => {
  // These prepare and publish a release, which only CI does.
  const ciOnly = [
    "scripts/release/package-bundle.mjs",
    "scripts/release/registry-publication.mjs",
    "scripts/prepare_macos_signing_ci.mjs",
  ];
  const missing = ["scripts", "tests"]
    .flatMap((folder) =>
      fs
        .readdirSync(path.join(root, folder), { recursive: true })
        .map((name) => `${folder}/${name.replaceAll(path.sep, "/")}`),
    )
    .filter((name) => /\.(mjs|cjs)$/.test(name) && !/\/qa-temp\./.test(name))
    .filter((name) => !ciOnly.includes(name))
    .filter((name) => {
      const source = fs.readFileSync(path.join(root, name), "utf8");
      // A steps file (one with a default export) runs inside drive-desktop.mjs, which calls it.
      if (/^export default /m.test(source)) return false;
      const makesFolder = /mkdtemp/.test(source) && /\btmpdir\(\)/.test(source);
      return makesFolder && !/useQaTemp\(\);$/m.test(source);
    });
  assert.deepEqual(missing, [], "Call useQaTemp() from qa-temp.mjs before making a folder");
});

test("Vitest uses the folder, also on CI's Macs", () => {
  const config = fs.readFileSync(path.join(root, "vitest.config.mts"), "utf8");
  assert.match(config, /^useQaTemp\(\{ ci: false \}\);$/m);
});

test("no test names /tmp for its folder, which TMPDIR doesn't change", () => {
  const named = ["scripts", "src", "tests"]
    .flatMap((folder) =>
      fs
        .readdirSync(path.join(root, folder), { recursive: true })
        .map((name) => `${folder}/${name.replaceAll(path.sep, "/")}`),
    )
    .filter((name) => /\.test\.(ts|tsx|mjs|cjs)$/.test(name))
    .filter((name) =>
      /mkdtemp\w*\([^;]*?["'`]\/(?:private\/)?tmp\b/.test(
        fs.readFileSync(path.join(root, name), "utf8"),
      ),
    );
  assert.deepEqual(named, [], "Use os.tmpdir() in place of /tmp");
});
