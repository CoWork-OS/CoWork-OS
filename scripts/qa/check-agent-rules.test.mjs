import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  RULES_FILES,
  checkRepository,
  checkRules,
  classifySpan,
  codeSpans,
  globToRegExp,
  npmScriptReferences,
} from "./check-agent-rules.mjs";
import { useQaTemp } from "./qa-temp.mjs";

useQaTemp();

const FILES = [
  "package.json",
  "src/electron/agent/tools/registry.ts",
  "src/electron/security/access-profile-paths.ts",
  "src/renderer/components/sidebar/SidebarNotices.tsx",
  "docs/sidebar-notices.md",
  "scripts/qa/check-agent-rules.mjs",
];
const SCRIPTS = { lint: "oxlint src", test: "vitest run", "type-check": "tsc --noEmit" };
const DIRECTORIES = new Set(["src", "src/electron", "src/electron/agent", "docs", "scripts"]);

const check = (markdown, options = {}) =>
  checkRules({
    markdown,
    files: FILES,
    scripts: SCRIPTS,
    exists: (relativePath) => FILES.includes(relativePath) || DIRECTORIES.has(relativePath),
    ...options,
  });

test("accepts paths, file names, globs and scripts that exist", () => {
  const markdown = [
    "Run `npm run lint`, then `npm test` and npm run -s type-check.",
    "The registry is `src/electron/agent/tools/registry.ts:42`; see `registry.ts`.",
    "Notices live in `src/renderer/components/sidebar/SidebarNotices.tsx` (`docs/sidebar-notices.md`).",
    "Tests sit in `src/**/registry.ts` and the folder `src/electron/agent/`.",
  ].join("\n");
  assert.deepEqual(check(markdown), []);
});

test("reports a missing path, file name, glob and npm script with their lines", () => {
  const markdown = [
    "Code runs through `src/electron/agent/sandbox/runner.ts`.",
    "Use `checkProjectAccess` from `project-access.ts`.",
    "Styles live in `src/**/*.module.css`.",
    "Then run `npm run lint:eslint`.",
  ].join("\n");
  assert.deepEqual(check(markdown), [
    { line: 1, message: "path `src/electron/agent/sandbox/runner.ts` does not exist" },
    { line: 2, message: "no file named `project-access.ts` in the repo" },
    { line: 3, message: "glob `src/**/*.module.css` matches no file" },
    { line: 4, message: 'npm script "lint:eslint" is not in package.json' },
  ]);
});

test("skips spans that are not claims about repo paths", () => {
  const markdown = [
    "Runtime state: `.cowork/policy/**`, `logs/dev-latest.log`, `~/Library/foo`, `/tmp/x`.",
    "Placeholders: `connectors/<service>-mcp/src/index.ts`; prose: `snake_case`, `safeStorage`.",
    "Commands with spaces: `git add src/missing.ts`; URLs: `https://example.com/a/b`.",
    "Runtime data files: `session-settings.json`.",
  ].join("\n");
  assert.deepEqual(check(markdown), []);
});

test("does not read paths inside fenced blocks but does read npm scripts there", () => {
  const markdown = ["```", "tools/missing.ts   # tree diagram", "npm run nope", "```"].join("\n");
  assert.deepEqual(check(markdown), [
    { line: 3, message: 'npm script "nope" is not in package.json' },
  ]);
  assert.deepEqual(codeSpans("```\n`src/x.ts`\n```\n`src/y.ts`"), [{ line: 4, text: "src/y.ts" }]);
});

test("reports a missing script run with node or electron, also in a fenced block", () => {
  const markdown = [
    "Run `node scripts/qa/check-agent-rules.mjs AGENTS.md`, then `node scripts/gone.mjs --flag`.",
    "```bash",
    "npx electron scripts/qa/gone.cjs",
    "```",
  ].join("\n");
  assert.deepEqual(check(markdown), [
    { line: 1, message: "script `scripts/gone.mjs` does not exist" },
    { line: 3, message: "script `scripts/qa/gone.cjs` does not exist" },
  ]);
});

test("checks AGENTS.md and the live checks guide by default", () => {
  assert.deepEqual(RULES_FILES, ["AGENTS.md", "docs/live-checks.md"]);
});

test("treats git-ignored paths as build output, not stale claims", () => {
  const markdown = "Helpers are copied to `scripts/generated/helper`.";
  assert.equal(check(markdown).length, 1);
  assert.deepEqual(check(markdown, { isIgnored: (p) => p.startsWith("scripts/generated") }), []);
});

test("classifies spans and expands globs", () => {
  const top = new Set(["src", "package.json"]);
  assert.deepEqual(classifySpan("package.json", top), { kind: "path", value: "package.json" });
  assert.deepEqual(classifySpan("./src/a.ts:10:2", top), { kind: "path", value: "src/a.ts" });
  assert.deepEqual(classifySpan("a.tsx", top), { kind: "basename", value: "a.tsx" });
  assert.equal(classifySpan("settings.json", top), null);
  assert.equal(classifySpan("lib/a.ts", top), null);
  assert.ok(globToRegExp("src/**/__tests__").test("src/a/b/__tests__/x.test.ts"));
  assert.ok(globToRegExp("src/*.ts").test("src/a.ts"));
  assert.ok(!globToRegExp("src/*.ts").test("src/a/b.ts"));
  assert.deepEqual(
    npmScriptReferences("npm run a && npm run --silent b:c\nnpm test").map((r) => r.name),
    ["a", "b:c", "test"],
  );
});

test("checks a real repository through git, and fails when AGENTS.md is missing", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "agent-rules-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    writeFileSync(path.join(root, ".gitignore"), "out/\n");
    writeFileSync(path.join(root, "package.json"), JSON.stringify({ scripts: { lint: "x" } }));
    mkdirSync(path.join(root, "src"));
    writeFileSync(path.join(root, "src", "main.ts"), "export {};\n");
    assert.match(checkRepository(root)[0].message, /AGENTS\.md is missing/);

    writeFileSync(
      path.join(root, "AGENTS.md"),
      "Run `npm run lint`. Entry: `src/main.ts`. Output: `out/app.js`. Old: `src/gone.ts`.\n",
    );
    assert.deepEqual(checkRepository(root), [
      { line: 1, message: "path `src/gone.ts` does not exist" },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
