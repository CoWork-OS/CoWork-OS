import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage, prepareLanguageRestore } from "../../../i18n/index";
import { CalmModeToggle } from "../CalmModeToggle";

vi.mock("../../../i18n/useLanguage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../i18n/useLanguage")>();
  const { getLanguage: readLanguage } = await import("../../../i18n/index");
  return {
    ...actual,
    useLanguage: () => readLanguage(),
  };
});

afterEach(() => {
  prepareLanguageRestore()(undefined);
});

describe("CalmModeToggle localization", () => {
  it("renders English labels, aria-label, titles, and lang='en'", async () => {
    await changeLanguage("en");
    const html = renderToStaticMarkup(
      createElement(CalmModeToggle, { selection: { mode: "chat" }, onChange: () => {} }),
    );
    expect(html).toContain('lang="en"');
    expect(html).toContain('aria-label="Work mode"');
    expect(html).toContain(">Ask<");
    expect(html).toContain(">Do<");
  });

  it("renders Spanish (es-ES) labels, aria-label, titles, and lang='es-ES'", async () => {
    await changeLanguage("es-ES");
    const html = renderToStaticMarkup(
      createElement(CalmModeToggle, { selection: { mode: "smart" }, onChange: () => {} }),
    );
    expect(html).toContain('lang="es-ES"');
    expect(html).toContain('aria-label="Modo de trabajo"');
    expect(html).toContain(">Preguntar<");
    expect(html).toContain(">Hacer<");
    expect(html).not.toContain(">Ask<");
    expect(html).not.toContain(">Do<");
    expect(html).toContain("sin acciones externas");
    expect(html).toContain("ajustes de acceso y aprobación");
  });
});
