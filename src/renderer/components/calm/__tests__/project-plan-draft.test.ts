import { describe, expect, it } from "vitest";
import type {
  WorkspaceProjectPlan,
  WorkspaceProjectPlanTask,
} from "../../../../shared/workspace-project";
import {
  addPlanTask,
  canAddTask,
  draftFromPlan,
  isPlanDraftChanged,
  nextTaskKey,
  planDraftProblem,
  planSaveRequest,
  removePlanTask,
  togglePlanDependency,
  updatePlanTask,
  type PlanDraft,
} from "../project-plan-draft";

function task(key: string, overrides: Partial<WorkspaceProjectPlanTask> = {}) {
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

function plan(tasks: WorkspaceProjectPlanTask[], overrides: Partial<WorkspaceProjectPlan> = {}) {
  return {
    id: "plan-2",
    projectId: "project-1",
    revision: 2,
    name: "Launch",
    goal: "Ship the launch notes",
    constraints: "Plain English",
    tasks,
    createdAt: 1,
    ...overrides,
  } satisfies WorkspaceProjectPlan;
}

function draft(tasks: WorkspaceProjectPlanTask[], overrides: Partial<PlanDraft> = {}): PlanDraft {
  return { baseRevision: 0, goal: "Ship it", constraints: "", tasks, ...overrides };
}

describe("draftFromPlan", () => {
  it("starts a first plan from the project's goal and one empty task", () => {
    expect(draftFromPlan(undefined, "Ship the launch notes")).toEqual({
      baseRevision: 0,
      goal: "Ship the launch notes",
      constraints: "",
      tasks: [{ key: "t1", title: "", instructions: "", output: "", check: "", dependsOn: [] }],
    });
  });

  it("copies a saved plan without sharing its arrays", () => {
    const saved = plan([task("t1"), task("t2", { dependsOn: ["t1"] })]);
    const edit = draftFromPlan(saved, "ignored");
    expect(edit).toMatchObject({ baseRevision: 2, goal: saved.goal, constraints: "Plain English" });
    edit.tasks[1].dependsOn.push("x");
    expect(saved.tasks[1].dependsOn).toEqual(["t1"]);
  });
});

describe("task list edits", () => {
  it("gives a new task the next free key", () => {
    expect(nextTaskKey([task("t1"), task("t2")])).toBe("t3");
    expect(nextTaskKey([task("t1"), task("t3")])).toBe("t4");
    expect(nextTaskKey([task("t2")])).toBe("t3");
  });

  it("stops adding tasks at five", () => {
    let edit = draft([task("t1")]);
    for (let i = 0; i < 10; i += 1) edit = addPlanTask(edit);
    expect(edit.tasks.map((entry) => entry.key)).toEqual(["t1", "t2", "t3", "t4", "t5"]);
    expect(canAddTask(edit)).toBe(false);
  });

  it("removes a task from what the others need", () => {
    const edit = removePlanTask(
      draft([
        task("t1"),
        task("t2", { dependsOn: ["t1"] }),
        task("t3", { dependsOn: ["t1", "t2"] }),
      ]),
      "t1",
    );
    expect(edit.tasks.map((entry) => [entry.key, entry.dependsOn])).toEqual([
      ["t2", []],
      ["t3", ["t2"]],
    ]);
  });

  it("toggles a dependency and ignores the task itself", () => {
    const start = draft([task("t1"), task("t2")]);
    const on = togglePlanDependency(start, "t2", "t1");
    expect(on.tasks[1].dependsOn).toEqual(["t1"]);
    expect(togglePlanDependency(on, "t2", "t1").tasks[1].dependsOn).toEqual([]);
    expect(togglePlanDependency(start, "t1", "t1")).toBe(start);
  });

  it("updates one task's fields", () => {
    const edit = updatePlanTask(draft([task("t1"), task("t2")]), "t2", { title: "Review" });
    expect(edit.tasks.map((entry) => entry.title)).toEqual(["Task t1", "Review"]);
  });
});

describe("isPlanDraftChanged", () => {
  const saved = plan([task("t1"), task("t2", { dependsOn: ["t1"] })]);

  it("is changed when there is no saved plan", () => {
    expect(isPlanDraftChanged(draft([task("t1")]))).toBe(true);
  });

  it("ignores surrounding spaces and dependency order", () => {
    const edit = draftFromPlan(saved, "");
    edit.goal = `  ${edit.goal}  `;
    edit.tasks[0].title = `${edit.tasks[0].title} `;
    expect(isPlanDraftChanged(edit, saved)).toBe(false);

    const twoDeps = plan([task("t1"), task("t2"), task("t3", { dependsOn: ["t1", "t2"] })]);
    const reordered = draftFromPlan(twoDeps, "");
    reordered.tasks[2].dependsOn = ["t2", "t1"];
    expect(isPlanDraftChanged(reordered, twoDeps)).toBe(false);
  });

  it("notices edits to text, tasks and dependencies", () => {
    expect(isPlanDraftChanged({ ...draftFromPlan(saved, ""), constraints: "" }, saved)).toBe(true);
    expect(
      isPlanDraftChanged(updatePlanTask(draftFromPlan(saved, ""), "t1", { check: "x" }), saved),
    ).toBe(true);
    expect(
      isPlanDraftChanged(togglePlanDependency(draftFromPlan(saved, ""), "t2", "t1"), saved),
    ).toBe(true);
    expect(isPlanDraftChanged(addPlanTask(draftFromPlan(saved, "")), saved)).toBe(true);
  });
});

describe("planDraftProblem", () => {
  it("names the first missing field in plain words", () => {
    expect(planDraftProblem(draft([task("t1")], { goal: " " }))).toBe(
      "Say what the project should achieve.",
    );
    expect(planDraftProblem(draft([]))).toBe("Add at least one task.");
    expect(planDraftProblem(draft([task("t1"), task("t2", { title: "" })]))).toBe(
      "Give task 2 a name.",
    );
    expect(planDraftProblem(draft([task("t1", { title: "Brief", output: "" })]))).toBe(
      'Say what "Brief" delivers.',
    );
    expect(planDraftProblem(draft([task("t1", { title: "Brief", check: " " })]))).toBe(
      'Say when "Brief" is done.',
    );
    expect(planDraftProblem(draft([task("t1", { title: "Brief", instructions: "" })]))).toBe(
      'Add instructions for "Brief".',
    );
  });

  it("passes on the shared plan rules, such as loops", () => {
    expect(
      planDraftProblem(
        draft([task("t1", { dependsOn: ["t2"] }), task("t2", { dependsOn: ["t1"] })]),
      ),
    ).toBe("The task dependencies form a loop. Remove one dependency.");
    expect(planDraftProblem(draft([task("t1"), task("t2", { dependsOn: ["t1"] })]))).toBeNull();
  });
});

describe("planSaveRequest", () => {
  it("trims the text and leaves out empty constraints", () => {
    const request = planSaveRequest(
      "project-1",
      draft([task("t1", { title: " Brief ", output: " brief.md " })], {
        baseRevision: 3,
        goal: " Ship it ",
        constraints: "  ",
      }),
    );
    expect(request).toEqual({
      projectId: "project-1",
      baseRevision: 3,
      goal: "Ship it",
      tasks: [
        {
          key: "t1",
          title: "Brief",
          instructions: "Do t1",
          output: "brief.md",
          delivery: { version: 1, kind: "file", path: "t1.md" },
          check: "t1.md exists",
          dependsOn: [],
        },
      ],
    });
    expect(
      planSaveRequest("project-1", draft([task("t1")], { constraints: " No jargon " })).constraints,
    ).toBe("No jargon");
  });
});
