import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLanguage } from "../../i18n/useLanguage";
import { Sidebar } from "../Sidebar";

vi.mock("../../i18n/useLanguage", () => ({ useLanguage: vi.fn(() => "en") }));

const workspace = { id: "ws-1", name: "Workspace", path: "/workspace" } as Any;

function renderSidebar(props: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(
    React.createElement(Sidebar, {
      workspace,
      tasks: [] as Any,
      selectedTaskId: null,
      onSelectTask: () => {},
      onTasksChanged: () => {},
      ...props,
    }),
  );
}

describe("Sidebar in Spanish", () => {
  afterEach(() => {
    vi.mocked(useLanguage).mockReturnValue("en");
    vi.unstubAllGlobals();
  });

  it("renders the session search and state filters in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderSidebar();
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain('aria-label="Buscar sesiones"');
    expect(markup).toContain('placeholder="Filtrar sesiones"');
    expect(markup).toContain('title="Buscar sesiones por título, prompt o ID"');
    expect(markup).toContain('aria-label="Estado de las sesiones"');
    expect(markup).toContain(">Todas</span>");
    expect(markup).toContain(">En ejecución</span>");
    expect(markup).toContain(">Requiere tu atención</span>");
    expect(markup).toContain('aria-label="Filtrar sesiones"');
    // English chrome is gone; user content is untouched.
    expect(markup).not.toContain('aria-label="Search sessions"');
    expect(markup).not.toContain(">Running</span>");
  });

  it("renders the projects section header in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    vi.stubGlobal("window", {
      electronAPI: {},
      localStorage: {
        getItem: () => JSON.stringify({ visibleWorkspaceIds: ["ws-1"] }),
      },
    });
    const markup = renderSidebar();
    expect(markup).toContain("<span>Proyectos</span>");
    expect(markup).toContain('aria-label="Organizar proyectos"');
  });

  it("renders the Calm segments, Recent group and All work link in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    vi.stubGlobal("document", {
      documentElement: { classList: { contains: (name: string) => name === "visual-calm" } },
    });
    const now = Date.now();
    const session = (index: number) => ({
      id: `s${index}`,
      title: `Session number ${index}`,
      prompt: "Work",
      status: "completed",
      workspaceId: "ws-1",
      createdAt: now - index * 60_000,
      updatedAt: now - index * 60_000,
    });
    const markup = renderToStaticMarkup(
      React.createElement(Sidebar, {
        workspace,
        tasks: [session(1), session(2), session(3), session(4), session(5), session(6)] as Any,
        selectedTaskId: null,
        activeDestinationId: "home",
        onNavigate: () => {},
        onSelectTask: () => {},
        onTasksChanged: () => {},
      }),
    );
    // Destination names come from the shared rail labels.
    expect(markup).toMatch(/aria-selected="true" class="active">Inicio<\/button>/);
    expect(markup).toContain(">Crear</button>");
    expect(markup).toContain(">Bots</button>");
    expect(markup).toContain('aria-label="Espacio de trabajo"');
    // The Recent date group and the All work link are localized; session titles are not.
    expect(markup).toContain(">Recientes</div>");
    expect(markup).toContain("Todo el trabajo");
    expect(markup).toContain("Session number 1");
    expect(markup).not.toContain(">Recent</div>");
    expect(markup).not.toContain("All work");
  });

  it("renders helper-produced activity labels in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const paused = {
      id: "t1",
      title: "Investigate the onboarding session",
      prompt: "Work",
      status: "paused",
      workspaceId: "ws-1",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    } as Any;
    const markup = renderSidebar({ tasks: [paused] });
    // classifyTaskActivity produces "Paused"; the row shows the mapped label.
    expect(markup).toContain(">En pausa</div>");
    expect(markup).not.toContain(">Paused</div>");
  });

  it("keeps English verbatim when the language is en", () => {
    const markup = renderSidebar();
    expect(markup).toContain('aria-label="Search sessions"');
    expect(markup).toContain('placeholder="Filter sessions"');
    expect(markup).toContain(">Running</span>");
    expect(markup).toContain(">Needs you</span>");
  });
});
