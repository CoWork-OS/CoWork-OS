import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkRepository } from "./check-text-catalogs.mjs";

/** The problems in a repository with these files under src/renderer. */
function problemsIn(files) {
  const root = mkdtempSync(path.join(os.tmpdir(), "text-catalogs-"));
  try {
    for (const [name, source] of Object.entries(files)) {
      const file = path.join(root, "src/renderer", name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, source);
    }
    return checkRepository(root).map(({ file, line, text }) => `${file}:${line} ${text}`);
  } finally {
    rmSync(root, { recursive: true });
  }
}

const english = (body, name = "files") => `import { defineMessages } from "../messages";
export const files = defineMessages("${name}", {
${body}
});
`;
const component = (body) => `import { useText } from "../i18n";
import { files } from "../i18n/en/files";
export function Files({ kind, open }) {
  const t = useText(files);
  return ${body};
}
`;
const translation = (body) => `import type { files } from "../../en/files";
import type { TranslationOf } from "../../messages";
export default {
${body}
} satisfies TranslationOf<typeof files>;
`;

const ENGLISH = "src/renderer/i18n/en/files.ts";
const GERMAN = "src/renderer/i18n/translations/de/files.ts";

test("accepts keys written as text, a condition or a template", () => {
  assert.deepEqual(
    problemsIn({
      "i18n/en/files.ts": english(
        `  open: "Open",\n  close: "Close",\n  hide: "Hide",\n  "kind.pdf": "PDF",\n  "kind.doc": "Document",`,
      ),
      "components/Files.tsx": component(
        '<p title={t("open")}>{t(open ? "close" : "hide")}{t(`kind.${kind}`)}</p>',
      ),
    }),
    [],
  );
});

test("names a message nothing uses", () => {
  const files = {
    "i18n/en/files.ts": english(`  open: "Open",\n  close: "Close",`),
    // The same word elsewhere in the file, or in a test, is not a use.
    "components/Files.tsx": component('<p className="close">{t("open")}</p>'),
    "components/__tests__/Files.test.tsx": component('<p>{t("close")}</p>'),
  };
  assert.deepEqual(problemsIn(files), [
    `${ENGLISH}:4 Nothing uses "close". Remove it and its translations.`,
  ]);
});

test("asks for keys it can read", () => {
  const [first] = problemsIn({
    "i18n/en/files.ts": english(`  open: "Open",`),
    "components/Files.tsx": component("<p>{t(kind)}</p>"),
  });
  assert.match(first, /Files\.tsx:5 Write the key in the call/);
});

test("wants a catalog to have the name of its file", () => {
  const problems = problemsIn({
    "i18n/en/files.ts": english(`  open: "Open",`, "documents"),
    "components/Files.tsx": component('<p>{t("open")}</p>'),
  });
  assert.deepEqual(problems, [
    `${ENGLISH}:2 Name this catalog "files", as its file: translations are found by it.`,
  ]);
});

const translated = (body) =>
  problemsIn({
    "i18n/en/files.ts": english(
      `  open: "Open {file}",\n  changed: { one: "{count} file", other: "{count} files" },`,
    ),
    "components/Files.tsx": component(
      '<p title={t("open", { file: "a" })}>{t("changed", { count: 1 })}</p>',
    ),
    "i18n/translations/de/files.ts": translation(body),
  });

test("accepts a translation that is incomplete or has its own plural forms", () => {
  assert.deepEqual(translated(""), []);
  assert.deepEqual(
    translated(
      `  open: "{file} öffnen",\n  changed: { one: "eine Datei", other: "{count} Dateien" },`,
    ),
    [],
  );
});

test("names translations that don't fit the English", () => {
  assert.deepEqual(
    translated(`  open: "{datei} öffnen",\n  changed: { one: "{n} Datei", other: "Dateien" },`),
    [
      `${GERMAN}:4 "open" needs the placeholders of the English: {file}.`,
      `${GERMAN}:5 "changed" needs the placeholders of the English: {count}.`,
      `${GERMAN}:5 "changed" needs the placeholders of the English: {count}.`,
    ],
  );
  assert.deepEqual(translated(`  gone: "Weg",\n  open: " ",`), [
    `${GERMAN}:4 English has no "gone".`,
    `${GERMAN}:5 "open" has no text. Leave it out to show English.`,
  ]);
});

test("names a translated file without an English one", () => {
  assert.deepEqual(problemsIn({ "i18n/translations/de/other.ts": translation("") }), [
    "src/renderer/i18n/translations/de/other.ts:1 There is no English file with this name.",
  ]);
});
