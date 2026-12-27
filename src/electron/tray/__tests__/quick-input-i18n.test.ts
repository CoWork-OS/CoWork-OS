import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  BrowserWindow: vi.fn(),
  screen: {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({ bounds: { x: 0, y: 0, width: 1200, height: 800 } }),
  },
  ipcMain: { handle: vi.fn() },
  clipboard: { writeText: vi.fn() },
}));

import { QuickInputWindow } from "../QuickInputWindow";
import { quickInputCopy } from "../quick-input-copy";
import { buildQuickInputHtml } from "../quick-input-html";

describe("quickInputCopy", () => {
  it("bundles the English copy", () => {
    expect(quickInputCopy("en")).toEqual({
      windowTitle: "Quick Task",
      close: "Close",
      copyResponse: "Copy Response",
      openInMain: "Open in Main App",
      newTask: "New Task",
      send: "Send",
      placeholder: "Ask anything...",
      processing: "Processing...",
      thinking: "Thinking",
      you: "You:",
      plan: "**Plan:**",
      unknownError: "Unknown error",
    });
  });

  it("bundles the Spanish copy", () => {
    expect(quickInputCopy("es-ES")).toEqual({
      windowTitle: "Tarea rápida",
      close: "Cerrar",
      copyResponse: "Copiar respuesta",
      openInMain: "Abrir en la app principal",
      newTask: "Nueva tarea",
      send: "Enviar",
      placeholder: "Pregunta lo que sea...",
      processing: "Procesando...",
      thinking: "Pensando",
      you: "Tú:",
      plan: "**Plan:**",
      unknownError: "Error desconocido",
    });
  });

  it("falls back to English when the language is missing at runtime", () => {
    expect(quickInputCopy(undefined as never).placeholder).toBe("Ask anything...");
  });
});

describe("buildQuickInputHtml", () => {
  it("builds the English window", () => {
    const html = buildQuickInputHtml(quickInputCopy("en"), "en");
    expect(html).toContain('<html lang="en">');
    expect(html).toContain("<title>Quick Task</title>");
    expect(html).toContain('placeholder="Ask anything..."');
    expect(html).toContain('title="Send"');
    expect(html).toContain('title="Close"');
    expect(html).toContain('title="Copy Response"');
    expect(html).toContain('title="Open in Main App"');
    expect(html).toContain('title="New Task"');
    expect(html).toContain("<span>Thinking<span");
  });

  it("builds the Spanish window with no English leftovers", () => {
    const html = buildQuickInputHtml(quickInputCopy("es-ES"), "es-ES");
    expect(html).toContain('<html lang="es-ES">');
    expect(html).toContain("<title>Tarea rápida</title>");
    expect(html).toContain('placeholder="Pregunta lo que sea..."');
    expect(html).toContain('title="Enviar"');
    expect(html).toContain('title="Cerrar"');
    expect(html).toContain('title="Copiar respuesta"');
    expect(html).toContain('title="Abrir en la app principal"');
    expect(html).toContain('title="Nueva tarea"');
    expect(html).toContain("<span>Pensando<span");
    expect(html).not.toContain("Ask anything");
    expect(html).not.toContain(">Thinking<");
    expect(html).not.toContain('title="Send"');
    expect(html).not.toContain('title="Close"');
  });

  it("keeps the document CSP and structure identical across languages", () => {
    const en = buildQuickInputHtml(quickInputCopy("en"), "en");
    const es = buildQuickInputHtml(quickInputCopy("es-ES"), "es-ES");
    const csp = /content="default-src[^"]*"/;
    expect(es.match(csp)?.[0]).toBe(en.match(csp)?.[0]);
    for (const marker of [
      'id="taskInput"',
      'id="submitBtn"',
      'id="responseArea"',
      'id="loadingIndicator"',
    ]) {
      expect(es).toContain(marker);
      expect(en).toContain(marker);
    }
  });
});

describe("QuickInputWindow.setLanguage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function makeWindow() {
    const executeJavaScript = vi.fn().mockResolvedValue(undefined);
    const win = {
      isDestroyed: () => false,
      getBounds: () => ({ x: 0, y: 0, width: 700, height: 80 }),
      setBounds: vi.fn(),
      webContents: { executeJavaScript },
    };
    return { win, executeJavaScript };
  }

  it("starts in the constructor language without requiring a later change", () => {
    // TrayManager passes the current desktop language at construction, so an
    // app that starts with es-ES persisted shows Spanish from the first show.
    const quickInput = new QuickInputWindow("es-ES");
    const { win, executeJavaScript } = makeWindow();
    (quickInput as unknown as { window: unknown }).window = win;
    (quickInput as unknown as { currentQuestion: string }).currentQuestion = "Hola";

    quickInput.showLoading();
    const js = executeJavaScript.mock.calls.map((call) => call[0] as string).join("\n");
    expect(js).toContain("Procesando...");
    expect(js).toContain("Tú:");
    expect(js).not.toContain("Processing...");
    expect(js).not.toContain("You:");

    // A same-language setLanguage is a no-op.
    executeJavaScript.mockClear();
    quickInput.setLanguage("es-ES");
    expect(executeJavaScript).not.toHaveBeenCalled();
  });

  it("updates the live window's strings in hot", () => {
    const quickInput = new QuickInputWindow();
    const { win, executeJavaScript } = makeWindow();
    (quickInput as unknown as { window: unknown }).window = win;

    quickInput.setLanguage("es-ES");
    expect(executeJavaScript).toHaveBeenCalledOnce();
    const js = executeJavaScript.mock.calls[0][0] as string;
    expect(js).toContain("Tarea rápida");
    expect(js).toContain("Pregunta lo que sea...");
    expect(js).toContain("Procesando...");
    expect(js).toContain("Pensando");
    expect(js).toContain("es-ES");
    expect(js).not.toContain("Ask anything");
  });

  it("does nothing when the language is unchanged or there is no window", () => {
    const quickInput = new QuickInputWindow();
    const { win, executeJavaScript } = makeWindow();
    (quickInput as unknown as { window: unknown }).window = win;

    quickInput.setLanguage("en");
    expect(executeJavaScript).not.toHaveBeenCalled();

    const withoutWindow = new QuickInputWindow();
    expect(() => withoutWindow.setLanguage("es-ES")).not.toThrow();
  });
});
