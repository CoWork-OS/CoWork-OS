// Bans hand-written path containment checks that test for a bare two-dot prefix.
//
// After `path.relative(parent, child)`, a prefix test for two dots treats a child named
// `..env` or `..cache` as if it left the parent: a deny rule or protected location then lets
// the write through, and an allow check refuses a legitimate file. The shared helpers in
// src/electron/utils/path-containment.ts get this right; this check keeps the idiom from
// coming back. Plain Node ESM, no dependencies.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * A `startsWith` call whose only argument is a two-dot string literal in any quote style.
 * The source of this literal does not match itself, so this file needs no exemption.
 */
export const IDIOM_PATTERN = /startsWith\(\s*(["'`])\.\.\1\s*\)/;

export const FIX_HINT =
  "Use relativePathEscapes, isPathInside or isPathStrictlyInside from " +
  "src/electron/utils/path-containment.ts: a two-dot prefix test treats " +
  "a child named `..env` as outside its parent.";

const SCANNED_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
const SKIPPED_DIRECTORIES = new Set(["node_modules", "dist", ".git"]);

/** True when `source` contains the banned idiom. */
export function matchesIdiom(source) {
  return IDIOM_PATTERN.test(source);
}

/** Every line of `source` where the idiom starts, as `{ line, text }` (1-based, trimmed). */
export function findIdiomMatches(source) {
  const lines = source.split("\n");
  const seen = new Set();
  const matches = [];
  for (const match of source.matchAll(new RegExp(IDIOM_PATTERN.source, "g"))) {
    const line = source.slice(0, match.index).split("\n").length;
    if (seen.has(line)) continue;
    seen.add(line);
    matches.push({ line, text: lines[line - 1].trim() });
  }
  return matches;
}

function directoryEntries(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function* sourceFiles(dir) {
  for (const entry of directoryEntries(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name)) yield* sourceFiles(full);
    } else if (entry.isFile() && SCANNED_EXTENSIONS.has(path.extname(entry.name))) {
      yield full;
    }
  }
}

/** src/, scripts/ and each connectors/<name>/src that exists under `repoRoot`. */
export function scanRoots(repoRoot) {
  const roots = [path.join(repoRoot, "src"), path.join(repoRoot, "scripts")];
  const connectorsDir = path.join(repoRoot, "connectors");
  for (const entry of directoryEntries(connectorsDir)) {
    if (entry.isDirectory()) roots.push(path.join(connectorsDir, entry.name, "src"));
  }
  return roots.filter((root) => existsSync(root));
}

/** Every use of the idiom under `repoRoot`, as `{ file, line, text }` with repo-relative paths. */
export function checkRepository(repoRoot) {
  const findings = [];
  for (const root of scanRoots(repoRoot)) {
    for (const file of sourceFiles(root)) {
      const relativeFile = path.relative(repoRoot, file).split(path.sep).join("/");
      const source = readFileSync(file, "utf8");
      if (!matchesIdiom(source)) continue;
      for (const match of findIdiomMatches(source)) findings.push({ file: relativeFile, ...match });
    }
  }
  return findings;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const findings = checkRepository(path.resolve(import.meta.dirname, "../.."));
  for (const finding of findings) console.error(`${finding.file}:${finding.line}: ${finding.text}`);
  if (findings.length > 0) {
    console.error(`\n[path-containment] ${findings.length} banned prefix check(s). ${FIX_HINT}`);
    process.exit(1);
  }
  console.log("[path-containment] no hand-written two-dot prefix checks");
}
