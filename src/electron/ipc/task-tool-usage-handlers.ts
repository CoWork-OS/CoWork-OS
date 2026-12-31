import { ipcMain } from "electron";
import { z } from "zod";
import type { EarlierToolUsage } from "../../shared/task-tool-usage";
import { IPC_CHANNELS, type TaskTimelinePageCursor } from "../../shared/types";
import type { TaskEventRepository } from "../database/repositories";
import type { PrincipalCapabilityMiddleware } from "../security/PrincipalCapabilityMiddleware";
import { validateInput } from "../utils/validation";
import { createTaskReadHandler } from "./task-read-authorization";

const RequestSchema = z.object({
  taskId: z.string().min(1).max(256),
  before: z.object({
    order: z.number().finite(),
    timestamp: z.number().finite(),
    id: z.string().max(256).optional(),
  }),
});

/** What a session did before the part of its history that the window holds. */
export function registerTaskToolUsageHandlers(
  authorization: Pick<PrincipalCapabilityMiddleware, "principalForClient" | "authorizeTaskRead">,
  events: Pick<TaskEventRepository, "findToolUsageBefore">,
): void {
  ipcMain.handle(
    IPC_CHANNELS.TASK_EARLIER_TOOL_USAGE,
    createTaskReadHandler(authorization, (_event, raw: unknown): EarlierToolUsage => {
      const { taskId, before } = validateInput(RequestSchema, raw, "tool usage request");
      return events.findToolUsageBefore(taskId, before as TaskTimelinePageCursor);
    }),
  );
}
