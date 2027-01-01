import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import {
  USAGE_LIMIT_CHANNELS as C,
  USAGE_LIMIT_EVENT,
  type ModelAnswer,
  type OtherFailure,
  type UsageLimitHit,
  type UsageLimitState,
} from "../../shared/usage-limit-wait";
import type { AgentDaemon } from "../agent/daemon";
import { setUsageLimitService, UsageLimitService } from "../agent/usage-limit-service";
import type { SecureSettingsRepository } from "../database/SecureSettingsRepository";
import { askWatchedSession, watchedSession } from "../git/pull-request-watch-session";
import type { NotificationService } from "../notifications";
import { eventFields } from "../notifications/completion-alerts";
import { classifyRunOutcome } from "../../shared/run-outcome";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { UUIDSchema, validateInput } from "../utils/validation";
import { sendToSessionViews } from "../windows/session-windows";

const CATEGORY = "usage-limits";

const taskSchema = z.object({ taskId: UUIDSchema }).strict();
const waitSchema = z
  .object({ taskId: UUIDSchema, at: z.number().int().positive().optional() })
  .strict();
const alwaysSchema = z.object({ always: z.boolean() }).strict();

/** Continuing sessions after a usage limit is the owner's choice, from the app's own window. */
export function setupUsageLimitHandlers(deps: {
  agentDaemon: AgentDaemon;
  settings: SecureSettingsRepository;
  getNotifications: () => Pick<NotificationService, "add"> | null;
  getMainWindow: () => BrowserWindow | null;
  isOwner(event: IpcMainInvokeEvent): boolean;
  readClaudeCodeFigures?(): Promise<unknown>;
  authorizeTask(
    event: IpcMainInvokeEvent,
    taskId: string,
    capability: "view" | "manage",
  ): Promise<unknown>;
}): UsageLimitService {
  const { agentDaemon, settings } = deps;
  const service = new UsageLimitService({
    load: () => settings.load<UsageLimitState>(CATEGORY),
    save: (value) => settings.save(CATEGORY, value),
    // A sub-agent answers to its parent session, which is the one that goes on.
    session: (taskId) =>
      agentDaemon.getTask(taskId)?.parentTaskId ? null : watchedSession(agentDaemon, taskId),
    finished: (taskId) => {
      const task = agentDaemon.getTask(taskId);
      return !!task && classifyRunOutcome(task).successful;
    },
    continue: (taskId, message, messageId) =>
      askWatchedSession(agentDaemon, taskId, message, messageId, {
        senderLabel: "Usage limit",
        notificationKind: "usage_limit",
      }),
    tell: async (taskId, notice) => {
      const workspaceId = agentDaemon.getTask(taskId)?.workspaceId;
      await deps.getNotifications()?.add({
        type: "warning",
        ...notice,
        taskId,
        ...(workspaceId ? { workspaceId } : {}),
        desktopAlert: true,
      });
    },
    changed: (state) => {
      sendToSessionViews(deps.getMainWindow(), C.CHANGED, state);
    },
    readClaudeCodeFigures: deps.readClaudeCodeFigures,
  });

  function handle(channel: string, perform: (event: IpcMainInvokeEvent, raw: unknown) => unknown) {
    rateLimiter.configure(
      channel,
      channel === C.GET ? RATE_LIMIT_CONFIGS.frequent : RATE_LIMIT_CONFIGS.standard,
    );
    ipcMain.handle(channel, async (event, raw: unknown) => {
      if (!deps.isOwner(event)) throw new Error("Open this in the owner's desktop app.");
      if (!rateLimiter.check(channel)) throw new Error("Wait a moment, then try again.");
      return perform(event, raw);
    });
  }
  handle(C.GET, () => service.state());
  handle(C.WAIT, async (event, raw) => {
    const { taskId, at } = validateInput(waitSchema, raw, "usage limit wait");
    await deps.authorizeTask(event, taskId, "manage");
    return service.wait(taskId, at);
  });
  handle(C.CANCEL, async (event, raw) => {
    const { taskId } = validateInput(taskSchema, raw, "usage limit wait");
    await deps.authorizeTask(event, taskId, "manage");
    return service.cancel(taskId);
  });
  handle(C.SET_ALWAYS, (_event, raw) =>
    service.setAlways(validateInput(alwaysSchema, raw, "usage limit setting").always),
  );
  agentDaemon.on(
    USAGE_LIMIT_EVENT,
    (taskId: string, hit: UsageLimitHit | OtherFailure | ModelAnswer | null) =>
      service.report(taskId, hit),
  );
  for (const name of ["task_completed", "follow_up_completed"])
    agentDaemon.on(name, (event: unknown) => service.ended(eventFields(event).taskId));
  setUsageLimitService(service);
  service.start();
  return service;
}
