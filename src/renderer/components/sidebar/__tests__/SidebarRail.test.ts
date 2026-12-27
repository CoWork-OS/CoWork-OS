import { SIDEBAR_DESTINATIONS } from "../sidebar-destinations";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { sidebarDestinationLabel, sidebarRailCopy } from "../../../i18n/sidebar-rail";
import { useLanguage } from "../../../i18n/useLanguage";
import { SidebarRail } from "../SidebarRail";
import { SidebarStripItems } from "../SidebarStripItems";
import type { SidebarRailProps } from "../SidebarRail";

// The rail reads the language from useLanguage; static markup renders with the
// mock's default ("en") unless a test sets another language.
vi.mock("../../../i18n/useLanguage", () => ({ useLanguage: vi.fn(() => "en") }));

function renderRail(props: Partial<SidebarRailProps> = {}) {
  return renderToStaticMarkup(
    React.createElement(SidebarRail, {
      activeId: "home",
      onNavigate: () => {},
      onOpenSettings: () => {},
      initialPinnedIds: ["devices"],
      ...props,
    }),
  );
}

describe("SidebarRail", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(useLanguage).mockReturnValue("en");
  });

  it("renders fixed destinations, then More, then pinned items, with Settings last", () => {
    const markup = renderRail();
    const order = ["Home", "Inbox", "Bots", "Automations", "More", "Devices", "Settings"].map(
      (label) => markup.indexOf(`aria-label="${label}"`),
    );

    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(markup).toContain('class="sidebar-rail-divider"');
    expect(markup).not.toContain('aria-label="Mission Control"');
    expect(markup).not.toContain('aria-label="Library"');
  });

  it("starts sessions and lists current ones as icons while the panel is hidden", () => {
    expect(renderRail()).not.toContain('aria-label="New session"');
    const strip = {
      tasks: [
        {
          id: "t1",
          title: "Compare venues",
          prompt: "",
          status: "paused" as const,
          workspaceId: "w1",
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      selectedTaskId: "t1",
      unseenCompletedTaskIds: [],
      onSelectTask: () => {},
      onNewSession: () => {},
      onShowHome: () => {},
      onNewProjectSession: () => {},
    };
    const markup = renderRail({ strip });
    expect(markup.indexOf('aria-label="New session"')).toBeLessThan(
      markup.indexOf('aria-label="Home"'),
    );
    // The strip marks the open session as current, so Home isn't a second one.
    expect(markup).not.toContain('aria-current="page"');
    const items = renderToStaticMarkup(React.createElement(SidebarStripItems, strip));
    expect(items).toMatch(/aria-label="Compare venues, Paused" aria-current="page"/);
    expect(items).toContain("sidebar-strip-dot-needs-you");
    expect(items).toContain('data-icon="chat"');
  });

  it("marks the active destination as the current page", () => {
    const markup = renderRail({ activeId: "automations" });
    expect(markup).toMatch(
      /class="sidebar-rail-btn active"[^>]*aria-current="page"[^>]*aria-label="Automations"/,
    );
  });

  it("highlights More while an unpinned More destination is open", () => {
    const markup = renderRail({ activeId: "missionControl", initialPinnedIds: [] });
    expect(markup).toMatch(/class="sidebar-rail-btn active"[^>]*aria-expanded="false"/);
    expect(markup).not.toContain("sidebar-rail-divider");
  });

  it("shows an installable update as its own item above Settings", () => {
    const markup = renderRail({ updateAvailable: true, onViewUpdate: () => {} });
    expect(markup).toMatch(
      /class="sidebar-rail-btn sidebar-rail-update"[^>]*aria-label="Update available"[\s\S]*aria-label="Settings"/,
    );
    expect(markup).not.toContain("sidebar-rail-dot");
  });

  it("only flags Settings when the update can't be installed here", () => {
    const markup = renderRail({
      updateAvailable: true,
      updateSupported: false,
      onViewUpdate: () => {},
    });
    expect(markup).not.toContain("sidebar-rail-update");
    expect(markup).toContain('aria-label="Settings, update available"');
    expect(markup).toContain("sidebar-rail-dot");
  });

  it("adds Library in the Calm theme", () => {
    vi.stubGlobal("document", {
      documentElement: { classList: { contains: (name: string) => name === "visual-calm" } },
    });
    const markup = renderRail();
    expect(markup).toContain('aria-label="Library"');
  });

  it("shows icons only, naming each destination in its tooltip", () => {
    const markup = renderRail({ initialPinnedIds: ["missionControl"] });
    expect(markup).not.toContain("sidebar-rail-label");
    expect(markup).toMatch(
      /aria-label="Mission Control"[^>]*data-tooltip="Mission Control \(Ctrl\+5\)"/,
    );
    expect(markup).toMatch(/aria-label="More"[^>]*data-tooltip="More"/);
  });

  it("numbers the rail for Ctrl+1–9, pinned items included", () => {
    const markup = renderRail();
    expect(markup).toMatch(/aria-keyshortcuts="Control\+1" data-tooltip="Home \(Ctrl\+1\)"/);
    expect(markup).toMatch(/aria-keyshortcuts="Control\+5" data-tooltip="Devices \(Ctrl\+5\)"/);
    // More and Settings aren't destinations to number.
    expect(markup).not.toMatch(/aria-label="More"[^>]*aria-keyshortcuts/);
    expect(markup).not.toMatch(/aria-label="Settings"[^>]*aria-keyshortcuts/);
  });

  it("uses ⌘ on macOS", () => {
    vi.stubGlobal("window", { electronAPI: { getPlatform: () => "darwin" } });
    const markup = renderRail();
    expect(markup).toMatch(/aria-keyshortcuts="Meta\+2" data-tooltip="Inbox \(⌘2\)"/);
  });

  it("follows a saved order, and the shortcuts follow it", () => {
    const markup = renderRail({ initialRailOrder: ["automations", "home"] });
    const order = ["Automations", "Home", "Inbox", "Bots"].map((label) =>
      markup.indexOf(`aria-label="${label}"`),
    );
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(markup).toMatch(/data-tooltip="Automations \(Ctrl\+1\)"/);
  });

  it("marks Settings as the current page while Settings is open", () => {
    const open = renderRail({ activeId: null, settingsActive: true });
    expect(open).toMatch(
      /class="sidebar-rail-btn active"[^>]*aria-current="page"[^>]*aria-label="Settings"/,
    );
    expect(renderRail()).not.toMatch(/aria-current="page"[^>]*aria-label="Settings"/);
  });

  it("lets destinations be dragged, but not More or Settings", () => {
    const markup = renderRail();
    expect(markup).toMatch(/draggable="true"[^>]*aria-label="Home"/);
    expect(markup).not.toMatch(/draggable="true"[^>]*aria-label="More"/);
    expect(markup).not.toMatch(/draggable="true"[^>]*aria-label="Settings"/);
  });
});

describe("SidebarRail in Spanish (es-ES)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(useLanguage).mockReturnValue("en");
  });

  it("translates the rail, keeping IDs, shortcuts and the More and Settings controls", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderRail();
    expect(markup).toContain('aria-label="Principal" lang="es-ES"');
    const order = [
      "Inicio",
      "Bandeja de entrada",
      "Bots",
      "Automatizaciones",
      "Más",
      "Dispositivos",
      "Ajustes",
    ].map((label) => markup.indexOf(`aria-label="${label}"`));

    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(markup).toMatch(/aria-label="Inicio"[^>]*data-tooltip="Inicio \(Ctrl\+1\)"/);
    expect(markup).toMatch(/aria-label="Dispositivos"[^>]*data-tooltip="Dispositivos \(Ctrl\+5\)"/);
    expect(markup).toMatch(/aria-label="Más"[^>]*data-tooltip="Más"/);
    // Identifiers survive translation; "Bots" is spelled the same in Spanish.
    expect(markup).toContain('data-destination="inbox"');
    expect(markup).not.toContain('aria-label="Home"');
    expect(markup).not.toContain('aria-label="Settings"');
  });

  it("translates the update item and the Settings update flag", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const update = renderRail({ updateAvailable: true, onViewUpdate: () => {} });
    expect(update).toMatch(
      /class="sidebar-rail-btn sidebar-rail-update"[^>]*aria-label="Actualización disponible"[\s\S]*aria-label="Ajustes"/,
    );
    expect(update).toContain(
      'data-tooltip="Hay una actualización lista. Abre los ajustes de actualización"',
    );

    const flagged = renderRail({
      updateAvailable: true,
      updateSupported: false,
      onViewUpdate: () => {},
    });
    expect(flagged).toContain('aria-label="Ajustes, actualización disponible"');
    expect(flagged).toContain(
      'data-tooltip="Hay una actualización disponible, pero necesita una versión más reciente de macOS"',
    );
  });

  it("names every destination in Spanish, Git and macOS staying brands", () => {
    const localized = Object.fromEntries(
      SIDEBAR_DESTINATIONS.map((destination) => [
        destination.id,
        sidebarDestinationLabel(destination, "es-ES"),
      ]),
    );
    expect(localized).toEqual({
      home: "Inicio",
      work: "Trabajo",
      team: "Equipo",
      inbox: "Bandeja de entrada",
      agents: "Bots",
      automations: "Automatizaciones",
      library: "Biblioteca",
      gitChanges: "Cambios de Git",
      devices: "Dispositivos",
      missionControl: "Centro de control",
      build: "Crear",
      projectPlan: "Plan del proyecto",
      personalApps: "Aplicaciones personales",
      addTools: "Añadir herramientas",
    });
  });

  it("localizes the More menu controls and pluralizes the unread badge", () => {
    // The menu rows (pin, unpin, reset) only render while the More menu is open,
    // which static markup can't reach, so their copy is checked here.
    const es = sidebarRailCopy["es-ES"];
    expect(es.more).toBe("Más");
    expect(es.moreDestinations).toBe("Más destinos");
    expect(es.pinToSidebar("Dispositivos")).toBe("Fijar Dispositivos en la barra lateral");
    expect(es.pin).toBe("Fijar a la barra lateral");
    expect(es.unpin).toBe("Quitar de la barra lateral");
    expect(es.resetOrder).toBe("Restablecer el orden de la barra lateral");
    expect(es.unread(1)).toBe("1 mensaje sin leer");
    expect(es.unread(3)).toBe("3 mensajes sin leer");
  });

  it("keeps the English copy identical to the original rail strings", () => {
    const en = sidebarRailCopy.en;
    expect(en.nav).toBe("Main");
    expect(en.more).toBe("More");
    expect(en.moreDestinations).toBe("More destinations");
    expect(en.pinToSidebar("Devices")).toBe("Pin Devices to the sidebar");
    expect(en.pin).toBe("Pin to sidebar");
    expect(en.unpin).toBe("Unpin from sidebar");
    expect(en.resetOrder).toBe("Reset sidebar order");
    expect(en.updateAvailable).toBe("Update available");
    expect(en.updateReady).toBe("An update is ready. Open update settings");
    expect(en.updateNeedsNewerMacOs).toBe("An update is available but needs a newer macOS");
    expect(en.settings).toBe("Settings");
    expect(en.settingsWithUpdate).toBe("Settings, update available");
    expect(en.unread(3)).toBe("3 unread");
  });
});
