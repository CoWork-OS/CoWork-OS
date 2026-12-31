// Rules about the build, release and check scripts, which no type check covers.

import ts from "typescript";
import { lineOf, snippet, visit } from "./source-tree.mjs";

const SCRIPT_FILE = /\.[cm]?js$/;
const SPAWN = /^(?:\w+\.)?(?:spawn|spawnSync|execFile|execFileSync)$/;

function enclosingFunction(node) {
  let at = node.parent;
  while (at && !ts.isFunctionLike(at) && !ts.isSourceFile(at)) at = at.parent;
  return at;
}

/** Names in the file that hold "npm.cmd" or "npx.cmd" on Windows. */
function npmNames(sourceFile) {
  const names = new Set();
  visit(sourceFile, (node) => {
    if (!ts.isVariableDeclaration(node) || !node.initializer) return;
    const value = node.initializer;
    const isChoice = ts.isConditionalExpression(value) || ts.isStringLiteral(value);
    if (isChoice && /["'](?:npm|npx)\.cmd["']/.test(value.getText(sourceFile))) {
      names.add(node.name.getText(sourceFile));
    }
  });
  return names;
}

export const windowsNpm = {
  id: "windows-npm-spawn",
  why: "Node refuses to start npm.cmd without a shell on Windows (EINVAL), which failed a release.",
  fix: "Pass shell: true on Windows, or run npm_execpath with process.execPath.",
  run(tree) {
    const files = ["scripts", "bin"].flatMap((dir) => tree.files(dir, SCRIPT_FILE));
    const findings = [];
    for (const file of files) {
      if (!/["'](?:npm|npx)\.cmd["']/.test(tree.read(file))) continue;
      const sourceFile = tree.ast(file);
      const names = npmNames(sourceFile);
      visit(sourceFile, (node) => {
        if (!ts.isCallExpression(node) || !SPAWN.test(node.expression.getText(sourceFile))) return;
        const command = node.arguments[0];
        if (!command) return;
        const text = command.getText(sourceFile);
        if (!names.has(text) && !/["'](?:npm|npx)\.cmd["']/.test(text)) return;
        // One branch of the function may be the Windows one, so look at the whole function.
        const scope = enclosingFunction(node) ?? sourceFile;
        const options = ts.isSourceFile(scope) ? node : scope;
        if (/\bshell\b/.test(options.getText(sourceFile))) return;
        findings.push({ file, line: lineOf(sourceFile, node), text: snippet(node.getText(sourceFile)) });
      });
    }
    return { scanned: files.length, findings };
  },
};

export const daemonInRepository = {
  id: "daemon-in-repository",
  why: "The app and the daemon import and rename .env in the checkout; a check run used up the real keys.",
  fix: "Set COWORK_SKIP_ENV_FILE to \"1\" in its environment, or start the daemon in the check's own temporary folder.",
  run(tree) {
    const files = tree.files("scripts", SCRIPT_FILE);
    const findings = [];
    for (const file of files) {
      const sourceFile = tree.ast(file);
      // The environment is often built far from the call, so look at the whole file.
      if (/\bCOWORK_SKIP_ENV_FILE\b/.test(sourceFile.text)) continue;
      visit(sourceFile, (node) => {
        if (!ts.isCallExpression(node)) return;
        const text = node.getText(sourceFile);
        if (/^_?electron\.launch$/.test(node.expression.getText(sourceFile))) {
          findings.push({ file, line: lineOf(sourceFile, node), text: snippet(text) });
          return;
        }
        if (!SPAWN.test(node.expression.getText(sourceFile))) return;
        if (!/daemon/i.test(text) || !/--headless|enable-control-plane/.test(text)) return;
        const options = node.arguments.find(ts.isObjectLiteralExpression);
        const cwd = options?.properties.find((item) => item.name?.getText(sourceFile) === "cwd");
        const folder = cwd && ts.isPropertyAssignment(cwd) && cwd.initializer.getText(sourceFile);
        if (folder && !/^(?:root|ROOT|repoRoot|REPO_ROOT|rootDir|process\.cwd\(\))$/.test(folder)) return;
        if (cwd && ts.isShorthandPropertyAssignment(cwd)) return;
        findings.push({ file, line: lineOf(sourceFile, node), text: snippet(text) });
      });
    }
    return { scanned: files.length, findings };
  },
};
