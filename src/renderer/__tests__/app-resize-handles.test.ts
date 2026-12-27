import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { appShellCopy } from "../i18n/app-shell";

const appPath = fileURLToPath(new URL("../App.tsx", import.meta.url));

describe("App resizable divider handles", () => {
  it("keeps the English labels verbatim and provides the es-ES equivalents", () => {
    expect(appShellCopy.en.resize.sideConversation).toBe("Resize side conversation");
    expect(appShellCopy.en.resize.workbenchSidebar).toBe("Resize workbench sidebar");
    expect(appShellCopy["es-ES"].resize.sideConversation).toBe(
      "Redimensionar la conversación lateral",
    );
    expect(appShellCopy["es-ES"].resize.workbenchSidebar).toBe(
      "Redimensionar la barra lateral del workbench",
    );
  });

  it("labels both handles from the app-shell copy with lang, not English literals", () => {
    const source = readFileSync(appPath, "utf8");

    expect(source).not.toContain('aria-label="Resize side conversation"');
    expect(source).not.toContain('aria-label="Resize workbench sidebar"');
    expect(source).toContain('t("appShell.resize.secondOpinion")');
    expect(source).toContain('aria-label={t("appShell.resize.workbenchSidebar")}');

    // Each handle keeps its separator role, keyboard behavior props and carries the
    // interface language on the translated label.
    for (const label of [
      't("appShell.resize.sideConversation")',
      'aria-label={t("appShell.resize.workbenchSidebar")}',
    ]) {
      const start = source.indexOf(label);
      const end = source.indexOf("/>", start);
      const handle = source.slice(start, end);
      expect(handle).toContain("lang={interfaceLanguage}");
      expect(handle).toContain("aria-valuemin=");
      expect(handle).toContain("tabIndex={0}");
    }
    expect(source).toMatch(
      /role="separator"[\s\S]{0,200}aria-label=\{\s*sideChat\s*\?\s*t\("appShell\.resize\.sideConversation"\)/,
    );
    expect(source).toMatch(
      /role="separator"[\s\S]{0,200}aria-label=\{t\("appShell\.resize\.workbenchSidebar"\)\}/,
    );
  });

  it("keeps the workbench dock-bar copy verbatim in English and translated in es-ES", () => {
    expect(appShellCopy.en.workbench.backToConversation).toBe("Back to conversation");
    expect(appShellCopy.en.workbench.answerPendingQuestion).toBe(
      "Answer the pending question in the conversation.",
    );
    expect(appShellCopy["es-ES"].workbench.backToConversation).toBe("Volver a la conversación");
    expect(appShellCopy["es-ES"].workbench.answerPendingQuestion).toBe(
      "Responde a la pregunta pendiente en la conversación.",
    );
  });
});
