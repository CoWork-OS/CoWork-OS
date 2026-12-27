import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage } from "../../i18n";
import { getCatalog, translate } from "../../i18n/catalog";
import { useLanguage } from "../../i18n/useLanguage";
import {
  mcpRegistryInstallFailedNotice,
  mcpRegistryPrepareFailedNotice,
  mcpToolsRefreshFailedNotice,
  mcpToolsRefreshedNotice,
} from "../mcp-notices";
import { ConnectorProfileView } from "../ConnectorProfileView";
import { ConnectorEnvModal } from "../ConnectorEnvModal";
import { ConnectorSetupModal } from "../ConnectorSetupModal";
import { MCPLaunchPlanReview } from "../MCPLaunchPlanReview";
import { McpServerToolsList } from "../McpServerTools/McpServerToolsList";
import { ConnectorsSettings } from "../ConnectorsSettings";
import { ExtensionsSettings } from "../ExtensionsSettings";
import { StorageSettingsPanel } from "../StorageSettings/StorageSettingsPanel";

vi.mock("../../i18n/useLanguage", () => ({ useLanguage: vi.fn(() => "en") }));

afterEach(async () => {
  vi.mocked(useLanguage).mockReturnValue("en");
  vi.unstubAllGlobals();
  await changeLanguage("en");
});

describe("connectors, MCP and storage in both languages", () => {
  it("interpolates the storage status templates from the central catalog in both languages", () => {
    expect(translate("en", "settings.storage.common.statusConnectedTo", { name: "Box" })).toBe(
      "Connected to Box",
    );
    expect(translate("es-ES", "settings.storage.common.statusConnectedTo", { name: "Box" })).toBe(
      "Conectado a Box",
    );
    expect(
      translate("en", "settings.storage.common.connectedAs", { name: "ana@example.com" }),
    ).toBe("Connected as ana@example.com");
    expect(
      translate("es-ES", "settings.storage.common.connectedAs", { name: "ana@example.com" }),
    ).toBe("Conectado como ana@example.com");
    expect(translate("en", "settings.storage.common.statusTokenNotConfigured")).toBe(
      "Access token not configured",
    );
    expect(translate("es-ES", "settings.storage.common.statusTokenNotConfigured")).toBe(
      "Token de acceso no configurado",
    );
  });

  it("reads the MCP empty state from the central catalog in both languages", () => {
    expect(translate("en", "settings.mcp.emptyTitle")).toBe("No MCP servers configured.");
    expect(translate("es-ES", "settings.mcp.emptyTitle")).toBe(
      "No hay servidores MCP configurados.",
    );
    expect(translate("es-ES", "settings.mcp.emptyHint")).toContain("Añadir servidor");
    expect(translate("en", "settings.mcp.allowedPaths")).toBeTruthy();
    expect(translate("es-ES", "settings.mcp.allowedPaths")).toBeTruthy();
  });

  it("keeps a literal folder name untouched inside the localized storage panel", () => {
    for (const language of ["en", "es-ES"] as const) {
      const folder = "/Users/ana/My Reports (Q4) — literal";
      const aria = translate(language, "settings.storage.panel.moveToTrashAria", { name: folder });
      expect(aria).toContain(folder);
    }
    const literal = "Carpeta literal / Reports";
    expect(
      translate("es-ES", "settings.storage.panel.trashConfirmOne", {
        name: literal,
        size: "1.2 MB",
        onlyCopyNote: "",
      }),
    ).toBe(
      `¿Mover «${literal}» (1.2 MB) a la papelera? Puedes recuperarla de la papelera hasta que la vacíes.`,
    );
  });

  it("renders the connector profile view with Spanish labels and lang", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(
      React.createElement(ConnectorProfileView, {
        connector: {
          key: "github",
          name: "GitHub",
          registryId: "github",
          description: "Code hosting",
          supportsOAuth: true,
          envFields: [],
        },
        config: {
          id: "srv-github",
          name: "GitHub",
          enabled: true,
          author: "acme",
        },
        status: undefined,
        installingId: null,
        connectingServer: null,
        connectionErrors: {},
        onClose: vi.fn(),
        onInstall: vi.fn(),
        onConnect: vi.fn(),
        onDisconnect: vi.fn(),
        onOpenSetup: vi.fn(),
        onOpenEnvModal: vi.fn(),
      }),
    );
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain(">Conectar<");
    expect(markup).toContain("Desconectado");
    expect(markup).toContain("Usa solo conectores de desarrolladores en los que confíes.");
    expect(markup).toContain("Desarrollado por");
    expect(markup).not.toContain("Developed by");
  });

  it("renders the connector env modal heading and save button in Spanish and English", () => {
    for (const [language, heading, save] of [
      ["en", "My Server Configuration", "Save Credentials"],
      ["es-ES", "Configuración de My Server", "Guardar credenciales"],
    ] as const) {
      vi.mocked(useLanguage).mockReturnValue(language);
      const markup = renderToStaticMarkup(
        React.createElement(ConnectorEnvModal, {
          serverId: "s1",
          serverName: "My Server",
          fields: [{ key: "API_KEY", label: "API Key" }],
          onClose: vi.fn(),
          onSaved: vi.fn(),
        }),
      );
      expect(markup).toContain(`lang="${language}"`);
      expect(markup).toContain(heading);
      expect(markup).toContain(save);
    }
  });

  it("renders the connector setup modal in Spanish, keeping protocol values verbatim", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(
      React.createElement(ConnectorSetupModal, {
        provider: "salesforce",
        serverId: "s1",
        serverName: "Salesforce",
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain("Configuración de Salesforce");
    expect(markup).toContain("Método de configuración");
    expect(markup).toContain("URI de redirección: http://127.0.0.1:18765/oauth/callback");
    expect(markup).toContain("Autorizar Salesforce");
    expect(markup).not.toContain("Setup Method");
  });

  it("renders the launch plan review in Spanish with the interpolated server name", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(
      React.createElement(MCPLaunchPlanReview, {
        plan: {
          entryId: "e1",
          name: "Filesystem",
          publisher: "acme",
          transport: "stdio",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
          envKeys: ["API_KEY"],
        },
        expiresAt: 0,
        action: "install",
        onApprove: vi.fn(),
        onCancel: vi.fn(),
      }),
    );
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain("Revisar la instalación del servidor MCP");
    expect(markup).toContain("Instalar Filesystem guardará esta configuración");
    expect(markup).toContain("Aprobar e instalar");
    expect(markup).toContain("(los valores se quedan en el host)");
    expect(markup).not.toContain("Approve and install");
  });

  it("renders the MCP tools list summary with both counts in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(
      React.createElement(McpServerToolsList, {
        tools: [{ name: "search" }, { name: "send_email" }],
        disabled: new Set<string>(),
        busyTool: null,
        onToggle: vi.fn(),
      }),
    );
    expect(markup).toContain("2 de 2 ofrecidas al agente");
    expect(markup).toContain('aria-label="Ofrecer send_email al agente"');
  });

  it("selects connector descriptions and field labels from the catalog by stable id", () => {
    expect(translate("es-ES", "settings.connectors.components.desc.salesforce")).toBe(
      "CRM (cuentas, casos, oportunidades).",
    );
    expect(translate("es-ES", "settings.connectors.components.field.instanceUrl")).toBe(
      "URL de la instancia",
    );
    expect(
      translate("es-ES", "settings.connectors.components.modal.authorizeNamed", { name: "Jira" }),
    ).toContain("Jira");
    expect(translate("en", "settings.connectors.components.desc.salesforce")).toBe(
      "CRM (accounts, cases, opportunities).",
    );
    // Extension copy is resolved per-language from the same catalog.
    expect(translate("es-ES", "settings.extensions.manifestHintBefore")).toContain("debe tener un");
    expect(translate("en", "settings.extensions.manifestHintBefore")).toBe(
      "Each extension should have a",
    );
  });

  it("renders the storage panel heading, the extensions loader and the connectors loader in both languages", () => {
    vi.stubGlobal("window", {});
    for (const [language, storage, extensions, connectors] of [
      ["en", ">Storage<", "Loading extensions...", "Loading connector settings..."],
      ["es-ES", ">Almacenamiento<", "Cargando extensiones...", "Cargando ajustes de conectores..."],
    ] as const) {
      vi.mocked(useLanguage).mockReturnValue(language);
      const storageHtml = renderToStaticMarkup(React.createElement(StorageSettingsPanel));
      expect(storageHtml).toContain(`lang="${language}"`);
      expect(storageHtml).toContain(storage);
      const extensionsHtml = renderToStaticMarkup(React.createElement(ExtensionsSettings));
      expect(extensionsHtml).toContain(`lang="${language}"`);
      expect(extensionsHtml).toContain(extensions);
      const connectorsHtml = renderToStaticMarkup(React.createElement(ConnectorsSettings));
      expect(connectorsHtml).toContain(`lang="${language}"`);
      expect(connectorsHtml).toContain(connectors);
    }
  });

  it("keeps parameterised connector and MCP notices intact in both languages", () => {
    for (const language of ["en", "es-ES"] as const) {
      expect(
        translate(language, "settings.connectors.components.installFailed", {
          name: "GitHub",
          message: "boom",
        }),
      ).toContain("GitHub");
      expect(translate(language, "settings.mcp.failedToAddServer", { message: "boom" })).toContain(
        "boom",
      );
    }
  });

  it("re-reads the connectors loader live from the central catalog", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    vi.stubGlobal("window", {});
    const catalog = getCatalog("es-ES");
    const key = "settings.connectors.components.loading";
    const previous = catalog[key];
    try {
      catalog[key] = "Cargando ajustes personalizados…";
      const markup = renderToStaticMarkup(React.createElement(ConnectorsSettings));
      expect(markup).toContain("Cargando ajustes personalizados…");
      expect(markup).not.toContain(previous);
    } finally {
      catalog[key] = previous;
    }
  });

  it("re-reads the storage panel heading live from the central catalog", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    vi.stubGlobal("window", {});
    const catalog = getCatalog("es-ES");
    const key = "settings.storage.panel.heading";
    const previous = catalog[key];
    try {
      catalog[key] = "Mi almacenamiento";
      const markup = renderToStaticMarkup(React.createElement(StorageSettingsPanel));
      expect(markup).toContain("Mi almacenamiento");
      expect(markup).not.toContain(previous);
    } finally {
      catalog[key] = previous;
    }
  });

  it("localizes an install notice in the language current when the operation finishes", async () => {
    await changeLanguage("en");
    // The launch plan was approved while English was current, but the user switched to
    // Spanish before the install request returned, so the notice must be Spanish now.
    await changeLanguage("es-ES");
    const hostError = new Error(
      "Error invoking remote method 'mcp:install': Error: Host says: quota exceeded",
    );
    const notice = mcpRegistryInstallFailedNotice(hostError, "Filesystem");
    expect(notice).toContain("No se pudo instalar Filesystem");
    expect(notice).toContain("Host says: quota exceeded");
    expect(notice).not.toContain("Failed to install");
  });

  it("keeps the English lead-in when the operation finishes in English", async () => {
    await changeLanguage("en");
    const notice = mcpRegistryPrepareFailedNotice(new Error("boom"), "Terminal");
    expect(notice).toContain("Failed to prepare Terminal");
    expect(notice).toContain("boom");
    expect(notice).not.toContain("No se pudo preparar");
  });

  it("localizes refresh notices and rate-limit/connection errors at emit time", async () => {
    await changeLanguage("es-ES");
    expect(mcpToolsRefreshedNotice("Filesystem", 3)).toBe(
      translate("es-ES", "settings.mcp.askedAgain", { name: "Filesystem", count: 3 }),
    );
    expect(mcpToolsRefreshedNotice("Terminal", 1)).toContain("Terminal");
    expect(mcpToolsRefreshFailedNotice(new Error("That server isn't connected."))).toContain(
      "Ese servidor no está conectado.",
    );
    expect(
      mcpToolsRefreshFailedNotice(new Error("Rate limit exceeded. Try again in 30 seconds.")),
    ).toContain("Límite de peticiones superado. Inténtalo de nuevo en 30 segundos.");
  });
});
