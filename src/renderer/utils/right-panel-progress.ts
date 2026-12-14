import type { PlanStep, Task } from "../../shared/types";

export type ProgressDisplayStep = PlanStep & {
  isOverflow?: boolean;
  hiddenCount?: number;
  hiddenLabel?: string;
};

export function getPlanStepsSignature(planSteps: PlanStep[]): string {
  return planSteps
    .map((step) => `${step.id}:${step.status}:${step.error ?? ""}:${step.description}`)
    .join("|");
}

export function getTaskListSignature(tasks: Task[]): string {
  return tasks
    .map(
      (task) =>
        `${task.id}:${task.status}:${task.runRevision ?? ""}:${task.terminalStatus ?? ""}:${task.outcomeReason ?? ""}:${task.failureClass ?? ""}:${task.verificationVerdict ?? ""}:${task.title || task.prompt}`,
    )
    .join("|");
}

export function getProgressSectionMaterialSignature(args: {
  expanded: boolean;
  planSteps: PlanStep[];
  taskStatus?: Task["status"];
  taskOutcomeLabel?: string;
  taskOutcomeTone?: string;
  hasActiveChildren: boolean;
  emptyHintText: string;
}): string {
  return [
    args.expanded ? 1 : 0,
    getPlanStepsSignature(args.planSteps),
    args.taskStatus ?? "none",
    args.taskOutcomeLabel ?? "none",
    args.taskOutcomeTone ?? "none",
    args.hasActiveChildren ? 1 : 0,
    args.emptyHintText,
  ].join(":");
}

export function getQueueSectionMaterialSignature(args: {
  expanded: boolean;
  runningTasks: Task[];
  queuedTasks: Task[];
  activeLabel: string;
  nextLabel: string;
}): string {
  return [
    args.expanded ? 1 : 0,
    getTaskListSignature(args.runningTasks),
    getTaskListSignature(args.queuedTasks),
    args.activeLabel,
    args.nextLabel,
  ].join(":");
}

const MAX_VISIBLE_PROGRESS_STEPS = 5;

function makeProgressOverflowStep(
  startIndex: number,
  endIndex: number,
  planSteps: PlanStep[],
): ProgressDisplayStep {
  const hiddenCount = Math.max(0, endIndex - startIndex + 1);
  let completedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let pendingCount = 0;
  for (let i = startIndex; i <= endIndex; i++) {
    const status = planSteps[i].status;
    if (status === "completed") completedCount++;
    else if (status === "failed") failedCount++;
    else if (status === "skipped") skippedCount++;
    else if (status === "pending") pendingCount++;
  }
  const status: PlanStep["status"] =
    failedCount > 0
      ? "failed"
      : hiddenCount > 0 && completedCount + skippedCount === hiddenCount
        ? "completed"
        : "pending";
  const descriptor =
    hiddenCount === 1
      ? completedCount === 1
        ? "1 completed step"
        : pendingCount === 1
          ? "1 planned step"
          : "1 step"
      : completedCount + skippedCount === hiddenCount
        ? `${hiddenCount} completed steps`
        : pendingCount === hiddenCount
          ? `${hiddenCount} planned steps`
          : `${hiddenCount} more steps`;
  return {
    id: `progress-overflow-${startIndex}-${endIndex}`,
    description: descriptor,
    status,
    isOverflow: true,
    hiddenCount,
    hiddenLabel: descriptor,
  };
}

export function getVisibleProgressSteps(planSteps: PlanStep[]): ProgressDisplayStep[] {
  if (planSteps.length <= MAX_VISIBLE_PROGRESS_STEPS) {
    return planSteps.map((step) => ({ ...step }));
  }

  const selected = new Set<number>();
  const activeIndex = planSteps.findIndex((step) => step.status === "in_progress");
  const firstPendingIndex = planSteps.findIndex((step) => step.status === "pending");
  const anchorIndex =
    activeIndex >= 0
      ? activeIndex
      : firstPendingIndex >= 0
        ? firstPendingIndex
        : planSteps.length - 1;

  planSteps.forEach((step, index) => {
    if (step.status === "failed") selected.add(index);
  });

  selected.add(anchorIndex);
  // Only the two nearest finished and two nearest upcoming steps are needed.
  for (let index = anchorIndex - 1, count = 0; index >= 0 && count < 2; index--) {
    const status = planSteps[index].status;
    if (status === "completed" || status === "skipped") {
      selected.add(index);
      count++;
    }
  }
  for (let index = anchorIndex + 1, count = 0; index < planSteps.length && count < 2; index++) {
    if (planSteps[index].status === "pending") {
      selected.add(index);
      count++;
    }
  }

  if (selected.size < MAX_VISIBLE_PROGRESS_STEPS) {
    for (
      let index = 0;
      index < planSteps.length && selected.size < MAX_VISIBLE_PROGRESS_STEPS;
      index += 1
    ) {
      if (planSteps[index]?.status === "pending") selected.add(index);
    }
  }

  if (selected.size < MAX_VISIBLE_PROGRESS_STEPS) {
    for (
      let index = planSteps.length - 1;
      index >= 0 && selected.size < MAX_VISIBLE_PROGRESS_STEPS;
      index -= 1
    ) {
      selected.add(index);
    }
  }

  const selectedIndexes = Array.from(selected).sort((a, b) => a - b);
  const displaySteps: ProgressDisplayStep[] = [];
  let previousIndex = -1;

  for (const index of selectedIndexes) {
    if (index > previousIndex + 1) {
      displaySteps.push(makeProgressOverflowStep(previousIndex + 1, index - 1, planSteps));
    }
    displaySteps.push({ ...planSteps[index] });
    previousIndex = index;
  }

  if (previousIndex < planSteps.length - 1) {
    displaySteps.push(makeProgressOverflowStep(previousIndex + 1, planSteps.length - 1, planSteps));
  }

  return displaySteps;
}
