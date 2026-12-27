import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MenuItemConstructorOptions } from "electron";
import { buildApplicationMenuTemplate, type ApplicationMenuHandlers } from "../application-menu";

const mocks = vi.hoisted(() => {
  let settings: { language?: unknown } = {};
  const listeners = new Set<(settings: { language?: unknown }) => void>();
  return {
    get settings() {
      return settings;
    },
    set settings(value: { language?: unknown }) {
      settings = value;
    },
    listeners,
    emit(next: { language?: unknown }) {
      settings = next;
      for (const listener of listeners) listener(next);
    },
  };
});

vi.mock("../../settings/appearance-manager", () => ({
  AppearanceManager: {
    loadSettings: vi.fn(() => mocks.settings),
    onChange: vi.fn((listener: (settings: { language?: unknown }) => void) => {
      mocks.listeners.add(listener);
      return () => mocks.listeners.delete(listener);
    }),
  },
}));

vi.mock("../../database/SecureSettingsRepository", () => ({
  SecureSettingsRepository: {
    isInitialized: vi.fn(() => true),
  },
}));

import { currentDesktopLanguage, watchDesktopLanguage } from "../current-language";

const APP_NAME = "CoWork OS";

function makeHandlers() {
  const calls: string[] = [];
  const handlers: ApplicationMenuHandlers = {
    checkForUpdates: () => calls.push("checkForUpdates"),
    openSettings: () => calls.push("openSettings"),
    newTask: () => calls.push("newTask"),
    openProjectPage: () => calls.push("openProjectPage"),
  };
  return { handlers, calls };
}

type Item = MenuItemConstructorOptions;

function topLabels(template: Item[]): Array<string | undefined> {
  return template.map((item) => item.label);
}

function submenu(template: Item[], index: number): Item[] {
  return (template[index].submenu as Item[]) ?? [];
}

/** Projects a template to its language-independent skeleton. */
function skeleton(items: Item[]): unknown[] {
  return items.map((item) => ({
    role: item.role,
    type: item.type,
    accelerator: item.accelerator,
    enabled: item.enabled,
    submenu: Array.isArray(item.submenu) ? skeleton(item.submenu as Item[]) : undefined,
  }));
}

function findByLabel(items: Item[], label: string): Item | undefined {
  for (const item of items) {
    if (item.label === label) return item;
    if (Array.isArray(item.submenu)) {
      const found = findByLabel(item.submenu as Item[], label);
      if (found) return found;
    }
  }
  return undefined;
}

describe("application menu template", () => {
  it("labels the menu in English", () => {
    const { handlers } = makeHandlers();
    const template = buildApplicationMenuTemplate("en", APP_NAME, handlers);
    expect(topLabels(template)).toEqual([APP_NAME, "File", "Edit", "View", "Window", undefined]);
    expect(submenu(template, 0).map((item) => item.label ?? item.role ?? item.type)).toEqual([
      "about",
      "Check for Updates...",
      "separator",
      "Settings...",
      "separator",
      "services",
      "separator",
      "hide",
      "hideOthers",
      "unhide",
      "separator",
      "quit",
    ]);
    expect(submenu(template, 1).map((item) => item.label ?? item.role ?? item.type)).toEqual([
      "New Task",
      "close",
    ]);
    expect(findByLabel(template, "CoWork OS on GitHub")).toBeDefined();
  });

  it("labels the menu in Spanish (es-ES)", () => {
    const { handlers } = makeHandlers();
    const template = buildApplicationMenuTemplate("es-ES", APP_NAME, handlers);
    expect(topLabels(template)).toEqual([
      APP_NAME,
      "Archivo",
      "Edición",
      "Visualización",
      "Ventana",
      undefined,
    ]);
    expect(submenu(template, 0).map((item) => item.label ?? item.role ?? item.type)).toEqual([
      "about",
      "Buscar actualizaciones...",
      "separator",
      "Ajustes...",
      "separator",
      "services",
      "separator",
      "hide",
      "hideOthers",
      "unhide",
      "separator",
      "quit",
    ]);
    expect(submenu(template, 1).map((item) => item.label ?? item.role ?? item.type)).toEqual([
      "Nueva tarea",
      "close",
    ]);
    expect(findByLabel(template, "CoWork OS en GitHub")).toBeDefined();
  });

  it("preserves roles, accelerators, separators and enabled flags across languages", () => {
    const { handlers } = makeHandlers();
    const en = buildApplicationMenuTemplate("en", APP_NAME, handlers);
    const es = buildApplicationMenuTemplate("es-ES", APP_NAME, handlers);
    expect(skeleton(es)).toEqual(skeleton(en));
    expect(findByLabel(es, "Ajustes...")?.accelerator).toBe("Command+,");
    expect(findByLabel(es, "Nueva tarea")?.accelerator).toBe("Command+N");
    expect(findByLabel(en, "Settings...")?.accelerator).toBe("Command+,");
    expect(findByLabel(en, "New Task")?.accelerator).toBe("Command+N");
  });

  it("wires the same actions in both languages", () => {
    const { handlers, calls } = makeHandlers();
    for (const language of ["en", "es-ES"] as const) {
      calls.length = 0;
      const template = buildApplicationMenuTemplate(language, APP_NAME, handlers);
      findByLabel(template, language === "en" ? "New Task" : "Nueva tarea")?.click?.(
        undefined as never,
        undefined as never,
        undefined as never,
      );
      findByLabel(template, language === "en" ? "Settings..." : "Ajustes...")?.click?.(
        undefined as never,
        undefined as never,
        undefined as never,
      );
      findByLabel(
        template,
        language === "en" ? "Check for Updates..." : "Buscar actualizaciones...",
      )?.click?.(undefined as never, undefined as never, undefined as never);
      findByLabel(
        template,
        language === "en" ? "CoWork OS on GitHub" : "CoWork OS en GitHub",
      )?.click?.(undefined as never, undefined as never, undefined as never);
      expect(calls).toEqual(["newTask", "openSettings", "checkForUpdates", "openProjectPage"]);
    }
  });
});

describe("application menu language updates", () => {
  beforeEach(() => {
    mocks.settings = {};
    mocks.listeners.clear();
    vi.clearAllMocks();
  });

  it("rebuilds the menu in hot when the persisted language changes", () => {
    const { handlers } = makeHandlers();
    let template = buildApplicationMenuTemplate(currentDesktopLanguage(), APP_NAME, handlers);
    const stop = watchDesktopLanguage((language) => {
      template = buildApplicationMenuTemplate(language, APP_NAME, handlers);
    });

    expect(topLabels(template)).toContain("File");
    mocks.emit({ language: "es-ES" });
    expect(topLabels(template)).toContain("Archivo");
    expect(topLabels(template)).not.toContain("File");

    mocks.emit({ language: "en" });
    expect(topLabels(template)).toContain("File");
    stop();
  });
});
