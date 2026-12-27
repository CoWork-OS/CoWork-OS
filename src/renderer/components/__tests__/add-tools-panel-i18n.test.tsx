import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage } from "../../i18n";
import { AddToolsPanel } from "../AddToolsPanel";

// Server rendering reads the server snapshot of the language store; point the hook at the
// live store so the fixtures render in the language selected for each case.
vi.mock("../../i18n/useLanguage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../i18n/useLanguage")>();
  const { getLanguage } = await import("../../i18n");
  return { ...actual, useLanguage: () => getLanguage() };
});

function renderDesktopPanel() {
  vi.stubGlobal("window", { electronAPI: {}, coworkBrowserHost: false });
  return renderToStaticMarkup(React.createElement(AddToolsPanel, { onNavigate: () => {} }));
}

function renderBrowserPanel(...methods: string[]) {
  vi.stubGlobal("window", {
    coworkBrowserHost: true,
    coworkBrowserHostInfo: {
      desktopMethods: Object.fromEntries(methods.map((name) => [name, true])),
    },
  });
  return renderToStaticMarkup(React.createElement(AddToolsPanel, { onNavigate: () => {} }));
}

afterEach(async () => {
  vi.unstubAllGlobals();
  await changeLanguage("en");
});

describe("AddToolsPanel localization", () => {
  it("renders the desktop header, paths, and native integrations from the catalog in English", async () => {
    await changeLanguage("en");
    const markup = renderDesktopPanel();

    expect(markup).toContain('lang="en"');
    expect(markup).toContain("Add tools");
    expect(markup).toContain("Feature Packs &amp; Plugins");
    expect(markup).toContain("Tools to explore");
    expect(markup).toContain("Review System &amp; Security");
    // Native integration copy reuses the existing settings.storage.integration.* entries.
    expect(markup).toContain("Search and create content on your Notion pages.");
    expect(markup).toContain("Configure Microsoft Teams channel settings and message delivery.");
  });

  it("renders the full Add tools surface in Spanish, reusing the stored integration translations", async () => {
    await changeLanguage("es-ES");
    const markup = renderDesktopPanel();

    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain("Añadir herramientas");
    expect(markup).toContain("Paquetes de funciones y plugins");
    expect(markup).toContain("Herramientas para explorar");
    expect(markup).toContain("Buscar herramientas");
    expect(markup).toContain("Revisar Sistema y seguridad");
    expect(markup).toContain(
      "Los permisos y las aprobaciones de herramientas se gestionan de forma independiente de la instalación.",
    );
    expect(markup).toContain("Integración nativa");
    expect(markup).toContain("Busca y crea contenido en tus páginas de Notion.");
    expect(markup).toContain(
      "Configura los ajustes del canal Microsoft Teams y la entrega de mensajes.",
    );
  });

  it("renders browser-host availability notices and permissions footer in Spanish", async () => {
    await changeLanguage("es-ES");
    const markup = renderBrowserPanel(
      "listPluginPacks",
      "searchPackRegistry",
      "getConnectorSettings",
    );

    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain(
      "Consulta aquí los paquetes instalados y explora el catálogo. Instalar o cambiar paquetes requiere la aplicación de escritorio.",
    );
    expect(markup).toContain(
      "La configuración de conectores y los cambios de cuenta están disponibles en la aplicación de escritorio.",
    );
    expect(markup).toContain(
      "Los ajustes de canales y del sistema están disponibles en la aplicación de escritorio.",
    );
    expect(markup).toContain(
      "Los permisos y las aprobaciones de herramientas se gestionan por separado. Los ajustes de Sistema y seguridad están disponibles en la aplicación de escritorio.",
    );
  });
});
