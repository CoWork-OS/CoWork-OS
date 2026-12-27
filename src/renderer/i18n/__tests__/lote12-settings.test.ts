import { describe, expect, it } from "vitest";
import { translate } from "../catalog";
import { settingsHooksCopy } from "../settings/hooks";

it("preserves the hooks adapter's optional fields and inserts external values literally", () => {
  const path = "/hooks/{account}";
  const account = "test@example.com";
  expect(settingsHooksCopy.en.selectedRuleSuffix()).toMatch(/^\. This page/);
  expect(settingsHooksCopy["es-ES"].selectedRuleSuffix(path)).toMatch(
    /^ · \/hooks\/\{account\}\. Esta página/,
  );
  expect(settingsHooksCopy.en.gmailWatcherRunning(account)).toBe(
    "Gmail watcher running for test@example.com",
  );
  expect(settingsHooksCopy["es-ES"].gmailWatcherRunning()).toBe("Monitor de Gmail en ejecución");
});

/**
 * Lote 12 regression: proves that a provider, a model selector, and an approval
 * notice resolve in both languages from the flat catalog, and that options keep
 * their identifiers (provider IDs, model IDs) untouched.
 */
describe("lote 12: AI, tools and security settings catalog", () => {
  // --- Provider: OpenRouter heading and sign-in copy in both languages ---
  it("resolves a provider (OpenRouter) in both languages", () => {
    expect(translate("en", "settings.models.providers.openrouterAccountHeading")).toBe(
      "OpenRouter Account",
    );
    expect(translate("es-ES", "settings.models.providers.openrouterAccountHeading")).toBe(
      "Cuenta de OpenRouter",
    );
    expect(translate("en", "settings.models.providers.openrouterSignIn")).toBe(
      "Sign in with OpenRouter",
    );
    expect(translate("es-ES", "settings.models.providers.openrouterSignIn")).toBe(
      "Inicia sesión con OpenRouter",
    );
  });

  // --- Provider headings keep provider identifiers untouched ---
  it("keeps provider identifiers unchanged across languages", () => {
    // These are brand/product names that must NOT be translated
    expect(translate("en", "settings.models.providerHeadings.claude")).toBe("Claude");
    expect(translate("es-ES", "settings.models.providerHeadings.claude")).toBe("Claude");
    expect(translate("en", "settings.models.providerHeadings.azure")).toBe("Azure");
    expect(translate("es-ES", "settings.models.providerHeadings.azure")).toBe("Azure");
    expect(translate("en", "settings.models.providerHeadings.kling")).toBe("Kling");
    expect(translate("es-ES", "settings.models.providerHeadings.kling")).toBe("Kling");
  });

  // --- Model selector: model access heading and provider groups ---
  it("resolves a model selector (model access) in both languages", () => {
    expect(translate("en", "settings.models.access.heading")).toBe("Model Access");
    expect(translate("es-ES", "settings.models.access.heading")).toBe("Acceso a modelos");
    expect(translate("en", "settings.models.access.selectModel")).toBe("Select a model...");
    expect(translate("es-ES", "settings.models.access.selectModel")).toBe(
      "Selecciona un modelo...",
    );
    expect(translate("en", "settings.models.access.refreshModels")).toBe("Refresh Models");
    expect(translate("es-ES", "settings.models.access.refreshModels")).toBe("Actualizar modelos");
  });

  // --- Model selector: parameterized "no providers match" keeps the query ---
  it("interpolates the model selector search query in both languages", () => {
    expect(
      translate("en", "settings.models.access.noProvidersMatch", {
        query: "zzz",
      }),
    ).toBe("No providers match “zzz”.");
    expect(
      translate("es-ES", "settings.models.access.noProvidersMatch", {
        query: "zzz",
      }),
    ).toBe("Ningún proveedor coincide con «zzz».");
  });

  // --- Model selector: MoA preset model placeholder keeps model-id format ---
  it("keeps model ID placeholders as identifiers", () => {
    expect(translate("en", "settings.models.moa.modelIdPlaceholder")).toBe("model-id");
    expect(translate("en", "settings.models.moa.selectModelPlaceholder")).toBe("Select a model...");
    expect(translate("es-ES", "settings.models.moa.selectModelPlaceholder")).toBe(
      "Selecciona un modelo...",
    );
  });

  // --- Approval notice: builtin tools approval mode in both languages ---
  it("resolves an approval notice (builtin tools approval mode) in both languages", () => {
    expect(translate("en", "settings.ai.builtinTools.approvalMode")).toBe("Approval mode");
    expect(translate("es-ES", "settings.ai.builtinTools.approvalMode")).toBe("Modo de aprobación");
    expect(translate("en", "settings.ai.builtinTools.singleBundle")).toBe(
      "Single approval bundle (Recommended)",
    );
    expect(translate("es-ES", "settings.ai.builtinTools.singleBundle")).toBe(
      "Paquete de aprobación único (Recomendado)",
    );
    expect(translate("en", "settings.ai.builtinTools.perCommand")).toBe("Per command");
    expect(translate("es-ES", "settings.ai.builtinTools.perCommand")).toBe("Por comando");
  });

  // --- Approval notice: parameterized enable/disable tool keeps the tool name ---
  it("interpolates tool names in approval-related labels in both languages", () => {
    expect(
      translate("en", "settings.ai.builtinTools.enableTool", {
        name: "Shell Commands",
      }),
    ).toBe("Enable Shell Commands");
    expect(
      translate("es-ES", "settings.ai.builtinTools.enableTool", {
        name: "Comandos de terminal",
      }),
    ).toBe("Activar Comandos de terminal");
  });

  // --- Approval notice: permission scope labels keep identifiers ---
  it("resolves permission scope labels with identifiers in both languages", () => {
    expect(
      translate("en", "settings.security.permission.scopeTool", {
        toolName: "shell",
      }),
    ).toBe("Tool: shell");
    expect(
      translate("es-ES", "settings.security.permission.scopeTool", {
        toolName: "shell",
      }),
    ).toBe("Herramienta: shell");
    expect(
      translate("en", "settings.security.permission.scopeDomain", {
        domain: "example.com",
      }),
    ).toBe("Domain: example.com");
    expect(
      translate("es-ES", "settings.security.permission.scopeDomain", {
        domain: "example.com",
      }),
    ).toBe("Dominio: example.com");
  });

  // --- Security: guardrail approval-related copy ---
  it("resolves guardrail auto-approve copy in both languages", () => {
    expect(translate("en", "settings.security.guardrail.autoApproveTrustedHeading")).toBe(
      "Auto-Approve Trusted Commands",
    );
    expect(translate("es-ES", "settings.security.guardrail.autoApproveTrustedHeading")).toBe(
      "Aprobación automática de comandos de confianza",
    );
  });

  // --- Security: agent security scan completion with count (plural variants) ---
  it("interpolates scan finding count with correct plural in both languages", () => {
    expect(
      translate("en", "settings.security.agentSecurity.scanCompleted.one", {
        count: 1,
      }),
    ).toBe("Scan completed with 1 finding.");
    expect(
      translate("en", "settings.security.agentSecurity.scanCompleted.many", {
        count: 3,
      }),
    ).toBe("Scan completed with 3 findings.");
    expect(
      translate("es-ES", "settings.security.agentSecurity.scanCompleted.one", {
        count: 1,
      }),
    ).toBe("Análisis completado con 1 hallazgo.");
    expect(
      translate("es-ES", "settings.security.agentSecurity.scanCompleted.many", {
        count: 3,
      }),
    ).toBe("Análisis completado con 3 hallazgos.");
  });
});
