import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const root = path.resolve(import.meta.dirname, "../..");

function resolveModule(from: string, specifier: string): string | undefined {
  const base = specifier.startsWith("@shared/")
    ? path.join(root, "src/shared", specifier.slice(8))
    : specifier.startsWith(".")
      ? path.resolve(path.dirname(from), specifier)
      : undefined;
  if (!base) return undefined;
  return [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")].find(
    (file) => fs.existsSync(file) && fs.statSync(file).isFile(),
  );
}

function withImports(file: string): string {
  return fs
    .readFileSync(file, "utf8")
    .replace(/@import\s+(?:url\()?["'](\.[^"']+)["']\)?;/g, (_all, target: string) =>
      withImports(path.resolve(path.dirname(file), target)),
    );
}

/**
 * Every stylesheet of the app in the order the bundler emits them: depth first from the entry,
 * then the ones that load with a screen. Order decides between rules of equal weight.
 */
export function rendererStyles(): string {
  const styles: string[] = [];
  const seen = new Set<string>();
  const lazy = [path.join(root, "src/renderer/main.tsx")];
  const load = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    if (file.endsWith(".css")) {
      styles.push(withImports(file));
      return;
    }
    if (!/\.tsx?$/.test(file)) return;
    const source = ts.createSourceFile(
      file,
      fs.readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      false,
      file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    for (const statement of source.statements) {
      const isImport = ts.isImportDeclaration(statement) && !statement.importClause?.isTypeOnly;
      const isExport = ts.isExportDeclaration(statement) && !statement.isTypeOnly;
      if (!isImport && !isExport) continue;
      const specifier = statement.moduleSpecifier;
      if (!specifier || !ts.isStringLiteral(specifier)) continue;
      const target = resolveModule(file, specifier.text);
      if (target) load(target);
    }
    for (const [, specifier] of source.text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) {
      const target = resolveModule(file, specifier);
      if (target) lazy.push(target);
    }
  };
  for (const entry of lazy) load(entry);
  return styles.join("\n");
}
