import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { translate } from "../catalog";

const localesDir = new URL("../locales/es-ES/", import.meta.url);

/**
 * D-01: the Spanish catalog unified on "Skills"/"skill" terminology. These tests pin the
 * approved wording and guard against "habilidad" creeping back into the es-ES shards.
 */
describe("es-ES skills terminology (D-01)", () => {
  it("keeps zero residual occurrences of habilidad in the es-ES shards", () => {
    const shardFiles = readdirSync(localesDir).filter((name) => name.endsWith(".ts"));
    expect(shardFiles.sort()).toEqual(
      [
        "automation.ts",
        "conversation.ts",
        "core.ts",
        "settings-core.ts",
        "settings-integrations.ts",
      ].sort(),
    );
    for (const name of shardFiles) {
      const text = readFileSync(new URL(name, localesDir), "utf8");
      expect(text.match(/habilidad/i), `${name} still contains "habilidad"`).toBeNull();
    }
  });

  it("pins the unified Skills wording on the updated entries", () => {
    expect(translate("es-ES", "settings.navigation.tabs.skills")).toBe("Skills");
    expect(translate("es-ES", "settings.navigation.groups.Skills & Tools")).toBe(
      "Skills y herramientas",
    );
    expect(translate("es-ES", "devices.panel.skills")).toBe("Skills");
    expect(translate("es-ES", "bots.hub.studio.skills.one")).toBe("1 skill");
    expect(translate("es-ES", "bots.hub.studio.skills.many", { count: 3 })).toBe("3 skills");
    expect(translate("es-ES", "bots.hub.detail.noSkills")).toBe("No hay skills seleccionadas");
    expect(translate("es-ES", "bots.hub.detail.addSkill")).toBe("Añadir skill");
    expect(translate("es-ES", "rightPanel.workspace.skillsLabel")).toBe("Skills");
    expect(translate("es-ES", "rightPanel.workspace.skillsTerminal")).toBe("# skills:");
    expect(translate("es-ES", "rightPanel.workspace.skillsAvailableOne", { count: 1 })).toBe(
      "1 skill disponible",
    );
    expect(translate("es-ES", "rightPanel.workspace.skillsAvailableMany", { count: 2 })).toBe(
      "2 skills disponibles",
    );
    expect(translate("es-ES", "settings.channels.panel.customSkills")).toBe(
      "Skills personalizadas",
    );
    expect(translate("es-ES", "settings.channels.panel.skillStore")).toBe("Skill Store");
    expect(translate("es-ES", "settings.storage.panel.category.skills_tools.label")).toBe(
      "Skills y herramientas",
    );
    expect(translate("es-ES", "settings.ai.builtinTools.categories.skill.name")).toBe(
      "Skills de documentos",
    );
    // The English catalog keeps its original wording.
    expect(translate("en", "settings.navigation.tabs.skills")).toBe("Skills");
    expect(translate("en", "bots.hub.detail.addSkill")).toBe("Add skill");
  });
});
