import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import {
  SIDEBAR_ICONS_MAX_ITEMS,
  SIDEBAR_ICONS_PICK_CHANNEL,
  type SidebarIconPicks,
} from "../../shared/sidebar-icons";
import { isClaudeCodeRuntime } from "../../shared/claude-code-runtime";
import type { Task, Workspace } from "../../shared/types";
import {
  pickSidebarIcons,
  type SidebarIconGroup,
  type SidebarIconItem,
} from "../agent/sidebar-icon-picker";
import { createLogger } from "../utils/logger";
import { validateInput } from "../utils/validation";

const logger = createLogger("SidebarIcons");

const IdListSchema = z.array(z.string().min(1).max(200)).max(SIDEBAR_ICONS_MAX_ITEMS);
const RequestSchema = z.object({ taskIds: IdListSchema, workspaceIds: IdListSchema }).strict();

type Model = Pick<SidebarIconGroup, "provider" | "model"> & { key: string };

export interface SidebarIconHandlerDeps {
  findTask: (id: string) => Promise<Task | undefined>;
  findWorkspace: (id: string) => Promise<Workspace | undefined>;
  /** The small model for a session, or for a project when no task is given. */
  resolveModel: (task?: Task) => Promise<Model>;
  assertTrustedSender: (event: IpcMainInvokeEvent) => void;
  checkRateLimit: (channel: string) => void;
}

/**
 * A session's title goes only to the provider that session already uses, so one kept on a
 * local model stays there. Sessions that share a model share one call.
 */
export async function handleSidebarIconPick(
  deps: Pick<SidebarIconHandlerDeps, "findTask" | "findWorkspace" | "resolveModel">,
  raw: unknown,
): Promise<SidebarIconPicks> {
  const request = validateInput(RequestSchema, raw, "sidebar icon request");
  const groups = new Map<string, SidebarIconGroup>();
  const add = async (item: SidebarIconItem, task?: Task) => {
    try {
      const { key, provider, model } = await deps.resolveModel(task);
      const group = groups.get(key) ?? { provider, model, items: [] };
      group.items.push(item);
      groups.set(key, group);
    } catch (error) {
      // No model set up for it: the strip keeps its stand-in icon.
      logger.debug("No model to pick a sidebar icon with:", error);
    }
  };
  for (const id of new Set(request.workspaceIds)) {
    const workspace = await deps.findWorkspace(id);
    if (workspace) await add({ id, name: workspace.name });
  }
  for (const id of new Set(request.taskIds)) {
    const task = await deps.findTask(id);
    // A Claude Code session uses none of CoWork's providers, so its title goes to none of them.
    if (task && !isClaudeCodeRuntime(task.agentConfig)) await add({ id, name: task.title }, task);
  }
  return pickSidebarIcons([...groups.values()]);
}

export function setupSidebarIconHandlers(deps: SidebarIconHandlerDeps): void {
  ipcMain.handle(SIDEBAR_ICONS_PICK_CHANNEL, (event, raw: unknown) => {
    deps.assertTrustedSender(event);
    deps.checkRateLimit(SIDEBAR_ICONS_PICK_CHANNEL);
    return handleSidebarIconPick(deps, raw);
  });
}
