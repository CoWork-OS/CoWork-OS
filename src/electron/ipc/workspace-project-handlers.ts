/**
 * Workspace project IPC handlers. Requests come from the renderer (a web context), so their
 * shape is checked here; the service and its storage units check everything that depends on
 * stored state (the workspace, the latest plan revision, a run already going).
 */
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { IPC_CHANNELS } from "../../shared/types";
import {
  projectDeliverySchema,
  projectFilePathSchema,
  SHA256_PATTERN,
} from "../../shared/project-delivery";
import {
  PROJECT_CONSTRAINTS_MAX,
  PROJECT_GOAL_MAX,
  PROJECT_MAX_DUE_AT,
  PROJECT_MAX_TASKS,
  PROJECT_NAME_MAX,
  PROJECT_TASK_KEY_PATTERN,
  PROJECT_TASK_TEXT_MAX,
  PROJECT_TASK_TITLE_MAX,
} from "../../shared/workspace-project";
import type { WorkspaceProjectService } from "../projects/WorkspaceProjectService";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { validateInput } from "../utils/validation";

const WorkspaceIdSchema = z.string().trim().min(1).max(256);
const ProjectIdSchema = z.string().uuid();

const EnableSchema = z
  .object({
    workspaceId: WorkspaceIdSchema,
    name: z.string().trim().min(1).max(PROJECT_NAME_MAX),
    goal: z.string().trim().min(1).max(PROJECT_GOAL_MAX),
    dueAt: z.number().int().positive().max(PROJECT_MAX_DUE_AT).nullable().optional(),
  })
  .strict();

const PlanTaskSchema = z
  .object({
    key: z.string().regex(PROJECT_TASK_KEY_PATTERN),
    title: z.string().trim().min(1).max(PROJECT_TASK_TITLE_MAX),
    instructions: z.string().trim().min(1).max(PROJECT_TASK_TEXT_MAX),
    output: z.string().trim().min(1).max(PROJECT_TASK_TEXT_MAX),
    delivery: projectDeliverySchema,
    check: z.string().trim().min(1).max(PROJECT_TASK_TEXT_MAX),
    dependsOn: z.array(z.string().regex(PROJECT_TASK_KEY_PATTERN)).max(PROJECT_MAX_TASKS),
  })
  .strict();

const SavePlanSchema = z
  .object({
    projectId: ProjectIdSchema,
    baseRevision: z.number().int().min(0).max(1_000_000),
    goal: z.string().trim().min(1).max(PROJECT_GOAL_MAX).optional(),
    constraints: z.string().trim().max(PROJECT_CONSTRAINTS_MAX).optional(),
    tasks: z.array(PlanTaskSchema).min(1).max(PROJECT_MAX_TASKS),
  })
  .strict();

const StartSchema = z
  .object({
    projectId: ProjectIdSchema,
    planId: z.string().uuid(),
    requestId: z.string().uuid(),
  })
  .strict();

const DigestSchema = z.string().regex(SHA256_PATTERN);
const RevisionSchema = z
  .object({
    projectId: ProjectIdSchema,
    runId: z.string().uuid(),
    taskKey: z.string().regex(PROJECT_TASK_KEY_PATTERN),
    taskId: z.string().uuid(),
    artifactId: z.string().min(1).max(256),
    path: projectFilePathSchema,
    sha256: DigestSchema,
  })
  .strict();
const PreviewSchema = RevisionSchema.extend({ reviewSha256: DigestSchema.optional() });
const AcceptSchema = RevisionSchema.extend({
  reviewId: z.string().uuid(),
  reviewedSha256: DigestSchema,
});

export function setupWorkspaceProjectHandlers(deps: {
  service: WorkspaceProjectService;
  /** Projects start work in a local folder: only the main desktop window and its person. */
  requireLocalWindow: (event: IpcMainInvokeEvent) => void;
}): void {
  const { service } = deps;
  // The project screen refreshes its overview like a status check; Start creates tasks.
  rateLimiter.configure(IPC_CHANNELS.WORKSPACE_PROJECT_GET, RATE_LIMIT_CONFIGS.frequent);
  rateLimiter.configure(IPC_CHANNELS.WORKSPACE_PROJECT_OVERVIEW, RATE_LIMIT_CONFIGS.frequent);
  rateLimiter.configure(IPC_CHANNELS.WORKSPACE_PROJECT_START, RATE_LIMIT_CONFIGS.expensive);
  rateLimiter.configure(IPC_CHANNELS.WORKSPACE_PROJECT_PREVIEW, RATE_LIMIT_CONFIGS.expensive);
  rateLimiter.configure(IPC_CHANNELS.WORKSPACE_PROJECT_ACCEPT, RATE_LIMIT_CONFIGS.expensive);
  const admit = (event: IpcMainInvokeEvent, channel: string) => {
    if (!rateLimiter.check(channel)) {
      const resetSec = Math.ceil(rateLimiter.getResetTime(channel) / 1000);
      throw new Error(`Rate limit exceeded. Try again in ${resetSec} seconds.`);
    }
    deps.requireLocalWindow(event);
  };

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_PROJECT_GET, async (event, input: unknown) => {
    admit(event, IPC_CHANNELS.WORKSPACE_PROJECT_GET);
    return await service.getForWorkspace(validateInput(WorkspaceIdSchema, input, "workspace ID"));
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_PROJECT_ENABLE, async (event, input: unknown) => {
    admit(event, IPC_CHANNELS.WORKSPACE_PROJECT_ENABLE);
    return await service.enable(validateInput(EnableSchema, input, "project"));
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_PROJECT_SAVE_PLAN, async (event, input: unknown) => {
    admit(event, IPC_CHANNELS.WORKSPACE_PROJECT_SAVE_PLAN);
    return await service.savePlan(validateInput(SavePlanSchema, input, "project plan"));
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_PROJECT_START, async (event, input: unknown) => {
    admit(event, IPC_CHANNELS.WORKSPACE_PROJECT_START);
    return await service.start(validateInput(StartSchema, input, "project start"));
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_PROJECT_PREVIEW, async (event, input: unknown) => {
    admit(event, IPC_CHANNELS.WORKSPACE_PROJECT_PREVIEW);
    return await service.preview(validateInput(PreviewSchema, input, "project file"));
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_PROJECT_ACCEPT, async (event, input: unknown) => {
    admit(event, IPC_CHANNELS.WORKSPACE_PROJECT_ACCEPT);
    return await service.accept(validateInput(AcceptSchema, input, "reviewed project file"));
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_PROJECT_STOP, async (event, input: unknown) => {
    admit(event, IPC_CHANNELS.WORKSPACE_PROJECT_STOP);
    return await service.stop(validateInput(ProjectIdSchema, input, "project ID"));
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_PROJECT_OVERVIEW, async (event, input: unknown) => {
    admit(event, IPC_CHANNELS.WORKSPACE_PROJECT_OVERVIEW);
    return await service.overview(validateInput(ProjectIdSchema, input, "project ID"));
  });
}
