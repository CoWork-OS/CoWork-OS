import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage } from "../../i18n";
import { SkillHubBrowser } from "../SkillHubBrowser";

const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  effects: [] as Array<() => void>,
  refs: [] as Array<{ current: unknown }>,
  stateIndex: 0,
  refIndex: 0,
}));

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
    useCallback(callback: unknown) {
      return callback;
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
  placeholder?: string;
  "aria-label"?: string;
  onChange?: (event: { target: { value: string } }) => void;
  onClick?: () => void;
  onSubmit?: (event: { preventDefault: () => void }) => void;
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

const EMPTY_MISSING = { bins: [], anyBins: [], env: [], config: [], os: [] };

const BUNDLED_SKILL = {
  id: "bundled-1",
  name: "Bundled One",
  description: "Bundled description",
  icon: "📦",
  prompt: "prompt",
  source: "bundled",
  eligible: true,
  disabled: false,
  blockedByAllowlist: false,
  requirements: EMPTY_MISSING,
  missing: EMPTY_MISSING,
};

const MANAGED_SKILL = {
  id: "managed-1",
  name: "Managed One",
  description: "Managed description",
  icon: "📦",
  prompt: "prompt",
  source: "managed",
  eligible: false,
  disabled: false,
  blockedByAllowlist: false,
  requirements: EMPTY_MISSING,
  missing: { ...EMPTY_MISSING, bins: ["git"], env: ["API_KEY"] },
};

const WORKSPACE_SKILL = {
  id: "workspace-1",
  name: "Workspace One",
  description: "Workspace description",
  icon: "📦",
  prompt: "prompt",
  source: "workspace",
  eligible: true,
  disabled: false,
  blockedByAllowlist: false,
  requirements: EMPTY_MISSING,
  missing: EMPTY_MISSING,
};

const STATUS_WITHOUT_MANAGED = {
  workspaceDir: "/workspace",
  managedSkillsDir: "/managed",
  bundledSkillsDir: "/bundled",
  externalSkillDirs: [],
  skills: [BUNDLED_SKILL],
  summary: { total: 1, eligible: 1, disabled: 0, missingRequirements: 0 },
  shadowedSkills: [],
};

const STATUS_FULL = {
  workspaceDir: "/workspace",
  managedSkillsDir: "/managed",
  bundledSkillsDir: "/bundled",
  externalSkillDirs: [],
  skills: [BUNDLED_SKILL, MANAGED_SKILL, WORKSPACE_SKILL],
  summary: { total: 3, eligible: 1, disabled: 0, missingRequirements: 2 },
  shadowedSkills: [
    {
      id: "managed-1",
      name: "Managed One",
      filePath: "/managed/managed-1.json",
      source: "bundled",
      reason: "overridden_by_managed",
      activeSource: "managed",
    },
  ],
};

const QUARANTINED_SKILL = {
  id: "q-1",
  bundleKind: "skill",
  bundleId: "bad-skill",
  displayName: "Bad Skill",
  quarantinedAt: "2026-01-01T00:00:00.000Z",
  summary: "Blocked by the security scan",
  report: {
    bundleKind: "skill",
    bundleId: "bad-skill",
    source: "url",
    managed: false,
    scannedAt: "2026-01-01T00:00:00.000Z",
    verdict: "quarantined",
    summary: "Blocked by the security scan",
    bundleDigest: "digest",
    findings: [],
    packagesChecked: [],
    intelligenceUnavailable: false,
  },
};

const REGISTRY_SKILL = {
  id: "demo-skill",
  name: "Demo Skill",
  description: "A curated demo skill",
  version: "1.0.0",
  source: "cowork",
  author: "Demo Author",
  downloads: 1200,
  tags: ["demo"],
};

function resetHarness() {
  hooks.states = [];
  hooks.effects = [];
  hooks.refs = [];
  hooks.stateIndex = 0;
  hooks.refIndex = 0;
}

function renderBrowser(props: Parameters<typeof SkillHubBrowser>[0] = {}) {
  hooks.stateIndex = 0;
  hooks.refIndex = 0;
  return SkillHubBrowser(props);
}

async function flushAsync() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function stubWindow(skillStatus: unknown, quarantined: unknown[] = []) {
  vi.stubGlobal("window", {
    electronAPI: {
      getSkillStatus: vi.fn().mockResolvedValue(skillStatus),
      listQuarantinedImports: vi.fn().mockResolvedValue(quarantined),
      searchSkillRegistry: vi.fn().mockResolvedValue({ results: [REGISTRY_SKILL] }),
    },
  });
}

async function mount() {
  resetHarness();
  renderBrowser();
  for (const effect of hooks.effects) effect();
  await flushAsync();
}

function clickTab(label: string) {
  const tree = renderBrowser();
  elements(tree)
    .find(
      (node) =>
        node.props.className?.includes("settings-tab") &&
        textOf(node.props.children).trim() === label,
    )
    ?.props.onClick?.();
}

afterEach(async () => {
  vi.unstubAllGlobals();
  resetHarness();
  await changeLanguage("en");
});

describe("SkillHubBrowser localization", () => {
  it("localizes the installed empty state, search, and install controls", async () => {
    stubWindow(STATUS_WITHOUT_MANAGED);
    await changeLanguage("en");
    await mount();

    let markup = renderToStaticMarkup(renderBrowser());
    expect(markup).toContain('lang="en"');
    expect(markup).toContain("Skill Store");
    expect(markup).toContain("Installed Skills");
    expect(markup).toContain("No managed skills installed yet.");
    expect(markup).toContain("Browse the registry, ClawHub, or import a bundle to add one.");
    expect(markup).toContain("Open Folder");

    await changeLanguage("es-ES");
    markup = renderToStaticMarkup(renderBrowser());
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain("Skills instaladas");
    expect(markup).toContain("Aún no hay skills gestionadas instaladas.");
    expect(markup).toContain(
      "Explora el registro o ClawHub, o importa un paquete para añadir una.",
    );
    expect(markup).toContain("Abrir carpeta");
    expect(markup).toContain("Instaladas");
    expect(markup).toContain("Registro de CoWork");
    expect(markup).toContain("Estado");
    expect(markup).not.toContain("habilidad");

    clickTab("Registro de CoWork");
    markup = renderToStaticMarkup(renderBrowser());
    expect(markup).toContain('placeholder="Buscar en el registro de CoWork..."');
    expect(markup).toContain("Importar skill externa");
    expect(markup).toContain("Importar");
    expect(markup).toContain(
      "Busca en el registro de CoWork para descubrir e instalar skills seleccionadas.",
    );

    let tree = renderBrowser();
    elements(tree)
      .find((node) => node.props["aria-label"] === "Buscar en el registro de CoWork")
      ?.props.onChange?.({ target: { value: "demo" } });
    tree = renderBrowser();
    elements(tree)
      .find((node) => node.props.className === "input-with-button" && node.props.onSubmit)
      ?.props.onSubmit?.({ preventDefault: () => {} });
    await flushAsync();

    markup = renderToStaticMarkup(renderBrowser());
    expect(markup).toContain("Demo Skill");
    expect(markup).toContain("Demo Author · v1.0.0");
    expect(markup).toContain("1.2K descargas");
    expect(markup).toContain("Instalar");
  });

  it("localizes skill badges, source groups, missing requirements, and quarantine details", async () => {
    stubWindow(STATUS_FULL, [QUARANTINED_SKILL]);
    await changeLanguage("en");
    await mount();
    clickTab("Status");

    let markup = renderToStaticMarkup(renderBrowser());
    expect(markup).toContain("Bundled Skills");
    expect(markup).toContain("Managed Skills");
    expect(markup).toContain("Workspace Skills");
    expect(markup).toContain("Total Skills");
    expect(markup).toContain("Missing Deps");

    await changeLanguage("es-ES");
    markup = renderToStaticMarkup(renderBrowser());
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain("Skills incluidas");
    expect(markup).toContain("Skills gestionadas");
    expect(markup).toContain("Skills del espacio de trabajo");
    expect(markup).toContain("Total de skills");
    expect(markup).toContain("Listas");
    expect(markup).toContain("Faltan dependencias");

    clickTab("Instaladas");
    markup = renderToStaticMarkup(renderBrowser());
    expect(markup).toContain("Skills instaladas");
    expect(markup).toContain("Managed One");
    expect(markup).toContain("Faltan requisitos");
    expect(markup).toContain("Sustituye a la integrada");
    expect(markup).toContain("Faltan binarios: git");
    expect(markup).toContain("Faltan variables de entorno: API_KEY");
    expect(markup).toContain("Desinstalar");
    expect(markup).toContain("Importaciones en cuarentena");
    expect(markup).toContain("En cuarentena");
    expect(markup).toContain("Ver informe");
    expect(markup).toContain("Reintentar análisis");
    expect(markup).toContain("Quitar");
    expect(markup).not.toContain("habilidad");
  });

  it("localizes the browser-host read-only notice in Spanish", async () => {
    vi.stubGlobal("window", {
      coworkBrowserHost: true,
      coworkBrowserHostInfo: { desktopMethods: {} },
      electronAPI: {
        getSkillStatus: vi.fn().mockResolvedValue(STATUS_WITHOUT_MANAGED),
        listQuarantinedImports: vi.fn().mockResolvedValue([]),
      },
    });
    await changeLanguage("es-ES");
    await mount();

    const markup = renderToStaticMarkup(renderBrowser());
    expect(markup).toContain(
      "Explora skills y comprueba su estado aquí. Instala, importa, quita o vuelve a analizar skills en la aplicación de escritorio.",
    );
  });
});
