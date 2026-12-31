/**
 * Interactive screens of connectors (MCP Apps), for the app's own windows. The page itself
 * never reaches these: the conversation passes on what it checked.
 */
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import {
  CONNECTOR_SCREEN_IPC_CHANNELS,
  CONNECTOR_SCREEN_LIMITS,
} from "../../shared/connector-screens";
import type { ConnectorScreenService } from "../connector-screens/ConnectorScreenService";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { validateInput } from "../utils/validation";

const Screen = z.object({ taskId: z.string().uuid(), screenId: z.string().uuid() });
const fits = (bytes: number) => (value: unknown) =>
  Buffer.byteLength(JSON.stringify(value) ?? "", "utf8") <= bytes;

const ScreenSchema = Screen.strict();
const CallToolSchema = Screen.extend({
  name: z.string().min(1).max(200),
  arguments: z
    .record(z.string(), z.unknown())
    .refine(fits(CONNECTOR_SCREEN_LIMITS.toolArgumentBytes), "The arguments are too large"),
  clicked: z.boolean(),
}).strict();
const AnswerCallSchema = Screen.extend({
  requestId: z.string().uuid(),
  allowed: z.boolean(),
}).strict();
const ViewStateSchema = Screen.extend({
  /** The page's state as JSON text, or null to forget it. */
  state: z.string().max(CONNECTOR_SCREEN_LIMITS.viewStateBytes).nullable(),
}).strict();
const ModelContextSchema = Screen.extend({
  content: z.array(z.unknown()).max(50).optional(),
  structuredContent: z.unknown().optional(),
})
  .strict()
  .refine(fits(CONNECTOR_SCREEN_LIMITS.toolArgumentBytes), "The report is too large");

export function setupConnectorScreenHandlers(deps: {
  service: ConnectorScreenService;
  /** Checks that the window may see, or act in, the conversation. */
  authorizeTask: (
    event: IpcMainInvokeEvent,
    taskId: string,
    capability: "view" | "contribute",
  ) => void | Promise<unknown>;
}): void {
  const { service } = deps;
  const channels = CONNECTOR_SCREEN_IPC_CHANNELS;
  const handle = <T extends { taskId: string }, R>(
    channel: string,
    schema: z.ZodType<T>,
    capability: "view" | "contribute",
    run: (input: T) => Promise<R>,
  ) => {
    rateLimiter.configure(channel, RATE_LIMIT_CONFIGS.frequent);
    ipcMain.handle(channel, async (event, raw: unknown) => {
      if (!event.senderFrame || event.senderFrame.parent !== null)
        throw new Error("Connector screens are only available to the app window");
      if (!rateLimiter.check(channel)) throw new Error("Rate limit exceeded. Try again shortly.");
      const input = validateInput(schema, raw, "connector screen request");
      await deps.authorizeTask(event, input.taskId, capability);
      return run(input);
    });
  };

  handle(channels.LOAD, ScreenSchema, "view", (input) =>
    service.load(input.taskId, input.screenId),
  );
  handle(channels.LIST_TOOLS, ScreenSchema, "view", (input) =>
    service.listTools(input.taskId, input.screenId),
  );
  handle(channels.CALL_TOOL, CallToolSchema, "contribute", (input) => service.callTool(input));
  handle(channels.ANSWER_CALL, AnswerCallSchema, "contribute", (input) => service.answer(input));
  handle(channels.SAVE_VIEW_STATE, ViewStateSchema, "contribute", (input) =>
    service.saveViewState(input.taskId, input.screenId, input.state),
  );
  handle(channels.SAVE_MODEL_CONTEXT, ModelContextSchema, "contribute", (input) =>
    service.saveModelContext(input.taskId, input.screenId, {
      content: input.content,
      structuredContent: input.structuredContent,
    }),
  );
}
