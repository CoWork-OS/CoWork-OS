import { describe, expect, it } from "vitest";
import { buildChannelCreateParams, buildChannelDraft, type AppsChannelType } from "../DevicesPanel";

const DEFAULTS: Array<[AppsChannelType, string, string]> = [
  ["whatsapp", "WhatsApp", "WhatsApp"],
  ["telegram", "Telegram", "Telegram"],
  ["slack", "Slack Bot", "Bot de Slack"],
  ["teams", "Teams Bot", "Bot de Teams"],
  ["email", "Email", "Correo"],
];

describe("DevicesPanel channel draft", () => {
  it.each(["en", "es-ES"] as const)(
    "keeps base default names in the payload while showing localized labels in %s",
    (language) => {
      for (const [type, baseName, spanishName] of DEFAULTS) {
        const draft = buildChannelDraft(type, language);
        expect(draft.name).toBe(language === "en" ? baseName : spanishName);
        expect(draft.usesDefaultName).toBe(true);
        expect(buildChannelCreateParams(type, draft).name).toBe(baseName);
      }
    },
  );

  it.each(["en", "es-ES"] as const)("saves a custom channel name literally in %s", (language) => {
    const draft = {
      ...buildChannelDraft("email", language),
      name: "Buzón personal",
      usesDefaultName: false,
    };
    expect(buildChannelCreateParams("email", draft).name).toBe("Buzón personal");

    const typedDefaultLabel = {
      ...buildChannelDraft("email", language),
      name: language === "es-ES" ? "Correo" : "Email",
      usesDefaultName: false,
    };
    expect(buildChannelCreateParams("email", typedDefaultLabel).name).toBe(
      language === "es-ES" ? "Correo" : "Email",
    );
  });

  it("keeps an untouched default name base-only even if it matches a typed label", () => {
    const draft = buildChannelDraft("email", "es-ES");
    expect(draft.name).toBe("Correo");
    expect(buildChannelCreateParams("email", draft).name).toBe("Email");
  });
});
