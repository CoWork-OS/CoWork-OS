import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// These decisions must be independently testable without constructing a task,
// starting the daemon or pulling presentation code into a provider adapter.
describe("provider and delegation boundaries", () => {
  it.each([
    "llm/output-token-policy.ts",
    "llm/provider-outcome.ts",
    "llm/provider-error-classifier.ts",
    "runtime/acp-prompt-outcome.ts",
    "runtime/delegated-outcome.ts",
    "runtime/external-delegation.ts",
    "runtime/turn-output-evidence.ts",
  ])("keeps %s independent of execution and presentation at runtime", (file) => {
    const sourcePath = path.resolve("src/electron/agent", file);
    const ast = ts.createSourceFile(
      sourcePath,
      fs.readFileSync(sourcePath, "utf8"),
      ts.ScriptTarget.Latest,
    );
    const imports: string[] = [];
    function visit(node: ts.Node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        const typeOnly = ts.isImportDeclaration(node)
          ? node.importClause?.isTypeOnly
          : node.isTypeOnly;
        if (!typeOnly && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
          imports.push(node.moduleSpecifier.text);
        }
      }
      if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === "require")) &&
        node.arguments.length &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        imports.push(node.arguments[0].text);
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
    const forbidden = imports.filter((specifier) =>
      /(?:^|\/)(?:renderer(?:\/|$)|(?:daemon|executor|tools\/registry)(?:\.[cm]?[jt]s)?$)/.test(
        specifier,
      ),
    );
    expect(forbidden).toEqual([]);
  });
});
