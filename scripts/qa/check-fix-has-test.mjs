// A fix must come with a test that fails without it. Lint and types can't see most bugs; a test
// that has been seen to fail is what keeps one from coming back.
//
//   node scripts/qa/check-fix-has-test.mjs            in CI, on a pull request
//   node scripts/qa/check-fix-has-test.mjs --base origin/main   on your own branch
//
// It puts the old code back in a temporary worktree, next to the new tests, and runs those tests.
// When a test isn't possible, write "No regression test: <reason>" in the pull request or a commit.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { useQaTemp } from "./qa-temp.mjs";

const TEST_FILE = /(?:\.test\.[cm]?[jt]sx?|\/__tests__\/.*|^tests\/.*)$/;
const RUNNABLE = /\.test\.[cm]?[jt]sx?$/;
const NODE_TEST = /\.test\.[cm]js$/;
const CODE = /^(?:src|scripts|bin|connectors|resources|\.github\/workflows)\//;
const DOCS = /\.(?:md|png|jpe?g|svg|gif|txt)$/;
/** A new or stricter rule guards against the bug as well as a test does. */
const RULE = /^(?:scripts\/qa\/guardrails\/.*-rules\.mjs|\.oxlintrc\.json|eslint\..*\.mjs|tsconfig.*\.json)$/;
const WAIVER = /^\s*(?:[-*]\s*)?No regression test:\s*(\S.{9,})$/im;

export function waiverReason(text) {
  return WAIVER.exec(text)?.[1].trim();
}

export function isFix(title) {
  return /^fix(?:\([^)]*\))?!?:/i.test(title);
}

/** Sorts `git diff --name-status` lines into the code that changed and the tests that check it. */
export function sortChanges(lines) {
  const code = [];
  const tests = [];
  let rules = false;
  for (const line of lines) {
    const [status, ...names] = line.split("\t");
    const file = names.at(-1);
    if (!file) continue;
    if (TEST_FILE.test(file)) {
      if (RUNNABLE.test(file) && status[0] !== "D") tests.push(file);
      continue;
    }
    if (RULE.test(file)) rules = true;
    else if (CODE.test(file) && !DOCS.test(file)) {
      code.push({ file, before: status[0] === "A" ? undefined : names[0] });
    }
  }
  return { code, tests, rules };
}

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** True when the tests fail with the old code, so they would have caught the bug. */
export function testsFailWithoutFix(root, base, { code, tests }) {
  useQaTemp();
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), "fix-has-test-")));
  const copy = path.join(folder, "repository");
  git(root, "worktree", "add", "--detach", "--quiet", copy, "HEAD");
  try {
    symlinkSync(realpathSync(path.join(root, "node_modules")), path.join(copy, "node_modules"));
    for (const { file, before } of code) {
      rmSync(path.join(copy, file), { force: true });
      if (before) git(copy, "checkout", base, "--", before);
    }
    const run = (command, args) =>
      spawnSync(process.execPath, [command, ...args].filter(Boolean), {
        cwd: copy,
        stdio: "inherit",
        env: { ...process.env, NODE_TEST_CONTEXT: undefined },
      }).status !== 0;
    const nodeTests = tests.filter((file) => NODE_TEST.test(file));
    const others = tests.filter((file) => !NODE_TEST.test(file));
    const failed = [
      nodeTests.length > 0 && run("--test", nodeTests),
      others.length > 0 && run("node_modules/vitest/vitest.mjs", ["run", ...others]),
    ];
    return failed.includes(true);
  } finally {
    git(root, "worktree", "remove", "--force", copy);
    rmSync(folder, { recursive: true, force: true });
  }
}

export function check({ root, base, title, body }) {
  if (!isFix(title)) return { ok: true, message: "Not a fix, so no regression test is needed." };
  const mergeBase = git(root, "merge-base", base, "HEAD");
  const messages = git(root, "log", "--format=%B", `${mergeBase}..HEAD`);
  const reason = waiverReason(`${body}\n${messages}`);
  if (reason) return { ok: true, message: `No regression test, by choice: ${reason}` };

  const lines = git(root, "diff", "--name-status", "-M", mergeBase, "HEAD").split("\n");
  const changes = sortChanges(lines);
  if (changes.code.length === 0) return { ok: true, message: "No code changed." };
  if (changes.rules) return { ok: true, message: "This fix changes a rule that guards against it." };
  const help =
    'Add a test that fails without the fix, or write "No regression test: <reason>" in the pull request or a commit.';
  if (changes.tests.length === 0) {
    return { ok: false, message: `This fix changes code but no test. ${help}` };
  }
  return testsFailWithoutFix(root, mergeBase, changes)
    ? { ok: true, message: "The tests fail without the fix, as they should." }
    : { ok: false, message: `The changed tests also pass without the fix. ${help}` };
}

if (import.meta.main) {
  const root = path.resolve(import.meta.dirname, "../..");
  const eventFile = process.env.GITHUB_EVENT_PATH;
  const pull =
    eventFile && existsSync(eventFile)
      ? JSON.parse(readFileSync(eventFile, "utf8")).pull_request
      : undefined;
  const flag = process.argv.indexOf("--base");
  const base = flag > 0 ? process.argv[flag + 1] : (pull?.base.sha ?? "origin/main");
  const title = pull?.title ?? git(root, "log", "-1", "--format=%s");
  const { ok, message } = check({ root, base, title, body: pull?.body ?? "" });
  console[ok ? "log" : "error"](`\n[fix-has-test] ${message}`);
  process.exit(ok ? 0 : 1);
}
