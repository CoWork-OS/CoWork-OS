import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { settingsAiCopy } from "../../i18n/settings/ai";

const settingsSource = readFileSync(
  fileURLToPath(new URL("../Settings.tsx", import.meta.url)),
  "utf8",
);
const settingsStyles = readFileSync(
  fileURLToPath(new URL("../settings.css", import.meta.url)),
  "utf8",
);
const normalizedSettingsSource = settingsSource.replace(/\s+/g, " ");
const jevEn = settingsAiCopy.en.jev;

describe("Jev settings experience", () => {
  it("keeps Jev optional and separate from the chat model", () => {
    expect(jevEn.automaticTeamSelection).toBe("Use Jev for automatic agent-team selection");
    expect(jevEn.description).toContain("not replace your chat model");
    expect(jevEn.availableToday).toBe("Available in CoWork today");
    expect(jevEn.teamComposition.title).toBe("Team composition");
    expect(jevEn.enableHarness).toBe("Enable optional JEV harness");
    expect(jevEn.contextualToolReview).toBe("Contextual tool review");
    expect(jevEn.reviewHintObserve).toContain("Observation never changes permissions");
    expect(jevEn.reviewModes.active).toBe("Active");
    expect(jevEn.reviewHintActive).toContain(
      "hard policy, permissions, and security remain authoritative",
    );
    expect(normalizedSettingsSource).toContain("aiCopy.jev.automaticTeamSelection");
    expect(normalizedSettingsSource).toContain("aiCopy.jev.reviewHintObserve");
  });

  it("makes team selection dependent on the Jev feature toggle", () => {
    expect(normalizedSettingsSource).toContain("disabled={!jevEnabled}");
    expect(jevEn.teamSelectionHintDisabled).toBe(
      "Enable Jev decision support to turn on automatic team selection.",
    );
    expect(normalizedSettingsSource).toContain("aiCopy.jev.teamSelectionHintDisabled");
  });

  it("shows an in-context save action and detailed connection metadata", () => {
    expect(normalizedSettingsSource).toContain('className: "jev-settings-save-bar"');
    expect(normalizedSettingsSource).toContain("jevTestResult.model");
    expect(normalizedSettingsSource).toContain("jevTestResult.latencyMs");
    expect(jevEn.openRouterDescription).toContain(
      "Jev reuses the OpenRouter API key from AI & Models",
    );
    expect(normalizedSettingsSource).toContain("aiCopy.jev.openRouterDescription");
    expect(normalizedSettingsSource).not.toContain("API key configured above");
    expect(settingsStyles).toContain(".jev-settings-save-bar");
    expect(settingsStyles).toContain("position: sticky");
  });
});
