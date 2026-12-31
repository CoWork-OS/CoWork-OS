import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  checkRepository,
  findIdiomMatches,
  matchesIdiom,
} from "./check-path-containment-idiom.mjs";
import { useQaTemp } from "./qa-temp.mjs";

useQaTemp();

// Positive samples are assembled at run time so this file does not trip the check it tests.
const prefixCheck = (receiver, quote, padding = "") =>
  `${receiver}.startsWith(${padding}${quote}..${quote}${padding})`;

test("matches a two-dot prefix check in every quote style", () => {
  for (const quote of ['"', "'", "`"]) {
    assert.equal(matchesIdiom(prefixCheck("rel", quote)), true, `quote ${quote}`);
    assert.equal(matchesIdiom(prefixCheck("x", quote, " ")), true, `padded quote ${quote}`);
  }
  assert.equal(
    matchesIdiom(
      `return relative === "" || (!${prefixCheck("relative", '"')} && !path.isAbsolute(relative));`,
    ),
    true,
  );
});

test("ignores prefix checks that name a separator or more dots", () => {
  for (const sample of [
    "rel.startsWith(`..${path.sep}`)",
    'rel.startsWith("../")',
    'rel.startsWith("...")',
    'rel.startsWith("..\'")',
    "rel.startsWith(prefix)",
    "relativePathEscapes(rel)",
    'rel === ".."',
  ]) {
    assert.equal(matchesIdiom(sample), false, sample);
  }
});

test("reports each matching line once with its 1-based number", () => {
  const source = [
    "const relative = path.relative(root, target);",
    `if (${prefixCheck("relative", '"')} || ${prefixCheck("relative", "'")}) return;`,
    "return relative;",
    `const shown = ${prefixCheck("label", "`")} ? file : label;`,
  ].join("\n");
  assert.deepEqual(
    findIdiomMatches(source).map((match) => match.line),
    [2, 4],
  );
  assert.equal(findIdiomMatches(source)[1].text, source.split("\n")[3]);
});

test("the check and this test do not match themselves", () => {
  for (const file of [
    "./check-path-containment-idiom.mjs",
    "./check-path-containment-idiom.test.mjs",
  ]) {
    assert.equal(matchesIdiom(readFileSync(new URL(file, import.meta.url), "utf8")), false, file);
  }
});

test("scans src, scripts and connector sources but skips dependencies and builds", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "path-containment-idiom-"));
  try {
    const write = (relativeFile, content) => {
      const file = path.join(root, relativeFile);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, content);
    };
    const offending = `export const inside = !${prefixCheck("rel", '"')};\n`;
    write("src/electron/a.ts", offending);
    write("scripts/qa/b.mjs", `\n${offending}`);
    write("connectors/demo-mcp/src/index.ts", offending);
    write("src/node_modules/pkg/index.js", offending);
    write("src/dist/out.js", offending);
    write("connectors/demo-mcp/dist/index.js", offending);
    write("docs/notes.ts", offending);
    write("src/electron/notes.md", offending);
    write("src/electron/clean.ts", "export const inside = !relativePathEscapes(rel);\n");

    assert.deepEqual(
      checkRepository(root)
        .map((finding) => `${finding.file}:${finding.line}`)
        .sort(),
      ["connectors/demo-mcp/src/index.ts:1", "scripts/qa/b.mjs:2", "src/electron/a.ts:1"],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
