import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { useLanguage } from "../../i18n/useLanguage";
import { QuickTaskFAB } from "../QuickTaskFAB";

vi.mock("../../i18n/useLanguage", () => ({ useLanguage: vi.fn() }));

const noop = () => undefined;
const props: ComponentProps<typeof QuickTaskFAB> = { onCreateTask: noop };

describe("QuickTaskFAB localization", () => {
  it("labels the quick-start button and exposes aria-expanded in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");

    const markup = renderToStaticMarkup(createElement(QuickTaskFAB, props));
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain('title="Inicio rápido"');
    expect(markup).toContain('aria-label="Inicio rápido"');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).not.toContain('title="Quick start"');
  });

  it("retains the original English title and exposes aria-expanded", () => {
    vi.mocked(useLanguage).mockReturnValue("en");

    const markup = renderToStaticMarkup(createElement(QuickTaskFAB, props));
    expect(markup).toContain('lang="en"');
    expect(markup).toContain('title="Quick start"');
    expect(markup).toContain('aria-label="Quick start"');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).not.toContain('title="Inicio rápido"');
  });
});
