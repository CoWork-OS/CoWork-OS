import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserWindow, MenuItemConstructorOptions, PopupOptions } from "electron";
import { popupBrowserToolbarMenu } from "../browser-toolbar-menu";
import type { BrowserToolbarMenuRequest } from "../../../shared/browser-toolbar-menu";

const mock = vi.hoisted(() => ({ build: vi.fn(), popup: vi.fn() }));
vi.mock("electron", () => ({ Menu: { buildFromTemplate: mock.build } }));

const request: BrowserToolbarMenuRequest = {
  x: 120,
  y: 50,
  hasPage: true,
  viewports: [{ label: "Desktop", width: 1440, height: 900 }],
  activeViewport: "Desktop",
  snapshotOverlay: true,
  diagnosticsOpen: false,
};

function setup() {
  const window = {
    webContents: { getZoomFactor: () => 1.5 },
    getContentBounds: () => ({ width: 800, height: 600 }),
  } as BrowserWindow;
  const result = popupBrowserToolbarMenu(window, request);
  const template = mock.build.mock.calls[0][0] as MenuItemConstructorOptions[];
  const options = mock.popup.mock.calls[0][0] as PopupOptions;
  return { result, template, options, window };
}

beforeEach(() => {
  vi.clearAllMocks();
  mock.build.mockReturnValue({ popup: mock.popup });
});

describe("native browser toolbar menu", () => {
  it("opens over the window without capturing, hiding, resizing, or navigating the page", async () => {
    const { result, options, window } = setup();
    expect(options).toMatchObject({ window, x: 180, y: 75 });
    // The only window operations available are reads: no page handoff is necessary.
    options.callback!();
    expect(await result).toBeNull();
  });

  it.each([
    ["Annotate screenshot", "annotate"],
    ["Save screenshot", "screenshot"],
    ["Open in system browser", "external"],
    ["Fit to panel", "fit"],
    ["Desktop (1440 × 900)", "viewport:0"],
    ["Element outlines", "outlines"],
    ["Diagnostics", "diagnostics"],
  ])("returns the selected %s action", async (label, action) => {
    const { result, template, options } = setup();
    template.find((entry) => entry.label === label)!.click!(undefined!, undefined!, undefined!);
    options.callback!();
    expect(await result).toBe(action);
  });

  it("preserves viewport and overlay checkmarks", () => {
    const { template } = setup();
    expect(template.filter((entry) => entry.checked).map((entry) => entry.label)).toEqual([
      "Desktop (1440 × 900)",
      "Element outlines",
    ]);
  });

  it.each([
    [null, "Match app", "appearance:app"],
    ["light", "Light", "appearance:light"],
    ["dark", "Dark", "appearance:dark"],
  ] as const)(
    "preserves the local %s appearance choice and action",
    async (colorScheme, label, action) => {
      const window = {
        webContents: { getZoomFactor: () => 1 },
        getContentBounds: () => ({ width: 800, height: 600 }),
      } as BrowserWindow;
      const result = popupBrowserToolbarMenu(window, { ...request, colorScheme });
      const template = mock.build.mock.calls[0][0] as MenuItemConstructorOptions[];
      const appearance = template.filter((entry) =>
        ["Match app", "Light", "Dark"].includes(entry.label || ""),
      );
      expect(appearance.filter((entry) => entry.checked).map((entry) => entry.label)).toEqual([
        label,
      ]);
      appearance.find((entry) => entry.label === label)!.click!(undefined!, undefined!, undefined!);
      (mock.popup.mock.calls[0][0] as PopupOptions).callback!();
      expect(await result).toBe(action);
    },
  );

  it("disables page actions on a new tab", () => {
    void popupBrowserToolbarMenu(
      {
        webContents: { getZoomFactor: () => 1 },
        getContentBounds: () => ({ width: 800, height: 600 }),
      } as BrowserWindow,
      { ...request, hasPage: false },
    );
    const template = mock.build.mock.calls[0][0] as MenuItemConstructorOptions[];
    expect(template.slice(0, 3).every((entry) => entry.enabled === false)).toBe(true);
  });

  it("clamps invalid popup coordinates and ignores malformed viewport entries", () => {
    void popupBrowserToolbarMenu(
      {
        webContents: { getZoomFactor: () => 1 },
        getContentBounds: () => ({ width: 800, height: 600 }),
      } as BrowserWindow,
      {
        ...request,
        x: Infinity,
        y: 900,
        viewports: [null, { label: "Bad", width: -1, height: 5 }] as Any,
      },
    );
    expect(mock.popup.mock.calls[0][0]).toMatchObject({ x: 0, y: 600 });
    expect(
      mock.build.mock.calls[0][0].some((entry: MenuItemConstructorOptions) =>
        entry.label?.startsWith("Bad"),
      ),
    ).toBe(false);
  });
});

describe("native browser toolbar menu (es-ES)", () => {
  function setupEs(overrides: Partial<BrowserToolbarMenuRequest> = {}) {
    const window = {
      webContents: { getZoomFactor: () => 1.5 },
      getContentBounds: () => ({ width: 800, height: 600 }),
    } as BrowserWindow;
    const result = popupBrowserToolbarMenu(window, { ...request, ...overrides }, "es-ES");
    const template = mock.build.mock.calls[0][0] as MenuItemConstructorOptions[];
    const options = mock.popup.mock.calls[0][0] as PopupOptions;
    return { result, template, options };
  }

  const labelsOf = (template: MenuItemConstructorOptions[]) =>
    template.map((entry) => entry.label ?? entry.type);

  it("labels the menu in Spanish", () => {
    const { template } = setupEs();
    expect(labelsOf(template)).toEqual([
      "Anotar captura de pantalla",
      "Guardar captura de pantalla",
      "Abrir en el navegador del sistema",
      "separator",
      "Tamaño de página",
      "Ajustar al panel",
      "Desktop (1440 × 900)",
      "separator",
      "Contornos de elementos",
      "Diagnósticos",
    ]);
  });

  it.each([
    ["Anotar captura de pantalla", "annotate"],
    ["Guardar captura de pantalla", "screenshot"],
    ["Abrir en el navegador del sistema", "external"],
    ["Ajustar al panel", "fit"],
    ["Desktop (1440 × 900)", "viewport:0"],
    ["Contornos de elementos", "outlines"],
    ["Diagnósticos", "diagnostics"],
  ])("returns the same %s action in Spanish", async (label, action) => {
    const { result, template, options } = setupEs();
    template.find((entry) => entry.label === label)!.click!(undefined!, undefined!, undefined!);
    options.callback!();
    expect(await result).toBe(action);
  });

  it("labels the appearance section in Spanish, keeping the checked state", () => {
    const { template } = setupEs({ colorScheme: "dark" });
    const labels = labelsOf(template);
    expect(labels).toContain("Apariencia");
    expect(labels).toContain("Igual que la app");
    expect(labels).toContain("Claro");
    expect(labels).toContain("Oscuro");
    const dark = template.find((entry) => entry.label === "Oscuro");
    expect(dark).toMatchObject({ type: "checkbox", checked: true });
    const matchApp = template.find((entry) => entry.label === "Igual que la app");
    expect(matchApp).toMatchObject({ type: "checkbox", checked: false });
  });

  it("keeps viewport labels from the request verbatim", () => {
    const { template } = setupEs({
      viewports: [{ label: "Mi vista $& {x}", width: 100, height: 200 }],
      activeViewport: null,
    });
    expect(labelsOf(template)).toContain("Mi vista $& {x} (100 × 200)");
  });
});
