import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { check, isFix, sortChanges, waiverReason } from "./check-fix-has-test.mjs";
import { useQaTemp } from "./qa-temp.mjs";

useQaTemp();

/** A repository with a bug on `main` and `files` on top of it. */
function withFix(files, run, message = "fix: add numbers") {
  const root = mkdtempSync(path.join(os.tmpdir(), "fix-has-test-repo-"));
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root });
  const write = (entries) => {
    for (const [file, text] of Object.entries(entries)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    }
    git("add", "scripts");
  };
  try {
    git("init", "--quiet", "--initial-branch=main");
    mkdirSync(path.join(root, "node_modules"));
    write({ "scripts/add.mjs": "export const add = (a, b) => a - b;\n" });
    git("commit", "--quiet", "--no-verify", "-m", "start");
    git("switch", "--quiet", "-c", "work");
    write(files);
    git("commit", "--quiet", "--no-verify", "-m", message);
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const fixed = { "scripts/add.mjs": "export const add = (a, b) => a + b;\n" };
const testing = (a, b, sum) => ({
  "scripts/add.test.mjs": `import assert from "node:assert";import { test } from "node:test";import { add } from "./add.mjs";test("adds", () => assert.equal(add(${a}, ${b}), ${sum}));\n`,
});
const ask = (root, title = "fix: add numbers", body = "") => check({ root, base: "main", title, body });

test("accepts a test that fails with the old code", () =>
  withFix({ ...fixed, ...testing(1, 2, 3) }, (root) => assert.equal(ask(root).ok, true)));

test("refuses a test that also passes with the old code", () =>
  withFix({ ...fixed, ...testing(1, 0, 1) }, (root) => {
    const { ok, message } = ask(root);
    assert.equal(ok, false);
    assert.match(message, /also pass without the fix/);
  }));

test("refuses a fix without a test, unless a reason is given", () => {
  withFix(fixed, (root) => {
    assert.equal(ask(root).ok, false);
    assert.equal(ask(root, "feat: add numbers").ok, true);
    assert.equal(ask(root, undefined, "No regression test: only seen on real hardware").ok, true);
  });
  withFix(
    fixed,
    (root) => assert.equal(ask(root).ok, true),
    "fix: add numbers\n\nNo regression test: only seen on real hardware",
  );
});

test("reads titles, reasons and changed files", () => {
  for (const title of ["fix: a", "fix(ui): a", "fix(ui)!: a"]) assert.equal(isFix(title), true, title);
  for (const title of ["feat: a", "fixes a thing", "refactor: fix a"]) assert.equal(isFix(title), false, title);
  assert.equal(waiverReason("No regression test: needs a real display"), "needs a real display");
  assert.equal(waiverReason("No regression test: no"), undefined);
  assert.deepEqual(
    sortChanges([
      "M\tsrc/a.ts",
      "A\tsrc/b.ts",
      "R090\tsrc/old.ts\tsrc/new.ts",
      "M\tsrc/__tests__/a.test.ts",
      "M\tsrc/__tests__/helper.ts",
      "D\tsrc/__tests__/gone.test.ts",
      "M\tdocs/a.md",
      "M\tresources/skills/a/SKILL.md",
    ]),
    {
      code: [
        { file: "src/a.ts", before: "src/a.ts" },
        { file: "src/b.ts", before: undefined },
        { file: "src/new.ts", before: "src/old.ts" },
      ],
      tests: ["src/__tests__/a.test.ts"],
      rules: false,
    },
  );
});
