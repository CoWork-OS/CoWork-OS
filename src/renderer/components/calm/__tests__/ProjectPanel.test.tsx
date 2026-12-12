import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../../../shared/types";
import type {
  WorkspaceProjectOverview,
  WorkspaceProjectPlan,
  WorkspaceProjectPlanTask,
} from "../../../../shared/workspace-project";
import { draftFromPlan } from "../project-plan-draft";
import {
  PlanEditor,
  ProjectCreateForm,
  ProjectPanel,
  ProjectRunView,
  projectNeedsYouRows,
  summarizeProjectCounts,
} from "../ProjectPanel";

const workspace: Workspace = {
  id: "ws-1",
  name: "Launch folder",
  path: "/tmp/launch",
  createdAt: 1,
  permissions: { read: true, write: true, delete: false, network: false, shell: false },
};

function planTask(key: string, overrides: Partial<WorkspaceProjectPlanTask> = {}) {
  return {
    key,
    title: `Task ${key}`,
    instructions: `Do ${key}`,
    output: `${key}.md`,
    delivery: { version: 1, kind: "file", path: `${key}.md` } as const,
    check: `${key}.md exists`,
    dependsOn: [],
    ...overrides,
  } satisfies WorkspaceProjectPlanTask;
}

function plan(revision: number, tasks: WorkspaceProjectPlanTask[]): WorkspaceProjectPlan {
  return {
    id: `plan-${revision}`,
    projectId: "project-1",
    revision,
    name: "Launch",
    goal: "Ship the launch notes",
    tasks,
    createdAt: revision,
  };
}

const brief = planTask("brief", { title: "Write the brief" });
const review = planTask("review", { title: "Review the brief", dependsOn: ["brief"] });
const notes = planTask("notes", { title: "Draft the notes", dependsOn: ["brief"] });

function overview(overrides: Partial<WorkspaceProjectOverview> = {}): WorkspaceProjectOverview {
  const runPlan = plan(1, [brief, review, notes]);
  return {
    project: {
      id: "project-1",
      workspaceId: workspace.id,
      name: "Launch",
      goal: "Ship the launch notes",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
    },
    plan: runPlan,
    run: {
      id: "run-1",
      projectId: "project-1",
      planId: runPlan.id,
      planRevision: 1,
      rootTaskId: "run-1",
      createdAt: 2,
    },
    runPlan,
    phase: "needs_you",
    runStatus: "running",
    counts: { working: 0, needsYou: 2, queued: 0, done: 1, failed: 0, blocked: 0 },
    tasks: [
      { ...brief, state: "done", label: "Done", taskId: "task-brief" },
      { ...review, state: "needs_you", label: "Needs your answer", taskId: "task-review" },
      { ...notes, state: "needs_you", label: "Response needed", taskId: "task-notes" },
    ],
    decisions: [
      {
        kind: "approval",
        id: "approval-1",
        taskId: "task-review",
        taskKey: "review",
        summary: "Run the spell checker",
        requestedAt: 3,
      },
    ],
    deliverables: [
      {
        taskKey: "brief",
        taskId: "task-brief",
        runId: "run-1",
        artifactId: "artifact-brief",
        path: "docs/brief.md",
        sha256: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      },
    ],
    ...overrides,
  };
}

function render(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element);
}

function runView(props: Partial<ComponentProps<typeof ProjectRunView>> = {}) {
  return render(
    createElement(ProjectRunView, {
      overview: overview(),
      running: true,
      busy: null,
      error: null,
      confirmStop: false,
      onConfirmStop: vi.fn(),
      onStop: vi.fn(),
      onEditPlan: vi.fn(),
      onStartAgain: vi.fn(),
      onOpenTask: vi.fn(),
      onPreview: vi.fn(),
      ...props,
    }),
  );
}

function editor(props: Partial<ComponentProps<typeof PlanEditor>> = {}) {
  return render(
    createElement(PlanEditor, {
      draft: draftFromPlan(plan(1, [brief, review]), ""),
      plan: plan(1, [brief, review]),
      editingRun: false,
      running: false,
      busy: null,
      error: null,
      notice: null,
      onChange: vi.fn(),
      onSave: vi.fn(),
      onStart: vi.fn(),
      ...props,
    }),
  );
}

describe("ProjectPanel", () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    (globalThis as { window?: unknown }).window = {
      electronAPI: { getWorkspaceProject: vi.fn(async () => null) },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
  });

  afterEach(() => {
    (globalThis as { window?: unknown }).window = originalWindow;
  });

  it("asks for a saved folder when there is none or it is temporary", () => {
    const none = render(createElement(ProjectPanel, { workspace: null, onOpenTask: vi.fn() }));
    expect(none).toContain("Choose a folder first");
    expect(none).toContain("Plan work");

    const temp = render(
      createElement(ProjectPanel, {
        workspace: { ...workspace, id: "__temp_workspace__:abc", isTemp: true },
        onOpenTask: vi.fn(),
      }),
    );
    expect(temp).toContain("Choose a folder first");
    expect(temp).not.toContain("Choose folder<");

    const picker = render(
      createElement(ProjectPanel, { workspace: null, onOpenTask: vi.fn(), onPickFolder: vi.fn() }),
    );
    expect(picker).toContain("Choose folder<");
  });

  it("says so when the host cannot open projects", () => {
    (globalThis as { window?: unknown }).window = { electronAPI: {} };
    const html = render(createElement(ProjectPanel, { workspace, onOpenTask: vi.fn() }));
    expect(html).toContain("available in the desktop app");
  });

  it("shows loading until the project is read", () => {
    const html = render(createElement(ProjectPanel, { workspace, onOpenTask: vi.fn() }));
    expect(html).toContain("Loading…");
    expect(html).toContain('class="main-content calm-view project-panel"');
  });
});

describe("ProjectCreateForm", () => {
  it("names the project after the folder and waits for a goal", () => {
    const html = render(
      createElement(ProjectCreateForm, {
        defaultName: "Launch folder",
        busy: false,
        error: null,
        onCreate: vi.fn(),
      }),
    );
    expect(html).toContain('value="Launch folder"');
    expect(html).toContain('type="date"');
    expect(html).toMatch(/<button type="submit" class="primary" disabled="">Create project/);
  });

  it("shows a refusal from the app", () => {
    const html = render(
      createElement(ProjectCreateForm, {
        defaultName: "x",
        busy: false,
        error: "Choose a saved local workspace.",
        onCreate: vi.fn(),
      }),
    );
    expect(html).toContain('role="alert">Choose a saved local workspace.');
  });
});

describe("PlanEditor", () => {
  it("shows each task with its fields and what it needs", () => {
    const html = editor();
    expect(html).toContain("Version 1");
    expect(html).toContain('value="Write the brief"');
    expect(html).toContain("Delivers");
    expect(html).toContain("Output type");
    expect(html).toContain("Exact file path");
    expect(html).toContain("Must contain");
    expect(html).toContain("External receipt");
    expect(html).toContain("human review");
    expect(html).toContain("Done when");
    // Review needs the brief; the brief needs nothing.
    expect(html).toMatch(/aria-pressed="true"[^>]*>Write the brief</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Review the brief</);
    expect(html).toMatch(/<button type="button" disabled="">Save plan/);
    expect(html).toMatch(/<button type="button" class="primary">Start work/);
  });

  it("holds Start until the plan is complete and says what is missing", () => {
    const draft = draftFromPlan(undefined, "Ship it");
    const html = editor({ draft, plan: undefined });
    expect(html).toContain("Give task 1 a name.");
    expect(html).toMatch(/class="primary" disabled="">Start work/);
  });

  it("stops offering new tasks at five", () => {
    const five = plan(
      1,
      ["a", "b", "c", "d", "e"].map((key) => planTask(key)),
    );
    const html = editor({ draft: draftFromPlan(five, ""), plan: five });
    expect(html).toContain("Up to 5 tasks");
    expect(html).toMatch(/class="project-panel-add" disabled=""/);
  });

  it("holds Start while work is running and offers Cancel when editing a started plan", () => {
    const html = editor({ editingRun: true, running: true, onCancel: vi.fn() });
    expect(html).toContain("Edit plan");
    expect(html).toContain("Work is running. Start this plan once it stops.");
    expect(html).toContain(">Cancel<");
    expect(html).toMatch(/class="primary" disabled="">Start work/);
  });
});

describe("ProjectRunView", () => {
  it("shows the goal, what needs the person, the work and the files", () => {
    const html = runView();
    expect(html).toContain("Ship the launch notes");
    expect(html).toContain("2 needs you · 1 done");
    expect(html).toContain("Run the spell checker");
    // The paused task without a card still needs the person.
    expect(html).toContain("Response needed");
    expect(html).toContain("docs/brief.md");
    expect(html).toContain(">01234567<");
    expect(html).toContain("From Write the brief");
    expect(html).toContain(">Preview<");
    expect(html).toContain(">Stop<");
    expect(html).not.toContain("Edit plan");
  });

  it("asks before stopping", () => {
    const html = runView({ confirmStop: true });
    expect(html).toContain("Stop every task in this project?");
    expect(html).toContain("Stop work");
    expect(html).toContain("Keep working");
  });

  it("offers Edit plan and Start again once the work stops", () => {
    const html = runView({
      running: false,
      overview: overview({ phase: "ready_for_review", runStatus: "completed" }),
    });
    expect(html).toContain("Edit plan");
    expect(html).toContain("Start again");
    expect(html).not.toContain(">Stop<");
  });

  it("points out a newer saved plan", () => {
    const base = overview({ phase: "stopped", runStatus: "cancelled" });
    const html = runView({ running: false, overview: { ...base, plan: plan(2, [brief]) } });
    expect(html).toContain("Plan version 2 is saved but not started.");
    expect(html).toContain("Start new plan");
  });

  it("names the run an earlier file came from", () => {
    const html = runView({
      overview: overview({
        deliverables: [
          {
            taskKey: "brief",
            taskId: "task-old-brief",
            path: "docs/notes.md",
            sha256: "fedcba9876543210",
            earlierRun: { taskTitle: "Draft the notes" },
          },
        ],
      }),
    });
    expect(html).toContain("docs/notes.md");
    expect(html).toContain("From Draft the notes, an earlier run");
    expect(html).not.toContain("From Write the brief");
  });

  it("says where files will show before any are finished", () => {
    const html = runView({ overview: overview({ deliverables: [] }) });
    expect(html).toContain("Verified outputs will appear here.");
  });
});

describe("project overview helpers", () => {
  it("summarizes the counts that are not zero", () => {
    expect(summarizeProjectCounts(overview())).toBe("2 needs you · 1 done");
    expect(
      summarizeProjectCounts(
        overview({
          counts: { working: 0, needsYou: 0, queued: 0, done: 0, failed: 0, blocked: 0 },
        }),
      ),
    ).toBe("");
    expect(
      summarizeProjectCounts(
        overview({
          counts: { working: 1, needsYou: 0, queued: 2, done: 0, failed: 1, blocked: 0 },
        }),
      ),
    ).toBe("1 working · 2 waiting · 1 failed");
  });

  it("lists decisions first, then paused tasks without one", () => {
    expect(projectNeedsYouRows(overview())).toEqual([
      {
        key: "decision:approval-1",
        taskId: "task-review",
        taskTitle: "Review the brief",
        summary: "Run the spell checker",
      },
      {
        key: "task:notes",
        taskId: "task-notes",
        taskTitle: "Draft the notes",
        summary: "Response needed",
      },
    ]);
  });
});
