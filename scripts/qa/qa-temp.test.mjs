import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { QA_TEMP_NAME, qaTempFolder } from "./qa-temp.mjs";

const qa = fileURLToPath(new URL("./", import.meta.url));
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
  for (const name of ["cowork-old", "cowork-new", "other-old"]) {
    fs.mkdirSync(path.join(folder, name));
    if (name.endsWith("old")) fs.utimesSync(path.join(folder, name), old, old);
  }
  onMac(checkout);
  assert.deepEqual(fs.readdirSync(folder).sort(), ["cowork-new", "other-old"]);
});

test("every script with throwaway files uses the folder", () => {
  const scripts = path.dirname(qa.replace(/\/$/, ""));
  const missing = fs
    .readdirSync(scripts, { recursive: true })
    .map((name) => name.replaceAll(path.sep, "/"))
    .filter((name) => /^(qa\/.*|[^/]*smoke[^/]*)\.(mjs|cjs)$/.test(name))
    .filter((name) => !name.includes(".test.") && name !== "qa/qa-temp.mjs")
    .filter((name) => {
      const source = fs.readFileSync(path.join(scripts, name), "utf8");
      // A steps file (one with a default export) runs inside drive-desktop.mjs, which calls it.
      if (/^export default /m.test(source)) return false;
      const makesFolder = /mkdtemp/.test(source) && /\btmpdir\(\)/.test(source);
      return makesFolder && !/useQaTemp\(\);$/m.test(source);
    });
  assert.deepEqual(missing, [], "Call useQaTemp() from qa-temp.mjs before making a folder");
});
