import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "../../i18n/catalog";
import { useLanguage } from "../../i18n/useLanguage";
import { WatchdogSettingsSection } from "../WatchdogSettingsSection";

vi.mock("../../i18n/useLanguage", () => ({ useLanguage: vi.fn(() => "en") }));

const globalWithWindow = globalThis as unknown as { window?: unknown };
const originalWindow = globalWithWindow.window;

function stubHost() {
  globalWithWindow.window = {
    electronAPI: {
      getWatchdogSettings: vi.fn(() => new Promise(() => {})),
      saveWatchdogSettings: vi.fn(),
    },
  };
}

afterEach(() => {
  vi.mocked(useLanguage).mockReturnValue("en");
  globalWithWindow.window = originalWindow;
});

describe("WatchdogSettingsSection ES-ES coverage (lote 24A)", () => {
  it("keeps the English default rendering pinned by the existing test", () => {
    stubHost();
    const markup = renderToStaticMarkup(React.createElement(WatchdogSettingsSection));
    expect(markup).toContain('lang="en"');
    expect(markup).toContain("<h3>Progress Watchdog</h3>");
    expect(markup).toContain("steering note");
  });

  it("renders the heading and description in Spanish with lang", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    stubHost();
    const markup = renderToStaticMarkup(React.createElement(WatchdogSettingsSection));
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain("<h3>Vigilante de progreso</h3>");
    expect(markup).toContain("nota de dirección");
    expect(markup).toContain("cada 5 minutos");
  });

  it("resolves the toggle labels, hints and error fallbacks in both languages", () => {
    const en = createTranslator("en");
    const es = createTranslator("es-ES");
    expect(en("settings.queue.watchdog.watchRunningLabel")).toBe("Watch running tasks");
    expect(es("settings.queue.watchdog.watchRunningLabel")).toBe("Vigilar tareas en ejecución");
    expect(en("settings.queue.watchdog.allowCancelLabel")).toBe(
      "Allow cancelling a task that keeps drifting",
    );
    expect(es("settings.queue.watchdog.allowCancelLabel")).toBe(
      "Permitir cancelar una tarea que sigue desviándose",
    );
    expect(en("settings.queue.watchdog.watchRunningHint", { after: 10, stall: 15 })).toBe(
      "Off by default. Checks start 10 minutes into a task; a task silent for 15 minutes counts as stalled.",
    );
    expect(es("settings.queue.watchdog.watchRunningHint", { after: 10, stall: 15 })).toBe(
      "Desactivado de forma predeterminada. Las comprobaciones empiezan 10 minutos después de iniciar una tarea; una tarea en silencio durante 15 minutos cuenta como atascada.",
    );
    expect(es("settings.queue.watchdog.allowCancelHint")).toBe(
      "Sin esto, el vigilante solo avisa y pausa. Con esto, una tarea que se desvía de nuevo tras haber sido pausada una vez se cancela.",
    );
    expect(es("settings.queue.watchdog.loadError")).toBe(
      "No se pudieron cargar los ajustes del vigilante.",
    );
    expect(es("settings.queue.watchdog.saveError")).toBe(
      "No se pudieron guardar los ajustes del vigilante.",
    );
    expect(es("settings.queue.watchdog.saveNotConfirmed")).toBe(
      "El host no confirmó el guardado de los ajustes del vigilante.",
    );
  });
});
