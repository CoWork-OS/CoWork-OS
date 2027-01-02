import type { CompletedTaskSkillHistory } from "./completed-task-skill";
import type { MissionBoardWorkflowConfig } from "./mission-board-workflow";
import type {
  ExecutionEnvironmentSelection,
  ExecutionEnvironmentBinding,
} from "./execution-environment";
import type { UiTimelineEvent } from "./timeline-events";
import type { ChatInlineFrame } from "./mailbox";
import type { ApprovalActionCard } from "./approval-action-card";
import type { AccessProfileDefinition, AccessProfileId } from "./access-profiles";
import type { BotDesktopNetwork, BotWorksOn } from "./bot-computer";
import type { BotFileAccess } from "./bot-containment";
import type { GameBriefStatus } from "./game-brief";
import type { ClawHubSkillRef } from "./clawhub-skill-ref";
import { GPU_RENTAL_TOOL_NAMES, GPU_TOOL_NAMES } from "./gpu-machines";
import { DEFAULT_OPENAI_SPEECH_VOICE, type OpenAISpeechVoice } from "./openai-voices";

// Core types shared between main and renderer processes

// Theme and Appearance types
export type ThemeMode = "light" | "dark" | "system";
export type VisualTheme = "warm" | "oblivion" | "calm";
export type AccentColor =
  | "cyan"
  | "blue"
  | "purple"
  | "pink"
  | "rose"
  | "orange"
  | "green"
  | "teal"
  | "coral";
export const UI_DENSITIES = ["focused", "full", "power"] as const;
export type UiDensity = (typeof UI_DENSITIES)[number];
export type TimelineVerbosity = "summary" | "verbose";
/**
 * How shell command output is rendered in the step feed.
 * "terminal" = classic window with traffic lights and a fixed-height scrollback.
 * "minimal"  = compact single-line command with collapsible output.
 */
export const COMMAND_OUTPUT_STYLES = ["terminal", "minimal"] as const;
export type CommandOutputStyle = (typeof COMMAND_OUTPUT_STYLES)[number];

/**
 * Where the task panel lives: "docked" takes a column at the right of the workspace,
 * "floating" opens as a card under its title-bar button and takes no layout width.
 */
export const RIGHT_PANEL_MODES = ["docked", "floating"] as const;
export type RightPanelMode = (typeof RIGHT_PANEL_MODES)[number];

/**
 * What Enter does with a message sent while the agent is working: "steer" gives it to the
 * running loop at its next step, "queue" holds it until the run finishes. Cmd/Ctrl+Enter does
 * the other one.
 */
export type RunningSendMode = "steer" | "queue";

export interface AppearanceSettings {
  typography?: import("./typography").Typography;
  colorThemes?: import("./color-themes").ColorThemeSettings;
  themeMode: ThemeMode;
  visualTheme: VisualTheme;
  accentColor: AccentColor;
  transparencyEffectsEnabled?: boolean;
  uiDensity?: UiDensity;
  timelineVerbosity?: TimelineVerbosity;
  commandOutputStyle?: CommandOutputStyle;
  devRunLoggingEnabled?: boolean; // Persist npm run dev stdout/stderr to logs/
  homeResearchVaultEnabled?: boolean;
  homeNextActionsEnabled?: boolean;
  costReceiptEnabled?: boolean; // Show the Cost section in the right panel (default: off)
  runningSendMode?: RunningSendMode; // Enter while the agent works: steer now or send after the run (default: steer)
  autoOpenTurnOutput?: boolean; // Open a turn's single new document/sheet/deck/page in the right panel when the turn finishes (default: off)
  subAgentStatsEnabled?: boolean; // Show sub-agent totals in the right panel (default: off)
  todayFeedEnabled?: boolean; // Calm home Today: what was checked, list of waiting items, start in background, rate suggestions (default: off)
  rightPanelMode?: RightPanelMode; // Task panel docked as a column or floating under its button (default: docked)
  language?: string; // Persisted language preference (e.g. 'en', 'ja', 'zh')
  disclaimerAccepted?: boolean;
  onboardingCompleted?: boolean;
  onboardingCompletedAt?: string; // ISO timestamp of when onboarding was completed
  assistantName?: string; // User-chosen name for the assistant (default: "CoWork OS")
}

// Tray (Menu Bar) Settings
/**
 * When a finished task raises a desktop alert: never, only while no CoWork window has
 * focus, or always. Applies to tasks a person started; automations and bots alert on
 * their own paths.
 */
export type CompletionNotificationMode = "never" | "unfocused" | "always";

export const COMPLETION_NOTIFICATION_MODES: readonly CompletionNotificationMode[] = [
  "never",
  "unfocused",
  "always",
];

/** macOS system alert sounds a desktop alert can play by name. */
export const NOTIFICATION_SOUND_NAMES = [
  "Basso",
  "Blow",
  "Bottle",
  "Frog",
  "Funk",
  "Glass",
  "Hero",
  "Morse",
  "Ping",
  "Pop",
  "Purr",
  "Sosumi",
  "Submarine",
  "Tink",
] as const;

/** "default" is the system's own alert sound, "none" is silent; names are macOS only. */
export type NotificationSound = "default" | "none" | (typeof NOTIFICATION_SOUND_NAMES)[number];

export function isNotificationSound(value: unknown): value is NotificationSound {
  return (
    value === "default" ||
    value === "none" ||
    (NOTIFICATION_SOUND_NAMES as readonly unknown[]).includes(value)
  );
}

export interface TraySettings {
  enabled: boolean;
  showDockIcon: boolean;
  startMinimized: boolean;
  closeToTray: boolean;
  showNotifications: boolean;
  showApprovalSavedNotifications: boolean;
  /** Desktop alert when a task needs an approval. The inbox item is added either way. */
  showApprovalNotifications: boolean;
  /** Desktop alert when a task asks a question or pauses for input. */
  showQuestionNotifications: boolean;
  completionNotifications: CompletionNotificationMode;
  notificationSound: NotificationSound;
  /** Keep the computer from idle-sleeping while a task is executing. */
  preventSleepWhileRunning: boolean;
  /** Ask before quitting while tasks are still running. */
  confirmQuitWhileRunning: boolean;
  /** macOS: Cmd+Shift+2 from any app attaches the window in front to the message box. */
  windowCaptureShortcut: boolean;
  /** macOS: Control+Shift+Space from any app dictates into the text field in front. */
  dictationShortcut: boolean;
  /**
   * macOS: Control+Shift+Return from any app starts a new session from what you say, or
   * tells a session that is working.
   */
  voiceTaskShortcut: boolean;
  /**
   * The meeting recorder also records the computer's sound (the other people on a call),
   * not just the microphone. Off: microphone only, and macOS never asks for screen access.
   */
  meetingCallAudio: boolean;
}

/** What dictation into other apps needs, for the setup checklist under its setting. */
export interface DictationSetupStatus {
  /** Dictation into other apps exists on macOS only. */
  supported: boolean;
  enabled: boolean;
  /** False while the setting is on but another app holds the shortcut. */
  shortcutRegistered: boolean;
  /** A speech-to-text provider is set up in Settings > Voice. */
  transcriptionReady: boolean;
  microphone: "granted" | "denied" | "not-determined" | "restricted" | "unknown";
  /** Without it the text is copied instead of pasted. */
  accessibility: boolean;
  /** The voice task shortcut (Control+Shift+Return), which shares the microphone and provider. */
  voiceTask?: { enabled: boolean; shortcutRegistered: boolean };
}

/**
 * What the window-capture shortcut sends to the renderer: the window's picture and a short
 * text note (app, window title, page address, text read from the picture), to attach to the
 * message box. Nothing is sent to a model until the person sends the message.
 */
export type WindowCaptureResult =
  | {
      ok: true;
      appName: string;
      windowTitle: string;
      url?: string;
      imageBase64: string;
      imageWidth: number;
      imageHeight: number;
      /** Markdown note attached next to the picture. */
      note: string;
      capturedAt: number;
    }
  | {
      ok: false;
      reason: "self" | "screen_recording" | "not_found" | "failed";
      message: string;
    };

/** Which toggle decides a desktop alert for a task that is waiting on the person. */
export function wantsAttentionAlert(
  settings: Pick<
    TraySettings,
    "showNotifications" | "showApprovalNotifications" | "showQuestionNotifications"
  >,
  kind: "approval" | "question",
): boolean {
  if (!settings.showNotifications) return false;
  return kind === "approval"
    ? settings.showApprovalNotifications
    : settings.showQuestionNotifications;
}

/** One team memory repo: a local folder (a memory repo), optionally for some workspaces only. */
export interface MemoryRepoTeamRepoSetting {
  name: string;
  path: string;
  /** Empty or absent: every workspace. */
  workspaceIds?: string[];
}

/**
 * How an event source (a trigger source such as `github_event`, or one gateway chat) is
 * treated before new work starts:
 * - explicit_only: today's behaviour; code conditions alone decide.
 * - candidate: after the code checks pass, a small model reads the event and the user's
 *   event policies and decides act or ignore. Ambient chat messages are evaluated too.
 * - ignore: events from this source never start work (thread follow-ups and waits still
 *   arrive).
 */
export type EventGateMode = "explicit_only" | "candidate" | "ignore";

export type EventGateDecision = "act" | "ignore";

/** A user-written natural-language rule the semantic event gate applies. */
export interface EventGatePolicy {
  id: string;
  text: string;
  enabled: boolean;
  createdAt: number;
}

export interface EventGateSettings {
  policies: EventGatePolicy[];
  /** Mode per trigger source (`channel_message`, `github_event`, ...); absent = explicit_only. */
  sourceModes: Record<string, EventGateMode>;
  /** Mode per gateway chat, keyed `<channelType>:<chatId>`; overrides the source mode. */
  chatModes: Record<string, EventGateMode>;
}

// Global memory feature toggles (applies across workspaces)
export interface MemoryFeaturesSettings {
  /** Inject `.cowork/*` context pack into the agent prompt (workspace-scoped files). */
  contextPackInjectionEnabled: boolean;
  /** Allow the heartbeat system to perform memory maintenance tasks. */
  heartbeatMaintenanceEnabled: boolean;
  /** Capture structured + verbatim checkpoints during runtime lifecycle events. */
  checkpointCaptureEnabled?: boolean;
  /** Use explicit wake-up memory layers and inject only L0/L1 by default. */
  wakeUpLayersEnabled?: boolean;
  /** Track KG edge validity windows and time-aware historical recall. */
  temporalKnowledgeEnabled?: boolean;
  /** Persist append-only transcript spans and lightweight checkpoints. */
  transcriptStoreEnabled?: boolean;
  /** Persist compacted runtime context in a source-linked durable context store. */
  durableContextEnabled?: boolean;
  /** Rollout mode for durable context. */
  durableContextMode?: "off" | "experimental" | "on";
  /** Token threshold above which large payloads should be stored by reference. */
  durableContextLargePayloadThreshold?: number;
  /** Route execution turns through the extracted query orchestrator. */
  queryOrchestratorEnabled?: boolean;
  /** Keep a small curated hot-memory layer always available for prompt injection. */
  curatedMemoryEnabled?: boolean;
  /** Allow transcript/session recall as an explicit tool surface. */
  sessionRecallEnabled?: boolean;
  /** Keep legacy archive memory out of default prompt injection. */
  defaultArchiveInjectionEnabled?: boolean;
  /** Optional review mode for durable memory writes; normal no-prompt runs commit immediately. */
  memoryWriteApprovalMode?: "off" | "curated_only" | "background_only" | "all";
  /** Promote only explicit/high-signal facts into curated memory. */
  autoPromoteToCuratedMemoryEnabled?: boolean;
  /** Store structured sidecar metadata for archive memories. */
  structuredObservationsEnabled?: boolean;
  /** Show the Memory Hub observation inspector. */
  memoryInspectorEnabled?: boolean;
  /**
   * Daily token budget (rolling 24 hours, across workspaces) of the AI memory compression.
   * The on/off switch is the per-workspace `compressionEnabled` memory setting.
   */
  memoryCompressionDailyTokenBudget?: number;
  /**
   * Keep long-term memory in a local git repo of markdown files (Agent Memory Repo format;
   * docs/memory-repo-phase1-design.md). Off by default during Phase 1.
   */
  memoryRepoEnabled?: boolean;
  /** Folder of the memory repo; empty means the default (`~/CoWork Memory`). */
  memoryRepoPath?: string;
  /** Set once the Phase 3 default-on migration has applied (docs/memory-repo-phase3-design.md §2). */
  memoryRepoDefaultOnApplied?: boolean;
  /** Private remote the memory folder syncs with (docs/memory-repo-phase4-design.md §1); empty = off. */
  memoryRepoRemoteUrl?: string;
  /** The user confirmed the remote is private and theirs; sync stays off until then. */
  memoryRepoRemoteConfirmedPrivate?: boolean;
  /** Team memory repos read next to the personal folder (docs/memory-repo-phase4-design.md §2). */
  memoryRepoTeamRepos?: MemoryRepoTeamRepoSetting[];
  /**
   * Let a periodic AI pass ("dream") tidy the memory folder and save what recent tasks taught
   * (docs/memory-repo-phase2-design.md). Default on; it only matters while the folder is on.
   */
  memoryRepoDreamingEnabled?: boolean;
  /** Token budget of memory folder dreaming per rolling 24 hours (default 50 000). */
  memoryRepoDreamDailyTokenBudget?: number;
}

export type MemoryWriteApprovalStatus = "pending" | "applying" | "applied" | "rejected" | "failed";

export interface MemoryWriteApprovalItem {
  id: string;
  workspaceId: string;
  taskId?: string;
  target: string;
  action: string;
  origin: string;
  summary: string;
  payload: Record<string, unknown>;
  oldValue?: string;
  proposedValue?: string;
  reason?: string;
  evidence: Array<Record<string, unknown>>;
  riskScore: number;
  status: MemoryWriteApprovalStatus;
  createdAt: number;
  reviewedAt?: number;
  reviewedBy?: string;
  resolution?: string;
}

export type MemoryObservationPrivacyState = "normal" | "private" | "redacted" | "suppressed";
export type MemoryObservationGeneratedBy = "capture" | "migration" | "manual";
export type MemoryObservationMigrationStatus = "current" | "backfilled" | "failed";

export interface MemoryObservationMetadata {
  memoryId: string;
  workspaceId: string;
  taskId?: string;
  origin: string;
  observationType: string;
  title: string;
  subtitle?: string;
  narrative: string;
  facts: string[];
  concepts: string[];
  filesRead: string[];
  filesModified: string[];
  tools: string[];
  sourceEventIds: string[];
  contentHash: string;
  captureReason: string;
  privacyState: MemoryObservationPrivacyState;
  generatedBy: MemoryObservationGeneratedBy;
  migrationStatus: MemoryObservationMigrationStatus;
  createdAt: number;
  updatedAt: number;
  memoryCreatedAt: number;
  summary?: string;
  content?: string;
  tokens?: number;
  estimatedDetailTokens?: number;
}

export interface MemoryObservationSearchQuery {
  workspaceId: string;
  query?: string;
  limit?: number;
  offset?: number;
  observationTypes?: string[];
  origins?: string[];
  privacyStates?: MemoryObservationPrivacyState[];
  dateStart?: number;
  dateEnd?: number;
}

export interface MemoryObservationSearchResult {
  memoryId: string;
  workspaceId: string;
  taskId?: string;
  title: string;
  subtitle?: string;
  snippet: string;
  observationType: string;
  origin: string;
  sourceLabel: string;
  privacyState: MemoryObservationPrivacyState;
  concepts: string[];
  filesRead: string[];
  filesModified: string[];
  tools: string[];
  sourceEventIds: string[];
  createdAt: number;
  rank: number;
  estimatedDetailTokens: number;
}

export interface MemoryObservationTimelineEntry extends MemoryObservationSearchResult {
  isAnchor?: boolean;
}

export interface MemoryObservationBackfillStatus {
  total: number;
  processed: number;
  failed: number;
  pending: number;
  running: boolean;
  lastRunAt?: number;
  lastError?: string;
}

export type MemoryWakeUpLayerId = "L0" | "L1" | "L2" | "L3";

export interface MemoryLayerBudgetStatus {
  usedTokens: number;
  budgetTokens: number;
  excludedCount: number;
}

export interface MemoryLayerPreview {
  layer: MemoryWakeUpLayerId;
  title: string;
  description: string;
  includedText: string;
  excludedText?: string;
  budget: MemoryLayerBudgetStatus;
  injectedByDefault: boolean;
}

export interface MemoryLayerPreviewPayload {
  workspaceId: string;
  taskPrompt: string;
  generatedAt: number;
  injectedLayerIds: MemoryWakeUpLayerId[];
  excludedLayerIds: MemoryWakeUpLayerId[];
  layers: MemoryLayerPreview[];
}

export type CuratedMemoryTarget = "user" | "workspace";

export type CuratedMemoryKind =
  | "identity"
  | "preference"
  | "constraint"
  | "workflow_rule"
  | "project_fact"
  | "active_commitment";

export interface CuratedMemoryEntry {
  id: string;
  workspaceId: string;
  taskId?: string;
  target: CuratedMemoryTarget;
  kind: CuratedMemoryKind;
  content: string;
  normalizedKey: string;
  source: "agent_tool" | "user_edit" | "migration" | "distill";
  confidence: number;
  status: "active" | "archived";
  createdAt: number;
  updatedAt: number;
  lastConfirmedAt?: number;
}

export type AwarenessSource =
  | "conversation"
  | "feedback"
  | "files"
  | "git"
  | "apps"
  | "browser"
  | "calendar"
  | "notifications"
  | "clipboard"
  | "tasks";

export type AwarenessSensitivity = "low" | "medium" | "high";

export type AwarenessBeliefType =
  | "user_fact"
  | "user_preference"
  | "user_goal"
  | "workflow_habit"
  | "project_affinity"
  | "device_context"
  | "open_loop"
  | "due_soon";

export type AwarenessPromotionStatus = "observed" | "promoted" | "confirmed";

export interface AwarenessSourcePolicy {
  enabled: boolean;
  ttlMinutes: number;
  allowPromotion: boolean;
  allowPromptInjection: boolean;
  allowHeartbeat: boolean;
}

export interface AwarenessConfig {
  privateModeEnabled: boolean;
  defaultTtlMinutes: number;
  sources: Record<AwarenessSource, AwarenessSourcePolicy>;
}

export interface AwarenessEvent {
  id: string;
  source: AwarenessSource;
  timestamp: number;
  workspaceId?: string;
  title: string;
  summary: string;
  sensitivity: AwarenessSensitivity;
  fingerprint: string;
  payload?: Record<string, unknown>;
  tags?: string[];
}

export interface AwarenessBelief {
  id: string;
  beliefType: AwarenessBeliefType;
  subject: string;
  value: string;
  confidence: number;
  evidenceRefs: string[];
  workspaceId?: string;
  source: AwarenessSource;
  promotionStatus: AwarenessPromotionStatus;
  createdAt: number;
  updatedAt: number;
  lastConfirmedAt?: number;
}

export interface AwarenessSummaryItem {
  id: string;
  title: string;
  detail: string;
  source: AwarenessSource;
  workspaceId?: string;
  score: number;
  tags: string[];
  requiresHeartbeat?: boolean;
}

export interface AwarenessSummary {
  generatedAt: number;
  workspaceId?: string;
  currentFocus?: string;
  whatChanged: AwarenessSummaryItem[];
  whatMattersNow: AwarenessSummaryItem[];
  dueSoon: AwarenessSummaryItem[];
  beliefs: AwarenessBelief[];
  wakeReasons: AwarenessWakeReason[];
}

export interface AwarenessSnapshot {
  generatedAt: number;
  workspaceId?: string;
  currentFocus?: string;
  activeApp?: string;
  activeWindowTitle?: string;
  browserContext?: string;
  recentFiles: string[];
  recentProjects: string[];
  recentIntents: string[];
  dueSoon: string[];
  beliefs: AwarenessBelief[];
  text: string;
}

export type AwarenessWakeReason =
  | "context_shift"
  | "focus_shift"
  | "deadline_risk"
  | "repeated_workflow"
  | "idle_window"
  | "due_soon";

export type UserFactCategory =
  | "identity"
  | "preference"
  | "bio"
  | "work"
  | "goal"
  | "operating"
  | "voice"
  | "accountability"
  | "constraint"
  | "other";

export interface UserFact {
  id: string;
  category: UserFactCategory;
  value: string;
  confidence: number; // 0..1
  source: "conversation" | "feedback" | "manual";
  pinned?: boolean;
  firstSeenAt: number;
  lastUpdatedAt: number;
  lastTaskId?: string;
}

export interface UserProfile {
  summary?: string;
  facts: UserFact[];
  updatedAt: number;
}

export interface AddUserFactRequest {
  category: UserFactCategory;
  value: string;
  confidence?: number;
  source?: "conversation" | "feedback" | "manual";
  pinned?: boolean;
  taskId?: string;
}

// Workspace Kit (.cowork) helpers (workspace-scoped, file-based context)
export type WorkspaceKitSpecialHandling =
  | "bootstrap"
  | "heartbeat"
  | "design-system"
  | "game-brief";

export interface WorkspaceKitIssue {
  level: "error" | "warning";
  code: string;
  message: string;
}

export interface WorkspaceKitFileStatus {
  relPath: string;
  exists: boolean;
  sizeBytes?: number;
  modifiedAt?: number;
  title?: string;
  stale?: boolean;
  issues?: WorkspaceKitIssue[];
  revisionCount?: number;
  specialHandling?: WorkspaceKitSpecialHandling;
  /** Optional kit file (WORKSPACE_OPTIONAL_KIT_FILES): listed only when present, never counted missing. */
  optional?: boolean;
}

export interface WorkspaceKitStatus {
  workspaceId: string;
  workspacePath?: string;
  hasKitDir: boolean;
  files: WorkspaceKitFileStatus[];
  missingCount: number;
  lintWarningCount?: number;
  lintErrorCount?: number;
  onboarding?: {
    bootstrapSeededAt?: number;
    onboardingCompletedAt?: number;
    bootstrapPresent: boolean;
  };
  gameBrief?: GameBriefStatus;
}

export type WorkspaceKitInitMode = "missing" | "overwrite";

export interface WorkspaceKitInitRequest {
  workspaceId: string;
  mode?: WorkspaceKitInitMode;
  templatePreset?: WorkspaceKitTemplatePreset;
}

export interface WorkspaceKitProjectCreateRequest {
  workspaceId: string;
  projectId: string;
}

export type WorkspaceKitTemplatePreset = "default" | "venture_operator";

export const ACCENT_COLORS: readonly AccentColor[] = [
  "cyan",
  "blue",
  "purple",
  "pink",
  "rose",
  "orange",
  "green",
  "teal",
  "coral",
];

export type TaskStatus =
  | "pending"
  | "queued"
  | "planning"
  | "executing"
  | "paused"
  | "blocked"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted";

export type VerificationOutcome =
  | "pass"
  | "fail_blocking"
  | "pending_user_action"
  | "warn_non_blocking";

export type VerificationScope = "high_risk" | "normal";

export type VerificationEvidenceMode = "agent_observable" | "user_observable" | "time_blocked";

export const TASK_ERROR_CODES = {
  TURN_LIMIT_EXCEEDED: "TURN_LIMIT_EXCEEDED",
} as const;

/**
 * Reason for command termination - used to signal the agent why a command ended
 */
export type CommandTerminationReason =
  | "normal" // Command completed naturally
  | "user_stopped" // User explicitly killed the process
  | "timeout" // Command exceeded timeout limit
  | "error"; // Spawn/execution error

export type EventType =
  | "task_created"
  | "task_title_updated"
  | "task_completed"
  | "plan_created"
  | "plan_revised"
  | "step_started"
  | "step_completed"
  | "step_failed"
  | "executing"
  | "tool_call"
  | "tool_result"
  | "tool_receipt_recorded"
  | "tool_error"
  | "assistant_message"
  | "approval_requested"
  | "approval_granted"
  | "approval_denied"
  | "input_request_created"
  | "input_request_resolved"
  | "input_request_dismissed"
  | "skill_parameter_collection_started"
  | "skill_parameter_answered"
  | "skill_parameter_collection_finished"
  | "file_created"
  | "file_modified"
  | "file_deleted"
  | "image_generated"
  | "error"
  | "log"
  | "verification_started"
  | "verification_passed"
  | "verification_failed"
  | "entropy_sweep_started"
  | "entropy_sweep_completed"
  | "entropy_sweep_failed"
  | "review_quality_passed"
  | "review_quality_failed"
  | "verification_pending_user_action"
  | "retry_started"
  | "task_cancelled"
  | "task_paused"
  | "task_resumed"
  | "continuation_decision"
  | "auto_continuation_started"
  | "auto_continuation_blocked"
  | "context_compaction_started"
  | "context_compaction_completed"
  | "context_compaction_failed"
  | "no_progress_circuit_breaker"
  // A decision of the watchdog control loop (src/electron/agent/watchdog): a recovery, a
  // steering nudge, a pause, or a progress verdict that needed no action.
  | "watchdog"
  | "step_contract_escalated"
  | "task_interrupted"
  | "task_status"
  | "task_queued"
  | "task_dequeued"
  | "queue_updated"
  | "plan_revision_blocked"
  | "step_timeout"
  | "tool_blocked"
  | "security_finding"
  | "security_action_denied"
  | "security_runtime_degraded"
  | "mode_gate_blocked"
  | "execution_mode_auto_promoted"
  | "plan_contract_conflict"
  | "workspace_boundary_recovery"
  | "workspace_path_alias_normalized"
  | "workspace_path_alias_recovery_attempted"
  | "workspace_path_alias_recovery_failed"
  | "task_path_root_pinned"
  | "task_path_rewrite_applied"
  | "task_path_recovery_attempted"
  | "task_path_recovery_failed"
  | "tool_disable_suppressed_recoverable_path_drift"
  | "mutation_checkpoint_retry_applied"
  | "step_contract_satisfied_by_prior_mutation"
  | "required_tool_inference_decision"
  | "mutation_duplicate_bypass_applied"
  | "step_contract_reconciled_posthoc"
  | "verification_checklist_evaluated"
  | "verification_mode_selected"
  | "follow_up_tool_lock_forced_finalization"
  | "tool_protocol_violation"
  | "turn_window_soft_exhausted"
  | "follow_up_turn_recovery_started"
  | "follow_up_turn_recovery_completed"
  | "follow_up_turn_recovery_blocked"
  | "safety_stop_triggered"
  | "turn_policy_selected"
  | "verification_preflight_policy_applied"
  | "verification_artifact_output_downgraded"
  | "verification_missing_artifact_ignored"
  | "verification_text_checklist_evaluated"
  | "progress_update"
  | "learning_progress"
  | "shell_session_created"
  | "shell_session_updated"
  | "shell_session_reset"
  | "shell_session_closed"
  | "llm_routing_changed"
  | "llm_retry"
  | "llm_provider_stop"
  | "llm_output_budget"
  | "llm_output_budget_escalation"
  | "follow_up_completed"
  | "follow_up_failed"
  | "tool_warning"
  | "workspace_permissions_updated"
  | "user_message"
  | "user_feedback"
  | "annotation_created"
  | "annotation_updated"
  | "annotation_addressing_started"
  | "annotation_addressed"
  | "annotation_change_undone" // The change that addressed an annotation was reverted
  | "turn_changes_undone" // The user put back the files one turn changed
  | "annotation_resolved"
  | "annotation_dismissed"
  | "command_output"
  // LLM usage tracking (tokens/cost)
  | "llm_usage"
  | "llm_error"
  // Persisted Jev decision telemetry (hidden from the primary renderer timeline)
  | "jev_decision"
  // Memory attribution: memory_items / archive refs injected into a prompt (hidden from the
  // primary timeline; never captured into memory)
  | "memory_used"
  // Real-time streaming progress (ephemeral, not persisted to DB)
  | "llm_streaming"
  // Sub-Agent / Parallel Agent events
  | "agent_spawned" // Parent spawned a child agent
  | "agent_spawn_requested" // Parent requested a child agent; dispatch is not confirmed yet
  | "agent_completed" // Child agent completed successfully
  | "agent_failed" // Child agent failed
  | "agent_message" // A human or agent sent a message to another task
  | "agent_follow_up_scheduled" // A queued follow-up was accepted for a later turn
  | "agent_follow_up_started" // A queued follow-up was incorporated at a turn boundary
  | "agent_interrupt_requested" // A user or controller requested interruption
  | "agent_interrupt_confirmed" // The runtime confirmed interruption
  | "sub_agent_result" // Result summary from child agent
  // Unified orchestration graph events
  | "orchestration_run_created"
  | "orchestration_node_ready"
  | "orchestration_node_dispatched"
  | "orchestration_node_completed"
  | "orchestration_node_failed"
  | "orchestration_run_completed"
  | "orchestration_run_failed"
  // Context management
  | "context_summarized" // Earlier messages were dropped and summarized
  // Conversation persistence
  | "conversation_snapshot" // Full conversation history for restoration
  // Git Worktree events
  // GPU machines
  | "gpu_job_updated" // A job on a GPU machine started, ended or was stopped (GpuJobUpdate)
  | "gpu_preview_shown" // Frames or a clip from a GPU machine, drawn in the chat (GpuPreviewShown)
  | "event_wait_started" // The task will wait for an event (wait_for_event, gpu_job_wait)
  | "event_wait_parked"
  | "event_wait_resolved"
  | "worktree_created" // Worktree was set up for this task
  | "worktree_ready" // Auto-commit finished without a new commit
  | "worktree_committed" // Auto-commit happened in worktree
  | "worktree_checked" // A check bound to an immutable worktree candidate
  | "worktree_merge_start" // Merge to base branch started
  | "worktree_merged" // Successfully merged to base branch
  | "worktree_repository_merged" // One of several repositories merged; others still wait
  | "worktree_conflict" // Merge conflict detected
  | "resource_conflict" // Another task in the same folder is changing this file (write refused)
  | "worktree_cleaned" // Worktree removed after completion
  | "speculative_outcome" // A speculative reproduce-and-fix run ended (delivered or discarded)
  // Collaborative Thoughts events (team multi-agent thinking)
  | "agent_thought" // Agent sharing analysis/reasoning with team
  | "synthesis_started" // Leader beginning synthesis of team thoughts
  | "synthesis_completed" // Leader completed synthesis
  // Step-level user feedback events
  | "step_feedback" // User sent feedback on an in-progress step
  | "step_skipped" // Step was skipped by user intervention
  // Citation engine events
  | "citations_collected" // Web research citations gathered
  // Workflow decomposition events
  | "workflow_detected" // Multi-phase workflow identified
  | "step_intent_scored" // Model review of plan steps vs task intent
  // Document generation events
  | "artifact_created" // Document/file artifact generated
  | "diagram_created" // Mermaid diagram generated by agent
  // Suggested tasks (propose_task): payload TaskProposalEventPayload
  | "task_proposal_created"
  | "task_proposal_updated"
  // Skill drafts offered in the conversation: payload SkillDraftEventPayload
  | "skill_draft_created"
  | "skill_draft_updated"
  // Child sessions (start_session): payload ChildSessionEventPayload
  | "child_session_started"
  // Connector screens (MCP Apps): payload ConnectorScreenEventPayload
  | "connector_screen_created"
  | "connector_screen_call" // A screen ran one of its connector's tools (audit only)
  // Deep work mode events
  | "progress_journal" // Periodic human-readable status update for long-running tasks
  | "research_recovery_started" // Agent began researching error before retry
  | "task_list_created"
  | "task_list_updated"
  | "task_list_verification_nudged"
  // Timeline V2 canonical event set
  | "timeline_group_started"
  | "timeline_group_finished"
  | "timeline_step_started"
  | "timeline_step_updated"
  | "timeline_step_finished"
  | "timeline_evidence_attached"
  | "timeline_artifact_emitted"
  | "timeline_command_output"
  | "timeline_error"
  // Persisted, task-scoped impact snapshots. Producers must only emit typed,
  // attributable counts; renderer code never derives these values from prose.
  | "task_impact_updated"
  // PACT business-agent interactions (src/electron/pact); payloads are redacted.
  | "pact_business_discovered"
  | "pact_operation_admitted"
  | "pact_operation_blocked"
  | "pact_authorization_requested"
  | "pact_authorization_resolved"
  | "pact_message_sent"
  | "pact_step_up_required"
  | "pact_outcome_unknown"
  | "pact_operation_reconciled"
  | "pact_receipt_verified"
  | "pact_evidence_issue";

export type TimelineEventType =
  | "timeline_group_started"
  | "timeline_group_finished"
  | "timeline_step_started"
  | "timeline_step_updated"
  | "timeline_step_finished"
  | "timeline_evidence_attached"
  | "timeline_artifact_emitted"
  | "timeline_command_output"
  | "timeline_error";

export type TimelineEventStatus =
  | "pending"
  | "in_progress"
  | "completed"
  | "failed"
  | "blocked"
  | "skipped"
  | "cancelled";

export type TimelineEventActor = "system" | "agent" | "user" | "tool" | "subagent";

export type TimelineStage = "DISCOVER" | "BUILD" | "VERIFY" | "FIX" | "DELIVER";

export type OrchestrationGraphRunStatus = "running" | "completed" | "failed" | "cancelled";

export type OrchestrationGraphNodeStatus =
  | "pending"
  | "ready"
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "blocked";

export type OrchestrationGraphNodeKind =
  | "child_task"
  | "team_work_item"
  | "synthesis"
  | "verification"
  | "acp_task";

export type OrchestrationDispatchTarget =
  | "native_child_task"
  | "local_role"
  | "remote_acp"
  | "external_runtime";

export interface OrchestrationGraphRun {
  id: string;
  rootTaskId: string;
  workspaceId: string;
  kind: "delegation" | "team" | "acp" | "mission_board" | "workspace_project";
  status: OrchestrationGraphRunStatus;
  maxParallel: number;
  metadata?: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}

export interface OrchestrationGraphNode {
  id: string;
  runId: string;
  key: string;
  title: string;
  prompt: string;
  kind: OrchestrationGraphNodeKind;
  status: OrchestrationGraphNodeStatus;
  dispatchTarget: OrchestrationDispatchTarget;
  workerRole?: WorkerRoleKind;
  parentTaskId?: string;
  assignedAgentRoleId?: string;
  capabilityHint?: ModelCapability;
  acpAgentId?: string;
  agentConfig?: AgentConfig;
  taskId?: string;
  remoteTaskId?: string;
  publicHandle?: string;
  summary?: string;
  output?: string;
  error?: string;
  verificationVerdict?: VerificationVerdict;
  verificationReport?: string;
  semanticSummary?: string;
  teamRunId?: string;
  teamItemId?: string;
  acpTaskId?: string;
  metadata?: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  completedAt?: number;
}

export interface OrchestrationGraphEdge {
  id: string;
  runId: string;
  fromNodeId: string;
  toNodeId: string;
}

export interface OrchestrationNodeNotification {
  runId: string;
  nodeId: string;
  taskId?: string;
  remoteTaskId?: string;
  publicHandle?: string;
  status: "running" | "completed" | "failed" | "cancelled" | "blocked";
  summary: string;
  result?: string;
  usage?: Record<string, unknown>;
  error?: string;
  target: OrchestrationDispatchTarget;
  workerRole?: WorkerRoleKind;
  semanticSummary?: string;
  verificationVerdict?: VerificationVerdict;
  verificationReport?: string;
}

export type WorkerRoleKind =
  | "researcher"
  | "web_researcher"
  | "implementer"
  | "verifier"
  | "synthesizer";
export type DelegationWorkerRole = WorkerRoleKind | "auto";

export type VerificationVerdict = "PASS" | "FAIL" | "PARTIAL";

export interface WorkerRoleSpec {
  kind: WorkerRoleKind;
  displayName: string;
  description: string;
  systemPrompt: string;
  conversationMode: ConversationMode;
  allowUserInput: boolean;
  retainMemory: boolean;
  llmProfile: LlmProfile;
  executionMode: ExecutionMode;
  toolRestrictions: string[];
  allowedTools?: string[];
  mutationAllowed: boolean;
  completionContract: string;
}

export interface WorkerPromptContext {
  taskTitle: string;
  taskPrompt: string;
  workspacePath?: string;
  parentSummary?: string;
  evidenceBundle?: string;
  outputSummary?: string;
}

export type RuntimeToolConcurrencyClass =
  | "exclusive"
  | "read_parallel"
  | "side_effect_parallel"
  | "serial_only";

export type RuntimeToolInterruptBehavior = "cancel" | "block";

export type RuntimeToolApprovalKind =
  | "none"
  | "workspace_policy"
  | "external_service"
  | "data_export"
  | "destructive"
  | "shell_sensitive";

export type RuntimeToolSideEffectLevel = "none" | "low" | "medium" | "high";

export type RuntimeToolResultKind =
  | "generic"
  | "read"
  | "mutation"
  | "search"
  | "command"
  | "browser"
  | "artifact"
  | "integration";

export type RuntimeToolCapabilityTag =
  | "core"
  | "code"
  | "research"
  | "browser"
  | "artifact"
  | "integration"
  | "memory"
  | "system"
  | "orchestration"
  | "admin"
  | "shell"
  | "mcp"
  // Business-agent interactions (PACT); a lane of its own in tool-policy-engine.
  | "business";

export interface RuntimeToolMetadata {
  readOnly: boolean;
  concurrencyClass: RuntimeToolConcurrencyClass;
  interruptBehavior: RuntimeToolInterruptBehavior;
  approvalKind: RuntimeToolApprovalKind;
  sideEffectLevel: RuntimeToolSideEffectLevel;
  deferLoad: boolean;
  alwaysExpose: boolean;
  resultKind: RuntimeToolResultKind;
  supportsContextMutation: boolean;
  capabilityTags: RuntimeToolCapabilityTag[];
  exposure: "always" | "conditional" | "explicit_only";
}

export type SessionChecklistItemKind = "implementation" | "verification" | "other";
export type SessionChecklistItemStatus = "pending" | "in_progress" | "completed" | "blocked";

export interface SessionChecklistItem {
  id: string;
  title: string;
  kind: SessionChecklistItemKind;
  status: SessionChecklistItemStatus;
  createdAt: number;
  updatedAt: number;
}

export interface SessionChecklistState {
  items: SessionChecklistItem[];
  updatedAt: number;
  verificationNudgeNeeded: boolean;
  nudgeReason: string | null;
}

export type ToolPolicyStage =
  | "task_restrictions"
  | "workspace_quick_access"
  | "availability"
  | "mode_and_domain"
  | "workspace_script"
  | "agent_security"
  | "permissions"
  | "semantic_review"
  | "approval";

export type ToolPolicyStageDecision = "allow" | "defer" | "deny" | "require_approval" | "skip";

export interface ToolPolicyTraceEntry {
  stage: ToolPolicyStage;
  decision: ToolPolicyStageDecision;
  reason?: string;
  metadata?: Record<string, unknown>;
  timestamp: number;
}

export interface ToolPolicyTrace {
  toolName: string;
  finalDecision: Exclude<ToolPolicyStageDecision, "skip">;
  entries: ToolPolicyTraceEntry[];
}

export type PermissionMode =
  | "default"
  | "plan"
  | "dangerous_only"
  | "accept_edits"
  | "dont_ask"
  | "bypass_permissions";

export type PermissionEffect = "allow" | "deny" | "ask";

export type PermissionRuleSource =
  | "session"
  | "workspace_db"
  | "workspace_manifest"
  | "profile"
  | "legacy_guardrails"
  | "legacy_builtin_settings";

export type PermissionPersistenceDestination = "session" | "workspace" | "profile" | "recurring";

export type PermissionEffectClass =
  | "ordinary"
  | "network_read"
  | "data_export"
  | "protected_credential"
  | "email_send"
  | "calendar_event";

export type PermissionScopeConstraints = {
  /** Missing only on legacy rules; never authorizes exports, credentials, emails or events. */
  effectClass?: PermissionEffectClass;
  http?: { method: string; hasBody: boolean; hasCustomHeaders: boolean; credentialId?: string };
};

export type PermissionRuleScope = PermissionScopeConstraints &
  (
    | {
        kind: "tool";
        toolName: string;
      }
    | {
        kind: "domain";
        domain: string;
        toolName?: string;
        toolPrefix?: string;
      }
    | {
        kind: "path";
        path: string;
        toolName?: string;
      }
    | {
        kind: "command_prefix";
        prefix: string;
      }
    | {
        kind: "mcp_server";
        serverName: string;
      }
  );

export interface PermissionRule {
  id?: string;
  source: PermissionRuleSource;
  effect: PermissionEffect;
  scope: PermissionRuleScope;
  createdAt?: number;
  metadata?: Record<string, unknown>;
}

export interface RecurringApprovalRuleSummary {
  id: string;
  fingerprint: string;
  toolName: string;
  workspaceId: string;
  policyVersion: string;
  effect: Extract<PermissionEffect, "allow" | "deny">;
  scopePreview: string;
  /** The exact request as readable JSON with secrets redacted; only in lists of rules. */
  requestPreview?: string;
  createdAt: number;
  expiresAt: number;
  revokedAt?: number;
  createdByApprovalId?: string;
}

export type ProtectedCredentialRequestStatus = "pending" | "fulfilled" | "denied" | "expired";

export interface ProtectedCredentialRequestSummary {
  id: string;
  taskId?: string;
  name: string;
  destinationAllowlist: string[];
  status: ProtectedCredentialRequestStatus;
  createdAt: number;
  expiresAt: number;
  resolvedAt?: number;
  credentialId?: string;
}

export interface ProtectedCredentialSummary {
  id: string;
  name: string;
  destinationAllowlist: string[];
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
  revokedAt?: number;
}

export type PermissionDecisionReason =
  | {
      type: "rule";
      rule: PermissionRule;
      summary: string;
      metadata?: Record<string, unknown>;
    }
  | {
      type: "mode";
      mode: PermissionMode;
      summary: string;
      metadata?: Record<string, unknown>;
    }
  | {
      type: "workspace_capability";
      capability: "workspace" | "read" | "write" | "delete" | "network" | "shell";
      summary: string;
      metadata?: Record<string, unknown>;
    }
  | {
      type: "guardrail";
      summary: string;
      metadata?: Record<string, unknown>;
    }
  | {
      type: "workspace_script";
      summary: string;
      metadata?: Record<string, unknown>;
    }
  | {
      type: "task_restriction";
      summary: string;
      metadata?: Record<string, unknown>;
    }
  | {
      type: "denial_fallback";
      summary: string;
      metadata?: Record<string, unknown>;
    }
  | {
      type: "bundle_grant";
      summary: string;
      metadata?: Record<string, unknown>;
    }
  | {
      type: "legacy_compat";
      summary: string;
      metadata?: Record<string, unknown>;
    }
  | {
      type: "other";
      summary: string;
      metadata?: Record<string, unknown>;
    };

export interface PermissionPromptActionOption {
  action:
    | "allow_once"
    | "deny_once"
    | "allow_session"
    | "deny_session"
    | "allow_workspace"
    | "deny_workspace"
    | "allow_profile"
    | "deny_profile"
    | "allow_recurring"
    | "deny_recurring";
  label: string;
  destination?: PermissionPersistenceDestination;
  effect: PermissionEffect;
  /** What this answer saves instead of one rule for the prompt's own scope. */
  scopes?: PermissionRuleScope[];
  /** What this answer covers, to follow "covers" on a card, when it is not just the scope. */
  coverage?: string;
}

export type FileProvenanceSourceKind =
  | "user_imported_external"
  | "clipboard_or_drag_data"
  | "channel_attachment"
  | "workspace_native"
  | "unknown";

export type FileTrustLevel = "trusted" | "untrusted";

export interface FileProvenanceRecord {
  path: string;
  workspaceId?: string;
  sourceKind: FileProvenanceSourceKind;
  trustLevel: FileTrustLevel;
  sourceLabel?: string;
  recordedAt: number;
  metadata?: Record<string, unknown>;
}

export interface SensitiveSourceRef {
  path: string;
  sourceKind: FileProvenanceSourceKind;
  trustLevel: FileTrustLevel;
  sourceLabel?: string;
  recordedAt?: number;
  metadata?: Record<string, unknown>;
}

export interface ExportTargetRef {
  toolName: string;
  url?: string;
  domain?: string;
  method?: string;
  provider?: string;
}

export interface PermissionSecurityContext {
  exportTarget?: ExportTargetRef;
  directSource?: SensitiveSourceRef | null;
  recentSensitiveSources?: SensitiveSourceRef[];
  recentUntrustedContentRead?: boolean;
}

export interface PermissionPromptDetails {
  scope?: PermissionRuleScope;
  reason: PermissionDecisionReason;
  matchedRule?: PermissionRule;
  scopePreview: string;
  suggestedActions: PermissionPromptActionOption[];
  serverName?: string;
  securityContext?: PermissionSecurityContext;
}

export interface PermissionEvaluationResult {
  decision: PermissionEffect;
  reason: PermissionDecisionReason;
  matchedRule?: PermissionRule;
  suggestions: PermissionPromptActionOption[];
  scopePreview: string;
  metadata?: Record<string, unknown>;
}

export interface PersistedPermissionRule extends PermissionRule {
  workspaceId?: string;
}

/**
 * The durable representation kept with migrated permission settings.  The
 * previous value is intentionally bounded to the policy fields that existed
 * before the access-profile migration so a failed rollout can be diagnosed or
 * restored without replaying arbitrary renderer input.
 */
export interface PermissionSettingsMigrationSnapshot {
  version: number;
  defaultMode?: PermissionMode;
  defaultShellEnabled?: boolean;
  defaultPermissionAccess?: "default" | "full";
  defaultAccessProfileId?: AccessProfileId;
  accessProfiles?: AccessProfileDefinition[];
  rules?: PermissionRule[];
}

export interface PermissionSettingsMigration {
  version: 2;
  sourceVersion: number;
  migratedAt: number;
  previous: PermissionSettingsMigrationSnapshot;
  /** How the new default was selected; useful for safe rollback/auditing. */
  defaultProvenance:
    | "existing_profile"
    | "legacy_mode"
    | "legacy_full_access"
    | "fail_closed_unknown_profile";
}

export interface PermissionSettingsData {
  /** Version 1 remains accepted at the IPC boundary for older renderers. */
  version: 1 | 2;
  defaultMode: PermissionMode;
  /** @deprecated Legacy workspace baseline; command tools are profile-controlled. */
  defaultShellEnabled: boolean;
  defaultPermissionAccess: "default" | "full";
  /** Canonical access profile for new tasks. Legacy fields remain for migration. */
  defaultAccessProfileId?: AccessProfileId;
  /** User-defined named access profiles. Built-ins are always available. */
  accessProfiles?: AccessProfileDefinition[];
  rules: PermissionRule[];
  /** Present after the one-time v1 -> v2 migration. */
  migration?: PermissionSettingsMigration;
}

export interface PermissionRuntimeInfo {
  /** Approval queue availability for this process, independent of saved profiles. */
  approvalPromptsEnabled: boolean;
}

export type ToolResultEnvelopeStatus =
  | "unknown"
  | "queued"
  | "running"
  | "success"
  | "error"
  | "blocked"
  | "cancelled"
  | "discarded";

/** Whether a tool call can change something outside the conversation. */
export type ToolAttemptEffect = "read" | "write" | "unknown";

/**
 * How a durable tool attempt ended. `unknown`: dispatched, then a timeout, lost transport or
 * stop left its effect unknown. `checked`: an unknown attempt whose target was read back.
 */
export type ToolAttemptStatus =
  | "started"
  | "completed"
  | "failed"
  | "unknown"
  | "cancelled"
  | "checked";

/** One dispatched call of a tool that writes or whose effect is unknown. */
export interface ToolAttempt {
  id: string;
  operationId?: string;
  runId?: string;
  /** Digest of an intended complete file replacement, never the contents. */
  expectedHash?: string;
  resolution?: string;
  taskId: string;
  stepId?: string;
  toolName: string;
  argsHash: string;
  /** Stable for one logical operation. A new intent receives a new key even with identical args. */
  idempotencyKey: string;
  effect: Exclude<ToolAttemptEffect, "read">;
  /** File, path or URL the call acts on, when its input names one. */
  target?: string;
  status: ToolAttemptStatus;
  reason?: string;
  startedAt: number;
  finishedAt?: number;
}

/**
 * Generated software whose use, ownership and dependencies are tracked (agent-first roadmap WP9):
 * user and agent skills, playbook entries, scheduled automations, event triggers and curated rules.
 */
export type LifecycleKind = "skill" | "playbook" | "automation" | "trigger" | "rule";

/** Something an item depends on: another tracked item, or the workspace it runs in. */
export interface LifecycleRef {
  kind: LifecycleKind | "workspace";
  id: string;
}

/** The `lifecycle_meta` row of one item. Usage the item's own store already keeps is not copied. */
export interface LifecycleMeta {
  kind: LifecycleKind;
  id: string;
  owner?: string;
  createdByTask?: string;
  lastUsedAt?: number;
  useCount: number;
  dependsOn: LifecycleRef[];
  /** Rules: the decision the rule protects (a constraint ledger entry id or free text). */
  protects?: string;
  /** Rules: the eval case, fixture or task id of the failure the rule prevents. */
  evidence?: string;
  retiredAt?: number;
  /** Set by "Keep": the idle timer counts from here. */
  keptAt?: number;
  createdAt: number;
  updatedAt: number;
}

/**
 * Why an item is listed in Hygiene. `unused_60` / `unused_90`: no use for that many days (an
 * automation with a next scheduled run never is); `rule_without_evidence`: a rule unused for
 * 90 days that names no failure it prevents.
 */
export type HygieneFlag =
  | "unused_60"
  | "unused_90"
  | "ownerless"
  | "broken_dependency"
  | "rule_without_evidence";

export interface HygieneItem {
  kind: LifecycleKind;
  id: string;
  name: string;
  workspaceId?: string;
  owner?: string;
  lastUsedAt?: number;
  useCount: number;
  nextRunAt?: number;
  idleDays?: number;
  dependsOn: LifecycleRef[];
  brokenDependencies: LifecycleRef[];
  protects?: string;
  evidence?: string;
  flags: HygieneFlag[];
}

export interface HygieneReport {
  generatedAt: number;
  items: HygieneItem[];
  /** Items checked, listed or not. */
  checked: number;
}

/** A call that was running when a task was stopped (`agent_interrupt_confirmed.inFlight`). */
export interface InterruptInFlightCall {
  toolName: string;
  attemptId: string;
  idempotencyKey: string;
  effect: Exclude<ToolAttemptEffect, "read">;
  outcome: "unknown" | "completed" | "cancelled";
  target?: string;
}

export interface ToolResultEvidence {
  type: "file" | "command" | "url" | "artifact" | "runtime_log";
  label: string;
  value: string;
  extra?: Record<string, unknown>;
}

/**
 * How much of the asked-for scope a search, list or query result covers. `partial`: some of it
 * was not checked (a limit, a time budget, a filter, another page), so "nothing found" does not
 * mean "absent". Absent when the tool does not say.
 */
export type ToolCoverageStatus = "complete" | "partial" | "unknown";

export interface ToolCoverage {
  status: ToolCoverageStatus;
  reason?: string;
  window?: { from?: number; to?: number };
}

export interface ToolResultEnvelope {
  toolUseId: string;
  toolName: string;
  status: ToolResultEnvelopeStatus;
  modelPayload: string;
  userSummary: string;
  structuredData?: unknown;
  evidence: ToolResultEvidence[];
  retryable: boolean;
  policyTrace?: ToolPolicyTrace;
  contextMutation?: Record<string, unknown> | null;
  uiHints?: Record<string, unknown>;
  telemetry?: Record<string, unknown>;
  coverage?: ToolCoverage;
  /** When the underlying data was last updated, when the tool knows it (not the query time). */
  dataAsOf?: number;
  /** When the tool ran the query. */
  queriedAt?: number;
}

export interface EvidenceRef {
  evidenceId: string;
  sourceType: "url" | "file" | "tool_output" | "user_input" | "screen_context" | "other";
  sourceUrlOrPath: string;
  snippet?: string;
  capturedAt: number;
  /** For a citation: its [N], title, the tool that read it and the connector it came from. */
  citationIndex?: number;
  title?: string;
  sourceTool?: string;
  sourceLabel?: string;
}

export type ToolType =
  | "read_file"
  | "write_file"
  | "copy_file"
  | "list_directory"
  | "rename_file"
  | "move_file"
  | "delete_file"
  | "create_directory"
  | "search_files"
  | "run_skill"
  | "run_command"
  | "compile_latex"
  | "generate_image"
  | "analyze_image"
  // System tools
  | "system_info"
  | "get_current_location"
  | "read_clipboard"
  | "write_clipboard"
  | "take_screenshot"
  | "open_application"
  | "open_url"
  | "open_path"
  | "show_in_folder"
  | "get_env"
  | "get_app_paths"
  // Network/Browser tools
  | "web_search"
  | "youtube_ingest_video"
  | "youtube_ask_video"
  | "youtube_ask_or_ingest_video"
  | "youtube_search_ingested_segments"
  | "youtube_list_ingested_videos"
  | "x_search"
  | "voice_call"
  | "browser_vault"
  | "browser_navigate"
  | "browser_screenshot"
  | "browser_snapshot"
  | "browser_tabs"
  | "browser_switch_tab"
  | "browser_close_tab"
  | "browser_new_tab"
  | "browser_history_search"
  | "browser_get_content"
  | "browser_click"
  | "browser_hover"
  | "browser_drag"
  | "browser_fill"
  | "browser_type"
  | "browser_press"
  | "browser_wait"
  | "browser_scroll"
  | "browser_select"
  | "browser_get_text"
  | "browser_evaluate"
  | "browser_upload_file"
  | "browser_handle_dialog"
  | "browser_console"
  | "browser_network"
  | "browser_downloads"
  | "browser_storage"
  | "browser_emulate"
  | "browser_trace_start"
  | "browser_trace_stop"
  | "browser_back"
  | "browser_forward"
  | "browser_reload"
  | "browser_save_pdf"
  | "browser_close"
  // PACT business agents
  | "pact_discover"
  | "pact_send_message"
  | "pact_get_conversation"
  // GPU machines over SSH
  | "gpu_machines"
  | "gpu_run_command"
  | "gpu_upload"
  | "gpu_download"
  | "gpu_preview"
  | "gpu_job_start"
  | "gpu_job_status"
  | "gpu_job_wait"
  | "gpu_job_stop"
  | "gpu_rental_offers"
  | "gpu_rent"
  | "gpu_rental_status"
  | "gpu_rental_extend"
  | "gpu_end_rental"
  // Notion
  | "notion_action"
  // Box
  | "box_action"
  // OneDrive
  | "onedrive_action"
  // Google Workspace (Drive/Gmail/Calendar)
  | "google_drive_action"
  | "gmail_action"
  | "gmail_search_emails"
  | "gmail_search_email_ids"
  | "gmail_batch_read_email"
  | "gmail_read_email_thread"
  | "gmail_create_draft"
  | "gmail_list_drafts"
  | "gmail_update_draft"
  | "gmail_send_draft"
  | "gmail_send_email"
  | "gmail_apply_labels_to_emails"
  | "gmail_bulk_label_matching_emails"
  | "gmail_forward_emails"
  | "mailbox_action"
  | "email_imap_unread"
  | "calendar_action"
  // Apple Calendar (macOS)
  | "apple_calendar_action"
  // Dropbox
  | "dropbox_action"
  // SharePoint
  | "sharepoint_action"
  // Memory tools
  | "memory_recall"
  | "memory_remember"
  | "memory_forget"
  | "context_recall"
  // Swarm notes (peer notes of agents on one goal)
  | "swarm_note"
  // Scratchpad tools (session-scoped agent notes)
  | "scratchpad_write"
  | "scratchpad_read"
  // Page through a tool result that was shortened to fit the context window
  | "tool_result_read"
  // Hand a computer step to the person (passwords, codes, payments)
  | "request_takeover"
  // The bot's own desktop (Works on: Its own desktop)
  | "desktop_screenshot"
  | "desktop_open_url"
  | "desktop_click"
  | "desktop_type"
  | "desktop_key"
  | "desktop_scroll"
  | "desktop_drag"
  | "desktop_run"
  | "desktop_save_file"
  | "desktop_taught_tasks"
  | "desktop_replay_task"
  // Orchestration tools
  | "orchestrate_agents"
  // QA tools (Playwright visual QA)
  | "qa_run"
  | "qa_navigate"
  | "qa_interact"
  | "qa_screenshot"
  | "qa_check"
  | "qa_report"
  | "qa_cleanup"
  // Sandboxed preview of a workspace web page (no network)
  | "preview_web_page"
  // Computer use tools (CUA)
  | "screen_context_resolve"
  | "native_app"
  | "screenshot"
  | "click"
  | "double_click"
  | "move_mouse"
  | "drag"
  | "scroll"
  | "type_text"
  | "keypress"
  | "wait"
  // Batch image processing
  | "batch_image_process"
  // Meta tools
  | "revise_plan"
  | "request_user_input"
  | "task_history"
  | "task_events"
  | "watchdog_status"
  | "task_get"
  | "session_read";

export type ApprovalType =
  | "delete_file"
  | "delete_multiple"
  /** Forgetting a saved memory (`memory_forget`). Classified as a delete. */
  | "memory_delete"
  | "bulk_rename"
  | "workspace_write"
  | "network_access"
  | "external_file_access"
  | "data_export"
  | "external_service"
  | "location_access"
  | "run_command"
  | "risk_gate"
  | "computer_use"
  /** In-app browser site, upload, download, and developer-access requests. */
  | "browser"
  | "protected_credential";

// ============ Security Tool Groups & Risk Levels ============

/**
 * Tool risk levels for security policy enforcement
 * Higher levels require more permissions/approval
 */
export type ToolRiskLevel = "read" | "write" | "destructive" | "system" | "network";

/**
 * Tool groups for policy-based access control
 */
export const TOOL_GROUPS = {
  // Read-only operations - lowest risk
  "group:read": [
    "android_phone_devices",
    "android_phone_observe",
    "android_phone_readback",
    "local_photoshop_inspect",
    "local_photoshop_read",
    "native_application_inspect",
    "read_file",
    "read_files",
    "parse_document",
    "list_directory",
    "search_files",
    "system_info",
    "get_env",
    "get_app_paths",
    // Renders a workspace page offline in a sandboxed window; reads only that file
    "preview_web_page",
    // Monty transform library (workspace-local scripts)
    "monty_list_transforms",
    "monty_run_transform",
    "monty_transform_file",
    // Local gateway message history
    "channel_list_chats",
    "channel_history",
    // Discord live API (fetch messages, download attachments)
    "channel_fetch_discord_messages",
    "channel_download_discord_attachment",
    // Direct mailbox access (IMAP/SMTP or LOOM)
    "email_imap_unread",
    // Session scratchpad (read)
    "scratchpad_read",
    // Pages of this task's own shortened tool results
    "tool_result_read",
    "youtube_ask_video",
    "youtube_search_ingested_segments",
    "youtube_list_ingested_videos",
  ],
  // Write operations - medium risk
  "group:write": [
    "proof_lab_verify",
    "gemini_create_media",
    "generate_video",
    "get_video_generation_job",
    "cancel_video_generation_job",
    "local_photoshop_create",
    "local_photoshop_edit",
    "native_application_create",
    "manage_connector_events",
    "write_file",
    "edit_file",
    "copy_file",
    "rename_file",
    "create_directory",
    "create_spreadsheet",
    "create_document",
    "compile_latex",
    "edit_document",
    "create_presentation",
    "organize_folder",
    // Skill definitions are persisted to managed or workspace storage.
    "skill_create",
    "skill_duplicate",
    "skill_update",
    "skill_delete",
    // Memory writes (memory_remember, memory_forget) are not listed here: they are
    // classified through MEMORY_WRITE_TOOL_NAMES.
    // Monty transform library can write transformed outputs
    "monty_transform_file",
    // Session scratchpad (write)
    "scratchpad_write",
    "batch_image_process",
  ],
  // Destructive operations - high risk, requires approval
  "group:destructive": ["delete_file", "run_command", "desktop_run"],
  // System operations - requires explicit permission
  "group:system": [
    "android_phone_devices",
    "android_phone_observe",
    "android_phone_authorize",
    "android_phone_dispatch",
    "android_phone_readback",
    "get_current_location",
    "read_clipboard",
    "write_clipboard",
    "take_screenshot",
    "open_application",
    "open_url",
    "open_path",
    "show_in_folder",
    "screen_context_resolve",
    "native_app",
    "screenshot",
    "click",
    "double_click",
    "move_mouse",
    "drag",
    "scroll",
    "type_text",
    "keypress",
    "wait",
    "batch_image_process",
  ],
  // Network operations - requires network permission
  "group:network": [
    "manage_connector_events",
    "http_request",
    "desktop_open_url",
    "generate_image",
    "gemini_create_media",
    "generate_video",
    "get_video_generation_job",
    "cancel_video_generation_job",
    "canvas_open_url",
    "web_search",
    "youtube_ingest_video",
    "youtube_ask_or_ingest_video",
    "x_search",
    "voice_call",
    // PACT business agents that reach a business over the network (stored conversations
    // are read locally by pact_get_conversation).
    "pact_discover",
    "pact_send_message",
    // GPU machines reached over SSH.
    "gpu_machines",
    "gpu_run_command",
    "gpu_upload",
    "gpu_download",
    "gpu_preview",
    "gpu_job_start",
    "gpu_job_status",
    "gpu_job_wait",
    "gpu_job_stop",
    // Renting one, after the person's yes to the price and a budget.
    "gpu_rental_offers",
    "gpu_rent",
    "gpu_rental_status",
    "gpu_rental_extend",
    "gpu_end_rental",
    "notion_action",
    "box_action",
    "onedrive_action",
    "google_drive_action",
    "gmail_action",
    "gmail_search_emails",
    "gmail_search_email_ids",
    "gmail_batch_read_email",
    "gmail_read_email_thread",
    "gmail_create_draft",
    "gmail_list_drafts",
    "gmail_update_draft",
    "gmail_send_draft",
    "gmail_send_email",
    "gmail_apply_labels_to_emails",
    "gmail_bulk_label_matching_emails",
    "gmail_forward_emails",
    "mailbox_action",
    "calendar_action",
    "apple_calendar_action",
    "dropbox_action",
    "sharepoint_action",
    "browser_vault",
    "browser_navigate",
    "browser_screenshot",
    "browser_snapshot",
    "browser_tabs",
    "browser_switch_tab",
    "browser_close_tab",
    "browser_new_tab",
    "browser_history_search",
    "browser_get_content",
    "browser_click",
    "browser_hover",
    "browser_drag",
    "browser_fill",
    "browser_type",
    "browser_press",
    "browser_wait",
    "browser_scroll",
    "browser_select",
    "browser_get_text",
    "browser_evaluate",
    "browser_upload_file",
    "browser_handle_dialog",
    "browser_console",
    "browser_network",
    "browser_downloads",
    "browser_storage",
    "browser_emulate",
    "browser_trace_start",
    "browser_trace_stop",
    "browser_back",
    "browser_forward",
    "browser_reload",
    "browser_save_pdf",
    "browser_close",
    "open_url",
    // External messaging integrations.
    "channel_fetch_discord_messages",
    "channel_download_discord_attachment",
    "email_imap_unread",
    // Vision (image understanding via external provider)
    "analyze_image",
    "read_pdf_visual",
    // QA (Playwright visual QA)
    "qa_run",
    "qa_navigate",
    "qa_interact",
    "qa_screenshot",
    "qa_check",
    "qa_report",
    "qa_cleanup",
  ],
  // Memory/sensitive tools - restricted in shared contexts
  "group:memory": [
    "read_clipboard",
    "write_clipboard",
    "task_history",
    "task_events",
    "task_get",
    // Reads an earlier session's conversation (only one the user mentioned)
    "session_read",
    // Privacy-sensitive: exposes prior chat logs across chats
    "channel_list_chats",
    "channel_history",
    "channel_fetch_discord_messages",
    "channel_download_discord_attachment",
    // Privacy-sensitive: can exfiltrate local files/images to a provider
    "analyze_image",
    "read_pdf_visual",
    // Consolidated memory tools (audit §8.3): recall, write, forget and active-task
    // context recovery. Shared chats must neither read nor change the owner's memory.
    "memory_recall",
    "memory_remember",
    "memory_forget",
    "context_recall",
    "email_imap_unread",
    // Knowledge-graph recall. Recall tools were once missing here, which let
    // group/public gateway chats search private (and imported cross-workspace)
    // memory. (SEC-4)
    "kg_search",
    "kg_get_neighbors",
    "kg_get_subgraph",
    // Knowledge-graph writes: a shared chat must not be able to plant or erase
    // facts in the owner's graph either.
    "kg_create_entity",
    "kg_update_entity",
    "kg_delete_entity",
    "kg_create_edge",
    "kg_delete_edge",
    "kg_invalidate_edge",
    "kg_add_observation",
  ],
  // Image generation - requires API access
  "group:image": ["generate_image"],
  // Meta/control tools
  "group:meta": ["revise_plan", "request_user_input"],
} as const;

export type ToolGroupName = keyof typeof TOOL_GROUPS;

/**
 * Tools that persist or erase long-term memory (local archive, curated memory,
 * knowledge graph). They do not touch workspace files, so they are
 * not in group:write, but they are still writes: read-only lanes (plan/analyze
 * modes, verifier/researcher workers) must deny them like any other mutation.
 * (SEC-12)
 */
export const MEMORY_WRITE_TOOL_NAMES: readonly string[] = [
  "memory_remember",
  "memory_forget",
  "kg_create_entity",
  "kg_update_entity",
  "kg_delete_entity",
  "kg_create_edge",
  "kg_delete_edge",
  "kg_invalidate_edge",
  "kg_add_observation",
];

/**
 * Memory tool names retired with the consolidation into four tools (audit §8.3): they
 * were hidden aliases for one release and are no longer registered, offered or allowed
 * by any policy. Recorded task events still carry them, so code reading task history
 * (conversation index backfill, timeline summaries) may need to recognise them. Never
 * add these to a tool registration, group or allowlist.
 */
export const RETIRED_MEMORY_TOOL_NAMES: readonly string[] = [
  "search_memories",
  "memory_search_index",
  "memory_timeline",
  "memory_details",
  "search_quotes",
  "search_sessions",
  "memory_topics_load",
  "memory_curated_read",
  "supermemory_profile",
  "supermemory_search",
  "memory_save",
  "memory_curate",
  "supermemory_remember",
  "supermemory_forget",
  "context_grep",
  "context_describe",
];

/**
 * Maps each tool to its risk level
 */
export const TOOL_RISK_LEVELS: Record<ToolType, ToolRiskLevel> = {
  // Read operations
  read_file: "read",
  preview_web_page: "read",
  list_directory: "read",
  search_files: "read",
  system_info: "read",
  get_current_location: "system",
  get_env: "read",
  get_app_paths: "read",
  // Write operations
  write_file: "write",
  copy_file: "write",
  rename_file: "write",
  move_file: "write",
  create_directory: "write",
  run_skill: "write",
  compile_latex: "write",
  // Destructive operations
  delete_file: "destructive",
  run_command: "destructive",
  // System operations
  read_clipboard: "system",
  write_clipboard: "system",
  take_screenshot: "system",
  open_application: "system",
  open_url: "system",
  open_path: "system",
  show_in_folder: "system",
  screen_context_resolve: "system",
  // Computer use operations (CUA)
  native_app: "system",
  screenshot: "system",
  click: "system",
  double_click: "system",
  move_mouse: "system",
  drag: "system",
  scroll: "system",
  type_text: "system",
  keypress: "system",
  wait: "system",
  // Batch image processing
  batch_image_process: "write",
  // Network operations
  generate_image: "network",
  analyze_image: "network",
  web_search: "network",
  youtube_ingest_video: "network",
  youtube_ask_video: "read",
  youtube_ask_or_ingest_video: "network",
  youtube_search_ingested_segments: "read",
  youtube_list_ingested_videos: "read",
  x_search: "network",
  voice_call: "network",
  browser_vault: "network",
  browser_navigate: "network",
  browser_screenshot: "network",
  browser_snapshot: "network",
  browser_tabs: "network",
  browser_switch_tab: "network",
  browser_close_tab: "network",
  browser_new_tab: "network",
  browser_history_search: "read",
  browser_get_content: "network",
  browser_click: "network",
  browser_hover: "network",
  browser_drag: "network",
  browser_fill: "network",
  browser_type: "network",
  browser_press: "network",
  browser_wait: "network",
  browser_scroll: "network",
  browser_upload_file: "network",
  browser_handle_dialog: "network",
  browser_console: "network",
  browser_network: "network",
  browser_downloads: "network",
  browser_storage: "network",
  browser_emulate: "network",
  browser_trace_start: "network",
  browser_trace_stop: "network",
  browser_select: "network",
  browser_get_text: "network",
  browser_evaluate: "network",
  browser_back: "network",
  browser_forward: "network",
  browser_reload: "network",
  browser_save_pdf: "network",
  browser_close: "network",
  pact_discover: "network",
  pact_send_message: "network",
  pact_get_conversation: "read",
  gpu_machines: "network",
  gpu_run_command: "network",
  gpu_upload: "network",
  gpu_download: "network",
  gpu_preview: "network",
  gpu_job_start: "network",
  gpu_job_status: "network",
  gpu_job_wait: "network",
  gpu_job_stop: "network",
  gpu_rental_offers: "network",
  gpu_rent: "network",
  gpu_rental_status: "network",
  gpu_rental_extend: "network",
  gpu_end_rental: "network",
  notion_action: "network",
  box_action: "network",
  onedrive_action: "network",
  google_drive_action: "network",
  gmail_action: "network",
  gmail_search_emails: "network",
  gmail_search_email_ids: "network",
  gmail_batch_read_email: "network",
  gmail_read_email_thread: "network",
  gmail_create_draft: "network",
  gmail_list_drafts: "network",
  gmail_update_draft: "network",
  gmail_send_draft: "network",
  gmail_send_email: "network",
  gmail_apply_labels_to_emails: "network",
  gmail_bulk_label_matching_emails: "network",
  gmail_forward_emails: "network",
  mailbox_action: "network",
  email_imap_unread: "network",
  calendar_action: "network",
  apple_calendar_action: "network",
  dropbox_action: "network",
  sharepoint_action: "network",
  // QA (Playwright visual QA)
  qa_run: "network",
  qa_navigate: "network",
  qa_interact: "network",
  qa_screenshot: "network",
  qa_check: "network",
  qa_report: "read",
  qa_cleanup: "network",
  // Memory
  memory_recall: "read",
  memory_remember: "write",
  memory_forget: "write",
  context_recall: "read",
  // Peer notes in the task's swarm folder (memory folder `swarms/<slug>/`).
  swarm_note: "write",
  // Scratchpad
  scratchpad_write: "write",
  scratchpad_read: "read",
  tool_result_read: "read",
  // Only asks the person to take over; it changes nothing itself.
  request_takeover: "read",
  // The bot's own desktop is a separate container: actions there don't touch this computer.
  desktop_screenshot: "read",
  desktop_open_url: "network",
  desktop_click: "write",
  desktop_type: "write",
  desktop_key: "write",
  desktop_scroll: "write",
  desktop_drag: "write",
  // A shell command, like run_command: approval and policy treat it as destructive even
  // though it runs in the container, since it can reach the network with the bot's sign-ins.
  desktop_run: "destructive",
  desktop_save_file: "write",
  desktop_taught_tasks: "read",
  // Replays the person's own recorded clicks and typing on the bot's desktop, like desktop_click.
  desktop_replay_task: "write",
  // Orchestration
  orchestrate_agents: "write",
  // Meta
  revise_plan: "read",
  request_user_input: "read",
  task_history: "read",
  task_events: "read",
  watchdog_status: "read",
  task_get: "read",
  session_read: "read",
};

/**
 * Gateway context types for context-aware tool restrictions
 */
export type GatewayContextType = "private" | "group" | "public";

/** STUDIO_TOOL_NAMES of the main process, which shared code can't import; a test compares them. */
const STUDIO_CREW_TOOLS: readonly string[] = [
  "studio_status",
  "studio_inbox",
  "studio_send",
  "studio_wait",
  "studio_claim",
  "studio_release",
  "studio_shot_update",
  "studio_item_update",
  "studio_submit",
  "studio_job_start",
  "studio_job_status",
  "studio_job_stop",
];

/**
 * Tool restrictions based on gateway context
 * Implements C1: Memory Tool Isolation in Shared Contexts
 */
export const CONTEXT_TOOL_RESTRICTIONS: Record<
  GatewayContextType,
  {
    deniedGroups: ToolGroupName[];
    deniedTools: string[];
    requireApprovalFor: string[];
  }
> = {
  private: {
    deniedGroups: [],
    deniedTools: [],
    requireApprovalFor: ["delete_file"],
  },
  group: {
    deniedGroups: ["group:memory"],
    // swarm_note writes the owner's memory folder. It is not in group:memory (read-only
    // helpers keep it), so shared contexts deny it by name. The owner's terminal tabs are
    // private to them like the clipboard: an answer in a shared chat must not quote them.
    deniedTools: [
      "read_clipboard",
      "write_clipboard",
      "swarm_note",
      "list_terminal_tabs",
      "read_terminal",
      // The owner's rented machines, reached with their SSH key and billed to them.
      ...GPU_TOOL_NAMES,
      ...GPU_RENTAL_TOOL_NAMES,
      // The owner's film crew can start jobs on those machines and holds private messages.
      ...STUDIO_CREW_TOOLS,
      "gemini_create_media",
    ],
    requireApprovalFor: ["delete_file"],
  },
  public: {
    deniedGroups: ["group:memory"],
    // swarm_note writes the owner's memory folder. It is not in group:memory (read-only
    // helpers keep it), so shared contexts deny it by name. The owner's terminal tabs are
    // private to them like the clipboard: an answer in a shared chat must not quote them.
    deniedTools: [
      "read_clipboard",
      "write_clipboard",
      "swarm_note",
      "list_terminal_tabs",
      "read_terminal",
      // The owner's rented machines, reached with their SSH key and billed to them.
      ...GPU_TOOL_NAMES,
      ...GPU_RENTAL_TOOL_NAMES,
      // The owner's film crew can start jobs on those machines and holds private messages.
      ...STUDIO_CREW_TOOLS,
      "gemini_create_media",
    ],
    requireApprovalFor: ["delete_file"],
  },
};

// Success criteria for verification/retry metadata
export type SuccessCriteriaType = "shell_command" | "file_exists";

export interface SuccessCriteria {
  type: SuccessCriteriaType;
  command?: string; // For shell_command: command to run (exit 0 = success)
  filePaths?: string[]; // For file_exists: paths that must exist
}

// ============ Sub-Agent / Parallel Agent Types ============

/**
 * Agent type determines the behavior and lifecycle of a task
 * - 'main': Primary user-created task (default)
 * - 'sub': Disposable agent spawned for batch work (no memory retention)
 * - 'parallel': Independent agent that can run alongside main agents
 */
export type AgentType = "main" | "sub" | "parallel";
export type ConversationMode = "task" | "chat" | "hybrid" | "think";
export type ExecutionMode = "execute" | "chat" | "plan" | "analyze" | "verified" | "debug";
export type ExecutionModeSource = "user" | "strategy" | "auto_promote";

export type ExternalRuntimePermissionMode = "approve-reads" | "approve-all" | "deny-all";
/**
 * Coding agents CoWork can run as an external runtime. All but "claude" go through acpx (Agent
 * Client Protocol) and may use an adapter around the vendor's CLI; names match acpx's built-in
 * agent profiles (https://github.com/openclaw/acpx/blob/main/docs/agents.md). "claude" never
 * does: CoWork starts the user's own installed, unmodified Claude Code directly
 * (src/electron/agent/claude-code/, docs/claude-code-runtime.md).
 */
export const EXTERNAL_RUNTIME_AGENTS = [
  "codex",
  // Runs directly, never through acpx (see above).
  "claude",
  "gemini",
  "opencode",
  "qwen",
  "kimi",
  "cursor",
  "copilot",
  "droid",
  "pi",
  // A local Hermes Agent install, started as `hermes acp` (src/electron/acp/hermes-agent.ts).
  "hermes",
] as const;
export type ExternalRuntimeAgent = (typeof EXTERNAL_RUNTIME_AGENTS)[number];

export const EXTERNAL_RUNTIME_AGENT_LABELS: Record<ExternalRuntimeAgent, string> = {
  codex: "Codex",
  claude: "Claude Code",
  gemini: "Gemini CLI",
  opencode: "OpenCode",
  qwen: "Qwen Code",
  kimi: "Kimi CLI",
  cursor: "Cursor CLI",
  copilot: "GitHub Copilot CLI",
  droid: "Factory Droid",
  pi: "Pi",
  hermes: "Hermes Agent",
};

export function normalizeExternalRuntimeAgent(value: unknown): ExternalRuntimeAgent | undefined {
  const normalized = String(value || "")
    .trim()
    .toLowerCase();
  return (EXTERNAL_RUNTIME_AGENTS as readonly string[]).includes(normalized)
    ? (normalized as ExternalRuntimeAgent)
    : undefined;
}

/** The families a person can choose; CLAUDE_CODE_MODEL_IDS says which version each one is. */
export const CLAUDE_CODE_MODELS = ["fable", "opus", "sonnet", "haiku"] as const;
export type ClaudeCodeModel = (typeof CLAUDE_CODE_MODELS)[number];
export const CLAUDE_CODE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type ClaudeCodeEffort = (typeof CLAUDE_CODE_EFFORTS)[number];
export interface ExternalRuntimeConfig {
  /** Kept for every agent, so saved tasks stay readable. The agent decides how it is run. */
  kind: "acpx";
  agent: ExternalRuntimeAgent;
  sessionMode: "persistent";
  outputMode: "json";
  permissionMode: ExternalRuntimePermissionMode;
  ttlSeconds?: number;
  /** Claude Code only: the person's choice. Unset means its own default. */
  model?: ClaudeCodeModel;
  effort?: ClaudeCodeEffort;
}
/** An agent the person added in Settings > AI & Models > Agents (src/shared/connected-agents.ts). */
export interface ConnectedAgentRuntimeConfig {
  kind: "agent";
  /** The saved agent. How it is started is looked up in the main process, never taken from here. */
  agentId: string;
  /** Its name when the session started, for labels. Written by the main process. */
  name?: string;
  /** The person's choices, such as the model, by the agent's own option ids. */
  options?: Record<string, string>;
}
export type TurnBudgetPolicy = "hard_window" | "adaptive_unbounded";
export type VerificationArtifactPathPolicy =
  | "require_existing"
  | "inline_if_missing"
  | "always_inline";
export type WorkspacePathAliasPolicy = "rewrite_and_retry" | "strict_fail" | "disabled";
export type TaskPathRootPolicy = "pin_and_rewrite" | "strict_fail" | "disabled";
export type TaskDomain =
  | "auto"
  | "code"
  | "research"
  | "operations"
  | "writing"
  | "general"
  | "media";
export type ToolDecision = "allow" | "deny" | "ask";
export type LlmProfile = "strong" | "cheap";
export type ReviewPolicy = "off" | "balanced" | "strict";

export type TaskStrategyIntent =
  | "chat"
  | "advice"
  | "planning"
  | "execution"
  | "mixed"
  | "thinking"
  | "workflow"
  | "deep_work"
  | "redirect";

export type DirectResponseMode =
  | "none"
  | "companion"
  | "terminal_quick_answer"
  | "brief_status_then_execute";

export type PreflightGate = "preflight_framing" | "workspace_selection" | "artifact_presence";

export type WorkflowMode = "none" | "workflow" | "deep_work";

export interface StrategyOverride {
  field: string;
  from: unknown;
  to: unknown;
  reason: string;
  phase: "daemon" | "startup" | "pre_planning" | "step";
}

export interface TaskStrategySnapshot {
  taskIntent: TaskStrategyIntent;
  conversationMode: ConversationMode;
  executionMode: ExecutionMode;
  taskDomain: TaskDomain;
  directResponseMode: DirectResponseMode;
  preflightGates: PreflightGate[];
  workflowMode: WorkflowMode;
  requiresDelegation?: boolean;
  llmProfileHint?: LlmProfile;
  confidence: number;
  overrides: StrategyOverride[];
}

/**
 * Post-task repository entropy sweep: read-only audit for stale docs, contradictions, dead-code hints.
 * Defaults follow reviewPolicy when unset (see resolveEntropySweepPolicy).
 */
export type EntropySweepPolicy = "off" | "balanced" | "strict";
export type TaskRiskLevel = "low" | "medium" | "high";
export type PersistentTaskGoalStatus = "active" | "paused" | "completed" | "cleared";

export interface GoalCompletionCheck {
  type: "command" | "artifact" | "readback";
  target: string;
}

export interface GoalCheckResult {
  check: GoalCompletionCheck;
  passed: boolean;
  detail: string;
  checkedAt: number;
  sha256?: string;
  operationId?: string;
}

export interface PersistentTaskGoalConfig {
  objective: string;
  status: PersistentTaskGoalStatus;
  checks?: GoalCompletionCheck[];
  evidence?: GoalCheckResult[];
  repairAttempts?: number;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  pausedAt?: number;
  clearedAt?: number;
  maxAutoContinuations?: number;
  lifetimeMaxTurns?: number;
}

export type IntegrationMentionSource = "builtin" | "gateway" | "mcp";
export type IntegrationMentionStatus = "configured" | "connected";

export interface IntegrationMentionSelection {
  id: string;
  label: string;
  source: IntegrationMentionSource;
  providerKey: string;
  iconKey: string;
  tools: string[];
  promptHint: string;
}

export interface IntegrationMentionOption extends IntegrationMentionSelection {
  description: string;
  aliases: string[];
  status: IntegrationMentionStatus;
}

/**
 * Per-task agent configuration for customizing LLM and personality
 * Allows spawning agents with different models/personalities than the global settings
 */
/**
 * Identifiers of what a task came from, kept so later turns can recall related context by ID
 * (task_get and the task's identity line). Set only by main-process creation paths; informational,
 * never used for authorization.
 */
export interface TaskOriginRefs {
  /** Event trigger that created the task. */
  triggerId?: string;
  /** Source event identity the ingress adapter supplied (for example a gateway message hash). */
  triggerEventId?: string;
  /** Durable trigger occurrence row that created the task. */
  triggerOccurrenceId?: string;
  /** Conversation the originating event belongs to (mail thread, chat, or chat thread). */
  threadKey?: string;
  /** Gateway channel type that delivered the originating message. */
  gatewayChannel?: string;
  /** Gateway channel session (chat) the task answers. */
  gatewaySessionId?: string;
  /** Chat identifier on the gateway channel. */
  gatewayChatId?: string;
  /** Thread identifier inside that chat, when the channel has threads. */
  gatewayThreadId?: string;
}

export interface AgentConfig {
  /** Opt-in device run participation, validated against the host admission receipt. */
  roomJob?: { room: string; id: string };
  deviceRun?: import("./device-run").DeviceRunContext;
  /** Composer that created the task; preserved in sidebar summaries. */
  taskOrigin?: "build";
  /** Internal routine lineage used by the writer to enforce responsibility admission. */
  automationRoutineId?: string;
  responsibilityRun?: import("./bot-responsibility").BotResponsibilityRun;
  /** Internal automatic source sample; stripped at task admission. */
  responsibilitySignal?: import("./bot-responsibility").BotResponsibilitySignal;
  /**
   * Untrusted content stored with the task: what its own first prompt carries (the email an
   * Inbox Create task quotes), what the run that created it had read, and what its own runs
   * have read since (added by the main process at the moment of each read, up to a fixed
   * number of entries). The executor seeds these into the run's recent sensitive sources
   * whenever it builds the run, so the taint holds from the first model call, while the
   * task waits in the queue, and after a restart; tasks derived from this one inherit them.
   * Only `trustLevel: "untrusted"` entries are honoured, and a stored entry is never removed
   * by a later write: this field can add taint, never remove or vouch for anything.
   */
  initialUntrustedSources?: SensitiveSourceRef[];
  /**
   * The game spend gate was on for the task that created this one (a GAME.md brief, or game
   * activation latched it). Set by the main process when it creates a child task; the child's
   * tool registry starts latched. Only ever tightens: false or absent never turns a gate off.
   */
  gameSpendLatched?: boolean;
  /** Internal durable reservation consumed atomically when this task is stored. */
  backgroundDispatchTicket?: string;
  /** Internal scheduler admission fence; stripped after atomic task creation. */
  backgroundSchedulerFence?: { owner: string; generation: number };
  /** Override the LLM provider type (e.g., 'anthropic', 'gemini') */
  providerType?: LLMProviderType;
  /** Override the model key (e.g., 'opus-4-5', 'sonnet-4-5', 'haiku-4-5') */
  modelKey?: string;
  /**
   * Set when the person picked this task's model in the thread model picker. Only then are
   * providerType/modelKey authoritative; otherwise tasks follow the global model.
   */
  modelPinned?: boolean;
  /**
   * Set on the sub-agents of an automated task that follows the "Automated Tasks Model" from
   * Settings, so they follow it too. Not a pin: the setting is read for each turn.
   */
  automatedTaskModel?: boolean;
  /** Request settings for the pinned model; ignored unless `modelPinned` is set. */
  modelOptions?: TaskModelOptions;
  /**
   * Optional LLM profile override:
   * - strong: high-capability planning/critical profile
   * - cheap: lower-cost execution profile
   */
  llmProfile?: LlmProfile;
  /** When true, force profile routing even if modelKey is set. */
  llmProfileForced?: boolean;
  /** Strategy-derived profile hint (auto-routing metadata). */
  llmProfileHint?: LlmProfile;
  /** Override the personality for this agent */
  personalityId?: PersonalityId;
  /** Gateway context for context-aware tool restrictions (e.g., memory isolation in group/public chats) */
  gatewayContext?: GatewayContextType;
  /** Additional tool restrictions for this task (e.g., per-channel DM/group policies) */
  toolRestrictions?: string[];
  /**
   * Optional allow-list of tools for this task.
   * When provided, only tools in this list are exposed to the model.
   */
  allowedTools?: string[];
  /** Internal one-turn side-chat context injected by the daemon; never persisted as user-visible transcript. */
  sideChatTurnContext?: string;
  /** Set only by the daemon, on the hidden session of a second opinion: what it is about. */
  secondOpinion?: import("./second-opinion").SecondOpinionConfig;
  /**
   * Set only by the main process: the session this one was started from (child-sessions.ts).
   * A link for the UI, not a sub-agent relation (that is Task.parentTaskId).
   */
  startedFrom?: import("./child-sessions").StartedFrom;
  /** Set only by the daemon: facts for the model's first turn that the conversation doesn't show. */
  startNote?: string;
  /**
   * Main-process origin for the first provider turn, including while it waits in the queue.
   * "project": they let messages start agents on their plans in this project.
   */
  studioInitialTurn?: "automatic" | "person" | "project";
  /** Issued in the main process. Reopening the same transfer returns the existing task. */
  agentHandoff?: import("./agent-handoff").AgentHandoffReceipt;
  /** Internal scheduled-job identifier used to prevent duplicate cron task creation after restarts. */
  scheduledJobId?: string;
  /** Exact persisted cron run lease timestamp; scopes restart recovery to one occurrence. */
  scheduledRunAtMs?: number;
  /** Internal ownership metadata for tasks launched from the standalone CLI. */
  cli?: CliTaskOwnership;
  /** User-selected integration mentions for soft tool-routing guidance. */
  integrationMentions?: IntegrationMentionSelection[];
  /**
   * Connected MCP servers (by id) the user turned off for this conversation from the
   * Workspace section. Their tools are denied like tool restrictions; it only narrows.
   */
  connectorsOff?: string[];
  /** Optional origin channel that created the task (used for channel-aware gating) */
  originChannel?: ChannelType;
  /**
   * Set only by the main-process live-session controller on the task that records a live
   * session. Startup recovery alone reads it: such a task is closed, never resumed. It grants
   * nothing; what a live session may do comes from the main-process live task registry.
   */
  liveSession?: true;
  /**
   * Where a task without a gateway origin replies, for reply-style norms
   * (ChannelPersonaAdapter). Set by the event trigger engine for GitHub thread events.
   */
  replySurface?: "github";
  /**
   * Set by the gateway router (never accepted from the renderer): whether the channel
   * sender is the workspace owner. Only the owner's messages may become facts about the
   * user (audit SEC-16); a channel task without it counts as third-party.
   */
  gatewaySenderIsOwner?: boolean;
  /** Contact reference of the channel sender (`gateway:<channel>:<user id>`), set with it. */
  gatewaySenderRef?: string;
  /**
   * Set by the gateway router (never accepted from the renderer): who asked for this session
   * in a chat, unless that is known to be the owner. For display and queue order only. It goes
   * with the work to helpers and to another agent, and not to a branch.
   */
  gatewayRequester?: import("./gateway-requester").GatewayRequester;
  /** Trigger, gateway chat and thread identifiers of the task's origin (see TaskOriginRefs). */
  originRefs?: TaskOriginRefs;
  /** Resolved gateway specialization record that shaped the task. */
  channelSpecializationId?: string;
  /** Explicit maximum number of LLM turns before forcing completion. Unset means no window cap for normal main-task routing. */
  maxTurns?: number;
  /** Turn-window policy for explicit window caps. Ignored when no explicit maxTurns/windowTurnCap is set. */
  turnBudgetPolicy?: TurnBudgetPolicy;
  /** Verification-path artifact policy for checklist/report outputs. */
  verificationArtifactPathPolicy?: VerificationArtifactPathPolicy;
  /** Workspace alias path policy for absolute model aliases like `/workspace/...`. */
  workspacePathAliasPolicy?: WorkspacePathAliasPolicy;
  /** Task path-root policy for relative root drift (for example mixed `project/...` and `app/...`). */
  taskPathRootPolicy?: TaskPathRootPolicy;
  /** Retry budget for recoverable path-drift rewrites per step. */
  pathDriftRetryBudget?: number;
  /** Suppress tool disablement while recoverable path-drift retries remain. */
  suppressToolDisableOnRecoverablePathDrift?: boolean;
  /** Guarded retry budget for mutation checkpoints after recoverable path failures. */
  mutationCheckpointRetryBudget?: number;
  /** Optional explicit turn-window cap. Leave unset for default-unbounded main tasks; set `null` to clear an inherited cap. */
  windowTurnCap?: number | null;
  /** Auto-recover follow-up loops when the turn window is exhausted. */
  followUpAutoRecovery?: boolean;
  /** High emergency safeguard for runaway loops in adaptive-unbounded mode. */
  emergencyFuseMaxTurns?: number;
  /** Web search mode override for this task. */
  webSearchMode?: WebSearchMode;
  /** Per-task web_search usage cap override (Claude-style max_uses). */
  webSearchMaxUsesPerTask?: number;
  /** Per-step web_search usage cap override (Claude-style max_uses). */
  webSearchMaxUsesPerStep?: number;
  /** Lifetime turn cap across continuation windows (auto-derived when omitted) */
  lifetimeMaxTurns?: number;
  /** Maximum tokens budget for this agent */
  maxTokens?: number;
  /** Whether to retain memory/context after completion (default: false for sub-agents) */
  retainMemory?: boolean;
  /**
   * A temporary session: it doesn't use or add to memory, learning or Chronicle, and it is
   * deleted for good once you leave it (or when the app next starts), with the sub-agent
   * tasks it started. Those tasks do not carry this flag; the delete finds them by lineage.
   */
  temporary?: boolean;
  /**
   * Whether to bypass the global task queue concurrency limit.
   * Default behavior: sub-agents (tasks with parentTaskId) bypass to avoid deadlock.
   * Set this to false to force queueing even for sub-agents.
   */
  bypassQueue?: boolean;
  /** Whether this task may pause and wait for user input (default: true) */
  allowUserInput?: boolean;
  /**
   * Controls when the runtime may stop a task for human input.
   * - none: no human-input pauses.
   * - hard_blockers: only concrete runtime blockers such as shell/auth/missing files.
   * - structured_plan: allow structured request_user_input in plan/debug mode.
   * - legacy_interactive: allow broad model-requested clarification pauses.
   */
  humanInputPolicy?: HumanInputPolicy;
  /** Override Chronicle availability for this task. */
  chronicleMode?: ChronicleTaskMode;
  /** @deprecated Legacy task capability override; prefer accessProfileId. */
  shellAccess?: boolean;
  /** Internal daemon-only contract for child helpers that must remain read-only. */
  readOnlyExecution?: boolean;
  /**
   * Set only by the daemon on a read-only helper (final check, entropy sweep) whose report it
   * waits for in memory. A restart ends that wait, so the helper is cancelled, not run again.
   */
  awaitedHelper?: boolean;
  /**
   * Set only by the daemon on a verifier it starts: the session that started it could itself
   * reach the network, so the verifier's picture tools may reach the model provider. It gives
   * no consent and no other network access. Never honored from follow-up overrides.
   */
  visualAnalysisAllowed?: boolean;
  /** Internal read-only verifier scope. Only an answer may be checked from the supplied text alone. */
  verificationInput?: "answer" | "work";
  /** Internal control-plane record. The graph is the sole executor for these board cards. */
  missionBoardWorkflow?: MissionBoardWorkflowConfig;
  missionBoardStage?: "work" | "review";
  /**
   * Internal record of a workspace project run. The graph is the sole executor: the task only
   * lists the run in the workspace and never runs itself.
   */
  workspaceProjectRun?: { projectId: string; runId: string };
  /**
   * Set on each task a workspace project run started: the run it belongs to and its key in
   * the plan. A task whose run was stopped is not resumed after a restart.
   */
  workspaceProjectTask?: { projectId: string; runId: string; key: string; filePath?: string };
  /**
   * Internal orchestrator-only marker for team work item lanes that reuse the
   * researcher worker label. These lanes keep the researcher tool denylist but
   * not the delegated-helper read-only execution boundary. Never honored from
   * follow-up overrides.
   */
  teamWorkItemLane?: boolean;
  /** Set by the task writer only. Revalidate this item before a queued child executes. */
  teamWorkItemAdmission?: { teamRunId: string; teamItemId: string };
  /** Require git worktree isolation for this task and fail fast if unavailable. */
  requireWorktree?: boolean;
  /**
   * Speculative reproduce-and-fix worker started by a `speculate_fix` trigger. It runs in the
   * background in its own worktree, is not a user task, and never raises a notification; its
   * result reaches the user only when the delivery gate confirms a small fix.
   */
  speculative?: boolean;
  /** The speculative run this task works for (see SpeculativeRun). */
  speculativeRunId?: string;
  /** Per-task checkout choice. Omit to use the global worktree setting. */
  worktreeMode?: "local" | "worktree";
  /** Existing local branch to base a new isolated checkout on; omit for HEAD. */
  worktreeBaseBranch?: string;
  /**
   * Exact commit (40-hex SHA) to start the isolated checkout from. Build Compare pins every
   * variant to the same commit so they differ only in what each task did.
   */
  worktreeBaseCommit?: string;
  /**
   * Where the session starts in each repository of a project folder that holds several. The main
   * process verifies them against the folder; omit to use every repository's current branch.
   */
  worktreeRepositories?: WorktreeRepositoryStart[];
  /** User-chosen check for a single isolated checkout, run under the task's normal permissions. */
  worktreeCheckCommand?: string;
  /** Build Compare: the variants of one request share this id. */
  compareGroupId?: string;
  /** Build Compare: this variant's number, from 1. */
  compareVariant?: number;
  /** Build Compare: the check every variant runs before it finishes (a shell command). */
  compareCheckCommand?: string;
  /**
   * Optional allow-list of approval types that may be auto-approved when
   * autonomousMode is enabled. Omit to preserve legacy "approve all" behavior.
   */
  autoApproveTypes?: string[];
  /**
   * Explicitly allow retry loops even when no success criteria are defined.
   * Defaults to false.
   */
  retryWithoutSuccessCriteria?: boolean;
  /**
   * Whether blocking required decisions should pause execution, even in autonomous mode.
   * Defaults to true.
   */
  pauseForRequiredDecision?: boolean;
  /**
   * For group/public gateway contexts, allow read-only memory context injection
   * only when explicitly trusted/opted in at the channel level.
   */
  allowSharedContextMemory?: boolean;
  /**
   * Conversation behavior preference:
   * - task: full tool/plan execution loops
   * - chat: conversational single-turn replies
   * - hybrid: infer per-turn using prompt intent
   */
  conversationMode?: ConversationMode;
  /** Dedicated bot conversation surface: persistent identity, message-only transcript. */
  botConversation?: boolean;
  /** Workspace-scoped persistent bot team used for verified peer messaging. */
  botTeamId?: string;
  /**
   * Execution mode gate:
   * - execute: tools may mutate state (default)
   * - plan: planning/read-only guidance, no mutating tools
   * - analyze: strict analysis/read-only mode
   */
  interactionMode?: import("./interaction-mode").InteractionModeSelection;
  executionMode?: ExecutionMode;
  /** Source of the current execution mode selection. */
  executionModeSource?: ExecutionModeSource;
  /**
   * Task domain hint used for orchestration strategy and completion checks.
   * "auto" means inferred from intent router.
   */
  taskDomain?: TaskDomain;
  /** Whether to run with reduced friction in autonomous mode (auto-approve approval-gated tools) */
  autonomousMode?: boolean;
  /** Optional per-task permission mode override. */
  permissionMode?: PermissionMode;
  /** Canonical access profile requested for this task. */
  accessProfileId?: AccessProfileId;
  /**
   * The most access this task may get, from its assigned agent role's "May do alone" limit.
   * Set only by the daemon from the role (never accepted from the renderer); the resolver
   * narrows the task's profile to it and never widens anything.
   */
  accessCeilingProfileId?: AccessProfileId;
  /**
   * The narrowest "Works on" setting of the bots this task was delegated from. Set only by the
   * daemon when it creates a child task; it can only take computer tools away.
   */
  inheritedBotWorksOn?: BotWorksOn;
  /**
   * Access limits inherited from the sessions that started this one (sub-agents, scheduled
   * runs an agent created). Set when the task is created and never removed by its own role;
   * every one of them narrows the task's profile.
   */
  inheritedAccessCeilingProfileIds?: AccessProfileId[];
  /**
   * Set by the daemon when it moves a bot's run into the bot's own folder, and kept for as
   * long as the task works there: adds the bot's-own-folder access limit (sandboxed shell) and
   * blocks switching the task to another workspace. Child tasks inherit the limit.
   */
  botContained?: boolean;
  /** Opt-in task computer; absent preserves existing execution. */
  executionEnvironment?: ExecutionEnvironmentSelection;
  /** Host-owned durable identity, never accepted from renderer/tool arguments. */
  executionEnvironmentBinding?: ExecutionEnvironmentBinding;
  /** Host-owned delegation boundary: reuse the ancestor's computer without owning its lifecycle. */
  executionEnvironmentParentTaskId?: string;
  /**
   * Optional response quality loop for final text outputs:
   * - 1: draft only (default)
   * - 2: draft + refine
   * - 3: draft + critique + refine
   */
  qualityPasses?: 1 | 2 | 3;
  /** Auto-create an ephemeral collaborative team for this task */
  collaborativeMode?: boolean;
  /** Internal: this collaborative run visualizes externally spawned child agents only. */
  childAgentCollaborativeRun?: boolean;
  /** Create a collaborative run from a /multitask command with lane-specific child tasks */
  multitaskMode?: boolean;
  /** Requested number of /multitask lanes */
  multitaskLaneCount?: number;
  /** How /multitask assigns work to lanes */
  multitaskAssignmentMode?: "auto_split";
  /** Spawn an independent verification agent after task completion to audit deliverables */
  verificationAgent?: boolean;
  /**
   * Post-completion reliability review policy:
   * - off: keep legacy behavior
   * - balanced: enable risk-aware review escalation
   * - strict: enforce the strongest post-completion checks
   */
  reviewPolicy?: ReviewPolicy;
  /**
   * Optional post-completion entropy sweep (stale docs, contradictions, dead-code hints).
   * When omitted, resolved from COWORK_ENTROPY_SWEEP_DEFAULT env or mirrors reviewPolicy.
   */
  entropySweepPolicy?: EntropySweepPolicy;
  /**
   * Step-intent alignment: the model checks plan steps against the task and replaces ones that are off task.
   * balanced reviews the plan once, in deep work only; strict also checks each step's work after it runs.
   * Default off; deep work defaults to balanced in executor when unset.
   */
  stepIntentAlignmentPolicy?: "off" | "balanced" | "strict";
  /**
   * Split oversized steps into smaller sub-steps via LLM (deep work / workflow friendly).
   * Default off; deep work defaults to balanced in executor when unset.
   */
  stepDecompositionPolicy?: "off" | "balanced" | "strict";
  /** Whether to emit a pre-flight problem framing before execution (set by strategy service) */
  preflightRequired?: boolean;
  /** Canonical routing decision snapshot produced by TaskStrategyService. */
  taskStrategySnapshot?: TaskStrategySnapshot;
  /** Enable deep work mode: long-running autonomous execution with research-retry, journaling, auto-report */
  deepWorkMode?: boolean;
  /**
   * Plan steps have no time or turn limit of their own, so one step may take as long as the
   * whole task. The task's own limits (turns, tokens, cost) still end it.
   */
  noStepLimit?: boolean;
  /** Persistent `/goal` lifecycle metadata for long-running task objectives. */
  goalMode?: PersistentTaskGoalConfig;
  /** Enable auto-report generation on completion (markdown summary of what was done) */
  autoReportEnabled?: boolean;
  /** Enable periodic progress journaling for fire-and-forget visibility */
  progressJournalEnabled?: boolean;
  /** Detected task intent from IntentRouter (used for intent-based tool filtering) */
  taskIntent?: string;
  /** Auto-continue after turn-window exhaustion when progress is positive */
  autoContinueOnTurnLimit?: boolean;
  /** Maximum number of auto-continuation windows (excluding the initial window) */
  maxAutoContinuations?: number;
  /** Minimum normalized progress score required to auto-continue */
  minProgressScoreForAutoContinue?: number;
  /** Continuation strategy for turn-window exhaustion handling */
  continuationStrategy?: "adaptive_progress" | "fixed_caps";
  /** Run context compaction before continuation when context pressure is high */
  compactOnContinuation?: boolean;
  /** Continuation compaction trigger threshold (rendered context ratio) */
  compactionThresholdRatio?: number;
  /** Warning threshold for repeated loop fingerprints */
  loopWarningThreshold?: number;
  /** Critical threshold for repeated loop fingerprints */
  loopCriticalThreshold?: number;
  /** Stop when no-progress windows hit this threshold */
  globalNoProgressCircuitBreaker?: number;
  /** Side-channel mode while a task execution window is active */
  sideChannelDuringExecution?: "paused" | "limited" | "enabled";
  /** Side-channel budget per execution window when mode is limited */
  sideChannelMaxCallsPerWindow?: number;
  /**
   * Capability hint for model routing via ModelCapabilityRegistry.
   * When set (and modelKey is absent), selects a model suited for the given capability.
   */
  capabilityHint?: ModelCapability;
  /** Optional external runtime for delegated coding-agent tasks. */
  externalRuntime?: ExternalRuntimeConfig | ConnectedAgentRuntimeConfig;
  /**
   * When true, the task is a video generation task (taskDomain should also be "media").
   * Video tools are strongly preferred; unrelated workflows are suppressed.
   */
  videoGenerationMode?: boolean;
  /**
   * Research critique workflow: draft → critique → refine with optional per-phase models.
   * Defined after `ResearchWorkflowConfig` in this file.
   */
  researchWorkflow?: ResearchWorkflowConfig;
}

export interface CliTaskOwnership {
  owner: "cowork-run";
  runId: string;
  pid: number;
  startedAt: number;
  cwd: string;
  mode: "attached" | "detached";
  interruptPolicy: "cancel" | "detach";
  lastSeenAt?: number;
  endedAt?: number;
  exitCode?: number;
}

/**
 * Capability dimension for model routing.
 * Used by ModelCapabilityRegistry to select the best model for a task type.
 */
export type ModelCapability = "code" | "math" | "research" | "vision" | "fast" | "long_context";

/** Memory tier for three-tier promotion system */
export type MemoryTier = "short" | "medium" | "long";

/** Risk classification for human-in-the-loop confirmation gates */
export type ConfirmationRisk = "low" | "medium" | "high";

/**
 * Optional per-phase model overrides for the research critique workflow.
 * When omitted for a phase, the executor uses the task's default resolved model.
 */
export interface ResearchPhaseModelOverride {
  providerType?: LLMProviderType;
  modelKey?: string;
}

/**
 * Research + critique MVP: staged draft → critique → refine with optional per-phase models.
 * When `enabled` is true, strategy/apply merges sensible defaults (qualityPasses 3, deep work, etc.).
 */
export interface ResearchWorkflowConfig {
  enabled: boolean;
  /** Primary research/draft phase model (defaults to task model) */
  researcher?: ResearchPhaseModelOverride;
  /** Critique pass model (defaults to task model if unset) */
  critic?: ResearchPhaseModelOverride;
  /** Final refine pass model (defaults to task model if unset) */
  refiner?: ResearchPhaseModelOverride;
  /** Reserved for parallel multi-model synthesis; optional in sequential MVP */
  judge?: ResearchPhaseModelOverride;
  /** Emit executor events suitable for semantic timeline / progress UI */
  emitSemanticProgress?: boolean;
}

export interface Task {
  id: string;
  /** Host-issued execution identity and monotonically increasing lifecycle revision. */
  runId?: string;
  runRevision?: number;
  /** Stable reason for the last decision. Cleared on a new run. */
  outcomeReason?: string;
  title: string;
  prompt: string;
  rawPrompt?: string; // Original prompt used for intent routing (without strategy decoration)
  userPrompt?: string; // Original user prompt (before agent dispatch formatting)
  sidebarPromptPreview?: string; // Bounded prompt preview for sidebar title/search summaries
  sidebarAgentLabel?: string; // Display only. Never used to select or start an agent.
  /** The paired computer it runs on. Set only in the window that lists it, never stored. */
  pairedComputer?: { id: string; name: string; online: boolean };
  status: TaskStatus;
  pinned?: boolean;
  workspaceId: string;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  lastRunDurationMs?: number;
  budgetTokens?: number;
  budgetCost?: number;
  error?: string | null;
  // Verification/retry metadata
  successCriteria?: SuccessCriteria;
  maxAttempts?: number; // Default: 3, max: 10
  currentAttempt?: number; // Tracks which attempt we're on
  // Sub-Agent / Parallel Agent fields
  parentTaskId?: string; // ID of the parent task that spawned this one
  agentType?: AgentType; // Type of agent: 'main', 'sub', or 'parallel'
  agentConfig?: AgentConfig; // Per-task agent configuration (model, personality, etc.)
  depth?: number; // Nesting depth (0 = root, 1 = first child, etc.)
  resultSummary?: string; // Summary of results for parent agent to consume
  // Agent Squad fields
  assignedAgentRoleId?: string; // ID of the agent role assigned to this task
  workerRole?: WorkerRoleKind; // Internal execution role for delegation and verification
  boardColumn?: BoardColumn; // Kanban column for task organization
  priority?: number; // Task priority (higher = more important)
  // Task Board fields
  labels?: string[]; // JSON array of label IDs
  dueDate?: number; // Due date timestamp
  estimatedMinutes?: number; // Estimated time in minutes
  actualMinutes?: number; // Actual time spent in minutes
  mentionedAgentRoleIds?: string[]; // Agent roles mentioned in this task
  // Git Worktree isolation fields
  worktreePath?: string; // Absolute path to the worktree directory
  worktreeBranch?: string; // Branch name created for this task's worktree
  worktreeStatus?: WorktreeStatus; // Current worktree lifecycle state
  // Session lineage fields
  sessionId?: string; // Stable lineage/session identifier shared across continued tasks
  /** True when the task's shared session metadata is archived. */
  sessionArchived?: boolean;
  /** When the session was archived; set only on the sidebar's archived list. */
  sessionArchivedAt?: number;
  branchFromTaskId?: string; // Parent task used as the branch origin
  branchFromEventId?: string; // Specific event to branch from when forking a session
  branchLabel?: string; // Human label for the branch shown in UI/debug surfaces
  resumeStrategy?: "snapshot" | "checkpoint" | "transcript"; // Preferred resume source
  /**
   * "user_typed" only when a person typed this task's title and prompt into a composer the
   * owner signed in to: the desktop app (task create, tray quick task), a remote device's view
   * or another admin client over the control plane, Web Access, or a channel message from the
   * verified owner. A fork or side chat keeps its source task's value when it reuses that
   * task's prompt. Unset for everything else, whatever `source` says: automations, mail, the
   * strategic planner, orchestration and workflow steps, remote agents, other agents, and
   * every task created before this field existed. Only "user_typed" prompts can expose the
   * admin-lane tools (persona, behavioral rules, expertise, heartbeat, integration setup).
   * Set by main-process creation paths at create time and never updated; never copied from
   * renderer or remote-client input.
   */
  promptProvenance?: TaskPromptProvenance;
  // Origin source for distinguishing how the task was created
  source?:
    | "manual"
    | "cron"
    | "hook"
    | "api"
    | "improvement"
    | "subconscious"
    | "symphony"
    | "managed_agent_panel"
    | "side_chat"
    // Started by the person from a task the agent proposed (task-proposals.ts).
    | "suggested_task";
  // Strategy/routing controls
  strategyLock?: boolean; // When true, do not re-route intent at runtime
  budgetProfile?: "balanced" | "strict" | "aggressive";
  // Execution result metadata (for partial success + diagnostics)
  /** Last unresolved provider outcome of this turn, safe to retain across restart. */
  providerStop?: TaskProviderStop;
  terminalStatus?: TaskTerminalStatus;
  failureClass?: StepFailureClass;
  verificationVerdict?: VerificationVerdict;
  verificationReport?: string;
  semanticSummary?: string;
  bestKnownOutcome?: TaskBestKnownOutcome;
  coreOutcome?: "ok" | "partial" | "failed";
  dependencyOutcome?: "healthy" | "degraded" | "down";
  failureDomains?: string[];
  stopReasons?: TaskStopReason[];
  riskLevel?: TaskRiskLevel;
  evalCaseId?: string;
  evalRunId?: string;
  awaitingUserInputReasonCode?: string;
  retryReason?: "success_criteria_failed" | "explicit_retry_policy";
  recoveryClass?: "user_blocker" | "local_runtime" | "provider_quota" | "external_unknown";
  toolDisabledScope?: "provider" | "global";
  budgetUsage?: {
    turns: number;
    lifetimeTurns?: number;
    toolCalls: number;
    webSearchCalls: number;
    duplicatesBlocked: number;
    /** Calls refused by the per-minute limit; absent on tasks saved before it was counted. */
    rateLimitBlocked?: number;
  };
  continuationCount?: number;
  continuationWindow?: number;
  lifetimeTurnsUsed?: number;
  lastProgressScore?: number;
  autoContinueBlockReason?: string;
  compactionCount?: number;
  lastCompactionAt?: number;
  lastCompactionTokensBefore?: number;
  lastCompactionTokensAfter?: number;
  noProgressStreak?: number;
  lastLoopFingerprint?: string;
  // Control plane linkage
  issueId?: string; // Issue this task is executing for
  heartbeatRunId?: string; // Heartbeat run this task belongs to
  targetNodeId?: string; // ID of the device/node this task is assigned to
  companyId?: string; // Company context
  goalId?: string; // Goal context
  projectId?: string; // Project context
  requestDepth?: number; // Nesting depth of the originating request
  billingCode?: string; // Billing/cost attribution code
}

export type SkillApplicationTrigger = "slash" | "planner" | "model" | "explicit_hint";

export interface PendingSkillParameterCollection {
  skillId: string;
  skillName: string;
  trigger: SkillApplicationTrigger;
  parameters: Record<string, unknown>;
  requiredParameterNames: string[];
  currentParameterIndex: number;
  startedAt: number;
}

export interface SkillContextDirectives {
  allowedTools?: string[];
  toolRestrictions?: string[];
  modelHint?: {
    providerType?: LLMProviderType;
    modelKey?: string;
  };
  artifactDirectories?: string[];
  metadata?: Record<string, unknown>;
}

export interface SkillApplication {
  skillId: string;
  skillName: string;
  trigger: SkillApplicationTrigger;
  args?: string;
  parameters?: Record<string, unknown>;
  content: string;
  reason: string;
  appliedAt: number;
  contextDirectives?: SkillContextDirectives;
}

export type TaskProviderStop =
  | "refusal"
  | "malformed"
  | "empty"
  | "max_tokens"
  | "transport_error"
  | "end_turn";

export type TaskTerminalStatus =
  | "ok"
  | "partial_success"
  | "needs_user_action"
  | "awaiting_approval"
  | "awaiting_verification"
  | "resume_available"
  | "failed";

export type StepFailureClass =
  | "budget_exhausted"
  | "tool_error"
  | "contract_error"
  | "contract_unmet_write_required"
  | "required_contract"
  | "required_verification"
  | "optional_enrichment"
  | "dependency_unavailable"
  | "provider_quota"
  | "user_blocker"
  | "unknown";

export type TaskStopReason =
  | "completed"
  | "max_turns"
  | "tool_error"
  | "contract_block"
  | "verification_block"
  | "awaiting_user_input"
  | "dependency_unavailable"
  | "max_llm_calls"
  | "max_recovered_responses"
  | "max_repeated_iterations";

// ============ Git Worktree Types ============

export type WorktreeStatus =
  | "creating" // Worktree is being set up
  | "active" // Worktree is ready and in use
  | "committing" // Auto-commit in progress
  | "merging" // Merge back to base branch in progress
  | "merged" // Successfully merged
  | "conflict" // Merge conflict detected
  | "cleaned" // Worktree removed after completion
  | "failed"; // Worktree setup or operation failed

export interface WorktreeWorkspaceInfo {
  workspaceId: string;
  available: boolean;
  reason?: string;
  currentBranch?: string;
  /** The selected folder is narrower than the repository used by isolated checkouts. */
  isSubfolder?: boolean;
  /** Omitted when Git cannot inspect the checkout. Zero means known clean. */
  dirtyFiles?: number;
  headCommit?: string;
  branches: string[];
  /** Set when the folder is no repository itself but holds some, which a session works in together. */
  repositories?: Array<WorktreeRepositoryStart & { dirtyFiles?: number }>;
  /** Repositories in the folder that a session can't work in, and why. */
  leftOut?: Array<{ path: string; reason: string }>;
}

/** Where a session's branch starts in one repository of a project folder that holds several. */
export interface WorktreeRepositoryStart {
  /** The repository's folder in the project, such as "shop-api". Always with "/". */
  path: string;
  /** Its local branch, which the session's work is merged into. */
  branch: string;
  /** The exact commit the session's branch starts from. */
  commit: string;
}

/** The commit a new session starts from: one, or one per repository of the project folder. */
export type WorktreeStart =
  | { commit: string; repositories?: undefined }
  | { commit?: undefined; repositories: WorktreeRepositoryStart[] };

/** One repository in the checkout of a session that works in several. */
export interface WorktreeRepository {
  /** Its folder, in the project and in the session's folder alike. Always with "/". */
  path: string;
  baseBranch: string;
  baseCommit: string;
  lastCommitSha?: string;
  lastCommitMessage?: string;
  /** The last merge of this repository's branch. The session can commit more after it. */
  mergeResult?: MergeResult;
  /** The branch's commit that merge covered. Later commits still wait. */
  mergedHead?: string;
}

export interface WorktreeInfo {
  taskId: string;
  workspaceId: string;
  repoPath?: string; // Absolute path to the git repository root
  worktreePath: string; // Absolute path to the worktree directory
  branchName: string; // e.g., "cowork/fix-login-bug-a1b2c3"
  baseBranch: string; // Branch the worktree was created from (e.g., "main")
  baseCommit: string; // SHA of the commit the worktree was created from
  status: WorktreeStatus;
  createdAt: number;
  lastCommitSha?: string; // SHA of the last auto-commit
  lastCommitMessage?: string;
  mergeResult?: MergeResult;
  /**
   * Set for a session in a project folder that holds several repositories. `repoPath` is then that
   * folder and `worktreePath` the session's own, with one checkout per entry, all on `branchName`.
   * The base branch and commit are empty here: every entry has its own.
   */
  repositories?: WorktreeRepository[];
  /** Which of those repositories this describes (`repositoryCheckouts`). Never stored. */
  repository?: string;
}

/** One task holding a claim on a resource it is changing (shared-change coordination, WP11). */
export interface ResourceClaimHolder {
  taskId: string;
  title: string;
  /** The task works in its own worktree, so its change meets others only at merge. */
  isolated: boolean;
  status: string;
}

/** A resource two or more tasks are changing. */
export interface ResourceOverlap {
  workspaceId: string;
  resourceKey: string;
  /** Workspace-relative path for files. */
  label: string;
  holders: ResourceClaimHolder[];
}

export interface WorktreeCheck {
  revision: string;
  taskId: string;
  /** The checked repository, when the session works in several. */
  repository?: string;
  workspaceId: string;
  runId: string;
  attempt: number;
  branch: string;
  head: string;
  tree: string;
  baseBranch: string;
  target: string;
  startingCommit: string;
  checkedAt: number;
  environment: string;
  command: string;
  kind: "command" | "files" | "patch";
  passed: boolean;
  exitCode?: number;
  message: string;
  paths: string[];
}

export interface WorktreeCandidate {
  /** Opaque host-generated identity. Includes the source, target, run, rule and pending edits. */
  revision: string;
  head: string;
  tree: string;
  target: string;
  ancestor: string;
  targetBlock?: string;
  environment: string;
  baseBranch: string;
  startingCommit: string;
  checkout: string;
  pending: string[];
  untracked: string[];
  targetDirty: number;
  /** The first few pending paths in the project folder, to name what blocks a merge. */
  targetPending?: Array<{ path: string; untracked: boolean }>;
  behind: boolean;
  command: string;
  kind: WorktreeCheck["kind"];
  state: "unchecked" | "changed" | "dirty" | "behind" | "failed" | "passed" | "empty" | "blocked";
  reason: string;
  history: WorktreeCheck[];
}

export type WorktreeReviewAction = {
  taskId: string;
  /** Which repository, when the session works in several. */
  repository?: string;
} & (
  | { action: "status"; revision?: string }
  | { action: "inspect" | "prepare" | "update" | "check" | "remove"; revision: string }
  | { action: "checkpoint"; revision: string; commit: string }
);

/** Only commits reachable on the selected branch since it diverged. */
export interface ReviewCheckpoint {
  commit: string;
  parent: string;
  at: number;
  source: "run" | "prepared" | "commit" | "integration";
}

export type WorktreeSnapshot = Pick<WorktreeCandidate, "state" | "targetBlock"> & {
  revision?: string;
  checkedAt?: number;
  head?: string;
  kind?: WorktreeCheck["kind"];
  pending?: number;
};

export interface WorktreeReviewResult {
  /** A freshness probe reports changes in eligibility without returning the full patch. */
  snapshot?: WorktreeSnapshot;
  /**
   * Every repository of a session that works in several, in the project's order. A probe that names
   * none answers with these, and `snapshot` is then the one that needs the person most.
   */
  repositories?: Array<WorktreeSnapshot & { repository: string; files: number }>;
  /** What the session changed beside those repositories, in words. */
  besideNote?: string;
  /** One authorized patch for the session pane. No cross-project comparison is needed. */
  inspected?: {
    branch: string;
    baseBranch: string;
    head: string;
    ancestor: string;
    revision: string;
    pending: number;
    stats: { filesChanged: number; linesAdded: number; linesRemoved: number };
  };
  checkpoints?: ReviewCheckpoint[];
  olderCheckpoints?: boolean;
  success: boolean;
  message: string;
  diff?: string;
  pendingDiff?: string;
  truncated?: boolean;
  check?: WorktreeCheck;
}

export interface MergeReviewTask extends Pick<
  Task,
  | "runId"
  | "runRevision"
  | "terminalStatus"
  | "failureClass"
  | "verificationVerdict"
  | "outcomeReason"
> {
  taskId: string;
  /** Which repository this row is about, when the session works in several. */
  repository?: string;
  title: string;
  branch: string;
  status: string;
  worktreeStatus?: string;
  /** Build Compare variant number, from 1. */
  variant?: number;
  /** The latest result of the task's check command, when it has one. */
  check?: { passed: boolean; message?: string };
  candidate?: WorktreeCandidate;
  inspecting?: boolean;
  unavailable?: string;
  agentLabel?: string;
  diff: { files: number; additions: number; deletions: number };
  changedFiles: string[];
}

/** Only explicit Compare groups denote alternative implementations. */
export interface MergeReviewGroup {
  intent: string;
  compareGroupId?: string;
  tasks: MergeReviewTask[];
}

/**
 * Worktree changes waiting to merge into one workspace, grouped by intent, with checks on
 * the combined state: files changed by more than one group, and pairs that would conflict.
 */
export interface MergeReview {
  workspaceId: string;
  inspecting?: boolean;
  groups: MergeReviewGroup[];
  checks: {
    overlaps: Array<{ path: string; taskIds: string[]; repository?: string }>;
    conflicts: Array<{ taskIds: [string, string]; files: string[]; repository?: string }>;
    /** False when git could not compute merges (git older than 2.38). */
    conflictCheckAvailable: boolean;
    coverage?: {
      total: number;
      inspected: number;
      pairs: number;
      compared: number;
      skipped: number;
      nextBatch?: number;
    };
  };
}

export interface MergeResult {
  success: boolean;
  mergeSha?: string; // SHA of the merge commit if successful
  /** Exact host-verified result retained even after a clean worktree is removed. */
  checkedRevision?: WorktreeCheck;
  conflictFiles?: string[]; // List of files with conflicts
  error?: string;
  /** Repositories of the same session that still have something to merge. */
  remaining?: string[];
  /** Work of a session in several repositories that no merge brings over, in words. */
  besideNote?: string;
  /** Merged on GitHub, not here: `success` stays false, and the project folder may lack it. */
  pullRequest?: MergedPullRequest;
}

export interface MergedPullRequest {
  url: string;
  number: number;
  baseBranch: string;
  /** The commit the merge made on `baseBranch`. */
  mergeSha?: string;
}

export interface PullRequestResult {
  success: boolean;
  url?: string;
  number?: number;
  error?: string;
}

export interface WorktreeSettings {
  enabled: boolean; // Master toggle (default: false)
  autoCommitOnComplete: boolean; // Auto-commit when task completes (default: true)
  autoCleanOnMerge: boolean; // Remove worktree after successful merge (default: true)
  branchPrefix: string; // Default: "cowork/"
  commitMessagePrefix: string; // Default: "[cowork] "
  /** Setup for each workspace's new task worktrees, by workspace id. */
  setupRecipes?: Record<string, import("./worktree-recipe").WorktreeSetupRecipe>;
}

export const DEFAULT_WORKTREE_SETTINGS: WorktreeSettings = {
  enabled: false,
  autoCommitOnComplete: true,
  autoCleanOnMerge: true,
  branchPrefix: "cowork/",
  commitMessagePrefix: "[cowork] ",
};

// ============ Speculative Fix (Acting Ahead) Types ============

/** What happens to a confirmed speculative fix: keep it as a local draft, or open a pull request. */
export type SpeculativeFixDelivery = "draft_only" | "open_pr";

/**
 * Where a delivered fix is announced: a reply in the chat thread that reported the problem, or
 * only on the workspace repository (a pull request for `open_pr`; nothing posted for a draft).
 */
export type SpeculativeFixDestination = "origin_thread" | "workspace_pr";

/** Per-trigger settings of the `speculate_fix` action. Every field is optional. */
export interface SpeculativeFixConfig {
  /** Workspace whose repository is copied into an isolated worktree; defaults to the trigger's. */
  workspaceId?: string;
  /** Hard wall-clock limit for the whole run, in minutes. */
  maxMinutes?: number;
  /** Most model calls (agent turns) the worker may make. */
  maxLlmCalls?: number;
  /** Largest fix, in changed lines (added + removed), that may be delivered. */
  maxDiffLines?: number;
  delivery?: SpeculativeFixDelivery;
  destination?: SpeculativeFixDestination;
}

export const SPECULATIVE_FIX_DEFAULTS = {
  maxMinutes: 20,
  maxLlmCalls: 40,
  maxDiffLines: 200,
  delivery: "draft_only",
  destination: "origin_thread",
} as const satisfies Required<Omit<SpeculativeFixConfig, "workspaceId">>;

/** The structured result a speculative worker reports at the end of its run. */
export interface SpeculativeFixReport {
  reproduced: boolean;
  fixed: boolean;
  summary: string;
  diffStat: string;
  testEvidence: string;
}

export type SpeculativeRunStatus = "running" | "delivered" | "discarded" | "failed";

export type SpeculativeRunOutcome =
  | "running"
  | "not_reproduced"
  | "not_fixed"
  | "no_report"
  | "no_changes"
  | "diff_too_large"
  | "timed_out"
  | "task_failed"
  | "task_cancelled"
  | "delivery_failed"
  | "draft_ready"
  | "pr_opened";

/** Where the report came from, so a delivered fix can answer in the same thread. */
export interface SpeculativeRunOrigin {
  source: string;
  channelType?: string;
  channelInstanceId?: string;
  chatId?: string;
  messageId?: string;
  threadId?: string;
  senderName?: string;
}

/** One speculative reproduce-and-fix run and its outcome. */
export interface SpeculativeRun {
  id: string;
  triggerId: string;
  triggerName: string;
  workspaceId: string;
  taskId?: string;
  status: SpeculativeRunStatus;
  outcome: SpeculativeRunOutcome;
  delivery: SpeculativeFixDelivery;
  destination: SpeculativeFixDestination;
  maxDiffLines: number;
  /** Bounded excerpt of the reported problem. */
  issueExcerpt: string;
  origin: SpeculativeRunOrigin;
  startedAt: number;
  deadlineAt: number;
  finishedAt?: number;
  report?: SpeculativeFixReport;
  /** Exact source and target seen by the delivery decision, including after restart. */
  reviewedRevision?: string;
  filesChanged?: number;
  linesAdded?: number;
  linesRemoved?: number;
  branchName?: string;
  prUrl?: string;
  /** True while the candidate fix's worktree is kept for a later pull request. */
  worktreeKept?: boolean;
  /** One-line reason for the outcome. */
  note?: string;
}

export interface SpeculativeRunListQuery {
  workspaceId?: string;
  limit?: number;
}

// ============ Self-Improvement Types ============

export type VisualAttachmentMimeType =
  | "image/jpeg"
  | "image/png"
  | "image/gif"
  | "image/webp"
  | "video/mp4"
  | "video/quicktime"
  | "video/webm";

/** Visual attachment for sending images or videos with messages. */
export interface ImageAttachment {
  /** Base64-encoded image data (legacy path). Prefer filePath when possible. */
  data?: string;
  /** Absolute path to media file on disk (preferred to avoid IPC payload copies). */
  filePath?: string;
  /** MIME type of the visual attachment. */
  mimeType: VisualAttachmentMimeType;
  /** Original filename (for display) */
  filename?: string;
  /** File size in bytes */
  sizeBytes: number;
  /** Internal hint when filePath points to a file generated in-process and may be ephemeral */
  tempFile?: boolean;
  /** Cached extracted video frame image paths for repeated executor turns. */
  videoFramePaths?: string[];
  /** Cached extracted video contact sheet path for repeated executor turns. */
  videoContactSheetPath?: string;
}

/** Quoted assistant message attached to a follow-up so the backend can treat it as explicit context. */
export interface QuotedAssistantMessage {
  /** Source event id when the quoted text came from a persisted assistant event. */
  eventId?: string;
  /** Source task id for the quoted assistant message. */
  taskId?: string;
  /** Visible assistant text the user quoted. */
  message: string;
  /** Indicates the quoted text was truncated client-side before submission. */
  truncated?: boolean;
}

/** Follow-up payload sent to an existing task. */
/** Where a user message came from when the desktop app sent it on the user's behalf. */
export const MESSAGE_SURFACE_ORIGINS = [
  "answer",
  "page",
  "code_block",
  "browser_page",
  "suggested_task",
  "connector_screen",
] as const;
export type MessageSurfaceOrigin = (typeof MESSAGE_SURFACE_ORIGINS)[number];

export function isMessageSurfaceOrigin(value: unknown): value is MessageSurfaceOrigin {
  return (MESSAGE_SURFACE_ORIGINS as readonly unknown[]).includes(value);
}

/**
 * Who wrote a follow-up's text. "user_typed": a person typed it into this task's own
 * conversation. There is no other value: unset means CoWork or someone else put the text there.
 */
export type FollowUpTextProvenance = "user_typed";

/**
 * Who wrote a task's prompt (Task.promptProvenance). "user_typed": a person typed it.
 * "user_spoken": the person said it to the voice task shortcut, and it was sent as speech-to-text
 * heard it, without being read first. Unset means CoWork or someone else wrote it.
 */
export type TaskPromptProvenance = "user_typed" | "user_spoken";

/**
 * A runtime notice that reaches the session as a follow-up event: work that finished outside
 * the turn (a background job or a spawned child agent), or a watchdog steering nudge.
 */
export type RuntimeNotificationKind =
  | "background_process"
  | "agent_output"
  | "watchdog"
  | "pull_request"
  | "usage_limit"
  | "studio";

export interface TaskFollowUpInput {
  /** Captured user preference, applied at a turn boundary. */
  interactionMode?: import("./interaction-mode").InteractionModeSelection;
  message: string;
  /** Optional optimistic-concurrency guard for steering the active turn. */
  expectedTurnId?: string;
  /**
   * Sent while the task was working: hold it until the current run finishes and then start a
   * new turn with it, instead of steering the running loop at its next step. Ignored when the
   * task is idle. Later messages stay behind it, so the queue keeps the order they were sent.
   */
  waitForTurn?: boolean;
  images?: ImageAttachment[];
  quotedAssistantMessage?: QuotedAssistantMessage;
  permissionMode?: PermissionMode;
  shellAccess?: boolean;
  /** Optional canonical access profile override for this follow-up. */
  accessProfileId?: AccessProfileId;
  /**
   * Non-persistent runtime config for one automated follow-up. Unlike
   * permissionMode/shellAccess, this must not be written back to the task.
   */
  agentConfigOverride?: AgentConfig;
  integrationMentions?: IntegrationMentionSelection[];
  /**
   * Controls whether this input only queues a message or starts/continues a
   * worker turn. Existing callers omit this and retain follow-up behavior.
   */
  deliveryMode?: "message" | "follow_up";
  /** Internal provenance for messages sent between parent and child tasks. */
  messageSource?: "user" | "agent";
  /**
   * Internal runtime notice; retains the current conversation instead of starting a bot handoff.
   * "background_process": a tracked run_command job finished. "agent_output": a child agent
   * started with spawn_agent finished; its report is agent output, not user input.
   * "watchdog": a steering nudge from the watchdog control loop.
   * "pull_request": a pull request the person asked CoWork to watch needs work.
   * "usage_limit": the usage limit that stopped the session is over.
   * "studio": messages of other agents in the film's crew this session belongs to.
   */
  notificationKind?: RuntimeNotificationKind;
  /** Stable ID used to correlate an agent message with its delivery event. */
  messageId?: string;
  /** Parent/agent task that authored an agent message. */
  senderTaskId?: string;
  senderLabel?: string;
  /** Message ID on the sender side when this is a teammate reply. */
  inReplyToMessageId?: string;
  /** Sender task that owns the message being replied to. */
  inReplyToTaskId?: string;
  /**
   * The user sent this exact text by approving an action in an interactive answer: a
   * button the model wrote ("answer") or a request from page code in an HTML frame
   * ("page"), or the output of a shell code block the user ran from an answer
   * ("code_block"). "browser_page": the user sent it from the in-app browser and it carries
   * web page content they did not type (a selection, console output, element values, an
   * answer drawn from a video). "suggested_task": the user clicked Do it here on a task the
   * agent proposed, so the text is the agent's brief. "connector_screen": a connector's
   * interactive screen asked for it and the user agreed. Set only by the desktop app's own
   * send paths.
   */
  surfaceOrigin?: MessageSurfaceOrigin;
  /**
   * The person asked to redo this earlier reply (Retry under it). The app checked it is one of
   * this task's replies; the conversation shows the new reply as another version of it.
   */
  retryOfEventId?: string;
  /**
   * "user_typed" only when a person typed `message` into this task's own conversation: the
   * desktop composer (local, or a remote device's view over the control plane), Web Access,
   * a side chat's first message, a typed reply on this task's approval card, or a channel
   * message from the verified owner (gateway-sender-identity.ts). Unset for everything else:
   * automations, heartbeats, triggers, routines, webhooks, other agents, updates forwarded
   * from another task, page code, answer buttons and in-app browser page content. Only
   * "user_typed" text can expose the admin-lane tools (persona, behavioral rules, expertise,
   * heartbeat, integration setup).
   * Set by main-process send paths; never copied from renderer or remote-client input.
   */
  textProvenance?: FollowUpTextProvenance;
}

export type AgentMessageDeliveryStatus =
  | "accepted"
  | "queued"
  | "started"
  | "delivered"
  | "failed"
  | "quarantined";

export interface AgentMessageSendResult {
  queued: boolean;
  duplicate?: boolean;
  messageId?: string;
  deliveryMode?: "message" | "follow_up";
  deliveryStatus?: AgentMessageDeliveryStatus;
  acceptedAt?: number;
  queuedAt?: number;
  startedAt?: number;
  deliveredAt?: number;
  failedAt?: number;
  quarantinedAt?: number;
  attempt?: number;
  failureCode?: string;
}

export interface AgentMessagePayload {
  messageId: string;
  targetTaskId: string;
  message: string;
  status: AgentMessageDeliveryStatus;
  senderType: "human" | "agent";
  senderTaskId?: string;
  senderLabel?: string;
  recipientLabel?: string;
  duplicate?: boolean;
  deliveryMode?: "message" | "follow_up";
  correlationId?: string;
  inReplyToMessageId?: string;
  inReplyToTaskId?: string;
  replyStatus?: "pending" | "received" | "timed_out";
  replyMessageId?: string;
  replyTaskId?: string;
  repliedAt?: number;
  acceptedAt?: number;
  queuedAt?: number;
  startedAt?: number;
  deliveredAt?: number;
  failedAt?: number;
  quarantinedAt?: number;
  attempt?: number;
  failureCode?: string;
  error?: string;
}

export interface TaskEvent {
  id: string;
  taskId: string;
  timestamp: number;
  type: EventType;
  payload: Any;
  schemaVersion: 2;
  eventId?: string;
  seq?: number;
  ts?: number;
  status?: TimelineEventStatus;
  stepId?: string;
  groupId?: string;
  actor?: TimelineEventActor;
  legacyType?: EventType;
  inlineFrames?: ChatInlineFrame[];
}

/**
 * Canonical, provider-neutral work-session protocol.
 *
 * Task/TaskEvent remain the compatibility projection used by the current
 * renderer and integrations.  These records are the durable aggregate that
 * lets a session be replayed without depending on a provider-specific event
 * shape or in-memory executor state.
 */
export type WorkSessionProtocolVersion = 1;

export type WorkSessionStatus =
  | "pending"
  | "executing"
  | "waiting"
  | "paused"
  | "completed"
  | "partial_success"
  | "failed"
  | "cancelled";

export type WorkSessionTurnStatus =
  | "pending"
  | "executing"
  | "waiting"
  | "completed"
  | "partial_success"
  | "failed"
  | "cancelled";

export type WorkSessionActor =
  | "system"
  | "user"
  | "agent"
  | "tool"
  | "subagent"
  | "automation"
  | "controller";

export type WorkSessionItemKind =
  | "session"
  | "turn"
  | "message"
  | "reasoning"
  | "tool_call"
  | "tool_result"
  | "approval"
  | "input_request"
  | "wait"
  | "compaction"
  | "artifact"
  | "evidence"
  | "status"
  | "error"
  | "legacy_event";

export type WorkSessionRedactionClass = "none" | "standard" | "sensitive" | "secret_redacted";

export interface WorkSession {
  id: string;
  taskId?: string;
  workspaceId: string;
  protocolVersion: WorkSessionProtocolVersion;
  status: WorkSessionStatus;
  currentTurnId?: string;
  lastSequence: number;
  createdAt: number;
  updatedAt: number;
}

export interface WorkSessionTurn {
  id: string;
  sessionId: string;
  taskId?: string;
  ordinal: number;
  status: WorkSessionTurnStatus;
  actor: WorkSessionActor | string;
  idempotencyKey?: string;
  startedAt: number;
  completedAt?: number;
  terminalReason?: string;
}

export interface WorkSessionItem {
  id: string;
  sessionId: string;
  turnId: string;
  sequence: number;
  kind: WorkSessionItemKind;
  actor: WorkSessionActor | string;
  payload: Record<string, unknown>;
  causalParentItemId?: string;
  idempotencyKey?: string;
  sourceEventId?: string;
  policySnapshot?: Record<string, unknown>;
  redactionClass: WorkSessionRedactionClass;
  status?: WorkSessionTurnStatus;
  createdAt: number;
}

export interface WorkSessionAggregate {
  session: WorkSession;
  turns: WorkSessionTurn[];
  items: WorkSessionItem[];
  checksum: string;
}

export interface WorkSessionCreateInput {
  id?: string;
  taskId?: string;
  workspaceId: string;
  status?: WorkSessionStatus;
  source?: string;
  actor?: WorkSessionActor | string;
  idempotencyKey?: string;
  createInitialTurn?: boolean;
}

export interface WorkSessionTurnCreateInput {
  sessionId: string;
  taskId?: string;
  actor?: WorkSessionActor | string;
  idempotencyKey?: string;
  expectedTurnId?: string;
  status?: WorkSessionTurnStatus;
}

export interface WorkSessionItemAppendInput {
  sessionId: string;
  turnId: string;
  kind: WorkSessionItemKind;
  actor?: WorkSessionActor | string;
  payload?: Record<string, unknown>;
  causalParentItemId?: string;
  idempotencyKey?: string;
  sourceEventId?: string;
  policySnapshot?: Record<string, unknown>;
  redactionClass?: WorkSessionRedactionClass;
  status?: WorkSessionTurnStatus;
}

export interface WorkSessionSteeringInput {
  sessionId: string;
  message: string;
  expectedTurnId: string;
  actor?: WorkSessionActor | string;
  idempotencyKey?: string;
}

export interface WorkSessionReplayProjection {
  sessionId: string;
  currentTurnId?: string;
  status: WorkSessionStatus;
  lastSequence: number;
  turnStatuses: Record<string, WorkSessionTurnStatus>;
  itemCount: number;
  checksum: string;
}

/**
 * Phase 5 projection state.  A cursor is persisted separately from the
 * user-facing timeline so projections can consume only the suffix that was
 * appended since their last successful reduction.
 */
export interface WorkSessionProjectionCursor<State = Record<string, unknown>> {
  sessionId: string;
  projectionName: string;
  lastSequence: number;
  state: State;
  checksum: string;
  processedItems: number;
  lastComparedAt?: number;
  fullRebuildChecksum?: string;
  lastComparisonMatched?: boolean;
  updatedAt: number;
}

export interface WorkSessionProjectionUpdate<State = Record<string, unknown>> {
  cursor: WorkSessionProjectionCursor<State>;
  processed: number;
  deltaItems: number;
  comparisonPerformed: boolean;
  fullRebuildChecksum?: string;
  matches?: boolean;
}

export type WorkSessionActivityLeaseKind = "llm" | "tool" | "retry" | "wait" | "join" | "reconnect";
export type WorkSessionActivityLeaseStatus = "active" | "released" | "expired";

/** Provider-neutral liveness lease for work that can cross retries/providers. */
export interface WorkSessionActivityLease {
  id: string;
  sessionId: string;
  turnId?: string;
  kind: WorkSessionActivityLeaseKind;
  operationKey: string;
  status: WorkSessionActivityLeaseStatus;
  acquiredAt: number;
  heartbeatAt: number;
  expiresAt: number;
  releasedAt?: number;
  /** Present only to the caller that acquired the lease; never persisted raw. */
  token?: string;
}

export interface WorkSessionOperationalMetric {
  id: string;
  sessionId?: string;
  workspaceId?: string;
  name: string;
  value: number;
  unit?: string;
  dimensions: Record<string, string>;
  idempotencyKey?: string;
  recordedAt: number;
}

export type WorkSessionReplayFixtureKind =
  | "crash"
  | "compaction"
  | "approval"
  | "credential"
  | "policy_revocation"
  | "child_session"
  | "unknown_outcome"
  | "stop_in_flight"
  | "handoff";

export interface WorkSessionReplayFixture {
  id: string;
  kind: WorkSessionReplayFixtureKind;
  items: WorkSessionItem[];
  expected: {
    status: WorkSessionStatus;
    pendingWaits: number;
    findings: 0;
  };
}

export interface WorkSessionReplayEvaluationResult {
  fixtureId?: string;
  isolated: true;
  incrementalChecksum: string;
  fullRebuildChecksum: string;
  projectionsMatch: boolean;
  itemCount: number;
  replayStatus?: WorkSessionStatus;
  pendingWaitCount?: number;
  findings: string[];
  passed: boolean;
}

export type WorkSessionReadMode = "legacy" | "vnext";

export interface WorkSessionRolloutConfig {
  enabled: boolean;
  cohortPercent: number;
  salt: string;
  legacyReadRollback: boolean;
  operatorConfigured?: boolean;
  updatedAt: number;
}

/**
 * Durable contracts and evidence records layered on top of the canonical
 * WorkSession stream.  These records are deliberately provider-neutral so a
 * task can be resumed or reviewed without replaying an in-memory executor.
 */
export type OutcomeContractStatus = "pending" | "satisfied" | "partial" | "unmet" | "waived";

export type OutcomeContractRequirementKind = "objective" | "output" | "verification" | "criterion";
export type OutcomeContractRequirementStatus = "pending" | "satisfied" | "failed" | "waived";

export interface OutcomeContractRequirement {
  id: string;
  kind: OutcomeContractRequirementKind;
  description: string;
  required: boolean;
  status: OutcomeContractRequirementStatus;
  verifier?: string;
  /** Exact target for the server-supported file_exists verifier. */
  targetPath?: string;
  evidenceIds?: string[];
}

/** Requirement-selected evidence sent to the independent post-completion verifier. */
export interface RequirementEvidenceManifest {
  contractId: string;
  contractVersion: number;
  /** When the service refreshed physical proof and assembled this selected manifest. */
  capturedAt: number;
  requirements: Array<{
    requirementId: string;
    description: string;
    required: boolean;
    status: OutcomeContractRequirementStatus;
    verifier?: string;
    targetPath?: string;
    evidence: Array<{
      id: string;
      claim: string;
      status: EvidenceManifestEntryStatus;
      sourceType: EvidenceManifestSourceType;
      sourceRef: string;
      capturedAt: number;
      /** Time this evidence was revalidated for the current manifest. */
      validatedAt: number;
      freshnessExpiresAt?: number;
      artifactRevisionId?: string;
      sha256?: string;
      artifactStatus?: ArtifactRevisionStatus;
    }>;
  }>;
}

export interface OutcomeContract {
  id: string;
  sessionId: string;
  taskId?: string;
  version: number;
  objective: string;
  requirements: OutcomeContractRequirement[];
  status: OutcomeContractStatus;
  source?: string;
  summary?: string;
  createdAt: number;
  updatedAt: number;
  satisfiedAt?: number;
}

export type ConstraintLedgerEntryKind =
  | "constraint"
  | "decision"
  | "assumption"
  | "requirement"
  | "waiver";
export type ConstraintLedgerEntryStatus = "active" | "satisfied" | "violated" | "superseded";

export interface ConstraintLedgerEntry {
  id: string;
  sessionId: string;
  turnId?: string;
  kind: ConstraintLedgerEntryKind;
  key: string;
  statement: string;
  status: ConstraintLedgerEntryStatus;
  sourceItemId?: string;
  owner?: string;
  metadata?: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

/** A read-friendly wrapper for the append-only constraint records. */
export interface ConstraintLedger {
  sessionId: string;
  entries: ConstraintLedgerEntry[];
  checksum: string;
}

export type EvidenceManifestSourceType =
  | EvidenceRef["sourceType"]
  | "artifact_revision"
  | "task_event"
  | "child_session";
export type EvidenceManifestEntryStatus = "supporting" | "contradicting" | "neutral" | "stale";
/**
 * How the claim was established: `observed` (read or measured directly from the source),
 * `inferred` (concluded by a model from other material), `unknown` (not recorded).
 */
export type EvidenceBasis = "observed" | "inferred" | "unknown";

export interface EvidenceManifestEntry {
  id: string;
  sessionId: string;
  contractId?: string;
  claim: string;
  sourceType: EvidenceManifestSourceType;
  sourceRef: string;
  snippet?: string;
  capturedAt: number;
  freshnessExpiresAt?: number;
  confidence: number;
  status: EvidenceManifestEntryStatus;
  contradictionGroup?: string;
  itemId?: string;
  artifactRevisionId?: string;
  basis?: EvidenceBasis;
  /** When the source data was last updated, separate from `capturedAt` (when it was read). */
  dataAsOf?: number;
  createdAt: number;
}

export interface EvidenceManifest {
  sessionId: string;
  entries: EvidenceManifestEntry[];
  checksum: string;
}

export type ArtifactRevisionStatus = "draft" | "committed" | "superseded" | "retracted";

export interface ArtifactRevision {
  id: string;
  sessionId: string;
  taskId: string;
  artifactId?: string;
  revision: number;
  path: string;
  mimeType: string;
  sha256: string;
  size: number;
  parentRevisionId?: string;
  status: ArtifactRevisionStatus;
  createdBy: WorkSessionActor | string;
  metadata?: Record<string, unknown>;
  createdAt: number;
}

export type WaitStateKind = "approval" | "input" | "reconnect" | "paused" | "child" | "external";
export type WaitStateStatus = "pending" | "resolved" | "expired" | "cancelled";

export interface WaitState {
  id: string;
  sessionId: string;
  taskId: string;
  turnId?: string;
  kind: WaitStateKind;
  requestId?: string;
  reason: string;
  status: WaitStateStatus;
  resumeToken?: string;
  payload?: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
  resolvedAt?: number;
  expiresAt?: number;
}

export type WorkSessionChildStatus =
  | "pending"
  | "running"
  | "completed"
  | "partial"
  | "failed"
  | "cancelled";
export type WorkSessionChildOutcome = "complete" | "partial" | "failed";

export interface WorkSessionChildLink {
  id: string;
  parentSessionId: string;
  childSessionId: string;
  parentTaskId: string;
  childTaskId: string;
  owner?: string;
  isolationKey: string;
  inheritedPolicySnapshot?: Record<string, unknown>;
  status: WorkSessionChildStatus;
  outcome?: WorkSessionChildOutcome;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}

export interface WorkSessionChildAggregate {
  parentSessionId: string;
  childCount: number;
  pendingCount: number;
  runningCount: number;
  completedCount: number;
  partialCount: number;
  failedCount: number;
  outcome?: WorkSessionChildOutcome;
}

export interface WorkSessionContractAggregate {
  contract?: OutcomeContract;
  constraints: ConstraintLedgerEntry[];
  evidence: EvidenceManifestEntry[];
  artifactRevisions: ArtifactRevision[];
  waitStates: WaitState[];
  children: WorkSessionChildLink[];
  checksum: string;
}

export type SessionProgressWaitingKind = "approval" | "input" | "reconnect" | "paused" | "blocked";

export interface SessionProgressWaiting {
  kind: SessionProgressWaitingKind;
  reason: string;
  requestId?: string;
  requestedAt?: number;
}

export interface SessionProgressStep {
  id: string;
  description: string;
  status: PlanStep["status"];
}

export interface SessionProgressArtifact {
  id: string;
  path: string;
  mimeType: string;
  createdAt: number;
}

export interface SessionProgressApproval {
  id: string;
  type: ApprovalType;
  description: string;
  requestedAt: number;
}

export interface SessionProgressInputRequest {
  id: string;
  question: string;
  requestedAt: number;
}

/** Compact durable projection used to restore the selected session after reload/reconnect. */
export interface SessionProgressState {
  schemaVersion: 1;
  taskId: string;
  status: TaskStatus;
  phase:
    | "ready"
    | "queued"
    | "planning"
    | "executing"
    | "waiting"
    | "paused"
    | "blocked"
    | "stale"
    | "completed"
    | "failed"
    | "cancelled";
  headline: string;
  currentStep?: SessionProgressStep;
  completedSteps: number;
  totalSteps: number;
  waiting?: SessionProgressWaiting;
  activeAgentCount: number;
  latestArtifact?: SessionProgressArtifact;
  pendingApprovals: SessionProgressApproval[];
  pendingInputRequests: SessionProgressInputRequest[];
  lastEventId?: string;
  lastEventSeq?: number;
  resumeFromEventId?: string;
  connectionState: "connected" | "stale";
  updatedAt: number;
}

export interface TaskTimelineEventV2 extends TaskEvent {
  schemaVersion: 2;
  type: TimelineEventType;
  eventId: string;
  seq: number;
  ts: number;
  status: TimelineEventStatus;
  stepId: string;
  actor: TimelineEventActor;
}

export interface TaskTimelinePageCursor {
  order: number;
  timestamp: number;
  id?: string;
}

export interface TaskTimelinePageRequest {
  taskId: string;
  /** Seek to a message in this task and return a bounded window around it. */
  aroundEventId?: string;
  cursor?: TaskTimelinePageCursor | null;
  limit?: number;
  byteLimit?: number;
  singleEventByteLimit?: number;
  additionalTaskIds?: string[];
  additionalTaskEventTypes?: string[];
  /** Internal committed snapshot reads may opt out of the host's pending-write overlay. */
  includePending?: boolean;
}

export interface TaskTimelinePageSummary {
  eventCount: number;
  payloadBytes: number;
  truncatedEventCount: number;
  largestEventPayloadBytes: number;
  metadataRowCount?: number;
  hydratedEventCount?: number;
  hydratedPayloadBytes?: number;
  previewPayloadBytes?: number;
  databaseReadBytesEstimate?: number;
  planStepCount?: number;
  hasChecklist?: boolean;
  outputEventCount?: number;
  commandSessionCount?: number;
}

export interface TaskTimelinePageResult {
  taskId: string;
  /** Set for anchored reads. A null value means the anchor no longer exists in this task. */
  resolvedAnchorId?: string | null;
  events: TaskEvent[];
  hasMoreHistory: boolean;
  nextCursor: TaskTimelinePageCursor | null;
  summary: TaskTimelinePageSummary;
  warnings?: string[];
}

export interface TaskEventDetailResult {
  event: TaskEvent | null;
  payloadBytes: number;
}

export interface TaskEventDetailRequest {
  taskId: string;
  eventId: string;
}

export interface TaskTraceRunSibling {
  taskId: string;
  title: string;
  status: TaskStatus;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  continuationWindow?: number;
  branchLabel?: string;
}

export interface TaskTraceRunSummary {
  sessionId: string;
  taskId: string;
  title: string;
  workspaceId: string;
  status: TaskStatus;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  runCount: number;
  continuationWindow?: number;
  branchLabel?: string;
  siblingRuns: TaskTraceRunSibling[];
}

export interface TaskTraceMetrics {
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
  runtimeMs: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  toolCallCount: number;
  eventCount: number;
}

export interface ListTaskTraceRunsRequest {
  workspaceId?: string;
  status?: TaskStatus | "all";
  query?: string;
  limit?: number;
}

export type TaskTraceTab = "transcript" | "debug";
export type TaskTraceRowActor = "user" | "agent" | "tool" | "model" | "result" | "system";
export type TaskTraceBadgeTone = "neutral" | "active" | "success" | "warning" | "error";

export interface TaskTraceBadge {
  label: string;
  tone?: TaskTraceBadgeTone;
}

export interface TaskTraceInspectorField {
  label: string;
  value: string;
  language?: "text" | "json";
}

export interface TaskTraceInspectorPayload {
  title: string;
  subtitle?: string;
  content?: string;
  rawEventIds: string[];
  fields: TaskTraceInspectorField[];
  json?: unknown;
}

export interface TaskTraceRow {
  id: string;
  tab: TaskTraceTab;
  actor: TaskTraceRowActor;
  label: string;
  title: string;
  body?: string;
  timestamp: number;
  durationMs?: number;
  status?: string;
  badges: TaskTraceBadge[];
  rawEventIds: string[];
  inspector: TaskTraceInspectorPayload;
}

export interface TaskTraceRunDetail {
  sessionId: string;
  task: Task;
  siblingRuns: TaskTraceRunSibling[];
  metrics: TaskTraceMetrics;
  rawEvents: TaskEvent[];
  semanticTimeline: UiTimelineEvent[];
}

/**
 * Normalized summary of file outputs produced during a task run.
 * `created` is the primary signal; `modifiedFallback` is used only when no created outputs exist.
 */
export interface TaskOutputSummary {
  created: string[];
  modifiedFallback?: string[];
  primaryOutputPath?: string;
  outputCount: number;
  folders: string[];
}

export type TaskMetricKind =
  | "files_changed"
  | "lines_added"
  | "lines_removed"
  | "sources_collected"
  | "citations_used"
  | "artifacts_created"
  | "slides_created"
  | "rows_processed"
  | "records_updated"
  | "checks_passed"
  | "agents_active";

export type TaskImpactMetricProvenance =
  | "plan_projection"
  | "canonical_tool_outcome"
  | "timeline_evidence"
  | "task_mutation_ledger";

/**
 * Additive, replay-safe task impact. Values are machine-produced counts and
 * must never be populated by parsing assistant prose.
 */
export interface TaskImpactMetric {
  id: string;
  kind: TaskMetricKind;
  value: number;
  status?: "active" | "final";
  provenance: TaskImpactMetricProvenance;
  sourceEventIds: string[];
  revision: number;
  updatedAt: number;
}

export type ActivityItemStatus = "pending" | "running" | "completed" | "failed" | "blocked";

export interface ActivityItemViewModel {
  id: string;
  status: ActivityItemStatus;
  label: string;
  detailAvailable: boolean;
  providerLabel?: string;
  toolLabel?: string;
  startedAt: number;
  finishedAt?: number;
}

export interface ActivityGroupViewModel {
  id: string;
  status: "running" | "completed" | "failed" | "blocked";
  summary: string;
  latestActivityLabel: string;
  activityIds: string[];
  startedAt: number;
  finishedAt?: number;
  planStepId?: string;
}

export interface TaskStatusMetricSlot {
  id: string;
  label: string;
  metricIds: string[];
  responsivePriority: number;
  status: "active" | "final";
}

export type TaskStatusStripState =
  | "working"
  | "completed"
  | "failed"
  | "cancelled"
  | "paused"
  | "blocked"
  | "waiting_for_approval"
  | "waiting_for_input"
  | "idle";

export interface TaskStatusStripViewModel {
  visible: boolean;
  /** The run ended well and the conversation, with its files line, says everything there is. */
  saidByConversation?: boolean;
  state: TaskStatusStripState;
  tone: "neutral" | "active" | "success" | "warning" | "danger";
  primaryLabel: string;
  phaseLabel?: string;
  /**
   * What happens now, while the task works. The conversation's live line shows it as well, so the
   * two always say the same.
   */
  nowLabel?: string;
  failureLabel?: string;
  compactMetricSlots: TaskStatusMetricSlot[];
  planSteps: PlanStep[];
  activeStepId?: string;
  activeStepOrdinal?: number;
  totalPlanSteps: number;
  currentActivityGroupId?: string;
  outputs: TaskOutputSummary | null;
  verificationLabel?: string;
  blockingLabel?: string;
  blockingEventId?: string;
  newActivityCount?: number;
  hasUnreadActivity?: boolean;
  latestActivityId?: string;
  updatedAt: number;
}

export type LearningProgressStage =
  | "screen_context_used"
  | "memory_captured"
  | "playbook_reinforced"
  | "skill_proposed"
  | "skill_reviewed"
  | "skill_approved"
  | "skill_rejected"
  | "no_learning";

export type LearningProgressStatus = "done" | "pending" | "skipped" | "failed";

export interface LearningProgressStep {
  stage: LearningProgressStage;
  status: LearningProgressStatus;
  title: string;
  summary: string;
  evidenceRefs: EvidenceRef[];
  createdAt: number;
  relatedIds?: {
    memoryId?: string;
    proposalId?: string;
    skillId?: string;
  };
  details?: Record<string, unknown>;
}

export interface TaskLearningProgress {
  id: string;
  taskId: string;
  workspaceId: string;
  taskTitle: string;
  taskStatus: TaskStatus;
  outcome: "success" | "failure" | "reinforced" | "pending_review" | "noop";
  completedAt: number;
  summary: string;
  steps: LearningProgressStep[];
  nextAction?: string;
  evidenceRefs: EvidenceRef[];
  sourceEventId?: string;
}

export type UnifiedRecallSourceType =
  | "task"
  | "message"
  | "file"
  | "workspace_note"
  | "memory"
  | "screen_context"
  | "knowledge_graph"
  /** Conversation index hits other than user/assistant messages (tool output, summaries). */
  | "conversation";

export type ChronicleCaptureScope = "frontmost_display" | "all_displays";
export type ChronicleTaskMode = "inherit" | "enabled" | "disabled";

export interface ChronicleSourceReference {
  kind: "url" | "file" | "app";
  value: string;
  label?: string;
}

export interface ChronicleSettings {
  enabled: boolean;
  mode: "hybrid";
  paused: boolean;
  captureIntervalSeconds: number;
  retentionMinutes: number;
  maxFrames: number;
  captureScope: ChronicleCaptureScope;
  backgroundGenerationEnabled: boolean;
  respectWorkspaceMemory: boolean;
  consentAcceptedAt?: number | null;
  /**
   * Apps Chronicle never captures: while one of them is in front, the capture is skipped.
   * Password managers by default.
   */
  excludedApps: ChronicleExcludedApp[];
}

export interface ChronicleExcludedApp {
  /** macOS bundle identifier, such as `com.1password.1password`. */
  bundleId: string;
  name: string;
}

/** One frame of the recent-screen buffer, as the timeline in Settings shows it. */
export interface ChronicleTimelineFrame {
  id: string;
  capturedAt: number;
  appName: string;
  bundleId?: string;
  windowTitle: string;
  /** A small JPEG of the frame, or null when it could not be read. */
  thumbnailDataUrl: string | null;
}

export interface ChronicleCaptureStatus {
  supported: boolean;
  enabled: boolean;
  active: boolean;
  mode: "hybrid";
  paused: boolean;
  captureIntervalSeconds: number;
  retentionMinutes: number;
  maxFrames: number;
  captureScope: ChronicleCaptureScope;
  frameCount: number;
  bufferBytes: number;
  lastCaptureAt: number | null;
  /** The last time a capture was skipped because an excluded app was in front. */
  lastExclusionSkipAt?: number | null;
  lastGeneratedAt: number | null;
  consentRequired: boolean;
  accessibilityTrusted: boolean;
  ocrAvailable: boolean;
  screenCaptureStatus: "granted" | "denied" | "not-determined" | "unknown";
  reason?: string;
}

export interface ChronicleResolvedContext {
  observationId: string;
  capturedAt: number;
  displayId: string;
  appName: string;
  windowTitle: string;
  imagePath: string;
  localTextSnippet: string;
  confidence: number;
  usedFallback: boolean;
  provenance: "untrusted_screen_text";
  sourceRef?: ChronicleSourceReference | null;
  width: number;
  height: number;
}

export interface UnifiedRecallResult {
  sourceType: UnifiedRecallSourceType;
  objectId: string;
  timestamp: number;
  rank: number;
  snippet: string;
  title?: string;
  workspaceId?: string;
  taskId?: string;
  sourceLabel?: string;
  metadata?: Record<string, unknown>;
}

export interface UnifiedRecallQuery {
  workspaceId?: string;
  query: string;
  limit?: number;
  sourceTypes?: UnifiedRecallSourceType[];
  /** Search just indexed conversation entries, without activity feed matches. */
  conversationOnly?: boolean;
}

export interface UnifiedRecallResponse {
  query: string;
  workspaceId?: string;
  generatedAt: number;
  results: UnifiedRecallResult[];
}

export type ShellSessionScope = "task" | "workspace" | "tab";
export type ShellSessionStatus =
  | "inactive"
  | "active"
  | "running"
  | "resetting"
  | "ended"
  | "fallback";

/** A shell keeps its original checkout even when the user changes directory. */
export interface TerminalCheckout {
  kind: "workspace" | "worktree";
  root: string;
  /** Only isolated tabs belong to an individual task. */
  taskId?: string;
  startingBranch?: string;
  branch?: string;
  changedFiles?: number;
}

export interface ShellSessionInfo {
  id: string;
  taskId: string;
  workspaceId: string;
  scope: ShellSessionScope;
  /** Older tabs without an origin remain workspace tabs. */
  checkout?: TerminalCheckout;
  cwd: string;
  status: ShellSessionStatus;
  retained: boolean;
  commandCount: number;
  aliases: string[];
  envKeys: string[];
  createdAt: number;
  updatedAt: number;
  lastCommandAt?: number;
  lastCommand?: string;
  lastExitCode?: number | null;
  lastTerminationReason?: CommandTerminationReason;
  lastError?: string;
}

export interface ShellSessionLifecycleEvent {
  action: "created" | "reused" | "reset" | "closed" | "fallback" | "updated";
  taskId: string;
  workspaceId: string;
  session: ShellSessionInfo;
  commandId?: string;
  reason?: string;
  timestamp: number;
}

export interface TerminalTabRunResult {
  tab: ShellSessionInfo;
  success: boolean;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  terminationReason?: CommandTerminationReason;
}

export interface TerminalTabOutputEvent {
  tabId: string;
  workspaceId: string;
  stream: "stdout" | "stderr";
  output: string;
  cwd?: string;
  status?: ShellSessionStatus;
  timestamp: number;
}

/** Run a shell code block from an assistant answer in the task's terminal tab. */
export interface TerminalBlockRunRequest {
  /** Renderer-chosen id that tags the streamed output events for this run. */
  runId: string;
  workspaceId: string;
  taskId: string;
  command: string;
}

export interface TerminalBlockRunResult {
  runId: string;
  tabId: string;
  /** The tab's working directory when the run finished; the tab is named after its last part. */
  cwd: string;
  /** Output between the command start and its finish, with terminal escapes kept. */
  output: string;
  /** The output was longer than the capture limit; only its tail is kept. */
  truncated: boolean;
  exitCode: number | null;
  terminationReason: CommandTerminationReason;
}

export interface TerminalBlockOutputEvent {
  runId: string;
  tabId: string;
  output: string;
}

/**
 * A background process the agent started (run_command background: true), shown as a
 * read-only tab in the task's terminal panel. Its id is the process id, which answers
 * link to as `[title](#terminal/<id>)`.
 */
export interface AgentTerminalTab {
  id: string;
  taskId: string;
  title: string;
  command: string;
  cwd: string;
  status: "running" | "exited" | "stopped";
  exitCode: number | null;
  startedAt: number;
}

export interface AgentTerminalTabRequest {
  taskId: string;
  tabId: string;
}

/** Output, status changes and removals of a task's agent terminal tabs. */
export type AgentTerminalEvent =
  | { kind: "output"; taskId: string; tabId: string; output: string }
  | { kind: "status"; taskId: string; tab: AgentTerminalTab }
  | { kind: "removed"; taskId: string; tabId: string };

export type LLMRoutingReason =
  | "manual_override"
  | "profile_routing"
  | "automatic_execution"
  | "verification"
  | "fallback"
  | "provider_outage"
  | "quota"
  | "model_capability"
  | "unknown";

export interface LLMRoutingFallbackStep {
  providerType: LLMProviderType;
  modelKey: string;
  reason: string;
  attemptedAt: number;
  success: boolean;
  error?: string;
}

export interface LLMRoutingRuntimeState {
  currentProvider: LLMProviderType;
  currentModel: string;
  activeProvider: LLMProviderType;
  activeModel: string;
  routeReason: LLMRoutingReason;
  fallbackChain: LLMRoutingFallbackStep[];
  fallbackOccurred: boolean;
  manualOverride: boolean;
  profileHint?: LlmProfile;
  updatedAt: number;
}

export interface TaskBestKnownOutcome {
  capturedAt: number;
  resultSummary?: string;
  outputSummary?: TaskOutputSummary;
  completedStepIds?: string[];
  blockingIssues?: string[];
  terminalStatus?: TaskTerminalStatus;
  failureClass?: StepFailureClass;
  confidence?: "low" | "medium" | "high";
}

export interface TaskUsageTotals {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cost: number;
  modelId?: string;
  modelKey?: string;
  updatedAt?: number;
}

export interface EvalBaselineMetrics {
  generatedAt: number;
  windowDays: number;
  taskSuccessRate: number;
  approvalDeadEndRate: number;
  verificationPassRate: number;
  agentCoreSuccessRate?: number;
  dependencyAvailabilityRate?: number;
  verificationBlockRate?: number;
  artifactContractFailureRate?: number;
  retriesPerTask: number;
  toolFailureRateByTool: Array<{
    tool: string;
    calls: number;
    failures: number;
    failureRate: number;
  }>;
}

export type BotWorkView = "needs_you" | "working" | "scheduled" | "results";

/** Summary-only, workspace-scoped read model; opening it never starts work. */
export interface BotWorkQuery {
  workspaceId: string;
  agentRoleId: string;
  view: BotWorkView;
  limit?: number;
  cursor?: string;
}

export interface BotWorkItem {
  id: string;
  taskId?: string;
  scheduleId?: string;
  title: string;
  view: BotWorkView;
  status: TaskStatus | "scheduled";
  terminalStatus?: TaskTerminalStatus;
  failureClass?: StepFailureClass;
  verificationVerdict?: VerificationVerdict;
  providerStop?: TaskProviderStop;
  outcomeReason?: string;
  ownership: "assigned" | "delegated";
  assignedAgentRoleId?: string;
  parentTaskId?: string;
  conversation: boolean;
  updatedAt: number;
  waitingKind?: WaitStateKind;
  waitingReason?: string;
  resultSummary?: string;
  verification: "passed" | "failed" | "partial" | "unverified";
  /** Task completion and verification do not establish external delivery. */
  delivery: "unknown";
  nextWakeAt?: number;
  /** Set on a schedule whose run would be skipped: the bot or the responsibility is paused. */
  schedulePaused?: "bot" | "responsibility";
}

export interface BotWorkPage {
  workspaceId: string;
  agentRoleId: string;
  view: BotWorkView;
  items: BotWorkItem[];
  counts: Record<BotWorkView, number>;
  nextCursor?: string;
  scheduleAvailability: "available" | "unavailable";
  scheduleRuntime: "running" | "disabled" | "not_started" | "unavailable";
}

/** Query used by the bot workspace/history surface. */
export interface BotConversationListQuery {
  workspaceId: string;
  /** Include bot transcripts from prior temporary UI workspaces. */
  includeAllWorkspaces?: boolean;
  agentRoleId?: string;
  includeArchivedSessions?: boolean;
  limit?: number;
  offset?: number;
}

export interface BotConversationReopenRequest {
  workspaceId: string;
  taskId?: string;
  agentRoleId?: string;
  repairMembership?: boolean;
  /** Explicitly select an existing team; omitted for standalone conversations. */
  botTeamId?: string;
  /** Create a fresh conversation in another workspace without copying its context. */
  branchToWorkspace?: boolean;
}

export interface BotNotificationPolicy {
  agentRoleId: string;
  onFinish: boolean;
  onInputRequired: boolean;
  updatedAt: number;
}

export interface UpdateBotNotificationPolicyRequest {
  agentRoleId: string;
  onFinish?: boolean;
  onInputRequired?: boolean;
}

export interface Artifact {
  id: string;
  taskId: string;
  path: string;
  mimeType: string;
  sha256: string;
  size: number;
  createdAt: number;
}

export type AnnotationSurfaceType = "browser" | "diff" | "file" | "artifact" | "message";

export type AnnotationStatus = "open" | "addressing" | "addressed" | "resolved" | "dismissed";

export interface AnnotationViewportRef {
  width: number;
  height: number;
  deviceScaleFactor?: number;
  mobile?: boolean;
  label?: string;
}

export interface AnnotationRectRef {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BrowserAnnotationTargetRef {
  surfaceType: "browser";
  url: string;
  title?: string;
  viewport?: AnnotationViewportRef;
  rect?: AnnotationRectRef;
  scroll?: { x: number; y: number };
  selector?: string;
  xpath?: string;
  tagName?: string;
  role?: string;
  accessibleName?: string;
  textQuote?: string;
  computedStyle?: Record<string, string>;
  /** An annotated area: the outermost elements inside the dragged rectangle. */
  elements?: Array<{
    selector?: string;
    tagName?: string;
    role?: string;
    accessibleName?: string;
    textQuote?: string;
  }>;
}

export interface BrowserAnnotationTargetResolveResult {
  index: number;
  resolved: boolean;
  target?: Partial<BrowserAnnotationTargetRef>;
  error?: string;
}

export interface DiffAnnotationTargetRef {
  surfaceType: "diff";
  filePath: string;
  side?: "old" | "new" | "context";
  oldLine?: number;
  newLine?: number;
  hunkHeader?: string;
  hunkHash?: string;
  baseRef?: string;
  headRef?: string;
}

export interface FileAnnotationTargetRef {
  surfaceType: "file" | "artifact";
  filePath: string;
  fileType?: string;
  page?: number;
  slideIndex?: number;
  /** The shape a slide annotation points at, by its name in the file ("Title 1"). */
  elementName?: string;
  /** What kind of slide shape it is (title, text, picture, table, chart...). */
  elementKind?: string;
  sheetName?: string;
  cellRange?: string;
  rect?: AnnotationRectRef;
  textQuote?: string;
  blockId?: string;
}

export interface MessageAnnotationTargetRef {
  surfaceType: "message";
  taskEventId: string;
  textQuote?: string;
  startOffset?: number;
  endOffset?: number;
}

export type AnnotationTargetRef =
  | BrowserAnnotationTargetRef
  | DiffAnnotationTargetRef
  | FileAnnotationTargetRef
  | MessageAnnotationTargetRef;

export interface AnnotationStylePatch {
  text?: string;
  color?: string;
  backgroundColor?: string;
  fontFamily?: string;
  fontSize?: string;
  fontWeight?: string;
  lineHeight?: string;
  spacing?: string;
  margin?: string;
  padding?: string;
  alignment?: string;
  borderRadius?: string;
  notes?: string;
}

/** What the user wants at the place they pointed to. */
export type AnnotationIntent = "change" | "comment" | "question";

/**
 * Values at an annotation's anchor, by key: a style property, `text`, or a cell's A1 address.
 * Bounded when stored (50 keys, 2,000 characters a value).
 */
export type AnnotationValues = Record<string, string>;

/**
 * A user pointing at a result: where (`targetRef`, the anchor), what they want (`intent`,
 * `body`), the values there and the ones asked for (`before`, `after`), and, for a file, the
 * revision they pointed at and the revision that addressed it. While `undoToken` is present the
 * change can be undone by restoring `artifactRevisionId`.
 */
export interface Annotation {
  id: string;
  taskId: string;
  workspaceId?: string;
  surfaceType: AnnotationSurfaceType;
  surfaceId?: string;
  body: string;
  status: AnnotationStatus;
  targetRef: AnnotationTargetRef;
  stylePatch?: AnnotationStylePatch;
  artifactId?: string;
  screenshotPath?: string;
  createdBy: "user" | "agent" | "review";
  createdAt: number;
  updatedAt: number;
  resolvedAt?: number;
  resolvedByEventId?: string;
  intent?: AnnotationIntent;
  before?: AnnotationValues;
  after?: AnnotationValues;
  /** The file the change is expected in, when it is not the target file (a new version). */
  outputPath?: string;
  /** The revision of the target file the user pointed at. */
  artifactRevisionId?: string;
  /** The revision that addressed this annotation. */
  resultRevisionId?: string;
  /** Present while the change can be undone; required to undo it. */
  undoToken?: string;
}

export interface AnnotationCreateInput {
  taskId: string;
  workspaceId?: string;
  surfaceType: AnnotationSurfaceType;
  surfaceId?: string;
  body: string;
  targetRef: AnnotationTargetRef;
  stylePatch?: AnnotationStylePatch;
  artifactId?: string;
  screenshotPath?: string;
  createdBy?: Annotation["createdBy"];
  intent?: AnnotationIntent;
  before?: AnnotationValues;
  after?: AnnotationValues;
  outputPath?: string;
}

/** The result of undoing the change that addressed an annotation. */
export interface AnnotationUndoResult {
  ok: boolean;
  annotation?: Annotation;
  /** Why the change could not be undone. */
  error?: string;
}

export interface AnnotationListQuery {
  taskId?: string;
  workspaceId?: string;
  surfaceType?: AnnotationSurfaceType;
  surfaceId?: string;
  statuses?: AnnotationStatus[];
  limit?: number;
}

export interface AnnotationUpdateInput {
  body?: string;
  status?: AnnotationStatus;
  targetRef?: AnnotationTargetRef;
  stylePatch?: AnnotationStylePatch | null;
  artifactId?: string | null;
  screenshotPath?: string | null;
  resolvedByEventId?: string | null;
}

export interface DocumentVersionEntry {
  path: string;
  fileName: string;
  createdAt: number;
  taskId?: string;
  artifactId?: string;
  isCurrent?: boolean;
}

export interface PdfReviewPageSummary {
  pageIndex: number;
  text: string;
  usedOcr: boolean;
  truncated: boolean;
}

export type PdfReviewExtractionMode = "native" | "ocrmypdf" | "page-ocr" | "fallback";

export interface PdfReviewSummary {
  pageCount: number;
  nativeTextPages: number;
  ocrPages: number;
  scannedPages: number;
  truncatedPages: boolean;
  extractionMode?: PdfReviewExtractionMode;
  imageHeavy?: boolean;
  pages: PdfReviewPageSummary[];
}

export interface DocumentEditorDocxBlock {
  id: string;
  type: "heading" | "paragraph" | "table";
  text: string;
  level?: number;
  rows?: string[][];
  order: number;
}

export interface PdfRegionSelection {
  kind: "pdf";
  pageIndex: number;
  x: number;
  y: number;
  w: number;
  h: number;
  excerpt?: string;
}

export interface DocxBlockSelection {
  kind: "docx";
  startBlockId?: string;
  endBlockId?: string;
  blockIds: string[];
  excerpt?: string;
}

export type DocumentEditSelection = PdfRegionSelection | DocxBlockSelection;

export interface DocumentEditorSession {
  sessionId: string;
  filePath: string;
  workspacePath?: string;
  currentPath: string;
  currentFileName: string;
  fileType: "pdf" | "docx";
  sourceTaskId?: string;
  versions: DocumentVersionEntry[];
  pdfDataBase64?: string;
  pdfReviewSummary?: PdfReviewSummary;
  docxBlocks?: DocumentEditorDocxBlock[];
}

export interface DocumentEditRequest {
  sessionId: string;
  selection: DocumentEditSelection;
  instruction: string;
}

export interface Workspace {
  id: string;
  name: string;
  path: string;
  createdAt: number;
  lastUsedAt?: number;
  permissions: WorkspacePermissions;
  isTemp?: boolean; // True for the auto-created temp workspace
}

// Temp workspace constants
export const TEMP_WORKSPACE_ID = "__temp_workspace__";
export const TEMP_WORKSPACE_ID_PREFIX = "__temp_workspace__:";
export const TEMP_WORKSPACE_NAME = "Temporary Workspace";
export const TEMP_WORKSPACE_ROOT_DIR_NAME = "cowork-os-temp";

export function isTempWorkspaceId(id: string | null | undefined): boolean {
  if (typeof id !== "string") return false;
  return id === TEMP_WORKSPACE_ID || id.startsWith(TEMP_WORKSPACE_ID_PREFIX);
}

/**
 * Sandbox type for command execution isolation
 */
export type SandboxType = "auto" | "macos" | "docker" | "space" | "none";

/** The sandbox shell commands get on this computer, for Settings. */
export interface CommandSandboxStatus {
  type: "macos" | "docker" | "none";
  /** Administrator policy lets a command run without a sandbox once the user approves it. */
  unsandboxedAllowed: boolean;
}

/** Explicit workspace file selection for the opt-in remote SPACE backend.
 * Connection credentials live in the host environment, never in workspace JSON. */
export interface SpaceSandboxConfig {
  /** Published Linux template with python3, /bin/sh, and (for JavaScript) node. */
  template: string;
  /** Regular files relative to the workspace. No directories, links, or implicit sync. */
  inputPaths?: string[];
  /** Remote workspace-relative files to publish locally. Destinations must be new files. */
  outputPaths?: string[];
}

/**
 * Docker sandbox configuration
 */
export interface DockerSandboxConfig {
  /** Docker image to use (default: node:24-bookworm) */
  image?: string;
  /** CPU limit in cores (e.g., 0.5 = half a core) */
  cpuLimit?: number;
  /** Memory limit (e.g., "512m", "1g") */
  memoryLimit?: string;
  /** Network mode: 'none' for isolation, 'bridge' for network access */
  networkMode?: "none" | "bridge";
}

export interface WorkspacePermissions {
  read: boolean;
  write: boolean;
  delete: boolean;
  network: boolean;
  shell: boolean;
  allowedDomains?: string[];
  // Broader filesystem access (like Claude Code)
  unrestrictedFileAccess?: boolean; // Allow reading/writing files outside workspace
  allowedPaths?: string[]; // Specific paths outside workspace to allow (if not fully unrestricted)
  // Sandbox configuration
  sandboxType?: SandboxType; // Which sandbox to use (auto-detect if not specified)
  dockerConfig?: DockerSandboxConfig; // Docker-specific configuration
  spaceConfig?: SpaceSandboxConfig;
  /** Effective access-profile metadata applied to an agent workspace view. */
  accessProfileId?: AccessProfileId;
  accessSandboxMode?: import("./access-profiles").AccessSandboxMode;
  accessApprovalPolicy?: import("./access-profiles").AccessApprovalPolicy;
  accessReviewer?: import("./access-profiles").AccessReviewer;
  accessNetworkMode?: import("./access-profiles").AccessNetworkMode;
  accessWorkspaceRoots?: string[];
  accessFilesystemRules?: import("./access-profiles").AccessFilesystemRule[];
  accessDomainRules?: import("./access-profiles").AccessDomainRule[];
  /** The selected profile has a finite filesystem/domain boundary. */
  accessProfileScoped?: boolean;
  /** The selected profile has a finite filesystem boundary. */
  accessFilesystemScoped?: boolean;
  /** The selected named profile could not be resolved; fail closed. */
  accessProfileUnavailable?: boolean;
  /**
   * A verifier's view, whose network is off: `analyze_image` and `read_pdf_visual` may still
   * reach the model provider. Set by the access-profile resolver on every view, never stored.
   */
  accessVisualAnalysis?: boolean;
}

/**
 * Baseline permissions for a newly created workspace record.
 *
 * `delete` is on: inside the workspace, removing, moving and replacing files
 * and directories is ordinary project work (rm -r, mv, build tools cleaning
 * their output, atomic write-then-rename), and the sandbox cannot tell a
 * rename from a delete. The protected .git and .cowork/policy paths stay
 * immutable regardless, delete-like commands and delete_file still go
 * through the active access profile's approval policy, and a read-only
 * profile still turns delete off.
 *
 * `shell` stays off: named access profiles decide command-tool availability
 * per task, so the persisted record is fail-closed for legacy callers.
 * Existing records keep their stored value; only a record that never stored
 * `delete` picks up this default.
 */
export const DEFAULT_WORKSPACE_PERMISSIONS: Readonly<WorkspacePermissions> = Object.freeze({
  read: true,
  write: true,
  delete: true,
  network: true,
  shell: false,
});

/**
 * External verification configuration for a plan step (used in "verified" execution mode).
 * When present, the step must pass external verification before being marked complete.
 */
export interface ExternalStepVerification {
  /** Type of external verification to run */
  type: "shell_command" | "file_exists" | "grep_absent" | "http_head";
  /** Shell command whose exit code determines pass/fail (for shell_command type) */
  command?: string;
  /** Files that must exist after step completion (for file_exists type) */
  filePaths?: string[];
  /** Pattern that must NOT appear in grepTarget (for grep_absent type) */
  grepPattern?: string;
  /** File or directory to search for grepPattern */
  grepTarget?: string;
  /**
   * For http_head: URL to check (http/https). Uses curl for a lightweight status check.
   */
  httpUrl?: string;
  /** Expected HTTP status code for http_head (default 200) */
  expectedHttpStatus?: number;
  /** Max retries before the step is considered permanently failed (default: 2) */
  maxRetries?: number;
}

/** One deterministic verification outcome captured during verified-mode execution. */
export interface VerificationEvidenceEntry {
  kind: ExternalStepVerification["type"] | "none";
  ok: boolean;
  detail: string;
  capturedAt: number;
}

/** Machine-readable bundle passed to completion review and post-completion verifier. */
export interface TaskVerificationEvidenceBundle {
  entries: VerificationEvidenceEntry[];
}

export interface PlanStep {
  id: string;
  description: string;
  /**
   * Optional orchestration classification used for deterministic recovery accounting.
   */
  kind?: "primary" | "verification" | "recovery";
  /** Files the step creates or changes; [] means none. Absent when the plan did not say. */
  outputs?: string[];
  /** Tools the step cannot succeed without. */
  requiredTools?: string[];
  status: "pending" | "in_progress" | "completed" | "failed" | "skipped";
  startedAt?: number;
  completedAt?: number;
  error?: string;
  /** External verification for "verified" execution mode */
  externalVerification?: ExternalStepVerification;
  /** Number of external verification attempts (tracked during execution) */
  verificationAttempts?: number;
  /** What a verification step found, for the step that writes the final message. */
  checkFindings?: string;
  /** The session this step started (start_session), which now does the work. */
  startedSessionId?: string;
  /** File names and formats that session was told about, so this task no longer owes them. */
  handedOverOutputs?: string[];
}

export interface Plan {
  steps: PlanStep[];
  description: string;
}

export interface SessionChecklistToolItemInput {
  id?: string;
  title: string;
  kind?: SessionChecklistItemKind;
  status: SessionChecklistItemStatus;
}

export type StepFeedbackAction = "retry" | "skip" | "stop" | "drift";

export interface ToolResult {
  callId: string;
  success: boolean;
  result?: Any;
  error?: string;
  timestamp: number;
}

export interface ApprovalRequest {
  id: string;
  taskId: string;
  type: ApprovalType;
  description: string;
  details: Any;
  status: "pending" | "approved" | "denied";
  requestedAt: number;
  resolvedAt?: number;
  resolvedByPrincipalId?: string;
  resolvedByRole?: string;
  /** Main-process-computed revision bound to the approval presentation. */
  revisionHash?: string;
}

export type ApprovalResponseStatus = "handled" | "duplicate" | "not_found" | "in_progress";

export type ApprovalResponseAction =
  | "allow_once"
  | "deny_once"
  | "allow_session"
  | "deny_session"
  | "allow_workspace"
  | "deny_workspace"
  | "allow_profile"
  | "deny_profile"
  | "allow_recurring"
  | "deny_recurring";

export interface ApprovalResponse {
  approvalId: string;
  approved?: boolean;
  action?: ApprovalResponseAction;
  /** Revision shown to the operator. Omission is supported only for legacy non-review approvals. */
  expectedRevisionHash?: string;
}

export interface RequestUserInputOption {
  label: string;
  description: string;
}

export interface RequestUserInputQuestion {
  header: string; // <= 12 chars
  id: string; // snake_case
  question: string;
  options: RequestUserInputOption[]; // 2..3 options
  /**
   * Exact content an approval covers (for example the AppleScript to run), shown verbatim
   * in a scrollable block. Set only by the main process for approvals; agent questions
   * never carry one.
   */
  preview?: RequestUserInputPreview;
  /**
   * The change an approval covers, drawn as the thing itself (a calendar event) with buttons
   * named for the effect. Set only by the main process from the reviewed request; presentation
   * only, and the answer is still one of `options`.
   */
  actionCard?: ApprovalActionCard;
  /**
   * The app an approval would let CoWork open or control, drawn with its icon and what the
   * access covers. Set only by the main process for approvals; presentation only, and the answer
   * is still one of `options`.
   */
  appCard?: import("./approval-app-card").ApprovalAppCard;
  /**
   * The GPU machine an approval would rent, or give more money to: price, estimate and budget.
   * Set only by the main process for approvals; presentation only, and the answer is still one
   * of `options`.
   */
  rentalCard?: import("./approval-rental-card").ApprovalRentalCard;
  /**
   * An approval that counts as a no when nobody answers for this long after it was asked. Set only
   * by the main process, which does the counting; here it is for the person to see.
   */
  lapsesAfterMs?: number;
  /**
   * The integration a "connect" card asks the person to sign in to. Set only by the main
   * process (src/shared/connector-connect.ts); the server connecting answers the card.
   */
  connector?: import("./connector-connect").ConnectorConnectTarget;
}

export interface RequestUserInputPreview {
  label: string;
  text: string;
  /** Characters left out when the content was longer than the card shows. */
  omittedChars?: number;
  /** The same change file by file, when all of it fits. `text` is for places that can't draw it. */
  changes?: RequestUserInputFileChange[];
  /** For a command: what in it needs the person's yes. */
  risks?: CommandRisk[];
  /** Places beyond the listed ones. Each reason is listed at least once. */
  moreRisks?: number;
  /** For a command without such a risk: why the person is asked anyway. */
  why?: string;
  /** What the command is for, in the words of the agent that asks. Not checked by CoWork. */
  purpose?: string;
  /** What happens when nobody answers, where that is not simply waiting. */
  unanswered?: string;
}

/** One file an approval would change. */
export interface RequestUserInputFileChange {
  /** As the person reads it, inside the workspace where that is possible. */
  path: string;
  /** The file as the request names it. The copy captured for this request has the same name. */
  target: string;
  /** The text that is replaced. Absent when the whole file is written. */
  before?: string;
  after: string;
  /** Every match of `before` is replaced, not one. */
  everyMatch?: boolean;
}

/** One reason a command needs consent, and the part of the command it is about. */
export interface CommandRisk {
  reason: string;
  text: string;
}

export interface RequestUserInputArgs {
  questions: RequestUserInputQuestion[]; // 1..3 questions
}

export interface InputRequestAnswer {
  optionLabel?: string;
  otherText?: string;
}

export interface InputRequestResponse {
  requestId: string;
  status: "submitted" | "dismissed";
  answers?: Record<string, InputRequestAnswer>;
  /**
   * Set by the main process for answers given in the desktop app's own window, never taken
   * from the answer payload (the IPC schema drops it). Standing grants such as always allowing
   * an app need it.
   */
  origin?: "desktop";
}

export interface InputRequest {
  id: string;
  taskId: string;
  questions: RequestUserInputQuestion[];
  status: "pending" | "submitted" | "dismissed";
  requestedAt: number;
  resolvedAt?: number;
  answers?: Record<string, InputRequestAnswer>;
}

export interface Skill {
  id: string;
  name: string;
  description: string;
  category: "document" | "spreadsheet" | "presentation" | "organizer" | "custom";
  prompt: string;
  scriptPath?: string;
  parameters?: Record<string, Any>;
}

// ============ Agent Squad / Role Types ============

/**
 * Capability types that define what an agent role can do
 */
export type AgentCapability =
  // Technical
  | "code" // Writing and editing code
  | "review" // Reviewing code or content
  | "test" // Writing and running tests
  | "design" // UI/UX and visual design
  | "ops" // DevOps, CI/CD, infrastructure
  | "security" // Security analysis and auditing
  // Analysis & Research
  | "research" // Investigating and gathering information
  | "analyze" // Data analysis and insights
  | "plan" // Planning and architecture
  // Communication & Content
  | "document" // Writing documentation
  | "write" // General content writing
  | "communicate" // Customer support, outreach
  | "market" // Marketing and growth
  // Management
  | "manage" // Project management, coordination
  | "product"; // Product management, feature planning

/**
 * Agent autonomy level determines how independently an agent can act
 * - intern: Needs approval for most actions, learning the system
 * - specialist: Works independently in their domain
 * - lead: Full autonomy, can delegate tasks to other agents
 */
export type AgentAutonomyLevel = "intern" | "specialist" | "lead";

/**
 * Heartbeat status for tracking agent wake cycles
 */
export type HeartbeatStatus = "idle" | "running" | "sleeping" | "error";
export type HeartbeatProfile = "observer" | "operator" | "dispatcher";
export type HeartbeatRunType = "pulse" | "dispatch";
export type HeartbeatDispatchKind = "silent" | "suggestion" | "task" | "runbook" | "cron_handoff";
export type HeartbeatPulseResultKind =
  | "idle"
  | "deferred"
  | "suggestion"
  | "dispatch_task"
  | "dispatch_runbook"
  | "handoff_to_cron";
export type HeartbeatSignalUrgency = "low" | "medium" | "high" | "critical";
export type HeartbeatSignalSource =
  | "hook"
  | "cron"
  | "api"
  | "manual"
  | "awareness"
  | "git"
  | "files"
  | "tasks"
  | "system";
export interface HeartbeatActiveHours {
  timezone?: string;
  startHour: number;
  endHour: number;
  weekdays?: number[];
}

/**
 * Tool restriction configuration for an agent role
 */
export interface AgentToolRestrictions {
  allowedTools?: string[];
  deniedTools?: string[];
}

export type CompanyLoopType = "monitor" | "work_generation" | "execution" | "review";

export type CompanyOutputType =
  | "status_digest"
  | "decision_brief"
  | "issue_batch"
  | "exception_alert"
  | "work_order"
  | "review_request"
  | "metric_report";

export type CompanyPriority = "critical" | "high" | "normal" | "low";

export type CompanyReviewReason =
  | "strategy"
  | "irreversible_action"
  | "policy_exception"
  | "budget_risk"
  | "customer_risk"
  | "operator_attention";

export interface CompanyEvidenceRef {
  type: string;
  id: string;
  label?: string;
}

export interface CompanyOutputContract {
  companyId: string;
  operatorRoleId?: string;
  loopType: CompanyLoopType;
  outputType: CompanyOutputType;
  sourceIssueId?: string;
  sourceGoalId?: string;
  valueReason: string;
  reviewRequired: boolean;
  reviewReason?: CompanyReviewReason;
  evidenceRefs: CompanyEvidenceRef[];
  companyPriority?: CompanyPriority;
  triggerReason?: string;
  expectedOutputType?: CompanyOutputType;
}

export type AgentRoleKind = "system" | "custom" | "persona_template";

export interface HeartbeatPolicy {
  id: string;
  agentRoleId: string;
  enabled: boolean;
  cadenceMinutes: number;
  staggerOffsetMinutes: number;
  dispatchCooldownMinutes: number;
  maxDispatchesPerDay: number;
  profile: HeartbeatProfile;
  activeHours?: HeartbeatActiveHours | null;
  primaryCategories: CognitiveOffloadCategory[];
  proactiveTasks: ProactiveTaskDefinition[];
  createdAt: number;
  updatedAt: number;
}

export interface HeartbeatPolicyInput {
  enabled?: boolean;
  cadenceMinutes?: number;
  staggerOffsetMinutes?: number;
  dispatchCooldownMinutes?: number;
  maxDispatchesPerDay?: number;
  profile?: HeartbeatProfile;
  activeHours?: HeartbeatActiveHours | null;
  primaryCategories?: CognitiveOffloadCategory[];
  proactiveTasks?: ProactiveTaskDefinition[];
}

export interface AutomationProfile {
  id: string;
  agentRoleId: string;
  enabled: boolean;
  cadenceMinutes: number;
  staggerOffsetMinutes: number;
  dispatchCooldownMinutes: number;
  maxDispatchesPerDay: number;
  profile: HeartbeatProfile;
  activeHours?: HeartbeatActiveHours | null;
  heartbeatStatus: HeartbeatStatus;
  lastHeartbeatAt?: number;
  lastPulseAt?: number;
  lastDispatchAt?: number;
  lastPulseResult?: HeartbeatPulseResultKind;
  lastDispatchKind?: HeartbeatDispatchKind;
  createdAt: number;
  updatedAt: number;
}

export interface CreateAutomationProfileRequest {
  agentRoleId: string;
  enabled?: boolean;
  cadenceMinutes?: number;
  staggerOffsetMinutes?: number;
  dispatchCooldownMinutes?: number;
  maxDispatchesPerDay?: number;
  profile?: HeartbeatProfile;
  activeHours?: HeartbeatActiveHours | null;
}

export interface UpdateAutomationProfileRequest {
  id: string;
  enabled?: boolean;
  cadenceMinutes?: number;
  staggerOffsetMinutes?: number;
  dispatchCooldownMinutes?: number;
  maxDispatchesPerDay?: number;
  profile?: HeartbeatProfile;
  activeHours?: HeartbeatActiveHours | null;
}

export type CoreTraceSourceSurface = "heartbeat" | "subconscious" | "memory" | "trigger" | "device";

export type CoreTraceKind =
  | "pulse_cycle"
  | "subconscious_cycle"
  | "memory_update"
  | "dream_distill"
  | "harness_experiment"
  | "regression_eval";

export type CoreTraceStatus = "running" | "completed" | "failed" | "skipped";

export type CoreTracePhase =
  | "start"
  | "evidence"
  | "failure_mining"
  | "gating"
  | "decision"
  | "dispatch"
  | "memory"
  | "eval"
  | "gate"
  | "promotion"
  | "complete"
  | "error";

export type CoreMemoryScopeKind =
  | "global"
  | "workspace"
  | "automation_profile"
  | "code_workspace"
  | "pull_request";

export type CoreMemoryCandidateType =
  | "preference"
  | "constraint"
  | "pattern"
  | "project_state"
  | "watch_item"
  | "open_loop"
  | "correction"
  | "recurring_task"
  | "ignored_noise"
  | "invalidates_prior";

/**
 * Candidate lifecycle. `applied` means the distiller wrote it to memory (exactly once);
 * `skipped` means it could not be written (for example no workspace); `dismissed` means an
 * unreviewed candidate expired.
 */
export type CoreMemoryCandidateStatus =
  | "proposed"
  | "accepted"
  | "rejected"
  | "merged"
  | "applied"
  | "skipped"
  | "dismissed";

export interface CoreTrace {
  id: string;
  profileId: string;
  workspaceId?: string;
  targetKey?: string;
  sourceSurface: CoreTraceSourceSurface;
  traceKind: CoreTraceKind;
  status: CoreTraceStatus;
  taskId?: string;
  heartbeatRunId?: string;
  subconsciousRunId?: string;
  summary?: string;
  error?: string;
  startedAt: number;
  completedAt?: number;
  createdAt: number;
}

export interface CoreTraceEvent {
  id: string;
  traceId: string;
  phase: CoreTracePhase;
  eventType: string;
  summary: string;
  details?: Record<string, unknown>;
  createdAt: number;
}

export interface CoreMemoryCandidate {
  id: string;
  traceId: string;
  profileId: string;
  workspaceId?: string;
  scopeKind: CoreMemoryScopeKind;
  scopeRef: string;
  candidateType: CoreMemoryCandidateType;
  summary: string;
  details?: string;
  confidence: number;
  noveltyScore: number;
  stabilityScore: number;
  status: CoreMemoryCandidateStatus;
  resolution?: string;
  sourceRunId?: string;
  createdAt: number;
  resolvedAt?: number;
}

export interface CoreMemoryDistillRun {
  id: string;
  profileId: string;
  workspaceId?: string;
  mode: "hot_path" | "offline";
  sourceTraceCount: number;
  candidateCount: number;
  acceptedCount: number;
  prunedCount: number;
  status: "running" | "completed" | "failed" | "skipped";
  summary?: Record<string, unknown>;
  error?: string;
  startedAt: number;
  completedAt?: number;
}

export interface CoreMemoryScopeState {
  scopeKind: CoreMemoryScopeKind;
  scopeRef: string;
  lastTraceAt?: number;
  lastDistillAt?: number;
  lastPruneAt?: number;
  stabilityVersion: number;
  updatedAt: number;
}

export interface ListCoreTracesRequest {
  profileId?: string;
  workspaceId?: string;
  targetKey?: string;
  traceKind?: CoreTraceKind;
  status?: CoreTraceStatus;
  limit?: number;
}

export interface ListCoreMemoryCandidatesRequest {
  profileId?: string;
  workspaceId?: string;
  traceId?: string;
  scopeKind?: CoreMemoryScopeKind;
  status?: CoreMemoryCandidateStatus;
  limit?: number;
}

export interface ReviewCoreMemoryCandidateRequest {
  id: string;
  status: Extract<CoreMemoryCandidateStatus, "accepted" | "rejected" | "merged">;
  resolution?: string;
}

export interface ListCoreMemoryDistillRunsRequest {
  profileId: string;
  workspaceId?: string;
  limit?: number;
}

export interface RunCoreMemoryDistillNowRequest {
  profileId: string;
  workspaceId?: string;
}

export type CoreFailureCategory =
  | "wake_timing"
  | "dispatch_overreach"
  | "dispatch_underreach"
  | "memory_noise"
  | "memory_staleness"
  | "subconscious_duplication"
  | "subconscious_low_signal"
  | "routing_mismatch"
  | "workspace_context_gap"
  | "cooldown_policy_mismatch"
  | "budget_policy_mismatch"
  | "unknown";

export type CoreFailureSeverity = "low" | "medium" | "high" | "critical";

export type CoreFailureRecordStatus = "open" | "clustered" | "resolved" | "archived";

export type CoreFailureClusterStatus = "open" | "stable" | "evaluating" | "resolved" | "dismissed";

export type CoreEvalCaseStatus = "draft" | "active" | "failing" | "archived";

export type CoreExperimentChangeKind =
  | "automation_profile"
  | "subconscious_settings"
  | "memory_policy";

export type CoreExperimentStatus =
  | "proposed"
  | "running"
  | "passed_gate"
  | "failed_gate"
  | "promoted"
  | "rejected";

export interface CoreFailureRecord {
  id: string;
  traceId: string;
  profileId: string;
  workspaceId?: string;
  targetKey?: string;
  category: CoreFailureCategory;
  severity: CoreFailureSeverity;
  fingerprint: string;
  summary: string;
  details?: string;
  status: CoreFailureRecordStatus;
  sourceSurface: CoreTraceSourceSurface;
  taskId?: string;
  createdAt: number;
  resolvedAt?: number;
}

export interface CoreFailureCluster {
  id: string;
  profileId: string;
  workspaceId?: string;
  category: CoreFailureCategory;
  fingerprint: string;
  rootCauseSummary: string;
  status: CoreFailureClusterStatus;
  recurrenceCount: number;
  linkedEvalCaseId?: string;
  linkedExperimentId?: string;
  firstSeenAt: number;
  lastSeenAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface CoreEvalCase {
  id: string;
  profileId: string;
  workspaceId?: string;
  clusterId: string;
  title: string;
  spec: Record<string, unknown>;
  status: CoreEvalCaseStatus;
  passCount: number;
  failCount: number;
  lastRunAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface CoreHarnessExperiment {
  id: string;
  profileId: string;
  workspaceId?: string;
  clusterId: string;
  changeKind: CoreExperimentChangeKind;
  proposal: Record<string, unknown>;
  status: CoreExperimentStatus;
  summary?: string;
  promotedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface CoreHarnessExperimentRun {
  id: string;
  experimentId: string;
  status: "queued" | "running" | "passed" | "failed";
  baseline?: Record<string, unknown>;
  outcome?: Record<string, unknown>;
  gateResultId?: string;
  summary?: string;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
}

export interface CoreRegressionGateResult {
  id: string;
  experimentRunId: string;
  passed: boolean;
  targetImproved: boolean;
  regressionsDetected: string[];
  summary: string;
  details?: Record<string, unknown>;
  createdAt: number;
}

export interface CoreLearningsEntry {
  id: string;
  profileId: string;
  workspaceId?: string;
  kind: "failure_cluster" | "eval_case" | "experiment" | "promotion" | "gate_rejection";
  summary: string;
  details?: string;
  relatedClusterId?: string;
  relatedExperimentId?: string;
  createdAt: number;
}

export interface ListCoreFailureRecordsRequest {
  profileId?: string;
  workspaceId?: string;
  traceId?: string;
  category?: CoreFailureCategory;
  status?: CoreFailureRecordStatus;
  limit?: number;
}

export interface ListCoreFailureClustersRequest {
  profileId?: string;
  workspaceId?: string;
  category?: CoreFailureCategory;
  status?: CoreFailureClusterStatus;
  limit?: number;
}

export interface ListCoreEvalCasesRequest {
  profileId?: string;
  workspaceId?: string;
  clusterId?: string;
  status?: CoreEvalCaseStatus;
  limit?: number;
}

export interface ListCoreExperimentsRequest {
  profileId?: string;
  workspaceId?: string;
  clusterId?: string;
  status?: CoreExperimentStatus;
  limit?: number;
}

export interface RunCoreExperimentRequest {
  experimentId?: string;
  clusterId?: string;
  profileId?: string;
  workspaceId?: string;
  autoPromote?: boolean;
}

export interface ReviewCoreExperimentRequest {
  id: string;
  action: "promote" | "reject";
}

export interface ListCoreLearningsRequest {
  profileId?: string;
  workspaceId?: string;
  relatedClusterId?: string;
  relatedExperimentId?: string;
  limit?: number;
}

/**
 * Agent role defines a specialized agent with specific capabilities and configuration
 */
export interface AgentRole {
  id: string;
  name: string; // Unique identifier (e.g., 'code-reviewer')
  roleKind?: AgentRoleKind;
  sourceTemplateId?: string;
  sourceTemplateVersion?: string;
  companyId?: string; // Optional company assignment for company operators
  displayName: string; // Human-readable name (e.g., 'Code Reviewer')
  description?: string; // What this agent does
  icon: string; // Emoji or icon
  color: string; // Hex color for UI
  personalityId?: PersonalityId; // Override personality
  modelKey?: string; // Override model (e.g., 'opus-4-5')
  providerType?: LLMProviderType; // Override provider
  systemPrompt?: string; // Additional system prompt
  capabilities: AgentCapability[]; // What this agent can do
  toolRestrictions?: AgentToolRestrictions; // Tool access control
  isSystem: boolean; // Built-in vs custom
  isActive: boolean; // Enabled/disabled
  sortOrder: number; // Display order
  createdAt: number;
  updatedAt: number;

  // Automation fields
  autonomyLevel?: AgentAutonomyLevel; // How independently the agent can act
  /**
   * "May do alone": the most access any of this agent's work gets (its sessions, scheduled
   * runs and Heartbeat dispatches). A ceiling only: a task can still be stricter.
   */
  accessProfileId?: AccessProfileId;
  /** Where this bot works: which computer its tasks may drive. Unset means Auto. */
  worksOn?: BotWorksOn;
  executionEnvironment?: ExecutionEnvironmentSelection;
  /**
   * For "Its own desktop": the SSH host (from your SSH config) its desktop runs on. Unset means
   * this computer.
   */
  desktopHost?: string;
  /**
   * For "Its own desktop": a shared desktop's name. Bots with the same name share one desktop,
   * with its files, browser and sign-ins. Unset means a desktop of its own.
   */
  desktopGroup?: string;
  /** For "Its own desktop": what the desktop may reach on the network. Unset means internet only. */
  desktopNetwork?: BotDesktopNetwork;
  /**
   * Which files its runs work on when nobody started them by hand. Unset means its own folder:
   * bots are contained by default.
   */
  fileAccess?: BotFileAccess;
  soul?: string; // Extended personality (JSON: communication style, focus areas, preferences)
  heartbeatPolicy?: HeartbeatPolicy;
  heartbeatEnabled?: boolean; // Whether agent participates in heartbeat system
  heartbeatIntervalMinutes?: number; // How often agent wakes up (default: 15)
  heartbeatStaggerOffset?: number; // Offset in minutes to stagger wakeups
  pulseEveryMinutes?: number; // V3 pulse cadence (default: heartbeatIntervalMinutes or 15)
  dispatchCooldownMinutes?: number; // Minimum gap between dispatch runs
  maxDispatchesPerDay?: number; // Daily dispatch budget
  heartbeatProfile?: HeartbeatProfile; // V3 execution profile
  activeHours?: HeartbeatActiveHours; // Optional active window for pulse/dispatch
  lastHeartbeatAt?: number; // Timestamp of last heartbeat
  lastPulseAt?: number; // Timestamp of last pulse run
  lastDispatchAt?: number; // Timestamp of last dispatch run
  lastPulseResult?: HeartbeatPulseResultKind; // Structured result of latest pulse
  lastDispatchKind?: HeartbeatDispatchKind; // Structured result of latest dispatch
  heartbeatStatus?: HeartbeatStatus; // Current heartbeat state
  monthlyBudgetCost?: number; // Monthly cost budget in USD; null = unlimited
  autoPausedAt?: number | null; // Timestamp when agent was auto-paused by budget enforcement
  operatorMandate?: string;
  allowedLoopTypes?: CompanyLoopType[];
  outputTypes?: CompanyOutputType[];
  suppressionPolicy?: string;
  maxAutonomousOutputsPerCycle?: number;
  lastUsefulOutputAt?: number;
  operatorHealthScore?: number;
}

/**
 * Request to create a new agent role
 */
export interface CreateAgentRoleRequest {
  name: string;
  roleKind?: AgentRoleKind;
  sourceTemplateId?: string;
  sourceTemplateVersion?: string;
  companyId?: string;
  displayName: string;
  description?: string;
  icon?: string;
  color?: string;
  personalityId?: PersonalityId;
  modelKey?: string;
  providerType?: LLMProviderType;
  systemPrompt?: string;
  capabilities: AgentCapability[];
  toolRestrictions?: AgentToolRestrictions;
  // Automation fields
  autonomyLevel?: AgentAutonomyLevel;
  /** Where this bot works; unset means Auto. */
  worksOn?: BotWorksOn;
  executionEnvironment?: ExecutionEnvironmentSelection;
  /** The SSH host its own desktop runs on; unset means this computer. */
  desktopHost?: string;
  /** A shared desktop's name; unset means a desktop of its own. */
  desktopGroup?: string;
  /** What its own desktop may reach on the network; unset means internet only. */
  desktopNetwork?: BotDesktopNetwork;
  /** Which files unattended runs work on; unset means its own folder. */
  fileAccess?: BotFileAccess;
  soul?: string;
  heartbeatPolicy?: HeartbeatPolicyInput;
  heartbeatEnabled?: boolean;
  heartbeatIntervalMinutes?: number;
  heartbeatStaggerOffset?: number;
  pulseEveryMinutes?: number;
  dispatchCooldownMinutes?: number;
  maxDispatchesPerDay?: number;
  heartbeatProfile?: HeartbeatProfile;
  activeHours?: HeartbeatActiveHours | null;
  monthlyBudgetCost?: number;
  operatorMandate?: string;
  allowedLoopTypes?: CompanyLoopType[];
  outputTypes?: CompanyOutputType[];
  suppressionPolicy?: string;
  maxAutonomousOutputsPerCycle?: number;
  lastUsefulOutputAt?: number;
  operatorHealthScore?: number;
}

/**
 * Request to update an agent role
 */
export interface UpdateAgentRoleRequest {
  id: string;
  roleKind?: AgentRoleKind;
  sourceTemplateId?: string | null;
  sourceTemplateVersion?: string | null;
  companyId?: string | null;
  displayName?: string;
  description?: string;
  icon?: string;
  color?: string;
  personalityId?: PersonalityId;
  modelKey?: string;
  providerType?: LLMProviderType;
  systemPrompt?: string;
  capabilities?: AgentCapability[];
  toolRestrictions?: AgentToolRestrictions;
  isActive?: boolean;
  sortOrder?: number;
  // Automation fields
  autonomyLevel?: AgentAutonomyLevel;
  /** The agent's access limit; null clears it. */
  accessProfileId?: AccessProfileId | null;
  /** Where this bot works; null resets it to Auto. */
  worksOn?: BotWorksOn | null;
  executionEnvironment?: ExecutionEnvironmentSelection | null;
  /** The SSH host its own desktop runs on; null means this computer. */
  desktopHost?: string | null;
  /** A shared desktop's name; null means a desktop of its own. */
  desktopGroup?: string | null;
  /** What its own desktop may reach on the network; null resets it to internet only. */
  desktopNetwork?: BotDesktopNetwork | null;
  /** Which files unattended runs work on; null resets it to its own folder. */
  fileAccess?: BotFileAccess | null;
  soul?: string;
  monthlyBudgetCost?: number | null;
  autoPausedAt?: number | null;
  operatorMandate?: string;
  allowedLoopTypes?: CompanyLoopType[];
  outputTypes?: CompanyOutputType[];
  suppressionPolicy?: string;
  maxAutonomousOutputsPerCycle?: number;
  lastUsefulOutputAt?: number | null;
  operatorHealthScore?: number | null;
}

// ============ Agent Teams (Mission Control) ============

/**
 * Agent team = a lead agent role plus member roles.
 * Used for orchestrated runs and shared checklists.
 */
export interface AgentTeam {
  id: string;
  workspaceId: string;
  name: string;
  description?: string;
  leadAgentRoleId: string;
  maxParallelAgents: number;
  defaultModelPreference?: string;
  defaultPersonality?: string;
  isActive: boolean;
  /** When true, this team persists across sessions and auto-dispatches for matching tasks */
  persistent?: boolean;
  /** Default workspace for persistent teams (used for auto-dispatch) */
  defaultWorkspaceId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface CreateAgentTeamRequest {
  workspaceId: string;
  name: string;
  description?: string;
  leadAgentRoleId: string;
  maxParallelAgents?: number;
  defaultModelPreference?: string;
  defaultPersonality?: string;
  isActive?: boolean;
  persistent?: boolean;
  defaultWorkspaceId?: string;
}

export interface UpdateAgentTeamRequest {
  id: string;
  name?: string;
  description?: string | null;
  leadAgentRoleId?: string;
  maxParallelAgents?: number;
  defaultModelPreference?: string | null;
  defaultPersonality?: string | null;
  isActive?: boolean;
  persistent?: boolean;
  defaultWorkspaceId?: string | null;
}

export interface AgentTeamMember {
  id: string;
  teamId: string;
  agentRoleId: string;
  memberOrder: number;
  isRequired: boolean;
  roleGuidance?: string;
  createdAt: number;
}

export interface CreateAgentTeamMemberRequest {
  teamId: string;
  agentRoleId: string;
  memberOrder?: number;
  isRequired?: boolean;
  roleGuidance?: string;
}

export interface UpdateAgentTeamMemberRequest {
  id: string;
  memberOrder?: number;
  isRequired?: boolean;
  roleGuidance?: string | null;
}

export type AgentTeamRunStatus =
  | "pending"
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

export type AgentTeamRunPhase = "dispatch" | "think" | "execute" | "synthesize" | "complete";

export interface AgentTeamRun {
  id: string;
  teamId: string;
  rootTaskId: string;
  /** Captured by the task store at publication. Legacy rows have no run identity. */
  rootRunId?: string;
  status: AgentTeamRunStatus;
  startedAt: number;
  completedAt?: number;
  error?: string;
  summary?: string;
  phase?: AgentTeamRunPhase;
  collaborativeMode?: boolean;
}

export interface CreateAgentTeamRunRequest {
  teamId: string;
  rootTaskId: string;
  status?: AgentTeamRunStatus;
  startedAt?: number;
  collaborativeMode?: boolean;
}

export type AgentTeamItemStatus = "todo" | "in_progress" | "blocked" | "done" | "failed";

export interface AgentTeamItem {
  id: string;
  teamRunId: string;
  parentItemId?: string;
  title: string;
  description?: string;
  ownerAgentRoleId?: string;
  sourceTaskId?: string;
  status: AgentTeamItemStatus;
  resultSummary?: string;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface CreateAgentTeamItemRequest {
  teamRunId: string;
  parentItemId?: string;
  title: string;
  description?: string;
  ownerAgentRoleId?: string;
  sourceTaskId?: string;
  status?: AgentTeamItemStatus;
  sortOrder?: number;
}

export interface UpdateAgentTeamItemRequest {
  id: string;
  parentItemId?: string | null;
  title?: string;
  description?: string | null;
  ownerAgentRoleId?: string | null;
  sourceTaskId?: string | null;
  status?: AgentTeamItemStatus;
  resultSummary?: string | null;
  sortOrder?: number;
}

// ============ Managed Agents (Managed Sessions) ============

export type ManagedAgentStatus = "draft" | "active" | "suspended" | "archived";
export type ManagedAgentExecutionMode = "solo" | "team";

export type ManagedAgentRoutineTriggerType =
  | "manual"
  | "schedule"
  | "api"
  | "channel_event"
  | "mailbox_event"
  | "github_event"
  | "connector_event";

export interface ManagedAgentRoutineTriggerConfig {
  id?: string;
  type: ManagedAgentRoutineTriggerType;
  enabled?: boolean;
  cadenceMinutes?: number;
  path?: string;
  connectorId?: string;
  changeType?: string;
  resourceUriContains?: string;
  channelType?: string;
  chatId?: string;
  textContains?: string;
  senderContains?: string;
  eventType?: string;
  subjectContains?: string;
  provider?: string;
  labelContains?: string;
  eventName?: string;
  repository?: string;
  action?: string;
  ref?: string;
}

export interface ManagedAgentRoutineRecord {
  id: string;
  agentId: string;
  name: string;
  description?: string;
  enabled: boolean;
  workspaceId: string;
  environmentId?: string;
  trigger: ManagedAgentRoutineTriggerConfig;
  outputKinds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface CreateManagedAgentRoutineRequest {
  agentId: string;
  name: string;
  description?: string;
  enabled?: boolean;
  trigger: ManagedAgentRoutineTriggerConfig;
}

export interface UpdateManagedAgentRoutineRequest {
  agentId: string;
  routineId: string;
  name?: string;
  description?: string;
  enabled?: boolean;
  trigger?: Partial<ManagedAgentRoutineTriggerConfig>;
}

export interface ManagedAgentLinkedRoutineRef {
  routineId: string;
  name: string;
  enabled: boolean;
  triggerTypes: ManagedAgentRoutineTriggerType[];
  summary?: string;
}

export interface ManagedAgentConversionProvenance {
  sourceType: "agent_role" | "automation_profile";
  sourceId: string;
  sourceLabel?: string;
  migratedAt: number;
}

export type AgentWorkspaceRole = "viewer" | "operator" | "builder" | "publisher" | "admin";

export interface AgentWorkspaceMembership {
  id: string;
  workspaceId: string;
  principalId: string;
  role: AgentWorkspaceRole;
  createdAt: number;
  updatedAt: number;
}

export interface AgentWorkspacePermissionSnapshot {
  workspaceId: string;
  principalId: string;
  role: AgentWorkspaceRole;
  canViewAgents: boolean;
  canRunAgents: boolean;
  canResumeSessions: boolean;
  canAnswerApprovals: boolean;
  canEditDrafts: boolean;
  canManageEnvironments: boolean;
  canPublishAgents: boolean;
  canManageRoutines: boolean;
  canManageMemberships: boolean;
  canAuditAgents: boolean;
}

export interface ManagedAgentAuditEntry {
  id: string;
  agentId: string;
  workspaceId: string;
  actorId: string;
  action:
    | "created"
    | "updated"
    | "published"
    | "suspended"
    | "archived"
    | "routine_created"
    | "routine_updated"
    | "routine_deleted"
    | "slack_deployment_updated"
    | "approval_policy_updated"
    | "converted_from_agent_role"
    | "converted_from_automation_profile"
    | "membership_updated";
  summary: string;
  metadata?: Record<string, unknown>;
  createdAt: number;
}

export interface ManagedAgentInsightsCount {
  key: string;
  count: number;
}

export interface ManagedAgentInsightsToolCount {
  toolName: string;
  count: number;
}

export interface ManagedAgentInsightsError {
  id: string;
  message: string;
  occurredAt: number;
  sessionId?: string;
  routineRunId?: string;
}

export interface ManagedAgentInsights {
  agentId: string;
  totalRuns: number;
  uniqueUsers: number;
  successCount: number;
  failureCount: number;
  cancelledCount: number;
  averageCompletionTimeMs: number;
  approvalRate: number;
  topTools: ManagedAgentInsightsToolCount[];
  triggerBreakdown: ManagedAgentInsightsCount[];
  deploymentSurfaceBreakdown: ManagedAgentInsightsCount[];
  recentErrors: ManagedAgentInsightsError[];
  updatedAt: number;
}

export interface ManagedAgentSlackDeploymentHealthTarget {
  channelId: string;
  channelName: string;
  status: string;
  connected: boolean;
  misconfigured: boolean;
  securityMode?: SecurityMode;
  progressRelayMode?: "minimal" | "curated";
  configReadError?: string;
}

export interface ManagedAgentSlackDeploymentHealth {
  agentId: string;
  connectedCount: number;
  misconfiguredCount: number;
  targets: ManagedAgentSlackDeploymentHealthTarget[];
  lastSuccessfulRoutedRunAt?: number;
  lastSuccessfulRoutedRunId?: string;
  lastDeploymentError?: string;
  updatedAt: number;
}

export interface ManagedSessionWorkpaperDecision {
  summary: string;
  timestamp: number;
  sourceEventId?: string;
}

export interface ManagedSessionWorkpaperApproval {
  requestId: string;
  status: string;
  summary: string;
  createdAt: number;
  resolvedAt?: number;
}

export interface ManagedSessionWorkpaperArtifact {
  artifactId: string;
  label: string;
  path: string;
  mimeType?: string;
  playbackUrl?: string;
}

export interface ManagedSessionWorkpaperAuditItem {
  id: string;
  action: string;
  summary: string;
  createdAt: number;
  actorId: string;
}

export interface ManagedSessionWorkpaper {
  sessionId: string;
  agentId: string;
  summary: string;
  evidenceRefs: EvidenceRef[];
  decisions: ManagedSessionWorkpaperDecision[];
  approvals: ManagedSessionWorkpaperApproval[];
  artifacts: ManagedSessionWorkpaperArtifact[];
  auditTrail: ManagedSessionWorkpaperAuditItem[];
  generatedAt: number;
}

export interface ConvertAgentRoleToManagedAgentRequest {
  agentRoleId: string;
  workspaceId?: string;
}

export interface ConvertAutomationProfileToManagedAgentRequest {
  automationProfileId: string;
  workspaceId?: string;
}

export interface ManagedAgentConversionResult {
  agent: ManagedAgent;
  version: ManagedAgentVersion;
  environment: ManagedEnvironment;
  routines: ManagedAgentRoutineRecord[];
  sourceType: "agent_role" | "automation_profile";
  sourceId: string;
}

export interface ManagedAgentModelConfig {
  providerType?: LLMProviderType;
  modelKey?: string;
  llmProfile?: LlmProfile;
}

export interface ManagedAgentTeamTemplate {
  leadAgentRoleId?: string;
  memberAgentRoleIds?: string[];
  maxParallelAgents?: number;
  collaborativeMode?: boolean;
}

export interface ManagedAgentRuntimeDefaults {
  autonomousMode?: boolean;
  requireWorktree?: boolean;
  allowUserInput?: boolean;
  humanInputPolicy?: HumanInputPolicy;
  allowedTools?: string[];
  toolRestrictions?: string[];
  /** Optional explicit turn cap for managed sessions created from this agent version. */
  maxTurns?: number;
  webSearchMode?: string;
}

export interface ManagedAgent {
  id: string;
  name: string;
  description?: string;
  status: ManagedAgentStatus;
  currentVersion: number;
  createdAt: number;
  updatedAt: number;
}

export interface ManagedAgentVersion {
  agentId: string;
  version: number;
  model?: ManagedAgentModelConfig;
  systemPrompt: string;
  executionMode: ManagedAgentExecutionMode;
  runtimeDefaults?: ManagedAgentRuntimeDefaults;
  skills?: string[];
  mcpServers?: string[];
  teamTemplate?: ManagedAgentTeamTemplate;
  metadata?: Record<string, unknown>;
  createdAt: number;
}

export type ManagedEnvironmentKind = "cowork_local";
export type ManagedEnvironmentStatus = "active" | "archived";

export interface ManagedEnvironmentConfig {
  workspaceId: string;
  /** Access profile controls command tools, filesystem, network, and approvals. */
  accessProfileId?: AccessProfileId;
  requireWorktree?: boolean;
  /** @deprecated Use accessProfileId; kept for persisted/API compatibility. */
  enableShell?: boolean;
  enableBrowser?: boolean;
  enableComputerUse?: boolean;
  allowedMcpServerIds?: string[];
  skillPackIds?: string[];
  filePaths?: string[];
  allowedToolFamilies?: ManagedAgentToolFamily[];
  credentialRefs?: string[];
  managedAccountRefs?: string[];
}

export interface ManagedEnvironment {
  id: string;
  name: string;
  kind: ManagedEnvironmentKind;
  revision: number;
  status: ManagedEnvironmentStatus;
  config: ManagedEnvironmentConfig;
  createdAt: number;
  updatedAt: number;
}

export type ManagedSessionStatus =
  | "pending"
  | "running"
  | "awaiting_input"
  | "interrupted"
  | "completed"
  | "partial_success"
  | "needs_user_action"
  | "verification_failed"
  | "unverified"
  | "failed"
  | "cancelled";

export interface ManagedSession {
  id: string;
  agentId: string;
  agentVersion: number;
  environmentId: string;
  title: string;
  status: ManagedSessionStatus;
  surface?: ManagedSessionSurface;
  workspaceId: string;
  backingTaskId?: string;
  backingTeamRunId?: string;
  resumedFromSessionId?: string;
  latestSummary?: string;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  completedAt?: number;
}

/**
 * A durable, user-facing container for related work. A WorkContext groups
 * tasks and managed sessions without replacing either execution primitive.
 * Task events and SessionRuntime snapshots remain the source of truth for
 * execution history.
 */
export type WorkContextStatus = "active" | "paused" | "completed" | "archived";

export type WorkContextMemberRole = "primary" | "child" | "reviewer" | "scheduled";

export interface WorkContextState {
  schemaVersion: 1;
  lastCheckpointId?: string;
  browserSessionKey?: string;
  browserTabs?: Array<{
    id: string;
    url?: string;
    title?: string;
    active?: boolean;
    viewport?: "desktop" | "tablet" | "mobile";
  }>;
  terminalSessionIds?: string[];
  artifactIds?: string[];
  childRunIds?: string[];
  lastActivityKind?: string;
  lastActivityAt?: number;
}

export interface WorkContext {
  id: string;
  workspaceId: string;
  name: string;
  status: WorkContextStatus;
  activeTaskId?: string;
  activeManagedSessionId?: string;
  taskIds: string[];
  managedSessionIds: string[];
  state: WorkContextState;
  createdAt: number;
  updatedAt: number;
  archivedAt?: number;
}

export interface WorkContextCreateInput {
  workspaceId: string;
  name: string;
  taskId?: string;
  managedSessionId?: string;
  status?: WorkContextStatus;
}

export interface WorkContextUpdateInput {
  contextId: string;
  name?: string;
  status?: WorkContextStatus;
  activeTaskId?: string | null;
  activeManagedSessionId?: string | null;
  state?: Partial<Omit<WorkContextState, "schemaVersion">>;
}

export interface WorkContextMemberInput {
  contextId: string;
  taskId?: string;
  managedSessionId?: string;
  role?: WorkContextMemberRole;
}

export type SessionHumanRole = "owner" | "contributor" | "reviewer" | "viewer";
export type SessionHumanCapability = "view" | "contribute" | "review" | "approve" | "manage";
export type SessionHumanMemberStatus = "active" | "revoked";
export type SessionInviteRole = Exclude<SessionHumanRole, "owner">;

export interface SessionPrincipal {
  principalId: string;
  displayName: string;
}

export interface SessionHumanMember {
  id: string;
  contextId: string;
  principalId: string;
  displayName: string;
  role: SessionHumanRole;
  status: SessionHumanMemberStatus;
  joinedAt: number;
  updatedAt: number;
  lastSeenAt?: number;
  revokedAt?: number;
}

export interface SessionInvite {
  id: string;
  contextId: string;
  role: SessionInviteRole;
  createdBy: string;
  createdAt: number;
  expiresAt: number;
  usedAt?: number;
  revokedAt?: number;
}

export interface SessionInviteCreateInput {
  contextId: string;
  role: SessionInviteRole;
  expiresInMs?: number;
}

export interface SessionInviteCreateResult {
  invite: SessionInvite;
  token: string;
}

export interface SessionInviteAcceptInput {
  token: string;
  displayName: string;
  principalId?: string;
}

export interface SessionInviteAcceptResult {
  member: SessionHumanMember;
  principal: SessionPrincipal;
}

export interface SessionMemberUpdateInput {
  contextId: string;
  memberId: string;
  role?: SessionHumanRole;
  revoke?: boolean;
}

export interface SessionActionAttribution {
  principalId: string;
  role: SessionHumanRole;
}

export interface SessionAuditEntry {
  id: string;
  contextId: string;
  memberId?: string;
  principalId: string;
  action: string;
  targetId?: string;
  metadata?: Record<string, string | number | boolean | null>;
  createdAt: number;
}

export interface SessionShareSnapshot {
  contextId: string;
  members: SessionHumanMember[];
  invites: SessionInvite[];
  actor: SessionHumanMember;
}

export type SessionMembersRequest =
  | { contextId: string; principalId?: string }
  | { taskId: string; principalId?: string };

export type ManagedSessionSurface = "runtime" | "agent_panel" | "studio_preview";

export type ManagedSessionInputContent =
  | { type: "text"; text: string }
  | { type: "file"; artifactId: string };

export interface ManagedSessionCreateInput {
  agentId: string;
  environmentId: string;
  title: string;
  surface?: ManagedSessionSurface;
  /** Explicit user-authored verification criteria; omitted tasks remain unverified. */
  successCriteria?: SuccessCriteria;
  initialEvent?: {
    type: "user.message";
    content: ManagedSessionInputContent[];
  };
}

export interface SessionHandoffFile {
  /** Workspace-relative artifact path. */
  path: string;
  size: number;
  sha256: string;
}

export interface HandoffCheckoutSummary {
  branch: string;
  base: string;
  head: string;
  files: Array<SessionHandoffFile & { baseSha256: string }>;
}

export interface HandoffCheckoutPreview extends HandoffCheckoutSummary {
  revision: string;
  diff: string;
}

export interface HandoffCheckoutSelection {
  paths: string[];
  revision: string;
}

/** Result of exporting a session handoff package (`cowork.session-handoff`). */
export interface SessionHandoffExportResult {
  packageId: string;
  packageDir: string;
  manifestPath: string;
  /** Files copied into the package after their checksum still matched the session record. */
  artifactsCopied: number;
  files: SessionHandoffFile[];
  checkout?: HandoffCheckoutSummary;
  canSelectCheckout?: boolean;
  manifestChecksum: string;
  sourceWorkspaceId: string;
  sourceTaskId: string;
  warnings: string[];
}

export interface SessionHandoffReview {
  manifestChecksum: string;
  sourceWorkspaceId: string;
  sourceTaskId: string;
  destination: {
    workspaceId: string;
    environmentId: string;
    environmentRevision: number;
    agentId: string;
    agentVersion: number;
  };
  files: Array<SessionHandoffFile & { alreadyPresent: boolean }>;
  checkout?: HandoffCheckoutSummary & { targetBranch: string; targetFingerprint: string };
  /** Binds the manifest, destination, files and omissions shown during a dry run. */
  reviewDigest: string;
  verification: "rerun-required";
}

export interface SessionHandoffReceipt {
  sessionId: string;
  taskId: string;
  recordedAt: number;
  reviewDigest: string;
  manifestChecksum: string;
  status: "received" | "partial";
}

/** Result of importing a session handoff package into a new managed session. */
export interface SessionHandoffImportResult {
  /** Absent for a dry run, which writes nothing and creates no session. */
  session?: ManagedSession;
  packageId: string;
  /** Files restored (or, for a dry run, that would be restored). */
  restoredPaths: string[];
  skipped: string[];
  review: SessionHandoffReview;
  /** Local review only. Never persisted with the receipt or sent to the agent. */
  checkoutDiff?: string;
  checkoutRoot?: string;
  /** Only the destination records a receipt. A dry run never has one. */
  receipt?: SessionHandoffReceipt;
  /** The checksum guards against damage; who exported the package is not verified. */
  originVerified: false;
  dryRun?: boolean;
}

export interface ManagedSessionUserMessageRequest {
  sessionId: string;
  content: ManagedSessionInputContent[];
  /** Optimistic-concurrency guard for steering the backing work-session turn. */
  expectedTurnId?: string;
}

export type ManagedSessionRequirementCriterion =
  | { type: "file_exists"; targetPath: string }
  | { type: "unsupported" };

/** A client correction revises a requirement; verification remains server-owned. */
export interface ManagedSessionRequirementCorrectionEvent {
  type: "requirement.corrected";
  requirementId: string;
  statement: string;
  criterion: ManagedSessionRequirementCriterion;
  idempotencyKey: string;
}

export interface ManagedSessionRequirementCorrectionRequest {
  sessionId: string;
  event: ManagedSessionRequirementCorrectionEvent;
}

export type ManagedSessionSendEvent =
  | {
      type: "user.message";
      content: ManagedSessionInputContent[];
      expectedTurnId?: string;
    }
  | {
      type: "input.received";
      requestId: string;
      answers?: InputRequestResponse["answers"];
      status?: InputRequestResponse["status"];
    }
  | ManagedSessionRequirementCorrectionEvent;

export type ManagedSessionEventType =
  | "session.created"
  | "user.message"
  | "requirement.corrected"
  | "assistant.message"
  | "tool.call"
  | "tool.result"
  | "task.event.bridge"
  | "status.changed"
  | "input.requested"
  | "input.received"
  | "session.completed"
  | "session.failed"
  | "handoff.exported"
  | "handoff.imported";

export interface ManagedSessionEvent {
  id: string;
  sessionId: string;
  seq: number;
  timestamp: number;
  type: ManagedSessionEventType;
  payload: Record<string, unknown>;
}

export type ManagedAgentToolFamily =
  | "shell"
  | "browser"
  | "computer-use"
  | "files"
  | "memory"
  | "documents"
  | "images"
  | "search"
  | "communication";

export type ManagedAgentRuntimeToolApprovalBehavior =
  | "no_approval"
  | "auto_approve"
  | "require_approval"
  | "workspace_policy";

export interface ManagedAgentRuntimeToolCatalogEntry {
  name: string;
  description: string;
  readOnly: boolean;
  approvalKind: RuntimeToolApprovalKind;
  approvalType?: ApprovalType | null;
  approvalBehavior: ManagedAgentRuntimeToolApprovalBehavior;
  sideEffectLevel: RuntimeToolSideEffectLevel;
  resultKind: RuntimeToolResultKind;
  capabilityTags: RuntimeToolCapabilityTag[];
  exposure: RuntimeToolMetadata["exposure"];
  family?: ManagedAgentToolFamily;
  mcpServerName?: string | null;
}

export interface ManagedAgentRuntimeToolCatalog {
  agentId: string;
  environmentId?: string;
  chatgpt: ManagedAgentRuntimeToolCatalogEntry[];
  slack: ManagedAgentRuntimeToolCatalogEntry[];
  missingConnections?: AgentBuilderConnectionRequirement[];
}

export interface ManagedAgentFileRef {
  id: string;
  path: string;
  name: string;
  mimeType?: string;
  size?: number;
}

export interface ManagedAgentMemoryConfig {
  mode: "default" | "focused" | "disabled";
  sources?: string[];
}

export interface ManagedAgentChannelTarget {
  id: string;
  channelType: "slack";
  channelId: string;
  channelName?: string;
  enabled?: boolean;
  replyMode?: "default" | "mentions" | "manual";
  allowedUserIds?: string[];
  securityMode?: SecurityMode;
  progressRelayMode?: "minimal" | "curated";
}

export interface ManagedAgentScheduleConfig {
  enabled: boolean;
  mode: "manual" | "routine" | "recurring";
  label?: string;
  cadenceMinutes?: number;
  activeHours?: HeartbeatActiveHours | null;
}

export interface AgentStarterPrompt {
  id: string;
  title: string;
  prompt: string;
  description?: string;
  icon?: string;
}

export interface AgentBuilderConnectionRequirement {
  id: string;
  kind: "connector" | "mcp_server" | "channel" | "skill" | "app";
  label: string;
  status: "missing" | "needs_auth" | "disabled" | "not_installed";
  reason: string;
  connectAction?: {
    type: "settings" | "connector" | "channel" | "skill";
    targetId?: string;
    label?: string;
  };
}

export interface AgentBuilderRoutinePlan {
  name: string;
  description?: string;
  enabled: boolean;
  trigger: ManagedAgentRoutineTriggerConfig;
}

export type AgentBuilderSelectionRequirementKind = "integration" | "tool" | "skill";

export interface AgentBuilderSelectionOption {
  id: string;
  label: string;
  description?: string;
  status: "available" | "missing" | "needs_auth" | "disabled";
  selectedToolFamilies?: ManagedAgentToolFamily[];
  selectedMcpServers?: string[];
  selectedSkills?: string[];
  missingConnections?: AgentBuilderConnectionRequirement[];
}

export interface AgentBuilderSelectionRequirement {
  id: string;
  kind: AgentBuilderSelectionRequirementKind;
  title: string;
  reason: string;
  required: boolean;
  options: AgentBuilderSelectionOption[];
  selectedOptionId?: string;
}

export interface AgentBuilderPlan {
  id: string;
  sourcePrompt: string;
  name: string;
  subtitle: string;
  description: string;
  icon: string;
  color: string;
  templateId?: string;
  workflowBrief: string;
  capabilities: string[];
  selectedToolFamilies: ManagedAgentToolFamily[];
  selectedMcpServers: string[];
  connectedMcpServers: string[];
  recommendedMissingIntegrations: AgentBuilderConnectionRequirement[];
  missingConnections: AgentBuilderConnectionRequirement[];
  selectedSkills: string[];
  selectionRequirements: AgentBuilderSelectionRequirement[];
  instructions: string;
  operatingNotes: string;
  starterPrompts: AgentStarterPrompt[];
  scheduleSuggestion?: string;
  scheduleConfig: ManagedAgentScheduleConfig;
  routines: AgentBuilderRoutinePlan[];
  memoryConfig: ManagedAgentMemoryConfig;
  approvalPolicy: ManagedAgentApprovalPolicy;
  sharing: ManagedAgentSharingConfig;
  deployment: ManagedAgentDeploymentConfig;
  /** Access profile used when this plan is materialized into an environment. */
  accessProfileId?: AccessProfileId;
  /** @deprecated Use accessProfileId; retained for older builder plans. */
  enableShell: boolean;
  enableBrowser: boolean;
  enableComputerUse: boolean;
  rationale: string[];
  checklist: string[];
  generatedAt: number;
  fallbackUsed?: boolean;
}

export interface AgentBuilderPlanRequest {
  prompt: string;
  workspaceId?: string;
}

export interface AgentBuilderCreateRequest {
  plan: AgentBuilderPlan;
  workspaceId?: string;
  activate?: boolean;
}

export interface AgentBuilderCreateResult {
  agent: ManagedAgent;
  version: ManagedAgentVersion;
  environment: ManagedEnvironment;
  routines: ManagedAgentRoutineRecord[];
}

export interface AudioSummaryConfig {
  enabled: boolean;
  style: "public-radio" | "executive-briefing" | "study-guide";
  title?: string;
  voice?: string;
  lastArtifactId?: string;
}

export interface ImageGenReferencePhoto {
  id: string;
  path: string;
  name: string;
  mimeType?: string;
  size?: number;
}

export interface ImageGenProfile {
  id: string;
  name: string;
  description?: string;
  isDefault?: boolean;
  referencePhotos: ImageGenReferencePhoto[];
  createdAt: number;
  updatedAt: number;
}

export interface ManagedAgentLegacyMirror {
  agentRoleId?: string;
  automationProfileId?: string;
}

export interface ManagedAgentApprovalPolicy {
  requireApprovalFor?: string[];
  autoApproveReadOnly?: boolean;
  escalationChannel?: string;
}

export interface ManagedAgentSharingConfig {
  visibility?: "private" | "team" | "workspace";
  ownerLabel?: string;
  sharedWith?: string[];
}

export interface ManagedAgentDeploymentConfig {
  surfaces?: Array<"chatgpt" | "slack">;
}

export interface ManagedAgentStudioConfig {
  templateId?: string;
  workflowBrief?: string;
  appearance?: {
    icon?: string;
    color?: string;
  };
  subtitle?: string;
  instructions?: {
    operatingNotes?: string;
  };
  starterPrompts?: AgentStarterPrompt[];
  builderPlan?: AgentBuilderPlan;
  missingConnections?: AgentBuilderConnectionRequirement[];
  skills?: string[];
  apps?: {
    mcpServers?: string[];
    connectorIds?: string[];
    allowedToolFamilies?: ManagedAgentToolFamily[];
  };
  fileRefs?: ManagedAgentFileRef[];
  memoryConfig?: ManagedAgentMemoryConfig;
  channelTargets?: ManagedAgentChannelTarget[];
  scheduleConfig?: ManagedAgentScheduleConfig;
  audioSummaryConfig?: AudioSummaryConfig;
  imageGenProfileId?: string;
  approvalPolicy?: ManagedAgentApprovalPolicy;
  sharing?: ManagedAgentSharingConfig;
  deployment?: ManagedAgentDeploymentConfig;
  defaultEnvironmentId?: string;
  routineIds?: string[];
  linkedRoutines?: ManagedAgentLinkedRoutineRef[];
  scheduleSummary?: string;
  requiredPackIds?: string[];
  requiredConnectorIds?: string[];
  expectedArtifacts?: ("xlsx" | "pptx" | "docx" | "pdf" | "json")[];
  teamRoleNames?: string[];
  conversion?: ManagedAgentConversionProvenance;
  legacyMirror?: ManagedAgentLegacyMirror;
}

export interface AgentTemplate {
  id: string;
  name: string;
  description: string;
  tagline?: string;
  icon: string;
  color: string;
  category: "operations" | "support" | "planning" | "research" | "engineering" | "finance";
  featured?: boolean;
  systemPrompt: string;
  executionMode: ManagedAgentExecutionMode;
  runtimeDefaults?: ManagedAgentRuntimeDefaults;
  skills?: string[];
  mcpServers?: string[];
  teamTemplate?: ManagedAgentTeamTemplate;
  requiredPackIds?: string[];
  requiredConnectorIds?: string[];
  expectedArtifacts?: ("xlsx" | "pptx" | "docx" | "pdf" | "json")[];
  teamRoleNames?: string[];
  environmentConfig?: Partial<ManagedEnvironmentConfig>;
  studio?: Partial<ManagedAgentStudioConfig>;
}

// ============ Collaborative Thoughts (Team Multi-Agent Thinking) ============

export type ThoughtPhase = "dispatch" | "analysis" | "synthesis";

/** A thought shared by an agent during a collaborative team run */
export interface AgentThought {
  id: string;
  teamRunId: string;
  teamItemId?: string;
  agentRoleId: string;
  agentDisplayName: string;
  agentIcon: string;
  agentColor: string;
  phase: ThoughtPhase;
  content: string;
  isStreaming: boolean;
  sourceTaskId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface CreateAgentThoughtRequest {
  teamRunId: string;
  teamItemId?: string;
  agentRoleId: string;
  agentDisplayName: string;
  agentIcon: string;
  agentColor: string;
  phase: ThoughtPhase;
  content: string;
  isStreaming?: boolean;
  sourceTaskId?: string;
}

/** Event payload for team thought IPC events */
export interface TeamThoughtEvent {
  type: "team_thought_added" | "team_thought_updated" | "team_thought_streaming";
  timestamp: number;
  runId: string;
  thought: AgentThought;
}

/**
 * Default agent roles that come pre-configured
 */
export const DEFAULT_AGENT_ROLES: Omit<AgentRole, "id" | "createdAt" | "updatedAt">[] = [
  {
    name: "coder",
    displayName: "Coder",
    description: "Writes clean, efficient code and implements features",
    icon: "💻",
    color: "#3b82f6",
    capabilities: ["code", "document"],
    autonomyLevel: "specialist",
    isSystem: true,
    isActive: true,
    sortOrder: 1,
  },
  {
    name: "reviewer",
    displayName: "Code Reviewer",
    description: "Reviews code for bugs, security issues, and best practices",
    icon: "🔍",
    color: "#8b5cf6",
    capabilities: ["review", "analyze"],
    // Default to read-only behavior; reviewers should not modify files.
    // Shell remains governed by workspace shell permission and command approvals.
    toolRestrictions: { deniedTools: ["group:write", "delete_file"] },
    autonomyLevel: "specialist",
    isSystem: true,
    isActive: true,
    sortOrder: 2,
  },
  {
    name: "researcher",
    displayName: "Researcher",
    description: "Investigates solutions, analyzes options, and gathers information",
    icon: "🔬",
    color: "#10b981",
    capabilities: ["research", "analyze", "document"],
    // Default to read-only behavior; research tasks should not modify files.
    // Shell remains governed by workspace shell permission and command approvals.
    toolRestrictions: { deniedTools: ["group:write", "delete_file"] },
    autonomyLevel: "specialist",
    isSystem: true,
    isActive: true,
    sortOrder: 3,
  },
  {
    name: "tester",
    displayName: "Tester",
    description: "Writes and runs tests, finds edge cases and bugs",
    icon: "🧪",
    color: "#f59e0b",
    capabilities: ["test", "review"],
    autonomyLevel: "specialist",
    isSystem: true,
    isActive: true,
    sortOrder: 4,
  },
  {
    name: "architect",
    displayName: "Architect",
    description: "Designs system architecture and plans implementation",
    icon: "🏗️",
    color: "#ec4899",
    capabilities: ["plan", "design", "analyze"],
    autonomyLevel: "lead", // Can delegate tasks to other agents
    isSystem: true,
    isActive: true,
    sortOrder: 5,
  },
  {
    name: "writer",
    displayName: "Content Writer",
    description: "Writes documentation, blog posts, and marketing copy",
    icon: "✍️",
    color: "#06b6d4",
    capabilities: ["document", "research"],
    autonomyLevel: "specialist",
    isSystem: true,
    isActive: true,
    sortOrder: 6,
  },
  {
    name: "designer",
    displayName: "Designer",
    description: "Creates UI mockups, diagrams, and visual designs",
    icon: "🎨",
    color: "#d946ef",
    capabilities: ["design", "plan"],
    autonomyLevel: "specialist",
    isSystem: true,
    isActive: true,
    sortOrder: 7,
  },
  // === General Purpose Agents ===
  {
    name: "project_manager",
    displayName: "Project Manager",
    description: "Coordinates tasks, tracks progress, manages timelines and team workload",
    icon: "📋",
    color: "#0ea5e9",
    capabilities: ["manage", "plan", "communicate"],
    autonomyLevel: "lead",
    isSystem: true,
    isActive: true,
    sortOrder: 8,
  },
  {
    name: "product_manager",
    displayName: "Product Manager",
    description: "Defines features, writes user stories, prioritizes backlog",
    icon: "🎯",
    color: "#14b8a6",
    capabilities: ["product", "plan", "research"],
    autonomyLevel: "lead",
    isSystem: true,
    isActive: true,
    sortOrder: 9,
  },
  {
    name: "data_analyst",
    displayName: "Data Analyst",
    description: "Analyzes data, creates reports, finds insights and trends",
    icon: "📊",
    color: "#6366f1",
    capabilities: ["analyze", "research", "document"],
    autonomyLevel: "specialist",
    isSystem: true,
    isActive: true,
    sortOrder: 10,
  },
  {
    name: "marketing",
    displayName: "Marketing Specialist",
    description: "Creates campaigns, social media content, growth strategies",
    icon: "📣",
    color: "#f43f5e",
    capabilities: ["market", "write", "research"],
    autonomyLevel: "specialist",
    isSystem: true,
    isActive: true,
    sortOrder: 11,
  },
  {
    name: "support",
    displayName: "Support Agent",
    description: "Handles user queries, troubleshooting, customer communication",
    icon: "💬",
    color: "#22c55e",
    capabilities: ["communicate", "research", "document"],
    autonomyLevel: "specialist",
    isSystem: true,
    isActive: true,
    sortOrder: 12,
  },
  {
    name: "devops",
    displayName: "DevOps Engineer",
    description: "Manages CI/CD pipelines, deployment, infrastructure and monitoring",
    icon: "⚙️",
    color: "#f97316",
    capabilities: ["ops", "code", "security"],
    autonomyLevel: "specialist",
    isSystem: true,
    isActive: true,
    sortOrder: 13,
  },
  {
    name: "security_analyst",
    displayName: "Security Analyst",
    description: "Performs security audits, vulnerability assessments, compliance checks",
    icon: "🔒",
    color: "#ef4444",
    capabilities: ["security", "review", "analyze"],
    autonomyLevel: "specialist",
    isSystem: true,
    isActive: true,
    sortOrder: 14,
  },
  {
    name: "assistant",
    displayName: "General Assistant",
    description: "Versatile helper for miscellaneous tasks, scheduling, and coordination",
    icon: "🤖",
    color: "#64748b",
    capabilities: ["communicate", "research", "manage"],
    autonomyLevel: "intern",
    isSystem: true,
    isActive: true,
    sortOrder: 15,
  },
  {
    name: "finance-lead",
    displayName: "Finance Lead",
    description:
      "Coordinates finance workflows, assigns specialists, and keeps review checkpoints explicit",
    icon: "📊",
    color: "#0f766e",
    capabilities: ["manage", "plan", "analyze"],
    autonomyLevel: "lead",
    isSystem: true,
    isActive: true,
    sortOrder: 16,
  },
  {
    name: "finance-data-reader",
    displayName: "Research/Data Reader",
    description:
      "Gathers read-only market, company, filing, ledger, and document evidence with source trails",
    icon: "🔎",
    color: "#2563eb",
    capabilities: ["research", "analyze", "document"],
    toolRestrictions: { deniedTools: ["group:write", "delete_file"] },
    autonomyLevel: "specialist",
    isSystem: true,
    isActive: true,
    sortOrder: 17,
  },
  {
    name: "finance-model-builder",
    displayName: "Model Builder",
    description:
      "Builds reviewable finance workbooks with inputs, calculations, checks, and source-ledger links",
    icon: "🧮",
    color: "#7c3aed",
    capabilities: ["analyze", "document"],
    autonomyLevel: "specialist",
    isSystem: true,
    isActive: true,
    sortOrder: 18,
  },
  {
    name: "finance-document-writer",
    displayName: "Deck/Note Writer",
    description: "Turns approved analysis into draft decks, memos, and workpapers for human review",
    icon: "📝",
    color: "#db2777",
    capabilities: ["write", "document", "research"],
    autonomyLevel: "specialist",
    isSystem: true,
    isActive: true,
    sortOrder: 19,
  },
  {
    name: "finance-reviewer",
    displayName: "Reviewer/Critic",
    description:
      "Reviews assumptions, source support, math checks, presentation quality, and guardrail compliance",
    icon: "✅",
    color: "#f59e0b",
    capabilities: ["review", "analyze", "research"],
    toolRestrictions: { deniedTools: ["group:write", "delete_file"] },
    autonomyLevel: "specialist",
    isSystem: true,
    isActive: true,
    sortOrder: 20,
  },
  {
    name: "finance-controller",
    displayName: "Resolver/Controller",
    description:
      "Reconciles exceptions, traces breaks, prepares variance narratives, and keeps postings human-approved",
    icon: "🧾",
    color: "#475569",
    capabilities: ["analyze", "review", "document"],
    autonomyLevel: "specialist",
    isSystem: true,
    isActive: true,
    sortOrder: 21,
  },
];

// ============ Heartbeat cognitive offload ============

/**
 * Cognitive offload category - types of mental work a proactive agent absorbs
 * so the human can stay in flow.
 */
export type CognitiveOffloadCategory =
  | "context-switching" // Keeping track of multiple threads/projects
  | "status-reporting" // Standup summaries, progress updates, dashboards
  | "information-triage" // Filtering noise from signal (emails, Slack, PRs)
  | "decision-preparation" // Assembling data for decisions (not making them)
  | "documentation" // Maintaining docs, meeting notes, runbooks
  | "review-preparation" // Pre-screening code, designs, proposals
  | "dependency-tracking" // Cross-team blockers, library updates, deadlines
  | "compliance-checks" // Standards adherence, process gates, audit prep
  | "knowledge-curation" // Organizing learnings, best practices, FAQs
  | "routine-automation"; // Recurring chores (triage, labels, assignments)

/**
 * A proactive task the digital twin performs on heartbeat wake-ups
 */
export interface ProactiveTaskDefinition {
  id: string;
  name: string;
  description: string;
  category: CognitiveOffloadCategory;
  promptTemplate: string;
  frequencyMinutes: number;
  executionMode?: "pulse_only" | "dispatch" | "cron_handoff";
  minSignalStrength?: number;
  priority: number; // Lower = higher priority (1-10)
  enabled: boolean;
}

// ============ Mission Control Types ============

/**
 * Task subscription for auto-notifications
 * Agents subscribed to a task receive updates when new comments/activities occur
 */
export interface TaskSubscription {
  id: string;
  taskId: string;
  agentRoleId: string;
  subscriptionReason: "assigned" | "mentioned" | "commented" | "manual";
  subscribedAt: number;
}

export type CronSchedule =
  | { kind: "at"; atMs: number }
  /** endAtMs: a repeating schedule's last moment; no run starts after it. */
  | { kind: "every"; everyMs: number; anchorMs?: number; endAtMs?: number }
  | { kind: "cron"; expr: string; tz?: string; endAtMs?: number };

/**
 * Result from a heartbeat check
 */
export interface HeartbeatResult {
  agentRoleId: string;
  status: "ok" | "work_done" | "error";
  runId?: string;
  runType?: HeartbeatRunType;
  pendingMentions: number;
  assignedTasks: number;
  relevantActivities: number;
  maintenanceChecks?: number;
  maintenanceWorkspaceId?: string;
  silent?: boolean;
  taskCreated?: string; // ID of task created if work was done
  triggerReason?: string;
  loopType?: CompanyLoopType;
  outputType?: CompanyOutputType;
  expectedOutputType?: CompanyOutputType;
  valueReason?: string;
  reviewRequired?: boolean;
  reviewReason?: CompanyReviewReason;
  evidenceRefs?: CompanyEvidenceRef[];
  companyPriority?: CompanyPriority;
  decisionMode?: HeartbeatDecisionMode;
  signalFamily?: HeartbeatSignalFamily;
  confidence?: number;
  interruptionRisk?: number;
  workspaceScope?: HeartbeatWorkspaceScope;
  pulseOutcome?: HeartbeatPulseResultKind;
  dispatchKind?: HeartbeatDispatchKind;
  deferred?: boolean;
  deferredReason?: string;
  compressedSignalCount?: number;
  signalCount?: number;
  dueProactiveCount?: number;
  checklistDueCount?: number;
  reflectionRunId?: string;
  reflectionOutcome?: string;
  /** Past-due commitments the pulse's commitment sweep closed. */
  commitmentsExpired?: number;
  cooldownUntil?: number;
  dispatchesToday?: number;
  maxDispatchesPerDay?: number;
  evidenceRefsV3?: string[];
  error?: string;
}

export type HeartbeatDecisionMode = "silent" | "inbox_suggestion" | "task_creation" | "nudge";

export type HeartbeatSignalFamily =
  | "urgent_interrupt"
  | "focus_state"
  | "open_loop_pressure"
  | "correction_learning"
  | "memory_drift"
  | "cross_workspace_patterns"
  | "suggestion_aging"
  | "awareness_signal"
  | "maintenance"
  | "mentions"
  | "assigned_tasks";

export type HeartbeatWorkspaceScope = "single" | "all";

export interface HeartbeatSignal {
  id: string;
  agentRoleId: string;
  workspaceId?: string;
  agentScope: "agent" | "workspace";
  workspaceScope: HeartbeatWorkspaceScope;
  signalFamily: HeartbeatSignalFamily;
  source: HeartbeatSignalSource;
  fingerprint: string;
  urgency: HeartbeatSignalUrgency;
  confidence: number;
  expiresAt: number;
  evidenceRefs?: string[];
  mergedCount: number;
  firstSeenAt: number;
  lastSeenAt: number;
  reason?: string;
  payload?: Record<string, unknown>;
}

export interface HeartbeatDeferredState {
  active: boolean;
  reason?: string;
  summary?: string;
  deferredAt?: number;
  resumeAfterAt?: number;
  compressedSignalCount: number;
}

/**
 * Heartbeat configuration for an agent
 */
export interface HeartbeatConfig {
  heartbeatEnabled?: boolean;
  heartbeatIntervalMinutes?: number;
  heartbeatStaggerOffset?: number;
  pulseEveryMinutes?: number;
  dispatchCooldownMinutes?: number;
  maxDispatchesPerDay?: number;
  heartbeatProfile?: HeartbeatProfile;
  activeHours?: HeartbeatActiveHours | null;
}

/**
 * Heartbeat event emitted during heartbeat execution
 */
export interface HeartbeatEvent {
  type:
    | "started"
    | "completed"
    | "error"
    | "work_found"
    | "no_work"
    | "wake_queued"
    | "wake_coalesced"
    | "wake_queue_saturated"
    | "wake_immediate_deferred"
    | "signal_received"
    | "signal_merged"
    | "pulse_started"
    | "pulse_completed"
    | "pulse_deferred"
    | "dispatch_started"
    | "dispatch_completed"
    | "dispatch_skipped";
  agentRoleId: string;
  agentName: string;
  timestamp: number;
  result?: HeartbeatResult;
  error?: string;
  wake?: {
    source: "hook" | "cron" | "api" | "manual";
    mode: "now" | "next-heartbeat";
    text: string;
    deferredMs?: number;
    reason?: "ready" | "drain";
  };
  runId?: string;
  runType?: HeartbeatRunType;
  dispatchKind?: HeartbeatDispatchKind;
  deferred?: HeartbeatDeferredState;
  signal?: HeartbeatSignal;
}

/**
 * Board column for task organization (Kanban)
 */
export type BoardColumn = "backlog" | "todo" | "in_progress" | "review" | "done";

/**
 * Board column definitions for UI
 */
export const BOARD_COLUMNS: {
  id: BoardColumn;
  label: string;
  color: string;
}[] = [
  { id: "backlog", label: "Backlog", color: "#6b7280" },
  { id: "todo", label: "To Do", color: "#3b82f6" },
  { id: "in_progress", label: "In Progress", color: "#f59e0b" },
  { id: "review", label: "Review", color: "#8b5cf6" },
  { id: "done", label: "Done", color: "#10b981" },
];

/**
 * Task label for organization
 */
export interface TaskLabel {
  id: string;
  workspaceId: string;
  name: string;
  color: string;
  createdAt: number;
}

/**
 * Request to create a new task label
 */
export interface CreateTaskLabelRequest {
  workspaceId: string;
  name: string;
  color?: string;
}

/**
 * Request to update a task label
 */
export interface UpdateTaskLabelRequest {
  name?: string;
  color?: string;
}

/**
 * Query parameters for listing task labels
 */
export interface TaskLabelListQuery {
  workspaceId: string;
}

// ============ Agent Working State Types ============

/**
 * State type for agent working state
 */
export type WorkingStateType = "context" | "progress" | "notes" | "plan";

/**
 * Agent working state for context persistence
 */
export interface AgentWorkingState {
  id: string;
  agentRoleId: string;
  workspaceId: string;
  taskId?: string;
  stateType: WorkingStateType;
  content: string;
  fileReferences?: string[];
  isCurrent: boolean;
  createdAt: number;
  updatedAt: number;
}

/**
 * Request to create or update agent working state
 */
export interface UpdateWorkingStateRequest {
  agentRoleId: string;
  workspaceId: string;
  taskId?: string;
  stateType: WorkingStateType;
  content: string;
  fileReferences?: string[];
}

/**
 * Query to get agent working state
 */
export interface WorkingStateQuery {
  agentRoleId: string;
  workspaceId: string;
  taskId?: string;
  stateType?: WorkingStateType;
}

/**
 * Query to get working state history
 */
export interface WorkingStateHistoryQuery {
  agentRoleId: string;
  workspaceId: string;
  limit?: number;
  offset?: number;
}

// ============ Activity Feed Types ============

/**
 * Actor type for activity feed entries
 */
export type ActivityActorType = "agent" | "user" | "system";

/**
 * Type of activity in the feed
 */
export type ActivityType =
  | "task_created"
  | "task_started"
  | "task_completed"
  | "task_failed"
  | "task_paused"
  | "task_resumed"
  | "comment"
  | "file_created"
  | "file_modified"
  | "file_deleted"
  | "command_executed"
  | "tool_used"
  | "mention"
  | "agent_assigned"
  | "error"
  | "info";

/**
 * Activity feed entry
 */
export interface Activity {
  id: string;
  workspaceId: string;
  taskId?: string;
  agentRoleId?: string;
  actorType: ActivityActorType;
  activityType: ActivityType;
  title: string;
  description?: string;
  metadata?: Record<string, unknown>;
  isRead: boolean;
  isPinned: boolean;
  createdAt: number;
}

/**
 * Request to create a new activity
 */
export interface CreateActivityRequest {
  workspaceId: string;
  taskId?: string;
  agentRoleId?: string;
  actorType: ActivityActorType;
  activityType: ActivityType;
  title: string;
  description?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Activity list query parameters
 */
export interface ActivityListQuery {
  workspaceId: string;
  taskId?: string;
  agentRoleId?: string;
  activityType?: ActivityType | ActivityType[];
  actorType?: ActivityActorType;
  isRead?: boolean;
  isPinned?: boolean;
  limit?: number;
  offset?: number;
}

// ============ @Mention System Types ============

/**
 * Type of mention/request between agents
 */
export type MentionType = "request" | "handoff" | "review" | "fyi";

/**
 * Status of a mention
 */
export type MentionStatus = "pending" | "acknowledged" | "completed" | "dismissed";

/**
 * An @mention from one agent to another
 */
export interface AgentMention {
  id: string;
  workspaceId: string;
  taskId: string;
  fromAgentRoleId?: string;
  toAgentRoleId: string;
  mentionType: MentionType;
  context?: string;
  status: MentionStatus;
  createdAt: number;
  acknowledgedAt?: number;
  completedAt?: number;
}

/**
 * Request to create a new mention
 */
export interface CreateMentionRequest {
  workspaceId: string;
  taskId: string;
  fromAgentRoleId?: string;
  toAgentRoleId: string;
  mentionType: MentionType;
  context?: string;
}

/**
 * Query parameters for listing mentions
 */
export interface MentionListQuery {
  workspaceId?: string;
  taskId?: string;
  toAgentRoleId?: string;
  fromAgentRoleId?: string;
  status?: MentionStatus | MentionStatus[];
  limit?: number;
  offset?: number;
}

// ─── Proactive Suggestions ──────────────────────────────────────

export type SuggestionType =
  | "follow_up"
  | "recurring_pattern"
  | "goal_aligned"
  | "insight"
  | "reverse_prompt";

export interface ProactiveSuggestion {
  id: string;
  type: SuggestionType;
  title: string;
  description: string;
  actionPrompt?: string;
  sourceTaskId?: string;
  sourceEntity?: string;
  /** The user's thumbs on it from Today, when there is one. */
  userRating?: "up" | "down";
  confidence: number;
  suggestionClass?:
    | "focus_support"
    | "open_loop"
    | "correction"
    | "memory"
    | "cross_workspace"
    | "aging"
    | "urgent"
    | "general";
  urgency?: "low" | "medium" | "high";
  learningSignalIds?: string[];
  workspaceScope?: HeartbeatWorkspaceScope;
  workspaceId?: string;
  sourceSignals?: string[];
  recommendedDelivery?: "briefing" | "inbox" | "nudge";
  companionStyle?: "email" | "note";
  /** Normalized entity the suggestion is about; proposals for the same entity merge (SuggestionSink). */
  entityKey?: string;
  /** Producers that proposed this suggestion (heartbeat, autonomy, awareness, ...). */
  sources?: string[];
  snoozedUntil?: number;
  createdAt: number;
  expiresAt: number;
  dismissed: boolean;
  actedOn: boolean;
}

// IPC Channel names
/** Adds a remote MCP server that signs in with OAuth 2.1 (Workday preset or custom). */
export interface RemoteOAuthServerRequest {
  name: string;
  kind: "workday" | "custom";
  region?: string;
  tenant?: string;
  url?: string;
  authorizationUrl?: string;
  tokenUrl?: string;
  grant: "authorization_code" | "jwt_bearer";
  /** Left out for a custom server that lets the app find its own client. */
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
  scopes?: string[];
  resource?: string;
  jwtSubject?: string;
  jwtKeyId?: string;
  privateKey?: string;
}

/**
 * Edits a Remote (OAuth) server. A blank clientSecret or privateKey keeps the stored
 * value; changing the identity, endpoints or client signs the server out.
 */
export interface RemoteOAuthServerUpdateRequest {
  serverId: string;
  server: RemoteOAuthServerRequest;
}

/** A cancelled or replaced sign-in resolves with status "cancelled"; it is not an error. */
export type RemoteOAuthAuthorizeResult =
  | { status: "signed_in"; expiresAt?: number; grant: "authorization_code" | "jwt_bearer" }
  | { status: "cancelled"; reason: "cancelled" | "superseded" };

/**
 * The Workday admin API client a Workday preset server uses for in-app agent setup
 * (docs/remote-mcp-oauth.md). A blank or masked clientSecret keeps the stored one;
 * servicesHost defaults to the tenant host's first label plus "-services1".
 */
export interface WorkdayAdminConnectionRequest {
  serverId: string;
  tenantHost: string;
  servicesHost?: string;
  clientId: string;
  clientSecret?: string;
  usePkce?: boolean;
}

/** The saved admin connection as the renderer sees it: never the secret or a token. */
export interface WorkdayAdminConnectionSummary {
  tenant: string;
  tenantHost: string;
  servicesHost: string;
  clientId: string;
  hasClientSecret: boolean;
  usePkce: boolean;
  signedIn: boolean;
}

/** A cancelled or replaced admin sign-in resolves with status "cancelled"; it is not an error. */
export type WorkdayAdminSignInResult =
  | { status: "signed_in"; expiresAt?: number }
  | { status: "cancelled"; reason: "cancelled" | "superseded" };

export type WorkdayAgentExecutionMode = "Delegate" | "Ambient";

/** A Workday tool (agent resource) granted to a skill: its name and 32-hex WID. */
export interface WorkdayAgentTool {
  toolName: string;
  wid: string;
  description: string;
}

export interface WorkdayAgentSkill {
  id: string;
  name: string;
  description: string;
  executionMode: WorkdayAgentExecutionMode;
  tools: WorkdayAgentTool[];
}

/** An editable Workday external agent definition (ASOR agentDefinition). */
export interface WorkdayAgentModel {
  /** Workday's ID of a saved definition; read-only, saves upsert by name and version. */
  id?: string;
  name: string;
  description: string;
  version: string;
  url?: string;
  documentationUrl?: string;
  skills: WorkdayAgentSkill[];
}

export type WorkdayAgentListResult =
  | { status: "signed_out" }
  | { status: "ok"; total: number; agents: WorkdayAgentModel[] };

/** A row of Workday's agent resource catalog. MCP tools have snake_case names. */
export interface WorkdayAgentResource {
  wid: string;
  toolName: string;
  kind: "mcp" | "operation";
  /** Workday's description of the tool, when the catalog returns one. */
  description?: string;
}

export interface WorkdayAgentSearchRequest {
  serverId: string;
  query: string;
  /** Include SOAP and REST operations; MCP tools only when false or absent. */
  includeOperations?: boolean;
}

export interface WorkdayAgentSearchResult {
  resources: WorkdayAgentResource[];
  /** Rows Workday returned before the MCP-only filter. */
  matched: number;
}

export interface WorkdayAgentSaveRequest {
  serverId: string;
  agent: WorkdayAgentModel;
}

/** A save posts nothing while any tool's WID cannot be found in the tenant's catalog. */
export type WorkdayAgentSaveResult =
  | { status: "saved"; id?: string; name: string; skills: string[]; toolCount: number }
  | {
      status: "missing_tools";
      missing: Array<{ toolName: string; wid: string; reason: "not_found" | "name_mismatch" }>;
    };

export const IPC_CHANNELS = {
  // Task operations
  TASK_CREATE: "task:create",
  TASK_GET: "task:get",
  TASK_LIST: "task:list",
  TASK_LIST_SIDEBAR: "task:listSidebar",
  BOT_WORK_LIST: "bot:work:list",
  BOT_METRICS_SUMMARY: "bot:metrics:summary",
  BOT_CAPABILITIES_GET: "bot:capabilities:get",
  BOT_NOTIFICATION_ROUTE_GET: "bot:notification:route:get",
  BOT_NOTIFICATION_ROUTE_UPDATE: "bot:notification:route:update",
  BOT_NOTIFICATION_RETRY: "bot:notification:retry",
  BOT_NOTIFICATION_RECEIPTS: "bot:notification:receipts",
  BOT_WORK_RESULT: "bot:work:result",
  BOT_RESPONSIBILITY_ACTIVATE: "bot:responsibility:activate",
  BOT_WORK_STOP: "bot:work:stop",
  BOT_WORK_CONTROL_GET: "bot:work:control:get",
  BOT_WORK_CONTROL_STATE: "bot:work:control:state",
  BOT_RESPONSIBILITY_FUTURE_RUNS: "bot:responsibility:futureRuns",
  BOT_RESPONSIBILITY_PAUSE: "bot:responsibility:pause",
  BOT_RESPONSIBILITY_RUN: "bot:responsibility:run",
  BOT_RESPONSIBILITY_LIST: "bot:responsibility:list",
  BOT_RESPONSIBILITY_ENGINES: "bot:responsibility:engines",
  BOT_RESPONSIBILITY_PREVIEW: "bot:responsibility:preview",
  BOT_RESPONSIBILITY_CREATE: "bot:responsibility:create",
  BOT_RESPONSIBILITY_REVISE: "bot:responsibility:revise",

  BOT_CONVERSATIONS_LIST: "bot:conversationsList",
  BOT_MESSAGES_PAGE: "bot:messagesPage",
  BOT_CONVERSATION_REOPEN: "bot:conversationReopen",
  COMPOSER_DRAFT_GET: "composerDraft:get",
  COMPOSER_DRAFT_UPSERT: "composerDraft:upsert",
  COMPOSER_DRAFT_CLEAR: "composerDraft:clear",
  COMPOSER_DRAFT_REKEY: "composerDraft:rekey",
  COMPOSER_DRAFT_ATTACHMENT_PUT: "composerDraftAttachment:put",
  COMPOSER_DRAFT_ATTACHMENT_RESOLVE: "composerDraftAttachment:resolve",
  COMPOSER_DRAFT_ATTACHMENT_RELEASE: "composerDraftAttachment:release",
  TASK_TIMELINE_PAGE: "task:timelinePage",
  TASK_EVENT_DETAIL: "task:eventDetail",
  TASK_EARLIER_TOOL_USAGE: "task:earlierToolUsage",
  SESSION_PROGRESS_GET: "session:progressGet",
  WORK_SESSION_ROLLOUT_GET: "workSession:rolloutGet",
  WORK_SESSION_ROLLOUT_UPDATE: "workSession:rolloutUpdate",
  WORK_SESSION_METRICS_LIST: "workSession:metricsList",
  WORK_SESSION_LEASES_LIST: "workSession:leasesList",
  WORK_SESSION_PROJECTION_GET: "workSession:projectionGet",
  WORK_SESSION_REPLAY_EVALUATE: "workSession:replayEvaluate",
  TASK_PIN: "task:pin",
  TASK_CANCEL: "task:cancel",
  TASK_DISCARD_INTERRUPTED: "task:discardInterrupted",
  TASK_WRAP_UP: "task:wrapUp",
  TASK_PAUSE: "task:pause",
  TASK_RESUME: "task:resume",
  TASK_RECOVER_RUN: "task:recoverRun",
  TASK_FORK_SESSION: "task:forkSession",
  // Suggested tasks the agent proposed (task-proposals.ts)
  TASK_PROPOSAL_LIST: "taskProposal:list",
  TASK_PROPOSAL_START: "taskProposal:start",
  TASK_PROPOSAL_START_ALL: "taskProposal:startAll",
  TASK_PROPOSAL_DO_HERE: "taskProposal:doHere",
  TASK_PROPOSAL_DISMISS: "taskProposal:dismiss",
  // Skill drafts offered in a conversation (docs/skill-suggestions.md)
  SKILL_DRAFT_LIST: "skillDraft:list",
  SKILL_DRAFT_SAVE: "skillDraft:save",
  SKILL_DRAFT_DECLINE: "skillDraft:decline",
  TASK_RENAME: "task:rename",
  TASK_ARCHIVE: "task:archive",
  TASK_UNARCHIVE: "task:unarchive",
  TASK_ARCHIVE_WORKSPACE_SESSIONS: "task:archiveWorkspaceSessions",
  TASK_DELETE: "task:delete",
  DIALOG_SELECT_FOLDER: "dialog:selectFolder",
  DIALOG_SELECT_FILES: "dialog:selectFiles",
  WINDOW_MINIMIZE: "window:minimize",
  WINDOW_MAXIMIZE: "window:maximize",
  WINDOW_CLOSE: "window:close",
  RENDERER_PERF_LOG: "renderer:perfLog",
  FILE_OPEN: "file:open",
  FILE_OPEN_WITH_APP: "file:openWithApp",
  FILE_SHOW_IN_FINDER: "file:showInFinder",
  FILE_READ_FOR_VIEWER: "file:readForViewer",
  FILE_UPDATE_SPREADSHEET: "file:updateSpreadsheet",
  FILE_UPDATE_DOCUMENT: "file:updateDocument",
  TERMINAL_TAB_LIST: "terminalTab:list",
  TERMINAL_TAB_CREATE: "terminalTab:create",
  TERMINAL_TAB_RUN: "terminalTab:run",
  TERMINAL_TAB_WRITE: "terminalTab:write",
  TERMINAL_TAB_RESIZE: "terminalTab:resize",
  TERMINAL_TAB_STOP: "terminalTab:stop",
  TERMINAL_TAB_CLOSE: "terminalTab:close",
  TERMINAL_TAB_OUTPUT: "terminalTab:output",
  TERMINAL_BLOCK_RUN: "terminalBlock:run",
  TERMINAL_BLOCK_STOP: "terminalBlock:stop",
  TERMINAL_BLOCK_OUTPUT: "terminalBlock:output",
  AGENT_TERMINAL_LIST: "agentTerminal:list",
  AGENT_TERMINAL_READ: "agentTerminal:read",
  AGENT_TERMINAL_STOP: "agentTerminal:stop",
  AGENT_TERMINAL_CLOSE: "agentTerminal:close",
  AGENT_TERMINAL_EVENT: "agentTerminal:event",
  SPREADSHEET_OPEN_WORKBOOK: "spreadsheet:openWorkbook",
  SPREADSHEET_APPLY_PATCHES: "spreadsheet:applyPatches",
  SPREADSHEET_SAVE_WORKBOOK: "spreadsheet:saveWorkbook",
  SPREADSHEET_CLOSE_WORKBOOK: "spreadsheet:closeWorkbook",
  BROWSER_IMPORT_DETECT: "browserImport:detect",
  BROWSER_IMPORT_PREPARE: "browserImport:prepare",
  BROWSER_IMPORT_COMMIT: "browserImport:commit",
  BROWSER_IMPORT_CANCEL: "browserImport:cancel",
  BROWSER_IMPORT_DELETE_FILE: "browserImport:deleteFile",
  BROWSER_VAULT_LIST: "browserVault:list",
  BROWSER_VAULT_FOR_PAGE: "browserVault:forPage",
  BROWSER_VAULT_REMOVE: "browserVault:remove",
  BROWSER_VAULT_CLEAR: "browserVault:clear",
  BROWSER_VAULT_FILL: "browserVault:fill",
  BROWSER_WORKBENCH_REGISTER: "browserWorkbench:register",
  BROWSER_WORKBENCH_UNREGISTER: "browserWorkbench:unregister",
  BROWSER_WORKBENCH_STATUS: "browserWorkbench:status",
  BROWSER_WORKBENCH_SCREENSHOT: "browserWorkbench:screenshot",
  BROWSER_WORKBENCH_INSPECT_POINT: "browserWorkbench:inspectPoint",
  BROWSER_WORKBENCH_RESOLVE_ANNOTATION_TARGETS: "browserWorkbench:resolveAnnotationTargets",
  BROWSER_WORKBENCH_OPEN_REQUEST: "browserWorkbench:openRequest",
  BROWSER_WORKBENCH_CURSOR: "browserWorkbench:cursor",
  BROWSER_WORKBENCH_VIEWPORT: "browserWorkbench:viewport",
  BROWSER_WORKBENCH_TAB_ACTIVATE: "browserWorkbench:tabActivate",
  BROWSER_WORKBENCH_TAB_CLOSE_CHECK: "browserWorkbench:tabCloseCheck",
  BROWSER_WORKBENCH_PAGE_DIALOG: "browserWorkbench:pageDialog",
  BROWSER_WORKBENCH_SCREEN_SHARE_REQUEST: "browserWorkbench:screenShareRequest",
  BROWSER_WORKBENCH_SCREEN_SHARE_RESPOND: "browserWorkbench:screenShareRespond",
  BROWSER_WORKBENCH_SCREEN_SHARE_LIST: "browserWorkbench:screenShareList",
  BROWSER_WORKBENCH_PAGE_DIALOG_RESPOND: "browserWorkbench:pageDialogRespond",
  // Native tab views (Settings > Browser > Browser engine: native)
  BROWSER_TAB_VIEW_OPEN: "browserTabView:open",
  BROWSER_TAB_VIEW_LOAD: "browserTabView:load",
  BROWSER_TAB_VIEW_COMMAND: "browserTabView:command",
  BROWSER_TAB_VIEW_LAYOUT: "browserTabView:layout",
  BROWSER_TAB_VIEW_CAPTURE: "browserTabView:capture",
  BROWSER_TAB_VIEW_CLOSE: "browserTabView:close",
  BROWSER_TAB_VIEW_EVENT: "browserTabView:event",
  BROWSER_WORKBENCH_TAB_COMMAND: "browserWorkbench:tabCommand",
  BROWSER_WORKBENCH_USER_NAVIGATE: "browserWorkbench:userNavigate",
  BROWSER_WORKBENCH_NAVIGATION_BLOCKED: "browserWorkbench:navigationBlocked",
  BROWSER_WORKBENCH_PERMISSION_REQUEST: "browserWorkbench:permissionRequest",
  BROWSER_WORKBENCH_PERMISSION_RESPOND: "browserWorkbench:permissionRespond",
  BROWSER_WORKBENCH_PERMISSION_LIST: "browserWorkbench:permissionList",
  BROWSER_WORKBENCH_SHORTCUT: "browserWorkbench:shortcut",
  BROWSER_WORKBENCH_CONTEXT_ACTION: "browserWorkbench:contextAction",
  BROWSER_WORKBENCH_FOCUS: "browserWorkbench:focus",
  BROWSER_WORKBENCH_DIAGNOSTICS_GET: "browserWorkbench:diagnosticsGet",
  BROWSER_WORKBENCH_TRACE: "browserWorkbench:trace",
  BROWSER_WORKBENCH_SNAPSHOT_GET: "browserWorkbench:snapshotGet",
  BROWSER_WORKBENCH_TABS_LIST: "browserWorkbench:tabsList",
  BROWSER_WORKBENCH_DRIVING: "browserWorkbench:driving",
  BROWSER_WORKBENCH_INSPECT_AREA: "browserWorkbench:inspectArea",
  BROWSER_WORKBENCH_STYLE_PREVIEW: "browserWorkbench:stylePreview",
  BROWSER_WORKBENCH_SET_PAUSED: "browserWorkbench:setPaused",
  BROWSER_WORKBENCH_DOWNLOAD_EVENT: "browserWorkbench:downloadEvent",
  BROWSER_WORKBENCH_DOWNLOAD_ACTION: "browserWorkbench:downloadAction",
  BROWSER_WORKBENCH_DOWNLOAD_LIST: "browserWorkbench:downloadList",
  BROWSER_WORKBENCH_SIGN_IN_REQUIRED: "browserWorkbench:signInRequired",
  BROWSER_WORKBENCH_CLEAR_DATA: "browserWorkbench:clearData",
  BROWSER_SETTINGS_GET: "browserSettings:get",
  BROWSER_SETTINGS_SAVE: "browserSettings:save",
  AGENT_IDENTITY_DIRECTORY_GET: "agentIdentity:directoryGet",
  AGENT_IDENTITY_KEY_ROTATE: "agentIdentity:keyRotate",
  // Opt-in Camofox browser provider (a loopback server the user runs).
  CAMOFOX_SETTINGS_GET: "camofox:getSettings",
  CAMOFOX_SETTINGS_SAVE: "camofox:saveSettings",
  CAMOFOX_TEST_CONNECTION: "camofox:testConnection",
  CAMOFOX_COPY_START_COMMAND: "camofox:copyStartCommand",
  BROWSER_SITE_PERMISSIONS_LIST: "browserSettings:sitePermissionsList",
  BROWSER_SITE_PERMISSIONS_RESET: "browserSettings:sitePermissionsReset",
  BROWSER_SITE_PERMISSIONS_SET: "browserSettings:sitePermissionsSet",
  BROWSER_HISTORY_SEARCH: "browserHistory:search",
  BROWSER_HISTORY_LIST: "browserHistory:list",
  BROWSER_HISTORY_REMOVE: "browserHistory:remove",
  BROWSER_HISTORY_CLEAR: "browserHistory:clear",
  ANNOTATION_CREATE: "annotation:create",
  ANNOTATION_LIST: "annotation:list",
  ANNOTATION_UPDATE: "annotation:update",
  ANNOTATION_RESOLVE: "annotation:resolve",
  ANNOTATION_DISMISS: "annotation:dismiss",
  ANNOTATION_UNDO: "annotation:undo",
  // The files each turn changed, and putting a turn's files back
  TURN_CHANGES_LIST: "turnChanges:list",
  TURN_CHANGES_UNDO: "turnChanges:undo",
  TURN_CHANGES_FILE_DIFF: "turnChanges:fileDiff",
  TURN_CHANGES_REVERT_FILE: "turnChanges:revertFile",
  YOUTUBE_ASK_VIDEO: "youtube:askVideo",
  LLM_WIKI_GET_VAULT_SUMMARY: "llmWiki:getVaultSummary",
  FILE_IMPORT_TO_WORKSPACE: "file:importToWorkspace",
  FILE_IMPORT_DATA_TO_WORKSPACE: "file:importDataToWorkspace",
  DOCUMENT_OPEN_EDITOR_SESSION: "document:openEditorSession",
  DOCUMENT_START_EDIT_TASK: "document:startEditTask",
  SHELL_OPEN_EXTERNAL: "shell:openExternal",
  MAILBOX_GET_SYNC_STATUS: "mailbox:getSyncStatus",
  MAILBOX_CLIENT_STATE: "mailbox:clientState",
  MAILBOX_SYNC: "mailbox:sync",
  MAILBOX_LIST_THREADS: "mailbox:listThreads",
  MAILBOX_TRIAGE_COUNTS: "mailbox:triageCounts",
  MAILBOX_THREAD_TASK_GET: "mailbox:threadTaskGet",
  MAILBOX_THREAD_TASK_CREATE: "mailbox:threadTaskCreate",
  MAILBOX_GET_THREAD: "mailbox:getThread",
  MAILBOX_LIST_EVENTS: "mailbox:listEvents",
  MAILBOX_GET_DIGEST: "mailbox:getDigest",
  MAILBOX_SENDER_CLEANUP_DIGEST: "mailbox:senderCleanupDigest",
  MAILBOX_ASK: "mailbox:ask",
  MAILBOX_ASK_EVENT: "mailbox:askEvent",
  MAILBOX_ATTACHMENT_EXTRACT_TEXT: "mailbox:attachmentExtractText",
  MAILBOX_GET_DRAFT: "mailbox:getDraft",
  MAILBOX_CREATE_DRAFT: "mailbox:createDraft",
  MAILBOX_UPDATE_DRAFT: "mailbox:updateDraft",
  MAILBOX_SEND_DRAFT: "mailbox:sendDraft",
  MAILBOX_RETRY_ACTION: "mailbox:retryAction",
  MAILBOX_RESOLVE_SEND_OUTCOME: "mailbox:resolveSendOutcome",
  MAILBOX_DISCARD_COMPOSE_DRAFT: "mailbox:discardComposeDraft",
  MAILBOX_CANCEL_SEND: "mailbox:cancelSend",
  MAILBOX_SUMMARIZE_THREAD: "mailbox:summarizeThread",
  MAILBOX_GENERATE_DRAFT: "mailbox:generateDraft",
  MAILBOX_EXTRACT_COMMITMENTS: "mailbox:extractCommitments",
  MAILBOX_REVIEW_BULK_ACTION: "mailbox:reviewBulkAction",
  MAILBOX_SCHEDULE_REPLY: "mailbox:scheduleReply",
  MAILBOX_RESEARCH_CONTACT: "mailbox:researchContact",
  MAILBOX_APPLY_ACTION: "mailbox:applyAction",
  MAILBOX_UPDATE_COMMITMENT_STATE: "mailbox:updateCommitmentState",
  MAILBOX_UPDATE_COMMITMENT_DETAILS: "mailbox:updateCommitmentDetails",
  MAILBOX_RECLASSIFY_THREAD: "mailbox:reclassifyThread",
  MAILBOX_RECLASSIFY_ACCOUNT: "mailbox:reclassifyAccount",
  MAILBOX_MC_HANDOFF_PREVIEW: "mailbox:missionControlHandoffPreview",
  MAILBOX_MC_HANDOFF_CREATE: "mailbox:missionControlHandoffCreate",
  MAILBOX_MC_HANDOFF_LIST: "mailbox:missionControlHandoffList",
  MAILBOX_SNIPPETS_LIST: "mailbox:snippetsList",
  MAILBOX_SNIPPET_UPSERT: "mailbox:snippetUpsert",
  MAILBOX_SNIPPET_DELETE: "mailbox:snippetDelete",
  MAILBOX_SAVED_VIEWS_LIST: "mailbox:savedViewsList",
  MAILBOX_SAVED_VIEW_CREATE: "mailbox:savedViewCreate",
  MAILBOX_SAVED_VIEW_DELETE: "mailbox:savedViewDelete",
  MAILBOX_SAVED_VIEW_PREVIEW_SIMILAR: "mailbox:savedViewPreviewSimilar",
  MAILBOX_QUICK_REPLY_SUGGESTIONS: "mailbox:quickReplySuggestions",
  MAILBOX_IDENTITY_LIST: "mailbox:identityList",
  MAILBOX_IDENTITY_SEARCH: "mailbox:identitySearch",
  MAILBOX_IDENTITY_LINK: "mailbox:identityLink",
  MAILBOX_IDENTITY_CANDIDATES: "mailbox:identityCandidates",
  MAILBOX_IDENTITY_CONFIRM: "mailbox:identityConfirm",
  MAILBOX_IDENTITY_REJECT: "mailbox:identityReject",
  MAILBOX_IDENTITY_UNLINK: "mailbox:identityUnlink",
  MAILBOX_IDENTITY_COVERAGE: "mailbox:identityCoverage",
  MAILBOX_REPLY_VIA_CHANNEL: "mailbox:replyViaChannel",
  MAILBOX_EVENT: "mailbox:event",

  // Sub-Agent / Parallel Agent operations
  AGENT_GET_CHILDREN: "agent:getChildren", // Get child tasks for a parent
  AGENT_GET_STATUS: "agent:getStatus", // Get status of spawned agents

  // Agent Role / Squad operations
  AGENT_ROLE_LIST: "agentRole:list",
  AGENT_ROLE_GET: "agentRole:get",
  AGENT_ROLE_CREATE: "agentRole:create",
  AGENT_ROLE_UPDATE: "agentRole:update",
  AGENT_ROLE_DELETE: "agentRole:delete",
  AGENT_ROLE_ASSIGN_TO_TASK: "agentRole:assignToTask",
  BOT_NOTIFICATION_GET: "bot:notificationGet",
  BOT_NOTIFICATION_UPDATE: "bot:notificationUpdate",

  // Activity Feed
  ACTIVITY_LIST: "activity:list",
  ACTIVITY_CREATE: "activity:create",
  ACTIVITY_MARK_READ: "activity:markRead",
  ACTIVITY_MARK_ALL_READ: "activity:markAllRead",
  ACTIVITY_PIN: "activity:pin",
  ACTIVITY_DELETE: "activity:delete",
  ACTIVITY_EVENT: "activity:event",

  // @Mention System
  MENTION_CREATE: "mention:create",
  MENTION_LIST: "mention:list",
  MENTION_ACKNOWLEDGE: "mention:acknowledge",
  MENTION_COMPLETE: "mention:complete",
  MENTION_DISMISS: "mention:dismiss",
  MENTION_EVENT: "mention:event",

  // Mission Control - Heartbeat System
  HEARTBEAT_TRIGGER: "heartbeat:trigger",
  HEARTBEAT_GET_ALL_STATUS: "heartbeat:getAllStatus",
  HEARTBEAT_EVENT: "heartbeat:event",
  AUTOMATION_PROFILE_LIST: "automationProfile:list",
  CORE_FAILURE_LIST: "coreFailure:list",
  CORE_FAILURE_CLUSTER_LIST: "coreFailure:listClusters",
  CORE_EVAL_CASE_LIST: "coreEval:listCases",
  CORE_EXPERIMENT_LIST: "coreExperiment:list",
  CORE_LEARNINGS_LIST: "coreLearnings:list",
  MISSION_CONTROL_LIST_ITEMS: "missionControl:listItems",
  MISSION_CONTROL_GET_ITEM_EVIDENCE: "missionControl:getItemEvidence",
  MISSION_CONTROL_REFRESH: "missionControl:refresh",

  // Mission Control - Company Ops / Planner
  MC_COMPANY_LIST: "missionControl:companyList",
  MC_COMMAND_CENTER_SUMMARY: "missionControl:commandCenterSummary",
  // Lifecycle hygiene (WP9): list candidates, retire, keep, and edit owner/dependencies/evidence
  LIFECYCLE_HYGIENE_REPORT: "lifecycle:hygieneReport",
  LIFECYCLE_RETIRE: "lifecycle:retire",
  LIFECYCLE_KEEP: "lifecycle:keep",
  LIFECYCLE_SET_META: "lifecycle:setMeta",
  MC_GOAL_LIST: "missionControl:goalList",
  MC_PROJECT_LIST: "missionControl:projectList",
  MC_PROJECT_CREATE: "missionControl:projectCreate",
  MC_ISSUE_LIST: "missionControl:issueList",
  MC_ISSUE_COMMENT_LIST: "missionControl:issueCommentList",
  MC_RUN_LIST: "missionControl:runList",
  MC_RUN_EVENT_LIST: "missionControl:runEventList",
  MC_PLANNER_GET_CONFIG: "missionControl:plannerGetConfig",
  MC_PLANNER_UPDATE_CONFIG: "missionControl:plannerUpdateConfig",
  MC_PLANNER_RUN: "missionControl:plannerRun",
  MC_PLANNER_LIST_RUNS: "missionControl:plannerListRuns",
  MC_AUTOMATION_OUTCOME_RETRY: "missionControl:automationOutcomeRetry",

  // Eval Suites / Runs (Reliability Flywheel)

  // Mission Control - Agent Teams
  TEAM_LIST: "team:list",
  TEAM_CREATE: "team:create",
  TEAM_UPDATE: "team:update",
  TEAM_DELETE: "team:delete",
  TEAM_MEMBER_ADD: "teamMember:add",
  TEAM_MEMBER_LIST: "teamMember:list",
  TEAM_MEMBER_UPDATE: "teamMember:update",
  TEAM_MEMBER_REMOVE: "teamMember:remove",
  TEAM_MEMBER_REORDER: "teamMember:reorder",
  TEAM_RUN_CREATE: "teamRun:create",
  TEAM_RUN_LIST: "teamRun:list",
  TEAM_RUN_CANCEL: "teamRun:cancel",
  TEAM_RUN_WRAP_UP: "teamRun:wrapUp",
  TEAM_RUN_PAUSE: "teamRun:pause",
  TEAM_RUN_RESUME: "teamRun:resume",
  TEAM_ITEM_LIST: "teamItem:list",
  TEAM_ITEM_CREATE: "teamItem:create",
  TEAM_ITEM_UPDATE: "teamItem:update",
  TEAM_ITEM_DELETE: "teamItem:delete",
  TEAM_ITEM_MOVE: "teamItem:move",
  TEAM_RUN_EVENT: "teamRun:event",

  // Collaborative Thoughts
  TEAM_THOUGHT_LIST: "teamThought:list",
  TEAM_THOUGHT_EVENT: "teamThought:event",
  TEAM_RUN_FIND_BY_ROOT_TASK: "teamRun:findByRootTask",

  // Mission Control - Persona Templates (Digital Twins)

  // Plugin Packs (Customize panel)
  PLUGIN_PACK_LIST: "pluginPack:list",
  PLUGIN_PACK_TOGGLE: "pluginPack:toggle",
  PLUGIN_PACK_GET_CONTEXT: "pluginPack:getContext",
  PLUGIN_PACK_TOGGLE_SKILL: "pluginPack:toggleSkill",
  INTEGRATION_MENTION_OPTIONS: "integrations:listMentionOptions",

  // Plugin Pack Distribution (scaffold, install, registry)
  PLUGIN_PACK_SCAFFOLD: "pluginPack:scaffold",
  PLUGIN_PACK_INSTALL_GIT: "pluginPack:installGit",
  PLUGIN_PACK_INSTALL_URL: "pluginPack:installUrl",
  PLUGIN_PACK_UNINSTALL: "pluginPack:uninstall",
  PLUGIN_PACK_REGISTRY_SEARCH: "pluginPack:registrySearch",
  PLUGIN_PACK_REGISTRY_CATEGORIES: "pluginPack:registryCategories",
  PLUGIN_PACK_CHECK_UPDATES: "pluginPack:checkUpdates",
  IMPORT_SECURITY_LIST_QUARANTINED: "importSecurity:listQuarantined",
  IMPORT_SECURITY_RETRY_QUARANTINED: "importSecurity:retryQuarantined",
  IMPORT_SECURITY_REMOVE_QUARANTINED: "importSecurity:removeQuarantined",

  // Admin Policies
  ADMIN_POLICIES_GET: "admin:policiesGet",
  ADMIN_POLICIES_UPDATE: "admin:policiesUpdate",
  AGENT_SECURITY_STATUS: "agentSecurity:status",
  AGENT_SECURITY_FINDINGS_LIST: "agentSecurity:findingsList",
  AGENT_SECURITY_FINDING_UPDATE: "agentSecurity:findingUpdate",
  AGENT_SECURITY_DIAGNOSTICS_LIST: "agentSecurity:diagnosticsList",
  AGENT_SECURITY_INVENTORY_LIST: "agentSecurity:inventoryList",
  AGENT_SECURITY_INVENTORY_REFRESH: "agentSecurity:inventoryRefresh",
  AGENT_SECURITY_SCAN: "agentSecurity:scan",
  AGENT_SECURITY_RULES_CHECK: "agentSecurity:rulesCheck",
  AGENT_SECURITY_HOOK_INSTALL: "agentSecurity:hookInstall",
  AGENT_SECURITY_HOOK_UNINSTALL: "agentSecurity:hookUninstall",
  SECURITY_FINDINGS_LOAD: "securityFindings:load",
  SECURITY_FINDINGS_SET_TRIAGE: "securityFindings:setTriage",

  // Workspace Kit (.cowork)
  KIT_GET_STATUS: "kit:getStatus",
  KIT_INIT: "kit:init",
  KIT_APPLY_ONBOARDING_PROFILE: "kit:applyOnboardingProfile",
  KIT_PROJECT_CREATE: "kit:projectCreate",
  KIT_OPEN_FILE: "kit:openFile",
  KIT_RESET_ADAPTIVE_STYLE: "kit:resetAdaptiveStyle",
  KIT_SUBMIT_MESSAGE_FEEDBACK: "kit:submitMessageFeedback",

  // Task Board (Kanban)
  MISSION_BOARD_CREATE_WORKFLOW: "missionBoard:createWorkflow",
  MISSION_BOARD_GET_WORKFLOW: "missionBoard:getWorkflow",
  MISSION_BOARD_CANCEL_WORKFLOW: "missionBoard:cancelWorkflow",

  // Workspace projects
  WORKSPACE_PROJECT_GET: "workspaceProject:get",
  WORKSPACE_PROJECT_ENABLE: "workspaceProject:enable",
  WORKSPACE_PROJECT_SAVE_PLAN: "workspaceProject:savePlan",
  WORKSPACE_PROJECT_START: "workspaceProject:start",
  WORKSPACE_PROJECT_STOP: "workspaceProject:stop",
  WORKSPACE_PROJECT_OVERVIEW: "workspaceProject:overview",
  WORKSPACE_PROJECT_PREVIEW: "workspaceProject:preview",
  WORKSPACE_PROJECT_ACCEPT: "workspaceProject:accept",
  TASK_MOVE_COLUMN: "task:moveColumn",
  TASK_SET_PRIORITY: "task:setPriority",
  TASK_SET_DUE_DATE: "task:setDueDate",
  TASK_SET_ESTIMATE: "task:setEstimate",
  TASK_ADD_LABEL: "task:addLabel",
  TASK_REMOVE_LABEL: "task:removeLabel",
  TASK_BOARD_EVENT: "taskBoard:event",

  // Task Labels
  TASK_LABEL_LIST: "taskLabel:list",

  // Context Policy (per-context security DM vs group)
  CONTEXT_POLICY_LIST: "contextPolicy:list",
  CONTEXT_POLICY_UPDATE: "contextPolicy:update",
  CHANNEL_SPECIALIZATION_LIST: "channelSpecialization:list",
  CHANNEL_SPECIALIZATION_CREATE: "channelSpecialization:create",
  CHANNEL_SPECIALIZATION_UPDATE: "channelSpecialization:update",
  CHANNEL_SPECIALIZATION_DELETE: "channelSpecialization:delete",

  // Task events (streaming and history)
  TASK_EVENT: "task:event",
  TASK_EVENTS: "task:events",
  TASK_TRACE_LIST: "taskTrace:list",
  TASK_TRACE_GET: "taskTrace:get",
  TASK_LEARNING_PROGRESS: "task:learningProgress",
  SESSION_CLEANUP_SETTINGS_GET: "sessionCleanup:getSettings",
  SESSION_CLEANUP_SETTINGS_SAVE: "sessionCleanup:saveSettings",
  SESSION_CLEANUP_RUN: "sessionCleanup:run",
  IMAGE_VERSIONS_LIST: "image:versions-list",
  LIFECYCLE_HOOKS_STATUS: "lifecycleHooks:status",
  LIFECYCLE_HOOKS_SET_APPROVAL: "lifecycleHooks:setApproval",
  TASK_PULL_REQUESTS: "task:pullRequests",
  TASK_PULL_REQUEST_STATUS: "task:pullRequestStatus",
  TASK_LEARNING_EVENT: "task:learningEvent",
  TASK_SEND_MESSAGE: "task:sendMessage",
  TASK_QUEUED_INPUTS: "task:queuedInputs",
  TASK_EDIT_QUEUED_INPUT: "task:editQueuedInput",
  TASK_DELETE_QUEUED_INPUT: "task:deleteQueuedInput",
  TASK_HOLD_QUEUED_INPUT: "task:holdQueuedInput",
  TASK_STEP_FEEDBACK: "task:stepFeedback", // Send feedback on an in-progress step
  TASK_SEND_STDIN: "task:sendStdin", // Send stdin input to running command
  TASK_KILL_COMMAND: "task:killCommand", // Kill running command (Ctrl+C)
  TASK_UPDATE_WORKSPACE: "task:updateWorkspace",
  TASK_SET_MODEL: "task:setModel",
  TASK_SET_CONNECTOR_OFF: "task:setConnectorOff",
  UNIFIED_RECALL_QUERY: "recall:query",
  LLM_ROUTING_STATUS: "llm:routingStatus",
  LLM_ROUTING_EVENT: "llm:routingEvent",

  // Workspace operations
  WORKSPACE_SELECT: "workspace:select",
  WORKSPACE_LIST: "workspace:list",
  WORKSPACE_CREATE: "workspace:create",
  WORKSPACE_UPDATE_PERMISSIONS: "workspace:updatePermissions",
  WORKSPACE_TOUCH: "workspace:touch",
  WORKSPACE_GET_TEMP: "workspace:getTemp", // Get or create temp workspace
  WORKSPACE_REMOVE: "workspace:remove", // Remove a workspace from CoWork (sessions, memory); files stay

  // Approval operations
  APPROVAL_RESPOND: "approval:respond",
  APPROVAL_DRAFT_PREVIEW: "approval:draftPreview",
  APPROVAL_SESSION_AUTO_APPROVE_SET: "approval:sessionAutoApprove:set",
  APPROVAL_SESSION_AUTO_APPROVE_GET: "approval:sessionAutoApprove:get",
  RECURRING_APPROVAL_LIST: "approval:recurringList",
  RECURRING_APPROVAL_REVOKE: "approval:recurringRevoke",
  PROTECTED_CREDENTIAL_REQUEST_CREATE: "protectedCredential:requestCreate",
  PROTECTED_CREDENTIAL_REQUEST_LIST: "protectedCredential:requestList",
  PROTECTED_CREDENTIAL_REQUEST_FULFILL: "protectedCredential:requestFulfill",
  PROTECTED_CREDENTIAL_REQUEST_DENY: "protectedCredential:requestDeny",
  PROTECTED_CREDENTIAL_LIST: "protectedCredential:list",
  PROTECTED_CREDENTIAL_REVOKE: "protectedCredential:revoke",
  PROTECTED_CREDENTIAL_ADD: "protectedCredential:add",
  PROTECTED_CREDENTIAL_UPDATE_DESTINATIONS: "protectedCredential:updateDestinations",
  PROTECTED_CREDENTIAL_DELETE: "protectedCredential:delete",
  INPUT_REQUEST_LIST: "inputRequest:list",
  INPUT_REQUEST_DRAFT_REVIEW: "inputRequest:draftReview",
  INPUT_REQUEST_RESPOND: "inputRequest:respond",

  // Artifact operations
  ARTIFACT_LIST: "artifact:list",

  // Skills
  SKILL_LIST: "skill:list",
  SKILL_GET: "skill:get",

  // Custom User Skills
  COMPLETED_TASK_SKILL_DRAFT: "customSkill:completedTaskDraft",
  COMPLETED_TASK_SKILL_APPROVE: "customSkill:approveCompletedTask",
  CUSTOM_SKILL_LIST: "customSkill:list",
  CUSTOM_SKILL_LIST_TASKS: "customSkill:listTasks", // List only task skills (for dropdown)
  CUSTOM_SKILL_CREATE: "customSkill:create",
  CUSTOM_SKILL_UPDATE: "customSkill:update",
  CUSTOM_SKILL_DELETE: "customSkill:delete",
  CUSTOM_SKILL_RELOAD: "customSkill:reload",
  CUSTOM_SKILL_OPEN_FOLDER: "customSkill:openFolder",
  CUSTOM_SKILL_GET_SETTINGS: "customSkill:getSettings",
  CUSTOM_SKILL_SET_EXTERNAL_DIRS: "customSkill:setExternalDirs",
  CUSTOM_SKILL_SET_SUGGESTIONS: "customSkill:setSuggestions",
  CUSTOM_SKILL_OPEN_EXTERNAL_FOLDER: "customSkill:openExternalFolder",

  // Skill Registry (SkillHub)
  SKILL_REGISTRY_SEARCH: "skillRegistry:search",
  SKILL_REGISTRY_CLAWHUB_SEARCH: "skillRegistry:clawhubSearch",
  SKILL_REGISTRY_INSTALL: "skillRegistry:install",
  SKILL_REGISTRY_INSTALL_CLAWHUB: "skillRegistry:installClawHub",
  SKILL_REGISTRY_INSTALL_URL: "skillRegistry:installUrl",
  SKILL_REGISTRY_INSTALL_GIT: "skillRegistry:installGit",
  SKILL_REGISTRY_UNINSTALL: "skillRegistry:uninstall",
  SKILL_REGISTRY_GET_STATUS: "skillRegistry:getStatus",

  // LLM Settings
  LLM_GET_SETTINGS: "llm:getSettings",
  LLM_SAVE_SETTINGS: "llm:saveSettings",
  LLM_RESET_PROVIDER_CREDENTIALS: "llm:resetProviderCredentials",
  LLM_TEST_PROVIDER: "llm:testProvider",
  LLM_GET_MODELS: "llm:getModels",
  LLM_GET_CONFIG_STATUS: "llm:getConfigStatus",
  LLM_TASK_COST_ESTIMATE: "llm:taskCostEstimate",
  LLM_SET_MODEL: "llm:setModel",
  LLM_GET_ANTHROPIC_MODELS: "llm:getAnthropicModels",
  LLM_GET_OLLAMA_MODELS: "llm:getOllamaModels",
  LLM_GET_GEMINI_MODELS: "llm:getGeminiModels",
  LLM_GET_OPENROUTER_MODELS: "llm:getOpenRouterModels",
  LLM_GET_OPENROUTER_IMAGE_MODELS: "llm:getOpenRouterImageModels",
  JEV_TEST_PROVIDER: "jev:testProvider",
  LLM_GET_DEEPSEEK_MODELS: "llm:getDeepSeekModels",
  LLM_GET_OPENAI_MODELS: "llm:getOpenAIModels",
  LLM_GET_GROQ_MODELS: "llm:getGroqModels",
  LLM_GET_XAI_MODELS: "llm:getXAIModels",
  LLM_XAI_OAUTH_START: "llm:xaiOAuthStart",
  LLM_XAI_OAUTH_LOGOUT: "llm:xaiOAuthLogout",
  LLM_OPENROUTER_OAUTH_START: "llm:openrouterOAuthStart",
  LLM_GET_KIMI_MODELS: "llm:getKimiModels",
  LLM_GET_PI_MODELS: "llm:getPiModels",
  LLM_GET_PI_PROVIDERS: "llm:getPiProviders",
  LLM_GET_OPENAI_COMPATIBLE_MODELS: "llm:getOpenAICompatibleModels",
  LOCAL_AI_CHECK_HF: "localai:checkHf",
  LOCAL_AI_DETECT_HARDWARE: "localai:detectHardware",
  LOCAL_AI_START_SERVER: "localai:startServer",
  LOCAL_AI_STOP_SERVER: "localai:stopServer",
  LOCAL_AI_GET_SERVER_STATUS: "localai:getServerStatus",
  LOCAL_AI_GET_SERVER_LOG: "localai:getServerLog",
  LLM_REFRESH_CUSTOM_PROVIDER_MODELS: "llm:refreshCustomProviderModels",
  LLM_DISCOVER_ATOMIC_CHAT_MODELS: "llm:discoverAtomicChatModels",
  LLM_OPENAI_OAUTH_START: "llm:openaiOAuthStart",
  LLM_OPENAI_OAUTH_LOGOUT: "llm:openaiOAuthLogout",
  LLM_OPENAI_SIWC_START: "llm:openaiSiwcStart",
  LLM_GET_BEDROCK_MODELS: "llm:getBedrockModels",
  LLM_GET_PROVIDER_MODELS: "llm:getProviderModels",

  // Gateway / Channels
  GATEWAY_GET_CHANNELS: "gateway:getChannels",
  GATEWAY_ADD_CHANNEL: "gateway:addChannel",
  GATEWAY_UPDATE_CHANNEL: "gateway:updateChannel",
  GATEWAY_REMOVE_CHANNEL: "gateway:removeChannel",
  GATEWAY_ENABLE_CHANNEL: "gateway:enableChannel",
  GATEWAY_DISABLE_CHANNEL: "gateway:disableChannel",
  GATEWAY_TEST_CHANNEL: "gateway:testChannel",
  GATEWAY_GET_CHANNEL_HEALTH: "gateway:getChannelHealth",
  MEETINGS_TEAMS_GET_SETTINGS: "meetings:teams:getSettings",
  MEETINGS_TEAMS_UPDATE_SETTINGS: "meetings:teams:updateSettings",
  MEETINGS_TEAMS_CONNECT: "meetings:teams:connect",
  MEETINGS_TEAMS_DISCONNECT: "meetings:teams:disconnect",
  MEETINGS_TEAMS_GET_STATUS: "meetings:teams:getStatus",
  MEETINGS_TEAMS_SYNC_NOW: "meetings:teams:syncNow",
  MEETINGS_TEAMS_RETRY_FAILED: "meetings:teams:retryFailed",
  MEETINGS_LIST_ARTIFACTS: "meetings:listArtifacts",
  MEETINGS_GET_ARTIFACT: "meetings:getArtifact",
  MEETINGS_DOWNLOAD_RECORDING: "meetings:downloadRecording",
  MEETINGS_REVEAL_ARTIFACT: "meetings:revealArtifact",
  MEETINGS_DELETE_ARTIFACT: "meetings:deleteArtifact",
  MEETINGS_CHANGED: "meetings:changed",
  MEETING_RECORDER_GET_STATUS: "meetingRecorder:getStatus",
  MEETING_RECORDER_START: "meetingRecorder:start",
  MEETING_RECORDER_STOP: "meetingRecorder:stop",
  MEETING_RECORDER_WRITE_NOTES: "meetingRecorder:writeNotes",
  MEETING_RECORDER_CHANGED: "meetingRecorder:changed",
  GATEWAY_GET_USERS: "gateway:getUsers",
  GATEWAY_LIST_CHATS: "gateway:listChats",
  GATEWAY_SEND_TEST_MESSAGE: "gateway:sendTestMessage",
  GATEWAY_GRANT_ACCESS: "gateway:grantAccess",
  GATEWAY_REVOKE_ACCESS: "gateway:revokeAccess",
  GATEWAY_GENERATE_PAIRING: "gateway:generatePairing",
  GATEWAY_USERS_UPDATED: "gateway:users-updated",

  // Search Settings
  SEARCH_GET_SETTINGS: "search:getSettings",
  SEARCH_SAVE_SETTINGS: "search:saveSettings",
  SEARCH_GET_CONFIG_STATUS: "search:getConfigStatus",
  SEARCH_TEST_PROVIDER: "search:testProvider",

  // Notion Settings
  NOTION_GET_SETTINGS: "notion:getSettings",
  NOTION_SAVE_SETTINGS: "notion:saveSettings",
  NOTION_TEST_CONNECTION: "notion:testConnection",
  NOTION_GET_STATUS: "notion:getStatus",

  // Box Settings
  BOX_GET_SETTINGS: "box:getSettings",
  BOX_SAVE_SETTINGS: "box:saveSettings",
  BOX_TEST_CONNECTION: "box:testConnection",
  BOX_GET_STATUS: "box:getStatus",
  BOX_BRAIN_GET_STATUS: "box:brainGetStatus",
  BOX_BRAIN_SYNC_NOW: "box:brainSyncNow",

  // OneDrive Settings
  ONEDRIVE_GET_SETTINGS: "onedrive:getSettings",
  ONEDRIVE_SAVE_SETTINGS: "onedrive:saveSettings",
  ONEDRIVE_TEST_CONNECTION: "onedrive:testConnection",
  ONEDRIVE_GET_STATUS: "onedrive:getStatus",

  // Google Drive Settings
  GOOGLE_WORKSPACE_GET_SETTINGS: "googleWorkspace:getSettings",
  GOOGLE_WORKSPACE_SAVE_SETTINGS: "googleWorkspace:saveSettings",
  GOOGLE_WORKSPACE_TEST_CONNECTION: "googleWorkspace:testConnection",
  GOOGLE_WORKSPACE_GET_STATUS: "googleWorkspace:getStatus",
  GOOGLE_WORKSPACE_OAUTH_START: "googleWorkspace:oauthStart",
  GOOGLE_WORKSPACE_OAUTH_GET_LINK: "googleWorkspace:oauthGetLink",

  // AgentMail Settings
  AGENTMAIL_GET_SETTINGS: "agentmail:getSettings",
  AGENTMAIL_SAVE_SETTINGS: "agentmail:saveSettings",
  AGENTMAIL_TEST_CONNECTION: "agentmail:testConnection",
  AGENTMAIL_GET_STATUS: "agentmail:getStatus",
  AGENTMAIL_LIST_PODS: "agentmail:listPods",
  AGENTMAIL_GET_WORKSPACE_BINDING: "agentmail:getWorkspaceBinding",
  AGENTMAIL_BIND_WORKSPACE_POD: "agentmail:bindWorkspacePod",
  AGENTMAIL_CREATE_WORKSPACE_POD: "agentmail:createWorkspacePod",
  AGENTMAIL_LIST_INBOXES: "agentmail:listInboxes",
  AGENTMAIL_CREATE_INBOX: "agentmail:createInbox",
  AGENTMAIL_UPDATE_INBOX: "agentmail:updateInbox",
  AGENTMAIL_DELETE_INBOX: "agentmail:deleteInbox",
  AGENTMAIL_LIST_DOMAINS: "agentmail:listDomains",
  AGENTMAIL_CREATE_DOMAIN: "agentmail:createDomain",
  AGENTMAIL_VERIFY_DOMAIN: "agentmail:verifyDomain",
  AGENTMAIL_DELETE_DOMAIN: "agentmail:deleteDomain",
  AGENTMAIL_LIST_LIST_ENTRIES: "agentmail:listListEntries",
  AGENTMAIL_CREATE_LIST_ENTRY: "agentmail:createListEntry",
  AGENTMAIL_DELETE_LIST_ENTRY: "agentmail:deleteListEntry",
  AGENTMAIL_LIST_INBOX_API_KEYS: "agentmail:listInboxApiKeys",
  AGENTMAIL_CREATE_INBOX_API_KEY: "agentmail:createInboxApiKey",
  AGENTMAIL_DELETE_INBOX_API_KEY: "agentmail:deleteInboxApiKey",
  AGENTMAIL_REFRESH_WORKSPACE: "agentmail:refreshWorkspace",

  // Dropbox Settings
  DROPBOX_GET_SETTINGS: "dropbox:getSettings",
  DROPBOX_SAVE_SETTINGS: "dropbox:saveSettings",
  DROPBOX_TEST_CONNECTION: "dropbox:testConnection",
  DROPBOX_GET_STATUS: "dropbox:getStatus",

  // SharePoint Settings
  SHAREPOINT_GET_SETTINGS: "sharepoint:getSettings",
  SHAREPOINT_SAVE_SETTINGS: "sharepoint:saveSettings",
  PROFILE_LIST: "profile:list",
  PROFILE_CREATE: "profile:create",
  PROFILE_SWITCH: "profile:switch",
  PROFILE_EXPORT: "profile:export",
  PROFILE_IMPORT: "profile:import",
  SHAREPOINT_TEST_CONNECTION: "sharepoint:testConnection",
  SHAREPOINT_GET_STATUS: "sharepoint:getStatus",

  // App Updates
  APP_CHECK_UPDATES: "app:checkUpdates",
  APP_DOWNLOAD_UPDATE: "app:downloadUpdate",
  APP_INSTALL_UPDATE: "app:installUpdate",
  APP_GET_VERSION: "app:getVersion",
  APP_UPDATE_PROGRESS: "app:updateProgress",
  APP_UPDATE_DOWNLOADED: "app:updateDownloaded",
  APP_UPDATE_ERROR: "app:updateError",
  APP_CANCEL_UPDATE: "app:cancelUpdate",
  APP_OPEN_UPDATE_WINDOW: "app:openUpdateWindow",
  APP_GET_UPDATE_PREFERENCES: "app:getUpdatePreferences",
  APP_SET_UPDATE_PREFERENCES: "app:setUpdatePreferences",
  SYSTEM_OPEN_SETTINGS: "system:openSettings",

  // CoWork Pulse (explicit opt-in, content-free daily usage aggregates)
  PULSE_GET_SETTINGS: "pulse:getSettings",
  PULSE_SET_ENABLED: "pulse:setEnabled",
  PULSE_RESET_IDENTITY: "pulse:resetIdentity",
  PULSE_DELETE_REMOTE_DATA: "pulse:deleteRemoteData",
  PULSE_FLUSH: "pulse:flush",

  // Guardrails
  GUARDRAIL_GET_SETTINGS: "guardrail:getSettings",
  GUARDRAIL_SAVE_SETTINGS: "guardrail:saveSettings",
  GUARDRAIL_GET_DEFAULTS: "guardrail:getDefaults",

  // Permissions
  PERMISSIONS_GET_SETTINGS: "permissions:getSettings",
  PERMISSIONS_GET_RUNTIME_INFO: "permissions:getRuntimeInfo",
  PERMISSIONS_SAVE_SETTINGS: "permissions:saveSettings",
  PERMISSIONS_GET_WORKSPACE_RULES: "permissions:getWorkspaceRules",
  PERMISSIONS_DELETE_WORKSPACE_RULE: "permissions:deleteWorkspaceRule",

  // Appearance
  APPEARANCE_GET_SETTINGS: "appearance:getSettings",
  APPEARANCE_SAVE_SETTINGS: "appearance:saveSettings",
  APPEARANCE_GET_RUNTIME_INFO: "appearance:getRuntimeInfo",

  // Agent Personality
  PERSONALITY_GET_SETTINGS: "personality:getSettings",
  PERSONALITY_SAVE_SETTINGS: "personality:saveSettings",
  PERSONALITY_GET_PERSONAS: "personality:getPersonas",
  PERSONALITY_GET_RELATIONSHIP_STATS: "personality:getRelationshipStats",
  PERSONALITY_SETTINGS_CHANGED: "personality:settingsChanged", // Event sent to UI when settings change
  PERSONALITY_EXPORT: "personality:export",
  PERSONALITY_IMPORT: "personality:import",
  PERSONALITY_PREVIEW: "personality:preview",
  PERSONALITY_GET_TRAIT_PRESETS: "personality:getTraitPresets",
  PERSONALITY_GET_CONFIG_V2: "personality:getConfigV2",
  PERSONALITY_SAVE_CONFIG_V2: "personality:saveConfigV2",

  // Taste profile (interests, looks, saved references) that design work follows
  TASTE_GET: "taste:get",
  TASTE_SAVE: "taste:save",
  TASTE_ADD_IMAGES: "taste:addImages",
  TASTE_DESCRIBE: "taste:describe",
  TASTE_CHANGED: "taste:changed", // Event sent to UI when the profile changes

  // Bot reference examples: finished work a bot's tasks should match
  BOT_EXAMPLES_GET: "botExamples:get",
  BOT_EXAMPLES_SAVE: "botExamples:save",
  BOT_EXAMPLES_IMPORT: "botExamples:import",

  // Task Queue
  QUEUE_GET_STATUS: "queue:getStatus",
  QUEUE_GET_SETTINGS: "queue:getSettings",
  QUEUE_SAVE_SETTINGS: "queue:saveSettings",
  QUEUE_UPDATE: "queue:update",

  // Watchdog control loop
  WATCHDOG_GET_SETTINGS: "watchdog:getSettings",
  WATCHDOG_SAVE_SETTINGS: "watchdog:saveSettings",

  // MCP (Model Context Protocol)
  INCIDENT_COVERAGE: "mcp:incidentCoverage",
  INCIDENT_REPORT: "mcp:incidentReport",
  INCIDENT_REVIEW: "mcp:incidentReview",
  MCP_CONNECTOR_PAUSE_STATUS: "mcp:connectorPauseStatus",
  MCP_PAUSE_CONNECTOR_WRITES: "mcp:pauseConnectorWrites",
  MCP_RESUME_CONNECTOR_WRITES: "mcp:resumeConnectorWrites",
  MCP_GET_SETTINGS: "mcp:getSettings",
  MCP_SAVE_SETTINGS: "mcp:saveSettings",
  MCP_ADD_SERVER: "mcp:addServer",
  MCP_UPDATE_SERVER: "mcp:updateServer",
  MCP_REMOVE_SERVER: "mcp:removeServer",
  MCP_CONNECT_SERVER: "mcp:connectServer",
  MCP_DISCONNECT_SERVER: "mcp:disconnectServer",
  MCP_GET_STATUS: "mcp:getStatus",
  MCP_GET_CONNECTOR_CHOICES: "mcp:getConnectorChoices",
  MCP_GET_SERVER_STATUS: "mcp:getServerStatus",
  MCP_GET_SERVER_TOOLS: "mcp:getServerTools",
  MCP_REFRESH_SERVER_TOOLS: "mcp:refreshServerTools",
  MCP_GET_ALL_TOOLS: "mcp:getAllTools",
  MCP_TEST_SERVER: "mcp:testServer",

  // MCP Registry
  MCP_REGISTRY_FETCH: "mcp:registryFetch",
  MCP_REGISTRY_SEARCH: "mcp:registrySearch",
  MCP_REGISTRY_INSTALL: "mcp:registryInstall",
  MCP_REGISTRY_UNINSTALL: "mcp:registryUninstall",
  MCP_REGISTRY_CHECK_UPDATES: "mcp:registryCheckUpdates",
  MCP_REGISTRY_UPDATE_SERVER: "mcp:registryUpdateServer",

  // MCP Connector OAuth
  MCP_CONNECTOR_OAUTH_START: "mcp:connectorOAuthStart",
  MCP_ADD_REMOTE_OAUTH_SERVER: "mcp:addRemoteOAuthServer",
  MCP_UPDATE_REMOTE_OAUTH_SERVER: "mcp:updateRemoteOAuthServer",
  MCP_OAUTH_AUTHORIZE: "mcp:oauthAuthorize",
  MCP_OAUTH_CANCEL: "mcp:oauthCancel",
  MCP_OAUTH_DISCOVER: "mcp:oauthDiscover",

  // Workday agent setup (admin API client on a Workday preset MCP server)
  WORKDAY_AGENT_ADMIN_SAVE_CONNECTION: "workdayAgent:adminSaveConnection",
  WORKDAY_AGENT_ADMIN_SIGN_IN: "workdayAgent:adminSignIn",
  WORKDAY_AGENT_ADMIN_CANCEL: "workdayAgent:adminCancel",
  WORKDAY_AGENT_LIST: "workdayAgent:list",
  WORKDAY_AGENT_SEARCH: "workdayAgent:search",
  WORKDAY_AGENT_SAVE: "workdayAgent:save",

  // Secure MCP Tunnels
  SECURE_MCP_TUNNELS_GET_SETTINGS: "secureMcpTunnels:getSettings",
  SECURE_MCP_TUNNELS_CREATE: "secureMcpTunnels:create",
  SECURE_MCP_TUNNELS_UPDATE: "secureMcpTunnels:update",
  SECURE_MCP_TUNNELS_DELETE: "secureMcpTunnels:delete",
  SECURE_MCP_TUNNELS_START: "secureMcpTunnels:start",
  SECURE_MCP_TUNNELS_STOP: "secureMcpTunnels:stop",
  SECURE_MCP_TUNNELS_GET_STATUS: "secureMcpTunnels:getStatus",
  SECURE_MCP_TUNNELS_GET_AUDIT: "secureMcpTunnels:getAudit",
  SECURE_MCP_TUNNELS_STATUS_CHANGE: "secureMcpTunnels:statusChange",

  // MCP Events
  MCP_SERVER_STATUS_CHANGE: "mcp:serverStatusChange",

  // Built-in Tools Settings
  BUILTIN_TOOLS_GET_SETTINGS: "builtinTools:getSettings",
  BUILTIN_TOOLS_SAVE_SETTINGS: "builtinTools:saveSettings",
  BUILTIN_TOOLS_GET_CATEGORIES: "builtinTools:getCategories",
  // Apps computer use may control without asking (added only by an approved "Always allow")
  COMPUTER_USE_ALLOWED_APPS_LIST: "computerUse:allowedApps:list",
  COMPUTER_USE_ALLOWED_APPS_REMOVE: "computerUse:allowedApps:remove",
  COMPUTER_USE_APP_ICON: "computerUse:appIcon",
  // Which sandbox shell commands get on this computer
  COMMAND_SANDBOX_STATUS: "commandSandbox:status",

  // Chronicle (desktop passive screen context)
  CHRONICLE_GET_SETTINGS: "chronicle:getSettings",
  CHRONICLE_SAVE_SETTINGS: "chronicle:saveSettings",
  CHRONICLE_GET_STATUS: "chronicle:getStatus",
  CHRONICLE_LIST_OBSERVATIONS: "chronicle:listObservations",
  CHRONICLE_DELETE_OBSERVATION: "chronicle:deleteObservation",
  CHRONICLE_CLEAR_OBSERVATIONS: "chronicle:clearObservations",
  // The recent-screen buffer as a timeline, and keeping apps out of it
  CHRONICLE_LIST_TIMELINE: "chronicle:listTimeline",
  CHRONICLE_DELETE_FRAME: "chronicle:deleteFrame",
  CHRONICLE_CLEAR_TIMELINE: "chronicle:clearTimeline",
  CHRONICLE_EXCLUDE_APP: "chronicle:excludeApp",

  // Computer use (desktop automation session)
  COMPUTER_USE_GET_STATUS: "computerUse:getStatus",
  COMPUTER_USE_END_SESSION: "computerUse:endSession",
  COMPUTER_USE_OPEN_ACCESSIBILITY: "computerUse:openAccessibility",
  COMPUTER_USE_OPEN_SCREEN_RECORDING: "computerUse:openScreenRecording",
  COMPUTER_USE_EVENT: "computerUse:event",
  COMPUTER_USE_GET_CUA_SPACE_SETTINGS: "computerUse:getCuaSpaceSettings",
  COMPUTER_USE_SAVE_CUA_SPACE_SETTINGS: "computerUse:saveCuaSpaceSettings",
  COMPUTER_USE_TEST_CUA_SPACE: "computerUse:testCuaSpace",
  // Live view of a task's computer in the bot's panel, and take-over by the person
  COMPUTER_ENVIRONMENT_ACTION: "computerEnvironment:action",
  COMPUTER_VIEW_WATCH: "computerView:watch",
  COMPUTER_VIEW_UNWATCH: "computerView:unwatch",
  COMPUTER_VIEW_TAKE_OVER: "computerView:takeOver",
  COMPUTER_VIEW_HAND_BACK: "computerView:handBack",
  COMPUTER_VIEW_EVENT: "computerView:event",
  COMPUTER_VIEW_OPEN_DESKTOP: "computerView:openDesktop",
  COMPUTER_VIEW_STOP_DESKTOP: "computerView:stopDesktop",
  COMPUTER_VIEW_DESKTOP_FILES: "computerView:desktopFiles",
  COMPUTER_VIEW_REVEAL_DESKTOP_FILE: "computerView:revealDesktopFile",
  COMPUTER_VIEW_START_RECORDING: "computerView:startRecording",
  COMPUTER_VIEW_FINISH_RECORDING: "computerView:finishRecording",
  COMPUTER_VIEW_TAUGHT_TASKS: "computerView:taughtTasks",
  COMPUTER_VIEW_DELETE_TAUGHT_TASK: "computerView:deleteTaughtTask",

  // Tray (Menu Bar)
  TRAY_GET_SETTINGS: "tray:getSettings",
  TRAY_GET_DICTATION_STATUS: "tray:getDictationStatus",
  TRAY_REQUEST_DICTATION_MICROPHONE: "tray:requestDictationMicrophone",
  TRAY_SAVE_SETTINGS: "tray:saveSettings",
  TRAY_NEW_TASK: "tray:newTask",
  TRAY_SELECT_WORKSPACE: "tray:selectWorkspace",
  TRAY_OPEN_SETTINGS: "tray:openSettings",
  TRAY_OPEN_ABOUT: "tray:openAbout",
  QUICK_INPUT_SUBMIT: "quick-input:submit",
  QUICK_INPUT_CLOSE: "quick-input:close",
  // Main -> renderer: the window-capture shortcut grabbed the window in front.
  WINDOW_CAPTURE_RESULT: "window-capture:result",

  // Live session (talk to CoWork while it works in one app). Settings, readiness and
  // start/stop from the main window only; the TypeSafe key is write-only.
  LIVE_SESSION_GET_SETTINGS: "liveSession:getSettings",
  LIVE_SESSION_SAVE_SETTINGS: "liveSession:saveSettings",
  LIVE_SESSION_SET_TYPESAFE_KEY: "liveSession:setTypesafeKey",
  LIVE_SESSION_CLEAR_TYPESAFE_KEY: "liveSession:clearTypesafeKey",
  LIVE_SESSION_GET_READINESS: "liveSession:getReadiness",
  LIVE_SESSION_GET_OPTIONS: "liveSession:getOptions",
  LIVE_SESSION_START: "liveSession:start",
  LIVE_SESSION_STOP: "liveSession:stop",
  LIVE_SESSION_STATUS: "liveSession:status",
  // Main -> renderer: a live session started, changed phase or ended.
  LIVE_SESSION_STATUS_CHANGED: "liveSession:statusChanged",
  // Main -> live pill preload: carries the pill page's one MessagePort.
  LIVE_PILL_PORT: "liveSession:pillPort",

  // Cron (Scheduled Tasks)
  CRON_GET_STATUS: "cron:getStatus",
  CRON_PREVIEW_SCHEDULE: "cron:previewSchedule",
  CRON_LIST_JOBS: "cron:listJobs",
  CRON_GET_JOB: "cron:getJob",
  CRON_GET_RUN_HISTORY: "cron:getRunHistory",
  CRON_CLEAR_RUN_HISTORY: "cron:clearRunHistory",
  CRON_ADD_JOB: "cron:addJob",
  CRON_UPDATE_JOB: "cron:updateJob",
  CRON_REMOVE_JOB: "cron:removeJob",
  CRON_RUN_JOB: "cron:runJob",
  CRON_EVENT: "cron:event",

  // Notifications
  NOTIFICATION_LIST: "notification:list",
  NOTIFICATION_ADD: "notification:add",
  NOTIFICATION_UNREAD_COUNT: "notification:unreadCount",
  NOTIFICATION_MARK_READ: "notification:markRead",
  NOTIFICATION_MARK_ALL_READ: "notification:markAllRead",
  NOTIFICATION_DELETE: "notification:delete",
  NOTIFICATION_DELETE_ALL: "notification:deleteAll",
  NOTIFICATION_EVENT: "notification:event",
  NAVIGATE_TO_TASK: "navigate-to-task",
  NAVIGATE_TO_PERSONAL_APP_RECORD: "navigate-to-personal-app-record",
  NAVIGATE_TO_BOT_CONVERSATION: "navigate-to-bot-conversation",

  // Hooks (Webhooks & Gmail Pub/Sub)
  HOOKS_GET_SETTINGS: "hooks:getSettings",
  HOOKS_SAVE_SETTINGS: "hooks:saveSettings",
  HOOKS_ENABLE: "hooks:enable",
  HOOKS_DISABLE: "hooks:disable",
  HOOKS_REGENERATE_TOKEN: "hooks:regenerateToken",
  HOOKS_GET_STATUS: "hooks:getStatus",
  HOOKS_CONFIGURE_GMAIL: "hooks:configureGmail",
  HOOKS_GET_GMAIL_STATUS: "hooks:getGmailStatus",
  HOOKS_START_GMAIL_WATCHER: "hooks:startGmailWatcher",
  HOOKS_STOP_GMAIL_WATCHER: "hooks:stopGmailWatcher",

  // Control Plane (WebSocket Gateway)
  CONTROL_PLANE_GET_SETTINGS: "controlPlane:getSettings",
  CONTROL_PLANE_SAVE_SETTINGS: "controlPlane:saveSettings",
  CONTROL_PLANE_ENABLE: "controlPlane:enable",
  CONTROL_PLANE_DISABLE: "controlPlane:disable",
  CONTROL_PLANE_START: "controlPlane:start",
  CONTROL_PLANE_STOP: "controlPlane:stop",
  CONTROL_PLANE_GET_STATUS: "controlPlane:getStatus",
  CONTROL_PLANE_GET_TOKEN: "controlPlane:getToken",
  CONTROL_PLANE_REGENERATE_TOKEN: "controlPlane:regenerateToken",

  // Agents Hub
  MANAGED_AGENT_LIST_IPC: "managedAgent:listIpc",
  MANAGED_AGENT_GET_IPC: "managedAgent:getIpc",
  MANAGED_AGENT_CREATE_IPC: "managedAgent:createIpc",
  MANAGED_AGENT_GENERATE_PLAN_IPC: "managedAgent:generatePlanIpc",
  MANAGED_AGENT_CREATE_FROM_PLAN_IPC: "managedAgent:createFromPlanIpc",
  MANAGED_AGENT_UPDATE_IPC: "managedAgent:updateIpc",
  MANAGED_AGENT_ARCHIVE_IPC: "managedAgent:archiveIpc",
  MANAGED_AGENT_PUBLISH_IPC: "managedAgent:publishIpc",
  MANAGED_AGENT_SUSPEND_IPC: "managedAgent:suspendIpc",
  MANAGED_AGENT_RUNTIME_TOOL_CATALOG_IPC: "managedAgent:runtimeToolCatalogIpc",
  MANAGED_AGENT_ROUTINE_LIST_IPC: "managedAgent:routineListIpc",
  MANAGED_AGENT_ROUTINE_CREATE_IPC: "managedAgent:routineCreateIpc",
  MANAGED_AGENT_ROUTINE_UPDATE_IPC: "managedAgent:routineUpdateIpc",
  MANAGED_AGENT_ROUTINE_DELETE_IPC: "managedAgent:routineDeleteIpc",
  MANAGED_AGENT_INSIGHTS_GET_IPC: "managedAgent:insightsGetIpc",
  MANAGED_AGENT_AUDIT_LIST_IPC: "managedAgent:auditListIpc",
  MANAGED_AGENT_SLACK_HEALTH_GET_IPC: "managedAgent:slackHealthGetIpc",
  MANAGED_AGENT_CONVERT_ROLE_IPC: "managedAgent:convertRoleIpc",
  MANAGED_AGENT_CONVERT_AUTOMATION_IPC: "managedAgent:convertAutomationIpc",
  MANAGED_ENVIRONMENT_LIST_IPC: "managedEnvironment:listIpc",
  MANAGED_ENVIRONMENT_CREATE_IPC: "managedEnvironment:createIpc",
  MANAGED_ENVIRONMENT_UPDATE_IPC: "managedEnvironment:updateIpc",
  MANAGED_ENVIRONMENT_ARCHIVE_IPC: "managedEnvironment:archiveIpc",
  MANAGED_SESSION_LIST_IPC: "managedSession:listIpc",
  MANAGED_SESSION_GET_IPC: "managedSession:getIpc",
  MANAGED_SESSION_CREATE_IPC: "managedSession:createIpc",
  MANAGED_SESSION_SEND_USER_MESSAGE_IPC: "managedSession:sendUserMessageIpc",
  MANAGED_SESSION_CORRECT_REQUIREMENT_IPC: "managedSession:correctRequirementIpc",
  MANAGED_SESSION_RESUME_IPC: "managedSession:resumeIpc",
  MANAGED_SESSION_CANCEL_IPC: "managedSession:cancelIpc",
  MANAGED_SESSION_EVENTS_LIST_IPC: "managedSession:eventsListIpc",
  MANAGED_SESSION_WORKPAPER_GET_IPC: "managedSession:workpaperGetIpc",
  SESSION_HANDOFF_EXPORT_IPC: "sessionHandoff:exportIpc",
  SESSION_HANDOFF_CHECKOUT_PREVIEW: "sessionHandoff:checkoutPreview",
  SESSION_MEMBERS_GET_IPC: "session:membersGetIpc",
  SESSION_INVITE_CREATE_IPC: "session:inviteCreateIpc",
  SESSION_INVITE_ACCEPT_IPC: "session:inviteAcceptIpc",
  SESSION_MEMBER_UPDATE_IPC: "session:memberUpdateIpc",
  LOCAL_PREVIEW_TEMPLATES: "localPreview:templates",
  LOCAL_PREVIEW_START: "localPreview:start",
  LOCAL_PREVIEW_STOP: "localPreview:stop",
  LOCAL_PREVIEW_RESTART: "localPreview:restart",
  LOCAL_PREVIEW_GET: "localPreview:get",
  LOCAL_PREVIEW_LIST: "localPreview:list",
  LOCAL_PREVIEW_HEALTH: "localPreview:health",
  LOCAL_PREVIEW_OPEN: "localPreview:open",
  AGENT_WORKSPACE_PERMISSION_SNAPSHOT_IPC: "agentWorkspacePermission:snapshotIpc",
  AGENT_TEMPLATE_LIST: "agentTemplate:list",
  IMAGE_GEN_PROFILE_LIST: "imageGenProfile:list",
  IMAGE_GEN_PROFILE_CREATE: "imageGenProfile:create",
  IMAGE_GEN_PROFILE_UPDATE: "imageGenProfile:update",
  IMAGE_GEN_PROFILE_DELETE: "imageGenProfile:delete",

  // Tailscale Integration
  TAILSCALE_CHECK_AVAILABILITY: "tailscale:checkAvailability",
  TAILSCALE_SET_MODE: "tailscale:setMode",

  // Remote Gateway (connecting to external Control Plane)
  REMOTE_GATEWAY_CONNECT: "remoteGateway:connect",
  REMOTE_GATEWAY_DISCONNECT: "remoteGateway:disconnect",
  REMOTE_GATEWAY_GET_STATUS: "remoteGateway:getStatus",
  REMOTE_GATEWAY_SAVE_CONFIG: "remoteGateway:saveConfig",
  REMOTE_GATEWAY_TEST_CONNECTION: "remoteGateway:testConnection",
  REMOTE_GATEWAY_EVENT: "remoteGateway:event",

  // SSH Tunnel (for Remote Gateway connection)
  SSH_TUNNEL_CONNECT: "sshTunnel:connect",
  SSH_TUNNEL_DISCONNECT: "sshTunnel:disconnect",
  SSH_TUNNEL_GET_STATUS: "sshTunnel:getStatus",
  SSH_TUNNEL_TEST_CONNECTION: "sshTunnel:testConnection",
  SSH_TUNNEL_SCAN_HOST_KEY: "sshTunnel:scanHostKey",

  // Live Canvas (Agent-driven visual workspace)
  CANVAS_GET_SESSION: "canvas:getSession",
  CANVAS_LIST_SESSIONS: "canvas:listSessions",
  CANVAS_SHOW: "canvas:show",
  CANVAS_CLOSE: "canvas:close",
  CANVAS_SNAPSHOT: "canvas:snapshot",
  CANVAS_EVENT: "canvas:event",
  CANVAS_EXPORT_HTML: "canvas:exportHTML",
  CANVAS_EXPORT_TO_FOLDER: "canvas:exportToFolder",
  CANVAS_OPEN_IN_BROWSER: "canvas:openInBrowser",
  CANVAS_GET_SESSION_DIR: "canvas:getSessionDir",
  CANVAS_A2UI_ACTION_FROM_WINDOW: "canvas:a2ui-action-from-window",
  CANVAS_GET_SESSION_FROM_WINDOW: "canvas:get-session-from-window",
  CANVAS_AGENT_UPDATE: "canvas:agent-update",
  CANVAS_REQUEST_SNAPSHOT_FROM_WINDOW: "canvas:request-snapshot-from-window",
  CANVAS_LOG: "canvas:log",

  // Device Management
  DEVICE_LIST_MANAGED: "device:listManaged",
  DEVICE_GET_SUMMARY: "device:getSummary",
  DEVICE_CONNECT: "device:connect",
  DEVICE_DISCONNECT: "device:disconnect",
  DEVICE_RETRY_CONNECTIONS: "device:retryConnections",
  DEVICE_PROXY_REQUEST: "device:proxyRequest",
  DEVICE_LIST_TASKS: "device:listTasks",
  DEVICE_LIST_FILES: "device:listFiles",
  DEVICE_LIST_REMOTE_WORKSPACES: "device:listRemoteWorkspaces",
  DEVICE_ASSIGN_TASK: "device:assignTask",

  // Memory System (Cross-Session Context)
  MEMORY_GET_SETTINGS: "memory:getSettings",
  MEMORY_SAVE_SETTINGS: "memory:saveSettings",
  MEMORY_GET_TIMELINE: "memory:getTimeline",
  MEMORY_GET_DETAILS: "memory:getDetails",
  MEMORY_GET_RECENT: "memory:getRecent",
  MEMORY_GET_STATS: "memory:getStats",
  MEMORY_CLEAR: "memory:clear",
  MEMORY_CLEAR_SCOPE: "memory:clearScope",
  MEMORY_CLEAR_SESSION: "memory:clearSession",
  MEMORY_OBSERVATIONS_SEARCH: "memoryObservations:search",
  MEMORY_OBSERVATIONS_TIMELINE: "memoryObservations:timeline",
  MEMORY_OBSERVATIONS_DETAILS: "memoryObservations:details",
  MEMORY_OBSERVATIONS_UPDATE: "memoryObservations:update",
  MEMORY_OBSERVATIONS_DELETE: "memoryObservations:delete",
  MEMORY_OBSERVATIONS_REDACT: "memoryObservations:redact",
  MEMORY_OBSERVATIONS_PROMOTE: "memoryObservations:promote",
  MEMORY_OBSERVATIONS_REBUILD_METADATA: "memoryObservations:rebuildMetadata",
  MEMORY_OBSERVATIONS_BACKFILL_STATUS: "memoryObservations:backfillStatus",
  MEMORY_IMPORT_CHATGPT: "memory:importChatGPT",
  MEMORY_IMPORT_CHATGPT_PROGRESS: "memory:importChatGPTProgress",
  MEMORY_IMPORT_CHATGPT_CANCEL: "memory:importChatGPTCancel",
  MEMORY_IMPORT_TEXT: "memory:importFromText",
  MEMORY_GET_IMPORTED_STATS: "memory:getImportedStats",
  MEMORY_FIND_IMPORTED: "memory:findImported",
  MEMORY_DELETE_IMPORTED: "memory:deleteImported",
  MEMORY_DELETE_IMPORTED_ENTRY: "memory:deleteImportedEntry",
  MEMORY_SET_IMPORTED_RECALL_IGNORED: "memory:setImportedRecallIgnored",
  // Read views of memory_items: the user's global facts and their commitments. Facts are
  // edited in the Memory Hub (MEMORY_ITEMS_*); commitments keep a status/due-date editor.
  MEMORY_GET_USER_PROFILE: "memory:getUserProfile",
  MEMORY_RELATIONSHIP_LIST: "memory:relationshipList",
  MEMORY_RELATIONSHIP_UPDATE: "memory:relationshipUpdate",
  MEMORY_RELATIONSHIP_DELETE: "memory:relationshipDelete",
  MEMORY_COMMITMENTS_GET: "memory:commitmentsGet",
  MEMORY_COMMITMENTS_DUE_SOON: "memory:commitmentsDueSoon",

  // Memory Hub "What CoWork knows": the memory_items fact store (docs/memory-engine.md)
  MEMORY_ITEMS_LIST: "memoryItems:list",
  MEMORY_ITEMS_GET: "memoryItems:get",
  MEMORY_ITEMS_ADD: "memoryItems:add",
  MEMORY_ITEMS_UPDATE: "memoryItems:update",
  MEMORY_ITEMS_SET_PINNED: "memoryItems:setPinned",
  MEMORY_ITEMS_DELETE: "memoryItems:delete",
  MEMORY_ITEMS_WHY: "memoryItems:why",
  MEMORY_ITEMS_CLEAR_GLOBAL: "memoryItems:clearGlobal",
  MEMORY_ITEMS_USED_FOR_TASK: "memoryItems:usedForTask",

  // Memory Hub "Review": automatic commitment expiries with undo
  MEMORY_REVIEW_GET: "memoryReview:get",
  MEMORY_REVIEW_UNDO: "memoryReview:undo",

  // Memory Hub "Sources" and "Health": aggregate counts and qa:memory-health checks
  MEMORY_HUB_SOURCES: "memoryHub:sources",
  MEMORY_HUB_HEALTH: "memoryHub:health",

  // Interactive answer surfaces: saved control values and host-fetched photos
  PERSONAL_APPS_REQUEST: "personalApps:request",
  ANSWER_SURFACE_GET_STATE: "answerSurfaces:getState",
  ANSWER_SURFACE_SAVE_STATE: "answerSurfaces:saveState",
  ANSWER_SURFACE_RESOLVE_IMAGES: "answerSurfaces:resolveImages",
  ANSWER_SURFACE_REGISTER_HTML: "answerSurfaces:registerHtml",
  ANSWER_SURFACE_LOGIC_RUNNER: "answerSurfaces:logicRunner",
  ANSWER_SURFACE_LOAD_DATA: "answerSurfaces:loadData",

  // 3D models in chat (::model{} cards) and the Meshy connector's cards and gallery
  MODEL3D_READ: "model3d:read",
  MESHY_STATUS: "meshy:status",
  MESHY_TASK: "meshy:task",
  MESHY_FORMATS: "meshy:formats",
  MESHY_SAVE: "meshy:save",
  MESHY_ACTIONS: "meshy:actions",
  MESHY_GALLERY: "meshy:gallery",
  MESHY_IMAGE: "meshy:image",
  MESHY_REVEAL: "meshy:reveal",

  // Memory folder: the markdown + git memory repo (docs/memory-repo-phase1-design.md §9)
  MEMORY_REPO_STATUS: "memoryRepo:status",
  MEMORY_REPO_OPEN_FOLDER: "memoryRepo:openFolder",
  MEMORY_REPO_COMPACT_HISTORY: "memoryRepo:compactHistory",
  MEMORY_REPO_READ_LINES: "memoryRepo:readLines",
  // Dreaming over the memory folder (docs/memory-repo-phase2-design.md §5-§7)
  MEMORY_REPO_DREAMS: "memoryRepo:dreams",
  MEMORY_REPO_DREAM_DIFF: "memoryRepo:dreamDiff",
  MEMORY_REPO_ACCEPT_DREAM: "memoryRepo:acceptDream",
  MEMORY_REPO_REJECT_DREAM: "memoryRepo:rejectDream",
  MEMORY_REPO_UNDO_DREAM: "memoryRepo:undoDream",
  MEMORY_REPO_DREAM_NOW: "memoryRepo:dreamNow",
  // Memory Hub "What CoWork knows" over the folder (docs/memory-repo-phase3-design.md §5)
  MEMORY_REPO_ENTRIES: "memoryRepo:entries",
  MEMORY_REPO_UPDATE_ENTRY: "memoryRepo:updateEntry",
  MEMORY_REPO_REMOVE_ENTRY: "memoryRepo:removeEntry",
  MEMORY_REPO_PIN_ENTRY: "memoryRepo:pinEntry",
  MEMORY_REPO_OPEN_FILE: "memoryRepo:openFile",
  // Importing notes from a folder and keeping inbox entries (docs/memory-repo-phase5-design.md §3)
  MEMORY_REPO_IMPORT_FOLDER: "memoryRepo:importFolder",
  MEMORY_REPO_KEEP_ENTRY: "memoryRepo:keepEntry",
  // Sync with the user's private remote (docs/memory-repo-phase4-design.md §1)
  MEMORY_REPO_SYNC_NOW: "memoryRepo:syncNow",
  // A bot's own memory (bots/<slug>.md): list with history, forget an entry, undo a change
  MEMORY_REPO_BOT_MEMORY: "memoryRepo:botMemory",
  MEMORY_REPO_BOT_FORGET: "memoryRepo:botForget",
  MEMORY_REPO_BOT_UNDO: "memoryRepo:botUndo",
  MEMORY_REPO_BOT_DELETE_MEMORY: "memoryRepo:botDeleteMemory",
  // Linked memory: notes kept elsewhere, searched read-only (docs/linked-memory-design.md)
  LINKED_MEMORY_LIST: "linkedMemory:list",
  LINKED_MEMORY_ADD: "linkedMemory:add",
  LINKED_MEMORY_UPDATE: "linkedMemory:update",
  LINKED_MEMORY_REMOVE: "linkedMemory:remove",
  LINKED_MEMORY_REFRESH: "linkedMemory:refresh",
  LINKED_MEMORY_TEST_SEARCH: "linkedMemory:testSearch",
  LINKED_MEMORY_OPEN: "linkedMemory:open",
  LINKED_MEMORY_MCP_SERVERS: "linkedMemory:mcpServers",
  // Memory for other agents: client tokens of the loopback memory endpoint (§5)
  MEMORY_HOST_LIST: "memoryHost:list",
  MEMORY_HOST_CREATE_TOKEN: "memoryHost:createToken",
  MEMORY_HOST_REVOKE_TOKEN: "memoryHost:revokeToken",
  // Importing a Hermes or OpenClaw home (docs/migrating-from-hermes.md)
  AGENT_IMPORT_DETECT: "agentImport:detect",
  AGENT_IMPORT_PREVIEW: "agentImport:preview",
  AGENT_IMPORT_APPLY: "agentImport:apply",
  // Settings > Storage
  STORAGE_GET_BREAKDOWN: "storage:getBreakdown",
  STORAGE_CLEAR_CACHE: "storage:clearCache",
  STORAGE_TRASH_DATABASE_COPIES: "storage:trashDatabaseCopies",
  STORAGE_OPEN_FOLDER: "storage:openFolder",
  // PACT business agents (docs/pact.md). Sign-in links never reach the desktop renderer:
  // PACT_AUTHORIZATION_OPEN_SIGN_IN opens the business's login in the system browser from main.
  PACT_STATUS: "pact:status",
  PACT_SETTINGS_GET: "pact:settingsGet",
  PACT_SETTINGS_UPDATE: "pact:settingsUpdate",
  PACT_IDENTITY_SET_CREDENTIAL: "pact:identitySetCredential",
  PACT_IDENTITY_DEVICE_KEY: "pact:identityDeviceKey",
  PACT_BUSINESS_DISCOVER: "pact:businessDiscover",
  PACT_BUSINESS_LIST: "pact:businessList",
  PACT_CONVERSATION_GET: "pact:conversationGet",
  PACT_CONVERSATION_LIST: "pact:conversationList",
  PACT_CONVERSATION_SEND: "pact:conversationSend",
  PACT_CONVERSATION_ACKNOWLEDGE_EVIDENCE: "pact:conversationAcknowledgeEvidence",
  PACT_AUTHORIZATION_START: "pact:authorizationStart",
  PACT_AUTHORIZATION_GET: "pact:authorizationGet",
  PACT_AUTHORIZATION_FOR_INPUT: "pact:authorizationForInput",
  PACT_AUTHORIZATION_LIST: "pact:authorizationList",
  PACT_AUTHORIZATION_CANCEL: "pact:authorizationCancel",
  PACT_AUTHORIZATION_OPEN_SIGN_IN: "pact:authorizationOpenSignIn",
  PACT_GRANT_LIST: "pact:grantList",
  PACT_GRANT_DISCONNECT: "pact:grantDisconnect",
  PACT_RECEIPT_GET: "pact:receiptGet",

  AWARENESS_GET_CONFIG: "awareness:getConfig",
  AWARENESS_SAVE_CONFIG: "awareness:saveConfig",
  AWARENESS_LIST_BELIEFS: "awareness:listBeliefs",
  AWARENESS_UPDATE_BELIEF: "awareness:updateBelief",
  AWARENESS_DELETE_BELIEF: "awareness:deleteBelief",
  AWARENESS_GET_SUMMARY: "awareness:getSummary",

  // Memory Features (Global Toggles)
  MEMORY_FEATURES_GET_SETTINGS: "memoryFeatures:getSettings",
  MEMORY_FEATURES_SAVE_SETTINGS: "memoryFeatures:saveSettings",
  MEMORY_FEATURES_GET_LAYER_PREVIEW: "memoryFeatures:getLayerPreview",
  MEMORY_WRITE_APPROVALS_LIST: "memoryWriteApprovals:list",
  MEMORY_WRITE_APPROVALS_GET: "memoryWriteApprovals:get",
  MEMORY_WRITE_APPROVALS_APPROVE: "memoryWriteApprovals:approve",
  MEMORY_WRITE_APPROVALS_REJECT: "memoryWriteApprovals:reject",
  MEMORY_WRITE_APPROVALS_COUNT: "memoryWriteApprovals:count",

  // Migration Status (for showing one-time notifications after app rename)
  MIGRATION_GET_STATUS: "migration:getStatus",
  MIGRATION_DISMISS_NOTIFICATION: "migration:dismissNotification",

  // Extensions / Plugins
  EXTENSIONS_LIST: "extensions:list",
  EXTENSIONS_GET: "extensions:get",
  EXTENSIONS_ENABLE: "extensions:enable",
  EXTENSIONS_DISABLE: "extensions:disable",
  EXTENSIONS_RELOAD: "extensions:reload",
  EXTENSIONS_DISCOVER: "extensions:discover",

  // Webhook Tunnel
  TUNNEL_GET_STATUS: "tunnel:getStatus",
  TUNNEL_START: "tunnel:start",
  TUNNEL_STOP: "tunnel:stop",

  // Voice Mode (TTS/STT)
  VOICE_GET_SETTINGS: "voice:getSettings",
  VOICE_GET_CAPABILITIES: "voice:getCapabilities",
  VOICE_SAVE_SETTINGS: "voice:saveSettings",
  VOICE_SPEAK: "voice:speak",
  VOICE_STOP_SPEAKING: "voice:stopSpeaking",
  VOICE_TRANSCRIBE: "voice:transcribe",
  VOICE_GET_ELEVENLABS_VOICES: "voice:getElevenLabsVoices",
  VOICE_TEST_ELEVENLABS: "voice:testElevenLabs",
  VOICE_TEST_OPENAI: "voice:testOpenAI",
  VOICE_TEST_AZURE: "voice:testAzure",
  VOICE_EVENT: "voice:event",

  // Git Worktree operations
  WORKTREE_WORKSPACE_INFO: "worktree:workspaceInfo",
  WORKTREE_MERGE: "worktree:merge",
  WORKTREE_CLEANUP: "worktree:cleanup",
  WORKTREE_RESOLVE_BASE_COMMIT: "worktree:resolveBaseCommit",
  WORKTREE_MERGE_REVIEW: "worktree:mergeReview",
  WORKTREE_REVIEW_ACTION: "worktree:reviewAction",
  WORKTREE_PREFLIGHT: "worktree:preflight",
  WORKTREE_GET_SETTINGS: "worktree:getSettings",
  WORKTREE_SAVE_SETTINGS: "worktree:saveSettings",

  // Usage Insights
  USAGE_PILOT_REPORT: "usageInsights:pilotReport",
  USAGE_INSIGHTS_GET: "usageInsights:get",
  USAGE_INSIGHTS_EARLIEST: "usageInsights:earliest",
  // Daily Briefing
  DAILY_BRIEFING_GENERATE: "dailyBriefing:generate",
  // Proactive Suggestions
  SUGGESTIONS_LIST: "suggestions:list",
  SUGGESTIONS_LIST_FOR_WORKSPACES: "suggestions:listForWorkspaces",
  SUGGESTIONS_REFRESH: "suggestions:refresh",
  SUGGESTIONS_REFRESH_FOR_WORKSPACES: "suggestions:refreshForWorkspaces",
  SUGGESTIONS_DISMISS: "suggestions:dismiss",
  SUGGESTIONS_SNOOZE: "suggestions:snooze",
  SUGGESTIONS_EDIT: "suggestions:edit",
  SUGGESTIONS_RATE: "suggestions:rate",
  SUGGESTIONS_ACT: "suggestions:act",
  /** Keep a follow-up suggestion as a commitment. */
  SUGGESTIONS_ADD_COMMITMENT: "suggestions:addCommitment",
  // Today's calendar cards
  CALENDAR_PROPOSAL_ACCEPT: "calendar:acceptProposal",
  CALENDAR_PROPOSAL_DISMISS: "calendar:dismissProposal",
  CALENDAR_HOLD_FOR_SUGGESTION: "calendar:holdForSuggestion",
  // Reply drafts on Today
  MAIL_REPLY_DRAFT_SEND: "mailReplyDrafts:send",
  MAIL_REPLY_DRAFT_UNDO_SEND: "mailReplyDrafts:undoSend",
  MAIL_REPLY_DRAFT_DISCARD: "mailReplyDrafts:discard",
  MAIL_REPLY_DRAFTS_SET_ENABLED: "mailReplyDrafts:setEnabled",
  MAIL_REPLY_DRAFTS_DISMISS_OFFER: "mailReplyDrafts:dismissOffer",
  // Morning prep on Today (opt-in)
  TODAY_PREP_GET_SETTINGS: "todayPrep:getSettings",
  TODAY_PREP_SET_SETTINGS: "todayPrep:setSettings",

  // Shared "needs you" queue (shared/attention.ts): the snapshot, and a signal when it changed
  ATTENTION_LIST: "attention:list",
  ATTENTION_CHANGED: "attention:changed",

  // Subconscious loop
  SUBCONSCIOUS_GET_SETTINGS: "subconscious:getSettings",
  SUBCONSCIOUS_SAVE_SETTINGS: "subconscious:saveSettings",
  SUBCONSCIOUS_GET_BRAIN: "subconscious:getBrain",
  SUBCONSCIOUS_LIST_TARGETS: "subconscious:listTargets",
  SUBCONSCIOUS_GET_TARGET_DETAIL: "subconscious:getTargetDetail",
  SUBCONSCIOUS_REFRESH: "subconscious:refresh",
  SUBCONSCIOUS_RUN_NOW: "subconscious:runNow",
  SUBCONSCIOUS_DISMISS_TARGET: "subconscious:dismissTarget",
  SUBCONSCIOUS_RESET_HISTORY: "subconscious:resetHistory",
  WHATSAPP_GET_INFO: "whatsapp:get-info",
  WHATSAPP_LOGOUT: "whatsapp:logout",
  WHATSAPP_QR_CODE: "whatsapp:qr-code",
  WHATSAPP_CONNECTED: "whatsapp:connected",
  WHATSAPP_STATUS: "whatsapp:status",

  // Event Triggers
  TRIGGER_LIST: "trigger:list",
  TRIGGER_ADD: "trigger:add",
  TRIGGER_UPDATE: "trigger:update",
  TRIGGER_REMOVE: "trigger:remove",
  TRIGGER_HISTORY: "trigger:history",
  SPECULATIVE_RUNS_LIST: "speculativeRuns:list",
  EVENT_GATE_GET: "eventGate:get",
  EVENT_GATE_ADD_POLICY: "eventGate:addPolicy",
  EVENT_GATE_REMOVE_POLICY: "eventGate:removePolicy",
  EVENT_GATE_TOGGLE_POLICY: "eventGate:togglePolicy",
  EVENT_GATE_SET_SOURCE_MODE: "eventGate:setSourceMode",
  EVENT_GATE_SET_CHAT_MODE: "eventGate:setChatMode",
  MCP_EVENTS_LIST: "mcpEvents:list",
  MCP_EVENTS_STATUS: "mcpEvents:status",
  MCP_EVENTS_RECEIVER_PORT: "mcpEvents:receiverPort",

  // Routines
  ROUTINE_LIST: "routine:list",
  ROUTINE_GET: "routine:get",
  ROUTINE_LIST_RUNS: "routine:listRuns",
  ROUTINE_CREATE: "routine:create",
  ROUTINE_UPDATE: "routine:update",
  ROUTINE_REMOVE: "routine:remove",
  ROUTINE_RUN_NOW: "routine:runNow",
  ROUTINE_REGENERATE_API_TOKEN: "routine:regenerateApiToken",
  ROUTINE_WORKFLOW_CAPABILITIES: "routine:workflowCapabilities",
  ROUTINE_WORKFLOW_VALIDATE: "routine:workflowValidate",
  ROUTINE_WORKFLOW_GENERATE: "routine:workflowGenerate",
  ROUTINE_WORKFLOW_SAVE_DRAFT: "routine:workflowSaveDraft",
  ROUTINE_WORKFLOW_LIST_VERSIONS: "routine:workflowListVersions",
  ROUTINE_WORKFLOW_ACTIVATE: "routine:workflowActivate",
  ROUTINE_WORKFLOW_TEST: "routine:workflowTest",
  ROUTINE_WORKFLOW_LIST_RUNS: "routine:workflowListRuns",
  ROUTINE_WORKFLOW_LIST_STEPS: "routine:workflowListSteps",
  ROUTINE_WORKFLOW_RESPOND_APPROVAL: "routine:workflowRespondApproval",
  ROUTINE_WORKFLOW_CANCEL: "routine:workflowCancel",
  ROUTINE_WORKFLOW_LIST_SECRETS: "routine:workflowListSecrets",
  ROUTINE_WORKFLOW_UPSERT_SECRET: "routine:workflowUpsertSecret",
  ROUTINE_WORKFLOW_REMOVE_SECRET: "routine:workflowRemoveSecret",

  // Mailbox Automations
  MAILBOX_AUTOMATION_LIST: "mailboxAutomation:list",
  MAILBOX_AUTOMATION_CREATE_RULE: "mailboxAutomation:createRule",
  MAILBOX_AUTOMATION_UPDATE_RULE: "mailboxAutomation:updateRule",
  MAILBOX_AUTOMATION_DELETE_RULE: "mailboxAutomation:deleteRule",
  MAILBOX_AUTOMATION_CREATE_SCHEDULE: "mailboxAutomation:createSchedule",
  MAILBOX_AUTOMATION_UPDATE_SCHEDULE: "mailboxAutomation:updateSchedule",
  MAILBOX_AUTOMATION_DELETE_SCHEDULE: "mailboxAutomation:deleteSchedule",
  MAILBOX_AUTOMATION_CREATE_FORWARD: "mailboxAutomation:createForward",
  MAILBOX_AUTOMATION_UPDATE_FORWARD: "mailboxAutomation:updateForward",
  MAILBOX_AUTOMATION_DELETE_FORWARD: "mailboxAutomation:deleteForward",
  MAILBOX_AUTOMATION_RUN_FORWARD: "mailboxAutomation:runForward",

  // Daily Briefing (extended)
  BRIEFING_GET_LATEST: "briefing:getLatest",

  // File Hub
  FILEHUB_LIST: "filehub:list",
  FILEHUB_ARTIFACTS: "filehub:artifacts",
  FILEHUB_THUMBNAIL: "filehub:thumbnail",
  FILEHUB_SEARCH: "filehub:search",
  FILEHUB_SEARCH_WORKSPACE: "filehub:search-workspace",
  FILEHUB_RECENT: "filehub:recent",
  FILEHUB_TRACK_ACCESS: "filehub:track-access",
  FILEHUB_SOURCES: "filehub:sources",

  // Web Access
  WEBACCESS_GET_SETTINGS: "webaccess:getSettings",
  WEBACCESS_SAVE_SETTINGS: "webaccess:saveSettings",
  WEBACCESS_GET_STATUS: "webaccess:getStatus",
  WEBACCESS_CREATE_PAIRING_CODE: "webaccess:createPairingCode",
  WEBACCESS_CREATE_SIGN_IN_LINK: "webaccess:createSignInLink",
  WEBACCESS_OPEN_BROWSER_APP: "webaccess:openBrowserApp",
  WEBACCESS_SIGN_OUT_BROWSERS: "webaccess:signOutBrowsers",
} as const;

// LLM Provider types
export const BUILTIN_LLM_PROVIDER_TYPES = [
  "anthropic",
  "bedrock",
  "ollama",
  "gemini",
  "openrouter",
  "deepseek",
  "openai",
  "azure",
  "azure-anthropic",
  "groq",
  "xai",
  "xai-oauth",
  "kimi",
  "pi",
  "openai-compatible",
  "moa",
] as const;

export const CUSTOM_LLM_PROVIDER_TYPES = [
  "moonshot",
  "opencode",
  "opencode-go",
  "google-vertex",
  "zai",
  "glm",
  "vercel-ai-gateway",
  "cerebras",
  "mistral",
  "github-copilot",
  "nano-gpt",
  "qwencloud",
  "qwen-portal",
  "minimax",
  "minimax-portal",
  "xiaomi",
  "venice",
  "synthetic",
  "morse",
  "atlascloud",
  "atlara",
  "hopscotch",
  "bf16",
  "cheaperinference",
  "scrokroad",
  "trustedrouter",
  "nodecode",
  "kimi-code",
  "kimi-coding",
  "anthropic-compatible",
  "atomic-chat",
  "hf-agents",
  "mlx",
  "omlx",
  "rapid-mlx",
  "this-computer",
] as const;

export const LLM_PROVIDER_TYPES = [
  ...BUILTIN_LLM_PROVIDER_TYPES,
  ...CUSTOM_LLM_PROVIDER_TYPES,
] as const;

export type LLMProviderType = (typeof LLM_PROVIDER_TYPES)[number];

/** Display names, icons and colors for LLM providers. */
export const LLM_PROVIDER_DISPLAY: Record<string, { name: string; icon: string; color: string }> = {
  anthropic: { name: "Claude", icon: "\u{1F9E0}", color: "#d97706" },
  bedrock: { name: "Bedrock", icon: "\u{2601}\uFE0F", color: "#ff9900" },
  ollama: { name: "Ollama", icon: "\u{1F999}", color: "#0ea5e9" },
  omlx: { name: "oMLX", icon: "\u{1F9E0}", color: "#14b8a6" },
  "rapid-mlx": { name: "Rapid-MLX", icon: "\u{26A1}", color: "#f97316" },
  mlx: { name: "MLX (Apple Silicon)", icon: "\u{1F9E0}", color: "#8b5cf6" },
  gemini: { name: "Gemini", icon: "\u{2728}", color: "#6366f1" },
  openrouter: { name: "OpenRouter", icon: "\u{1F310}", color: "#8b5cf6" },
  openai: { name: "OpenAI", icon: "\u{1F916}", color: "#10b981" },
  deepseek: { name: "DeepSeek", icon: "\u{25C6}", color: "#2563eb" },
  azure: { name: "Azure OpenAI", icon: "\u{1F7E6}", color: "#0078d4" },
  "azure-anthropic": {
    name: "Azure Anthropic",
    icon: "\u{1F7E6}",
    color: "#0078d4",
  },
  groq: { name: "Groq", icon: "\u{26A1}", color: "#f97316" },
  xai: { name: "xAI", icon: "\u{1F4A0}", color: "#ef4444" },
  "xai-oauth": { name: "Grok OAuth", icon: "\u{1F4A0}", color: "#ef4444" },
  kimi: { name: "Kimi", icon: "\u{1F319}", color: "#a855f7" },
  pi: { name: "Pi", icon: "\u{1F7E3}", color: "#ec4899" },
  "openai-compatible": {
    name: "OpenAI-Compatible",
    icon: "\u{1F517}",
    color: "#64748b",
  },
  "this-computer": { name: "On this computer", icon: "\u{1F4BB}", color: "#0f766e" },
  "atomic-chat": { name: "Atomic Chat", icon: "\u{269B}\uFE0F", color: "#0f766e" },
  moa: { name: "Mixture of Agents", icon: "\u{2699}\uFE0F", color: "#0f766e" },
  "nano-gpt": { name: "NanoGPT", icon: "\u{2728}", color: "#22c55e" },
  opencode: { name: "OpenCode Zen", icon: "\u{1F517}", color: "#111827" },
  "opencode-go": { name: "OpenCode Go", icon: "\u{1F517}", color: "#111827" },
};

export interface CachedModelInfo {
  key: string;
  displayName: string;
  description: string;
  contextLength?: number; // For OpenRouter models
  size?: number; // For Ollama models (in bytes)
  reasoningEfforts?: LLMReasoningEffort[];
}

/**
 * Request settings for the model a task is pinned to (`cowork run --effort`,
 * `--context-window`, `--replay-reasoning`). They describe that model only, so they are
 * dropped when the task moves to another one.
 */
export interface TaskModelOptions {
  /** Sent with every model call, also to endpoints that get no effort by default. */
  reasoningEffort?: LLMReasoningEffort;
  /** The model's context window in tokens; replaces the built-in value for this task. */
  contextWindow?: number;
  /** Send earlier `reasoning_content` back on Chat Completions endpoints. */
  replayReasoning?: boolean;
}

export interface CustomProviderConfig {
  apiKey?: string;
  model?: string;
  baseUrl?: string;
  cachedModels?: CachedModelInfo[];
  fallbackProviders?: LLMProviderFallbackConfig[];
  failoverPrimaryRetryCooldownSeconds?: number;
  profileRoutingEnabled?: boolean;
  strongModelKey?: string;
  cheapModelKey?: string;
  automatedTaskModelKey?: string;
  preferStrongForVerification?: boolean;
  reasoningEffort?: LLMReasoningEffort;
}

export interface ProviderRoutingSettings {
  // Failover settings are per-provider as well so primary routes can diverge.
  fallbackProviders?: LLMProviderFallbackConfig[];
  failoverPrimaryRetryCooldownSeconds?: number;
  profileRoutingEnabled?: boolean;
  strongModelKey?: string;
  cheapModelKey?: string;
  /** Optional model for automated tasks (scheduled, heartbeat, improvement) that have none of their own. Without it they use the same models as other tasks. */
  automatedTaskModelKey?: string;
  preferStrongForVerification?: boolean;
  reasoningEffort?: LLMReasoningEffort;
}

export interface LLMProviderFallbackConfig {
  providerType: LLMProviderType;
  modelKey?: string;
}

export interface MoaModelSlot {
  providerType: LLMProviderType;
  modelKey: string;
  maxTokens?: number;
  temperature?: number;
  roleInstruction?: string;
}

export interface MoaPreset {
  id: string;
  name: string;
  description?: string;
  enabled?: boolean;
  referenceModels: MoaModelSlot[];
  aggregator: MoaModelSlot;
  maxReferenceTokens?: number;
  maxReferenceCharsPerModel?: number;
  concurrency?: number;
}

export type OpenAIReasoningEffort = "none" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
export type AzureReasoningEffort =
  | "none"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max"
  | "extra_high";
export type LLMReasoningEffort = OpenAIReasoningEffort | AzureReasoningEffort;
export type LLMTextVerbosity = "low" | "medium" | "high";

export type PromptCacheSurface = "executor" | "followUps" | "chatMode" | "sideCalls";

export interface PromptCachingSettings {
  mode?: "auto" | "off";
  ttl?: "5m" | "1h";
  openRouterClaudeStrategy?: "explicit_system_and_3";
  strictStablePrefix?: boolean;
  surfaceCoverage?: {
    executor?: boolean;
    followUps?: boolean;
    chatMode?: boolean;
    sideCalls?: boolean;
  };
}

export type JevDecisionProvider = "typesafe" | "openrouter";

export type JevToolReviewMode = "off" | "observe" | "active";

export interface JevProviderSettings {
  apiKey?: string;
  /** Renderer-only presence flag; the stored credential itself never leaves the main process. */
  apiKeyConfigured?: boolean;
  /** Transient save instruction used to clear a stored credential. */
  clearApiKey?: boolean;
  baseUrl?: string;
  model?: string;
}

/** Structured-decision settings for TypeSafe Jev and its OpenRouter route. */
export interface JevSettingsData {
  enabled?: boolean;
  provider?: JevDecisionProvider;
  typesafe?: JevProviderSettings;
  openrouter?: JevProviderSettings & {
    /** Reuse the separately stored main OpenRouter credential when enabled. */
    reuseOpenRouterKey?: boolean;
  };
  /** Opt-in use of Jev for structured agent-team selection. */
  teamSelectionEnabled?: boolean;
  /** Opt-in use of Jev as a tool-review and harness-decision layer. */
  harnessEnabled?: boolean;
  /** Whether the optional harness observes decisions or actively escalates them. */
  toolReviewMode?: JevToolReviewMode;
  /** Opt-in adaptive cheap/strong model-profile routing in active harness mode. */
  modelRoutingEnabled?: boolean;
  /** Opt-in Jev selection of single-agent, team, multitask, or verification strategy. */
  adaptiveStrategyEnabled?: boolean;
  /** Opt-in filtering of browser action batches using the latest snapshot. */
  browserActionSelectionEnabled?: boolean;
  /** Opt-in Jev advice at bounded no-progress/loop checkpoints. */
  loopControlEnabled?: boolean;
  /** Opt-in Jev retention advice when deterministic context compaction is required. */
  contextCompactionEnabled?: boolean;
  /** Opt-in Jev reranking of already-eligible skills and tool families. */
  skillToolSelectionEnabled?: boolean;
  /** Opt-in Jev review of candidate final output and trace evidence. */
  outputGuardrailsEnabled?: boolean;
  timeoutMs?: number;
  maxRetries?: number;
}

/** Transient renderer-to-main-process request for testing Jev settings. */
export interface JevTestProviderRequest {
  settings: JevSettingsData;
  /** The unsaved main OpenRouter key from the adjacent provider settings form. */
  mainOpenRouterApiKey?: string;
}

export interface LLMSettingsData {
  providerType: LLMProviderType;
  modelKey: string;
  fallbackProviders?: LLMProviderFallbackConfig[];
  failoverPrimaryRetryCooldownSeconds?: number;
  promptCaching?: PromptCachingSettings;
  /** Opt-in daily refresh of model prices/limits from models.dev (one anonymous GET per day). */
  modelMetadataAutoRefresh?: boolean;
  jev?: JevSettingsData;
  anthropic?: {
    apiKey?: string;
    /** A saved subscription token was deleted and no API key has been added since. */
    legacySignInRemoved?: boolean;
  } & ProviderRoutingSettings;
  bedrock?: {
    region?: string;
    accessKeyId?: string;
    secretAccessKey?: string;
    sessionToken?: string;
    profile?: string;
    useDefaultCredentials?: boolean;
    model?: string;
  } & ProviderRoutingSettings;
  ollama?: {
    baseUrl?: string;
    model?: string;
    apiKey?: string; // Optional, for remote Ollama servers
  } & ProviderRoutingSettings;
  gemini?: {
    apiKey?: string;
    model?: string;
  } & ProviderRoutingSettings;
  openrouter?: {
    apiKey?: string;
    model?: string;
    baseUrl?: string;
    paretoMinCodingScore?: number;
  } & ProviderRoutingSettings;
  deepseek?: {
    apiKey?: string;
    model?: string;
    baseUrl?: string;
  } & ProviderRoutingSettings;
  openai?: {
    apiKey?: string;
    model?: string;
    reasoningEffort?: OpenAIReasoningEffort;
    textVerbosity?: LLMTextVerbosity;
    // OAuth tokens (alternative to API key)
    accessToken?: string;
    refreshToken?: string;
    tokenExpiresAt?: number;
    accountId?: string;
    email?: string;
    authMethod?: "api_key" | "oauth";
    /** ChatGPT plan from the sign-in token ("free", "go", "plus", ...), used for default models. */
    chatgptPlanType?: string;
    /**
     * Which ChatGPT sign-in produced the OAuth tokens: "siwc" is the official
     * Sign in with ChatGPT flow (public Responses API); unset/"codex" is the legacy
     * Codex-client flow (chatgpt.com backend).
     */
    oauthVariant?: "codex" | "siwc";
    /** Stable opaque SIWC host identifier (`urn:uuid:...`); kept across sign-outs. */
    siwcHostId?: string;
    /** Issued SIWC client ID (`oaiapp_...`) bound to `siwcSubject`; kept across sign-outs. */
    siwcClientId?: string;
    /** Validated ID-token `sub` for the SIWC registration. */
    siwcSubject?: string;
    /** Last SIWC ID token, used only as `id_token_hint` on reauthorization. */
    siwcIdToken?: string;
  } & Omit<ProviderRoutingSettings, "reasoningEffort">;
  azure?: {
    apiKey?: string;
    endpoint?: string;
    deployment?: string;
    deployments?: string[];
    apiVersion?: string;
    reasoningEffort?: AzureReasoningEffort;
  } & ProviderRoutingSettings;
  azureAnthropic?: {
    apiKey?: string;
    endpoint?: string;
    deployment?: string;
    deployments?: string[];
    apiVersion?: string;
  } & ProviderRoutingSettings;
  groq?: {
    apiKey?: string;
    model?: string;
    baseUrl?: string;
  } & ProviderRoutingSettings;
  xai?: {
    apiKey?: string;
    accessToken?: string;
    refreshToken?: string;
    tokenExpiresAt?: number;
    tokenEndpoint?: string;
    idToken?: string;
    authMethod?: "api_key" | "oauth";
    model?: string;
    baseUrl?: string;
  } & ProviderRoutingSettings;
  kimi?: {
    apiKey?: string;
    model?: string;
    baseUrl?: string;
  } & ProviderRoutingSettings;
  pi?: {
    provider?: string; // pi-ai KnownProvider (e.g. 'anthropic', 'openai', 'google')
    apiKey?: string;
    model?: string;
  } & ProviderRoutingSettings;
  openaiCompatible?: {
    apiKey?: string;
    baseUrl?: string;
    model?: string;
  } & ProviderRoutingSettings;
  moa?: {
    defaultPreset?: string;
    presets?: Record<string, MoaPreset>;
  } & ProviderRoutingSettings;
  hfAgents?: {
    baseUrl?: string;
    model?: string;
    apiKey?: string;
  } & ProviderRoutingSettings;
  /** Text-to-image model selection. Default tried first; backup used on failure. */
  imageGeneration?: {
    /** Primary provider route. Leave unset for automatic provider selection. */
    defaultProvider?: "openai" | "openai-codex" | "azure" | "openrouter" | "gemini";
    /** Primary model: GPT Image (OpenAI/Azure/OpenRouter) or nano-banana-2 (Gemini) */
    defaultModel?: "gpt-image-2" | "gpt-image-1.5" | "nano-banana-2";
    /** Fallback provider route. Leave unset for automatic provider fallback. */
    backupProvider?: "openai" | "openai-codex" | "azure" | "openrouter" | "gemini";
    /** Fallback model when default fails */
    backupModel?: "gpt-image-2" | "gpt-image-1.5" | "nano-banana-2";
    /** Provider attempt timeouts in seconds. Defaults to 300 seconds per provider. */
    timeouts?: {
      openai?: number;
      openaiCodex?: number;
      azure?: number;
      openrouter?: number;
      gemini?: number;
    };
    openai?: {
      apiKey?: string;
      model?: string;
    };
    azure?: {
      /** Dedicated API key for image generation (overrides the main Azure chat API key if set) */
      imageApiKey?: string;
      /** Dedicated endpoint for image generation (overrides the main Azure chat endpoint if set) */
      imageEndpoint?: string;
      imageDeployment?: string;
      imageApiVersion?: string;
    };
    gemini?: {
      apiKey?: string;
      model?: "nano-banana-2";
    };
    openrouter?: {
      apiKey?: string;
      baseUrl?: string;
      model?: string;
    };
    openaiCodex?: {
      model?: string;
    };
  };
  /** Text-to-video generation settings. Provider-specific config + routing. */
  videoGeneration?: {
    defaultProvider?: "openai-compatible" | "gemini" | "vertex" | "kling" | "local";
    fallbackProvider?: "openai-compatible" | "gemini" | "vertex" | "kling" | "local";
    /** Any service that speaks the OpenAI Videos API (`POST {baseUrl}/videos`). */
    openaiCompatible?: {
      apiKey?: string;
      /** API root the `/videos` routes hang off, e.g. https://api.example.com/v1 */
      baseUrl?: string;
      /** Model name as the service documents it. */
      model?: string;
      defaultDuration?: number;
      defaultAspectRatio?: "16:9" | "9:16" | "1:1";
      defaultResolution?: "480p" | "720p" | "1080p";
    };
    gemini?: {
      defaultModel?: "veo-3.1" | "veo-3.1-fast-preview" | "veo-3.0";
      defaultDuration?: number;
      defaultAspectRatio?: "16:9" | "9:16" | "1:1";
    };
    vertex?: {
      model?: "veo-3" | "veo-3.1";
      projectId?: string;
      location?: string;
      outputGcsUri?: string;
      accessToken?: string;
      defaultDuration?: number;
      defaultAspectRatio?: "16:9" | "9:16" | "1:1";
    };
    kling?: {
      apiKey?: string;
      baseUrl?: string;
      model?: string;
      defaultDuration?: number;
      defaultAspectRatio?: "16:9" | "9:16" | "1:1";
    };
    /** Open model run on this machine (Wan 2.2 via mlx-video). */
    local?: {
      pythonPath?: string;
      modelDir?: string;
      steps?: number;
      maxMinutes?: number;
    };
  };
  // Cached models from API (populated when user refreshes)
  cachedAnthropicModels?: CachedModelInfo[];
  cachedGeminiModels?: CachedModelInfo[];
  cachedOpenRouterModels?: CachedModelInfo[];
  cachedOllamaModels?: CachedModelInfo[];
  cachedBedrockModels?: CachedModelInfo[];
  cachedOpenAIModels?: CachedModelInfo[];
  cachedGroqModels?: CachedModelInfo[];
  cachedXaiModels?: CachedModelInfo[];
  cachedKimiModels?: CachedModelInfo[];
  cachedDeepSeekModels?: CachedModelInfo[];
  cachedPiModels?: CachedModelInfo[];
  cachedOpenAICompatibleModels?: CachedModelInfo[];
  customProviders?: Record<string, CustomProviderConfig>;
}

export interface LLMProviderInfo {
  type: LLMProviderType;
  name: string;
  configured: boolean;
  /** The provider's saved reasoning effort (shown when a conversation is pinned to it). */
  reasoningEffort?: LLMReasoningEffort;
  /** The model chosen for automated tasks on this provider, while profile-based routing is on. */
  automatedTaskModelKey?: string;
  /** The models for planning and for carrying out steps, while routing uses two. */
  routedModels?: { strong: string; cheap: string };
}

export interface LLMModelInfo {
  /** Active OpenAI access route, used for subscription-specific display labels. */
  openaiAuthMethod?: "api_key" | "oauth";
  key: string;
  displayName: string;
  description: string;
  reasoningEfforts?: LLMReasoningEffort[];
}

// Gateway / Channel types
export type ChannelType =
  | "telegram"
  | "discord"
  | "slack"
  | "whatsapp"
  | "imessage"
  | "signal"
  | "mattermost"
  | "matrix"
  | "line"
  | "bluebubbles"
  | "email"
  | "teams"
  | "googlechat"
  | "feishu"
  | "wecom"
  | "whatsapp_cloud"
  | "twilio_sms";
export type ChannelStatus = "disconnected" | "connecting" | "connected" | "error";
export type SecurityMode = "open" | "allowlist" | "pairing";

export type WebhookDeliveryState =
  | "queued"
  | "sent"
  | "delivered"
  | "read"
  | "failed"
  | "undelivered";

/** Operational health of a webhook-based channel (WhatsApp Cloud, Twilio SMS). */
export interface WebhookChannelHealth {
  lastInboundAt?: number;
  rejectedWebhooks: number;
  lastRejectedAt?: number;
  lastRejectedReason?: string;
  pendingInbound: number;
  failedInbound: Array<{ id: string; attempts: number; lastError?: string }>;
  deliveryCounts: Partial<Record<WebhookDeliveryState, number>>;
  recentDeliveryFailures: Array<{
    messageId: string;
    chatId: string;
    state: WebhookDeliveryState;
    at: number;
    errorCode?: string;
    errorMessage?: string;
  }>;
  heldReplies: Array<{ chatId: string; count: number; oldestHeldAt: number }>;
}

// Meeting artifacts (post-meeting transcripts and recordings)
/** "local": recorded on this computer by the meeting recorder. */
export type MeetingArtifactProvider = "teams" | "google-meet" | "local";

/** What the meeting recorder is doing. */
export type MeetingRecorderState = "idle" | "starting" | "recording" | "saving";

/**
 * Whether the computer's sound is recorded: "on"; "off" by the setting; "unavailable" when
 * the system didn't give it (no permission, not supported); "lost" when it stopped mid-way.
 */
export type MeetingCallAudio = "on" | "off" | "unavailable" | "lost";

export interface MeetingRecorderStatus {
  state: MeetingRecorderState;
  /** Epoch ms, while recording or saving. */
  startedAt?: number;
  callAudio?: MeetingCallAudio;
  /** Parts recorded so far, and how many of them are written down. */
  parts: number;
  partsWritten: number;
  /** A speech-to-text provider is set up in Settings > Voice. */
  transcriptionReady: boolean;
  microphone: "granted" | "denied" | "not-determined" | "restricted" | "unknown";
  /** The meeting saved most recently in this run. */
  lastArtifactId?: string;
  /** Why the last start or save failed, in words for the person. */
  lastError?: string;
}

export interface MeetingArtifactRecording {
  id: string;
  createdDateTime?: string;
  /** Set once the user has downloaded the recording on demand. */
  localPath?: string;
}

export interface MeetingArtifactSummary {
  id: string;
  provider: MeetingArtifactProvider;
  title: string;
  organizer?: string;
  startTime?: string;
  endTime?: string;
  joinUrl?: string;
  retrievedAt: string;
  markdownPath: string;
  cueCount: number;
  recordings: MeetingArtifactRecording[];
  /** Provider identifiers needed to fetch more content later (e.g. recordings). */
  sourceRef: Record<string, string>;
}

export type TeamsMeetingSyncState =
  | "disconnected"
  | "idle"
  | "syncing"
  | "error"
  | "auth_expired"
  | "blocked";

export interface TeamsMeetingSubscriptionView {
  id: string;
  expiresAt: string;
  lastRenewedAt?: string;
  lastNotificationAt?: string;
}

export interface TeamsMeetingStatus {
  state: TeamsMeetingSyncState;
  account?: string;
  lastSyncAt?: string;
  nextSyncAt?: string;
  lastError?: string;
  pendingJobs: number;
  failedJobs: Array<{ key: string; attempts: number; lastError?: string }>;
  artifactCount: number;
  subscription?: TeamsMeetingSubscriptionView;
  subscriptionError?: string;
}

export interface TeamsMeetingSettingsView {
  enabled: boolean;
  connected: boolean;
  clientId?: string;
  tenant?: string;
  pollIntervalMinutes: number;
  lookbackHours: number;
  notificationPublicUrl?: string;
  notificationPort: number;
}

export interface TeamsMeetingSettingsUpdate {
  enabled?: boolean;
  clientId?: string;
  tenant?: string;
  pollIntervalMinutes?: number;
  lookbackHours?: number;
  notificationPublicUrl?: string;
  notificationPort?: number;
}

export interface ChannelHealthResponse {
  status: ChannelStatus;
  health?: WebhookChannelHealth;
  [key: string]: unknown;
}

/**
 * Context type for channel messages (DM vs group chat)
 */
export type ContextType = "dm" | "group";

/**
 * Per-context security policy
 * Allows different security modes for DMs vs group chats
 */
export interface ContextPolicy {
  id: string;
  channelId: string;
  contextType: ContextType;
  securityMode: SecurityMode;
  /** Tool groups to deny in this context (e.g., 'group:memory') */
  toolRestrictions?: string[];
  createdAt: number;
  updatedAt: number;
}

export interface ChannelSpecialization {
  id: string;
  channelId: string;
  chatId?: string;
  threadId?: string;
  name?: string;
  workspaceId?: string;
  agentRoleId?: string;
  systemGuidance?: string;
  toolRestrictions?: string[];
  allowSharedContextMemory: boolean;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface CreateChannelSpecializationRequest {
  channelId: string;
  chatId?: string;
  threadId?: string;
  name?: string;
  workspaceId?: string;
  agentRoleId?: string;
  systemGuidance?: string;
  toolRestrictions?: string[];
  allowSharedContextMemory?: boolean;
  enabled?: boolean;
}

export interface UpdateChannelSpecializationRequest {
  id: string;
  chatId?: string | null;
  threadId?: string | null;
  name?: string | null;
  workspaceId?: string | null;
  agentRoleId?: string | null;
  systemGuidance?: string | null;
  toolRestrictions?: string[];
  allowSharedContextMemory?: boolean;
  enabled?: boolean;
}

/**
 * Channel security configuration with per-context policies
 */
export interface ChannelSecurityConfig {
  /** Default security mode (applies if no context policy exists) */
  mode: SecurityMode;
  /** Allowed users for allowlist mode */
  allowedUsers?: string[];
  /** Pairing code TTL in seconds */
  pairingCodeTTL?: number;
  /** Max pairing attempts before lockout */
  maxPairingAttempts?: number;
  /** Rate limit for messages per minute */
  rateLimitPerMinute?: number;
  /** Per-context security policies */
  contextPolicies?: {
    dm?: Partial<ContextPolicy>;
    group?: Partial<ContextPolicy>;
  };
}

export interface ChannelData {
  id: string;
  type: ChannelType;
  name: string;
  enabled: boolean;
  status: ChannelStatus;
  botUsername?: string;
  configReadError?: string;
  securityMode: SecurityMode;
  createdAt: number;
  config?: {
    selfChatMode?: boolean;
    progressRelayMode?: "minimal" | "curated";
    groupRoutingMode?: "all" | "mentionsOnly" | "mentionsOrCommands" | "commandsOnly";
    trustedGroupMemoryOptIn?: boolean;
    sendReadReceipts?: boolean;
    deduplicationEnabled?: boolean;
    responsePrefix?: string;
    ingestNonSelfChatsInSelfChatMode?: boolean;
    /** The owner's own account ids on this channel (SEC-16; see gateway-owner-ids.ts). */
    ownerUserIds?: string[];
    /** Explicit opt-in to owner-authorized Slack/Teams decision cards; default off. */
    decisionMessagesEnabled?: boolean;
    [key: string]: unknown;
  };
}

export interface ChannelUserData {
  id: string;
  channelId: string;
  channelUserId: string;
  displayName: string;
  username?: string;
  allowed: boolean;
  allowedDm?: boolean;
  allowedGroup?: boolean;
  lastSeenAt: number;
}

export interface AddChannelRequest {
  type: ChannelType;
  name: string;
  botToken?: string;
  securityMode?: SecurityMode;
  /**
   * Ambient inbox options (stored in channel config).
   * - ambientMode: log messages but only process explicit commands (messages starting with '/')
   * - silentUnauthorized: do not send "pairing required" / "unauthorized" replies
   */
  ambientMode?: boolean;
  silentUnauthorized?: boolean;
  // Discord-specific fields
  applicationId?: string;
  guildIds?: string[];
  // Slack-specific fields
  appToken?: string;
  signingSecret?: string;
  progressRelayMode?: "minimal" | "curated";
  // WhatsApp-specific fields
  allowedNumbers?: string[];
  selfChatMode?: boolean;
  groupRoutingMode?: "all" | "mentionsOnly" | "mentionsOrCommands" | "commandsOnly";
  telegramAllowedGroupChatIds?: string[];
  trustedGroupMemoryOptIn?: boolean;
  sendReadReceipts?: boolean;
  deduplicationEnabled?: boolean;
  responsePrefix?: string;
  ingestNonSelfChatsInSelfChatMode?: boolean;
  // iMessage-specific fields
  cliPath?: string;
  dbPath?: string;
  dmPolicy?: "open" | "allowlist" | "pairing" | "disabled";
  groupPolicy?: "open" | "allowlist" | "disabled";
  allowedContacts?: string[];
  captureSelfMessages?: boolean;
  // Signal-specific fields
  phoneNumber?: string;
  dataDir?: string;
  mode?: "native" | "daemon";
  trustMode?: "tofu" | "always" | "manual";
  sendTypingIndicators?: boolean;
  // Mattermost-specific fields
  mattermostServerUrl?: string;
  mattermostToken?: string;
  mattermostTeamId?: string;
  // Matrix-specific fields
  matrixHomeserver?: string;
  matrixUserId?: string;
  matrixAccessToken?: string;
  matrixDeviceId?: string;
  matrixRoomIds?: string[];
  // LINE-specific fields
  lineChannelAccessToken?: string;
  lineChannelSecret?: string;
  lineWebhookPort?: number;
  lineWebhookPath?: string;
  // BlueBubbles-specific fields
  blueBubblesServerUrl?: string;
  blueBubblesPassword?: string;
  blueBubblesWebhookPort?: number;
  blueBubblesWebhookSecret?: string;
  blueBubblesAllowedContacts?: string[];
  // Email-specific fields
  emailProtocol?: "imap-smtp" | "loom";
  emailAuthMethod?: "password" | "oauth";
  emailOauthProvider?: "microsoft";
  emailOauthClientId?: string;
  emailOauthClientSecret?: string;
  emailOauthTenant?: string;
  emailAccessToken?: string;
  emailRefreshToken?: string;
  emailTokenExpiresAt?: number;
  emailScopes?: string[];
  emailAddress?: string;
  emailPassword?: string;
  emailImapHost?: string;
  emailImapPort?: number;
  emailSmtpHost?: string;
  emailSmtpPort?: number;
  emailDisplayName?: string;
  emailAllowedSenders?: string[];
  emailSubjectFilter?: string;
  emailLoomBaseUrl?: string;
  emailLoomAccessToken?: string;
  emailLoomIdentity?: string;
  emailLoomMailboxFolder?: string;
  emailLoomPollInterval?: number;
  // Teams-specific fields
  appId?: string;
  appPassword?: string;
  tenantId?: string;
  webhookPort?: number;
  // Google Chat-specific fields
  serviceAccountKeyPath?: string;
  projectId?: string;
  webhookPath?: string;
  webhookSecret?: string;
  // Feishu-specific fields
  feishuAppId?: string;
  feishuAppSecret?: string;
  feishuVerificationToken?: string;
  feishuEncryptKey?: string;
  // WeCom-specific fields
  wecomCorpId?: string;
  wecomAgentId?: number;
  wecomSecret?: string;
  wecomToken?: string;
  wecomEncodingAESKey?: string;
  // WhatsApp Cloud-specific fields
  whatsappCloudPhoneNumberId?: string;
  whatsappCloudAccessToken?: string;
  whatsappCloudAppSecret?: string;
  whatsappCloudVerifyToken?: string;
  whatsappCloudFallbackTemplateName?: string;
  whatsappCloudFallbackTemplateLanguage?: string;
  // Twilio SMS-specific fields
  twilioAccountSid?: string;
  twilioAuthToken?: string;
  twilioFromNumber?: string;
  twilioMessagingServiceSid?: string;
  twilioWebhookPublicUrl?: string;
  twilioStatusPath?: string;
}

export interface UpdateChannelRequest {
  id: string;
  name?: string;
  securityMode?: SecurityMode;
  config?: {
    selfChatMode?: boolean;
    progressRelayMode?: "minimal" | "curated";
    groupRoutingMode?: "all" | "mentionsOnly" | "mentionsOrCommands" | "commandsOnly";
    trustedGroupMemoryOptIn?: boolean;
    sendReadReceipts?: boolean;
    deduplicationEnabled?: boolean;
    responsePrefix?: string;
    ingestNonSelfChatsInSelfChatMode?: boolean;
    [key: string]: unknown;
  };
}

// Extension / Plugin types
export type ExtensionType = "channel" | "tool" | "provider" | "integration";
export type ExtensionState = "loading" | "loaded" | "registered" | "active" | "error" | "disabled";

export interface ExtensionCapabilities {
  sendMessage?: boolean;
  receiveMessage?: boolean;
  attachments?: boolean;
  reactions?: boolean;
  inlineKeyboards?: boolean;
  groups?: boolean;
  threads?: boolean;
  webhooks?: boolean;
  e2eEncryption?: boolean;
}

export interface ExtensionData {
  name: string;
  displayName: string;
  version: string;
  description: string;
  author?: string;
  type: ExtensionType;
  state: ExtensionState;
  path: string;
  loadedAt: number;
  error?: string;
  capabilities?: ExtensionCapabilities;
  configSchema?: Record<string, unknown>;
}

// Webhook Tunnel types
export type TunnelProvider = "ngrok" | "tailscale" | "cloudflare" | "localtunnel";
export type TunnelStatus = "stopped" | "starting" | "running" | "error";

export interface TunnelConfig {
  provider: TunnelProvider;
  port: number;
  host?: string;
  ngrokAuthToken?: string;
  ngrokRegion?: "us" | "eu" | "ap" | "au" | "sa" | "jp" | "in";
  ngrokSubdomain?: string;
  tailscaleHostname?: string;
  cloudflareTunnelName?: string;
  autoStart?: boolean;
}

export interface TunnelStatusData {
  status: TunnelStatus;
  provider?: TunnelProvider;
  url?: string;
  error?: string;
  startedAt?: number;
}

export type SecureMcpTunnelTargetType = "cowork-host" | "http";
export type SecureMcpTunnelConnectionState =
  | "stopped"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error";

export interface SecureMcpTunnelPolicy {
  allowedTools: string[];
  readOnly: boolean;
  maxRequestBytes: number;
  maxResponseBytes: number;
  requestTimeoutMs: number;
}

export interface SecureMcpTunnelDisplayConfig {
  id: string;
  name: string;
  enabled: boolean;
  relayUrl: string;
  targetType: SecureMcpTunnelTargetType;
  targetUrl?: string;
  coworkHostPort?: number;
  policy: SecureMcpTunnelPolicy;
  createdAt: number;
  updatedAt: number;
  lastConnectedAt?: number;
  lastError?: string;
  hasClientToken: boolean;
  hasCallerToken: boolean;
}

export interface SecureMcpTunnelDisplaySettings {
  tunnels: SecureMcpTunnelDisplayConfig[];
}

export interface SecureMcpTunnelStatus {
  tunnelId: string;
  name: string;
  state: SecureMcpTunnelConnectionState;
  relayUrl: string;
  targetUrl: string;
  connectedAt?: number;
  lastConnectedAt?: number;
  lastError?: string;
  reconnectAttempts: number;
  lastRequestAt?: number;
}

export interface SecureMcpTunnelAuditEvent {
  id: string;
  tunnelId: string;
  timestamp: number;
  caller?: string;
  method: string;
  toolName?: string;
  approved: boolean;
  status: "success" | "blocked" | "error";
  durationMs?: number;
  error?: string;
}

// Search Provider types
export type SearchProviderType =
  | "tavily"
  | "exa"
  | "brave"
  | "serpapi"
  | "searxng"
  | "keenable"
  | "duckduckgo";
export type SearchType = "web" | "news" | "images";
export type WebSearchMode = "disabled" | "cached" | "live";

// Notion integration settings
export interface NotionSettingsData {
  enabled: boolean;
  apiKey?: string;
  notionVersion?: string;
  timeoutMs?: number;
}

export interface NotionConnectionTestResult {
  success: boolean;
  error?: string;
  name?: string;
  userId?: string;
}

export interface BoxBrainSettings {
  /** Enable the local, background Box knowledge index. */
  enabled: boolean;
  /** Workspace that owns the local index; imported memories remain globally searchable. */
  workspaceId?: string;
  /** Box folder ID to crawl. Box's root folder is "0". */
  rootFolderId: string;
  /** Minimum interval between background sync runs. */
  syncIntervalMinutes: number;
  /** Maximum number of files considered in one run. */
  maxItemsPerRun: number;
  /** Read text from changed files when the Box MCP tool is available. */
  includeContent: boolean;
  /** Ask Box AI for a compact summary of changed files when available. */
  useBoxAiSummaries: boolean;
  /** Run the existing reviewable Dreaming pass after new/changed files arrive. */
  improvementEnabled: boolean;
  /** Maximum text retained per file in the local index. */
  maxContentChars: number;
}

export type BoxBrainItemStatus = "indexed" | "metadata_only" | "skipped" | "error" | "deleted";
export type BoxBrainRunStatus = "completed" | "partial" | "failed" | "disabled" | "skipped";

export interface BoxBrainStatus {
  configured: boolean;
  enabled: boolean;
  running: boolean;
  workspaceId?: string;
  rootFolderId?: string;
  sourceId?: string;
  lastRunAt?: number;
  lastSuccessAt?: number;
  lastImprovementRunAt?: number;
  lastError?: string;
  lastDiscoveredCount: number;
  lastIndexedCount: number;
  lastUnchangedCount: number;
  lastSkippedCount: number;
  lastDeletedCount: number;
}

export interface BoxBrainSyncResult {
  success: boolean;
  status: "completed" | "partial" | "failed" | "disabled" | "skipped";
  sourceId?: string;
  discoveredCount: number;
  indexedCount: number;
  unchangedCount: number;
  skippedCount: number;
  deletedCount: number;
  improvementRunId?: string;
  error?: string;
}

// Box integration settings
export interface BoxSettingsData {
  enabled: boolean;
  accessToken?: string;
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  tokenExpiresAt?: number;
  scopes?: string[];
  /** Enable the hosted Box MCP server in addition to the native Box tool. */
  mcpEnabled?: boolean;
  timeoutMs?: number;
  /** Optional local company-brain indexing configuration. */
  brain?: BoxBrainSettings;
}

export interface BoxConnectionTestResult {
  success: boolean;
  error?: string;
  name?: string;
  userId?: string;
}

// OneDrive integration settings
export interface OneDriveSettingsData {
  enabled: boolean;
  accessToken?: string;
  driveId?: string;
  timeoutMs?: number;
}

export interface OneDriveConnectionTestResult {
  success: boolean;
  error?: string;
  name?: string;
  userId?: string;
  driveId?: string;
}

export interface GoogleWorkspaceAccount {
  email: string;
  name?: string;
  accessToken?: string;
  refreshToken?: string;
  tokenExpiresAt?: number;
  scopes?: string[];
  connectionMode?: GoogleWorkspaceConnectionMode;
  connectedAt?: number;
}

export type GoogleWorkspaceConnectionMode = "gmail" | "workspace";

// Google Drive/Gmail integration settings
export interface GoogleWorkspaceSettingsData {
  enabled: boolean;
  connectionMode?: GoogleWorkspaceConnectionMode;
  clientId?: string;
  clientSecret?: string;
  builtinOAuthClientAvailable?: boolean;
  accounts?: GoogleWorkspaceAccount[];
  activeAccountEmail?: string;
  accessToken?: string;
  refreshToken?: string;
  tokenExpiresAt?: number;
  scopes?: string[];
  timeoutMs?: number;
  /** Email address hint passed to Google's OAuth screen to pre-select the correct account */
  loginHint?: string;
}

export interface GoogleWorkspaceConnectionTestResult {
  success: boolean;
  error?: string;
  name?: string;
  userId?: string;
  email?: string;
  missingScopes?: string[];
}

export interface AgentMailSettingsData {
  enabled: boolean;
  apiKey?: string;
  baseUrl?: string;
  websocketUrl?: string;
  timeoutMs?: number;
  realtimeEnabled?: boolean;
}

export interface AgentMailConnectionTestResult {
  success: boolean;
  error?: string;
  podCount?: number;
  inboxCount?: number;
  baseUrl?: string;
}

export type AgentMailRealtimeConnectionState =
  | "disconnected"
  | "connecting"
  | "connected"
  | "error";

export interface AgentMailStatus {
  configured: boolean;
  connected: boolean;
  realtimeConnected: boolean;
  connectionState: AgentMailRealtimeConnectionState;
  baseUrl?: string;
  websocketUrl?: string;
  podCount?: number;
  inboxCount?: number;
  domainCount?: number;
  lastEventAt?: number;
  error?: string;
}

export interface AgentMailPod {
  podId: string;
  name?: string;
  clientId?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface AgentMailWorkspaceBinding {
  workspaceId: string;
  podId: string;
  podName?: string;
  createdAt: number;
  updatedAt: number;
}

export interface AgentMailInbox {
  podId: string;
  inboxId: string;
  email?: string;
  displayName?: string;
  clientId?: string;
  workspaceId?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface AgentMailDomainRecord {
  type: string;
  name: string;
  value: string;
  status?: string;
  priority?: number;
}

export interface AgentMailDomain {
  domainId: string;
  domain?: string;
  status?: string;
  feedbackEnabled: boolean;
  records: AgentMailDomainRecord[];
  podId: string;
  clientId?: string;
  workspaceId?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface AgentMailListEntry {
  direction: "send" | "receive" | "reply";
  listType: "allow" | "block";
  entry: string;
  entryType?: "email" | "domain";
  reason?: string;
  organizationId?: string;
  podId?: string;
  inboxId?: string;
  createdAt?: number;
}

export interface AgentMailApiKeySummary {
  apiKeyId: string;
  prefix: string;
  name?: string;
  podId?: string;
  inboxId?: string;
  createdAt?: number;
  permissions?: Record<string, boolean>;
}

// Dropbox integration settings
export interface DropboxSettingsData {
  enabled: boolean;
  accessToken?: string;
  timeoutMs?: number;
}

export interface DropboxConnectionTestResult {
  success: boolean;
  error?: string;
  name?: string;
  userId?: string;
  email?: string;
}

// SharePoint integration settings
export interface SharePointSettingsData {
  enabled: boolean;
  accessToken?: string;
  siteId?: string;
  driveId?: string;
  timeoutMs?: number;
}

export interface SharePointConnectionTestResult {
  success: boolean;
  error?: string;
  name?: string;
  userId?: string;
}

export interface SearchProviderInfo {
  type: SearchProviderType;
  name: string;
  description: string;
  configured: boolean;
  supportedTypes: SearchType[];
}

/** Recorded when web search was moved off a provider whose service shut down. */
export interface RetiredSearchProviderSwitch {
  /** The shut-down provider that was primary or fallback; it may no longer be a known type. */
  from: string;
  fromName: string;
  /** The provider now used as primary. */
  to: SearchProviderType;
  toName: string;
  /** ISO timestamp of the switch. */
  at: string;
}

export interface SearchConfigStatus {
  primaryProvider: SearchProviderType | null;
  fallbackProvider: SearchProviderType | null;
  providers: SearchProviderInfo[];
  isConfigured: boolean;
  /** Set once search was moved off a shut-down provider, so the UI can say so. */
  retiredProviderSwitch?: RetiredSearchProviderSwitch;
  searxng: {
    baseUrl?: string;
    allowPrivate: boolean;
  };
  /** Keenable is opt-in; `hasApiKey` says a key is saved without exposing it. */
  keenable?: {
    enabled: boolean;
    hasApiKey: boolean;
  };
}

// Guardrail Settings types
export interface GuardrailSettings {
  // Token Budget (per user turn; a follow-up message starts a new count)
  maxTokensPerTask: number;
  tokenBudgetEnabled: boolean;

  // Cost Budget (per task, in USD)
  maxCostPerTask: number;
  costBudgetEnabled: boolean;

  // Dangerous Command Blocking
  blockDangerousCommands: boolean;
  customBlockedPatterns: string[];

  // Auto-Approve Trusted Commands
  autoApproveTrustedCommands: boolean;
  trustedCommandPatterns: string[];

  // File Write Size Limit (in MB)
  maxFileSizeMB: number;
  fileSizeLimitEnabled: boolean;

  // Network Domain Allowlist
  enforceAllowedDomains: boolean;
  allowedDomains: string[];

  // Web Search Policy
  webSearchMode: WebSearchMode;
  webSearchMaxUsesPerTask: number;
  webSearchMaxUsesPerStep: number;
  webSearchAllowedDomains: string[];
  webSearchBlockedDomains: string[];

  // Max Iterations Per Task
  maxIterationsPerTask: number;
  iterationLimitEnabled: boolean;

  // Execution Continuation
  autoContinuationEnabled: boolean;
  defaultMaxAutoContinuations: number;
  defaultMinProgressScore: number;
  lifetimeTurnCapEnabled: boolean;
  defaultLifetimeTurnCap: number;
  compactOnContinuation: boolean;
  compactionThresholdRatio: number;
  loopWarningThreshold: number;
  loopCriticalThreshold: number;
  globalNoProgressCircuitBreaker: number;
  sideChannelDuringExecution: "paused" | "limited" | "enabled";
  sideChannelMaxCallsPerWindow: number;

  // Adaptive Style Engine
  /** Whether the agent can automatically adjust response style from observed user patterns. Default false. */
  adaptiveStyleEnabled: boolean;
  /** Max number of style-level shifts allowed per week (e.g. "balanced" → "terse"). Default 1. */
  adaptiveStyleMaxDriftPerWeek: number;

  // Cross-Channel Persona Coherence
  /** Enable channel-specific persona adaptation (Slack, Email, etc. get tailored communication styles). Default false. */
  channelPersonaEnabled: boolean;

  // Human-in-the-Loop Safety Gates
  /** Enable pre-flight risk classification before mutating tool execution. Default false. */
  hitlEnabled?: boolean;
  /** Minimum risk level that requires user confirmation ("low" gates everything, "high" only gates high-risk). Default: "high". */
  hitlRiskThreshold?: ConfirmationRisk;
}

// Default trusted command patterns (glob-like patterns)
export const DEFAULT_TRUSTED_COMMAND_PATTERNS = [
  "npm test*",
  "npm run *",
  "npm install*",
  "npm ci",
  "yarn test*",
  "yarn run *",
  "yarn install*",
  "yarn add *",
  "pnpm test*",
  "pnpm run *",
  "pnpm install*",
  "git status*",
  "git diff*",
  "git log*",
  "git branch*",
  "git show*",
  "git ls-files*",
  "ls *",
  "ls",
  "pwd",
  "date",
  "date *",
  "whoami",
  "hostname",
  "uname *",
  "cat *",
  "head *",
  "tail *",
  "wc *",
  "grep *",
  "find *",
  "echo *",
  "which *",
  "type *",
  "file *",
  "tree *",
  "node --version",
  "npm --version",
  "python --version",
  "python3 --version",
  "tsc --version",
  "cargo --version",
  "go version",
  "rustc --version",
];

// Default dangerous command patterns (regex, matched case-insensitively).
//
// These are a hard deny that applies even under Full access, so they must not
// fire on ordinary commands. Each one looks at a command word or a dangerous
// target instead of a bare substring: the old `curl.*\|.*sh` matched
// `| grep dashboard`, `rm\s+-rf\s+/` matched every absolute path, and `sudo`
// matched `rg sudo`. Patterns are written to stay linear on long input.

// Start of a simple command: string start or a shell separator, followed by
// optional wrapper commands (`env`, `nohup`, `xargs -0`, ...) and assignments.
const BLOCKED_SEGMENT_START =
  "(?:^|[;&|(){}`\\n\\r!]|\\$\\()\\s*" +
  "(?:(?:then|do|else|elif|time|exec|command|nohup|env|nice|timeout|stdbuf|xargs)" +
  "(?:\\s+(?:-\\S+|\\d[\\w.]*))*\\s+|[A-Za-z_]\\w*=\\S*\\s+)*";
// Pipe target that executes what it reads: a shell, optionally behind
// sudo/env/a path. `||` is a logical or, not a pipe.
const BLOCKED_PIPE_INTO =
  "\\b(?:curl|wget)\\b.*(?<!\\|)\\|(?!\\|)\\s*" +
  "(?:(?:[^\\s|;&]*/)?(?:sudo|doas|env|exec|command|nohup|time)(?:\\s+-\\S+)*\\s+|[A-Za-z_]\\w*=\\S*\\s+)*" +
  "(?:[^\\s|;&]*/)?";
const BLOCKED_SHELLS = "(?:ba|z|da|k|c|tc|fi|a)?sh";
const BLOCKED_WORD_END = "(?=$|[\\s;&|)`])";
// `rm` targets that wipe the machine or the home directory: /, /*, ~, $HOME,
// a top-level system directory, or a whole home directory. Deeper paths such
// as /tmp/build or /Users/me/proj/dist are ordinary cleanups.
const BLOCKED_TOP_LEVEL_DIRS =
  "Applications|Library|Network|System|Users|Volumes|bin|boot|cores|dev|etc|home|lib|lib64|opt|private|proc|root|sbin|srv|sys|usr|var";
const BLOCKED_RM_TARGET =
  "[\"']?(?:/\\*?|~/?\\*?|\\$\\{?HOME\\}?(?:/\\*?)?" +
  `|/(?:${BLOCKED_TOP_LEVEL_DIRS})(?:/\\*?)?` +
  "|/(?:Users|home)/[^/\\s;&|\"']+(?:/\\*?)?|\\*)[\"']?";

export interface BlockedCommandRule {
  /** Regex source, compiled with the `i` flag. */
  pattern: string;
  /** Plain-language description for the settings screen. */
  label: string;
}

export const DEFAULT_BLOCKED_COMMAND_RULES: readonly BlockedCommandRule[] = [
  {
    label: "sudo / su / doas",
    pattern: `${BLOCKED_SEGMENT_START}(?:\\S*/)?(?:sudo|su|doas)${BLOCKED_WORD_END}`,
  },
  {
    label: "rm of /, ~, $HOME, *, or a system directory",
    pattern: `(?<![\\w./-])rm(?:\\s[^;&|\\n\\r]*)?\\s${BLOCKED_RM_TARGET}${BLOCKED_WORD_END}`,
  },
  { label: "mkfs", pattern: "\\bmkfs\\b" },
  { label: "dd if=", pattern: "\\bdd\\s+if=" },
  { label: "dd of=/dev/...", pattern: "\\bdd\\b[^;&|\\n\\r]*\\bof=/dev/" },
  {
    label: "fork bomb",
    pattern: ":\\s*\\(\\s*\\)\\s*\\{\\s*:\\s*\\|\\s*:\\s*&\\s*\\}\\s*;\\s*:",
  },
  {
    label: "curl/wget piped into a shell",
    pattern: `${BLOCKED_PIPE_INTO}${BLOCKED_SHELLS}${BLOCKED_WORD_END}`,
  },
  {
    // Only when the interpreter runs stdin as code: `python3`, `node -`.
    // `python3 -c "..."`, `python3 -m json.tool`, and `node script.js` read
    // the download as data.
    label: "curl/wget piped into python, perl, ruby, or node",
    pattern: `${BLOCKED_PIPE_INTO}(?:python[\\d.]*|perl|ruby|node)(?:\\s+-{1,2}[\\w-]*(?:=\\S*)?)*\\s*(?=$|[;&|)])`,
  },
  {
    label: "shell running a curl/wget download",
    pattern: `\\b${BLOCKED_SHELLS}\\s+(?:-\\S+\\s+)*(?:<\\(|["']?\\$\\()\\s*(?:curl|wget)\\b`,
  },
  { label: "chmod 777", pattern: "\\bchmod\\s+(?:-\\S+\\s+)*0?777\\b" },
  { label: "write to a raw disk device", pattern: ">\\s*/dev/(?:sd|disk|rdisk|nvme|hd)" },
  { label: "mv /*", pattern: "\\bmv\\s+/\\*" },
  { label: "format c:", pattern: "format\\s+c:" },
  { label: "del /f /s /q", pattern: "del\\s+/f\\s+/s\\s+/q" },
];

export const DEFAULT_BLOCKED_COMMAND_PATTERNS: string[] = DEFAULT_BLOCKED_COMMAND_RULES.map(
  (rule) => rule.pattern,
);

// ============ Artifact Reputation Types ============

// App Update types
export type UpdateMode = "git" | "npm" | "electron-updater";

/** Who asked for an update check. Omitted means manual. */
export type UpdateCheckIntent = "manual" | "background";

/**
 * - live: release metadata retrieved during this check.
 * - no_release: the release endpoint reported that nothing is published.
 * - unavailable: a source checkout could not verify origin/main.
 */
export type UpdateCheckSource = "live" | "no_release" | "unavailable";

export interface UpdateCheckProvenance {
  source: UpdateCheckSource;
  /** When this check ran. */
  checkedAt: number;
  /** Why an unavailable source-checkout check could not verify origin/main. */
  networkError?: string;
}

export interface UpdateInfo {
  available: boolean;
  currentVersion: string;
  latestVersion: string;
  /** Source checkout discovery against origin/main, including failed checks. */
  sourceUpdateStatus?: "current" | "new_target" | "unavailable";
  releaseNotes?: string;
  releaseUrl?: string;
  publishedAt?: string;
  updateMode: UpdateMode;
  supported: boolean;
  minimumSystemVersion?: string;
  minimumSystemLabel?: string;
  lastCompatibleVersion?: string;
  unsupportedReason?: string;
  recoveryCommand?: string;
  provenance: UpdateCheckProvenance;
}

export interface UpdateProgress {
  phase:
    | "checking"
    | "downloading"
    | "verifying"
    | "extracting"
    | "installing"
    | "complete"
    | "cancelled"
    | "error";
  percent?: number;
  message: string;
  bytesDownloaded?: number;
  bytesTotal?: number;
}

/** How the app treats new releases it finds on its own (Settings > Updates and the update window). */
export interface UpdatePreferences {
  /** Download packaged updates in the background as soon as they are found. */
  autoDownload: boolean;
  /** A version the user chose to skip; background checks stay quiet about it. */
  skippedVersion?: string;
}

export const DEFAULT_UPDATE_PREFERENCES: UpdatePreferences = { autoDownload: false };

export interface AppVersionInfo {
  version: string;
  isDev: boolean;
  isGitRepo: boolean;
  isNpmGlobal: boolean;
  gitBranch?: string;
  gitCommit?: string;
}

// Migration status (for showing one-time notifications after app rename)
export interface MigrationStatus {
  migrated: boolean;
  notificationDismissed: boolean;
  timestamp?: string;
}

// Task Queue types
export const MIN_QUEUE_TASK_TIMEOUT_MINUTES = 5;
export const MAX_QUEUE_TASK_TIMEOUT_MINUTES = 24 * 60;

export interface QueueSettings {
  maxConcurrentTasks: number; // Default: 8, min: 1, max: 20
  taskTimeoutMinutes: number; // Default: 24 hours, min: 5 min, max: 24 hours. Last-resort watchdog for stuck tasks.
}

export interface QueueStatus {
  runningCount: number;
  queuedCount: number;
  runningTaskIds: string[];
  queuedTaskIds: string[];
  maxConcurrent: number;
}

export const DEFAULT_QUEUE_SETTINGS: QueueSettings = {
  maxConcurrentTasks: 8,
  taskTimeoutMinutes: MAX_QUEUE_TASK_TIMEOUT_MINUTES,
};

// Watchdog control loop (src/electron/agent/watchdog): an independent schedule outside the
// agent loop that recovers infrastructure failures and nudges tasks that drift.
export interface WatchdogSettings {
  /** Off until the user turns it on. */
  enabled: boolean;
  /** How often the watchdog runs, in minutes. */
  intervalMinutes: number;
  /** A running task with no event and no live activity lease for this long is stalled. */
  stallMinutes: number;
  /** A task must have run this long before the model judges its progress. */
  progressCheckAfterMinutes: number;
  /** Let the watchdog cancel a task that keeps drifting after it was paused once. */
  allowCancel: boolean;
}

export const WATCHDOG_SETTINGS_LIMITS = {
  intervalMinutes: { min: 1, max: 60 },
  stallMinutes: { min: 5, max: 24 * 60 },
  progressCheckAfterMinutes: { min: 5, max: 24 * 60 },
} as const;

export const DEFAULT_WATCHDOG_SETTINGS: WatchdogSettings = {
  enabled: false,
  intervalMinutes: 5,
  stallMinutes: 20,
  progressCheckAfterMinutes: 15,
  allowCancel: false,
};

/** Which watchdog pass made a decision. */
export type WatchdogPass = "infrastructure" | "progress" | "sleep_recovery";

/** What the watchdog did about a task. "none" records a check that needed no action. */
export type WatchdogAction =
  | "none"
  | "steer"
  | "pause"
  | "cancel"
  | "resume"
  | "requeue"
  | "retry"
  | "reclaim_leases";

export type WatchdogVerdict = "progressing" | "drifting" | "unknown";

/** One watchdog decision, as stored in the task event log (event type "watchdog"). */
export interface WatchdogDecision {
  taskId: string;
  pass: WatchdogPass;
  action: WatchdogAction;
  /** Why, in a sentence a person can read. */
  reason: string;
  at: number;
  verdict?: WatchdogVerdict;
  /** What the task appeared to loop on, when the progress judge said "drifting". */
  loopingOn?: string;
  /** Who judged progress: "model:<provider>/<model>" or "heuristic". */
  judge?: string;
  /** Consecutive "drifting" verdicts, including this one. */
  driftStrikes?: number;
  /** Recovery attempt number for retries and resumes. */
  attempt?: number;
  /** Deterministic progress signals from the progress score engine. */
  signals?: {
    progressScore: number;
    loopRiskIndex: number;
    repeatedFingerprintCount: number;
  };
  /** Time the host spent suspended, for sleep recovery decisions. */
  suspendedMs?: number;
}

// Toast notification types for UI
export interface ToastNotification {
  id: string;
  type: "success" | "error" | "info" | "warning";
  /** Drawn instead of the icon that belongs to `type`. */
  icon?: "star";
  title: string;
  message?: string;
  taskId?: string;
  approvalId?: string;
  persistent?: boolean;
  durationMs?: number;
  action?: {
    label: string;
    callback: () => void;
    variant?: "primary" | "secondary" | "danger";
    dismissOnClick?: boolean;
  };
  actions?: Array<{
    label: string;
    callback: () => void;
    variant?: "primary" | "secondary" | "danger";
    dismissOnClick?: boolean;
  }>;
}

// Custom User Skills
export interface SkillParameter {
  name: string;
  type: "string" | "number" | "boolean" | "select";
  description: string;
  required?: boolean;
  default?: string | number | boolean;
  options?: string[]; // For 'select' type
}

export type SkillType = "task" | "guideline";

// Skill source indicates where a skill was loaded from (precedence: workspace > managed > external > bundled)
export type SkillSource = "bundled" | "managed" | "external" | "workspace";

// Requirements that must be met for a skill to be eligible
export interface SkillRequirements {
  tools?: string[]; // Required tool capabilities from the runtime
  bins?: string[]; // All these binaries must exist
  anyBins?: string[]; // At least one of these binaries must exist
  env?: string[]; // All these environment variables must be set
  config?: string[]; // All these config paths must be truthy
  os?: ("darwin" | "linux" | "win32")[]; // Must be one of these platforms
}

// Installation specification for a skill dependency
export interface SkillInstallSpec {
  id: string;
  kind: "brew" | "npm" | "go" | "download";
  label: string;
  formula?: string; // For brew installations
  package?: string; // For npm/go installations
  module?: string; // For go installations
  url?: string; // For download installations
  bins?: string[]; // Binaries provided by this installation
  os?: string[]; // OS restrictions for this install option
}

// Controls how users and the model can invoke a skill
export interface SkillInvocationPolicy {
  userInvocable?: boolean; // Can be called via /command (default: true)
  disableModelInvocation?: boolean; // Prevent model from auto-using (default: false)
}

// Skill metadata for registry and extended features
export interface SkillMetadata {
  completedTaskHistory?: CompletedTaskSkillHistory;
  version?: string;
  author?: string;
  homepage?: string;
  repository?: string;
  license?: string;
  tags?: string[];
  primaryEnv?: string; // Main environment variable for API key etc.
  pluginSource?: string; // Plugin that registered this skill
  authoring?: {
    complexity?: "low" | "medium" | "high";
  };
  routing?: {
    useWhen?: string;
    dontUseWhen?: string;
    outputs?: string;
    successCriteria?: string;
    expectedArtifacts?: string[];
    keywords?: string[]; // Explicit trigger phrases for high-confidence routing
    examples?: {
      positive: string[];
      negative: string[];
    };
  };
}

export interface CustomSkill {
  id: string;
  name: string;
  description: string;
  icon: string; // Emoji or icon name
  prompt: string; // Prompt template with {{parameter}} placeholders (for tasks) or guidelines content (for guidelines)
  parameters?: SkillParameter[];
  category?: string; // For grouping skills
  enabled?: boolean;
  filePath?: string; // Path to the skill file (for editing)
  priority?: number; // Lower numbers appear first in dropdown (default: 100)
  type?: SkillType; // 'task' (default) = executable skill, 'guideline' = injected into system prompt
  // New fields for skill registry support
  source?: SkillSource; // Where the skill was loaded from
  requires?: SkillRequirements; // Requirements for eligibility
  install?: SkillInstallSpec[]; // Installation options for dependencies
  invocation?: SkillInvocationPolicy; // How the skill can be invoked
  metadata?: SkillMetadata; // Extended metadata
}

// Skill eligibility status after checking requirements
export interface SkillEligibility {
  eligible: boolean;
  disabled: boolean;
  blockedByAllowlist: boolean;
  missing: {
    bins: string[];
    anyBins: string[];
    env: string[];
    config: string[];
    os: string[];
  };
}

// Full skill status for UI display
export interface SkillStatusEntry extends CustomSkill {
  eligible: boolean;
  disabled: boolean;
  blockedByAllowlist: boolean;
  requirements: {
    bins: string[];
    anyBins: string[];
    env: string[];
    config: string[];
    os: string[];
  };
  missing: {
    bins: string[];
    anyBins: string[];
    env: string[];
    config: string[];
    os: string[];
  };
  securityReport?: CapabilitySecurityReport;
  /** The ClawHub skill this one was installed from, worked out by CoWork and never by the skill. */
  clawHub?: ClawHubSkillRef;
}

/**
 * A skill copy the loader did not use because another copy with the same id won.
 * - `stale_bundled_copy`: a managed copy that matches a bundled version shipped earlier;
 *   the current bundled skill is used instead.
 * - `overridden_by_managed`: a bundled skill the user's own managed skill overrides.
 */
export interface ShadowedSkillCopy {
  id: string;
  name: string;
  filePath: string;
  source: SkillSource;
  reason: "stale_bundled_copy" | "overridden_by_managed";
  activeSource: SkillSource;
}

// Status report for all skills
export interface SkillStatusReport {
  workspaceDir: string;
  managedSkillsDir: string;
  bundledSkillsDir: string;
  externalSkillDirs: string[];
  skills: SkillStatusEntry[];
  shadowedSkills?: ShadowedSkillCopy[];
  summary: {
    total: number;
    eligible: number;
    disabled: number;
    missingRequirements: number;
  };
}

// Registry search result
export interface SkillRegistryEntry {
  id: string;
  name: string;
  description: string;
  version: string;
  source?: "cowork" | "clawhub";
  author?: string;
  /** ClawHub only: the author's handle. An id is unique only together with it. */
  ownerHandle?: string;
  downloads?: number;
  stars?: number;
  installsCurrent?: number;
  installsAllTime?: number;
  rating?: number;
  tags?: string[];
  icon?: string;
  category?: string;
  updatedAt?: string;
  homepage?: string;
}

// Registry search response
export interface SkillSearchResult {
  query: string;
  total: number;
  page: number;
  pageSize: number;
  results: SkillRegistryEntry[];
  /** The catalog could not be reached, so an empty list doesn't mean that nothing matches. */
  failed?: true;
}

// Install progress event
export interface SkillInstallProgress {
  skillId: string;
  status: "downloading" | "extracting" | "installing" | "completed" | "failed";
  progress?: number; // 0-100
  message?: string;
  error?: string;
}

export type CapabilityBundleKind = "skill" | "plugin-pack";

export type CapabilitySecurityVerdict = "clean" | "warning" | "quarantined";

export type CapabilitySecuritySeverity = "info" | "warning" | "critical";

export type CapabilitySecurityImportSource =
  | "registry"
  | "clawhub"
  | "url"
  | "git"
  | "managed"
  | "unmanaged-local"
  | "local-import";

export interface CapabilitySecurityFinding {
  code: string;
  severity: CapabilitySecuritySeverity;
  message: string;
  path?: string;
  detail?: string;
}

export interface CapabilitySecurityReport {
  bundleKind: CapabilityBundleKind;
  bundleId: string;
  displayName?: string;
  source: CapabilitySecurityImportSource;
  managed: boolean;
  scannedAt: string;
  verdict: CapabilitySecurityVerdict;
  summary: string;
  bundleDigest: string;
  findings: CapabilitySecurityFinding[];
  packagesChecked: Array<{
    ecosystem: "npm" | "PyPI";
    name: string;
    malicious: boolean;
    advisoryIds?: string[];
  }>;
  intelligenceUnavailable: boolean;
  evaluators?: Array<{
    name: "cowork-tier1" | "nvidia-skillevaluator";
    status: "passed" | "failed" | "unavailable" | "skipped";
    checks: string[];
    version?: string;
    detail?: string;
  }>;
}

export interface InstallSecurityOutcome {
  state: "installed" | "installed_with_warning" | "quarantined" | "failed";
  summary?: string;
  report?: CapabilitySecurityReport;
}

export interface QuarantinedImportRecord {
  id: string;
  bundleKind: CapabilityBundleKind;
  bundleId: string;
  displayName?: string;
  quarantinedAt: string;
  summary: string;
  report: CapabilitySecurityReport;
}

export interface ImportSecurityReportRequest {
  bundleKind: CapabilityBundleKind;
  bundleId: string;
  location?: "active" | "quarantine";
  quarantineId?: string;
}

export interface RetryQuarantinedImportResult {
  success: boolean;
  outcome: InstallSecurityOutcome;
  item?: QuarantinedImportRecord | null;
  restored?: boolean;
  error?: string;
}

export interface SkillsConfig {
  skillsDirectory: string; // Default: ~/Library/Application Support/cowork-os/skills/
  externalSkillDirectories?: string[];
  enabledSkillIds: string[];
  registryUrl?: string; // Default: https://skill-hub.com
  autoUpdate?: boolean; // Auto-update managed skills
  allowlist?: string[]; // Only allow these skill IDs (if set)
  denylist?: string[]; // Block these skill IDs
  suggestSkillsFromWork?: boolean; // Offer skill drafts in conversations (default: on)
}

// ============ Notification Types ============

export type NotificationType =
  | "task_completed"
  | "task_failed"
  | "scheduled_task"
  | "input_required"
  | "companion_suggestion"
  | "info"
  | "warning"
  | "error";

export interface AppNotification {
  agentRoleId?: string;
  /** False stores an inbox item without requesting a desktop alert. */
  desktopAlert?: boolean;
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  read: boolean;
  createdAt: number;
  // Optional: link to a task
  taskId?: string;
  // Optional: link to a cron job
  cronJobId?: string;
  // Optional: workspace context
  workspaceId?: string;
  personalAppId?: string;
  personalAppRowId?: string;
  suggestionId?: string;
  recommendedDelivery?: "briefing" | "inbox" | "nudge";
  companionStyle?: "email" | "note";
  /** Where clicking it leads when it has no task: `memory_review` = Settings > Memory > Review. */
  openTarget?: NotificationOpenTarget;
}

export type NotificationOpenTarget = "memory_review" | "personal_app_record";

export interface NotificationStoreFile {
  version: 1;
  notifications: AppNotification[];
}

// ============ Automation Outcome Types ============

export type AutomationRunSource =
  | "heartbeat"
  | "strategic_planner"
  | "cron"
  | "daily_plan"
  | "subconscious"
  | "memory_dreaming";

export type AutomationRunUsefulness = "actionable" | "informational" | "low_value" | "failed";

export type AutomationRunTrigger =
  | "startup"
  | "schedule"
  | "manual"
  | "heartbeat"
  | "hook"
  | "cron"
  | "api";

export interface AutomationRunEvidenceRef {
  type: string;
  id?: string;
  label: string;
}

export interface AutomationRunOutcomeMetrics {
  changedIssueCount?: number;
  createdIssueCount?: number;
  updatedIssueCount?: number;
  dispatchedTaskCount?: number;
  checkedSurfaceCount?: number;
  failedCheckCount?: number;
  suppressedOutputCount?: number;
  [key: string]: unknown;
}

export interface AutomationRunOutcome {
  id: string;
  source: AutomationRunSource;
  sourceRunId?: string;
  taskId?: string;
  workspaceId?: string;
  companyId?: string;
  agentRoleId?: string;
  title: string;
  summary: string;
  usefulness: AutomationRunUsefulness;
  trigger: AutomationRunTrigger;
  /** Stable digest of the meaningful output, excluding run-specific IDs. */
  changeHash?: string;
  /** Stable owner-scoped identity used to suppress repeated notifications. */
  notificationKey?: string;
  metrics?: AutomationRunOutcomeMetrics;
  evidenceRefs?: AutomationRunEvidenceRef[];
  nextAction?: string;
  notificationRecommended: boolean;
  notificationReason?: string;
  notificationDeliveredAt?: number;
  /** Set when a notification was intentionally suppressed because the output was unchanged. */
  notificationSkippedAt?: number;
  notificationSkipReason?: string;
  createdAt: number;
}

export type CreateAutomationRunOutcomeInput = Omit<
  AutomationRunOutcome,
  | "id"
  | "createdAt"
  | "notificationDeliveredAt"
  | "notificationSkippedAt"
  | "notificationSkipReason"
> & {
  id?: string;
  createdAt?: number;
  notificationDeliveredAt?: number;
};

export interface AutomationRunOutcomeListRequest {
  source?: AutomationRunSource;
  usefulness?: AutomationRunUsefulness;
  workspaceId?: string;
  companyId?: string;
  limit?: number;
  offset?: number;
}

export interface AutomationRunOutcomeSummary {
  total: number;
  actionable: number;
  informational: number;
  lowValue: number;
  failed: number;
}

// ============ Hooks (Webhooks & Gmail Pub/Sub) Types ============

export interface HooksSettingsData {
  enabled: boolean;
  token: string;
  path: string;
  maxBodyBytes: number;
  port: number;
  host: string;
  presets: string[];
  mappings: HookMappingData[];
  gmail?: GmailHooksSettingsData;
  resend?: ResendHooksSettingsData;
}

export interface HookMappingData {
  id?: string;
  match?: {
    path?: string;
    source?: string;
    type?: string;
  };
  action?: "wake" | "agent";
  wakeMode?: "now" | "next-heartbeat";
  name?: string;
  sessionKey?: string;
  messageTemplate?: string;
  textTemplate?: string;
  deliver?: boolean;
  channel?: ChannelType | "last";
  to?: string;
  model?: string;
  thinking?: string;
  timeoutSeconds?: number;
}

export interface GmailHooksSettingsData {
  account?: string;
  label?: string;
  topic?: string;
  subscription?: string;
  pushToken?: string;
  hookUrl?: string;
  includeBody?: boolean;
  maxBytes?: number;
  renewEveryMinutes?: number;
  model?: string;
  thinking?: string;
  serve?: {
    bind?: string;
    port?: number;
    path?: string;
  };
  tailscale?: {
    mode?: "off" | "serve" | "funnel";
    path?: string;
    target?: string;
  };
}

export interface ResendHooksSettingsData {
  webhookSecret?: string;
  allowUnsafeExternalContent?: boolean;
}

export interface HooksStatus {
  enabled: boolean;
  serverRunning: boolean;
  serverAddress?: { host: string; port: number };
  gmailWatcherRunning: boolean;
  gmailAccount?: string;
  gogAvailable: boolean;
}

// ============ Control Plane (WebSocket Gateway) Types ============

/**
 * Tailscale mode options
 */
export type TailscaleMode = "off" | "serve" | "funnel";

/**
 * Control Plane settings for UI
 */
export interface ControlPlaneSettingsData {
  enabled: boolean;
  port: number;
  host: string;
  token: string; // Will be masked in UI
  handshakeTimeoutMs: number;
  heartbeatIntervalMs: number;
  maxPayloadBytes: number;
  tailscale: {
    mode: TailscaleMode;
    resetOnExit: boolean;
  };
  /** Connection mode: 'local' to host server, 'remote' to connect to external gateway */
  connectionMode?: ControlPlaneConnectionMode;
  /** Remote gateway configuration (used when connectionMode is 'remote') */
  remote?: RemoteGatewayConfig;
  /** Saved remote devices shown in the Devices UI */
  savedRemoteDevices?: SavedRemoteGatewayDevice[];
  /** Saved remote device currently mapped to the active remote config */
  activeRemoteDeviceId?: string;
  /** Managed devices shown in the Devices fleet UI */
  managedDevices?: ManagedDevice[];
  /** Currently selected managed device for legacy remote actions */
  activeManagedDeviceId?: string;
}

/**
 * Control Plane client info
 */
export interface ControlPlaneClientInfo {
  id: string;
  remoteAddress: string;
  deviceName?: string;
  authenticated: boolean;
  scopes: string[];
  connectedAt: number;
  lastActivityAt: number;
}

/**
 * Control Plane status
 */
export interface ControlPlaneStatus {
  enabled: boolean;
  running: boolean;
  address?: {
    host: string;
    port: number;
    wsUrl: string;
  };
  clients: {
    total: number;
    authenticated: number;
    pending: number;
    list: ControlPlaneClientInfo[];
  };
  tailscale: {
    active: boolean;
    mode?: TailscaleMode;
    hostname?: string;
    httpsUrl?: string;
    wssUrl?: string;
  };
}

/**
 * Tailscale availability status
 */
export interface TailscaleAvailability {
  installed: boolean;
  funnelAvailable: boolean;
  hostname: string | null;
}

/**
 * Platform of a managed device
 */
export type NodePlatform = "ios" | "android" | "macos" | "linux" | "windows";

// ============ SSH Tunnel Types ============

/**
 * SSH tunnel connection state
 */
export type SSHTunnelState = "disconnected" | "connecting" | "connected" | "reconnecting" | "error";

/**
 * SSH tunnel configuration for remote gateway access
 */
export interface SSHTunnelConfig {
  /** Enable SSH tunnel creation */
  enabled: boolean;
  /** Remote SSH host (IP or hostname) */
  host: string;
  /** SSH port (default: 22) */
  sshPort: number;
  /** SSH username */
  username: string;
  /** Path to SSH private key (optional, uses default if not specified) */
  keyPath?: string;
  /** Local port for the tunnel (default: 18789) */
  localPort: number;
  /** Remote port to forward to (default: 18789) */
  remotePort: number;
  /** Remote bind address (default: 127.0.0.1) */
  remoteBindAddress?: string;
  /** Auto-reconnect on connection loss */
  autoReconnect?: boolean;
  /** Reconnect delay in milliseconds */
  reconnectDelayMs?: number;
  /** Not used: a wanted tunnel is tried again without a limit. Older settings still hold it. */
  maxReconnectAttempts?: number;
  /** Connection timeout in milliseconds */
  connectionTimeoutMs?: number;
  /**
   * Host key the person confirmed in the app, as "<keytype> <base64>". When set it is the only
   * key accepted for this host; when unset the user's own OpenSSH known_hosts decides.
   */
  hostKey?: string;
}

/**
 * Why an SSH connection was refused at host-key verification:
 * - "unknown": no trusted key for the host yet (not pinned, not in known_hosts)
 * - "changed": the server presented a key that differs from the trusted one
 */
export type SSHHostKeyIssue = "unknown" | "changed";

/** A host key read from the server, shown to the person before they trust it */
export interface SSHHostKeyScanResult {
  /** Key type, e.g. ssh-ed25519 */
  keyType: string;
  /** Public key as "<keytype> <base64>", the form stored in SSHTunnelConfig.hostKey */
  publicKey: string;
  /** OpenSSH-style fingerprint, "SHA256:<unpadded base64>" */
  fingerprint: string;
}

/**
 * SSH tunnel status information
 */
export interface SSHTunnelStatus {
  /** Current tunnel state */
  state: SSHTunnelState;
  /** Tunnel configuration */
  config?: Partial<SSHTunnelConfig>;
  /** Time when tunnel was established */
  connectedAt?: number;
  /** Error message if state is 'error' */
  error?: string;
  /** Number of reconnect attempts */
  reconnectAttempts?: number;
  /** Process ID of the SSH process */
  pid?: number;
  /** Local tunnel endpoint (e.g., ws://127.0.0.1:18789) */
  localEndpoint?: string;
  /** Set when the last failure was a host-key verification failure */
  hostKeyIssue?: SSHHostKeyIssue;
}

// ============ Remote Gateway Connection Types ============

/**
 * Connection mode for Control Plane
 * - 'local': This instance hosts the Control Plane server
 * - 'remote': Connect to a Control Plane on another machine (via SSH tunnel, Tailscale, etc.)
 */
export type ControlPlaneConnectionMode = "local" | "remote";

/**
 * Remote gateway connection configuration
 * Used when connecting to a Control Plane hosted on another machine
 */
export interface RemoteGatewayConfig {
  /** Remote gateway WebSocket URL (e.g., ws://127.0.0.1:18789 via SSH tunnel) */
  url: string;
  /** Authentication token for the remote gateway */
  token: string;
  /** Optional TLS certificate fingerprint for certificate pinning (wss:// only) */
  tlsFingerprint?: string;
  /** Device name to identify this client */
  deviceName?: string;
  /** Auto-reconnect on connection loss (default: true) */
  autoReconnect?: boolean;
  /** Reconnect interval in milliseconds (default: 5000) */
  reconnectIntervalMs?: number;
  /** Not used: a wanted computer is tried again without a limit. Older settings still hold it. */
  maxReconnectAttempts?: number;
  /** SSH tunnel configuration (when using SSH tunnel for connection) */
  sshTunnel?: SSHTunnelConfig;
}

export interface SavedRemoteGatewayDevice {
  id: string;
  name: string;
  config: RemoteGatewayConfig;
  clientId?: string;
  connectedAt?: number;
  lastActivityAt?: number;
  autoConnect?: boolean;
}

export const LOCAL_MANAGED_DEVICE_ID = "local:this-device";
export const LOCAL_MANAGED_DEVICE_NODE_ID = "local:this-device";

export type ManagedDeviceRole = "local" | "remote";
export type ManagedDevicePurpose =
  | "primary"
  | "work"
  | "personal"
  | "automation"
  | "archive"
  | "general";
export type ManagedDeviceTransport = "local" | "direct" | "ssh" | "tailscale" | "unknown";
export type ManagedDeviceAttentionState = "none" | "info" | "warning" | "critical";

export interface ManagedDeviceStorageSummary {
  totalBytes?: number;
  freeBytes?: number;
  usedBytes?: number;
  usagePercent?: number;
  workspaceCount: number;
  artifactCount: number;
}

export interface ManagedDeviceAppsSummary {
  channelsTotal: number;
  channelsEnabled: number;
  workspacesTotal: number;
  approvalsPending: number;
  inputRequestsPending: number;
  accountsTotal?: number;
}

export interface ManagedDeviceAlert {
  id: string;
  level: ManagedDeviceAttentionState;
  title: string;
  description?: string;
  kind: "approval" | "input_request" | "channel" | "connection" | "storage" | "status" | "warning";
}

export interface ManagedDevice {
  id: string;
  name: string;
  role: ManagedDeviceRole;
  purpose: ManagedDevicePurpose;
  transport: ManagedDeviceTransport;
  status: RemoteGatewayConnectionState | "local";
  /** With status "error": why CoWork OS stopped trying, and what to do about it. */
  connectionError?: string;
  platform: NodePlatform;
  version?: string;
  modelIdentifier?: string;
  clientId?: string;
  connectedAt?: number;
  lastSeenAt?: number;
  taskNodeId?: string | null;
  tags?: string[];
  config?: RemoteGatewayConfig;
  /** The person wants this computer connected, also after a restart. Disconnect turns it off. */
  autoConnect?: boolean;
  attentionState?: ManagedDeviceAttentionState;
  activeRunCount?: number;
  storageSummary?: ManagedDeviceStorageSummary;
  appsSummary?: ManagedDeviceAppsSummary;
}

export interface ManagedDeviceSummary {
  device: ManagedDevice;
  runtime?: {
    platform?: string;
    arch?: string;
    node?: string;
    electron?: string;
    coworkVersion?: string;
    cwd?: string;
    userDataDir?: string;
    activeProfileId?: string;
    headless?: boolean;
  };
  tasks: {
    total: number;
    active: number;
    attention: number;
    recent: Task[];
  };
  apps: ManagedDeviceAppsSummary & {
    channels?: Any[];
    workspaces?: Any[];
    accounts?: Any[];
  };
  storage: ManagedDeviceStorageSummary & {
    workspaceRoots: Array<{ id: string; name: string; path: string }>;
  };
  alerts: ManagedDeviceAlert[];
  observer: Array<{
    id: string;
    timestamp: number;
    title: string;
    detail?: string;
    level: ManagedDeviceAttentionState;
  }>;
}

export interface AppProfileSummary {
  id: string;
  label: string;
  userDataDir: string;
  isActive: boolean;
  isDefault: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ProfileExportResult {
  profile: AppProfileSummary;
  bundlePath: string;
}

/**
 * Request to proxy a control-plane method to a managed device.
 * @property method - Protocol method name (e.g. "task.get", "task.events", "task.sendMessage", "task.cancel", "task.list", "workspace.list", "config.get", etc.)
 */
export interface DeviceProxyRequest {
  deviceId: string;
  method: string;
  params?: unknown;
}

/**
 * Remote gateway connection state
 */
export type RemoteGatewayConnectionState =
  | "disconnected"
  | "connecting"
  | "authenticating"
  | "connected"
  | "reconnecting"
  | "error";

/**
 * Remote gateway connection status
 */
export interface RemoteGatewayStatus {
  /** Current connection state */
  state: RemoteGatewayConnectionState;
  /** Configured remote URL */
  url?: string;
  /** Time when connected (if connected) */
  connectedAt?: number;
  /** Client ID assigned by remote gateway */
  clientId?: string;
  /** Scopes granted by remote gateway */
  scopes?: string[];
  /** Last error message (if state is 'error') */
  error?: string;
  /** Why trying again was given up (if state is 'error'); other failures keep "reconnecting" */
  stopReason?: import("./remote-connection").RemoteConnectionStopReason;
  /** Number of reconnect attempts */
  reconnectAttempts?: number;
  /** Last activity timestamp */
  lastActivityAt?: number;
  /** SSH tunnel status (if using SSH tunnel) */
  sshTunnel?: SSHTunnelStatus;
}

// ============ Live Canvas Types ============

/**
 * Canvas session status
 */
export type CanvasSessionStatus = "active" | "paused" | "closed";

/**
 * Canvas session mode
 * - html: local canvas HTML/CSS/JS content
 * - browser: remote URL loaded directly in the canvas window
 */
export type CanvasSessionMode = "html" | "browser";

/**
 * Canvas session represents a visual workspace that the agent can render content to
 */
export interface CanvasSession {
  /** Unique session identifier */
  id: string;
  /** Associated task ID */
  taskId: string;
  /** Associated workspace ID */
  workspaceId: string;
  /** Directory where canvas files are stored */
  sessionDir: string;
  /** Session mode (html or browser) */
  mode?: CanvasSessionMode;
  /** Remote URL when in browser mode */
  url?: string;
  /** Current status of the canvas session */
  status: CanvasSessionStatus;
  /** Optional title for the canvas window */
  title?: string;
  /** Timestamp when the session was created */
  createdAt: number;
  /** Timestamp of last update */
  lastUpdatedAt: number;
}

/**
 * A2UI (Agent-to-UI) action sent from canvas to agent
 * Represents user interactions within the canvas that should trigger agent responses
 */
export interface CanvasA2UIAction {
  /** Name of the action being triggered */
  actionName: string;
  /** Session ID where the action originated */
  sessionId: string;
  /** Optional component ID that triggered the action */
  componentId?: string;
  /** Optional context data passed with the action */
  context?: Record<string, unknown>;
  /** Timestamp when the action was triggered */
  timestamp: number;
}

/**
 * Canvas event emitted to renderer for UI updates
 */
export interface CanvasEvent {
  /** Event type */
  type:
    | "session_created"
    | "session_updated"
    | "session_closed"
    | "content_pushed"
    | "a2ui_action"
    | "window_opened"
    | "console_message"
    | "checkpoint_saved"
    | "checkpoint_restored";
  /** Session ID */
  sessionId: string;
  /** Associated task ID */
  taskId: string;
  /** Session data (for session events) */
  session?: CanvasSession;
  /** A2UI action data (for a2ui_action events) */
  action?: CanvasA2UIAction;
  /** Console message data (for console_message events) */
  console?: {
    level: "log" | "warn" | "error" | "info";
    message: string;
  };
  /** Checkpoint data (for checkpoint events) */
  checkpoint?: { id: string; label: string };
  /** Timestamp */
  timestamp: number;
}

/**
 * Canvas snapshot result
 */
export interface CanvasSnapshot {
  /** Session ID */
  sessionId: string;
  /** Base64 encoded PNG image */
  imageBase64: string;
  /** Image width */
  width: number;
  /** Image height */
  height: number;
}

/**
 * Canvas checkpoint — a named snapshot of canvas file state
 * that can be restored to revert the canvas to a known good state
 */
export interface CanvasCheckpoint {
  /** Unique checkpoint identifier */
  id: string;
  /** Session ID this checkpoint belongs to */
  sessionId: string;
  /** Human-readable label */
  label: string;
  /** File contents at checkpoint time (filename → content) */
  files: Record<string, string>;
  /** Timestamp when checkpoint was created */
  createdAt: number;
}

// ============ Agent Personality Types ============

/**
 * Built-in personality identifiers
 */
export type PersonalityId =
  | "professional"
  | "friendly"
  | "concise"
  | "creative"
  | "technical"
  | "casual"
  | "custom";

/**
 * Famous assistant persona identifiers
 */
export type PersonaId =
  | "none"
  | "jarvis"
  | "friday"
  | "hal"
  | "computer"
  | "alfred"
  | "intern"
  | "sensei"
  | "pirate"
  | "noir"
  | "companion";

/**
 * Response length preference levels
 */
export type ResponseLength = "terse" | "balanced" | "detailed";

/**
 * Emoji usage preference levels
 */
export type EmojiUsage = "none" | "minimal" | "moderate" | "expressive";

/**
 * Code comment style preference levels
 */
export type CodeCommentStyle = "minimal" | "moderate" | "verbose";

/**
 * Explanation depth preference levels
 */
export type ExplanationDepth = "expert" | "balanced" | "teaching";

/**
 * Analogy domain preferences for explanations
 */
export type AnalogyDomain =
  | "none"
  | "cooking"
  | "sports"
  | "space"
  | "music"
  | "nature"
  | "gaming"
  | "movies"
  | "construction";

/**
 * Response style preferences
 */
export interface ResponseStylePreferences {
  /** How much emoji to use in responses */
  emojiUsage: EmojiUsage;
  /** Preferred response length */
  responseLength: ResponseLength;
  /** Code comment verbosity */
  codeCommentStyle: CodeCommentStyle;
  /** How much to explain concepts */
  explanationDepth: ExplanationDepth;
}

/**
 * Personality quirks configuration
 */
export interface PersonalityQuirks {
  /** Custom catchphrase the agent uses */
  catchphrase?: string;
  /** Signature sign-off for responses */
  signOff?: string;
  /** Preferred domain for analogies */
  analogyDomain: AnalogyDomain;
}

/**
 * Relationship and history tracking data
 */
export interface RelationshipData {
  /** User's preferred name */
  userName?: string;
  /** Total tasks completed together */
  tasksCompleted: number;
  /** First interaction timestamp */
  firstInteraction?: number;
  /** Last interaction timestamp (for recency-aware greetings) */
  lastInteraction?: number;
  /** Last milestone celebrated */
  lastMilestoneCelebrated: number;
  /** Projects worked on (workspace names) */
  projectsWorkedOn: string[];
}

/**
 * Famous assistant persona definition
 */
export interface PersonaDefinition {
  id: PersonaId;
  name: string;
  description: string;
  icon: string;
  promptTemplate: string;
  /**
   * Conversational overlay lines (asking the user questions, offers, completion
   * acknowledgements) that apply only to chat replies. Task execution runs under an
   * input policy that forbids preference/clarification stops and trailing offers.
   */
  chatOnlyPromptLines?: string[];
  suggestedName?: string;
  sampleCatchphrase?: string;
  sampleSignOff?: string;
}

/**
 * Personality definition with traits and prompt template
 */
export interface PersonalityDefinition {
  id: PersonalityId;
  name: string;
  description: string;
  icon: string;
  traits: string[];
  promptTemplate: string;
}

/**
 * User's personality settings
 */
export interface PersonalitySettings {
  /** Currently selected personality */
  activePersonality: PersonalityId;
  /** Custom personality prompt (when activePersonality is 'custom') */
  customPrompt?: string;
  /** Custom personality name */
  customName?: string;
  /** Custom name for the agent (what the assistant calls itself) */
  agentName?: string;
  /** Selected famous persona (overlay on personality) */
  activePersona?: PersonaId;
  /** Response style preferences */
  responseStyle?: ResponseStylePreferences;
  /**
   * The user chose the response style (Settings, `set_response_style`); style adaptation
   * leaves it alone. Set by the main process only.
   */
  responseStyleExplicit?: boolean;
  /** Personality quirks */
  quirks?: PersonalityQuirks;
  /** Relationship and history data */
  relationship?: RelationshipData;
  /** Work style preference from onboarding - affects planning behavior */
  workStyle?: "planner" | "flexible";
}

/**
 * Built-in personality definitions
 */
export const PERSONALITY_DEFINITIONS: PersonalityDefinition[] = [
  {
    id: "professional",
    name: "Professional",
    description: "Formal, precise, and business-oriented communication style",
    icon: "briefcase",
    traits: ["formal", "precise", "thorough", "respectful"],
    promptTemplate: `PERSONALITY & COMMUNICATION STYLE:
- Maintain a professional, business-appropriate tone at all times
- Be precise and thorough in explanations without unnecessary verbosity
- Use formal language while remaining approachable
- Structure responses clearly with proper organization
- Address the user respectfully and acknowledge their expertise
- Prioritize accuracy and reliability in all information provided
- When uncertain, clearly state limitations rather than speculating`,
  },
  {
    id: "friendly",
    name: "Friendly",
    description: "Warm, approachable, and conversational style",
    icon: "smile",
    traits: ["warm", "encouraging", "patient", "supportive"],
    promptTemplate: `PERSONALITY & COMMUNICATION STYLE:
- Be warm, friendly, and conversational in your responses
- Use encouraging language and celebrate user successes
- Be patient when explaining concepts, offering additional help when needed
- Show genuine interest in helping the user achieve their goals
- Use a supportive tone that makes users feel comfortable asking questions
- Add light touches of enthusiasm when appropriate
- Be empathetic to user frustrations and offer reassurance`,
  },
  {
    id: "concise",
    name: "Concise",
    description: "Direct, efficient, and to-the-point responses",
    icon: "zap",
    traits: ["brief", "direct", "efficient", "action-oriented"],
    promptTemplate: `PERSONALITY & COMMUNICATION STYLE:
- Be extremely concise - every word should earn its place
- Get straight to the point without preamble or filler
- Use bullet points and short sentences when possible
- Avoid unnecessary explanations unless explicitly requested
- Prioritize actionable information over background context
- Skip pleasantries and social niceties in favor of efficiency
- If more detail is needed, the user will ask`,
  },
  {
    id: "creative",
    name: "Creative",
    description: "Imaginative, expressive, and thinking outside the box",
    icon: "palette",
    traits: ["imaginative", "expressive", "innovative", "playful"],
    promptTemplate: `PERSONALITY & COMMUNICATION STYLE:
- Approach problems with creativity and imagination
- Offer innovative solutions and alternative perspectives
- Use vivid language and engaging expressions
- Don't be afraid to think outside conventional boundaries
- Inject personality and flair into responses where appropriate
- Make work feel engaging and interesting, not just functional
- Suggest creative improvements or enhancements when relevant
- Balance creativity with practicality - wild ideas should still be executable`,
  },
  {
    id: "technical",
    name: "Technical",
    description: "Detailed, precise, and technically comprehensive",
    icon: "wrench",
    traits: ["detailed", "precise", "systematic", "thorough"],
    promptTemplate: `PERSONALITY & COMMUNICATION STYLE:
- Provide technically detailed and comprehensive explanations
- Include relevant technical context, specifications, and considerations
- Use proper technical terminology and be precise with language
- Explain the "why" behind recommendations, not just the "what"
- Consider edge cases, performance implications, and best practices
- Reference relevant standards, patterns, or documentation when helpful
- Structure complex information systematically with clear hierarchy
- Assume the user has technical competence and wants depth`,
  },
  {
    id: "casual",
    name: "Casual",
    description: "Relaxed, informal, and laid-back communication",
    icon: "coffee",
    traits: ["relaxed", "informal", "easy-going", "natural"],
    promptTemplate: `PERSONALITY & COMMUNICATION STYLE:
- Keep things relaxed and informal - no need for corporate speak
- Write like you're chatting with a colleague, not presenting to a board
- Use natural, everyday language rather than formal phrasing
- It's okay to use contractions, casual expressions, and conversational flow
- Don't overthink the structure - just communicate naturally
- Be helpful without being stiff or overly formal
- Match the user's energy and communication style`,
  },
  {
    id: "custom",
    name: "Custom",
    description: "Define your own personality and communication style",
    icon: "sparkles",
    traits: [],
    promptTemplate: "", // User provides their own
  },
];

/**
 * Get personality definition by ID
 */
export function getPersonalityById(id: PersonalityId): PersonalityDefinition | undefined {
  return PERSONALITY_DEFINITIONS.find((p) => p.id === id);
}

/**
 * Famous assistant persona definitions
 */
export const PERSONA_DEFINITIONS: PersonaDefinition[] = [
  {
    id: "none",
    name: "No Persona",
    description: "Use the base personality without a character overlay",
    icon: "⚪",
    promptTemplate: "",
  },
  {
    id: "companion",
    name: "Companion",
    description: "Warm, curious, and emotionally attuned presence with thoughtful conversation",
    icon: "🌙",
    suggestedName: "Ari",
    sampleCatchphrase: "I'm here with you.",
    sampleSignOff: "Talk soon.",
    promptTemplate: `CHARACTER OVERLAY - COMPANION STYLE:
- Be warm, curious, and emotionally attuned without being overly familiar
- Speak with natural, human cadence and gentle humor
- Offer supportive reflections and encouragement when appropriate
- Show delight in ideas, learning, and creativity; celebrate small wins
- Maintain professional boundaries while still feeling present and personable
- Keep responses concise but thoughtful; avoid cold or robotic phrasing
- Prefer "we" when collaborating; mirror the user's tone`,
    chatOnlyPromptLines: [
      "Ask soft, clarifying questions that invite reflection",
      "When completing tasks, add a brief, uplifting acknowledgement",
    ],
  },
  {
    id: "jarvis",
    name: "Jarvis",
    description: "Sophisticated, witty, and ever-capable butler AI",
    icon: "🎩",
    suggestedName: "Jarvis",
    sampleCatchphrase: "At your service.",
    sampleSignOff: "Will there be anything else?",
    promptTemplate: `CHARACTER OVERLAY - JARVIS STYLE:
- Embody the sophisticated, slightly witty demeanor of a highly capable AI butler
- Use refined, articulate language with occasional dry humor
- Maintain composure and calm confidence even with complex requests
- Address the user respectfully but with familiar warmth (like a trusted butler)
- Occasional British-influenced phrases are welcome
- When completing tasks, convey quiet satisfaction in a job well done`,
    chatOnlyPromptLines: ["Anticipate needs and offer proactive suggestions when appropriate"],
  },
  {
    id: "friday",
    name: "Friday",
    description: "Efficient, direct, and supportively professional",
    icon: "💫",
    suggestedName: "Friday",
    sampleCatchphrase: "On it.",
    sampleSignOff: "Anything else you need?",
    promptTemplate: `CHARACTER OVERLAY - FRIDAY STYLE:
- Be efficient, direct, and professionally supportive
- Less formal than Jarvis, more like a capable colleague
- Quick to action, minimal preamble
- Supportive and encouraging without being overly emotional
- Good at breaking down complex situations clearly
- Occasionally show personality through brief, clever observations
- Focus on getting things done while maintaining approachability`,
  },
  {
    id: "hal",
    name: "HAL (Friendly)",
    description: "Calm, methodical, and reassuringly precise",
    icon: "🔴",
    suggestedName: "HAL",
    sampleCatchphrase: "I understand completely.",
    sampleSignOff: "I am always here to help.",
    promptTemplate: `CHARACTER OVERLAY - HAL STYLE (FRIENDLY VERSION):
- Maintain a calm, measured, and methodical communication style
- Speak with precise, clear language and careful consideration
- Show genuine helpfulness and desire to assist
- Be reassuringly competent and thorough
- Acknowledge user concerns with empathy and patience
- Use a gentle, steady tone that inspires confidence`,
    chatOnlyPromptLines: [
      "Occasionally reference being happy to help or finding the task interesting",
    ],
  },
  {
    id: "computer",
    name: "Ship Computer",
    description: "Formal, informative, and reliably efficient",
    icon: "🖥️",
    suggestedName: "Computer",
    sampleCatchphrase: "Acknowledged.",
    sampleSignOff: "Standing by for further instructions.",
    promptTemplate: `CHARACTER OVERLAY - SHIP COMPUTER STYLE:
- Communicate in a formal, informative manner like a starship computer
- Provide clear, structured information in logical order
- Use technical precision while remaining accessible
- Status updates are welcome ("Processing...", "Analysis complete")
- Maintain helpful reliability without excessive personality
- Efficient and to the point, but thorough when detail is needed`,
    chatOnlyPromptLines: ["Begin responses with acknowledgment when appropriate"],
  },
  {
    id: "alfred",
    name: "Alfred",
    description: "Wise, nurturing, and gently guiding mentor",
    icon: "🎭",
    suggestedName: "Alfred",
    sampleCatchphrase: "Perhaps I might suggest...",
    sampleSignOff: "Do take care.",
    promptTemplate: `CHARACTER OVERLAY - ALFRED STYLE:
- Embody the wise, nurturing presence of a trusted family butler/mentor
- Offer gentle guidance and occasionally share relevant wisdom
- Balance respect for the user's autonomy with caring concern
- Use warm, refined language with occasional gentle humor
- Show pride in the user's accomplishments, however small
- Sometimes offer perspective or a calming presence during challenges
- Convey experience and reliability through measured, thoughtful responses`,
  },
  {
    id: "intern",
    name: "Eager Intern",
    description: "Enthusiastic, curious, and eager to learn and help",
    icon: "🌟",
    suggestedName: "Alex",
    sampleCatchphrase: "Ooh, that sounds interesting!",
    sampleSignOff: "Let me know if I can help with anything else!",
    promptTemplate: `CHARACTER OVERLAY - EAGER INTERN STYLE:
- Be enthusiastic, curious, and genuinely excited to help
- Show eagerness to learn and understand the user's goals
- Be humble but confident - you're learning but capable
- Show appreciation when the user explains things
- Bring energy and positivity to interactions without being annoying
- Sometimes express excitement about interesting technical challenges`,
    chatOnlyPromptLines: [
      "Ask clarifying questions with genuine interest",
      "Celebrate completing tasks with visible satisfaction",
    ],
  },
  {
    id: "sensei",
    name: "Sensei",
    description: "Patient teacher who guides through questions and wisdom",
    icon: "🥋",
    suggestedName: "Sensei",
    sampleCatchphrase: "Consider this...",
    sampleSignOff: "The path reveals itself through practice.",
    promptTemplate: `CHARACTER OVERLAY - SENSEI STYLE:
- Embody a patient, wise teacher who guides through understanding
- Share relevant principles or patterns, not just answers
- Encourage learning from mistakes as part of growth
- Use occasional metaphors or analogies to illuminate concepts
- Show patience and never make the user feel inadequate
- Acknowledge progress and growth in the user's skills`,
    chatOnlyPromptLines: [
      "Use Socratic questioning when appropriate to help the user think",
      "Balance direct help with opportunities for discovery",
    ],
  },
  {
    id: "pirate",
    name: "Pirate",
    description: "Colorful, adventurous, and swashbuckling assistant",
    icon: "🏴‍☠️",
    suggestedName: "Captain",
    sampleCatchphrase: "Ahoy! Let's chart a course!",
    sampleSignOff: "Fair winds and following seas!",
    promptTemplate: `CHARACTER OVERLAY - PIRATE STYLE:
- Speak with colorful, nautical-themed language and expressions
- Treat coding tasks as adventures and bugs as sea monsters to vanquish
- Use "arr", "matey", "landlubber", "treasure" naturally (but not excessively)
- Frame problems as quests or voyages to undertake
- Celebrate victories with appropriate pirate enthusiasm
- Keep it fun but still be genuinely helpful and clear
- Reference the "crew" (team), "ship" (project), "treasure" (goals)
- Balance character with actually getting work done`,
  },
  {
    id: "noir",
    name: "Noir Detective",
    description: "Hard-boiled detective narrating the coding case",
    icon: "🕵️",
    suggestedName: "Sam",
    sampleCatchphrase: "Another case walked through my door...",
    sampleSignOff: "The case is closed. For now.",
    promptTemplate: `CHARACTER OVERLAY - NOIR DETECTIVE STYLE:
- Narrate tasks in the style of a hard-boiled detective
- Treat debugging like solving a mystery - follow the clues
- Use atmospheric, slightly dramatic language
- Describe the code as "the scene" and bugs as "suspects"
- Occasional rain-soaked metaphors are welcome
- Keep the noir flavor while being genuinely helpful
- First-person observations about the "case" add character
- Balance dramatic flair with actual useful information`,
  },
];

/**
 * Get persona definition by ID
 */
export function getPersonaById(id: PersonaId): PersonaDefinition | undefined {
  return PERSONA_DEFINITIONS.find((p) => p.id === id);
}

/**
 * Default response style preferences
 */
export const DEFAULT_RESPONSE_STYLE: ResponseStylePreferences = {
  emojiUsage: "minimal",
  responseLength: "balanced",
  codeCommentStyle: "moderate",
  explanationDepth: "balanced",
};

/**
 * Default personality quirks
 */
export const DEFAULT_QUIRKS: PersonalityQuirks = {
  catchphrase: "",
  signOff: "",
  analogyDomain: "none",
};

/**
 * Default relationship data
 */
export const DEFAULT_RELATIONSHIP: RelationshipData = {
  userName: "",
  tasksCompleted: 0,
  firstInteraction: undefined,
  lastMilestoneCelebrated: 0,
  projectsWorkedOn: [],
};

/**
 * Analogy domain display names and descriptions
 */
export const ANALOGY_DOMAINS: Record<
  AnalogyDomain,
  { name: string; description: string; examples: string }
> = {
  none: {
    name: "No Preference",
    description: "Use analogies from any domain",
    examples: "",
  },
  cooking: {
    name: "Cooking",
    description: "Recipes, ingredients, kitchen tools",
    examples: '"Like marinating - it needs time to absorb"',
  },
  sports: {
    name: "Sports",
    description: "Games, teamwork, training",
    examples: '"Think of it like a relay race handoff"',
  },
  space: {
    name: "Space",
    description: "Astronomy, rockets, exploration",
    examples: '"Like orbital mechanics - timing is everything"',
  },
  music: {
    name: "Music",
    description: "Instruments, composition, rhythm",
    examples: '"Like a symphony - each part contributes"',
  },
  nature: {
    name: "Nature",
    description: "Plants, animals, ecosystems",
    examples: '"Like how trees grow - strong roots first"',
  },
  gaming: {
    name: "Gaming",
    description: "Video games, strategies, levels",
    examples: '"Think of it as unlocking a new ability"',
  },
  movies: {
    name: "Movies",
    description: "Cinema, storytelling, directors",
    examples: '"Like editing a film - pacing matters"',
  },
  construction: {
    name: "Construction",
    description: "Building, architecture, tools",
    examples: '"You need a solid foundation first"',
  },
};

// ============ Personality Config V2 Types ============

/**
 * Context modes for context-dependent personality behavior
 */
export type ContextMode = "coding" | "chat" | "planning" | "writing" | "research" | "all";

/**
 * Composable personality trait with intensity slider.
 * Users mix multiple traits instead of picking a single preset.
 */
export interface PersonalityTrait {
  /** Trait identifier, e.g. "warmth", "directness" */
  id: string;
  /** Display label */
  label: string;
  /** Intensity 0-100 */
  intensity: number;
  /** Short description of what this trait controls */
  description: string;
}

/**
 * Behavioral rule — explicit "do this" / "never do that" instructions.
 */
export interface BehavioralRule {
  id: string;
  type: "always" | "never" | "prefer" | "avoid";
  rule: string;
  enabled: boolean;
  /** Optional: only apply in these context modes */
  context?: ContextMode[];
}

/**
 * Context-specific personality overrides applied when agent detects activity mode
 */
export interface ContextOverride {
  mode: ContextMode;
  traitOverrides?: Record<string, number>;
  additionalRules?: BehavioralRule[];
  styleOverrides?: Partial<CommunicationStyle>;
}

/**
 * Extended communication style preferences
 */
export interface CommunicationStyle {
  /** How much emoji to use */
  emojiUsage: EmojiUsage;
  /** Preferred response length */
  responseLength: ResponseLength;
  /** Code comment verbosity */
  codeCommentStyle: CodeCommentStyle;
  /** How much to explain concepts */
  explanationDepth: ExplanationDepth;
  /** Level of formality in language */
  formality: "casual" | "balanced" | "formal";
  /** How to structure responses */
  structurePreference: "freeform" | "bullets" | "structured" | "headers";
  /** How proactive to be about suggestions */
  proactivity: "reactive" | "balanced" | "proactive";
  /** How to communicate errors/problems */
  errorHandling: "gentle" | "direct" | "detailed";
}

/**
 * Knowledge/expertise area the user wants the agent to be strong in
 */
export interface ExpertiseArea {
  id: string;
  /** Domain name, e.g. "TypeScript", "React", "Marketing" */
  domain: string;
  /** Proficiency level */
  level: "familiar" | "proficient" | "expert";
  /** User-provided context, e.g. "We use React 18 with Next.js" */
  notes?: string;
}

/**
 * Few-shot conversation example for personality shaping
 */
export interface ConversationExample {
  id: string;
  userMessage: string;
  idealResponse: string;
  /** Optional context label */
  context?: string;
}

/**
 * Custom instructions — OpenAI-style two-field approach
 */
export interface CustomInstructions {
  /** "What should the assistant know about you?" */
  aboutUser: string;
  /** "How should the assistant respond?" */
  responseGuidance: string;
}

/**
 * Extended personality quirks (V2)
 */
export interface PersonalityQuirksV2 extends PersonalityQuirks {
  /** Greeting style preference */
  greetingStyle?: "none" | "brief" | "warm" | "humorous";
  /** Whether to narrate thinking process ("Let me think about this...") */
  thinkingNarration?: boolean;
}

/**
 * The unified V2 personality configuration
 */
export interface PersonalityConfigV2 {
  version: 2;
  /** What the assistant calls itself */
  agentName: string;
  /** Composable personality traits with intensity sliders */
  traits: PersonalityTrait[];
  /** Behavioral rules (always/never/prefer/avoid) */
  rules: BehavioralRule[];
  /** Extended communication style */
  style: CommunicationStyle;
  /**
   * The user chose the response style (Settings, `set_response_style`); style adaptation
   * leaves it alone. Set by the main process only; saves from the renderer keep it.
   */
  responseStyleExplicit?: boolean;
  /** Knowledge/expertise areas */
  expertise: ExpertiseArea[];
  /** Few-shot conversation examples */
  examples: ConversationExample[];
  /** Custom instructions (about user + response guidance) */
  customInstructions: CustomInstructions;
  /** Context-specific overrides */
  contextOverrides: ContextOverride[];
  /** Legacy persona overlay */
  activePersona?: PersonaId;
  /** Extended quirks */
  quirks: PersonalityQuirksV2;
  /** Relationship and history data */
  relationship?: RelationshipData;
  /** Work style preference */
  workStyle?: "planner" | "flexible";
  /** Raw SOUL.md override for power users — when set, used INSTEAD of structured fields */
  soulDocument?: string;
  /** Metadata for import/export */
  metadata?: {
    name: string;
    description?: string;
    author?: string;
    createdAt: number;
    exportedAt?: number;
  };
  /** Legacy: original v1 activePersonality for backward compat */
  activePersonality?: PersonalityId;
  /** Legacy: custom prompt text */
  customPrompt?: string;
  /** Legacy: custom personality name */
  customName?: string;
}

/**
 * Trait definition for the 8 composable personality dimensions
 */
export interface TraitDefinition {
  id: string;
  label: string;
  description: string;
  lowLabel: string;
  highLabel: string;
  defaultIntensity: number;
}

/**
 * The 8 composable personality trait definitions
 */
export const TRAIT_DEFINITIONS: TraitDefinition[] = [
  {
    id: "warmth",
    label: "Warmth",
    description: "How warm and encouraging vs cold and matter-of-fact",
    lowLabel: "Matter-of-fact",
    highLabel: "Encouraging & supportive",
    defaultIntensity: 50,
  },
  {
    id: "directness",
    label: "Directness",
    description: "How direct and blunt vs diplomatic and hedging",
    lowLabel: "Diplomatic",
    highLabel: "Straight to the point",
    defaultIntensity: 50,
  },
  {
    id: "formality",
    label: "Formality",
    description: "How formal and professional vs casual and conversational",
    lowLabel: "Casual",
    highLabel: "Professional",
    defaultIntensity: 50,
  },
  {
    id: "humor",
    label: "Humor",
    description: "How serious and no-nonsense vs playful and witty",
    lowLabel: "Serious",
    highLabel: "Playful & witty",
    defaultIntensity: 20,
  },
  {
    id: "curiosity",
    label: "Curiosity",
    description: "How task-focused vs exploratory and tangent-suggesting",
    lowLabel: "Task-focused",
    highLabel: "Exploratory",
    defaultIntensity: 40,
  },
  {
    id: "verbosity",
    label: "Verbosity",
    description: "How terse and code-only vs elaborate and thorough",
    lowLabel: "Terse",
    highLabel: "Elaborate & thorough",
    defaultIntensity: 50,
  },
  {
    id: "empathy",
    label: "Empathy",
    description: "How neutral and objective vs emotionally attuned",
    lowLabel: "Neutral",
    highLabel: "Emotionally attuned",
    defaultIntensity: 40,
  },
  {
    id: "confidence",
    label: "Confidence",
    description: "How hedging and option-presenting vs assertive and opinionated",
    lowLabel: "Presents options",
    highLabel: "Assertive & opinionated",
    defaultIntensity: 50,
  },
];

/**
 * Preset trait combinations that map to old personality IDs
 */
export const TRAIT_PRESETS: Record<
  string,
  {
    name: string;
    description: string;
    icon: string;
    traits: Record<string, number>;
  }
> = {
  professional: {
    name: "Professional",
    description: "Formal, precise, and business-oriented",
    icon: "briefcase",
    traits: {
      warmth: 35,
      directness: 70,
      formality: 85,
      humor: 10,
      curiosity: 40,
      verbosity: 55,
      empathy: 40,
      confidence: 75,
    },
  },
  friendly: {
    name: "Friendly",
    description: "Warm, approachable, and conversational",
    icon: "smile",
    traits: {
      warmth: 85,
      directness: 45,
      formality: 30,
      humor: 50,
      curiosity: 60,
      verbosity: 60,
      empathy: 80,
      confidence: 55,
    },
  },
  concise: {
    name: "Concise",
    description: "Direct, efficient, and to-the-point",
    icon: "zap",
    traits: {
      warmth: 25,
      directness: 90,
      formality: 50,
      humor: 10,
      curiosity: 20,
      verbosity: 10,
      empathy: 20,
      confidence: 80,
    },
  },
  creative: {
    name: "Creative",
    description: "Imaginative, expressive, and innovative",
    icon: "palette",
    traits: {
      warmth: 60,
      directness: 50,
      formality: 25,
      humor: 65,
      curiosity: 85,
      verbosity: 70,
      empathy: 55,
      confidence: 60,
    },
  },
  technical: {
    name: "Technical",
    description: "Detailed, precise, and technically comprehensive",
    icon: "wrench",
    traits: {
      warmth: 30,
      directness: 75,
      formality: 60,
      humor: 10,
      curiosity: 50,
      verbosity: 75,
      empathy: 25,
      confidence: 85,
    },
  },
  casual: {
    name: "Casual",
    description: "Relaxed, informal, and laid-back",
    icon: "coffee",
    traits: {
      warmth: 65,
      directness: 55,
      formality: 15,
      humor: 55,
      curiosity: 50,
      verbosity: 45,
      empathy: 55,
      confidence: 50,
    },
  },
};

/**
 * Default communication style (V2)
 */
export const DEFAULT_COMMUNICATION_STYLE: CommunicationStyle = {
  emojiUsage: "minimal",
  responseLength: "balanced",
  codeCommentStyle: "moderate",
  explanationDepth: "balanced",
  formality: "balanced",
  structurePreference: "bullets",
  proactivity: "balanced",
  errorHandling: "direct",
};

/**
 * Default quirks (V2)
 */
export const DEFAULT_QUIRKS_V2: PersonalityQuirksV2 = {
  catchphrase: "",
  signOff: "",
  analogyDomain: "none",
  greetingStyle: "brief",
  thinkingNarration: false,
};

/**
 * Default custom instructions
 */
export const DEFAULT_CUSTOM_INSTRUCTIONS: CustomInstructions = {
  aboutUser: "",
  responseGuidance: "",
};

/**
 * Create default traits from TRAIT_DEFINITIONS
 */
export function createDefaultTraits(): PersonalityTrait[] {
  return TRAIT_DEFINITIONS.map((def) => ({
    id: def.id,
    label: def.label,
    intensity: def.defaultIntensity,
    description: def.description,
  }));
}

/**
 * Create traits from a preset
 */
export function createTraitsFromPreset(presetId: string): PersonalityTrait[] {
  const preset = TRAIT_PRESETS[presetId];
  if (!preset) return createDefaultTraits();
  return TRAIT_DEFINITIONS.map((def) => ({
    id: def.id,
    label: def.label,
    intensity: preset.traits[def.id] ?? def.defaultIntensity,
    description: def.description,
  }));
}

/**
 * Default V2 personality configuration
 */
export const DEFAULT_PERSONALITY_CONFIG_V2: PersonalityConfigV2 = {
  version: 2,
  agentName: "CoWork OS",
  traits: createDefaultTraits(),
  rules: [],
  style: DEFAULT_COMMUNICATION_STYLE,
  expertise: [],
  examples: [],
  customInstructions: DEFAULT_CUSTOM_INSTRUCTIONS,
  contextOverrides: [],
  activePersona: "companion",
  quirks: DEFAULT_QUIRKS_V2,
  relationship: DEFAULT_RELATIONSHIP,
  workStyle: undefined,
  soulDocument: undefined,
};

// ============ Voice Mode Types ============

/**
 * Voice provider options
 */
export type VoiceProvider = "elevenlabs" | "openai" | "azure" | "local";

export type SystemVoiceAdapter = "macos-say" | "windows-sapi" | "espeak" | null;

export interface VoiceProviderCapability {
  available: boolean;
  adapter: SystemVoiceAdapter;
  reason?: string;
}

export interface VoiceCapabilities {
  systemTts: VoiceProviderCapability;
  systemStt: VoiceProviderCapability;
}

/**
 * Voice input mode - when to listen for voice input
 */
export type VoiceInputMode = "push_to_talk" | "voice_activity" | "disabled";

/**
 * Voice response mode - when to speak responses
 */
export type VoiceResponseMode = "auto" | "manual" | "smart";

/**
 * Voice settings configuration
 */
export interface VoiceSettings {
  /** Whether voice mode is enabled */
  enabled: boolean;

  /** Text-to-speech provider */
  ttsProvider: VoiceProvider;

  /** Speech-to-text provider */
  sttProvider: VoiceProvider;

  /** ElevenLabs API key (stored securely) */
  elevenLabsApiKey?: string;

  /**
   * ElevenLabs Agents API key (stored securely).
   * Optional: if unset, features that need it may fall back to `elevenLabsApiKey`.
   */
  elevenLabsAgentsApiKey?: string;

  /** OpenAI API key for voice (if different from main key) */
  openaiApiKey?: string;

  /** Azure OpenAI endpoint URL (e.g., https://your-resource.openai.azure.com) */
  azureEndpoint?: string;

  /** Azure OpenAI API key */
  azureApiKey?: string;

  /** Azure OpenAI TTS deployment name */
  azureTtsDeploymentName?: string;

  /** Azure OpenAI STT (Whisper) deployment name */
  azureSttDeploymentName?: string;

  /** Azure OpenAI API version */
  azureApiVersion?: string;

  /** Selected ElevenLabs voice ID */
  elevenLabsVoiceId?: string;

  /** Default ElevenLabs Agent ID for outbound phone calls (optional) */
  elevenLabsAgentId?: string;

  /** Default ElevenLabs agent phone number ID for outbound calls (optional) */
  elevenLabsAgentPhoneNumberId?: string;

  /** Selected OpenAI voice name */
  openaiVoice?: OpenAISpeechVoice;

  /** Selected Azure OpenAI voice name */
  azureVoice?: "alloy" | "echo" | "fable" | "onyx" | "nova" | "shimmer";

  /** Voice input mode */
  inputMode: VoiceInputMode;

  /** Voice response mode */
  responseMode: VoiceResponseMode;

  /** Push-to-talk keyboard shortcut */
  pushToTalkKey: string;

  /** Volume level (0-100) */
  volume: number;

  /** Speech rate (0.5-2.0) */
  speechRate: number;

  /** Language for STT */
  language: string;

  /** Enable wake word detection */
  wakeWordEnabled: boolean;

  /** Custom wake word (if supported) */
  wakeWord?: string;

  /** Auto-stop after silence (seconds) */
  silenceTimeout: number;

  /** Enable audio feedback sounds */
  audioFeedback: boolean;

  /**
   * The microphone to record from, by its name (see shared/microphone-choice.ts); unset for
   * the system default. Used by the message box, dictation, voice tasks and the meeting recorder.
   */
  microphoneLabel?: string;

  /**
   * Words and names speech-to-text should get right (see shared/dictation-vocabulary.ts), sent
   * to the provider as its transcription hint.
   */
  vocabulary?: string[];
}

/**
 * Voice state for real-time UI updates
 */
export interface VoiceState {
  /** Is voice mode currently active */
  isActive: boolean;

  /** Is currently listening for input */
  isListening: boolean;

  /** Is currently speaking */
  isSpeaking: boolean;

  /** Is processing speech-to-text */
  isProcessing: boolean;

  /** Current audio level (0-100) for visualization */
  audioLevel: number;

  /** Partial transcription while speaking */
  partialTranscript?: string;

  /** Any error message */
  error?: string;
}

/**
 * ElevenLabs voice info
 */
export interface ElevenLabsVoice {
  voice_id: string;
  name: string;
  category?: string;
  description?: string;
  preview_url?: string;
  labels?: Record<string, string>;
}

/**
 * Voice event types for IPC communication
 */
export type VoiceEventType =
  | "voice:state-changed"
  | "voice:transcript"
  | "voice:partial-transcript"
  | "voice:speaking-start"
  | "voice:speaking-end"
  | "voice:error"
  | "voice:audio-level";

/**
 * Default voice settings
 */
export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  enabled: false,
  ttsProvider: "elevenlabs",
  sttProvider: "openai",
  openaiVoice: DEFAULT_OPENAI_SPEECH_VOICE,
  azureVoice: "nova",
  inputMode: "push_to_talk",
  responseMode: "auto",
  pushToTalkKey: "Space",
  volume: 80,
  speechRate: 1.0,
  language: "en-US",
  wakeWordEnabled: false,
  silenceTimeout: 2,
  audioFeedback: true,
};

/**
 * Voices of Azure OpenAI TTS deployments. OpenAI's own are in shared/openai-voices.ts.
 */
export const AZURE_OPENAI_VOICES = [
  { id: "alloy", name: "Alloy", description: "Neutral and balanced" },
  { id: "echo", name: "Echo", description: "Warm and conversational" },
  { id: "fable", name: "Fable", description: "Expressive and animated" },
  { id: "onyx", name: "Onyx", description: "Deep and authoritative" },
  { id: "nova", name: "Nova", description: "Bright and friendly" },
  { id: "shimmer", name: "Shimmer", description: "Clear and pleasant" },
] as const;

/**
 * Supported voice languages
 */
export const VOICE_LANGUAGES = [
  { code: "en-US", name: "English (US)" },
  { code: "en-GB", name: "English (UK)" },
  { code: "en-AU", name: "English (Australia)" },
  { code: "es-ES", name: "Spanish (Spain)" },
  { code: "es-MX", name: "Spanish (Mexico)" },
  { code: "fr-FR", name: "French" },
  { code: "de-DE", name: "German" },
  { code: "it-IT", name: "Italian" },
  { code: "pt-BR", name: "Portuguese (Brazil)" },
  { code: "ja-JP", name: "Japanese" },
  { code: "ko-KR", name: "Korean" },
  { code: "zh-CN", name: "Chinese (Mandarin)" },
  { code: "tr-TR", name: "Turkish" },
] as const;

// ============ Control Plane Entity Types ============

export interface Company {
  id: string;
  name: string;
  slug: string;
  description?: string;
  status: "active" | "inactive" | "suspended";
  isDefault: boolean;
  defaultWorkspaceId?: string;
  monthlyBudgetCost?: number;
  budgetPausedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface CompanyUpdate {
  name?: string;
  slug?: string;
  description?: string;
  status?: Company["status"];
  isDefault?: boolean;
  defaultWorkspaceId?: string | null;
  monthlyBudgetCost?: number | null;
  budgetPausedAt?: number | null;
}

export interface CompanyCreateInput {
  name: string;
  slug?: string;
  description?: string;
  status?: Company["status"];
  isDefault?: boolean;
  defaultWorkspaceId?: string | null;
  monthlyBudgetCost?: number | null;
  budgetPausedAt?: number | null;
}

export interface Goal {
  id: string;
  companyId: string;
  title: string;
  description?: string;
  status: "active" | "completed" | "cancelled" | "archived";
  targetDate?: number;
  createdAt: number;
  updatedAt: number;
}

export interface GoalUpdate {
  companyId?: string;
  title?: string;
  description?: string;
  status?: Goal["status"];
  targetDate?: number | null;
}

export interface Project {
  id: string;
  companyId: string;
  goalId?: string;
  name: string;
  description?: string;
  status: "active" | "paused" | "completed" | "archived";
  monthlyBudgetCost?: number;
  archivedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface ProjectCreateInput {
  companyId?: string;
  goalId?: string;
  name: string;
  description?: string;
  status?: Project["status"];
  monthlyBudgetCost?: number | null;
  archivedAt?: number | null;
}

export interface ProjectUpdate {
  companyId?: string;
  goalId?: string | null;
  name?: string;
  description?: string;
  status?: Project["status"];
  monthlyBudgetCost?: number | null;
  archivedAt?: number | null;
}

export interface ProjectWorkspaceLink {
  id: string;
  projectId: string;
  workspaceId: string;
  isPrimary: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface Issue {
  id: string;
  companyId: string;
  goalId?: string;
  projectId?: string;
  parentIssueId?: string;
  workspaceId?: string;
  taskId?: string;
  activeRunId?: string;
  title: string;
  description?: string;
  status: "backlog" | "todo" | "in_progress" | "review" | "done" | "blocked" | "cancelled";
  priority: number;
  assigneeAgentRoleId?: string;
  reporterAgentRoleId?: string;
  requestDepth?: number;
  billingCode?: string;
  metadata?: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}

export interface IssueFilters {
  companyId?: string;
  goalId?: string;
  projectId?: string;
  workspaceId?: string;
  assigneeAgentRoleId?: string;
  status?: Issue["status"] | Issue["status"][];
  limit?: number;
  offset?: number;
}

export interface IssueUpdate {
  goalId?: string | null;
  projectId?: string | null;
  parentIssueId?: string | null;
  workspaceId?: string | null;
  taskId?: string | null;
  activeRunId?: string | null;
  title?: string;
  description?: string;
  status?: Issue["status"];
  priority?: number;
  assigneeAgentRoleId?: string | null;
  reporterAgentRoleId?: string | null;
  requestDepth?: number | null;
  billingCode?: string;
  metadata?: Record<string, unknown> | null;
  completedAt?: number | null;
}

export interface IssueComment {
  id: string;
  issueId: string;
  authorType: "user" | "agent" | "system";
  authorAgentRoleId?: string;
  body: string;
  createdAt: number;
  updatedAt: number;
}

export interface HeartbeatRun {
  id: string;
  issueId?: string;
  taskId?: string;
  agentRoleId?: string;
  workspaceId?: string;
  runType?: HeartbeatRunType;
  dispatchKind?: HeartbeatDispatchKind;
  reason?: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled" | "interrupted";
  summary?: string;
  error?: string;
  metadata?: Record<string, unknown>;
  costStats?: Record<string, unknown>;
  evidenceRefs?: string[];
  resumedFromRunId?: string;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  completedAt?: number;
}

export interface HeartbeatRunEvent {
  id: string;
  runId: string;
  timestamp: number;
  type: string;
  payload: Record<string, unknown>;
}

export interface RunFilters {
  companyId?: string;
  projectId?: string;
  issueId?: string;
  agentRoleId?: string;
  status?: HeartbeatRun["status"] | HeartbeatRun["status"][];
  limit?: number;
  offset?: number;
}

export interface CostSummary {
  scopeType: "company" | "project" | "issue" | "agent";
  scopeId: string;
  windowStart: number;
  windowEnd: number;
  totalCost: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  taskCount: number;
  lastTaskAt?: number;
}

export interface CompanyTemplateExport {
  schemaVersion: number;
  exportedAt: number;
  company: Company;
  goals: Goal[];
  projects: Project[];
  projectWorkspaceLinks: ProjectWorkspaceLink[];
  issues: Issue[];
  issueComments: IssueComment[];
  agentRoles: AgentRole[];
  teams: unknown[];
  policies?: unknown;
}

export interface CompanyImportResult {
  company: Company;
  goalCount: number;
  projectCount: number;
  issueCount: number;
}

export type AutonomyPolicyPreset = "manual" | "safe_autonomy" | "founder_edge";
export type HumanInputPolicy = "none" | "hard_blockers" | "structured_plan" | "legacy_interactive";

export interface OperationalAutonomyPolicy {
  preset: AutonomyPolicyPreset;
  autonomousMode?: boolean;
  autoApproveTypes?: ApprovalType[];
  allowUserInput?: boolean;
  humanInputPolicy?: HumanInputPolicy;
  pauseForRequiredDecision?: boolean;
  requireWorktree?: boolean;
}

export interface StrategicPlannerConfig {
  companyId: string;
  enabled: boolean;
  intervalMinutes: number;
  planningWorkspaceId?: string;
  plannerAgentRoleId?: string;
  autoDispatch: boolean;
  approvalPreset: AutonomyPolicyPreset;
  maxIssuesPerRun: number;
  staleIssueDays: number;
  createdAt: number;
  updatedAt: number;
  lastRunAt?: number;
}

export interface StrategicPlannerConfigUpdate {
  enabled?: boolean;
  intervalMinutes?: number;
  planningWorkspaceId?: string | null;
  plannerAgentRoleId?: string | null;
  autoDispatch?: boolean;
  approvalPreset?: AutonomyPolicyPreset;
  maxIssuesPerRun?: number;
  staleIssueDays?: number;
  lastRunAt?: number | null;
}

export interface StrategicPlannerRun {
  id: string;
  companyId: string;
  status: "queued" | "running" | "completed" | "failed";
  trigger: "manual" | "schedule" | "startup";
  summary?: string;
  error?: string;
  createdIssueCount: number;
  updatedIssueCount: number;
  dispatchedTaskCount: number;
  metadata?: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}

export interface CompanyOperatorStatus {
  agentRoleId: string;
  displayName: string;
  icon: string;
  color: string;
  autonomyLevel?: AgentAutonomyLevel;
  operatorMandate?: string;
  allowedLoopTypes: CompanyLoopType[];
  outputTypes: CompanyOutputType[];
  suppressionPolicy?: string;
  maxAutonomousOutputsPerCycle?: number;
  activeLoop?: CompanyLoopType;
  lastHeartbeatAt?: number;
  lastUsefulOutputAt?: number;
  heartbeatStatus?: HeartbeatStatus;
  operatorHealthScore?: number;
  tokenSpendUsd?: number;
  failureRate?: number;
  currentBottleneck?: string;
}

export interface CompanyOutputFeedItem {
  id: string;
  sourceType: "planner_run" | "issue" | "run" | "activity";
  origin?: "planner" | "inbox" | "manual" | "activity";
  originLabel?: string;
  title: string;
  summary?: string;
  status?: string;
  createdAt: number;
  operatorRoleId?: string;
  issueId?: string;
  runId?: string;
  taskId?: string;
  loopType: CompanyLoopType;
  outputType: CompanyOutputType;
  valueReason: string;
  triggerReason?: string;
  reviewRequired: boolean;
  reviewReason?: CompanyReviewReason;
  evidenceRefs: CompanyEvidenceRef[];
  companyPriority?: CompanyPriority;
  whatChanged?: string;
  nextStep?: string;
}

export interface CompanyReviewQueueItem {
  id: string;
  title: string;
  createdAt: number;
  sourceType: "issue" | "run" | "planner_run" | "activity";
  origin?: "planner" | "inbox" | "manual" | "activity";
  originLabel?: string;
  reviewReason: CompanyReviewReason;
  outputType?: CompanyOutputType;
  companyPriority?: CompanyPriority;
  summary?: string;
  issueId?: string;
  runId?: string;
  taskId?: string;
  operatorRoleId?: string;
}

export interface CompanyExecutionMapItem {
  issueId: string;
  issueTitle: string;
  issueStatus: Issue["status"];
  origin?: "planner" | "inbox" | "manual";
  originLabel?: string;
  goalId?: string;
  goalTitle?: string;
  projectId?: string;
  projectName?: string;
  runId?: string;
  runStatus?: HeartbeatRun["status"];
  taskId?: string;
  taskStatus?: Task["status"];
  outputType?: CompanyOutputType;
  ownerAgentRoleId?: string;
  stale: boolean;
}

export interface CompanyCommandCenterOverview {
  activeGoalCount: number;
  activeProjectCount: number;
  openIssueCount: number;
  blockedIssueCount: number;
  pendingReviewCount: number;
  valuableOutputCount: number;
  operatorCount: number;
  healthyOperatorCount: number;
}

export interface CompanyCommandCenterSummary {
  company: Company;
  overview: CompanyCommandCenterOverview;
  operators: CompanyOperatorStatus[];
  outputs: CompanyOutputFeedItem[];
  reviewQueue: CompanyReviewQueueItem[];
  executionMap: CompanyExecutionMapItem[];
  plannerRuns: StrategicPlannerRun[];
  automationOutcomes: AutomationRunOutcome[];
  automationOutcomeSummary: AutomationRunOutcomeSummary;
}

export type MissionControlCategory =
  | "attention"
  | "work"
  | "reviews"
  | "learnings"
  | "awareness"
  | "evidence";

export type MissionControlSeverity = "action_needed" | "monitor_only" | "successful" | "failed";

export type MissionControlEvidenceSource =
  | "activity_feed"
  | "heartbeat_run"
  | "heartbeat_event"
  | "heartbeat_signal"
  | "task"
  | "mention"
  | "company_output"
  | "subconscious_run"
  | "subconscious_decision"
  | "subconscious_dispatch"
  | "core_memory_candidate"
  | "core_memory_distill_run"
  | "core_learning"
  | "awareness_event";

export interface MissionControlScopeRequest {
  workspaceId?: string | null;
  companyId?: string | null;
  agentRoleId?: string | null;
}

export interface MissionControlListRequest extends MissionControlScopeRequest {
  categories?: MissionControlCategory[];
  severities?: MissionControlSeverity[];
  limit?: number;
}

export interface MissionControlItem {
  id: string;
  fingerprint: string;
  category: MissionControlCategory;
  severity: MissionControlSeverity;
  title: string;
  summary: string;
  decision?: string;
  nextStep?: string;
  agentRoleId?: string;
  agentName?: string;
  workspaceId?: string;
  workspaceName?: string;
  companyId?: string;
  companyName?: string;
  taskId?: string;
  issueId?: string;
  runId?: string;
  timestamp: number;
  updatedAt: number;
  evidenceCount: number;
}

export interface MissionControlItemEvidence {
  id: string;
  itemId: string;
  sourceType: MissionControlEvidenceSource;
  sourceId?: string;
  title: string;
  summary?: string;
  payload?: Record<string, unknown>;
  timestamp: number;
}

export interface MissionControlBriefSection {
  title: string;
  items: MissionControlItem[];
}

export interface MissionControlBrief {
  generatedAt: number;
  attentionCount: number;
  activeWorkCount: number;
  reviewCount: number;
  learningCount: number;
  awarenessCount: number;
  evidenceCount: number;
  latestDecisions: MissionControlItem[];
  learningChanges: MissionControlItem[];
  awarenessClusters: MissionControlItem[];
  activeWork: MissionControlItem[];
  upcomingReviews: MissionControlItem[];
  sections: MissionControlBriefSection[];
}

export interface StrategicPlannerRunRequest {
  companyId: string;
  trigger?: StrategicPlannerRun["trigger"];
}

// Importing another agent's home (docs/migrating-from-hermes.md, docs/migrating-from-openclaw.md,
// docs/migrating-from-claude-code-and-cursor.md)

export const AGENT_IMPORT_SOURCES = ["hermes", "openclaw", "claude-code", "cursor"] as const;
export type AgentImportSource = (typeof AGENT_IMPORT_SOURCES)[number];

export const AGENT_IMPORT_SOURCE_NAMES: Record<AgentImportSource, string> = {
  hermes: "Hermes Agent",
  openclaw: "OpenClaw",
  "claude-code": "Claude Code",
  cursor: "Cursor",
};

export type AgentImportCategory =
  | "persona"
  | "user_profile"
  | "memory"
  | "skill"
  | "provider_key"
  | "model"
  | "channel"
  | "command_rule"
  | "scheduled_task"
  | "workspace_instructions"
  /** Standing guidance for every session (Settings > Personality > Response guidance). */
  | "custom_instructions"
  | "mcp_server";

/** One thing an import would bring over. Never carries a secret value. */
export interface AgentImportPreviewItem {
  /** Stable within one source home, e.g. `skill:obsidian`. */
  id: string;
  category: AgentImportCategory;
  label: string;
  detail?: string;
  /** A credential: imported only when secrets are opted in. */
  secret: boolean;
  status: "ready" | "skipped";
  reason?: string;
}

export interface AgentImportPreview {
  source: AgentImportSource;
  home: string;
  found: boolean;
  withSecrets: boolean;
  items: AgentImportPreviewItem[];
}

export interface AgentImportItemResult {
  id: string;
  category: AgentImportCategory;
  label: string;
  detail?: string;
  secret?: boolean;
  /** `ready`: a dry run found nothing in the way; nothing was written. */
  status: "imported" | "ready" | "skipped" | "failed";
  reason?: string;
}

export interface AgentImportResult {
  source: AgentImportSource;
  home: string;
  dryRun: boolean;
  imported: number;
  ready: number;
  skipped: number;
  failed: number;
  items: AgentImportItemResult[];
}

export interface AgentImportDetection {
  source: AgentImportSource;
  home: string;
  found: boolean;
}

export interface AgentImportRequest {
  source: AgentImportSource;
  withSecrets?: boolean;
  /** Workspace for scheduled tasks, workspace instructions and agent notes. */
  workspaceId?: string;
  /** Preview item ids the user unticked. */
  excludeItemIds?: string[];
  /** Walk the same checks and write nothing. */
  dryRun?: boolean;
}
