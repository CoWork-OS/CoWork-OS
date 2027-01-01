import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { PROJECT_APP_CHANNELS, type ProjectApp } from "../../shared/project-app";
import type { LocalPreviewProcessInfo } from "../../shared/local-preview";
import type { Task, Workspace } from "../../shared/types";
import type { AgentDaemon } from "../agent/daemon";
import type { LocalPreviewProcessService } from "../preview/LocalPreviewProcessService";
import { resolvePreviewCheckout, resolvePreviewFolder } from "../preview/preview-checkout";
import { findProjectApps, type FoundApp } from "../preview/project-apps";
import { shellPath } from "../preview/shell-path";
import { UUIDSchema, validateInput } from "../utils/validation";

const findSchema = z.object({ taskId: UUIDSchema }).strict();
const runSchema = findSchema
  .extend({
    folder: z.string().max(1024),
    install: z.boolean().optional(),
    replace: z.boolean().optional(),
  })
  .strict();

const active = (info: LocalPreviewProcessInfo) =>
  info.status === "starting" || info.status === "ready";

/**
 * The Run button. The window names a folder this found itself, never a command: what runs is the
 * project's own `dev` or `start` script, as if the person had typed it in their terminal, so the
 * same access profile decides. Only the owner has it; a guest reaches neither channel.
 */
export function setupProjectAppHandlers(deps: {
  agentDaemon: AgentDaemon;
  previews: LocalPreviewProcessService;
  isOwner(event: IpcMainInvokeEvent): boolean;
  authorizeTask(
    event: IpcMainInvokeEvent,
    taskId: string,
    capability: "view" | "contribute",
  ): Promise<unknown>;
  findTask(taskId: string): Promise<Task | undefined | null>;
  findWorkspace(workspaceId: string): Promise<Workspace | undefined | null>;
  assertShellAllowed(workspace: Workspace, task: Task): void;
}) {
  async function open(
    event: IpcMainInvokeEvent,
    taskId: string,
    capability: "view" | "contribute",
  ) {
    if (!deps.isOwner(event)) throw new Error("Only the owner can run this project's app.");
    await deps.authorizeTask(event, taskId, capability);
    const task = await deps.findTask(taskId);
    const workspace = task && (await deps.findWorkspace(task.workspaceId));
    if (!task || !workspace) throw new Error("This session's project is unavailable.");
    deps.assertShellAllowed(workspace, task);
    return { task, workspace };
  }

  /** A preview of another session, from this very folder. */
  const elsewhere = (app: FoundApp, task: Task) =>
    deps.previews
      .list(task.workspaceId)
      .find((info) => active(info) && info.taskId !== task.id && info.workingDirectory === app.cwd);

  ipcMain.handle(PROJECT_APP_CHANNELS.FIND, async (event, raw: unknown): Promise<ProjectApp[]> => {
    const { taskId } = validateInput(findSchema, raw, "project app");
    const { task, workspace } = await open(event, taskId, "view");
    const { root } = await resolvePreviewFolder(deps.agentDaemon, workspace, task);
    const apps = await findProjectApps(deps.agentDaemon, task.id, root);
    return Promise.all(
      apps.map(async (app) => {
        const other = elsewhere(app, task);
        return {
          folder: app.folder,
          name: app.name,
          command: app.command,
          ...(app.needsInstall ? { install: `${app.manager} install` } : {}),
          ...(other
            ? { runningIn: (await deps.findTask(other.taskId))?.title || "another session" }
            : {}),
        };
      }),
    );
  });

  ipcMain.handle(PROJECT_APP_CHANNELS.RUN, async (event, raw: unknown) => {
    const request = validateInput(runSchema, raw, "project app");
    const { task, workspace } = await open(event, request.taskId, "contribute");
    const { root } = await resolvePreviewFolder(deps.agentDaemon, workspace, task);
    const app = (await findProjectApps(deps.agentDaemon, task.id, root)).find(
      (found) => found.folder === request.folder,
    );
    if (!app) throw new Error("This folder no longer has an app to run.");
    const other = elsewhere(app, task);
    if (other) {
      if (!request.replace) throw new Error("Another session already runs this app.");
      await deps.previews.stop(other.id);
    }
    // An app runs also where its source can't be confirmed. Only a visual check needs that.
    const source = await resolvePreviewCheckout(deps.agentDaemon, workspace, task, app.cwd).catch(
      () => resolvePreviewFolder(deps.agentDaemon, workspace, task, app.cwd),
    );
    return deps.previews.start({
      taskId: task.id,
      workspaceId: workspace.id,
      templateId: app.templateId,
      workspacePath: source.root,
      workingDirectory: source.cwd,
      checkoutKey: source.contentKey,
      branch: source.branch,
      launch: {
        executable: app.manager,
        args: app.args,
        label: app.command,
        path: await shellPath(),
        ...(request.install ? { installArgs: app.installArgs } : {}),
      },
    });
  });
}
