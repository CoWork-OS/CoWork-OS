import { describe, expect, it, vi } from "vitest";
import {
  type BrowserContextMenuDeps,
  buildBrowserContextMenuTemplate,
} from "../browser-context-menu";

function deps(overrides: Partial<BrowserContextMenuDeps> = {}) {
  const base = {
    owner: { taskId: "t", sessionId: "default", tabId: "a", kind: "tab" as const },
    contents: {
      canGoBack: () => true,
      canGoForward: () => false,
      goBack: vi.fn(),
      reload: vi.fn(),
      copy: vi.fn(),
      paste: vi.fn(),
      copyImageAt: vi.fn(),
      replaceMisspelling: vi.fn(),
      session: { addWordToSpellCheckerDictionary: vi.fn() },
    },
    writeText: vi.fn(),
    openTab: vi.fn(),
    openExternal: vi.fn(),
    sendAction: vi.fn(),
  };
  return { ...base, ...overrides };
}

const labels = (template: Array<{ label?: string; type?: string }>) =>
  template.map((item) => item.label || item.type);

const click = (template: Array<Any>, label: string) =>
  template.find((item) => item.label === label)?.click?.();

describe("browser page context menu", () => {
  it("offers navigation and workbench actions on the page background", () => {
    const d = deps();
    const template = buildBrowserContextMenuTemplate({ x: 5, y: 6 }, d);
    expect(labels(template)).toEqual([
      "Back",
      "Forward",
      "Reload",
      "separator",
      "Annotate This Element",
      "Take Screenshot",
    ]);
    expect(template.find((item) => item.label === "Forward")?.enabled).toBe(false);
    click(template, "Back");
    expect(d.contents.goBack).toHaveBeenCalled();
    click(template, "Annotate This Element");
    expect(d.sendAction).toHaveBeenCalledWith({ kind: "annotate", x: 5, y: 6 });
  });

  it("opens http(s) links as tabs and ignores other schemes", () => {
    const d = deps();
    const template = buildBrowserContextMenuTemplate(
      { x: 0, y: 0, linkURL: "https://example.com/doc" },
      d,
    );
    click(template, "Open Link in Background Tab");
    expect(d.openTab).toHaveBeenCalledWith("https://example.com/doc", true);
    click(template, "Copy Link Address");
    expect(d.writeText).toHaveBeenCalledWith("https://example.com/doc");

    const jsLink = buildBrowserContextMenuTemplate(
      { x: 0, y: 0, linkURL: "javascript:alert(1)" },
      deps(),
    );
    expect(labels(jsLink)).not.toContain("Open Link in New Tab");
  });

  it("offers spelling, editing, search and ask for a selection in a field", () => {
    const d = deps();
    const template = buildBrowserContextMenuTemplate(
      {
        x: 0,
        y: 0,
        isEditable: true,
        selectionText: "teh",
        misspelledWord: "teh",
        dictionarySuggestions: ["the", "ten"],
        editFlags: { canPaste: false },
        pageURL: "https://example.com/",
      },
      d,
    );
    expect(labels(template).slice(0, 3)).toEqual(["the", "ten", "Add to Dictionary"]);
    expect(template.find((item) => item.label === "Paste")?.enabled).toBe(false);
    click(template, "the");
    expect(d.contents.replaceMisspelling).toHaveBeenCalledWith("the");
    click(template, 'Search the web for "teh"');
    expect(d.sendAction).toHaveBeenCalledWith({ kind: "search", text: "teh" });
    click(template, "Ask CoWork About This");
    expect(d.sendAction).toHaveBeenCalledWith({
      kind: "ask",
      text: "teh",
      url: "https://example.com/",
    });
  });

  it("leaves workbench-only actions out of popup windows", () => {
    const template = buildBrowserContextMenuTemplate(
      { x: 0, y: 0 },
      deps({ owner: { taskId: "t", sessionId: "default", tabId: "p", kind: "popup" } }),
    );
    expect(labels(template)).not.toContain("Annotate This Element");
  });

  it("saves an image to the workspace", () => {
    const saveToWorkspace = vi.fn();
    const d = deps({ saveToWorkspace });
    const params = {
      x: 1,
      y: 2,
      mediaType: "image",
      hasImageContents: true,
      srcURL: "https://cdn.example/a.png",
    };
    const template = buildBrowserContextMenuTemplate(params, d);
    click(template, "Save Image to Workspace");
    expect(saveToWorkspace).toHaveBeenCalledWith("https://cdn.example/a.png");
    const blob = buildBrowserContextMenuTemplate({ ...params, srcURL: "blob:https://x/1" }, d);
    expect(labels(blob)).not.toContain("Save Image to Workspace");
  });
});

describe("browser page context menu (es-ES)", () => {
  it("labels navigation and workbench actions in Spanish, keeping the actions", () => {
    const d = deps({ language: "es-ES" });
    const template = buildBrowserContextMenuTemplate({ x: 5, y: 6 }, d);
    expect(labels(template)).toEqual([
      "Atrás",
      "Adelante",
      "Recargar",
      "separator",
      "Anotar este elemento",
      "Hacer captura de pantalla",
    ]);
    expect(template.find((item) => item.label === "Adelante")?.enabled).toBe(false);
    click(template, "Atrás");
    expect(d.contents.goBack).toHaveBeenCalled();
    click(template, "Anotar este elemento");
    expect(d.sendAction).toHaveBeenCalledWith({ kind: "annotate", x: 5, y: 6 });
  });

  it("keeps link URLs literal in Spanish labels and actions", () => {
    const d = deps({ language: "es-ES" });
    const url = "https://example.com/doc?a=$&b={c}";
    const template = buildBrowserContextMenuTemplate({ x: 0, y: 0, linkURL: url }, d);
    expect(labels(template)).toEqual([
      "Abrir enlace en una pestaña nueva",
      "Abrir enlace en segundo plano",
      "Abrir enlace en el navegador",
      "Copiar la dirección del enlace",
      "separator",
      "Anotar este elemento",
      "Hacer captura de pantalla",
    ]);
    click(template, "Abrir enlace en segundo plano");
    expect(d.openTab).toHaveBeenCalledWith(url, true);
    click(template, "Copiar la dirección del enlace");
    expect(d.writeText).toHaveBeenCalledWith(url);
  });

  it("labels editing and spelling in Spanish, keeping suggestions and flags", () => {
    const d = deps({ language: "es-ES" });
    const template = buildBrowserContextMenuTemplate(
      {
        x: 0,
        y: 0,
        isEditable: true,
        selectionText: "teh",
        misspelledWord: "teh",
        dictionarySuggestions: ["the", "ten"],
        editFlags: { canPaste: false },
        pageURL: "https://example.com/",
      },
      d,
    );
    expect(labels(template).slice(0, 3)).toEqual(["the", "ten", "Añadir al diccionario"]);
    expect(template.find((item) => item.label === "Pegar")?.enabled).toBe(false);
    expect(labels(template)).toContain("Deshacer");
    expect(labels(template)).toContain("Rehacer");
    expect(labels(template)).toContain("Cortar");
    expect(labels(template)).toContain("Copiar");
    expect(labels(template)).toContain("Seleccionar todo");
    click(template, "the");
    expect(d.contents.replaceMisspelling).toHaveBeenCalledWith("the");
  });

  it("shows the no-suggestions state translated", () => {
    const d = deps({ language: "es-ES" });
    const template = buildBrowserContextMenuTemplate(
      { x: 0, y: 0, isEditable: true, misspelledWord: "teh" },
      d,
    );
    expect(labels(template)).toContain("No hay sugerencias ortográficas");
    expect(labels(template)).toContain("Añadir al diccionario");
  });

  it("renders the search label with the selection literal, in Spanish word order", () => {
    const d = deps({ language: "es-ES" });
    const template = buildBrowserContextMenuTemplate(
      { x: 0, y: 0, selectionText: "teh $& {x}" },
      d,
    );
    expect(labels(template)).toContain('Buscar "teh $& {x}" en la web');
    expect(labels(template)).toContain("Preguntar a CoWork sobre esto");
    click(template, 'Buscar "teh $& {x}" en la web');
    expect(d.sendAction).toHaveBeenCalledWith({ kind: "search", text: "teh $& {x}" });
    click(template, "Preguntar a CoWork sobre esto");
    expect(d.sendAction).toHaveBeenCalledWith({
      kind: "ask",
      text: "teh $& {x}",
      url: "",
    });
  });

  it("keeps a caller-provided search engine label literal", () => {
    const d = deps({ language: "es-ES", searchLabel: 'DuckDuckGo $&"' });
    const template = buildBrowserContextMenuTemplate({ x: 0, y: 0, selectionText: "hola" }, d);
    expect(labels(template)).toContain('Buscar "hola" en DuckDuckGo $&"');
  });

  it("labels images and developer items in Spanish, keeping URLs literal", () => {
    const saveToWorkspace = vi.fn();
    const d = deps({ language: "es-ES", saveToWorkspace, developerMode: true });
    d.contents.inspectElement = vi.fn();
    const srcURL = "https://cdn.example/a.png?x=$&y={z}";
    const template = buildBrowserContextMenuTemplate(
      { x: 1, y: 2, mediaType: "image", hasImageContents: true, srcURL },
      d,
    );
    expect(labels(template)).toContain("Copiar imagen");
    expect(labels(template)).toContain("Copiar la dirección de la imagen");
    expect(labels(template)).toContain("Abrir imagen en una pestaña nueva");
    expect(labels(template)).toContain("Guardar imagen en el espacio de trabajo");
    expect(labels(template)).toContain("Inspeccionar elemento");
    click(template, "Guardar imagen en el espacio de trabajo");
    expect(saveToWorkspace).toHaveBeenCalledWith(srcURL);
    click(template, "Abrir imagen en una pestaña nueva");
    expect(d.openTab).toHaveBeenCalledWith(srcURL, false);
  });
});
