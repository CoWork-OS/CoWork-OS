import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { useLanguage } from "../../../i18n/useLanguage";
import { HomeHeading, HomeWork } from "../WorkHome";

vi.mock("../../../i18n/useLanguage", () => ({ useLanguage: vi.fn() }));

describe("HomeHeading", () => {
  it("uses the chosen language for the welcome heading", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(createElement(HomeHeading, { returning: false }));
    expect(markup).toContain('class="work-home-heading" lang="es-ES"');
    expect(markup).toContain("<h1>¿En qué quieres trabajar?</h1>");
  });

  it("preserves the English welcome heading", () => {
    vi.mocked(useLanguage).mockReturnValue("en");
    const markup = renderToStaticMarkup(createElement(HomeHeading, { returning: false }));
    expect(markup).toContain("<h1>What would you like to work on?</h1>");
  });
});

describe("HomeWork", () => {
  const emptySessions = { needsYou: [], handled: [], recent: [] };

  it("renders the empty state translated to Spanish, including the starter labels and draft prompts", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(
      createElement(HomeWork, {
        sessions: emptySessions,
        onOpen: () => {},
        onExamples: () => {},
        onDraft: () => {},
        hasToday: false,
        hasDraft: false,
      }),
    );
    expect(markup).toContain('<section aria-label="Empieza con un borrador" lang="es-ES">');
    expect(markup).toContain("<h2>Empieza con un borrador</h2>");
    expect(markup).toContain('lang="es-ES">Ver ejemplos</button>');
    expect(markup).toContain("Analiza una hoja de cálculo");
    expect(markup).toContain("Compara los periodos de la hoja de cálculo adjunta.");
    expect(markup).not.toContain("Start with a draft");
    expect(markup).not.toContain("Browse examples");
  });

  it("localizes waiting and recent row labels while keeping session titles", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const now = Date.now();
    const markup = renderToStaticMarkup(
      createElement(HomeWork, {
        sessions: {
          needsYou: [
            {
              id: "t1",
              title: "Quarterly report",
              updatedAt: now,
              attention: "Approval needed",
            },
          ],
          handled: [],
          recent: [
            {
              id: "t2",
              title: "Plan the launch",
              updatedAt: now - 60_000,
              state: "active",
              label: "Running",
            },
          ],
        },
        onOpen: () => {},
        onExamples: () => {},
        onDraft: () => {},
        hasToday: false,
        hasDraft: false,
      }),
    );
    expect(markup).toContain("Quarterly report");
    expect(markup).toContain("Aprobación necesaria");
    expect(markup).toContain("Plan the launch");
    expect(markup).toContain("En ejecución");
    expect(markup).toContain("1m");
    expect(markup).not.toContain("Approval needed");
    expect(markup).not.toContain("Running");
    expect(markup).toContain('class="work-home-state" lang="es-ES"');
  });
});
