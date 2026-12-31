import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { RELATED_BRANCH_CHANNELS } from "../../shared/related-branches";
import type { AgentDaemon } from "../agent/daemon";
import type { SecureSettingsRepository } from "../database/SecureSettingsRepository";
import { RelatedBranchService, type BranchAccess } from "../git/related-branches";
import type { LocalPreviewProcessService } from "../preview/LocalPreviewProcessService";
import { UUIDSchema, validateInput } from "../utils/validation";

const primarySchema = z.object({ taskId: UUIDSchema }).strict();
const pairSchema = primarySchema.extend({ relatedTaskId: UUIDSchema });
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const linkSchema = pairSchema.extend({ revision: hash });
const checkSchema = pairSchema.extend({ binding: hash, approved: z.literal(true) });

export function setupRelatedBranchHandlers(deps: {
  agentDaemon: AgentDaemon;
  settings: SecureSettingsRepository;
  previews: LocalPreviewProcessService;
  isOwner(event: IpcMainInvokeEvent): boolean;
  authorizeTask(
    event: IpcMainInvokeEvent,
    taskId: string,
    capability: "view" | "manage",
  ): Promise<unknown>;
}) {
  const links = new RelatedBranchService(deps.agentDaemon, deps.settings, deps.previews);
  function access(event: IpcMainInvokeEvent): BranchAccess {
    if (!deps.isOwner(event)) throw new Error("Open repository checks in the desktop app.");
    return (taskId, capability) => deps.authorizeTask(event, taskId, capability);
  }
  ipcMain.handle(RELATED_BRANCH_CHANNELS.LIST, (event, raw: unknown) => {
    const { taskId } = validateInput(primarySchema, raw, "linked repositories");
    return links.list(taskId, access(event));
  });
  ipcMain.handle(RELATED_BRANCH_CHANNELS.OPTIONS, (event, raw: unknown) => {
    const { taskId } = validateInput(primarySchema, raw, "repository options");
    return links.options(taskId, access(event));
  });
  ipcMain.handle(RELATED_BRANCH_CHANNELS.LINK, (event, raw: unknown) => {
    const { taskId, relatedTaskId, revision } = validateInput(linkSchema, raw, "link repository");
    return links.link(taskId, relatedTaskId, revision, access(event));
  });
  ipcMain.handle(RELATED_BRANCH_CHANNELS.UNLINK, (event, raw: unknown) => {
    const { taskId, relatedTaskId } = validateInput(pairSchema, raw, "unlink repository");
    return links.unlink(taskId, relatedTaskId, access(event));
  });
  ipcMain.handle(RELATED_BRANCH_CHANNELS.CHECK, (event, raw: unknown) => {
    const { taskId, relatedTaskId, binding } = validateInput(checkSchema, raw, "integration test");
    return links.check(taskId, relatedTaskId, binding, access(event));
  });
}
