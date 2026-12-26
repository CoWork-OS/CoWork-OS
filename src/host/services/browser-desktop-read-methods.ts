import type { ExecutionEnvironmentSelection } from "../../shared/execution-environment";
import { taskRunSummaryFields } from "../../shared/run-outcome-presentation";
import type { Task, Workspace } from "../../shared/types";
import { isTempWorkspaceId } from "../../shared/types";
import { WebApplicationError, type WebRpcMethod } from "../web/WebApplication";

export interface BrowserDesktopReadSources {
  listWorkspaces: () => Promise<Workspace[]>;
  resolveWorkspace: (id: string) => Promise<Workspace | null>;
  getTask: (id: string) => Promise<Task | null>;
}

/** The shared renderer needs a few complete, policy-scoped host records. */
export function createBrowserDesktopReadMethods(
  sources: BrowserDesktopReadSources,
): Record<string, WebRpcMethod> {
  return {
    "desktop.workspace.list": {
      capability: "workspaces.read",
      handler: async () => {
        const raw = await sources.listWorkspaces();
        const resolved = await Promise.all(
          raw
            .filter((workspace) => !workspace.isTemp && !isTempWorkspaceId(workspace.id))
            .map((workspace) => sources.resolveWorkspace(workspace.id)),
        );
        return {
          workspaces: resolved
            .filter((workspace): workspace is Workspace => Boolean(workspace?.permissions.read))
            .map(toBrowserWorkspace),
        };
      },
    },
    "desktop.task.get": {
      capability: "tasks.read",
      validateParams: parseTaskId,
      handler: async (_context, params) => {
        const task = await sources.getTask((params as { taskId: string }).taskId);
        if (!task) return { task: null };
        const workspace = await sources.resolveWorkspace(task.workspaceId);
        if (!workspace?.permissions.read || workspace.isTemp || isTempWorkspaceId(workspace.id)) {
          throw new WebApplicationError("FORBIDDEN", "Task is unavailable.", 403);
        }
        return { task: toBrowserTask(task) };
      },
    },
  };
}

function parseTaskId(value: unknown): { taskId: string } {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    typeof (value as Record<string, unknown>).taskId !== "string" ||
    !/^[A-Za-z0-9._:-]{1,128}$/.test((value as { taskId: string }).taskId)
  ) {
    throw new WebApplicationError("INVALID_REQUEST", "Invalid task identifier.", 400);
  }
  return { taskId: (value as { taskId: string }).taskId };
}

export function toBrowserWorkspace(workspace: Workspace): Workspace {
  const permissions = workspace.permissions;
  return {
    id: workspace.id,
    name: workspace.name,
    path: workspace.path,
    createdAt: workspace.createdAt,
    lastUsedAt: workspace.lastUsedAt,
    permissions: {
      read: permissions.read === true,
      write: permissions.write === true,
      delete: permissions.delete === true,
      network: permissions.network === true,
      shell: permissions.shell === true,
      accessProfileId: permissions.accessProfileId,
      accessProfileUnavailable: permissions.accessProfileUnavailable,
      accessProfileScoped: permissions.accessProfileScoped,
      accessFilesystemScoped: permissions.accessFilesystemScoped,
    },
  };
}

export function toBrowserTask(task: Task): Task {
  if (typeof task.prompt !== "string" || task.prompt.length > 256 * 1024) {
    throw new WebApplicationError(
      "INVALID_REQUEST",
      "Task prompt is too large for this view.",
      413,
    );
  }
  return {
    id: task.id,
    title: task.title,
    prompt: task.prompt,
    status: task.status,
    ...taskRunSummaryFields(task),
    workspaceId: task.workspaceId,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    completedAt: task.completedAt,
    error: task.error,
    resultSummary: task.resultSummary,
    source: task.source,
    pinned: task.pinned,
    parentTaskId: task.parentTaskId,
    agentType: task.agentType,
    assignedAgentRoleId: task.assignedAgentRoleId,
    boardColumn: task.boardColumn,
    priority: task.priority,
    labels: task.labels,
    dueDate: task.dueDate,
    sessionId: task.sessionId,
    sessionArchived: task.sessionArchived,
    semanticSummary: task.semanticSummary,
    bestKnownOutcome: task.bestKnownOutcome,
    // The shared task composer must show the task's actual access boundary.
    // The bot view and its computer panel need to know what they show. Expose only those, not
    // the full agent configuration.
    agentConfig: toBrowserAgentConfig(task.agentConfig),
  };
}

function toBrowserAgentConfig(config: Task["agentConfig"]): Task["agentConfig"] {
  const selection = config?.executionEnvironment;
  const binding = config?.executionEnvironmentBinding;
  if (!config?.accessProfileId && !config?.botConversation && !selection && !binding) {
    return undefined;
  }
  const pick = (value: ExecutionEnvironmentSelection): ExecutionEnvironmentSelection => ({
    backend: value.backend,
    lifetime: value.lifetime,
    inputPaths: [],
    outputPaths: [],
  });
  return {
    ...(config.accessProfileId ? { accessProfileId: config.accessProfileId } : {}),
    ...(config.botConversation ? { botConversation: true } : {}),
    ...(config.botConversation && config.botTeamId ? { botTeamId: config.botTeamId } : {}),
    ...(selection ? { executionEnvironment: pick(selection) } : {}),
    ...(binding
      ? {
          executionEnvironmentBinding: {
            version: binding.version,
            id: binding.id,
            generation: binding.generation,
            taskId: binding.taskId,
            workspaceId: binding.workspaceId,
            selection: pick(binding.selection),
            // The host's own name for the computer stays on the host.
            resourceId: "",
            owned: binding.owned,
            os: binding.os,
            cwd: binding.cwd,
            state: binding.state,
            exported: [],
            error: binding.error,
            createdAt: binding.createdAt,
          },
        }
      : {}),
  };
}
