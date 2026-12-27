import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MenuItemConstructorOptions } from "electron";
import {
  buildTrayMenuTemplate,
  trayStatusText,
  type TrayMenuHandlers,
  type TrayMenuInput,
} from "../tray-menu";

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

import { currentDesktopLanguage, watchDesktopLanguage } from "../../i18n/current-language";

type Item = MenuItemConstructorOptions;

function makeHandlers() {
  const handlers: TrayMenuHandlers = {
    showQuickInput: vi.fn(),
    newTask: vi.fn(),
    selectWorkspace: vi.fn(),
    toggleWindow: vi.fn(),
    openSettings: vi.fn(),
    openAbout: vi.fn(),
    checkForUpdates: vi.fn(),
    quit: vi.fn(),
    setChroniclePaused: vi.fn(),
  };
  return handlers;
}

function makeInput(overrides: Partial<TrayMenuInput> = {}): TrayMenuInput {
  return {
    statusText: "Ready",
    workspaces: [{ id: "ws-1", name: "My $Workspace {draft}" }],
    channels: [
      { name: "Slack $& Co", type: "slack", status: "connected" },
      { name: "Email", type: "imap", status: "error" },
    ],
    windowVisible: true,
    chroniclePaused: null,
    handlers: makeHandlers(),
    ...overrides,
  };
}

function labels(template: Item[]): Array<string | undefined> {
  return template.map((item) => item.label ?? item.type);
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

function click(item: Item | undefined): void {
  item?.click?.(undefined as never, undefined as never, undefined as never);
}

describe("tray menu template", () => {
  it("labels the menu in English", () => {
    const template = buildTrayMenuTemplate(makeInput({ language: "en" }));
    expect(labels(template)).toEqual([
      "Ready",
      "separator",
      "Quick Task...",
      "New Task...",
      "separator",
      "Workspaces",
      "Channels",
      "separator",
      "Hide Window",
      "Settings...",
      "About CoWork OS",
      "Check for Updates...",
      "separator",
      "Quit CoWork OS",
    ]);
  });

  it("labels the menu in Spanish (es-ES)", () => {
    const template = buildTrayMenuTemplate(makeInput({ language: "es-ES" }));
    expect(labels(template)).toEqual([
      "Ready",
      "separator",
      "Tarea rápida...",
      "Nueva tarea...",
      "separator",
      "Espacios de trabajo",
      "Canales",
      "separator",
      "Ocultar ventana",
      "Ajustes...",
      "Acerca de CoWork OS",
      "Buscar actualizaciones...",
      "separator",
      "Salir de CoWork OS",
    ]);
  });

  it("preserves accelerators across languages", () => {
    for (const language of ["en", "es-ES"] as const) {
      const template = buildTrayMenuTemplate(makeInput({ language }));
      const accelerators = template.map((item) => item.accelerator).filter(Boolean);
      expect(accelerators).toEqual([
        "CmdOrCtrl+Shift+Space",
        "CmdOrCtrl+N",
        "CmdOrCtrl+H",
        "CmdOrCtrl+,",
        "CmdOrCtrl+Q",
      ]);
    }
  });

  it("keeps workspace and channel names verbatim in both languages", () => {
    for (const language of ["en", "es-ES"] as const) {
      const template = buildTrayMenuTemplate(makeInput({ language }));
      const workspaces = findByLabel(
        template,
        language === "en" ? "Workspaces" : "Espacios de trabajo",
      )?.submenu as Item[];
      expect(workspaces.map((item) => item.label)).toEqual(["My $Workspace {draft}"]);

      const channels = findByLabel(template, language === "en" ? "Channels" : "Canales")
        ?.submenu as Item[];
      expect(channels.map((item) => item.label)).toEqual([
        "🟢 Slack $& Co (slack)",
        "🔴 Email (imap)",
      ]);
    }
  });

  it("shows the empty states translated", () => {
    const en = buildTrayMenuTemplate(makeInput({ language: "en", workspaces: [], channels: [] }));
    expect(findByLabel(en, "Workspaces")?.submenu).toEqual([
      { label: "No workspaces", enabled: false },
    ]);
    expect(findByLabel(en, "Channels")?.submenu).toEqual([
      { label: "No channels configured", enabled: false },
    ]);

    const es = buildTrayMenuTemplate(
      makeInput({ language: "es-ES", workspaces: [], channels: [] }),
    );
    expect(findByLabel(es, "Espacios de trabajo")?.submenu).toEqual([
      { label: "No hay espacios de trabajo", enabled: false },
    ]);
    expect(findByLabel(es, "Canales")?.submenu).toEqual([
      { label: "No hay canales configurados", enabled: false },
    ]);
  });

  it("wires the same actions in both languages", () => {
    for (const language of ["en", "es-ES"] as const) {
      const handlers = makeHandlers();
      const template = buildTrayMenuTemplate(makeInput({ language, handlers }));
      const quick = language === "en" ? "Quick Task..." : "Tarea rápida...";
      const newTask = language === "en" ? "New Task..." : "Nueva tarea...";
      const settings = language === "en" ? "Settings..." : "Ajustes...";
      const about = language === "en" ? "About CoWork OS" : "Acerca de CoWork OS";
      const updates = language === "en" ? "Check for Updates..." : "Buscar actualizaciones...";
      const quit = language === "en" ? "Quit CoWork OS" : "Salir de CoWork OS";
      const hide = language === "en" ? "Hide Window" : "Ocultar ventana";

      click(findByLabel(template, quick));
      click(findByLabel(template, newTask));
      click(findByLabel(template, hide));
      click(findByLabel(template, settings));
      click(findByLabel(template, about));
      click(findByLabel(template, updates));
      click(findByLabel(template, quit));
      const workspaces = findByLabel(
        template,
        language === "en" ? "Workspaces" : "Espacios de trabajo",
      )?.submenu as Item[];
      click(workspaces[0]);

      expect(handlers.showQuickInput).toHaveBeenCalledOnce();
      expect(handlers.newTask).toHaveBeenCalledOnce();
      expect(handlers.toggleWindow).toHaveBeenCalledOnce();
      expect(handlers.openSettings).toHaveBeenCalledOnce();
      expect(handlers.openAbout).toHaveBeenCalledOnce();
      expect(handlers.checkForUpdates).toHaveBeenCalledOnce();
      expect(handlers.quit).toHaveBeenCalledOnce();
      expect(handlers.selectWorkspace).toHaveBeenCalledWith("ws-1");
    }
  });

  it("shows Show Window when the window is hidden, translated", () => {
    const en = buildTrayMenuTemplate(makeInput({ language: "en", windowVisible: false }));
    expect(findByLabel(en, "Show Window")).toBeDefined();
    const es = buildTrayMenuTemplate(makeInput({ language: "es-ES", windowVisible: false }));
    expect(findByLabel(es, "Mostrar ventana")).toBeDefined();
  });

  it("offers the Chronicle pause/resume item only when Chronicle is enabled", () => {
    const hidden = buildTrayMenuTemplate(makeInput({ language: "es-ES", chroniclePaused: null }));
    expect(findByLabel(hidden, "Pausar Chronicle")).toBeUndefined();
    expect(findByLabel(hidden, "Reanudar Chronicle")).toBeUndefined();

    const handlers = makeHandlers();
    const paused = buildTrayMenuTemplate(
      makeInput({ language: "es-ES", chroniclePaused: true, handlers }),
    );
    const resume = findByLabel(paused, "Reanudar Chronicle");
    expect(resume).toBeDefined();
    click(resume);
    expect(handlers.setChroniclePaused).toHaveBeenCalledWith(false);

    const running = buildTrayMenuTemplate(makeInput({ language: "en", chroniclePaused: false }));
    expect(findByLabel(running, "Pause Chronicle")).toBeDefined();
  });
});

describe("trayStatusText", () => {
  it("formats the English status line with singular and plural variants", () => {
    expect(
      trayStatusText("en", { activeTaskCount: 1, connectedChannels: 0, chroniclePaused: false }),
    ).toBe("Working on 1 task");
    expect(
      trayStatusText("en", { activeTaskCount: 3, connectedChannels: 0, chroniclePaused: false }),
    ).toBe("Working on 3 tasks");
    expect(
      trayStatusText("en", { activeTaskCount: 0, connectedChannels: 1, chroniclePaused: false }),
    ).toBe("1 channel connected");
    expect(
      trayStatusText("en", { activeTaskCount: 0, connectedChannels: 2, chroniclePaused: false }),
    ).toBe("2 channels connected");
    expect(
      trayStatusText("en", { activeTaskCount: 0, connectedChannels: 0, chroniclePaused: true }),
    ).toBe("Chronicle paused");
    expect(
      trayStatusText("en", { activeTaskCount: 2, connectedChannels: 0, chroniclePaused: true }),
    ).toBe("Chronicle paused • Working on 2 tasks");
    expect(
      trayStatusText("en", { activeTaskCount: 0, connectedChannels: 0, chroniclePaused: false }),
    ).toBe("Ready");
  });

  it("formats the Spanish status line with singular and plural variants", () => {
    expect(
      trayStatusText("es-ES", { activeTaskCount: 1, connectedChannels: 0, chroniclePaused: false }),
    ).toBe("Trabajando en 1 tarea");
    expect(
      trayStatusText("es-ES", { activeTaskCount: 3, connectedChannels: 0, chroniclePaused: false }),
    ).toBe("Trabajando en 3 tareas");
    expect(
      trayStatusText("es-ES", { activeTaskCount: 0, connectedChannels: 1, chroniclePaused: false }),
    ).toBe("1 canal conectado");
    expect(
      trayStatusText("es-ES", { activeTaskCount: 0, connectedChannels: 2, chroniclePaused: false }),
    ).toBe("2 canales conectados");
    expect(
      trayStatusText("es-ES", { activeTaskCount: 0, connectedChannels: 0, chroniclePaused: true }),
    ).toBe("Chronicle en pausa");
    expect(
      trayStatusText("es-ES", { activeTaskCount: 0, connectedChannels: 2, chroniclePaused: true }),
    ).toBe("Chronicle en pausa • 2 canales conectados");
    expect(
      trayStatusText("es-ES", { activeTaskCount: 0, connectedChannels: 0, chroniclePaused: false }),
    ).toBe("Listo");
  });
});

describe("tray menu language updates", () => {
  beforeEach(() => {
    mocks.settings = {};
    mocks.listeners.clear();
    vi.clearAllMocks();
  });

  it("rebuilds the menu in hot when the persisted language changes", () => {
    let template = buildTrayMenuTemplate(makeInput({ language: currentDesktopLanguage() }));
    const stop = watchDesktopLanguage((language) => {
      template = buildTrayMenuTemplate(makeInput({ language }));
    });

    expect(labels(template)).toContain("Quick Task...");
    mocks.emit({ language: "es-ES" });
    expect(labels(template)).toContain("Tarea rápida...");
    expect(labels(template)).not.toContain("Quick Task...");
    // User data survives the rebuild untouched.
    const channels = findByLabel(template, "Canales")?.submenu as Item[];
    expect(channels.map((item) => item.label)).toContain("🟢 Slack $& Co (slack)");
    stop();
  });
});
