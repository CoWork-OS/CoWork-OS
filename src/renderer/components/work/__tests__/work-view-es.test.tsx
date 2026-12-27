import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { indexDevicesByNode } from "../../../../shared/attention";
import type { Task } from "../../../../shared/types";
import { useLanguage } from "../../../i18n/useLanguage";
import { DEFAULT_WORK_FILTERS, buildWorkModel, type WorkRow } from "../../../utils/work-view";
import { WorkDetail, WorkView } from "../WorkView";

vi.mock("../../../i18n/useLanguage", () => ({ useLanguage: vi.fn(() => "es-ES") }));

// WorkView reads window.electronAPI during render to decide whether archiving exists.
vi.stubGlobal("window", { electronAPI: { archiveTask: vi.fn() } });

const NOW = 1_800_000_000_000;
const MIN = 60_000;

function task(id: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    title: `Session ${id}`,
    prompt: "",
    status: "completed",
    terminalStatus: "ok",
    workspaceId: "proj",
    createdAt: NOW - 10 * MIN,
    updatedAt: NOW - 5 * MIN,
    ...overrides,
  } as Task;
}

function rowFor(
  tasks: Task[],
  context: Parameters<typeof buildWorkModel>[0]["context"] = { localLabel: "This computer" },
): WorkRow {
  const model = buildWorkModel({
    tasks,
    workspaces: [],
    attention: [],
    context,
    filters: DEFAULT_WORK_FILTERS,
    language: "es-ES",
  });
  return model.groups[0].rows[0];
}

describe("Spanish Work view", () => {
  it("renders the chrome, tabs and empty state in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(
      <WorkView tasks={[]} onOpenTask={vi.fn()} onTasksChanged={vi.fn()} />,
    );
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain("<h1");
    expect(markup).toContain("Trabajo");
    expect(markup).toContain(
      "Todo lo que tú y tus agentes estáis haciendo, agrupado por proyecto.",
    );
    expect(markup).toContain("Buscar trabajo");
    expect(markup).toContain("Requiere tu atención");
    expect(markup).toContain("En ejecución");
    expect(markup).toContain("Aún no hay nada. Las sesiones que tú o tus agentes iniciéis");
    vi.mocked(useLanguage).mockReturnValue("en");
  });

  it("labels statuses, actors and repeated runs in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(
      <WorkView
        tasks={[
          task("done", { terminalStatus: "ok", targetNodeId: "missing-node" }),
          task("run-a", { title: "Banner test", updatedAt: NOW - 1 * MIN }),
          task("run-b", { title: "Banner test", updatedAt: NOW - 2 * MIN, status: "failed" }),
        ]}
        onOpenTask={vi.fn()}
        onTasksChanged={vi.fn()}
      />,
    );
    expect(markup).toContain("Sin proyecto");
    expect(markup).toContain("Completado");
    expect(markup).toContain("Fallido");
    expect(markup).toContain("2 ejecuciones");
    expect(markup).toContain("Ejecuciones repetidas de este trabajo");
    expect(markup).toContain('<option value="system:you">Tú</option>');
    expect(markup).toContain('<span class="work-view-chip">Otro dispositivo</span>');
    vi.mocked(useLanguage).mockReturnValue("en");
  });

  it.each([
    ["en", "You", "Another device"],
    ["es-ES", "Tú", "Otro dispositivo"],
  ] as const)(
    "renders literal owners and devices alongside system labels in %s",
    (language, you, fallback) => {
      vi.mocked(useLanguage).mockReturnValue(language);
      const context = {
        localLabel: "This computer",
        agentNames: new Map([
          ["role-you", "You"],
          ["role-constructor", "constructor"],
        ]),
        devicesByNode: indexDevicesByNode([{ id: "named", name: "Another device" }]),
      };
      for (const [assignedAgentRoleId, targetNodeId, owner, device] of [
        [undefined, "missing-node", you, fallback],
        ["role-you", "remote-gateway:named", "You", "Another device"],
        ["role-constructor", "remote-gateway:named", "constructor", "Another device"],
      ] as const) {
        const row = rowFor([task("remote", { assignedAgentRoleId, targetNodeId })], context);
        const markup = renderToStaticMarkup(
          <WorkDetail
            row={row}
            projectLabel="Project"
            now={NOW}
            confirmArchive={false}
            archiveCount={0}
            archivePending={false}
            archiveError={null}
            onOpenTask={vi.fn()}
            onAskArchive={vi.fn()}
            onCancelArchive={vi.fn()}
            onArchive={vi.fn()}
          />,
        );
        expect(markup).toContain(`<dd>${owner}</dd>`);
        expect(markup).toContain(`<dd>${device}</dd>`);
      }
    },
  );

  it("localizes recent session times and outcome guidance in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const row = rowFor([
      task("recent", { title: "Recent rollup", status: "failed", updatedAt: NOW }),
      task("recent-old", { title: "Recent rollup", status: "failed", updatedAt: NOW }),
    ]);
    const detail = renderToStaticMarkup(
      <WorkDetail
        row={row}
        projectLabel="Sin proyecto"
        now={NOW}
        confirmArchive={false}
        archiveCount={0}
        archivePending={false}
        archiveError={null}
        onOpenTask={vi.fn()}
        onAskArchive={vi.fn()}
        onCancelArchive={vi.fn()}
        onArchive={vi.fn()}
      />,
    );
    expect(detail).toContain("Ahora");
    expect(detail).not.toContain(">Now<");
    expect(detail).toContain("Revisa la tarea para ver los detalles.");
    expect(detail).not.toContain("Review the task for details.");

    const list = renderToStaticMarkup(
      <WorkView
        tasks={[task("recent-list", { status: "failed", updatedAt: NOW })]}
        onOpenTask={vi.fn()}
        onTasksChanged={vi.fn()}
      />,
    );
    expect(list).toContain("Ahora");
    vi.mocked(useLanguage).mockReturnValue("en");
  });

  it("names the archive action for one and many other sessions", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const title = "Weekly rollup";
    const one = rowFor([
      task("shown", { title, sessionId: "retained", updatedAt: NOW }),
      task("other", { title, sessionId: "older", updatedAt: NOW - MIN }),
    ]);
    const oneMarkup = renderToStaticMarkup(
      <WorkDetail
        row={one}
        projectLabel="Sin proyecto"
        now={NOW}
        confirmArchive={false}
        archiveCount={one.archivableTaskIds.length}
        archivePending={false}
        archiveError={null}
        onOpenTask={vi.fn()}
        onAskArchive={vi.fn()}
        onCancelArchive={vi.fn()}
        onArchive={vi.fn()}
      />,
    );
    expect(one.archivableTaskIds).toHaveLength(1);
    expect(oneMarkup).toContain("Archivar 1 sesión más");
    expect(oneMarkup).not.toContain("sesiones más");

    const many = rowFor([
      task("shown", { title, sessionId: "retained", updatedAt: NOW }),
      task("other", { title, sessionId: "older", updatedAt: NOW - MIN }),
      task("other-2", { title, sessionId: "oldest", updatedAt: NOW - 2 * MIN }),
    ]);
    const manyMarkup = renderToStaticMarkup(
      <WorkDetail
        row={many}
        projectLabel="Sin proyecto"
        now={NOW}
        confirmArchive={true}
        archiveCount={many.archivableTaskIds.length}
        archivePending={false}
        archiveError={null}
        onOpenTask={vi.fn()}
        onAskArchive={vi.fn()}
        onCancelArchive={vi.fn()}
        onArchive={vi.fn()}
      />,
    );
    expect(many.archivableTaskIds).toHaveLength(2);
    expect(manyMarkup).toContain("¿Mantener la sesión mostrada y archivar 2 sesiones más?");
    expect(manyMarkup).toContain("Archivar");
    expect(manyMarkup).toContain("Cancelar");

    const pending = renderToStaticMarkup(
      <WorkDetail
        row={many}
        projectLabel="Sin proyecto"
        now={NOW}
        confirmArchive={true}
        archiveCount={many.archivableTaskIds.length}
        archivePending={true}
        archiveError="work.archive.someFailed"
        onOpenTask={vi.fn()}
        onAskArchive={vi.fn()}
        onCancelArchive={vi.fn()}
        onArchive={vi.fn()}
      />,
    );
    expect(pending).toContain("Archivando…");
    expect(pending).toContain("Algunas sesiones no se pudieron archivar.");
    vi.mocked(useLanguage).mockReturnValue("en");
  });
});
