// Shared access to the repository's source for the guardrail rules. Every rule works on a root
// directory, so the same code runs on the working tree, on test fixtures and on old commits.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const SKIPPED_DIRECTORIES = new Set(["node_modules", "dist", ".git", "__tests__", "fixtures"]);

export class SourceTree {
  #files = new Map();
  #text = new Map();
  #ast = new Map();

  constructor(root) {
    this.root = path.resolve(root);
  }

  /** Repo-relative paths (always with "/") under `dir` whose name matches `pattern`, sorted. */
  files(dir, pattern) {
    if (!this.#files.has(dir)) this.#files.set(dir, [...this.#walk(dir)].sort());
    return this.#files.get(dir).filter((file) => pattern.test(file));
  }

  *#walk(dir) {
    const absolute = path.join(this.root, dir);
    if (!existsSync(absolute)) return;
    for (const entry of readdirSync(absolute, { withFileTypes: true })) {
      const child = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name)) yield* this.#walk(child);
      } else if (entry.isFile() && !/\.(test|spec|d)\.[cm]?tsx?$/.test(entry.name)) {
        yield child;
      }
    }
  }

  exists(file) {
    return existsSync(path.join(this.root, file));
  }

  read(file) {
    if (!this.#text.has(file)) {
      this.#text.set(file, readFileSync(path.join(this.root, file), "utf8"));
    }
    return this.#text.get(file);
  }

  ast(file) {
    if (!this.#ast.has(file)) {
      const kind = file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      this.#ast.set(
        file,
        ts.createSourceFile(file, this.read(file), ts.ScriptTarget.Latest, true, kind),
      );
    }
    return this.#ast.get(file);
  }
}

export const SOURCE_FILE = /\.[cm]?tsx?$/;
export const MAIN_PROCESS_DIRS = ["src/electron", "src/daemon", "src/cli", "src/host"];

export function visit(node, callback) {
  callback(node);
  ts.forEachChild(node, (child) => visit(child, callback));
}

export function lineOf(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

export function lineAt(text, index) {
  return text.slice(0, index).split("\n").length;
}

export function snippet(text) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 110 ? `${flat.slice(0, 107)}...` : flat;
}
