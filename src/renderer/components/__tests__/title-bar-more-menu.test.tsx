import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLanguage } from "../../i18n/useLanguage";
import { TitleBarMoreMenu } from "../TitleBarMoreMenu";

vi.mock("../../i18n/useLanguage", () => ({ useLanguage: vi.fn(() => "en") }));

const items = [
  { id: "browser", label: "Open browser", icon: null, onSelect: () => {} },
  { id: "theme", label: "Switch to dark mode", icon: null, onSelect: () => {} },
];

describe("TitleBarMoreMenu localization", () => {
  afterEach(() => {
    vi.mocked(useLanguage).mockReturnValue("en");
  });

  it("labels the More button in English by default", () => {
    const markup = renderToStaticMarkup(createElement(TitleBarMoreMenu, { items }));
    expect(markup).toContain('title="More"');
    expect(markup).toContain('aria-label="More"');
    // The menu is closed on first render, so item labels (localized by the caller)
    // are not in the markup yet.
    expect(markup).not.toContain("Open browser");
  });

  it("labels the More button in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(createElement(TitleBarMoreMenu, { items }));
    expect(markup).toContain('title="Más"');
    expect(markup).toContain('aria-label="Más"');
    expect(markup).toContain('lang="es-ES"');
    expect(markup).not.toContain('aria-label="More"');
  });

  it("renders nothing without items", () => {
    const markup = renderToStaticMarkup(createElement(TitleBarMoreMenu, { items: [] }));
    expect(markup).toBe("");
  });
});
