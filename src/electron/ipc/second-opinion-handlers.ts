/**
 * The window's side of second opinions: look at what would be sent, start, list, stop, and take
 * points back to the session. Only the app's own window may ask, because a review sends the
 * session's work to a model provider and sending points back starts a turn.
 */
import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { CLAUDE_CODE_MODELS, LLM_PROVIDER_TYPES } from "../../shared/types";
import {
  SECOND_OPINION_IPC_CHANNELS,
  SECOND_OPINION_QUESTION_MAX,
} from "../../shared/second-opinion";
import type { SecondOpinionService } from "../agent/second-opinion/service";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { validateInput } from "../utils/validation";
import { isMainWindowSender } from "./claude-code-handlers";

const eventIdSchema = z.string().trim().min(1).max(200);
const labelSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\p{Cc}]+$/u);
const previewSchema = z.object({ taskId: z.string().uuid(), eventId: eventIdSchema }).strict();
const startSchema = z
  .object({
    taskId: z.string().uuid(),
    eventId: eventIdSchema,
    question: z.string().trim().max(SECOND_OPINION_QUESTION_MAX).optional(),
    patch: z
      .object({
        revision: z.string().regex(/^[a-f0-9]{64}$/),
        paths: z.array(z.string().min(1).max(4000)).min(1).max(40),
        includeCheck: z.boolean(),
      })
      .strict()
      .optional(),
    reviewer: z.union([
      z
        .object({
          label: labelSchema,
          providerType: z.enum(LLM_PROVIDER_TYPES),
          modelKey: z.string().trim().min(1).max(200),
        })
        .strict(),
      z
        .object({
          label: labelSchema,
          runtime: z.literal("claude-code"),
          modelKey: z.enum(CLAUDE_CODE_MODELS),
        })
        .strict(),
    ]),
  })
  .strict();
const listSchema = z.object({ taskId: z.string().uuid() }).strict();
const stopSchema = z.object({ id: z.string().uuid() }).strict();
const sendSchema = z
  .object({
    id: z.string().uuid(),
    points: z.array(z.number().int().min(1).max(99)).min(1).max(99),
  })
  .strict();

export function setupSecondOpinionHandlers(deps: {
  getMainWindow: () => BrowserWindow | null;
  /** Refuses a window that is bound to someone who may not manage this session. */
  authorizeTask: (event: IpcMainInvokeEvent, taskId: string) => Promise<unknown>;
  service: () => Pick<
    SecondOpinionService,
    "preview" | "start" | "list" | "sessionOf" | "stop" | "send"
  >;
}): void {
  const handle = <T>(
    channel: string,
    rate: (typeof RATE_LIMIT_CONFIGS)[keyof typeof RATE_LIMIT_CONFIGS],
    action: (raw: unknown, event: IpcMainInvokeEvent) => Promise<T>,
  ) => {
    rateLimiter.configure(channel, rate);
    ipcMain.handle(channel, async (event: IpcMainInvokeEvent, raw: unknown) => {
      if (!isMainWindowSender(event, deps.getMainWindow())) {
        throw new Error("Second opinions work only in the main window.");
      }
      if (!rateLimiter.check(channel)) throw new Error("Rate limit exceeded. Try again shortly.");
      return action(raw, event);
    });
  };

  handle(SECOND_OPINION_IPC_CHANNELS.PREVIEW, RATE_LIMIT_CONFIGS.standard, async (raw, event) => {
    const input = validateInput(previewSchema, raw, "second opinion preview");
    await deps.authorizeTask(event, input.taskId);
    return deps.service().preview(input.taskId, input.eventId);
  });
  handle(SECOND_OPINION_IPC_CHANNELS.START, RATE_LIMIT_CONFIGS.expensive, async (raw, event) => {
    const input = validateInput(startSchema, raw, "second opinion");
    await deps.authorizeTask(event, input.taskId);
    return deps.service().start(input, { fromMainWindow: true });
  });
  handle(SECOND_OPINION_IPC_CHANNELS.LIST, RATE_LIMIT_CONFIGS.frequent, async (raw, event) => {
    const input = validateInput(listSchema, raw, "second opinion list");
    await deps.authorizeTask(event, input.taskId);
    return deps.service().list(input.taskId);
  });
  handle(SECOND_OPINION_IPC_CHANNELS.STOP, RATE_LIMIT_CONFIGS.expensive, async (raw, event) => {
    const input = validateInput(stopSchema, raw, "second opinion stop");
    await deps.authorizeTask(event, deps.service().sessionOf(input.id));
    await deps.service().stop(input.id);
  });
  handle(SECOND_OPINION_IPC_CHANNELS.SEND, RATE_LIMIT_CONFIGS.expensive, async (raw, event) => {
    const input = validateInput(sendSchema, raw, "second opinion points");
    await deps.authorizeTask(event, deps.service().sessionOf(input.id));
    await deps.service().send(input, { fromMainWindow: true });
  });
}
