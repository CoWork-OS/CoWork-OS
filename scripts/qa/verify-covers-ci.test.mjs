// `npm run verify` is the local gate that should pass whenever CI will. These tests fail
// when CI gains a check that verify does not run, or a tsconfig that type-check skips, so
// the two cannot drift apart silently. A CI step that cannot run locally goes in CI_ONLY
// with the reason.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { load } from "js-yaml";
import { globToRegExp } from "./check-agent-rules.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const scripts = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8")).scripts;
/** Both the PR checks and the platform jobs on main are covered locally. */
const workflows = ["ci.yml", "macos-tests.yml"].map((name) =>
  load(readFileSync(path.join(repoRoot, ".github/workflows", name), "utf8")),
);

test("pull requests keep Linux checks and reserve desktop builds for main or manual runs", () => {
  const [ci, mac] = workflows;
  assert.ok(ci.on.pull_request);
  assert.equal(ci.jobs.build.if, "github.event_name != 'pull_request'");
  assert.match(ci.jobs.test["runs-on"], /^ubuntu-/);
  assert.equal(mac.on.pull_request, undefined);
  for (const workflow of workflows) {
    assert.deepEqual(workflow.on.push.branches, ["main"]);
    assert.ok(Object.hasOwn(workflow.on, "workflow_dispatch"));
  }
  const smoke = load(
    readFileSync(path.join(repoRoot, ".github/workflows/secrets-upgrade-smoke.yml"), "utf8"),
  );
  const targets = smoke.jobs.upgrade.strategy.matrix.id;
  const lists = targets.match(/github\.event_name == 'pull_request'\s+&& '([^']+)'\s+\|\| '([^']+)'/);
  assert.ok(lists, "upgrade matrix should distinguish pull requests from manual runs");
  const linux = ["linux-secret-service", "linux-no-keyring"];
  assert.deepEqual(JSON.parse(lists[1]).sort(), linux.toSorted());
  assert.deepEqual(JSON.parse(lists[2]).sort(), [...linux, "macos-app", "windows-installer"].sort());
});

/** CI steps that prepare the runner rather than check the code. */
const SETUP_PATTERNS = [
  /^npm ci\b/,
  /^npm rebuild\b/,
  /^node node_modules\/electron\/install\.js$/,
  /playwright install chromium/,
  /^python -m pip install\b/,
  /^sudo apt-get\b/,
  /^sudo rm -f \/etc\/apt\/sources\.list\.d\//,
  /^sudo dpkg --install\b/,
  /^echo\b/,
  /^npm run numbat:build$/,
  /^node scripts\/build_numbat_runtime\.mjs --verify-only$/,
];

/** Multi-line CI scripts, matched on their first line, that are runner plumbing. */
const SETUP_BLOCK_PATTERNS = [
  /^set -euo pipefail$/, // gitleaks install and commit-range resolution
  /^if \[ "\$\{\{ github\.event_name \}\}"/, // job gating
  /^# A download that stops sending data/, // apt mirror retries
];

/** CI checks that cannot run in `npm run verify`, and why. */
const CI_ONLY = new Map([
  [
    "npm run qa:eval:enforce-regressions",
    "reads the pull request title and body from the CI event payload",
  ],
  [
    "npm run qa:fix-has-test -- --base HEAD^1",
    "compares a pull request with its base; run `npm run qa:fix-has-test` on a branch",
  ],
  [
    "npm run qa:harness",
    "needs the sqlite3 CLI and a native better-sqlite3 rebuild; its test files also run in `npm test`",
  ],
  [
    'gitleaks git --no-banner --redact --log-opts="${{ steps.range.outputs.log_opts }}"',
    "the pre-commit hook already scans staged changes with gitleaks",
  ],
  [
    "npm run build",
    "the release build; verify runs its type checks (type-check), bundle gates (build:react, " +
      "build:web) and connector builds, and skips only the native helpers and packaging prep",
  ],
  ["npm run build:location-helper-macos", "compiles Swift, which needs macOS"],
  [
    "node scripts/build-native-session-probe.mjs electron",
    "compiles Objective-C, which needs macOS",
  ],
]);

function ciCommands() {
  const commands = [];
  for (const [jobId, job] of workflows.flatMap(({ jobs }) => Object.entries(jobs))) {
    for (const step of job.steps ?? []) {
      if (typeof step.run !== "string") continue;
      const lines = step.run
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      if (SETUP_BLOCK_PATTERNS.some((pattern) => pattern.test(lines[0]))) continue;
      for (const line of lines) {
        if (!SETUP_PATTERNS.some((pattern) => pattern.test(line))) {
          commands.push({ jobId, step: step.name ?? line, command: line });
        }
      }
    }
  }
  return commands;
}

/** npm scripts that `npm run <root>` runs, directly or through other scripts. */
function reachableScripts(root) {
  const seen = new Set();
  const visit = (name) => {
    if (seen.has(name) || !Object.hasOwn(scripts, name)) return;
    seen.add(name);
    const body = scripts[name];
    for (const match of body.matchAll(/\bnpm\s+run(?:\s+(?:-s|--silent))?\s+([\w:.-]+)/g)) {
      visit(match[1]);
    }
    if (/\bnpm\s+test\b/.test(body)) visit("test");
  };
  visit(root);
  return seen;
}

/** The file globs `npm run test:node` hands to `node --test`, braces expanded. */
function nodeTestGlobs() {
  const globs = [];
  for (const [, quoted] of scripts["test:node"].matchAll(/"([^"]+)"/g)) {
    const brace = quoted.match(/\{([^}]+)\}/);
    if (!brace) globs.push(quoted);
    else for (const option of brace[1].split(",")) globs.push(quoted.replace(brace[0], option));
  }
  return globs.map(globToRegExp);
}

function isCovered(command, reachable, depth = 0) {
  const npmRun = command.match(/^npm run (?:-s |--silent )?([\w:.-]+)$/);
  if (npmRun) {
    if (reachable.has(npmRun[1])) return true;
    // A script verify never names can still be covered by what it runs, such as a
    // node:test file that `test:node` already picks up.
    const body = scripts[npmRun[1]];
    return (
      body !== undefined &&
      depth < 5 &&
      body.split("&&").every((part) => isCovered(part.trim(), reachable, depth + 1))
    );
  }
  if (command === "npm test" || command.startsWith("npx vitest run")) return reachable.has("test");
  if (command.startsWith("node --test ")) {
    if (!reachable.has("test:node")) return false;
    const globs = nodeTestGlobs();
    return command
      .slice("node --test ".length)
      .split(/\s+/)
      .every((file) => globs.some((glob) => glob.test(file.replaceAll("*", "x"))));
  }
  if (command.startsWith("node ")) {
    return [...reachable].some((name) => scripts[name].includes(command));
  }
  return false;
}

test("npm run verify runs every check CI runs, apart from the listed CI-only ones", () => {
  const reachable = reachableScripts("verify");
  assert.ok(reachable.size > 1, "package.json must define a verify script that runs checks");
  const missing = ciCommands().filter(
    ({ command }) => !CI_ONLY.has(command) && !isCovered(command, reachable),
  );
  assert.deepEqual(
    missing.map(({ jobId, step, command }) => `${jobId} / ${step}: ${command}`),
    [],
    "Add these CI checks to `npm run verify`, or to CI_ONLY in this test with the reason " +
      "they cannot run locally.",
  );
});

test("every CI-only entry still exists in a CI workflow", () => {
  const commands = new Set(ciCommands().map(({ command }) => command));
  for (const command of CI_ONLY.keys()) {
    assert.ok(commands.has(command), `CI_ONLY lists \`${command}\`, which CI no longer runs`);
  }
});

test("npm run type-check covers every root tsconfig", () => {
  const configs = readdirSync(repoRoot).filter((name) => /^tsconfig(\..+)?\.json$/.test(name));
  assert.ok(configs.includes("tsconfig.electron.json"));
  const typeCheck = scripts["type-check"];
  for (const config of configs) {
    const covered =
      config === "tsconfig.json"
        ? /tsc --noEmit(?! -p)/.test(typeCheck)
        : typeCheck.includes(`-p ${config}`);
    assert.ok(covered, `type-check does not run tsc on ${config}`);
  }
});
