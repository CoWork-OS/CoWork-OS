import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentRoleData } from "../../../../electron/preload";
import type { Task } from "../../../../shared/types";
import { changeLanguage, prepareLanguageRestore } from "../../../i18n/index";
import { translate } from "../../../i18n/catalog";
import { MCBoardTab } from "../MCBoardTab";
import { MCIssueDetail } from "../MCIssueDetail";
import { OpsHygiene } from "../MCOpsHygiene";
import { MCTopBar } from "../MCTopBar";
import {
  missionControlCategoryLabel,
  missionControlSeverityLabel,
} from "../mission-control-state-labels";
import {
  getTaskDueInfo,
  missionTaskStatus,
  normalizeMissionControlAgentDisplayName,
  resolveTaskAttentionReason,
  type MissionControlData,
} from "../useMissionControlData";

// Server rendering reads the getServerSnapshot branch of useSyncExternalStore, which always
// returns the default language. Point the hook at the live store snapshot instead so these
// tests exercise the same read path a mounted client re-render takes after a language change.
vi.mock("../../../i18n/useLanguage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../i18n/useLanguage")>();
  const { getLanguage: readLanguage } = await import("../../../i18n/index");
  return {
    ...actual,
    useLanguage: () => readLanguage(),
  };
});

afterEach(() => {
  prepareLanguageRestore()(undefined);
  vi.unstubAllGlobals();
});

// ── Fictitious fixtures ──

function makeAgent(): AgentRoleData {
  return {
    id: "agent-ops",
    name: "agent-ops",
    displayName: "Ops bot",
    description: "Fictitious operator for tests",
    icon: "Bot",
    color: "#8b5cf6",
    isActive: true,
    isSystem: false,
    capabilities: ["plan"],
    autonomyLevel: "lead",
    systemPrompt: "",
    createdAt: Date.UTC(2026, 3, 11, 12, 0, 0),
    updatedAt: Date.UTC(2026, 3, 11, 12, 0, 0),
  } as AgentRoleData;
}

function makeRunningTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-running",
    title: "Summarize the nightly backup logs",
    prompt: "Summarize the last 24 hours of backup activity",
    status: "executing",
    boardColumn: "in_progress",
    assignedAgentRoleId: "agent-ops",
    createdAt: Date.UTC(2026, 3, 11, 12, 0, 0),
    updatedAt: Date.UTC(2026, 3, 11, 12, 15, 0),
    workspaceId: "ws-1",
    labels: [],
    priority: 0,
    source: "subconscious",
    ...overrides,
  } as Task;
}

function makeBoardData(tasks: Task[]): MissionControlData {
  const agent = makeAgent();
  return {
    agents: [agent],
    tasks,
    taskLabels: [],
    workspaces: [{ id: "ws-1", name: "Workspace One" }],
    detailPanel: null,
    dragOverColumn: null,
    setDetailPanel: () => {},
    setDragOverColumn: () => {},
    getAgent: (agentRoleId?: string | null) => (agentRoleId === agent.id ? agent : null),
    getAgentStatus: () => "idle",
    handleMoveTask: async () => {},
    handleTriggerHeartbeat: async () => {},
    handleSetTaskPriority: async () => {},
    formatRelativeTime: () => "just now",
    formatTaskEstimate: () => "30m",
    getTaskDueInfo: () => null,
    getTaskPriorityMeta: () => ({
      value: 0,
      label: "None",
      labelKey: "missionControl.priority.none",
      color: "#6b7280",
      shortLabel: "P0",
    }),
    getMissionColumnForTask: () => "assigned",
    getTaskLabels: () => [],
    getTaskAttentionReason: () => null,
    getTaskNextMissionColumn: () => "in_progress",
    isTaskTerminal: () => false,
    isTaskStale: () => false,
    isTaskAttentionRequired: () => false,
    isAllWorkspacesSelected: false,
    getWorkspaceName: () => "Workspace One",
  } as unknown as MissionControlData;
}

function makeTopBarData(): MissionControlData {
  return {
    workspaces: [{ id: "workspace-one", name: "Workspace one" }],
    selectedWorkspaceId: "workspace-one",
    setSelectedWorkspaceId: vi.fn(),
    selectedCompanyId: null,
    activeAgentsCount: 2,
    totalTasksInQueue: 3,
    pendingMentionsCount: 1,
    queueStatusState: "ready",
    runtimeRunningCount: 1,
    runtimeQueuedCount: 2,
    runtimeMaxConcurrent: 4,
    isRefreshing: false,
    handleManualRefresh: vi.fn(),
    selectedWorkspace: { id: "workspace-one" },
    setTeamsOpen: vi.fn(),
    activeTab: "overview",
    setActiveTab: vi.fn(),
    selectedCompany: null,
    currentTime: new Date("2026-09-30T12:00:00.000Z"),
  } as unknown as MissionControlData;
}

function makeIssueData(): MissionControlData {
  const agent = makeAgent();
  return {
    selectedCompanyId: "company-1",
    selectedIssueId: "issue-1",
    issues: [
      {
        id: "issue-1",
        companyId: "company-1",
        title: "Restore the nightly backup",
        status: "open",
        goalId: "goal-1",
        projectId: "project-1",
        metadata: { source: "mailbox_handoff" },
        description: "Verify the 03:00 backup and re-run the snapshot job.",
      },
    ],
    goals: [{ id: "goal-1", title: "Keep backups trustworthy" }],
    projects: [{ id: "project-1", name: "Operations" }],
    issueComments: [
      {
        id: "comment-1",
        authorType: "agent",
        authorAgentRoleId: "agent-ops",
        body: "Snapshot job re-queued for 04:00.",
        createdAt: Date.UTC(2026, 3, 11, 12, 0, 0),
      },
    ],
    issueRuns: [],
    issueContextStatus: "ready",
    runEvents: [],
    runTimelineStatus: "idle",
    selectedIssueRunId: null,
    setSelectedIssueRunId: vi.fn(),
    selectedIssueRun: null,
    setDetailPanel: vi.fn(),
    getAgent: (agentRoleId?: string | null) => (agentRoleId === agent.id ? agent : null),
    formatRelativeTime: () => "just now",
    setSelectedIssueId: vi.fn(),
  } as unknown as MissionControlData;
}

// ── Top bar: tabs, title and the Team management help across en → es-ES → en ──

describe("Mission Control top bar across languages", () => {
  it("re-resolves title, tabs and the Team management help on every language change", async () => {
    vi.stubGlobal("window", {
      coworkBrowserHost: true,
      coworkBrowserHostInfo: { desktopMethods: { listTeams: { mutation: false } } },
    });

    await changeLanguage("en");
    const before = renderToStaticMarkup(createElement(MCTopBar, { data: makeTopBarData() }));
    expect(before).toContain("MISSION CONTROL");
    expect(before).toContain(">Brief</button>");
    expect(before).toContain("Team management");
    expect(before).toContain("Command center summaries");

    await changeLanguage("es-ES");
    const during = renderToStaticMarkup(createElement(MCTopBar, { data: makeTopBarData() }));
    expect(during).toContain("CENTRO DE CONTROL");
    expect(during).toContain(">Resumen</button>");
    expect(during).toContain(">Trabajo</button>");
    expect(during).toContain(">Inteligencia</button>");
    expect(during).toContain(">Feed de evidencia</button>");
    // The help lists every unavailable workflow, Team management included.
    expect(during).toContain("Gestión de equipos");
    expect(during).toContain("Resúmenes del centro de mando");
    expect(during).toContain("no están disponibles porque este host del navegador");
    // Provided names stay as the host provides them in both languages.
    expect(during).toContain(">Bots</button>");
    expect(during).not.toBe(before);

    await changeLanguage("en");
    const after = renderToStaticMarkup(createElement(MCTopBar, { data: makeTopBarData() }));
    expect(after).toBe(before);
  });
});

// ── Empty board: localized columns and empty copy ──

describe("Mission Control board in es-ES", () => {
  it("renders the empty board with localized columns and empty copy", async () => {
    vi.stubGlobal("window", {});
    await changeLanguage("es-ES");

    const markup = renderToStaticMarkup(createElement(MCBoardTab, { data: makeBoardData([]) }));

    expect(markup).toContain("TABLERO DE MISIÓN");
    for (const label of ["Sin empezar", "Listo para empezar", "Trabajando", "Requiere revisión"]) {
      expect(markup).toContain(`<span class="mc-v2-column-label">${label}</span>`);
    }
    // Done stays hidden in the Active view; the empty lanes use the catalog copy.
    expect(markup).not.toContain('<span class="mc-v2-column-label">Hecho</span>');
    expect(markup).toContain("No hay tareas");
    // Filters and presets are localized too.
    expect(markup).toContain("Buscar título, etiqueta, responsable, motivo");
    expect(markup).toContain(">Requiere atención</button>");
  });
});

// ── Issue detail: localized labels, parameters and raw protocol data ──

describe("Mission Control issue detail in es-ES", () => {
  it("renders localized labels with interpolated counts and keeps protocol status raw", async () => {
    vi.stubGlobal("window", {});
    await changeLanguage("es-ES");

    const markup = renderToStaticMarkup(
      createElement(MCIssueDetail, { data: makeIssueData(), issueId: "issue-1" }),
    );

    expect(markup).toContain("Bandeja de entrada");
    expect(markup).toContain("Comentarios (1)");
    expect(markup).toContain("Ejecuciones recientes (0)");
    expect(markup).toContain("Aún no hay ejecuciones");
    // User data and protocol identifiers keep their original form.
    expect(markup).toContain("Restore the nightly backup");
    expect(markup).toContain("status-open");
    expect(markup).toContain(">open<");
  });

  it("renders the not-found state in es-ES", async () => {
    vi.stubGlobal("window", {});
    await changeLanguage("es-ES");

    const markup = renderToStaticMarkup(
      createElement(MCIssueDetail, { data: makeIssueData(), issueId: "issue-missing" }),
    );

    expect(markup).toContain("Incidencia no encontrada");
  });
});

// ── Own state labels: known identifiers localize, unknown ones pass through ──

describe("Mission Control state labels", () => {
  const now = Date.UTC(2026, 2, 30, 12, 0, 0);

  it("localizes known task statuses and due labels in es-ES", () => {
    expect(missionTaskStatus({ status: "executing" } as Task, "es-ES").label).toBe("En ejecución");
    expect(missionTaskStatus({ status: "executing" } as Task).label).toBe("Running");

    expect(getTaskDueInfo(now - 30 * 60 * 1000, now, "es-ES")).toMatchObject({
      tone: "overdue",
      label: "Vencido hace 30m",
    });
    expect(getTaskDueInfo(now + 2 * 60 * 60 * 1000, now, "es-ES")).toMatchObject({
      tone: "soon",
      label: "Vence en 2h",
    });
    // Default language keeps the English base behavior.
    expect(getTaskDueInfo(now - 30 * 60 * 1000, now)).toMatchObject({ label: "30m overdue" });
  });

  it("localizes attention reasons and keeps the queue's waiting reason raw", () => {
    const base: Pick<
      Task,
      "status" | "assignedAgentRoleId" | "boardColumn" | "updatedAt" | "createdAt"
    > = {
      status: "queued",
      assignedAgentRoleId: "agent-ops",
      boardColumn: "todo",
      updatedAt: now,
      createdAt: now,
    };

    expect(resolveTaskAttentionReason({ ...base, status: "blocked" }, null, now, "es-ES")).toBe(
      "Bloqueado",
    );
    expect(
      resolveTaskAttentionReason({ ...base, assignedAgentRoleId: undefined }, null, now, "es-ES"),
    ).toBe("Necesita responsable");
    expect(resolveTaskAttentionReason({ ...base, status: "failed" }, null, now, "es-ES")).toBe(
      "Ejecución fallida",
    );
    // The attention queue's own waiting reason is data; it passes through in every language.
    expect(resolveTaskAttentionReason({ ...base }, "Approval needed", now, "es-ES")).toBe(
      "Approval needed",
    );
    // Unknown status identifiers pass through raw.
    expect(missionTaskStatus({ status: "weird_status" } as unknown as Task, "es-ES").label).toBe(
      "weird_status",
    );
  });
});

// ── Unavailable-feature state and uncovered variants ──

describe("Mission Control unavailable states and variants in es-ES", () => {
  it("localizes the Hygiene unavailable notice", async () => {
    vi.stubGlobal("window", {});
    await changeLanguage("es-ES");

    const markup = renderToStaticMarkup(
      createElement(OpsHygiene, { formatRelativeTime: () => "just now" }),
    );

    expect(markup).toContain("Higiene no está disponible en esta sesión del navegador.");
  });

  it("covers parameterized and one/many variants outside the component render path", () => {
    expect(
      translate("es-ES", "missionControl.topBar.capabilityNotice.one", {
        list: "Gestión de equipos",
      }),
    ).toContain("Gestión de equipos no está disponible");
    expect(
      translate("es-ES", "missionControl.topBar.capabilityNotice.many", { list: "A, B" }),
    ).toContain("no están disponibles");
    expect(translate("es-ES", "missionControl.hygiene.useOne", { count: 1 })).toBe("1 uso");
    expect(translate("es-ES", "missionControl.hygiene.useMany", { count: 3 })).toBe("3 usos");
    expect(translate("es-ES", "missionControl.feed.showEvidence", { count: 2 })).toBe(
      "Mostrar evidencia (2)",
    );
    expect(translate("es-ES", "missionControl.status.partlyDone")).toBe("Parcialmente hecho");
    expect(translate("es-ES", "missionControl.agentStatus.idle")).toBe("inactivo");
  });
});

// ── Board status filter: stable values across languages ──

describe("Mission Control board status filter with a running task", () => {
  it("uses an identical filter value in en and es-ES and keeps the task matching after a language change", async () => {
    const running = makeRunningTask();
    vi.stubGlobal("window", {});

    await changeLanguage("en");
    const enMarkup = renderToStaticMarkup(
      createElement(MCBoardTab, { data: makeBoardData([running]) }),
    );
    expect(enMarkup).toContain('<option value="executing">Running</option>');
    expect(enMarkup).toContain("mc-v2-status-pill status-executing");
    expect(enMarkup).toContain(">Running<");

    await changeLanguage("es-ES");
    const esMarkup = renderToStaticMarkup(
      createElement(MCBoardTab, { data: makeBoardData([running]) }),
    );
    expect(esMarkup).toContain('<option value="executing">En ejecución</option>');

    // The stored filter value is the stable id, not the localized label: what EN selected still
    // matches under es-ES because both the options and the comparison use the id.
    const storedFilter = missionTaskStatus(running, "en").id;
    expect(storedFilter).toBe("executing");
    expect(missionTaskStatus(running, "es-ES").id).toBe(storedFilter);

    // The card keeps the identifier-based tone class and shows the localized label.
    expect(esMarkup).toContain("mc-v2-status-pill status-executing");
    expect(esMarkup).toContain(">En ejecución<");
  });

  it("shows the unknown state «constructor» literally instead of resolving an inherited property", () => {
    // "constructor" is an Object.prototype member: a plain object lookup would hand a function
    // to translate() instead of missing. Unknown states render their identifier verbatim.
    const odd = makeRunningTask({ status: "constructor" } as unknown as Partial<Task>);
    expect(missionTaskStatus(odd, "en").label).toBe("constructor");
    expect(missionTaskStatus(odd, "es-ES").label).toBe("constructor");

    vi.stubGlobal("window", {});
    // The board render path must not throw on the unknown state either.
    const markup = renderToStaticMarkup(createElement(MCBoardTab, { data: makeBoardData([odd]) }));
    expect(markup).toContain(">constructor<");
  });

  it("keeps a user title that matches a system label verbatim", async () => {
    const lookalike = makeRunningTask({ title: "Running" });
    vi.stubGlobal("window", {});
    await changeLanguage("es-ES");

    const markup = renderToStaticMarkup(
      createElement(MCBoardTab, { data: makeBoardData([lookalike]) }),
    );

    // User data is never localized: the title stays exactly as typed while the pill localizes.
    expect(markup).toContain('<div class="mc-v2-task-title">Running</div>');
    expect(markup).toContain(">En ejecución<");
  });

  it("keeps prototype-colliding agent display names literal without crashing MCBoardTab", () => {
    expect(normalizeMissionControlAgentDisplayName("constructor")).toBe("constructor");
    expect(normalizeMissionControlAgentDisplayName("toString")).toBe("toString");
    expect(normalizeMissionControlAgentDisplayName("QA / System Test Engineer Twin")).toBe(
      "System QA Twin",
    );

    const ctorAgent = {
      ...makeAgent(),
      id: "agent-ctor",
      name: "constructor",
      displayName: normalizeMissionControlAgentDisplayName("constructor"),
    };
    vi.stubGlobal("window", {});
    const data = { ...makeBoardData([makeRunningTask()]), agents: [ctorAgent] };
    const markup = renderToStaticMarkup(createElement(MCBoardTab, { data }));
    expect(markup).toContain(">constructor<");
  });

  it("falls back literally on unknown or inherited Mission Control category and severity values", () => {
    const tEn = (key: string) => translate("en", key as never);
    const tEs = (key: string) => translate("es-ES", key as never);
    expect(missionControlCategoryLabel(tEn as never, "reviews")).toBe(
      translate("en", "missionControl.categories.reviews"),
    );
    expect(missionControlCategoryLabel(tEs as never, "reviews")).toBe(
      translate("es-ES", "missionControl.categories.reviews"),
    );
    expect(missionControlCategoryLabel(tEs as never, "constructor")).toBe("constructor");
    expect(missionControlCategoryLabel(tEs as never, "legacy_review")).toBe("legacy_review");
    expect(missionControlSeverityLabel(tEs as never, "constructor")).toBe("constructor");
    expect(missionControlSeverityLabel(tEs as never, "unknown_severity")).toBe("unknown_severity");
  });
});
