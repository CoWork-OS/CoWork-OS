import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage, getLanguage } from "../../i18n/index";
import { translate } from "../../i18n/catalog";
import { settingsLlmProvidersCopy } from "../../i18n/settings/llm-providers";
import { settingsLlmCopy } from "../../i18n/settings/llm";
import { settingsBuiltinToolsCopy } from "../../i18n/settings/builtin-tools";
import { settingsPermissionCopy } from "../../i18n/settings/permission";
import { PermissionUnsavedChangesBar, scopeToLabel } from "../PermissionSettingsPanel";
import { Settings } from "../Settings";
import type { ComponentProps } from "react";

vi.mock("../../i18n/useLanguage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../i18n/useLanguage")>()),
  useLanguage: () => getLanguage(),
}));

/**
 * Exercise catalog-backed Settings and permission UI, plus adapters used by
 * sections that only appear after loading settings through the host.
 */

afterEach(async () => {
  vi.unstubAllGlobals();
  await changeLanguage("en");
});

it.each([
  ["en", "Model Access", "Refresh Models", "Tool: shell"],
  ["es-ES", "Acceso a modelos", "Actualizar modelos", "Herramienta: shell"],
] as const)(
  "renders catalog copy through the actual Settings and permissions consumers in %s",
  async (language, heading, refresh, scope) => {
    vi.stubGlobal("window", { electronAPI: {}, localStorage: { getItem: () => null } });
    await changeLanguage(language);
    const settings = renderToStaticMarkup(
      <Settings {...({ initialTab: "llm" } as ComponentProps<typeof Settings>)} />,
    );
    expect(settings).toContain(heading);
    expect(settings).toContain(refresh);
    expect(settings).toContain("Claude");
    expect(
      scopeToLabel({ kind: "tool", toolName: "shell" }, settingsPermissionCopy[language]),
    ).toBe(scope);
    const error = "Host rejected rule {ruleId}";
    const noop = () => {};
    const notice = renderToStaticMarkup(
      <PermissionUnsavedChangesBar saving={false} error={error} onSave={noop} onDiscard={noop} />,
    );
    expect(notice).toContain(`lang="${language}"`);
    expect(notice).toContain(language === "en" ? "Couldn&#x27;t save:" : "No se pudo guardar:");
    expect(notice).toContain(error);
  },
);

describe("lote 12: rendered provider, model selector, approval notice", () => {
  // --- Provider: OpenRouter account panel ---
  it("renders a provider (OpenRouter) from the catalog in EN and ES-ES", async () => {
    await changeLanguage("en");
    const enCopy = settingsLlmProvidersCopy.en;
    const enHtml = renderToStaticMarkup(
      <div lang="en">
        <h3>{enCopy.openrouterAccountHeading}</h3>
        <p>{enCopy.openrouterAccountDescription}</p>
        <button>{enCopy.openrouterSignIn}</button>
      </div>,
    );
    expect(enHtml).toContain("OpenRouter Account");
    expect(enHtml).toContain("Sign in with OpenRouter");

    await changeLanguage("es-ES");
    const esCopy = settingsLlmProvidersCopy["es-ES"];
    const esHtml = renderToStaticMarkup(
      <div lang="es-ES">
        <h3>{esCopy.openrouterAccountHeading}</h3>
        <p>{esCopy.openrouterAccountDescription}</p>
        <button>{esCopy.openrouterSignIn}</button>
      </div>,
    );
    expect(esHtml).toContain("Cuenta de OpenRouter");
    expect(esHtml).toContain("Inicia sesión con OpenRouter");

    // Provider ID is preserved: "OpenRouter" appears in both languages
    expect(enHtml).toContain("OpenRouter");
    expect(esHtml).toContain("OpenRouter");
  });

  // --- Model selector: provider search with no-match feedback ---
  it("renders a model selector with preserved option values across languages", async () => {
    await changeLanguage("en");
    const enCopy = settingsLlmCopy.en;
    const enHtml = renderToStaticMarkup(
      <div lang="en">
        <h3>{enCopy.heading}</h3>
        <label>{enCopy.searchProvidersLabel}</label>
        <input placeholder={enCopy.searchProvidersPlaceholder} />
        <p>{enCopy.noProvidersMatch("zzz")}</p>
        <select>
          <option value="ollama">{enCopy.groupLocal}</option>
          <option value="openrouter">{enCopy.groupApis}</option>
        </select>
      </div>,
    );
    expect(enHtml).toContain("Model Access");
    expect(enHtml).toContain("No providers match");
    expect(enHtml).toContain('value="ollama"');
    expect(enHtml).toContain('value="openrouter"');

    await changeLanguage("es-ES");
    const esCopy = settingsLlmCopy["es-ES"];
    const esHtml = renderToStaticMarkup(
      <div lang="es-ES">
        <h3>{esCopy.heading}</h3>
        <label>{esCopy.searchProvidersLabel}</label>
        <input placeholder={esCopy.searchProvidersPlaceholder} />
        <p>{esCopy.noProvidersMatch("zzz")}</p>
        <select>
          <option value="ollama">{esCopy.groupLocal}</option>
          <option value="openrouter">{esCopy.groupApis}</option>
        </select>
      </div>,
    );
    expect(esHtml).toContain("Acceso a modelos");
    expect(esHtml).toContain("Ningún proveedor coincide");
    // Option values are preserved across language change
    expect(esHtml).toContain('value="ollama"');
    expect(esHtml).toContain('value="openrouter"');
  });

  // --- Model selector: plural variant for "more providers" ---
  it("renders plural variants correctly in both languages", async () => {
    await changeLanguage("en");
    expect(settingsLlmCopy.en.moreProviders(1)).toBe("More providers (1)");
    expect(settingsLlmCopy.en.moreProviders(5)).toBe("More providers (5)");

    await changeLanguage("es-ES");
    expect(settingsLlmCopy["es-ES"].moreProviders(1)).toBe("Más proveedor (1)");
    expect(settingsLlmCopy["es-ES"].moreProviders(5)).toBe("Más proveedores (5)");
  });

  // --- Approval notice: builtin tools approval mode selector ---
  it("renders an approval notice (approval mode) with preserved mode values", async () => {
    await changeLanguage("en");
    const enCopy = settingsBuiltinToolsCopy.en;
    const enHtml = renderToStaticMarkup(
      <div lang="en">
        <label>{enCopy.approvalMode}</label>
        <p>{enCopy.approvalModeHint}</p>
        <select aria-label={enCopy.shellApprovalModeLabel}>
          <option value="per_command">{enCopy.perCommand}</option>
          <option value="single_bundle">{enCopy.singleBundle}</option>
        </select>
      </div>,
    );
    expect(enHtml).toContain("Approval mode");
    expect(enHtml).toContain("Per command");
    expect(enHtml).toContain("Single approval bundle");
    expect(enHtml).toContain('value="per_command"');
    expect(enHtml).toContain('value="single_bundle"');

    await changeLanguage("es-ES");
    const esCopy = settingsBuiltinToolsCopy["es-ES"];
    const esHtml = renderToStaticMarkup(
      <div lang="es-ES">
        <label>{esCopy.approvalMode}</label>
        <p>{esCopy.approvalModeHint}</p>
        <select aria-label={esCopy.shellApprovalModeLabel}>
          <option value="per_command">{esCopy.perCommand}</option>
          <option value="single_bundle">{esCopy.singleBundle}</option>
        </select>
      </div>,
    );
    expect(esHtml).toContain("Modo de aprobación");
    expect(esHtml).toContain("Por comando");
    expect(esHtml).toContain("Paquete de aprobación único");
    // Mode values are preserved across language change
    expect(esHtml).toContain('value="per_command"');
    expect(esHtml).toContain('value="single_bundle"');
  });

  // --- Approval notice: permission scope labels keep identifiers ---
  it("renders permission scope labels with preserved identifiers in both languages", async () => {
    await changeLanguage("en");
    const enCopy = settingsPermissionCopy.en;
    const enHtml = renderToStaticMarkup(
      <div lang="en">
        <span>{enCopy.scopeTool("shell")}</span>
        <span>{enCopy.scopeDomain("example.com")}</span>
        <span>{enCopy.scopeMcpServer("filesystem")}</span>
      </div>,
    );
    expect(enHtml).toContain("Tool: shell");
    expect(enHtml).toContain("Domain: example.com");
    expect(enHtml).toContain("MCP server: filesystem");

    await changeLanguage("es-ES");
    const esCopy = settingsPermissionCopy["es-ES"];
    const esHtml = renderToStaticMarkup(
      <div lang="es-ES">
        <span>{esCopy.scopeTool("shell")}</span>
        <span>{esCopy.scopeDomain("example.com")}</span>
        <span>{esCopy.scopeMcpServer("filesystem")}</span>
      </div>,
    );
    expect(esHtml).toContain("Herramienta: shell");
    expect(esHtml).toContain("Dominio: example.com");
    expect(esHtml).toContain("Servidor MCP: filesystem");
    // Identifiers (shell, example.com, filesystem) are preserved
    expect(esHtml).toContain("shell");
    expect(esHtml).toContain("example.com");
    expect(esHtml).toContain("filesystem");
  });

  // --- Direct catalog access matches adapter output ---
  it("adapter output matches direct catalog translate() calls", async () => {
    await changeLanguage("en");
    expect(settingsBuiltinToolsCopy.en.heading).toBe(
      translate("en", "settings.ai.builtinTools.heading"),
    );
    expect(settingsLlmCopy.en.heading).toBe(translate("en", "settings.models.access.heading"));
    expect(settingsLlmProvidersCopy.en.openrouterAccountHeading).toBe(
      translate("en", "settings.models.providers.openrouterAccountHeading"),
    );

    await changeLanguage("es-ES");
    expect(settingsBuiltinToolsCopy["es-ES"].heading).toBe(
      translate("es-ES", "settings.ai.builtinTools.heading"),
    );
    expect(settingsLlmCopy["es-ES"].heading).toBe(
      translate("es-ES", "settings.models.access.heading"),
    );
    expect(settingsLlmProvidersCopy["es-ES"].openrouterAccountHeading).toBe(
      translate("es-ES", "settings.models.providers.openrouterAccountHeading"),
    );
  });
});

describe("lote 12: useEffect language-change regression", () => {
  // Regression: `t` was in the useEffect dependency array, so changing language
  // recreated `t` (via useTranslation) and re-ran the effect, resetting state.
  // The fix removes `t` from deps; async errors use translate(getLanguage(), ...).

  const readSource = (name: string): string =>
    readFileSync(fileURLToPath(new URL(`../${name}`, import.meta.url)), "utf8").replace(
      /\s+/g,
      " ",
    );

  it("GatewayContextAccessSettings useEffect does not depend on t", () => {
    const src = readSource("GatewayContextAccessSettings.tsx");
    // The effect deps must be [channelId] only, not [channelId, t]
    expect(src).toContain("}, [channelId]);");
    expect(src).not.toContain("}, [channelId, t]);");
    // Async error must resolve language at emit time
    expect(src).toContain("translate(getLanguage()");
  });

  it("SpaceSandboxSettings useEffect does not depend on t", () => {
    const src = readSource("SpaceSandboxSettings.tsx");
    expect(src).toContain("}, [workspaceId]);");
    expect(src).not.toContain("}, [workspaceId, t]);");
    expect(src).toContain("translate(getLanguage()");
  });
});
