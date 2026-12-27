import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AttentionItem } from "../../../shared/attention";
import type { Task } from "../../../shared/types";
import { changeLanguage } from "../../i18n";
import { useLanguage } from "../../i18n/useLanguage";
import { NotificationPanel } from "../NotificationPanel";
import { RightPanel } from "../RightPanel";
import { RightPanelFrame } from "../RightPanelFrame/RightPanelFrame";
import {
  TurnChangesReviewDialog,
  revertErrorMessage,
} from "../TurnChangesReview/TurnChangesReview";

vi.mock("../../i18n/useLanguage", () => ({ useLanguage: vi.fn(() => "en") }));

const noop = () => {};

const attentionItem = (id: string, urgent: boolean) =>
  ({
    id,
    kind: "approval",
    state: "Approval needed",
    title: `Item ${id}`,
    createdAt: 1,
    urgent,
    actor: { kind: "agent", name: "Ops bot" },
    origin: { kind: "you", label: "" },
    place: { kind: "local", label: "" },
    taskId: id,
    ref: { type: "approval", approvalId: id, taskId: id },
  }) as AttentionItem;

const executingTask = {
  id: "task-1",
  status: "executing",
  title: "Task",
  prompt: "Prompt",
} as Task;

afterEach(async () => {
  vi.mocked(useLanguage).mockReturnValue("en");
  await changeLanguage("en");
  vi.unstubAllGlobals();
});

describe("right panel empty result state across languages", () => {
  it("renders the empty progress panel in English", () => {
    vi.stubGlobal("window", {});
    const markup = renderToStaticMarkup(
      <RightPanel task={executingTask} workspace={null} events={[]} />,
    );
    expect(markup).toContain("Working...");
    expect(markup).toContain("Standing by when you are ready.");
    expect(markup).toContain("Progress");
  });

  it("renders the empty progress panel in Spanish with lang on translated regions", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    vi.stubGlobal("window", {});
    const markup = renderToStaticMarkup(
      <RightPanel task={executingTask} workspace={null} events={[]} />,
    );
    expect(markup).toContain("Trabajando...");
    expect(markup).toContain("En espera cuando estés listo.");
    expect(markup).toContain("Progreso");
    expect(markup).toContain('lang="es-ES"');
    expect(markup).not.toContain("Standing by when you are ready.");
  });
});

describe("notification bell across languages", () => {
  it("labels the bell in English", () => {
    vi.stubGlobal("window", {});
    const markup = renderToStaticMarkup(
      <NotificationPanel attention={[attentionItem("a", true), attentionItem("b", true)]} />,
    );
    expect(markup).toContain('aria-label="Notifications, 2 need you"');
  });

  it("labels the bell in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    vi.stubGlobal("window", {});
    const markup = renderToStaticMarkup(
      <NotificationPanel attention={[attentionItem("a", true), attentionItem("b", true)]} />,
    );
    expect(markup).toContain('aria-label="Notificaciones, 2 te necesitan"');
    expect(markup).not.toContain("need you");
  });
});

describe("right panel frame across languages", () => {
  const frame = (overrides: { mode?: "docked" | "floating"; canDock?: boolean }) =>
    renderToStaticMarkup(
      <RightPanelFrame
        mode={overrides.mode ?? "docked"}
        canDock={overrides.canDock ?? true}
        anchorRef={{ current: null }}
        containerRef={{ current: null }}
        onModeChange={noop}
        onClose={noop}
      >
        {(header) => <div className="right-panel">{header}panel body</div>}
      </RightPanelFrame>,
    );

  it("labels the frame controls in English", () => {
    expect(frame({})).toContain('aria-label="Float panel"');
    expect(frame({ mode: "floating" })).toContain('aria-label="Dock panel"');
    expect(frame({ mode: "floating", canDock: false })).toContain(
      "Not enough room to dock beside the open file",
    );
  });

  it("labels the frame controls in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    expect(frame({})).toContain('aria-label="Hacer flotante"');
    expect(frame({ mode: "floating" })).toContain('aria-label="Acoplar panel"');
    expect(frame({ mode: "floating", canDock: false })).toContain(
      "No hay espacio suficiente para acoplar junto al archivo abierto",
    );
  });
});

describe("turn changes review empty panel across languages", () => {
  const emptyChangeSet = { turnKey: "turn-1", files: [], canUndo: false };

  it("renders the empty review panel in English", () => {
    const markup = renderToStaticMarkup(
      <TurnChangesReviewDialog
        changeSet={emptyChangeSet}
        loadFileDiff={async () => null}
        revertFile={async () => ({ ok: true })}
        onClose={noop}
      />,
    );
    expect(markup).toContain("Review changes");
    expect(markup).toContain("Nothing from this turn is left to put back.");
  });

  it("renders the empty review panel in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(
      <TurnChangesReviewDialog
        changeSet={emptyChangeSet}
        loadFileDiff={async () => null}
        revertFile={async () => ({ ok: true })}
        onClose={noop}
      />,
    );
    expect(markup).toContain("Revisar cambios");
    expect(markup).toContain("No queda nada de este turno que restaurar.");
    expect(markup).toContain('lang="es-ES"');
  });
});

describe("revert error follows the language at completion", () => {
  it("resolves the local fallback in Spanish when the language changes mid-revert", async () => {
    await changeLanguage("en");
    // The revert starts while the UI is in English…
    expect(revertErrorMessage({ ok: false })).toBe("That couldn't be put back.");

    // …and the host answers after the user switched to Spanish.
    await changeLanguage("es-ES");
    expect(revertErrorMessage({ ok: false })).toBe("Eso no se pudo restaurar.");
  });

  it("keeps the host's own error words literal in both languages", async () => {
    await changeLanguage("es-ES");
    expect(revertErrorMessage({ ok: false, error: "host says no" })).toBe("host says no");

    await changeLanguage("en");
    expect(revertErrorMessage({ ok: false, error: "host says no" })).toBe("host says no");
  });
});
