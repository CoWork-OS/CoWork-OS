import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { changeLanguage, getLanguage, prepareLanguageRestore } from "../../i18n";
import {
  createTranslator,
  resolveRef,
  translate,
  type CatalogRef,
  type CatalogStringKey,
} from "../../i18n/catalog";
import {
  StudioInlineMessage,
  createBlankWorkflow,
  deriveNameFromPrompt,
  displayGeneratedDescription,
  displaySystemLabel,
  routineSaveInstructions,
  routineSaveName,
  systemNodeNameKey,
} from "../AutomationStudioPanel";

// Regressions for the Lote 9 review findings. The repo test environment is node with
// renderToStaticMarkup (no DOM, no effects), so the async-notice regression drives the same
// mechanism the panel uses — a notice stored as a catalog ref and resolved against the
// language current at render time — and source pins tie the panel's flows to that mechanism
// and to explicit system-origin tracking so they cannot drift back to text matching.

const readSource = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");

// Pins compare against whitespace-stripped source so formatter line wrapping cannot
// break them; pin strings are written without spaces to match.
const flat = (source: string): string => source.replace(/\s+/g, "");

const studioSource = flat(readSource("../AutomationStudioPanel.tsx"));

afterEach(() => {
  prepareLanguageRestore()(undefined);
});

describe("async notices resolve the language current at render time", () => {
  it("reads a save notice created in English in Spanish when the language changes mid-operation", async () => {
    await changeLanguage("en");
    // saveDraft stores the notice as this ref when the save resolves.
    const notice: CatalogRef = { key: "settings.automationStudio.draftSavedNotice" };
    expect(resolveRef(getLanguage(), notice)).toBe(
      translate("en", "settings.automationStudio.draftSavedNotice"),
    );

    // The language changes while the save operation is still pending.
    await changeLanguage("es-ES");
    const html = renderToStaticMarkup(
      <StudioInlineMessage
        error={null}
        notice={notice}
        language={getLanguage()}
        onDismiss={() => {}}
      />,
    );
    expect(html).toContain('role="status"');
    expect(html).toContain(translate("es-ES", "settings.automationStudio.draftSavedNotice"));
    expect(html).not.toContain(translate("en", "settings.automationStudio.draftSavedNotice"));
  });

  it("reads the activation notice the same way", async () => {
    await changeLanguage("en");
    const notice: CatalogRef = { key: "settings.automationStudio.flowTurnedOnNotice" };
    await changeLanguage("es-ES");
    const html = renderToStaticMarkup(
      <StudioInlineMessage
        error={null}
        notice={notice}
        language={getLanguage()}
        onDismiss={() => {}}
      />,
    );
    expect(html).toContain(translate("es-ES", "settings.automationStudio.flowTurnedOnNotice"));
  });

  it("lets an error take precedence over a notice", async () => {
    await changeLanguage("es-ES");
    const html = renderToStaticMarkup(
      <StudioInlineMessage
        error="Fallo de la operación"
        notice={{ key: "settings.automationStudio.draftSavedNotice" }}
        language={getLanguage()}
        onDismiss={() => {}}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain("Fallo de la operación");
    expect(html).not.toContain(translate("es-ES", "settings.automationStudio.draftSavedNotice"));
  });

  it("pins the panel to store notices as refs and resolve errors at emit time", () => {
    expect(studioSource).toContain('setNotice({key:"settings.automationStudio.draftSavedNotice"})');
    expect(studioSource).toContain(
      'setNotice({key:"settings.automationStudio.flowTurnedOnNotice"})',
    );
    expect(studioSource).not.toContain("setNotice(t(");
    expect(studioSource).toContain("resolveRef(language,notice)");
    expect(studioSource).toContain(
      'translate(getLanguage(),"settings.automationStudio.draftSaveFailed"',
    );
    expect(studioSource).toContain(
      'translate(getLanguage(),"settings.automationStudio.flowActivateFailed"',
    );
  });

  it("pins the other Lote 9 surfaces to emit-time language resolution", () => {
    const modal = flat(readSource("../MainContent/TaskAutomationModal.tsx"));
    expect(modal).toContain('translate(getLanguage(),"automation.modal.createFailed"');
    const scheduled = flat(readSource("../ScheduledTasksSettings.tsx"));
    expect(scheduled).toContain(
      'translate(getLanguage(),"settings.scheduledTasks.testMessageSent"',
    );
    const hooks = flat(readSource("../LifecycleHooks/LifecycleHooksPanel.tsx"));
    expect(hooks).toContain('translate(getLanguage(),"settings.lifecycleHooks.couldNotRead"');
    const triggers = flat(readSource("../EventTriggersPanel.tsx"));
    expect(triggers).toContain(
      'translate(getLanguage(),"settings.eventTriggers.createTriggerFailed"',
    );
  });
});

describe("persisted data keeps base values in every language", () => {
  it("builds the same save payload in English and Spanish", async () => {
    await changeLanguage("en");
    const enWorkflow = createBlankWorkflow();
    const enName = routineSaveName("");
    const enInstructions = routineSaveInstructions("");
    const enGenerated = deriveNameFromPrompt("");

    await changeLanguage("es-ES");
    const esWorkflow = createBlankWorkflow();
    const esName = routineSaveName("");
    const esInstructions = routineSaveInstructions("");
    const esGenerated = deriveNameFromPrompt("");

    expect(esName).toBe(enName);
    expect(esName).toBe("Untitled flow");
    expect(esInstructions).toBe(enInstructions);
    expect(esInstructions).toContain("Untitled flow");
    expect(esGenerated).toBe(enGenerated);
    expect(esGenerated).toBe("Generated flow");
    expect(esWorkflow.nodes[0].name).toBe(enWorkflow.nodes[0].name);
    expect(esWorkflow.nodes[0].name).toBe("Run manually");
  });

  it("keeps a user-written name identical in both languages", async () => {
    await changeLanguage("en");
    const enName = routineSaveName("  Mi rutina  ");
    await changeLanguage("es-ES");
    const esName = routineSaveName("  Mi rutina  ");
    expect(esName).toBe(enName);
    expect(esName).toBe("Mi rutina");
  });
});

describe("system labels translate only when the code knows their origin", () => {
  it("does not retranslates a user name written literally as a system label", async () => {
    await changeLanguage("es-ES");
    const t = createTranslator(getLanguage());
    // Regression: a user-typed «Untitled flow» was displayed as «Flujo sin título».
    // With no known system origin the text is kept exactly as written.
    expect(displaySystemLabel("Untitled flow", null, t)).toBe("Untitled flow");
    expect(displaySystemLabel("Flujo sin título", null, t)).toBe("Flujo sin título");
    // The same text still translates when the code knows it wrote the label itself.
    expect(displaySystemLabel("Untitled flow", "automation.studio.untitledFlow", t)).toBe(
      "Flujo sin título",
    );
    expect(displaySystemLabel("Run manually", "automation.studio.runManually", t)).toBe(
      "Ejecutar manualmente",
    );
  });

  it("keeps a user name that matches a label when edited and saved", async () => {
    await changeLanguage("es-ES");
    const t = createTranslator(getLanguage());
    // Regression: a user-typed «Flujo sin título» was normalized to «Untitled flow» on edit.
    // User input is stored verbatim and persisted verbatim.
    expect(routineSaveName("Flujo sin título")).toBe("Flujo sin título");
    expect(displaySystemLabel("Flujo sin título", null, t)).toBe("Flujo sin título");
    expect(routineSaveName("Untitled flow")).toBe("Untitled flow");
    // Known-origin labels still persist as base values in both languages.
    expect(routineSaveName("")).toBe("Untitled flow");
    await changeLanguage("en");
    expect(routineSaveName("")).toBe("Untitled flow");
  });

  it("never looks names up in an object, so inherited keys cannot throw", async () => {
    await changeLanguage("es-ES");
    const t = createTranslator(getLanguage());
    // Regression: the name «constructor» hit Object.prototype through the label lookup.
    expect(() => displaySystemLabel("constructor", null, t)).not.toThrow();
    expect(displaySystemLabel("constructor", null, t)).toBe("constructor");
    expect(displaySystemLabel("constructor", "automation.studio.untitledFlow", t)).toBe(
      "Flujo sin título",
    );
    expect(displaySystemLabel("toString", null, t)).toBe("toString");
    expect(displaySystemLabel("hasOwnProperty", null, t)).toBe("hasOwnProperty");
  });

  it("keeps a user description that starts with a generated-description prefix", async () => {
    await changeLanguage("es-ES");
    const t = createTranslator(getLanguage());
    // Regression: prefix matching reclassified user text. With no known origin the text is
    // kept exactly as written, prefix included.
    const userText = "Generado a partir de: informe semanal";
    expect(displayGeneratedDescription(userText, null, t)).toBe(userText);
    expect(displayGeneratedDescription("Generated from: weekly report", null, t)).toBe(
      "Generated from: weekly report",
    );
    // A description the code generated itself still translates from its tracked prompt.
    expect(displayGeneratedDescription("Generated from: revisar correo", "revisar correo", t)).toBe(
      "Generado a partir de: revisar correo",
    );
    // Ambiguous old data (no origin recorded) keeps its text as-is.
    expect(displayGeneratedDescription("Generado a partir de: viejo", null, t)).toBe(
      "Generado a partir de: viejo",
    );
  });

  it("reads node-name origin only through own properties", async () => {
    // A loaded workflow can carry a node whose id is "constructor"; reading the tracked
    // origin must never see inherited Object.prototype members.
    const tracked: Record<string, CatalogStringKey> = {};
    expect(systemNodeNameKey(tracked, "constructor")).toBeUndefined();
    expect(systemNodeNameKey(tracked, "toString")).toBeUndefined();

    // The node shows its literal name in both languages when no own origin is tracked.
    await changeLanguage("en");
    expect(
      displaySystemLabel(
        "Nodo personalizado",
        systemNodeNameKey(tracked, "constructor"),
        createTranslator(getLanguage()),
      ),
    ).toBe("Nodo personalizado");
    await changeLanguage("es-ES");
    expect(
      displaySystemLabel(
        "Nodo personalizado",
        systemNodeNameKey(tracked, "constructor"),
        createTranslator(getLanguage()),
      ),
    ).toBe("Nodo personalizado");

    // An own entry still translates, even for the id "constructor".
    const ownTracked = {
      ["constructor"]: "automation.studio.runManually",
    } as Record<string, CatalogStringKey>;
    expect(systemNodeNameKey(ownTracked, "constructor")).toBe("automation.studio.runManually");
    expect(
      displaySystemLabel(
        "Nodo personalizado",
        systemNodeNameKey(ownTracked, "constructor"),
        createTranslator(getLanguage()),
      ),
    ).toBe("Ejecutar manualmente");
  });

  it("pins the panel to track system origin explicitly instead of matching text", () => {
    expect(studioSource).not.toContain("SYSTEM_NAME_KEY");
    expect(studioSource).not.toContain("toBaseSystemName");
    expect(studioSource).not.toContain("displaySystemName");
    expect(studioSource).toContain("routineNameSystemKey");
    expect(studioSource).toContain("systemNodeNameKeys");
    expect(studioSource).toContain("routineDescriptionSystemPrompt");
    // User edits store the typed text verbatim and clear the tracked origin.
    expect(studioSource).toContain(
      "setRoutineName(event.target.value);setRoutineNameSystemKey(null);",
    );
    expect(studioSource).toContain(
      "setRoutineDescription(event.target.value);setRoutineDescriptionSystemPrompt(null);",
    );
    expect(studioSource).toContain("updateSelectedNode({name:event.target.value});");
    expect(studioSource).toContain("Object.hasOwn(current,selectedNode.id)");
    expect(studioSource).toContain("Object.hasOwn(systemNodeNameKeys,nodeId)");
    expect(studioSource).not.toContain("systemNodeNameKeys[node.id]");
    expect(studioSource).not.toContain("systemNodeNameKeys[selectedNode.id]");
    // The save path keeps base values instead of the render translator.
    expect(studioSource).toContain("name:routineSaveName(routineName),");
    expect(studioSource).toContain("instructions:routineSaveInstructions(routineName),");
    expect(studioSource).not.toContain('t("automation.studio.untitledFlow")');
    expect(studioSource).not.toContain('name:t("automation.studio.runManually")');
    expect(studioSource).toContain('translate("en","automation.studio.runManually"');
  });
});
