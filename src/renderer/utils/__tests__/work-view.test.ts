import { describe, expect, it } from "vitest";
import { indexDevicesByNode, type AttentionItem } from "../../../shared/attention";
import type { Task, Workspace } from "../../../shared/types";
import {
  DEFAULT_WORK_FILTERS,
  actorInitials,
  actorLabelFor,
  buildWorkModel,
  originChipLabelFor,
  originFactLabel,
  placeLabelFor,
  workGroupSummary,
  type WorkFilters,
} from "../work-view";

const NOW = 1_800_000_000_000;
const MIN = 60_000;

function task(id: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    title: `Session ${id}`,
    prompt: "",
    status: "completed",
    workspaceId: "proj",
    createdAt: NOW - 10 * MIN,
    updatedAt: NOW - 5 * MIN,
    ...overrides,
  } as Task;
}

const workspaces = [
  { id: "proj", name: "Acme launch", path: "/Users/me/acme" } as Workspace,
  { id: "tmp", name: "Scratch", path: "/tmp/scratch", isTemp: true } as Workspace,
];
const context = { localLabel: "This Mac", agentNames: new Map([["role-ops", "Ops bot"]]) };

function build(tasks: Task[], filters: Partial<WorkFilters> = {}, attention: AttentionItem[] = []) {
  return buildWorkModel({
    tasks,
    workspaces,
    attention,
    context,
    filters: { ...DEFAULT_WORK_FILTERS, ...filters },
  });
}

describe("buildWorkModel", () => {
  it("names each session's status from the shared rules", () => {
    const model = build([
      task("waiting", { status: "paused", terminalStatus: "needs_user_action" }),
      task("running", { status: "executing" }),
      task("failed", { status: "failed" }),
      task("partial", { terminalStatus: "partial_success" }),
      task("cancelled", { status: "cancelled" }),
      task("done", { terminalStatus: "ok" }),
    ]);
    const rows = model.groups[0].rows.map((row) => [row.title, row.status, row.statusLabel]);
    expect(rows).toEqual([
      ["Session waiting", "needs", "Response needed"],
      ["Session running", "running", "Running"],
      ["Session failed", "failed", "Failed"],
      ["Session partial", "partial", "Partly done"],
      ["Session cancelled", "cancelled", "Cancelled"],
      ["Session done", "done", "Completed"],
    ]);
    expect(model.counts).toEqual({
      all: 6,
      needs: 1,
      running: 1,
      done: 1,
      review: 0,
      partial: 1,
      cancelled: 1,
      failed: 1,
    });
  });

  it("filters completed, partially completed, and cancelled work separately", () => {
    const tasks = [
      task("done", { terminalStatus: "ok" }),
      task("partial", { terminalStatus: "partial_success" }),
      task("cancelled", { status: "cancelled" }),
    ];
    for (const status of ["done", "partial", "cancelled"] as const) {
      expect(build(tasks, { status }).groups[0].rows.map((row) => row.task.id)).toEqual([status]);
    }
  });

  it("collapses repeated runs of the same work and leads with the one that needs you", () => {
    const model = build([
      task("a", { title: "Banner test", updatedAt: NOW - 1 * MIN }),
      task("b", { title: "banner  test", updatedAt: NOW - 3 * MIN, status: "failed" }),
      task("c", { title: "Banner test", updatedAt: NOW - 2 * MIN, status: "paused" }),
    ]);
    const [row] = model.groups[0].rows;
    expect(model.groups[0].rows).toHaveLength(1);
    expect(row.runs.map((run) => run.task.id)).toEqual(["a", "c", "b"]);
    expect(row.task.id).toBe("c");
    expect(row.status).toBe("needs");
    expect(row.at).toBe(NOW - 1 * MIN);
  });

  it("archives only independent idle sessions and keeps all tasks in the shown session", () => {
    const title = "Weekly rollup";
    const tasks = [
      task("shown", { title, sessionId: "retained", updatedAt: NOW }),
      task("shown-companion", { title, sessionId: "retained", updatedAt: NOW - MIN }),
      task("other", { title, sessionId: "older", updatedAt: NOW - 2 * MIN }),
      task("other-companion", { title, sessionId: "older", updatedAt: NOW - 3 * MIN }),
      task("busy", { title, sessionId: "active", updatedAt: NOW - 4 * MIN }),
      task("busy-child", { parentTaskId: "busy", sessionId: "active", status: "executing" }),
      task("legacy", { title, updatedAt: NOW - 5 * MIN }),
    ];
    const [row] = build(tasks).groups[0].rows;
    expect(row.task.id).toBe("shown");
    expect(row.archivableTaskIds).toEqual(["other", "legacy"]);
  });

  it("keeps matching titles in different workspaces separate while project details load", () => {
    const tasks = [
      task("report", { title: "Weekly rollup", workspaceId: "proj" }),
      task("scratch", { title: "Weekly rollup", workspaceId: "tmp" }),
    ];
    const loading = buildWorkModel({
      tasks,
      workspaces: [],
      attention: [],
      context,
      filters: DEFAULT_WORK_FILTERS,
    });
    const loaded = build(tasks);
    const getRows = (model: typeof loaded) => model.groups.flatMap((group) => group.rows);
    expect(getRows(loading).map((row) => row.id)).toEqual(getRows(loaded).map((row) => row.id));
    expect(getRows(loading).map((row) => row.archivableTaskIds)).toEqual([[], []]);
  });

  it("groups by project, newest first, with sessions outside a project last", () => {
    const model = build([
      task("scratch", { workspaceId: "tmp", updatedAt: NOW }),
      task("old", { updatedAt: NOW - 60 * MIN }),
    ]);
    expect(model.groups.map((group) => group.label)).toEqual(["Acme launch", "No project"]);
  });

  it("leaves out sub-agents, side chats, agent panel turns and project run records", () => {
    const model = build([
      task("child", { parentTaskId: "root" }),
      task("side", { source: "side_chat" }),
      task("panel", { source: "managed_agent_panel" }),
      task("run", { agentConfig: { workspaceProjectRun: { projectId: "p", runId: "run" } } }),
      task("root"),
    ]);
    expect(model.groups[0].rows.map((row) => row.task.id)).toEqual(["root"]);
  });

  it("takes the next decision from the queue and marks the session as needing you", () => {
    const decision = {
      id: "approval:a1",
      kind: "approval",
      state: "Approval needed",
      title: "Delete 14 build folders",
      createdAt: NOW,
      urgent: true,
      actor: { kind: "you", name: "You" },
      origin: { kind: "you", label: "" },
      place: { kind: "local", label: "" },
      taskId: "t1",
      ref: { type: "approval", approvalId: "a1", taskId: "t1" },
    } as AttentionItem;
    const [row] = build([task("t1", { status: "executing" })], {}, [decision]).groups[0].rows;
    expect(row.status).toBe("needs");
    expect(row.statusLabel).toBe("Approval needed");
    expect(row.decision?.title).toBe("Delete 14 build folders");
  });

  it("filters by status, search, origin and owner, counting before the status filter", () => {
    const tasks = [
      task("mine", { title: "Write the memo", status: "executing" }),
      task("cron", { title: "Weekly metrics", source: "cron", assignedAgentRoleId: "role-ops" }),
    ];
    const needsOnly = build(tasks, { status: "needs" });
    expect(needsOnly.groups).toEqual([]);
    expect(needsOnly.counts.all).toBe(2);

    expect(build(tasks, { query: "memo" }).groups[0].rows.map((row) => row.task.id)).toEqual([
      "mine",
    ]);
    expect(build(tasks, { origin: "schedule" }).groups[0].rows.map((row) => row.task.id)).toEqual([
      "cron",
    ]);
    const ops = build(tasks, { actor: "named:Ops bot" });
    expect(ops.groups[0].rows.map((row) => row.task.id)).toEqual(["cron"]);
    expect(ops.actors.map(({ value }) => value)).toEqual(["system:you", "named:Ops bot"]);
  });

  it.each(["en", "es-ES"] as const)(
    "keeps literal owners and distinct filters in %s",
    (language) => {
      const tasks = [
        task("mine"),
        task("named-you", { assignedAgentRoleId: "role-you" }),
        task("named-constructor", { assignedAgentRoleId: "role-constructor" }),
        task("schedule", { source: "cron" }),
        task("improvement", { source: "improvement" }),
      ];
      const buildWithOwner = (actor: WorkFilters["actor"]) =>
        buildWorkModel({
          tasks,
          workspaces,
          attention: [],
          context: {
            ...context,
            agentNames: new Map([
              ["role-you", "You"],
              ["role-constructor", "constructor"],
            ]),
          },
          filters: { ...DEFAULT_WORK_FILTERS, actor },
          language,
        });
      const model = buildWithOwner("anyone");
      expect(model.actors[0].value).toBe("system:you");
      expect(
        Object.fromEntries(
          model.actors.map(({ value, actor }) => [value, actorLabelFor(actor, language)]),
        ),
      ).toEqual({
        "system:you": language === "en" ? "You" : "Tú",
        "named:You": "You",
        "named:constructor": "constructor",
        "system:scheduledTask": language === "en" ? "Scheduled task" : "Tarea programada",
        "system:selfImprovement": language === "en" ? "Self-improvement" : "Mejora automática",
      });
      for (const [value, taskId] of [
        ["system:you", "mine"],
        ["named:You", "named-you"],
        ["named:constructor", "named-constructor"],
      ] as const) {
        const filtered = buildWithOwner(value);
        expect(filtered.counts.all).toBe(1);
        expect(filtered.groups[0].rows.map(({ task }) => task.id)).toEqual([taskId]);
      }
    },
  );

  it.each(["en", "es-ES"] as const)(
    "distinguishes remote device names from fallbacks in %s",
    (language) => {
      const model = buildWorkModel({
        tasks: [
          task("named", { targetNodeId: "remote-gateway:named" }),
          task("unnamed", { targetNodeId: "remote-gateway:unnamed" }),
          task("missing", { targetNodeId: "missing-node" }),
        ],
        workspaces,
        attention: [],
        context: {
          ...context,
          devicesByNode: indexDevicesByNode([
            { id: "named", name: "Another device" },
            { id: "unnamed", name: "" },
          ]),
        },
        filters: DEFAULT_WORK_FILTERS,
        language,
      });
      const fallback = language === "en" ? "Another device" : "Otro dispositivo";
      expect(
        model.groups[0].rows.map((row) => [row.task.id, placeLabelFor(row.place, language, false)]),
      ).toEqual([
        ["named", "Another device"],
        ["unnamed", fallback],
        ["missing", fallback],
      ]);
    },
  );
});

describe("helpers", () => {
  it("summarizes a group and makes avatar initials", () => {
    const group = build([
      task("w", { status: "paused", terminalStatus: "needs_user_action" }),
      task("r", { status: "executing" }),
    ]).groups[0];
    expect(workGroupSummary(group)).toBe("1 needs you · 1 running");
    expect(workGroupSummary(build([task("d")]).groups[0])).toBe("1 session");
    expect(actorInitials("Ops bot")).toBe("OB");
    expect(actorInitials("You")).toBe("Y");
    expect(originFactLabel({ kind: "schedule", label: "Started by a schedule" })).toBe(
      "A schedule",
    );
    expect(originFactLabel({ kind: "background", label: "Started by Heartbeat" })).toBe(
      "Heartbeat",
    );
  });
});

describe("Spanish labels", () => {
  function buildEs(
    tasks: Task[],
    filters: Partial<WorkFilters> = {},
    attention: AttentionItem[] = [],
  ) {
    return buildWorkModel({
      tasks,
      workspaces,
      attention,
      context,
      filters: { ...DEFAULT_WORK_FILTERS, ...filters },
      language: "es-ES",
    });
  }

  it("labels run statuses with the shared Spanish vocabulary", () => {
    const model = buildEs([
      task("waiting", { status: "paused", terminalStatus: "needs_user_action" }),
      task("running", { status: "executing" }),
      task("failed", { status: "failed" }),
      task("partial", { terminalStatus: "partial_success" }),
      task("cancelled", { status: "cancelled" }),
      task("done", { terminalStatus: "ok" }),
    ]);
    expect(model.groups[0].rows.map((row) => row.statusLabel)).toEqual([
      "Respuesta necesaria",
      "En ejecución",
      "Fallido",
      "Parcialmente completado",
      "Cancelado",
      "Completado",
    ]);
  });

  it("names the project groups in Spanish", () => {
    expect(buildEs([task("scratch", { workspaceId: "tmp" })]).groups[0].label).toBe("Sin proyecto");
    const unnamed = buildWorkModel({
      tasks: [task("u")],
      workspaces: [{ id: "proj", name: "", path: "/Users/me/proj" } as Workspace],
      attention: [],
      context,
      filters: DEFAULT_WORK_FILTERS,
      language: "es-ES",
    });
    expect(unnamed.groups[0].label).toBe("Proyecto sin título");
  });

  it("summarizes groups and maps origins and local places in Spanish", () => {
    const group = buildEs([
      task("w", { status: "paused", terminalStatus: "needs_user_action" }),
      task("r", { status: "executing" }),
    ]).groups[0];
    expect(workGroupSummary(group, "es-ES")).toBe("1 necesita tu atención · 1 en ejecución");
    expect(workGroupSummary(buildEs([task("d")]).groups[0], "es-ES")).toBe("1 sesión");
    const questions = buildEs([task("q", { status: "executing" })], {}, [
      {
        id: "question:q",
        kind: "question",
        state: "3 questions",
        title: "Pick a tone",
        taskId: "q",
        createdAt: NOW,
        urgent: true,
      } as unknown as AttentionItem,
    ]);
    expect(questions.groups[0].rows[0].statusLabel).toBe("3 preguntas");
    expect(originFactLabel({ kind: "schedule", label: "Started by a schedule" }, "es-ES")).toBe(
      "Una tarea programada",
    );
    expect(originFactLabel({ kind: "background", label: "Started by Heartbeat" }, "es-ES")).toBe(
      "Heartbeat",
    );
    expect(originChipLabelFor("Started by a schedule", "es-ES")).toBe(
      "Iniciado por una tarea programada",
    );
    expect(originChipLabelFor("Started by someone", "es-ES")).toBe("Started by someone");
    expect(originChipLabelFor("constructor", "es-ES")).toBe("constructor");
    expect(placeLabelFor({ kind: "local", label: "This Mac" }, "es-ES", true)).toBe("Este Mac");
    expect(placeLabelFor({ kind: "local", label: "This computer" }, "es-ES", false)).toBe(
      "Este equipo",
    );
  });
});
