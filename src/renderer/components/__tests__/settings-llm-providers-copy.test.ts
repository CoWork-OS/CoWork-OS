import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LANGUAGES } from "../../i18n";
import { settingsLlmProvidersCopy } from "../../i18n/settings/llm-providers";

const source = readFileSync(fileURLToPath(new URL("../Settings.tsx", import.meta.url)), "utf8");
const start = source.indexOf('{settings.providerType === "anthropic" && (');
const end = source.indexOf('{settings.providerType === "openai" && (', start);
const batchSource = source.slice(start, end);

describe("settings LLM providers copy", () => {
  it("provides the same keys and literal source copy in both languages", () => {
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    expect(Object.keys(settingsLlmProvidersCopy).sort()).toEqual([...SUPPORTED_LANGUAGES].sort());
    expect(Object.keys(settingsLlmProvidersCopy["es-ES"]).sort()).toEqual(
      Object.keys(settingsLlmProvidersCopy.en).sort(),
    );
    expect(settingsLlmProvidersCopy.en.anthropicDescription).toBe(
      "Choose between direct Claude API access and a Claude subscription token.",
    );
    expect(settingsLlmProvidersCopy.en.openrouterSignIn).toBe("Sign in with OpenRouter");
    expect(settingsLlmProvidersCopy["es-ES"].anthropicApiTab).toBe("API de Claude");
    expect(settingsLlmProvidersCopy["es-ES"].openrouterSignIn).toBe("Inicia sesión con OpenRouter");
    expect(settingsLlmProvidersCopy["es-ES"].paretoScoreError).toContain("entre 0 y 1");
  });

  it("wires every catalog entry into the settings screen", () => {
    for (const key of Object.keys(settingsLlmProvidersCopy.en)) {
      expect(source).toContain(`llmProvidersCopy.${key}`);
    }
  });

  it("removes replaced Anthropic, Gemini and OpenRouter copy", () => {
    for (const text of [
      "Choose between direct Claude API access",
      "Claude Subscription",
      "Claude API Key",
      "Paste your Claude subscription token",
      "To get one, install Claude Code",
      "Provider notice: third-party harness usage",
      "Refresh the Claude model list",
      "Gemini API Key",
      "Select a Gemini model",
      "OpenRouter Account",
      "Sign in through OpenRouter",
      "Waiting for OpenRouter",
      "Sign in again with OpenRouter",
      "Signed in. The key below was created",
      "OpenRouter API Key",
      "Optional override for the OpenRouter API endpoint",
      "Select a model from OpenRouter's catalog",
      "OpenRouter provides access to many models",
      "Optional minimum coding score",
      "Use 0.66 or higher for the high tier",
    ]) {
      expect(batchSource).not.toContain(text);
    }
    expect(source).not.toContain("OPENROUTER_PARETO_SCORE_ERROR");
  });

  it("preserves brands, commands, URLs and credential placeholders", () => {
    for (const text of [
      "{providerHeadingsCopy.claude}",
      "{providerHeadingsCopy.paretoRouter}",
      "console.anthropic.com",
      "Google AI Studio",
      "openrouter.ai/keys",
      "sk-ant-...",
      "sk-ant-oat...",
      "AIza...",
      "sk-or-...",
      "<code>claude</code>",
      "<code>claude setup-token</code>",
      "https://openrouter.ai/api/v1",
    ]) {
      expect(batchSource).toContain(text);
    }
    expect(source).toContain(
      "description: `${Math.round(model.context_length / 1000)}k ${llmProvidersCopy.contextLabel}`",
    );
    expect(source).toContain("error: llmProvidersCopy.paretoScoreError");
  });

  it("marks the static provider sections with lang", () => {
    expect(batchSource.split('<div className="settings-section" lang={language}>')).toHaveLength(
      12,
    );
    expect(batchSource).not.toContain('<div className="settings-section">');
  });
});
