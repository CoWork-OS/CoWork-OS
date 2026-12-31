import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import {
  PULL_REQUEST_WATCH_CHANNELS as C,
  type PullRequestWatch,
} from "../../shared/pull-request-watch";
import type { AgentDaemon } from "../agent/daemon";
import type { SecureSettingsRepository } from "../database/SecureSettingsRepository";
import { hostWords } from "../../shared/code-host";
import { parsePullRequestUrl } from "../../shared/pull-request-follow-up";
import { gitLabAccount, runGlab } from "../git/gitlab";
import type { MergedCheckouts } from "../git/merged-checkouts";
import { activeAccount, runGh, type PullRequestStatusReader } from "../git/pull-request-status";
import { PullRequestWatchService } from "../git/pull-request-watch-service";
import { askWatchedSession, watchedSession } from "../git/pull-request-watch-session";
import type { TaskPullRequestIndex } from "../git/task-pull-requests";
import type { NotificationService } from "../notifications";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { UUIDSchema, validateInput } from "../utils/validation";
import { sendToSessionViews } from "../windows/session-windows";

const CATEGORY = "pull-request-watches";

const pullRequestSchema = z
  .object({ taskId: UUIDSchema, url: z.string().min(1).max(300) })
  .strict();
const accountSchema = z.object({ url: z.string().min(1).max(300) }).strict();
const mergeSchema = pullRequestSchema.extend({
  headSha: z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/),
  account: z.string().max(100),
});

const removeCheckoutSchema = pullRequestSchema.extend({
  removal: z.string().regex(/^[0-9a-f]{64}$/),
});

/** Watching, merging and clearing up are the owner's, from the app's own window. */
export function setupPullRequestWatchHandlers(deps: {
  agentDaemon: AgentDaemon;
  settings: SecureSettingsRepository;
  reader: PullRequestStatusReader;
  pullRequests: TaskPullRequestIndex;
  checkouts: Pick<MergedCheckouts, "settle" | "answer">;
  getNotifications: () => Pick<NotificationService, "add"> | null;
  getMainWindow: () => BrowserWindow | null;
  isOwner(event: IpcMainInvokeEvent): boolean;
  authorizeTask(
    event: IpcMainInvokeEvent,
    taskId: string,
    capability: "view" | "manage",
  ): Promise<unknown>;
}): PullRequestWatchService {
  const { agentDaemon, settings, reader, pullRequests, checkouts } = deps;
  const service = new PullRequestWatchService({
    load: () => settings.load<{ watches: PullRequestWatch[] }>(CATEGORY),
    save: (value) => settings.save(CATEGORY, value),
    readOpened: (taskId, url, force) => pullRequests.status(taskId, url, force),
    read: (pr, options) => reader.read(pr, options),
    session: (taskId) => watchedSession(agentDaemon, taskId),
    ask: (taskId, message, messageId) => askWatchedSession(agentDaemon, taskId, message, messageId),
    tell: async (taskId, notice) => {
      const workspaceId = agentDaemon.getTask(taskId)?.workspaceId;
      await deps.getNotifications()?.add({
        type: notice.kind === "needs_you" ? "warning" : "info",
        title: notice.title,
        message: notice.message,
        taskId,
        ...(workspaceId ? { workspaceId } : {}),
        // Only what waits for the person interrupts them; the rest stays in the inbox.
        desktopAlert: notice.kind === "ready" || notice.kind === "needs_you",
      });
    },
    changed: (watches) => {
      sendToSessionViews(deps.getMainWindow(), C.CHANGED, watches);
    },
    merged: (taskId, status) => void checkouts.settle(taskId, status),
    runGh,
  });

  function handle(channel: string, perform: (event: IpcMainInvokeEvent, raw: unknown) => unknown) {
    rateLimiter.configure(
      channel,
      channel === C.LIST ? RATE_LIMIT_CONFIGS.frequent : RATE_LIMIT_CONFIGS.standard,
    );
    ipcMain.handle(channel, async (event, raw: unknown) => {
      if (!deps.isOwner(event)) throw new Error("Open this in the owner's desktop app.");
      if (!rateLimiter.check(channel)) throw new Error("Wait a moment, then try again.");
      return perform(event, raw);
    });
  }
  handle(C.LIST, () => service.list());
  handle(C.START, async (event, raw) => {
    const { taskId, url } = validateInput(pullRequestSchema, raw, "pull request watch");
    await deps.authorizeTask(event, taskId, "manage");
    return service.watch(taskId, url);
  });
  handle(C.STOP, async (event, raw) => {
    const { taskId, url } = validateInput(pullRequestSchema, raw, "pull request watch");
    await deps.authorizeTask(event, taskId, "manage");
    return service.unwatch(url);
  });
  handle(C.ACCOUNT, async (_event, raw) => {
    const pr = parsePullRequestUrl(validateInput(accountSchema, raw, "account request").url);
    if (!pr) throw new Error("Invalid pull request URL");
    const account =
      pr.host === "gitlab" ? await gitLabAccount(runGlab) : (await activeAccount(runGh)).account;
    if (!account)
      throw new Error(`Couldn't read which ${hostWords(pr).name} account is active. Try again.`);
    return account;
  });
  handle(C.MERGE, async (event, raw) => {
    const { taskId, url, headSha, account } = validateInput(mergeSchema, raw, "pull request merge");
    await deps.authorizeTask(event, taskId, "manage");
    return service.merge(taskId, url, headSha, account);
  });
  handle(C.REMOVE_CHECKOUT, async (event, raw) => {
    const { taskId, url, removal } = validateInput(removeCheckoutSchema, raw, "checkout removal");
    await deps.authorizeTask(event, taskId, "manage");
    const result = await pullRequests.status(taskId, url, true);
    if (!result.ok) throw new Error(result.message);
    return checkouts.answer(taskId, result.status, removal);
  });
  service.start();
  return service;
}
