// Rules that look at one source file at a time. Each names the past failures it comes from.

import ts from "typescript";
import { lineOf, MAIN_PROCESS_DIRS, snippet, SOURCE_FILE, visit } from "./source-tree.mjs";

/** Builds a rule that calls `match(node, text, sourceFile)` for every node of every file. */
function astRule({ dirs, match, ...rule }) {
  return {
    ...rule,
    run(tree) {
      const findings = [];
      let scanned = 0;
      for (const file of dirs.flatMap((dir) => tree.files(dir, SOURCE_FILE))) {
        scanned += 1;
        const sourceFile = tree.ast(file);
        const text = (node) => node.getText(sourceFile);
        visit(sourceFile, (node) => {
          const hit = match(node, text, sourceFile);
          if (!hit) return;
          const shown = hit === true ? node : hit;
          findings.push({ file, line: lineOf(sourceFile, node), text: snippet(text(shown)) });
        });
      }
      return { scanned, findings };
    },
  };
}

function enclosing(node, test) {
  for (let current = node.parent; current; current = current.parent) {
    if (test(current)) return current;
  }
  return undefined;
}

const statementOf = (node) => enclosing(node, ts.isStatement) ?? node;
const calls = (node, text, pattern) => ts.isCallExpression(node) && pattern.test(text(node.expression));

/** `process.env.HOME` on the left of an assignment sets the variable, which is fine. */
function isAssigned(node) {
  const { parent } = node;
  return (
    ts.isBinaryExpression(parent) &&
    parent.left === node &&
    parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
    parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment
  );
}

export const homeEnv = astRule({
  id: "home-env",
  why: "HOME is not set on Windows, so paths built from it break there (aff48b539 and 5 more).",
  fix: "Use os.homedir(), or fall back to it: process.env.HOME || os.homedir().",
  dirs: MAIN_PROCESS_DIRS,
  match(node, text) {
    if (!ts.isPropertyAccessExpression(node) || text(node) !== "process.env.HOME") return false;
    if (isAssigned(node)) return false;
    return !/USERPROFILE|homedir\(/.test(text(statementOf(node))) && node.parent;
  },
});

export const doubleEscaped = astRule({
  id: "double-escaped",
  why: "/\\\\d/ matches a backslash and a d, and join(\"\\\\n\") adds no line break (ad6942f3d, c2daf7933).",
  fix: "Write \\d and \"\\n\". Double the backslash only inside a string passed to new RegExp().",
  dirs: ["src"],
  match(node, text) {
    if (calls(node, text, /\.join$/)) {
      const [separator] = node.arguments;
      return separator !== undefined && /^["']\\\\[nrt]["']$/.test(text(separator));
    }
    if (!ts.isRegularExpressionLiteral(node)) return false;
    // A class letter that is quantified, ends a group or shares a character class. In a path
    // such as /\\workspace/ more letters follow it.
    return /(?<!\\)\\\\(?:[sSdDwW](?=[*+?{\]$)|\\])|b(?=[\\/|)$]))/.test(text(node));
  },
});

export const pathSplit = astRule({
  id: "path-split",
  why: 'Windows paths use "\\", so split("/").pop() returns the whole path (de1ec0c84).',
  fix: "Use path.basename() in the main process, or split(/[\\\\/]/) in the renderer.",
  dirs: ["src"],
  match(node, text) {
    if (!calls(node, text, /\.(pop|at)$/)) return false;
    const split = node.expression.expression;
    return (
      ts.isCallExpression(split) &&
      /(path|file|filename|dir|directory|folder|cwd|root)\)?\??\.split$/i.test(
        text(split.expression),
      ) &&
      !/url|route|pathname|repo/i.test(text(split.expression)) &&
      split.arguments.length === 1 &&
      ts.isStringLiteralLike(split.arguments[0]) &&
      split.arguments[0].text === "/"
    );
  },
});

export const shellString = astRule({
  id: "shell-string",
  why: "A command built as one string lets a file name or package name run code (f48b82511, bc7e8e6cc).",
  fix: "Pass the program and its arguments separately: execFile(program, [arg]) or spawn(program, [arg]).",
  dirs: MAIN_PROCESS_DIRS,
  match(node, text) {
    if (!calls(node, text, /^(\w+\.)?exec(Sync|Async)?$/)) return false;
    if (/^(this|\w*(re|regex|pattern|db|database))\./i.test(text(node.expression))) return false;
    const [command] = node.arguments;
    return (
      command !== undefined &&
      (ts.isTemplateExpression(command) ||
        (ts.isBinaryExpression(command) &&
          command.operatorToken.kind === ts.SyntaxKind.PlusToken))
    );
  },
});

export const untypedRequire = astRule({
  id: "untyped-require",
  why: "require() of our own module returns any, so a renamed export becomes undefined at run time.",
  fix: 'Add the type: require("./x") as typeof import("./x").',
  dirs: MAIN_PROCESS_DIRS,
  match(node, text) {
    if (!calls(node, text, /^require$/)) return false;
    const [target] = node.arguments;
    if (!target || !ts.isStringLiteralLike(target) || !target.text.startsWith(".")) return false;
    let outer = node.parent;
    while (ts.isParenthesizedExpression(outer)) outer = outer.parent;
    return !ts.isAsExpression(outer) && outer;
  },
});

export const fetchTimeout = astRule({
  id: "fetch-timeout",
  why: "A server that accepts and never answers hangs the caller for good (4fc0269cc).",
  fix: "Pass signal: AbortSignal.timeout(ms), or the caller's own signal.",
  dirs: MAIN_PROCESS_DIRS,
  match(node, text) {
    if (!calls(node, text, /^((globalThis|net)\.)?fetch$/)) return false;
    const options = node.arguments[1];
    if (!options) return true;
    return ts.isObjectLiteralExpression(options) && !/\bsignal\b|\.\.\./.test(text(options));
  },
});

export const nativeDialog = astRule({
  id: "native-dialog",
  why: "window.prompt throws in Electron, and native confirm boxes freeze the window (c0375ee26).",
  fix: "Use promptForText or the in-app confirm dialog.",
  dirs: ["src/renderer"],
  match: (node, text) => calls(node, text, /^(window\.)?(prompt|confirm|alert)$/),
});

// Not a name in text: request headers, paths, program names in requests ("CoWork-Jira-Connector")
// and the two folders older versions already made on people's computers.
const SHORT_NAME =
  /(?<!X-|\/|realm=")CoWork(?!\s*-?OS\b|[A-Za-z_/]|-[A-Z]|-environments| (?:Memory|Projects)"$)/;

export const productName = astRule({
  id: "product-name",
  why: "The app called itself CoWork in a thousand places and CoWork OS in others.",
  fix: "Write CoWork OS. For data saved by older versions, use src/shared/product-name.ts.",
  dirs: ["src", "connectors"],
  match(node, text, sourceFile) {
    const shown =
      ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node);
    return shown && sourceFile.fileName !== "src/shared/product-name.ts" && SHORT_NAME.test(text(node));
  },
});

export const rawIpcError = astRule({
  id: "raw-ipc-error",
  why: `People saw "Error invoking remote method 'x': Error: ..." in place of the reason (4d7bb8334).`,
  fix: "Show ipcErrorMessage(error) from src/renderer/utils/ipc-error-message.ts.",
  dirs: ["src/renderer"],
  match(node, text) {
    if (!calls(node, text, /^set[A-Z]\w*$/) || node.arguments.length === 0) return false;
    const value = text(node.arguments[0]);
    return /\b(err|error|e|reason)\b(\s+as\s+\w+\))?\??\.message\b/.test(value) && !/ipcErrorMessage/.test(value);
  },
});

export const dynamicRegex = astRule({
  id: "dynamic-regex",
  why: "A pattern built from outside data can freeze the app on crafted input (b7ab894de, 8cd087995).",
  fix: "Use src/electron/utils/bounded-regex.ts, or escape the value first.",
  dirs: MAIN_PROCESS_DIRS,
  match(node, text) {
    if (!ts.isNewExpression(node) || text(node.expression) !== "RegExp") return false;
    const [pattern] = node.arguments ?? [];
    return (
      pattern !== undefined &&
      !ts.isStringLiteralLike(pattern) &&
      !/escape|\.source\b/i.test(text(pattern))
    );
  },
});

export const intervalDropped = {
  id: "interval-dropped",
  why: "A timer nobody holds can't be stopped: it keeps a closed channel, or the whole process, alive.",
  fix: "Keep the result and clear it on shutdown, or call .unref() when it may end with the process.",
  run(tree) {
    const files = MAIN_PROCESS_DIRS.flatMap((dir) => tree.files(dir, SOURCE_FILE));
    const findings = [];
    for (const file of files) {
      if (!tree.read(file).includes("setInterval(")) continue;
      const sourceFile = tree.ast(file);
      visit(sourceFile, (node) => {
        if (!ts.isExpressionStatement(node) || !ts.isCallExpression(node.expression)) return;
        const callee = node.expression.expression.getText(sourceFile);
        if (!/^(?:globalThis\.|global\.)?setInterval$/.test(callee)) return;
        findings.push({
          file,
          line: lineOf(sourceFile, node),
          text: snippet(node.getText(sourceFile)),
        });
      });
    }
    return { scanned: files.length, findings };
  },
};

const PRELOADS = /(?:^|\/)preload[\w-]*\.ts$/;

export const preloadUnsubscribe = {
  id: "preload-unsubscribe",
  why: "A listener that can't be removed stacks up each time a screen opens, and runs many times.",
  fix: "Return a function that calls ipcRenderer.removeListener with the same callback.",
  run(tree) {
    const files = tree.files("src/electron", PRELOADS);
    const findings = [];
    for (const file of files) {
      const sourceFile = tree.ast(file);
      visit(sourceFile, (node) => {
        if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) return;
        if (!ts.isPropertyAssignment(node.parent)) return;
        const body = node.body;
        if (!ts.isBlock(body)) return;
        const own = body.statements;
        const subscribes = own.some(
          (statement) =>
            ts.isExpressionStatement(statement) &&
            /^ipcRenderer\.(?:on|addListener)\(/.test(statement.getText(sourceFile)),
        );
        if (!subscribes || own.some((statement) => ts.isReturnStatement(statement))) return;
        findings.push({
          file,
          line: lineOf(sourceFile, node.parent),
          text: `${node.parent.name.getText(sourceFile)} returns no way to unsubscribe`,
        });
      });
    }
    return { scanned: files.length, findings };
  },
};

export const readableToWeb = astRule({
  id: "readable-to-web",
  why: "Cancelling a Readable.toWeb body unread can end the process with ERR_INVALID_STATE.",
  fix: "Use toCancelSafeWebStream from src/electron/security/pinned-fetch.ts.",
  dirs: MAIN_PROCESS_DIRS,
  match: (node, text) => calls(node, text, /^(stream\.)?Readable\.toWeb$/),
});
