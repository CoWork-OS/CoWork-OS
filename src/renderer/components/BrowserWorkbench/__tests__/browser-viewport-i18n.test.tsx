import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ElectronAPI } from "../../../../electron/preload";
import { changeLanguage } from "../../../i18n";
import { BrowserWorkbenchView } from "../../BrowserWorkbenchView";
import { ToolbarMenu } from "../ToolbarMenu";

// Keep hook state and refs across renders without mounting a native browser surface.
const hooks = vi.hoisted(() => ({
  state: [] as Array<{ value: unknown }>,
  refs: [] as Array<{ current: unknown }>,
  effects: [] as Array<() => unknown>,
  stateIndex: 0,
  refIndex: 0,
}));

vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  function useState<T>(initial: T | (() => T)) {
    const slot = (hooks.state[hooks.stateIndex++] ??= {
      value: typeof initial === "function" ? (initial as () => T)() : initial,
    });
    return [
      slot.value as T,
      (next: T | ((value: T) => T)) => {
        slot.value = typeof next === "function" ? (next as (value: T) => T)(slot.value as T) : next;
      },
    ] as const;
  }
  return {
    ...react,
    useState,
    useRef: (initial: unknown) => (hooks.refs[hooks.refIndex++] ??= { current: initial }),
    useEffect: (effect: () => unknown) => hooks.effects.push(effect),
    useMemo: (factory: () => unknown) => factory(),
    useCallback: (callback: unknown) => callback,
    useReducer: (reducer: (state: unknown, action: unknown) => unknown, initial: unknown) => {
      const [state, setState] = useState(initial);
      return [state, (action: unknown) => setState((value: unknown) => reducer(value, action))];
    },
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
  };
});

type ViewportListener = Parameters<ElectronAPI["onBrowserWorkbenchViewport"]>[0];
type ContextActionListener = Parameters<ElectronAPI["onBrowserWorkbenchContextAction"]>[0];
const scope = { taskId: "task-1", sessionId: "session-1" };
const url = "https://docs.example/page";
const noop = () => undefined;
let onViewport: ViewportListener;
let onContextAction: ContextActionListener;
const createAnnotation = vi.fn(async () => ({ id: "annotation-1" }));

type NodeProps = {
  children?: ReactNode;
  className?: string;
  title?: string;
  role?: string;
  "aria-checked"?: boolean;
  style?: { width: string; height: string };
  onClick?: () => void;
  onChange?: (event: { target: { value: string } }) => void;
};

function elements(node: ReactNode): ReactElement<NodeProps>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<NodeProps>(node)) return [];
  return [node, ...elements(node.props.children)];
}

function render() {
  hooks.stateIndex = hooks.refIndex = 0;
  hooks.effects = [];
  const tree = elements(
    BrowserWorkbenchView({
      ...scope,
      initialUrl: url,
      mode: "sidebar",
      onClose: noop,
      onFullscreen: noop,
      onExitFullscreen: noop,
    }),
  );
  const toolbar = tree.find((node) => node.type === ToolbarMenu)!;
  const toolbarProps = toolbar.props as ComponentProps<typeof ToolbarMenu>;
  const menu = elements(ToolbarMenu(toolbarProps));
  const byClass = (className: string) => tree.find((node) => node.props.className === className)!;
  return {
    tree,
    openMenu: menu.find((node) => node.type === "button")!.props.onClick!,
    menuItem: (label: string) =>
      menu.find(
        (node) =>
          node.props.role === "menuitemcheckbox" &&
          elements(node.props.children).some(
            (child) => child.type === "span" && child.props.children === label,
          ),
      ),
    badge: byClass("browser-workbench-viewport-badge"),
    chip: byClass("browser-workbench-size-chip"),
    frame: tree.find((node) =>
      node.props.className?.split(" ").includes("browser-workbench-webview-frame"),
    )!,
    notice: byClass("browser-workbench-toolbar-notice"),
  };
}

beforeEach(() => {
  hooks.state = [];
  hooks.refs = [];
  createAnnotation.mockClear();
  vi.stubGlobal("window", {
    addEventListener: noop,
    removeEventListener: noop,
    electronAPI: {
      onBrowserWorkbenchViewport: (listener: ViewportListener) => {
        onViewport = listener;
      },
      onBrowserWorkbenchContextAction: (listener: ContextActionListener) => {
        onContextAction = listener;
      },
      inspectBrowserWorkbenchPoint: async () => ({
        success: true,
        target: { rect: { x: 10, y: 10, width: 20, height: 20 } },
      }),
      listAnnotations: async () => [],
      createAnnotation,
    },
  });
  render();
  // Register the real workbench event handlers; later re-renders retain these subscriptions.
  hooks.effects.forEach((effect) => effect());
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await changeLanguage("en");
});

describe("browser viewport language changes", () => {
  it("relabels a selected preset without changing its dimensions, menu selection or annotation data", async () => {
    await changeLanguage("es-ES");
    render().openMenu();
    render().menuItem("Tableta")!.props.onClick!();
    render().openMenu();

    for (const [language, label, title] of [
      ["es-ES", "Tableta", "Tableta: volver a ajustar al panel"],
      ["en", "Tablet", "Tablet: back to fit to panel"],
      ["es-ES", "Tableta", "Tableta: volver a ajustar al panel"],
    ] as const) {
      await changeLanguage(language);
      const view = render();
      expect(view.badge.props.children).toBe(label);
      expect(view.chip.props.title).toBe(title);
      expect(view.notice.props.children).toBe(label);
      expect(view.frame.props.style).toEqual({ width: "768px", height: "1024px" });
      expect(view.menuItem(label)?.props["aria-checked"]).toBe(true);
    }

    onContextAction({
      ...scope,
      tabId: "tab-1",
      at: 1,
      action: { kind: "annotate", x: 10, y: 10 },
    });
    await vi.waitFor(() =>
      expect(render().tree.some((node) => node.type === "textarea")).toBe(true),
    );
    render().tree.find((node) => node.type === "textarea")!.props.onChange!({
      target: { value: "Nota literal" },
    });
    render().tree.find((node) => node.type === "button" && node.props.children === "Guardar")!.props
      .onClick!();
    expect(createAnnotation).toHaveBeenCalledWith(
      expect.objectContaining({
        body: "Nota literal",
        targetRef: expect.objectContaining({
          viewport: { width: 768, height: 1024, mobile: true, label: "Tablet" },
        }),
      }),
    );
  });

  it.each([
    ["", "Móvil 412x915", "Mobile 412x915"],
    ["Custom device", "Custom device", "Custom device"],
  ])(
    "keeps agent viewport dimensions and preserves a literal label (%s)",
    async (label, spanish, english) => {
      await changeLanguage("es-ES");
      onViewport({
        ...scope,
        width: 412,
        height: 915,
        deviceScaleFactor: 1,
        mobile: true,
        label,
        at: 1,
      });
      expect(render().badge.props.children).toBe(spanish);
      await changeLanguage("en");
      expect(render().badge.props.children).toBe(english);
      expect(render().frame.props.style).toEqual({ width: "412px", height: "915px" });
    },
  );
});
