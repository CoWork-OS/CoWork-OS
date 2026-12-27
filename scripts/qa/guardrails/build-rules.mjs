// Rules about what each build contains and what each workflow can read.

import path from "node:path";
import ts from "typescript";
import { load } from "js-yaml";
import { lineOf, SOURCE_FILE, visit } from "./source-tree.mjs";

/** Programs that run on plain Node, where the Electron package is not installed. */
const HEADLESS_ENTRIES = {
  "src/daemon/main.ts": "tsconfig.daemon.json",
  "src/cli/main.ts": "tsconfig.cli.json",
};

function resolveImport(tree, from, specifier) {
  let base;
  if (specifier.startsWith("@shared/")) base = `src/shared/${specifier.slice(8)}`;
  else if (specifier.startsWith("@/")) base = `src/${specifier.slice(2)}`;
  else if (specifier.startsWith(".")) base = path.posix.join(path.posix.dirname(from), specifier);
  else return undefined;
  base = base.replace(/\.js$/, "");
  return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find(
    (file) => SOURCE_FILE.test(file) && tree.exists(file),
  );
}

/** Imports that still exist after compiling: `import type` and all-type imports are erased. */
function runtimeImports(sourceFile) {
  const found = [];
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      const named = clause?.namedBindings;
      const erased =
        clause?.isTypeOnly ||
        (clause &&
          !clause.name &&
          named &&
          ts.isNamedImports(named) &&
          named.elements.length > 0 &&
          named.elements.every((element) => element.isTypeOnly));
      if (!erased) found.push({ statement, specifier: statement.moduleSpecifier.text });
    } else if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier &&
      !statement.isTypeOnly
    ) {
      found.push({ statement, specifier: statement.moduleSpecifier.text });
    }
  }
  return found;
}

/** Every module loaded at start-up from `entry`, mapped to the module that imports it. */
function loadedModules(tree, entry) {
  const importer = new Map([[entry, undefined]]);
  const electronImports = [];
  for (const file of importer.keys()) {
    const sourceFile = tree.ast(file);
    for (const { statement, specifier } of runtimeImports(sourceFile)) {
      if (specifier === "electron" || specifier.startsWith("electron/")) {
        electronImports.push({ file, line: lineOf(sourceFile, statement) });
      }
      const target = resolveImport(tree, file, specifier);
      if (target && !importer.has(target)) importer.set(target, file);
    }
  }
  return { importer, electronImports };
}

export const headlessElectron = {
  id: "headless-electron-import",
  why: "The Linux daemon ships without Electron; one import stopped it from starting, 5 times.",
  fix: "Use import type, and load Electron on first use as src/electron/utils/safe-storage.ts does.",
  run(tree) {
    const findings = [];
    let scanned = 0;
    for (const entry of Object.keys(HEADLESS_ENTRIES)) {
      if (!tree.exists(entry)) continue;
      const { importer, electronImports } = loadedModules(tree, entry);
      scanned += importer.size;
      for (const { file, line } of electronImports) {
        const chain = [];
        for (let at = file; at && chain.length < 4; at = importer.get(at)) chain.push(at);
        findings.push({ file, line, text: `loaded by ${entry}: ${chain.join(" <- ")}` });
      }
    }
    return { scanned, findings };
  },
};

export const workerNotBuilt = {
  id: "worker-not-built",
  why: "A worker is loaded by file name, so tsc leaves it out unless the build lists it (3fc774ac4).",
  fix: 'Add the worker file to "include" in the tsconfig named in the message.',
  run(tree) {
    const findings = [];
    let scanned = 0;
    for (const [entry, config] of Object.entries(HEADLESS_ENTRIES)) {
      if (!tree.exists(entry) || !tree.exists(config)) continue;
      const parsed = ts.parseJsonConfigFileContent(
        ts.parseConfigFileTextToJson(config, tree.read(config)).config,
        ts.sys,
        tree.root,
      );
      const listed = new Set(
        parsed.fileNames.map((file) => path.relative(tree.root, file).split(path.sep).join("/")),
      );
      // Workers start other workers, so follow each one as another entry point.
      const queue = [entry];
      const seen = new Set();
      for (const start of queue) {
        const { importer } = loadedModules(tree, start);
        for (const file of importer.keys()) {
          if (seen.has(file)) continue;
          seen.add(file);
          scanned += 1;
          const sourceFile = tree.ast(file);
          // tsc also emits a file that is only imported for its types.
          const imported = sourceFile.statements
            .filter(ts.isImportDeclaration)
            .map((statement) => resolveImport(tree, file, statement.moduleSpecifier.text));
          visit(sourceFile, (node) => {
            if (!ts.isStringLiteralLike(node)) return;
            const name = /^(?:\.\/)?([\w-]+-worker)(?:\.(?:js|ts)?)?$/.exec(node.text)?.[1];
            if (!name) return;
            const call = node.parent;
            if (!ts.isCallExpression(call) && !ts.isBinaryExpression(call)) return;
            const worker = `${path.posix.dirname(file)}/${name}.ts`;
            if (!tree.exists(worker)) return;
            queue.push(worker);
            if (listed.has(worker) || importer.has(worker) || imported.includes(worker)) return;
            findings.push({
              file,
              line: lineOf(sourceFile, node),
              text: `${worker} is missing from ${config}`,
            });
          });
        }
      }
    }
    return { scanned, findings };
  },
};

/** Contexts GitHub offers in each place. A name outside the list makes the workflow invalid. */
const WORKFLOW_ENV = ["github", "secrets", "inputs", "vars"];
const JOB_ENV = ["github", "needs", "strategy", "matrix", "vars", "secrets", "inputs"];
const JOB_IF = ["github", "needs", "vars", "inputs"];
const KNOWN_CONTEXTS = "github|env|vars|job|jobs|steps|runner|secrets|strategy|matrix|needs|inputs";

function badContexts(value, allowed) {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? "");
  const expressions = [...text.matchAll(/\$\{\{([\s\S]*?)\}\}/g)].map((match) => match[1]);
  return expressions.flatMap((expression) =>
    [...expression.matchAll(new RegExp(`(?<![\\w.'-])(${KNOWN_CONTEXTS})\\.`, "g"))]
      .map((match) => match[1])
      .filter((context) => !allowed.includes(context)),
  );
}

export const workflowContext = {
  id: "workflow-context",
  why: "runner.temp in a job's env made two release workflows invalid on release day (cf62beb9b).",
  fix: "Move the value to a step, where runner, env and steps can be read.",
  run(tree) {
    const files = tree.files(".github/workflows", /\.ya?ml$/);
    const findings = [];
    for (const file of files) {
      const workflow = load(tree.read(file)) ?? {};
      const report = (place, value, allowed) => {
        for (const context of new Set(badContexts(value, allowed))) {
          findings.push({ file, line: 1, text: `${place} cannot read ${context}.*` });
        }
      };
      report("env", workflow.env, WORKFLOW_ENV);
      for (const [name, job] of Object.entries(workflow.jobs ?? {})) {
        report(`jobs.${name}.env`, job.env, JOB_ENV);
        report(`jobs.${name}.if`, `\${{ ${job.if ?? ""} }}`, JOB_IF);
        report(`jobs.${name}.runs-on`, job["runs-on"], JOB_ENV);
      }
    }
    return { scanned: files.length, findings };
  },
};
