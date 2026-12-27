import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { conversationCopy } from "../../../i18n/conversation";
import { conversationPanelCopy } from "../../../i18n/conversation-panels";
import {
  conversationPickerCopy,
  getAccessKindLabel,
  getReasoningEffortLabel,
} from "../../../i18n/conversation-pickers";
import { conversationCardCopy } from "../../../i18n/conversation-cards";
import {
  conversationFlowCopy,
  describeKeepCurrentEveryLocalized,
  getTurnFileUndoBlockText,
  readsAsInProgressLabel,
} from "../../../i18n/conversation-flow";
import { SUPPORTED_LANGUAGES } from "../../../i18n";
import { getConversationActionLabels } from "../../../utils/bot-conversations";
import { runningSendHint } from "../../../utils/running-send";
import { formatSessionFindCount } from "../../../utils/session-find";
import { getWorkspaceStatusFolderLabel, labelForWelcomeAction } from "../welcome-suggestions";
import { getBootstrapProgressTitle } from "../task-feed-logic";
import { getAssistantBubbleStatusLabel } from "../task-event-presentation";
import { describeTurnOutputs, describeUndoBlock } from "../TurnOutputsRow";
import {
  describeSessionHeaderAgents,
  formatSessionHeaderAgentCount,
} from "../../../utils/session-header-status";

const mainContentSource = readFileSync(
  fileURLToPath(new URL("../MainContent.tsx", import.meta.url)),
  "utf8",
);

const componentSource = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../${name}`, import.meta.url)), "utf8");

const repoSource = (relativePath: string) =>
  readFileSync(fileURLToPath(new URL(`../../../${relativePath}`, import.meta.url)), "utf8");

/** Every leaf of the copy tree: strings and functions, keyed by path. */
function leaves(value: unknown, path = ""): Record<string, unknown> {
  if (value === null || typeof value !== "object") return { [path]: value };
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, child]) =>
      Object.entries(leaves(child, path ? `${path}.${key}` : key)),
    ),
  );
}

const allCatalogs = [
  conversationCopy,
  conversationPanelCopy,
  conversationPickerCopy,
  conversationCardCopy,
  conversationFlowCopy,
];

describe("conversation copy catalog", () => {
  it("provides both catalogs for every supported language", () => {
    for (const catalog of allCatalogs) {
      expect(Object.keys(catalog).sort()).toEqual([...SUPPORTED_LANGUAGES].sort());
    }
  });

  it("keeps equivalent keys in en and es-ES", () => {
    for (const catalog of allCatalogs) {
      const enLeaves = leaves(catalog.en);
      const esLeaves = leaves(catalog["es-ES"]);
      expect(Object.keys(esLeaves).sort()).toEqual(Object.keys(enLeaves).sort());
      for (const key of Object.keys(enLeaves)) {
        expect(typeof esLeaves[key], key).toBe(typeof enLeaves[key]);
      }
    }
  });

  it("keeps the Spanish copy in NFC", () => {
    for (const catalog of allCatalogs) {
      for (const [key, value] of Object.entries(leaves(catalog["es-ES"]))) {
        if (typeof value === "string") {
          expect(value.normalize("NFC"), key).toBe(value);
        }
      }
    }
  });

  it("keeps the seed strings verbatim in English and translated in es-ES", () => {
    const en = conversationCopy.en;
    const es = conversationCopy["es-ES"];
    expect(en.attachments.attachFiles).toBe("Attach files");
    expect(es.attachments.attachFiles).toBe("Adjuntar archivos");
    expect(en.sendErrors.notSent).toBe("The message was not sent");
    expect(es.sendErrors.notSent).toBe("El mensaje no se envió");
    expect(en.sendErrors.noConversation).toBe("No conversation to send to");
    expect(es.sendErrors.noConversation).toBe("No hay ninguna conversación a la que enviar");
    expect(en.attachments.failedReadFileData).toBe("Failed to read file data.");
    expect(es.attachments.failedReadFileData).toBe("No se pudieron leer los datos del archivo.");
    expect(en.attachments.longPasteAdded).toBe("Long paste added as a file.");
    expect(es.attachments.longPasteAdded).toBe("Pegado largo añadido como archivo.");
    expect(en.attachments.selectWorkspaceFirst).toBe("Select a workspace before attaching files.");
    expect(es.attachments.selectWorkspaceFirst).toBe(
      "Selecciona un espacio de trabajo antes de adjuntar archivos.",
    );
    expect(en.lineage.sourceUnavailable).toBe("Source conversation unavailable");
    expect(es.lineage.sourceUnavailable).toBe("Conversación de origen no disponible");
  });

  it("preserves curly apostrophes where the English source had them", () => {
    expect(conversationCopy.en.sendErrors.couldNotLoadDraft).toBe(
      "Couldn’t load the draft. Try again.",
    );
    expect(conversationCopy.en.sendErrors.backgroundStartFailed).toBe(
      "Couldn't start the background session. Your message is back in the box.",
    );
    expect(conversationPanelCopy.en.botEarlier.loadError).toBe("Couldn’t load earlier messages.");
  });
});

describe("conversation copy wiring", () => {
  it("keeps a single useTranslation import and a single interfaceLanguage declaration", () => {
    expect(mainContentSource.match(/import \{ useTranslation \}/g) ?? []).toHaveLength(1);
    expect(
      mainContentSource.match(/language: interfaceLanguage[^;]+useTranslation\(\)/g) ?? [],
    ).toHaveLength(1);
    expect(mainContentSource).toContain('translateUi("composer.sendMessage")');
    expect(mainContentSource).toContain(
      "const conversation = conversationCopy[interfaceLanguage];",
    );
    // The existing feeds of the interface language keep working.
    expect(mainContentSource).toContain("getFollowUpHold(task, interfaceLanguage)");
    expect(mainContentSource).toContain("homeCheckedLine(homeTodaySignals, interfaceLanguage)");
    expect(mainContentSource).toContain("checkedLineLanguage={interfaceLanguage}");
  });

  it("no longer hardcodes the localized seed strings in MainContent", () => {
    for (const hardcoded of [
      '"Attach files"',
      '"The message was not sent"',
      '"No conversation to send to"',
      '"Failed to read file data."',
      '"Long paste added as a file."',
      '"Select a workspace before attaching files."',
      '"Source conversation unavailable"',
      '"Search skills..."',
      '"Create New Skill"',
      '"Scroll to bottom"',
      '"Stop task"',
      '"Remove quoted message"',
    ]) {
      expect(mainContentSource).not.toContain(hardcoded);
    }
  });

  it("feeds the lineage footer from the same interface language", () => {
    expect(mainContentSource).toContain("language={interfaceLanguage}");
    expect(mainContentSource).toContain("conversation.lineage.regionLabel");
  });
});

describe("localized helpers", () => {
  it("labels conversation actions per language", () => {
    const en = getConversationActionLabels(false);
    expect(en.menu).toBe("Task actions");
    expect(en.pin).toBe("Pin task");
    expect(en.copyId).toBe("Copy task ID");
    expect(en.fork).toBe("Fork session");
    const es = getConversationActionLabels(false, "es-ES");
    expect(es.menu).toBe("Acciones de la tarea");
    expect(es.pin).toBe("Fijar la tarea");
    expect(es.copyId).toBe("Copiar el ID de la tarea");
    expect(es.fork).toBe("Bifurcar la sesión");
    const esBot = getConversationActionLabels(true, "es-ES");
    expect(esBot.menu).toBe("Opciones del bot");
    expect(esBot.copyLink).toBe("Copiar enlace de la conversación");
  });

  it("hints the running send per language and keeps the key chords", () => {
    expect(runningSendHint("steer", false)).toBe(
      "Enter steers now · Ctrl+Enter sends after this run",
    );
    expect(runningSendHint("steer", true, true, "es-ES")).toBe(
      "Enter dirige ahora · ⌘Enter se envía después de esta ejecución · ⌘⇧Enter se ejecuta en segundo plano",
    );
  });

  it("labels the workspace folder per language", () => {
    expect(getWorkspaceStatusFolderLabel(undefined)).toBe("No folder selected");
    expect(getWorkspaceStatusFolderLabel(undefined, "es-ES")).toBe("Ninguna carpeta seleccionada");
    expect(getWorkspaceStatusFolderLabel({ isTemp: true, id: "temp-1" } as never, "es-ES")).toBe(
      "Trabajar en una carpeta",
    );
  });

  it("counts subagents per language", () => {
    expect(formatSessionHeaderAgentCount(1)).toBe("1 agent");
    expect(formatSessionHeaderAgentCount(3, "es-ES")).toBe("3 agentes");
    expect(describeSessionHeaderAgents({ total: 2, running: 1 })).toBe(
      "2 subagents, 1 running. Show them in the side panel",
    );
    expect(describeSessionHeaderAgents({ total: 1, running: 0 }, "es-ES")).toBe(
      "1 subagente. Muéstralo en el panel lateral",
    );
  });
});

describe("panel copy", () => {
  it("translates the attachment tile and catch-up banner", () => {
    const en = conversationPanelCopy.en;
    const es = conversationPanelCopy["es-ES"];
    expect(en.attachmentTile.removeNamed("a.png")).toBe("Remove a.png");
    expect(es.attachmentTile.removeNamed("a.png")).toBe("Quitar a.png");
    expect(en.catchUp.text(1)).toBe("1 new reply since you were last here.");
    expect(en.catchUp.text(3)).toBe("3 new replies since you were last here.");
    expect(es.catchUp.text(1)).toBe("1 nueva respuesta desde tu última visita.");
    expect(es.catchUp.text(3)).toBe("3 nuevas respuestas desde tu última visita.");
  });

  it("maps retry choice labels and keeps custom text untouched", () => {
    const es = conversationPanelCopy["es-ES"].replyVersions;
    expect(es.choiceLabels.again).toBe("Inténtalo de nuevo");
    expect(es.retried("Más corta")).toBe("Reintentado: Más corta");
    expect(conversationPanelCopy.en.replyVersions.retried("Shorter")).toBe("Retried: Shorter");
  });
});

describe("fase 2 copy: find, message actions and search jump", () => {
  it("translates the find bar and its counter", () => {
    const en = conversationCopy.en;
    const es = conversationCopy["es-ES"];
    expect(en.commands.findInSession).toBe("Find in session");
    expect(es.commands.findInSession).toBe("Buscar en la sesión");
    expect(en.find.previousMatch).toBe("Previous match");
    expect(es.find.previousMatch).toBe("Coincidencia anterior");
    expect(en.find.nextMatch).toBe("Next match");
    expect(es.find.nextMatch).toBe("Coincidencia siguiente");
    expect(en.find.closeFind).toBe("Close find");
    expect(es.find.closeFind).toBe("Cerrar búsqueda");
    expect(formatSessionFindCount("x", 0, 0, false)).toBe("No results");
    expect(formatSessionFindCount("x", 0, 0, false, "es-ES")).toBe("Sin resultados");
    expect(formatSessionFindCount("x", 17, 2, false)).toBe("3 of 17");
    expect(formatSessionFindCount("x", 17, 2, false, "es-ES")).toBe("3 de 17");
    expect(formatSessionFindCount("x", 1000, 0, true, "es-ES")).toBe("1 de 1000+");
  });

  it("translates the search-jump banner and the selected-result label", () => {
    const en = conversationCopy.en.searchJump;
    const es = conversationCopy["es-ES"].searchJump;
    expect(en.showingAround).toBe("Showing messages around this result");
    expect(es.showingAround).toBe("Mostrando mensajes alrededor de este resultado");
    expect(en.selectedResultAria).toBe("Selected conversation search result");
    expect(es.selectedResultAria).toBe("Resultado de búsqueda de conversación seleccionado");
  });

  it("translates the message action buttons", () => {
    const en = conversationPanelCopy.en.messageUi;
    const es = conversationPanelCopy["es-ES"].messageUi;
    expect(en.attachedImages(1)).toBe("1 attached image");
    expect(en.attachedImages(3)).toBe("3 attached images");
    expect(es.attachedImages(1)).toBe("1 imagen adjunta");
    expect(es.attachedImages(3)).toBe("3 imágenes adjuntas");
    expect(en.imageFallback(2)).toBe("Image 2");
    expect(es.imageFallback(2)).toBe("Imagen 2");
    expect(en.copyMessage).toBe("Copy message");
    expect(es.copyMessage).toBe("Copiar mensaje");
    expect(en.quoteMessage).toBe("Quote this message");
    expect(es.quoteMessage).toBe("Citar este mensaje");
    expect(en.forkMessage).toBe("Fork from this message");
    expect(es.forkMessage).toBe("Bifurcar desde este mensaje");
    expect(en.readAloud).toBe("Read aloud");
    expect(es.readAloud).toBe("Leer en voz alta");
  });
});

describe("fase 2 copy: model and folder pickers", () => {
  it("maps reasoning effort labels by value and keeps the Light override", () => {
    expect(getReasoningEffortLabel({ value: "low", label: "Low" })).toBe("Low");
    expect(getReasoningEffortLabel({ value: "low", label: "Light" })).toBe("Light");
    expect(getReasoningEffortLabel({ value: "low", label: "Low" }, "es-ES")).toBe("Bajo");
    expect(getReasoningEffortLabel({ value: "low", label: "Light" }, "es-ES")).toBe("Ligero");
    expect(getReasoningEffortLabel({ value: "xhigh", label: "Extra High" }, "es-ES")).toBe(
      "Muy alto",
    );
    expect(getReasoningEffortLabel({ value: "max", label: "Max" }, "es-ES")).toBe("Máximo");
  });

  it("maps access kind labels by kind", () => {
    expect(getAccessKindLabel("mixed")).toBe("Account or API");
    expect(getAccessKindLabel("mixed", "es-ES")).toBe("Cuenta o API");
    expect(getAccessKindLabel("orchestration", "es-ES")).toBe("Orquestación de modelos");
    expect(getAccessKindLabel("gateway", "es-ES")).toBe("Pasarela");
  });

  it("translates the picker chrome", () => {
    const en = conversationPickerCopy.en;
    const es = conversationPickerCopy["es-ES"];
    expect(en.modelSource.chooseModel).toBe("Choose a model");
    expect(es.modelSource.chooseModel).toBe("Elige un modelo");
    expect(en.modelSource.loadError).toBe("Could not load models.");
    expect(es.modelSource.loadError).toBe("No se pudieron cargar los modelos.");
    expect(en.modelSource.noMatch("q")).toBe("No models match “q”");
    expect(es.modelSource.noMatch("q")).toBe("Ningún modelo coincide con “q”");
    expect(en.workspaceMenu.recentFolders).toBe("Recent folders");
    expect(es.workspaceMenu.recentFolders).toBe("Carpetas recientes");
    expect(en.workspaceMenu.anotherFolder).toBe("Work in another folder…");
    expect(es.workspaceMenu.anotherFolder).toBe("Trabajar en otra carpeta...");
    expect(en.workspaceMenu.withoutFolder).toBe("Work without a folder");
    expect(es.workspaceMenu.withoutFolder).toBe("Trabajar sin carpeta");
    expect(en.workspaceMenu.removeConfirmTitle("a")).toBe("Remove “a” from CoWork?");
    expect(es.workspaceMenu.removeConfirmTitle("a")).toBe("¿Quitar “a” de CoWork?");
    expect(en.reasoningEffort.chooseHowMuch).toBe(
      "Choose how much reasoning to use for the next response.",
    );
    expect(es.reasoningEffort.chooseHowMuch).toBe(
      "Elige cuánto razonamiento usar en la próxima respuesta.",
    );
  });
});

describe("fase 2 copy: composer cards", () => {
  it("translates the structured input prompt chrome", () => {
    const en = conversationCardCopy.en.inputPrompt;
    const es = conversationCardCopy["es-ES"].inputPrompt;
    expect(en.inputNeeded).toBe("Your input needed");
    expect(es.inputNeeded).toBe("Se necesita tu respuesta");
    expect(en.typeYourAnswer).toBe("Type your answer…");
    expect(es.typeYourAnswer).toBe("Escribe tu respuesta…");
    expect(en.questionOf(2, 3)).toBe("Question 2 of 3");
    expect(es.questionOf(2, 3)).toBe("Pregunta 2 de 3");
    expect(en.other).toBe("Other");
    expect(es.other).toBe("Otro");
    expect(en.typeCustomResponse).toBe("Type a custom response");
    expect(es.typeCustomResponse).toBe("Escribe una respuesta personalizada");
    // The note quotes the payload's "Deny" option label, which stays English.
    expect(en.previewNote("1,000")).toBe(
      "1,000 more characters are not shown. Deny if you need to see all of it.",
    );
    expect(es.previewNote("1000")).toBe(
      "1000 caracteres más no se muestran. Selecciona «Deny» si necesitas ver todo el contenido.",
    );
  });

  it("translates the credential and connector cards", () => {
    const en = conversationCardCopy.en;
    const es = conversationCardCopy["es-ES"];
    expect(en.credentialCard.regionAria).toBe("Secret needed");
    expect(es.credentialCard.regionAria).toBe("Se necesita un secreto");
    expect(en.credentialCard.placeholder).toBe("Paste the key or token");
    expect(es.credentialCard.placeholder).toBe("Pega la clave o el token");
    expect(en.credentialCard.notNow).toBe("Not now");
    expect(es.credentialCard.notNow).toBe("Ahora no");
    expect(en.connectorCard.regionAria).toBe("Sign-in needed");
    expect(es.connectorCard.regionAria).toBe("Se necesita iniciar sesión");
    expect(en.connectorCard.questionFallback("Notion")).toBe("Sign in to Notion to continue.");
    expect(es.connectorCard.questionFallback("Notion")).toBe(
      "Inicia sesión en Notion para continuar.",
    );
    expect(es.connectorCard.hintNative("Notion")).toContain("Ajustes > Integraciones");
    expect(es.connectorCard.hintMcp("x")).toContain("Ajustes > Servidores MCP");
  });
});

describe("fase 2 copy: conversation flow and turn outputs", () => {
  it("translates the timeline chrome", () => {
    const en = conversationFlowCopy.en;
    const es = conversationFlowCopy["es-ES"];
    expect(en.newActivity(1)).toBe("1 new activity");
    expect(en.newActivity(3)).toBe("3 new activities");
    expect(es.newActivity(1)).toBe("1 nueva actividad");
    expect(es.newActivity(3)).toBe("3 nuevas actividades");
    expect(en.inProgress).toBe("In progress");
    expect(es.inProgress).toBe("En curso");
    expect(en.done).toBe("Done");
    expect(es.done).toBe("Hecho");
    expect(en.messageFrom("Parent agent")).toBe("Message from Parent agent");
    expect(es.messageFrom("Parent agent")).toBe("Mensaje de Parent agent");
    expect(en.helpful).toBe("Helpful");
    expect(es.helpful).toBe("Útil");
    expect(en.adjustDirection).toBe("Adjust direction…");
    expect(es.adjustDirection).toBe("Ajustar la dirección…");
    expect(es.feedbackReasons.too_verbose).toBe("Demasiado verbosa");
    expect(en.searchingFor(true, "foo")).toBe("Searching for foo");
    expect(en.searchingFor(false, "foo")).toBe("Searched for foo");
    expect(es.searchingFor(true, "foo")).toBe("Buscando foo");
    expect(es.findingFiles(false, "*.ts")).toBe("Archivos encontrados que coinciden con *.ts");
  });

  it("localizes the status helpers per language", () => {
    expect(getBootstrapProgressTitle({ status: "planning" } as never)).toBe(
      "Planning the approach",
    );
    expect(getBootstrapProgressTitle({ status: "planning" } as never, "es-ES")).toBe(
      "Planificando el enfoque",
    );
    expect(getBootstrapProgressTitle({ status: "interrupted" } as never, "es-ES")).toBe(
      "Turno interrumpido",
    );
    expect(
      getAssistantBubbleStatusLabel({
        status: "blocked",
        terminalStatus: "awaiting_approval",
      } as never),
    ).toBe("Needs approval");
    expect(
      getAssistantBubbleStatusLabel(
        { status: "blocked", terminalStatus: "awaiting_approval" } as never,
        undefined,
        undefined,
        "es-ES",
      ),
    ).toBe("Necesita aprobación");
    expect(
      getAssistantBubbleStatusLabel({ status: "blocked" } as never, undefined, undefined, "es-ES"),
    ).toBe("Esperando tu respuesta");
  });

  it("translates the turn outputs row and its undo confirm", () => {
    expect(describeTurnOutputs([{ path: "a.ts", action: "updated" } as never])).toBe(
      "Updated 1 file",
    );
    expect(describeTurnOutputs([{ path: "a.ts", action: "updated" } as never], "es-ES")).toBe(
      "1 archivo actualizado",
    );
    expect(
      describeTurnOutputs(
        [
          { path: "a.ts", action: "created" },
          { path: "b.ts", action: "created" },
        ] as never,
        "es-ES",
      ),
    ).toBe("2 archivos creados");
    expect(describeUndoBlock({ undoneAt: 5, files: [] } as never)).toBe("Already undone");
    expect(describeUndoBlock({ undoneAt: 5, files: [] } as never, "es-ES")).toBe("Ya deshecho");
    expect(getTurnFileUndoBlockText("changed_since")).toBe("was changed after this turn");
    expect(getTurnFileUndoBlockText("changed_since", "es-ES")).toBe(
      "se modificó después de este turno",
    );
    expect(describeKeepCurrentEveryLocalized({ every: "hourly", time: "09:00" })).toBe(
      "Every hour",
    );
    expect(describeKeepCurrentEveryLocalized({ every: "daily", time: "09:00" }, "es-ES")).toBe(
      "Cada día a las 9:00",
    );
    expect(describeKeepCurrentEveryLocalized({ every: "weekly", time: "09:30" }, "es-ES")).toBe(
      "Los lunes a las 9:30",
    );
  });

  it("translates the welcome view chrome and the action chips", () => {
    const en = conversationCopy.en.welcome;
    const es = conversationCopy["es-ES"].welcome;
    expect(en.nextActions).toBe("Next actions");
    expect(es.nextActions).toBe("Próximas acciones");
    expect(en.mentionOpenInBrowser).toBe("Open in the browser");
    expect(es.mentionOpenInBrowser).toBe("Abrir en el navegador");
    expect(en.vaultKicker).toBe("Research vault");
    expect(es.vaultKicker).toBe("Bóveda de investigación");
    expect(en.quickStart).toBe("Quick start");
    expect(es.quickStart).toBe("Inicio rápido");
    expect(en.useCasesLink).toBe("See how people use CoWork OS");
    expect(es.useCasesLink).toBe("Mira cómo usa la gente CoWork OS");
    expect(labelForWelcomeAction({ type: "task" } as never)).toBe("Needs response");
    expect(labelForWelcomeAction({ type: "task" } as never, "es-ES")).toBe("Necesita respuesta");
    expect(labelForWelcomeAction({ type: "url" } as never, "es-ES")).toBe("Enlace");
    expect(labelForWelcomeAction({ type: "prompt", prompt: "x" } as never, "es-ES")).toBe(
      "Preguntar a CoWork",
    );
  });
});

describe("fase 2 wiring", () => {
  it("feeds the find bar, message actions and pickers from the catalogs", () => {
    expect(componentSource("SessionFindBar.tsx")).toContain("conversation.find.");
    expect(componentSource("SessionFindBar.tsx")).toContain("useTranslation()");
    expect(componentSource("useTranscriptSearchJump.ts")).toContain(
      "conversation.searchJump.selectedResultAria",
    );
    expect(componentSource("message-ui.tsx")).toContain("conversationPanel.messageUi.");
    expect(componentSource("ModelDropdown.tsx")).toContain("conversationPicker.reasoningEffort.");
    expect(componentSource("ModelSourcePicker.tsx")).toContain("conversationPicker.modelSource.");
    expect(componentSource("WorkspaceDropdownMenu.tsx")).toContain(
      "conversationPicker.workspaceMenu.",
    );
    expect(componentSource("StructuredInputPromptCard.tsx")).toContain(
      "conversationCard.inputPrompt.",
    );
    expect(componentSource("ProtectedCredentialCard.tsx")).toContain(
      "conversationCard.credentialCard.",
    );
    expect(componentSource("ConnectorConnectCard.tsx")).toContain(
      "conversationCard.connectorCard.",
    );
    expect(componentSource("TaskConversationFlow.tsx")).toContain("conversationFlow.");
    expect(componentSource("TurnOutputsRow.tsx")).toContain("conversationFlow.turnOutputs.");
    expect(componentSource("OutputThumbnailStrip.tsx")).toContain("conversationFlow.outputStrip.");
  });

  it("no longer hardcodes the fase 2 seed strings in the localized components", () => {
    const sources: Array<[string, string[]]> = [
      [
        "SessionFindBar.tsx",
        ['"Find in session"', '"Previous match"', '"Next match"', '"Close find"'],
      ],
      [
        "message-ui.tsx",
        ['"Copy message"', '"Quote this message"', '"Fork from this message"', '"Read aloud"'],
      ],
      [
        "ModelSourcePicker.tsx",
        ['"Choose a model"', '"Could not load models."', '"Loading models…"'],
      ],
      [
        "WorkspaceDropdownMenu.tsx",
        ['"Recent folders"', '"Work in another folder…"', '"Work without a folder"'],
      ],
      [
        "StructuredInputPromptCard.tsx",
        ['"Your input needed"', '"Type your answer…"', '"Type a custom response"'],
      ],
      ["ProtectedCredentialCard.tsx", ['"Secret needed"', '"Paste the key or token"']],
      ["ConnectorConnectCard.tsx", ['"Sign-in needed"']],
      [
        "TaskConversationFlow.tsx",
        ['"Inspecting the full transcript."', '"Back to live view"', '"Adjust direction…"'],
      ],
    ];
    for (const [name, hardcoded] of sources) {
      const source = componentSource(name);
      for (const literal of hardcoded) {
        expect(source, `${name}: ${literal}`).not.toContain(literal);
      }
    }
  });
});

describe("fase 3 copy: tool titles, activity labels and action blocks", () => {
  it("keeps the tool label catalog verbatim in en and translated in es-ES", () => {
    const en = conversationFlowCopy.en.toolLabels;
    const es = conversationFlowCopy["es-ES"].toolLabels;
    expect(en.toolCall).toBe("Tool call");
    expect(es.toolCall).toBe("Llamada de herramienta");
    expect(en.runningTool).toBe("Running tool");
    expect(es.runningTool).toBe("Herramienta en ejecución");
    expect(en.fetchingUrl("example.com")).toBe("Fetching example.com");
    expect(es.fetchingUrl("example.com")).toBe("Obteniendo example.com");
    expect(en.browserName("browser_navigate")).toBe("Browser navigate");
    expect(es.browserName("browser_navigate")).toBe("Navegador: navegar");
    expect(en.readingSkill).toBe("Reading a skill");
    expect(es.readingSkill).toBe("Leyendo una skill");
    // Call titles stay in intent register; result titles use the past form.
    expect(en.readFileBase("a.md")).toBe("Read a.md");
    expect(en.readFileBasePast("a.md")).toBe("Read a.md");
    expect(es.readFileBase("a.md")).toBe("Leer a.md");
    expect(es.readFileBasePast("a.md")).toBe("Leído a.md");
    expect(en.readFilesColon("a.ts")).toBe("Read files: a.ts");
    expect(en.readFilesColonPast("a.ts")).toBe("Read files: a.ts");
    expect(es.readFilesColon("a.ts")).toBe("Leer archivos: a.ts");
    expect(es.readFilesColonPast("a.ts")).toBe("Archivos leídos: a.ts");
    expect(en.runningTasksParallel).toBe("Running tasks in parallel");
    expect(es.runningTasksParallel).toBe("Ejecutando tareas en paralelo");
    expect(en.outcomeUnknown("Browser")).toBe("Outcome unknown: Browser");
    expect(es.outcomeUnknown("Navegador")).toBe("Resultado desconocido: Navegador");
  });

  it("keeps the activity and action block catalogs equivalent", () => {
    const en = conversationFlowCopy.en;
    const es = conversationFlowCopy["es-ES"];
    expect(en.activityLabels.working).toBe("Working");
    expect(es.activityLabels.working).toBe("Trabajando");
    expect(en.activityLabels.stepOrdinal(2, 5)).toBe("Step 2 / 5");
    expect(es.activityLabels.stepOrdinal(2, 5)).toBe("Paso 2 / 5");
    expect(en.activityLabels.verificationPassed).toBe("Verification passed");
    expect(es.activityLabels.verificationPassed).toBe("Verificación superada");
    expect(en.actionBlock.worked).toBe("Worked");
    expect(es.actionBlock.worked).toBe("Trabajó");
    expect(en.actionBlock.createdEditedFiles(2, 1)).toBe("Created 2 files, edited 1 file");
    expect(es.actionBlock.createdEditedFiles(2, 1)).toBe("Creados 2 archivos, editado 1 archivo");
    expect(es.actionBlock.createdEditedFiles(1, 1)).toBe("Creado 1 archivo, editado 1 archivo");
    expect(en.actionBlock.ranCommandsCount(3, true)).toBe("Ran 3 commands");
    expect(es.actionBlock.ranCommandsCount(3, true)).toBe("Ejecutados 3 comandos");
  });

  it("classifies in-progress labels per language", () => {
    expect(readsAsInProgressLabel("Working")).toBe(true);
    expect(readsAsInProgressLabel("Writing a short summary")).toBe(true);
    expect(readsAsInProgressLabel("Read file")).toBe(false);
    expect(readsAsInProgressLabel("Trabajando", "es-ES")).toBe(true);
    expect(readsAsInProgressLabel("Escribiendo un archivo", "es-ES")).toBe(true);
    expect(readsAsInProgressLabel("Leyendo archivos", "es-ES")).toBe(true);
    expect(readsAsInProgressLabel("Archivo escrito", "es-ES")).toBe(false);
    // The English set must not leak into the Spanish classification and vice versa.
    expect(readsAsInProgressLabel("Working", "es-ES")).toBe(false);
    expect(readsAsInProgressLabel("Trabajando", "en")).toBe(false);
  });
});

describe("fase 3 wiring: language reaches the timeline projections", () => {
  it("threads the interface language through MainContent and App memos", () => {
    expect(mainContentSource).toContain("buildParallelGroupProjection(events, interfaceLanguage)");
    expect(mainContentSource).toContain("language: interfaceLanguage");
    // The memorized projections re-derive when the language changes.
    expect(mainContentSource).toContain(
      "[events, effectiveSharedTaskEventUi, interfaceLanguage, rendererPerfLoggingEnabled]",
    );

    const appSource = repoSource("App.tsx").split("export function App()")[1];
    expect(
      appSource.match(/language: interfaceLanguage[^;]+useTranslation\(\)/g) ?? [],
    ).toHaveLength(1);
    expect(appSource).toContain("language: interfaceLanguage");
    // Declared before the memos that consume it (no temporal dead zone).
    expect(appSource.indexOf("language: interfaceLanguage, t:")).toBeLessThan(
      appSource.indexOf('"App.sharedTaskEventUi"'),
    );
  });

  it("passes the language into the tool title helpers and the shared derivation", () => {
    const timelineSource = componentSource("timeline-event-rendering.tsx");
    const callTitle = timelineSource.match(/friendlyToolCallTitle\([\s\S]*?\n      \);/);
    expect(callTitle?.[0]).toContain("language,");
    const resultTitle = timelineSource.match(/friendlyToolResultTitle\([\s\S]*?\n      \);/);
    expect(resultTitle?.[0]).toContain("language,");

    const derivedSource = repoSource("utils/task-event-derived.ts");
    expect(derivedSource).toContain('const language = params.language ?? "en";');
    expect(derivedSource).toContain(
      "buildParallelGroupProjection(botConversationEvents, language)",
    );

    const statusSource = repoSource("utils/task-status-projection.ts");
    expect(statusSource).toContain("conversationFlow.activityLabels.");
    expect(statusSource).toContain("readsAsInProgressLabel(");

    const actionBlockSource = repoSource("components/timeline/ActionBlockSummary.ts");
    expect(actionBlockSource).toContain("conversationFlowCopy[language].actionBlock");

    const flowSource = componentSource("TaskConversationFlow.tsx");
    const summaryCall = flowSource.match(/buildActionBlockSummary\([\s\S]*?\}\);/);
    expect(summaryCall?.[0]).toContain("language,");
  });

  it("no longer hardcodes the fase 3 seed strings in the projection helpers", () => {
    const sources: Array<[string, string[]]> = [
      [
        "utils/timeline-tool-labels.ts",
        ['"Fetching a web page"', '"Reading a skill"', '"Tool call"', '"Browser navigate"'],
      ],
      [
        "components/timeline/parallel-group-projection.ts",
        ['"Running tasks in parallel"', '"Running tool"', '"Tool failed"'],
      ],
      [
        "utils/task-status-projection.ts",
        ['"Waiting for approval"', '"Verification passed"', '"Needs approval"'],
      ],
      [
        "components/timeline/ActionBlockSummary.ts",
        ['"Exploring files and searching the codebase…"', '"Approved requests…"'],
      ],
    ];
    for (const [name, hardcoded] of sources) {
      const source = repoSource(name);
      for (const literal of hardcoded) {
        expect(source, `${name}: ${literal}`).not.toContain(literal);
      }
    }
  });
});
