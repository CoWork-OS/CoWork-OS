// Checks the interface text in src/renderer/i18n: every English message is used, and every
// translated message has a key and placeholders that match the English one.
//
// TypeScript already rejects a wrong key in code. It can't see a message nothing uses, or a
// translation that lost its {placeholder}.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const I18N = "src/renderer/i18n";

const parse = (file) =>
  ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

function visit(node, see) {
  see(node);
  ts.forEachChild(node, (child) => visit(child, see));
}

function filesIn(dir, pattern) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true })
    .filter((name) => pattern.test(name) && !name.split(path.sep).includes("__tests__"))
    .sort()
    .map((name) => path.join(dir, name));
}

const placeholders = (text) => [...new Set(text.match(/\{\w+\}/g))].sort().join(" ");

/** The messages of an object literal: each key with its text, or its plural forms. */
function readMessages(object) {
  const messages = new Map();
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    const value = property.initializer;
    const forms = ts.isObjectLiteralExpression(value)
      ? value.properties.filter(ts.isPropertyAssignment)
      : [property];
    messages.set(property.name.text, {
      node: property,
      forms: new Map(
        forms.map((form) => [
          form === property ? "" : form.name.text,
          ts.isStringLiteralLike(form.initializer) ? form.initializer.text : null,
        ]),
      ),
    });
  }
  return messages;
}

const complete = (message) => message.forms.get("") ?? message.forms.get("other") ?? "";

/** The keys a call can ask for, as patterns, or null when they can't be read from the call. */
function keysOf(node) {
  if (ts.isParenthesizedExpression(node)) return keysOf(node.expression);
  if (ts.isStringLiteralLike(node)) return [new RegExp(`^${RegExp.escape(node.text)}$`)];
  if (ts.isConditionalExpression(node)) {
    const [yes, no] = [keysOf(node.whenTrue), keysOf(node.whenFalse)];
    return yes && no && [...yes, ...no];
  }
  if (ts.isTemplateExpression(node)) {
    const parts = [node.head, ...node.templateSpans.map((span) => span.literal)];
    if (parts.every((part) => !part.text)) return null;
    return [new RegExp(`^${parts.map((part) => RegExp.escape(part.text)).join(".+")}$`)];
  }
  return null;
}

/** Every problem under `repoRoot`, as `{ file, line, text }` with repo-relative paths. */
export function checkRepository(repoRoot) {
  const problems = [];
  const report = (node, text) => {
    const source = node.getSourceFile();
    problems.push({
      file: path.relative(repoRoot, source.fileName).split(path.sep).join("/"),
      line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
      text,
    });
  };

  const catalogs = new Map();
  for (const file of filesIn(path.join(repoRoot, I18N, "en"), /\.ts$/)) {
    const name = path.basename(file, ".ts");
    visit(parse(file), (node) => {
      if (!ts.isCallExpression(node) || node.expression.getText() !== "defineMessages") return;
      const [given, object] = node.arguments;
      if (given?.text !== name) {
        report(node, `Name this catalog "${name}", as its file: translations are found by it.`);
      }
      catalogs.set(name, { messages: readMessages(object), used: new Set() });
    });
  }

  for (const file of filesIn(path.join(repoRoot, "src/renderer"), /(?<!\.test)\.tsx?$/)) {
    if (!/i18n\/en\//.test(readFileSync(file, "utf8"))) continue;
    const imported = new Map();
    /** What `useText` returned, by the name it has in this file. */
    const translators = new Map();
    const calls = [];
    visit(parse(file), (node) => {
      if (ts.isImportDeclaration(node)) {
        const [, name] = /\/i18n\/en\/([\w-]+)$/.exec(node.moduleSpecifier.text) ?? [];
        for (const item of node.importClause?.namedBindings?.elements ?? []) {
          if (name) imported.set(item.name.text, name);
        }
      } else if (
        ts.isVariableDeclaration(node) &&
        node.initializer &&
        ts.isCallExpression(node.initializer) &&
        node.initializer.expression.getText() === "useText"
      ) {
        const catalog = catalogs.get(imported.get(node.initializer.arguments[0]?.getText()));
        if (!catalog) return;
        const name = node.name.getText();
        translators.set(name, [...(translators.get(name) ?? []), catalog]);
      } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        calls.push(node);
      }
    });
    for (const call of calls) {
      const asked = translators.get(call.expression.text);
      if (!asked || !call.arguments[0]) continue;
      const keys = keysOf(call.arguments[0]);
      if (!keys) {
        report(call, "Write the key in the call, so this check can see which message it uses.");
        continue;
      }
      for (const { messages, used } of asked) {
        for (const key of messages.keys()) {
          if (keys.some((pattern) => pattern.test(key))) used.add(key);
        }
      }
    }
  }
  for (const { messages, used } of catalogs.values()) {
    for (const [key, { node }] of messages) {
      if (!used.has(key)) report(node, `Nothing uses "${key}". Remove it and its translations.`);
    }
  }

  for (const file of filesIn(path.join(repoRoot, I18N, "translations"), /\.ts$/)) {
    const source = parse(file);
    const english = catalogs.get(path.basename(file, ".ts"))?.messages;
    if (!english) {
      report(source, "There is no English file with this name.");
      continue;
    }
    const exported = source.statements.find(ts.isExportAssignment)?.expression;
    const object = exported && ts.isSatisfiesExpression(exported) ? exported.expression : exported;
    if (!object || !ts.isObjectLiteralExpression(object)) {
      report(source, "Export the messages as `export default { … } satisfies TranslationOf<…>`.");
      continue;
    }
    for (const [key, message] of readMessages(object)) {
      const original = english.get(key);
      if (!original) {
        report(message.node, `English has no "${key}".`);
        continue;
      }
      const wanted = placeholders(complete(original));
      for (const [form, text] of message.forms) {
        // Forms such as "one" may leave a placeholder out: "a file" for "{count} files".
        const allowed = form && form !== "other" ? (text?.match(/\{\w+\}/g) ?? []) : null;
        const fits = allowed
          ? allowed.every((name) => wanted.split(" ").includes(name))
          : placeholders(text ?? "") === wanted;
        if (!text?.trim())
          report(message.node, `"${key}" has no text. Leave it out to show English.`);
        else if (!fits) {
          report(
            message.node,
            `"${key}" needs the placeholders of the English: ${wanted || "none"}.`,
          );
        }
      }
    }
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const problems = checkRepository(path.resolve(import.meta.dirname, "../.."));
  for (const { file, line, text } of problems) console.error(`${file}:${line}: ${text}`);
  if (problems.length > 0) {
    console.error(`\n[text-catalogs] ${problems.length} problem(s). See docs/development.md.`);
    process.exit(1);
  }
  console.log("[text-catalogs] every message is used and every translation fits");
}
