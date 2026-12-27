import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage } from "../../i18n";
import { CustomizePanel } from "../CustomizePanel";

const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  effects: [] as Array<() => void>,
  refs: [] as Array<{ current: unknown }>,
  stateIndex: 0,
  refIndex: 0,
}));

// Drives the component's state and effects in Node without a browser, so we can exercise
// loading packs, selecting a pack, searching, and switching language mid-session.
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useState(initial: unknown) {
      const index = hooks.stateIndex++;
      if (!(index in hooks.states)) {
        hooks.states[index] =
          typeof initial === "function" ? (initial as () => unknown)() : initial;
      }
      const set = (value: unknown) => {
        hooks.states[index] =
          typeof value === "function"
            ? (value as (previous: unknown) => unknown)(hooks.states[index])
            : value;
      };
      return [hooks.states[index], set];
    },
    useRef(initial: unknown) {
      const index = hooks.refIndex++;
      if (!(index in hooks.refs)) hooks.refs[index] = { current: initial };
      return hooks.refs[index];
    },
    useEffect(effect: () => void) {
      hooks.effects.push(effect);
    },
    useMemo(factory: () => unknown) {
      return factory();
    },
    useSyncExternalStore(_subscribe: unknown, snapshot: () => unknown) {
      return snapshot();
    },
  };
});

type AnyElement = ReactElement<{
  children?: unknown;
  className?: string;
  value?: string;
  onChange?: (event: { target: { value: string } }) => void;
  onClick?: () => void;
}>;

function elements(node: unknown): AnyElement[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as AnyElement;
  return [element, ...elements(element.props.children)];
}

function textOf(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (!node || typeof node !== "object" || !("props" in node)) return "";
  return textOf((node as AnyElement).props.children);
}

const PACK_ALPHA = {
  name: "pack-alpha",
  displayName: "Pack Alpha",
  version: "1.0.0",
  description: "Alpha pack description",
  bestFitWorkflows: ["support_ops"],
  outcomeExamples: ["Resolve a support ticket"],
  recommendedConnectors: ["slack"],
  tryAsking: ["Summarize this ticket"],
  skills: [{ id: "skill-alpha", name: "Skill Alpha", description: "Alpha skill" }],
  slashCommands: [],
  agentRoles: [],
  state: "registered",
  enabled: true,
  removable: true,
};

const PACK_BETA = {
  name: "pack-beta",
  displayName: "Pack Beta",
  version: "1.0.0",
  description: "Beta pack description",
  bestFitWorkflows: ["it_ops"],
  outcomeExamples: ["Triage an IT request"],
  recommendedConnectors: ["slack"],
  tryAsking: ["Triage this request"],
  skills: [{ id: "skill-beta", name: "Skill Beta", description: "Beta skill" }],
  slashCommands: [],
  agentRoles: [],
  state: "registered",
  enabled: true,
  removable: true,
};

function stubDesktopWindow(overrides: Record<string, unknown> = {}) {
  vi.stubGlobal("window", {
    electronAPI: {
      listPluginPacks: vi.fn().mockResolvedValue([PACK_ALPHA, PACK_BETA]),
      listQuarantinedImports: vi.fn().mockResolvedValue([]),
      checkPackUpdates: vi.fn().mockResolvedValue([]),
      ...overrides,
    },
  });
}

function resetHarness() {
  hooks.states = [];
  hooks.effects = [];
  hooks.refs = [];
  hooks.stateIndex = 0;
  hooks.refIndex = 0;
}

function renderPanel(props: Parameters<typeof CustomizePanel>[0] = {}) {
  hooks.stateIndex = 0;
  hooks.refIndex = 0;
  return CustomizePanel(props);
}

async function flushAsync() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

afterEach(async () => {
  vi.unstubAllGlobals();
  resetHarness();
  await changeLanguage("en");
});

describe("CustomizePanel localization", () => {
  it("switches EN to ES-ES while keeping the selected pack and the search query", async () => {
    await changeLanguage("en");
    stubDesktopWindow();
    resetHarness();
    renderPanel({ onNavigateToConnectors: () => {} });
    for (const effect of hooks.effects) effect();
    await flushAsync();

    let markup = renderToStaticMarkup(renderPanel({ onNavigateToConnectors: () => {} }));
    expect(markup).toContain('lang="en"');
    expect(markup).toContain("Feature Packs");
    expect(markup).toContain("Pack Alpha");
    expect(markup).toContain("Best for:");
    expect(markup).toContain("Support Ops");

    let tree = renderPanel({ onNavigateToConnectors: () => {} });
    elements(tree)
      .find((node) => node.props.className === "cp-search-input")
      ?.props.onChange?.({ target: { value: "beta" } });

    tree = renderPanel({ onNavigateToConnectors: () => {} });
    elements(tree)
      .find(
        (node) =>
          node.props.className?.includes("cp-sidebar-item") &&
          !node.props.className.includes("cp-sidebar-item--nav") &&
          textOf(node.props.children).includes("Pack Beta"),
      )
      ?.props.onClick?.();

    markup = renderToStaticMarkup(renderPanel({ onNavigateToConnectors: () => {} }));
    expect(markup).toContain("Pack Beta");
    expect(markup).toContain("IT Ops");

    await changeLanguage("es-ES");
    const spanishTree = renderPanel({ onNavigateToConnectors: () => {} });
    const spanishMarkup = renderToStaticMarkup(spanishTree);

    expect(spanishMarkup).toContain('lang="es-ES"');
    expect(spanishMarkup).toContain("Paquetes de funciones");
    expect(spanishMarkup).toContain("Ideal para:");
    expect(spanishMarkup).toContain("Operaciones de TI");
    expect(spanishMarkup).toContain("Configurar slack");
    expect(spanishMarkup).toContain("Pack Beta");
    expect(spanishMarkup).toContain('value="beta"');
    expect(spanishMarkup).not.toContain("habilidad");
    expect(
      elements(spanishTree).find((node) => node.props.className === "cp-search-input")?.props.value,
    ).toBe("beta");
  });

  it("renders the browser-host notices in both languages", async () => {
    vi.stubGlobal("window", {
      coworkBrowserHost: true,
      coworkBrowserHostInfo: {
        desktopMethods: {
          listPluginPacks: true,
          searchPackRegistry: true,
          togglePluginPack: true,
          togglePluginPackSkill: true,
        },
      },
      electronAPI: {
        listPluginPacks: vi.fn().mockResolvedValue([PACK_ALPHA]),
        listQuarantinedImports: vi.fn().mockResolvedValue([]),
        checkPackUpdates: vi.fn().mockResolvedValue([]),
      },
    });

    await changeLanguage("en");
    resetHarness();
    renderPanel();
    for (const effect of hooks.effects) effect();
    await flushAsync();
    let markup = renderToStaticMarkup(renderPanel());
    expect(markup).toContain(
      "This browser host can show installed pack details and toggle pack and skill states. Installing, importing, and creating packs requires the desktop app.",
    );

    await changeLanguage("es-ES");
    markup = renderToStaticMarkup(renderPanel());
    expect(markup).toContain(
      "Este host del navegador puede mostrar los detalles de los paquetes instalados y alternar los estados de paquetes y skills. Instalar, importar y crear paquetes requiere la aplicación de escritorio.",
    );
    expect(markup).toContain("Paquetes de funciones");
    expect(markup).toContain("Conectores");
  });
});
