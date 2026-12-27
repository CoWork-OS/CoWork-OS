import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { translate } from "../../../i18n/catalog";
import { useLanguage } from "../../../i18n/useLanguage";
import { BrowserTabNotice } from "../BrowserTabNotice";
import type { BrowserTab } from "../browser-tabs-model";
import { FindBar } from "../FindBar";
import { PermissionPrompt } from "../PermissionPrompt";
import { TabStrip } from "../TabStrip";

vi.mock("../../../i18n/useLanguage", () => ({ useLanguage: vi.fn(() => "en") }));

const noop = () => undefined;

function tab(overrides: Partial<BrowserTab> = {}): BrowserTab {
  return {
    id: "t1",
    url: "https://docs.example/page",
    initialUrl: "https://docs.example/page",
    title: "Documentación",
    loading: false,
    canGoBack: false,
    canGoForward: false,
    pinned: false,
    muted: false,
    audible: false,
    zoomLevel: 0,
    lastActiveAt: 1,
    discarded: false,
    generation: 0,
    ...overrides,
  };
}

const visible = (html: string) => html.replace(/<!-- -->/g, "");

afterEach(() => {
  vi.mocked(useLanguage).mockReturnValue("en");
});

describe("browser workbench tabs, find and permission copy in Spanish", () => {
  it("renders browser tabs and tab controls in Spanish while keeping page titles", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(
      <TabStrip
        tabs={[tab(), tab({ id: "t2", url: "", initialUrl: "", title: "" })]}
        activeTabId="t1"
        canReopenClosed={false}
        onActivate={noop}
        onClose={noop}
        onNewTab={noop}
        onMove={noop}
        onMenuCommand={noop}
      />,
    );
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain('aria-label="Pestañas del navegador"');
    expect(markup).toContain('aria-label="Cerrar pestaña"');
    expect(markup).toContain('aria-label="Nueva pestaña"');
    expect(markup).toContain(">Documentación<");
    expect(markup).toContain(">Nueva pestaña<");
    expect(markup).not.toContain('aria-label="Close tab"');
    expect(markup).not.toContain('aria-label="New tab"');
  });

  it("resolves the tab strip back to English when the language changes", () => {
    const renderTabs = () =>
      renderToStaticMarkup(
        <TabStrip
          tabs={[tab()]}
          activeTabId="t1"
          canReopenClosed={false}
          onActivate={noop}
          onClose={noop}
          onNewTab={noop}
          onMove={noop}
          onMenuCommand={noop}
        />,
      );
    expect(renderTabs()).toContain('aria-label="Browser tabs"');
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    expect(renderTabs()).toContain('aria-label="Pestañas del navegador"');
    vi.mocked(useLanguage).mockReturnValue("en");
    expect(renderTabs()).toContain('aria-label="Browser tabs"');
  });

  it("renders find-in-page controls and localized match counts", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(
      <FindBar
        result={{ activeMatchOrdinal: 2, matches: 5 }}
        onFind={noop}
        onClear={noop}
        onClose={noop}
      />,
    );
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain('placeholder="Buscar en la página"');
    expect(markup).toContain('aria-label="Buscar en la página"');
    expect(markup).toContain('title="Coincidir mayúsculas y minúsculas"');
    expect(markup).toContain('title="Coincidencia anterior"');
    expect(markup).toContain('title="Coincidencia siguiente"');
    expect(markup).toContain('title="Cerrar la barra de búsqueda"');
    expect(translate("en", "browserWorkbench.find.count", { position: 2, count: 5 })).toBe(
      "2 of 5",
    );
    expect(translate("es-ES", "browserWorkbench.find.count", { position: 2, count: 5 })).toBe(
      "2 de 5",
    );
  });

  it("renders a permission prompt with fixtures in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = visible(
      renderToStaticMarkup(
        <PermissionPrompt
          request={{
            requestId: "p1",
            tabId: "t1",
            origin: "https://shop.example",
            permissions: ["camera", "microphone"],
            externalUrl: "https://shop.example/settings",
          }}
          onRespond={noop}
        />,
      ),
    );
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain('aria-label="Solicitud de permiso del sitio"');
    expect(markup).toContain("shop.example");
    expect(markup).toContain("quiere usar tu cámara y usar tu micrófono");
    expect(markup).toContain("https://shop.example/settings");
    expect(markup).toContain("No permitir nunca");
    expect(markup).toContain("Permitir esta vez");
    expect(markup).toContain("Permitir siempre");
    expect(markup).toContain('aria-label="Descartar la solicitud de permiso"');
    expect(markup).not.toContain("wants to use your camera");
  });

  it("keeps fixture data and inserts crash and scheme parameters into Spanish notices", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const crashed = visible(
      renderToStaticMarkup(
        <BrowserTabNotice
          tab={tab({ crashed: "oom", title: "" })}
          onRetry={noop}
          onReloadCrashed={noop}
          onGoBack={noop}
          onOpenExternal={noop}
        />,
      ),
    );
    expect(crashed).toContain('lang="es-ES"');
    expect(crashed).toContain("Esta página ha dejado de funcionar");
    expect(crashed).toContain(
      "El proceso de la página se detuvo (oom). Recárgala para abrirla de nuevo.",
    );

    const blocked = visible(
      renderToStaticMarkup(
        <BrowserTabNotice
          tab={tab({
            url: "mailto:hi@example.com",
            title: "",
            blocked: {
              url: "mailto:hi@example.com",
              reason: "scheme",
              detail: "mailto",
            },
          })}
          onRetry={noop}
          onReloadCrashed={noop}
          onGoBack={noop}
          onOpenExternal={noop}
        />,
      ),
    );
    expect(blocked).toContain("Este enlace no se puede abrir aquí");
    expect(blocked).toContain(
      "El navegador integrado solo abre páginas web, no enlaces «mailto:».",
    );
    expect(blocked).toContain("mailto:hi@example.com");
  });
});
