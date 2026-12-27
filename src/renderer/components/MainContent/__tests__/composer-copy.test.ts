import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { translate } from "../../../i18n/catalog";
import { getFollowUpHold } from "../../../utils/task-working-state";
import { SUPPORTED_LANGUAGES } from "../../../i18n/index";

const source = readFileSync(fileURLToPath(new URL("../MainContent.tsx", import.meta.url)), "utf8");

describe("composer send button copy", () => {
  it("provides the send label for every supported language", () => {
    for (const language of SUPPORTED_LANGUAGES) {
      expect(translate(language, "composer.sendMessage").trim()).not.toBe("");
    }
    expect(translate("en", "composer.sendMessage")).toBe("Send message");
    expect(translate("es-ES", "composer.sendMessage")).toBe("Enviar mensaje");
  });

  it("wires the catalog into all three send buttons and uses the localized hold title", () => {
    // Two composer variants share the small send button and the task view has a third.
    expect(
      source.match(/aria-label=\{translateUi\("composer\.sendMessage"\)\}/g) ?? [],
    ).toHaveLength(3);
    expect(source.match(/title=\{translateUi\("composer\.sendMessage"\)\}/g) ?? []).toHaveLength(2);
    expect(source).toContain('title={composerHold ?? translateUi("composer.sendMessage")}');
    expect(source).toContain("getFollowUpHold(task, interfaceLanguage)");
    expect(source).not.toContain('"Send message"');
  });
});

describe("composer placeholder copy", () => {
  it("provides the placeholder strings for every supported language", () => {
    expect(translate("en", "composer.messageBot", { botName: "Luna" })).toBe("Message Luna");
    expect(translate("es-ES", "composer.messageBot", { botName: "Luna" })).toBe("Mensaje a Luna");
    expect(translate("en", "composer.replyToContinue")).toBe("Reply to continue…");
    expect(translate("es-ES", "composer.replyToContinue")).toBe("Responde para continuar…");
    expect(translate("en", "composer.askFollowUp")).toBe("Ask a follow-up…");
    expect(translate("es-ES", "composer.askFollowUp")).toBe("Haz una pregunta de seguimiento…");
    expect(translate("en", "composer.messageInput")).toBe("Message");
    expect(translate("es-ES", "composer.messageInput")).toBe("Mensaje");
  });

  it("wires the placeholders into the composer and keeps the dynamic or English-only text", () => {
    expect(source).toContain('translateUi("composer.messageBot", { botName })');
    expect(source).toContain('translateUi("composer.replyToContinue")');
    expect(source).toContain('translateUi("composer.askFollowUp")');
    // The active-work placeholder comes from the agent context and stays dynamic.
    expect(source).toContain('agentContext.getMessage("placeholderActive")');
    expect(source).toContain('translateUi("composer.draftFollowUp")');
    expect(translate("en", "composer.draftFollowUp")).toBe("Draft a follow-up…");
    // Both message inputs use the catalog aria-label and no hardcoded one remains.
    expect(
      source.match(/ariaLabel=\{translateUi\("composer\.messageInput"\)\}/g) ?? [],
    ).toHaveLength(2);
    expect(source).not.toContain('ariaLabel="Message"');
    expect(source).not.toContain("`Message ${botName}`");
    expect(source).not.toContain('"Reply to continue…"');
    expect(source).not.toContain('"Ask a follow-up…"');
  });
});

it("localizes the visible warning for an interrupted turn", () => {
  expect(getFollowUpHold({ status: "interrupted" })).toBe(
    "Resume or discard the interrupted turn before sending.",
  );
  expect(getFollowUpHold({ status: "interrupted" }, "es-ES")).toBe(
    "Reanuda o descarta el turno interrumpido antes de enviar el mensaje.",
  );
});
