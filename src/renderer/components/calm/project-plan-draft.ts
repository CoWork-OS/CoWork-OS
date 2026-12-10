import {
  normalizeProjectPlanTasks,
  PROJECT_MAX_TASKS,
  type WorkspaceProjectPlan,
  type WorkspaceProjectPlanTask,
  type WorkspaceProjectSavePlanRequest,
} from "../../../shared/workspace-project";

/**
 * The plan as the person edits it on the project screen. Task keys are internal: a new task
 * gets the next free "tN" key, and a saved task keeps its key so dependencies stay attached.
 */
export interface PlanDraft {
  /** The revision this edit started from; 0 before the first plan. */
  baseRevision: number;
  goal: string;
  constraints: string;
  tasks: WorkspaceProjectPlanTask[];
}

export function emptyPlanTask(key: string): WorkspaceProjectPlanTask {
  return { key, title: "", instructions: "", output: "", check: "", dependsOn: [] };
}

/** A first plan starts from the project's goal and one empty task. */
export function draftFromPlan(
  plan: WorkspaceProjectPlan | undefined,
  projectGoal: string,
): PlanDraft {
  if (!plan) {
    return { baseRevision: 0, goal: projectGoal, constraints: "", tasks: [emptyPlanTask("t1")] };
  }
  return {
    baseRevision: plan.revision,
    goal: plan.goal,
    constraints: plan.constraints ?? "",
    tasks: plan.tasks.map((task) => ({ ...task, dependsOn: [...task.dependsOn] })),
  };
}

export function nextTaskKey(tasks: readonly WorkspaceProjectPlanTask[]): string {
  const used = new Set(tasks.map((task) => task.key));
  let number = tasks.length + 1;
  while (used.has(`t${number}`)) number += 1;
  return `t${number}`;
}

export function canAddTask(draft: PlanDraft): boolean {
  return draft.tasks.length < PROJECT_MAX_TASKS;
}

export function addPlanTask(draft: PlanDraft): PlanDraft {
  if (!canAddTask(draft)) return draft;
  return { ...draft, tasks: [...draft.tasks, emptyPlanTask(nextTaskKey(draft.tasks))] };
}

/** Removing a task also removes it from what the other tasks wait for. */
export function removePlanTask(draft: PlanDraft, key: string): PlanDraft {
  return {
    ...draft,
    tasks: draft.tasks
      .filter((task) => task.key !== key)
      .map((task) => ({ ...task, dependsOn: task.dependsOn.filter((entry) => entry !== key) })),
  };
}

export function updatePlanTask(
  draft: PlanDraft,
  key: string,
  patch: Partial<Omit<WorkspaceProjectPlanTask, "key" | "dependsOn">>,
): PlanDraft {
  return {
    ...draft,
    tasks: draft.tasks.map((task) => (task.key === key ? { ...task, ...patch } : task)),
  };
}

export function togglePlanDependency(draft: PlanDraft, key: string, dependency: string): PlanDraft {
  if (key === dependency) return draft;
  return {
    ...draft,
    tasks: draft.tasks.map((task) => {
      if (task.key !== key) return task;
      const dependsOn = task.dependsOn.includes(dependency)
        ? task.dependsOn.filter((entry) => entry !== dependency)
        : [...task.dependsOn, dependency];
      return { ...task, dependsOn };
    }),
  };
}

const sameText = (a: string | undefined, b: string | undefined) =>
  (a ?? "").trim() === (b ?? "").trim();

/** Whether the draft differs from the saved plan it started from. */
export function isPlanDraftChanged(draft: PlanDraft, plan?: WorkspaceProjectPlan): boolean {
  if (!plan) return true;
  if (!sameText(draft.goal, plan.goal) || !sameText(draft.constraints, plan.constraints)) {
    return true;
  }
  if (draft.tasks.length !== plan.tasks.length) return true;
  return draft.tasks.some((task, index) => {
    const saved = plan.tasks[index];
    return (
      !saved ||
      task.key !== saved.key ||
      !sameText(task.title, saved.title) ||
      !sameText(task.instructions, saved.instructions) ||
      !sameText(task.output, saved.output) ||
      !sameText(task.check, saved.check) ||
      [...task.dependsOn].sort().join("\n") !== [...saved.dependsOn].sort().join("\n")
    );
  });
}

/** The first thing the person must fix before the plan can be saved, in plain words. */
export function planDraftProblem(draft: PlanDraft): string | null {
  if (!draft.goal.trim()) return "Say what the project should achieve.";
  if (draft.tasks.length === 0) return "Add at least one task.";
  for (const [index, task] of draft.tasks.entries()) {
    const name = task.title.trim() ? `"${task.title.trim()}"` : `Task ${index + 1}`;
    if (!task.title.trim()) return `Give task ${index + 1} a name.`;
    if (!task.output.trim()) return `Say what ${name} delivers.`;
    if (!task.check.trim()) return `Say when ${name} is done.`;
    if (!task.instructions.trim()) return `Add instructions for ${name}.`;
  }
  try {
    normalizeProjectPlanTasks(draft.tasks);
  } catch (error) {
    return error instanceof Error ? error.message : "This plan cannot be saved.";
  }
  return null;
}

export function planSaveRequest(
  projectId: string,
  draft: PlanDraft,
): WorkspaceProjectSavePlanRequest {
  const constraints = draft.constraints.trim();
  return {
    projectId,
    baseRevision: draft.baseRevision,
    goal: draft.goal.trim(),
    ...(constraints ? { constraints } : {}),
    tasks: draft.tasks.map((task) => ({
      key: task.key,
      title: task.title.trim(),
      instructions: task.instructions.trim(),
      output: task.output.trim(),
      check: task.check.trim(),
      dependsOn: task.dependsOn,
    })),
  };
}
