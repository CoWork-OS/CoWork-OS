import { classifyRunOutcome } from "../../shared/run-outcome";
import {
  canRespondToTaskRequest,
  channelResultText,
  describeOutcomeFollowUp,
  matchesRunEvent,
} from "../../shared/run-outcome-presentation";
import { TeamsConversationReferenceRepository } from "./TeamsConversationReferenceRepository";
import { authorizationFingerprint } from "../security/authorization-identity";
/**
 * Channel Gateway
 *
 * Main entry point for multi-channel messaging support.
 * Manages channel adapters, routing, and sessions.
 */

/**
 * Channel Gateway
 *
 * Main entry point for multi-channel messaging support.
 * Manages channel adapters, routing, and sessions.
 */
import {
  ChannelRepository,
  ChannelSessionRepository,
  ChannelUserRepository,
} from "../database/repository-facades";
import { ChannelMessageRepository } from "../database/repository-facades";
import type { BrowserWindow } from "electron";
import type Database from "better-sqlite3";
import * as fs from "fs";
import * as path from "path";
import { MessageRouter, RouterConfig } from "./router";
import { SecurityManager } from "./security";
import { SessionManager } from "./session";
import { getUserDataDir } from "../utils/user-data-dir";
import { formatUserFacingCompletionSummary } from "../../shared/task-completion";
import {
  CHANNEL_TYPES,
  ChannelAdapter,
  ChannelType,
  ChannelConfig,
  TelegramConfig as _TelegramConfig,
  DiscordConfig as _DiscordConfig,
  SlackConfig as _SlackConfig,
  WhatsAppConfig as _WhatsAppConfig,
  ImessageConfig as _ImessageConfig,
  SignalConfig as _SignalConfig,
  FeishuConfig as _FeishuConfig,
  WeComConfig as _WeComConfig,
  MattermostConfig as _MattermostConfig,
  MatrixConfig as _MatrixConfig,
  LineConfig as _LineConfig,
  BlueBubblesConfig as _BlueBubblesConfig,
  GoogleChatConfig as _GoogleChatConfig,
  EmailConfig as _EmailConfig,
  GatewayEventHandler,
} from "./channels/types";
import type { DiscordAdapter } from "./channels/discord";
import type { WhatsAppAdapter } from "./channels/whatsapp";
import {
  createDiscordAdapter,
  createSlackAdapter,
  createTeamsAdapter,
  createTelegramAdapter,
  createWhatsAppAdapter,
  loadChannelAdapterModule,
} from "./channels/lazy-adapters";
import { resolveGroupRoutingMode } from "./channels/group-routing";
import { createImessageAdapter } from "./channels/imessage";
import { createSignalAdapter } from "./channels/signal";
import { createFeishuAdapter } from "./channels/feishu";
import { createWeComAdapter } from "./channels/wecom";
import { createWhatsAppCloudAdapter } from "./channels/whatsapp-cloud";
import { createTwilioSmsAdapter } from "./channels/twilio-sms";
import { createMattermostAdapter } from "./channels/mattermost";
import { createMatrixAdapter } from "./channels/matrix";
import { createLineAdapter } from "./channels/line";
import { createBlueBubblesAdapter } from "./channels/bluebubbles";
import { createGoogleChatAdapter } from "./channels/google-chat";
import { createEmailAdapter } from "./channels/email";
import { Channel } from "../database/repositories";
import { AgentDaemon } from "../agent/daemon";
import { PersonalityManager } from "../settings/personality-manager";
import {
  getChannelMessage,
  DEFAULT_CHANNEL_CONTEXT,
  type ChannelMessageContext,
} from "../../shared/channelMessages";
import { DEFAULT_QUIRKS, IPC_CHANNELS } from "../../shared/types";
import { getUnsupportedManualEmailSetupMessage } from "../../shared/email-provider-support";
import {
  MICROSOFT_EMAIL_DEFAULT_TENANT,
  MICROSOFT_EMAIL_GRAPH_READWRITE_SCOPES,
  normalizeMicrosoftEmailReadScopes,
} from "../../shared/microsoft-email";
import { createLogger } from "../utils/logger";
import { refreshMicrosoftEmailAccessToken } from "../utils/microsoft-email-oauth";
import {
  registerChannelLiveFetchProvider,
  unregisterChannelLiveFetchProvider,
  type DiscordMessage,
  type DiscordDownloadedAttachment,
} from "./channel-live-fetch";

export interface GatewayConfig {
  /** Router configuration */
  router?: RouterConfig;
  /** Auto-connect enabled channels on startup */
  autoConnect?: boolean;
  /** Agent daemon for task execution */
  agentDaemon?: AgentDaemon;
}

const DEFAULT_CONFIG: GatewayConfig = {
  autoConnect: true,
};
const IDLE_SESSION_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const logger = createLogger("ChannelGateway");

export interface ChannelConnectOptions {
  timeoutMs?: number;
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number | undefined,
  message: string,
): Promise<T> {
  if (!timeoutMs || timeoutMs <= 0) return promise;
  let timer: NodeJS.Timeout | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(message));
    }, timeoutMs);
    timer.unref?.();
    promise.then(resolve, reject).finally(() => {
      if (timer) clearTimeout(timer);
    });
  });
}

/**
 * Channel Gateway - Main class for managing multi-channel messaging
 */
export class ChannelGateway {
  private db: Database.Database;
  private router: MessageRouter;
  private securityManager: SecurityManager;
  private sessionManager: SessionManager;
  private channelRepo: ChannelRepository;
  private teamsReferenceRepo: InstanceType<typeof TeamsConversationReferenceRepository>;
  private userRepo: ChannelUserRepository;
  private sessionRepo: ChannelSessionRepository;
  private messageRepo: ChannelMessageRepository;
  private config: GatewayConfig;
  private initialized = false;
  private agentDaemon?: AgentDaemon;
  private daemonListeners: Array<{ event: string; handler: (...args: Any[]) => void }> = [];
  private pendingCleanupInterval: ReturnType<typeof setInterval> | null = null;

  /** Start router work from an event handler without holding it up; report failures. */
  private detachRouterWork(work: Promise<unknown>, label: string): void {
    void Promise.resolve(work).catch((error: unknown) =>
      logger.warn(`Router ${label} failed:`, error),
    );
  }

  constructor(db: Database.Database, config: GatewayConfig = {}) {
    this.db = db;
    this.config = { ...DEFAULT_CONFIG, ...config };

    // Initialize components
    this.router = new MessageRouter(db, config.router, config.agentDaemon);
    this.securityManager = new SecurityManager(db);
    this.sessionManager = new SessionManager(db);
    this.channelRepo = new ChannelRepository(db);
    this.teamsReferenceRepo = new TeamsConversationReferenceRepository(db);
    this.userRepo = new ChannelUserRepository(db);
    this.sessionRepo = new ChannelSessionRepository(db);
    this.messageRepo = new ChannelMessageRepository(db);

    // Listen for agent daemon events to send responses back to channels
    if (config.agentDaemon) {
      this.agentDaemon = config.agentDaemon;
      this.setupAgentDaemonListeners(config.agentDaemon);
    }
  }

  /**
   * Get the channel message context from personality settings
   */
  private getMessageContext(): ChannelMessageContext {
    try {
      if (PersonalityManager.isInitialized()) {
        const settings = PersonalityManager.loadSettings();
        return {
          agentName: settings.agentName || "CoWork",
          userName: settings.relationship?.userName,
          personality: settings.activePersonality || "professional",
          persona: settings.activePersona,
          emojiUsage: settings.responseStyle?.emojiUsage || "minimal",
          quirks: settings.quirks || DEFAULT_QUIRKS,
        };
      }
    } catch (error) {
      logger.error("Failed to load personality settings:", error);
    }
    return DEFAULT_CHANNEL_CONTEXT;
  }

  /**
   * Set up listeners for agent daemon events
   */
  private setupAgentDaemonListeners(agentDaemon: AgentDaemon): void {
    const isCurrent = (task: NonNullable<ReturnType<AgentDaemon["getTask"]>>) => {
      const current = agentDaemon.getTask(task.id);
      return (
        !!current &&
        current.status === task.status &&
        matchesRunEvent(current, task) &&
        classifyRunOutcome(current).kind === classifyRunOutcome(task).kind
      );
    };
    // Track the last assistant message for each task to send as completion result
    const lastMessages = new Map<string, string>();
    // Track whether any user-visible assistant messages were sent during a follow-up window.
    const followUpMessagesSent = new Map<string, boolean>();
    // Track the most recent assistant text emitted during a follow-up window.
    // This should reflect what the user saw last during the follow-up, even if it is shorter than prior outputs.
    const followUpLatestAssistantText = new Map<string, string>();
    // Follow-ups log a user_message event at the start of processing. Use it to
    // reset per-task follow-up tracking so we don't incorrectly carry state from
    // the original task execution.
    const onUserMessage = (data: { taskId: string; message?: string }) => {
      lastMessages.delete(data.taskId);
      followUpMessagesSent.set(data.taskId, false);
      followUpLatestAssistantText.set(data.taskId, "");
    };

    // Listen for assistant messages (streaming responses)
    // Note: daemon emits { taskId, message } not { taskId, content }
    const onAssistantMessage = (data: { taskId: string; message?: string }) => {
      const message = typeof data.message === "string" ? data.message : "";
      const trimmed = message.trim();
      if (trimmed) {
        // Mirror the latest assistant-visible text so completion fallbacks match
        // what the user most recently saw in the GUI/channel transcript.
        lastMessages.set(data.taskId, trimmed);

        // Stream updates to channel (router will debounce for channels that can't edit messages).
        this.detachRouterWork(
          this.router.sendTaskUpdate(data.taskId, trimmed, true),
          "sendTaskUpdate",
        );

        // Mark follow-up as having produced user-visible output, but only after a
        // follow-up has actually started (see onUserMessage above).
        if (followUpMessagesSent.has(data.taskId)) {
          followUpMessagesSent.set(data.taskId, true);
          followUpLatestAssistantText.set(data.taskId, trimmed);
        }
      }
    };

    const onTaskQueued = (data: {
      taskId: string;
      message?: string;
      position?: number;
      reason?: string;
    }) => {
      const explicit = typeof data.message === "string" ? data.message.trim() : "";
      const position =
        typeof data.position === "number" && data.position > 0 ? data.position : undefined;
      const fallback = position
        ? `⏳ Queued (position ${position}). I’ll start as soon as a slot is free.`
        : "⏳ Queued. I’ll start as soon as a slot is free.";
      this.detachRouterWork(
        this.router.sendTaskUpdate(data.taskId, explicit || fallback),
        "sendTaskUpdate",
      );
    };

    const onTaskDequeued = (data: { taskId: string; message?: string }) => {
      const explicit = typeof data.message === "string" ? data.message.trim() : "";
      this.detachRouterWork(
        this.router.sendTaskUpdate(data.taskId, explicit || "▶️ Starting now."),
        "sendTaskUpdate",
      );
    };

    // Listen for task completion
    const onTaskCompleted = (data: {
      taskId: string;
      runId?: unknown;
      runRevision?: unknown;
      resultSummary?: string;
      verificationVerdict?: string;
      verificationReport?: string;
      message?: string;
    }) => {
      const current = agentDaemon.getTask?.(data.taskId);
      if (
        current &&
        (current.status !== "completed" ||
          !matchesRunEvent(current, data) ||
          classifyRunOutcome(current).exitCode === null)
      )
        return;
      const messageResult =
        typeof data.message === "string" && data.message.trim() !== "Task completed successfully"
          ? data.message.trim()
          : undefined;
      const resultSummary = typeof data.resultSummary === "string" ? data.resultSummary.trim() : "";
      const verificationVerdict =
        typeof data.verificationVerdict === "string" ? data.verificationVerdict.trim() : "";
      const verificationReport =
        typeof data.verificationReport === "string" ? data.verificationReport.trim() : "";
      const lastAssistantMessage = (lastMessages.get(data.taskId) || "").trim();
      const fallbackMessage = lastAssistantMessage || messageResult || "";
      const isTextOnlyChannel = this.router.isPendingTaskTextOnlyChannel(data.taskId);
      let result = "";

      if (isTextOnlyChannel) {
        // Simple chat channels should show the actual assistant reply, not internal
        // semantic run summaries that can look like planning debris.
        result = fallbackMessage || resultSummary;
      } else {
        result = formatUserFacingCompletionSummary({
          resultSummary,
          verificationVerdict,
          verificationReport,
        });
        if (!result) {
          result = fallbackMessage;
        }
      }

      if (!result) {
        result = fallbackMessage;
      }
      this.detachRouterWork(
        current
          ? this.router.handleTaskCompletion(data.taskId, result, current)
          : this.router.handleTaskCompletion(data.taskId, result),
        "handleTaskCompletion",
      );
      lastMessages.delete(data.taskId);
      followUpMessagesSent.delete(data.taskId);
    };

    // Listen for task cancellation
    const onTaskCancelled = (data: { taskId: string; message?: string }) => {
      const current = agentDaemon.getTask?.(data.taskId);
      if (current && current.status !== "cancelled") return;
      const guidance = current ? describeOutcomeFollowUp(current, classifyRunOutcome(current)) : "";
      const reason =
        guidance || (typeof data.message === "string" ? data.message.trim() : undefined);
      this.detachRouterWork(
        this.router.handleTaskCancelled(data.taskId, reason, current),
        "handleTaskCancelled",
      );
      lastMessages.delete(data.taskId);
      followUpMessagesSent.delete(data.taskId);
    };

    // Listen for task errors
    // Note: daemon emits { taskId, error } or { taskId, message }
    const onError = (data: { taskId: string; error?: string; message?: string }) => {
      const current = agentDaemon.getTask?.(data.taskId);
      if (current && current.status !== "failed") return;
      const errorMsg = current
        ? channelResultText(current, "")
        : data.error || data.message || "Unknown error";
      this.detachRouterWork(
        this.router.handleTaskFailure(data.taskId, errorMsg, current),
        "handleTaskFailure",
      );
      lastMessages.delete(data.taskId);
      followUpMessagesSent.delete(data.taskId);
    };

    // Listen for tool errors (individual tool execution failures)
    const onToolError = (data: { taskId: string; tool?: string; error?: string }) => {
      const toolName = data.tool || "Unknown tool";
      const errorMsg = data.error || "Unknown error";
      const normalizedTool = String(toolName).toLowerCase();
      const isCanvasTool = normalizedTool.startsWith("canvas_");
      const noisyCanvasError =
        isCanvasTool &&
        /content parameter is required|no non-placeholder HTML|placeholder|session_id|required session|no active canvas|session .*not found|canvas session|could not locate|not available in current context|not available|tool unavailable|temporarily unavailable|tool disabled/i.test(
          errorMsg,
        );
      if (noisyCanvasError) {
        logger.debug(`Suppressed non-user-facing canvas tool error for task ${data.taskId}`);
        return;
      }
      const message = getChannelMessage("toolError", this.getMessageContext(), {
        tool: toolName,
        error: errorMsg,
      });
      this.detachRouterWork(this.router.sendTaskUpdate(data.taskId, message), "sendTaskUpdate");
    };

    // Listen for follow-up message completion
    const onFollowUpCompleted = async (data: {
      taskId: string;
      runId?: unknown;
      runRevision?: unknown;
    }) => {
      const current = agentDaemon.getTask?.(data.taskId);
      if (
        !current ||
        current.status !== "completed" ||
        !matchesRunEvent(current, data) ||
        classifyRunOutcome(current).exitCode === null
      )
        return;
      const outcome = classifyRunOutcome(current);
      const followUpText = (followUpLatestAssistantText.get(data.taskId) || "").trim();
      const sentAnyAssistant = followUpMessagesSent.get(data.taskId) === true;

      // Ensure any debounced buffers are flushed and Telegram draft streams are finalized
      // so transcripts/digests don't miss assistant output from follow-ups.
      if (sentAnyAssistant && followUpText) {
        await this.router.flushStreamingUpdateForTask(data.taskId);
        if (!isCurrent(current)) return;
        await this.router.finalizeDraftStreamForTask(data.taskId, followUpText);
        if (!isCurrent(current)) return;
      }

      // If no assistant messages were sent during the follow-up, send a confirmation
      if (!sentAnyAssistant || !outcome.successful) {
        const message = outcome.successful
          ? getChannelMessage("followUpProcessed", this.getMessageContext())
          : channelResultText(current, sentAnyAssistant ? "" : current.resultSummary || "");
        this.detachRouterWork(this.router.sendTaskUpdate(data.taskId, message), "sendTaskUpdate");
      }
      followUpMessagesSent.delete(data.taskId);
      followUpLatestAssistantText.delete(data.taskId);

      // Send any artifacts (images, screenshots) created during the follow-up
      if (outcome.successful) await this.router.sendArtifacts(data.taskId, current);
    };

    // Listen for follow-up failures
    const onFollowUpFailed = async (data: { taskId: string; error?: string }) => {
      const current = agentDaemon.getTask?.(data.taskId);
      if (!current || current.status !== "failed") return;
      const message = channelResultText(current, "");
      const followUpText = (followUpLatestAssistantText.get(data.taskId) || "").trim();
      const sentAnyAssistant = followUpMessagesSent.get(data.taskId) === true;

      if (sentAnyAssistant && followUpText) {
        try {
          await this.router.flushStreamingUpdateForTask(data.taskId);
          if (!isCurrent(current)) return;
          await this.router.finalizeDraftStreamForTask(data.taskId, followUpText);
        } catch {
          // Best-effort; still send the failure message below.
        }
      }

      if (!isCurrent(current)) return;
      await this.router.sendTaskUpdate(data.taskId, message);
      if (!isCurrent(current)) return;
      followUpMessagesSent.delete(data.taskId);
      followUpLatestAssistantText.delete(data.taskId);
    };

    // Listen for task pauses (usually when the assistant asks a question).
    // This is important for Telegram draft streaming: without a task_completed event,
    // the draft can remain with the typing cursor and the final question may not be persisted.
    const onTaskPaused = async (data: { taskId: string; message?: string; reason?: string }) => {
      const current = agentDaemon.getTask?.(data.taskId);
      if (current && !["paused", "blocked", "interrupted"].includes(current.status)) return;
      const outcome = current && classifyRunOutcome(current);
      const explicit =
        current && outcome && outcome.exitCode !== null
          ? channelResultText(current, current.resultSummary || "")
          : typeof data.message === "string"
            ? data.message.trim()
            : "";
      try {
        await this.router.clearTransientTaskProgress(data.taskId);
        if (current && !isCurrent(current)) return;
        if (explicit) {
          await this.router.flushStreamingUpdateForTask(data.taskId);
          if (current && !isCurrent(current)) return;
          if (outcome && outcome.exitCode !== null)
            await this.router.sendTaskUpdate(data.taskId, explicit);
          else await this.router.finalizeDraftStreamForTask(data.taskId, explicit);
        }
      } catch {
        // Best-effort only.
      }
    };

    // Listen for approval requests - forward to Discord/Telegram
    const onApprovalRequested = (data: { taskId: string; approval: Any }) => {
      if (data?.approval?.autoApproved) {
        return;
      }
      this.detachRouterWork(
        this.router.sendApprovalRequest(data.taskId, data.approval),
        "sendApprovalRequest",
      );
    };

    const onArtifactCreated = (data: { taskId: string; path?: string; label?: string }) => {
      const path = typeof data.path === "string" ? data.path.trim() : "";
      if (!path) return;
      const label =
        typeof data.label === "string" && data.label.trim().length > 0 ? data.label : path;
      this.detachRouterWork(
        this.router.sendTaskUpdate(data.taskId, `📎 Artifact: ${label}\n${path}`),
        "sendTaskUpdate",
      );
    };

    const onKeyClaimEvidenceAttached = (data: {
      taskId: string;
      keyClaims?: string[];
      evidenceRefs?: Array<{ sourceUrlOrPath?: string; snippet?: string }>;
    }) => {
      const keyClaims = Array.isArray(data.keyClaims)
        ? data.keyClaims
            .map((claim) => (typeof claim === "string" ? claim.trim() : ""))
            .filter((claim) => claim.length > 0)
        : [];
      const evidenceRefs = Array.isArray(data.evidenceRefs)
        ? data.evidenceRefs
            .map((ref) => ({
              sourceUrlOrPath:
                typeof ref?.sourceUrlOrPath === "string" ? ref.sourceUrlOrPath.trim() : "",
              snippet: typeof ref?.snippet === "string" ? ref.snippet.trim() : "",
            }))
            .filter((ref) => ref.sourceUrlOrPath.length > 0)
        : [];
      if (evidenceRefs.length === 0) return;

      const claimLines =
        keyClaims.length > 0
          ? `Key claims:\n${keyClaims
              .slice(0, 3)
              .map((claim) => `- ${claim}`)
              .join("\n")}\n\n`
          : "";
      const sourceLines = evidenceRefs
        .slice(0, 5)
        .map((ref, index) => {
          const snippet = ref.snippet.length > 0 ? ` — ${ref.snippet.slice(0, 120)}` : "";
          return `${index + 1}. ${ref.sourceUrlOrPath}${snippet}`;
        })
        .join("\n");

      this.detachRouterWork(
        this.router.sendTaskUpdate(
          data.taskId,
          `🔎 Evidence links for key claims\n\n${claimLines}Sources:\n${sourceLines}`,
        ),
        "sendTaskUpdate",
      );
    };

    const timelineBridgeHandler = (timelineType: string) => (evt: Any) => {
      const taskId = typeof evt?.taskId === "string" ? evt.taskId : "";
      if (!taskId) return;
      const payload =
        evt?.payload && typeof evt.payload === "object" && !Array.isArray(evt.payload)
          ? (evt.payload as Any)
          : {};

      const legacyTypeRaw =
        typeof evt?.legacyType === "string"
          ? evt.legacyType
          : typeof payload?.legacyType === "string"
            ? payload.legacyType
            : undefined;

      const effectiveType =
        legacyTypeRaw && !String(legacyTypeRaw).startsWith("timeline_") ? legacyTypeRaw : undefined;

      if (
        agentDaemon.getTask &&
        (timelineType === "timeline_error" ||
          (effectiveType &&
            [
              "task_completed",
              "task_cancelled",
              "task_interrupted",
              "task_paused",
              "error",
              "follow_up_completed",
              "follow_up_failed",
              "approval_requested",
            ].includes(effectiveType)))
      ) {
        const task = agentDaemon.getTask(taskId);
        if (!task || !matchesRunEvent(task, payload)) return;
        if (effectiveType === "approval_requested" && !canRespondToTaskRequest(task)) return;
      }
      switch (effectiveType) {
        case "assistant_message":
          if (payload.internal === true) return;
          onAssistantMessage({ taskId, message: payload.message as string });
          return;
        case "user_message":
          onUserMessage({ taskId, message: payload.message as string });
          return;
        case "task_queued":
          onTaskQueued({
            taskId,
            message: payload.message as string,
            position: payload.position as number,
            reason: payload.reason as string,
          });
          return;
        case "task_dequeued":
          onTaskDequeued({ taskId, message: payload.message as string });
          return;
        case "task_completed":
          onTaskCompleted({
            taskId,
            runId: payload.runId,
            runRevision: payload.runRevision,
            resultSummary: payload.resultSummary as string,
            verificationVerdict: payload.verificationVerdict as string,
            verificationReport: payload.verificationReport as string,
            message: payload.message as string,
          });
          return;
        case "task_cancelled":
          onTaskCancelled({ taskId, message: payload.message as string });
          return;
        case "error":
          onError({
            taskId,
            error: payload.error as string,
            message: payload.message as string,
          });
          return;
        case "tool_error":
          onToolError({
            taskId,
            tool: payload.tool as string,
            error: payload.error as string,
          });
          return;
        case "follow_up_completed":
          this.detachRouterWork(
            onFollowUpCompleted({ taskId, runId: payload.runId, runRevision: payload.runRevision }),
            "onFollowUpCompleted",
          );
          return;
        case "follow_up_failed":
          this.detachRouterWork(
            onFollowUpFailed({ taskId, error: payload.error as string }),
            "onFollowUpFailed",
          );
          return;
        case "task_interrupted":
        case "task_paused":
          void onTaskPaused({
            taskId,
            message: payload.message as string,
            reason: payload.reason as string,
          });
          return;
        case "approval_requested":
          onApprovalRequested({ taskId, approval: payload.approval });
          return;
        case "approval_granted":
        case "approval_denied":
          if (typeof payload.approvalId === "string" && payload.approvalId.trim().length > 0) {
            this.router.clearPendingApproval(payload.approvalId);
          }
          return;
        case "artifact_created":
        case "file_created":
          onArtifactCreated({
            taskId,
            path: payload.path as string,
            label: payload.label as string,
          });
          return;
        default:
          break;
      }

      // Summary-safe fallback when legacy alias metadata is not present.
      if (timelineType === "timeline_artifact_emitted") {
        onArtifactCreated({
          taskId,
          path: typeof payload.path === "string" ? payload.path : "",
          label: typeof payload.label === "string" ? payload.label : undefined,
        });
        return;
      }

      if (timelineType === "timeline_evidence_attached") {
        const isKeyClaimEvidence =
          payload?.gate === "key_claim_evidence_gate" ||
          (Array.isArray(payload?.keyClaims) && payload.keyClaims.length > 0);
        if (isKeyClaimEvidence) {
          onKeyClaimEvidenceAttached({
            taskId,
            keyClaims: payload.keyClaims as string[] | undefined,
            evidenceRefs: payload.evidenceRefs as
              | Array<{ sourceUrlOrPath?: string; snippet?: string }>
              | undefined,
          });
        }
        return;
      }

      if (timelineType === "timeline_error") {
        onError({
          taskId,
          message: typeof payload.message === "string" ? payload.message : "Task failed",
        });
        return;
      }

      if (timelineType === "timeline_step_updated" && typeof payload.message === "string") {
        const message = payload.message.trim();
        if (message.length > 0) {
          this.detachRouterWork(this.router.sendTaskUpdate(taskId, message), "sendTaskUpdate");
        }
      }
    };

    const timelineEvents = [
      "timeline_group_started",
      "timeline_group_finished",
      "timeline_step_started",
      "timeline_step_updated",
      "timeline_step_finished",
      "timeline_evidence_attached",
      "timeline_artifact_emitted",
      "timeline_command_output",
      "timeline_error",
    ] as const;

    for (const timelineEvent of timelineEvents) {
      const handler = timelineBridgeHandler(timelineEvent);
      agentDaemon.on(timelineEvent, handler);
      this.daemonListeners.push({ event: timelineEvent, handler });
    }
  }

  /**
   * Initialize the gateway
   */
  async initialize(mainWindow?: BrowserWindow): Promise<void> {
    if (this.initialized) return;

    if (mainWindow) {
      this.router.setMainWindow(mainWindow);
    }

    // Delete rows of discontinued channel types before any adapter loads.
    await this.removeRetiredChannels();

    // Load and register enabled channels
    await this.loadChannels();

    // Auto-connect if configured
    if (this.config.autoConnect) {
      await this.connectMicrosoftEmailGraphChannels();
      await this.router.connectAll();
    }

    await this.startPendingCleanup();

    registerChannelLiveFetchProvider(this);

    this.initialized = true;
    logger.debug("Initialized");
  }

  /**
   * Connect enabled channel adapters after the gateway has loaded them.
   * Used by desktop startup to keep network handshakes off the first-window path.
   */
  async connectEnabledChannels(options: ChannelConnectOptions = {}): Promise<void> {
    if (!this.initialized) {
      await this.initialize();
    }
    await this.connectMicrosoftEmailGraphChannels(options);
    await this.router.connectAll(options);
  }

  /**
   * Set the main window for IPC communication
   */
  setMainWindow(window: BrowserWindow): void {
    this.router.setMainWindow(window);
  }

  /**
   * Shutdown the gateway
   */
  async shutdown(): Promise<void> {
    // Clean up daemon event listeners
    if (this.agentDaemon) {
      for (const { event, handler } of this.daemonListeners) {
        this.agentDaemon.off(event, handler);
      }
      this.daemonListeners = [];
    }

    await this.router.disconnectAll();
    unregisterChannelLiveFetchProvider();
    this.stopPendingCleanup();
    this.initialized = false;
    logger.debug("Shutdown complete");
  }

  /**
   * Fetch recent messages from a Discord channel via live API (not local log).
   * For agent tools; requires Discord channel to be configured and connected.
   */
  async fetchDiscordMessages(chatId: string, limit = 100): Promise<DiscordMessage[]> {
    const adapter = this.router.getAdapter("discord") as DiscordAdapter | undefined;
    if (!adapter || adapter.status !== "connected") {
      throw new Error("Discord channel is not configured or not connected");
    }
    return adapter.fetchMessages(chatId, limit);
  }

  /**
   * Download attachments from a Discord message to the inbox directory.
   * Returns local file paths for the agent to read.
   */
  async downloadDiscordAttachment(
    chatId: string,
    messageId: string,
  ): Promise<DiscordDownloadedAttachment[]> {
    const adapter = this.router.getAdapter("discord") as DiscordAdapter | undefined;
    if (!adapter || adapter.status !== "connected") {
      throw new Error("Discord channel is not configured or not connected");
    }
    const inboxDir = path.join(getUserDataDir(), "channels", "discord", "inbox");
    return adapter.downloadAttachment(chatId, messageId, inboxDir);
  }

  async getStartupStats(): Promise<{ loaded: number; enabled: number; connected: number }> {
    const channels = await this.channelRepo.findAll();
    const enabled = channels.filter((channel) => channel.enabled).length;
    const connected = channels.filter((channel) => channel.status === "connected").length;
    return {
      loaded: channels.length,
      enabled,
      connected,
    };
  }

  private async startPendingCleanup(): Promise<void> {
    if (this.pendingCleanupInterval) return;
    // Run once at startup to clear any stale entries.
    await this.cleanupPendingUsers();
    await this.cleanupIdleSessions();
    // Then run every 10 minutes.
    this.pendingCleanupInterval = setInterval(
      () => {
        void Promise.all([this.cleanupPendingUsers(), this.cleanupIdleSessions()]).catch(
          (error) => {
            console.error(
              "[ChannelGateway] Failed to clean up pending users or idle sessions:",
              error,
            );
          },
        );
      },
      10 * 60 * 1000,
    );
  }

  private stopPendingCleanup(): void {
    if (this.pendingCleanupInterval) {
      clearInterval(this.pendingCleanupInterval);
      this.pendingCleanupInterval = null;
    }
  }

  private async cleanupPendingUsers(): Promise<void> {
    const channels = await this.channelRepo.findAll();
    for (const channel of channels) {
      const removed = await this.userRepo.deleteExpiredPending(channel.id);
      if (removed > 0) {
        this.emitUsersUpdated(channel);
      }
    }
  }

  private async cleanupIdleSessions(): Promise<void> {
    await this.sessionManager.cleanupOldSessions(IDLE_SESSION_RETENTION_MS);
  }

  private emitUsersUpdated(channel: Channel): void {
    const mainWindow = this.router.getMainWindow();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC_CHANNELS.GATEWAY_USERS_UPDATED, {
        channelId: channel.id,
        channelType: channel.type,
      });
    }
  }

  // Channel Management

  /**
   * Add a new Telegram channel
   */
  async addTelegramChannel(
    name: string,
    botToken: string,
    options?: {
      groupRoutingMode?: "all" | "mentionsOnly" | "mentionsOrCommands" | "commandsOnly";
      allowedGroupChatIds?: string[];
    },
    securityMode: "open" | "allowlist" | "pairing" = "pairing",
  ): Promise<Channel> {
    // Check if Telegram channel already exists
    const existing = await this.channelRepo.findByType("telegram");
    if (existing) {
      throw new Error("Telegram channel already configured. Update or remove it first.");
    }

    // Create channel record
    const channel = await this.channelRepo.createIfTypeAbsent({
      type: "telegram",
      name,
      enabled: false, // Don't enable until tested
      config: {
        botToken,
        groupRoutingMode: options?.groupRoutingMode,
        allowedGroupChatIds: options?.allowedGroupChatIds,
      },
      securityConfig: {
        mode: securityMode,
        pairingCodeTTL: 300, // 5 minutes
        maxPairingAttempts: 5,
        rateLimitPerMinute: 30,
      },
      status: "disconnected",
    });
    if (!channel) {
      throw new Error("Telegram channel already configured. Update or remove it first.");
    }

    return channel;
  }

  /**
   * Add a new Discord channel
   */
  async addDiscordChannel(
    name: string,
    botToken: string,
    applicationId: string,
    guildIds?: string[],
    securityMode: "open" | "allowlist" | "pairing" = "pairing",
  ): Promise<Channel> {
    // Check if Discord channel already exists
    const existing = await this.channelRepo.findByType("discord");
    if (existing) {
      throw new Error("Discord channel already configured. Update or remove it first.");
    }

    // Create channel record
    const channel = await this.channelRepo.createIfTypeAbsent({
      type: "discord",
      name,
      enabled: false, // Don't enable until tested
      config: { botToken, applicationId, guildIds },
      securityConfig: {
        mode: securityMode,
        pairingCodeTTL: 300, // 5 minutes
        maxPairingAttempts: 5,
        rateLimitPerMinute: 30,
      },
      status: "disconnected",
    });
    if (!channel) {
      throw new Error("Discord channel already configured. Update or remove it first.");
    }

    return channel;
  }

  /**
   * Add a new Slack channel
   */
  async addSlackChannel(
    name: string,
    botToken: string,
    appToken: string,
    signingSecret?: string,
    progressRelayMode: "minimal" | "curated" = "minimal",
    securityMode: "open" | "allowlist" | "pairing" = "pairing",
  ): Promise<Channel> {
    // Create channel record
    const channel = await this.channelRepo.create({
      type: "slack",
      name,
      enabled: false, // Don't enable until tested
      config: { botToken, appToken, signingSecret, progressRelayMode },
      securityConfig: {
        mode: securityMode,
        pairingCodeTTL: 300, // 5 minutes
        maxPairingAttempts: 5,
        rateLimitPerMinute: 30,
      },
      status: "disconnected",
    });

    return channel;
  }

  /**
   * Add a new WhatsApp channel
   */
  async addWhatsAppChannel(
    name: string,
    allowedNumbers?: string[],
    securityMode: "open" | "allowlist" | "pairing" = "pairing",
    selfChatMode: boolean = true,
    responsePrefix: string = "🤖",
    opts?: {
      ambientMode?: boolean;
      silentUnauthorized?: boolean;
      ingestNonSelfChatsInSelfChatMode?: boolean;
      trustedGroupMemoryOptIn?: boolean;
      sendReadReceipts?: boolean;
      deduplicationEnabled?: boolean;
      groupRoutingMode?: "all" | "mentionsOnly" | "mentionsOrCommands" | "commandsOnly";
    },
  ): Promise<Channel> {
    // Check if WhatsApp channel already exists
    const existing = await this.channelRepo.findByType("whatsapp");
    if (existing) {
      throw new Error("WhatsApp channel already configured. Update or remove it first.");
    }

    // Always clear any stale auth so a new QR is required for a new number.
    this.clearWhatsAppAuthDir();

    // Create channel record
    const channel = await this.channelRepo.createIfTypeAbsent({
      type: "whatsapp",
      name,
      enabled: false, // Don't enable until QR code is scanned
      config: {
        allowedNumbers,
        selfChatMode,
        responsePrefix,
        ...(opts?.sendReadReceipts !== undefined
          ? { sendReadReceipts: opts.sendReadReceipts }
          : {}),
        ...(opts?.deduplicationEnabled !== undefined
          ? { deduplicationEnabled: opts.deduplicationEnabled }
          : {}),
        ...(opts?.groupRoutingMode ? { groupRoutingMode: opts.groupRoutingMode } : {}),
        ...(opts?.trustedGroupMemoryOptIn !== undefined
          ? { trustedGroupMemoryOptIn: opts.trustedGroupMemoryOptIn }
          : {}),
        ...(opts?.ambientMode ? { ambientMode: true } : {}),
        ...(opts?.silentUnauthorized ? { silentUnauthorized: true } : {}),
        ...(opts?.ingestNonSelfChatsInSelfChatMode
          ? { ingestNonSelfChatsInSelfChatMode: true }
          : {}),
      },
      securityConfig: {
        mode: securityMode,
        allowedUsers: allowedNumbers,
        pairingCodeTTL: 300, // 5 minutes
        maxPairingAttempts: 5,
        rateLimitPerMinute: 30,
      },
      status: "disconnected",
    });
    if (!channel) {
      throw new Error("WhatsApp channel already configured. Update or remove it first.");
    }

    return channel;
  }

  /**
   * Add a new iMessage channel
   */
  async addImessageChannel(
    name: string,
    cliPath?: string,
    dbPath?: string,
    allowedContacts?: string[],
    securityMode: "open" | "allowlist" | "pairing" = "pairing",
    dmPolicy: "open" | "allowlist" | "pairing" | "disabled" = "pairing",
    groupPolicy: "open" | "allowlist" | "disabled" = "allowlist",
    opts?: {
      ambientMode?: boolean;
      silentUnauthorized?: boolean;
      captureSelfMessages?: boolean;
    },
  ): Promise<Channel> {
    // Check if iMessage channel already exists
    const existing = await this.channelRepo.findByType("imessage");
    if (existing) {
      throw new Error("iMessage channel already configured. Update or remove it first.");
    }

    // Create channel record
    const channel = await this.channelRepo.createIfTypeAbsent({
      type: "imessage",
      name,
      enabled: false, // Don't enable until connected
      config: {
        cliPath,
        dbPath,
        allowedContacts,
        dmPolicy,
        groupPolicy,
        ...(opts?.ambientMode ? { ambientMode: true } : {}),
        ...(opts?.silentUnauthorized ? { silentUnauthorized: true } : {}),
        ...(opts?.captureSelfMessages ? { captureSelfMessages: true } : {}),
      },
      securityConfig: {
        mode: securityMode,
        allowedUsers: allowedContacts,
        pairingCodeTTL: 300, // 5 minutes
        maxPairingAttempts: 5,
        rateLimitPerMinute: 30,
      },
      status: "disconnected",
    });
    if (!channel) {
      throw new Error("iMessage channel already configured. Update or remove it first.");
    }

    return channel;
  }

  /**
   * Add a new Signal channel
   */
  async addSignalChannel(
    name: string,
    phoneNumber: string,
    dataDir?: string,
    securityMode: "open" | "allowlist" | "pairing" = "pairing",
    mode: "native" | "daemon" = "native",
    trustMode: "tofu" | "always" | "manual" = "tofu",
    dmPolicy: "open" | "allowlist" | "pairing" | "disabled" = "pairing",
    groupPolicy: "open" | "allowlist" | "disabled" = "allowlist",
    allowedNumbers?: string[],
    sendReadReceipts: boolean = true,
    sendTypingIndicators: boolean = true,
  ): Promise<Channel> {
    // Check if Signal channel already exists
    const existing = await this.channelRepo.findByType("signal");
    if (existing) {
      throw new Error("Signal channel already configured. Update or remove it first.");
    }

    // Create channel record
    const channel = await this.channelRepo.createIfTypeAbsent({
      type: "signal",
      name,
      enabled: false, // Don't enable until connected
      config: {
        phoneNumber,
        dataDir,
        mode,
        trustMode,
        dmPolicy,
        groupPolicy,
        allowedNumbers,
        sendReadReceipts,
        sendTypingIndicators,
      },
      securityConfig: {
        mode: securityMode,
        allowedUsers: [],
        pairingCodeTTL: 300, // 5 minutes
        maxPairingAttempts: 5,
        rateLimitPerMinute: 30,
      },
      status: "disconnected",
    });
    if (!channel) {
      throw new Error("Signal channel already configured. Update or remove it first.");
    }

    return channel;
  }

  /**
   * Add a new Mattermost channel
   */
  async addMattermostChannel(
    name: string,
    serverUrl: string,
    token: string,
    teamId?: string,
    securityMode: "open" | "allowlist" | "pairing" = "pairing",
  ): Promise<Channel> {
    // Check if Mattermost channel already exists
    const existing = await this.channelRepo.findByType("mattermost");
    if (existing) {
      throw new Error("Mattermost channel already configured. Update or remove it first.");
    }

    // Create channel record
    const channel = await this.channelRepo.createIfTypeAbsent({
      type: "mattermost",
      name,
      enabled: false, // Don't enable until connected
      config: {
        serverUrl,
        token,
        teamId,
      },
      securityConfig: {
        mode: securityMode,
        allowedUsers: [],
        pairingCodeTTL: 300, // 5 minutes
        maxPairingAttempts: 5,
        rateLimitPerMinute: 30,
      },
      status: "disconnected",
    });
    if (!channel) {
      throw new Error("Mattermost channel already configured. Update or remove it first.");
    }

    return channel;
  }

  /**
   * Add a new Matrix channel
   */
  async addMatrixChannel(
    name: string,
    homeserver: string,
    userId: string,
    accessToken: string,
    deviceId?: string,
    roomIds?: string[],
    securityMode: "open" | "allowlist" | "pairing" = "pairing",
  ): Promise<Channel> {
    // Check if Matrix channel already exists
    const existing = await this.channelRepo.findByType("matrix");
    if (existing) {
      throw new Error("Matrix channel already configured. Update or remove it first.");
    }

    // Create channel record
    const channel = await this.channelRepo.createIfTypeAbsent({
      type: "matrix",
      name,
      enabled: false, // Don't enable until connected
      config: {
        homeserver,
        userId,
        accessToken,
        deviceId,
        roomIds,
      },
      securityConfig: {
        mode: securityMode,
        allowedUsers: [],
        pairingCodeTTL: 300, // 5 minutes
        maxPairingAttempts: 5,
        rateLimitPerMinute: 30,
      },
      status: "disconnected",
    });
    if (!channel) {
      throw new Error("Matrix channel already configured. Update or remove it first.");
    }

    return channel;
  }

  /**
   * Add a new LINE channel
   */
  async addLineChannel(
    name: string,
    channelAccessToken: string,
    channelSecret: string,
    webhookPort: number = 3100,
    securityMode: "open" | "allowlist" | "pairing" = "pairing",
  ): Promise<Channel> {
    // Check if LINE channel already exists
    const existing = await this.channelRepo.findByType("line");
    if (existing) {
      throw new Error("LINE channel already configured. Update or remove it first.");
    }

    // Create channel record
    const channel = await this.channelRepo.createIfTypeAbsent({
      type: "line",
      name,
      enabled: false, // Don't enable until connected
      config: {
        channelAccessToken,
        channelSecret,
        webhookPort,
      },
      securityConfig: {
        mode: securityMode,
        allowedUsers: [],
        pairingCodeTTL: 300,
        maxPairingAttempts: 5,
        rateLimitPerMinute: 30,
      },
      status: "disconnected",
    });
    if (!channel) {
      throw new Error("LINE channel already configured. Update or remove it first.");
    }

    return channel;
  }

  /**
   * Add a new BlueBubbles channel
   */
  async addBlueBubblesChannel(
    name: string,
    serverUrl: string,
    password: string,
    webhookPort: number = 3101,
    allowedContacts?: string[],
    securityMode: "open" | "allowlist" | "pairing" = "pairing",
    opts?: {
      ambientMode?: boolean;
      silentUnauthorized?: boolean;
      captureSelfMessages?: boolean;
      webhookSecret?: string;
    },
  ): Promise<Channel> {
    // Check if BlueBubbles channel already exists
    const existing = await this.channelRepo.findByType("bluebubbles");
    if (existing) {
      throw new Error("BlueBubbles channel already configured. Update or remove it first.");
    }

    // Create channel record
    const channel = await this.channelRepo.createIfTypeAbsent({
      type: "bluebubbles",
      name,
      enabled: false, // Don't enable until connected
      config: {
        serverUrl,
        password,
        webhookPort,
        webhookSecret: opts?.webhookSecret || password,
        allowedContacts,
        ...(opts?.ambientMode ? { ambientMode: true } : {}),
        ...(opts?.silentUnauthorized ? { silentUnauthorized: true } : {}),
        ...(opts?.captureSelfMessages ? { captureSelfMessages: true } : {}),
      },
      securityConfig: {
        mode: securityMode,
        allowedUsers: allowedContacts || [],
        pairingCodeTTL: 300,
        maxPairingAttempts: 5,
        rateLimitPerMinute: 30,
      },
      status: "disconnected",
    });
    if (!channel) {
      throw new Error("BlueBubbles channel already configured. Update or remove it first.");
    }

    return channel;
  }

  /**
   * Add a new Google Chat channel
   */
  async addGoogleChatChannel(
    name: string,
    serviceAccountKeyPath: string,
    projectId?: string,
    webhookPort: number = 3979,
    webhookPath: string = "/googlechat/webhook",
    webhookSecret?: string,
    securityMode: "open" | "allowlist" | "pairing" = "pairing",
  ): Promise<Channel> {
    const existing = await this.channelRepo.findByType("googlechat");
    if (existing) {
      throw new Error("Google Chat channel already configured. Update or remove it first.");
    }

    const channel = await this.channelRepo.createIfTypeAbsent({
      type: "googlechat",
      name,
      enabled: false,
      config: {
        serviceAccountKeyPath,
        projectId,
        webhookPort,
        webhookPath,
        webhookSecret,
      },
      securityConfig: {
        mode: securityMode,
        allowedUsers: [],
        pairingCodeTTL: 300,
        maxPairingAttempts: 5,
        rateLimitPerMinute: 30,
      },
      status: "disconnected",
    });
    if (!channel) {
      throw new Error("Google Chat channel already configured. Update or remove it first.");
    }

    return channel;
  }

  /**
   * Add a new Email channel
   */
  async addEmailChannel(
    name: string,
    email: string | undefined,
    password: string | undefined,
    imapHost: string | undefined,
    smtpHost: string | undefined,
    displayName?: string,
    allowedSenders?: string[],
    subjectFilter?: string,
    _securityMode: "open" | "allowlist" | "pairing" = "open",
    options?: {
      protocol?: "imap-smtp" | "loom";
      authMethod?: "password" | "oauth";
      oauthProvider?: "microsoft";
      oauthClientId?: string;
      oauthClientSecret?: string;
      oauthTenant?: string;
      accessToken?: string;
      refreshToken?: string;
      tokenExpiresAt?: number;
      scopes?: string[];
      imapPort?: number;
      smtpPort?: number;
      loomBaseUrl?: string;
      loomAccessToken?: string;
      loomIdentity?: string;
      loomMailboxFolder?: string;
      loomPollInterval?: number;
    },
  ): Promise<Channel> {
    // Check if Email channel already exists
    const existing = await this.channelRepo.findByType("email");
    if (existing) {
      throw new Error("Email channel already configured. Update or remove it first.");
    }

    const protocol = options?.protocol === "loom" ? "loom" : "imap-smtp";
    const authMethod = options?.authMethod === "oauth" ? "oauth" : "password";

    if (protocol === "imap-smtp" && authMethod === "password") {
      const unsupportedSetupMessage = getUnsupportedManualEmailSetupMessage({
        email,
        imapHost,
        smtpHost,
      });
      if (unsupportedSetupMessage) {
        throw new Error(unsupportedSetupMessage);
      }
    }

    const config =
      protocol === "loom"
        ? {
            protocol: "loom",
            loomBaseUrl: options?.loomBaseUrl,
            loomAccessToken: options?.loomAccessToken,
            loomIdentity: options?.loomIdentity,
            loomMailboxFolder: options?.loomMailboxFolder ?? "INBOX",
            loomPollInterval: options?.loomPollInterval ?? 30000,
            displayName,
            silentUnauthorized: true,
          }
        : {
            protocol: "imap-smtp",
            authMethod,
            oauthProvider: options?.oauthProvider,
            oauthClientId: options?.oauthClientId,
            oauthClientSecret: options?.oauthClientSecret,
            oauthTenant: options?.oauthTenant,
            accessToken: options?.accessToken,
            refreshToken: options?.refreshToken,
            tokenExpiresAt: options?.tokenExpiresAt,
            scopes: options?.scopes,
            email,
            password,
            imapHost,
            imapPort: options?.imapPort ?? 993,
            imapSecure: true,
            smtpHost,
            smtpPort: options?.smtpPort ?? 587,
            smtpSecure: false,
            displayName,
            allowedSenders,
            subjectFilter,
            silentUnauthorized: true,
          };

    // Create channel record
    const channel = await this.channelRepo.createIfTypeAbsent({
      type: "email",
      name,
      enabled: false, // Don't enable until connected
      config,
      securityConfig: {
        mode: "open",
        allowedUsers: [],
        pairingCodeTTL: 300,
        maxPairingAttempts: 5,
        rateLimitPerMinute: 30,
      },
      status: "disconnected",
    });
    if (!channel) {
      throw new Error("Email channel already configured. Update or remove it first.");
    }

    return channel;
  }

  /**
   * Add a new Feishu / Lark channel
   */
  async addFeishuChannel(
    name: string,
    appId: string,
    appSecret: string,
    verificationToken?: string,
    encryptKey?: string,
    webhookPort: number = 3980,
    webhookPath: string = "/feishu/webhook",
    securityMode: "open" | "allowlist" | "pairing" = "pairing",
  ): Promise<Channel> {
    const existing = await this.channelRepo.findByType("feishu");
    if (existing) {
      throw new Error("Feishu / Lark channel already configured. Update or remove it first.");
    }

    const channel = await this.channelRepo.createIfTypeAbsent({
      type: "feishu",
      name,
      enabled: false,
      config: {
        appId,
        appSecret,
        verificationToken,
        encryptKey,
        webhookPort,
        webhookPath,
      },
      securityConfig: {
        mode: securityMode,
        allowedUsers: [],
        pairingCodeTTL: 300,
        maxPairingAttempts: 5,
        rateLimitPerMinute: 30,
      },
      status: "disconnected",
    });
    if (!channel) {
      throw new Error("Feishu / Lark channel already configured. Update or remove it first.");
    }

    return channel;
  }

  /**
   * Add a new WeCom channel
   */
  async addWeComChannel(
    name: string,
    corpId: string,
    agentId: number,
    secret: string,
    token: string,
    encodingAESKey?: string,
    webhookPort: number = 3981,
    webhookPath: string = "/wecom/webhook",
    securityMode: "open" | "allowlist" | "pairing" = "pairing",
  ): Promise<Channel> {
    const existing = await this.channelRepo.findByType("wecom");
    if (existing) {
      throw new Error("WeCom channel already configured. Update or remove it first.");
    }

    const channel = await this.channelRepo.createIfTypeAbsent({
      type: "wecom",
      name,
      enabled: false,
      config: {
        corpId,
        agentId,
        secret,
        token,
        encodingAESKey,
        webhookPort,
        webhookPath,
      },
      securityConfig: {
        mode: securityMode,
        allowedUsers: [],
        pairingCodeTTL: 300,
        maxPairingAttempts: 5,
        rateLimitPerMinute: 30,
      },
      status: "disconnected",
    });
    if (!channel) {
      throw new Error("WeCom channel already configured. Update or remove it first.");
    }

    return channel;
  }

  /**
   * Add a new WhatsApp Business Cloud API channel
   */
  async addWhatsAppCloudChannel(
    name: string,
    config: {
      phoneNumberId: string;
      accessToken: string;
      appSecret: string;
      verifyToken: string;
      graphApiVersion?: string;
      fallbackTemplateName?: string;
      fallbackTemplateLanguage?: string;
      webhookPort?: number;
      webhookPath?: string;
    },
    securityMode: "open" | "allowlist" | "pairing" = "pairing",
  ): Promise<Channel> {
    if (await this.channelRepo.findByType("whatsapp_cloud")) {
      throw new Error("WhatsApp Cloud channel already configured. Update or remove it first.");
    }
    return this.channelRepo.create({
      type: "whatsapp_cloud",
      name,
      enabled: false,
      config: {
        ...config,
        // A business number is public; answering every stranger with a
        // pairing prompt is spam and, on paid channels, a cost amplifier.
        silentUnauthorized: true,
        webhookPort: config.webhookPort ?? 3982,
        webhookPath: config.webhookPath ?? "/whatsapp-cloud/webhook",
      },
      securityConfig: {
        mode: securityMode,
        allowedUsers: [],
        pairingCodeTTL: 300,
        maxPairingAttempts: 5,
        rateLimitPerMinute: 30,
      },
      status: "disconnected",
    });
  }

  /**
   * Add a new Twilio SMS channel
   */
  async addTwilioSmsChannel(
    name: string,
    config: {
      accountSid: string;
      authToken: string;
      fromNumber?: string;
      messagingServiceSid?: string;
      webhookPublicUrl: string;
      webhookPort?: number;
      webhookPath?: string;
      statusPath?: string;
    },
    securityMode: "open" | "allowlist" | "pairing" = "pairing",
  ): Promise<Channel> {
    if (await this.channelRepo.findByType("twilio_sms")) {
      throw new Error("Twilio SMS channel already configured. Update or remove it first.");
    }
    return this.channelRepo.create({
      type: "twilio_sms",
      name,
      enabled: false,
      config: {
        ...config,
        // Every reply to an unknown sender is a billed SMS; stay silent until paired.
        silentUnauthorized: true,
        webhookPort: config.webhookPort ?? 3983,
        webhookPath: config.webhookPath ?? "/twilio-sms/webhook",
        statusPath: config.statusPath ?? "/twilio-sms/status",
      },
      securityConfig: {
        mode: securityMode,
        allowedUsers: [],
        pairingCodeTTL: 300,
        maxPairingAttempts: 5,
        rateLimitPerMinute: 30,
      },
      status: "disconnected",
    });
  }

  /**
   * Update a channel configuration
   */
  async updateChannel(channelId: string, updates: Partial<Channel>): Promise<void> {
    await this.channelRepo.update(channelId, updates);

    if (updates.config === undefined && updates.securityConfig === undefined) return;

    const channel = await this.channelRepo.findById(channelId);
    if (!channel) return;
    this.assertChannelConfigAvailable(channel);

    const adapter =
      this.router.getAdapterByChannelId(channelId) ||
      ((await this.channelRepo.findAllByType(channel.type)).length === 1
        ? this.router.getAdapter(channel.type as ChannelType)
        : undefined);
    if (channel.type === "teams") {
      await loadChannelAdapterModule(channel.type);
      const reconnect = channel.enabled && adapter?.status === "connected";
      await adapter?.disconnect();
      this.router.unregisterAdapter(channelId);
      const replacement = this.createAdapterForChannel(channel);
      this.router.registerAdapter(replacement, channel.id);
      if (reconnect) await replacement.connect();
      return;
    }
    if (updates.config === undefined) return;
    if (this.isMicrosoftEmailOAuthChannel(channel)) {
      if (adapter) {
        void adapter.disconnect().catch(() => undefined);
      }
      this.router.unregisterAdapter(channelId);
      return;
    }
    if (adapter?.updateConfig) {
      adapter.updateConfig(channel.config as ChannelConfig);
    }
  }

  /**
   * Enable a channel and connect
   */
  async enableChannel(channelId: string): Promise<void> {
    const channel = await this.channelRepo.findById(channelId);
    if (!channel) {
      throw new Error("Channel not found");
    }

    if (this.isMicrosoftEmailOAuthChannel(channel)) {
      await this.connectMicrosoftEmailGraphChannel(channel);
      return;
    }

    // Create and register adapter if not already done
    await loadChannelAdapterModule(channel.type);
    let adapter =
      this.router.getAdapterByChannelId(channelId) ||
      ((await this.channelRepo.findAllByType(channel.type)).length === 1
        ? this.router.getAdapter(channel.type as ChannelType)
        : undefined);
    if (!adapter) {
      adapter = this.createAdapterForChannel(channel);
      this.router.registerAdapter(adapter, channel.id);
    }

    // Update channel state
    await this.channelRepo.update(channelId, { enabled: true });

    // Connect
    await adapter.connect();
  }

  /**
   * Disable a channel and disconnect
   */
  async disableChannel(channelId: string): Promise<void> {
    const channel = await this.channelRepo.findById(channelId);
    if (!channel) {
      throw new Error("Channel not found");
    }

    const adapter =
      this.router.getAdapterByChannelId(channelId) ||
      ((await this.channelRepo.findAllByType(channel.type)).length === 1
        ? this.router.getAdapter(channel.type as ChannelType)
        : undefined);
    if (adapter) {
      await adapter.disconnect();
    }

    await this.channelRepo.update(channelId, { enabled: false, status: "disconnected" });
  }

  /**
   * Enable WhatsApp channel and set up QR code forwarding
   * This method connects the WhatsApp adapter and forwards QR codes to the renderer
   */
  async enableWhatsAppWithQRForwarding(channelId: string): Promise<void> {
    const channel = await this.channelRepo.findById(channelId);
    if (!channel || channel.type !== "whatsapp") {
      throw new Error("WhatsApp channel not found");
    }

    // Create and register adapter if not already done
    await loadChannelAdapterModule(channel.type);
    let adapter = this.router.getAdapter("whatsapp") as WhatsAppAdapter | undefined;
    if (!adapter) {
      adapter = this.createAdapterForChannel(channel) as WhatsAppAdapter;
      this.router.registerAdapter(adapter);
    }

    // Set up QR code forwarding to renderer
    const mainWindow = this.router.getMainWindow();
    if (mainWindow && !mainWindow.isDestroyed()) {
      adapter.onQrCode((qr: string) => {
        console.log("WhatsApp QR code received, forwarding to renderer");
        if (!mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.WHATSAPP_QR_CODE, qr);
        }
      });

      adapter.onStatusChange((status, error) => {
        console.log(`WhatsApp status changed to: ${status}`);
        if (!mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.WHATSAPP_STATUS, {
            status,
            error: error?.message,
          });
          // Update channel status in database (best effort; the listener stays synchronous)
          const recordStatus = (updates: Partial<Channel>) => {
            void this.channelRepo.update(channelId, updates).catch((updateError) => {
              console.error("Failed to record WhatsApp channel status:", updateError);
            });
          };
          if (status === "connected") {
            mainWindow.webContents.send(IPC_CHANNELS.WHATSAPP_CONNECTED);
            recordStatus({
              enabled: true,
              status: "connected",
              botUsername: adapter?.botUsername,
            });
          } else if (status === "error") {
            recordStatus({ status: "error" });
          } else if (status === "disconnected") {
            recordStatus({ status: "disconnected" });
          }
        }
      });
    }

    // Update channel state to connecting
    await this.channelRepo.update(channelId, { enabled: true, status: "connecting" });

    // Connect (this will trigger QR code generation)
    await adapter.connect();
  }

  /**
   * Get WhatsApp channel info including QR code
   */
  async getWhatsAppInfo(): Promise<{ qrCode?: string; phoneNumber?: string; status?: string }> {
    const channel = await this.channelRepo.findByType("whatsapp");
    if (!channel) {
      return {};
    }

    const adapter = this.router.getAdapter("whatsapp") as WhatsAppAdapter | undefined;
    if (!adapter) {
      return { status: channel.status };
    }

    return {
      qrCode: adapter.qrCode,
      phoneNumber: adapter.botUsername,
      status: adapter.status,
    };
  }

  /**
   * Logout from WhatsApp and clear credentials
   */
  async whatsAppLogout(): Promise<void> {
    const adapter = this.router.getAdapter("whatsapp") as WhatsAppAdapter | undefined;
    if (adapter) {
      await adapter.logout();
    } else {
      this.clearWhatsAppAuthDir();
    }

    const channel = await this.channelRepo.findByType("whatsapp");
    if (channel) {
      await this.channelRepo.update(channel.id, {
        enabled: false,
        status: "disconnected",
        botUsername: undefined,
      });
    }
  }

  /**
   * Remove a channel
   */
  async removeChannel(channelId: string): Promise<void> {
    const channel = await this.channelRepo.findById(channelId);
    if (!channel) return;

    if (channel.type === "whatsapp") {
      await loadChannelAdapterModule(channel.type);
      const adapter = this.router.getAdapter("whatsapp") as WhatsAppAdapter | undefined;
      if (adapter) {
        await adapter.logout();
      } else {
        const tempAdapter = this.createAdapterForChannel(channel) as WhatsAppAdapter;
        await tempAdapter.logout();
      }
      this.clearWhatsAppAuthDir(channel);
    } else {
      await this.disableChannel(channelId);
    }

    // Delete the channel and all associated records atomically.
    await this.channelRepo.delete(channelId);
    this.router.unregisterAdapter(channelId);

    if (channel.type === "whatsapp_cloud" || channel.type === "twilio_sms") {
      // Spooled messages and held replies contain message content.
      await fs.promises
        .rm(this.getWebhookStateDir(channelId), { recursive: true, force: true })
        .catch((error) => logger.warn("Failed to remove webhook channel state:", error));
    }
  }

  /**
   * Test a channel connection without enabling it
   */
  async testChannel(
    channelId: string,
  ): Promise<{ success: boolean; error?: string; botUsername?: string }> {
    const channel = await this.channelRepo.findById(channelId);
    if (!channel) {
      return { success: false, error: "Channel not found" };
    }

    try {
      if (channel.type === "email" && this.isMicrosoftEmailOAuthChannel(channel)) {
        await this.validateMicrosoftEmailGraphReadAccess(channel);
        return {
          success: true,
          botUsername: this.getMicrosoftEmailIdentity(channel),
        };
      }

      await loadChannelAdapterModule(channel.type);
      const adapter = this.createAdapterForChannel(channel);
      let info: Awaited<ReturnType<ChannelAdapter["getInfo"]>>;
      if (adapter.probe) {
        info = await adapter.probe();
      } else {
        try {
          await adapter.connect();
          info = await adapter.getInfo();
        } finally {
          await adapter.disconnect().catch(() => undefined);
        }
      }

      return {
        success: true,
        botUsername: info.botUsername,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * Get all channels
   */
  async getChannels(): Promise<Channel[]> {
    // Older databases can still hold rows of retired channel types (Twitch, X).
    // They have no adapter, so they are not offered anywhere.
    return (await this.channelRepo.findAll()).filter((channel) =>
      (CHANNEL_TYPES as readonly string[]).includes(channel.type),
    );
  }

  /**
   * Get a channel by ID
   */
  async getChannel(channelId: string): Promise<Channel | undefined> {
    return this.channelRepo.findById(channelId);
  }

  /**
   * Get channel by type
   */
  async getChannelByType(type: string): Promise<Channel | undefined> {
    return this.channelRepo.findByType(type);
  }

  // User Management

  /**
   * Generate a pairing code for a user
   */
  async generatePairingCode(
    channelId: string,
    userId?: string,
    displayName?: string,
    contextType: "dm" | "group" = "dm",
  ): Promise<string> {
    const channel = await this.channelRepo.findById(channelId);
    if (!channel) {
      throw new Error("Channel not found");
    }
    return this.securityManager.generatePairingCode(channel, userId, displayName, contextType);
  }

  /**
   * Grant access to a user
   */
  async grantUserAccess(
    channelId: string,
    userId: string,
    displayName?: string,
    contextType: "dm" | "group" | "both" = "dm",
  ): Promise<void> {
    await this.securityManager.grantAccess(channelId, userId, displayName, contextType);
  }

  /**
   * Revoke user access
   */
  async revokeUserAccess(
    channelId: string,
    userId: string,
    contextType: "dm" | "group" | "both" = "both",
  ): Promise<void> {
    await this.securityManager.revokeAccess(channelId, userId, contextType);
  }

  /**
   * Get users for a channel
   * Automatically cleans up expired pending pairing entries
   */
  async getChannelUsers(
    channelId: string,
  ): Promise<ReturnType<typeof this.userRepo.findByChannelId>> {
    // Use securityManager to trigger cleanup of expired pending entries
    return this.securityManager.getChannelUsers(channelId);
  }

  // Messaging

  /**
   * Send a message to a channel chat
   */
  async sendMessage(
    channelType: ChannelType,
    chatId: string,
    text: string,
    options?: {
      channelDbId?: string;
      replyTo?: string;
      parseMode?: "text" | "markdown" | "html";
      idempotencyKey?: string;
    },
  ): Promise<string> {
    return this.router.sendMessage(
      channelType,
      {
        chatId,
        text,
        idempotencyKey: options?.idempotencyKey,
        replyTo: options?.replyTo,
        parseMode: options?.parseMode,
      },
      options?.channelDbId,
    );
  }

  /**
   * Send a message to a session's chat
   */
  async sendMessageToSession(
    sessionId: string,
    text: string,
    options?: { replyTo?: string; parseMode?: "text" | "markdown" | "html" },
  ): Promise<string | null> {
    const session = await this.sessionManager.getSession(sessionId);
    if (!session) {
      console.error("Session not found:", sessionId);
      return null;
    }

    const channel = await this.channelRepo.findById(session.channelId);
    if (!channel) {
      console.error("Channel not found:", session.channelId);
      return null;
    }

    return this.router.sendMessage(
      channel.type as ChannelType,
      {
        chatId: session.chatId,
        text,
        replyTo: options?.replyTo,
        parseMode: options?.parseMode,
      },
      channel.id,
    );
  }

  /**
   * Get distinct chat IDs for a channel, ordered by most recent message.
   */
  async getDistinctChatIds(
    channelId: string,
    limit = 50,
  ): Promise<Array<{ chatId: string; lastTimestamp: number }>> {
    return this.messageRepo.getDistinctChatIds(channelId, limit);
  }

  // Events

  /**
   * Register an event handler
   */
  onEvent(handler: GatewayEventHandler): void {
    this.router.onEvent(handler);
  }

  // Task response methods

  /**
   * Send a task update to the channel
   */
  async sendTaskUpdate(taskId: string, text: string): Promise<void> {
    return this.router.sendTaskUpdate(taskId, text);
  }

  /**
   * Handle task completion
   */
  async handleTaskCompletion(taskId: string, result?: string): Promise<void> {
    return this.router.handleTaskCompletion(taskId, result);
  }

  /**
   * Handle task failure
   */
  async handleTaskFailure(taskId: string, error: string): Promise<void> {
    return this.router.handleTaskFailure(taskId, error);
  }

  // Private methods

  private resolveWhatsAppAuthDir(channel?: Channel): string {
    const configured = (channel?.config as { authDir?: string } | undefined)?.authDir;
    if (configured && configured.trim()) {
      return configured;
    }
    return path.join(getUserDataDir(), "whatsapp-auth");
  }

  private clearWhatsAppAuthDir(channel?: Channel): void {
    try {
      const authDir = this.resolveWhatsAppAuthDir(channel);
      if (fs.existsSync(authDir)) {
        fs.rmSync(authDir, { recursive: true, force: true });
      }
    } catch (error) {
      console.error("Failed to clear WhatsApp auth directory:", error);
    }
  }

  /**
   * Delete channels whose type is no longer supported (the discontinued Twitch
   * and X channels): the row with its sealed config and credentials, and its
   * pairings, sessions and message log. Tasks those channels created are kept.
   * There is no adapter to log out. A failing row is retried on the next start.
   */
  private async removeRetiredChannels(): Promise<void> {
    let channels: Channel[];
    try {
      channels = await this.channelRepo.findAll();
    } catch (error) {
      logger.warn("Failed to list channels for retired channel cleanup:", error);
      return;
    }

    const removedByType = new Map<string, number>();
    for (const channel of channels) {
      if ((CHANNEL_TYPES as readonly string[]).includes(channel.type)) continue;
      try {
        await this.channelRepo.delete(channel.id);
      } catch (error) {
        logger.warn(`Failed to remove retired ${channel.type} channel ${channel.id}:`, error);
        continue;
      }
      removedByType.set(channel.type, (removedByType.get(channel.type) ?? 0) + 1);
      // Channel ids are UUIDs; never resolve a recursive delete from anything else.
      if (/^[A-Za-z0-9_-]+$/.test(channel.id)) {
        await fs.promises
          .rm(this.getWebhookStateDir(channel.id), { recursive: true, force: true })
          .catch((error) => logger.warn("Failed to remove retired channel state:", error));
      }
    }

    if (removedByType.size > 0) {
      const summary = [...removedByType].map(([type, count]) => `${type} x${count}`).join(", ");
      logger.info(`Removed discontinued channels: ${summary}`);
    }
  }

  /**
   * Load and register channel adapters
   */
  private async loadChannels(): Promise<void> {
    const channels = await this.getChannels();

    for (const channel of channels) {
      try {
        if (this.isMicrosoftEmailOAuthChannel(channel)) {
          continue;
        }
        await loadChannelAdapterModule(channel.type);
        const adapter = this.createAdapterForChannel(channel);
        this.router.registerAdapter(adapter, channel.id);
      } catch (error) {
        console.error(`Failed to create adapter for channel ${channel.type}:`, error);
      }
    }
  }

  private isMicrosoftEmailOAuthChannel(channel: Channel): boolean {
    if (channel.type !== "email") return false;
    return (
      (channel.config.authMethod as string | undefined) === "oauth" &&
      (channel.config.oauthProvider as string | undefined) === "microsoft"
    );
  }

  private getMicrosoftEmailIdentity(channel: Channel): string | undefined {
    const email = channel.config.email as string | undefined;
    return email?.trim() || undefined;
  }

  private async connectMicrosoftEmailGraphChannels(
    options: ChannelConnectOptions = {},
  ): Promise<void> {
    const channels = (await this.channelRepo.findEnabled()).filter((channel) =>
      this.isMicrosoftEmailOAuthChannel(channel),
    );

    for (const channel of channels) {
      try {
        await withTimeout(
          this.connectMicrosoftEmailGraphChannel(channel, options),
          options.timeoutMs,
          `Timed out connecting Microsoft Outlook email channel ${channel.id}`,
        );
      } catch (error) {
        console.error("Failed to connect Microsoft Outlook email channel:", error);
      }
    }
  }

  private async connectMicrosoftEmailGraphChannel(
    channel: Channel,
    options: ChannelConnectOptions = {},
  ): Promise<void> {
    this.router.unregisterAdapter(channel.id);
    await this.channelRepo.update(channel.id, { enabled: true, status: "connecting" });

    try {
      await this.validateMicrosoftEmailGraphReadAccess(channel, options);
      await this.channelRepo.update(channel.id, {
        enabled: true,
        status: "connected",
        botUsername: this.getMicrosoftEmailIdentity(channel),
      });
    } catch (error) {
      await this.channelRepo.update(channel.id, { status: "error" });
      throw error;
    }
  }

  private async validateMicrosoftEmailGraphReadAccess(
    channel: Channel,
    options: ChannelConnectOptions = {},
  ): Promise<void> {
    const oauthClientId = channel.config.oauthClientId as string | undefined;
    const refreshToken = channel.config.refreshToken as string | undefined;
    const accessToken =
      (channel.config.microsoftGraphAccessToken as string | undefined) ||
      (channel.config.accessToken as string | undefined);
    const tokenExpiresAt =
      (channel.config.microsoftGraphTokenExpiresAt as number | undefined) ||
      (channel.config.tokenExpiresAt as number | undefined);
    const tokenScopes = Array.isArray(channel.config.microsoftGraphTokenScopes)
      ? (channel.config.microsoftGraphTokenScopes as string[])
      : Array.isArray(channel.config.scopes)
        ? (channel.config.scopes as string[])
        : undefined;
    if (
      accessToken &&
      (!tokenExpiresAt || Date.now() < tokenExpiresAt - 2 * 60 * 1000) &&
      tokenScopes?.includes("https://graph.microsoft.com/Mail.ReadWrite")
    ) {
      await this.probeMicrosoftGraphReadAccess(accessToken, options);
      return;
    }

    if (!oauthClientId || !refreshToken) {
      if (accessToken && (!tokenExpiresAt || Date.now() < tokenExpiresAt - 2 * 60 * 1000)) {
        await this.probeMicrosoftGraphReadAccess(accessToken, options);
        return;
      }
      throw new Error(
        "Outlook sync test failed: reconnect the Outlook email channel so CoWork can request Microsoft Graph Mail.ReadWrite access.",
      );
    }

    const refreshed = await refreshMicrosoftEmailAccessToken({
      clientId: oauthClientId,
      clientSecret: channel.config.oauthClientSecret as string | undefined,
      refreshToken,
      tenant: (channel.config.oauthTenant as string | undefined) || MICROSOFT_EMAIL_DEFAULT_TENANT,
      scopes: [...MICROSOFT_EMAIL_GRAPH_READWRITE_SCOPES],
    });
    await this.probeMicrosoftGraphReadAccess(refreshed.accessToken, options);

    await this.channelRepo.update(channel.id, {
      config: {
        ...channel.config,
        microsoftGraphAccessToken: refreshed.accessToken,
        microsoftGraphTokenExpiresAt: refreshed.expiresIn
          ? Date.now() + refreshed.expiresIn * 1000
          : (channel.config.microsoftGraphTokenExpiresAt as number | undefined),
        microsoftGraphTokenScopes: normalizeMicrosoftEmailReadScopes(
          refreshed.scopes || MICROSOFT_EMAIL_GRAPH_READWRITE_SCOPES,
        ),
        refreshToken: refreshed.refreshToken || refreshToken,
        scopes: normalizeMicrosoftEmailReadScopes(
          refreshed.scopes || (channel.config.scopes as string[] | undefined),
        ),
      },
    });
  }

  private async probeMicrosoftGraphReadAccess(
    accessToken: string,
    options: ChannelConnectOptions = {},
  ): Promise<void> {
    const url = new URL("https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages");
    url.searchParams.set("$top", "1");
    url.searchParams.set("$select", "id");
    const controller = new AbortController();
    const timeout =
      options.timeoutMs && options.timeoutMs > 0
        ? setTimeout(() => controller.abort(), options.timeoutMs)
        : undefined;
    timeout?.unref?.();
    let response: Response;
    try {
      response = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: controller.signal,
      });
    } finally {
      if (timeout) clearTimeout(timeout);
    }
    if (response.ok) return;

    const rawText = typeof response.text === "function" ? await response.text() : "";
    let graphMessage = response.statusText || "Microsoft Graph request failed";
    if (rawText) {
      try {
        const data = JSON.parse(rawText) as { error?: { message?: string }; message?: string };
        graphMessage = data.error?.message || data.message || graphMessage;
      } catch {
        graphMessage = rawText;
      }
    }
    throw new Error(
      `Outlook sync test failed (${response.status}): ${graphMessage}. Reconnect with Microsoft Graph Mail.ReadWrite access.`,
    );
  }

  private async getEmailOAuthAccessToken(channelId: string): Promise<string> {
    const channel = await this.channelRepo.findById(channelId);
    if (!channel || channel.type !== "email") {
      throw new Error("Email channel not found");
    }

    if ((channel.config.authMethod as string | undefined) !== "oauth") {
      throw new Error("Email channel is not configured for OAuth");
    }

    const accessToken = channel.config.accessToken as string | undefined;
    const tokenExpiresAt = channel.config.tokenExpiresAt as number | undefined;
    const now = Date.now();
    if (accessToken && (!tokenExpiresAt || now < tokenExpiresAt - 2 * 60 * 1000)) {
      return accessToken;
    }

    if ((channel.config.oauthProvider as string | undefined) !== "microsoft") {
      throw new Error("Unsupported email OAuth provider");
    }

    const oauthClientId = channel.config.oauthClientId as string | undefined;
    const refreshToken = channel.config.refreshToken as string | undefined;
    if (!oauthClientId || !refreshToken) {
      if (accessToken) {
        return accessToken;
      }
      throw new Error("Email OAuth refresh token is required");
    }

    const refreshed = await refreshMicrosoftEmailAccessToken({
      clientId: oauthClientId,
      clientSecret: channel.config.oauthClientSecret as string | undefined,
      refreshToken,
      tenant: (channel.config.oauthTenant as string | undefined) || MICROSOFT_EMAIL_DEFAULT_TENANT,
    });

    const nextConfig = {
      ...channel.config,
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken || refreshToken,
      tokenExpiresAt: refreshed.expiresIn
        ? Date.now() + refreshed.expiresIn * 1000
        : tokenExpiresAt,
      scopes: normalizeMicrosoftEmailReadScopes(
        refreshed.scopes || (channel.config.scopes as string[] | undefined),
      ),
    };

    await this.channelRepo.update(channelId, { config: nextConfig });
    return refreshed.accessToken;
  }

  /**
   * Create an adapter for a channel
   */
  private createAdapterForChannel(channel: Channel): ChannelAdapter {
    this.assertChannelConfigAvailable(channel);

    switch (channel.type) {
      case "telegram":
        return createTelegramAdapter({
          enabled: channel.enabled,
          botToken: channel.config.botToken as string,
          webhookUrl: channel.config.webhookUrl as string | undefined,
        });

      case "discord":
        return createDiscordAdapter({
          enabled: channel.enabled,
          botToken: channel.config.botToken as string,
          applicationId: channel.config.applicationId as string,
          guildIds: channel.config.guildIds as string[] | undefined,
          groupRoutingMode: resolveGroupRoutingMode(channel.config.groupRoutingMode),
          ambientMode: channel.config.ambientMode === true,
        });

      case "slack":
        return createSlackAdapter({
          enabled: channel.enabled,
          botToken: channel.config.botToken as string,
          appToken: channel.config.appToken as string,
          signingSecret: channel.config.signingSecret as string | undefined,
          groupRoutingMode: resolveGroupRoutingMode(channel.config.groupRoutingMode),
          ambientMode: channel.config.ambientMode === true,
        });

      case "teams": {
        const appId = channel.config.appId as string,
          tenantId = channel.config.tenantId as string | undefined;
        const adapter = createTeamsAdapter({
          enabled: channel.enabled,
          appId,
          appPassword: channel.config.appPassword as string,
          tenantId,
          displayName: channel.config.displayName as string | undefined,
          webhookPort: channel.config.webhookPort as number | undefined,
        });
        const capturedConfig = authorizationFingerprint(channel.config);
        // Capture one stable sealed policy version without passing credentials to the worker.
        const binding = (async () => {
          const first = await this.teamsReferenceRepo.policy(channel.id);
          const current = await this.channelRepo.findById(channel.id);
          const second = await this.teamsReferenceRepo.policy(channel.id);
          if (
            !first ||
            first !== second ||
            !current ||
            current.configReadError ||
            current.type !== "teams" ||
            authorizationFingerprint(current.config) !== capturedConfig
          )
            return undefined;
          return first;
        })().catch(() => undefined);
        adapter.setDecisionReferencePersistence({
          save: async (reference) => {
            const policyHash = await binding;
            if (!policyHash || !tenantId) throw new Error("Teams reference binding unavailable");
            await this.teamsReferenceRepo.put({
              channelId: channel.id,
              appId,
              tenantId,
              policyHash,
              reference,
            });
          },
          load: async (chatId) => {
            const policyHash = await binding;
            if (!policyHash || !tenantId) return undefined;
            return this.teamsReferenceRepo.get({
              channelId: channel.id,
              chatId,
              appId,
              tenantId,
              policyHash,
            });
          },
        });
        return adapter;
      }

      case "whatsapp":
        return createWhatsAppAdapter({
          enabled: channel.enabled,
          allowedNumbers: channel.config.allowedNumbers as string[] | undefined,
          printQrToTerminal: true, // For debugging
          selfChatMode: (channel.config.selfChatMode as boolean | undefined) ?? true,
          sendReadReceipts: channel.config.sendReadReceipts as boolean | undefined,
          deduplicationEnabled: channel.config.deduplicationEnabled as boolean | undefined,
          groupRoutingMode: channel.config.groupRoutingMode as
            | "all"
            | "mentionsOnly"
            | "mentionsOrCommands"
            | "commandsOnly"
            | undefined,
          responsePrefix: (channel.config.responsePrefix as string | undefined) ?? "🤖",
        });

      case "imessage":
        return createImessageAdapter({
          enabled: channel.enabled,
          cliPath: channel.config.cliPath as string | undefined,
          dbPath: channel.config.dbPath as string | undefined,
          dmPolicy: channel.config.dmPolicy as
            | "open"
            | "allowlist"
            | "pairing"
            | "disabled"
            | undefined,
          groupPolicy: channel.config.groupPolicy as "open" | "allowlist" | "disabled" | undefined,
          allowedContacts: channel.config.allowedContacts as string[] | undefined,
          responsePrefix: channel.config.responsePrefix as string | undefined,
        });

      case "signal":
        return createSignalAdapter({
          enabled: channel.enabled,
          phoneNumber: channel.config.phoneNumber as string,
          cliPath: channel.config.cliPath as string | undefined,
          dataDir: channel.config.dataDir as string | undefined,
          mode: channel.config.mode as "native" | "daemon" | undefined,
          socketPath: channel.config.socketPath as string | undefined,
          trustMode: channel.config.trustMode as "tofu" | "always" | "manual" | undefined,
          dmPolicy: channel.config.dmPolicy as
            | "open"
            | "allowlist"
            | "pairing"
            | "disabled"
            | undefined,
          groupPolicy: channel.config.groupPolicy as "open" | "allowlist" | "disabled" | undefined,
          allowedNumbers: channel.config.allowedNumbers as string[] | undefined,
          sendReadReceipts: channel.config.sendReadReceipts as boolean | undefined,
          sendTypingIndicators: channel.config.sendTypingIndicators as boolean | undefined,
          responsePrefix: channel.config.responsePrefix as string | undefined,
        });

      case "mattermost":
        return createMattermostAdapter({
          enabled: channel.enabled,
          serverUrl: channel.config.serverUrl as string,
          token: channel.config.token as string,
          teamId: channel.config.teamId as string | undefined,
          responsePrefix: channel.config.responsePrefix as string | undefined,
        });

      case "matrix":
        return createMatrixAdapter({
          enabled: channel.enabled,
          homeserver: channel.config.homeserver as string,
          userId: channel.config.userId as string,
          accessToken: channel.config.accessToken as string,
          deviceId: channel.config.deviceId as string | undefined,
          roomIds: channel.config.roomIds as string[] | undefined,
          sendTypingIndicators: channel.config.sendTypingIndicators as boolean | undefined,
          sendReadReceipts: channel.config.sendReadReceipts as boolean | undefined,
          responsePrefix: channel.config.responsePrefix as string | undefined,
        });

      case "line":
        return createLineAdapter({
          enabled: channel.enabled,
          channelAccessToken: channel.config.channelAccessToken as string,
          channelSecret: channel.config.channelSecret as string,
          webhookPort: channel.config.webhookPort as number | undefined,
          webhookPath: channel.config.webhookPath as string | undefined,
          responsePrefix: channel.config.responsePrefix as string | undefined,
        });

      case "bluebubbles":
        return createBlueBubblesAdapter({
          enabled: channel.enabled,
          serverUrl: channel.config.serverUrl as string,
          password: channel.config.password as string,
          webhookPort: channel.config.webhookPort as number | undefined,
          webhookPath: channel.config.webhookPath as string | undefined,
          webhookSecret:
            (channel.config.webhookSecret as string | undefined) ||
            (channel.config.password as string),
          pollInterval: channel.config.pollInterval as number | undefined,
          allowedContacts: channel.config.allowedContacts as string[] | undefined,
          responsePrefix: channel.config.responsePrefix as string | undefined,
        });

      case "googlechat":
        return createGoogleChatAdapter({
          enabled: channel.enabled,
          serviceAccountKeyPath: channel.config.serviceAccountKeyPath as string | undefined,
          serviceAccountKey: channel.config.serviceAccountKey as
            | _GoogleChatConfig["serviceAccountKey"]
            | undefined,
          projectId: channel.config.projectId as string | undefined,
          webhookPort: channel.config.webhookPort as number | undefined,
          webhookPath: channel.config.webhookPath as string | undefined,
          webhookSecret: channel.config.webhookSecret as string | undefined,
          responsePrefix: channel.config.responsePrefix as string | undefined,
          deduplicationEnabled: channel.config.deduplicationEnabled as boolean | undefined,
          autoReconnect: channel.config.autoReconnect as boolean | undefined,
          maxReconnectAttempts: channel.config.maxReconnectAttempts as number | undefined,
          pubsubSubscription: channel.config.pubsubSubscription as string | undefined,
        } as _GoogleChatConfig);

      case "email":
        const loomStatePath =
          channel.type === "email" ? this.getLoomStatePath(channel.id) : undefined;
        return createEmailAdapter({
          enabled: channel.enabled,
          protocol: channel.config.protocol as "imap-smtp" | "loom" | undefined,
          authMethod: channel.config.authMethod as "password" | "oauth" | undefined,
          oauthProvider: channel.config.oauthProvider as "microsoft" | undefined,
          oauthClientId: channel.config.oauthClientId as string | undefined,
          oauthClientSecret: channel.config.oauthClientSecret as string | undefined,
          oauthTenant: channel.config.oauthTenant as string | undefined,
          accessToken: channel.config.accessToken as string | undefined,
          refreshToken: channel.config.refreshToken as string | undefined,
          tokenExpiresAt: channel.config.tokenExpiresAt as number | undefined,
          scopes: channel.config.scopes as string[] | undefined,
          oauthAccessTokenProvider: async () => this.getEmailOAuthAccessToken(channel.id),
          imapHost: channel.config.imapHost as string,
          imapPort: channel.config.imapPort as number | undefined,
          imapSecure: channel.config.imapSecure as boolean | undefined,
          smtpHost: channel.config.smtpHost as string,
          smtpPort: channel.config.smtpPort as number | undefined,
          smtpSecure: channel.config.smtpSecure as boolean | undefined,
          email: channel.config.email as string,
          password: channel.config.password as string,
          displayName: channel.config.displayName as string | undefined,
          mailbox: channel.config.mailbox as string | undefined,
          pollInterval: channel.config.pollInterval as number | undefined,
          markAsRead: channel.config.markAsRead as boolean | undefined,
          allowedSenders: channel.config.allowedSenders as string[] | undefined,
          subjectFilter: channel.config.subjectFilter as string | undefined,
          responsePrefix: channel.config.responsePrefix as string | undefined,
          loomBaseUrl: channel.config.loomBaseUrl as string | undefined,
          loomAccessToken: channel.config.loomAccessToken as string | undefined,
          loomIdentity: channel.config.loomIdentity as string | undefined,
          loomMailboxFolder: channel.config.loomMailboxFolder as string | undefined,
          loomPollInterval: channel.config.loomPollInterval as number | undefined,
          loomStatePath,
        });

      case "feishu":
        return createFeishuAdapter({
          enabled: channel.enabled,
          appId: channel.config.appId as string,
          appSecret: channel.config.appSecret as string,
          verificationToken: channel.config.verificationToken as string | undefined,
          encryptKey: channel.config.encryptKey as string | undefined,
          webhookPort: channel.config.webhookPort as number | undefined,
          webhookPath: channel.config.webhookPath as string | undefined,
          responsePrefix: channel.config.responsePrefix as string | undefined,
        } as _FeishuConfig);

      case "wecom":
        return createWeComAdapter({
          enabled: channel.enabled,
          corpId: channel.config.corpId as string,
          agentId: channel.config.agentId as number,
          secret: channel.config.secret as string,
          token: channel.config.token as string,
          encodingAESKey: channel.config.encodingAESKey as string | undefined,
          webhookPort: channel.config.webhookPort as number | undefined,
          webhookPath: channel.config.webhookPath as string | undefined,
          responsePrefix: channel.config.responsePrefix as string | undefined,
        } as _WeComConfig);

      case "whatsapp_cloud":
        return createWhatsAppCloudAdapter({
          enabled: channel.enabled,
          stateDir: this.getWebhookStateDir(channel.id),
          phoneNumberId: channel.config.phoneNumberId as string,
          accessToken: channel.config.accessToken as string,
          appSecret: channel.config.appSecret as string,
          verifyToken: channel.config.verifyToken as string,
          graphApiVersion: channel.config.graphApiVersion as string | undefined,
          fallbackTemplateName: channel.config.fallbackTemplateName as string | undefined,
          fallbackTemplateLanguage: channel.config.fallbackTemplateLanguage as string | undefined,
          webhookPort: channel.config.webhookPort as number | undefined,
          webhookPath: channel.config.webhookPath as string | undefined,
          responsePrefix: channel.config.responsePrefix as string | undefined,
        });

      case "twilio_sms":
        return createTwilioSmsAdapter({
          enabled: channel.enabled,
          stateDir: this.getWebhookStateDir(channel.id),
          accountSid: channel.config.accountSid as string,
          authToken: channel.config.authToken as string,
          fromNumber: channel.config.fromNumber as string | undefined,
          messagingServiceSid: channel.config.messagingServiceSid as string | undefined,
          webhookPublicUrl: channel.config.webhookPublicUrl as string,
          webhookPort: channel.config.webhookPort as number | undefined,
          webhookPath: channel.config.webhookPath as string | undefined,
          statusPath: channel.config.statusPath as string | undefined,
          responsePrefix: channel.config.responsePrefix as string | undefined,
        });

      default:
        throw new Error(`Unsupported channel type: ${channel.type}`);
    }
  }

  private assertChannelConfigAvailable(channel: Channel): void {
    if (channel.configReadError) {
      throw new Error(channel.configReadError);
    }
  }

  private getWebhookStateDir(channelId: string): string {
    return path.join(getUserDataDir(), "channels", "webhook-state", channelId);
  }

  /**
   * Operational health for a webhook channel (delivery receipts, rejected
   * webhooks, pending inbound events, held replies), read from the running
   * adapter when there is one and from its persisted state otherwise.
   */
  async getChannelHealth(channelId: string): Promise<Record<string, unknown> | null> {
    const channel = await this.channelRepo.findById(channelId);
    if (!channel) return null;
    const running = this.router.getAdapterByChannelId(channelId);
    if (!running && channel.type !== "whatsapp_cloud" && channel.type !== "twilio_sms") {
      return { status: channel.status };
    }
    // An idle webhook adapter only reads its persisted state here; it never connects.
    const adapter = running || this.createAdapterForChannel(channel);
    const info = await adapter.getInfo();
    return {
      status: running ? running.status : "disconnected",
      ...info.extra,
    };
  }

  private getLoomStatePath(channelId: string): string {
    return path.join(getUserDataDir(), "loom", `${channelId}.json`);
  }
}

// Re-export types and components
export * from "./channels/types";
export * from "./router";
export * from "./session";
export * from "./security";
export * from "./channel-registry";
// Types only: the SDK-backed adapters load lazily (see channels/lazy-adapters).
export type { TelegramAdapter } from "./channels/telegram";
export type { DiscordAdapter } from "./channels/discord";
export type { SlackAdapter } from "./channels/slack";
export type { WhatsAppAdapter } from "./channels/whatsapp";
export { ImessageAdapter, createImessageAdapter } from "./channels/imessage";
export { SignalAdapter, createSignalAdapter } from "./channels/signal";
export { SignalClient } from "./channels/signal-client";
export { FeishuAdapter, createFeishuAdapter } from "./channels/feishu";
export { WeComAdapter, createWeComAdapter } from "./channels/wecom";
export { WhatsAppCloudAdapter, createWhatsAppCloudAdapter } from "./channels/whatsapp-cloud";
export { TwilioSmsAdapter, createTwilioSmsAdapter } from "./channels/twilio-sms";
export { MattermostAdapter, createMattermostAdapter } from "./channels/mattermost";
export { MattermostClient } from "./channels/mattermost-client";
export { MatrixAdapter, createMatrixAdapter } from "./channels/matrix";
export { MatrixClient } from "./channels/matrix-client";
export { LineAdapter, createLineAdapter } from "./channels/line";
export { LineClient } from "./channels/line-client";
export { BlueBubblesAdapter, createBlueBubblesAdapter } from "./channels/bluebubbles";
export { BlueBubblesClient } from "./channels/bluebubbles-client";
export { EmailAdapter, createEmailAdapter } from "./channels/email";
export { EmailClient } from "./channels/email-client";
export { LoomEmailClient } from "./channels/loom-client";
export { TunnelManager, getAvailableTunnelProviders, createAutoTunnel } from "./tunnel";
export type { TunnelProvider, TunnelStatus, TunnelConfig, TunnelInfo } from "./tunnel";
