// Each rule must flag its bad example and accept its good one, so that a rule can't stop working
// without anyone noticing. Files are written to a temporary folder laid out like the repository.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { compare, countFindings, grownRules, RULES, runRules } from "./index.mjs";
import { useQaTemp } from "../qa-temp.mjs";

useQaTemp();

const MAIN = "src/electron/a.ts";
const VIEW = "src/renderer/A.tsx";
const PRELOAD = "src/electron/preload.ts";
const SCRIPT = "scripts/a.mjs";
const FLOW = ".github/workflows/a.yml";

/** id: [bad files, good files] */
const EXAMPLES = {
  "home-env": [
    { [MAIN]: `const dir = path.join(process.env.HOME || "", ".a");` },
    { [MAIN]: `const dir = path.join(process.env.HOME || os.homedir(), ".a");` },
  ],
  "double-escaped": [
    { [MAIN]: String.raw`const number = /^\\d+$/.test(text);` },
    { [MAIN]: String.raw`const number = /^\d+$/.test(text); const slash = /\\/.test(text);` },
  ],
  "path-split": [
    { [MAIN]: `const name = filePath.split("/").pop();` },
    { [MAIN]: `const name = path.basename(filePath); const host = url.split("/")[2];` },
  ],
  "shell-string": [
    { [MAIN]: "execSync(`open ${target}`);" },
    { [MAIN]: `execFileSync("open", [target]); execSync("git status");` },
  ],
  "untyped-require": [
    { [MAIN]: `const { run } = require("./b");` },
    { [MAIN]: `const { run } = require("./b") as typeof import("./b");` },
  ],
  "fetch-timeout": [
    { [MAIN]: `const response = await fetch(url, { method: "POST" });` },
    { [MAIN]: `const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });` },
  ],
  "native-dialog": [
    { [VIEW]: `if (window.confirm("Delete?")) remove();` },
    { [VIEW]: `if (await confirmInApp("Delete?")) remove();` },
  ],
  "product-name": [
    {
      [VIEW]: "const a = <h1>Welcome to CoWork</h1>; const b = `${name}: CoWork can't open it`;",
      [MAIN]: `throw new Error("Restart CoWork and try again.");`,
    },
    {
      [VIEW]: "// CoWork in a comment\nconst a = <h1>Welcome to CoWork OS</h1>;",
      [MAIN]: `const a = { "X-CoWork-Token": token }; const b = "CoWork Memory"; const c = "CoWork-OS/CoWork-OS";`,
    },
  ],
  "raw-ipc-error": [
    { [VIEW]: `setError(error.message);` },
    { [VIEW]: `setError(ipcErrorMessage(error));` },
  ],
  "dynamic-regex": [
    { [MAIN]: `const pattern = new RegExp(input, "i");` },
    { [MAIN]: `const pattern = new RegExp(escapeRegExp(input), "i"); const b = new RegExp("a+");` },
  ],
  "interval-dropped": [
    { [MAIN]: `setInterval(() => cleanup(), 60_000);` },
    { [MAIN]: `this.timer = setInterval(cleanup, 1); setInterval(cleanup, 1).unref();` },
  ],
  "readable-to-web": [
    { [MAIN]: `const body = Readable.toWeb(incoming);` },
    { [MAIN]: `const body = toCancelSafeWebStream(incoming);` },
  ],
  "preload-unsubscribe": [
    { [PRELOAD]: `const api = { onA: (cb) => { ipcRenderer.on("a", cb); } };` },
    {
      [PRELOAD]: `const api = { onA: (cb) => { ipcRenderer.on("a", cb); return () => ipcRenderer.removeListener("a", cb); } };`,
    },
  ],
  "css-undefined-variable": [
    { [VIEW]: "", "src/renderer/a.css": `.a { color: var(--missing); }` },
    { [VIEW]: "", "src/renderer/a.css": `:root { --known: red } .a { color: var(--known); }` },
  ],
  "css-undefined-animation": [
    { [VIEW]: "", "src/renderer/a.css": `.a { animation: spin 1s linear infinite; }` },
    {
      [VIEW]: "",
      "src/renderer/a.css": `@keyframes spin { to { rotate: 1turn } } .a { animation: spin 1s linear infinite; }`,
    },
  ],
  "css-unstyled-element": [
    { [VIEW]: `const a = <button className="lonely-button">A</button>;`, "src/renderer/a.css": `.b {}` },
    {
      [VIEW]: `const a = <button className="known-button">A</button>;`,
      "src/renderer/a.css": `.known-button { color: red }`,
    },
  ],
  "headless-electron-import": [
    {
      "src/daemon/main.ts": `import { a } from "./a";`,
      "src/daemon/a.ts": `import { app } from "electron"; export const a = app;`,
    },
    {
      "src/daemon/main.ts": `import { a } from "./a";`,
      "src/daemon/a.ts": `import type { App } from "electron"; export const a = 1 as unknown as App;`,
    },
  ],
  "worker-not-built": [
    {
      "src/daemon/main.ts": `start(path.join(__dirname, "index-worker.js"));`,
      "src/daemon/index-worker.ts": `export {};`,
      "tsconfig.daemon.json": `{ "files": ["src/daemon/main.ts"] }`,
    },
    {
      "src/daemon/main.ts": `start(path.join(__dirname, "index-worker.js"));`,
      "src/daemon/index-worker.ts": `export {};`,
      "tsconfig.daemon.json": `{ "files": ["src/daemon/main.ts", "src/daemon/index-worker.ts"] }`,
    },
  ],
  "workflow-context": [
    { [FLOW]: "jobs:\n  a:\n    env:\n      DIR: ${{ runner.temp }}\n    steps: []\n" },
    { [FLOW]: "jobs:\n  a:\n    steps:\n      - run: a\n        env:\n          DIR: ${{ runner.temp }}\n" },
  ],
  "windows-npm-spawn": [
    {
      [SCRIPT]: `const npm = process.platform === "win32" ? "npm.cmd" : "npm"; spawnSync(npm, ["ci"], { cwd });`,
    },
    {
      [SCRIPT]: `const npm = process.platform === "win32" ? "npm.cmd" : "npm"; spawnSync(npm, ["ci"], { cwd, shell: process.platform === "win32" });`,
    },
  ],
  "daemon-in-repository": [
    { [SCRIPT]: `spawn(process.execPath, [daemonEntry, "--headless"], { cwd: root, env });` },
    { [SCRIPT]: `spawn(process.execPath, [daemonEntry, "--headless"], { cwd: ownFolder, env });` },
  ],
};

function inRepository(files, run) {
  const root = mkdtempSync(path.join(os.tmpdir(), "guardrails-"));
  try {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    }
    return run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("every rule has an example here", () => {
  assert.deepEqual(RULES.map(({ id }) => id).sort(), Object.keys(EXAMPLES).sort());
});

for (const rule of RULES) {
  test(rule.id, () => {
    const [bad, good] = EXAMPLES[rule.id] ?? [{}, {}];
    const run = (files) => inRepository(files, (root) => runRules(root, [rule])[0]);
    assert.ok(run(bad).findings.length > 0, "the bad example is not flagged");
    assert.deepEqual(run(good).findings, [], "the good example is flagged");
    assert.equal(run({}).scanned, 0, "an empty repository must count as nothing scanned");
    assert.ok(rule.why && rule.fix);
  });
}

test("the baseline accepts old findings, not new ones", () => {
  const rule = { id: "a" };
  const at = (...files) => [{ rule, scanned: 1, findings: files.map((file) => ({ file, line: 1 })) }];
  const baseline = countFindings(at("x.ts", "x.ts", "y.ts"));
  assert.deepEqual(baseline, { a: { "x.ts": 2, "y.ts": 1 } });
  assert.deepEqual(compare(at("x.ts", "x.ts", "y.ts"), baseline), { added: [], fixed: [] });
  // A fix in one file doesn't pay for a new finding in another.
  const { added, fixed } = compare(at("x.ts", "y.ts", "y.ts"), baseline);
  assert.deepEqual(added.map(({ file, difference }) => [file, difference]), [["y.ts", 1]]);
  assert.deepEqual(fixed.map(({ file, difference }) => [file, difference]), [["x.ts", -1]]);
  // Moving a finding to another file is fine to record; one more is not.
  assert.deepEqual(grownRules(at("x.ts", "y.ts", "z.ts"), baseline), []);
  assert.deepEqual(grownRules(at("x.ts", "x.ts", "y.ts", "z.ts"), baseline), ["a"]);
});
