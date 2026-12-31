/**
 * Creates and starts a session the person asked for: from the message box (TASK_CREATE) or by
 * adding an agent to a film in the Studio. Both take this one path, so access, admission, the
 * model check and the limits are the same.
 */
import type { z } from "zod";
import { normalizeBotConversationAgentConfig } from "../../shared/bot-conversation-config";
import { getConnectedAgentRuntime, isPersonalRuntime } from "../../shared/connected-agents";
import { isTempWorkspaceId, type AgentConfig, type Task } from "../../shared/types";
import type { AgentDaemon } from "../agent/daemon";
import { claudeCodeTurnPermits } from "../agent/claude-code/provenance";
import { connectedAgentRuntime } from "../agent/connected-agents/settings";
import { LLMProviderFactory } from "../agent/llm/provider-factory";
import { resolveSelectedAgentRoleIds } from "../agents/mentions";
import type { AgentRoleRepository } from "../agents/agent-repository-facades";
import type { TaskRepository, WorkspaceRepository } from "../database/repository-facades";
import { applyDefaultAccessProfile } from "../security/access-profile-resolver";
import { PermissionSettingsManager } from "../security/permission-settings-manager";
import { createLogger } from "../utils/logger";
import type { TaskCreateSchema } from "../utils/validation";
import {
  checkComparisonAgentOptions,
  checkDraftModel,
  draftComparisonCriteria,
} from "./draft-task-launch";
import { admitFirstTask } from "./first-task-admission";

const logger = createLogger("PersonTask");

export type PersonTaskRequest = z.infer<typeof TaskCreateSchema>;

export interface PersonTaskDeps {
  tasks: Pick<TaskRepository, "create" | "createOnce">;
  workspaces: Pick<WorkspaceRepository, "findById" | "updateLastUsedAt">;
  roles: Pick<AgentRoleRepository, "findAll">;
  daemon: Pick<AgentDaemon, "startTask" | "failTask">;
  ensureWorkContext: (task: Task) => Promise<unknown>;
  scheduleTitle: (task: Task, prompt: string, agentConfig?: AgentConfig) => void;
}

export interface PersonTaskOrigin {
  /** The request came from this app's own window. Claude Code and added agents need it. */
  fromMainWindow: boolean;
  /**
   * Who wrote the prompt. Set only for text the owner typed themselves, never read from the
   * window's payload: such text may expose the admin-lane tools (Task.promptProvenance).
   */
  provenance: Pick<Task, "promptProvenance">;
  /**
   * Runs when the session exists and before its first turn begins, for a caller whose tools the
   * session needs from that turn on. When it fails, the session does not start.
   */
  onCreated?: (task: Task) => Promise<void>;
}

export type StartPersonTask = (
  validated: PersonTaskRequest,
  origin: PersonTaskOrigin,
) => Promise<Task>;

export function createPersonTaskStarter(deps: PersonTaskDeps): StartPersonTask {
  return async (validated, origin) => {
    const {
      title,
      prompt,
      workspaceId,
      budgetTokens,
      budgetCost,
      agentConfig,
      assignedAgentRoleId,
      images: validatedImages,
      generateTitle,
    } = validated;
    const botNormalizedAgentConfig = normalizeBotConversationAgentConfig(agentConfig);
    const accessProfileAgentConfig = applyDefaultAccessProfile(
      botNormalizedAgentConfig,
      PermissionSettingsManager.loadSettings(),
    );
    const normalizedAgentConfig: AgentConfig | undefined = accessProfileAgentConfig
      ? {
          ...accessProfileAgentConfig,
          ...(accessProfileAgentConfig.autonomousMode ? { allowUserInput: false } : {}),
          // A temporary session keeps nothing: no memory and no Chronicle, whatever else asked.
          ...(accessProfileAgentConfig.temporary === true
            ? { temporary: true, retainMemory: false, chronicleMode: "disabled" as const }
            : {}),
        }
      : undefined;
    const connectedAgent = getConnectedAgentRuntime(normalizedAgentConfig);
    if (normalizedAgentConfig && connectedAgent) {
      // The name and the offered choices come from the saved agent, not from the window.
      normalizedAgentConfig.externalRuntime = connectedAgentRuntime(
        connectedAgent.agentId,
        connectedAgent.options,
      );
      if (normalizedAgentConfig.compareGroupId) {
        checkComparisonAgentOptions(
          connectedAgent.options,
          normalizedAgentConfig.externalRuntime.options,
        );
      }
    }

    const mentionedAgentRoleIds = validated.agentMentions?.length
      ? resolveSelectedAgentRoleIds(
          prompt,
          validated.agentMentions,
          await deps.roles.findAll(false),
        )
      : [];
    checkDraftModel(normalizedAgentConfig);
    const taskInput: Omit<Task, "id" | "createdAt" | "updatedAt"> = {
      ...draftComparisonCriteria(normalizedAgentConfig),
      title,
      prompt,
      // Collaborative setup is prepared from the durable queue, including after a crash.
      status: normalizedAgentConfig?.collaborativeMode ? "queued" : "pending",
      workspaceId,
      budgetTokens,
      budgetCost,
      agentConfig: normalizedAgentConfig,
      assignedAgentRoleId,
      ...(mentionedAgentRoleIds.length ? { mentionedAgentRoleIds } : {}),
      ...origin.provenance,
    };
    if (validated.submissionId && !(await deps.workspaces.findById(workspaceId))) {
      throw new Error("The first task's workspace is no longer available.");
    }
    const submission = validated.submissionId
      ? await admitFirstTask(
          deps.tasks,
          validated.submissionId,
          taskInput,
          LLMProviderFactory.getConfigStatus(),
        )
      : { task: await deps.tasks.create(taskInput), created: true };
    // A reply may be lost after the durable insert. The original owner alone starts side effects.
    if (!submission.created) return submission.task;
    const task = submission.task;
    // Claude Code and other added agents start only for a person at this app's own window.
    if (origin.fromMainWindow) claudeCodeTurnPermits.permitTask(task.id);

    if (
      generateTitle &&
      !normalizedAgentConfig?.botConversation &&
      // Writing a title would send the prompt to another provider.
      !isPersonalRuntime(normalizedAgentConfig)
    ) {
      deps.scheduleTitle(task, prompt, normalizedAgentConfig);
    }

    try {
      await deps.ensureWorkContext(task);
    } catch (error) {
      logger.warn("Failed to register task WorkContext:", error);
    }

    if (!isTempWorkspaceId(workspaceId)) {
      try {
        await deps.workspaces.updateLastUsedAt(workspaceId);
      } catch (error) {
        logger.warn("Failed to update workspace last used time:", error);
      }
    }

    // Bot conversations are created as dormant chat identities. The first
    // user message starts the executor, so opening a bot never creates an
    // unsolicited assistant reply or an execution-step timeline.
    if (normalizedAgentConfig?.botConversation) {
      return task;
    }

    // A team may need asynchronous role selection and lane planning. Its queued
    // request is already durable and the daemon alone publishes the runnable team.
    if (normalizedAgentConfig?.collaborativeMode) {
      void deps.daemon.startTask(task, validatedImages).catch((error: unknown) => {
        deps.daemon.failTask(
          task.id,
          error instanceof Error ? error.message : "Failed to start team",
          {
            expectedRunId: task.runId ?? task.id,
          },
        );
      });
      return task;
    }
    try {
      if (origin.onCreated) await origin.onCreated(task);
      await deps.daemon.startTask(task, validatedImages);
    } catch (error: Any) {
      deps.daemon.failTask(task.id, error.message || "Failed to start task", {
        expectedRunId: task.runId ?? task.id,
      });
      throw new Error(
        error.message || "Failed to start task. Please check your LLM provider settings.",
      );
    }

    return task;
  };
}
