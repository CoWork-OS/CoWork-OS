import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLanguage } from "../../i18n/useLanguage";
import { Sidebar } from "../Sidebar";

vi.mock("../../i18n/useLanguage", () => ({ useLanguage: vi.fn(() => "en") }));

const workspace = { id: "ws-1", name: "Workspace", path: "/workspace" } as Any;

/** Remote tasks: two devices, three runs, two of them needing attention. */
const remoteTasks = [
  { id: "r1", title: "Remote run 1", status: "executing", targetNodeId: "node-1" },
  { id: "r2", title: "Remote run 2", status: "blocked", targetNodeId: "node-1" },
  { id: "r3", title: "Remote run 3", status: "failed", targetNodeId: "node-2" },
] as Any[];

function renderDevices(tasks: Any[], language: "en" | "es-ES"): string {
  vi.mocked(useLanguage).mockReturnValue(language);
  return renderToStaticMarkup(
    React.createElement(Sidebar, {
      workspace,
      tasks,
      selectedTaskId: null,
      isDevicesActive: true,
      onSelectTask: () => {},
      onTasksChanged: () => {},
    }),
  );
}

describe("Devices sidebar panel", () => {
  afterEach(() => {
    vi.mocked(useLanguage).mockReturnValue("en");
    vi.unstubAllGlobals();
  });

  it("renders every label, tooltip and state in English", () => {
    const markup = renderDevices(remoteTasks, "en");
    expect(markup).toContain("devices-sidebar-panel");
    expect(markup).toContain(">Fleet Home</span>");
    expect(markup).toContain(">Pair remote</span>");
    expect(markup).toContain(">Attention queue</span>");
    expect(markup).toContain(">Setup inbox</span>");
    expect(markup).toContain(">Isolation check</span>");
    expect(markup).toContain(">Observer</span>");
    // The sort control carries the attention count.
    expect(markup).toContain(">Attention (2)</button>");
    expect(markup).toContain(">Execution lane</span>");
    expect(markup).toContain("3 remote runs in view");
    expect(markup).toContain('title="Launch and supervise work happening on paired remotes."');
    expect(markup).toContain(">Fleet shape</span>");
    expect(markup).toContain("2 remotes paired or active");
    expect(markup).toContain(
      'title="Separate work, personal, archive, or automation machines without mixing disks."',
    );
    expect(markup).toContain(">Observer feed</span>");
    expect(markup).toContain("2 issues waiting");
    expect(markup).toContain(
      'title="Approvals, failed app connections, and offline remotes surface here."',
    );
  });

  it("renders every label, tooltip and state in Spanish", () => {
    const markup = renderDevices(remoteTasks, "es-ES");
    expect(markup).toContain('class="devices-sidebar-panel" lang="es-ES"');
    expect(markup).toContain(">Inicio de la flota</span>");
    expect(markup).toContain(">Vincular remoto</span>");
    expect(markup).toContain(">Cola de atención</span>");
    expect(markup).toContain(">Configurar bandeja de entrada</span>");
    expect(markup).toContain(">Comprobación de aislamiento</span>");
    expect(markup).toContain(">Observador</span>");
    expect(markup).toContain(">Atención (2)</button>");
    expect(markup).toContain(">Carril de ejecución</span>");
    expect(markup).toContain("3 ejecuciones remotas a la vista");
    expect(markup).toContain(
      'title="Lanza y supervisa el trabajo que ocurre en los remotos vinculados."',
    );
    expect(markup).toContain(">Composición de la flota</span>");
    expect(markup).toContain("2 remotos vinculados o activos");
    expect(markup).toContain(
      'title="Separa máquinas de trabajo, personales, de archivo o de automatización sin mezclar discos."',
    );
    expect(markup).toContain(">Flujo del observador</span>");
    expect(markup).toContain("2 incidencias en espera");
    expect(markup).toContain(
      'title="Aquí aparecen las aprobaciones, las conexiones de aplicaciones fallidas y los remotos sin conexión."',
    );
    // No English chrome left in the panel.
    expect(markup).not.toContain("Fleet Home");
    expect(markup).not.toContain("Execution lane");
    expect(markup).not.toContain("Observer feed");
  });

  it("shows the empty states in both languages", () => {
    const en = renderDevices([], "en");
    expect(en).toContain("No remote runs yet");
    expect(en).toContain("Start with your first remote");
    expect(en).toContain("Observer is quiet");
    expect(en).toContain(">Attention</button>");

    const es = renderDevices([], "es-ES");
    expect(es).toContain("Aún no hay ejecuciones remotas");
    expect(es).toContain("Empieza con tu primer remoto");
    expect(es).toContain("El observador está en silencio");
    expect(es).toContain(">Atención</button>");
  });

  it("pluralizes singular counts in both languages", () => {
    const one = [
      { id: "r1", title: "Remote run 1", status: "executing", targetNodeId: "node-1" },
    ] as Any[];
    const en = renderDevices(one, "en");
    expect(en).toContain("1 remote run in view");
    expect(en).toContain("1 remote paired or active");

    const es = renderDevices(one, "es-ES");
    expect(es).toContain("1 ejecución remota a la vista");
    expect(es).toContain("1 remoto vinculado o activo");
  });
});
