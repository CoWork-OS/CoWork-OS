import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ProtectedCredentialSummary,
  TaskEvent,
  TaskTraceRunDetail,
  TaskTraceRunSummary,
} from "../../../shared/types";
import { changeLanguage } from "../../i18n";
import type { SupportedLanguage } from "../../i18n";
import { createTranslator, translate } from "../../i18n/catalog";
import { ContactIdentitySettings } from "../ContactIdentitySettings";
import { SecretsSettingsPanel, when } from "../SecretsSettings/SecretsSettingsPanel";
import {
  TaskTraceDebuggerPanel,
  taskTraceActorLabel,
  taskTraceInspectorFieldLabel,
  taskTraceRunCount,
  taskTraceSessionCount,
  taskTraceStatusLabel,
} from "../TaskTraceDebuggerPanel";
import { WorktreeSettings } from "../WorktreeSettings";
import { WorktreeSetupRecipeEditor } from "../WorktreeSetupRecipe/WorktreeSetupRecipeEditor";

// The repository tests run in Node. This small hook harness drives the existing event handlers
// without adding a DOM dependency or changing the components' persistence behavior.
const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  effects: [] as Array<() => void>,
  index: 0,
}));

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState(initial: unknown) {
    const index = hooks.index++;
    if (!(index in hooks.states)) {
      hooks.states[index] = typeof initial === "function" ? (initial as () => unknown)() : initial;
    }
    return [
      hooks.states[index],
      (value: unknown) => {
        hooks.states[index] =
          typeof value === "function"
            ? (value as (current: unknown) => unknown)(hooks.states[index])
            : value;
      },
    ];
  },
  useMemo: (create: () => unknown) => create(),
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void) => hooks.effects.push(effect),
  useRef: (initial: unknown) => ({ current: initial }),
  useDeferredValue: (value: unknown) => value,
  startTransition: (callback: () => void) => callback(),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}));

type TestElement = ReactElement<{
  children?: unknown;
  onClick?: () => unknown;
}>;

function beginRender(states: unknown[] = []): void {
  hooks.states = states;
  hooks.effects = [];
  hooks.index = 0;
}

function rerender(): void {
  hooks.effects = [];
  hooks.index = 0;
}

function elements(node: unknown): TestElement[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as TestElement;
  return [element, ...elements(element.props.children)];
}

function textContent(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textContent).join("");
  if (node && typeof node === "object" && "props" in node) {
    return textContent((node as TestElement).props.children);
  }
  return "";
}

function button(tree: unknown, label: string): () => unknown {
  const entry = elements(tree).find(
    (node) => node.type === "button" && textContent(node.props.children) === label,
  );
  if (!entry?.props.onClick) throw new Error(`Button not found: ${label}`);
  return entry.props.onClick;
}

async function flushActions(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

const DATE = Date.UTC(2026, 0, 2, 3, 4, 5);
const secret: ProtectedCredentialSummary = {
  id: "secret-fixture",
  name: "GitHub token",
  destinationAllowlist: ["api.github.com"],
  createdAt: DATE,
  updatedAt: DATE,
};

function secretStates(): unknown[] {
  return [[secret], "", "", "", null, null, false, null];
}

function identityStates(): unknown[] {
  return [
    false,
    null,
    [],
    [],
    "draft query",
    [],
    false,
    "",
    "email",
    "draft handle",
    "Draft label",
    null,
    null,
  ];
}

function recipeStates(): unknown[] {
  return [
    [{ id: "ws-1", name: "Workspace" }],
    "ws-1",
    "apps/web/.env.local",
    "npm install --frozen",
  ];
}

const rawEvent = {
  id: "evt-1",
  taskId: "task-1",
  timestamp: DATE,
  type: "tool_call",
  status: "completed",
  seq: 7,
  payload: { tool: "bash", message: "Run tests" },
  schemaVersion: 2,
} as unknown as TaskEvent;

const traceRun = {
  sessionId: "session-123456789012",
  taskId: "task-1",
  title: "Trace task",
  workspaceId: "ws-1",
  status: "completed",
  createdAt: DATE,
  updatedAt: DATE,
  runCount: 1,
  siblingRuns: [],
} as TaskTraceRunSummary;

const traceDetail = {
  sessionId: "session-123456789012",
  task: { id: "task-1", title: "Trace task", status: "completed" },
  siblingRuns: [],
  metrics: {
    startedAt: DATE,
    updatedAt: DATE,
    runtimeMs: 65_000,
    inputTokens: 10,
    outputTokens: 20,
    cachedTokens: 0,
    toolCallCount: 1,
    eventCount: 1,
  },
  rawEvents: [rawEvent],
  semanticTimeline: [],
} as unknown as TaskTraceRunDetail;

function traceStates(detail: TaskTraceRunDetail | null = traceDetail): unknown[] {
  return [
    [],
    "__all__",
    "all",
    "",
    "all",
    "",
    "debug",
    detail ? [traceRun] : [],
    detail ? "task-1" : null,
    detail,
    false,
    false,
    null,
    {},
    false,
  ];
}

afterEach(async () => {
  vi.unstubAllGlobals();
  hooks.states = [];
  hooks.effects = [];
  hooks.index = 0;
  await changeLanguage("en");
});

describe("Lote 24B worktree and identity localization", () => {
  it("localizes Git settings and keeps recipe drafts and technical literals in both languages", async () => {
    beginRender();
    await changeLanguage("en");
    const englishSettings = renderToStaticMarkup(WorktreeSettings());
    expect(englishSettings).toContain('lang="en"');
    expect(englishSettings).toContain("Git Worktree Isolation");
    expect(englishSettings).toContain("Enable Worktree Isolation");

    rerender();
    await changeLanguage("es-ES");
    const spanishSettings = renderToStaticMarkup(WorktreeSettings());
    expect(spanishSettings).toContain('lang="es-ES"');
    expect(spanishSettings).toContain("Aislamiento de worktrees de Git");
    expect(spanishSettings).toContain("Activar el aislamiento de worktrees");

    const recipes = {
      "ws-1": { copyFiles: [".env"], setupCommand: "npm install" },
    };
    beginRender(recipeStates());
    await changeLanguage("en");
    const englishRecipe = renderToStaticMarkup(
      WorktreeSetupRecipeEditor({ recipes, disabled: false, onSave: vi.fn() }),
    );
    expect(englishRecipe).toContain("For each workspace");
    expect(englishRecipe).toContain("<code>.env</code>");
    expect(englishRecipe).toContain("<code>npm install</code>");

    rerender();
    await changeLanguage("es-ES");
    const spanishRecipe = renderToStaticMarkup(
      WorktreeSetupRecipeEditor({ recipes, disabled: false, onSave: vi.fn() }),
    );
    expect(spanishRecipe).toContain('lang="es-ES"');
    expect(spanishRecipe).toContain("Para cada espacio de trabajo");
    for (const html of [englishRecipe, spanishRecipe]) {
      expect(html).toContain("apps/web/.env.local");
      expect(html).toContain("npm install --frozen");
      expect(html).toContain(".env");
      expect(html).toContain("npm install");
    }
  });

  it("localizes identity controls and statistics without replacing draft values", async () => {
    beginRender(identityStates());
    await changeLanguage("en");
    const english = renderToStaticMarkup(ContactIdentitySettings({ workspaceId: "ws-1" }));
    expect(english).toContain('lang="en"');
    expect(english).toContain("Identity Resolution");
    expect(english).toContain("Suggested links");
    expect(english).toContain("Resolved mailbox contacts");

    rerender();
    await changeLanguage("es-ES");
    const spanish = renderToStaticMarkup(ContactIdentitySettings({ workspaceId: "ws-1" }));
    expect(spanish).toContain('lang="es-ES"');
    expect(spanish).toContain("Resolución de identidad");
    expect(spanish).toContain("Enlaces sugeridos");
    expect(spanish).toContain("Contactos de buzón resueltos");
    for (const html of [english, spanish]) {
      expect(html).toContain("draft query");
      expect(html).toContain("draft handle");
      expect(html).toContain("Draft label");
      expect(html).toContain('value="slack_user_id"');
      expect(html).toContain('value="crm_contact_id"');
    }
  });
});

describe("Lote 24B secrets localization", () => {
  it.each(["en", "es-ES"] as const)(
    "uses localized dates and never in %s",
    async (language: SupportedLanguage) => {
      expect(when(DATE, language)).toBe(new Date(DATE).toLocaleDateString(language));
      expect(when(undefined, language)).toBe(language === "es-ES" ? "nunca" : "never");

      beginRender(secretStates());
      await changeLanguage(language);
      const html = renderToStaticMarkup(SecretsSettingsPanel());
      expect(html).toContain(`lang="${language}"`);
      expect(html).toContain(new Date(DATE).toLocaleDateString(language));
      expect(html).toContain(language === "es-ES" ? "nunca" : "never");
      expect(html).toContain("api.github.com");
      expect(html).toContain(language === "es-ES" ? "Añadido" : "Added");
    },
  );

  it.each([
    { language: "en", label: "Delete", confirmation: "Delete for good" },
    { language: "es-ES", label: "Eliminar", confirmation: "Eliminar definitivamente" },
  ] as const)("requires a second delete confirmation in $language", async (fixture) => {
    const deleteProtectedCredential = vi.fn().mockResolvedValue(undefined);
    const listProtectedCredentials = vi.fn().mockResolvedValue([secret]);
    vi.stubGlobal("window", {
      electronAPI: { deleteProtectedCredential, listProtectedCredentials },
    });
    await changeLanguage(fixture.language);

    beginRender(secretStates());
    let tree = SecretsSettingsPanel();
    button(tree, fixture.label)();
    rerender();
    tree = SecretsSettingsPanel();
    expect(textContent(tree)).toContain(fixture.confirmation);
    button(tree, fixture.confirmation)();
    await flushActions();

    expect(deleteProtectedCredential).toHaveBeenCalledTimes(1);
    expect(deleteProtectedCredential).toHaveBeenCalledWith(secret.id);
  });
});

describe("Lote 24B trace debugger localization", () => {
  it("uses closed status and field maps, literal fallbacks, and Spanish plural agreement", () => {
    const english = createTranslator("en");
    const spanish = createTranslator("es-ES");
    expect(taskTraceStatusLabel("pending", english)).toBe("pending");
    expect(taskTraceStatusLabel("queued", spanish)).toBe("En cola");
    expect(taskTraceStatusLabel("completed", spanish)).toBe("Completado");
    expect(taskTraceStatusLabel("constructor", spanish)).toBe("constructor");
    expect(taskTraceStatusLabel("toString", spanish)).toBe("toString");
    expect(taskTraceStatusLabel("custom_status", spanish)).toBe("custom_status");
    expect(taskTraceActorLabel("agent", spanish)).toBe("Agente");
    expect(taskTraceActorLabel("custom_actor", spanish)).toBe("custom_actor");
    expect(taskTraceInspectorFieldLabel("Phase", spanish)).toBe("Fase");
    expect(taskTraceInspectorFieldLabel("Custom field", spanish)).toBe("Custom field");
    expect(taskTraceSessionCount(1, spanish)).toBe("1 sesión");
    expect(taskTraceSessionCount(2, spanish)).toBe("2 sesiones");
    expect(taskTraceRunCount(1, spanish)).toBe("1 ejecución");
    expect(taskTraceRunCount(2, spanish)).toBe("2 ejecuciones");
    expect(taskTraceSessionCount(1, english)).toBe("1 session");
    expect(taskTraceSessionCount(2, english)).toBe("2 sessions");
  });

  it("renders actor, inspector, date, and status labels in both languages", async () => {
    beginRender(traceStates());
    await changeLanguage("en");
    const english = renderToStaticMarkup(TaskTraceDebuggerPanel({}));
    expect(english).toContain("All events");
    expect(english).toContain("Search visible rows");
    expect(english).toContain("Tool Message");
    expect(english).toContain("Content");
    expect(english).toContain("Raw event ids");
    expect(english).toContain("Payload");
    expect(english).toContain(new Date(DATE).toLocaleString("en"));

    rerender();
    await changeLanguage("es-ES");
    const spanish = renderToStaticMarkup(TaskTraceDebuggerPanel({}));
    expect(spanish).toContain('lang="es-ES"');
    expect(spanish).toContain("Todos los eventos");
    expect(spanish).toContain("Buscar en las filas visibles");
    expect(spanish).toContain("Mensaje de Herramienta");
    expect(spanish).toContain("Contenido");
    expect(spanish).toContain("IDs de eventos sin procesar");
    expect(spanish).toContain("Tipo");
    expect(spanish).toContain("Estado");
    expect(spanish).toContain("Marca de tiempo");
    expect(spanish).toContain("Completado");
    expect(spanish).toContain(new Date(DATE).toLocaleString("es-ES"));
    expect(spanish).toContain(new Date(DATE).toLocaleTimeString("es-ES"));
  });

  it.each(["en", "es-ES"] as const)("renders localized empty states in %s", async (language) => {
    beginRender(traceStates(null));
    await changeLanguage(language);
    const html = renderToStaticMarkup(TaskTraceDebuggerPanel({}));
    expect(html).toContain(translate(language, "settings.traces.noRuns"));
    expect(html).toContain(translate(language, "settings.traces.selectTask"));
  });
});
