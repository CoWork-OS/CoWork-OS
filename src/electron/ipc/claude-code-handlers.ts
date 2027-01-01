/**
 * Settings > AI > Claude Code and the composer's Claude Code choice. The window can turn the
 * runtime on or off, ask for a status check and read the plan limits. It never receives account
 * details, paths or tokens, and it cannot sign in: the person does that in their own terminal.
 */
import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import {
  CLAUDE_CODE_IPC_CHANNELS,
  type ClaudeCodeOptions,
  type ClaudeCodeState,
  type ClaudeCodeStatus,
} from "../../shared/claude-code-runtime";
import type { SendQueuedNowInput } from "../../shared/queued-task-input";
import { CLAUDE_CODE_EFFORTS, CLAUDE_CODE_MODELS, type Task } from "../../shared/types";
import { ClaudeCodeSettingsManager } from "../agent/claude-code/settings";
import { checkClaudeStatus, type ClaudeCodeAccountStatus } from "../agent/claude-code/status";
import { claudeCodeUsageLimits } from "../agent/claude-code/usage-limits";
import { reportPlanFigures } from "../agent/usage-limit-service";
import { CLAUDE_CODE_PLAN } from "../../shared/usage-limit-wait";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { validateInput } from "../utils/validation";
import { sendToSessionViews, sessionOfWindowSender } from "../windows/session-windows";

/** Opening the limits looks again who is signed in, unless that was just done. */
const ACCOUNT_CHECK_INTERVAL_MS = 10 * 1000;

const enabledSchema = z.discriminatedUnion("enabled", [
  z.object({ enabled: z.literal(true), acceptedDisclosureVersion: z.number().int() }).strict(),
  z.object({ enabled: z.literal(false) }).strict(),
]);
const sharesToolsSchema = z.object({ sharesTools: z.boolean() }).strict();
const limitsSchema = z.object({ refresh: z.boolean() }).strict();
const taskOptionsSchema = z
  .object({
    taskId: z.string().uuid(),
    model: z.enum(CLAUDE_CODE_MODELS).optional(),
    effort: z.enum(CLAUDE_CODE_EFFORTS).optional(),
  })
  .strict();

const sendQueuedNowSchema = z
  .object({
    taskId: z.string().uuid(),
    id: z.string().trim().min(1).max(200),
    expectedRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    delivery: z.literal("next_step").optional(),
  })
  .strict();

const newSessionSchema = z
  .object({
    chosen: z.boolean(),
    model: z.enum(CLAUDE_CODE_MODELS).optional(),
    effort: z.enum(CLAUDE_CODE_EFFORTS).optional(),
  })
  .strict();

export interface ClaudeCodeIpcDeps {
  getMainWindow: () => BrowserWindow | null;
  checkStatus?: () => Promise<ClaudeCodeAccountStatus>;
  /** Refuses a window that is bound to someone who may not manage this task. */
  authorizeTask: (event: IpcMainInvokeEvent, taskId: string) => Promise<unknown>;
  /** Saves the choice; it refuses a session that does not run in Claude Code. */
  setTaskOptions: (taskId: string, options: ClaudeCodeOptions) => Task;
  /** Adds a waiting message to the running turn; it refuses one the person didn't send here. */
  sendQueuedNow: (input: SendQueuedNowInput) => Promise<void>;
}

/**
 * Whether a request came from the app's own window, not from a page or frame inside it. A session
 * the person opened in its own window counts: it is the same page, opened by the main process.
 */
export function isMainWindowSender(
  event: Pick<IpcMainInvokeEvent, "sender" | "senderFrame">,
  window: BrowserWindow | null,
): boolean {
  return (
    Boolean(
      window &&
      !window.isDestroyed() &&
      window.webContents === event.sender &&
      event.senderFrame === window.webContents.mainFrame,
    ) || sessionOfWindowSender(event) !== null
  );
}

export function setupClaudeCodeHandlers(deps: ClaudeCodeIpcDeps): {
  /** Reads the plan limits again if that is due. */
  readLimits(trigger: "automatic" | "person"): Promise<void>;
} {
  const checkStatus = deps.checkStatus ?? checkClaudeStatus;
  let status: ClaudeCodeStatus | null = null;
  let checking: Promise<ClaudeCodeAccountStatus> | null = null;
  /** The sign-in the shown limits belong to. */
  let signIn: string | undefined;

  const state = (): ClaudeCodeState => ({
    enabled: ClaudeCodeSettingsManager.isEnabled(),
    noticeChanged: ClaudeCodeSettingsManager.needsNewConsent(),
    newSession: ClaudeCodeSettingsManager.getNewSession(),
    sharesTools: ClaudeCodeSettingsManager.sharesTools(),
    status,
    limits: claudeCodeUsageLimits.get(),
  });

  const check = async (asked = true): Promise<ClaudeCodeStatus> => {
    checking ??= checkStatus().finally(() => {
      checking = null;
    });
    // The account's fingerprint stays here; the window gets the rest.
    const { account, ...next } = await checking;
    // A check that failed says nothing about who is signed in.
    if (!next.problem) {
      const current = JSON.stringify([next.signedIn, next.method, account]);
      // Figures of one sign-in must not be shown for another.
      if (signIn !== undefined && signIn !== current) claudeCodeUsageLimits.reset();
      signIn = current;
    } else if (!asked && status) {
      // Nobody asked for this check. Its failure must not look like a sign-out.
      return status;
    }
    status = next;
    return next;
  };

  const handle = <T>(
    channel: string,
    rate: (typeof RATE_LIMIT_CONFIGS)[keyof typeof RATE_LIMIT_CONFIGS],
    action: (raw: unknown, event: IpcMainInvokeEvent) => T | Promise<T>,
  ) => {
    rateLimiter.configure(channel, rate);
    ipcMain.handle(channel, async (event: IpcMainInvokeEvent, raw: unknown) => {
      if (!isMainWindowSender(event, deps.getMainWindow())) {
        throw new Error("Claude Code can only be set up in the main window.");
      }
      if (!rateLimiter.check(channel)) throw new Error("Rate limit exceeded. Try again shortly.");
      return action(raw, event);
    });
  };

  claudeCodeUsageLimits.setListener((limits) => {
    sendToSessionViews(deps.getMainWindow(), CLAUDE_CODE_IPC_CHANNELS.LIMITS_UPDATED, limits);
    reportPlanFigures(CLAUDE_CODE_PLAN, limits);
  });

  // Answers at once, with what is known, so the composer opens with the last choice. It asks for
  // a check itself when the runtime is on; while it is off, only the first screen and Settings do.
  handle(CLAUDE_CODE_IPC_CHANNELS.GET_STATE, RATE_LIMIT_CONFIGS.frequent, state);

  handle(CLAUDE_CODE_IPC_CHANNELS.SET_NEW_SESSION, RATE_LIMIT_CONFIGS.frequent, (raw) => {
    const choice = validateInput(newSessionSchema, raw, "Claude Code choice");
    ClaudeCodeSettingsManager.setNewSession(choice);
  });

  handle(CLAUDE_CODE_IPC_CHANNELS.CHECK_STATUS, RATE_LIMIT_CONFIGS.standard, async () => {
    await check();
    return state();
  });

  handle(CLAUDE_CODE_IPC_CHANNELS.SET_ENABLED, RATE_LIMIT_CONFIGS.standard, (raw) => {
    const input = validateInput(enabledSchema, raw, "Claude Code setting");
    if (input.enabled) {
      ClaudeCodeSettingsManager.enable(input.acceptedDisclosureVersion);
    } else {
      ClaudeCodeSettingsManager.disable();
      claudeCodeUsageLimits.reset();
    }
    return state();
  });

  handle(CLAUDE_CODE_IPC_CHANNELS.SET_SHARES_TOOLS, RATE_LIMIT_CONFIGS.standard, (raw) => {
    const { sharesTools } = validateInput(sharesToolsSchema, raw, "Claude Code setting");
    ClaudeCodeSettingsManager.setSharesTools(sharesTools);
    return state();
  });

  handle(
    CLAUDE_CODE_IPC_CHANNELS.SET_TASK_OPTIONS,
    RATE_LIMIT_CONFIGS.standard,
    async (raw, event) => {
      const { taskId, ...options } = validateInput(taskOptionsSchema, raw, "Claude Code options");
      await deps.authorizeTask(event, taskId);
      return deps.setTaskOptions(taskId, options);
    },
  );

  handle(
    CLAUDE_CODE_IPC_CHANNELS.SEND_QUEUED_NOW,
    RATE_LIMIT_CONFIGS.standard,
    async (raw, event) => {
      const input = validateInput(sendQueuedNowSchema, raw, "queued message");
      await deps.authorizeTask(event, input.taskId);
      await deps.sendQueuedNow(input);
    },
  );

  const readLimits = async (trigger: "automatic" | "person"): Promise<void> => {
    if (!ClaudeCodeSettingsManager.isEnabled()) return;
    // Someone can switch accounts in a terminal at any time, so look before showing figures.
    const recent = status && Math.abs(Date.now() - status.checkedAt) < ACCOUNT_CHECK_INTERVAL_MS;
    const current = status && recent ? status : await check(false);
    if (current.supported && current.signedIn) await claudeCodeUsageLimits.refresh(trigger);
  };

  handle(CLAUDE_CODE_IPC_CHANNELS.GET_LIMITS, RATE_LIMIT_CONFIGS.standard, async (raw) => {
    const { refresh } = validateInput(limitsSchema, raw, "Claude Code limits");
    await readLimits(refresh ? "person" : "automatic");
    return claudeCodeUsageLimits.get();
  });

  return { readLimits };
}
