import * as buildRules from "./build-rules.mjs";
import * as codeRules from "./code-rules.mjs";
import * as scriptRules from "./script-rules.mjs";
import * as styleRules from "./style-rules.mjs";
import { SourceTree } from "./source-tree.mjs";

export const RULES = [codeRules, styleRules, buildRules, scriptRules].flatMap((group) =>
  Object.values(group),
);

/** Runs `rules` on the repository at `root`. */
export function runRules(root, rules = RULES) {
  const tree = new SourceTree(root);
  return rules.map((rule) => ({ rule, ...rule.run(tree) }));
}

/** `{ rule: { file: count } }`, without line numbers so that unrelated edits don't change it. */
export function countFindings(results) {
  const counts = {};
  for (const { rule, findings } of results) {
    if (findings.length === 0) continue;
    const files = (counts[rule.id] = {});
    for (const { file } of [...findings].sort((a, b) => (a.file < b.file ? -1 : 1))) {
      files[file] = (files[file] ?? 0) + 1;
    }
  }
  return counts;
}

/** Compares today's findings with the accepted ones. */
export function compare(results, baseline) {
  const counts = countFindings(results);
  const added = [];
  const fixed = [];
  for (const { rule, findings } of results) {
    const before = baseline[rule.id] ?? {};
    const now = counts[rule.id] ?? {};
    for (const file of new Set([...Object.keys(before), ...Object.keys(now)])) {
      const difference = (now[file] ?? 0) - (before[file] ?? 0);
      if (difference > 0) {
        const inFile = findings.filter((finding) => finding.file === file);
        added.push({ rule, file, difference, findings: inFile });
      } else if (difference < 0) {
        fixed.push({ rule, file, difference });
      }
    }
  }
  return { added, fixed };
}

/** Rules with more findings than before in total. Moving code to another file adds none. */
export function grownRules(results, baseline) {
  const sum = (files) => Object.values(files ?? {}).reduce((total, count) => total + count, 0);
  const counts = countFindings(results);
  return results
    .map(({ rule }) => rule.id)
    .filter((id) => sum(counts[id]) > sum(baseline[id]));
}
