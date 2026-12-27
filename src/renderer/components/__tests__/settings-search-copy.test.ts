import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { getCatalog, translate } from "../../i18n/catalog";

const source = readFileSync(
  fileURLToPath(new URL("../SearchSettings.tsx", import.meta.url)),
  "utf8",
);
const settingsSource = readFileSync(
  fileURLToPath(new URL("../Settings.tsx", import.meta.url)),
  "utf8",
);
const normalizedSource = source.replace(/\s+/g, " ");
const searchKeys = Object.keys(getCatalog("en"))
  .filter((key) => key.startsWith("settings.search."))
  .sort();

describe("settings search copy", () => {
  it("keeps the search catalog keys in both languages with literal source copy", () => {
    expect(searchKeys.length).toBeGreaterThan(0);
    expect(
      Object.keys(getCatalog("es-ES"))
        .filter((key) => key.startsWith("settings.search."))
        .sort(),
    ).toEqual(searchKeys);
    expect(translate("en", "settings.search.heading")).toBe("Configure Search Providers");
    expect(translate("en", "settings.search.providerTavilyDescription")).toBe(
      "AI-focused search API with structured results",
    );
    expect(translate("en", "settings.search.searchTypeNews")).toBe("news");
    expect(translate("es-ES", "settings.search.heading")).toBe(
      "Configurar proveedores de búsqueda",
    );
    expect(translate("es-ES", "settings.search.providerTavilyDescription")).toBe(
      "API de búsqueda centrada en IA con resultados estructurados",
    );
    expect(translate("es-ES", "settings.search.searchTypeNews")).toBe("noticias");
    expect(translate("es-ES", "settings.search.searchTypeImages")).toBe("imágenes");
  });

  it("wires every catalog entry into SearchSettings or its host notice", () => {
    for (const key of searchKeys) {
      if (key === "settings.search.unavailableHost") {
        expect(settingsSource).toContain(`t("${key}")`);
      } else {
        expect(source).toContain(`t("${key}")`);
      }
    }
  });

  it("localizes IPC metadata without changing protocol values or dynamic errors", () => {
    expect(normalizedSource).toContain(
      "providerDescriptions[activeProviderConfig.type] ?? activeProviderConfig.description",
    );
    expect(source).toContain(
      'lang={providerDescriptions[activeProviderConfig.type] ? language : "en"}',
    );
    expect(source.split("formatSearchTypes(").length - 1).toBe(3);
    expect(source).toContain('lang={testResult.success ? language : "en"}');
    expect(source).toContain("testResult.error");
    expect(source).toContain("<code>search.formats</code>");
    expect(source).toContain('"tvly-..."');
    expect(source).toContain('"exa_..."');
    expect(source).toContain('"BSA..."');
    expect(source).toContain('"keen_..."');
    expect(source).toContain("Failed to load search config:");
    expect(source).toContain("Failed to save search settings:");
  });

  it("removes hardcoded interface copy and marks translated regions", () => {
    for (const text of [
      "Loading search settings...",
      "Configure Search Providers",
      "Configure API-backed or self-hosted web search",
      "Tavily API Key",
      "Exa API Key",
      "Brave Search API Key",
      "SerpAPI Key",
      "Get your API key from",
      "SearXNG Instance URL",
      "JSON output must be enabled",
      "Allow a private or local instance",
      "Use Keenable for web search",
      "Works without a key",
      "Built-in (Free)",
      "DuckDuckGo search works out of the box",
      "Select a provider to configure.",
      "Primary Provider",
      "Fallback Provider",
      "Strict: do not send the query",
    ]) {
      expect(source).not.toContain(text);
    }
    expect(source).toContain('<div className="search-settings" lang={language}>');
    expect(source).toContain('<div className="settings-loading" lang={language}>');
    expect(settingsSource).toMatch(
      /<p role="status" lang=\{language\}>\s*\{t\("settings\.search\.unavailableHost"\)\}\s*<\/p>/,
    );
  });
});
