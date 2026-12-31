import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { TEST_COUNT_FILES, readStatedCounts } from "../update-test-count.mjs";
import { useQaTemp } from "./qa-temp.mjs";

useQaTemp();

const root = resolve(import.meta.dirname, "../..");
const script = "scripts/update-test-count.mjs";

/** A copy of the script beside its documents, each stating `stated`. */
function project(t, stated) {
  const directory = realpathSync(mkdtempSync(resolve(tmpdir(), "cowork-test-count-")));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const write = (file, text) => {
    mkdirSync(dirname(resolve(directory, file)), { recursive: true });
    writeFileSync(resolve(directory, file), text);
  };
  for (const file of TEST_COUNT_FILES) write(file, `Before · ${stated} automated tests · after\n`);
  mkdirSync(resolve(directory, "scripts/qa"), { recursive: true });
  for (const file of [script, "scripts/qa/qa-temp.mjs"]) {
    copyFileSync(resolve(root, file), resolve(directory, file));
  }
  return {
    write,
    read: (file) => readFileSync(resolve(directory, file), "utf8"),
    run: (...args) =>
      spawnSync(process.execPath, [script, ...args], { cwd: directory, encoding: "utf8" }),
  };
}

test("the check passes anywhere within the stated thousand", (t) => {
  const { run } = project(t, "26,000+");
  for (const count of [26_000, 26_371, 26_999]) {
    const result = run("--check", `--count=${count}`);
    assert.equal(result.status, 0, result.stderr);
  }
});

test("the check fails on a number that has fallen behind", (t) => {
  const { run } = project(t, "25,000+");
  const result = run("--check", "--count=26371");
  assert.equal(result.status, 1);
  for (const file of TEST_COUNT_FILES) {
    assert.ok(result.stderr.includes(`${file} says 25,000+, out of date`), result.stderr);
  }
});

test("the check fails on a number higher than reality", (t) => {
  const { run } = project(t, "27,000+");
  const result = run("--check", "--count=26999");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /README\.md says 27,000\+, more than there are: 26,999 tests/);
});

test("writing updates every place, up or down, and nothing around the number", (t) => {
  const { read, run } = project(t, "9,000+");
  for (const [count, expected] of [
    [26_371, "26,000+"],
    [8_100, "8,000+"],
  ]) {
    const result = run(`--count=${count}`);
    assert.equal(result.status, 0, result.stderr);
    for (const file of TEST_COUNT_FILES) {
      assert.equal(read(file), `Before · ${expected} automated tests · after\n`);
    }
  }
});

test("a place that no longer states the number fails both modes and changes no file", (t) => {
  const { read, run, write } = project(t, "25,000+");
  const missing = TEST_COUNT_FILES.at(-1);
  write(missing, "Many tests\n");
  for (const args of [["--check"], []]) {
    const result = run(...args, "--count=26371");
    assert.notEqual(result.status, 0);
    assert.ok(result.stderr.includes(`${missing} no longer says`), result.stderr);
  }
  assert.match(read(TEST_COUNT_FILES[0]), /25,000\+/);
});

test("a count that cannot be right is refused", (t) => {
  const { read, run } = project(t, "26,000+");
  for (const count of ["", "0", "999", "many", "26371.5"]) {
    assert.notEqual(run(`--count=${count}`).status, 0, `accepted "${count}"`);
  }
  assert.match(read("README.md"), /26,000\+/);
});

// Whether the number is right needs a full collection, which the weekly workflow does. This
// only stops an edit from dropping one of the places or changing one of them alone.
test("every place in this repository states the same number", () => {
  const stated = TEST_COUNT_FILES.flatMap((file) =>
    readStatedCounts(file, readFileSync(resolve(root, file), "utf8")),
  );
  assert.equal(new Set(stated).size, 1, `${TEST_COUNT_FILES.join(", ")} state ${stated}`);
});
