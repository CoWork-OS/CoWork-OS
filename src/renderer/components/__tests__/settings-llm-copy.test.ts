import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LANGUAGES } from "../../i18n";
import { settingsLlmCopy } from "../../i18n/settings/llm";

const source = readFileSync(fileURLToPath(new URL("../Settings.tsx", import.meta.url)), "utf8");
const normalized = source.replace(/\s+/g, " ");

describe("settings LLM copy", () => {
  it("provides the same 43 keys and literal source copy in both languages", () => {
    expect(Object.keys(settingsLlmCopy).sort()).toEqual([...SUPPORTED_LANGUAGES].sort());
    expect(Object.keys(settingsLlmCopy.en)).toHaveLength(43);
    expect(Object.keys(settingsLlmCopy["es-ES"]).sort()).toEqual(
      Object.keys(settingsLlmCopy.en).sort(),
    );
    expect(settingsLlmCopy.en.heading).toBe("Model Access");
    expect(settingsLlmCopy.en.description).toContain("provider eligibility");
    expect(settingsLlmCopy.en.ollamaServerUrlHeading).toBe("Ollama Server URL");
    expect(settingsLlmCopy["es-ES"].heading).toBe("Acceso a modelos");
    expect(settingsLlmCopy["es-ES"].groupAccounts).toBe("Suscripciones e inicios de sesión");
    expect(settingsLlmCopy["es-ES"].billingLocal).toContain("inferencia local");
  });

  it("wires every catalog entry into the settings screen", () => {
    for (const key of Object.keys(settingsLlmCopy.en)) {
      expect(source).toContain(`llmCopy.${key}`);
    }
  });

  it("localizes dynamic provider messages and Spanish plurals", () => {
    expect(settingsLlmCopy.en.noProvidersMatch("OpenAI")).toBe("No providers match “OpenAI”.");
    expect(settingsLlmCopy["es-ES"].noProvidersMatch("OpenAI")).toBe(
      "Ningún proveedor coincide con «OpenAI».",
    );
    expect(settingsLlmCopy.en.moreProviders(2)).toBe("More providers (2)");
    expect(settingsLlmCopy["es-ES"].moreProviders(1)).toBe("Más proveedor (1)");
    expect(settingsLlmCopy["es-ES"].moreProviders(2)).toBe("Más proveedores (2)");
    expect(source).toContain("llmCopy.noProvidersMatch(providerSearch.trim())");
    expect(source).toContain("llmCopy.moreProviders(hiddenCount)");
  });

  it("keeps bilingual model-access metadata and English search aliases", () => {
    expect(source).toContain("modelAccessGroupLabels[access.group]");
    expect(source).toContain("MODEL_ACCESS_GROUP_LABELS[access.group]");
    expect(source).toContain("modelAccessLabels[access.kind]");
    expect(source).toContain("modelAccessBillingNotices[access.kind]");
    expect(normalized).toContain(
      "title={`${provider.name}: ${modelAccessLabels[access.kind]}. ${modelAccessBillingNotices[access.kind]}`}",
    );
  });

  it("removes replaced copy while preserving brands and protocol values", () => {
    for (const text of [
      "Model Access",
      "Search providers",
      "No providers match",
      "More providers (",
      "Show fewer providers",
      "API key fields also accept",
    ]) {
      expect(source).not.toContain(text);
    }

    const ollamaStart = source.indexOf('{settings.providerType === "ollama" && (');
    const ollamaEnd = source.indexOf(
      '<div className="settings-section profile-routing-section">',
      ollamaStart,
    );
    expect(ollamaStart).toBeGreaterThanOrEqual(0);
    expect(ollamaEnd).toBeGreaterThan(ollamaStart);
    const ollamaSource = source.slice(ollamaStart, ollamaEnd);
    for (const text of [
      "Ollama Server URL",
      "URL of your Ollama server",
      "Don't have models? Run",
      "API Key (Optional)",
      "Only needed if connecting",
      "Select a model...",
      "Refresh Models",
    ]) {
      expect(ollamaSource).not.toContain(text);
    }
    expect(source).not.toContain("Refresh model prices and context limits daily");
    expect(source).not.toContain("Off by default. CoWork ships");
    expect(source).toContain("<code>op://Private/OpenAI/credential</code>");
    expect(source).toContain("<code>ollama pull llama3.2</code>");
    expect(source).toContain('placeholder="http://localhost:11434"');
    expect(source).toContain('placeholder="llama3.2"');
    expect(settingsLlmCopy["es-ES"].ollamaServerDescription).toContain("http://localhost:11434");
    expect(settingsLlmCopy["es-ES"].metadataAutoRefreshHint).toContain("models.dev");
  });

  it("marks static regions without labeling the free-form provider query", () => {
    expect(source).toMatch(
      /<div className="llm-provider-header" lang=\{language\}>\s*<h2>\{llmCopy\.heading\}<\/h2>/,
    );
    expect(source).toContain('<div className="llm-provider-search" lang={language}>');
    expect(source).toMatch(
      /<p className="settings-description" role="status">\s*\{llmCopy\.noProvidersMatch\(providerSearch\.trim\(\)\)\}\s*<\/p>/,
    );
    expect(source).not.toMatch(
      /<p className="settings-description" role="status" lang=\{language\}>\s*\{llmCopy\.noProvidersMatch/,
    );
    expect(source).toMatch(/aria-expanded=\{showAllProviders\}\s+lang=\{language\}/);
    expect(source).toContain('<p className="settings-description" lang={language}>');
    expect(source).toContain('<p className="settings-hint" lang={language}>');
    expect(source).toMatch(
      /<div className="settings-section" lang=\{language\}>\s*<h3>\{llmCopy\.ollamaServerUrlHeading\}<\/h3>/,
    );
    expect(source).toMatch(
      /<div className="settings-section" lang=\{language\}>\s*<h3>\{commonCopy\.model\}<\/h3>\s*<p className="settings-description">\{llmCopy\.ollamaModelDescription\}<\/p>/,
    );
    expect(source).toMatch(
      /<div className="settings-section" lang=\{language\}>\s*<h3>\{llmCopy\.optionalApiKeyHeading\}<\/h3>/,
    );
    expect(source).toContain('style={{ marginTop: "16px" }} lang={language}');
  });
});
