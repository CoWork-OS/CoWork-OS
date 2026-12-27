import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Task, UnifiedRecallResult } from "../../../../shared/types";
import { commandMenuCopy } from "../../../i18n/command-menu";
import { useLanguage } from "../../../i18n/useLanguage";
import { CommandMenu, type CommandMenuProps } from "../CommandMenu";
import {
  buildCommandMenuSections,
  buildMessageItems,
  buildSessionItems,
} from "../command-menu-model";
import { buildKeyboardShortcuts } from "../keyboard-shortcuts";

vi.mock("../../../i18n/useLanguage", () => ({ useLanguage: vi.fn(() => "en") }));

const noop = () => {};

function render(overrides: Partial<CommandMenuProps> = {}): string {
  return renderToStaticMarkup(
    createElement(CommandMenu, {
      tasks: [{ id: "t1", title: "Quarterly report", prompt: "", updatedAt: 1 } as Task],
      workspaceId: "ws-1",
      actions: [
        { id: "new", title: "New session", shortcut: "⌘N", action: { type: "new-session" } },
      ],
      settingsIndex: [{ tab: "voice", label: "Voice Mode", group: "General", terms: [] }],
      onClose: noop,
      onRunAction: noop,
      onOpenSession: noop,
      onOpenMessageHit: noop,
      onOpenSettingsTab: noop,
      ...overrides,
    }),
  );
}

describe("CommandMenu in Spanish", () => {
  afterEach(() => {
    vi.mocked(useLanguage).mockReturnValue("en");
    vi.unstubAllGlobals();
  });

  it("renders the dialog chrome, scope tabs and recent sessions in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const html = render();
    expect(html).toContain('aria-label="Menú de comandos"');
    expect(html).toContain('aria-label="Ámbito de búsqueda"');
    expect(html).toContain('lang="es-ES"');
    expect(html).toContain("Buscar sesiones, acciones, ajustes y mensajes");
    for (const scope of ["Todo", "Acciones", "Sesiones", "Ajustes", "Mensajes", "Atajos"]) {
      expect(html).toContain(`>${scope}</button>`);
    }
    expect(html).toContain("Sesiones recientes");
    expect(html).not.toContain("Recent sessions");
    // User content keeps its own text: the session title is not translated.
    expect(html).toContain("Quarterly report");
  });

  it("shows the Spanish empty and hint states", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    expect(render({ tasks: [], actions: [] })).toContain("Sin resultados");

    const globals = globalThis as { window?: unknown };
    const previous = globals.window;
    globals.window = { electronAPI: { searchWorkspaceFiles: async () => null } };
    try {
      const files = render({ onOpenFile: () => {}, initialScope: "files" });
      expect(files).toContain("Buscar sesiones, archivos, acciones, ajustes y mensajes");
      expect(files).toContain("Escribe al menos 2 caracteres para buscar archivos.");
      expect(
        render({ onOpenFile: () => {}, initialScope: "files", workspaceId: undefined }),
      ).toContain("Abre un espacio de trabajo para buscar en sus archivos.");
      expect(render({ initialScope: "messages", workspaceId: undefined })).toContain(
        "Abre un espacio de trabajo para buscar en sus mensajes.",
      );
    } finally {
      globals.window = previous;
    }
  });
});

describe("command menu model with the Spanish copy", () => {
  const copy = commandMenuCopy["es-ES"];
  const task = (id: string, title: string): Task =>
    ({ id, title, prompt: "", updatedAt: 0 }) as Task;

  it("labels sections and untitled sessions in Spanish", () => {
    const sections = buildCommandMenuSections({
      scope: "all",
      query: "",
      actions: [{ id: "new", title: "Nueva sesión", action: { type: "new-session" } }],
      tasks: [task("t1", "  ")],
      settings: [],
      messages: [],
      copy,
    });
    expect(sections.map((section) => [section.id, section.label])).toEqual([
      ["actions", "Acciones"],
      ["sessions", "Sesiones recientes"],
    ]);
    expect(sections[1].items[0]).toMatchObject({ title: "Sesión sin título" });

    const [untitled] = buildSessionItems([task("t9", "")], "", 5, copy);
    expect(untitled).toMatchObject({ title: "Sesión sin título" });
  });

  it("names message roles in Spanish and keeps snippets verbatim", () => {
    const hit = (rank: number) =>
      ({
        sourceType: "message",
        objectId: `t1:e-${rank}`,
        workspaceId: "ws-1",
        timestamp: rank,
        rank,
        snippet: "the original snippet",
        taskId: "t1",
        title: "Title t1",
        metadata: {
          eventType: "user_message",
          role: "user",
          eventId: `e-${rank}`,
          conversationId: `c-${rank}`,
          sessionTitle: "Title t1",
        },
      }) as UnifiedRecallResult;
    // Two hits in one session group together; each child row takes the role as its title.
    const items = buildMessageItems([hit(1), hit(2)], 5, new Map(), new Map(), true, copy);
    expect(items[0]).toMatchObject({ kind: "message-group", title: "Title t1" });
    expect(items[1]).toMatchObject({ title: "Tú", subtitle: "the original snippet" });
    // A single hit keeps the session title and puts the role in the detail line.
    const [single] = buildMessageItems([hit(1)], 5, new Map(), new Map(), true, copy);
    expect(single).toMatchObject({ kind: "message", title: "Title t1" });
    if (single.kind === "message") expect(single.detail).toContain("Tú");
  });

  it("defaults to English when no copy is passed", () => {
    const sections = buildCommandMenuSections({
      scope: "all",
      query: "",
      actions: [],
      tasks: [task("t1", "Hello")],
      settings: [],
      messages: [],
    });
    expect(sections.map((section) => section.label)).toEqual(["Recent sessions"]);
  });
});

describe("keyboard shortcuts in Spanish", () => {
  it("overrides titles and places and merges keywords with the English ones", () => {
    const list = buildKeyboardShortcuts(false, "es-ES");
    const menu = list.find((shortcut) => shortcut.id === "command-menu");
    expect(menu).toMatchObject({
      title: "Abrir el menú de comandos",
      where: "En cualquier parte",
      keys: "Ctrl+K",
    });
    expect(menu?.keywords).toContain("buscar");
    expect(menu?.keywords).toContain("search");

    const send = list.find((shortcut) => shortcut.id === "send");
    expect(send).toMatchObject({ title: "Enviar mensaje", where: "Compositor" });
  });

  it("keeps the English list verbatim by default", () => {
    const list = buildKeyboardShortcuts(false);
    expect(list.find((shortcut) => shortcut.id === "command-menu")).toMatchObject({
      title: "Open the command menu",
      where: "Anywhere",
    });
  });

  it("gives every shortcut a title and a place in both languages", () => {
    for (const language of ["en", "es-ES"] as const) {
      const list = buildKeyboardShortcuts(true, language);
      for (const shortcut of list) {
        expect(shortcut.title).not.toBe("");
        expect(shortcut.where).not.toBe("");
      }
    }
  });
});
