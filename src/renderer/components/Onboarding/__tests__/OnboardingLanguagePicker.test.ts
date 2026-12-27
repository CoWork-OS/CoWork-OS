import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { useLanguage } from "../../../i18n/useLanguage";
import { OnboardingLanguagePicker } from "../OnboardingLanguagePicker";

vi.mock("../../../i18n/useLanguage", () => ({ useLanguage: vi.fn() }));

describe("OnboardingLanguagePicker", () => {
  it("offers Spanish with a Spanish accessible name before Settings", () => {
    vi.mocked(useLanguage).mockReturnValue("en");
    const markup = renderToStaticMarkup(createElement(OnboardingLanguagePicker));
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain('aria-label="Cambiar a Español (España)"');
    expect(markup).toContain(">ES</span>");
  });

  it("offers English after selecting Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(createElement(OnboardingLanguagePicker));
    expect(markup).toContain('lang="en"');
    expect(markup).toContain('aria-label="Switch to English"');
    expect(markup).toContain(">EN</span>");
  });
});
