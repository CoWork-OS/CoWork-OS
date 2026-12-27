import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentImportItemResult } from "../../../shared/types";
import { createTranslator } from "../../i18n/catalog";
import { useLanguage } from "../../i18n/useLanguage";
import {
  AgentImportPanel,
  importResultItems,
  localizeImportReason,
} from "../AgentImport/AgentImportPanel";

vi.mock("../../i18n/useLanguage", () => ({ useLanguage: vi.fn(() => "en") }));

afterEach(() => {
  vi.mocked(useLanguage).mockReturnValue("en");
  vi.unstubAllGlobals();
});

describe("AgentImportPanel localization (lote 24A)", () => {
  it("renders the Settings header and loading copy in English by default", () => {
    vi.stubGlobal("window", { electronAPI: {} });
    const markup = renderToStaticMarkup(<AgentImportPanel />);
    expect(markup).toContain('lang="en"');
    expect(markup).toContain("<h3>Import</h3>");
    expect(markup).toContain("Looking for agents…");
    expect(markup).toContain("Hermes Agent, OpenClaw, Claude Code or Cursor");
  });

  it("renders the same panel in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    vi.stubGlobal("window", { electronAPI: {} });
    const markup = renderToStaticMarkup(<AgentImportPanel />);
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain("<h3>Importar</h3>");
    expect(markup).toContain("Buscando agentes…");
  });

  it("keeps the Onboarding compact variant free of the Settings heading in both languages", () => {
    vi.stubGlobal("window", { electronAPI: {} });
    const en = renderToStaticMarkup(<AgentImportPanel compact />);
    expect(en).not.toContain("<h3>");
    expect(en).toContain("Looking for agents…");
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const es = renderToStaticMarkup(<AgentImportPanel compact />);
    expect(es).not.toContain("<h3>");
    expect(es).toContain("Buscando agentes…");
  });

  it("neutralizes the empty state to «en este equipo» in Spanish", () => {
    const en = createTranslator("en");
    const es = createTranslator("es-ES");
    expect(en("agentImport.empty")).toContain("on this Mac");
    expect(es("agentImport.empty")).toContain("en este equipo");
    expect(es("agentImport.empty")).not.toContain("Mac");
  });

  it("keeps product names and the skills literal untouched in both languages", () => {
    const en = createTranslator("en");
    const es = createTranslator("es-ES");
    for (const t of [en, es]) {
      expect(t("agentImport.description")).toContain("Hermes Agent");
      expect(t("agentImport.description")).toContain("OpenClaw");
      expect(t("agentImport.description")).toContain("Claude Code");
      expect(t("agentImport.description")).toContain("Cursor");
      expect(t("agentImport.description")).toContain("skills");
    }
  });

  it("picks the singular and plural counter keys in both languages", () => {
    const en = createTranslator("en");
    const es = createTranslator("es-ES");
    expect(en("agentImport.importButton.one", { count: 1 })).toBe("Import 1 item");
    expect(en("agentImport.importButton.many", { count: 3 })).toBe("Import 3 items");
    expect(es("agentImport.importButton.one", { count: 1 })).toBe("Importar 1 elemento");
    expect(es("agentImport.importButton.many", { count: 3 })).toBe("Importar 3 elementos");
    expect(en("agentImport.notImportedSummary", { count: 2 })).toBe("Not imported (2)");
    expect(es("agentImport.notImportedSummary", { count: 2 })).toBe("No importados (2)");
    expect(en("agentImport.resultSummary", { imported: 2, source: "Hermes Agent" })).toBe(
      "2 imported from Hermes Agent.",
    );
    expect(
      es("agentImport.resultSummaryWithFailed", {
        imported: 2,
        source: "Hermes Agent",
        failed: 1,
      }),
    ).toBe("2 importados desde Hermes Agent, 1 fallidos.");
  });

  it("localizes the known apply.ts wire reasons in both languages", () => {
    const en = createTranslator("en");
    const es = createTranslator("es-ES");
    expect(localizeImportReason(en, "Already imported.")).toBe("Already imported.");
    expect(localizeImportReason(es, "Already imported.")).toBe("Ya importado.");
    expect(localizeImportReason(en, "Left out.")).toBe("Left out.");
    expect(localizeImportReason(es, "Left out.")).toBe("Se dejó fuera.");
    expect(
      localizeImportReason(
        es,
        "CoWork already has a custom persona; replace it in Settings > Personality.",
      ),
    ).toBe("CoWork ya tiene una persona personalizada; reemplázala en Ajustes > Personalidad.");
    expect(
      localizeImportReason(es, "The memory folder is off; turn it on in Settings > Memory."),
    ).toBe("La carpeta de memoria está desactivada; actívala en Ajustes > Memoria.");
    expect(localizeImportReason(es, "Credentials are left out unless you include them.")).toBe(
      "Las credenciales se dejan fuera salvo que las incluyas.",
    );
    expect(localizeImportReason(es, "Added switched off; turn it on in Settings > Channels.")).toBe(
      "Añadido apagado; actívalo en Ajustes > Canales.",
    );
  });

  it("localizes the parameterized wire reasons with controlled templates", () => {
    const en = createTranslator("en");
    const es = createTranslator("es-ES");
    const providerReason =
      "No OpenRouter key; include credentials or add one in Settings > Models.";
    expect(localizeImportReason(en, providerReason)).toBe(providerReason);
    expect(localizeImportReason(es, providerReason)).toBe(
      "Falta la clave de OpenRouter; incluye las credenciales o añade una en Ajustes > Modelos.",
    );
    expect(localizeImportReason(es, "A Telegram channel is already set up.")).toBe(
      "Ya hay un canal de Telegram configurado.",
    );
    expect(localizeImportReason(es, "2 written")).toBe("2 escritos");
    expect(localizeImportReason(es, "2 of 3 written; skipped: 1 Already imported.")).toBe(
      "2 de 3 escritos; omitidos: 1 Already imported.",
    );
    expect(localizeImportReason(es, "3 notes in the memory inbox to review")).toBe(
      "3 notas en la bandeja de memoria para revisar",
    );
  });

  it("falls back to the literal text for OS errors and unknown reasons", () => {
    const es = createTranslator("es-ES");
    expect(localizeImportReason(es, "EACCES: permission denied, open '/home/ana/.hermes'")).toBe(
      "EACCES: permission denied, open '/home/ana/.hermes'",
    );
    expect(localizeImportReason(es, "Runs a script, not a prompt.")).toBe(
      "Runs a script, not a prompt.",
    );
  });

  it("filters «Left out.» rows against the wire value, not the localized string", () => {
    const items: AgentImportItemResult[] = [
      { id: "a", category: "memory", label: "Memory", status: "imported" },
      { id: "b", category: "skill", label: "Skill", status: "skipped", reason: "Left out." },
      {
        id: "c",
        category: "skill",
        label: "Skill 2",
        status: "skipped",
        reason: "Already imported.",
      },
      { id: "d", category: "model", label: "Model", status: "failed", reason: "boom" },
    ];
    expect(importResultItems(items).map((item) => item.id)).toEqual(["a", "c", "d"]);
  });
});
