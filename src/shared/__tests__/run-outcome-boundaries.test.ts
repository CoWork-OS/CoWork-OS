import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// Keep outcome contracts usable in the browser, CLI and Node-only daemon.
// Parse actual imports, re-exports, import() and require(), including type-only
// references. Every allowed runtime edge between pure policies is checked here too.
const shared = [
  "shared/run-outcome",
  "shared/run-recovery",
  "shared/task-status",
  "shared/application-execution",
  "shared/project-delivery",
];
const policy = [
  "electron/agent/outcome-policy",
  "electron/agent/completion-checks",
  "electron/agent/runtime/tool-outcome",
  "electron/agent/runtime/run-admission",
  "electron/agent/runtime/run-recovery",
  "electron/database/run-state-sql",
];
const src = path.resolve(process.cwd(), "src");
function imports(file: string) {
  const fullPath = path.join(src, file + ".ts");
  return ts
    .preProcessFile(readFileSync(fullPath, "utf8"), true, true)
    .importedFiles.map(({ fileName }) =>
      fileName.startsWith(".")
        ? path
            .relative(src, path.resolve(path.dirname(fullPath), fileName))
            .split(path.sep)
            .join("/")
        : fileName,
    );
}

describe("run decision boundaries", () => {
  it.each(shared)("keeps %s usable without a host", (file) => {
    const allowed = new Set([...shared, "shared/types", "zod"]);
    expect(imports(file).filter((name) => !allowed.has(name))).toEqual([]);
  });
  it.each(policy)("keeps dispatch and presentation outside %s", (file) => {
    const allowed = new Set([...shared, "shared/types", "electron/database/run-state-sql"]);
    if (file === "electron/agent/runtime/run-recovery") {
      // The service only receives a verification result. It cannot instantiate a verifier.
      const source = readFileSync(path.join(src, file + ".ts"), "utf8");
      const statements = ts.createSourceFile(
        file + ".ts",
        source,
        ts.ScriptTarget.Latest,
      ).statements;
      const verificationImports = statements
        .filter(ts.isImportDeclaration)
        .filter(
          (item) =>
            ts.isStringLiteral(item.moduleSpecifier) &&
            item.moduleSpecifier.text === "./VerificationRuntime",
        );
      expect(verificationImports.every((item) => item.importClause?.isTypeOnly)).toBe(true);
      allowed.add("electron/agent/runtime/VerificationRuntime");
    }
    expect(imports(file).filter((name) => !allowed.has(name))).toEqual([]);
  });
  it.each([
    "electron/agent/llm/output-token-policy",
    "electron/agent/runtime/tool-attempts",
    "electron/agent/runtime/tool-effect",
  ])("keeps %s independent of executors and UI", (file) => {
    expect(
      imports(file).filter((name) =>
        /^(?:electron$|renderer\/|cli\/|electron\/agent\/(?:executor|daemon|tools\/registry)$)/.test(
          name,
        ),
      ),
    ).toEqual([]);
  });
});
