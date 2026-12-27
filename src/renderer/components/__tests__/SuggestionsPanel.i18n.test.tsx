import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "../../i18n/catalog";
import { useLanguage } from "../../i18n/useLanguage";
import { SuggestionsPanel, suggestionTypeLabel, timeAgo } from "../SuggestionsPanel";

vi.mock("../../i18n/useLanguage", () => ({ useLanguage: vi.fn(() => "en") }));

afterEach(() => {
  vi.mocked(useLanguage).mockReturnValue("en");
});

describe("SuggestionsPanel localization (lote 24A)", () => {
  it("renders the heading and loader in both languages", () => {
    const en = renderToStaticMarkup(<SuggestionsPanel />);
    expect(en).toContain('lang="en"');
    expect(en).toContain("Workflow Intelligence Suggestions");
    expect(en).toContain("Loading workspaces...");
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const es = renderToStaticMarkup(<SuggestionsPanel />);
    expect(es).toContain('lang="es-ES"');
    expect(es).toContain("Sugerencias de inteligencia de flujos");
    expect(es).toContain("Cargando espacios de trabajo...");
  });

  it("localizes TYPE_LABELS with a literal fallback for unknown types", () => {
    const en = createTranslator("en");
    const es = createTranslator("es-ES");
    expect(suggestionTypeLabel(en, "follow_up")).toBe("Follow-up");
    expect(suggestionTypeLabel(es, "follow_up")).toBe("Seguimiento");
    expect(suggestionTypeLabel(en, "recurring_pattern")).toBe("Automation");
    expect(suggestionTypeLabel(es, "recurring_pattern")).toBe("Automatización");
    expect(suggestionTypeLabel(es, "goal_aligned")).toBe("Objetivo");
    expect(suggestionTypeLabel(es, "insight")).toBe("Observación");
    expect(suggestionTypeLabel(es, "reverse_prompt")).toBe("Idea");
    expect(suggestionTypeLabel(es, "unknown_type")).toBe("unknown_type");
  });

  it("localizes timeAgo in EN and ES-ES", () => {
    const en = createTranslator("en");
    const es = createTranslator("es-ES");
    const now = Date.now();
    expect(timeAgo(en, now - 5 * 60_000)).toBe("5m ago");
    expect(timeAgo(es, now - 5 * 60_000)).toBe("hace 5 min");
    expect(timeAgo(en, now - 3 * 3_600_000)).toBe("3h ago");
    expect(timeAgo(es, now - 3 * 3_600_000)).toBe("hace 3 h");
    expect(timeAgo(en, now - 2 * 86_400_000)).toBe("2d ago");
    expect(timeAgo(es, now - 2 * 86_400_000)).toBe("hace 2 d");
  });

  it("resolves the confidence template and card buttons in both languages", () => {
    const en = createTranslator("en");
    const es = createTranslator("es-ES");
    expect(en("settings.automationStudio.suggestions.confidence", { pct: 80 })).toBe(
      "80% confidence",
    );
    expect(es("settings.automationStudio.suggestions.confidence", { pct: 80 })).toBe(
      "80 % de confianza",
    );
    expect(en("settings.automationStudio.suggestions.doIt")).toBe("Do it");
    expect(es("settings.automationStudio.suggestions.doIt")).toBe("Hacerlo");
    expect(es("settings.automationStudio.suggestions.snooze")).toBe("Posponer");
    expect(es("settings.automationStudio.suggestions.dismiss")).toBe("Descartar");
    expect(es("settings.automationStudio.suggestions.expireNotice")).toContain("7 días");
    expect(es("settings.automationStudio.suggestions.emptyTitle")).toBe(
      "No hay sugerencias activas",
    );
    expect(es("settings.automationStudio.suggestions.loadError")).toBe(
      "No se pudieron cargar las sugerencias",
    );
  });
});
