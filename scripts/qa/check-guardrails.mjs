// Checks that keep past classes of bug from coming back. See docs/guardrails.md.
//
//   npm run lint:guardrails                 fail on anything new
//   npm run lint:guardrails -- --update     record fixes and moved code (never accepts more findings)
//   npm run lint:guardrails -- --list RULE  show every finding of one rule, accepted ones too

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { compare, countFindings, grownRules, RULES, runRules } from "./guardrails/index.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const baselineFile = path.join(import.meta.dirname, "guardrails/baseline.json");
const args = process.argv.slice(2);

const results = runRules(root);

// A rule that reads no files passes forever. Moving or renaming a folder must not do that quietly.
const idle = results.filter(({ scanned }) => scanned === 0).map(({ rule }) => rule.id);
if (idle.length > 0) {
  console.error(`[guardrails] ${idle.join(", ")} scanned no files. Point the rule at the new path.`);
  process.exit(1);
}

if (args[0] === "--list") {
  const result = results.find(({ rule }) => rule.id === args[1]);
  if (!result) {
    console.error(`Unknown rule. Known rules: ${RULES.map((rule) => rule.id).join(", ")}`);
    process.exit(1);
  }
  for (const { file, line, text } of result.findings) console.log(`${file}:${line}: ${text}`);
  process.exit(0);
}

const baseline = JSON.parse(readFileSync(baselineFile, "utf8"));
const { added, fixed } = compare(results, baseline);

const updating = args[0] === "--update";

if (added.length > 0 && !(updating && grownRules(results, baseline).length === 0)) {
  for (const { rule, file, difference, findings } of added) {
    console.error(`\n${rule.id}: ${difference} new in ${file}`);
    for (const { line, text } of findings) console.error(`  ${file}:${line}: ${text}`);
    console.error(`  Why: ${rule.why}\n  Fix: ${rule.fix}`);
  }
  console.error("\n[guardrails] New findings. Files with older accepted findings list them all.");
  console.error("Only moved the code? Record it: npm run lint:guardrails -- --update");
  process.exit(1);
}

if (updating) {
  writeFileSync(baselineFile, `${JSON.stringify(countFindings(results), null, 2)}\n`);
  console.log(`[guardrails] baseline updated (${fixed.length} lower, ${added.length} moved)`);
  process.exit(0);
}

if (fixed.length > 0) {
  for (const { rule, file, difference } of fixed) {
    console.error(`${rule.id}: ${-difference} fewer in ${file}`);
  }
  console.error("\n[guardrails] Thanks for the fix. Record it: npm run lint:guardrails -- --update");
  process.exit(1);
}

const accepted = results.reduce((sum, { findings }) => sum + findings.length, 0);
console.log(`[guardrails] ${RULES.length} rules, nothing new (${accepted} older findings accepted)`);
