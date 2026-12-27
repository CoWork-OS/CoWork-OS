import { SUPPORTED_LANGUAGES } from "../../../i18n/index";
import { getCatalog, translate } from "../../../i18n/catalog";
import { describe, expect, it } from "vitest";

// The full wizard cannot be rendered outside Electron (it touches `document` and the
// onboarding flow hooks), so this contract test pins the flat-catalog entries that
// Onboarding.tsx reads for its persistent header controls.
describe("onboarding controls catalog entries", () => {
  it("keeps the original English strings for the header controls", () => {
    expect(translate("en", "onboarding.controls.back")).toBe("Back");
    expect(translate("en", "onboarding.controls.backAriaLabel")).toBe(
      "Go back to previous onboarding step",
    );
    expect(translate("en", "onboarding.controls.skip")).toBe("Skip onboarding");
    expect(translate("en", "onboarding.controls.switchToDarkMode")).toBe("Switch to dark mode");
    expect(translate("en", "onboarding.controls.switchToLightMode")).toBe("Switch to light mode");
    expect(translate("en", "onboarding.controls.muteMusic")).toBe("Mute background music");
    expect(translate("en", "onboarding.controls.enableMusic")).toBe("Enable background music");
    expect(translate("en", "onboarding.controls.themeHint")).toBe("Theme");
    expect(translate("en", "onboarding.controls.musicHint")).toBe("Music");
  });

  it("translates the Back and Skip controls into Spanish (Spain)", () => {
    expect(translate("es-ES", "onboarding.controls.back")).toBe("Atrás");
    expect(translate("es-ES", "onboarding.controls.backAriaLabel")).toBe(
      "Volver al paso anterior de la configuración",
    );
    expect(translate("es-ES", "onboarding.controls.skip")).toBe("Omitir configuración");
  });

  it("translates the theme and music controls into Spanish (Spain)", () => {
    expect(translate("es-ES", "onboarding.controls.switchToDarkMode")).toBe(
      "Cambiar al modo oscuro",
    );
    expect(translate("es-ES", "onboarding.controls.switchToLightMode")).toBe(
      "Cambiar al modo claro",
    );
    expect(translate("es-ES", "onboarding.controls.muteMusic")).toBe(
      "Silenciar la música de fondo",
    );
    expect(translate("es-ES", "onboarding.controls.enableMusic")).toBe(
      "Activar la música de fondo",
    );
    expect(translate("es-ES", "onboarding.controls.themeHint")).toBe("Tema");
    expect(translate("es-ES", "onboarding.controls.musicHint")).toBe("Música");
  });

  it("keeps the original English strings for the step action buttons", () => {
    expect(translate("en", "onboarding.controls.continueStep")).toBe("Continue");
    expect(translate("en", "onboarding.controls.skipStep")).toBe("Skip");
    expect(translate("en", "onboarding.controls.skipForNow")).toBe("Skip for now");
    expect(translate("en", "onboarding.controls.saveMoreReferences", { count: 1 })).toBe(
      "Save 1 more",
    );
  });

  it("translates the step action buttons into Spanish (Spain)", () => {
    expect(translate("es-ES", "onboarding.controls.continueStep")).toBe("Continuar");
    expect(translate("es-ES", "onboarding.controls.skipStep")).toBe("Omitir");
    expect(translate("es-ES", "onboarding.controls.skipForNow")).toBe("Omitir por ahora");
    expect(translate("es-ES", "onboarding.controls.saveMoreReferences", { count: 2 })).toBe(
      "Guarda 2 más",
    );
  });

  it("writes the language toggle label in the language it switches to", () => {
    expect(translate("en", "onboarding.controls.switchLanguage")).toBe("Switch to English");
    expect(translate("es-ES", "onboarding.controls.switchLanguage")).toBe(
      "Cambiar a Español (España)",
    );
  });

  it("provides a non-empty label for every control in every supported language", () => {
    for (const language of SUPPORTED_LANGUAGES) {
      const catalog = getCatalog(language);
      for (const [key, value] of Object.entries(catalog)) {
        if (!key.startsWith("onboarding.controls.")) continue;
        expect(value.trim(), `${language}:${key}`).not.toBe("");
      }
    }
  });
});
