// Keeps the rounded number of automated tests in the docs true: `npm run docs:test-count`
// counts the Vitest suite and rewrites every place that states it. The Test Count workflow
// runs it weekly, so pull requests that add tests don't need to touch the docs.
//
//   (no flag)    write the current number everywhere
//   --check      write nothing; fail if a stated number is too high or 1,000 or more behind
//   --print      print the exact count and stop
//   --count=<n>  use this count instead of collecting the tests
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { useQaTemp } from "./qa/qa-temp.mjs";

useQaTemp();

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Each of these says "<number>+ automated tests"; the script rewrites the number. */
export const TEST_COUNT_FILES = ["README.md", "docs/feature-tour.md", "docs/security-guide.md"];

const STATED_COUNT = /\b(\d[\d,]*)\+ automated tests\b/g;
const STEP = 1000;

const format = (count) => count.toLocaleString("en-US");

/** Rounded down, so the claim stays true while tests come and go and rarely needs a commit. */
export function roundTestCount(count) {
  const rounded = Math.floor(count / STEP) * STEP;
  if (!Number.isSafeInteger(count) || rounded === 0) {
    throw new Error(`Not a believable test count: ${count}`);
  }
  return rounded;
}

/** The numbers a file states. Throws when it states none, so that a place can't get lost. */
export function readStatedCounts(file, text) {
  const counts = [...text.matchAll(STATED_COUNT)].map(([, digits]) =>
    Number(digits.replaceAll(",", "")),
  );
  if (counts.length === 0) {
    throw new Error(
      `${file} no longer says "<number>+ automated tests". Put it back, or remove the file ` +
        "from TEST_COUNT_FILES in scripts/update-test-count.mjs.",
    );
  }
  return counts;
}

export function findTestCountProblems(texts, count) {
  const expected = roundTestCount(count);
  return Object.entries(texts).flatMap(([file, text]) =>
    readStatedCounts(file, text)
      .filter((stated) => stated !== expected)
      .map((stated) => {
        const reason = stated > count ? "more than there are" : "out of date";
        return `${file} says ${format(stated)}+, ${reason}: ${format(count)} tests, so ${format(expected)}+`;
      }),
  );
}

export function writeTestCount(text, count) {
  return text.replace(STATED_COUNT, `${format(roundTestCount(count))}+ automated tests`);
}

/**
 * Loads every test file without running the tests, so `it.each` rows and tests made in loops
 * count and skipped ones don't. Vitest's default static listing misses about a fifth of them.
 */
function collectTestCount() {
  const directory = mkdtempSync(join(tmpdir(), "cowork-test-count-"));
  try {
    const output = join(directory, "tests.json");
    const vitest = join(repoRoot, "node_modules/vitest/vitest.mjs");
    const { status, error } = spawnSync(
      process.execPath,
      [vitest, "list", "--no-static-parse", `--json=${output}`],
      // Test files may print while they load; keep stdout for this script's own answer.
      { cwd: repoRoot, stdio: ["ignore", 2, 2] },
    );
    if (error) throw error;
    // Vitest writes no file when a test file fails to load, even when it exits with 0.
    if (status !== 0) throw new Error(`vitest list failed with exit code ${status}`);
    return JSON.parse(readFileSync(output, "utf8")).length;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function main(args = process.argv.slice(2), root = repoRoot) {
  const countArg = args.find((arg) => arg.startsWith("--count="));
  const count = countArg ? Number(countArg.slice("--count=".length)) : collectTestCount();
  const rounded = roundTestCount(count);
  if (args.includes("--print")) {
    console.log(count);
    return;
  }

  const texts = Object.fromEntries(
    TEST_COUNT_FILES.map((file) => [file, readFileSync(resolve(root, file), "utf8")]),
  );
  const problems = findTestCountProblems(texts, count);
  if (args.includes("--check")) {
    if (problems.length) {
      console.error([...problems, "Run npm run docs:test-count."].join("\n"));
      process.exitCode = 1;
    } else console.log(`Stated test count is current: ${format(rounded)}+ (${format(count)}).`);
    return;
  }

  for (const [file, text] of Object.entries(texts)) {
    writeFileSync(resolve(root, file), writeTestCount(text, count));
  }
  console.log(`Stated test count: ${format(rounded)}+ (${format(count)}).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
