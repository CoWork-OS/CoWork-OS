import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SubconsciousRun } from "../../../shared/subconscious";
import { createTranslator } from "../../i18n/catalog";
import { useLanguage } from "../../i18n/useLanguage";
import { SubconsciousSettingsPanel, runImpactLabel } from "../SubconsciousSettingsPanel";

vi.mock("../../i18n/useLanguage", () => ({ useLanguage: vi.fn(() => "en") }));

const fakeRun = (patch: Partial<SubconsciousRun>): SubconsciousRun => ({
  id: "run-1",
  targetKey: "target-1",
  stage: "synthesizing",
  evidenceFingerprint: "fp",
  evidenceSummary: "summary",
  artifactRoot: "/tmp/artifacts",
  rejectedHypothesisIds: [],
  startedAt: 1,
  createdAt: 1,
  ...patch,
});

afterEach(() => {
  vi.mocked(useLanguage).mockReturnValue("en");
});

describe("SubconsciousSettingsPanel localization (lote 24A)", () => {
  it("renders the loading state in English and Spanish with lang", () => {
    const en = renderToStaticMarkup(<SubconsciousSettingsPanel />);
    expect(en).toContain('lang="en"');
    expect(en).toContain("Loading workflow intelligence settings...");
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const es = renderToStaticMarkup(<SubconsciousSettingsPanel />);
    expect(es).toContain('lang="es-ES"');
    expect(es).toContain("Cargando ajustes de inteligencia de flujos...");
  });

  it("resolves the weekly summary plurals in both languages", () => {
    const en = createTranslator("en");
    const es = createTranslator("es-ES");
    expect(en("settings.automationStudio.subconscious.weeklyTasks.one", { count: 1 })).toBe(
      "1 task",
    );
    expect(en("settings.automationStudio.subconscious.weeklyTasks.many", { count: 3 })).toBe(
      "3 tasks",
    );
    expect(es("settings.automationStudio.subconscious.weeklyTasks.one", { count: 1 })).toBe(
      "1 tarea",
    );
    expect(es("settings.automationStudio.subconscious.weeklyTasks.many", { count: 3 })).toBe(
      "3 tareas",
    );
    expect(en("settings.automationStudio.subconscious.weeklySuggestions.one", { count: 1 })).toBe(
      "1 suggestion",
    );
    expect(es("settings.automationStudio.subconscious.weeklySuggestions.one", { count: 1 })).toBe(
      "1 sugerencia",
    );
    expect(es("settings.automationStudio.subconscious.weeklySuggestions.many", { count: 2 })).toBe(
      "2 sugerencias",
    );
  });

  it("resolves the toast and confirm copy with plural variants", () => {
    const en = createTranslator("en");
    const es = createTranslator("es-ES");
    expect(en("settings.automationStudio.subconscious.settingsSavedMessage")).toBe(
      "Workflow Intelligence settings saved.",
    );
    expect(es("settings.automationStudio.subconscious.settingsSavedMessage")).toBe(
      "Ajustes de inteligencia de flujos guardados.",
    );
    expect(
      en("settings.automationStudio.subconscious.refreshMessage.one", { targets: 1, evidence: 4 }),
    ).toBe("Refreshed 1 target from 4 evidence signals.");
    expect(
      es("settings.automationStudio.subconscious.refreshMessage.one", { targets: 1, evidence: 4 }),
    ).toBe("Se actualizó 1 objetivo a partir de 4 señales de evidencia.");
    expect(
      es("settings.automationStudio.subconscious.refreshMessage.many", { targets: 3, evidence: 4 }),
    ).toBe("Se actualizaron 3 objetivos a partir de 4 señales de evidencia.");
    expect(es("settings.automationStudio.subconscious.resetMessage.one", { count: 1 })).toBe(
      "Historial de inteligencia de flujos restablecido. Se eliminó 1 registro.",
    );
    expect(es("settings.automationStudio.subconscious.resetMessage.many", { count: 5 })).toBe(
      "Historial de inteligencia de flujos restablecido. Se eliminaron 5 registros.",
    );
    expect(es("settings.automationStudio.subconscious.resetConfirm")).toContain("¿Eliminar");
    expect(
      es("settings.automationStudio.subconscious.runCompletedMessage", {
        id: "run-1",
        stage: "dispatching",
      }),
    ).toBe("Ejecución run-1 completada en la etapa dispatching.");
    expect(es("settings.automationStudio.subconscious.noEligibleTargetMessage")).toBe(
      "No se seleccionó ningún objetivo elegible.",
    );
    expect(es("settings.automationStudio.subconscious.targetDismissedMessage")).toBe(
      "Objetivo descartado de la cola activa.",
    );
  });

  it("maps the run impact labels in both languages", () => {
    const en = createTranslator("en");
    const es = createTranslator("es-ES");
    expect(runImpactLabel(en)).toBe("No runs yet");
    expect(runImpactLabel(es)).toBe("Aún no hay ejecuciones");
    expect(runImpactLabel(en, fakeRun({ dispatchStatus: "dispatched" }))).toBe(
      "Created follow-up work",
    );
    expect(runImpactLabel(es, fakeRun({ dispatchStatus: "dispatched" }))).toBe(
      "Creó trabajo de seguimiento",
    );
    expect(runImpactLabel(es, fakeRun({ outcome: "sleep" }))).toBe(
      "Permaneció en silencio correctamente",
    );
    expect(runImpactLabel(en, fakeRun({ outcome: "failed" }))).toBe("Needs attention");
    expect(runImpactLabel(es, fakeRun({ permissionDecision: "escalated" }))).toBe(
      "Esperando tu entrada",
    );
    expect(runImpactLabel(es, fakeRun({ outcome: "suggest" }))).toBe("Produjo una recomendación");
    expect(runImpactLabel(es, fakeRun({}))).toBe("Solo registró contexto");
  });

  it("keeps protocol values literal inside the localized meta templates", () => {
    const en = createTranslator("en");
    const es = createTranslator("es-ES");
    expect(
      en("settings.automationStudio.subconscious.targetMeta", {
        kind: "project",
        persistence: "durable",
        backlog: 2,
        outcome: "suggest",
      }),
    ).toBe("project | durable | backlog 2 | outcome suggest");
    expect(
      es("settings.automationStudio.subconscious.targetMeta", {
        kind: "project",
        persistence: "durable",
        backlog: 2,
        outcome: "suggest",
      }),
    ).toBe("project | durable | pendientes 2 | resultado suggest");
    expect(
      es("settings.automationStudio.subconscious.triggeredByHeartbeat", {
        mode: "balanced autopilot",
      }),
    ).toBe("Activado por el latido | balanced autopilot");
    expect(es("settings.automationStudio.subconscious.never")).toBe("Nunca");
    expect(es("settings.automationStudio.subconscious.none")).toBe("ninguno");
    expect(es("settings.automationStudio.subconscious.notAvailable")).toBe("n/d");
  });

  it("resolves the policy controls and autonomy mode options in Spanish", () => {
    const es = createTranslator("es-ES");
    expect(es("settings.automationStudio.subconscious.policyControlsTitle")).toBe(
      "Controles de política",
    );
    expect(es("settings.automationStudio.subconscious.enableLabel")).toBe(
      "Activar inteligencia de flujos",
    );
    expect(es("settings.automationStudio.subconscious.autonomyModeLabel")).toBe(
      "Modo de autonomía",
    );
    expect(es("settings.automationStudio.subconscious.autonomyRecommendationFirst")).toBe(
      "recomendación primero",
    );
    expect(es("settings.automationStudio.subconscious.autonomyBalancedAutopilot")).toBe(
      "autopiloto equilibrado",
    );
    expect(es("settings.automationStudio.subconscious.autonomyStrongAutonomy")).toBe(
      "autonomía fuerte",
    );
  });
});
