// Keeps AGENTS.md and docs/live-checks.md true: every repo path and npm script they name must exist.
//
// Agent instructions go stale quietly. A rule that points at a moved file or a renamed
// script still reads as authoritative, so an agent follows it into the wrong place. This
// check fails when one of them names something the repo no longer has. Plain Node ESM,
// no dependencies.
//
// What counts as a claim:
// - `npm run <name>` and `npm test` anywhere in the file: the script must be in package.json.
// - `node scripts/<file>` and `electron scripts/<file>` anywhere in the file: it must exist.
// - A code span (single backticks, outside fenced blocks) that looks like a repo path:
//   - rooted at a tracked top-level entry (`src/...`, `scripts/...`, `package.json`):
//     the path, file or directory must exist, unless git ignores it (build output);
//   - a bare source file name (`registry.ts`): some tracked file must have that name.
//     Data files such as `settings.json` are often written at runtime, so bare names
//     are only checked for code and style files;
//   - a glob (`src/**/__tests__`): it must match at least one file.
//   Spans with spaces, angle-bracket placeholders (`connectors/<service>-mcp`), URLs,
//   or a first segment that is not a tracked top-level entry (a runtime path such as
//   `.cowork/policy/**`) are not repo-path claims and are skipped.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** The files checked when none is named on the command line. */
export const RULES_FILES = ["AGENTS.md", "docs/live-checks.md"];

/** Bare names with these extensions are claims about source files in the repo. */
const SOURCE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".css",
]);

// A script name ends in a letter or digit, so a sentence's full stop is not part of it.
const NPM_SCRIPT_PATTERN =
  /\bnpm\s+run(?:\s+(?:-s|--silent))?\s+([A-Za-z0-9](?:[\w:.-]*[A-Za-z0-9])?)/g;
const NPM_TEST_PATTERN = /\bnpm\s+test\b/g;
const SCRIPT_COMMAND_PATTERN = /\b(?:node|electron)\s+(scripts\/[\w./-]+\.[cm]?js)\b/g;

/** Converts a glob with `*` and `**` into a RegExp over repo-relative paths. */
export function globToRegExp(glob) {
  let source = "";
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i];
    if (char === "*" && glob[i + 1] === "*") {
      const slashAfter = glob[i + 2] === "/";
      source += slashAfter ? "(?:.*/)?" : ".*";
      i += slashAfter ? 2 : 1;
    } else if (char === "*") {
      source += "[^/]*";
    } else {
      source += char.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  // A glob naming a directory also matches the files inside it.
  return new RegExp(`^${source}(?:/.*)?$`);
}

/** Each single-backtick code span outside fenced blocks, as `{ line, text }` (1-based). */
export function codeSpans(markdown) {
  const spans = [];
  let fenced = false;
  markdown.split("\n").forEach((rawLine, index) => {
    if (/^\s*(```|~~~)/.test(rawLine)) {
      fenced = !fenced;
      return;
    }
    if (fenced) return;
    for (const match of rawLine.matchAll(/(?<!`)`([^`\n]+)`(?!`)/g)) {
      spans.push({ line: index + 1, text: match[1].trim() });
    }
  });
  return spans;
}

/** Every npm script AGENTS.md runs, as `{ line, name }`. */
export function npmScriptReferences(markdown) {
  const references = [];
  markdown.split("\n").forEach((rawLine, index) => {
    for (const match of rawLine.matchAll(NPM_SCRIPT_PATTERN)) {
      references.push({ line: index + 1, name: match[1] });
    }
    for (const _ of rawLine.matchAll(NPM_TEST_PATTERN)) {
      references.push({ line: index + 1, name: "test" });
    }
  });
  return references;
}

/** Every repo script the file runs with node or electron, as `{ line, file }`. */
export function scriptCommandReferences(markdown) {
  return markdown.split("\n").flatMap((rawLine, index) =>
    [...rawLine.matchAll(SCRIPT_COMMAND_PATTERN)].map((match) => ({
      line: index + 1,
      file: match[1],
    })),
  );
}

/**
 * Classifies a code span. Returns null when it is not a repo-path claim, otherwise
 * `{ kind: "path" | "basename" | "glob", value }`.
 */
export function classifySpan(text, topLevelEntries) {
  if (!text || /\s/.test(text) || /[<>]/.test(text) || text.includes("://")) return null;
  if (/^[-$~@]/.test(text) || text.startsWith("/")) return null;
  const value = text.replace(/:\d+(?::\d+)?$/, "").replace(/^\.\//, "");
  if (value.includes("*")) {
    const first = value.split("/")[0];
    return topLevelEntries.has(first) ? { kind: "glob", value } : null;
  }
  const trimmed = value.replace(/\/+$/, "");
  const first = trimmed.split("/")[0];
  if (topLevelEntries.has(first)) return { kind: "path", value: trimmed };
  if (!trimmed.includes("/") && SOURCE_EXTENSIONS.has(path.extname(trimmed))) {
    return { kind: "basename", value: trimmed };
  }
  return null;
}

/**
 * Checks `markdown` against the repo. `files` lists repo-relative file paths (forward
 * slashes); `scripts` is package.json's scripts object; `exists(relativePath)` reports
 * whether a file or directory exists; `isIgnored(relativePath)` reports whether git
 * ignores it. Returns findings as `{ line, message }`.
 */
export function checkRules({ markdown, files, scripts, exists, isIgnored = () => false }) {
  const topLevelEntries = new Set(files.map((file) => file.split("/")[0]));
  const basenames = new Set(files.map((file) => file.split("/").pop()));
  const findings = [];

  for (const { line, name } of npmScriptReferences(markdown)) {
    if (!Object.hasOwn(scripts, name)) {
      findings.push({ line, message: `npm script "${name}" is not in package.json` });
    }
  }

  for (const { line, file } of scriptCommandReferences(markdown)) {
    if (!exists(file)) findings.push({ line, message: `script \`${file}\` does not exist` });
  }

  for (const span of codeSpans(markdown)) {
    const claim = classifySpan(span.text, topLevelEntries);
    if (!claim) continue;
    if (claim.kind === "path" && !exists(claim.value) && !isIgnored(claim.value)) {
      findings.push({ line: span.line, message: `path \`${claim.value}\` does not exist` });
    } else if (claim.kind === "basename" && !basenames.has(claim.value)) {
      findings.push({ line: span.line, message: `no file named \`${claim.value}\` in the repo` });
    } else if (claim.kind === "glob") {
      const pattern = globToRegExp(claim.value);
      if (!files.some((file) => pattern.test(file))) {
        findings.push({ line: span.line, message: `glob \`${claim.value}\` matches no file` });
      }
    }
  }
  return findings.sort((a, b) => a.line - b.line);
}

/** Tracked files plus untracked ones that are not ignored, repo-relative. */
export function repositoryFiles(repoRoot) {
  const output = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    { cwd: repoRoot, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );
  return output.split("\0").filter(Boolean);
}

/** True when git ignores `relativePath`, so it names build output or local state. */
export function isGitIgnored(repoRoot, relativePath) {
  try {
    execFileSync("git", ["check-ignore", "-q", "--no-index", relativePath], { cwd: repoRoot });
    return true;
  } catch {
    return false;
  }
}

export function checkRepository(repoRoot, rulesFile = "AGENTS.md") {
  const rulesPath = path.join(repoRoot, rulesFile);
  if (!existsSync(rulesPath)) {
    return [
      { line: 0, message: `${rulesFile} is missing; it holds the repo's agent instructions` },
    ];
  }
  const scripts = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8")).scripts;
  return checkRules({
    markdown: readFileSync(rulesPath, "utf8"),
    files: repositoryFiles(repoRoot),
    scripts: scripts ?? {},
    exists: (relativePath) => existsSync(path.join(repoRoot, relativePath)),
    isIgnored: (relativePath) => isGitIgnored(repoRoot, relativePath),
  });
}

function main() {
  const repoRoot = process.cwd();
  const named = process.argv.slice(2);
  const rulesFiles = named.length ? named : RULES_FILES;
  let stale = 0;
  for (const rulesFile of rulesFiles) {
    const findings = checkRepository(repoRoot, rulesFile);
    stale += findings.length;
    for (const { line, message } of findings) {
      console.error(`${rulesFile}:${line}: ${message}`);
    }
  }
  if (stale) {
    console.error(
      `[agent-rules] ${stale} stale reference(s). Fix the rule or the reference; ` +
        "write placeholders in angle brackets, for example `connectors/<service>-mcp`.",
    );
    process.exit(1);
  }
  console.log(`[agent-rules] every path and npm script in ${rulesFiles.join(" and ")} exists`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
