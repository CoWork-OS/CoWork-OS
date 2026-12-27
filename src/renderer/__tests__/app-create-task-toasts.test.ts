import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sidebarCopy } from "../i18n/sidebar";
import { createTranslator } from "../i18n/catalog";

const appPath = fileURLToPath(new URL("../App.tsx", import.meta.url));

describe("App creation-flow toasts", () => {
  it("keeps the English copy verbatim", () => {
    const en = createTranslator("en");
    expect(en("taskStart.createFlow.errorTitle")).toBe("Error");
    expect(en("taskStart.createFlow.couldNotCreateSession")).toBe("Could not create session");
    expect(en("taskStart.createFlow.couldNotAttachFiles")).toBe("Could not attach files");
    expect(en("taskStart.createFlow.someAttachmentsUnreadable")).toBe(
      "Some attachments could not be read",
    );
    expect(en("taskStart.createFlow.attachmentsPartial", { names: "a.pdf, b.png" })).toBe(
      "a.pdf, b.png were attached, but their content may be incomplete.",
    );
    expect(en("taskStart.createFlow.setUpAiFirst")).toBe("Set up AI first");
    expect(en("taskStart.createFlow.firstRunBlockingReason")).toBe(
      "Connect a supported account, API or gateway, cloud credential, or local model before running AI tasks.",
    );
    expect(en("taskStart.createFlow.setUpAiFirstHint")).toBe(
      "Connect ChatGPT, local Ollama, or an API key before running AI tasks.",
    );
    expect(en("taskStart.createFlow.setUpAiAction")).toBe("Set up AI");
    expect(en("taskStart.createFlow.multitaskRequestNeeded")).toBe("Multitask request needed");
    expect(en("taskStart.createFlow.addRequestAfterMultitask")).toBe(
      "Add a request after /multitask.",
    );
    expect(en("taskStart.createFlow.collaborativeModeSelected")).toBe(
      "Collaborative mode selected",
    );
    expect(en("taskStart.createFlow.collaborativeDisablesAutonomous")).toBe(
      "Autonomous mode is disabled when collaborative mode is enabled.",
    );
    expect(en("taskStart.workspaceSwitch.workspaceError")).toBe("Workspace Error");
    expect(en("taskStart.workspaceSwitch.couldNotApplyWorkspace")).toBe(
      "Could not apply the workspace to this chat.",
    );
    expect(en("taskStart.workspaceSwitch.couldNotMoveDraft")).toBe("Couldn't move the draft");
    expect(en("taskStart.workspaceSwitch.draftStillHere")).toBe(
      "Your draft is still in this workspace. Try choosing the folder again.",
    );
    expect(sidebarCopy.en.misc.destinationUnavailable("Bots")).toBe("Bots is unavailable");
    expect(sidebarCopy.en.misc.hostServiceNotice("Bots")).toBe(
      "Bots requires a host service that is unavailable in this session.",
    );
  });

  it("translates the creation-flow copy to es-ES, keeping file names and commands verbatim", () => {
    const es = createTranslator("es-ES");
    expect(es("taskStart.createFlow.errorTitle")).toBe("Error");
    expect(es("taskStart.createFlow.couldNotCreateSession")).toBe(
      "No se ha podido crear la sesión",
    );
    expect(es("taskStart.createFlow.couldNotAttachFiles")).toBe(
      "No se han podido adjuntar los archivos",
    );
    expect(es("taskStart.createFlow.someAttachmentsUnreadable")).toBe(
      "No se han podido leer algunos archivos adjuntos",
    );
    expect(es("taskStart.createFlow.attachmentsPartial", { names: "a.pdf, b.png" })).toBe(
      "a.pdf, b.png se adjuntaron, pero su contenido puede estar incompleto.",
    );
    expect(es("taskStart.createFlow.setUpAiFirst")).toBe("Configura la IA primero");
    expect(es("taskStart.createFlow.setUpAiAction")).toBe("Configurar IA");
    expect(es("taskStart.createFlow.addRequestAfterMultitask")).toBe(
      "Añade una petición después de /multitask.",
    );
    expect(es("taskStart.createFlow.multitaskRequestNeeded")).toBe(
      "Falta la petición de multitarea",
    );
    expect(es("taskStart.createFlow.collaborativeModeSelected")).toBe(
      "Modo colaborativo seleccionado",
    );
    expect(es("taskStart.workspaceSwitch.workspaceError")).toBe("Error del espacio de trabajo");
    expect(es("taskStart.workspaceSwitch.couldNotMoveDraft")).toBe(
      "No se ha podido mover el borrador",
    );
    expect(sidebarCopy["es-ES"].misc.destinationUnavailable("Bots")).toBe(
      "Bots no está disponible",
    );
    expect(sidebarCopy["es-ES"].misc.hostServiceNotice("Bots")).toBe(
      "Bots requiere un servicio anfitrión que no está disponible en esta sesión.",
    );
  });

  it("wires every creation-flow toast in App.tsx to the copy instead of English literals", () => {
    const source = readFileSync(appPath, "utf8");
    for (const literal of [
      'title: "Set up AI first"',
      '"Could not create session"',
      '"Could not attach files"',
      'title: "Some attachments could not be read"',
      '"were attached, but their content may be incomplete."',
      'title: "Multitask request needed"',
      'title: "Collaborative mode selected"',
      'title: "Workspace Error"',
      'title: "Couldn\'t move the draft"',
      "title: `${label} is unavailable`",
    ]) {
      expect(source).not.toContain(literal);
    }
    for (const ref of [
      "taskStart.createFlow.setUpAiFirst",
      "taskStart.createFlow.firstRunBlockingReason",
      "taskStart.createFlow.setUpAiFirstHint",
      "taskStart.createFlow.setUpAiAction",
      "taskStart.createFlow.errorTitle",
      "taskStart.createFlow.couldNotCreateSession",
      "taskStart.createFlow.couldNotAttachFiles",
      "taskStart.createFlow.someAttachmentsUnreadable",
      "taskStart.createFlow.attachmentsPartial",
      "taskStart.createFlow.multitaskRequestNeeded",
      "taskStart.createFlow.addRequestAfterMultitask",
      "taskStart.createFlow.collaborativeModeSelected",
      "taskStart.createFlow.collaborativeDisablesAutonomous",
      "taskStart.workspaceSwitch.workspaceError",
      "taskStart.workspaceSwitch.couldNotApplyWorkspace",
      "taskStart.workspaceSwitch.couldNotMoveDraft",
      "taskStart.workspaceSwitch.draftStillHere",
      "buildSidebarDestinationUnavailableToast",
    ]) {
      expect(source).toContain(ref);
    }
    expect(source).not.toContain("getFirstRunReadinessActionLabel");
  });

  it("tags the creation-flow toasts with language and keeps external errors verbatim", () => {
    const source = readFileSync(appPath, "utf8");
    const toastBlock = (anchor: string) => {
      const anchorIndex = source.indexOf(anchor);
      expect(anchorIndex).toBeGreaterThan(-1);
      const start = source.lastIndexOf("addToast({", anchorIndex);
      expect(start).toBeGreaterThan(-1);
      return source.slice(start, source.indexOf("});", anchorIndex));
    };
    const setupAi = toastBlock("taskStart.createFlow.setUpAiFirst");
    expect(setupAi).toContain("language,");
    expect(setupAi).toContain("messageLanguage: language");
    expect(setupAi).toContain('label: translate(language, "taskStart.createFlow.setUpAiAction"');
    const partial = toastBlock("taskStart.createFlow.someAttachmentsUnreadable");
    expect(partial).toContain("names: prepared.extractionWarnings");
    const couldNotCreate = toastBlock("taskStart.createFlow.couldNotCreateSession");
    expect(couldNotCreate).toContain(
      'title: translate(language, "taskStart.createFlow.errorTitle"',
    );
    // The workspace toast keeps the main-process error.message verbatim (no messageLanguage).
    const workspace = toastBlock("taskStart.workspaceSwitch.workspaceError");
    expect(workspace).toContain("language,");
    expect(workspace).toContain("messageLanguage: error instanceof Error ? undefined : language");
    expect(workspace).toContain("error.message");
  });
});
