import { ONBOARDING_FIRST_TASK_OPTIONS } from "../../shared/onboarding";
import type { LLMProviderType, Task } from "../../shared/types";
import type { TaskRepository } from "../database/repository-facades";

type TaskRequest = Omit<Task, "id" | "createdAt" | "updatedAt">;

const firstTaskOptions = new Set([
  "interactionMode",
  "accessProfileId",
  "providerType",
  "modelKey",
  "collaborativeMode",
  "multitaskMode",
  "multitaskLaneCount",
  "multitaskAssignmentMode",
]);

/**
 * Only onboarding text requests arrive with a submission ID. Admit all first tasks
 * directly to the existing durable queue. A crash before the IPC owner calls startTask
 * then uses normal startup recovery.
 */
export function admitFirstTask(
  repo: Pick<TaskRepository, "createOnce">,
  submissionId: string,
  task: TaskRequest,
  route: { currentProvider: LLMProviderType; currentModel: string },
) {
  const config = task.agentConfig;
  if (
    !config ||
    Object.keys(config).some((key) => !firstTaskOptions.has(key)) ||
    task.assignedAgentRoleId ||
    task.budgetCost ||
    task.budgetTokens ||
    (config.multitaskMode && !config.collaborativeMode) ||
    config.interactionMode?.mode !==
      ONBOARDING_FIRST_TASK_OPTIONS.agentConfig.interactionMode.mode ||
    Object.keys(config.interactionMode).some((key) => key !== "mode") ||
    config.accessProfileId !== ONBOARDING_FIRST_TASK_OPTIONS.accessProfileId
  ) {
    throw new Error("This submission ID requires the original onboarding access settings.");
  }
  if (
    !config.modelKey ||
    config.modelKey !== route.currentModel ||
    config.providerType !== route.currentProvider
  ) {
    throw new Error("The selected AI model changed. Review the request before starting it.");
  }
  return repo.createOnce(submissionId, {
    ...task,
    status: "queued",
  });
}
