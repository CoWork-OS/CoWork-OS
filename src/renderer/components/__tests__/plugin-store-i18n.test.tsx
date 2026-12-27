import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage } from "../../i18n";
import { PluginStore } from "../PluginStore";

vi.mock("../../i18n/useLanguage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../i18n/useLanguage")>();
  const { getLanguage } = await import("../../i18n");
  return { ...actual, useLanguage: () => getLanguage() };
});

function renderStore() {
  vi.stubGlobal("window", {
    coworkBrowserHost: true,
    coworkBrowserHostInfo: { desktopMethods: { searchPackRegistry: true } },
  });
  return renderToStaticMarkup(createElement(PluginStore, { onClose: () => {} }));
}

afterEach(async () => {
  vi.unstubAllGlobals();
  await changeLanguage("en");
});

describe("PluginStore localization", () => {
  it("renders the modal chrome and browser-host guidance in English", async () => {
    await changeLanguage("en");
    const markup = renderStore();

    expect(markup).toContain('lang="en"');
    expect(markup).toContain('aria-label="Plugin Store"');
    expect(markup).toContain("+ Create Pack");
    expect(markup).toContain('disabled="" title="Create packs in the desktop app"');
    expect(markup).toContain("Install from URL");
    expect(markup).toContain('disabled="" title="Import packs in the desktop app"');
    expect(markup).toContain(
      "Browse the pack catalog here. Installing, importing, or creating packs is available in the desktop app.",
    );
    expect(markup).toContain('placeholder="Search plugin packs..."');
    expect(markup).toContain("No packs available in the registry");
  });

  it("renders the modal chrome and browser-host guidance in Spanish", async () => {
    await changeLanguage("es-ES");
    const markup = renderStore();

    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain('aria-label="Tienda de plugins"');
    expect(markup).toContain("+ Crear paquete");
    expect(markup).toContain('disabled="" title="Crea paquetes en la aplicación de escritorio"');
    expect(markup).toContain("Instalar desde URL");
    expect(markup).toContain('disabled="" title="Importa paquetes en la aplicación de escritorio"');
    expect(markup).toContain(
      "Explora aquí el catálogo de paquetes. Instalar, importar o crear paquetes está disponible en la aplicación de escritorio.",
    );
    expect(markup).toContain('placeholder="Buscar paquetes de plugins..."');
    expect(markup).toContain("No hay paquetes disponibles en el registro");
    expect(markup).toContain('aria-label="Cerrar"');
  });
});

// Keep the guard expressions pinned: these browser-host mutations stay unreachable without
// their desktop methods even after the copy moved into the catalog.
describe("PluginStore mutation guards", () => {
  it("keeps every install, import, and create guard in the component source", () => {
    const componentPath = fileURLToPath(new URL("../PluginStore.tsx", import.meta.url));
    const source = readFileSync(componentPath, "utf8");

    expect(source).toContain("if (!canImportFromUrl)");
    expect(source).toContain("if (!canScaffoldPack)");
    expect(source).toContain("!installMethod || !hasHostMethod(installMethod)");
    expect(source).toContain("disabled={!canScaffoldPack}");
    expect(source).toContain("disabled={!canImportFromUrl}");
    expect(source).toContain("disabled={!canInstallEntry || installing === entry.id}");
  });
});
