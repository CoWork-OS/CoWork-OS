import { isDeepStrictEqual } from "node:util";
import {
  CLAUDE_CODE_RUNTIME_CONFIG,
  withClaudeCodeOptions,
} from "../../shared/claude-code-runtime";
import {
  canAskFirst,
  personalRuntimeName,
  type ConnectedAgentKind,
} from "../../shared/connected-agents";
import { ONBOARDING_FIRST_TASK_OPTIONS } from "../../shared/onboarding";
import type { LLMProviderType, Task } from "../../shared/types";
import { ConnectedAgentsStore } from "../agent/connected-agents/settings";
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
  "externalRuntime",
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
  addedProgram: (agentId: string) => ConnectedAgentKind | undefined = (agentId) =>
    ConnectedAgentsStore.get(agentId)?.program,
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
  const runtime = config.externalRuntime;
  if (runtime) {
    // Only the person's own Claude Code, with nothing but its model and effort chosen, or an agent
    // they added that can keep to Ask for approval, which is what a first task always runs with.
    // Whether it may start is decided by admitClaudeCodeTurn or admitConnectedAgentTurn, as for any
    // other session.
    const allowed =
      runtime.kind === "agent"
        ? canAskFirst(addedProgram(runtime.agentId))
        : isDeepStrictEqual(runtime, withClaudeCodeOptions(CLAUDE_CODE_RUNTIME_CONFIG, runtime));
    if (!allowed || config.modelKey || config.providerType) {
      throw new Error("This submission ID requires the original onboarding access settings.");
    }
    if (config.collaborativeMode) {
      throw new Error(
        `${personalRuntimeName(config)} can't run a team session. Change the request, then start it.`,
      );
    }
  } else if (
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
