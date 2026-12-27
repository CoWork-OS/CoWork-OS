import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileViewerResult } from "../../../electron/preload";
import { changeLanguage } from "../../i18n";
import { DocumentArtifactViewer } from "../DocumentArtifactViewer";
import { InlineImagePreview } from "../InlineImagePreview";

// Run the real initial-load effects and read the component trees without Electron.
const hooks = vi.hoisted(() => ({
  index: 0,
  state: [] as Array<{ value: unknown }>,
  effects: [] as Array<() => void>,
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: (initial: unknown) => {
    const slot = (hooks.state[hooks.index++] ??= { value: initial });
    return [slot.value, (value: unknown) => (slot.value = value)];
  },
  useRef: (value: unknown) => ({ current: value }),
  useEffect: (effect: () => void) => hooks.effects.push(effect),
  useLayoutEffect: (effect: () => void) => hooks.effects.push(effect),
  useContext: () => "ready",
  useCallback: (callback: unknown) => callback,
  useMemo: (compute: () => unknown) => compute(),
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
}));

vi.mock("../../hooks/useVoiceInput", () => ({ useVoiceInput: () => ({ state: "idle" }) }));

type Element = ReactElement<Record<string, unknown>>;

function elements(tree: unknown): Element[] {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const element = tree as Element;
  return [element, ...elements(element.props.children)];
}

function render(component: () => ReactElement) {
  hooks.index = 0;
  return elements(component());
}

async function load(component: () => ReactElement, readResult: FileViewerResult) {
  let completeRead!: (result: FileViewerResult) => void;
  vi.mocked(window.electronAPI.readFileForViewer).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        completeRead = resolve;
      }),
  );
  expect(render(component)[0].props.lang).toBe("en");
  hooks.effects.splice(0).forEach((effect) => effect());
  await changeLanguage("es-ES");
  completeRead(readResult);
  // The document viewer chains then/catch/finally before clearing its loading state.
  for (let step = 0; step < 3; step += 1) await Promise.resolve();
  return render(component);
}

const filePath = "/workspace/Plan {$&}.rtf";
const renderDocument = () =>
  DocumentArtifactViewer({
    filePath,
    workspacePath: "/workspace",
    mode: "sidebar",
    onClose: vi.fn(),
    onFullscreen: vi.fn(),
    onExitFullscreen: vi.fn(),
  });

const documentData = {
  path: filePath,
  fileName: "Plan {$&}.rtf",
  fileType: "document" as const,
  size: 1,
};

beforeEach(() => {
  hooks.state = [];
  hooks.effects = [];
  vi.stubGlobal("window", { electronAPI: { readFileForViewer: vi.fn(), openFile: vi.fn() } });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await changeLanguage("en");
});

describe("localized artifact previews", () => {
  it("renders a supported document with its filename and text intact", async () => {
    const tree = await load(renderDocument, {
      success: true,
      data: { ...documentData, content: "Original document text {$&}." },
    });
    expect(tree[0].props.lang).toBe("es-ES");
    expect(tree.some((node) => node.props.children === "Plan {$&}.rtf")).toBe(true);
    expect(tree.some((node) => node.props.children === "Original document text {$&}.")).toBe(true);
    expect(tree.some((node) => node.props.children === "Vista previa no disponible")).toBe(false);
  });

  it("shows the unavailable preview notice and offers to open the original file", async () => {
    const tree = await load(renderDocument, {
      success: true,
      data: { ...documentData, content: null },
    });
    expect(tree.some((node) => node.props.children === "Vista previa no disponible")).toBe(true);
    expect(
      tree.some(
        (node) => node.props.children === "No hay una vista previa del documento en la aplicación.",
      ),
    ).toBe(true);
    const open = tree.find(
      (node) =>
        node.type === "button" &&
        Array.isArray(node.props.children) &&
        node.props.children.includes("Abrir en otra aplicación"),
    );
    expect(open).toBeDefined();
    if (typeof open?.props.onClick !== "function") throw new Error("Expected an open action");
    open.props.onClick();
    expect(window.electronAPI.openFile).toHaveBeenCalledWith(filePath, "/workspace");
  });

  it.each([
    [undefined, "No se ha podido cargar el documento"],
    ["External diagnostic {$&}", "External diagnostic {$&}"],
  ])(
    "uses the current language for a missing fallback and preserves diagnostics (%s)",
    async (error, message) => {
      const tree = await load(renderDocument, { success: false, error });
      expect(tree.some((node) => node.props.children === message)).toBe(true);
      expect(window.electronAPI.readFileForViewer).toHaveBeenCalledOnce();
    },
  );

  it("translates the download label but keeps the image URL and downloaded filename", async () => {
    const fileName = "Gráfico {$&}.png";
    const content = "data:image/png;base64,AA==";
    const tree = await load(
      () => InlineImagePreview({ filePath: `/workspace/${fileName}`, workspacePath: "/workspace" }),
      {
        success: true,
        data: { path: `/workspace/${fileName}`, fileType: "image", content, fileName, size: 1 },
      },
    );
    expect(tree.find((node) => node.type === "a")?.props).toMatchObject({
      title: "Descargar imagen",
      "aria-label": `Descargar ${fileName}`,
      download: fileName,
      href: content,
    });
  });
});
