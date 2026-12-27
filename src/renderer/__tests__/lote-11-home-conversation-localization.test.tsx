import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HomeDashboard } from "../components/HomeDashboard";
import { LegalDemandIntakePromptCard } from "../components/MainContent/legal-prompt-cards";
import { SuggestedTasksCard } from "../components/MainContent/SuggestedTasksCard";
import { HomeHeading } from "../components/MainContent/WorkHome";
import { ToastContainer } from "../components/Toast";
import { FileChangeTitle } from "../components/timeline/FileChangeTitle";
import { TurnHeader } from "../components/timeline/TurnHeader";
import { changeLanguage, getLanguage, prepareLanguageRestore } from "../i18n";

// Server rendering reads the server snapshot of useSyncExternalStore (always English).
// Point the hook at the live store so re-rendering after changeLanguage exercises the same
// read path a mounted conversation or home view takes.
vi.mock("../i18n/useLanguage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../i18n/useLanguage")>();
  const { getLanguage: readLanguage } = await import("../i18n");
  return { ...actual, useLanguage: () => readLanguage() };
});

const homeProps = {
  workspace: null,
  tasks: [],
  selectedProvider: "openai" as const,
  selectedModel: "gpt-4o-mini",
  providers: [],
  onOpenTask: () => {},
  onCreateTask: () => {},
  onNewSession: () => {},
  onViewAllTasks: () => {},
  onViewAllFiles: () => {},
  onOpenScheduledTasks: () => {},
  onOpenMissionControl: () => {},
  onOpenEventTriggers: () => {},
  onOpenSelfImprove: () => {},
  onOpenModelSettings: () => {},
};

describe("Lote 11 language switch and async notices", () => {
  afterEach(async () => {
    prepareLanguageRestore()(undefined);
    await changeLanguage("en");
  });

  it("re-renders Home in Spanish after the language changes, keeping the queued data", async () => {
    await changeLanguage("en");
    const english = renderToStaticMarkup(createElement(HomeDashboard, homeProps));
    expect(english).toContain("Start a new Task");
    expect(english).toContain("Running Tasks");
    expect(english).toContain("No running tasks right now.");
    expect(english).toContain('lang="en"');

    await changeLanguage("es-ES");
    expect(getLanguage()).toBe("es-ES");
    const spanish = renderToStaticMarkup(createElement(HomeDashboard, homeProps));
    expect(spanish).toContain('lang="es-ES"');
    expect(spanish).toContain("Empezar una tarea nueva");
    expect(spanish).toContain("Tareas en ejecución");
    expect(spanish).toContain("No hay tareas en ejecución ahora mismo.");
    expect(spanish).toContain("Bandeja de entrada de Companion");
    expect(spanish).toContain("Ver todos los archivos");
    expect(spanish).not.toContain("Running Tasks");
    expect(spanish).not.toContain("Start a new Task");
  });

  it("updates the Home heading when the language changes while it is shown", async () => {
    await changeLanguage("en");
    const english = renderToStaticMarkup(
      createElement(HomeHeading, { name: "Nova", returning: true }),
    );
    expect(english).toMatch(/<h1>(Good morning|Good afternoon|Good evening), Nova<\/h1>/);

    await changeLanguage("es-ES");
    const spanish = renderToStaticMarkup(
      createElement(HomeHeading, { name: "Nova", returning: true }),
    );
    expect(spanish).toContain('class="work-home-heading" lang="es-ES"');
    expect(spanish).toMatch(/<h1>(Buenos días|Buenas tardes|Buenas noches), Nova<\/h1>/);
    expect(spanish).not.toContain("Good ");
  });

  it("re-renders an open conversation row in the new language without touching its data", async () => {
    const now = Date.now();
    const turn = {
      id: "turn:initial",
      status: "worked" as const,
      startedAt: now - 5000,
      endedAt: now,
      expanded: false,
      collapsible: true,
      stats: { actions: 2, failed: 0, approved: 1, declined: 0 },
    };
    const change = {
      kind: "created" as const,
      path: "src/plan.md",
      added: 5,
      removed: 2,
    };

    await changeLanguage("en");
    const english = renderToStaticMarkup(
      createElement(
        "div",
        null,
        createElement(TurnHeader, { turn, onToggle: () => {} }),
        createElement(FileChangeTitle, { change }),
      ),
    );
    expect(english).toContain("Worked for");
    expect(english).toContain("2 actions");
    expect(english).toContain("1 approved");
    expect(english).toContain("Created");
    expect(english).toContain("plan.md");

    await changeLanguage("es-ES");
    const spanish = renderToStaticMarkup(
      createElement(
        "div",
        null,
        createElement(TurnHeader, { turn, onToggle: () => {} }),
        createElement(FileChangeTitle, { change }),
      ),
    );
    expect(spanish).toContain("Trabajó durante");
    expect(spanish).toContain("2 acciones");
    expect(spanish).toContain("1 aprobadas");
    expect(spanish).toContain('title="Mostrar el trabajo de este turno"');
    expect(spanish).toContain("Creado");
    expect(spanish).toContain("Archivo nuevo");
    expect(spanish).toContain("Líneas añadidas: 5, líneas eliminadas: 2");
    // The file path is user data and stays verbatim.
    expect(spanish).toContain("plan.md");
    expect(spanish).toContain("src/plan.md");
    expect(spanish).not.toContain("Worked for");
    expect(spanish).not.toContain("2 actions");
    expect(spanish).not.toContain("Created");
  });

  it("localizes async notice chrome and keeps the notice payload", async () => {
    await changeLanguage("es-ES");
    const toast = {
      id: "notice-1",
      type: "error" as const,
      title: "No se ha podido abrir el bot",
      message: "Inténtalo de nuevo.",
      language: "es-ES" as const,
      messageLanguage: "es-ES" as const,
    };
    const markup = renderToStaticMarkup(
      createElement(ToastContainer, { toasts: [toast], onDismiss: () => {} }),
    );
    expect(markup).toContain('class="toast-title" lang="es-ES"');
    expect(markup).toContain('class="toast-message" lang="es-ES"');
    expect(markup).toContain('title="Descartar"');
    expect(markup).toContain('aria-label="Descartar notificación"');
    expect(markup).not.toContain('aria-label="Dismiss notification"');
  });

  it("uses the new conversation notice keys in both languages", async () => {
    await changeLanguage("es-ES");
    const { translate } = await import("../i18n/catalog");
    expect(translate("en", "conversation.notices.openBotConversationFailedTitle")).toBe(
      "Could not open bot conversation",
    );
    expect(translate("es-ES", "conversation.notices.openBotConversationFailedTitle")).toBe(
      "No se ha podido abrir la conversación del bot",
    );
    expect(translate("es-ES", "conversation.notices.runningInBackgroundTitle")).toBe(
      "Ejecutando en segundo plano",
    );
  });

  it("localizes suggested-task actions and legal intake chrome while keeping stored values", async () => {
    await changeLanguage("es-ES");
    const suggested = renderToStaticMarkup(
      createElement(SuggestedTasksCard, {
        proposals: [
          {
            id: "p-1",
            taskId: "t-1",
            workspaceId: "ws-1",
            title: "Draft the report",
            summary: "Write the weekly report from the notes.",
            brief: "Write the weekly report from the notes in the project folder.",
            suggestedWorktree: false,
            status: "pending",
            createdAt: 1,
            expiresAt: 2,
          },
        ],
        busy: {},
        errors: {},
        optionsContext: { workspace: null, models: [], accessProfiles: [] },
        onStart: () => undefined,
        onStartAll: () => undefined,
        onDoHere: () => undefined,
        onDismiss: () => undefined,
      }),
    );
    expect(suggested).toContain("Tareas sugeridas");
    expect(suggested).toContain("Hacerlo aquí");
    expect(suggested).toContain("Opciones");
    expect(suggested).toContain("Empezar");
    expect(suggested).toContain("Draft the report");

    const legal = renderToStaticMarkup(
      createElement(LegalDemandIntakePromptCard, {
        prompt: "",
        onSubmit: () => undefined,
        onDismiss: () => undefined,
      }),
    );
    expect(legal).toContain("Detalles de la carta de reclamación");
    expect(legal).toContain("Reclamación de pago");
    expect(legal).toContain("Continuar tarea");
    expect(legal).toContain('lang="es-ES"');
  });
});
