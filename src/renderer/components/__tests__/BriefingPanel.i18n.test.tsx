import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "../../i18n/catalog";
import { useLanguage } from "../../i18n/useLanguage";
import { BriefingPanel, briefingSectionTitle } from "../BriefingPanel";

vi.mock("../../i18n/useLanguage", () => ({ useLanguage: vi.fn(() => "en") }));

afterEach(() => {
  vi.mocked(useLanguage).mockReturnValue("en");
});

describe("BriefingPanel localization (lote 24A)", () => {
  it("renders the header, selector and empty state in English", () => {
    const markup = renderToStaticMarkup(<BriefingPanel />);
    expect(markup).toContain('lang="en"');
    expect(markup).toContain("Daily Briefing");
    expect(markup).toContain("Generate Now");
    expect(markup).toContain("Loading workspaces...");
    expect(markup).toContain("No briefing yet");
    expect(markup).toContain("Click &quot;Generate Now&quot; to create your daily briefing");
  });

  it("renders the same regions in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(<BriefingPanel />);
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain("Informe diario");
    expect(markup).toContain("Generar ahora");
    expect(markup).toContain("Cargando espacios de trabajo...");
    expect(markup).toContain("Aún no hay informe");
    expect(markup).toContain("Haz clic en &quot;Generar ahora&quot; para crear tu informe diario");
  });

  it("formats the Generated date with the active language", () => {
    const en = createTranslator("en");
    const es = createTranslator("es-ES");
    const date = new Date(Date.UTC(2026, 0, 15, 12, 30));
    const enDate = date.toLocaleString("en");
    const esDate = date.toLocaleString("es-ES");
    expect(enDate).not.toBe(esDate);
    expect(en("settings.briefing.generatedAt", { date: enDate })).toBe(`Generated ${enDate}`);
    expect(es("settings.briefing.generatedAt", { date: esDate })).toBe(`Generado el ${esDate}`);
  });

  it("pins the panel to pass language to toLocaleString", () => {
    const source = readFileSync(new URL("../BriefingPanel.tsx", import.meta.url), "utf8");
    expect(source.replace(/\s+/g, "")).toContain("toLocaleString(language)");
  });

  it("maps the known section titles and falls back literally for unknown ones", () => {
    const en = createTranslator("en");
    const es = createTranslator("es-ES");
    expect(briefingSectionTitle(en, "Executive Summary")).toBe("Executive Summary");
    expect(briefingSectionTitle(es, "Executive Summary")).toBe("Resumen ejecutivo");
    expect(briefingSectionTitle(es, "Durable Changes")).toBe("Cambios durables");
    expect(briefingSectionTitle(es, "Recommended Next Actions")).toBe(
      "Acciones siguientes recomendadas",
    );
    expect(briefingSectionTitle(es, "Priorities")).toBe("Prioridades");
    expect(briefingSectionTitle(es, "Strategic Priorities")).toBe("Prioridades estratégicas");
    expect(briefingSectionTitle(es, "Upcoming Scheduled Jobs")).toBe(
      "Trabajos programados próximos",
    );
    expect(briefingSectionTitle(es, "Open Loops")).toBe("Ciclos abiertos");
    expect(briefingSectionTitle(es, "Awareness Digest")).toBe("Resumen de conciencia");
    expect(briefingSectionTitle(es, "Needs Attention Today")).toBe("Requiere atención hoy");
    expect(briefingSectionTitle(es, "Inbox Summary")).toBe("Resumen de bandeja de entrada");
    expect(briefingSectionTitle(es, "Agent Evolution")).toBe("Evolución del agente");
    // Unknown section titles keep their literal wire text.
    expect(briefingSectionTitle(es, "Custom Section")).toBe("Custom Section");
  });

  it("resolves the remaining briefing copy in both languages", () => {
    const en = createTranslator("en");
    const es = createTranslator("es-ES");
    expect(en("settings.briefing.allWorkspaces")).toBe("All Workspaces");
    expect(es("settings.briefing.allWorkspaces")).toBe("Todos los espacios de trabajo");
    expect(es("settings.briefing.noWorkspace")).toBe(
      "No se encontró ningún espacio de trabajo. Crea o selecciona uno primero.",
    );
    expect(es("settings.briefing.generateError")).toBe("No se pudo generar el informe");
    expect(es("settings.briefing.nothingLast24h")).toBe(
      "Nada que informar de las últimas 24 horas.",
    );
    expect(es("settings.briefing.nothingToReport")).toBe("Nada que informar");
    expect(es("settings.briefing.emptyHintSelect")).toBe(
      "Selecciona un espacio de trabajo para crear un informe diario",
    );
  });
});
