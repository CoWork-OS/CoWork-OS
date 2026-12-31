import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LanguageState } from "../language";
import { defineMessages, translator, type TranslationOf } from "../messages";

const files = defineMessages("files", {
  open: "Open",
  openFile: "Open {file} in {editor}",
  size: "{size} MB",
  changed: { one: "{count} file changed in {folder}", other: "{count} files changed in {folder}" },
});

const speaking = (
  locale: string,
  translation: TranslationOf<typeof files> = {},
): LanguageState => ({
  language: "en",
  locale,
  translations: { files: translation },
});

describe("messages", () => {
  it("fills in the placeholders in the order of the translation", () => {
    const english = translator(files, speaking("en"));
    expect(english("open")).toBe("Open");
    expect(english("openFile", { file: "a.ts", editor: "Zed" })).toBe("Open a.ts in Zed");

    const turkish = translator(files, speaking("tr", { openFile: "{editor} ile {file} aç" }));
    expect(turkish("openFile", { file: "a.ts", editor: "Zed" })).toBe("Zed ile a.ts aç");
  });

  it("puts elements into a sentence", () => {
    const t = translator(files, speaking("en"));
    const hint = t("openFile", { file: <code>a.ts</code>, editor: "Zed" });
    expect(renderToStaticMarkup(<p>{hint}</p>)).toBe("<p>Open <code>a.ts</code> in Zed</p>");
  });

  it("writes numbers as the chosen language does", () => {
    expect(translator(files, speaking("en"))("size", { size: 1234.5 })).toBe("1,234.5 MB");
    expect(translator(files, speaking("de"))("size", { size: 1234.5 })).toBe("1.234,5 MB");
  });

  it("uses the plural forms of the chosen language", () => {
    const polish = translator(
      files,
      speaking("pl", {
        changed: {
          one: "{count} plik zmieniony w {folder}",
          few: "{count} pliki zmienione w {folder}",
          other: "{count} plików zmienionych w {folder}",
        },
      }),
    );
    const changed = (count: number) => polish("changed", { count, folder: "src" });
    expect([1, 3, 5].map(changed)).toEqual([
      "1 plik zmieniony w src",
      "3 pliki zmienione w src",
      "5 plików zmienionych w src",
    ]);
  });

  it("shows correct English for what is not translated yet", () => {
    // Japanese has no form for "one", so its rules would pick "1 files".
    const japanese = translator(files, speaking("ja", { open: "" }));
    expect(japanese("open")).toBe("Open");
    expect(japanese("changed", { count: 1, folder: "src" })).toBe("1 file changed in src");
    const withoutFile = translator(files, { language: "en", locale: "ja", translations: {} });
    expect(withoutFile("open")).toBe("Open");
  });

  it("never shows a key", () => {
    const t = translator(files, speaking("en"));
    expect(t("gone" as "open")).toBe("");
  });

  it("rejects wrong keys and placeholders when the code is type-checked", () => {
    const t = translator(files, speaking("en"));
    // @ts-expect-error A key that English does not have.
    t("opne");
    // @ts-expect-error A placeholder without a value.
    t("openFile", { file: "a.ts" });
    // @ts-expect-error The count decides the plural form.
    t("changed", { folder: "src" });
    const translation = {
      // @ts-expect-error A key that English does not have.
      opne: "Öffnen",
    } satisfies TranslationOf<typeof files>;
    expect(Object.keys(translation)).toEqual(["opne"]);
  });
});
