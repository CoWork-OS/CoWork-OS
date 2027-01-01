import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import type {
  DeleteQueuedTaskInput,
  EditQueuedTaskInput,
  HoldQueuedTaskInput,
  QueuedTaskInput,
} from "../../shared/queued-task-input";
import { IPC_CHANNELS } from "../../shared/types";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { EditQueuedTaskInputSchema, validateInput } from "../utils/validation";

const DeleteQueuedTaskInputSchema = EditQueuedTaskInputSchema.omit({
  message: true,
  editId: true,
}).extend({
  kind: z.literal("follow_up"),
});

const HoldQueuedTaskInputSchema = EditQueuedTaskInputSchema.pick({
  taskId: true,
  id: true,
  kind: true,
})
  .extend({ editId: z.string().uuid(), hold: z.boolean() })
  .strict();

export function registerQueuedInputHandlers(deps: {
  checkRateLimit: (channel: string) => void;
  authorize: (event: IpcMainInvokeEvent, taskId: string) => Promise<void>;
  edit: (input: EditQueuedTaskInput) => Promise<QueuedTaskInput>;
  delete: (input: DeleteQueuedTaskInput) => Promise<void>;
  hold: (input: HoldQueuedTaskInput) => void;
}): void {
  rateLimiter.configure(IPC_CHANNELS.TASK_EDIT_QUEUED_INPUT, RATE_LIMIT_CONFIGS.limited);
  rateLimiter.configure(IPC_CHANNELS.TASK_DELETE_QUEUED_INPUT, RATE_LIMIT_CONFIGS.limited);
  rateLimiter.configure(IPC_CHANNELS.TASK_HOLD_QUEUED_INPUT, RATE_LIMIT_CONFIGS.frequent);
  ipcMain.handle(IPC_CHANNELS.TASK_HOLD_QUEUED_INPUT, async (event, data) => {
    deps.checkRateLimit(IPC_CHANNELS.TASK_HOLD_QUEUED_INPUT);
    const input = validateInput(HoldQueuedTaskInputSchema, data, "queued message hold");
    await deps.authorize(event, input.taskId);
    deps.hold(input);
  });
  ipcMain.handle(IPC_CHANNELS.TASK_EDIT_QUEUED_INPUT, async (event, data) => {
    deps.checkRateLimit(IPC_CHANNELS.TASK_EDIT_QUEUED_INPUT);
    const input = validateInput(EditQueuedTaskInputSchema, data, "queued message edit");
    await deps.authorize(event, input.taskId);
    return deps.edit(input);
  });
  ipcMain.handle(IPC_CHANNELS.TASK_DELETE_QUEUED_INPUT, async (event, data) => {
    deps.checkRateLimit(IPC_CHANNELS.TASK_DELETE_QUEUED_INPUT);
    const input = validateInput(DeleteQueuedTaskInputSchema, data, "queued message deletion");
    await deps.authorize(event, input.taskId);
    return deps.delete(input);
  });
}
