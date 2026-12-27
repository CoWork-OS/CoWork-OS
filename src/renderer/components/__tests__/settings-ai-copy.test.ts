import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LANGUAGES } from "../../i18n";
import { settingsAiCopy } from "../../i18n/settings/ai";
import { settingsCommonCopy } from "../../i18n/settings/common";

const source = readFileSync(fileURLToPath(new URL("../Settings.tsx", import.meta.url)), "utf8");

type CopyNode = { [key: string]: string | CopyNode };

function leafPaths(node: CopyNode, prefix = ""): string[] {
  return Object.entries(node).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof value === "string" ? [path] : leafPaths(value, path);
  });
}

describe("settings common and AI copy", () => {
  it("provides the same catalog keys for every supported language", () => {
    expect(Object.keys(settingsCommonCopy).sort()).toEqual([...SUPPORTED_LANGUAGES].sort());
    expect(Object.keys(settingsAiCopy).sort()).toEqual([...SUPPORTED_LANGUAGES].sort());
    expect(leafPaths(settingsCommonCopy.en).sort()).toEqual(
      leafPaths(settingsCommonCopy["es-ES"]).sort(),
    );
    expect(leafPaths(settingsAiCopy.en).sort()).toEqual(leafPaths(settingsAiCopy["es-ES"]).sort());
  });

  it("keeps the English source copy literal and provides Spanish copy", () => {
    expect(settingsCommonCopy.en.loading).toBe("Loading settings...");
    expect(settingsCommonCopy.en.saveSettings).toBe("Save Settings");
    expect(settingsCommonCopy["es-ES"].loading).toBe("Cargando ajustes...");
    expect(settingsCommonCopy["es-ES"].saveSettings).toBe("Guardar ajustes");
    expect(settingsAiCopy.en.jev.automaticTeamSelection).toBe(
      "Use Jev for automatic agent-team selection",
    );
    expect(settingsAiCopy.en.jev.reviewHintActive).toContain(
      "hard policy, permissions, and security remain authoritative",
    );
    expect(settingsAiCopy["es-ES"].jev.automaticTeamSelection).toBe(
      "Usar Jev para seleccionar automáticamente el equipo de agentes",
    );
    expect(settingsAiCopy["es-ES"].jev.teamSelectionHintActive).toContain("/multitask");
    expect(settingsAiCopy["es-ES"].jev.typesafeBaseUrl).toBe("URL base de TypeSafe");
  });

  it("wires every catalog entry into the settings screen", () => {
    for (const path of leafPaths(settingsCommonCopy.en)) {
      expect(source).toContain(`commonCopy.${path}`);
    }
    for (const path of leafPaths(settingsAiCopy.en)) {
      expect(source).toContain(`aiCopy.${path}`);
    }
  });

  it("removes the replaced hardcoded Jev copy and marks language regions", () => {
    for (const text of [
      "Jev decision support",
      "Available in CoWork today",
      "Enable optional JEV harness",
      "Contextual tool review",
      "Active harness decisions",
      "Stored TypeSafe key configured; enter a replacement",
      "Jev reuses the OpenRouter API key",
      "Test Jev Connection",
      "Connection succeeded",
      "Loading settings...",
      "This setting is unavailable on this browser host",
    ]) {
      expect(source).not.toContain(text);
    }
    expect(source.match(/commonCopy\.loading\b/g) ?? []).toHaveLength(2);
    expect(source).toContain('<div className="more-channels-panel" lang={language}>');
    expect(source).toContain(
      'lang={jevTestResult.success || !jevTestResult.error ? language : "en"}',
    );
    expect(source).toContain('lang={testResult.success || !testResult.error ? language : "en"}');
    expect(source).toContain('className="settings-save-error" role="alert" lang="en"');
  });
});

describe("settings AI image copy", () => {
  it("keeps the English image copy literal and provides Spanish equivalents", () => {
    const en = settingsAiCopy.en.aiModels;
    const es = settingsAiCopy["es-ES"].aiModels;
    expect(en.heading).toBe("AI & Models");
    expect(en.subTabs.image).toBe("Image Model");
    expect(en.image.heading).toBe("Image Provider");
    expect(en.image.automaticRouting.currentRoute).toBe(
      "Current route: ChatGPT Subscription with gpt-image-2.",
    );
    expect(en.image.openrouter.refreshModels).toBe("Refresh Image Models");
    expect(es.heading).toBe("IA y modelos");
    expect(es.subTabs.image).toBe("Modelo de imagen");
    expect(es.image.providers.chatgptSubscription).toBe("Suscripción de ChatGPT");
    expect(es.image.azure.deploymentPlaceholder).toBe("p. ej., gpt-image-2");
    expect(es.image.openrouter.refreshHint).toContain("Meta Muse Image");
    expect(settingsCommonCopy["es-ES"].searchModels).toBe("Buscar modelos...");
    expect(settingsCommonCopy["es-ES"].autoRecommended).toBe("Automático (recomendado)");
  });

  it("removes the replaced hardcoded image and selector copy", () => {
    for (const text of [
      "Image Provider",
      "Automatic Image Routing",
      "OpenAI GPT Image",
      "Azure OpenAI Image",
      "OpenRouter Image",
      "ChatGPT Subscription Image",
      "Timeout before fallback (seconds)",
      "Refresh Image Models",
      "Select an image model...",
      "Search models...",
      "No models found",
      "Use custom model ID",
      "Image provider configuration is unavailable on this browser host.",
    ]) {
      expect(source).not.toContain(text);
    }
  });

  it("marks static image and selector regions with lang", () => {
    expect(source).toContain('<div className="more-channels-header" lang={language}>');
    expect(source).toContain('<div className="llm-provider-header" lang={language}>');
    expect(source).toContain('<div className="llm-provider-tabs" lang={language}>');
    expect(source).toContain("<h3 lang={language}>{aiCopy.aiModels.image.openrouter.heading}</h3>");
    expect(source).toContain("placeholder={commonCopy.searchModels}");
    expect(source).toContain('<div className="searchable-select-no-results" lang={language}>');
    expect(source).toContain('<p role="status" lang={language}>');
  });
});
