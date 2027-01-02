import { DEFAULT_TYPOGRAPHY, normalizeTypography } from "../shared/typography";
import { applyTypography } from "./utils/typography";
import { showColorThemes } from "./state/color-theme-store";
import { MagnifyingGlassIcon } from "@phosphor-icons/react";
import { PrivateBrowserPrompts } from "./components/BrowserWorkbench/PrivateBrowserPrompt";
import {
  useTemporarySessionCleanup,
  withoutDeletedTemporarySession,
} from "./hooks/useTemporarySessionCleanup";
import { OPEN_TERMINAL_TAB_EVENT, type OpenTerminalTabRequest } from "./utils/code-block-runs";
import { SessionFolderContext, getSessionFolderState } from "./utils/preview-files";
import { OPEN_CREW_EVENT } from "./utils/open-crew";
import { inputNoticeText } from "./utils/input-request-visibility";
import { OPEN_SESSION_EVENT, type OpenSessionRequest } from "./utils/session-links";
import type { TerminalTabFocusRequest } from "./components/TerminalTabsDock";
import { requestBotMemoryContext } from "./components/memory/memory-hub-focus";
import {
  BROWSER_HOST_UNSUPPORTED_ACTION_EVENT,
  hasHostCapability,
  hasHostMethod,
} from "./host/browser-capabilities";
import { StaleBrowserDecisionError } from "./host/browser-decision-bridge";
import {
  chooseBrowserHostFolderWorkspace,
  hasBrowserHostFolderPicker,
} from "./host/browser-host-folders";
import { BrowserFolderPickerHost } from "./components/BrowserFolderPicker/BrowserFolderPicker";
import type { WorkPaneState } from "./components/work/WorkView";
import {
  navigationModalOpen,
  usePaneNavigation,
  type PaneNavigation,
} from "./hooks/usePaneNavigation";
import { isClaudeCodeRuntime } from "../shared/claude-code-runtime";
import { isPersonalRuntime } from "../shared/connected-agents";
import { listenForHandoff, type HandoffAction } from "./components/AgentHandoff/open-handoff";
import { listenForPullRequest } from "./components/PullRequestReview/open-pull-request";
import { showProjectsInSidebar } from "./utils/sidebar-shown-projects";
import {
  canContinueChats,
  listenForContinueChat,
  type ContinueChatRequest,
} from "./components/ContinueChat/open-continue-chat";
import { listenForBranchReview, type OpenReview } from "./components/BranchReview/open-review";
import {
  DockContext,
  sharedCheckoutId,
  useDiffDock,
  useSharedCheckout,
} from "./components/BranchReview/dock-controls";
import {
  openPhoneScreen,
  usePhoneDock,
  usePhoneScreenAvailable,
} from "./components/PhoneScreen/open-phone-screen";
import {
  listenForVisualCheck,
  type VisualCheckRequest,
} from "./components/BrowserWorkbench/open-visual-check";
import { matchBrowserShortcut } from "../shared/browser-shortcuts";
import {
  memo,
  type ReactNode,
  type RefObject,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
  useCallback,
  useDeferredValue,
  lazy,
  Suspense,
  startTransition,
  useSyncExternalStore,
} from "react";
import { PulseConsentPrompt } from "./components/PulseConsentPrompt";
import {
  OPEN_IN_EDITOR_COMMAND,
  getSessionCommands,
  runSessionCommand,
  subscribeSessionCommands,
} from "./utils/session-commands";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { useLocalModelSelection } from "./local-models/use-local-models";
import { useReplayMode, type ReplayControls } from "./hooks/useReplayMode";
import { useTaskDuration } from "./hooks/useTaskDuration";
import { useMeetingRecorder } from "./hooks/useMeetingRecorder";
import { useComposerDraft } from "./hooks/useComposerDraft";
import { useThreadModelSelection } from "./hooks/useThreadModelSelection";
import { draftModelConfig } from "../shared/draft-model";
import { useAttentionSnapshot } from "./hooks/useAttentionSnapshot";
import { useDeferredQuestions } from "./hooks/useDeferredQuestions";
import { useInFlight } from "./hooks/useInFlight";
import { usePairedComputers } from "./hooks/usePairedComputers";
import { useRemoteSessionRequests } from "./hooks/useRemoteSessionRequests";
import {
  applyRemoteSessions,
  findOpenRemoteRow,
  findPairedComputer,
  newlyFinishedSessions,
  waitingVersion,
  withPairedComputers,
} from "./utils/paired-sessions";
import {
  remoteTaskId,
  type PairedComputer,
  type RemoteSessionEvent,
  type RemoteSessionsChange,
} from "../shared/remote-sessions";
import type { InFlightModel } from "./utils/in-flight";
import { useBrowserTabAttention } from "./hooks/useBrowserTabAttention";
import { useBrowserNotifications } from "./hooks/useBrowserNotifications";
import { snoozedSessions, useSnoozeReturns, wakeSession } from "./state/session-snooze-store";
import { attentionWaitingByTask, isLocalTaskNode, type AttentionItem } from "../shared/attention";
import {
  ArrowLeft,
  ArrowRight,
  FolderOpen,
  Globe,
  Moon,
  PanelTop,
  Smartphone,
  SquareTerminal,
  Sun,
} from "lucide-react";
import { TitleBarMoreMenu } from "./components/TitleBarMoreMenu";
import { Sidebar, shouldShowTaskInSidebarSessions } from "./components/Sidebar";
import type { SettingsTab } from "./components/Settings";
import type { SettingsAnchor } from "./components/SettingsNav/reveal-setting";
import type { SettingsTarget } from "./components/SettingsNav/settings-pages";
import { themeSwitchAction, themeSwitchTitle } from "./components/CommandMenu/theme-switch";
import {
  isCommandMenuShortcut,
  type CommandMenuAction,
  type CommandMenuActionSpec,
  type CommandMenuMessageTarget,
  type CommandMenuScope,
} from "./components/CommandMenu/command-menu-model";
import {
  ariaShortcutKeys,
  buildKeyboardShortcuts,
  isNextAttentionShortcut,
  isShortcutListShortcut,
  sessionHistoryStep,
  sessionPositionFromShortcut,
  shortcutKeys,
} from "./components/CommandMenu/keyboard-shortcuts";
import { matchesShortcut, useShortcutOverrides } from "./components/CommandMenu/shortcut-overrides";
import {
  CODE_EDITOR_PROBLEM_EVENT,
  openInCodeEditor,
  shortcutProject,
} from "./state/code-editor-store";
import {
  attentionSessionOrder,
  nextAttentionSessionId,
  sessionIdAtPosition,
} from "./utils/session-navigation";
import { tryNextWorkReview } from "./utils/work-review-navigation";
import { isLiveSessionRecord } from "./utils/live-session-record";
import { DEFAULT_RUNNING_SEND_MODE, isRunningSendMode } from "./utils/running-send";
import { windowCaptureAttachments, type WindowCaptureRequest } from "./utils/window-capture";
import {
  EMPTY_HOME_SESSIONS,
  buildHomeSessions,
  sameHomeSessions,
  type HomeSessions,
} from "./utils/home-sessions";
import { SidebarRail } from "./components/sidebar/SidebarRail";
import { SidebarDrawerBackdrop } from "./components/sidebar/SidebarDrawerBackdrop";
import { SidebarResizeHandle } from "./components/sidebar/SidebarResizeHandle";
import { TITLE_BAR_CONTEXT_SLOT_ID } from "./utils/title-bar-slot";
import { useMainColumnRightEdge } from "./hooks/useMainColumnRightEdge";
import {
  SIDEBAR_DESTINATIONS,
  getActiveSidebarDestination,
  getSidebarDestination,
  isSidebarDestinationAvailable,
  type SidebarDestinationId,
  type SidebarPanelTab,
} from "./components/sidebar/sidebar-destinations";

import type { BotRole } from "./components/BotsPane";
import {
  BOT_CONVERSATION_HISTORY_OPEN_EVENT,
  createBotConversationOptions,
  isBotConversation,
  isBotRecoveryBranch,
  matchesBotConversation,
  selectLatestBotConversation,
  shouldReopenBotConversationInWorkspace,
} from "./utils/bot-conversations";
import type { SpreadsheetTurnContext } from "./components/SpreadsheetArtifactViewer";
import type { AutomationOwner } from "./components/automation-library";
import { ResizableDividerHandle } from "./components/ResizableDividerHandle";
import { DisclaimerModal } from "./components/DisclaimerModal";

import { ONBOARDING_FIRST_TASK_OPTIONS } from "../shared/onboarding";
import {
  FIRST_TASK_WORKSPACE_CHANGED,
  FirstTaskSubmission,
  type FirstTaskCommand,
  type FirstTaskDraft,
  type OnboardingExit,
} from "./components/Onboarding/first-task-submission";
import { ContextualConnectorSetup } from "./components/ContextualConnectorSetup";
import { useContextualConnectorSetup } from "./hooks/useContextualConnectorSetup";
import { ToastContainer } from "./components/Toast";
import {
  ComputerUseApprovalDialog,
  isComputerUseAppGrantApproval,
} from "./components/ComputerUseApprovalDialog";
import {
  BrowserUseApprovalDialog,
  isBrowserUseDomainApproval,
} from "./components/BrowserUseApprovalDialog";
import {
  approvalMatchesBrowserSession,
  isBrowserTabApproval,
} from "./components/BrowserWorkbench/BrowserApprovalCard";
import { ApproveAllSessionWarningDialog } from "./components/ApproveAllSessionWarningDialog";

import type { InstalledPersonalApp, PersonalAppRecordScope } from "../shared/personal-apps";
import type { BuildCheckoutOptions, RecentBuild } from "./components/calm/BuildPanel";
import { isBuildPrompt, isBuildTask } from "./components/calm/build-task";
import {
  prepareTaskAttachments,
  type PendingAttachment,
} from "./components/MainContent/attachments";

import { QuickTaskFAB } from "./components/QuickTaskFAB";
import {
  NotificationPanel,
  type NotificationPanelNotification,
} from "./components/NotificationPanel";
import type { NavigationEntry } from "./utils/navigation-history";
import { useSessionTabs } from "./hooks/useSessionTabs";
import {
  isOpenElsewhere,
  ownSessionId,
  sessionWindowsApi,
  useSessionWindows,
} from "./state/session-windows-store";
import type { MainWindowTarget } from "../shared/session-windows";
import { listenForSessionWindow } from "./utils/session-window-events";
import "./components/session-window.css";

import { approvalResponseDisposition } from "./utils/approval-response-result";
import {
  Task,
  Workspace,
  TaskEvent,
  LLMModelInfo,
  LLMProviderInfo,
  UpdateInfo,
  ThemeMode,
  VisualTheme,
  AccentColor,
  UiDensity,
  CommandOutputStyle,
  QueueStatus,
  ToastNotification,
  ApprovalRequest,
  InputRequest,
  InputRequestResponse,
  ApprovalResponseAction,
  isTempWorkspaceId,
  ImageAttachment,
  QuotedAssistantMessage,
  ExecutionMode,
  TaskDomain,
  AgentConfig,
  LlmProfile,
  PermissionMode,
  LLMProviderType,
  LLMReasoningEffort,
  IntegrationMentionSelection,
  TaskTimelinePageCursor,
  TaskTimelinePageResult,
  TaskEventDetailResult,
  BotNotificationPolicy,
  type MessageSurfaceOrigin,
  type RunningSendMode,
  type RightPanelMode,
  wantsAttentionAlert,
} from "../shared/types";
import type {
  ComposerAgentMention,
  ComposerDraft,
  ComposerDraftKeyInput,
  ComposerDraftPatch,
  DraftAttachmentRef,
} from "../shared/composer-drafts";
import { getTaskEventStatus } from "../shared/task-event-status-map";
import {
  eventChangesArtifact,
  latestArtifactWrite,
  normalizeWorkspacePathKey,
} from "./utils/artifact-revisions";
import {
  TaskFilePrefixContext,
  taskFilePrefix,
  UNAVAILABLE_TASK_FILE,
  useTaskFilePath,
} from "./utils/task-file-path";
import { getEffectiveTaskEventType, getStoredTaskEventType } from "./utils/task-event-compat";
import {
  canResizeSidebar,
  clampResizableSidebarWidth,
  getResizableSidebarWidthConstraints,
  getWorkbenchSidebarWidth,
  toPreferredSidebarWidth,
  RESIZABLE_SIDEBAR_MIN_WIDTH,
} from "./utils/resizable-sidebar-layout";
import {
  hasRoomForDockedPanel,
  getDockedRightPanelReservedWidth,
  isDockedPanelCrowdedOut,
  resolveRightPanelPlacement,
  RIGHT_PANEL_WIDTH,
} from "./utils/right-panel-dock";
import { useIsCalmTheme } from "./hooks/useIsCalmTheme";
import { useElementWidth } from "./hooks/useElementWidth";
import { useLeftSidebar } from "./hooks/useLeftSidebar";
import {
  INITIAL_RIGHT_PANEL_ROOM,
  useRightPanelRoom,
  type RightPanelRoom,
} from "./hooks/useRightPanelRoom";
import { RightPanelFrame } from "./components/RightPanelFrame/RightPanelFrame";
import {
  getLatestTaskSnapshotAfterCreate,
  shouldApplyReconciledTaskSnapshot,
} from "./utils/task-create-reconciliation";
import { isLlmRequestCancelledEvent } from "./utils/task-event-visibility";
import { markSessionAutoResolvingApproval } from "./utils/approval-event-state";
import { useSessionToolUsage, type SessionToolUsage } from "./hooks/useSessionToolUsage";
import { useStarRequest } from "./hooks/useStarRequest";
import { appendRendererTaskEvents, capTaskEvents } from "./utils/task-event-append";
import {
  accumulateTaskUsage,
  isLlmUsageEvent,
  retainTaskUsage,
  type TaskUsageTotalsByTaskId,
} from "./utils/task-usage-totals";
import { TaskTimelineCache } from "./utils/task-timeline-cache";
import {
  loadMessageSearchContext,
  selectMessageSearchTranscript,
} from "./utils/load-message-search-context";
import type { TranscriptSearchJump } from "./components/MainContent/transcript-search-jump";
import type { RemoteSessionView } from "./components/MainContent/remote-session-view";
import {
  deriveBotConversationProjection,
  type BotConversationRosterProjection,
} from "../shared/bot-lifecycle";
import {
  createTaskEventScheduler,
  getTaskEventTargetKey,
  type TaskEventTarget,
} from "./state/task-event-scheduler";
import {
  buildTaskEventDetailCacheKey,
  estimateTaskEventPayloadBytes,
  eventMatchesDetailId,
} from "./utils/task-event-detail-cache";
import {
  TASK_EVENT_DETAIL_CACHE_BYTE_LIMIT,
  TASK_TIMELINE_HISTORY_BYTE_LIMIT,
  TASK_TIMELINE_HISTORY_LIMIT,
  TASK_TIMELINE_INITIAL_BYTE_LIMIT,
  TASK_TIMELINE_INITIAL_LIMIT,
  TASK_TIMELINE_MAX_PAGE_LIMIT,
  TASK_TIMELINE_SINGLE_EVENT_BYTE_LIMIT,
} from "../shared/task-timeline-limits";
import { invalidateGlobalMeasurer } from "./utils/pretext-adapter";
import { applyUiDensityClass } from "./utils/ui-density";
import {
  isCommandOutputStyle,
  publishCommandOutputStyle,
  readCommandOutputStyle,
} from "./utils/command-output-style";
import { hasTaskOutputs, resolveTaskOutputSummaryFromCompletionEvent } from "./utils/task-outputs";
import {
  addUniqueTaskId,
  decideCompletionPanelBehavior,
  removeTaskId,
  shouldClearUnseenOutputBadges,
  shouldTrackUnseenCompletion,
} from "./utils/task-completion-ux";
import { parseMultitaskCommand, resolveCollaborationRequest } from "../shared/multitask-command";
import { isSynthesisChildTask } from "../shared/synthesis-agent-detection";
import { isSpeculativeTask } from "../shared/automated-task-detection";
import { classifyShellPermissionDecision } from "../shared/shell-permission-intents";
import { canRespondToTaskRequest, taskRunSummaryFields } from "../shared/run-outcome-presentation";
import {
  isOlderRunSnapshot,
  isStaleTaskRunEvent,
  projectTaskRunEvent,
  changesTaskCheckout,
  projectTaskCheckout,
} from "./utils/task-run-update";
import {
  getFirstRunReadiness,
  getFirstRunReadinessActionLabel,
} from "../shared/first-run-readiness";
import {
  noteRendererTaskEventQueued,
  noteRendererTaskEventReceived,
  noteRendererTaskEventsAppendDispatched,
  noteRendererTaskEventsAppended,
  flushRendererStartupMarks,
  markRendererPerfEvent,
  markRendererStartup,
  measureRendererPerf,
  recordRendererPerfSample,
  recordRendererRender,
} from "./utils/renderer-perf";
import {
  deriveSharedTaskEventUiState,
  scopeEventsToTask,
  type SharedTaskEventUiState,
} from "./utils/task-event-derived";
import { deferredInputForSelectedTask } from "./utils/deferred-task-input";
import { reconcilePendingInputRequests } from "./utils/pending-input-requests";
import { showsInputRequest } from "./utils/input-request-visibility";
import {
  getFollowUpHold,
  hasArtifactFollowUpSettled,
  isTaskActivelyWorking,
  selectLiveProjectionEvents,
} from "./utils/task-working-state";
import { deriveReplayTaskSnapshot } from "./utils/task-replay-state";
import {
  getTaskEventIdentity,
  mergeTaskEventsByIdentity,
  shouldIncludeTaskEventInSelectedSession,
  shouldRefreshCanonicalEventsForTerminalUpdate,
} from "./utils/task-event-stream";
import {
  getSidebarReloadLimit,
  getTaskHydrationAttemptKey,
  hasTaskHydrationAttempted,
  loadTaskForHydration,
  mergeSidebarInitialPageWithSelectedTask,
  mergeSidebarTaskSummariesWithExisting,
  pruneTaskHydrationAttemptKeys,
  recordTaskHydrationAttemptSuccess,
  shouldHydrateTaskSummary,
} from "./utils/sidebar-task-summaries";
import { classifyLiveTaskEvent } from "./utils/live-task-event-policy";
import { BUILTIN_ACCESS_PROFILE_IDS, type AccessProfileId } from "../shared/access-profiles";
import { shouldUseFreshTempWorkspaceForNewSession } from "./utils/new-session-workspace";
import { prepareArtifactDraft } from "./utils/prepare-artifact-draft";
import { ipcErrorMessage } from "./utils/ipc-error-message";
import type { LibraryArtifactFile } from "../shared/file-hub";
import {
  canRestoreSelectedTask,
  persistSelectedTaskId,
  readPersistedSelectedTaskId,
  selectionRequestOverridesRestore,
} from "./utils/selected-task-restoration";
import { resolveComposerDraftOwnerContext } from "./utils/composer-draft-owner";
import { taskSurfaceStore } from "./state/task-surface-store";
import { composerDraftStore } from "./state/composer-draft-store";
import { draftGitHubSession } from "./utils/github-work-draft";
import type { GitHubItem, GitHubProject } from "../shared/github-work";
import { titleFromRequest } from "../shared/session-title";
import { showLanguage } from "./i18n/language";
import { prefetchWhenIdle } from "./utils/idle-prefetch";
import { preloadableLazy } from "./utils/preloadable-lazy";
import {
  LazyHighlightedCodeBlock,
  LazyHighlightedCodePreview,
  LazyMarkdownRenderer,
} from "./components/lazy-renderers";
import { serializeTaskSurfaceKey, type TaskSurfaceKey } from "./state/task-view-cache";

const Onboarding = preloadableLazy(() =>
  import("./components/Onboarding").then((module) => module.Onboarding),
);
/** Only a first start needs this. */
const loadFirstTaskAccess = () => import("./components/Onboarding/first-task-access");
const LibraryPanel = preloadableLazy(() =>
  import("./components/calm/LibraryPanel").then((module) => module.LibraryPanel),
);
const PersonalAppsPanel = preloadableLazy(() =>
  import("./components/PersonalAppsPanel").then((module) => module.PersonalAppsPanel),
);
const BuildPanel = preloadableLazy(() =>
  import("./components/calm/BuildPanel").then((module) => module.BuildPanel),
);
const ProjectPanel = preloadableLazy(() =>
  import("./components/calm/ProjectPanel").then((module) => module.ProjectPanel),
);
const GitChangesPanel = preloadableLazy(() =>
  import("./components/GitChangesPanel").then((module) => module.GitChangesPanel),
);
const WebAccessClient = preloadableLazy(() =>
  import("./components/WebAccessClient").then((module) => module.WebAccessClient),
);
const BotDetailsRail = preloadableLazy(() =>
  import("./components/BotDetailsRail").then((module) => module.BotDetailsRail),
);

const Settings = preloadableLazy(() =>
  import("./components/Settings").then((module) => module.Settings),
);
// First-run setup and non-chat destinations do not need the conversation surface.
const MainContent = preloadableLazy(() =>
  import("./components/MainContent/MainContent").then((module) => module.MainContent),
);
const GenericApprovalDialog = preloadableLazy(() =>
  import("./components/GenericApprovalDialog").then((module) => module.GenericApprovalDialog),
);
const RightPanel = preloadableLazy(() =>
  import("./components/RightPanel").then((module) => module.RightPanel),
);
// Shown only with two or more tabs open, so it loads on first use.
const AgentHandoffDialog = lazy(() => import("./components/AgentHandoff/AgentHandoffDialog"));
const ContinueChatDialog = lazy(() => import("./components/ContinueChat/ContinueChatDialog"));
// Browser review links are handled from the URL hash. Desktop startup doesn't need this dialog.
const LinkedWorkflowReview = lazy(() =>
  import("./components/workflow-review/WorkflowReview").then((module) => ({
    default: module.LinkedWorkflowReview,
  })),
);
const ChangesPane = preloadableLazy(() =>
  import("./components/BranchReview/ChangesPane").then((module) => module.default),
);
const OpenBranchReviewDialog = lazy(() =>
  import("./components/BranchReview/BranchReviewDialog").then((module) => ({
    default: module.BranchReviewDialog,
  })),
);
const SessionTabStrip = lazy(() =>
  import("./components/SessionTabs/SessionTabStrip").then((module) => ({
    default: module.SessionTabStrip,
  })),
);
const SecondOpinionPanel = preloadableLazy(() =>
  import("./second-opinion/SecondOpinionPanel").then((module) => module.SecondOpinionPanel),
);
const PhoneScreenPanel = preloadableLazy(() =>
  import("./components/PhoneScreen/PhoneScreenPanel").then((module) => module.PhoneScreenPanel),
);
const SideChatPanel = preloadableLazy(() =>
  import("./components/SideChatPanel").then((module) => module.SideChatPanel),
);
const TerminalTabsDock = lazy(() =>
  import("./components/TerminalTabsDock").then((module) => ({ default: module.TerminalTabsDock })),
);
const DocumentAwareFileModal = lazy(() =>
  import("./components/DocumentAwareFileModal").then((module) => ({
    default: module.DocumentAwareFileModal,
  })),
);
const CommandMenu = lazy(() =>
  import("./components/CommandMenu/CommandMenu").then((module) => ({
    default: module.CommandMenu,
  })),
);
const SpreadsheetArtifactViewer = lazy(() =>
  import("./components/SpreadsheetArtifactViewer").then((module) => ({
    default: module.SpreadsheetArtifactViewer,
  })),
);
const DocumentArtifactViewer = lazy(() =>
  import("./components/DocumentArtifactViewer").then((module) => ({
    default: module.DocumentArtifactViewer,
  })),
);
const PresentationArtifactViewer = lazy(() =>
  import("./components/PresentationArtifactViewer").then((module) => ({
    default: module.PresentationArtifactViewer,
  })),
);
const WebArtifactViewer = lazy(() =>
  import("./components/WebArtifactViewer").then((module) => ({
    default: module.WebArtifactViewer,
  })),
);
const SecurityFindingsViewer = lazy(() =>
  import("./components/SecurityFindings/SecurityFindingsViewer").then((module) => ({
    default: module.SecurityFindingsViewer,
  })),
);
import { BrowserWorkbenchDock } from "./components/BrowserWorkbench/BrowserWorkbenchDock";
import { ArtifactTabsBar } from "./components/ArtifactTabsBar";
import {
  addArtifactTab,
  confirmLeaveArtifact,
  removeArtifactTab,
  type ArtifactTab,
} from "./utils/artifact-tabs";
import { useBrowserSettings } from "./hooks/useBrowserSettings";
import { SecondOpinionActionsContext, SecondOpinionReviewsContext } from "./second-opinion/context";
import { useSecondOpinions } from "./second-opinion/use-second-opinions";
const BrowserWorkbenchView = lazy(() =>
  import("./components/BrowserWorkbenchView").then((module) => ({
    default: module.BrowserWorkbenchView,
  })),
);
const SpawnedAgentSidebar = preloadableLazy(() =>
  import("./components/SpawnedAgentSidebar").then((module) => module.SpawnedAgentSidebar),
);
const BrowserView = lazy(() =>
  import("./components/BrowserView").then((module) => ({ default: module.BrowserView })),
);
const HomeDashboard = preloadableLazy(() =>
  import("./components/HomeDashboard").then((module) => module.HomeDashboard),
);
const WorkView = preloadableLazy(() =>
  import("./components/work/WorkView").then((module) => module.WorkView),
);
const StudioView = preloadableLazy(() =>
  import("./components/film-studio/FilmStudioView").then((module) => module.StudioView),
);
const TeamView = preloadableLazy(() =>
  import("./components/team/TeamView").then((module) => module.TeamView),
);
const AutomationStudioPanel = preloadableLazy(() =>
  import("./components/AutomationStudioPanel").then((module) => module.default),
);
const DevicesPanel = preloadableLazy(() =>
  import("./components/DevicesPanel").then((module) => module.DevicesPanel),
);
const InboxAgentPanel = preloadableLazy(() =>
  import("./components/InboxAgentPanel").then((module) => module.InboxAgentPanel),
);
const AgentsHubPanel = preloadableLazy(() =>
  import("./components/AgentsHubPanel").then((module) => module.AgentsHubPanel),
);
const MissionControlPanel = preloadableLazy(() =>
  import("./components/mission-control").then((module) => module.MissionControlPanel),
);
// Loaded while idle after startup, so a first open renders at once instead of suspending.
const IDLE_PREFETCHED_SCREENS = [
  LazyMarkdownRenderer.preload,
  LazyHighlightedCodeBlock.preload,
  RightPanel.preload,
  GenericApprovalDialog.preload,
  // The placeholder of a question card is taller than the card, so without this the feed moved
  // twice when the first one opened.
  () =>
    import("./components/MainContent/MainContent").then((module) => module.preloadPromptCards()),
  Settings.preload,
  () => import("./components/Settings").then((module) => module.preloadFirstSettingsPage()),
  InboxAgentPanel.preload,
  AgentsHubPanel.preload,
  AutomationStudioPanel.preload,
  WorkView.preload,
  TeamView.preload,
  StudioView.preload,
  LibraryPanel.preload,
  BuildPanel.preload,
  ChangesPane.preload,
  LazyHighlightedCodePreview.preload,
  ProjectPanel.preload,
  GitChangesPanel.preload,
  HomeDashboard.preload,
  PersonalAppsPanel.preload,
  DevicesPanel.preload,
  MissionControlPanel.preload,
  BotDetailsRail.preload,
  SideChatPanel.preload,
  SecondOpinionPanel.preload,
  PhoneScreenPanel.preload,
  SpawnedAgentSidebar.preload,
];
const IDLE_PREFETCH_DELAY_MS = 2_000;

const SPREADSHEET_SIDEBAR_WIDTH_STORAGE_KEY = "cowork:spreadsheetSidebarWidth";
type ActiveArtifactKind = ArtifactTab["kind"];
type BrowserWorkbenchOpenRequest = {
  requestId: string;
  taskId: string;
  sessionId: string;
  url?: string;
  visualCheck?: VisualCheckRequest;
};

function readPersistedSpreadsheetSidebarWidth(): number | null {
  try {
    const rawValue = window.localStorage.getItem(SPREADSHEET_SIDEBAR_WIDTH_STORAGE_KEY);
    const parsedValue = rawValue ? Number(rawValue) : NaN;
    if (!Number.isFinite(parsedValue)) return null;
    return Math.max(Math.round(parsedValue), RESIZABLE_SIDEBAR_MIN_WIDTH);
  } catch {
    return null;
  }
}

function normalizeWorkspacePath(filePath: string): string {
  return filePath.trim().replace(/\\/g, "/");
}

function getSpreadsheetFileName(filePath: string): string {
  const normalized = normalizeWorkspacePath(filePath);
  const index = normalized.lastIndexOf("/");
  return index >= 0 ? normalized.slice(index + 1) : normalized;
}

function cleanTurnText(value: unknown, maxLength = 220): string {
  if (typeof value !== "string") return "";
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

function getEventText(event: TaskEvent | undefined): string {
  if (!event) return "";
  const payload = event.payload || {};
  const step =
    payload.step && typeof payload.step === "object"
      ? (payload.step as Record<string, unknown>)
      : null;
  return cleanTurnText(
    payload.message ?? payload.resultSummary ?? payload.text ?? step?.description,
  );
}

function getSpreadsheetTurnEventKind(event: TaskEvent): {
  kind: "step" | "assistant";
  tone?: "muted" | "active" | "done";
} | null {
  const effectiveType = getEffectiveTaskEventType(event);
  if (effectiveType === "assistant_message") return { kind: "assistant" };
  if (effectiveType === "progress_update") return { kind: "step", tone: "active" };
  if (event.type === "timeline_step_started" || event.type === "timeline_step_updated") {
    return { kind: "step", tone: "active" };
  }
  if (event.type === "timeline_step_finished" || effectiveType === "step_completed") {
    return { kind: "step", tone: "done" };
  }
  return null;
}

function getSpreadsheetTurnEventText(event: TaskEvent): string {
  const effectiveType = getEffectiveTaskEventType(event);
  const payload = event.payload || {};
  const step =
    payload.step && typeof payload.step === "object"
      ? (payload.step as Record<string, unknown>)
      : null;
  const path =
    typeof payload.path === "string"
      ? payload.path
      : typeof payload.to === "string"
        ? payload.to
        : "";
  if (
    effectiveType === "file_created" ||
    effectiveType === "artifact_created" ||
    effectiveType === "file_modified"
  ) {
    return path ? getSpreadsheetFileName(path) : getEventText(event);
  }
  if (effectiveType === "tool_call") {
    return cleanTurnText(payload.command ?? payload.description ?? payload.tool, 180);
  }
  return cleanTurnText(
    payload.message ?? payload.resultSummary ?? payload.text ?? step?.description,
    260,
  );
}

function buildSpreadsheetTurnEvents(args: {
  events: TaskEvent[];
  taskId?: string;
  sinceTimestamp?: number | null;
  limit?: number;
}): SpreadsheetTurnContext["events"] {
  const rows: NonNullable<SpreadsheetTurnContext["events"]> = [];
  for (const event of args.events) {
    if (args.taskId && event.taskId !== args.taskId) continue;
    if (args.sinceTimestamp && event.timestamp < args.sinceTimestamp) continue;
    const eventKind = getSpreadsheetTurnEventKind(event);
    if (!eventKind) continue;
    if (event.payload?.internal === true && eventKind.kind === "assistant") continue;
    const text = getSpreadsheetTurnEventText(event);
    if (!text) continue;
    const previous = rows[rows.length - 1];
    if (previous?.kind === eventKind.kind && previous.text === text) continue;
    rows.push({
      id: event.id,
      kind: eventKind.kind,
      text,
      tone: eventKind.tone,
    });
  }
  return rows.slice(-(args.limit ?? 8));
}

function findSpreadsheetCreationEvent(
  events: TaskEvent[],
  filePath: string,
  workspacePath?: string,
): TaskEvent | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    const effectiveType = getEffectiveTaskEventType(event);
    if (
      (effectiveType === "file_created" ||
        effectiveType === "artifact_created" ||
        event.type === "timeline_artifact_emitted") &&
      eventChangesArtifact(event, filePath, workspacePath)
    ) {
      return event;
    }
  }
  return null;
}

function findLatestUserMessageTimestamp(events: TaskEvent[], taskId?: string): number | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (taskId && event.taskId !== taskId) continue;
    if (getEffectiveTaskEventType(event) === "user_message") return event.timestamp;
  }
  return null;
}

function buildSpreadsheetTurnContext(args: {
  task: Task | undefined;
  events: TaskEvent[];
  filePath: string;
  workspacePath?: string;
  isWorking: boolean;
  durationLabel: string;
  turnStartedAt?: number | null;
}): SpreadsheetTurnContext | null {
  const fileName = getSpreadsheetFileName(args.filePath);
  const latestUserMessageAt =
    args.turnStartedAt ?? findLatestUserMessageTimestamp(args.events, args.task?.id);

  if (args.isWorking) {
    let summary = "";
    for (let index = args.events.length - 1; index >= 0; index -= 1) {
      const event = args.events[index];
      if (args.task?.id && event.taskId !== args.task.id) continue;
      if (latestUserMessageAt && event.timestamp < latestUserMessageAt) continue;
      const effectiveType = getEffectiveTaskEventType(event);
      if (
        effectiveType === "assistant_message" ||
        effectiveType === "progress_update" ||
        event.type === "timeline_step_started" ||
        event.type === "timeline_step_updated"
      ) {
        if (event.payload?.internal === true) continue;
        summary = getEventText(event);
        if (summary) break;
      }
    }
    if (!summary) summary = cleanTurnText(args.task?.title) || `Working on ${fileName}.`;

    const modifiedFiles = new Set<string>();
    let runningCommandCount = 0;
    for (const event of args.events) {
      if (args.task?.id && event.taskId !== args.task.id) continue;
      if (latestUserMessageAt && event.timestamp < latestUserMessageAt) continue;
      const effectiveType = getEffectiveTaskEventType(event);
      if (effectiveType === "file_modified") {
        const path = typeof event.payload?.path === "string" ? event.payload.path : "";
        if (path) modifiedFiles.add(path);
      }
      if (effectiveType === "tool_call" && event.payload?.tool === "run_command") {
        runningCommandCount += 1;
      }
    }
    const detailParts = [
      modifiedFiles.size > 0
        ? `Edited ${modifiedFiles.size} file${modifiedFiles.size === 1 ? "" : "s"}`
        : "",
      runningCommandCount > 0
        ? `running ${runningCommandCount} command${runningCommandCount === 1 ? "" : "s"}`
        : "",
    ].filter(Boolean);

    return {
      statusLabel: `Working for ${args.durationLabel}`,
      summary,
      secondaryText: detailParts.join(", "),
      artifactPath: args.filePath,
      artifactName: fileName,
      events: buildSpreadsheetTurnEvents({
        events: args.events,
        taskId: args.task?.id,
        sinceTimestamp: latestUserMessageAt,
      }),
    };
  }

  const creationEvent = findSpreadsheetCreationEvent(
    args.events,
    args.filePath,
    args.workspacePath,
  );
  const settledTurnStartedAt = latestUserMessageAt ?? creationEvent?.timestamp;
  let completionEvent: TaskEvent | null = null;
  for (let index = args.events.length - 1; index >= 0; index -= 1) {
    const event = args.events[index];
    if (args.task?.id && event.taskId !== args.task.id) continue;
    if (getEffectiveTaskEventType(event) !== "task_completed") continue;
    if (settledTurnStartedAt && event.timestamp < settledTurnStartedAt) continue;
    completionEvent = event;
    break;
  }

  const completionPayload = completionEvent?.payload || {};
  const summary =
    cleanTurnText(completionPayload.resultSummary) ||
    cleanTurnText(completionPayload.message) ||
    cleanTurnText(args.task?.resultSummary) ||
    fileName;

  return {
    statusLabel: "Latest turn",
    summary,
    artifactPath: args.filePath,
    artifactName: fileName,
    events: buildSpreadsheetTurnEvents({
      events: args.events,
      taskId: args.task?.id,
      sinceTimestamp: settledTurnStartedAt,
    }),
  };
}

// Helper to get effective theme based on system preference
function getEffectiveTheme(themeMode: ThemeMode): "light" | "dark" {
  if (themeMode === "system") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return themeMode;
}

function SnowLeopardLoadingLogo({ label }: { label: string }) {
  return (
    <div className="task-view-loading-logo" role="status" aria-label={label}>
      <img src="./cowork-os-mark-paper.svg" alt="" aria-hidden="true" className="logo-for-dark" />
      <img src="./cowork-os-mark-ink.svg" alt="" aria-hidden="true" className="logo-for-light" />
    </div>
  );
}

function TaskViewSkeleton() {
  return (
    <main className="main-content task-view-skeleton" aria-busy="true">
      <SnowLeopardLoadingLogo label="Loading main area" />
    </main>
  );
}

function RightPanelFallback() {
  return (
    <aside
      className="right-panel pane-loading"
      aria-busy="true"
      style={{
        width: "var(--right-panel-width)",
        height: "100%",
        minHeight: 0,
        paddingTop: "var(--title-bar-height)",
        background: "var(--color-bg-sidebar)",
        borderLeft: "1px solid var(--color-border-subtle)",
      }}
    >
      <SnowLeopardLoadingLogo label="Loading panel" />
    </aside>
  );
}

function ArtifactSidebarFallback() {
  return (
    <aside className="pane-loading" aria-busy="true">
      <SnowLeopardLoadingLogo label="Loading panel" />
    </aside>
  );
}

const EMPTY_RIGHT_PANEL_INPUT = {
  task: undefined,
  workspace: null,
  events: [],
  sharedTaskEventUi: null,
  sessionToolUsage: null,
  hasActiveChildren: false,
  childTasks: [],
  childEvents: [],
  childUsageByTaskId: {},
  highlightOutputPath: null,
};

function mergeTaskPreservingIdentity(current: Task, updates: Partial<Task>): Task {
  if (isOlderRunSnapshot(current, updates)) return current;
  let changed = false;
  const next = { ...current } as Task;

  for (const key of Object.keys(updates) as Array<keyof Task>) {
    const value = updates[key];
    if (Object.is(current[key], value)) continue;
    changed = true;
    (next as Record<keyof Task, Task[keyof Task]>)[key] = value as Task[keyof Task];
  }

  return changed ? next : current;
}

function upsertTaskPreservingIdentity(
  tasks: Task[],
  incoming: Task,
  options?: { prependIfMissing?: boolean },
): Task[] {
  const prependIfMissing = options?.prependIfMissing ?? false;
  let found = false;
  let changed = false;

  const next = tasks.map((task) => {
    if (task.id !== incoming.id) return task;
    found = true;
    const merged = mergeTaskPreservingIdentity(task, incoming);
    if (merged !== task) changed = true;
    return merged;
  });

  if (found) {
    return changed ? next : tasks;
  }

  return prependIfMissing ? [incoming, ...tasks] : [...tasks, incoming];
}

function updateTaskPreservingIdentity(
  tasks: Task[],
  taskId: string,
  updater: (task: Task) => Task,
): Task[] {
  let changed = false;
  const next = tasks.map((task) => {
    if (task.id !== taskId) return task;
    const updated = updater(task);
    if (updated !== task) changed = true;
    return updated;
  });
  return changed ? next : tasks;
}

/** Merges an extra sidebar page into the list, appending tasks it lacked. */
function appendSidebarTaskPage(tasks: Task[], page: Task[]): Task[] {
  const mergedPage = mergeSidebarTaskSummariesWithExisting(tasks, page);
  const mergedById = new Map(mergedPage.map((task) => [task.id, task]));
  const existingIds = new Set(tasks.map((task) => task.id));
  let changed = false;
  const updated = tasks.map((task) => {
    const merged = mergedById.get(task.id);
    if (!merged) return task;
    const next = mergeTaskPreservingIdentity(task, merged);
    if (next !== task) changed = true;
    return next;
  });
  const fresh = mergedPage.filter((task) => !existingIds.has(task.id));
  return changed || fresh.length > 0 ? [...updated, ...fresh] : tasks;
}

type AppView =
  | "home"
  | "work"
  | "team"
  | "automations"
  | "main"
  | "settings"
  | "browser"
  | "devices"
  | "inboxAgent"
  | "agents"
  | "missionControl"
  | "library"
  | "git"
  | "build"
  | "studio"
  | "project"
  | "personalApps";
/** Views rendered inside the rail and sidebar panel shell. */
const SIDEBAR_SHELL_VIEWS: ReadonlySet<AppView> = new Set<AppView>([
  "main",
  "home",
  "work",
  "team",
  "automations",
  "devices",
  "inboxAgent",
  "agents",
  "missionControl",
  "library",
  "git",
  "build",
  "studio",
  "project",
  "personalApps",
]);
/** Views that show the rail: the shell views, plus Settings without the panel. */
const RAIL_VIEWS: ReadonlySet<AppView> = new Set<AppView>([...SIDEBAR_SHELL_VIEWS, "settings"]);
const isAppView = (view: string): view is AppView =>
  view === "browser" || RAIL_VIEWS.has(view as AppView);
/**
 * A tab's session is gone once it no longer exists or was archived. One of a computer that isn't
 * known counts as gone too. At start none is known yet, so a tab with one isn't restored: it
 * couldn't open before that computer is connected.
 */
const isSessionGone = async (
  taskId: string,
  computers: readonly PairedComputer[],
): Promise<boolean> => {
  if (typeof window.electronAPI?.getTask !== "function") return false;
  const task = (await window.electronAPI.getTask(taskId)) as Task | null;
  return (
    !task ||
    task.sessionArchived === true ||
    (!isLocalTaskNode(task.targetNodeId) && !findPairedComputer(task, computers))
  );
};
type RemoteTaskView = {
  deviceId: string;
  deviceName: string;
  task: Task;
  events: TaskEvent[];
  cursor: TaskTimelinePageCursor | null;
  hasMoreHistory: boolean;
};
type SideChatState = {
  focusRequest?: number;
  parentTaskId: string;
  parentTask: Task | null;
  task: Task | null;
  events: TaskEvent[];
  loading: boolean;
  sending: boolean;
};

type WorkbenchNavigation = { canLeave: () => boolean; panelHasNoRoom: boolean };
type SelectedTaskWorkspaceViewProps = {
  workbenchNavigation: RefObject<WorkbenchNavigation | null>;
  task: Task | undefined;
  homeSessions: HomeSessions;
  selectedTaskId: string | null;
  workspace: Workspace | null;
  replayControls: ReplayControls;
  sharedTaskEventUi: SharedTaskEventUiState | null;
  remoteTaskView: RemoteTaskView | null;
  remoteSession: RemoteSessionView | null;
  remoteApprovalCard: ReactNode;
  botConversations: Task[];
  isLoadingBotConversations: boolean;
  draftValue: string;
  draftRevision: number;
  onDraftValueChange: (value: string) => ComposerDraft | void;
  onDraftAccepted: (
    revision: number,
    submittedDraft?: ComposerDraft | null,
  ) => void | boolean | Promise<void | boolean>;
  draftSnapshot: ComposerDraft | null;
  draftOwner: ComposerDraftKeyInput | undefined;
  onReadDraftForSubmission: () => Promise<ComposerDraft | null>;
  onDraftPatch: (patch: Omit<ComposerDraftPatch, "text">) => ComposerDraft | void;
  onStageDraftAttachment: (attachment: {
    name: string;
    size: number;
    mimeType?: string;
    path?: string;
    dataBase64?: string;
  }) => Promise<DraftAttachmentRef | null>;
  onResolveDraftAttachment: (
    refId: string,
  ) => Promise<{ ref: DraftAttachmentRef; path: string } | null>;
  onReleaseDraftAttachment: (refId: string) => Promise<void>;
  childTasks: Task[];
  childEvents: TaskEvent[];
  /** The shared queue's reason when it lists the selected session as waiting on you. */
  attentionLabel?: string;
  activeInputRequest: InputRequest | null;
  pendingInputRequests: InputRequest[];
  selectedModel: string;
  stepModel?: string;
  selectedProvider: LLMProviderType;
  selectedReasoningEffort?: LLMReasoningEffort;
  availableModels: LLMModelInfo[];
  availableProviders: LLMProviderInfo[];
  uiDensity: UiDensity;
  homeResearchVaultEnabled: boolean;
  homeNextActionsEnabled: boolean;
  todayFeedEnabled: boolean;
  costReceiptEnabled: boolean;
  subAgentStatsEnabled: boolean;
  autoOpenTurnOutput: boolean;
  runningSendMode: RunningSendMode;
  paneNavigation: PaneNavigation;
  windowCaptureRequest: WindowCaptureRequest | null;
  onAttachPicture: (attachment: PendingAttachment) => void;
  onWindowCaptureConsumed: (id: number) => void;
  rendererPerfLoggingEnabled: boolean;
  taskSwitchId: string | null;
  hasMoreTimelineHistory: boolean;
  isLoadingTimelineHistory: boolean;
  timelineHistoryError: string | null;
  onLoadMoreTimelineHistory: (options?: { loadAll?: boolean }) => void | Promise<void>;
  transcriptSearchJump: TranscriptSearchJump | null;
  onReturnToLatestMessages?: () => void;
  transcriptSearchEvents: TaskEvent[] | undefined;
  onTranscriptSearchJumpResult: (requestId: number, found: boolean) => void;
  onLoadTaskEventDetail: (eventId: string, taskId: string) => void | Promise<void>;
  onReleaseTaskEventDetail: (eventId: string, taskId: string) => void;
  effectiveRightCollapsed: boolean;
  onCloseRightPanel: () => void;
  /** Saved task panel mode; a docked panel may still float when a file leaves no room. */
  rightPanelMode: RightPanelMode;
  onRightPanelModeChange: (mode: RightPanelMode) => void;
  /** Collapse the inspector independently of the terminal. */
  onCollapseRightPanel: () => void;
  /** The panel is open wherever the current view shows it. */
  rightPanelOpen: boolean;
  rightPanelRoomRef: RefObject<RightPanelRoom>;
  /** Title-bar button a floating panel opens under. */
  rightPanelAnchorRef: RefObject<HTMLButtonElement | null>;
  terminalTabsOpen: boolean;
  /** Tab the terminal panel should show, set when a code block's output asks for it. */
  terminalFocusRequest: TerminalTabFocusRequest | null;
  browserWorkbenchRequest: BrowserWorkbenchOpenRequest | null;
  consumeBrowserRequest: (id: string) => void;
  sideChat: SideChatState | null;
  sideChatDraftValue: string;
  sideChatDraftRevision: number;
  sideChatDraftSnapshot: ComposerDraft | null;
  onSideChatDraftValueChange: (value: string) => ComposerDraft | void;
  onSideChatDraftAccepted: (
    revision: number,
    submittedDraft?: ComposerDraft | null,
  ) => void | boolean | Promise<void | boolean>;
  /** Everything in flight across sessions, for the right panel. */
  inFlight: InFlightModel;
  rightPanelInput: {
    task: Task | undefined;
    workspace: Workspace | null;
    events: TaskEvent[];
    sharedTaskEventUi: SharedTaskEventUiState | null;
    sessionToolUsage: SessionToolUsage | null;
    hasActiveChildren: boolean;
    childTasks: Task[];
    childEvents: TaskEvent[];
    childUsageByTaskId: TaskUsageTotalsByTaskId;
    highlightOutputPath: string | null;
  };
  onSelectChildTask: (taskId: string) => void;
  onSelectBotConversation: (conversationId: string) => void | Promise<void>;
  onNewBotConversation: (botRoleId: string) => void | Promise<void>;
  onSelectTask: (taskId: string | null) => void;
  onSendMessage: (
    message: string,
    images?: ImageAttachment[],
    quotedAssistantMessage?: QuotedAssistantMessage,
    options?: {
      interactionMode?: import("../shared/interaction-mode").InteractionModeSelection;
      deliveryMode?: "message" | "follow_up";
      waitForTurn?: boolean;
      messageId?: string;
      permissionMode?: PermissionMode;
      shellAccess?: boolean;
      accessProfileId?: AccessProfileId;
      integrationMentions?: IntegrationMentionSelection[];
      returnOnAccepted?: boolean;
      verbatim?: boolean;
      surfaceOrigin?: MessageSurfaceOrigin;
    },
  ) => Promise<void | boolean>;
  onOpenSideChat?: (request: {
    taskId: string;
    fromEventId?: string;
    initialMessage?: string;
    draftQuote?: string;
  }) => Promise<void>;
  onSendInBackground?: (request: { taskId: string; message: string }) => Promise<boolean>;
  onSendSideChatMessage: (message: string) => Promise<void>;
  onCloseSideChat: () => void;
  onOpenSideChatFullThread: (taskId: string) => void | Promise<void>;
  onStartOnboarding: () => void;
  onStartFreshSession?: () => void;
  onOpenPersonalAppBuilder?: (prompt: string) => void;
  onCreateTask: (
    title: string,
    prompt: string,
    options?: Any,
    images?: ImageAttachment[],
    workspace?: Workspace,
  ) => Promise<void | boolean>;
  onAskInbox: (query: string) => void;
  onChangeWorkspace: () => void;
  onSelectWorkspace: (workspace: Workspace) => void;
  onOpenSettings: (tab?: string) => void;
  /** The task's pending browser approval; shown over the browser tab while it is open. */
  browserApproval: ApprovalRequest | null;
  onBrowserApprovalRespond: (approval: ApprovalRequest, action: ApprovalResponseAction) => void;
  /** Reports which approval the open browser shows, so the dialog is not shown twice. */
  onBrowserApprovalDockedChange: (approvalId: string | null) => void;
  onViewRoutine: (routineId: string) => void;
  /** Shows an approval's review dialog over the current view; false when it isn't held. */
  onReviewApproval: (approvalId: string) => boolean;
  onStopTask: () => Promise<void>;
  onContinueWithoutCommandsForPausedTask: () => Promise<void>;
  onWrapUpTask: () => Promise<void>;
  onSubmitInputRequest: (
    requestId: string,
    answers: Record<string, { optionLabel?: string; otherText?: string }>,
  ) => void;
  onDismissInputRequest: (requestId: string) => void;
  onOpenBrowserView?: (url?: string) => void;
  onRevealRightSidebar?: () => void;
  onViewTaskOutputs: (taskId: string, primaryOutputPath?: string) => void;
  onViewSubAgents: () => void;
  subAgentsFocusRequest: number;
  filesFocusRequest: number;
  onFilesFocusConsumed: () => void;
  onSubAgentsFocusConsumed: () => void;
  onTasksChanged: () => void | Promise<void>;
  onTaskUpdated: (task: Task) => void;
  onCancelTaskById: (taskId: string) => Promise<void>;
  onHighlightConsumed: () => void;
  onCloseTerminalTabs: () => void;
  onModelChange: (selection: {
    providerType?: LLMProviderType;
    modelKey: string;
    reasoningEffort?: LLMReasoningEffort;
  }) => void;
};

function getAppTaskSignature(task: Task | undefined): string {
  if (!task) return "none";
  return [
    task.id,
    task.title,
    task.status,
    task.terminalStatus ?? "",
    task.runId ?? "",
    task.runRevision ?? "",
    task.outcomeReason ?? "",
    task.failureClass ?? "",
    task.verificationVerdict ?? "",
    task.workspaceId,
    task.updatedAt,
    task.completedAt ?? "",
    task.lastRunDurationMs ?? "",
    task.pinned ? "pinned" : "unpinned",
    task.sessionId ?? "",
    task.worktreePath ?? "",
    task.worktreeStatus ?? "",
    task.worktreeBranch ?? "",
  ].join(":");
}

function getInputRequestSignature(inputRequest: InputRequest | null): string {
  if (!inputRequest) return "none";
  return [inputRequest.id, inputRequest.taskId, inputRequest.status, inputRequest.requestedAt].join(
    ":",
  );
}

function getInputRequestsSignature(inputRequests: InputRequest[]): string {
  if (inputRequests.length === 0) return "none";
  return inputRequests
    .map((request) =>
      [
        request.id,
        request.taskId,
        request.status,
        request.requestedAt,
        request.questions.length,
      ].join(":"),
    )
    .join("|");
}

const SelectedTaskWorkspaceView = memo(
  function SelectedTaskWorkspaceView({
    workbenchNavigation,
    task,
    homeSessions,
    selectedTaskId,
    workspace,
    replayControls,
    sharedTaskEventUi,
    remoteTaskView,
    remoteSession,
    remoteApprovalCard,
    botConversations,
    isLoadingBotConversations,
    draftValue,
    draftRevision,
    onDraftValueChange,
    onDraftAccepted,
    draftSnapshot,
    draftOwner,
    onReadDraftForSubmission,
    onDraftPatch,
    onStageDraftAttachment,
    onResolveDraftAttachment,
    onReleaseDraftAttachment,
    childTasks,
    childEvents,
    attentionLabel,
    activeInputRequest,
    pendingInputRequests,
    selectedModel,
    stepModel,
    selectedProvider,
    selectedReasoningEffort,
    availableModels,
    availableProviders,
    uiDensity,
    homeResearchVaultEnabled,
    homeNextActionsEnabled,
    todayFeedEnabled,
    costReceiptEnabled,
    subAgentStatsEnabled,
    autoOpenTurnOutput,
    runningSendMode,
    paneNavigation,
    windowCaptureRequest,
    onAttachPicture,
    onWindowCaptureConsumed,
    rendererPerfLoggingEnabled,
    taskSwitchId,
    hasMoreTimelineHistory,
    isLoadingTimelineHistory,
    timelineHistoryError,
    onLoadMoreTimelineHistory,
    transcriptSearchJump,
    onReturnToLatestMessages,
    transcriptSearchEvents,
    onTranscriptSearchJumpResult,
    onLoadTaskEventDetail,
    onReleaseTaskEventDetail,
    effectiveRightCollapsed,
    onCloseRightPanel,
    rightPanelMode,
    onRightPanelModeChange,
    onCollapseRightPanel,
    rightPanelOpen,
    rightPanelRoomRef,
    rightPanelAnchorRef,
    terminalTabsOpen,
    terminalFocusRequest,
    browserWorkbenchRequest,
    consumeBrowserRequest,
    sideChat,
    sideChatDraftValue,
    sideChatDraftRevision,
    sideChatDraftSnapshot,
    onSideChatDraftValueChange,
    onSideChatDraftAccepted,
    rightPanelInput,
    inFlight,
    onSelectChildTask,
    onSelectBotConversation,
    onNewBotConversation,
    onSelectTask,
    onSendMessage,
    onOpenSideChat,
    onSendInBackground,
    onSendSideChatMessage,
    onCloseSideChat,
    onOpenSideChatFullThread,
    onStartOnboarding,
    onStartFreshSession,
    onOpenPersonalAppBuilder,
    onCreateTask,
    onAskInbox,
    onChangeWorkspace,
    onSelectWorkspace,
    onOpenSettings,
    browserApproval,
    onBrowserApprovalRespond,
    onBrowserApprovalDockedChange,
    onViewRoutine,
    onReviewApproval,
    onStopTask,
    onContinueWithoutCommandsForPausedTask,
    onWrapUpTask,
    onSubmitInputRequest,
    onDismissInputRequest,
    onOpenBrowserView,
    onRevealRightSidebar,
    onViewTaskOutputs,
    onViewSubAgents,
    subAgentsFocusRequest,
    filesFocusRequest,
    onFilesFocusConsumed,
    onSubAgentsFocusConsumed,
    onTasksChanged,
    onTaskUpdated,
    onCancelTaskById,
    onHighlightConsumed,
    onCloseTerminalTabs,
    onModelChange,
  }: SelectedTaskWorkspaceViewProps) {
    const canUseInteractiveBrowser = hasHostCapability("browser.interactive");
    const [spreadsheetArtifact, setSpreadsheetArtifact] = useState<{
      kind: ActiveArtifactKind;
      path: string;
      mode: "sidebar" | "fullscreen";
    } | null>(null);
    // The file showing now, for openers that file chips may hold from an earlier render.
    const spreadsheetArtifactRef = useRef(spreadsheetArtifact);
    spreadsheetArtifactRef.current = spreadsheetArtifact;
    const [browserWorkbench, setBrowserWorkbench] = useState<{
      sessionId: string;
      /** URL of the latest open request; the workbench opens it once per requestId. */
      url?: string;
      /** URL of the tab the user is looking at, reported by the workbench. */
      currentUrl?: string;
      mode: "sidebar" | "fullscreen";
      requestId?: string;
      visualCheck?: VisualCheckRequest;
    } | null>(null);
    // The sidebar element the docked browser workbench is positioned over.
    const [browserWorkbenchSlot, setBrowserWorkbenchSlot] = useState<HTMLDivElement | null>(null);
    const [artifactWorkbenchSlot, setArtifactWorkbenchSlot] = useState<HTMLDivElement | null>(null);
    const visibleBrowserWorkbench = canUseInteractiveBrowser ? browserWorkbench : null;
    useEffect(() => {
      if (!transcriptSearchJump) return;
      setSpreadsheetArtifact((view) =>
        view?.mode === "fullscreen" ? { ...view, mode: "sidebar" } : view,
      );
      setBrowserWorkbench((view) =>
        view?.mode === "fullscreen" ? { ...view, mode: "sidebar" } : view,
      );
    }, [transcriptSearchJump]);
    const [spawnedAgentSidebar, setSpawnedAgentSidebar] = useState<{
      taskId: string;
    } | null>(null);
    const [lastSettledArtifactRefreshKey, setLastSettledArtifactRefreshKey] = useState<{
      path: string;
      key: string | null;
    } | null>(null);
    const [spreadsheetOptimisticWorkingStartedAt, setSpreadsheetOptimisticWorkingStartedAt] =
      useState<number | null>(null);
    const splitLayoutRef = useRef<HTMLDivElement | null>(null);
    const [rightPanelDockPreview, setRightPanelDockPreview] = useState(false);
    // Width a docked task panel takes beside the workbench sidebar (0 when it isn't there).
    const reservedRightWidthRef = useRef(0);
    const calmLayout = useIsCalmTheme();
    const [preferredSidebarWidth, setPreferredSidebarWidth] = useState(
      readPersistedSpreadsheetSidebarWidth,
    );
    const [isSpreadsheetResizing, setIsSpreadsheetResizing] = useState(false);
    const closeSecondOpinionRef = useRef<(() => void) | null>(null);
    const phone = usePhoneDock(
      workspace?.path && !remoteTaskView && !replayControls.isReplayMode ? task?.id : undefined,
      () => {
        closeSidePanels();
        setBrowserWorkbench(null);
        setSpawnedAgentSidebar(null);
      },
    );
    const closePhone = phone.close;
    const showDiff = useCallback(() => {
      closePhone();
      if (sideChat) onCloseSideChat();
      closeSecondOpinionRef.current?.();
      setBrowserWorkbench(null);
      setSpawnedAgentSidebar(null);
    }, [sideChat, onCloseSideChat, closePhone]);
    const sharedRepository = useSharedCheckout(
      !remoteTaskView ? sharedCheckoutId(task, workspace) : undefined,
    );
    const { dock: diffDock, close: closeDiff } = useDiffDock(
      task &&
        ((task.worktreeBranch && ["active", "conflict"].includes(task.worktreeStatus || "")) ||
          sharedRepository) &&
        workspace?.path &&
        !remoteTaskView &&
        !task.agentConfig?.botConversation &&
        !replayControls.isReplayMode &&
        spreadsheetArtifact?.mode !== "fullscreen" &&
        visibleBrowserWorkbench?.mode !== "fullscreen"
        ? task.id
        : undefined,
      showDiff,
    );
    useEffect(() => {
      if (!sideChat?.task?.id) return;
      closeDiff();
      closePhone();
      // The side chat takes the slot temporarily. The hidden file dock stays mounted
      // so closing the chat returns to the same tabs and unsaved edits.
      setBrowserWorkbench(null);
      setSpawnedAgentSidebar(null);
      closeSecondOpinionRef.current?.();
    }, [sideChat?.task?.id]);
    useEffect(() => {
      if (!canUseInteractiveBrowser && browserWorkbench) setBrowserWorkbench(null);
    }, [browserWorkbench, canUseInteractiveBrowser]);
    // Files open in the side panel, as tabs; `spreadsheetArtifact` is the one showing.
    const [artifactTabs, setArtifactTabs] = useState<ArtifactTab[]>([]);
    // Whether the file showing has unsaved changes (reported by its viewer).
    const artifactUnsavedRef = useRef(false);
    const artifactSavingRef = useRef(false);
    const handleArtifactUnsavedChange = useCallback((unsaved: boolean, saving = false) => {
      artifactSavingRef.current = saving;
      artifactUnsavedRef.current = unsaved;
    }, []);
    const showArtifact = useCallback(
      (tab: ArtifactTab | null, mode: "sidebar" | "fullscreen" = "sidebar") => {
        artifactUnsavedRef.current = false;
        artifactSavingRef.current = false;
        setSpreadsheetArtifact(tab ? { kind: tab.kind, path: tab.path, mode } : null);
      },
      [],
    );
    // File chips are cached by turn, so use the latest side-chat state when activated.
    const sideChatOpenRef = useRef(false);
    sideChatOpenRef.current = Boolean(sideChat);
    /** The side chat and the second opinion cover the side panel's files, browser and helpers. */
    const closeSidePanels = useCallback(() => {
      closeDiff();
      closePhone();
      if (sideChatOpenRef.current) onCloseSideChat();
      closeSecondOpinionRef.current?.();
    }, [onCloseSideChat, closeDiff, closePhone]);
    const secondOpinions = useSecondOpinions(
      task,
      isClaudeCodeRuntime(task?.agentConfig)
        ? { provider: "anthropic", model: "" }
        : { provider: selectedProvider, model: selectedModel },
      {
        enabled: !remoteTaskView,
        onOpen: () => {
          closeDiff();
          closePhone();
          if (sideChatOpenRef.current) onCloseSideChat();
          setBrowserWorkbench(null);
          setSpawnedAgentSidebar(null);
        },
      },
    );
    closeSecondOpinionRef.current = secondOpinions.close;
    const secondOpinionPanel = secondOpinions.panel;
    const filePrefix = taskFilePrefix(workspace?.path, task);
    const resolveTaskFile = useTaskFilePath(filePrefix, workspace?.path);
    const openArtifact = useCallback(
      (kind: ArtifactTab["kind"], requestedPath: string) => {
        const scoped = resolveTaskFile(requestedPath);
        if (!scoped) {
          window.alert(UNAVAILABLE_TASK_FILE);
          return;
        }
        const path = normalizeWorkspacePathKey(workspace?.path, scoped);
        const current = spreadsheetArtifactRef.current;
        if (current?.path === path && current.kind === kind) {
          closeSidePanels();
          return;
        }
        // Opening another file replaces the one showing: ask first when it has unsaved edits.
        if (artifactSavingRef.current) return;
        if (current && !confirmLeaveArtifact(current.path, artifactUnsavedRef.current)) return;
        setBrowserWorkbench(null);
        setSpawnedAgentSidebar(null);
        closeSidePanels();
        setArtifactTabs((tabs) =>
          addArtifactTab(
            current && !tabs.some((tab) => tab.path === current.path)
              ? [...tabs, { kind: current.kind, path: current.path }]
              : tabs,
            { kind, path },
            path,
          ),
        );
        showArtifact({ kind, path }, current?.mode ?? "sidebar");
      },
      [closeSidePanels, resolveTaskFile, showArtifact, workspace?.path],
    );
    const openSpreadsheetArtifact = useCallback(
      (path: string) => openArtifact("spreadsheet", path),
      [openArtifact],
    );
    const openDocumentArtifact = useCallback(
      (path: string) => openArtifact("document", path),
      [openArtifact],
    );
    const openPresentationArtifact = useCallback(
      (path: string) => openArtifact("presentation", path),
      [openArtifact],
    );
    const openWebArtifact = useCallback(
      (path: string) => openArtifact("webpage", path),
      [openArtifact],
    );
    const openSecurityFindings = useCallback(
      (path: string) => openArtifact("security-findings", path),
      [openArtifact],
    );
    const selectArtifactTab = useCallback(
      (tab: ArtifactTab) => openArtifact(tab.kind, tab.path),
      [openArtifact],
    );
    /** Close one tab; the one beside it shows instead, and closing the last closes the panel. */
    const closeArtifactTab = useCallback(
      (tab: ArtifactTab, alreadyConfirmed = false) => {
        const current = spreadsheetArtifact;
        const isShowing = current?.path === tab.path;
        if (isShowing && artifactSavingRef.current) return;
        if (
          isShowing &&
          !alreadyConfirmed &&
          !confirmLeaveArtifact(tab.path, artifactUnsavedRef.current)
        ) {
          return;
        }
        const { tabs, neighbor } = removeArtifactTab(artifactTabs, tab.path);
        setArtifactTabs(tabs);
        if (isShowing) showArtifact(neighbor, current?.mode ?? "sidebar");
      },
      [artifactTabs, showArtifact, spreadsheetArtifact],
    );
    // The viewer's own close button: it has already asked about unsaved changes.
    const closeSpreadsheetArtifact = useCallback(() => {
      const current = spreadsheetArtifact;
      if (!current) return;
      closeArtifactTab({ kind: current.kind, path: current.path }, true);
    }, [closeArtifactTab, spreadsheetArtifact]);
    // Anything else that closes the panel (another session, the browser, sub-agents) closes
    // its tabs too.
    useEffect(() => {
      if (!spreadsheetArtifact) {
        setArtifactTabs([]);
        artifactUnsavedRef.current = false;
        artifactSavingRef.current = false;
      }
    }, [spreadsheetArtifact]);
    const closeBrowserWorkbench = useCallback(() => {
      setBrowserWorkbench(null);
    }, []);
    const canReplaceArtifact = useCallback(() => {
      const current = spreadsheetArtifactRef.current;
      if (artifactSavingRef.current) return false;
      return !current || confirmLeaveArtifact(current.path, artifactUnsavedRef.current);
    }, []);
    const openSpawnedAgentSidebar = useCallback(
      (taskId: string) => {
        if (!canReplaceArtifact()) return;
        closeSidePanels();
        setSpreadsheetArtifact(null);
        setBrowserWorkbench(null);
        setSpawnedAgentSidebar({ taskId });
      },
      [canReplaceArtifact, closeSidePanels],
    );
    const closeSpawnedAgentSidebar = useCallback(() => {
      setSpawnedAgentSidebar(null);
    }, []);
    // The Subagents section lives in the right panel, which only mounts when no other side
    // panel is open. Close those so the request lands now, not when they are closed later.
    const viewSubAgents = useCallback(() => {
      if (!canReplaceArtifact()) return;
      setSpreadsheetArtifact(null);
      setBrowserWorkbench(null);
      setSpawnedAgentSidebar(null);
      closeSidePanels();
      onViewSubAgents();
    }, [canReplaceArtifact, closeSidePanels, onViewSubAgents]);
    const selectSpawnedAgentSidebarTask = useCallback((taskId: string) => {
      setSpawnedAgentSidebar({ taskId });
    }, []);
    const showSpreadsheetFullscreen = useCallback(() => {
      setSpreadsheetArtifact((current) => (current ? { ...current, mode: "fullscreen" } : current));
    }, []);
    const showSpreadsheetSidebar = useCallback(() => {
      setSpreadsheetArtifact((current) => (current ? { ...current, mode: "sidebar" } : current));
    }, []);
    const showBrowserFullscreen = useCallback(() => {
      setBrowserWorkbench((current) => (current ? { ...current, mode: "fullscreen" } : current));
    }, []);
    const showBrowserSidebar = useCallback(() => {
      setBrowserWorkbench((current) => (current ? { ...current, mode: "sidebar" } : current));
    }, []);
    const updateBrowserWorkbenchStatus = useCallback((status: { url?: string }) => {
      setBrowserWorkbench((current) =>
        current && status.url !== undefined && status.url !== current.currentUrl
          ? { ...current, currentUrl: status.url }
          : current,
      );
    }, []);
    const openBrowserWorkbenchSidebar = useCallback(
      (request: {
        sessionId?: string;
        url?: string;
        requestId?: string;
        visualCheck?: VisualCheckRequest;
      }) => {
        if (!canUseInteractiveBrowser) return;
        if (!canReplaceArtifact()) return;
        closeSidePanels();
        setSpreadsheetArtifact(null);
        setSpawnedAgentSidebar(null);
        const sessionId = request.sessionId || "default";
        // Reopening the same session keeps its view mode and live tabs.
        setBrowserWorkbench((current) => ({
          sessionId: request.visualCheck ? current?.sessionId || sessionId : sessionId,
          url: request.url,
          currentUrl:
            request.visualCheck || current?.sessionId === sessionId
              ? current?.currentUrl
              : undefined,
          mode:
            (request.visualCheck || current?.sessionId === sessionId) && current
              ? current.mode
              : "sidebar",
          requestId: request.requestId,
          visualCheck: request.visualCheck,
        }));
      },
      [canUseInteractiveBrowser, canReplaceArtifact, closeSidePanels],
    );
    // Cmd/Ctrl+Shift+B anywhere in the task view opens the browser, or switches
    // it between sidebar and full view. Inside the browser its own handler runs.
    const browserWorkbenchOpenRef = useRef(false);
    browserWorkbenchOpenRef.current = Boolean(browserWorkbench);
    useEffect(() => {
      if (!task || !canUseInteractiveBrowser) return;
      const platform = /mac/i.test(navigator.platform) ? "darwin" : "other";
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.defaultPrevented) return;
        const command = matchBrowserShortcut(
          {
            key: event.key,
            code: event.code,
            ctrl: event.ctrlKey,
            meta: event.metaKey,
            shift: event.shiftKey,
            alt: event.altKey,
          },
          platform,
        );
        if (command !== "toggle-full-view") return;
        if ((event.target as HTMLElement | null)?.closest?.(".browser-workbench")) return;
        event.preventDefault();
        if (!browserWorkbenchOpenRef.current) {
          openBrowserWorkbenchSidebar({});
          return;
        }
        setBrowserWorkbench((current) =>
          current
            ? { ...current, mode: current.mode === "fullscreen" ? "sidebar" : "fullscreen" }
            : current,
        );
      };
      window.addEventListener("keydown", onKeyDown);
      return () => window.removeEventListener("keydown", onKeyDown);
    }, [canUseInteractiveBrowser, openBrowserWorkbenchSidebar, task]);
    const { settings: browserSettings } = useBrowserSettings();
    const openWebLinkInBrowserSidebar = useCallback(
      (url: string) => {
        // Settings > Browser can send conversation links to the system browser instead.
        if (!browserSettings.openChatLinksInBrowser && /^https?:\/\//i.test(url)) {
          void window.electronAPI?.openExternal?.(url);
          return;
        }
        openBrowserWorkbenchSidebar({
          sessionId: "link-preview",
          url,
          requestId: `link-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        });
      },
      [browserSettings.openChatLinksInBrowser, openBrowserWorkbenchSidebar],
    );
    const openEmptyBrowserWorkbenchSidebar = useCallback(() => {
      openBrowserWorkbenchSidebar({
        sessionId: "default",
        requestId: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      });
    }, [openBrowserWorkbenchSidebar]);
    const sendBrowserWorkbenchMessage = useCallback(
      async (
        message: string,
        images?: ImageAttachment[],
        options?: { verbatim?: boolean; surfaceOrigin?: MessageSurfaceOrigin },
      ) => {
        return await onSendMessage(message, images, undefined, options);
      },
      [onSendMessage],
    );
    const artifactFollowUpHold = activeInputRequest
      ? "Answer the pending question in the conversation."
      : getFollowUpHold(task);
    const sendArtifactFullscreenMessage = useCallback(
      async (message: string, images?: ImageAttachment[]) => {
        if (artifactFollowUpHold) return false;
        const startedAt = Date.now();
        setSpreadsheetOptimisticWorkingStartedAt(startedAt);
        let accepted = false;
        try {
          const result = await onSendMessage(message, images, undefined, {
            returnOnAccepted: true,
          });
          accepted = result !== false;
          return result;
        } finally {
          if (!accepted) {
            setSpreadsheetOptimisticWorkingStartedAt((current) =>
              current === startedAt ? null : current,
            );
          }
        }
      },
      [onSendMessage, artifactFollowUpHold],
    );
    useEffect(() => {
      setSpreadsheetArtifact(null);
      setBrowserWorkbench(null);
      setSpawnedAgentSidebar(null);
      setLastSettledArtifactRefreshKey(null);
      setSpreadsheetOptimisticWorkingStartedAt(null);
    }, [selectedTaskId, workspace?.path]);
    useEffect(() => {
      if (!browserWorkbenchRequest || browserWorkbenchRequest.taskId !== selectedTaskId) return;
      consumeBrowserRequest(browserWorkbenchRequest.requestId);
      if (!canUseInteractiveBrowser) return;
      openBrowserWorkbenchSidebar({
        sessionId: browserWorkbenchRequest.sessionId || "default",
        url: browserWorkbenchRequest.url,
        requestId: browserWorkbenchRequest.requestId,
        visualCheck: browserWorkbenchRequest.visualCheck,
      });
    }, [
      browserWorkbenchRequest,
      consumeBrowserRequest,
      canUseInteractiveBrowser,
      openBrowserWorkbenchSidebar,
      selectedTaskId,
    ]);
    useEffect(() => {
      if (!spawnedAgentSidebar) return;
      if (childTasks.some((childTask) => childTask.id === spawnedAgentSidebar.taskId)) return;
      setSpawnedAgentSidebar(null);
    }, [childTasks, spawnedAgentSidebar]);
    useEffect(() => {
      if (preferredSidebarWidth === null || isSpreadsheetResizing) return;
      try {
        window.localStorage.setItem(
          SPREADSHEET_SIDEBAR_WIDTH_STORAGE_KEY,
          String(Math.round(preferredSidebarWidth)),
        );
      } catch {
        // Ignore storage failures; resizing should still work for the current session.
      }
    }, [preferredSidebarWidth, isSpreadsheetResizing]);
    const splitLayoutWidth = useElementWidth(
      splitLayoutRef,
      spreadsheetArtifact?.mode !== "fullscreen" && visibleBrowserWorkbench?.mode !== "fullscreen",
    );
    const workbenchOpen = Boolean(
      (spreadsheetArtifact ||
        visibleBrowserWorkbench ||
        spawnedAgentSidebar ||
        sideChat ||
        diffDock?.visible ||
        phone.visible ||
        secondOpinionPanel) &&
      workspace?.path &&
      !remoteTaskView,
    );
    const botRailActive = Boolean(task?.agentConfig?.botConversation) && !remoteTaskView;
    const rightPanelLayoutInput = {
      savedMode: rightPanelMode,
      workbenchOpen,
      containerWidth: splitLayoutWidth || window.innerWidth,
      panelWidth: RIGHT_PANEL_WIDTH,
    };
    const rightPanelPlacement = resolveRightPanelPlacement(rightPanelLayoutInput);
    const dockedPanelCrowdedOut = isDockedPanelCrowdedOut(rightPanelLayoutInput);
    useLayoutEffect(() => {
      workbenchNavigation.current = {
        canLeave: () => {
          if (!canReplaceArtifact()) return false;
          // A confirmed discard belongs to the navigation, including its tab/history
          // update and destination load. Do not prompt again for that same edit.
          if (artifactUnsavedRef.current) showArtifact(null);
          return true;
        },
        panelHasNoRoom: dockedPanelCrowdedOut,
      };
      return () => {
        workbenchNavigation.current = null;
      };
    }, [canReplaceArtifact, dockedPanelCrowdedOut, showArtifact, workbenchNavigation]);
    const showRightPanel = !effectiveRightCollapsed && !remoteTaskView && !botRailActive;
    // Also while a drag holds the dock column open, so the columns do not move again on release.
    const rightPanelBesideWorkbench =
      showRightPanel &&
      workbenchOpen &&
      (rightPanelPlacement === "docked" || rightPanelDockPreview);
    const canDockRightPanel = hasRoomForDockedPanel(rightPanelLayoutInput);
    const reservedRightWidth = rightPanelBesideWorkbench
      ? getDockedRightPanelReservedWidth(RIGHT_PANEL_WIDTH)
      : 0;
    reservedRightWidthRef.current = reservedRightWidth;
    useRightPanelRoom({
      roomRef: rightPanelRoomRef,
      crowdedOut: dockedPanelCrowdedOut,
      open: rightPanelOpen,
      onClose: onCollapseRightPanel,
      onOpen: onRevealRightSidebar,
    });
    const layoutWidth = splitLayoutWidth || window.innerWidth;
    const sidebarWidthConstraints = getResizableSidebarWidthConstraints(
      layoutWidth,
      reservedRightWidth,
    );
    const spreadsheetSidebarWidth = getWorkbenchSidebarWidth(
      layoutWidth,
      reservedRightWidth,
      preferredSidebarWidth,
      sideChat
        ? "side-chat"
        : visibleBrowserWorkbench
          ? "browser"
          : calmLayout && spreadsheetArtifact
            ? "calm"
            : "balanced",
    );
    useEffect(() => {
      if (!isSpreadsheetResizing) return;
      const previousCursor = document.body.style.cursor;
      const previousUserSelect = document.body.style.userSelect;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      return () => {
        document.body.style.cursor = previousCursor;
        document.body.style.userSelect = previousUserSelect;
      };
    }, [isSpreadsheetResizing]);
    const handleSpreadsheetResizePointerDown = useCallback(
      (event: ReactPointerEvent<HTMLDivElement>) => {
        const rect = splitLayoutRef.current?.getBoundingClientRect();
        if (!rect) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        const resizeHandle = event.currentTarget;
        const pointerId = event.pointerId;
        // The sidebar grows leftward from its own right edge, which is the container's edge
        // unless a docked task panel sits to its right.
        const sidebarRight =
          (resizeHandle.nextElementSibling as HTMLElement | null)?.getBoundingClientRect().right ??
          rect.right;
        const reserved = reservedRightWidthRef.current;
        // Without room to move, a press would only replace the width chosen for wider windows.
        if (!canResizeSidebar(rect.width, reserved)) return;
        const clampWidth = (width: number) =>
          toPreferredSidebarWidth(
            clampResizableSidebarWidth(width, rect.width, reserved),
            rect.width,
            reserved,
          );
        setIsSpreadsheetResizing(true);
        setPreferredSidebarWidth(clampWidth(sidebarRight - event.clientX));

        const handlePointerMove = (moveEvent: PointerEvent) => {
          setPreferredSidebarWidth(clampWidth(sidebarRight - moveEvent.clientX));
        };
        let finished = false;
        const handlePointerUp = () => {
          if (finished) return;
          finished = true;
          setIsSpreadsheetResizing(false);
          resizeHandle.removeEventListener("lostpointercapture", handlePointerUp);
          if (resizeHandle.hasPointerCapture?.(pointerId)) {
            resizeHandle.releasePointerCapture?.(pointerId);
          }
          window.removeEventListener("pointermove", handlePointerMove);
          window.removeEventListener("pointerup", handlePointerUp);
          window.removeEventListener("pointercancel", handlePointerUp);
        };

        window.addEventListener("pointermove", handlePointerMove);
        window.addEventListener("pointerup", handlePointerUp);
        window.addEventListener("pointercancel", handlePointerUp);
        resizeHandle.addEventListener("lostpointercapture", handlePointerUp);
      },
      [],
    );
    const handleSpreadsheetResizeKeyDown = useCallback(
      (event: ReactKeyboardEvent<HTMLDivElement>) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        if (!canResizeSidebar(layoutWidth, reservedRightWidth)) return;
        setPreferredSidebarWidth(
          toPreferredSidebarWidth(
            clampResizableSidebarWidth(
              spreadsheetSidebarWidth + (event.key === "ArrowLeft" ? 32 : -32),
              layoutWidth,
              reservedRightWidth,
            ),
            layoutWidth,
            reservedRightWidth,
          ),
        );
      },
      [spreadsheetSidebarWidth, layoutWidth, reservedRightWidth],
    );
    const spreadsheetEvents = replayControls.replayEvents;
    const spreadsheetHasActiveChildren = useMemo(
      () =>
        childTasks.some(
          (childTask) => childTask.status === "executing" || childTask.status === "planning",
        ),
      [childTasks],
    );
    const isSpreadsheetTaskWorking = useMemo(
      () => isTaskActivelyWorking(task, spreadsheetEvents, spreadsheetHasActiveChildren),
      [task, spreadsheetEvents, spreadsheetHasActiveChildren],
    );
    useEffect(() => {
      if (!spreadsheetOptimisticWorkingStartedAt) return;
      if (
        artifactFollowUpHold ||
        isSpreadsheetTaskWorking ||
        hasArtifactFollowUpSettled(
          spreadsheetEvents,
          task?.id,
          spreadsheetOptimisticWorkingStartedAt,
        )
      ) {
        setSpreadsheetOptimisticWorkingStartedAt(null);
      }
    }, [
      artifactFollowUpHold,
      isSpreadsheetTaskWorking,
      spreadsheetEvents,
      spreadsheetOptimisticWorkingStartedAt,
      task?.id,
    ]);
    const effectiveSpreadsheetTaskWorking =
      !artifactFollowUpHold &&
      (isSpreadsheetTaskWorking || spreadsheetOptimisticWorkingStartedAt !== null);
    const latestSpreadsheetUserMessageTimestamp = useMemo(
      () => findLatestUserMessageTimestamp(spreadsheetEvents, task?.id),
      [spreadsheetEvents, task?.id],
    );
    const activeSpreadsheetTurnStartedAt =
      spreadsheetOptimisticWorkingStartedAt ?? latestSpreadsheetUserMessageTimestamp;
    const spreadsheetWorkStartedAt = task
      ? (activeSpreadsheetTurnStartedAt ?? task.createdAt)
      : Date.now();
    const spreadsheetWorkCompletedAt = spreadsheetOptimisticWorkingStartedAt
      ? undefined
      : isTerminalTaskStatus(task?.status)
        ? (task?.completedAt ?? task?.updatedAt)
        : task?.completedAt;
    const spreadsheetWorkDuration = useTaskDuration(
      spreadsheetWorkStartedAt,
      spreadsheetWorkCompletedAt,
      Boolean(task && effectiveSpreadsheetTaskWorking),
    );
    const spreadsheetTurnContext = useMemo(
      () =>
        spreadsheetArtifact
          ? buildSpreadsheetTurnContext({
              task,
              events: spreadsheetEvents,
              filePath: spreadsheetArtifact.path.slice(filePrefix?.length ?? 0),
              workspacePath: task?.worktreePath || workspace?.path,
              isWorking: effectiveSpreadsheetTaskWorking,
              durationLabel: spreadsheetWorkDuration,
              turnStartedAt: activeSpreadsheetTurnStartedAt,
            })
          : null,
      [
        activeSpreadsheetTurnStartedAt,
        effectiveSpreadsheetTaskWorking,
        filePrefix,
        spreadsheetArtifact,
        spreadsheetEvents,
        spreadsheetWorkDuration,
        task,
        workspace?.path,
      ],
    );
    const computedArtifactRefreshKey = useMemo(() => {
      if (!spreadsheetArtifact || effectiveSpreadsheetTaskWorking) return null;
      return latestArtifactWrite(
        spreadsheetEvents,
        task?.id,
        spreadsheetArtifact.path.slice(filePrefix?.length ?? 0),
        task?.worktreePath || workspace?.path,
      );
    }, [
      effectiveSpreadsheetTaskWorking,
      filePrefix,
      spreadsheetArtifact?.path,
      spreadsheetEvents,
      task?.id,
      task?.worktreePath,
      workspace?.path,
    ]);
    useEffect(() => {
      if (!spreadsheetArtifact) {
        setLastSettledArtifactRefreshKey(null);
        return;
      }
      if (effectiveSpreadsheetTaskWorking || !computedArtifactRefreshKey) return;
      setLastSettledArtifactRefreshKey((current) => {
        if (
          current?.path === spreadsheetArtifact.path &&
          current.key === computedArtifactRefreshKey
        ) {
          return current;
        }
        return {
          path: spreadsheetArtifact.path,
          key: computedArtifactRefreshKey,
        };
      });
    }, [computedArtifactRefreshKey, effectiveSpreadsheetTaskWorking, spreadsheetArtifact]);
    // A build's page preview follows the build live: it reloads whenever the
    // task writes any file, since the preview inlines the page's CSS and JS.
    // Other artifacts stay frozen until the turn settles (below).
    const liveBuildPreviewKey = useMemo(() => {
      if (spreadsheetArtifact?.kind !== "webpage" || !isBuildTask(task)) return null;
      let latest = 0;
      for (const event of spreadsheetEvents) {
        if (task?.id && event.taskId !== task.id) continue;
        const type = getEffectiveTaskEventType(event);
        if (type === "file_created" || type === "file_modified" || type === "file_deleted") {
          latest = Math.max(latest, event.timestamp);
        }
      }
      return latest > 0 ? `${spreadsheetArtifact.path}:live:${latest}` : null;
    }, [spreadsheetArtifact, spreadsheetEvents, task]);
    const artifactRefreshKey =
      liveBuildPreviewKey ??
      computedArtifactRefreshKey ??
      (lastSettledArtifactRefreshKey?.path === spreadsheetArtifact?.path
        ? lastSettledArtifactRefreshKey?.key
        : null);

    // Above the full-screen returns: hooks must run on every render, including when
    // a full-screen artifact or browser closes back to the session.
    const botConversationProjection = useMemo(
      () =>
        task?.agentConfig?.botConversation
          ? deriveBotConversationProjection({
              task,
              events: replayControls.replayEvents,
              childEvents,
              childTasks,
            })
          : null,
      [childEvents, childTasks, replayControls.replayEvents, task],
    );

    const dockedBrowserApproval =
      visibleBrowserWorkbench &&
      task &&
      browserApproval?.taskId === task.id &&
      approvalMatchesBrowserSession(browserApproval, visibleBrowserWorkbench.sessionId)
        ? browserApproval
        : null;
    const dockedBrowserApprovalId = dockedBrowserApproval?.id ?? null;
    useEffect(() => {
      onBrowserApprovalDockedChange(dockedBrowserApprovalId);
    }, [dockedBrowserApprovalId, onBrowserApprovalDockedChange]);
    useEffect(() => () => onBrowserApprovalDockedChange(null), [onBrowserApprovalDockedChange]);
    // One BrowserWorkbenchView instance serves both the sidebar and full view, so
    // switching modes never remounts it (a remounted <webview> reloads its page).
    const browserWorkbenchDock =
      visibleBrowserWorkbench && task ? (
        <BrowserWorkbenchDock
          key={`browser-workbench:${visibleBrowserWorkbench.sessionId}`}
          mode={visibleBrowserWorkbench.mode}
          slot={browserWorkbenchSlot}
        >
          <Suspense fallback={<ArtifactSidebarFallback />}>
            <BrowserWorkbenchView
              taskId={task.id}
              sessionId={visibleBrowserWorkbench.sessionId}
              initialUrl={visibleBrowserWorkbench.url}
              openRequestId={visibleBrowserWorkbench.requestId}
              visualCheck={visibleBrowserWorkbench.visualCheck}
              workspaceId={workspace?.id}
              botId={task.assignedAgentRoleId || undefined}
              workspacePath={workspace?.path}
              mode={visibleBrowserWorkbench.mode}
              onClose={closeBrowserWorkbench}
              onFullscreen={showBrowserFullscreen}
              onExitFullscreen={showBrowserSidebar}
              onStatusChange={updateBrowserWorkbenchStatus}
              onSendMessage={artifactFollowUpHold ? undefined : sendBrowserWorkbenchMessage}
              onOpenSettings={onOpenSettings}
              pendingApproval={dockedBrowserApproval}
              onApprovalRespond={onBrowserApprovalRespond}
            />
          </Suspense>
        </BrowserWorkbenchDock>
      ) : null;

    // Keep the artifact editor in the same React position in both modes. Moving
    // between separate sidebar/fullscreen branches used to discard unsaved edits.
    const artifactViewerProps =
      spreadsheetArtifact && workspace?.path
        ? {
            filePath: spreadsheetArtifact.path,
            workspacePath: workspace.path,
            mode: spreadsheetArtifact.mode,
            onClose: closeSpreadsheetArtifact,
            onUnsavedChange: handleArtifactUnsavedChange,
            onFullscreen: showSpreadsheetFullscreen,
            onExitFullscreen: showSpreadsheetSidebar,
            onSendMessage: artifactFollowUpHold ? undefined : sendArtifactFullscreenMessage,
            selectedModelLabel:
              availableModels.find((model) => model.key === selectedModel)?.displayName ||
              selectedModel,
            selectedModel,
            selectedProvider,
            selectedReasoningEffort,
            availableModels,
            availableProviders,
            workspaceId: workspace.id,
            onModelChange,
            onOpenSettings,
            turnContext: spreadsheetTurnContext,
          }
        : null;
    const artifactWorkbenchDock =
      spreadsheetArtifact &&
      artifactViewerProps &&
      (spreadsheetArtifact.mode === "fullscreen" || !remoteTaskView) ? (
        <BrowserWorkbenchDock
          key={`artifact-workbench:${spreadsheetArtifact.kind}:${workspace?.path}:${spreadsheetArtifact.path}`}
          mode={spreadsheetArtifact.mode}
          slot={artifactWorkbenchSlot}
        >
          <div
            className={
              artifactTabs.length > 1 ? "artifact-tabs-frame" : "artifact-tabs-frame single"
            }
          >
            <ArtifactTabsBar
              tabs={artifactTabs}
              activePath={spreadsheetArtifact.path}
              onSelect={selectArtifactTab}
              onClose={(tab) => closeArtifactTab(tab)}
            />
            <Suspense fallback={<ArtifactSidebarFallback />}>
              {spreadsheetArtifact.kind === "document" ? (
                <DocumentArtifactViewer {...artifactViewerProps} refreshKey={artifactRefreshKey} />
              ) : spreadsheetArtifact.kind === "presentation" ? (
                <PresentationArtifactViewer
                  {...artifactViewerProps}
                  refreshKey={artifactRefreshKey}
                  taskId={task?.id}
                />
              ) : spreadsheetArtifact.kind === "webpage" ? (
                <WebArtifactViewer {...artifactViewerProps} refreshKey={artifactRefreshKey} />
              ) : spreadsheetArtifact.kind === "security-findings" ? (
                <SecurityFindingsViewer {...artifactViewerProps} refreshKey={artifactRefreshKey} />
              ) : (
                <SpreadsheetArtifactViewer
                  {...artifactViewerProps}
                  taskId={task?.id}
                  refreshKey={artifactRefreshKey}
                />
              )}
            </Suspense>
            {spreadsheetArtifact.mode === "fullscreen" && artifactFollowUpHold && (
              <div className="artifact-follow-up-hold" role="status">
                <span>{artifactFollowUpHold}</span>
                <button type="button" onClick={showSpreadsheetSidebar}>
                  Back to conversation
                </button>
              </div>
            )}
          </div>
        </BrowserWorkbenchDock>
      ) : null;
    const workbenchDocks = (
      <>
        {browserWorkbenchDock}
        {artifactWorkbenchDock}
      </>
    );

    if (
      (visibleBrowserWorkbench?.mode === "fullscreen" && task) ||
      (spreadsheetArtifact?.mode === "fullscreen" && workspace?.path)
    ) {
      return (
        <>
          {workbenchDocks}
          {null}
        </>
      );
    }

    const hasSpreadsheetSidebar = workbenchOpen;
    // The workbench sidebar's CSS min/max widths leave room for a docked panel beside it.
    const workspaceViewStyle = rightPanelBesideWorkbench
      ? ({ "--workbench-reserved-right": `${reservedRightWidth}px` } as React.CSSProperties)
      : undefined;
    const workspaceView = (
      <>
        {workbenchDocks}
        <div
          ref={splitLayoutRef}
          className={`selected-workspace-view ${hasSpreadsheetSidebar ? "has-spreadsheet-sidebar" : ""} ${
            isSpreadsheetResizing ? "is-resizing" : ""
          } ${rightPanelBesideWorkbench ? "has-docked-panel-beside" : ""}`}
          style={workspaceViewStyle}
        >
          <div className="selected-workspace-main-row">
            <Suspense fallback={<TaskViewSkeleton />}>
              <DockContext.Provider value={diffDock}>
                <MainContent
                  key={task?.id || "empty"}
                  autoOpenTurnOutput={autoOpenTurnOutput}
                  runningSendMode={runningSendMode}
                  paneNavigation={paneNavigation}
                  windowCaptureRequest={windowCaptureRequest}
                  onWindowCaptureConsumed={onWindowCaptureConsumed}
                  headerPlacement="title-bar"
                  rightPanelOpen={!effectiveRightCollapsed && !remoteTaskView}
                  task={task}
                  selectedTaskId={selectedTaskId}
                  workspace={workspace}
                  events={transcriptSearchEvents ?? replayControls.replayEvents}
                  sharedTaskEventUi={
                    replayControls.isReplayMode || transcriptSearchEvents ? null : sharedTaskEventUi
                  }
                  replayControls={replayControls}
                  botConversations={botConversations}
                  isLoadingBotConversations={isLoadingBotConversations}
                  conversationProjection={botConversationProjection}
                  draftValue={draftValue}
                  draftRevision={draftRevision}
                  onDraftValueChange={onDraftValueChange}
                  onDraftAccepted={onDraftAccepted}
                  draftSnapshot={draftSnapshot}
                  draftOwner={draftOwner}
                  onReadDraftForSubmission={onReadDraftForSubmission}
                  onDraftPatch={onDraftPatch}
                  onStageDraftAttachment={onStageDraftAttachment}
                  onResolveDraftAttachment={onResolveDraftAttachment}
                  onReleaseDraftAttachment={onReleaseDraftAttachment}
                  childTasks={remoteTaskView ? [] : childTasks}
                  childEvents={remoteTaskView ? [] : childEvents}
                  attentionLabel={remoteTaskView ? undefined : attentionLabel}
                  onSelectChildTask={onSelectChildTask}
                  onSelectBotConversation={onSelectBotConversation}
                  onNewBotConversation={onNewBotConversation}
                  onSelectTask={onSelectTask}
                  homeSessions={homeSessions}
                  onSendMessage={onSendMessage}
                  onStartOnboarding={onStartOnboarding}
                  onStartFreshSession={onStartFreshSession}
                  onOpenPersonalAppBuilder={onOpenPersonalAppBuilder}
                  onCreateTask={onCreateTask}
                  onAskInbox={onAskInbox}
                  onChangeWorkspace={onChangeWorkspace}
                  onSelectWorkspace={onSelectWorkspace}
                  onOpenSettings={onOpenSettings as Any}
                  onViewRoutine={onViewRoutine}
                  onReviewApproval={onReviewApproval}
                  onStopTask={onStopTask}
                  onContinueWithoutCommandsForPausedTask={onContinueWithoutCommandsForPausedTask}
                  onWrapUpTask={onWrapUpTask}
                  inputRequest={activeInputRequest}
                  pendingInputRequests={pendingInputRequests}
                  onSubmitInputRequest={onSubmitInputRequest}
                  onDismissInputRequest={onDismissInputRequest}
                  onOpenBrowserView={canUseInteractiveBrowser ? onOpenBrowserView : undefined}
                  onViewTaskOutputs={
                    remoteTaskView || botRailActive ? undefined : onViewTaskOutputs
                  }
                  onViewSubAgents={viewSubAgents}
                  onTasksChanged={onTasksChanged}
                  onTaskUpdated={onTaskUpdated}
                  selectedModel={selectedModel}
                  stepModel={stepModel}
                  selectedProvider={selectedProvider}
                  selectedReasoningEffort={selectedReasoningEffort}
                  availableModels={availableModels}
                  onModelChange={onModelChange}
                  availableProviders={availableProviders}
                  uiDensity={uiDensity}
                  homeResearchVaultEnabled={homeResearchVaultEnabled}
                  homeNextActionsEnabled={homeNextActionsEnabled}
                  todayFeedEnabled={todayFeedEnabled}
                  rendererPerfLoggingEnabled={rendererPerfLoggingEnabled}
                  taskSwitchId={taskSwitchId}
                  hasMoreTimelineHistory={hasMoreTimelineHistory}
                  isLoadingTimelineHistory={isLoadingTimelineHistory}
                  timelineHistoryError={timelineHistoryError}
                  onLoadMoreTimelineHistory={onLoadMoreTimelineHistory}
                  transcriptSearchJump={transcriptSearchJump}
                  onReturnToLatestMessages={onReturnToLatestMessages}
                  onTranscriptSearchJumpResult={onTranscriptSearchJumpResult}
                  onLoadTaskEventDetail={onLoadTaskEventDetail}
                  onReleaseTaskEventDetail={onReleaseTaskEventDetail}
                  remoteSession={remoteSession}
                  remoteApprovalCard={remoteApprovalCard}
                  onOpenSpreadsheetArtifact={openSpreadsheetArtifact}
                  onOpenDocumentArtifact={openDocumentArtifact}
                  onOpenPresentationArtifact={openPresentationArtifact}
                  onOpenWebArtifact={openWebArtifact}
                  onOpenSecurityFindings={openSecurityFindings}
                  onOpenBrowserWorkbenchSidebar={
                    canUseInteractiveBrowser && task && workspace?.path && !remoteTaskView
                      ? openEmptyBrowserWorkbenchSidebar
                      : undefined
                  }
                  onOpenWebLinkInSidebar={
                    canUseInteractiveBrowser && task && workspace?.path && !remoteTaskView
                      ? openWebLinkInBrowserSidebar
                      : undefined
                  }
                  onOpenSideChat={onOpenSideChat}
                  onSendInBackground={onSendInBackground}
                  onOpenChildAgentSidebar={openSpawnedAgentSidebar}
                />
              </DockContext.Provider>
            </Suspense>
            {(sideChat || secondOpinionPanel || phone.visible || diffDock?.visible) &&
            workspace?.path &&
            !remoteTaskView ? (
              <>
                <ResizableDividerHandle
                  className="spreadsheet-sidebar-resize-handle"
                  role="separator"
                  orientation="vertical"
                  aria-label={
                    sideChat
                      ? "Resize side conversation"
                      : secondOpinionPanel
                        ? "Resize second opinion"
                        : phone.visible
                          ? "Resize phone screen"
                          : "Resize changes pane"
                  }
                  aria-valuemin={sidebarWidthConstraints.minWidth}
                  aria-valuemax={sidebarWidthConstraints.maxWidth}
                  aria-valuenow={Math.round(spreadsheetSidebarWidth)}
                  tabIndex={0}
                  onPointerDown={handleSpreadsheetResizePointerDown}
                  onKeyDown={handleSpreadsheetResizeKeyDown}
                />
                <div
                  className="spreadsheet-resizable-sidebar"
                  style={{ width: `${spreadsheetSidebarWidth}px` }}
                >
                  <Suspense fallback={<ArtifactSidebarFallback />}>
                    {sideChat ? (
                      <SideChatPanel
                        parentTask={sideChat.parentTask}
                        sideTask={sideChat.task}
                        focusRequest={sideChat.focusRequest}
                        events={sideChat.events}
                        loading={sideChat.loading}
                        sending={sideChat.sending}
                        onSendMessage={onSendSideChatMessage}
                        draftValue={sideChatDraftValue}
                        draftRevision={sideChatDraftRevision}
                        draftSnapshot={sideChatDraftSnapshot}
                        onDraftValueChange={onSideChatDraftValueChange}
                        onDraftAccepted={onSideChatDraftAccepted}
                        onClose={onCloseSideChat}
                        onAddToChat={
                          task?.id === sideChat.parentTaskId
                            ? (reply) =>
                                onDraftValueChange(draftValue ? `${draftValue}\n\n${reply}` : reply)
                            : undefined
                        }
                        onOpenSideTask={onOpenSideChatFullThread}
                      />
                    ) : secondOpinionPanel ? (
                      <SecondOpinionPanel
                        panel={secondOpinionPanel}
                        onClose={secondOpinions.close}
                        onOpenThread={(id) => {
                          secondOpinions.close();
                          return onOpenSideChatFullThread(id);
                        }}
                      />
                    ) : phone.visible && task ? (
                      <PhoneScreenPanel
                        key={task.id}
                        workspaceId={task.workspaceId}
                        onClose={phone.dismiss}
                        onPicture={onAttachPicture}
                      />
                    ) : diffDock?.visible && task && (task.worktreeBranch || sharedRepository) ? (
                      <ChangesPane
                        key={task.id}
                        taskId={task.id}
                        workspaceId={task.workspaceId}
                        branch={task.worktreeBranch}
                        onClose={diffDock.toggle}
                        addToDraft={(text) => {
                          if (draftValue.split("\n").includes(text)) return false;
                          onDraftValueChange(draftValue ? draftValue + "\n" + text : text);
                          return true;
                        }}
                      />
                    ) : null}
                  </Suspense>
                </div>
              </>
            ) : (spreadsheetArtifact || visibleBrowserWorkbench || spawnedAgentSidebar) &&
              workspace?.path &&
              !remoteTaskView ? (
              <>
                <ResizableDividerHandle
                  className="spreadsheet-sidebar-resize-handle"
                  role="separator"
                  orientation="vertical"
                  aria-label="Resize workbench sidebar"
                  aria-valuemin={sidebarWidthConstraints.minWidth}
                  aria-valuemax={sidebarWidthConstraints.maxWidth}
                  aria-valuenow={Math.round(spreadsheetSidebarWidth)}
                  tabIndex={0}
                  onPointerDown={handleSpreadsheetResizePointerDown}
                  onKeyDown={handleSpreadsheetResizeKeyDown}
                />
                <div
                  className="spreadsheet-resizable-sidebar"
                  style={{ width: `${spreadsheetSidebarWidth}px` }}
                >
                  <Suspense fallback={<ArtifactSidebarFallback />}>
                    {spawnedAgentSidebar && task ? (
                      <SpawnedAgentSidebar
                        parentTask={task}
                        childTasks={childTasks}
                        childEvents={childEvents}
                        selectedTaskId={spawnedAgentSidebar.taskId}
                        workspace={workspace}
                        selectedModel={selectedModel}
                        selectedProvider={selectedProvider}
                        selectedReasoningEffort={selectedReasoningEffort}
                        availableModels={availableModels}
                        availableProviders={availableProviders}
                        uiDensity={uiDensity}
                        rendererPerfLoggingEnabled={rendererPerfLoggingEnabled}
                        inputRequest={activeInputRequest}
                        onSelectTask={selectSpawnedAgentSidebarTask}
                        onClose={closeSpawnedAgentSidebar}
                        onCancelTask={onCancelTaskById}
                        onTasksChanged={onTasksChanged}
                        onOpenSettings={onOpenSettings}
                        onModelChange={onModelChange}
                        onOpenSpreadsheetArtifact={openSpreadsheetArtifact}
                        onOpenDocumentArtifact={openDocumentArtifact}
                        onOpenPresentationArtifact={openPresentationArtifact}
                        onOpenWebArtifact={openWebArtifact}
                        onOpenSecurityFindings={openSecurityFindings}
                      />
                    ) : visibleBrowserWorkbench && task ? (
                      <div className="browser-workbench-slot" ref={setBrowserWorkbenchSlot} />
                    ) : spreadsheetArtifact ? (
                      <div className="artifact-workbench-slot" ref={setArtifactWorkbenchSlot} />
                    ) : null}
                  </Suspense>
                </div>
              </>
            ) : null}
            {task && botRailActive && !workbenchOpen && !effectiveRightCollapsed ? (
              <Suspense fallback={<RightPanelFallback />}>
                <BotDetailsRail
                  // One rail per bot: switching bots must not show the last bot's settings or
                  // let its late save land on the new one.
                  key={task.assignedAgentRoleId || task.id}
                  task={task}
                  conversationProjection={botConversationProjection}
                  onEdit={() => {
                    // The bot identity header owns the profile dialog; focus it
                    // through the same history action rather than duplicating the
                    // editor here.
                    const profileButton = document.querySelector<HTMLButtonElement>(
                      ".bot-conversation-identity",
                    );
                    profileButton?.click();
                  }}
                  onOpenHistory={() => {
                    window.dispatchEvent(new Event(BOT_CONVERSATION_HISTORY_OPEN_EVENT));
                  }}
                  onClose={onCloseRightPanel}
                  onSelectTask={onSelectTask}
                />
              </Suspense>
            ) : showRightPanel ? (
              <RightPanelFrame
                mode={rightPanelPlacement === "floating" ? "floating" : "docked"}
                canDock={canDockRightPanel}
                anchorRef={rightPanelAnchorRef}
                containerRef={splitLayoutRef}
                browserSlot={visibleBrowserWorkbench ? browserWorkbenchSlot : null}
                onModeChange={onRightPanelModeChange}
                onDockPreviewChange={setRightPanelDockPreview}
                onClose={onCloseRightPanel}
              >
                {(rightPanelHeader) => (
                  <Suspense fallback={<RightPanelFallback />}>
                    <RightPanel
                      paneNavigation={paneNavigation}
                      header={rightPanelHeader}
                      task={rightPanelInput.task}
                      workspace={rightPanelInput.workspace}
                      events={rightPanelInput.events}
                      sharedTaskEventUi={rightPanelInput.sharedTaskEventUi}
                      sessionToolUsage={rightPanelInput.sessionToolUsage}
                      hasActiveChildren={rightPanelInput.hasActiveChildren}
                      childTasks={rightPanelInput.childTasks}
                      childEvents={rightPanelInput.childEvents}
                      childUsageByTaskId={rightPanelInput.childUsageByTaskId}
                      onSelectTask={onSelectTask}
                      onOpenAgent={openSpawnedAgentSidebar}
                      onOpenSpreadsheetArtifact={openSpreadsheetArtifact}
                      onOpenDocumentArtifact={openDocumentArtifact}
                      onOpenPresentationArtifact={openPresentationArtifact}
                      onOpenWebArtifact={openWebArtifact}
                      onOpenSecurityFindings={openSecurityFindings}
                      rendererPerfLoggingEnabled={rendererPerfLoggingEnabled}
                      costReceiptEnabled={costReceiptEnabled}
                      subAgentStatsEnabled={subAgentStatsEnabled}
                      subAgentsFocusRequest={subAgentsFocusRequest}
                      filesFocusRequest={filesFocusRequest}
                      onFilesFocusConsumed={onFilesFocusConsumed}
                      onSubAgentsFocusConsumed={onSubAgentsFocusConsumed}
                      highlightOutputPath={rightPanelInput.highlightOutputPath}
                      onHighlightConsumed={onHighlightConsumed}
                      inFlight={inFlight}
                    />
                  </Suspense>
                )}
              </RightPanelFrame>
            ) : null}
          </div>
          {!remoteTaskView &&
            terminalTabsOpen &&
            workspace &&
            (!selectedTaskId ||
              (task?.id === selectedTaskId && task.workspaceId === workspace.id)) && (
              <Suspense fallback={null}>
                <TerminalTabsDock
                  key={JSON.stringify([
                    workspace.id,
                    task?.id,
                    task?.worktreePath,
                    task?.worktreeStatus,
                    task?.worktreeBranch,
                  ])}
                  workspace={workspace}
                  taskId={selectedTaskId}
                  focusRequest={terminalFocusRequest}
                  onClose={onCloseTerminalTabs}
                />
              </Suspense>
            )}
        </div>
      </>
    );
    return (
      <SecondOpinionActionsContext.Provider value={secondOpinions.actions}>
        <SecondOpinionReviewsContext.Provider value={secondOpinions.reviews}>
          <TaskFilePrefixContext.Provider value={filePrefix}>
            {workspaceView}
          </TaskFilePrefixContext.Provider>
        </SecondOpinionReviewsContext.Provider>
      </SecondOpinionActionsContext.Provider>
    );
  },
  (prev, next) =>
    getAppTaskSignature(prev.task) === getAppTaskSignature(next.task) &&
    prev.selectedTaskId === next.selectedTaskId &&
    prev.transcriptSearchJump === next.transcriptSearchJump &&
    prev.onReturnToLatestMessages === next.onReturnToLatestMessages &&
    prev.transcriptSearchEvents === next.transcriptSearchEvents &&
    prev.workspace?.path === next.workspace?.path &&
    prev.replayControls === next.replayControls &&
    prev.sharedTaskEventUi === next.sharedTaskEventUi &&
    prev.botConversations === next.botConversations &&
    prev.isLoadingBotConversations === next.isLoadingBotConversations &&
    prev.remoteTaskView?.deviceId === next.remoteTaskView?.deviceId &&
    prev.remoteSession === next.remoteSession &&
    prev.remoteApprovalCard === next.remoteApprovalCard &&
    prev.remoteTaskView?.task.id === next.remoteTaskView?.task.id &&
    prev.remoteTaskView?.events === next.remoteTaskView?.events &&
    prev.draftValue === next.draftValue &&
    prev.draftRevision === next.draftRevision &&
    prev.onDraftValueChange === next.onDraftValueChange &&
    prev.onDraftAccepted === next.onDraftAccepted &&
    prev.draftSnapshot === next.draftSnapshot &&
    prev.draftOwner === next.draftOwner &&
    prev.onReadDraftForSubmission === next.onReadDraftForSubmission &&
    prev.onDraftPatch === next.onDraftPatch &&
    prev.onStageDraftAttachment === next.onStageDraftAttachment &&
    prev.onResolveDraftAttachment === next.onResolveDraftAttachment &&
    prev.onReleaseDraftAttachment === next.onReleaseDraftAttachment &&
    prev.childTasks === next.childTasks &&
    prev.childEvents === next.childEvents &&
    prev.attentionLabel === next.attentionLabel &&
    prev.onSelectBotConversation === next.onSelectBotConversation &&
    prev.onNewBotConversation === next.onNewBotConversation &&
    getInputRequestSignature(prev.activeInputRequest) ===
      getInputRequestSignature(next.activeInputRequest) &&
    getInputRequestsSignature(prev.pendingInputRequests) ===
      getInputRequestsSignature(next.pendingInputRequests) &&
    prev.selectedModel === next.selectedModel &&
    prev.stepModel === next.stepModel &&
    prev.selectedProvider === next.selectedProvider &&
    prev.selectedReasoningEffort === next.selectedReasoningEffort &&
    prev.availableModels === next.availableModels &&
    prev.availableProviders === next.availableProviders &&
    prev.uiDensity === next.uiDensity &&
    prev.homeSessions === next.homeSessions &&
    prev.homeResearchVaultEnabled === next.homeResearchVaultEnabled &&
    prev.homeNextActionsEnabled === next.homeNextActionsEnabled &&
    prev.todayFeedEnabled === next.todayFeedEnabled &&
    prev.costReceiptEnabled === next.costReceiptEnabled &&
    prev.subAgentStatsEnabled === next.subAgentStatsEnabled &&
    prev.autoOpenTurnOutput === next.autoOpenTurnOutput &&
    prev.runningSendMode === next.runningSendMode &&
    prev.paneNavigation === next.paneNavigation &&
    prev.windowCaptureRequest === next.windowCaptureRequest &&
    prev.onAttachPicture === next.onAttachPicture &&
    prev.onWindowCaptureConsumed === next.onWindowCaptureConsumed &&
    prev.subAgentsFocusRequest === next.subAgentsFocusRequest &&
    prev.filesFocusRequest === next.filesFocusRequest &&
    prev.rendererPerfLoggingEnabled === next.rendererPerfLoggingEnabled &&
    prev.effectiveRightCollapsed === next.effectiveRightCollapsed &&
    prev.rightPanelMode === next.rightPanelMode &&
    prev.onRightPanelModeChange === next.onRightPanelModeChange &&
    prev.onCollapseRightPanel === next.onCollapseRightPanel &&
    prev.rightPanelOpen === next.rightPanelOpen &&
    prev.rightPanelRoomRef === next.rightPanelRoomRef &&
    prev.rightPanelAnchorRef === next.rightPanelAnchorRef &&
    prev.terminalTabsOpen === next.terminalTabsOpen &&
    prev.terminalFocusRequest === next.terminalFocusRequest &&
    prev.browserWorkbenchRequest?.requestId === next.browserWorkbenchRequest?.requestId &&
    prev.sideChat === next.sideChat &&
    prev.sideChatDraftValue === next.sideChatDraftValue &&
    prev.sideChatDraftRevision === next.sideChatDraftRevision &&
    prev.sideChatDraftSnapshot === next.sideChatDraftSnapshot &&
    prev.onSideChatDraftValueChange === next.onSideChatDraftValueChange &&
    prev.onSideChatDraftAccepted === next.onSideChatDraftAccepted &&
    prev.rightPanelInput === next.rightPanelInput &&
    prev.inFlight === next.inFlight,
);

const MAX_RENDERER_CHILD_EVENTS = 300;
const EMPTY_TASK_USAGE_TOTALS: TaskUsageTotalsByTaskId = {};
const MAX_TIMELINE_HISTORY_EVENTS = 1200;
const MAX_TIMELINE_HISTORY_PAYLOAD_BYTES = 2 * 1024 * 1024;
const MAX_TIMELINE_HISTORY_PAGE_PAYLOAD_BYTES = 512 * 1024;
const BOT_CONVERSATION_PROJECTION_EVENT_TYPES = new Set([
  "agent_message",
  "agent_spawn_requested",
  "agent_spawned",
  "agent_completed",
  "agent_failed",
  "assistant_message",
  "input_request_created",
  "input_request_dismissed",
  "input_request_resolved",
  "task_cancelled",
  "task_completed",
  "task_failed",
  "task_interrupted",
  "task_paused",
  "task_resumed",
  "task_status",
  "user_message",
]);
// Safety stop for a one-click "load all" expansion so a very long task cannot
// issue unbounded history requests.
const TIMELINE_HISTORY_LOAD_ALL_MAX_PAGES = 40;
const MAX_EVENT_DETAIL_NEGATIVE_CACHE_ENTRIES = 120;
const EVENT_DETAIL_NEGATIVE_CACHE_MS = 30 * 1000;
const APPROVAL_TOAST_PREFIX = "approval-request-";
const RENDERER_DROPPED_EVENT_TYPES = new Set(["log", "task_analysis"]);
const RENDERER_THROTTLED_EVENT_TYPES = new Set(["llm_streaming"]);
const RENDERER_NOISE_THROTTLE_MS = 120;
/** Tool-heavy events batched to avoid UI freeze/re-render storms (OpenClaw-style fix) */
const EVENT_TYPES_BATCHABLE = new Set([
  "tool_call",
  "tool_result",
  "progress_update",
  "timeline_step_updated",
  "timeline_step_finished",
  "executing",
  "llm_streaming",
]);
/** Milestone events flush the batch and append immediately */
const EVENT_TYPES_MILESTONE = new Set([
  "assistant_message",
  "user_message",
  "task_completed",
  "task_cancelled",
  "error",
  "timeline_group_finished",
  "approval_requested",
  "input_request_created",
  "plan_created",
  "step_started",
  "step_completed",
  "step_failed",
]);
const EVENT_BATCH_FLUSH_INTERVAL_MS = 100;
const EVENT_BATCH_BURST_WINDOW_MS = 160;
const EVENT_BATCH_MAX_WAIT_MS = 250;
const EVENT_BATCH_MAX_EVENTS = 32;
const STALE_TASK_RECONCILE_INTERVAL_MS = 15_000;
const STALE_TASK_RECONCILE_IDLE_WINDOW_MS = 12_000;

type PendingToolEventEntry = {
  event: TaskEvent;
  queuedAtMs: number;
};

function isTaskPossiblyRunning(status: Task["status"] | undefined): boolean {
  return status === "planning" || status === "executing" || status === "interrupted";
}

function isTerminalTaskStatus(status: Task["status"] | undefined): boolean {
  return status === "completed" || status === "failed" || status === "cancelled";
}

function getLatestEventTimestamp(events: TaskEvent[]): number {
  let latest = 0;
  for (const event of events) {
    if (typeof event.timestamp === "number" && Number.isFinite(event.timestamp)) {
      latest = Math.max(latest, event.timestamp);
    }
  }
  return latest;
}

function isImmediateTaskAttentionEvent(event: TaskEvent): boolean {
  return (
    (event.type === "task_paused" &&
      isNotificationWorthyPauseReason(
        typeof event.payload?.reason === "string" ? event.payload.reason : undefined,
      )) ||
    event.type === "approval_requested" ||
    event.type === "input_request_created"
  );
}

function isShellPermissionPauseReason(reasonCode: string | null | undefined): boolean {
  return (
    reasonCode === "shell_permission_required" || reasonCode === "shell_permission_still_disabled"
  );
}

function isNotificationWorthyPauseReason(reasonCode: string | null | undefined): boolean {
  return (
    reasonCode === "shell_permission_required" ||
    reasonCode === "shell_permission_still_disabled" ||
    reasonCode === "skill_parameters" ||
    reasonCode === "missing_required_workspace_artifact" ||
    reasonCode === "user_action_required_failure" ||
    reasonCode === "user_action_required_tool"
  );
}

function mergeUniqueTaskEvents(existing: TaskEvent[], incoming: TaskEvent[]): TaskEvent[] {
  return mergeTaskEventsByIdentity(existing, incoming);
}

function getApprovalToastId(approvalId: string): string {
  return `${APPROVAL_TOAST_PREFIX}${approvalId}`;
}

function describeApprovalPersistence(
  payload: Any,
  approved: boolean,
): { type: "info" | "warning"; message: string } | null {
  const persistence = payload?.persistence as
    | {
        effect?: "allow" | "deny";
        destination?: "session" | "workspace" | "profile";
        dbPersisted?: boolean;
        manifestPersisted?: boolean;
        manifestError?: string;
      }
    | undefined;
  const action =
    typeof payload?.action === "string" ? (payload.action as ApprovalResponseAction) : "";

  if (!persistence && !action) return null;

  const actionLabel = action ? action.replace(/_/g, " ") : approved ? "allow once" : "deny once";
  if (!persistence?.destination) {
    return {
      type: approved ? "info" : "warning",
      message: `Approval handled with ${actionLabel}.`,
    };
  }

  if (persistence.destination === "workspace") {
    if (persistence.manifestPersisted === false && persistence.manifestError) {
      return {
        type: "warning",
        message: `Workspace rule saved to the local database, but manifest write failed: ${persistence.manifestError}`,
      };
    }
    if (persistence.dbPersisted && persistence.manifestPersisted) {
      return {
        type: "info",
        message: "Workspace rule saved to both the local database and the workspace manifest.",
      };
    }
    if (persistence.dbPersisted) {
      return {
        type: "warning",
        message: "Workspace rule saved to the local database.",
      };
    }
  }

  if (persistence.destination === "profile") {
    return {
      type: "info",
      message: `Profile rule saved for future approvals via ${actionLabel}.`,
    };
  }

  if (persistence.destination === "session") {
    return {
      type: "info",
      message: `Session-only rule saved via ${actionLabel}.`,
    };
  }

  return {
    type: approved ? "info" : "warning",
    message: `Approval handled with ${actionLabel}.`,
  };
}

function pickFirstPendingGenericApproval(
  pending: Map<string, ApprovalRequest>,
): ApprovalRequest | null {
  for (const [, a] of pending) {
    if (!isComputerUseAppGrantApproval(a)) return a;
  }
  return null;
}

function pickFirstPendingComputerUseApproval(
  pending: Map<string, ApprovalRequest>,
): ApprovalRequest | null {
  for (const [, a] of pending) {
    if (isComputerUseAppGrantApproval(a)) return a;
  }
  return null;
}

function extractApprovalId(event: TaskEvent): string | null {
  const direct = event.payload?.approvalId;
  if (typeof direct === "string" && direct.length > 0) return direct;
  const nested = event.payload?.approval?.id;
  if (typeof nested === "string" && nested.length > 0) return nested;
  return null;
}

function extractInputRequestId(event: TaskEvent): string | null {
  const direct = event.payload?.requestId;
  if (typeof direct === "string" && direct.length > 0) return direct;
  const nested = event.payload?.request?.id;
  if (typeof nested === "string" && nested.length > 0) return nested;
  return null;
}

export function App() {
  const [currentWorkspace, setCurrentWorkspace] = useState<Workspace | null>(null);
  // The folder of the open session, when it could not be opened.
  const [missingWorkspaceId, setMissingWorkspaceId] = useState<string | null>(null);
  /** The Studio project whose crew opens next, asked for by the session of one of its agents. */
  const [openStudioCrew, setOpenStudioCrew] = useState<string | null>(null);
  // The folder whose project plan is open when it was picked from the sidebar's folder menu;
  // null shows the current workspace's.
  const [openStudioFolder, setOpenStudioFolder] = useState<Pick<Workspace, "id" | "name"> | null>(
    null,
  );
  const [projectWorkspace, setProjectWorkspace] = useState<Workspace | null>(null);
  const [loadedTasks, setTasks] = useState<Task[]>([]);
  // Bot transcripts use a dedicated feed so the paged Sessions list cannot
  // hide older conversations belonging to a bot.
  const [botConversationTasks, setBotConversationTasks] = useState<Task[]>([]);
  const [botConversationProjections, setBotConversationProjections] = useState<
    Record<string, BotConversationRosterProjection>
  >({});
  const [isLoadingBotConversations, setIsLoadingBotConversations] = useState(false);
  const [hasMoreTasks, setHasMoreTasks] = useState(true);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [remoteTaskView, setRemoteTaskView] = useState<RemoteTaskView | null>(null);
  const remoteSessionsChangedRef = useRef<(change: RemoteSessionsChange) => void>(() => {});
  const pairedComputers = usePairedComputers((change) => remoteSessionsChangedRef.current(change));
  const pairedComputersRef = useRef(pairedComputers);
  pairedComputersRef.current = pairedComputers;
  const tasks = useMemo(
    () => withPairedComputers(loadedTasks, pairedComputers),
    [loadedTasks, pairedComputers],
  );
  // The open session's row in the lists. One of a paired computer can have a row id of its own.
  const openRemoteRow = useMemo(
    () =>
      remoteTaskView
        ? findOpenRemoteRow(tasks, pairedComputers, {
            deviceId: remoteTaskView.deviceId,
            taskId: remoteTaskView.task.id,
          })
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- its events change all the time
    [pairedComputers, remoteTaskView?.deviceId, remoteTaskView?.task.id, tasks],
  );
  const listedTaskId = openRemoteRow?.id ?? selectedTaskId;
  const listedTaskIdRef = useRef(listedTaskId);
  listedTaskIdRef.current = listedTaskId;
  const workbenchNavigation = useRef<WorkbenchNavigation | null>(null);
  const canLeaveWorkbench = useCallback(
    () => workbenchNavigation.current?.canLeave() !== false,
    [],
  );
  const [currentView, setView] = useState<AppView>("main");
  /** A screen this session's own window asked the main one for. */
  const [mainWindowView, setMainWindowView] = useState<{ view: AppView } | null>(null);
  const setCurrentView = useCallback(
    (view: AppView) => {
      if (ownSessionId) {
        if (view !== "main") setMainWindowView({ view });
        return;
      }
      // All non-session views unmount the file editor, including Settings and Library.
      if (view === "main" || canLeaveWorkbench()) setView(view);
    },
    [canLeaveWorkbench],
  );
  const [personalAppNavigation, setPersonalAppNavigation] = useState(0);
  const [personalAppPrompt, setPersonalAppPrompt] = useState<string>();
  const [personalAppSelection, setPersonalAppSelection] = useState<string | null>(null);
  const [personalAppRecord, setPersonalAppRecord] = useState<PersonalAppRecordScope | null>(null);
  const [appListGeneration, setAppListGeneration] = useState(0);
  const [workspaceApps, setWorkspaceApps] = useState<InstalledPersonalApp[]>([]);
  const appWorkspaceId =
    currentWorkspace && !currentWorkspace.isTemp && !isTempWorkspaceId(currentWorkspace.id)
      ? currentWorkspace.id
      : undefined;
  const refreshPersonalApps = useCallback(() => setAppListGeneration((count) => count + 1), []);
  useEffect(() => {
    let active = true;
    const api = window.electronAPI?.personalApps;
    if (appWorkspaceId && api) {
      void api
        .list({ workspaceId: appWorkspaceId })
        .then((apps) => {
          if (active) setWorkspaceApps(apps);
        })
        .catch(() => {
          if (active) setWorkspaceApps([]);
        });
    } else setWorkspaceApps([]);
    return () => {
      active = false;
    };
  }, [appWorkspaceId, appListGeneration]);
  const currentWorkspaceApps = useMemo(
    () => workspaceApps.filter((app) => app.workspaceId === appWorkspaceId),
    [workspaceApps, appWorkspaceId],
  );
  const pinnedPersonalApps = useMemo(
    () =>
      currentWorkspaceApps
        .filter((app) => app.pinned)
        .map((app) => ({ id: app.id, name: app.definition.name })),
    [currentWorkspaceApps],
  );
  const openPersonalAppBuilder = useCallback((prompt: string) => {
    setPersonalAppRecord(null);
    setPersonalAppSelection(null);
    setPersonalAppNavigation((count) => count + 1);
    setPersonalAppPrompt(prompt);
    setCurrentView("personalApps");
  }, []);
  const openPersonalApp = useCallback((appId: string) => {
    setPersonalAppRecord(null);
    setPersonalAppNavigation((count) => count + 1);
    setPersonalAppPrompt(undefined);
    setPersonalAppSelection(appId);
    setCurrentView("personalApps");
  }, []);

  const [inboxAgentAskRequest, setInboxAgentAskRequest] = useState<{
    id: number;
    query: string;
  } | null>(null);
  const [missionControlInitialCompanyId, setMissionControlInitialCompanyId] = useState<
    string | null
  >(null);
  const [missionControlInitialIssueId, setMissionControlInitialIssueId] = useState<string | null>(
    null,
  );
  const [browserUrl, setBrowserUrl] = useState<string>("");
  const [browserWorkbenchRequest, setBrowserWorkbenchRequest] =
    useState<BrowserWorkbenchOpenRequest | null>(null);
  const consumeBrowserRequest = useCallback((id: string) => {
    setBrowserWorkbenchRequest((pending) => (pending?.requestId === id ? null : pending));
  }, []);
  const [sideChat, setSideChat] = useState<SideChatState | null>(null);
  // Bumped to open Settings > Memory > Review (a dream review notification was clicked).
  const [memoryReviewRequest, setMemoryReviewRequest] = useState(0);
  // A connector a sidebar notice asked Settings to open (registry id).
  const [settingsConnector, setSettingsConnector] = useState<string | undefined>(undefined);
  /** The tab Settings opens on, or one place in it picked in the command menu. */
  const [settingsTab, setSettingsTab] = useState<
    SettingsTab | { target: SettingsTarget; anchor?: SettingsAnchor }
  >("general");
  // Bumped to remount Settings on a new tab while it is already open; it reads the tab once.
  const [settingsNavKey, setSettingsNavKey] = useState(0);
  const [commandMenuOpen, setCommandMenuOpen] = useState(false);
  // The scope the menu opens on, and a counter that remounts it on every open.
  const [commandMenuScope, setCommandMenuScope] = useState<CommandMenuScope>("all");
  const [commandMenuOpenCount, setCommandMenuOpenCount] = useState(0);
  // A workspace file opened from the command menu.
  const [commandMenuFile, setCommandMenuFile] = useState<{ path: string; root: string } | null>(
    null,
  );
  // Sessions in the sidebar list, top to bottom, for Ctrl/Alt+1–9 and "next that needs you".
  const sidebarSessionOrderRef = useRef<readonly string[]>([]);
  const handleSidebarSessionOrderChange = useCallback((taskIds: readonly string[]) => {
    sidebarSessionOrderRef.current = taskIds;
  }, []);
  const [homeAutomationFocusTick, setHomeAutomationFocusTick] = useState(0);
  const [focusAutomationRoutine, setFocusAutomationRoutine] = useState<{ id: string } | null>(null);
  const [focusAutomationOwner, setFocusAutomationOwner] = useState<{
    owner: AutomationOwner;
    id: string;
  } | null>(null);
  const [events, setEvents] = useState<TaskEvent[]>([]);
  const [childEvents, setChildEvents] = useState<TaskEvent[]>([]);
  // Cumulative usage per child task, kept apart from childEvents so the timeline cap can
  // evict old llm_usage events without the specialist totals going backwards.
  const [childUsageByTaskId, setChildUsageByTaskId] =
    useState<TaskUsageTotalsByTaskId>(EMPTY_TASK_USAGE_TOTALS);
  const botConversationTasksRef = useRef<Task[]>([]);
  botConversationTasksRef.current = botConversationTasks;

  // Child tasks dispatched from the selected parent task (for sub-agent lifecycle rows and the agent sidebar)
  const childTasks = useMemo(() => {
    if (!selectedTaskId) return [];
    return tasks.filter((t) => t.parentTaskId === selectedTaskId && t.agentType === "sub");
  }, [tasks, selectedTaskId]);
  const selectedTask = useMemo(
    () =>
      remoteTaskView?.task ||
      (selectedTaskId
        ? tasks.find((task) => task.id === selectedTaskId) ||
          botConversationTasks.find((task) => task.id === selectedTaskId)
        : undefined),
    [botConversationTasks, remoteTaskView, tasks, selectedTaskId],
  );
  // The shared needs-you queue (provided once in main.tsx): Today, Work, Team, the bell and
  // the sidebar all read this snapshot, so their counts agree.
  const attentionSnapshot = useAttentionSnapshot(true);
  const workQuestions = useDeferredQuestions(attentionSnapshot.items);
  const workPaneStates = useRef(new Map<string, WorkPaneState>()).current;
  // Sessions the queue says wait on the user. Same reference while unchanged, so the
  // memoized sidebar only re-renders when the waiting set or a reason changes.
  const attentionWaitingRef = useRef<ReadonlyMap<string, string>>(new Map());
  const attentionWaiting = useMemo(() => {
    const next = attentionWaitingByTask(attentionSnapshot.items);
    const previous = attentionWaitingRef.current;
    const same =
      previous.size === next.size &&
      [...next].every(([taskId, label]) => previous.get(taskId) === label);
    if (!same) attentionWaitingRef.current = next;
    return attentionWaitingRef.current;
  }, [attentionSnapshot.items]);
  // Only the home screen lists sessions; keep the reference stable across task updates
  // that don't change what it shows, so the memoized workspace view doesn't re-render.
  const homeSessionsRef = useRef<HomeSessions>(EMPTY_HOME_SESSIONS);
  const homeSessions = useMemo(() => {
    const next = selectedTask
      ? EMPTY_HOME_SESSIONS
      : buildHomeSessions(tasks, Date.now(), attentionWaiting);
    if (!sameHomeSessions(homeSessionsRef.current, next)) homeSessionsRef.current = next;
    return homeSessionsRef.current;
  }, [selectedTask, tasks, attentionWaiting]);
  // Everything running, waiting on the user or blocked, for the right panel's "In flight".
  const inFlight = useInFlight(tasks, attentionSnapshot.items);
  // Browser sessions only: the tab title and favicon show how many sessions wait on you.
  useBrowserTabAttention({
    queueWaiting: attentionWaiting,
    fromQueue: attentionSnapshot.fromQueue,
    tasks,
  });
  const selectedBotConversationProjection = useMemo(
    () =>
      selectedTask?.agentConfig?.botConversation && !remoteTaskView
        ? deriveBotConversationProjection({
            task: selectedTask,
            events,
            childEvents,
            childTasks,
          })
        : null,
    [childEvents, childTasks, events, remoteTaskView, selectedTask],
  );
  const completedTaskIdsSignature = useMemo(
    () =>
      tasks
        .filter((task) => task.status === "completed")
        .map((task) => task.id)
        .join("|"),
    [tasks],
  );

  const childTaskIdsRef = useRef<Set<string>>(new Set());
  // Buffer for child events that arrive before childTaskIdsRef is populated (race condition fix)
  const pendingChildEventsRef = useRef<TaskEvent[]>([]);
  useEffect(() => {
    const newIds = new Set(childTasks.map((t) => t.id));
    childTaskIdsRef.current = newIds;
    // Flush any buffered events that now match known child task IDs
    if (pendingChildEventsRef.current.length > 0 && newIds.size > 0) {
      const matched = pendingChildEventsRef.current.filter((e) => newIds.has(e.taskId));
      pendingChildEventsRef.current = pendingChildEventsRef.current.filter(
        (e) => !newIds.has(e.taskId),
      );
      if (matched.length > 0) {
        setChildEvents((prev) =>
          capTaskEvents(mergeUniqueTaskEvents(prev, matched), MAX_RENDERER_CHILD_EVENTS),
        );
      }
    }
  }, [childTasks]);

  // Model selection state
  const [selectedModel, setSelectedModel] = useState<string>("opus-5-5");
  const [selectedProvider, setSelectedProvider] = useState<LLMProviderType>("anthropic");
  const [selectedReasoningEffort, setSelectedReasoningEffort] = useState<
    LLMReasoningEffort | undefined
  >(undefined);
  const [availableModels, setAvailableModels] = useState<LLMModelInfo[]>([]);
  const [availableProviders, setAvailableProviders] = useState<LLMProviderInfo[]>([]);
  const modelDefaults = {
    globalModel: selectedModel,
    globalProvider: selectedProvider,
    globalModels: availableModels,
    globalReasoningEffort: selectedReasoningEffort,
    globalProviders: availableProviders,
  };
  // Build can cover a selected conversation. Its composer never targets that conversation.
  const buildDraft = useComposerDraft({
    scope: "local",
    workspaceId: currentWorkspace?.id ?? "",
    surface: "build",
    enabled: currentView === "build" && Boolean(currentWorkspace),
  });
  const buildModel = buildDraft.draft?.model;
  const buildPicker = useThreadModelSelection({
    ...modelDefaults,
    task: undefined,
    draft: buildModel,
  });

  // Update notification state
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);

  // Theme state (loaded from main process on mount)
  const [themeMode, setThemeMode] = useState<ThemeMode>("dark");
  const [visualTheme, setVisualTheme] = useState<VisualTheme>("calm");
  const [accentColor, setAccentColor] = useState<AccentColor>("cyan");
  const [transparencyEffectsEnabled, setTransparencyEffectsEnabled] = useState(true);
  const [uiDensity, setUiDensity] = useState<UiDensity>("focused");
  const [typography, setTypography] = useState(DEFAULT_TYPOGRAPHY);
  useLayoutEffect(() => applyTypography(typography), [typography]);
  const [commandOutputStyle, setCommandOutputStyle] =
    useState<CommandOutputStyle>(readCommandOutputStyle);
  const [devRunLoggingEnabled, setDevRunLoggingEnabled] = useState(false);
  const [selectedTaskSwitchId, setSelectedTaskSwitchId] = useState<string | null>(null);
  const [messageSearchLocation, setMessageSearchLocation] = useState<{
    workspaceId: string;
    jump: TranscriptSearchJump;
    events: TaskEvent[];
  } | null>(null);
  const [selectedTaskTimelineHistory, setSelectedTaskTimelineHistory] = useState<{
    cursor: TaskTimelinePageCursor | null;
    hasMoreHistory: boolean;
    isLoadingMore: boolean;
    error: string | null;
  }>({
    cursor: null,
    hasMoreHistory: false,
    isLoadingMore: false,
    error: null,
  });
  const [homeResearchVaultEnabled, setHomeResearchVaultEnabled] = useState(false);
  const [homeNextActionsEnabled, setHomeNextActionsEnabled] = useState(false);
  const [todayFeedEnabled, setTodayFeedEnabled] = useState(false);
  const [costReceiptEnabled, setCostReceiptEnabled] = useState(false);
  const [subAgentStatsEnabled, setSubAgentStatsEnabled] = useState(false);
  const [autoOpenTurnOutput, setAutoOpenTurnOutput] = useState(false);
  const [runningSendMode, setRunningSendMode] =
    useState<RunningSendMode>(DEFAULT_RUNNING_SEND_MODE);
  // A window captured with the global shortcut, waiting for the open composer to take it.
  const [windowCaptureRequest, setWindowCaptureRequest] = useState<WindowCaptureRequest | null>(
    null,
  );
  // A picture from a panel beside the session goes to its message box the same way.
  const handleAttachPicture = useCallback(
    (attachment: PendingAttachment) =>
      setWindowCaptureRequest({ id: Date.now(), attachments: [attachment] }),
    [],
  );
  const handleWindowCaptureConsumed = useCallback((id: number) => {
    setWindowCaptureRequest((current) => (current?.id === id ? null : current));
  }, []);

  // Queue state
  const [queueStatus, setQueueStatus] = useState<QueueStatus | null>(null);
  const [toasts, setToasts] = useState<ToastNotification[]>([]);
  const [sessionAutoApproveAll, setSessionAutoApproveAll] = useState(false);
  const [pendingInputRequests, setPendingInputRequests] = useState<InputRequest[]>([]);
  const [computerUseAppGrantApproval, setComputerUseAppGrantApproval] =
    useState<ApprovalRequest | null>(null);
  const [genericApproval, setGenericApproval] = useState<ApprovalRequest | null>(null);
  const [approveAllSessionWarningOpen, setApproveAllSessionWarningOpen] = useState(false);
  const [unseenOutputTaskIds, setUnseenOutputTaskIds] = useState<string[]>([]);
  const [unseenCompletedTaskIds, setUnseenCompletedTaskIds] = useState<string[]>([]);
  const [isInitialTaskListLoading, setIsInitialTaskListLoading] = useState(true);
  const [isLoadingMoreTasks, setIsLoadingMoreTasks] = useState(false);
  const [rightPanelHighlight, setRightPanelHighlight] = useState<{
    taskId: string;
    path: string;
  } | null>(null);

  useEffect(() => {
    if (currentView !== "missionControl") {
      setMissionControlInitialIssueId(null);
    }
  }, [currentView]);

  // Sidebar collapse state. Collapsing hides the panel; the rail stays and lists the panel's
  // projects and sessions as icons. Kept after a restart.
  const sidebarState = useLeftSidebar(`${currentView}:${selectedTaskId ?? ""}`);
  // A session's own window has no sidebar to show.
  const leftSidebar = ownSessionId
    ? { ...sidebarState, collapsed: true, drawerOpen: false }
    : sidebarState;
  const {
    collapsed: leftSidebarCollapsed,
    closeDrawer: closeSidebarDrawer,
    narrow: isNarrowWindow,
    show: showLeftSidebar,
  } = leftSidebar;
  const [sidebarPanelTab, setSidebarPanelTab] = useState<SidebarPanelTab>("sessions");
  const [rightSidebarCollapsed, setRightSidebarCollapsed] = useState(false);
  const rightPanelRoomRef = useRef(INITIAL_RIGHT_PANEL_ROOM);
  const [rightPanelMode, setRightPanelMode] = useState<RightPanelMode>("docked");
  const rightPanelModeRef = useRef<RightPanelMode>("docked");
  rightPanelModeRef.current = rightPanelMode;
  const rightPanelToggleRef = useRef<HTMLButtonElement | null>(null);
  const [terminalTabsOpen, setTerminalTabsOpen] = useState(false);
  const [terminalFocusRequest, setTerminalFocusRequest] = useState<TerminalTabFocusRequest | null>(
    null,
  );
  const handleCloseTerminalTabs = useCallback(() => {
    setTerminalTabsOpen(false);
  }, []);
  useEffect(() => setTerminalFocusRequest(null), [selectedTaskId]);
  // A session link in a message (an @-mention) opens that session. openTaskById is defined
  // further down, so it is reached through a ref.
  const openTaskByIdRef = useRef<((taskId: string) => Promise<void> | void) | null>(null);
  useEffect(() => {
    const open = (event: Event) => {
      const taskId = (event as CustomEvent<OpenSessionRequest>).detail?.taskId;
      if (typeof taskId === "string" && taskId) void openTaskByIdRef.current?.(taskId);
    };
    window.addEventListener(OPEN_SESSION_EVENT, open);
    return () => window.removeEventListener(OPEN_SESSION_EVENT, open);
  }, []);
  // "Show in terminal" on a code block's output opens the panel on the tab it ran in.
  useEffect(() => {
    const openTab = (event: Event) => {
      const tabId = (event as CustomEvent<OpenTerminalTabRequest>).detail?.tabId;
      if (typeof tabId !== "string" || !tabId) return;
      setTerminalFocusRequest({ tabId, requestId: Date.now() });
      setTerminalTabsOpen(true);
    };
    window.addEventListener(OPEN_TERMINAL_TAB_EVENT, openTab);
    return () => window.removeEventListener(OPEN_TERMINAL_TAB_EVENT, openTab);
  }, []);

  // A temporary session is deleted for good once you leave it (or when it finishes, if it was
  // still working), with the sub-agent tasks it started.
  const removeDeletedTemporarySession = useCallback(
    (taskId: string) => setTasks((prev) => withoutDeletedTemporarySession(prev, taskId)),
    [],
  );
  useTemporarySessionCleanup(selectedTaskId, tasks, removeDeletedTemporarySession);

  // Ref to track current tasks for use in event handlers (avoids stale closure)
  const tasksRef = useRef<Task[]>([]);
  const sessionAutoApproveAllRef = useRef(false);
  /** While true, `handleApprovalResponse` does not advance modal state (bulk auto-approve). */
  const bulkApproveSilentRef = useRef(false);
  const pendingApprovalsRef = useRef<Map<string, ApprovalRequest>>(new Map());
  const pendingInputRequestsRef = useRef<Map<string, InputRequest>>(new Map());
  const eventsRef = useRef<TaskEvent[]>([]);
  const taskEventSchedulerRef = useRef(createTaskEventScheduler());
  const taskEventTargetRef = useRef<TaskEventTarget | null>(null);
  const taskEventGenerationRef = useRef(0);
  /** Set while events are committed that must reach the screen with a new task status. */
  const commitEventsWithStatusRef = useRef(false);
  const sideChatEventTargetRef = useRef<TaskEventTarget | null>(null);
  const sideChatEventGenerationRef = useRef(0);
  const sideChatRef = useRef<SideChatState | null>(null);
  const sideChatRequestSeqRef = useRef(0);
  const selectedTaskIdRef = useRef<string | null>(null);
  const fetchedFullTaskForMentionMetadataRef = useRef<Set<string>>(new Set());
  const currentViewRef = useRef<AppView>("main");
  const rightSidebarCollapsedRef = useRef(false);
  const botConversationPanelMemoryRef = useRef<{
    active: boolean;
    previousCollapsed: boolean | null;
  }>({ active: false, previousCollapsed: null });
  const currentWorkspaceRef = useRef<Workspace | null>(null);
  const noiseEventThrottleRef = useRef<Map<string, number>>(new Map());
  const taskLastEventTimestampRef = useRef<Map<string, number>>(new Map());
  const staleTaskReconcileInFlightRef = useRef(false);
  const pendingToolEventsRef = useRef<PendingToolEventEntry[]>([]);
  const pendingToolEventsFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingToolEventsForceFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastBatchableAppendAtRef = useRef(0);
  const terminalEventRefreshInFlightRef = useRef<Set<string>>(new Set());
  const checkoutReads = useRef(new Map<string, symbol>());
  const latestAttentionEventByTaskIdRef = useRef<Map<string, TaskEvent>>(new Map());
  const taskSwitchStartedAtRef = useRef<Map<string, number>>(new Map());
  const taskSwitchIdByTaskIdRef = useRef<Map<string, string>>(new Map());
  const taskSwitchSequenceRef = useRef(0);
  const selectedTaskRequestSeqRef = useRef(0);
  // The task id most recently asked for (set before the draft flush resolves),
  // so a workspace's selection restore can tell that a session was already
  // chosen there.
  const requestedTaskIdRef = useRef<string | null>(null);
  const taskHeaderMarkedRef = useRef<Set<string>>(new Set());
  const sidebarFirstPaintMarkedRef = useRef(false);
  const taskTimelinePageStateRef = useRef<
    Map<string, { cursor: TaskTimelinePageCursor | null; hasMoreHistory: boolean }>
  >(new Map());
  const taskTimelineCacheRef = useRef(new TaskTimelineCache());
  const eventDetailInFlightRef = useRef<Set<string>>(new Set());
  const eventDetailCacheRef = useRef<Map<string, TaskEvent>>(new Map());
  const eventDetailPreviewRef = useRef<Map<string, TaskEvent>>(new Map());
  const eventDetailMissingUntilRef = useRef<Map<string, number>>(new Map());
  const remoteTaskViewRef = useRef<RemoteTaskView | null>(remoteTaskView);
  const remoteTaskOpenRequestSeqRef = useRef(0);
  remoteTaskViewRef.current = remoteTaskView;

  const composerDraftContext = resolveComposerDraftOwnerContext({
    currentWorkspaceId: currentWorkspace?.id,
    selectedTaskId,
    selectedTask,
    remoteTask: remoteTaskView?.task,
  });
  const composerDraftScope = remoteTaskView ? "remote" : "local";
  const composerDraftWorkspaceId = composerDraftContext.workspaceId || currentWorkspace?.id || "";
  const composerDraftTaskId = composerDraftContext.taskId;
  const composerDraftReady = composerDraftContext.ready && Boolean(composerDraftWorkspaceId);

  const taskSurfaceKey = useMemo<TaskSurfaceKey>(
    () => ({
      scope: composerDraftScope,
      workspaceId: composerDraftContext.workspaceId || currentWorkspace?.id || "unscoped-workspace",
      taskId: composerDraftTaskId || selectedTaskId || "new",
      ...(remoteTaskView?.deviceId ? { deviceId: remoteTaskView.deviceId } : {}),
      surface: "main",
    }),
    [
      composerDraftContext.workspaceId,
      composerDraftScope,
      composerDraftTaskId,
      currentWorkspace?.id,
      remoteTaskView?.deviceId,
      selectedTaskId,
    ],
  );
  const taskTimelineCacheKey = useMemo(
    () => serializeTaskSurfaceKey(taskSurfaceKey),
    [taskSurfaceKey],
  );

  useLayoutEffect(() => {
    const activeKey = taskSurfaceStore.getActiveKey();
    if (
      !activeKey ||
      serializeTaskSurfaceKey(activeKey) !== serializeTaskSurfaceKey(taskSurfaceKey)
    ) {
      taskSurfaceStore.switchTo(taskSurfaceKey);
    }
  }, [taskSurfaceKey]);

  const composerDraft = useComposerDraft({
    scope: composerDraftScope,
    workspaceId: composerDraftWorkspaceId,
    taskId: composerDraftTaskId,
    surface: "main",
    ...(remoteTaskView?.deviceId ? { remoteDeviceId: remoteTaskView.deviceId } : {}),
    enabled: composerDraftReady,
  });
  const threadModel = useThreadModelSelection({
    ...modelDefaults,
    task: remoteTaskView ? undefined : selectedTask,
    draft: !selectedTaskId && !remoteTaskView ? composerDraft.draft?.model : undefined,
  });
  const sideChatTask = sideChat?.task;
  const sideChatWorkspaceId = sideChatTask?.workspaceId?.trim() || "";
  const sideChatDraftReady = Boolean(sideChatWorkspaceId && sideChatTask?.id);
  const sideChatDraft = useComposerDraft({
    scope: "local",
    workspaceId: sideChatWorkspaceId,
    taskId: sideChatTask?.id ?? null,
    surface: "side-chat",
    enabled: sideChatDraftReady,
  });
  const selectTaskAfterDraftFlush = useCallback(
    async (nextTaskId: string | null, valid?: () => boolean): Promise<boolean> => {
      if (ownSessionId && nextTaskId !== ownSessionId) {
        // This window stays on its session. The main process closes it when that ends.
        if (nextTaskId) void sessionWindowsApi()?.showInMain({ taskId: nextTaskId });
        else void sessionWindowsApi()?.showInMain({ view: "main" });
        return false;
      }
      if (nextTaskId && isOpenElsewhere(nextTaskId)) {
        void sessionWindowsApi()?.open(nextTaskId);
        return false;
      }
      if (nextTaskId !== selectedTaskIdRef.current && !canLeaveWorkbench()) {
        return false;
      }
      const requestId = ++selectedTaskRequestSeqRef.current;
      requestedTaskIdRef.current = nextTaskId;
      setMessageSearchLocation(null);
      await composerDraft.flush();
      if (selectedTaskRequestSeqRef.current !== requestId || (valid && !valid())) return false;
      setSelectedTaskId(nextTaskId);
      return true;
    },
    [composerDraft.flush, canLeaveWorkbench],
  );
  useEffect(() => {
    taskSurfaceStore.setDraft(taskSurfaceKey, composerDraft.draft ?? undefined);
  }, [composerDraft.draft, taskSurfaceKey]);
  useEffect(() => {
    taskSurfaceStore.setTask(taskSurfaceKey, selectedTask ?? null);
  }, [selectedTask, taskSurfaceKey]);
  const handleComposerDraftValueChange = useCallback(
    (value: string): ComposerDraft | undefined => {
      if (!composerDraftReady) return undefined;
      return composerDraft.update({ text: value });
    },
    [composerDraft.update, composerDraftReady],
  );
  const handleComposerDraftAccepted = useCallback(
    async (revision: number, submittedDraft?: ComposerDraft | null): Promise<boolean> => {
      if (!composerDraftReady) return false;
      if (submittedDraft) {
        return composerDraft.clearAfterAcceptedDraft(submittedDraft, revision);
      }
      return composerDraft.clearAfterAccepted(revision);
    },
    [composerDraft.clearAfterAccepted, composerDraft.clearAfterAcceptedDraft, composerDraftReady],
  );
  const handleComposerDraftPatch = useCallback(
    (patch: Omit<ComposerDraftPatch, "text">): ComposerDraft | undefined => {
      if (!composerDraftReady) return undefined;
      return composerDraft.update(patch);
    },
    [composerDraft.update, composerDraftReady],
  );
  const handleSideChatDraftValueChange = useCallback(
    (value: string): ComposerDraft | undefined => {
      if (!sideChatDraftReady) return undefined;
      return sideChatDraft.update({ text: value });
    },
    [sideChatDraft.update, sideChatDraftReady],
  );
  const handleSideChatDraftAccepted = useCallback(
    async (revision: number, submittedDraft?: ComposerDraft | null): Promise<boolean> => {
      if (!sideChatDraftReady) return false;
      if (submittedDraft) {
        return sideChatDraft.clearAfterAcceptedDraft(submittedDraft, revision);
      }
      return sideChatDraft.clearAfterAccepted(revision);
    },
    [sideChatDraft.clearAfterAccepted, sideChatDraft.clearAfterAcceptedDraft, sideChatDraftReady],
  );
  const handleStageDraftAttachment = useCallback(
    async (attachment: {
      name: string;
      size: number;
      mimeType?: string;
      path?: string;
      dataBase64?: string;
    }): Promise<DraftAttachmentRef | null> => {
      const put = window.electronAPI.putComposerDraftAttachment;
      if (!put || !composerDraftReady) return null;
      try {
        const draft = composerDraft.draft ?? composerDraft.update({});
        const result = await put({
          draftKey: draft.draftKey,
          scope: composerDraftScope,
          workspaceId: composerDraftWorkspaceId,
          surface: "main",
          taskId: composerDraftTaskId,
          ...(remoteTaskView?.deviceId ? { remoteDeviceId: remoteTaskView.deviceId } : {}),
          name: attachment.name,
          ...(attachment.mimeType ? { mimeType: attachment.mimeType } : {}),
          ...(attachment.path ? { sourcePath: attachment.path } : {}),
          ...(attachment.dataBase64 ? { dataBase64: attachment.dataBase64 } : {}),
        });
        return result && typeof result.refId === "string" ? (result as DraftAttachmentRef) : null;
      } catch (error) {
        console.error("Failed to stage composer draft attachment:", error);
        return null;
      }
    },
    [
      composerDraft.draft?.draftKey,
      composerDraftReady,
      composerDraftScope,
      composerDraftTaskId,
      composerDraftWorkspaceId,
      composerDraft.update,
      remoteTaskView,
    ],
  );
  const handleReleaseDraftAttachment = useCallback(
    async (refId: string) => {
      const release = window.electronAPI.releaseComposerDraftAttachment;
      if (!release || !composerDraftReady) return;
      await release({
        draftKey: composerDraft.draftKey,
        scope: composerDraftScope,
        workspaceId: composerDraftWorkspaceId,
        surface: "main",
        taskId: composerDraftTaskId,
        ...(remoteTaskView?.deviceId ? { remoteDeviceId: remoteTaskView.deviceId } : {}),
        refId,
      }).catch(() => undefined);
    },
    [
      composerDraft.draftKey,
      composerDraftReady,
      composerDraftScope,
      composerDraftTaskId,
      composerDraftWorkspaceId,
      remoteTaskView,
    ],
  );
  const handleResolveDraftAttachment = useCallback(
    async (refId: string): Promise<{ ref: DraftAttachmentRef; path: string } | null> => {
      const resolve = window.electronAPI.resolveComposerDraftAttachment;
      if (!resolve || !composerDraftReady) return null;
      try {
        const result = await resolve({
          draftKey: composerDraft.draftKey,
          scope: composerDraftScope,
          workspaceId: composerDraftWorkspaceId,
          surface: "main",
          taskId: composerDraftTaskId,
          ...(remoteTaskView?.deviceId ? { remoteDeviceId: remoteTaskView.deviceId } : {}),
          refId,
        });
        if (!result || typeof result.path !== "string" || !result.ref?.refId) return null;
        return result as { ref: DraftAttachmentRef; path: string };
      } catch {
        return null;
      }
    },
    [
      composerDraft.draftKey,
      composerDraftReady,
      composerDraftScope,
      composerDraftTaskId,
      composerDraftWorkspaceId,
      remoteTaskView,
    ],
  );
  const taskEventTarget = useMemo<TaskEventTarget>(
    () => ({
      surfaceId: "main",
      taskId: taskSurfaceKey.taskId,
      source: taskSurfaceKey.scope,
      ...(taskSurfaceKey.deviceId ? { deviceId: taskSurfaceKey.deviceId } : {}),
    }),
    [taskSurfaceKey],
  );

  useEffect(() => {
    const scheduler = taskEventSchedulerRef.current;
    const generation = scheduler.switchTarget(taskEventTarget);
    taskEventTargetRef.current = taskEventTarget;
    taskEventGenerationRef.current = generation;
    const targetKey = getTaskEventTargetKey(taskEventTarget);

    const applySchedulerSnapshot = () => {
      if (
        taskEventGenerationRef.current !== generation ||
        !taskEventTargetRef.current ||
        getTaskEventTargetKey(taskEventTargetRef.current) !== targetKey
      ) {
        return;
      }
      const snapshot = scheduler.getSnapshot(taskEventTarget);
      if (snapshot.events.length === 0) return;
      const incomingEvents = snapshot.events;
      const surfaceGeneration = taskSurfaceStore.getSelectionGeneration();
      const activeSurfaceKey = taskSurfaceStore.getActiveKey();
      const isCurrentSurface =
        Boolean(activeSurfaceKey) &&
        serializeTaskSurfaceKey(activeSurfaceKey as TaskSurfaceKey) === taskTimelineCacheKey;
      const surfaceSnapshot = taskSurfaceStore.getSnapshot(taskSurfaceKey);
      taskSurfaceStore.setTimeline(
        taskSurfaceKey,
        {
          events: incomingEvents,
          cursor: surfaceSnapshot?.timeline.cursor ?? null,
          hasMoreHistory: surfaceSnapshot?.timeline.hasMoreHistory ?? false,
        },
        isCurrentSurface ? surfaceGeneration : undefined,
      );
      const cachedTimeline = taskTimelineCacheRef.current.get(taskTimelineCacheKey);
      taskTimelineCacheRef.current.set(taskTimelineCacheKey, {
        taskId: taskEventTarget.taskId,
        events: appendRendererTaskEvents(cachedTimeline?.events ?? [], incomingEvents),
        cursor: cachedTimeline?.cursor ?? null,
        hasMoreHistory: cachedTimeline?.hasMoreHistory ?? false,
      });
      if (!isCurrentSurface) return;
      const applyEvents = () => {
        setEvents((previous) => capTaskEvents(appendRendererTaskEvents(previous, incomingEvents)));
        if (taskEventTarget.source === "remote" && taskEventTarget.deviceId) {
          setRemoteTaskView((previous) =>
            previous &&
            previous.deviceId === taskEventTarget.deviceId &&
            previous.task.id === taskEventTarget.taskId
              ? {
                  ...previous,
                  events: capTaskEvents(appendRendererTaskEvents(previous.events, incomingEvents)),
                }
              : previous,
          );
        }
      };
      // The new status is an urgent update, and a transition would be drawn after it: for a
      // frame the feed would show the new status with the old events, and jump.
      // A paired computer's session keeps its events and status in one state. With one of them in
      // a transition, React repeats the other in every render before it, each time as a new
      // object, and the effects that follow it never settle.
      if (commitEventsWithStatusRef.current || taskEventTarget.source === "remote") applyEvents();
      else startTransition(applyEvents);
    };

    const unsubscribe = scheduler.subscribe(taskEventTarget, applySchedulerSnapshot);
    // A target can already have retained events when it becomes active again.
    // Seed the surface from that snapshot instead of waiting for a new event.
    applySchedulerSnapshot();

    return () => {
      // Keep the listener attached while unsubscribe flushes the final batch;
      // otherwise pending task-A events are committed into a buffer nobody
      // observes during an A -> B switch.
      scheduler.unsubscribe(taskEventTarget);
      unsubscribe();
    };
  }, [taskEventTarget, taskTimelineCacheKey]);

  const sideChatEventTarget = useMemo<TaskEventTarget | null>(() => {
    const taskId = sideChat?.task?.id;
    return taskId ? { surfaceId: "side-chat", taskId, source: "local" } : null;
  }, [sideChat?.task?.id]);

  useEffect(() => {
    const target = sideChatEventTarget;
    const scheduler = taskEventSchedulerRef.current;
    if (!target) {
      sideChatEventTargetRef.current = null;
      return;
    }
    const generation = scheduler.switchTarget(target);
    const targetKey = getTaskEventTargetKey(target);
    sideChatEventTargetRef.current = target;
    sideChatEventGenerationRef.current = generation;
    const applySideChatSnapshot = () => {
      if (
        sideChatEventGenerationRef.current !== generation ||
        !sideChatEventTargetRef.current ||
        getTaskEventTargetKey(sideChatEventTargetRef.current) !== targetKey
      ) {
        return;
      }
      const snapshot = scheduler.getSnapshot(target);
      if (snapshot.events.length === 0) return;
      setSideChat((previous) =>
        previous?.task?.id === target.taskId
          ? {
              ...previous,
              events: capTaskEvents(mergeUniqueTaskEvents(previous.events, snapshot.events)),
              loading: false,
              sending: snapshot.events.some(
                (event) => getEffectiveTaskEventType(event) === "assistant_message",
              )
                ? false
                : previous.sending,
            }
          : previous,
      );
    };
    const unsubscribe = scheduler.subscribe(target, applySideChatSnapshot);
    applySideChatSnapshot();
    // What was written between the panel's first read and this subscription reached nobody.
    void window.electronAPI
      .getTaskEvents(target.taskId)
      .then((stored: TaskEvent[]) => {
        if (sideChatEventGenerationRef.current !== generation || stored.length === 0) return;
        setSideChat((previous) =>
          previous?.task?.id === target.taskId
            ? { ...previous, events: capTaskEvents(mergeUniqueTaskEvents(previous.events, stored)) }
            : previous,
        );
      })
      .catch(() => {});
    return () => {
      scheduler.unsubscribe(target);
      unsubscribe();
      if (
        sideChatEventTargetRef.current &&
        getTaskEventTargetKey(sideChatEventTargetRef.current) === targetKey
      ) {
        sideChatEventTargetRef.current = null;
      }
    };
  }, [sideChatEventTarget]);

  const timelineHistoryLoadInFlightRef = useRef(false);
  const selectedTaskHydrationInFlightRef = useRef(new Map<string, Promise<Task | null>>());
  const selectedTaskHydrationAttemptedRef = useRef<Set<string>>(new Set());
  const restoredSelectionWorkspaceRef = useRef<string | null>(null);
  const selectionRestorationSettledWorkspaceRef = useRef<string | null>(null);
  const botNotificationPoliciesRef = useRef<Map<string, BotNotificationPolicy>>(new Map());

  const updateBotConversationSnapshot = useCallback((taskId: string, updates: Partial<Task>) => {
    setBotConversationTasks((previous) =>
      updateTaskPreservingIdentity(previous, taskId, (task) =>
        mergeTaskPreservingIdentity(task, updates),
      ),
    );
  }, []);

  const botConversationProjectionRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const botConversationProjectionRefreshTaskIdsRef = useRef<Set<string>>(new Set());

  const loadBotConversationRosterProjections = useCallback(async (conversationTasks: Task[]) => {
    const getTaskEvents = window.electronAPI?.getTaskEvents;
    if (!getTaskEvents) return {};

    const roleIds = new Set(
      conversationTasks
        .map((task) => task.assignedAgentRoleId)
        .filter((roleId): roleId is string => Boolean(roleId)),
    );
    const latestTasks = Array.from(roleIds)
      .map((roleId) => {
        const task = selectLatestBotConversation(conversationTasks, roleId);
        return task ? ([roleId, task] as const) : null;
      })
      .filter((entry): entry is readonly [string, Task] => entry !== null);

    const entries = await Promise.all(
      latestTasks.map(async ([roleId, task]) => {
        try {
          const taskEvents = (await getTaskEvents(task.id)) as TaskEvent[];
          const projection = deriveBotConversationProjection({
            task,
            events: taskEvents,
          });
          return [
            roleId,
            {
              state: projection.state,
              activityLabel: projection.activityLabel,
              lastActivityAt: projection.lastActivityAt,
            },
          ] as const;
        } catch (error) {
          console.warn("Failed to load bot roster projection", {
            roleId,
            taskId: task.id,
            error,
          });
          return null;
        }
      }),
    );

    return Object.fromEntries(
      entries.filter(
        (entry): entry is readonly [string, BotConversationRosterProjection] => entry !== null,
      ),
    ) as Record<string, BotConversationRosterProjection>;
  }, []);

  const refreshBotConversationProjection = useCallback(async (taskId: string) => {
    const getTaskEvents = window.electronAPI?.getTaskEvents;
    if (!getTaskEvents) return;
    const currentTasks = botConversationTasksRef.current;
    const task = currentTasks.find((candidate) => candidate.id === taskId);
    const roleId = task?.assignedAgentRoleId;
    if (!task || !roleId) return;

    try {
      const taskEvents = (await getTaskEvents(task.id)) as TaskEvent[];
      const latestTask = selectLatestBotConversation(botConversationTasksRef.current, roleId);
      if (!latestTask || latestTask.id !== task.id) return;
      const projection = deriveBotConversationProjection({
        task: latestTask,
        events: taskEvents,
      });
      setBotConversationProjections((previous) => {
        if (
          previous[roleId]?.state === projection.state &&
          previous[roleId]?.activityLabel === projection.activityLabel &&
          previous[roleId]?.lastActivityAt === projection.lastActivityAt
        ) {
          return previous;
        }
        return {
          ...previous,
          [roleId]: {
            state: projection.state,
            activityLabel: projection.activityLabel,
            lastActivityAt: projection.lastActivityAt,
          },
        };
      });
    } catch (error) {
      console.warn("Failed to refresh bot roster projection", {
        roleId,
        taskId: task.id,
        error,
      });
    }
  }, []);

  const scheduleBotConversationProjectionRefresh = useCallback(
    (taskId: string) => {
      if (!botConversationTasksRef.current.some((task) => task.id === taskId)) return;
      botConversationProjectionRefreshTaskIdsRef.current.add(taskId);
      if (botConversationProjectionRefreshTimerRef.current !== null) return;
      botConversationProjectionRefreshTimerRef.current = setTimeout(() => {
        botConversationProjectionRefreshTimerRef.current = null;
        const taskIds = Array.from(botConversationProjectionRefreshTaskIdsRef.current);
        botConversationProjectionRefreshTaskIdsRef.current.clear();
        void Promise.all(
          taskIds.map((pendingTaskId) => refreshBotConversationProjection(pendingTaskId)),
        );
      }, 250);
    },
    [refreshBotConversationProjection],
  );

  useEffect(() => {
    return () => {
      if (botConversationProjectionRefreshTimerRef.current !== null) {
        clearTimeout(botConversationProjectionRefreshTimerRef.current);
        botConversationProjectionRefreshTimerRef.current = null;
      }
      botConversationProjectionRefreshTaskIdsRef.current.clear();
    };
  }, []);

  const upsertBotConversationSnapshot = useCallback((task: Task) => {
    if (!isBotConversation(task) || task.source === "side_chat") return;
    setBotConversationTasks((previous) =>
      upsertTaskPreservingIdentity(previous, task, { prependIfMissing: true }),
    );
  }, []);

  const getBotNotificationPolicy = useCallback(async (agentRoleId: string) => {
    const id = String(agentRoleId || "").trim();
    if (!id) return { agentRoleId: id, onFinish: true, onInputRequired: true, updatedAt: 0 };
    const cached = botNotificationPoliciesRef.current.get(id);
    if (cached) return cached;
    try {
      const loaded = await window.electronAPI.getBotNotificationPolicy?.(id);
      const policy =
        loaded ||
        ({
          agentRoleId: id,
          onFinish: true,
          onInputRequired: true,
          updatedAt: 0,
        } as BotNotificationPolicy);
      botNotificationPoliciesRef.current.set(id, policy);
      return policy;
    } catch {
      const fallback = { agentRoleId: id, onFinish: true, onInputRequired: true, updatedAt: 0 };
      botNotificationPoliciesRef.current.set(id, fallback);
      return fallback;
    }
  }, []);

  useEffect(() => {
    const updatePolicy = (event: Event) => {
      const policy = (event as CustomEvent<BotNotificationPolicy>).detail;
      if (policy?.agentRoleId) botNotificationPoliciesRef.current.set(policy.agentRoleId, policy);
    };
    window.addEventListener("cowork:bot-notification-policy-updated", updatePolicy);
    return () => window.removeEventListener("cowork:bot-notification-policy-updated", updatePolicy);
  }, []);

  useEffect(() => {
    eventDetailCacheRef.current.clear();
    eventDetailPreviewRef.current.clear();
    eventDetailMissingUntilRef.current.clear();
  }, [selectedTaskId, remoteTaskView?.deviceId]);

  // Purge stale entries from growing Map refs when the task list changes
  useEffect(() => {
    const activeIds = new Set(tasks.map((t) => t.id));
    for (const key of latestAttentionEventByTaskIdRef.current.keys()) {
      if (!activeIds.has(key)) latestAttentionEventByTaskIdRef.current.delete(key);
    }
    for (const key of taskLastEventTimestampRef.current.keys()) {
      if (!activeIds.has(key)) taskLastEventTimestampRef.current.delete(key);
    }
    for (const key of taskSwitchStartedAtRef.current.keys()) {
      if (!activeIds.has(key)) taskSwitchStartedAtRef.current.delete(key);
    }
    for (const key of taskSwitchIdByTaskIdRef.current.keys()) {
      if (!activeIds.has(key)) taskSwitchIdByTaskIdRef.current.delete(key);
    }
    for (const key of taskTimelinePageStateRef.current.keys()) {
      if (!activeIds.has(key)) taskTimelinePageStateRef.current.delete(key);
    }
    for (const id of fetchedFullTaskForMentionMetadataRef.current) {
      if (!activeIds.has(id)) fetchedFullTaskForMentionMetadataRef.current.delete(id);
    }
    pruneTaskHydrationAttemptKeys(selectedTaskHydrationAttemptedRef.current, activeIds);
  }, [tasks]);

  // Disclaimer state (null = loading)
  const [disclaimerAccepted, setDisclaimerAccepted] = useState<boolean | null>(null);
  // Onboarding state (null = loading)
  const [onboardingCompleted, setOnboardingCompleted] = useState<boolean | null>(null);
  const [firstTask] = useState(() => FirstTaskSubmission.forWindow());
  const [firstTaskDraft, setFirstTaskDraft] = useState<FirstTaskDraft | undefined>(
    () => firstTask.draft,
  );
  const [restoringFirstWorkspace, setRestoringFirstWorkspace] = useState(() =>
    Boolean(firstTask.draft?.workspaceId),
  );
  const [pendingFirstTask, setPendingFirstTask] = useState<FirstTaskCommand>();
  const [onboardingReset, setOnboardingReset] = useState(0);
  const contextualConnectorSetup = useContextualConnectorSetup();
  const onboardingGeneration = useRef(0);
  useEffect(
    () => () => {
      onboardingGeneration.current += 1;
      firstTask.detach();
    },
    [firstTask],
  );
  // Timestamp of when onboarding was completed
  const [onboardingCompletedAt, setOnboardingCompletedAt] = useState<string | undefined>(undefined);
  const hasElectronAPI = typeof window !== "undefined" && !!window.electronAPI;
  const isBrowserHost =
    typeof window !== "undefined" &&
    (window as Window & { coworkBrowserHost?: boolean }).coworkBrowserHost === true;
  // Which rail destinations exist depends on the theme (Calm folds Devices into Team).
  const sidebarDestinationContext = useMemo(
    () => ({ isCalm: visualTheme === "calm", isBrowserHost }),
    [visualTheme, isBrowserHost],
  );
  // What Team asked the Devices view to open on: a device, or the pairing step. Read when
  // the view mounts and cleared once the user leaves it, so a later visit starts fresh.
  const [devicesFocus, setDevicesFocus] = useState<{
    deviceId?: string;
    pairing?: boolean;
  } | null>(null);
  useEffect(() => {
    if (currentView !== "devices") setDevicesFocus(null);
  }, [currentView]);
  const [browserProviderReady, setBrowserProviderReady] = useState(
    () => !isBrowserHost || window.coworkBrowserHostInfo?.providerReady === true,
  );
  useEffect(() => {
    if (!isBrowserHost) return;
    setBrowserProviderReady(window.coworkBrowserHostInfo?.providerReady === true);
    const onLLMSettingsChanged = (
      window.electronAPI as typeof window.electronAPI & {
        onLLMSettingsChanged?: (listener: () => void) => (() => void) | void;
      }
    )?.onLLMSettingsChanged;
    const unsubscribe = onLLMSettingsChanged?.(() => {
      setBrowserProviderReady(window.coworkBrowserHostInfo?.providerReady === true);
    });
    return typeof unsubscribe === "function" ? unsubscribe : undefined;
  }, [isBrowserHost]);
  const [devLogCaptureEnabled, setDevLogCaptureEnabled] = useState(false);
  const rendererPerfLoggingEnabled = devRunLoggingEnabled || devLogCaptureEnabled;
  const startupMarksRef = useRef<Set<string>>(new Set());

  recordRendererRender("App", `view:${currentView}`, rendererPerfLoggingEnabled);

  const markStartupOnce = useCallback(
    (name: string, details?: Record<string, unknown>) => {
      if (startupMarksRef.current.has(name)) return;
      startupMarksRef.current.add(name);
      markRendererStartup(name, rendererPerfLoggingEnabled, details);
    },
    [rendererPerfLoggingEnabled],
  );

  const markTaskSwitchStart = useCallback(
    (taskId: string | null) => {
      if (!taskId) return;
      const startedAt = performance.now();
      const switchId = `${taskId}:${Date.now()}:${taskSwitchSequenceRef.current++}`;
      taskSwitchStartedAtRef.current.set(taskId, startedAt);
      taskSwitchIdByTaskIdRef.current.set(taskId, switchId);
      setSelectedTaskSwitchId(switchId);
      taskHeaderMarkedRef.current.delete(taskId);
      markRendererPerfEvent("task_switch_start", rendererPerfLoggingEnabled, {
        taskId,
        switchId,
      });
    },
    [rendererPerfLoggingEnabled],
  );

  const mergeSelectedTaskTimelineEvents = useCallback(
    (taskId: string, existing: TaskEvent[], incoming: TaskEvent[]): TaskEvent[] => {
      const incomingIdentities = new Set(incoming.map((event) => getTaskEventIdentity(event)));
      const relevantExisting = existing.filter(
        (event) =>
          incomingIdentities.has(getTaskEventIdentity(event)) ||
          shouldIncludeTaskEventInSelectedSession({
            selectedTaskId: taskId,
            event,
            tasks: tasksRef.current,
          }),
      );
      return mergeTaskEventsByIdentity(relevantExisting, incoming);
    },
    [],
  );

  const capTaskEventsPreservingIncoming = useCallback(
    (eventsToCap: TaskEvent[], incomingEvents: TaskEvent[]): TaskEvent[] => {
      const capped = capTaskEvents(
        eventsToCap,
        MAX_TIMELINE_HISTORY_EVENTS,
        MAX_TIMELINE_HISTORY_PAYLOAD_BYTES,
      );
      if (incomingEvents.length === 0) return capped;

      const incomingIds = new Set(incomingEvents.map((event) => getTaskEventIdentity(event)));
      const cappedIds = new Set(capped.map((event) => getTaskEventIdentity(event)));
      const missingIncoming = incomingEvents.filter(
        (event) => !cappedIds.has(getTaskEventIdentity(event)),
      );
      if (missingIncoming.length === 0) return capped;

      const preservedIncoming = capTaskEvents(
        incomingEvents,
        Math.min(incomingEvents.length, MAX_TIMELINE_HISTORY_EVENTS),
        MAX_TIMELINE_HISTORY_PAGE_PAYLOAD_BYTES,
      );
      const preservedIncomingIds = new Set(
        preservedIncoming.map((event) => getTaskEventIdentity(event)),
      );
      const nonIncomingBudget = Math.max(0, MAX_TIMELINE_HISTORY_EVENTS - preservedIncoming.length);
      const nonIncoming =
        nonIncomingBudget > 0
          ? capTaskEvents(
              capped.filter((event) => !incomingIds.has(getTaskEventIdentity(event))),
              nonIncomingBudget,
              Math.max(
                MAX_TIMELINE_HISTORY_PAGE_PAYLOAD_BYTES,
                MAX_TIMELINE_HISTORY_PAYLOAD_BYTES - MAX_TIMELINE_HISTORY_PAGE_PAYLOAD_BYTES,
              ),
            )
              .filter((event) => !preservedIncomingIds.has(getTaskEventIdentity(event)))
              .slice(-nonIncomingBudget)
          : [];

      return mergeTaskEventsByIdentity(preservedIncoming, nonIncoming);
    },
    [],
  );

  useEffect(() => {
    markStartupOnce("app_shell_ready", { view: currentView });
  }, [currentView, markStartupOnce]);

  useEffect(() => {
    if (!leftSidebarCollapsed && !isInitialTaskListLoading) {
      markStartupOnce("sidebar_ready", { taskCount: tasks.length });
    }
  }, [isInitialTaskListLoading, leftSidebarCollapsed, markStartupOnce, tasks.length]);

  const startupTaskListLoaded = !isInitialTaskListLoading;
  useEffect(() => {
    if (!startupTaskListLoaded) return;
    return prefetchWhenIdle(IDLE_PREFETCHED_SCREENS, { delayMs: IDLE_PREFETCH_DELAY_MS });
  }, [startupTaskListLoaded]);

  useEffect(() => {
    if (
      sidebarFirstPaintMarkedRef.current ||
      leftSidebarCollapsed ||
      isInitialTaskListLoading ||
      tasks.length === 0
    ) {
      return;
    }
    sidebarFirstPaintMarkedRef.current = true;
    markRendererPerfEvent("sidebar_first_paint", rendererPerfLoggingEnabled, {
      taskCount: tasks.length,
    });
  }, [isInitialTaskListLoading, leftSidebarCollapsed, rendererPerfLoggingEnabled, tasks.length]);

  useEffect(() => {
    if (!selectedTaskId || !selectedTask || taskHeaderMarkedRef.current.has(selectedTaskId)) {
      return;
    }
    taskHeaderMarkedRef.current.add(selectedTaskId);
    const startedAt = taskSwitchStartedAtRef.current.get(selectedTaskId);
    if (startedAt != null) {
      recordRendererPerfSample(
        "task-switch.header_ready_ms",
        performance.now() - startedAt,
        rendererPerfLoggingEnabled,
      );
    }
    markRendererPerfEvent("task_header_ready", rendererPerfLoggingEnabled, {
      taskId: selectedTaskId,
      switchId: taskSwitchIdByTaskIdRef.current.get(selectedTaskId),
      taskStatus: selectedTask.status,
    });
  }, [rendererPerfLoggingEnabled, selectedTask, selectedTaskId]);

  useEffect(() => {
    flushRendererStartupMarks(rendererPerfLoggingEnabled);
  }, [rendererPerfLoggingEnabled]);

  useEffect(() => {
    if (!hasElectronAPI) {
      setDevLogCaptureEnabled(false);
      return;
    }

    let cancelled = false;
    void window.electronAPI
      .getAppearanceRuntimeInfo?.()
      .then((runtimeInfo) => {
        if (!cancelled) {
          setDevLogCaptureEnabled(runtimeInfo?.devLogCaptureEnabled === true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDevLogCaptureEnabled(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [hasElectronAPI]);

  const reconcileTaskFromCanonical = useCallback(
    async (taskId: string, options?: { refreshEventsWhenTerminal?: boolean }) => {
      if (!window.electronAPI?.getTask) return null;
      try {
        const canonicalTask = (await window.electronAPI.getTask(taskId)) as Task | null;
        if (!canonicalTask) return null;

        setTasks((prev) =>
          upsertTaskPreservingIdentity(prev, canonicalTask, { prependIfMissing: true }),
        );

        if (
          options?.refreshEventsWhenTerminal &&
          !isTaskPossiblyRunning(canonicalTask.status) &&
          (window.electronAPI?.getTaskTimelinePage || window.electronAPI?.getTaskEvents)
        ) {
          const timelinePage = window.electronAPI.getTaskTimelinePage
            ? await window.electronAPI.getTaskTimelinePage({
                taskId,
                limit: TASK_TIMELINE_HISTORY_LIMIT,
                byteLimit: TASK_TIMELINE_HISTORY_BYTE_LIMIT,
                singleEventByteLimit: TASK_TIMELINE_SINGLE_EVENT_BYTE_LIMIT,
              })
            : null;
          const refreshedEvents =
            timelinePage?.events ?? (await window.electronAPI.getTaskEvents(taskId));
          if (timelinePage) {
            taskTimelinePageStateRef.current.set(taskId, {
              cursor: timelinePage.nextCursor,
              hasMoreHistory: timelinePage.hasMoreHistory,
            });
            if (taskId === selectedTaskIdRef.current) {
              setSelectedTaskTimelineHistory({
                cursor: timelinePage.nextCursor,
                hasMoreHistory: timelinePage.hasMoreHistory,
                isLoadingMore: false,
                error: null,
              });
            }
          }
          pendingToolEventsRef.current = [];
          if (pendingToolEventsFlushTimerRef.current) {
            clearTimeout(pendingToolEventsFlushTimerRef.current);
            pendingToolEventsFlushTimerRef.current = null;
          }
          setEvents((prev) => {
            const nextEvents = capTaskEvents(
              mergeSelectedTaskTimelineEvents(taskId, prev, refreshedEvents),
            );
            // Cache what is on screen, not just the refreshed page: the page holds only the
            // newest events, so caching it alone reduced a finished task to its last steps
            // the next time it was opened. The page cursor still pages correctly — older
            // pages merge by identity with events already held.
            if (timelinePage && taskId === selectedTaskIdRef.current) {
              taskTimelineCacheRef.current.set(taskTimelineCacheKey, {
                taskId,
                events: nextEvents,
                cursor: timelinePage.nextCursor,
                hasMoreHistory: timelinePage.hasMoreHistory,
              });
            }
            return nextEvents;
          });
          const latestTimestamp = getLatestEventTimestamp(refreshedEvents);
          taskLastEventTimestampRef.current.set(
            taskId,
            latestTimestamp > 0 ? latestTimestamp : Date.now(),
          );
        }

        return canonicalTask;
      } finally {
        terminalEventRefreshInFlightRef.current.delete(taskId);
      }
    },
    [mergeSelectedTaskTimelineEvents, taskTimelineCacheKey],
  );

  // Platform detection for window chrome and platform-specific surfaces.
  const platform = hasElectronAPI ? window.electronAPI.getPlatform() : "";
  const usesNativeWindowFrame =
    hasElectronAPI && window.electronAPI.getNativeFrameMode?.() === true;
  const isWindows = platform === "win32";
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("platform-darwin", platform === "darwin");
    document.documentElement.classList.toggle("platform-linux", platform === "linux");
    document.documentElement.classList.toggle("platform-native-frame", usesNativeWindowFrame);
    if (isWindows) {
      document.documentElement.classList.add("platform-win32");
      return;
    }
    document.documentElement.classList.remove("platform-win32");
  }, [isWindows, platform, usesNativeWindowFrame]);

  useEffect(() => {
    const root = document.documentElement;
    let cancelled = false;

    if (!hasElectronAPI || window.electronAPI.getPlatform() !== "darwin") {
      root.classList.remove("opaque-vibrancy");
      return;
    }

    void window.electronAPI
      .getAppearanceRuntimeInfo?.()
      .then((runtimeInfo) => {
        if (cancelled) return;
        root.classList.toggle(
          "opaque-vibrancy",
          runtimeInfo?.prefersReducedTransparency === true || !transparencyEffectsEnabled,
        );
      })
      .catch(() => {
        if (!cancelled) {
          root.classList.toggle("opaque-vibrancy", !transparencyEffectsEnabled);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [hasElectronAPI, transparencyEffectsEnabled]);

  const handleDisclaimerAccept = (dontShowAgain: boolean) => {
    // Save to main process for persistence
    window.electronAPI
      ?.saveAppearanceSettings?.({ disclaimerAccepted: dontShowAgain })
      ?.catch((error) => {
        console.error("Failed to save disclaimer setting:", error);
      });
    setDisclaimerAccepted(true);
  };

  const handleOnboardingComplete = async (dontShowAgain: boolean, action: OnboardingExit) => {
    const command = firstTask.begin(action);
    if ("prompt" in action && !command) return;
    if (command && firstTask.workspaceChanged(currentWorkspaceRef.current?.id ?? null)) {
      setFirstTaskDraft(firstTask.draft);
      throw new Error(FIRST_TASK_WORKSPACE_CHANGED);
    }
    const generation = ++onboardingGeneration.current;
    setFirstTaskDraft(firstTask.draft);
    setPendingFirstTask(command);
    const timestamp = new Date().toISOString();
    // Save to main process for persistence
    // If dontShowAgain is true, mark as completed with timestamp
    // If false, just save the timestamp but don't mark as completed (user can see it again next time)
    try {
      await window.electronAPI?.saveAppearanceSettings?.({
        onboardingCompleted: dontShowAgain,
        onboardingCompletedAt: timestamp,
      });
    } catch (error) {
      console.error("Failed to save onboarding state:", error);
    }
    if (generation !== onboardingGeneration.current) return;
    setOnboardingCompleted(true);
    setOnboardingCompletedAt(timestamp);

    // Sync any onboarding-time appearance changes (e.g. light/dark toggle)
    window.electronAPI
      ?.getAppearanceSettings?.()
      .then((settings) => {
        if (!settings || generation !== onboardingGeneration.current) return;
        setThemeMode(settings.themeMode);
        setVisualTheme(settings.visualTheme || "calm");
        setAccentColor(settings.accentColor);
      })
      .catch((error) => {
        console.error("Failed to refresh appearance settings after onboarding:", error);
      });

    // Refresh LLM config after onboarding (user may have configured a provider)
    loadLLMConfig();
  };

  const handleOpenBrowserView = (url?: string) => {
    if (!hasHostCapability("browser.interactive")) {
      addToast({
        type: "info",
        title: "Interactive browser unavailable",
        message:
          "This browser session does not provide an interactive browser yet. Use the CoWork OS desktop app for browser work.",
      });
      return;
    }
    setBrowserUrl(url || "");
    setCurrentView("browser");
  };
  const handleRevealRightSidebar = useCallback(() => {
    setRightSidebarCollapsed(false);
  }, []);
  // Bumped to make the right panel expand and scroll to its Subagents section.
  const [subAgentsFocusRequest, setSubAgentsFocusRequest] = useState(0);
  const [filesFocusRequest, setFilesFocusRequest] = useState(0);
  const handleFilesFocusConsumed = useCallback(() => setFilesFocusRequest(0), []);
  const handleViewSubAgents = useCallback(() => {
    setRightSidebarCollapsed(false);
    setSubAgentsFocusRequest((count) => count + 1);
  }, []);
  const handleSubAgentsFocusConsumed = useCallback(() => setSubAgentsFocusRequest(0), []);

  const handleShowOnboarding = () => {
    onboardingGeneration.current += 1;
    if (pendingFirstTask) contextualConnectorSetup.resolve(false);
    firstTask.clear();
    setPendingFirstTask(undefined);
    setFirstTaskDraft(undefined);
    // Reset onboarding state to show the wizard again
    setOnboardingCompleted(false);
    // Close settings view if open
    setCurrentView("main");
  };

  // Load LLM config status
  const loadLLMConfig = async () => {
    if (!window.electronAPI?.getLLMConfigStatus) return;
    try {
      const config = await window.electronAPI.getLLMConfigStatus();
      if (!config) return;
      setSelectedModel(config.currentModel);
      setSelectedProvider(config.currentProvider);
      setSelectedReasoningEffort(config.currentReasoningEffort);
      setAvailableModels(config.models);
      setAvailableProviders(config.providers);
    } catch (error) {
      console.error("Failed to load LLM config:", error);
    }
  };

  // Load LLM config on mount
  useEffect(() => {
    loadLLMConfig();
  }, []);
  // A download can end long after its screen was left.
  useLocalModelSelection(() => void loadLLMConfig());

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ tab?: string; connector?: string }>).detail;
      const tab = detail?.tab;
      setSettingsConnector(
        (tab === "connectors" || tab === "mcp") && typeof detail?.connector === "string"
          ? detail.connector
          : undefined,
      );
      // "connectors" opens Integrations, whose first sub-tab is Connectors.
      setSettingsTab(
        tab === "general" || tab === "appearance" || tab === "mcp"
          ? tab
          : tab === "connectors"
            ? "integrations"
            : tab === "search"
              ? "search"
              : tab === "system"
                ? "system"
                : tab === "browser"
                  ? "browser"
                  : "llm",
      );
      setCurrentView("settings");
    };
    window.addEventListener("open-settings", handler as EventListener);
    return () => window.removeEventListener("open-settings", handler as EventListener);
  }, []);

  useEffect(() => {
    if (!window.electronAPI?.onTrayOpenAbout) return;
    const unsubscribe = window.electronAPI.onTrayOpenAbout(() => {
      setSettingsTab("updates");
      setCurrentView("settings");
    });
    return typeof unsubscribe === "function" ? unsubscribe : undefined;
  }, []);

  // Load appearance settings on mount
  useEffect(() => {
    const loadAppearanceSettings = async () => {
      if (!window.electronAPI?.getAppearanceSettings) {
        setDisclaimerAccepted(true);
        setOnboardingCompleted(true);
        setOnboardingCompletedAt(undefined);
        return;
      }
      try {
        const settings = await window.electronAPI.getAppearanceSettings();
        if (!settings) {
          setDisclaimerAccepted(true);
          setOnboardingCompleted(true);
          setOnboardingCompletedAt(undefined);
          return;
        }
        setThemeMode(settings.themeMode);
        setVisualTheme(settings.visualTheme || "calm");
        setAccentColor(settings.accentColor);
        setTransparencyEffectsEnabled(settings.transparencyEffectsEnabled !== false);
        setTypography(normalizeTypography(settings.typography));
        showColorThemes(settings.colorThemes);
        setUiDensity(settings.uiDensity || "focused");
        void showLanguage(settings.language);
        if (isCommandOutputStyle(settings.commandOutputStyle)) {
          setCommandOutputStyle(settings.commandOutputStyle);
          publishCommandOutputStyle(settings.commandOutputStyle);
        }
        setDevRunLoggingEnabled(settings.devRunLoggingEnabled === true);
        setHomeResearchVaultEnabled(settings.homeResearchVaultEnabled === true);
        setHomeNextActionsEnabled(settings.homeNextActionsEnabled === true);
        setTodayFeedEnabled(settings.todayFeedEnabled === true);
        setCostReceiptEnabled(settings.costReceiptEnabled === true);
        setSubAgentStatsEnabled(settings.subAgentStatsEnabled === true);
        setRightPanelMode(settings.rightPanelMode === "floating" ? "floating" : "docked");
        setAutoOpenTurnOutput(settings.autoOpenTurnOutput === true);
        setRunningSendMode(
          isRunningSendMode(settings.runningSendMode)
            ? settings.runningSendMode
            : DEFAULT_RUNNING_SEND_MODE,
        );
        setDisclaimerAccepted(settings.disclaimerAccepted ?? false);
        setOnboardingCompleted(firstTask.draft ? false : (settings.onboardingCompleted ?? false));
        setOnboardingCompletedAt(settings.onboardingCompletedAt);
      } catch (error) {
        console.error("Failed to load appearance settings:", error);
        setDisclaimerAccepted(false);
        setOnboardingCompleted(false);
        setOnboardingCompletedAt(undefined);
      }
    };
    void loadAppearanceSettings();
    if (!ownSessionId) return;
    return sessionWindowsApi()?.onAppearanceChanged(() => void loadAppearanceSettings());
  }, []);

  // Check for migration status and show one-time notification if needed
  // This handles the case where the app was renamed from cowork-oss to cowork-os
  // and encrypted credentials (API keys) need to be re-entered
  const migrationCheckDone = useRef(false);
  useEffect(() => {
    if (ownSessionId || !window.electronAPI?.getMigrationStatus) return;

    // Prevent double execution in React StrictMode
    if (migrationCheckDone.current) return;
    migrationCheckDone.current = true;

    const checkMigrationStatus = async () => {
      try {
        const status = await window.electronAPI.getMigrationStatus();

        // If migration happened but notification hasn't been dismissed, show info toast
        if (status.migrated && !status.notificationDismissed) {
          const id = `migration-notice-${Date.now()}`;
          const toast: ToastNotification = {
            id,
            type: "info",
            title: "Welcome to CoWork OS",
            message:
              "Your data was migrated successfully. Due to macOS security, API keys need to be re-entered.",
            action: {
              label: "Open Settings",
              callback: () => {
                setCurrentView("settings");
                setSettingsTab("llm");
              },
            },
          };
          setToasts((prev) => [...prev, toast]);

          // Longer auto-dismiss for this important notification (30 seconds)
          setTimeout(() => {
            setToasts((prev) => prev.filter((t) => t.id !== id));
          }, 30000);

          // Mark notification as dismissed so it only shows once
          await window.electronAPI.dismissMigrationNotification?.();
        }
      } catch (error) {
        console.error("Failed to check migration status:", error);
      }
    };
    checkMigrationStatus();
  }, []);

  // Load queue status and subscribe to updates
  useEffect(() => {
    if (!window.electronAPI?.getQueueStatus || !window.electronAPI?.onQueueUpdate) return;

    const loadQueueStatus = async () => {
      try {
        const status = await window.electronAPI.getQueueStatus();
        setQueueStatus(status);
      } catch (error) {
        console.error("Failed to load queue status:", error);
      }
    };

    loadQueueStatus();

    const unsubscribe = window.electronAPI.onQueueUpdate((status) => {
      setQueueStatus(status);
    });

    return typeof unsubscribe === "function" ? unsubscribe : undefined;
  }, []);

  // Check for updates on mount
  useEffect(() => {
    if (ownSessionId || !window.electronAPI?.checkForUpdates) return;

    const checkUpdates = async () => {
      try {
        const info = await window.electronAPI.checkForUpdates("background");
        if (info.available) {
          setUpdateInfo(info);
        }
      } catch (error) {
        // Silently ignore update check failures
        console.log("Update check skipped:", error);
      }
    };
    // Delay check to not block app startup
    const timeoutId = setTimeout(checkUpdates, 3000);
    return () => clearTimeout(timeoutId);
  }, []);

  // Apply theme classes to root element
  useEffect(() => {
    const root = document.documentElement;
    const effectiveTheme = getEffectiveTheme(themeMode);

    // Remove existing theme classes
    root.classList.remove("theme-light", "theme-dark");

    // Apply theme mode class
    if (effectiveTheme === "light") {
      root.classList.add("theme-light");
    }
    // dark is default, no class needed unless specified otherwise by visual styles

    // Remove existing visual theme classes
    root.classList.remove("visual-calm");
    // Calm layers its overrides on top of the modern (oblivion) styles.
    root.classList.add("visual-oblivion");
    if (visualTheme === "calm") {
      root.classList.add("visual-calm");
    }

    // Remove existing accent classes
    root.classList.remove(
      "accent-cyan",
      "accent-blue",
      "accent-purple",
      "accent-pink",
      "accent-rose",
      "accent-orange",
      "accent-green",
      "accent-teal",
      "accent-coral",
    );

    // Apply accent class
    root.classList.add(`accent-${accentColor}`);

    // Apply density class
    applyUiDensityClass(root, uiDensity);

    // Cache density in localStorage for instant restore on next startup
    try {
      localStorage.setItem("uiDensity", uiDensity);
    } catch {
      /* ignore */
    }

    invalidateGlobalMeasurer();
  }, [themeMode, visualTheme, accentColor, uiDensity]);

  // Listen for system theme changes when in 'system' mode
  useEffect(() => {
    if (themeMode !== "system") return;

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = () => {
      const root = document.documentElement;
      root.classList.remove("theme-light", "theme-dark");
      if (!mediaQuery.matches) {
        root.classList.add("theme-light");
      }
    };

    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, [themeMode]);

  useEffect(() => {
    console.log("App mounted");
    console.log("window.electronAPI available:", !!window.electronAPI);
    if (window.electronAPI) {
      console.log("electronAPI methods:", Object.keys(window.electronAPI));
    }
  }, []);

  useEffect(() => {
    if (!isBrowserHost) return;
    const selectProject = (event: Event) => {
      const workspace = (event as CustomEvent<Workspace>).detail;
      if (workspace?.id && canLeaveWorkbench()) {
        setSelectedTaskId(null);
        setCurrentWorkspace(workspace);
        setCurrentView("main");
      }
    };
    window.addEventListener("cowork-browser-workspace-selected", selectProject);
    return () => window.removeEventListener("cowork-browser-workspace-selected", selectProject);
  }, [isBrowserHost]);

  useEffect(() => {
    if (!isBrowserHost || !currentWorkspace?.id) return;
    void window.electronAPI
      .selectWorkspace(currentWorkspace.id)
      .catch((error: unknown) => console.error("Could not select project:", error));
  }, [isBrowserHost, currentWorkspace?.id]);

  // Auto-load temp workspace on mount if no workspace is selected
  useEffect(() => {
    if (isBrowserHost) {
      let cancelled = false;
      void window.electronAPI
        .listWorkspaces()
        .then((workspaces) => {
          if (cancelled || workspaces.length === 0) return;
          const activeWorkspaceId = window.coworkBrowserHostInfo?.activeWorkspaceId;
          setCurrentWorkspace(
            workspaces.find((workspace) => workspace.id === activeWorkspaceId) ?? workspaces[0],
          );
        })
        .catch((error: unknown) => {
          console.error("Failed to load browser workspaces:", error);
        });
      return () => {
        cancelled = true;
      };
    }
    if (!window.electronAPI?.getTempWorkspace) {
      setRestoringFirstWorkspace(false);
      return;
    }

    let cancelled = false;
    const initWorkspace = async () => {
      if (!currentWorkspace) {
        try {
          const previous = firstTask.draft?.workspaceId;
          const restored = previous ? await window.electronAPI.selectWorkspace(previous) : null;
          if (cancelled) return;
          const workspace =
            restored && restored.id === previous
              ? restored
              : await window.electronAPI.getTempWorkspace();
          if (!cancelled) setCurrentWorkspace((selected) => selected ?? workspace);
        } catch (error) {
          console.error("Failed to initialize temp workspace:", error);
        }
      }
      if (!cancelled) setRestoringFirstWorkspace(false);
    };
    initWorkspace();
    return () => {
      cancelled = true;
    };
  }, [isBrowserHost, firstTask]);

  // Load tasks when workspace is set
  useEffect(() => {
    if (currentWorkspace) {
      void refreshTaskLists();
    }
  }, [currentWorkspace?.id]);

  const sessionFolderState = getSessionFolderState({
    sessionWorkspaceId: remoteTaskView ? undefined : selectedTask?.workspaceId,
    currentWorkspaceId: currentWorkspace?.id,
    missingWorkspaceId,
  });

  // Sync current workspace to the selected task's workspace
  useEffect(() => {
    if (!window.electronAPI?.selectWorkspace || !window.electronAPI?.getTempWorkspace) return;
    if (!selectedTaskId) return;
    if (remoteTaskView) return;
    if (!selectedTask) return;
    if (currentWorkspace?.id === selectedTask.workspaceId) return;

    let cancelled = false;

    const loadTaskWorkspace = async () => {
      try {
        let resolved: Workspace | null = await window.electronAPI.selectWorkspace(
          selectedTask.workspaceId,
        );
        if (!resolved && isTempWorkspaceId(selectedTask.workspaceId)) {
          resolved = await window.electronAPI.getTempWorkspace();
        }
        if (cancelled) return;
        setMissingWorkspaceId(
          resolved?.id === selectedTask.workspaceId ? null : selectedTask.workspaceId,
        );
        if (resolved) {
          setCurrentWorkspace((prev) => (prev?.id === resolved.id ? prev : resolved));
        }
      } catch (error) {
        console.error("Failed to load task workspace:", error);
        if (!cancelled) setMissingWorkspaceId(selectedTask.workspaceId);
      }
    };

    void loadTaskWorkspace();
    return () => {
      cancelled = true;
    };
  }, [selectedTaskId, selectedTask, currentWorkspace?.id, remoteTaskView]);

  // Track recency when the active workspace changes
  useEffect(() => {
    if (!window.electronAPI?.touchWorkspace) return;
    if (!currentWorkspace) return;
    window.electronAPI.touchWorkspace(currentWorkspace.id).catch((error: unknown) => {
      console.error("Failed to update workspace recency:", error);
    });
  }, [currentWorkspace?.id]);

  // Keep temp workspace lease alive while it is active in the UI.
  useEffect(() => {
    if (!window.electronAPI?.touchWorkspace) return;
    if (!currentWorkspace || !isTempWorkspaceId(currentWorkspace.id)) return;
    const interval = setInterval(() => {
      window.electronAPI.touchWorkspace(currentWorkspace.id).catch((error: unknown) => {
        console.error("Failed to refresh temp workspace lease:", error);
      });
    }, 60 * 1000);
    return () => clearInterval(interval);
  }, [currentWorkspace?.id]);

  useEffect(() => {
    sessionAutoApproveAllRef.current = sessionAutoApproveAll;
  }, [sessionAutoApproveAll]);

  // Toast helper functions
  const addToast = (toast: Omit<ToastNotification, "id"> & { id?: string }) => {
    // News about other sessions belongs in the main window.
    if (ownSessionId && toast.taskId && toast.taskId !== ownSessionId) return toast.id ?? "";
    const id = toast.id || `toast-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const newToast: ToastNotification = { ...toast, id };
    setToasts((prev) => (prev.some((t) => t.id === id) ? prev : [...prev, newToast]));

    const durationMs = toast.persistent ? null : (toast.durationMs ?? 5000);
    if (durationMs !== null && durationMs > 0) {
      setTimeout(() => dismissToast(id), durationMs);
    }

    return id;
  };

  useStarRequest({
    enabled: hasElectronAPI && !isBrowserHost && !ownSessionId,
    isBusy: () =>
      toasts.length > 0 ||
      pendingApprovalsRef.current.size > 0 ||
      pendingInputRequestsRef.current.size > 0,
    addToast,
  });

  useEffect(() => {
    const onEditorProblem = (event: Event) => {
      const message = (event as CustomEvent<unknown>).detail;
      if (typeof message === "string") addToast({ type: "error", title: message });
    };
    window.addEventListener(CODE_EDITOR_PROBLEM_EVENT, onEditorProblem);
    return () => window.removeEventListener(CODE_EDITOR_PROBLEM_EVENT, onEditorProblem);
  }, [addToast]);

  useEffect(() => {
    if (!isBrowserHost) return;
    const onUnsupportedBrowserAction = () => {
      addToast({
        id: "browser-host-unsupported-action",
        type: "info",
        title: "Action unavailable in this browser",
        message:
          "This action is not connected to the browser session. Use CoWork OS on the host to complete it.",
      });
    };
    window.addEventListener(BROWSER_HOST_UNSUPPORTED_ACTION_EVENT, onUnsupportedBrowserAction);
    return () =>
      window.removeEventListener(BROWSER_HOST_UNSUPPORTED_ACTION_EVENT, onUnsupportedBrowserAction);
  }, [addToast, isBrowserHost]);

  const dismissToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const handleApprovalResponse = async (
    approval: ApprovalRequest,
    approved: boolean,
    action?: ApprovalResponseAction,
    expectedRevisionHash = approval.revisionHash,
  ) => {
    const approvalId = approval.id;
    const isClosed = () => {
      const row = tasksRef.current.find((entry) => entry.id === approval.taskId);
      return row && !canRespondToTaskRequest(row);
    };
    if (isClosed()) return;
    const restoreApprovalForReview = (current?: ApprovalRequest) => {
      if (isClosed()) return;
      const pending = current ?? pendingApprovalsRef.current.get(approvalId) ?? approval;
      pendingApprovalsRef.current.set(approvalId, pending);
      if (isComputerUseAppGrantApproval(pending)) {
        setComputerUseAppGrantApproval((active) =>
          active?.id === approvalId || !active ? pending : active,
        );
      } else {
        setGenericApproval((active) => (active?.id === approvalId || !active ? pending : active));
      }
    };
    try {
      const response = await window.electronAPI.respondToApproval({
        approvalId,
        approved,
        action,
        expectedRevisionHash,
      });
      const disposition = approvalResponseDisposition(response);
      if (disposition !== "resolved") {
        restoreApprovalForReview();
        addToast({
          type: disposition === "stale" ? "warning" : "error",
          title:
            disposition === "stale"
              ? "Approval needs a fresh review"
              : disposition === "in_progress"
                ? "Approval is still processing"
                : "Approval action was not confirmed",
          message:
            disposition === "stale"
              ? "This approval changed or expired. It remains visible; refresh the task to review the current request before deciding."
              : disposition === "in_progress"
                ? "The approval is still being processed. Keep it open and check again shortly."
                : "The approval response was not confirmed. The request remains open so you can review it again.",
        });
        return;
      }
    } catch (error) {
      console.error("Failed to respond to approval:", error);
      if (error instanceof StaleBrowserDecisionError) {
        restoreApprovalForReview(error.currentApproval);
        addToast({
          type: "warning",
          title: "Approval needs a fresh review",
          message: error.currentApproval
            ? "The request changed while you were deciding. The updated request is open for review; decide again only after reviewing it."
            : "The request changed or expired. It remains visible so you can refresh and review its current state.",
        });
        return;
      }
      restoreApprovalForReview();
      addToast({
        type: "error",
        title: "Approval action failed",
        message: "Could not send your approval decision. Please try again.",
      });
      return;
    }

    pendingApprovalsRef.current.delete(approvalId);
    dismissToast(getApprovalToastId(approvalId));
    if (!bulkApproveSilentRef.current) {
      setComputerUseAppGrantApproval((prev) =>
        prev?.id === approvalId
          ? pickFirstPendingComputerUseApproval(pendingApprovalsRef.current)
          : prev,
      );
      setGenericApproval((prev) =>
        prev?.id === approvalId
          ? pickFirstPendingGenericApproval(pendingApprovalsRef.current)
          : prev,
      );
    }
  };
  const handleApprovalResponseRef = useRef(handleApprovalResponse);
  handleApprovalResponseRef.current = handleApprovalResponse;
  const respondToBrowserApproval = useCallback(
    (approval: ApprovalRequest, action: ApprovalResponseAction) =>
      void handleApprovalResponseRef.current(
        approval,
        action.startsWith("allow_"),
        action,
        approval.revisionHash,
      ),
    [],
  );
  const [dockedBrowserApprovalId, setDockedBrowserApprovalId] = useState<string | null>(null);
  const browserTabApproval = isBrowserTabApproval(genericApproval) ? genericApproval : null;

  const syncPendingInputRequests = useCallback(() => {
    const pending = Array.from(pendingInputRequestsRef.current.values())
      .filter((request) => request.status === "pending")
      .sort((a, b) => b.requestedAt - a.requestedAt);
    setPendingInputRequests(pending);
  }, []);

  const handleInputRequestResponse = useCallback(
    async (data: InputRequestResponse) => {
      try {
        const request = pendingInputRequestsRef.current.get(data.requestId);
        const row = request && tasksRef.current.find((entry) => entry.id === request.taskId);
        if (row && !canRespondToTaskRequest(row)) return;
        const response = await window.electronAPI.respondToInputRequest(data);
        // Keep the prompt visible while the daemon still reports an in-progress mutation.
        if (response?.status !== "in_progress") {
          pendingInputRequestsRef.current.delete(data.requestId);
          syncPendingInputRequests();
        }
      } catch (error) {
        console.error("Failed to respond to input request:", error);
        addToast({
          type: "error",
          title: "Input response failed",
          message: "Could not submit your response. Please try again.",
        });
      }
    },
    [addToast, syncPendingInputRequests],
  );

  const handleSessionApproveAllConfirm = async () => {
    // The main process keeps this setting so it survives HMR and renderer resets. It refuses a
    // guest of a shared session, so nothing here may act as if it were on until it is saved.
    try {
      await window.electronAPI.setSessionAutoApprove(true);
    } catch (error) {
      console.error("Failed to turn on session auto-approve:", error);
      addToast({
        type: "error",
        title: "Auto-approve is still off",
        message: "It could not be turned on. In a shared session, only the owner can do this.",
      });
      return;
    }
    setSessionAutoApproveAll(true);

    setComputerUseAppGrantApproval(null);
    setGenericApproval(null);

    const pendingNonComputerUse = Array.from(pendingApprovalsRef.current.entries()).filter(
      ([, approval]) => !isComputerUseAppGrantApproval(approval),
    );

    void (async () => {
      bulkApproveSilentRef.current = true;
      try {
        await Promise.all(
          pendingNonComputerUse.map(([, approval]) => handleApprovalResponse(approval, true)),
        );
      } finally {
        bulkApproveSilentRef.current = false;
      }
    })();

    addToast({
      type: "info",
      title: "Session auto-approve enabled",
      message: "Approvals will be accepted automatically for the rest of this app session.",
      durationMs: 7000,
    });
  };

  // Today's approval cards reopen the approval's own review dialog over the home view, with
  // every check the dialog makes. An approval the app no longer holds opens its session.
  const reviewApprovalInPlace = useCallback((approvalId: string) => {
    const approval = pendingApprovalsRef.current.get(approvalId);
    if (!approval) return false;
    if (isComputerUseAppGrantApproval(approval)) setComputerUseAppGrantApproval(approval);
    else setGenericApproval(approval);
    return true;
  }, []);

  const reshowPendingApprovalToasts = () => {
    setComputerUseAppGrantApproval(
      pickFirstPendingComputerUseApproval(pendingApprovalsRef.current),
    );
    setGenericApproval(pickFirstPendingGenericApproval(pendingApprovalsRef.current));
  };

  const showApproveAllWarning = () => {
    const pendingApprovalIds = Array.from(pendingApprovalsRef.current.keys());
    for (const id of pendingApprovalIds) {
      dismissToast(getApprovalToastId(id));
    }

    setComputerUseAppGrantApproval(null);
    setGenericApproval(null);
    setApproveAllSessionWarningOpen(true);
  };

  // Keep tasksRef in sync with tasks state
  useEffect(() => {
    tasksRef.current = tasks;
    // A terminal update may arrive before the approval or input dismissal.
    if (!pendingApprovalsRef.current.size && !pendingInputRequestsRef.current.size) return;
    const closed = new Set(
      tasks.filter((row) => !canRespondToTaskRequest(row)).map((row) => row.id),
    );
    for (const [id, request] of pendingApprovalsRef.current) {
      if (!closed.has(request.taskId)) continue;
      pendingApprovalsRef.current.delete(id);
      dismissToast(getApprovalToastId(id));
      setComputerUseAppGrantApproval((prev) =>
        prev?.id === id ? pickFirstPendingComputerUseApproval(pendingApprovalsRef.current) : prev,
      );
      setGenericApproval((prev) =>
        prev?.id === id ? pickFirstPendingGenericApproval(pendingApprovalsRef.current) : prev,
      );
    }
    let inputChanged = false;
    for (const [id, request] of pendingInputRequestsRef.current) {
      if (!closed.has(request.taskId)) continue;
      pendingInputRequestsRef.current.delete(id);
      inputChanged = true;
    }
    if (inputChanged) syncPendingInputRequests();
  }, [tasks, syncPendingInputRequests]);

  useEffect(() => {
    eventsRef.current = events;
  }, [events]);

  useEffect(() => {
    sideChatRef.current = sideChat;
  }, [sideChat]);

  useLayoutEffect(() => {
    selectedTaskIdRef.current = selectedTaskId;
  }, [selectedTaskId]);

  useEffect(() => {
    noiseEventThrottleRef.current.clear();
  }, [selectedTaskId]);

  useEffect(() => {
    if (!selectedTaskId || remoteTaskView || !window.electronAPI?.getTask) return;
    // One full task read supplies both the prompt and any integration mentions.
    if (
      !shouldHydrateTaskSummary(
        selectedTask,
        fetchedFullTaskForMentionMetadataRef.current.has(selectedTaskId),
      )
    )
      return;
    if (
      hasTaskHydrationAttempted(
        selectedTaskHydrationAttemptedRef.current,
        selectedTaskId,
        selectedTask,
      )
    )
      return;

    let cancelled = false;
    void loadTaskForHydration(
      selectedTaskHydrationInFlightRef.current,
      getTaskHydrationAttemptKey(selectedTaskId, selectedTask),
      () => window.electronAPI.getTask(selectedTaskId),
    )
      .then((task) => {
        if (cancelled || !task || task.id !== selectedTaskId) return;
        fetchedFullTaskForMentionMetadataRef.current.add(selectedTaskId);
        recordTaskHydrationAttemptSuccess(
          selectedTaskHydrationAttemptedRef.current,
          selectedTaskId,
          selectedTask,
          new Set(tasksRef.current.map((currentTask) => currentTask.id)),
        );
        setTasks((prev) => upsertTaskPreservingIdentity(prev, task, { prependIfMissing: true }));
      })
      .catch((error) => {
        if (!cancelled) {
          console.error("Failed to hydrate selected task:", error);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [remoteTaskView, selectedTask, selectedTaskId]);

  useEffect(() => {
    currentViewRef.current = currentView;
    if (currentView !== "main") {
      setMessageSearchLocation(null);
      setTerminalTabsOpen(false);
    }
  }, [currentView]);

  useEffect(() => {
    rightSidebarCollapsedRef.current = rightSidebarCollapsed;
  }, [rightSidebarCollapsed]);

  useLayoutEffect(() => {
    currentWorkspaceRef.current = currentWorkspace;
    if (firstTask.workspaceChanged(currentWorkspace?.id ?? null)) {
      onboardingGeneration.current += 1;
      contextualConnectorSetup.resolve(false);
      setPendingFirstTask(undefined);
      setFirstTaskDraft(firstTask.draft);
      // Reopen the editable request even if the wizard was still saving settings.
      setOnboardingReset((value) => value + 1);
      setOnboardingCompleted(false);
    }
  }, [currentWorkspace, firstTask, contextualConnectorSetup.resolve]);

  useEffect(() => {
    if (!window.electronAPI?.onBrowserWorkbenchOpenRequest) return;
    return window.electronAPI.onBrowserWorkbenchOpenRequest(async (request) => {
      if (!request?.taskId) return;
      // Browser tabs are drawn in this window, so the session comes back for them.
      if (isOpenElsewhere(request.taskId)) {
        await sessionWindowsApi()?.returnToMain(request.taskId);
      }
      if (!(await selectTaskAfterDraftFlush(request.taskId))) return;
      setCurrentView("main");
      setRemoteTaskView(null);
      setBrowserWorkbenchRequest(request);
    });
  }, [selectTaskAfterDraftFlush]);

  useEffect(
    () =>
      listenForVisualCheck(async ({ taskId, step, onOpened }) => {
        if (!hasHostCapability("browser.interactive") || !hasHostMethod("listVisualChecks")) {
          addToast({ type: "info", title: "Open the desktop app to record visual checks." });
          return;
        }
        if (!taskId || (taskId === selectedTaskIdRef.current && !canLeaveWorkbench())) return;
        if (!(await selectTaskAfterDraftFlush(taskId))) return;
        onOpened();
        setCurrentView("main");
        setRemoteTaskView(null);
        setBrowserWorkbenchRequest({
          taskId,
          sessionId: "default",
          requestId: crypto.randomUUID(),
          visualCheck: { taskId, step },
        });
      }),
    [addToast, canLeaveWorkbench, selectTaskAfterDraftFlush, setCurrentView],
  );

  // Restore session auto-approve state from main process (survives HMR and renderer resets)
  useEffect(() => {
    if (!window.electronAPI?.getSessionAutoApprove) return;

    window.electronAPI
      .getSessionAutoApprove()
      .then((enabled: boolean) => {
        if (enabled) {
          setSessionAutoApproveAll(true);
          sessionAutoApproveAllRef.current = true;
        }
      })
      .catch(() => {
        // Ignore — main process may not support this yet
      });
  }, []);

  // Live events keep input cards current; this re-sync from the main process repairs a
  // missed event (for example after a renderer reload) and drops cards answered elsewhere.
  const resyncPendingInputRequests = useCallback(async () => {
    if (!window.electronAPI?.listInputRequests) return;
    const startedAt = Date.now();
    try {
      const requests = await window.electronAPI.listInputRequests({
        limit: 200,
        offset: 0,
        status: "pending",
      });
      pendingInputRequestsRef.current = reconcilePendingInputRequests(
        (requests || []).filter((request) => {
          const row = tasksRef.current.find((task) => task.id === request.taskId);
          return !row || canRespondToTaskRequest(row);
        }),
        pendingInputRequestsRef.current,
        startedAt,
      );
      syncPendingInputRequests();
    } catch (error) {
      console.error("Failed to load pending input requests:", error);
    }
  }, [syncPendingInputRequests]);

  // Also on every session switch: opening a session shows its current requests.
  useEffect(() => {
    void resyncPendingInputRequests();
  }, [resyncPendingInputRequests, selectedTaskId]);

  useEffect(() => {
    const onFocus = () => void resyncPendingInputRequests();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [resyncPendingInputRequests]);

  // Subscribe to live remote task events when viewing a remote task
  useEffect(() => {
    const remoteDeviceId = remoteTaskView?.deviceId;
    const remoteTaskId = remoteTaskView?.task.id;
    if (!hasHostMethod("onRemoteSessionEvent") || !remoteDeviceId || !remoteTaskId) return;
    const unsubscribe = window.electronAPI.onRemoteSessionEvent((rawEvent: RemoteSessionEvent) => {
      if (rawEvent.deviceId !== remoteDeviceId || rawEvent.taskId !== remoteTaskId) return;
      const effectiveType = getEffectiveTaskEventType(rawEvent);
      const event = { ...rawEvent, type: effectiveType } as TaskEvent;
      const activeTarget = taskEventTargetRef.current;
      if (
        !activeTarget ||
        activeTarget.source !== "remote" ||
        activeTarget.taskId !== remoteTaskId ||
        activeTarget.deviceId !== remoteDeviceId
      ) {
        return;
      }
      if (RENDERER_DROPPED_EVENT_TYPES.has(event.type)) return;
      const newStatus = isLlmRequestCancelledEvent(event)
        ? undefined
        : getTaskEventStatus(event.type, event.payload);
      const shownStatus = remoteTaskViewRef.current?.task.status;
      commitEventsWithStatusRef.current = Boolean(newStatus && newStatus !== shownStatus);
      try {
        taskEventSchedulerRef.current.enqueue({
          target: activeTarget,
          generation: taskEventGenerationRef.current,
          event: { ...event, type: getStoredTaskEventType(rawEvent) },
        });
        if (commitEventsWithStatusRef.current) taskEventSchedulerRef.current.flush(activeTarget);
      } finally {
        commitEventsWithStatusRef.current = false;
      }
      if (newStatus) {
        setRemoteTaskView((prev) =>
          prev && prev.task.id === remoteTaskId && prev.deviceId === remoteDeviceId
            ? {
                ...prev,
                task: projectTaskRunEvent(prev.task, event, newStatus),
              }
            : prev,
        );
      }
    });
    return typeof unsubscribe === "function" ? unsubscribe : undefined;
  }, [remoteTaskView?.deviceId, remoteTaskView?.task.id]);

  // Subscribe to all task events of this computer to update task status
  useEffect(() => {
    if (!window.electronAPI?.onTaskEvent) return;
    const effectSelectedTaskId = selectedTaskId;
    const effectTaskTimelineCacheKey = taskTimelineCacheKey;

    const unsubscribe = window.electronAPI.onTaskEvent((rawEvent: TaskEvent) => {
      // None of them belongs to a session that is open from a paired computer.
      const shownTaskId = remoteTaskViewRef.current ? null : selectedTaskIdRef.current;
      const effectiveType = getEffectiveTaskEventType(rawEvent);
      const event = markSessionAutoResolvingApproval(
        {
          ...rawEvent,
          type: effectiveType,
        } as TaskEvent,
        sessionAutoApproveAllRef.current,
      );
      noteRendererTaskEventReceived(event, rendererPerfLoggingEnabled);
      const knownTask = tasksRef.current.find((task) => task.id === event.taskId);
      if (knownTask && isStaleTaskRunEvent(knownTask, event)) return;
      if (changesTaskCheckout(event) && window.electronAPI?.getTask) {
        const { taskId } = event;
        const request = Symbol();
        const pending = checkoutReads.current;
        pending.set(taskId, request);
        void window.electronAPI
          .getTask(taskId)
          .then((saved) => {
            if (!saved || pending.get(taskId) !== request) return;
            const apply = (rows: Task[]) =>
              updateTaskPreservingIdentity(rows, taskId, (task) =>
                projectTaskCheckout(task, saved),
              );
            tasksRef.current = apply(tasksRef.current);
            setTasks(apply);
            setBotConversationTasks(apply);
          })
          .catch((error) => {
            console.error("Could not refresh the session checkout.", error);
          })
          .finally(() => {
            if (pending.get(taskId) === request) pending.delete(taskId);
          });
      }
      if (
        knownTask &&
        (event.type === "approval_requested" || event.type === "input_request_created") &&
        !canRespondToTaskRequest(projectTaskRunEvent(knownTask, event))
      )
        return;
      const sideChatTaskId = sideChatRef.current?.task?.id;
      const sideChatParentTaskId = sideChatRef.current?.parentTaskId;
      const isSideChatTaskEvent = sideChatTaskId === event.taskId;
      if (sideChatParentTaskId && sideChatParentTaskId === event.taskId) {
        setSideChat((prev) => {
          if (!prev || prev.parentTaskId !== event.taskId || !prev.parentTask) return prev;
          const parentStatus = isLlmRequestCancelledEvent(event)
            ? undefined
            : getTaskEventStatus(event.type, event.payload);
          const nextParentTask =
            parentStatus && typeof parentStatus === "string"
              ? projectTaskRunEvent(prev.parentTask, event, parentStatus)
              : {
                  ...prev.parentTask,
                  updatedAt: event.timestamp || prev.parentTask.updatedAt,
                };
          return { ...prev, parentTask: nextParentTask };
        });
      }
      if (isSideChatTaskEvent) {
        const sideTarget = sideChatEventTargetRef.current;
        if (sideTarget && sideTarget.taskId === event.taskId) {
          taskEventSchedulerRef.current.enqueue({
            target: sideTarget,
            generation: sideChatEventGenerationRef.current,
            event,
          });
        }
        setSideChat((prev) => {
          if (!prev?.task || prev.task.id !== event.taskId) return prev;
          const sideStatus = isLlmRequestCancelledEvent(event)
            ? undefined
            : getTaskEventStatus(event.type, event.payload);
          const nextTask =
            sideStatus && typeof sideStatus === "string"
              ? projectTaskRunEvent(prev.task, event, sideStatus)
              : {
                  ...prev.task,
                  updatedAt: event.timestamp || prev.task.updatedAt,
                };
          return {
            ...prev,
            task: nextTask,
            sending:
              event.type === "assistant_message" || isTerminalTaskStatus(nextTask.status)
                ? false
                : prev.sending,
            loading: false,
          };
        });
        if (!tasksRef.current.some((task) => task.id === event.taskId)) {
          return;
        }
      }
      const eventTimestamp =
        typeof rawEvent?.timestamp === "number" && Number.isFinite(rawEvent.timestamp)
          ? rawEvent.timestamp
          : Date.now();

      if (
        (event.type === "user_message" || event.type === "assistant_message") &&
        event.payload?.internal !== true
      ) {
        const message = [event.payload?.message, event.payload?.content, event.payload?.text].find(
          (value): value is string => typeof value === "string" && value.trim().length > 0,
        );
        if (message) {
          updateBotConversationSnapshot(event.taskId, {
            sidebarPromptPreview: message.trim().slice(0, 1024),
            updatedAt: eventTimestamp,
          });
        }
      }

      if (event.type === "task_title_updated") {
        const title = typeof event.payload?.title === "string" ? event.payload.title.trim() : "";
        if (!title) return;

        const taskWasKnown = tasksRef.current.some((task) => task.id === event.taskId);
        const nextTasks = updateTaskPreservingIdentity(tasksRef.current, event.taskId, (task) =>
          mergeTaskPreservingIdentity(task, {
            title,
            updatedAt: Math.max(task.updatedAt || 0, eventTimestamp),
          }),
        );
        tasksRef.current = nextTasks;
        setTasks((prev) =>
          updateTaskPreservingIdentity(prev, event.taskId, (task) =>
            mergeTaskPreservingIdentity(task, {
              title,
              updatedAt: Math.max(task.updatedAt || 0, eventTimestamp),
            }),
          ),
        );
        updateBotConversationSnapshot(event.taskId, {
          title,
          updatedAt: eventTimestamp,
        });

        // The helper can finish before the createTask IPC promise resolves.
        // Refresh in that narrow window so the persisted title is not missed.
        if (!taskWasKnown) {
          void loadTasks();
          void loadBotConversations();
        }
        return;
      }

      const resolvingApprovalId =
        event.type === "approval_granted" || event.type === "approval_denied"
          ? extractApprovalId(event)
          : null;
      const hasOtherPendingApproval = Boolean(
        resolvingApprovalId &&
        Array.from(pendingApprovalsRef.current.values()).some(
          (approval) => approval.taskId === event.taskId && approval.id !== resolvingApprovalId,
        ),
      );
      taskLastEventTimestampRef.current.set(event.taskId, eventTimestamp);
      if (isImmediateTaskAttentionEvent(event)) {
        latestAttentionEventByTaskIdRef.current.set(event.taskId, event);
      } else if (
        event.type === "task_resumed" ||
        ((event.type === "approval_granted" || event.type === "approval_denied") &&
          !hasOtherPendingApproval) ||
        event.type === "input_request_resolved" ||
        event.type === "input_request_dismissed" ||
        event.type === "task_completed" ||
        event.type === "task_cancelled"
      ) {
        latestAttentionEventByTaskIdRef.current.delete(event.taskId);
      }
      // Update task status based on event type
      // Check if this is a new task we don't know about (e.g., sub-agent created)
      const isNewTask = !tasksRef.current.some((t) => t.id === event.taskId);
      if (isNewTask && event.type === "task_created") {
        // The task_created event is often delivered before the createTask IPC
        // promise has committed its optimistic state. Keep the canonical task
        // from the event so the first sidebar refresh cannot replace the new
        // session with a stale page (this used to leave the composer on the
        // welcome screen while the task executed in the background).
        const eventTask =
          event.payload?.task && typeof event.payload.task === "object"
            ? (event.payload.task as Task)
            : undefined;
        if (eventTask?.id === event.taskId) {
          const nextTasks = upsertTaskPreservingIdentity(tasksRef.current, eventTask, {
            prependIfMissing: true,
          });
          tasksRef.current = nextTasks;
          setTasks((prev) =>
            upsertTaskPreservingIdentity(prev, eventTask, { prependIfMissing: true }),
          );
          upsertBotConversationSnapshot(eventTask);
        }
        // Refresh the task list to include the new task (or sub-agent). The
        // event-backed upsert above makes this refresh safe even if the query
        // began before the row became visible.
        void loadTasks();
        void loadBotConversations();
        return;
      }

      const newStatus = isLlmRequestCancelledEvent(event)
        ? undefined
        : getTaskEventStatus(event.type, event.payload);
      const isAutoApprovalRequested =
        event.type === "approval_requested" && event.payload?.autoApproved === true;
      const isSessionAutoApproval =
        event.type === "approval_requested" && sessionAutoApproveAllRef.current;
      const skipBlockedStateForAutoApproval = isAutoApprovalRequested || isSessionAutoApproval;
      const nextStatus = newStatus as Task["status"] | undefined;
      // The failure reason travels with the error event (live as "timeline_error").
      // Waiting for a refetch left a task that failed at once showing only "Failed"
      // until it was reopened.
      const failureReason =
        event.type === "error" || event.type === "timeline_error"
          ? [event.payload?.error, event.payload?.message].find(
              (value): value is string => typeof value === "string" && value.trim().length > 0,
            )
          : undefined;
      if (failureReason) {
        const withFailureReason = (t: Task): Task =>
          t.error ? t : mergeTaskPreservingIdentity(t, { error: failureReason.trim() });
        setTasks((prev) => updateTaskPreservingIdentity(prev, event.taskId, withFailureReason));
      }
      let selectedStatusChanged = false;
      if (newStatus && !skipBlockedStateForAutoApproval && !hasOtherPendingApproval) {
        const previousStatus = tasksRef.current.find((t) => t.id === event.taskId)?.status;
        const updateTaskStatus = (task: Task): Task => projectTaskRunEvent(task, event, newStatus);
        tasksRef.current = updateTaskPreservingIdentity(
          tasksRef.current,
          event.taskId,
          updateTaskStatus,
        );
        selectedStatusChanged =
          event.taskId === shownTaskId &&
          tasksRef.current.find((t) => t.id === event.taskId)?.status !== previousStatus;
        const applyTaskStatusUpdate = () => {
          setTasks((prev) => updateTaskPreservingIdentity(prev, event.taskId, updateTaskStatus));
          setBotConversationTasks((prev) =>
            updateTaskPreservingIdentity(prev, event.taskId, updateTaskStatus),
          );
        };

        if (event.taskId === shownTaskId) {
          applyTaskStatusUpdate();
        } else {
          startTransition(() => {
            applyTaskStatusUpdate();
          });
        }
      }

      if (BOT_CONVERSATION_PROJECTION_EVENT_TYPES.has(event.type)) {
        scheduleBotConversationProjectionRefresh(event.taskId);
      }

      if (event.type === "task_completed" || event.type === "task_cancelled") {
        // Completion payloads carry the latest preview/result fields, so
        // refresh the dedicated bot roster once per terminal run instead of
        // querying it for every streaming event.
        void loadBotConversations();
      }

      if (
        shouldRefreshCanonicalEventsForTerminalUpdate({
          selectedTaskId: shownTaskId,
          event,
          nextStatus,
        }) &&
        !terminalEventRefreshInFlightRef.current.has(event.taskId)
      ) {
        terminalEventRefreshInFlightRef.current.add(event.taskId);
        void reconcileTaskFromCanonical(event.taskId, {
          refreshEventsWhenTerminal: true,
        }).catch((error) => {
          terminalEventRefreshInFlightRef.current.delete(event.taskId);
          console.error("Failed to refresh selected task events after terminal update:", error);
        });
      }

      // A session's own window asks only for its session and the sub-agents of it.
      const asksHere =
        !ownSessionId ||
        event.taskId === ownSessionId ||
        tasksRef.current.find((t) => t.id === event.taskId)?.parentTaskId === ownSessionId;
      if (event.type === "approval_requested" && !isAutoApprovalRequested && asksHere) {
        const approval = event.payload?.approval as ApprovalRequest | undefined;
        if (approval?.id) {
          pendingApprovalsRef.current.set(approval.id, approval);

          if (isComputerUseAppGrantApproval(approval)) {
            setComputerUseAppGrantApproval((current) =>
              !current || current.id === approval.id ? approval : current,
            );
          } else if (sessionAutoApproveAllRef.current) {
            void handleApprovalResponse(approval, true);
          } else {
            setGenericApproval((current) =>
              !current || current.id === approval.id ? approval : current,
            );
          }
        }
      }

      if (event.type === "approval_granted" || event.type === "approval_denied") {
        const approvalId = extractApprovalId(event);
        if (approvalId) {
          pendingApprovalsRef.current.delete(approvalId);
          dismissToast(getApprovalToastId(approvalId));
          setComputerUseAppGrantApproval((prev) =>
            prev?.id === approvalId
              ? pickFirstPendingComputerUseApproval(pendingApprovalsRef.current)
              : prev,
          );
          setGenericApproval((prev) =>
            prev?.id === approvalId
              ? pickFirstPendingGenericApproval(pendingApprovalsRef.current)
              : prev,
          );

          const approvalFeedback = describeApprovalPersistence(
            event.payload,
            event.type === "approval_granted",
          );
          // Every window hears this; the main one tells it once.
          if (approvalFeedback && !ownSessionId) {
            void (async () => {
              try {
                const traySettings = await window.electronAPI.getTraySettings();
                if (
                  !traySettings.showNotifications ||
                  !traySettings.showApprovalSavedNotifications
                ) {
                  return;
                }

                await window.electronAPI.addNotification({
                  type: approvalFeedback.type,
                  title: event.type === "approval_granted" ? "Approval saved" : "Approval recorded",
                  message: approvalFeedback.message,
                  taskId: event.taskId,
                  workspaceId: tasksRef.current.find((t) => t.id === event.taskId)?.workspaceId,
                });
              } catch (error) {
                console.error("Failed to add approval persistence notification:", error);
              }
            })();
          }
        }
      }

      if (event.type === "input_request_created") {
        const request = event.payload?.request as InputRequest | undefined;
        if (request?.id) {
          pendingInputRequestsRef.current.set(request.id, request);
          syncPendingInputRequests();
        }
      }

      if (event.type === "input_request_resolved" || event.type === "input_request_dismissed") {
        const requestId = extractInputRequestId(event);
        if (requestId) {
          pendingInputRequestsRef.current.delete(requestId);
          syncPendingInputRequests();
        }
      }

      if (event.type === "workspace_permissions_updated") {
        const payloadWorkspace = event.payload?.workspace as Workspace | undefined;
        const payloadWorkspaceId = event.payload?.workspaceId as string | undefined;
        const payloadPermissions = event.payload?.permissions as
          | Workspace["permissions"]
          | undefined;
        setCurrentWorkspace((prev) => {
          if (!prev) return prev;
          if (payloadWorkspace && payloadWorkspace.id === prev.id) {
            return payloadWorkspace;
          }
          if (payloadWorkspaceId && payloadWorkspaceId === prev.id && payloadPermissions) {
            return {
              ...prev,
              permissions: {
                ...prev.permissions,
                ...payloadPermissions,
              },
            };
          }
          return prev;
        });
      }

      // A live session's own controller continues its task after an approval.
      if (
        event.type === "approval_granted" &&
        !isLiveSessionRecord(tasksRef.current.find((task) => task.id === event.taskId))
      ) {
        void window.electronAPI.resumeTask(event.taskId);
      }

      if (
        (event.type === "task_paused" &&
          isNotificationWorthyPauseReason(
            typeof event.payload?.reason === "string" ? event.payload.reason : undefined,
          )) ||
        (event.type === "approval_requested" && !skipBlockedStateForAutoApproval) ||
        event.type === "input_request_created"
      ) {
        const isApproval = event.type === "approval_requested";
        const isInputRequest = event.type === "input_request_created";
        const task = tasksRef.current.find((t) => t.id === event.taskId);
        const baseTitle = isApproval
          ? "Approval needed"
          : isInputRequest
            ? "Input needed"
            : "Action needed";
        const title = task?.title ? `${baseTitle} · ${task.title}` : baseTitle;
        const requestQuestion = isInputRequest
          ? inputNoticeText(event.payload?.request)
          : undefined;
        const message =
          (isApproval
            ? event.payload?.approval?.description
            : isInputRequest
              ? requestQuestion
              : event.payload?.message) || "Quick pause - ready to continue once you respond.";

        void (async () => {
          try {
            // A speculative fix worker never raises a notification; it is dismissed instead.
            if (isSpeculativeTask(task)) return;
            if (
              task?.assignedAgentRoleId &&
              task.workspaceId &&
              typeof window.electronAPI.getBotNotificationRoute === "function"
            ) {
              const route = await window.electronAPI.getBotNotificationRoute({
                workspaceId: task.workspaceId,
                agentRoleId: task.assignedAgentRoleId,
              });
              if (route.enabled) return;
            }
            if (task?.agentConfig?.botConversation && task.assignedAgentRoleId) {
              const policy = await getBotNotificationPolicy(task.assignedAgentRoleId);
              if (!policy.onInputRequired) return;
            }
            const existing = await window.electronAPI.listNotifications();
            const existingForTask = existing
              .filter((n) => n.type === "input_required" && n.taskId === event.taskId)
              .sort((a, b) => b.createdAt - a.createdAt);
            if (existingForTask.length > 0) {
              const duplicateNotifications = existingForTask.slice(1);
              if (duplicateNotifications.length > 0) {
                const removals = await Promise.allSettled(
                  duplicateNotifications.map((n) => window.electronAPI.deleteNotification(n.id)),
                );
                if (removals.some((result) => result.status === "rejected")) {
                  console.error(
                    "Some duplicate input-required notifications failed to clear before sending update.",
                  );
                }
              }
              return;
            }
            // The inbox item is always added; the settings only decide the desktop alert.
            let alertWanted = true;
            try {
              if (typeof window.electronAPI.getTraySettings === "function") {
                alertWanted = wantsAttentionAlert(
                  await window.electronAPI.getTraySettings(),
                  isApproval ? "approval" : "question",
                );
              }
            } catch {
              alertWanted = true;
            }
            await window.electronAPI.addNotification({
              type: "input_required",
              title,
              message,
              taskId: event.taskId,
              workspaceId: task?.workspaceId,
              ...(alertWanted ? {} : { desktopAlert: false }),
            });
          } catch (error) {
            console.error("Failed to add input-required notification:", error);
          }
        })();
      }

      // Parallel tool calls can each ask for something: one answer must not hide the others.
      const hasOpenRequest = [
        ...pendingApprovalsRef.current.values(),
        ...pendingInputRequestsRef.current.values(),
      ].some((request) => request.taskId === event.taskId);
      if (
        !hasOpenRequest &&
        (event.type === "task_resumed" ||
          event.type === "approval_granted" ||
          event.type === "approval_denied" ||
          event.type === "input_request_resolved" ||
          event.type === "input_request_dismissed")
      ) {
        void (async () => {
          try {
            const existing = await window.electronAPI.listNotifications();
            const existingForTask = existing.filter(
              (n) => n.type === "input_required" && n.taskId === event.taskId,
            );
            if (existingForTask.length > 0) {
              const removals = await Promise.allSettled(
                existingForTask.map((n) => window.electronAPI.deleteNotification(n.id)),
              );
              if (removals.some((result) => result.status === "rejected")) {
                console.error(
                  "Failed to clear some stale input-required notifications after resume.",
                );
              }
            }
          } catch (error) {
            console.error("Failed to clear input-required notifications after resume:", error);
          }
        })();
      }

      // Track completed tasks and outputs without a completion popup.
      if (event.type === "task_completed") {
        const isMainView = currentViewRef.current === "main";
        const isSelectedTask = shownTaskId === event.taskId;
        const speculative = isSpeculativeTask(tasksRef.current.find((t) => t.id === event.taskId));
        if (
          !speculative &&
          !isOpenElsewhere(event.taskId) &&
          shouldTrackUnseenCompletion({ isMainView, isSelectedTask })
        ) {
          setUnseenCompletedTaskIds((prev) => addUniqueTaskId(prev, event.taskId));
        }
        const fallbackEventsForTask =
          event.taskId === shownTaskId ? capTaskEvents([...eventsRef.current, event]) : undefined;
        const outputSummary = resolveTaskOutputSummaryFromCompletionEvent(
          event,
          fallbackEventsForTask,
        );
        const primaryOutputPath = hasTaskOutputs(outputSummary)
          ? outputSummary.primaryOutputPath
          : undefined;

        if (hasTaskOutputs(outputSummary)) {
          const panelBehavior = decideCompletionPanelBehavior({
            isMainView,
            isSelectedTask,
            panelCollapsed: rightSidebarCollapsedRef.current,
          });
          // A floating panel would open over the conversation, so it only gets the badge.
          const panelFloats =
            rightPanelModeRef.current === "floating" || workbenchNavigation.current?.panelHasNoRoom;
          if (panelBehavior.autoOpenPanel && !panelFloats) {
            setRightSidebarCollapsed(false);
            if (primaryOutputPath) {
              setRightPanelHighlight({ taskId: event.taskId, path: primaryOutputPath });
            }
          } else if (panelBehavior.markUnseenOutput || panelBehavior.autoOpenPanel) {
            setUnseenOutputTaskIds((prev) => addUniqueTaskId(prev, event.taskId));
          }
        }
      } else if (event.type === "error") {
        const task = tasksRef.current.find((t) => t.id === event.taskId);
        addToast({
          type: "error",
          title: "Task Failed",
          message: task?.title || "Task encountered an error",
          taskId: event.taskId,
        });
      } else if (event.type === "follow_up_failed") {
        const task = tasksRef.current.find((t) => t.id === event.taskId);
        const fallbackMessage = task?.title || "A follow-up message failed";
        const reason = String(event.payload?.userMessage || event.payload?.error || "").trim();
        addToast({
          type: "error",
          title: "Follow-up Failed",
          message: reason ? `${fallbackMessage}: ${reason}` : fallbackMessage,
          taskId: event.taskId,
        });
      }

      // Add event to events list if it's for the selected task
      const isSelectedTask = event.taskId === shownTaskId;
      const shouldIncludeInSelectedSession = shouldIncludeTaskEventInSelectedSession({
        selectedTaskId: shownTaskId,
        event,
        tasks: tasksRef.current,
      });

      if (shouldIncludeInSelectedSession) {
        if (RENDERER_DROPPED_EVENT_TYPES.has(event.type)) {
          return;
        }
        if (RENDERER_THROTTLED_EVENT_TYPES.has(event.type)) {
          const throttleKey = `${event.taskId}:${event.type}`;
          const now = Date.now();
          const previous = noiseEventThrottleRef.current.get(throttleKey) ?? 0;
          if (now - previous < RENDERER_NOISE_THROTTLE_MS) {
            return;
          }
          noiseEventThrottleRef.current.set(throttleKey, now);
        }

        if (
          isSelectedTask &&
          taskEventTargetRef.current?.source === "local" &&
          taskEventTargetRef.current.taskId === event.taskId
        ) {
          noteRendererTaskEventsAppendDispatched([event], rendererPerfLoggingEnabled);
          const target = taskEventTargetRef.current;
          commitEventsWithStatusRef.current = selectedStatusChanged;
          try {
            const accepted = taskEventSchedulerRef.current.enqueue({
              target,
              generation: taskEventGenerationRef.current,
              event: { ...event, type: getStoredTaskEventType(rawEvent) },
            });
            if (accepted) {
              if (selectedStatusChanged) taskEventSchedulerRef.current.flush(target);
              return;
            }
          } finally {
            commitEventsWithStatusRef.current = false;
          }
        }

        const lane = classifyLiveTaskEvent(event);
        const isMilestone = lane === "immediate" || EVENT_TYPES_MILESTONE.has(event.type);
        const isBatchable =
          isSelectedTask &&
          (lane === "batchable" || lane === "coalescible" || EVENT_TYPES_BATCHABLE.has(event.type));

        const appendSelectedTaskEvents = (
          incomingEvents: TaskEvent[],
          options?: { queuedAtByEventId?: Map<string, number>; transition?: boolean },
        ) => {
          if (incomingEvents.length === 0) return;
          const queuedAtByEventId = options?.queuedAtByEventId;
          noteRendererTaskEventsAppendDispatched(incomingEvents, rendererPerfLoggingEnabled);
          const applyAppend = () => {
            setEvents((prev) => {
              noteRendererTaskEventsAppended(
                incomingEvents.map((incomingEvent) => ({
                  event: incomingEvent,
                  queuedAtMs: queuedAtByEventId?.get(incomingEvent.id),
                })),
                rendererPerfLoggingEnabled,
              );
              return appendRendererTaskEvents(prev, incomingEvents);
            });
            if (isSelectedTask) {
              const cachedTimeline = taskTimelineCacheRef.current.get(taskTimelineCacheKey);
              if (cachedTimeline) {
                const nextEvents = appendRendererTaskEvents(cachedTimeline.events, incomingEvents);
                taskTimelineCacheRef.current.set(taskTimelineCacheKey, {
                  ...cachedTimeline,
                  events: nextEvents,
                });
              }
            }
          };
          if (options?.transition) {
            startTransition(applyAppend);
          } else {
            applyAppend();
          }
        };

        const flushPendingToolEvents = (extraEvents: TaskEvent[] = []) => {
          const queuedEntries = pendingToolEventsRef.current;
          pendingToolEventsRef.current = [];
          if (pendingToolEventsFlushTimerRef.current) {
            clearTimeout(pendingToolEventsFlushTimerRef.current);
            pendingToolEventsFlushTimerRef.current = null;
          }
          if (pendingToolEventsForceFlushTimerRef.current) {
            clearTimeout(pendingToolEventsForceFlushTimerRef.current);
            pendingToolEventsForceFlushTimerRef.current = null;
          }
          const flushedEvents = queuedEntries.map((entry) => entry.event);
          const queuedAtByEventId = new Map(
            queuedEntries.map((entry) => [entry.event.id, entry.queuedAtMs] as const),
          );
          if (flushedEvents.length + extraEvents.length === 0) return;
          lastBatchableAppendAtRef.current = performance.now();
          appendSelectedTaskEvents([...flushedEvents, ...extraEvents], {
            queuedAtByEventId,
            transition: extraEvents.length === 0,
          });
        };

        const schedulePendingToolEventFlush = () => {
          if (!pendingToolEventsFlushTimerRef.current) {
            pendingToolEventsFlushTimerRef.current = setTimeout(() => {
              pendingToolEventsFlushTimerRef.current = null;
              flushPendingToolEvents();
            }, EVENT_BATCH_FLUSH_INTERVAL_MS);
          }
          if (!pendingToolEventsForceFlushTimerRef.current) {
            pendingToolEventsForceFlushTimerRef.current = setTimeout(() => {
              pendingToolEventsForceFlushTimerRef.current = null;
              flushPendingToolEvents();
            }, EVENT_BATCH_MAX_WAIT_MS);
          }
        };

        if (isMilestone) {
          flushPendingToolEvents([event]);
        } else if (isBatchable && isSelectedTask) {
          const nowMs = performance.now();
          const withinBurstWindow =
            pendingToolEventsRef.current.length > 0 ||
            nowMs - lastBatchableAppendAtRef.current <= EVENT_BATCH_BURST_WINDOW_MS;
          if (!withinBurstWindow) {
            lastBatchableAppendAtRef.current = nowMs;
            appendSelectedTaskEvents([event], { transition: true });
          } else {
            pendingToolEventsRef.current.push({ event, queuedAtMs: nowMs });
            noteRendererTaskEventQueued(event, nowMs, rendererPerfLoggingEnabled);
            if (pendingToolEventsRef.current.length >= EVENT_BATCH_MAX_EVENTS) {
              flushPendingToolEvents();
            } else {
              schedulePendingToolEventFlush();
            }
          }
        } else {
          appendSelectedTaskEvents([event]);
        }
      }

      // Capture events from dispatched child tasks for sub-agent lifecycle rows / CliAgentFrame
      if (
        !isSelectedTask &&
        isLlmUsageEvent(rawEvent) &&
        childTaskIdsRef.current.has(event.taskId)
      ) {
        setChildUsageByTaskId((prev) => accumulateTaskUsage(prev, [rawEvent]));
      }
      if (!isSelectedTask && event.type !== "llm_streaming" && event.type !== "llm_usage") {
        if (childTaskIdsRef.current.has(event.taskId)) {
          setChildEvents((prev) =>
            capTaskEvents(mergeUniqueTaskEvents(prev, [rawEvent]), MAX_RENDERER_CHILD_EVENTS),
          );
        } else if (
          event.type === "task_created" ||
          event.type === "step_started" ||
          event.type === "tool_call" ||
          event.type === "command_output" ||
          event.type === "progress_update" ||
          event.type === "assistant_message"
        ) {
          // Buffer events from unknown task IDs — they may be from a just-spawned child
          // whose task_created event hasn't been processed yet (race condition)
          pendingChildEventsRef.current.push(rawEvent);
          // Cap buffer to prevent unbounded growth from unrelated tasks
          if (pendingChildEventsRef.current.length > 500) {
            pendingChildEventsRef.current = pendingChildEventsRef.current.slice(-200);
          }
        }
      }
    });

    return () => {
      // Flush pending batched events before unsubscribe so we don't lose the last batch
      if (pendingToolEventsRef.current.length > 0) {
        const queuedEntries = pendingToolEventsRef.current;
        pendingToolEventsRef.current = [];
        if (pendingToolEventsFlushTimerRef.current) {
          clearTimeout(pendingToolEventsFlushTimerRef.current);
          pendingToolEventsFlushTimerRef.current = null;
        }
        if (pendingToolEventsForceFlushTimerRef.current) {
          clearTimeout(pendingToolEventsForceFlushTimerRef.current);
          pendingToolEventsForceFlushTimerRef.current = null;
        }
        const queuedAtByEventId = new Map(
          queuedEntries.map((entry) => [entry.event.id, entry.queuedAtMs] as const),
        );
        const queuedEvents = queuedEntries.map((entry) => entry.event);
        noteRendererTaskEventsAppendDispatched(queuedEvents, rendererPerfLoggingEnabled);
        const activeSurfaceKey = taskSurfaceStore.getActiveKey();
        const isStillActive =
          selectedTaskIdRef.current === effectSelectedTaskId &&
          activeSurfaceKey &&
          serializeTaskSurfaceKey(activeSurfaceKey) === effectTaskTimelineCacheKey;
        const cachedTimeline = taskTimelineCacheRef.current.get(effectTaskTimelineCacheKey);
        const nextCachedEvents = appendRendererTaskEvents(
          cachedTimeline?.events ?? [],
          queuedEvents,
        );
        taskTimelineCacheRef.current.set(effectTaskTimelineCacheKey, {
          taskId: effectSelectedTaskId ?? "new",
          events: nextCachedEvents,
          cursor: cachedTimeline?.cursor ?? null,
          hasMoreHistory: cachedTimeline?.hasMoreHistory ?? false,
        });
        if (isStillActive) {
          setEvents((prev) => {
            noteRendererTaskEventsAppended(
              queuedEvents.map((queuedEvent) => ({
                event: queuedEvent,
                queuedAtMs: queuedAtByEventId.get(queuedEvent.id),
              })),
              rendererPerfLoggingEnabled,
            );
            return appendRendererTaskEvents(prev, queuedEvents);
          });
        }
      }
      lastBatchableAppendAtRef.current = 0;
      if (typeof unsubscribe === "function") unsubscribe();
    };
  }, [
    rendererPerfLoggingEnabled,
    selectTaskAfterDraftFlush,
    selectedTaskId,
    scheduleBotConversationProjectionRefresh,
    taskTimelineCacheKey,
    updateBotConversationSnapshot,
  ]);

  // Load historical events when task is selected
  useEffect(() => {
    pendingToolEventsRef.current = [];
    lastBatchableAppendAtRef.current = 0;
    if (pendingToolEventsFlushTimerRef.current) {
      clearTimeout(pendingToolEventsFlushTimerRef.current);
      pendingToolEventsFlushTimerRef.current = null;
    }
    if (pendingToolEventsForceFlushTimerRef.current) {
      clearTimeout(pendingToolEventsForceFlushTimerRef.current);
      pendingToolEventsForceFlushTimerRef.current = null;
    }
    if (!selectedTaskId) {
      setEvents([]);
      setSelectedTaskTimelineHistory({
        cursor: null,
        hasMoreHistory: false,
        isLoadingMore: false,
        error: null,
      });
      return;
    }
    if (remoteTaskView) {
      setEvents(capTaskEvents(remoteTaskView.events));
      setSelectedTaskTimelineHistory({
        cursor: remoteTaskView.cursor,
        hasMoreHistory: remoteTaskView.hasMoreHistory,
        isLoadingMore: false,
        error: null,
      });
      const latestTimestamp = getLatestEventTimestamp(remoteTaskView.events);
      if (latestTimestamp > 0) {
        taskLastEventTimestampRef.current.set(selectedTaskId, latestTimestamp);
      }
      return;
    }

    // Load the initial projected timeline page from the database. The legacy
    // event history endpoint remains as a fallback for older preload bundles.
    if (!window.electronAPI?.getTaskTimelinePage && !window.electronAPI?.getTaskEvents) {
      setEvents([]);
      return;
    }

    const requestedTaskId = selectedTaskId;
    const requestedSurfaceKey = taskSurfaceStore.getActiveKey();
    const requestedSurfaceGeneration = taskSurfaceStore.getSelectionGeneration();
    let cancelled = false;
    const latestAttentionEvent = latestAttentionEventByTaskIdRef.current.get(requestedTaskId);
    const cachedTimeline = taskTimelineCacheRef.current.get(taskTimelineCacheKey);
    if (cachedTimeline) {
      setEvents(
        latestAttentionEvent
          ? capTaskEvents(
              mergeSelectedTaskTimelineEvents(requestedTaskId, cachedTimeline.events, [
                latestAttentionEvent,
              ]),
            )
          : capTaskEvents(cachedTimeline.events),
      );
      taskTimelinePageStateRef.current.set(requestedTaskId, {
        cursor: cachedTimeline.cursor,
        hasMoreHistory: cachedTimeline.hasMoreHistory,
      });
      setSelectedTaskTimelineHistory({
        cursor: cachedTimeline.cursor,
        hasMoreHistory: cachedTimeline.hasMoreHistory,
        isLoadingMore: false,
        error: null,
      });
    } else {
      setEvents(latestAttentionEvent ? [latestAttentionEvent] : []);
    }

    const loadHistoricalEvents = async () => {
      try {
        const startedAt = performance.now();
        const timelinePage = window.electronAPI.getTaskTimelinePage
          ? await window.electronAPI.getTaskTimelinePage({
              taskId: requestedTaskId,
              limit: TASK_TIMELINE_INITIAL_LIMIT,
              byteLimit: TASK_TIMELINE_INITIAL_BYTE_LIMIT,
              singleEventByteLimit: TASK_TIMELINE_SINGLE_EVENT_BYTE_LIMIT,
            })
          : null;
        const historicalEvents =
          timelinePage?.events ?? (await window.electronAPI.getTaskEvents(requestedTaskId));
        if (
          cancelled ||
          !requestedSurfaceKey ||
          !taskSurfaceStore.isCurrent(requestedSurfaceKey, requestedSurfaceGeneration)
        ) {
          return;
        }
        const receiveMs = performance.now() - startedAt;
        taskTimelinePageStateRef.current.set(requestedTaskId, {
          cursor: timelinePage?.nextCursor ?? null,
          hasMoreHistory: timelinePage?.hasMoreHistory === true,
        });
        setSelectedTaskTimelineHistory({
          cursor: timelinePage?.nextCursor ?? null,
          hasMoreHistory: timelinePage?.hasMoreHistory === true,
          isLoadingMore: false,
          error: null,
        });
        if (timelinePage) {
          const cachedBeforeHistory = taskTimelineCacheRef.current.get(taskTimelineCacheKey);
          taskTimelineCacheRef.current.set(taskTimelineCacheKey, {
            taskId: requestedTaskId,
            events: mergeSelectedTaskTimelineEvents(
              requestedTaskId,
              cachedBeforeHistory?.events ?? [],
              historicalEvents,
            ),
            cursor: timelinePage.nextCursor,
            hasMoreHistory: timelinePage.hasMoreHistory,
          });
        }
        taskSurfaceStore.setTimeline(
          requestedSurfaceKey,
          {
            events: historicalEvents,
            cursor: timelinePage?.nextCursor ?? null,
            hasMoreHistory: timelinePage?.hasMoreHistory === true,
            replace: true,
          },
          requestedSurfaceGeneration,
        );
        recordRendererPerfSample(
          "task-switch.timeline_receive_ms",
          receiveMs,
          rendererPerfLoggingEnabled,
        );
        const switchStartedAt = taskSwitchStartedAtRef.current.get(requestedTaskId);
        if (switchStartedAt != null) {
          recordRendererPerfSample(
            "task-switch.timeline_data_received_ms",
            performance.now() - switchStartedAt,
            rendererPerfLoggingEnabled,
          );
        }
        markRendererPerfEvent("timeline_data_received", rendererPerfLoggingEnabled, {
          taskId: requestedTaskId,
          switchId: taskSwitchIdByTaskIdRef.current.get(requestedTaskId),
          eventCount: historicalEvents.length,
          payloadBytes: timelinePage?.summary.payloadBytes,
          serializedPayloadBytes:
            timelinePage || !rendererPerfLoggingEnabled
              ? undefined
              : new Blob([JSON.stringify(historicalEvents)]).size,
          truncatedEventCount: timelinePage?.summary.truncatedEventCount,
          hasMoreHistory: timelinePage?.hasMoreHistory,
          receiveMs: Number(receiveMs.toFixed(1)),
        });
        startTransition(() => {
          if (!taskSurfaceStore.isCurrent(requestedSurfaceKey, requestedSurfaceGeneration)) return;
          setEvents((prev) =>
            capTaskEvents(mergeSelectedTaskTimelineEvents(requestedTaskId, prev, historicalEvents)),
          );
        });
        const latestTimestamp = getLatestEventTimestamp(historicalEvents);
        if (latestTimestamp > 0) {
          taskLastEventTimestampRef.current.set(requestedTaskId, latestTimestamp);
        }
      } catch (error) {
        if (
          cancelled ||
          !requestedSurfaceKey ||
          !taskSurfaceStore.isCurrent(requestedSurfaceKey, requestedSurfaceGeneration)
        ) {
          return;
        }
        console.error("Failed to load historical events:", error);
        setEvents([]);
      }
    };

    void loadHistoricalEvents();
    return () => {
      cancelled = true;
    };
  }, [
    mergeSelectedTaskTimelineEvents,
    rendererPerfLoggingEnabled,
    selectedTaskId,
    remoteTaskView,
    taskTimelineCacheKey,
  ]);

  const handleReleaseTaskEventDetail = useCallback((eventId: string, taskId: string) => {
    const normalizedEventId = typeof eventId === "string" ? eventId.trim() : "";
    const normalizedTaskId = typeof taskId === "string" ? taskId.trim() : "";
    if (!normalizedTaskId || !normalizedEventId) return;
    const cacheKey = buildTaskEventDetailCacheKey({
      deviceId: remoteTaskViewRef.current?.deviceId,
      taskId: normalizedTaskId,
      eventId: normalizedEventId,
    });
    const preview = eventDetailPreviewRef.current.get(cacheKey);
    eventDetailCacheRef.current.delete(cacheKey);
    eventDetailPreviewRef.current.delete(cacheKey);
    if (!preview) return;
    setEvents((current) =>
      current.map((event) => (eventMatchesDetailId(event, normalizedEventId) ? preview : event)),
    );
  }, []);

  const handleLoadTaskEventDetail = useCallback(async (eventId: string, taskId: string) => {
    const normalizedEventId = typeof eventId === "string" ? eventId.trim() : "";
    const normalizedTaskId = typeof taskId === "string" ? taskId.trim() : "";
    const requestedDeviceId = remoteTaskViewRef.current?.deviceId ?? null;
    const cacheKey = buildTaskEventDetailCacheKey({
      deviceId: requestedDeviceId,
      taskId: normalizedTaskId,
      eventId: normalizedEventId,
    });
    if (!normalizedTaskId || !normalizedEventId || eventDetailInFlightRef.current.has(cacheKey))
      return;
    if (!requestedDeviceId && !window.electronAPI?.getTaskEventDetail) return;
    const missingUntil = eventDetailMissingUntilRef.current.get(cacheKey);
    if (missingUntil && missingUntil > Date.now()) return;
    if (missingUntil) eventDetailMissingUntilRef.current.delete(cacheKey);
    const cachedEvent = eventDetailCacheRef.current.get(cacheKey);
    if (cachedEvent) {
      setEvents((current) =>
        current.map((event) =>
          eventMatchesDetailId(event, normalizedEventId) ? cachedEvent : event,
        ),
      );
      return;
    }
    eventDetailInFlightRef.current.add(cacheKey);
    try {
      let detail: TaskEventDetailResult | undefined;
      if (requestedDeviceId) {
        const result = await window.electronAPI?.deviceProxyRequest?.({
          deviceId: requestedDeviceId,
          method: "task.eventDetail",
          params: { taskId: normalizedTaskId, eventId: normalizedEventId },
        });
        detail = result?.payload as TaskEventDetailResult | undefined;
      } else {
        detail = await window.electronAPI.getTaskEventDetail({
          taskId: normalizedTaskId,
          eventId: normalizedEventId,
        });
      }
      const currentRemoteView = remoteTaskViewRef.current;
      if (
        selectedTaskIdRef.current !== normalizedTaskId ||
        (requestedDeviceId
          ? currentRemoteView?.deviceId !== requestedDeviceId ||
            currentRemoteView.task.id !== normalizedTaskId
          : Boolean(currentRemoteView))
      ) {
        return;
      }
      const detailedEvent = detail?.event;
      if (!detailedEvent) {
        const missing = eventDetailMissingUntilRef.current;
        missing.set(cacheKey, Date.now() + EVENT_DETAIL_NEGATIVE_CACHE_MS);
        while (missing.size > MAX_EVENT_DETAIL_NEGATIVE_CACHE_ENTRIES) {
          const oldestKey = missing.keys().next().value;
          if (!oldestKey) break;
          missing.delete(oldestKey);
        }
        return;
      }
      eventDetailMissingUntilRef.current.delete(cacheKey);

      const previousPreviews = [...eventDetailPreviewRef.current.values()];
      eventDetailPreviewRef.current.clear();
      eventDetailCacheRef.current.clear();
      const currentPreview = eventsRef.current.find((event) =>
        eventMatchesDetailId(event, normalizedEventId),
      );
      if (currentPreview) eventDetailPreviewRef.current.set(cacheKey, currentPreview);
      if (estimateTaskEventPayloadBytes(detailedEvent) <= TASK_EVENT_DETAIL_CACHE_BYTE_LIMIT) {
        eventDetailCacheRef.current.set(cacheKey, detailedEvent);
      }
      setEvents((current) =>
        current.map((event) => {
          const restoredPreview = previousPreviews.find((preview) =>
            eventMatchesDetailId(event, preview.eventId || preview.id),
          );
          if (restoredPreview) return restoredPreview;
          return eventMatchesDetailId(event, normalizedEventId) ? detailedEvent : event;
        }),
      );
    } catch (error) {
      console.error("Failed to load event detail:", error);
    } finally {
      eventDetailInFlightRef.current.delete(cacheKey);
    }
  }, []);

  const handleLoadMoreTaskTimelineHistory = useCallback(
    async (options?: { loadAll?: boolean }) => {
      if (timelineHistoryLoadInFlightRef.current) return;
      const taskId = selectedTaskIdRef.current;
      const initialState = remoteTaskView
        ? {
            cursor: remoteTaskView.cursor,
            hasMoreHistory: remoteTaskView.hasMoreHistory,
          }
        : taskId
          ? taskTimelinePageStateRef.current.get(taskId)
          : null;
      if (!taskId || !initialState?.hasMoreHistory || !initialState.cursor) return;
      if (!remoteTaskView && !window.electronAPI?.getTaskTimelinePage) return;
      const requestedRemoteDeviceId = remoteTaskView?.deviceId ?? null;
      // The history control expands everything in one click; the scroll-triggered
      // prefetch keeps pulling a single page at a time.
      const loadAll = options?.loadAll === true;
      timelineHistoryLoadInFlightRef.current = true;
      setSelectedTaskTimelineHistory((current) => ({
        ...current,
        isLoadingMore: true,
        error: null,
      }));

      const isStaleSelection = () => {
        const currentRemoteView = remoteTaskViewRef.current;
        return (
          selectedTaskIdRef.current !== taskId ||
          (requestedRemoteDeviceId
            ? currentRemoteView?.deviceId !== requestedRemoteDeviceId ||
              currentRemoteView.task.id !== taskId
            : Boolean(currentRemoteView))
        );
      };

      let cursor: TaskTimelinePageCursor | null = initialState.cursor;
      let pagesLoaded = 0;
      let loadedEventCount = 0;
      let loadedPayloadBytes = 0;

      try {
        while (cursor) {
          let timelinePage: TaskTimelinePageResult;
          if (remoteTaskView) {
            const result = await window.electronAPI?.deviceProxyRequest?.({
              deviceId: remoteTaskView.deviceId,
              method: "task.timelinePage",
              params: {
                taskId,
                cursor,
                limit: TASK_TIMELINE_HISTORY_LIMIT,
                byteLimit: TASK_TIMELINE_HISTORY_BYTE_LIMIT,
                singleEventByteLimit: TASK_TIMELINE_SINGLE_EVENT_BYTE_LIMIT,
              },
            });
            timelinePage = result?.payload as TaskTimelinePageResult;
            if (!timelinePage?.events) throw new Error("Remote timeline page was unavailable.");
          } else {
            timelinePage = await window.electronAPI.getTaskTimelinePage({
              taskId,
              cursor,
              limit: TASK_TIMELINE_HISTORY_LIMIT,
              byteLimit: TASK_TIMELINE_HISTORY_BYTE_LIMIT,
              singleEventByteLimit: TASK_TIMELINE_SINGLE_EVENT_BYTE_LIMIT,
            });
          }
          if (isStaleSelection()) return;

          pagesLoaded += 1;
          loadedEventCount += timelinePage.events.length;
          loadedPayloadBytes += timelinePage.summary.payloadBytes;

          const nextCursor = timelinePage.hasMoreHistory ? timelinePage.nextCursor : null;
          // Stop once the renderer's retention budget is spent: paging further would
          // only evict the events we just prepended.
          const budgetExhausted =
            pagesLoaded >= TIMELINE_HISTORY_LOAD_ALL_MAX_PAGES ||
            loadedEventCount >= MAX_TIMELINE_HISTORY_EVENTS ||
            loadedPayloadBytes >= MAX_TIMELINE_HISTORY_PAYLOAD_BYTES;
          const willContinue = loadAll && Boolean(nextCursor) && !budgetExhausted;

          if (remoteTaskView) {
            setRemoteTaskView((current) =>
              current && current.deviceId === remoteTaskView.deviceId && current.task.id === taskId
                ? {
                    ...current,
                    events: capTaskEventsPreservingIncoming(
                      mergeSelectedTaskTimelineEvents(taskId, current.events, timelinePage.events),
                      timelinePage.events,
                    ),
                    cursor: timelinePage.nextCursor,
                    hasMoreHistory: timelinePage.hasMoreHistory,
                  }
                : current,
            );
          } else {
            taskTimelinePageStateRef.current.set(taskId, {
              cursor: timelinePage.nextCursor,
              hasMoreHistory: timelinePage.hasMoreHistory,
            });
          }
          setSelectedTaskTimelineHistory({
            cursor: timelinePage.nextCursor,
            hasMoreHistory: timelinePage.hasMoreHistory,
            isLoadingMore: willContinue,
            error: null,
          });
          setEvents((prev) => {
            const merged = mergeSelectedTaskTimelineEvents(taskId, prev, timelinePage.events);
            const nextEvents = capTaskEventsPreservingIncoming(merged, timelinePage.events);
            if (!remoteTaskView) {
              taskTimelineCacheRef.current.set(taskTimelineCacheKey, {
                taskId,
                events: nextEvents,
                cursor: timelinePage.nextCursor,
                hasMoreHistory: timelinePage.hasMoreHistory,
              });
            }
            return nextEvents;
          });
          markRendererPerfEvent("timeline_history_page_received", rendererPerfLoggingEnabled, {
            taskId,
            eventCount: timelinePage.events.length,
            hasMoreHistory: timelinePage.hasMoreHistory,
            payloadBytes: timelinePage.summary.payloadBytes,
            truncatedEventCount: timelinePage.summary.truncatedEventCount,
          });

          if (!willContinue) break;
          cursor = nextCursor;
          // Yield so the freshly prepended rows paint before the next page lands.
          await new Promise((resolve) => setTimeout(resolve, 0));
          if (isStaleSelection()) return;
        }
      } catch (error) {
        console.error("Failed to load older timeline history:", error);
        if (isStaleSelection()) return;
        setSelectedTaskTimelineHistory((current) => ({
          ...current,
          isLoadingMore: false,
          error:
            error instanceof Error && error.message.trim()
              ? error.message
              : "Failed to load earlier history.",
        }));
      } finally {
        timelineHistoryLoadInFlightRef.current = false;
      }
    },
    [
      capTaskEventsPreservingIncoming,
      mergeSelectedTaskTimelineEvents,
      remoteTaskView,
      rendererPerfLoggingEnabled,
    ],
  );

  // Reconcile stale executing/interrupted task state if event delivery falls behind.
  useEffect(() => {
    if (!selectedTaskId || !window.electronAPI?.getTask) return;
    if (remoteTaskView) return;

    const currentTask = tasksRef.current.find((t) => t.id === selectedTaskId);
    if (!currentTask || isTerminalTaskStatus(currentTask.status)) return;

    let cancelled = false;

    const reconcileStaleSelectedTask = async () => {
      if (staleTaskReconcileInFlightRef.current) return;

      const taskId = selectedTaskIdRef.current;
      if (!taskId) return;

      const currentTask = tasksRef.current.find((t) => t.id === taskId);
      if (!currentTask || !isTaskPossiblyRunning(currentTask.status)) return;

      const lastEventTs = taskLastEventTimestampRef.current.get(taskId) ?? 0;
      if (lastEventTs > 0 && Date.now() - lastEventTs < STALE_TASK_RECONCILE_IDLE_WINDOW_MS) {
        return;
      }

      staleTaskReconcileInFlightRef.current = true;
      try {
        const canonicalTask = await reconcileTaskFromCanonical(taskId, {
          refreshEventsWhenTerminal: true,
        });
        if (cancelled || !canonicalTask || canonicalTask.id !== taskId) return;
      } catch (error) {
        console.error("Failed to reconcile stale task status:", error);
      } finally {
        staleTaskReconcileInFlightRef.current = false;
      }
    };

    void reconcileStaleSelectedTask();
    const timer = window.setInterval(() => {
      void reconcileStaleSelectedTask();
    }, STALE_TASK_RECONCILE_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [selectedTaskId, remoteTaskView, reconcileTaskFromCanonical]);

  // Queue updates are authoritative about whether a task is still running.
  // If the selected task disappears from the running set, reconcile it now
  // so collaborative panels do not keep showing a stale spinner.
  useEffect(() => {
    if (!selectedTaskId || !queueStatus || remoteTaskView) return;

    const currentTask = tasksRef.current.find((t) => t.id === selectedTaskId);
    if (!currentTask || !isTaskPossiblyRunning(currentTask.status)) return;
    if (queueStatus.runningTaskIds.includes(selectedTaskId)) return;
    if (staleTaskReconcileInFlightRef.current) return;

    let cancelled = false;
    staleTaskReconcileInFlightRef.current = true;

    void (async () => {
      try {
        await reconcileTaskFromCanonical(selectedTaskId, {
          refreshEventsWhenTerminal: true,
        });
      } catch (error) {
        if (!cancelled) {
          console.error("Failed to reconcile selected task after queue completion:", error);
        }
      } finally {
        staleTaskReconcileInFlightRef.current = false;
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [queueStatus, remoteTaskView, reconcileTaskFromCanonical, selectedTaskId]);

  // Load historical events from dispatched child tasks
  useEffect(() => {
    if (childTasks.length === 0) {
      setChildEvents([]);
      setChildUsageByTaskId(EMPTY_TASK_USAGE_TOTALS);
      return;
    }
    if (remoteTaskView) {
      setChildEvents([]);
      setChildUsageByTaskId(EMPTY_TASK_USAGE_TOTALS);
      return;
    }
    if (!window.electronAPI?.getTaskEvents) return;
    // A load still running for a previous parent must not overwrite the new parent's events.
    let cancelled = false;

    const loadChildHistoricalEvents = async () => {
      try {
        const allEvents: TaskEvent[] = [];
        for (const child of childTasks) {
          const evts = await window.electronAPI.getTaskEvents(child.id);
          if (cancelled) return;
          allEvents.push(...evts);
        }
        allEvents.sort((a, b) => a.timestamp - b.timestamp);
        const childTaskIds = childTasks.map((child) => child.id);
        // Fold usage in before capping: the cap drops older usage events.
        setChildUsageByTaskId((prev) =>
          accumulateTaskUsage(retainTaskUsage(prev, childTaskIds), allEvents),
        );
        setChildEvents(
          capTaskEvents(mergeUniqueTaskEvents([], allEvents), MAX_RENDERER_CHILD_EVENTS),
        );
      } catch (error) {
        if (!cancelled) console.error("Failed to load child task events:", error);
      }
    };

    loadChildHistoricalEvents();

    // Periodically re-fetch events while any child task is still executing
    // to catch events missed during the initial race window
    const hasExecutingChildren = childTasks.some(
      (t) => t.status === "executing" || t.status === "planning",
    );
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    if (hasExecutingChildren) {
      pollTimer = setInterval(() => {
        const currentChildren = tasksRef.current.filter(
          (t) => t.parentTaskId === selectedTaskIdRef.current && t.agentType === "sub",
        );
        if (!currentChildren.some((t) => t.status === "executing" || t.status === "planning")) {
          if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
          return;
        }
        loadChildHistoricalEvents();
      }, 15_000);
    }

    return () => {
      cancelled = true;
      if (pollTimer) clearInterval(pollTimer);
    };
    // Re-load when child tasks change (new children appear)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [childTasks.map((c) => `${c.id}:${c.status}`).join(","), remoteTaskView, selectedTaskId]);

  // Keep startup light: load the first sidebar page, then page in more sessions
  // only when the user scrolls. The sidebar-prioritized DB order keeps pinned
  // and active sessions visible even if they are older than the recent page.
  const INITIAL_TASK_LOAD = 60;
  const TASK_LOAD_MORE = 80;
  const TASK_PAGE_LOOKAHEAD = 1;
  const MAIN_SIDEBAR_EXCLUDED_TASK_SOURCES: Array<NonNullable<Task["source"]>> = [
    "managed_agent_panel",
    "side_chat",
  ];

  // Refs let loadMoreTasks read current state without being in its dep array
  // (avoids re-creating the callback — and re-subscribing the scroll listener
  // — every time hasMoreTasks or offset changes).
  const taskOffsetRef = useRef(0);
  const isLoadingMoreRef = useRef(false);
  const hasMoreTasksRef = useRef(false);
  const sidebarTaskCursorRef = useRef<{
    id: string;
    pinned?: boolean;
    status?: Task["status"];
    updatedAt?: number;
    createdAt?: number;
  } | null>(null);

  const toSidebarTaskCursor = useCallback((task: Task | undefined) => {
    if (!task?.id) return null;
    return {
      id: task.id,
      pinned: task.pinned,
      status: task.status,
      updatedAt: task.updatedAt,
      createdAt: task.createdAt,
    };
  }, []);

  // Project groups show their own folder's sessions. The global page is shared
  // by every folder, so a project whose sessions are older than other work can
  // have none of them there; load each project's newest sessions directly.
  const SIDEBAR_PROJECT_TASK_LOAD = 100;
  const sidebarProjectWorkspaceIdsRef = useRef<string[]>([]);
  // Bumped by every full reload so a slower project fetch cannot re-add a
  // session that reload just dropped (archived, deleted).
  const sidebarListGenerationRef = useRef(0);
  const sidebarReloadRef = useRef<Promise<void>>(Promise.resolve());
  const fetchSidebarProjectTasks = useCallback(
    async (workspaceIds: readonly string[]): Promise<Task[]> => {
      // The browser host already lists only its selected folder.
      const listSidebarTasks = window.electronAPI?.listSidebarTasks;
      if (isBrowserHost || !listSidebarTasks || workspaceIds.length === 0) return [];
      const pages = await Promise.allSettled(
        workspaceIds.map((workspaceId) =>
          listSidebarTasks({
            limit: SIDEBAR_PROJECT_TASK_LOAD,
            offset: 0,
            prioritizeSidebar: true,
            excludeBotConversations: true,
            excludeSources: MAIN_SIDEBAR_EXCLUDED_TASK_SOURCES,
            workspaceId,
          }),
        ),
      );
      const loaded: Task[] = [];
      pages.forEach((result, index) => {
        if (result.status === "rejected") {
          console.error("Failed to load project sessions:", result.reason);
          return;
        }
        const workspaceId = workspaceIds[index];
        loaded.push(...(result.value as Task[]).filter((task) => task.workspaceId === workspaceId));
      });
      return loaded;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isBrowserHost],
  );

  const loadTasks = useCallback(async () => {
    setIsInitialTaskListLoading(true);
    const listSidebarTasks = window.electronAPI?.listSidebarTasks ?? window.electronAPI?.listTasks;
    if (!listSidebarTasks) {
      setTasks([]);
      setHasMoreTasks(false);
      hasMoreTasksRef.current = false;
      setIsInitialTaskListLoading(false);
      return;
    }
    const generation = ++sidebarListGenerationRef.current;
    // Project pages load alongside the global page and replace together, so a
    // refresh drops archived project sessions without emptying the groups.
    const projectTasksPromise = fetchSidebarProjectTasks(sidebarProjectWorkspaceIdsRef.current);
    let settleReload = () => {};
    sidebarReloadRef.current = new Promise<void>((resolve) => {
      settleReload = resolve;
    });
    try {
      const reloadLimit = getSidebarReloadLimit(
        taskOffsetRef.current,
        INITIAL_TASK_LOAD,
        TASK_LOAD_MORE,
      );
      const startedAt = performance.now();
      markRendererPerfEvent("sidebar_request_start", rendererPerfLoggingEnabled, {
        limit: reloadLimit + TASK_PAGE_LOOKAHEAD,
        offset: 0,
      });
      const loadedTaskPage = await listSidebarTasks({
        limit: reloadLimit + TASK_PAGE_LOOKAHEAD,
        offset: 0,
        prioritizeSidebar: true,
        excludeBotConversations: true,
        excludeSources: MAIN_SIDEBAR_EXCLUDED_TASK_SOURCES,
      });
      const receiveMs = performance.now() - startedAt;
      recordRendererPerfSample("sidebar.data_receive_ms", receiveMs, rendererPerfLoggingEnabled);
      markRendererPerfEvent("sidebar_data_received", rendererPerfLoggingEnabled, {
        rowCount: loadedTaskPage.length,
        receiveMs: Number(receiveMs.toFixed(1)),
      });
      const loadedTasks = loadedTaskPage.slice(0, reloadLimit);
      const projectTasks = await projectTasksPromise;
      if (sidebarListGenerationRef.current !== generation) return;
      const loadedTaskIds = new Set(loadedTasks.map((task) => task.id));
      const pageTasks = [
        ...loadedTasks,
        ...projectTasks.filter((task) => !loadedTaskIds.has(task.id)),
      ];
      for (const task of pageTasks) loadedTaskIds.add(task.id);
      // Preserve a task that was created while this sidebar request was in
      // flight. The daemon emits task_created before the createTask IPC
      // promise resolves, so the query can legitimately return a page from
      // just before the new row was visible.
      const inFlightTasks = tasksRef.current.filter(
        (task) =>
          !loadedTaskIds.has(task.id) &&
          (task.id === selectedTaskIdRef.current || isTaskPossiblyRunning(task.status)),
      );
      const loadedTasksWithInFlight =
        inFlightTasks.length > 0 ? [...pageTasks, ...inFlightTasks] : pageTasks;
      setTasks((prev) =>
        mergeSidebarInitialPageWithSelectedTask(
          prev,
          loadedTasksWithInFlight,
          selectedTaskIdRef.current,
        ),
      );
      const more = loadedTaskPage.length > reloadLimit;
      setHasMoreTasks(more);
      hasMoreTasksRef.current = more;
      taskOffsetRef.current = loadedTasks.length;
      sidebarTaskCursorRef.current = toSidebarTaskCursor(loadedTasks.at(-1));
    } catch (error) {
      console.error("Failed to load tasks:", error);
    } finally {
      settleReload();
      // A superseded reload leaves the flag to the newer one.
      if (sidebarListGenerationRef.current === generation) setIsInitialTaskListLoading(false);
    }
  }, [fetchSidebarProjectTasks, rendererPerfLoggingEnabled, toSidebarTaskCursor]);

  const handleSidebarProjectWorkspaceIdsChange = useCallback(
    (workspaceIds: string[]) => {
      const previous = sidebarProjectWorkspaceIdsRef.current;
      sidebarProjectWorkspaceIdsRef.current = workspaceIds;
      const next = new Set(workspaceIds);
      // A removed project's loaded sessions would otherwise spill into
      // Recents; reload so only the global page keeps any of them.
      if (previous.some((id) => !next.has(id))) {
        void loadTasks();
        return;
      }
      const previousIds = new Set(previous);
      const added = workspaceIds.filter((id) => !previousIds.has(id));
      if (added.length === 0) return;
      const generation = sidebarListGenerationRef.current;
      void fetchSidebarProjectTasks(added).then((loaded) => {
        if (loaded.length === 0 || sidebarListGenerationRef.current !== generation) return;
        setTasks((prev) => appendSidebarTaskPage(prev, loaded));
      });
    },
    [fetchSidebarProjectTasks, loadTasks],
  );

  // Removing a folder deletes its sessions in main; reload the sidebar's list.
  useEffect(() => {
    const reload = () => void loadTasks();
    window.addEventListener("cowork:tasks-removed", reload);
    return () => window.removeEventListener("cowork:tasks-removed", reload);
  }, [loadTasks]);

  const loadBotConversations = useCallback(async () => {
    const workspaceId = currentWorkspace?.id;
    if (!workspaceId) {
      setBotConversationTasks([]);
      setBotConversationProjections({});
      setIsLoadingBotConversations(false);
      return;
    }
    setIsLoadingBotConversations(true);
    try {
      const api = window.electronAPI;
      if (!api) {
        setBotConversationTasks([]);
        setBotConversationProjections({});
        return;
      }
      const includeAllWorkspaces = isTempWorkspaceId(workspaceId);
      const loaded = api?.listBotConversations
        ? await api.listBotConversations({
            workspaceId,
            includeAllWorkspaces,
            includeArchivedSessions: true,
            limit: 500,
            offset: 0,
          })
        : await api.listTasks({ limit: 500, offset: 0, includeArchivedSessions: true });
      const filtered = (loaded as Task[]).filter(
        (task) =>
          (includeAllWorkspaces || task.workspaceId === workspaceId) &&
          task.agentConfig?.botConversation === true &&
          task.source !== "side_chat",
      );
      const rosterProjections = await loadBotConversationRosterProjections(filtered);
      const roleIds = Array.from(
        new Set(filtered.map((task) => task.assignedAgentRoleId).filter(Boolean) as string[]),
      );
      await Promise.all(roleIds.map((roleId) => getBotNotificationPolicy(roleId)));
      setBotConversationProjections(rosterProjections);
      setBotConversationTasks((previous) => {
        const byId = new Map(filtered.map((task) => [task.id, task]));
        // Preserve a just-created/selected transcript if a refresh races the
        // insert event and returns the previous snapshot.
        for (const task of previous) {
          if (!byId.has(task.id) && (includeAllWorkspaces || task.workspaceId === workspaceId)) {
            byId.set(task.id, task);
          }
        }
        return Array.from(byId.values()).sort(
          (a, b) =>
            (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt) ||
            b.createdAt - a.createdAt,
        );
      });
    } catch (error) {
      console.error("Failed to load bot conversations:", error);
    } finally {
      setIsLoadingBotConversations(false);
    }
  }, [currentWorkspace?.id, getBotNotificationPolicy, loadBotConversationRosterProjections]);

  const refreshTaskLists = useCallback(async () => {
    await Promise.allSettled([loadTasks(), loadBotConversations()]);
  }, [loadBotConversations, loadTasks]);

  const loadMoreTasks = useCallback(async () => {
    const listSidebarTasks = window.electronAPI?.listSidebarTasks ?? window.electronAPI?.listTasks;
    if (!listSidebarTasks || isLoadingMoreRef.current || !hasMoreTasksRef.current) {
      return;
    }
    isLoadingMoreRef.current = true;
    setIsLoadingMoreTasks(true);
    try {
      let offset: number;
      let moreTaskPage: Task[];
      let generation: number;
      // A reload decides where the list ends, so continue from there: wait for one under way,
      // and ask again when one started while this page loaded.
      do {
        await sidebarReloadRef.current;
        if (!hasMoreTasksRef.current) return;
        generation = sidebarListGenerationRef.current;
        offset = taskOffsetRef.current;
        const cursor = sidebarTaskCursorRef.current;
        moreTaskPage = await listSidebarTasks({
          limit: TASK_LOAD_MORE + TASK_PAGE_LOOKAHEAD,
          offset: cursor ? undefined : offset,
          cursor: cursor ?? undefined,
          prioritizeSidebar: true,
          excludeBotConversations: true,
          excludeSources: MAIN_SIDEBAR_EXCLUDED_TASK_SOURCES,
        });
      } while (sidebarListGenerationRef.current !== generation);
      const moreTasks = moreTaskPage.slice(0, TASK_LOAD_MORE);
      if (moreTasks.length > 0) {
        setTasks((prev) => appendSidebarTaskPage(prev, moreTasks));
        taskOffsetRef.current = offset + moreTasks.length;
        sidebarTaskCursorRef.current = toSidebarTaskCursor(moreTasks.at(-1));
      }
      const more = moreTaskPage.length > TASK_LOAD_MORE;
      setHasMoreTasks(more);
      hasMoreTasksRef.current = more;
    } catch (error) {
      console.error("Failed to load more tasks:", error);
    } finally {
      isLoadingMoreRef.current = false;
      setIsLoadingMoreTasks(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  remoteSessionsChangedRef.current = (change) => {
    const belongs = (task: Task) => {
      if (task.agentConfig?.botConversation === true) return false;
      if (task.source && MAIN_SIDEBAR_EXCLUDED_TASK_SOURCES.includes(task.source)) return false;
      // Older ones than the loaded page come as the person scrolls.
      const end = hasMoreTasksRef.current ? sidebarTaskCursorRef.current : null;
      return !end || (task.updatedAt || task.createdAt) >= (end.updatedAt || end.createdAt || 0);
    };
    const finished = newlyFinishedSessions(tasksRef.current, change.tasks).filter(
      (id) => currentViewRef.current !== "main" || listedTaskIdRef.current !== id,
    );
    if (finished.length > 0) {
      setUnseenCompletedTaskIds((prev) => finished.reduce(addUniqueTaskId, prev));
    }
    const apply = () => setTasks((prev) => applyRemoteSessions(prev, change, belongs));
    apply();
    // A page that was being read when this arrived can still hold the older rows.
    void sidebarReloadRef.current.then(apply);
  };

  // Restore the last task for each workspace only after the initial sidebar
  // page has settled.  The task may be outside that page, so hydrate it via
  // the point lookup without making the sidebar load unbounded.
  useEffect(() => {
    if (ownSessionId || !currentWorkspace || remoteTaskView || isInitialTaskListLoading) return;
    const workspaceId = currentWorkspace.id;
    if (restoredSelectionWorkspaceRef.current === workspaceId) return;
    restoredSelectionWorkspaceRef.current = workspaceId;

    // Clicking a session in another workspace switches to that workspace,
    // which lands here; the clicked session wins over the saved one. Checked
    // again in restore() for clicks made while the lookup below is in flight.
    const selectionAlreadyRequested = () =>
      selectionRequestOverridesRestore(requestedTaskIdRef.current, tasksRef.current, workspaceId);

    const persistedTaskId = readPersistedSelectedTaskId(workspaceId);
    if (!persistedTaskId || selectionAlreadyRequested()) {
      selectionRestorationSettledWorkspaceRef.current = workspaceId;
      return;
    }

    const restore = (task: Task | null | undefined): boolean => {
      if (selectionAlreadyRequested()) return false;
      if (!canRestoreSelectedTask(task, workspaceId)) {
        persistSelectedTaskId(workspaceId, null);
        return false;
      }
      setTasks((prev) => upsertTaskPreservingIdentity(prev, task!, { prependIfMissing: true }));
      void selectTaskAfterDraftFlush(task!.id);
      setCurrentView("main");
      return true;
    };

    const candidate = tasksRef.current.find((task) => task.id === persistedTaskId);
    if (candidate) {
      restore(candidate);
      selectionRestorationSettledWorkspaceRef.current = workspaceId;
      return;
    }
    if (!window.electronAPI?.getTask) {
      persistSelectedTaskId(workspaceId, null);
      selectionRestorationSettledWorkspaceRef.current = workspaceId;
      return;
    }

    let cancelled = false;
    let settled = false;
    void window.electronAPI
      .getTask(persistedTaskId)
      .then((task: Task | null) => {
        if (!cancelled) {
          settled = true;
          selectionRestorationSettledWorkspaceRef.current = workspaceId;
          restore(task);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          settled = true;
          selectionRestorationSettledWorkspaceRef.current = workspaceId;
          // A transient IPC/database failure must not discard the only durable
          // pointer to the user's last task.  A null result or workspace
          // mismatch is definitive and is cleared above; errors are retried
          // on the next app/workspace initialization instead.
          console.error("Failed to restore selected task:", error);
        }
      });

    return () => {
      cancelled = true;
      if (!settled && restoredSelectionWorkspaceRef.current === workspaceId) {
        restoredSelectionWorkspaceRef.current = null;
        selectionRestorationSettledWorkspaceRef.current = null;
      }
    };
  }, [currentWorkspace?.id, isInitialTaskListLoading, remoteTaskView, selectTaskAfterDraftFlush]);

  useEffect(() => {
    // Do not erase the persisted selection while the initial sidebar page is
    // still settling.  Restoration runs after that load and needs the value
    // that was written by the previous renderer session.
    if (
      ownSessionId ||
      !currentWorkspace ||
      remoteTaskView ||
      isInitialTaskListLoading ||
      selectionRestorationSettledWorkspaceRef.current !== currentWorkspace.id
    ) {
      return;
    }
    persistSelectedTaskId(currentWorkspace.id, selectedTaskId);
  }, [currentWorkspace?.id, isInitialTaskListLoading, remoteTaskView, selectedTaskId]);

  const handleSelectWorkspace = useCallback(
    async (workspace: Workspace) => {
      if (workspace.id !== currentWorkspaceRef.current?.id && !canLeaveWorkbench()) return;
      if (selectedTaskId && !remoteTaskView && window.electronAPI?.updateTaskWorkspace) {
        try {
          const updatedTask = (await window.electronAPI.updateTaskWorkspace(
            selectedTaskId,
            workspace.id,
          )) as Task | undefined;
          setTasks((prev) =>
            updateTaskPreservingIdentity(prev, selectedTaskId, (task) =>
              mergeTaskPreservingIdentity(task, updatedTask ?? { workspaceId: workspace.id }),
            ),
          );
        } catch (error) {
          console.error("Failed to update task workspace:", error);
          addToast({
            type: "error",
            title: "Workspace Error",
            message:
              error instanceof Error
                ? error.message
                : "Could not apply the workspace to this chat.",
          });
          return;
        }
      }

      // An unsent new-session draft follows the folder. Left behind, it would
      // reappear in the old (often scratch) workspace, e.g. on next launch.
      const previousWorkspaceId = (currentWorkspaceRef.current ?? currentWorkspace)?.id;
      if (!selectedTaskId && !remoteTaskView && previousWorkspaceId) {
        try {
          await composerDraftStore.carry(
            { scope: "local", workspaceId: previousWorkspaceId, taskId: null, surface: "main" },
            { scope: "local", workspaceId: workspace.id, taskId: null, surface: "main" },
          );
          // Best effort: a kept draft that can't move stays with the folder it was kept in.
          await composerDraftStore
            .carryKept(
              { scope: "local", workspaceId: previousWorkspaceId, taskId: null },
              { scope: "local", workspaceId: workspace.id, taskId: null },
            )
            .catch(() => undefined);
        } catch {
          addToast({
            type: "error",
            title: "Couldn't move the draft",
            message: "Your draft is still in this workspace. Try choosing the folder again.",
          });
          return;
        }
      }

      // Restoring a folder's last task is for app startup. Choosing a folder
      // from the composer keeps the current view: a new session stays new and
      // a moved task stays selected, and that folder's pointer tracks it.
      restoredSelectionWorkspaceRef.current = workspace.id;
      selectionRestorationSettledWorkspaceRef.current = workspace.id;
      setCurrentWorkspace(workspace);
    },
    [addToast, currentWorkspace, remoteTaskView, selectedTaskId],
  );

  // Opens the folder dialog and returns the matching (or newly created)
  // workspace, without applying it anywhere.
  const pickFolderWorkspace = async (): Promise<Workspace | null> => {
    const pickerStartWorkspace =
      currentWorkspace && !currentWorkspace.isTemp && !isTempWorkspaceId(currentWorkspace.id)
        ? currentWorkspace
        : undefined;
    // A browser session has no native dialog; the host's folder picker returns
    // the folder's workspace directly.
    if (isBrowserHost && hasBrowserHostFolderPicker()) {
      return chooseBrowserHostFolderWorkspace({ startWorkspaceId: pickerStartWorkspace?.id });
    }
    const pickerDefaultPath = pickerStartWorkspace?.path;

    // Open folder selection dialog
    const folderPath = await window.electronAPI.selectFolder(pickerDefaultPath);
    if (!folderPath) return null; // User cancelled

    // Reuse the workspace if this folder already is one
    const existingWorkspaces = await window.electronAPI.listWorkspaces();
    const existingWorkspace = existingWorkspaces.find((w: Workspace) => w.path === folderPath);
    if (existingWorkspace) return existingWorkspace;

    // Create a new workspace for this folder
    const folderName = folderPath.split(/[\\/]/).filter(Boolean).pop() || "Workspace";
    return window.electronAPI.createWorkspace({
      name: folderName,
      path: folderPath,
      permissions: {
        read: true,
        write: true,
        delete: true,
        network: true,
        // Command tools are enabled by the selected access profile for a
        // task; keep the persisted workspace baseline fail-closed.
        shell: false,
      },
    });
  };

  // Handle workspace change - opens folder selection dialog directly
  const handleChangeWorkspace = async () => {
    try {
      const workspace = await pickFolderWorkspace();
      if (workspace) await handleSelectWorkspace(workspace);
    } catch (error) {
      console.error("Failed to change workspace:", error);
    }
  };

  const recentBuilds = useMemo<RecentBuild[]>(
    () =>
      tasks
        .filter((task) => !task.parentTaskId && isBuildTask(task))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 5)
        .map((task) => ({
          id: task.id,
          title: task.title,
          status: task.status,
          ...taskRunSummaryFields(task),
          updatedAt: task.updatedAt,
        })),
    [tasks],
  );

  // Both Build and a new session in a project change only the
  // working folder and never move the selected task. A selected task would
  // pull the workspace back to its own folder (and then restore that folder's
  // last session, leaving Build), so deselect it like a new session does.
  // Deselecting and switching in one render keeps the old folder's saved
  // session pointer intact; skipping restoration keeps the new folder's too.
  const selectWorkspaceForDraft = useCallback(
    async (workspace: Workspace, onSelected?: () => void) => {
      if (!canLeaveWorkbench()) return;
      const requestId = ++selectedTaskRequestSeqRef.current;
      await composerDraft.flush();
      if (selectedTaskRequestSeqRef.current !== requestId) return;
      const source = currentWorkspaceRef.current;
      if (
        !onSelected &&
        source &&
        source.id !== workspace.id &&
        currentViewRef.current === "build"
      ) {
        try {
          await composerDraftStore.carry(
            { scope: "local", workspaceId: source.id, surface: "build" },
            { scope: "local", workspaceId: workspace.id, surface: "build" },
          );
        } catch {
          addToast({
            type: "error",
            title: "Couldn't move the build",
            message: "Your draft is still in this folder. Try choosing the folder again.",
          });
          return;
        }
        if (selectedTaskRequestSeqRef.current !== requestId) return;
      }
      restoredSelectionWorkspaceRef.current = workspace.id;
      if (onSelected) selectionRestorationSettledWorkspaceRef.current = workspace.id;
      requestedTaskIdRef.current = null;
      setMessageSearchLocation(null);
      setSelectedTaskId(null);
      setEvents([]);
      setCurrentWorkspace(workspace);
      onSelected?.();
    },
    [composerDraft.flush, canLeaveWorkbench, addToast],
  );

  const handlePickBuildFolder = async () => {
    if (isBrowserHost && !hasBrowserHostFolderPicker()) return;
    try {
      const workspace = await pickFolderWorkspace();
      if (workspace) await selectWorkspaceForDraft(workspace);
    } catch (error) {
      console.error("Failed to change workspace:", error);
    }
  };

  const handleCreateTask = async (
    title: string,
    prompt: string,
    options?: {
      generateTitle?: boolean;
      submissionId?: string;
      isSubmissionCurrent?: () => boolean;
      autonomousMode?: boolean;
      permissionMode?: PermissionMode;
      shellAccess?: boolean;
      accessProfileId?: AccessProfileId;
      collaborativeMode?: boolean;
      multitaskMode?: boolean;
      multitaskLaneCount?: number;
      multitaskAssignmentMode?: "auto_split";
      verificationAgent?: boolean;
      executionMode?: ExecutionMode;
      assignedAgentRoleId?: string;
      taskDomain?: TaskDomain;
      chronicleMode?: "inherit" | "enabled" | "disabled";
      videoGenerationMode?: boolean;
      llmProfile?: LlmProfile;
      llmProfileForced?: boolean;
      agentConfig?: AgentConfig;
      integrationMentions?: IntegrationMentionSelection[];
      agentMentions?: ComposerAgentMention[];
      /** False keeps the current view (the task runs in the background); default opens it. */
      openAfterCreate?: boolean;
      onCreated?: (taskId: string) => void;
    },
    images?: ImageAttachment[],
    workspaceOverride?: Workspace,
  ): Promise<boolean> => {
    const effectiveWorkspace = workspaceOverride ?? currentWorkspace;
    const valid = options?.isSubmissionCurrent ?? (() => true);
    if (!effectiveWorkspace || !valid()) return false;
    const prepared = await contextualConnectorSetup.prepareSubmission(prompt, valid);
    if (!valid()) return false;
    if (!prepared) {
      if (options?.submissionId) {
        throw new Error("Connector setup stopped. Review your request before trying again.");
      }
      return false;
    }

    const { command: multitaskCommand, collaborative: requestedCollaborative } =
      resolveCollaborationRequest(prompt, options);
    if (multitaskCommand?.isMultitask && !multitaskCommand.valid) {
      addToast({
        type: "error",
        title: "Multitask request needed",
        message: multitaskCommand.error || "Add a request after /multitask.",
      });
      return false;
    }
    const isMultitaskCommand = Boolean(multitaskCommand?.valid);
    const effectivePrompt = isMultitaskCommand ? multitaskCommand!.prompt : prompt;
    const titleMultitaskCommand = parseMultitaskCommand(title);
    const effectiveTitle = isMultitaskCommand
      ? (titleMultitaskCommand.valid
          ? titleMultitaskCommand.prompt
          : multitaskCommand!.prompt
        ).slice(0, 500)
      : title;

    const requestedAutonomous = options?.autonomousMode === true;
    const autonomousMode = requestedAutonomous && !requestedCollaborative;
    const collaborativeMode = requestedCollaborative;

    if (requestedAutonomous && requestedCollaborative) {
      addToast({
        type: "info",
        title: "Collaborative mode selected",
        message: "Autonomous mode is disabled when collaborative mode is enabled.",
      });
    }

    if (autonomousMode) {
      const shouldContinue = window.confirm(
        "Autonomous mode allows the agent to proceed without manual confirmation on gated actions. Continue?",
      );
      if (!shouldContinue) return false;
    }

    const verificationAgent = options?.verificationAgent === true;
    const executionMode = options?.executionMode;
    const taskDomain = options?.taskDomain;
    const chronicleMode = options?.chronicleMode;
    const videoGenerationMode = options?.videoGenerationMode === true;
    const permissionMode = options?.permissionMode;
    const shellAccess = options?.shellAccess === true;
    const accessProfileId = options?.accessProfileId;
    const llmProfile = options?.llmProfile;
    const llmProfileForced = options?.llmProfileForced;
    const explicitAgentConfig = options?.agentConfig;
    const integrationMentions =
      options?.integrationMentions && options.integrationMentions.length > 0
        ? options.integrationMentions
        : undefined;
    // The person's own Claude Code or other agent picks its model itself and needs no provider.
    const runsClaudeCode = isPersonalRuntime(explicitAgentConfig);
    const effectiveLlmProfile =
      explicitAgentConfig?.modelPinned || runsClaudeCode ? undefined : llmProfile;
    const effectiveLlmProfileForced =
      explicitAgentConfig?.modelPinned || runsClaudeCode ? false : llmProfileForced;

    const agentConfig =
      autonomousMode ||
      collaborativeMode ||
      isMultitaskCommand ||
      options?.multitaskMode ||
      verificationAgent ||
      executionMode ||
      taskDomain ||
      chronicleMode ||
      videoGenerationMode ||
      permissionMode ||
      shellAccess ||
      accessProfileId ||
      integrationMentions ||
      effectiveLlmProfile ||
      explicitAgentConfig
        ? {
            ...explicitAgentConfig,
            ...(autonomousMode
              ? { allowUserInput: false, humanInputPolicy: "none" as const, autonomousMode: true }
              : {}),
            ...(collaborativeMode ? { collaborativeMode: true } : {}),
            ...(isMultitaskCommand || options?.multitaskMode
              ? {
                  multitaskMode: true,
                  multitaskLaneCount:
                    multitaskCommand?.laneCount || options?.multitaskLaneCount || 4,
                  multitaskAssignmentMode:
                    multitaskCommand?.assignmentMode ||
                    options?.multitaskAssignmentMode ||
                    "auto_split",
                }
              : {}),
            ...(verificationAgent ? { verificationAgent: true } : {}),
            ...(executionMode ? { executionMode } : {}),
            ...(taskDomain ? { taskDomain } : {}),
            ...(chronicleMode ? { chronicleMode } : {}),
            ...(videoGenerationMode ? { videoGenerationMode: true } : {}),
            ...(permissionMode ? { permissionMode } : {}),
            ...(shellAccess ? { shellAccess: true } : {}),
            ...(accessProfileId ? { accessProfileId } : {}),
            ...(integrationMentions ? { integrationMentions } : {}),
            ...(effectiveLlmProfile ? { llmProfile: effectiveLlmProfile } : {}),
            ...(effectiveLlmProfileForced ? { llmProfileForced: true } : {}),
          }
        : undefined;

    try {
      if (
        window.electronAPI?.getLLMSettings &&
        !explicitAgentConfig?.botConversation &&
        !runsClaudeCode
      ) {
        const llmSettings = await window.electronAPI.getLLMSettings();
        if (!valid()) return false;
        const readiness = getFirstRunReadiness(llmSettings, { workspace: effectiveWorkspace });
        if (!readiness.modelReady) {
          addToast({
            type: "error",
            title: "Set up AI first",
            message:
              readiness.blockingReason ||
              "Connect ChatGPT, local Ollama, or an API key before running AI tasks.",
            action: {
              label: getFirstRunReadinessActionLabel(readiness),
              callback: () => {
                setSettingsTab("llm");
                setCurrentView("settings");
              },
            },
          });
          return false;
        }
      }

      if (!valid()) return false;
      const task = await window.electronAPI.createTask({
        ...(options?.submissionId ? { submissionId: options.submissionId } : {}),
        ...(options?.agentMentions?.length ? { agentMentions: options.agentMentions } : {}),
        title: effectiveTitle,
        prompt: effectivePrompt,
        workspaceId: effectiveWorkspace.id,
        ...(options?.generateTitle ? { generateTitle: true } : {}),
        ...(options?.assignedAgentRoleId
          ? { assignedAgentRoleId: options.assignedAgentRoleId }
          : {}),
        ...(agentConfig && { agentConfig }),
        ...(images && images.length > 0 && { images }),
      });

      // An accepted agent request belongs to the submitted draft even if the
      // user navigated while IPC was in flight. Retire only that draft.
      if (!valid()) return Boolean(options?.agentMentions?.length);
      // Keep the task visible immediately and merge it with any task_created
      // event that arrived before this IPC call resolved. The previous
      // prepend-only update could duplicate the row or be overwritten by a
      // stale sidebar refresh.
      const optimisticTasks = upsertTaskPreservingIdentity(tasksRef.current, task, {
        prependIfMissing: true,
      });
      tasksRef.current = optimisticTasks;
      setTasks((prev) => upsertTaskPreservingIdentity(prev, task, { prependIfMissing: true }));

      // Startup can fail before the create-task IPC returns. In that case the
      // terminal event may arrive before this task is in tasksRef, so reconcile
      // the optimistic snapshot against the persisted task after registering it.
      void getLatestTaskSnapshotAfterCreate(task, (taskId) => window.electronAPI.getTask(taskId))
        .then((latestTask) => {
          if (latestTask === task) return;
          const currentTask = tasksRef.current.find((candidate) => candidate.id === task.id);
          if (currentTask && !shouldApplyReconciledTaskSnapshot(currentTask, latestTask)) return;

          tasksRef.current = upsertTaskPreservingIdentity(tasksRef.current, latestTask, {
            prependIfMissing: true,
          });
          setTasks((prev) => {
            const current = prev.find((candidate) => candidate.id === task.id);
            if (current && !shouldApplyReconciledTaskSnapshot(current, latestTask)) return prev;
            return upsertTaskPreservingIdentity(prev, latestTask, { prependIfMissing: true });
          });
        })
        .catch((error) => {
          console.warn("Failed to reconcile task state after creation:", error);
        });

      options?.onCreated?.(task.id);
      if (options?.openAfterCreate !== false) {
        await selectTaskAfterDraftFlush(task.id, valid);
        if (!valid()) return Boolean(options?.agentMentions?.length);
        setCurrentView("main");
      }
      return true;
    } catch (error: unknown) {
      if (!valid()) return false;
      console.error("Failed to create task:", error);
      // Check if it's an API key error and prompt user to configure settings
      const errorMessage = error instanceof Error ? error.message : "Failed to create task";
      if (errorMessage.includes("API key") || errorMessage.includes("credentials")) {
        addToast({
          type: "error",
          title: "Configuration Required",
          message: errorMessage,
          action: {
            label: "Open Settings",
            callback: () => {
              setSettingsTab("llm");
              setCurrentView("settings");
            },
          },
        });
      } else {
        addToast({ type: "error", title: "Task Error", message: errorMessage });
      }
      return false;
    }
  };

  useEffect(() => {
    if (!pendingFirstTask || !onboardingCompleted || !disclaimerAccepted) return;
    const command = pendingFirstTask;
    void firstTask.dispatch(command, {
      currentWorkspace: () => currentWorkspaceRef.current,
      temporaryWorkspace: () => window.electronAPI.getTempWorkspace({ createNew: true }),
      route: async () => {
        const { readFirstTaskAccess } = await loadFirstTaskAccess();
        const access = await readFirstTaskAccess();
        // Back to the start page with the reason, where another one can be chosen.
        if (access.problem) throw new Error(access.problem);
        return access.route;
      },
      create: async (workspace, isSubmissionCurrent, route) => {
        const prompt = command.prompt.trim();
        const { firstTaskAgentConfig } = await loadFirstTaskAccess();
        const access = await firstTaskAgentConfig(route);
        return handleCreateTask(
          prompt.slice(0, 80),
          prompt,
          {
            generateTitle: true,
            ...ONBOARDING_FIRST_TASK_OPTIONS,
            agentConfig: { ...ONBOARDING_FIRST_TASK_OPTIONS.agentConfig, ...access },
            submissionId: command.submissionId,
            isSubmissionCurrent,
          },
          undefined,
          workspace,
        );
      },
      onSuccess: (workspace) => {
        if (!currentWorkspaceRef.current) setCurrentWorkspace(workspace);
        setPendingFirstTask(undefined);
        setFirstTaskDraft(undefined);
      },
      onFailure: (draft) => {
        setPendingFirstTask(undefined);
        setFirstTaskDraft(draft);
        setOnboardingCompleted(false);
      },
    });
  }, [pendingFirstTask, firstTask, onboardingCompleted, disclaimerAccepted]);

  const handleOpenManagedAgentTask = useCallback(
    async (taskId: string) => {
      setCurrentView("main");
      void selectTaskAfterDraftFlush(taskId);
      try {
        const task = (await window.electronAPI.getTask(taskId)) as Task | null;
        if (task) {
          setTasks((prev) => upsertTaskPreservingIdentity(prev, task, { prependIfMissing: true }));
        }
      } catch (error) {
        console.error("Failed to open managed agent task:", error);
      }
    },
    [selectTaskAfterDraftFlush],
  );

  const handleAskInboxFromComposer = useCallback((query: string) => {
    const trimmed = query.trim();
    if (!trimmed) return;
    setInboxAgentAskRequest({ id: Date.now(), query: trimmed });
    setCurrentView("inboxAgent");
  }, []);

  const handleCloseSideChat = useCallback(() => {
    sideChatRequestSeqRef.current += 1;
    setSideChat(null);
    sideChatRef.current = null;
  }, []);

  const handleSendSideChatMessage = useCallback(async (message: string) => {
    const trimmed = message.trim();
    const sideTaskId = sideChatRef.current?.task?.id;
    if (!trimmed || !sideTaskId) return;
    setSideChat((prev) => (prev?.task?.id === sideTaskId ? { ...prev, sending: true } : prev));
    try {
      await window.electronAPI.sendMessage(sideTaskId, trimmed, undefined, undefined, {
        returnOnAccepted: true,
      });
      const [updatedTask, updatedEvents] = await Promise.all([
        window.electronAPI.getTask(sideTaskId).catch(() => null),
        window.electronAPI.getTaskEvents(sideTaskId).catch(() => []),
      ]);
      setSideChat((prev) =>
        prev?.task?.id === sideTaskId
          ? {
              ...prev,
              task: (updatedTask as Task | null) || prev.task,
              events: capTaskEvents(
                mergeUniqueTaskEvents(prev.events, updatedEvents as TaskEvent[]),
              ),
              sending: false,
              loading: false,
            }
          : prev,
      );
    } catch (error) {
      console.error("Failed to send sidechat message:", error);
      const errorMessage = error instanceof Error ? error.message : "Failed to send side message";
      addToast({ type: "error", title: "Side Chat Error", message: errorMessage });
      setSideChat((prev) => (prev?.task?.id === sideTaskId ? { ...prev, sending: false } : prev));
      throw error;
    }
  }, []);

  const handleOpenSideChatFullThread = useCallback(
    async (taskId: string) => {
      sideChatRequestSeqRef.current += 1;
      setSideChat(null);
      sideChatRef.current = null;
      setCurrentView("main");
      void selectTaskAfterDraftFlush(taskId);
      try {
        const task = (await window.electronAPI.getTask(taskId)) as Task | null;
        if (task) {
          setTasks((prev) => upsertTaskPreservingIdentity(prev, task, { prependIfMissing: true }));
        }
      } catch (error) {
        console.error("Failed to open sidechat as full thread:", error);
      }
    },
    [selectTaskAfterDraftFlush],
  );

  const handleOpenSideChat = useCallback(
    async (request: {
      taskId: string;
      fromEventId?: string;
      initialMessage?: string;
      draftQuote?: string;
    }) => {
      if (!hasHostMethod("forkTaskSession")) return;
      const cleanupStaleSideChat = (taskId: string) => {
        const cleanup = hasHostMethod("deleteTask")
          ? window.electronAPI.deleteTask
          : hasHostMethod("archiveTask")
            ? window.electronAPI.archiveTask
            : undefined;
        if (!cleanup) return;
        void cleanup(taskId).catch((cleanupError) => {
          console.error("Failed to clean up stale sidechat task:", cleanupError);
        });
      };
      const requestSeq = sideChatRequestSeqRef.current + 1;
      sideChatRequestSeqRef.current = requestSeq;
      const parentTaskId = request.taskId;
      const initialMessage = request.initialMessage?.trim();
      const parentTask =
        tasksRef.current.find((candidate) => candidate.id === parentTaskId) ||
        ((await window.electronAPI.getTask(parentTaskId).catch(() => null)) as Task | null);
      if (sideChatRequestSeqRef.current !== requestSeq) return;
      // A selection seeds an editable draft. Only an explicit initialMessage starts a turn.
      const seedDraft = (task: Task) => {
        if (!request.draftQuote) return {};
        const owner = {
          scope: "local",
          workspaceId: task.workspaceId,
          taskId: task.id,
          surface: "side-chat",
        } as const;
        const current = composerDraftStore.ensure(owner);
        const quote = request.draftQuote.replace(/^/gm, "> ");
        composerDraftStore.update(owner, { text: quote + "\n\n" + current.text });
        return { focusRequest: requestSeq };
      };
      const existing = sideChatRef.current;
      if (existing?.parentTaskId === parentTaskId && existing.task?.id && !request.fromEventId) {
        const focus = seedDraft(existing.task);
        setSideChat((prev) =>
          prev?.parentTaskId === parentTaskId
            ? { ...prev, parentTask: parentTask ?? prev.parentTask, ...focus }
            : prev,
        );
        if (initialMessage) {
          try {
            await handleSendSideChatMessage(initialMessage);
          } catch {
            // The send handler already reports the failure and restores panel state.
          }
        }
        return;
      }

      setCurrentView("main");
      setSideChat({
        parentTaskId,
        parentTask,
        task: null,
        events: [],
        loading: true,
        sending: Boolean(initialMessage),
      });

      try {
        const forkedTask = (await window.electronAPI.forkTaskSession({
          taskId: parentTaskId,
          branchLabel: "side-chat",
          sideChat: true,
          ...(initialMessage ? { initialMessage } : {}),
          ...(request.fromEventId ? { fromEventId: request.fromEventId } : {}),
        })) as Task;
        if (sideChatRequestSeqRef.current !== requestSeq) {
          cleanupStaleSideChat(forkedTask.id);
          return;
        }
        const forkedEvents = (await window.electronAPI
          .getTaskEvents(forkedTask.id)
          .catch(() => [])) as TaskEvent[];
        if (sideChatRequestSeqRef.current !== requestSeq) {
          cleanupStaleSideChat(forkedTask.id);
          return;
        }
        const cappedForkedEvents = capTaskEvents(forkedEvents);
        const initialMessageStillSending =
          Boolean(initialMessage) &&
          !isTerminalTaskStatus(forkedTask.status) &&
          !cappedForkedEvents.some(
            (event) => getEffectiveTaskEventType(event) === "assistant_message",
          );
        const opened = {
          ...seedDraft(forkedTask),
          parentTaskId,
          parentTask,
          task: forkedTask,
          events: cappedForkedEvents,
          loading: false,
          sending: initialMessageStillSending,
        };
        setSideChat(opened);
        sideChatRef.current = opened;
      } catch (error) {
        if (sideChatRequestSeqRef.current !== requestSeq) return;
        console.error("Failed to open sidechat:", error);
        const errorMessage = error instanceof Error ? error.message : "Failed to open side chat";
        addToast({ type: "error", title: "Side Chat Error", message: errorMessage });
        setSideChat(null);
      }
    },
    [handleSendSideChatMessage],
  );

  const replayControls = useReplayMode(events, selectedTask);
  const activeSearchLocation =
    messageSearchLocation &&
    messageSearchLocation.workspaceId === currentWorkspace?.id &&
    messageSearchLocation.jump.taskId === selectedTask?.id &&
    !remoteTaskView &&
    !replayControls.isReplayMode &&
    currentView === "main"
      ? messageSearchLocation
      : null;
  const searchTranscript = useMemo(
    () =>
      activeSearchLocation
        ? selectMessageSearchTranscript(
            events,
            activeSearchLocation.events,
            activeSearchLocation.jump.taskId,
            activeSearchLocation.jump.eventId,
          )
        : null,
    [activeSearchLocation, events],
  );
  const returnToLatestMessages = useCallback(() => {
    selectedTaskRequestSeqRef.current++;
    setMessageSearchLocation(null);
  }, []);
  useEffect(() => {
    if (
      messageSearchLocation &&
      (replayControls.isReplayMode ||
        remoteTaskView ||
        messageSearchLocation.workspaceId !== currentWorkspace?.id ||
        messageSearchLocation.jump.taskId !== selectedTaskId)
    ) {
      setMessageSearchLocation(null);
    }
  }, [
    replayControls.isReplayMode,
    remoteTaskView,
    messageSearchLocation,
    currentWorkspace?.id,
    selectedTaskId,
  ]);
  // Events may lag behind while a task streams, but never across a change of task or status: the
  // old events under the new status drew the finished turn as running for a frame.
  const liveEvents = useMemo(
    () => ({ events, taskId: selectedTask?.id, status: selectedTask?.status }),
    [events, selectedTask?.id, selectedTask?.status],
  );
  const deferredLiveEvents = useDeferredValue(liveEvents);
  const selectedTaskUsesLiveProjection =
    !replayControls.isReplayMode && isTaskPossiblyRunning(selectedTask?.status);
  const projectionSource = selectLiveProjectionEvents(
    liveEvents,
    selectedTaskUsesLiveProjection ? deferredLiveEvents : liveEvents,
  );
  const projectedTaskEvents = useMemo(
    () => scopeEventsToTask(projectionSource, selectedTask?.id),
    [projectionSource, selectedTask?.id],
  );
  const sharedTaskEventUi = useMemo(
    () =>
      measureRendererPerf("App.sharedTaskEventUi", rendererPerfLoggingEnabled, () =>
        deriveSharedTaskEventUiState({
          rawEvents: projectedTaskEvents,
          task: selectedTask,
          workspace: currentWorkspace,
          verboseSteps: false,
          projectionMode: selectedTaskUsesLiveProjection ? "live" : "inspect",
          // Project every retained event. A 160-event window made earlier steps of a running
          // task fall out of the feed as new events arrived; capTaskEvents already bounds the
          // input, and the full projection measured ~1ms slower on a 1,200-event task.
          liveWindowSize: MAX_TIMELINE_HISTORY_EVENTS,
        }),
      ),
    [
      currentWorkspace?.id,
      currentWorkspace?.path,
      projectedTaskEvents,
      rendererPerfLoggingEnabled,
      selectedTask,
      selectedTaskUsesLiveProjection,
    ],
  );
  useEffect(() => {
    taskSurfaceStore.setProjection(taskSurfaceKey, sharedTaskEventUi ?? undefined);
  }, [sharedTaskEventUi, taskSurfaceKey]);
  const rightPanelReplayTask = useMemo(
    () =>
      replayControls.isReplayMode
        ? deriveReplayTaskSnapshot(selectedTask, replayControls.replayEvents)
        : selectedTask,
    [replayControls.isReplayMode, replayControls.replayEvents, selectedTask],
  );
  const rightPanelEvents = replayControls.isReplayMode
    ? replayControls.replayEvents
    : projectedTaskEvents;
  const rightPanelSharedTaskEventUi = useMemo(() => {
    if (!replayControls.isReplayMode) return sharedTaskEventUi;
    return measureRendererPerf("App.rightPanelReplayTaskEventUi", rendererPerfLoggingEnabled, () =>
      deriveSharedTaskEventUiState({
        rawEvents: replayControls.replayEvents,
        task: rightPanelReplayTask,
        workspace: currentWorkspace,
        verboseSteps: false,
        isReplayMode: true,
      }),
    );
  }, [
    currentWorkspace?.id,
    currentWorkspace?.path,
    replayControls.isReplayMode,
    replayControls.replayEvents,
    rendererPerfLoggingEnabled,
    rightPanelReplayTask,
    sharedTaskEventUi,
  ]);
  const sessionToolUsage = useSessionToolUsage(
    selectedTask?.id,
    projectedTaskEvents,
    selectedTaskTimelineHistory.hasMoreHistory ? selectedTaskTimelineHistory.cursor : null,
    {
      enabled: !remoteTaskView && !replayControls.isReplayMode,
      windowIsFull: events.length >= MAX_TIMELINE_HISTORY_EVENTS,
    },
  );
  const rightPanelChildTasks = remoteTaskView ? [] : childTasks;
  const rightPanelHasActiveChildren = useMemo(
    () =>
      rightPanelChildTasks.some((task) =>
        ["executing", "planning", "queued", "pending"].includes(task.status),
      ),
    [rightPanelChildTasks],
  );
  const rightPanelHighlightPath = useMemo(
    () =>
      selectedTaskId && rightPanelHighlight?.taskId === selectedTaskId
        ? rightPanelHighlight.path
        : null,
    [rightPanelHighlight, selectedTaskId],
  );
  const rightPanelInput = useMemo(
    () => ({
      task: rightPanelReplayTask,
      workspace: currentWorkspace,
      events: rightPanelEvents,
      sharedTaskEventUi: rightPanelSharedTaskEventUi,
      sessionToolUsage,
      hasActiveChildren: replayControls.isReplayMode ? false : rightPanelHasActiveChildren,
      childTasks: replayControls.isReplayMode ? [] : rightPanelChildTasks,
      childEvents: replayControls.isReplayMode ? [] : childEvents,
      childUsageByTaskId: replayControls.isReplayMode
        ? EMPTY_TASK_USAGE_TOTALS
        : childUsageByTaskId,
      highlightOutputPath: replayControls.isReplayMode ? null : rightPanelHighlightPath,
    }),
    [
      currentWorkspace,
      replayControls.isReplayMode,
      rightPanelHasActiveChildren,
      rightPanelHighlightPath,
      rightPanelEvents,
      rightPanelChildTasks,
      rightPanelReplayTask,
      rightPanelSharedTaskEventUi,
      sessionToolUsage,
      childEvents,
      childUsageByTaskId,
    ],
  );
  const deferredRightPanelInput = useDeferredValue(rightPanelInput);
  const openRemoteTaskViewRef = useRef<
    (
      taskId: string,
      remote: { deviceId: string; deviceName: string },
      refresh?: boolean,
    ) => Promise<void>
  >(async () => undefined);
  const openRemoteRef = useMemo(
    () =>
      remoteTaskView ? { deviceId: remoteTaskView.deviceId, taskId: remoteTaskView.task.id } : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- its events change all the time
    [remoteTaskView?.deviceId, remoteTaskView?.task.id],
  );
  const openRemoteComputer = pairedComputers.find(
    (computer) => computer.id === remoteTaskView?.deviceId,
  );
  const remoteRequestsVersion = useMemo(
    () => waitingVersion(tasks, openRemoteComputer, remoteTaskView),
    [openRemoteComputer, remoteTaskView, tasks],
  );
  const { requests: remoteRequests, answer: answerRemoteRequest } = useRemoteSessionRequests(
    openRemoteRef,
    remoteRequestsVersion,
    (reason) =>
      addToastRef.current(
        reason === null
          ? { type: "info", title: "Already answered" }
          : { type: "error", title: "Your answer was not sent", message: reason },
      ),
  );
  const remoteApproval = remoteRequests.approvals[0];
  const remoteDeviceName = openRemoteComputer?.name ?? remoteTaskView?.deviceName;
  const remoteApprovalCard = useMemo(
    () =>
      remoteApproval?.revisionHash && remoteDeviceName ? (
        <Suspense fallback={null}>
          <GenericApprovalDialog
            key={remoteApproval.id}
            approval={remoteApproval}
            computerName={remoteDeviceName}
            onRespond={(action) =>
              void answerRemoteRequest({
                kind: "approval",
                approvalId: remoteApproval.id,
                revisionHash: remoteApproval.revisionHash!,
                approved: action === "allow_once",
              })
            }
          />
        </Suspense>
      ) : null,
    [answerRemoteRequest, remoteApproval, remoteDeviceName],
  );
  const remoteDeviceId = remoteTaskView?.deviceId;
  const remoteOffline = openRemoteComputer?.online === false;
  // What happened there while it couldn't be reached was not sent, so read it once it is back.
  const missedEventsRef = useRef<string | null>(null);
  useEffect(() => {
    if (!openRemoteRef) {
      missedEventsRef.current = null;
    } else if (remoteOffline) {
      missedEventsRef.current = openRemoteRef.taskId;
    } else if (missedEventsRef.current === openRemoteRef.taskId && remoteDeviceName) {
      missedEventsRef.current = null;
      const { deviceId, taskId } = openRemoteRef;
      void openRemoteTaskViewRef.current(taskId, { deviceId, deviceName: remoteDeviceName }, true);
    }
  }, [openRemoteRef, remoteDeviceName, remoteOffline]);
  const remoteSession = useMemo<RemoteSessionView | null>(
    () =>
      remoteDeviceId && remoteDeviceName
        ? {
            deviceId: remoteDeviceId,
            deviceName: remoteDeviceName,
            offline: remoteOffline,
            answerElsewhere: remoteRequests.elsewhere,
          }
        : null,
    [remoteDeviceId, remoteDeviceName, remoteOffline, remoteRequests.elsewhere],
  );
  const activeInputRequest = useMemo(() => {
    if (remoteTaskView) return remoteRequests.inputRequests[0] ?? null;
    if (!selectedTaskId) return null;
    const candidates = pendingInputRequests.filter(
      (request) =>
        request.status === "pending" && showsInputRequest(request, selectedTaskId, tasks),
    );
    if (candidates.length === 0) return null;
    return [...candidates].sort((a, b) => b.requestedAt - a.requestedAt)[0];
  }, [pendingInputRequests, selectedTaskId, remoteRequests, remoteTaskView, tasks]);

  const clearRemoteTaskView = useCallback(() => {
    remoteTaskOpenRequestSeqRef.current += 1;
    eventDetailCacheRef.current.clear();
    eventDetailPreviewRef.current.clear();
    eventDetailInFlightRef.current.clear();
    setRemoteTaskView(null);
  }, []);

  const openRemoteTaskView = useCallback(
    async (
      taskId: string,
      remote: { deviceId: string; deviceName: string },
      /** Reads the open session again, without moving the person anywhere. */
      refresh = false,
    ) => {
      // Reading again never takes the place of a session that is being opened.
      if (!refresh) remoteTaskOpenRequestSeqRef.current += 1;
      const requestSequence = remoteTaskOpenRequestSeqRef.current;
      try {
        const [taskResult, timelineResult] = await Promise.all([
          window.electronAPI?.deviceProxyRequest?.({
            deviceId: remote.deviceId,
            method: "task.get",
            params: { taskId },
          }),
          window.electronAPI?.deviceProxyRequest?.({
            deviceId: remote.deviceId,
            method: "task.timelinePage",
            params: {
              taskId,
              limit: TASK_TIMELINE_INITIAL_LIMIT,
              byteLimit: TASK_TIMELINE_INITIAL_BYTE_LIMIT,
              singleEventByteLimit: TASK_TIMELINE_SINGLE_EVENT_BYTE_LIMIT,
            },
          }),
        ]);

        const remoteTask = (taskResult?.payload as { task?: Task | null } | undefined)?.task;
        let timelinePage = timelineResult?.payload as TaskTimelinePageResult | undefined;
        if (!timelinePage?.events) {
          const eventsResult = await window.electronAPI?.deviceProxyRequest?.({
            deviceId: remote.deviceId,
            method: "task.events",
            params: { taskId, limit: TASK_TIMELINE_MAX_PAGE_LIMIT },
          });
          const fallbackEvents = (
            (eventsResult?.payload as { events?: TaskEvent[] } | undefined)?.events || []
          ).sort((a, b) => a.timestamp - b.timestamp);
          timelinePage = {
            taskId,
            events: fallbackEvents,
            nextCursor: null,
            hasMoreHistory: false,
            summary: {
              eventCount: fallbackEvents.length,
              payloadBytes: 0,
              truncatedEventCount: 0,
              largestEventPayloadBytes: 0,
            },
          };
          if (fallbackEvents.length >= TASK_TIMELINE_MAX_PAGE_LIMIT && !refresh) {
            addToast({
              id: `remote-history-limited:${remote.deviceId}:${taskId}`,
              type: "warning",
              title: "Earlier remote history unavailable",
              message:
                "This device uses an older history API. The newest 600 events are shown; earlier events require updating that device.",
            });
          }
        }
        if (!remoteTask || requestSequence !== remoteTaskOpenRequestSeqRef.current) return;
        const open = remoteTaskViewRef.current;
        if (refresh && (open?.deviceId !== remote.deviceId || open.task.id !== taskId)) return;
        if (
          !refresh &&
          !(await selectTaskAfterDraftFlush(
            remoteTask.id,
            () => requestSequence === remoteTaskOpenRequestSeqRef.current,
          ))
        )
          return;

        eventDetailCacheRef.current.clear();
        eventDetailPreviewRef.current.clear();
        eventDetailInFlightRef.current.clear();

        setRemoteTaskView({
          deviceId: remote.deviceId,
          deviceName: remote.deviceName,
          task: remoteTask,
          events: timelinePage.events,
          cursor: timelinePage.nextCursor,
          hasMoreHistory: timelinePage.hasMoreHistory,
        });
        if (refresh) return;
        setCurrentView("main");
        setRightSidebarCollapsed(true);
      } catch (error) {
        console.error("Failed to open remote task view:", error);
        if (refresh) return;
        addToast({
          type: "error",
          title: "Remote task unavailable",
          message: "Could not load the remote task history for this device.",
        });
      }
    },
    [selectTaskAfterDraftFlush],
  );
  openRemoteTaskViewRef.current = openRemoteTaskView;

  const handleSendMessage = async (
    message: string,
    images?: ImageAttachment[],
    quotedAssistantMessage?: QuotedAssistantMessage,
    options?: {
      interactionMode?: import("../shared/interaction-mode").InteractionModeSelection;
      permissionMode?: PermissionMode;
      shellAccess?: boolean;
      accessProfileId?: AccessProfileId;
      integrationMentions?: IntegrationMentionSelection[];
      returnOnAccepted?: boolean;
      deliveryMode?: "message" | "follow_up";
      /** Hold this message until the running turn finishes instead of steering it. */
      waitForTurn?: boolean;
      messageId?: string;
      /** Send exactly this text (an approved answer action), never a rewritten reply. */
      verbatim?: boolean;
      /** Where an approved answer action came from; shown to the model and in the timeline. */
      surfaceOrigin?: MessageSurfaceOrigin;
    },
  ) => {
    if (!selectedTaskId) return;
    if (
      !remoteTaskView &&
      !options?.verbatim &&
      !(await contextualConnectorSetup.prepareSubmission(message))
    ) {
      throw new Error("Message not sent. Your request is ready to edit or try again.");
    }
    const { verbatim = false, ...sendOptions } = options ?? {};

    try {
      const sentAt = Date.now();
      if (remoteTaskView) {
        setRemoteTaskView((prev) =>
          prev && prev.task.id === selectedTaskId
            ? { ...prev, task: { ...prev.task, updatedAt: sentAt } }
            : prev,
        );
      } else {
        // Working on it again is the opposite of putting it aside.
        wakeSession(selectedTaskId);
        setTasks((prev) =>
          updateTaskPreservingIdentity(prev, selectedTaskId, (task) =>
            mergeTaskPreservingIdentity(task, { updatedAt: sentAt }),
          ),
        );
      }

      const selectedTask = tasksRef.current.find((task) => task.id === selectedTaskId);
      const latestAttentionEvent = latestAttentionEventByTaskIdRef.current.get(selectedTaskId);
      const latestAttentionReason =
        typeof latestAttentionEvent?.payload?.reason === "string"
          ? latestAttentionEvent.payload.reason
          : undefined;
      const isShellPermissionPause =
        isShellPermissionPauseReason(selectedTask?.awaitingUserInputReasonCode) ||
        isShellPermissionPauseReason(latestAttentionReason);
      const shellPermissionDecision =
        isShellPermissionPause && !verbatim ? classifyShellPermissionDecision(message) : "unknown";
      let nextMessage = message;
      let nextOptions = options ? sendOptions : undefined;

      if (shellPermissionDecision === "enable_shell") {
        nextMessage = "Please continue using the Ask for approval access profile.";
        nextOptions = {
          ...sendOptions,
          accessProfileId: sendOptions.accessProfileId || BUILTIN_ACCESS_PROFILE_IDS.askForApproval,
        };
      } else if (shellPermissionDecision === "continue_without_shell") {
        nextMessage = "Please continue without command tools and use the limited best-effort path.";
      }

      if (remoteTaskView) {
        await window.electronAPI?.deviceProxyRequest?.({
          deviceId: remoteTaskView.deviceId,
          method: "task.sendMessage",
          params: {
            taskId: selectedTaskId,
            message: nextMessage,
            images,
            quotedAssistantMessage,
            ...nextOptions,
          },
        });
      } else {
        await window.electronAPI.sendMessage(
          selectedTaskId,
          nextMessage,
          images,
          quotedAssistantMessage,
          nextOptions,
        );
        if (messageSearchLocation) {
          setMessageSearchLocation((current) =>
            current === messageSearchLocation ? null : current,
          );
        }
      }
      return true;
    } catch (error: unknown) {
      console.error("Failed to send message:", error);
      const errorMessage = error instanceof Error ? error.message : "Failed to send message";
      addToast({ type: "error", title: "Error", message: errorMessage });
      return false;
    }
  };

  const handleContinueWithoutCommandsForPausedTask = useCallback(async () => {
    if (remoteTaskView) return;
    await handleSendMessage("continue without commands");
  }, [handleSendMessage, remoteTaskView]);

  const handleCancelTask = async () => {
    if (!selectedTaskId) return;

    if (remoteTaskView) {
      setRemoteTaskView((prev) =>
        prev && prev.task.id === selectedTaskId
          ? { ...prev, task: { ...prev.task, status: "cancelled" as Task["status"] } }
          : prev,
      );
    } else {
      setTasks((prev) =>
        prev.map((t) =>
          t.id === selectedTaskId ? { ...t, status: "cancelled" as Task["status"] } : t,
        ),
      );
    }

    try {
      if (remoteTaskView) {
        await window.electronAPI?.deviceProxyRequest?.({
          deviceId: remoteTaskView.deviceId,
          method: "task.cancel",
          params: { taskId: selectedTaskId },
        });
      } else {
        await window.electronAPI.cancelTask(selectedTaskId);
      }
    } catch (error: unknown) {
      console.error("Failed to cancel task:", error);
      const errorMessage = error instanceof Error ? error.message : "Failed to cancel task";
      addToast({ type: "error", title: "Error", message: errorMessage });
    }
  };

  const handleWrapUpTask = async () => {
    if (!selectedTaskId) return;
    if (remoteTaskView) {
      addToast({
        type: "info",
        title: "Remote session view",
        message: "Wrap up from the remote device directly is not available yet.",
      });
      return;
    }

    try {
      const collaborativeRun = await window.electronAPI.findTeamRunByRootTask(selectedTaskId);
      if (collaborativeRun?.collaborativeMode && collaborativeRun.status === "running") {
        await window.electronAPI.wrapUpTeamRun(collaborativeRun.id);
      } else {
        await window.electronAPI.wrapUpTask(selectedTaskId);
      }
    } catch (error: unknown) {
      console.error("Failed to wrap up task:", error);
      const errorMessage = error instanceof Error ? error.message : "Failed to wrap up task";
      addToast({ type: "error", title: "Error", message: errorMessage });
    }
  };

  const handleCancelTaskById = async (taskId: string) => {
    try {
      await window.electronAPI.cancelTask(taskId);
    } catch (error: unknown) {
      console.error("Failed to cancel task:", error);
    }
  };

  const handleQuickTask = async (prompt: string) => {
    if (!currentWorkspace) return;

    const title = titleFromRequest(prompt);
    setCurrentView("main");
    clearRemoteTaskView();
    await handleCreateTask(title, prompt, { generateTitle: true });
  };

  const handleCreateTaskFromPrompt = async (
    prompt: string,
    attachments: PendingAttachment[] = [],
    taskOptions?: { accessProfileId?: AccessProfileId } & BuildCheckoutOptions,
  ): Promise<boolean> => {
    let workspace = currentWorkspace;
    if (!workspace) {
      try {
        workspace = await window.electronAPI.getTempWorkspace({ createNew: true });
        setCurrentWorkspace(workspace);
      } catch (error) {
        console.error("Failed to get workspace for idea:", error);
        addToast({ type: "error", title: "Error", message: "Could not create session" });
        return false;
      }
    }
    const title = titleFromRequest(prompt);
    let message = prompt;
    let images: ImageAttachment[] | undefined;
    if (attachments.length > 0 && workspace) {
      try {
        const prepared = await prepareTaskAttachments(workspace, prompt, attachments);
        message = prepared.message;
        images = prepared.images;
        if (prepared.extractionWarnings.length > 0) {
          addToast({
            type: "warning",
            title: "Some attachments could not be read",
            message: `${prepared.extractionWarnings.join(", ")} were attached, but their content may be incomplete.`,
          });
        }
      } catch (error) {
        console.error("Failed to attach files:", error);
        addToast({ type: "error", title: "Error", message: "Could not attach files" });
        return false;
      }
    }
    const admitted = await handleCreateTask(
      taskOptions?.compareVariant
        ? `Approach ${["A", "B", "C"][taskOptions.compareVariant - 1]} · ${title}`
        : title,
      message,
      {
        generateTitle: !taskOptions?.compareGroupId,
        openAfterCreate: taskOptions?.openAfterCreate,
        onCreated: taskOptions?.onCreated,
        ...(taskOptions?.accessProfileId ? { accessProfileId: taskOptions.accessProfileId } : {}),
        ...(isBuildPrompt(prompt)
          ? {
              agentConfig: {
                taskOrigin: "build" as const,
                ...(taskOptions?.route ?? draftModelConfig(buildModel)),
                executionEnvironment: taskOptions?.executionEnvironment,
                worktreeMode: taskOptions?.worktreeMode,
                worktreeBaseBranch: taskOptions?.worktreeBaseBranch,
                worktreeBaseCommit: taskOptions?.worktreeBaseCommit,
                worktreeRepositories: taskOptions?.worktreeRepositories,
                worktreeCheckCommand: taskOptions?.worktreeCheckCommand,
                ...(taskOptions?.compareGroupId
                  ? {
                      compareGroupId: taskOptions.compareGroupId,
                      compareVariant: taskOptions.compareVariant,
                      compareCheckCommand: taskOptions.compareCheckCommand,
                    }
                  : {}),
              },
            }
          : {}),
      },
      images,
      workspace || undefined,
    );
    if (admitted) {
      clearRemoteTaskView();
    }
    return admitted;
  };

  const handleNewProjectSession = useCallback(
    (workspace: Workspace) => {
      void selectWorkspaceForDraft(workspace, () => {
        closeSidebarDrawer();
        clearRemoteTaskView();
        setCurrentView("main");
      });
    },
    [closeSidebarDrawer, selectWorkspaceForDraft, clearRemoteTaskView],
  );

  const handleStartGitHubItem = async (project: GitHubProject, item: GitHubItem) => {
    const workspace = await window.electronAPI
      .listWorkspaces()
      .then((list) => list.find((candidate) => candidate.id === project.workspaceId))
      .catch(() => undefined);
    if (!workspace) {
      addToast({ type: "error", title: "Error", message: "Could not open this project" });
      return;
    }
    await selectWorkspaceForDraft(workspace, () => {
      closeSidebarDrawer();
      clearRemoteTaskView();
      setCurrentView("main");
      draftGitHubSession(composerDraftStore, project, item).catch(() =>
        addToast({
          type: "error",
          title: "Couldn't write the request",
          message:
            "Your draft in this project couldn't be read, so it was left as it is. Try again.",
        }),
      );
    });
  };

  const handleNewSession = async () => {
    if (!(await selectTaskAfterDraftFlush(null))) return;
    const requestId = selectedTaskRequestSeqRef.current;
    closeSidebarDrawer();
    setCurrentView("main");
    setEvents([]);
    clearRemoteTaskView();

    // Starting a new task should keep an explicitly selected real workspace.
    // Only scratch sessions need a newly isolated temp workspace. The previous
    // behavior always switched to temp, which made the folder selector briefly
    // show the old folder while the new task was actually created elsewhere.
    const activeWorkspace = currentWorkspaceRef.current ?? currentWorkspace;
    if (!shouldUseFreshTempWorkspaceForNewSession(activeWorkspace)) {
      return;
    }

    try {
      const tempWorkspace = await window.electronAPI.getTempWorkspace({ createNew: true });
      if (requestId !== selectedTaskRequestSeqRef.current) return;
      setCurrentWorkspace(tempWorkspace);
    } catch (error) {
      console.error("Failed to switch to temp workspace for new session:", error);
    }
  };

  // App menu (⌘N, ⌘,) and tray menu commands. The handlers change every render;
  // the listeners stay subscribed once and call the latest ones.
  const handleNewProjectSessionRef = useRef(handleNewProjectSession);
  handleNewProjectSessionRef.current = handleNewProjectSession;
  const handleNewSessionRef = useRef(handleNewSession);
  handleNewSessionRef.current = handleNewSession;
  useEffect(() => {
    const api = window.electronAPI;
    const unsubscribers = [
      api?.onTrayNewTask?.(() => void handleNewSessionRef.current()),
      api?.onTrayOpenSettings?.(() => setCurrentView("settings")),
      // The window-capture shortcut (macOS): attach the captured window to the open composer.
      api?.onWindowCapture?.((result) => {
        if (!result.ok) {
          addToastRef.current({
            type: result.reason === "self" ? "info" : "warning",
            title: "Window not captured",
            message: result.message,
          });
          return;
        }
        setCurrentView("main");
        setWindowCaptureRequest({
          id: result.capturedAt,
          attachments: windowCaptureAttachments(result),
        });
      }),
      api?.onTraySelectWorkspace?.((_event, workspaceId) => {
        void (async () => {
          const workspaces = await window.electronAPI.listWorkspaces();
          const workspace = workspaces.find((candidate) => candidate.id === workspaceId);
          if (!workspace) return;
          handleNewProjectSessionRef.current(workspace);
        })().catch((error: unknown) => console.error("Could not open the project:", error));
      }),
    ];
    return () => {
      for (const unsubscribe of unsubscribers) {
        if (typeof unsubscribe === "function") unsubscribe();
      }
    };
  }, []);

  const handleClearTaskView = async () => {
    // Saving the draft takes a moment. Whoever has opened another page by then stays there.
    const view = currentViewRef.current;
    if (!(await selectTaskAfterDraftFlush(null, () => currentViewRef.current === view))) return;
    setCurrentView("main");
    setEvents([]);
    clearRemoteTaskView();
  };
  const handleClearTaskViewRef = useRef(handleClearTaskView);
  handleClearTaskViewRef.current = handleClearTaskView;

  /** Shows a task the main process has just changed, without waiting for the next refresh. */
  const applyUpdatedTask = useCallback((updated: Task) => {
    const merge = (tasks: Task[]) =>
      updateTaskPreservingIdentity(tasks, updated.id, (task) =>
        mergeTaskPreservingIdentity(task, updated),
      );
    setTasks(merge);
    setBotConversationTasks(merge);
  }, []);

  const [handoff, setHandoff] = useState<HandoffAction>();
  const [directReview, setDirectReview] = useState<OpenReview>();
  useEffect(() => listenForBranchReview(setDirectReview), []);
  useEffect(() => listenForHandoff(setHandoff), []);
  // Work takes the pull request itself, also when it opens only now.
  useEffect(() => listenForPullRequest(() => setCurrentView("work")), []);
  const [continueChat, setContinueChat] = useState<ContinueChatRequest>();
  useEffect(() => listenForContinueChat(setContinueChat), []);
  const handleModelChange = async (
    selection: {
      providerType?: LLMProviderType;
      modelKey: string;
      reasoningEffort?: LLMReasoningEffort;
    },
    confirmed = false,
  ) => {
    const modelKey = selection.modelKey.trim();
    if (!modelKey) return;
    // In an open conversation the choice belongs to that conversation: it keeps its history
    // and the global default stays as it is.
    const conversationTask = remoteTaskView ? undefined : selectedTask;
    if (conversationTask && window.electronAPI?.setTaskModel) {
      const providerType = selection.providerType || threadModel.providerType;
      if (
        !confirmed &&
        !isBrowserHost &&
        !conversationTask.agentConfig?.botConversation &&
        (providerType !== threadModel.providerType ||
          isPersonalRuntime(conversationTask.agentConfig))
      ) {
        setHandoff({
          taskId: conversationTask.id,
          destination: { kind: "model", ...selection, providerType, modelKey },
          keepConversation: () => handleModelChange(selection, true),
        });
        return;
      }
      try {
        const updated = await window.electronAPI.setTaskModel({
          taskId: conversationTask.id,
          providerType,
          modelKey,
          ...(selection.reasoningEffort ? { reasoningEffort: selection.reasoningEffort } : {}),
        });
        if (updated) {
          setTasks((prev) => upsertTaskPreservingIdentity(prev, updated));
          setBotConversationTasks((prev) => upsertTaskPreservingIdentity(prev, updated));
        }
      } catch (error) {
        if (confirmed) throw error;
        console.error("Failed to set the conversation model:", error);
        addToast({
          type: "error",
          title: "Model not changed",
          message:
            error instanceof Error ? error.message : "Could not change this conversation's model.",
        });
      }
      return;
    }
    addToast({
      type: "error",
      title: "Model not changed",
      message: "This conversation cannot change its model on this device.",
    });
  };

  const handleThemeChange = (theme: ThemeMode) => {
    setThemeMode(theme);
    // Persist to main process
    void window.electronAPI?.saveAppearanceSettings?.({
      themeMode: theme,
      visualTheme,
      accentColor,
      transparencyEffectsEnabled,
    });
  };

  // The title bar menu and the command menu offer the same switch.
  const themeSwitchLabel = themeSwitchTitle(getEffectiveTheme(themeMode));
  const toggleTheme = () =>
    handleThemeChange(getEffectiveTheme(themeMode) === "dark" ? "light" : "dark");
  const toggleThemeRef = useRef(toggleTheme);
  toggleThemeRef.current = toggleTheme;

  const handleVisualThemeChange = (visual: VisualTheme) => {
    setVisualTheme(visual);
    // Persist to main process
    void window.electronAPI?.saveAppearanceSettings?.({
      themeMode,
      visualTheme: visual,
      accentColor,
      transparencyEffectsEnabled,
    });
  };

  const handleAccentChange = (accent: AccentColor) => {
    setAccentColor(accent);
    // Persist to main process
    void window.electronAPI?.saveAppearanceSettings?.({
      themeMode,
      visualTheme,
      accentColor: accent,
      transparencyEffectsEnabled,
    });
  };

  const handleUiDensityChange = (density: UiDensity) => {
    setUiDensity(density);
    void window.electronAPI?.saveAppearanceSettings?.({
      themeMode,
      visualTheme,
      accentColor,
      transparencyEffectsEnabled,
      uiDensity: density,
    });
  };

  const handleCommandOutputStyleChange = (style: CommandOutputStyle) => {
    setCommandOutputStyle(style);
    // Cache + broadcast so open task views re-render without a reload.
    publishCommandOutputStyle(style);
    void window.electronAPI?.saveAppearanceSettings?.({
      commandOutputStyle: style,
    });
  };

  const handleTransparencyEffectsEnabledChange = (enabled: boolean) => {
    setTransparencyEffectsEnabled(enabled);
    void window.electronAPI?.saveAppearanceSettings?.({
      transparencyEffectsEnabled: enabled,
    });
  };

  const handleDevRunLoggingEnabledChange = (enabled: boolean) => {
    setDevRunLoggingEnabled(enabled);
    void window.electronAPI?.saveAppearanceSettings?.({
      devRunLoggingEnabled: enabled,
    });
  };

  const handleHomeResearchVaultEnabledChange = (enabled: boolean) => {
    setHomeResearchVaultEnabled(enabled);
    void window.electronAPI?.saveAppearanceSettings?.({
      homeResearchVaultEnabled: enabled,
    });
  };

  const handleHomeNextActionsEnabledChange = (enabled: boolean) => {
    setHomeNextActionsEnabled(enabled);
    void window.electronAPI?.saveAppearanceSettings?.({
      homeNextActionsEnabled: enabled,
    });
  };

  const handleTodayFeedEnabledChange = (enabled: boolean) => {
    setTodayFeedEnabled(enabled);
    void window.electronAPI?.saveAppearanceSettings?.({ todayFeedEnabled: enabled });
  };

  const handleCostReceiptEnabledChange = (enabled: boolean) => {
    setCostReceiptEnabled(enabled);
    void window.electronAPI?.saveAppearanceSettings?.({
      costReceiptEnabled: enabled,
    });
  };

  const handleRunningSendModeChange = (mode: RunningSendMode) => {
    setRunningSendMode(mode);
    void window.electronAPI?.saveAppearanceSettings?.({ runningSendMode: mode });
  };

  const handleAutoOpenTurnOutputChange = (enabled: boolean) => {
    setAutoOpenTurnOutput(enabled);
    void window.electronAPI?.saveAppearanceSettings?.({
      autoOpenTurnOutput: enabled,
    });
  };

  const handleCollapseRightPanel = useCallback(() => setRightSidebarCollapsed(true), []);

  const handleRightPanelModeChange = useCallback((mode: RightPanelMode) => {
    setRightPanelMode(mode);
    void window.electronAPI?.saveAppearanceSettings?.({ rightPanelMode: mode });
  }, []);

  const handleSubAgentStatsEnabledChange = (enabled: boolean) => {
    setSubAgentStatsEnabled(enabled);
    void window.electronAPI?.saveAppearanceSettings?.({
      subAgentStatsEnabled: enabled,
    });
  };

  // Smart right panel visibility: auto-collapse on welcome screen in focused mode
  const effectiveRightCollapsed =
    currentView !== "main"
      ? true
      : uiDensity === "full"
        ? rightSidebarCollapsed
        : !selectedTaskId
          ? true
          : rightSidebarCollapsed;
  const isBotConversationSurface =
    currentView === "main" &&
    !remoteTaskView &&
    selectedTask?.agentConfig?.botConversation === true;

  useLayoutEffect(() => {
    const panelMemory = botConversationPanelMemoryRef.current;

    if (isBotConversationSurface) {
      if (panelMemory.active) return;

      // A panel closed for room counts as open: it comes back after the bot, if it then fits.
      const { closedForRoom } = rightPanelRoomRef.current;
      const previousCollapsed = rightSidebarCollapsedRef.current && !closedForRoom;
      rightPanelRoomRef.current = { ...rightPanelRoomRef.current, closedForRoom: false };
      botConversationPanelMemoryRef.current = {
        active: true,
        previousCollapsed,
      };
      if (!rightSidebarCollapsedRef.current) {
        setRightSidebarCollapsed(true);
      }
      return;
    }

    if (!panelMemory.active) return;

    botConversationPanelMemoryRef.current = {
      active: false,
      previousCollapsed: null,
    };
    if (panelMemory.previousCollapsed === false && workbenchNavigation.current?.panelHasNoRoom) {
      rightPanelRoomRef.current = { ...rightPanelRoomRef.current, closedForRoom: true };
      return;
    }
    if (
      panelMemory.previousCollapsed !== null &&
      rightSidebarCollapsedRef.current !== panelMemory.previousCollapsed
    ) {
      setRightSidebarCollapsed(panelMemory.previousCollapsed);
    }
  }, [isBotConversationSurface]);

  const unseenOutputCount = unseenOutputTaskIds.length;
  const showTitleBarTerminalToggle =
    currentView === "main" && Boolean(currentWorkspace?.path) && !remoteTaskView;
  const phoneScreenAvailable = usePhoneScreenAvailable();
  const titleBarBrowserTaskId = showTitleBarTerminalToggle ? selectedTask?.id : undefined;
  const visibleRightPanelInput = effectiveRightCollapsed
    ? EMPTY_RIGHT_PANEL_INPUT
    : deferredInputForSelectedTask(deferredRightPanelInput, rightPanelInput);

  const handleRightSidebarToggle = useCallback(() => {
    const startedAtMs = typeof performance !== "undefined" ? performance.now() : null;
    setRightSidebarCollapsed((collapsed) => !collapsed);
    if (startedAtMs === null) return;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        recordRendererPerfSample(
          "App.right_sidebar_toggle_to_paint",
          performance.now() - startedAtMs,
          rendererPerfLoggingEnabled,
        );
      });
    });
  }, [rendererPerfLoggingEnabled]);

  /** Opens a listed session of a paired computer. False for one of this computer. */
  const openPairedSession = useCallback(
    (task: Task | null | undefined): boolean => {
      const computer = findPairedComputer(task, pairedComputersRef.current);
      if (!task || !computer) return false;
      closeSidebarDrawer();
      const taskId = remoteTaskId(task);
      const open = remoteTaskViewRef.current;
      if (open?.deviceId === computer.id && open.task.id === taskId) {
        setCurrentView("main");
      } else if (!computer.online) {
        addToastRef.current({
          id: `computer-offline:${computer.id}`,
          type: "info",
          title: `${computer.name} is offline`,
          message: "You can open this session when it is back.",
        });
        return true;
      } else {
        void openRemoteTaskView(taskId, { deviceId: computer.id, deviceName: computer.name });
      }
      setUnseenCompletedTaskIds((prev) => removeTaskId(prev, task.id));
      return true;
    },
    [closeSidebarDrawer, openRemoteTaskView],
  );

  const handleSelectTaskFromShell = useCallback(
    async (taskId: string | null) => {
      if (taskId && openPairedSession(tasksRef.current.find((task) => task.id === taskId))) return;
      markTaskSwitchStart(taskId);
      if (!(await selectTaskAfterDraftFlush(taskId))) return;
      closeSidebarDrawer();
      clearRemoteTaskView();
      if (taskId) {
        setUnseenCompletedTaskIds((prev) => removeTaskId(prev, taskId));
      }
      setCurrentView("main");
    },
    [
      clearRemoteTaskView,
      closeSidebarDrawer,
      markTaskSwitchStart,
      openPairedSession,
      selectTaskAfterDraftFlush,
    ],
  );
  const handleNewBotConversation = useCallback(
    async (botRoleId: string) => {
      if (!currentWorkspace?.id || !botRoleId) return;
      try {
        const role = await window.electronAPI.getAgentRole(botRoleId);
        const botName = role?.displayName || "Bot";
        await handleCreateTask(
          botName,
          `Start chatting with ${botName}.`,
          createBotConversationOptions(botRoleId),
        );
        await loadBotConversations();
      } catch (error) {
        console.error("Failed to create bot conversation:", error);
        addToast({
          type: "error",
          title: "Could not start conversation",
          message: error instanceof Error ? error.message : "Please try again.",
        });
      }
    },
    [addToast, currentWorkspace?.id, handleCreateTask, loadBotConversations],
  );
  const openingBotRef = useRef(false);
  // Source task id -> branch reopened into the current workspace, so repeated
  // clicks on an old conversation reuse one branch instead of creating more.
  const reopenedBotBranchesRef = useRef(new Map<string, Task>());
  const continueBotConversationInWorkspace = useCallback(
    async (task: Task, workspaceId: string): Promise<Task> => {
      if (!isTempWorkspaceId(workspaceId)) return task;
      if (!shouldReopenBotConversationInWorkspace(task, workspaceId)) return task;
      const cachedBranch = reopenedBotBranchesRef.current.get(task.id);
      if (cachedBranch?.workspaceId === workspaceId) {
        const current = await window.electronAPI.getTask(cachedBranch.id).catch(() => null);
        if (current) return current as Task;
        reopenedBotBranchesRef.current.delete(task.id);
      }
      const reopened = await window.electronAPI.reopenBotConversation({
        workspaceId,
        taskId: task.id,
        branchToWorkspace: task.workspaceId !== workspaceId,
      });
      if (reopened.id !== task.id) reopenedBotBranchesRef.current.set(task.id, reopened);
      return reopened;
    },
    [],
  );
  const handleOpenBot = useCallback(
    async (bot: BotRole) => {
      const workspaceId = currentWorkspace?.id;
      if (openingBotRef.current) return;
      if (!workspaceId) {
        addToast({
          type: "error",
          title: "Could not open bot",
          message: "Select a workspace first, then open the bot again.",
        });
        return;
      }
      openingBotRef.current = true;
      try {
        // Query the bot's canonical transcript, including records beyond the
        // sidebar page. Temporary UI workspaces are recreated on every launch,
        // so search prior workspaces and branch a mismatched transcript into
        // the current workspace before resuming it.
        const includeAllWorkspaces = isTempWorkspaceId(workspaceId);
        const candidates = (await window.electronAPI.listBotConversations({
          workspaceId,
          includeAllWorkspaces,
          agentRoleId: bot.id,
          includeArchivedSessions: false,
          limit: 500,
          offset: 0,
        })) as Task[];
        const selectedBotTask = candidates.find(
          (candidate) =>
            candidate.id === selectedTaskIdRef.current &&
            matchesBotConversation(candidate, workspaceId, bot.id),
        );
        const latestBotTask = selectLatestBotConversation(candidates, bot.id);
        const selectedTaskHasRecoveryBranch = Boolean(
          selectedBotTask &&
          candidates.some(
            (candidate) =>
              candidate.branchFromTaskId === selectedBotTask.id &&
              isBotRecoveryBranch(candidate) &&
              matchesBotConversation(candidate, workspaceId, bot.id),
          ),
        );
        // A user can inspect the preserved source transcript through the
        // lineage link. Returning to the roster must still select its fresh
        // recovery branch rather than reopening the cancelled source task.
        let botTask =
          selectedTaskHasRecoveryBranch || !selectedBotTask ? latestBotTask : selectedBotTask;
        if (botTask) botTask = await continueBotConversationInWorkspace(botTask, workspaceId);
        if (botTask && !matchesBotConversation(botTask, workspaceId, bot.id)) {
          throw new Error("Restart CoWork OS to load the updated bot transcript service.");
        }
        closeSidebarDrawer();
        clearRemoteTaskView();
        if (botTask) {
          setBotConversationTasks((prev) =>
            prev.some((candidate) => candidate.id === botTask.id)
              ? prev.map((candidate) => (candidate.id === botTask.id ? botTask : candidate))
              : [botTask, ...prev],
          );
          tasksRef.current = upsertTaskPreservingIdentity(tasksRef.current, botTask, {
            prependIfMissing: true,
          });
          setTasks((prev) =>
            upsertTaskPreservingIdentity(prev, botTask, { prependIfMissing: true }),
          );
          markTaskSwitchStart(botTask.id);
          void selectTaskAfterDraftFlush(botTask.id);
          setCurrentView("main");
          return;
        }
        await handleCreateTask(
          bot.displayName,
          `Start chatting with ${bot.displayName}.`,
          createBotConversationOptions(bot.id),
        );
        await loadBotConversations();
      } catch (error) {
        console.error("Failed to open bot transcript:", error);
        addToast({
          type: "error",
          title: "Could not open bot",
          message:
            error instanceof Error
              ? error.message
              : "Please try again. Your bot transcript has not been changed.",
        });
      } finally {
        openingBotRef.current = false;
      }
    },
    [
      addToast,
      clearRemoteTaskView,
      closeSidebarDrawer,
      continueBotConversationInWorkspace,
      currentWorkspace?.id,
      handleCreateTask,
      loadBotConversations,
      markTaskSwitchStart,
      selectTaskAfterDraftFlush,
    ],
  );
  const handleReopenBot = useCallback(
    async (task: Task) => {
      const workspaceId = currentWorkspace?.id;
      if (!workspaceId) {
        addToast({
          type: "error",
          title: "Select a workspace first",
          message: "Bot recovery needs an active workspace so the replacement stays local.",
        });
        return;
      }
      if (!window.electronAPI?.reopenBotConversation) {
        addToast({
          type: "error",
          title: "Restart CoWork OS to recover this bot",
          message: "The recovery control is not available in this running app instance yet.",
        });
        return;
      }
      try {
        const reopened = await window.electronAPI.reopenBotConversation({
          workspaceId,
          taskId: task.id,
          branchToWorkspace: task.workspaceId !== workspaceId,
        });
        setBotConversationTasks((previous) => [
          reopened,
          ...previous.filter((candidate) => candidate.id !== reopened.id),
        ]);
        tasksRef.current = upsertTaskPreservingIdentity(tasksRef.current, reopened, {
          prependIfMissing: true,
        });
        setTasks((previous) =>
          upsertTaskPreservingIdentity(previous, reopened, { prependIfMissing: true }),
        );
        clearRemoteTaskView();
        markTaskSwitchStart(reopened.id);
        void selectTaskAfterDraftFlush(reopened.id);
        setCurrentView("main");
        await loadBotConversations();
        addToast({
          type: "success",
          title: "Bot conversation reopened",
          message:
            "The old transcript was preserved and a fresh workspace-local conversation is ready.",
        });
      } catch (error) {
        addToast({
          type: "error",
          title: "Could not recover bot conversation",
          message:
            error instanceof Error
              ? error.message.replace(/^BOT_[A-Z_]+:\s*/, "")
              : "The old transcript was preserved. Try again or repair the bot team.",
        });
      }
    },
    [
      addToast,
      clearRemoteTaskView,
      currentWorkspace?.id,
      loadBotConversations,
      markTaskSwitchStart,
      selectTaskAfterDraftFlush,
    ],
  );
  const handleOpenBotMemory = useCallback(
    (workspaceId: string, botName: string, botId?: string) => {
      requestBotMemoryContext(workspaceId, botName, botId);
      setSettingsTab("memory");
      setCurrentView("settings");
    },
    [],
  );
  const handleOpenMissionControl = useCallback(() => {
    setMissionControlInitialCompanyId(null);
    setMissionControlInitialIssueId(null);
    setCurrentView("missionControl");
  }, []);

  const isBotViewActive =
    currentView === "main" &&
    !remoteTaskView &&
    selectedTask?.agentConfig?.botConversation === true;
  // Follow navigation into a bot, but let the user browse Sessions while that
  // conversation stays open.
  useEffect(() => {
    if (isBotViewActive) setSidebarPanelTab("bots");
  }, [isBotViewActive, selectedTaskId]);

  const addToastRef = useRef(addToast);
  useEffect(() => {
    addToastRef.current = addToast;
  });

  // Cmd/Ctrl+Shift+Enter while a session works: a new session starts from this conversation
  // and runs the message, while you stay where you are.
  const handleSendInBackground = useCallback(
    async ({ taskId, message }: { taskId: string; message: string }): Promise<boolean> => {
      if (!hasHostMethod("forkTaskSession")) return false;
      try {
        const forked = (await window.electronAPI.forkTaskSession({
          taskId,
          branchLabel: "background",
          initialMessage: message,
        })) as Task | null;
        if (!forked?.id) return false;
        void refreshTaskLists();
        addToastRef.current({
          type: "success",
          title: "Running in the background",
          message: forked.title,
          taskId: forked.id,
          action: {
            label: "Open",
            callback: () => handleSelectTaskFromShell(forked.id),
            dismissOnClick: true,
          },
        });
        return true;
      } catch (error) {
        console.error("Failed to send in background:", error);
        return false;
      }
    },
    [handleSelectTaskFromShell, refreshTaskLists],
  );
  const notifySidebarDestinationUnavailable = useCallback((label: string) => {
    addToastRef.current({
      id: "sidebar-destination-unavailable",
      type: "info",
      title: `${label} is unavailable`,
      message: `${label} requires a host service that is unavailable in this session.`,
    });
  }, []);

  const handleSidebarNavigate = useCallback(
    (id: SidebarDestinationId) => {
      const destination = getSidebarDestination(id);
      const available = isSidebarDestinationAvailable(destination);
      // Agents still shows the bot roster when the host cannot open the hub.
      if (!available && destination.panel !== "bots") {
        notifySidebarDestinationUnavailable(destination.label);
        return;
      }
      setSidebarPanelTab(destination.panel === "bots" ? "bots" : "sessions");
      // In a narrow window the sidebar would cover the page that opens.
      if (destination.panel && !(isNarrowWindow && available)) showLeftSidebar();
      if (!available) return;
      closeSidebarDrawer();

      switch (id) {
        case "home":
          // Home itself, also from an open session: the session keeps its place in the list.
          void handleClearTaskViewRef.current();
          return;
        case "work":
          setCurrentView("work");
          return;
        case "team":
          setCurrentView("team");
          return;
        case "inbox":
          setCurrentView("inboxAgent");
          return;
        case "agents":
          setCurrentView("agents");
          return;
        case "automations":
          setFocusAutomationRoutine(null);
          setCurrentView("automations");
          return;
        case "library":
          setCurrentView("library");
          return;
        case "gitChanges":
          setCurrentView("git");
          return;
        case "devices":
          setCurrentView("devices");
          return;
        case "missionControl":
          handleOpenMissionControl();
          return;
        case "build":
          setCurrentView("build");
          return;
        case "studio":
          setCurrentView("studio");
          return;
        case "projectPlan":
          setProjectWorkspace(null);
          setCurrentView("project");
          return;
        case "personalApps":
          setPersonalAppRecord(null);
          setPersonalAppNavigation((count) => count + 1);
          setPersonalAppPrompt(undefined);
          setPersonalAppSelection(null);
          setCurrentView("personalApps");
          return;
      }
    },
    [
      closeSidebarDrawer,
      handleOpenMissionControl,
      isNarrowWindow,
      notifySidebarDestinationUnavailable,
      showLeftSidebar,
    ],
  );

  const handleOpenSidebarApp = useCallback(
    (appId: string) => {
      closeSidebarDrawer();
      openPersonalApp(appId);
    },
    [closeSidebarDrawer, openPersonalApp],
  );

  const handleOpenWorkspaceStudio = useCallback(
    (workspace: Workspace) => {
      closeSidebarDrawer();
      setOpenStudioFolder({ id: workspace.id, name: workspace.name });
      setCurrentView("studio");
    },
    [closeSidebarDrawer, setCurrentView],
  );

  useEffect(() => {
    const openCrew = (event: Event) => {
      setOpenStudioCrew((event as CustomEvent<{ filmId: string }>).detail.filmId);
      setCurrentView("studio");
    };
    window.addEventListener(OPEN_CREW_EVENT, openCrew);
    return () => window.removeEventListener(OPEN_CREW_EVENT, openCrew);
  }, [setCurrentView]);

  const handleOpenWorkspacePlan = useCallback(
    (workspace: Workspace) => {
      closeSidebarDrawer();
      setProjectWorkspace(workspace);
      setCurrentView("project");
    },
    [closeSidebarDrawer],
  );

  const handleSidebarRailOpenSettings = useCallback(() => {
    if (!hasHostMethod("getLLMSettings") || !hasHostMethod("getLLMConfigStatus")) {
      notifySidebarDestinationUnavailable("Settings");
      return;
    }
    setCurrentView("settings");
  }, [notifySidebarDestinationUnavailable]);

  const handleViewUpdate = useCallback(() => {
    // The update window carries the whole flow; Settings is the fallback.
    if (window.electronAPI?.openUpdateWindow) {
      void window.electronAPI.openUpdateWindow().catch(() => {
        setSettingsTab("updates");
        setCurrentView("settings");
      });
      return;
    }
    setSettingsTab("updates");
    setCurrentView("settings");
  }, []);

  // Only while the panel is hidden; kept stable so the memoized rail skips unrelated renders.
  const stripSelectedTaskId = currentView === "main" ? listedTaskId : null;
  const sidebarStrip = useMemo(
    () =>
      leftSidebarCollapsed
        ? {
            tasks,
            currentWorkspace,
            selectedTaskId: stripSelectedTaskId,
            attentionWaiting,
            unseenCompletedTaskIds,
            pairedComputers,
            onSelectTask: handleSelectTaskFromShell,
            onNewSession: () => void handleNewSessionRef.current(),
            onNewProjectSession: handleNewProjectSession,
            onProjectWorkspaceIdsChange: handleSidebarProjectWorkspaceIdsChange,
            onSessionOrderChange: handleSidebarSessionOrderChange,
          }
        : undefined,
    [
      attentionWaiting,
      currentWorkspace,
      handleNewProjectSession,
      handleSelectTaskFromShell,
      handleSidebarProjectWorkspaceIdsChange,
      handleSidebarSessionOrderChange,
      leftSidebarCollapsed,
      pairedComputers,
      stripSelectedTaskId,
      tasks,
      unseenCompletedTaskIds,
    ],
  );

  // One rail for the shell views and Settings, so its pins, order and More
  // menu read the same everywhere.
  const sidebarRail = (
    <SidebarRail
      activeId={getActiveSidebarDestination(
        currentView,
        sidebarPanelTab,
        sidebarDestinationContext,
      )}
      settingsActive={currentView === "settings"}
      onNavigate={handleSidebarNavigate}
      onOpenSettings={handleSidebarRailOpenSettings}
      workspaceId={currentWorkspace?.id}
      updateAvailable={Boolean(updateInfo?.available)}
      updateSupported={updateInfo?.supported !== false}
      onViewUpdate={handleViewUpdate}
      strip={sidebarStrip}
    />
  );

  const handleSelectChildTaskFromMainContent = useCallback(
    (taskId: string) => {
      const task = tasksRef.current.find((candidate) => candidate.id === taskId);
      if (task && isSynthesisChildTask(task)) return;
      markTaskSwitchStart(taskId);
      void selectTaskAfterDraftFlush(taskId);
    },
    [markTaskSwitchStart, selectTaskAfterDraftFlush],
  );
  const handleSubmitInputRequestFromMainContent = useCallback(
    (requestId: string, answers: Record<string, { optionLabel?: string; otherText?: string }>) => {
      if (remoteTaskViewRef.current) {
        void answerRemoteRequest({ kind: "question", requestId, status: "submitted", answers });
        return;
      }
      void handleInputRequestResponse({
        requestId,
        status: "submitted",
        answers,
      });
    },
    [answerRemoteRequest, handleInputRequestResponse],
  );
  const handleDismissInputRequestFromMainContent = useCallback(
    (requestId: string) => {
      if (remoteTaskViewRef.current) {
        void answerRemoteRequest({ kind: "question", requestId, status: "dismissed" });
        return;
      }
      void handleInputRequestResponse({
        requestId,
        status: "dismissed",
      });
    },
    [answerRemoteRequest, handleInputRequestResponse],
  );
  const handleViewTaskOutputsFromMainContent = useCallback(
    (taskId: string, primaryOutputPath?: string) => {
      setCurrentView("main");
      clearRemoteTaskView();
      markTaskSwitchStart(taskId);
      void selectTaskAfterDraftFlush(taskId);
      setRightSidebarCollapsed(false);
      if (primaryOutputPath) {
        setRightPanelHighlight({ taskId, path: primaryOutputPath });
      }
      setUnseenOutputTaskIds((prev) => prev.filter((id) => id !== taskId));
      setUnseenCompletedTaskIds((prev) => prev.filter((id) => id !== taskId));
    },
    [clearRemoteTaskView, markTaskSwitchStart, selectTaskAfterDraftFlush],
  );
  const handleRightPanelHighlightConsumed = useCallback(() => {
    setRightPanelHighlight((prev) => (prev && prev.taskId === selectedTaskId ? null : prev));
  }, [selectedTaskId]);

  const openTaskById = useCallback(
    async (taskId: string, loadedTask?: Task) => {
      const existingTask = loadedTask ?? tasksRef.current.find((task) => task.id === taskId);
      if (openPairedSession(existingTask)) return;
      const requestId = ++selectedTaskRequestSeqRef.current;
      setCurrentView("main");
      clearRemoteTaskView();

      if (existingTask) {
        if (loadedTask) {
          setTasks((prev) =>
            upsertTaskPreservingIdentity(prev, loadedTask, { prependIfMissing: true }),
          );
        }
        markTaskSwitchStart(taskId);
        void selectTaskAfterDraftFlush(taskId);
        return;
      }

      if (!window.electronAPI?.getTask) return;

      try {
        const task = (await window.electronAPI.getTask(taskId)) as Task | null;
        if (!task || requestId !== selectedTaskRequestSeqRef.current) return;

        setTasks((prev) => upsertTaskPreservingIdentity(prev, task, { prependIfMissing: true }));
        if (openPairedSession(task)) return;
        markTaskSwitchStart(task.id);
        void selectTaskAfterDraftFlush(task.id);
      } catch (error) {
        console.error("Failed to open task from shell navigation:", error);
      }
    },
    [clearRemoteTaskView, markTaskSwitchStart, openPairedSession, selectTaskAfterDraftFlush],
  );
  openTaskByIdRef.current = openTaskById;

  const reportMissingSearchMessage = useCallback(() => {
    addToastRef.current({
      type: "info",
      title: "Opened the conversation",
      message: "The exact message location is unavailable for this search result.",
    });
  }, []);
  const onTranscriptSearchJumpResult = useCallback(
    (requestId: number, found: boolean) => {
      if (found || requestId !== selectedTaskRequestSeqRef.current) return;
      setMessageSearchLocation(null);
      reportMissingSearchMessage();
    },
    [reportMissingSearchMessage],
  );
  const openMessageSearchHit = async (target: CommandMenuMessageTarget) => {
    const requestId = ++selectedTaskRequestSeqRef.current;
    const sourceView = currentViewRef.current;
    const isCurrent = () =>
      selectedTaskRequestSeqRef.current === requestId &&
      currentWorkspaceRef.current?.id === target.workspaceId &&
      currentViewRef.current === sourceView;
    if (!isCurrent()) return;
    try {
      // The message is shown here, so the session leaves its own window for it.
      if (
        isOpenElsewhere(target.taskId) &&
        !(await sessionWindowsApi()?.returnToMain(target.taskId))
      )
        return;
      const task = (await window.electronAPI.getTask(target.taskId)) as Task | null;
      if (!isCurrent()) return;
      if (!task || task.id !== target.taskId || task.workspaceId !== target.workspaceId) {
        addToast({
          type: "info",
          title: "Conversation unavailable",
          message: "This conversation is no longer available in this workspace.",
        });
        return;
      }
      const eventId = target.eventId;
      const [context] = await Promise.all([
        eventId
          ? loadMessageSearchContext(window.electronAPI, task.id, eventId, isCurrent).catch(
              () => null,
            )
          : null,
        composerDraft.flush(),
      ]);
      if (!isCurrent()) return;
      if (task.id !== selectedTaskIdRef.current && !canLeaveWorkbench()) return;
      requestedTaskIdRef.current = task.id;
      clearRemoteTaskView();
      replayControls.reset();
      setTasks((prev) => upsertTaskPreservingIdentity(prev, task, { prependIfMissing: true }));
      markTaskSwitchStart(task.id);
      setSelectedTaskId(task.id);
      setCurrentView("main");
      setMessageSearchLocation(
        context && eventId
          ? {
              workspaceId: target.workspaceId,
              jump: {
                requestId,
                taskId: task.id,
                eventId,
                query: target.query,
                snippet: target.snippet,
              },
              events: context,
            }
          : null,
      );
      if (!context) reportMissingSearchMessage();
    } catch {
      if (isCurrent()) {
        addToast({
          type: "error",
          title: "Could not open conversation",
          message: "Try opening the search result again.",
        });
      }
    }
  };

  // Library → Open session: reopen the conversation that produced an output.
  const openLibrarySourceTask = async (taskId: string) => {
    const requestId = ++selectedTaskRequestSeqRef.current;
    try {
      const task = await window.electronAPI.getTask(taskId);
      if (requestId !== selectedTaskRequestSeqRef.current || currentViewRef.current !== "library")
        return;
      if (!task) throw new Error("The session is no longer available.");
      await openTaskById(taskId, task);
    } catch (error) {
      addToast({
        type: "error",
        title: "Could not open the session",
        message: ipcErrorMessage(error) || "The session is unavailable.",
      });
    }
  };

  // Library → Use in a new session: stage the saved output in the new-session draft of the current
  // workspace (or its source workspace when none is open) and show the composer.
  const reuseLibraryArtifact = async (file: LibraryArtifactFile) => {
    const requestId = ++selectedTaskRequestSeqRef.current;
    let destination = currentWorkspace;
    if (!destination) {
      destination = await window.electronAPI.selectWorkspace(file.metadata.workspaceId);
    } else if (selectedTaskId && shouldUseFreshTempWorkspaceForNewSession(destination)) {
      destination = await window.electronAPI.getTempWorkspace({ createNew: true });
    }
    if (!destination) throw new Error("Choose a workspace for the new task.");
    await composerDraft.flush();
    await prepareArtifactDraft(destination.id, file.metadata.artifactId);
    if (requestId !== selectedTaskRequestSeqRef.current || currentViewRef.current !== "library")
      return;
    restoredSelectionWorkspaceRef.current = destination.id;
    selectionRestorationSettledWorkspaceRef.current = destination.id;
    requestedTaskIdRef.current = null;
    clearRemoteTaskView();
    setSelectedTaskId(null);
    setEvents([]);
    setCurrentWorkspace(destination);
    setCurrentView("main");
  };

  // Command menu (Cmd/Ctrl+K): actions, loaded sessions, Settings sections and message text.
  const sessionCommands = useSyncExternalStore(subscribeSessionCommands, getSessionCommands);
  const meetingRecorder = useMeetingRecorder();
  const meetingRecorderState = meetingRecorder.available
    ? (meetingRecorder.status?.state ?? "idle")
    : null;
  // The person's own keys, from Settings > Keyboard shortcuts.
  const shortcutOverrides = useShortcutOverrides();
  const commandMenuActions = useMemo<CommandMenuActionSpec[]>(() => {
    const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
    return [
      {
        id: "new-session",
        title: "New session",
        keywords: ["new task", "create", "start", "chat"],
        shortcut: isMac ? "⌘N" : undefined,
        action: { type: "new-session" },
      },
      ...(canContinueChats()
        ? [
            {
              id: "continue-chat",
              title: "Continue a chat from Claude Code or an agent",
              keywords: ["resume", "import", "terminal", "codex", "earlier", "history", "outside"],
              action: { type: "continue-chat" as const },
            },
          ]
        : []),
      {
        id: "open-settings",
        title: "Open Settings",
        keywords: ["preferences", "options", "configure"],
        shortcut: isMac ? "⌘," : undefined,
        action: { type: "open-settings" },
      },
      ...currentWorkspaceApps.map((app) => ({
        id: `open-personal-app-${app.id}`,
        title: `Open ${app.definition.name}`,
        keywords: ["my apps", "personal app"],
        action: { type: "open-personal-app" as const, appId: app.id },
      })),
      ...SIDEBAR_DESTINATIONS.filter(
        (destination) =>
          (destination.isVisible?.(sidebarDestinationContext) ?? true) &&
          isSidebarDestinationAvailable(destination),
      ).map((destination) => ({
        id: `go-${destination.id}`,
        title: `Go to ${destination.label}`,
        keywords: ["open", "show", "navigate"],
        action: { type: "navigate" as const, destination: destination.id },
      })),
      {
        id: "next-attention-session",
        title: "Next session that needs you",
        keywords: ["unread", "attention", "waiting", "approval", "question", "finished"],
        shortcut: shortcutKeys("next-attention", isMac, shortcutOverrides),
        action: { type: "next-attention-session" },
      },
      {
        id: "mark-all-read",
        title: "Mark all sessions as read",
        keywords: ["clear", "unread", "dots", "seen"],
        action: { type: "mark-all-read" },
      },
      themeSwitchAction(themeSwitchLabel),
      ...(meetingRecorderState === "idle"
        ? [
            {
              id: "meeting-recorder-start",
              title: "Record a meeting",
              keywords: ["meeting", "record", "transcript", "notes", "call", "audio"],
              action: { type: "meeting-recorder" as const, command: "start" as const },
            },
          ]
        : meetingRecorderState === "recording"
          ? [
              {
                id: "meeting-recorder-stop",
                title: "Stop recording the meeting and save it",
                keywords: ["meeting", "record", "stop", "save"],
                action: { type: "meeting-recorder" as const, command: "stop" as const },
              },
            ]
          : []),
      {
        id: "show-shortcuts",
        title: "Keyboard shortcuts",
        keywords: ["keys", "hotkeys", "help"],
        shortcut: shortcutKeys("shortcut-list", isMac, shortcutOverrides),
        action: { type: "show-shortcuts" },
      },
      // Actions on the session on screen: rename, pin, fork, copy as Markdown…
      ...(currentView === "main" && selectedTaskId
        ? sessionCommands.map((command) => ({
            id: command.id,
            title: command.title,
            keywords: command.keywords,
            shortcut: command.shortcut,
            action: { type: "session-command" as const, id: command.id },
          }))
        : []),
    ];
  }, [
    currentView,
    meetingRecorderState,
    currentWorkspaceApps,
    selectedTaskId,
    sessionCommands,
    shortcutOverrides,
    sidebarDestinationContext,
    themeSwitchLabel,
  ]);
  const keyboardShortcuts = useMemo(
    () =>
      buildKeyboardShortcuts(
        typeof navigator !== "undefined" && /Mac/i.test(navigator.platform),
        shortcutOverrides,
      ),
    [shortcutOverrides],
  );
  const commandMenuTasks = useMemo(
    () => tasks.filter((task) => !task.parentTaskId && shouldShowTaskInSidebarSessions(task)),
    [tasks],
  );
  const closeCommandMenu = useCallback(() => setCommandMenuOpen(false), []);
  const openCommandMenu = useCallback((scope: CommandMenuScope) => {
    setCommandMenuScope(scope);
    setCommandMenuOpenCount((count) => count + 1);
    setCommandMenuOpen(true);
  }, []);
  // Resolve priorities only when invoked. A fresh completion cannot jump a waiting decision.
  const attentionNavigationRef = useRef({
    attentionWaiting,
    deferred: workQuestions.deferred,
    unseenCompletedTaskIds,
  });
  attentionNavigationRef.current = {
    attentionWaiting,
    deferred: workQuestions.deferred,
    unseenCompletedTaskIds,
  };
  const goToNextAttentionSession = useCallback(() => {
    const current = attentionNavigationRef.current;
    if (
      currentViewRef.current === "work" &&
      !attentionSessionOrder(
        tasksRef.current,
        current.attentionWaiting,
        current.deferred,
        [],
        snoozedSessions().back,
      ).length &&
      tryNextWorkReview()
    )
      return;
    const waiting = attentionSessionOrder(
      tasksRef.current,
      current.attentionWaiting,
      current.deferred,
      current.unseenCompletedTaskIds,
      snoozedSessions().back,
    );
    const next = nextAttentionSessionId(
      sidebarSessionOrderRef.current,
      waiting,
      currentViewRef.current === "main" ? listedTaskIdRef.current : null,
    );
    if (next) {
      void openTaskById(next);
      return;
    }
    addToastRef.current({
      type: "info",
      title: waiting.length > 0 ? "No other session needs you" : "No sessions need you",
      durationMs: 2500,
    });
  }, [openTaskById]);
  const handleCommandMenuAction = useCallback(
    (action: CommandMenuAction) => {
      if (action.type === "new-session") void handleNewSessionRef.current();
      // After the menu closes, so the dialog gets the focus.
      else if (action.type === "continue-chat") queueMicrotask(() => setContinueChat({}));
      else if (action.type === "open-personal-app") openPersonalApp(action.appId);
      else if (action.type === "open-settings") setCurrentView("settings");
      else if (action.type === "next-attention-session") goToNextAttentionSession();
      else if (action.type === "mark-all-read") setUnseenCompletedTaskIds([]);
      else if (action.type === "toggle-theme") toggleThemeRef.current();
      else if (action.type === "meeting-recorder") {
        const command =
          action.command === "start"
            ? window.electronAPI.startMeetingRecording()
            : window.electronAPI.stopMeetingRecording();
        void command
          .then((status) => {
            if (action.command === "start" && status.lastError) {
              addToastRef.current({ type: "error", title: status.lastError, durationMs: 5000 });
            }
          })
          .catch((error: unknown) =>
            addToastRef.current({
              type: "error",
              title: error instanceof Error ? error.message : "The meeting recorder failed.",
              durationMs: 5000,
            }),
          );
      }
      // The menu closes after running a row; reopen it on the shortcut list.
      else if (action.type === "show-shortcuts") queueMicrotask(() => openCommandMenu("shortcuts"));
      // After the menu closes, so a rename dialog or the find bar gets the focus.
      else if (action.type === "session-command")
        queueMicrotask(() => runSessionCommand(action.id));
      else handleSidebarNavigate(action.destination as SidebarDestinationId);
    },
    [goToNextAttentionSession, handleSidebarNavigate, openCommandMenu, openPersonalApp],
  );
  const handleCommandMenuOpenSetting = useCallback(
    (target: SettingsTarget, anchor?: SettingsAnchor) => {
      setSettingsTab({ target, anchor });
      setSettingsNavKey((key) => key + 1);
      setCurrentView("settings");
    },
    [],
  );
  /** Settings took the picked setting over, so opening Settings again only opens its page. */
  const handleInitialSettingOpened = useCallback(() => {
    setSettingsTab((tab) => (typeof tab === "string" ? tab : { target: tab.target }));
  }, []);
  useEffect(() => {
    const toggleCommandMenu = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isCommandMenuShortcut(event)) return;
      const menuOpen = !!document.querySelector(".command-menu");
      // A modal owns the keyboard; the menu's own dialog may be toggled closed. Non-modal
      // dialogs, such as a sidebar notice tip, do not block the menu.
      if (
        !menuOpen &&
        document.querySelector('[aria-modal="true"], dialog[open], .modal-overlay')
      ) {
        return;
      }
      event.preventDefault();
      if (document.querySelector(".command-menu")) setCommandMenuOpen(false);
      else openCommandMenu("all");
    };
    window.addEventListener("keydown", toggleCommandMenu);
    return () => window.removeEventListener("keydown", toggleCommandMenu);
  }, [openCommandMenu]);
  // Shortcut list (Cmd/Ctrl+/), next session that needs you (Cmd/Ctrl+Shift+U), and
  // Ctrl+1–9 (macOS) / Alt+1–9 (elsewhere) for the session at that place in the sidebar.
  useEffect(() => {
    const isMac = /Mac/i.test(navigator.platform);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const menuOpen = !!document.querySelector(".command-menu");
      if (isShortcutListShortcut(event)) {
        if (
          !menuOpen &&
          document.querySelector('[aria-modal="true"], dialog[open], .modal-overlay')
        ) {
          return;
        }
        event.preventDefault();
        openCommandMenu("shortcuts");
        return;
      }
      // The rest act on the page behind, so a dialog (the menu included) blocks them.
      if (document.querySelector('[aria-modal="true"], dialog[open], .modal-overlay')) return;
      if (isNextAttentionShortcut(event, isMac)) {
        event.preventDefault();
        goToNextAttentionSession();
        return;
      }
      if (matchesShortcut("open-in-editor", event, isMac)) {
        if (isBrowserHost || event.repeat) return;
        event.preventDefault();
        if (runSessionCommand(OPEN_IN_EDITOR_COMMAND)) return;
        const sessionOpen = currentView === "main" && Boolean(selectedTaskId || remoteTaskView);
        const workspacePath = shortcutProject(sessionOpen, currentWorkspaceRef.current);
        if (workspacePath) void openInCodeEditor({ workspacePath });
        return;
      }
      const position = sessionPositionFromShortcut(event, isMac);
      if (position === null) return;
      const taskId = sessionIdAtPosition(sidebarSessionOrderRef.current, position);
      if (!taskId) return;
      event.preventDefault();
      void openTaskById(taskId);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    currentView,
    goToNextAttentionSession,
    isBrowserHost,
    openCommandMenu,
    openTaskById,
    remoteTaskView,
    selectedTaskId,
  ]);

  const handleSelectBotConversation = useCallback(
    async (conversationId: string) => {
      const workspaceId = currentWorkspaceRef.current?.id || currentWorkspace?.id;
      let selectedConversation = botConversationTasks.find(
        (candidate) => candidate.id === conversationId && isBotConversation(candidate),
      );
      if (!selectedConversation || !workspaceId) {
        await openTaskById(conversationId);
        return;
      }
      if (selectedConversation.workspaceId !== workspaceId && !isTempWorkspaceId(workspaceId)) {
        await openTaskById(conversationId);
        return;
      }
      try {
        selectedConversation = await continueBotConversationInWorkspace(
          selectedConversation,
          workspaceId,
        );
      } catch (error) {
        addToast({
          type: "error",
          title: "Could not open bot conversation",
          message:
            error instanceof Error
              ? error.message.replace(/^BOT_[A-Z_]+:\s*/, "")
              : "The old transcript was preserved. Try again or reopen the bot team.",
        });
        return;
      }

      clearRemoteTaskView();
      setBotConversationTasks((previous) =>
        upsertTaskPreservingIdentity(previous, selectedConversation!, { prependIfMissing: true }),
      );
      tasksRef.current = upsertTaskPreservingIdentity(tasksRef.current, selectedConversation, {
        prependIfMissing: true,
      });
      setTasks((prev) =>
        upsertTaskPreservingIdentity(prev, selectedConversation!, { prependIfMissing: true }),
      );
      markTaskSwitchStart(selectedConversation.id);
      void selectTaskAfterDraftFlush(selectedConversation.id);
      setCurrentView("main");
    },
    [
      addToast,
      botConversationTasks,
      clearRemoteTaskView,
      continueBotConversationInWorkspace,
      currentWorkspace?.id,
      markTaskSwitchStart,
      openTaskById,
      selectTaskAfterDraftFlush,
      setBotConversationTasks,
    ],
  );

  const openBotConversationByDeepLink = useCallback(
    async (route: { botId: string; conversationId?: string }) => {
      if (!route?.botId) return;
      try {
        const workspaceId = currentWorkspaceRef.current?.id || currentWorkspace?.id;
        if (!workspaceId) throw new Error("Select a workspace before opening a bot.");
        let task: Task | null | undefined;
        if (route.conversationId) {
          task = (await window.electronAPI.getTask(route.conversationId)) as Task | null;
          if (
            !task ||
            !isBotConversation(task) ||
            task.assignedAgentRoleId !== route.botId ||
            (task.workspaceId !== workspaceId && !isTempWorkspaceId(workspaceId))
          ) {
            throw new Error("That bot conversation could not be found.");
          }
          task = await continueBotConversationInWorkspace(task, workspaceId);
        } else {
          const candidates = (await window.electronAPI.listBotConversations({
            workspaceId,
            includeAllWorkspaces: isTempWorkspaceId(workspaceId),
            agentRoleId: route.botId,
            includeArchivedSessions: false,
            limit: 500,
            offset: 0,
          })) as Task[];
          task = selectLatestBotConversation(candidates, route.botId);
          if (task) task = await continueBotConversationInWorkspace(task, workspaceId);
          if (!task) {
            const role = await window.electronAPI.getAgentRole(route.botId);
            if (!role) throw new Error("That bot could not be found.");
            await handleNewBotConversation(route.botId);
            return;
          }
        }
        const resolvedTask = task as Task;
        clearRemoteTaskView();
        setTasks((prev) =>
          upsertTaskPreservingIdentity(prev, resolvedTask, { prependIfMissing: true }),
        );
        setBotConversationTasks((prev) =>
          prev.some((candidate) => candidate.id === resolvedTask.id)
            ? prev.map((candidate) => (candidate.id === resolvedTask.id ? resolvedTask : candidate))
            : [resolvedTask, ...prev],
        );
        markTaskSwitchStart(resolvedTask.id);
        void selectTaskAfterDraftFlush(resolvedTask.id);
        setCurrentView("main");
      } catch (error) {
        console.error("Failed to open bot deeplink:", error);
        addToast({
          type: "error",
          title: "Could not open bot conversation",
          message: error instanceof Error ? error.message : "Please try again.",
        });
      }
    },
    [
      addToast,
      clearRemoteTaskView,
      continueBotConversationInWorkspace,
      currentWorkspace?.id,
      handleNewBotConversation,
      markTaskSwitchStart,
      selectTaskAfterDraftFlush,
    ],
  );

  useEffect(() => {
    if (!shouldClearUnseenOutputBadges(currentView === "main", effectiveRightCollapsed)) return;
    if (unseenOutputTaskIds.length > 0) {
      setUnseenOutputTaskIds([]);
    }
  }, [currentView, effectiveRightCollapsed, unseenOutputTaskIds.length]);

  useEffect(() => {
    if (!selectedTaskId || currentView !== "main") return;
    setUnseenCompletedTaskIds((prev) =>
      prev.includes(selectedTaskId) ? prev.filter((id) => id !== selectedTaskId) : prev,
    );
  }, [selectedTaskId, currentView]);

  useEffect(() => {
    setUnseenCompletedTaskIds((prev) => {
      if (prev.length === 0) return prev;
      const completedTaskIds = new Set(
        tasks.filter((task) => task.status === "completed").map((task) => task.id),
      );
      const next = prev.filter((taskId) => completedTaskIds.has(taskId));
      return next.length === prev.length ? prev : next;
    });
  }, [completedTaskIdsSignature]);

  // A session is open in one window at a time: its own, or this one.
  const sessionWindows = useSessionWindows();
  const openWindowsRef = useRef(0);
  useEffect(() => {
    if (ownSessionId) void openTaskByIdRef.current?.(ownSessionId);
  }, []);
  useEffect(() => {
    // What a window that closed did to its session, such as archiving it, shows in the list.
    if (!ownSessionId && sessionWindows.size < openWindowsRef.current) void refreshTaskLists();
    openWindowsRef.current = sessionWindows.size;
    // Its own window shows what a session finished.
    setUnseenCompletedTaskIds((prev) =>
      prev.some((id) => sessionWindows.has(id))
        ? prev.filter((id) => !sessionWindows.has(id))
        : prev,
    );
  }, [refreshTaskLists, sessionWindows]);
  useEffect(() => {
    if (ownSessionId || !selectedTaskId || !sessionWindows.has(selectedTaskId)) return;
    void selectTaskAfterDraftFlush(null);
  }, [selectTaskAfterDraftFlush, selectedTaskId, sessionWindows]);
  useEffect(
    () =>
      listenForSessionWindow(async (taskId) => {
        if (
          selectedTaskIdRef.current === taskId &&
          !ownSessionId &&
          !(await selectTaskAfterDraftFlush(null))
        )
          return;
        composerDraftStore.forgetTask(taskId);
        try {
          await sessionWindowsApi()?.open(taskId);
        } catch (error) {
          addToastRef.current({
            type: "error",
            title: "Couldn't open the window",
            message: error instanceof Error ? error.message : "Try again.",
          });
        }
      }),
    [selectTaskAfterDraftFlush],
  );
  useEffect(() => {
    const api = sessionWindowsApi();
    if (!api) return;
    if (ownSessionId) {
      return api.onCloseRequested(async () => {
        let close = canLeaveWorkbench();
        if (close) {
          try {
            await composerDraftStore.flushAll();
          } catch {
            // Nothing is lost with a session that was deleted.
            close =
              // Only a session of this computer has a window of its own.
              (await isSessionGone(ownSessionId!, []).catch(() => false)) ||
              window.confirm("The text you typed couldn't be saved. Close the window anyway?");
          }
        }
        await api.answerClose(close);
      });
    }
    const show = (target: MainWindowTarget) => {
      if (target.taskId) void openTaskByIdRef.current?.(target.taskId);
      else if (target.view === "main") void handleClearTaskViewRef.current();
      else if (target.view && isAppView(target.view)) {
        if (target.settings) {
          setSettingsTab(JSON.parse(target.settings) as typeof settingsTab);
          setSettingsNavKey((key) => key + 1);
        }
        setCurrentView(target.view);
      }
    };
    const stop = api.onMainTarget(show);
    void api
      .takeTarget()
      .then((target) => target && show(target))
      .catch(() => undefined);
    return stop;
  }, [canLeaveWorkbench, setCurrentView]);
  // Settings may be asked for together with one of its pages, so both are read once settled.
  useEffect(() => {
    if (!mainWindowView) return;
    setMainWindowView(null);
    void sessionWindowsApi()?.showInMain({
      view: mainWindowView.view,
      ...(mainWindowView.view === "settings" ? { settings: JSON.stringify(settingsTab) } : {}),
    });
  }, [mainWindowView, settingsTab]);
  const ownSessionTitle = ownSessionId ? selectedTask?.title : undefined;
  useEffect(() => {
    // The name in the system's window list.
    if (ownSessionTitle) document.title = ownSessionTitle;
  }, [ownSessionTitle]);

  useEffect(() => {
    if (!window.electronAPI?.onNavigateToTask) return;

    const unsubscribe = window.electronAPI.onNavigateToTask((taskId) => {
      void openTaskById(taskId);
    });

    return typeof unsubscribe === "function" ? unsubscribe : undefined;
  }, [openTaskById]);

  useEffect(() => {
    if (!window.electronAPI?.onNavigateToBotConversation) return;
    const unsubscribe = window.electronAPI.onNavigateToBotConversation((route) => {
      void openBotConversationByDeepLink(route);
    });
    return typeof unsubscribe === "function" ? unsubscribe : undefined;
  }, [openBotConversationByDeepLink]);

  // A "Needs you" item from the bell opens where it is decided: its session, its
  // automation, or Today for commitments and suggestions.
  const handleAttentionClick = (item: AttentionItem) => {
    if (item.ref.type === "workflow_step") {
      setFocusAutomationRoutine({ id: item.ref.routineId });
      setCurrentView("automations");
      return;
    }
    if (item.taskId) {
      void openTaskById(item.taskId);
      return;
    }
    handleClearTaskView();
  };

  const openPersonalAppRecord = useCallback(
    (scope: PersonalAppRecordScope) => {
      void window.electronAPI
        .listWorkspaces()
        .then((workspaces) => {
          if (!canLeaveWorkbench()) return;
          const workspace = workspaces.find((item) => item.id === scope.workspaceId);
          setPersonalAppPrompt(undefined);
          setPersonalAppSelection(null);
          setPersonalAppRecord(scope);
          setPersonalAppNavigation((count) => count + 1);
          setCurrentWorkspace(workspace ?? null);
          setCurrentView("personalApps");
        })
        .catch((error) => console.warn("Could not open reminder record", error));
    },
    [canLeaveWorkbench],
  );

  useEffect(
    () => window.electronAPI?.onNavigateToPersonalAppRecord?.(openPersonalAppRecord),
    [openPersonalAppRecord],
  );

  const handleNotificationClick = useCallback(
    (notification: NotificationPanelNotification) => {
      if (
        notification.openTarget === "personal_app_record" &&
        notification.workspaceId &&
        notification.personalAppId &&
        notification.personalAppRowId
      ) {
        openPersonalAppRecord({
          workspaceId: notification.workspaceId,
          appId: notification.personalAppId,
          rowId: notification.personalAppRowId,
        });
        return;
      }
      // Prioritize taskId to show the completed task result
      if (notification.taskId) {
        void openTaskById(notification.taskId);
        return;
      }
      if (notification.suggestionId) {
        void (async () => {
          const workspaces = notification.workspaceId
            ? await window.electronAPI.listWorkspaces().catch(() => [])
            : [];
          const targetWorkspace = workspaces.find(
            (candidate) => candidate.id === notification.workspaceId,
          );
          if (!canLeaveWorkbench()) return;
          if (targetWorkspace) setCurrentWorkspace(targetWorkspace);
          setCurrentView("home");
          setHomeAutomationFocusTick((tick) => tick + 1);
        })();
        return;
      }
      // A memory folder dream waiting for review opens Settings > Memory > Review.
      if (notification.openTarget === "memory_review") {
        setSettingsTab("memory");
        setMemoryReviewRequest((tick) => tick + 1);
        setCurrentView("settings");
        return;
      }
      // Fall back to scheduled tasks settings if only cronJobId
      if (notification.cronJobId) {
        setSettingsTab("scheduled");
        setCurrentView("settings");
      }
    },
    [openTaskById, openPersonalAppRecord],
  );
  // Browser sessions only: opt-in system notifications that open what the bell would.
  useBrowserNotifications(handleNotificationClick);
  useSnoozeReturns(currentView === "main" ? selectedTaskId : null);
  const canShowNotifications =
    !isBrowserHost ||
    (hasHostCapability("notifications.read") && hasHostCapability("notifications.manage"));
  // The memoized sidebar bell calls the latest navigation handlers, so its memo only has to
  // follow its data: the queue snapshot.
  const bellHandlersRef = useRef({ attention: handleAttentionClick, today: handleClearTaskView });
  bellHandlersRef.current = { attention: handleAttentionClick, today: handleClearTaskView };
  const openAttentionFromBell = useCallback(
    (item: AttentionItem) => bellHandlersRef.current.attention(item),
    [],
  );
  const openTodayFromBell = useCallback(() => bellHandlersRef.current.today(), []);
  // The bell lives in the panel header; the title bar shows it when the panel is hidden.
  const sidebarNotificationBell = useMemo(
    () =>
      canShowNotifications ? (
        <NotificationPanel
          placement="sidebar"
          onNotificationClick={handleNotificationClick}
          attention={attentionSnapshot.fromQueue ? attentionSnapshot.items : undefined}
          onAttentionClick={openAttentionFromBell}
          onOpenToday={openTodayFromBell}
        />
      ) : null,
    [
      attentionSnapshot,
      canShowNotifications,
      handleNotificationClick,
      openAttentionFromBell,
      openTodayFromBell,
    ],
  );
  const macShortcuts = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
  const commandMenuKeys = shortcutKeys("command-menu", macShortcuts, shortcutOverrides);
  const isLeftSidebarShown = !leftSidebarCollapsed || leftSidebar.drawerOpen;
  const showTitleBarNotifications =
    !ownSessionId &&
    canShowNotifications &&
    (leftSidebarCollapsed || !SIDEBAR_SHELL_VIEWS.has(currentView));

  // The available actions vary by host, window width and sidebar visibility.
  // Reserve their measured width for both long session titles and foreground tabs.
  const titleBarActionsRef = useRef<HTMLDivElement | null>(null);
  const titleBarActionsWidth = useElementWidth(
    titleBarActionsRef,
    Boolean(
      disclaimerAccepted && onboardingCompleted && (isBrowserHost || !restoringFirstWorkspace),
    ),
  );
  // Where the navbar draws its divider over the edge of a right-hand panel.
  const mainColumnRightEdge = useMainColumnRightEdge(
    currentView === "main",
    `${selectedTaskId ?? ""}:${remoteTaskView ? "remote" : "local"}:${effectiveRightCollapsed}`,
  );

  // Back/forward over app views and the open session, kept per tab (see useSessionTabs).
  const applyNavigationEntryRef = useRef<(entry: NavigationEntry<AppView>) => void>(() => {});
  useEffect(() => {
    applyNavigationEntryRef.current = (entry) => {
      if (entry.view !== "main") {
        setCurrentView(entry.view);
      } else if (entry.taskId) {
        void openTaskById(entry.taskId);
      } else {
        handleClearTaskView();
      }
    };
  });
  const sessionTabs = useSessionTabs<AppView>({
    currentView,
    selectedTaskId: listedTaskId,
    mainView: "main",
    isKnownView: isAppView,
    applyEntryRef: applyNavigationEntryRef,
    canLeave: canLeaveWorkbench,
    tasks,
    isTaskGone: (taskId) => isSessionGone(taskId, pairedComputersRef.current),
    saved: !ownSessionId,
  });
  const navigationAvailability = sessionTabs;
  const paneNavigation = usePaneNavigation(sessionTabs.store);
  const handleNavigateHistory = sessionTabs.navigateHistory;
  const { openInNewTab: openInNewSessionTab } = sessionTabs;
  const handleOpenTaskInNewTab = useCallback(
    (taskId: string, options?: { activate?: boolean }) => {
      // Tabs hold sessions of this computer; one of a paired computer opens in this tab.
      if (openPairedSession(tasksRef.current.find((task) => task.id === taskId))) return;
      openInNewSessionTab({ view: "main", taskId }, options);
    },
    [openInNewSessionTab, openPairedSession],
  );
  const handleOpenHomeInNewTab = useCallback(
    () => openInNewSessionTab({ view: "main", taskId: null }, { activate: true }),
    [openInNewSessionTab],
  );

  const closeSettings = useCallback(() => {
    setFocusAutomationOwner(null);
    setCurrentView("main");
  }, []);

  // Settings has no back button of its own, so with no history to step back
  // through, the navbar's back still leaves it.
  const canNavigateBack = navigationAvailability.canGoBack || currentView === "settings";
  const handleNavigateBack = useCallback(() => {
    if (!navigationAvailability.canGoBack && currentView === "settings") {
      closeSettings();
      return;
    }
    handleNavigateHistory(-1);
  }, [closeSettings, currentView, handleNavigateHistory, navigationAvailability.canGoBack]);

  useEffect(() => {
    if (isBrowserHost || !["main", "work", "library", "studio"].includes(currentView)) return;
    const navigate = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      const step = sessionHistoryStep(event, macShortcuts);
      if (!step || navigationModalOpen()) return;
      if (
        event.target instanceof Element &&
        event.target.closest(
          '.browser-workbench, .xterm, .monaco-editor, .cm-editor, [role="dialog"]',
        )
      )
        return;
      if (step < 0 ? !canNavigateBack : !navigationAvailability.canGoForward) return;
      event.preventDefault();
      handleNavigateHistory(step);
    };
    window.addEventListener("keydown", navigate);
    return () => window.removeEventListener("keydown", navigate);
  }, [
    currentView,
    isBrowserHost,
    macShortcuts,
    canNavigateBack,
    navigationAvailability.canGoForward,
    handleNavigateHistory,
  ]);

  // An automation focused for Settings, or a connector a notice asked it to
  // open, is a one-shot request: clear both however Settings was left, so the
  // next visit neither refocuses the automation nor reopens the connector.
  useEffect(() => {
    if (currentView !== "settings") {
      setFocusAutomationOwner(null);
      setSettingsConnector(undefined);
    }
  }, [currentView]);

  if (!hasElectronAPI) {
    const isHttpContext =
      typeof window !== "undefined" &&
      (window.location.protocol === "http:" || window.location.protocol === "https:");
    const isViteDevServer =
      typeof window !== "undefined" &&
      (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");

    if (isHttpContext && !isViteDevServer) {
      return (
        <Suspense fallback={<TaskViewSkeleton />}>
          <WebAccessClient />
        </Suspense>
      );
    }

    return (
      <div className="app">
        <div className="title-bar" />
        <div className="empty-state">
          <h2>Desktop bridge unavailable</h2>
          <p>
            CoWork OS is running without Electron preload APIs. Start it with `npm run dev` (not
            only `npm run dev:react`) or relaunch the desktop app.
          </p>
        </div>
      </div>
    );
  }

  // Show loading state while checking disclaimer/onboarding status
  if (
    disclaimerAccepted === null ||
    onboardingCompleted === null ||
    (!isBrowserHost && restoringFirstWorkspace)
  ) {
    return (
      <div className="app">
        {!usesNativeWindowFrame && <div className="title-bar" />}
        <TaskViewSkeleton />
      </div>
    );
  }

  // Show onboarding on first launch
  if (!onboardingCompleted) {
    return (
      <div className="app">
        <Suspense fallback={<TaskViewSkeleton />}>
          <Onboarding
            key={onboardingReset}
            onComplete={handleOnboardingComplete}
            initialDraft={firstTaskDraft}
            workspaceId={currentWorkspace?.id ?? null}
          />
        </Suspense>
      </div>
    );
  }

  // Show disclaimer after onboarding is completed but before main app
  if (!disclaimerAccepted) {
    return (
      <div className="app">
        {!usesNativeWindowFrame && <div className="title-bar" />}
        <DisclaimerModal onAccept={handleDisclaimerAccept} />
      </div>
    );
  }

  return (
    <div
      className={`app${RAIL_VIEWS.has(currentView) ? " app-shell" : ""}${ownSessionId ? " session-window" : ""}`}
    >
      {contextualConnectorSetup.request && (
        <ContextualConnectorSetup
          request={contextualConnectorSetup.request}
          onResolve={contextualConnectorSetup.resolve}
        />
      )}
      <PrivateBrowserPrompts />
      {isBrowserHost && <BrowserFolderPickerHost />}
      {isBrowserHost && (
        <Suspense fallback={null}>
          <LinkedWorkflowReview />
        </Suspense>
      )}
      <div
        className={`title-bar${RAIL_VIEWS.has(currentView) ? " title-bar-shell" : ""}`}
        style={
          {
            "--title-bar-main-right":
              mainColumnRightEdge === null ? undefined : `${mainColumnRightEdge}px`,
            "--title-bar-actions-width": titleBarActionsWidth
              ? `${titleBarActionsWidth}px`
              : undefined,
          } as React.CSSProperties
        }
      >
        <div className="title-bar-drag-handle" aria-hidden="true" />
        {mainColumnRightEdge !== null && SIDEBAR_SHELL_VIEWS.has(currentView) && (
          <div className="title-bar-divider" aria-hidden="true" />
        )}
        <div className="title-bar-left">
          <button
            type="button"
            className="title-bar-btn title-bar-history-btn"
            onClick={handleNavigateBack}
            disabled={!canNavigateBack}
            title={macShortcuts ? "Back (⌘[)" : "Back (Alt+Left)"}
            aria-keyshortcuts={macShortcuts ? "Meta+[" : "Alt+ArrowLeft"}
            aria-label="Back"
          >
            <ArrowLeft size={16} strokeWidth={1.9} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="title-bar-btn title-bar-history-btn"
            onClick={() => handleNavigateHistory(1)}
            disabled={!navigationAvailability.canGoForward}
            title={macShortcuts ? "Forward (⌘])" : "Forward (Alt+Right)"}
            aria-keyshortcuts={macShortcuts ? "Meta+]" : "Alt+ArrowRight"}
            aria-label="Forward"
          >
            <ArrowRight size={16} strokeWidth={1.9} aria-hidden="true" />
          </button>
          {/* Settings and the full-screen browser have no sidebar to toggle. */}
          <button
            type="button"
            className="title-bar-btn title-bar-sidebar-toggle"
            onClick={leftSidebar.toggle}
            hidden={!SIDEBAR_SHELL_VIEWS.has(currentView)}
            title={isLeftSidebarShown ? "Hide sidebar" : "Show sidebar"}
            aria-label={isLeftSidebarShown ? "Hide sidebar" : "Show sidebar"}
          >
            <svg
              aria-hidden="true"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#6b7280"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ display: "block", flexShrink: 0 }}
            >
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
              <line x1="9" y1="3" x2="9" y2="21" />
            </svg>
          </button>
        </div>
        {SIDEBAR_SHELL_VIEWS.has(currentView) && (
          <div
            id={TITLE_BAR_CONTEXT_SLOT_ID}
            className={`title-bar-context${leftSidebarCollapsed ? " title-bar-context-collapsed" : ""}`}
          />
        )}
        {!ownSessionId && sessionTabs.showStrip && RAIL_VIEWS.has(currentView) && (
          <Suspense fallback={null}>
            <SessionTabStrip
              store={sessionTabs.store}
              tasks={tasks}
              botTasks={botConversationTasks}
              attentionWaiting={attentionWaiting}
              onSelectTab={sessionTabs.selectTab}
              onCloseTab={sessionTabs.closeTab}
              onNewTab={handleOpenHomeInNewTab}
            />
          </Suspense>
        )}
        <div className="title-bar-spacer" />
        <div ref={titleBarActionsRef} className="title-bar-actions">
          {!ownSessionId && SIDEBAR_SHELL_VIEWS.has(currentView) && (
            <button
              type="button"
              className="title-bar-btn title-bar-search"
              title="Search sessions, messages, files and commands"
              aria-label="Search and commands"
              aria-haspopup="dialog"
              aria-keyshortcuts={ariaShortcutKeys(commandMenuKeys)}
              onClick={() => {
                if (!document.querySelector('[aria-modal="true"], dialog[open], .modal-overlay')) {
                  openCommandMenu("all");
                }
              }}
            >
              <MagnifyingGlassIcon size={16} aria-hidden="true" />
              <span>Search CoWork OS</span>
              <kbd>{commandMenuKeys}</kbd>
            </button>
          )}
          {showTitleBarNotifications && (
            <NotificationPanel
              onNotificationClick={handleNotificationClick}
              attention={attentionSnapshot.fromQueue ? attentionSnapshot.items : undefined}
              onAttentionClick={handleAttentionClick}
              onOpenToday={handleClearTaskView}
            />
          )}
          {isBrowserHost && (
            <button
              type="button"
              className="title-bar-btn title-bar-browser-signout"
              onClick={() => window.dispatchEvent(new Event("cowork-browser-sign-out"))}
              title="Sign out of this browser"
              aria-label="Sign out of this browser"
            >
              Sign out
            </button>
          )}
          {/* Tools stay available when the task inspector is closed. */}
          <TitleBarMoreMenu
            items={[
              ...(titleBarBrowserTaskId &&
              !isBotConversationSurface &&
              hasHostMethod("readFileForViewer")
                ? [
                    {
                      id: "files",
                      label: "Files",
                      icon: <FolderOpen />,
                      onSelect: () => {
                        handleRevealRightSidebar();
                        setFilesFocusRequest((count) => count + 1);
                      },
                    },
                  ]
                : []),
              ...(titleBarBrowserTaskId && !isBrowserHost && !ownSessionId
                ? [
                    {
                      id: "browser",
                      label: "Open browser",
                      icon: <Globe />,
                      onSelect: () =>
                        setBrowserWorkbenchRequest({
                          taskId: titleBarBrowserTaskId,
                          sessionId: "default",
                          requestId: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                        }),
                    },
                  ]
                : []),
              ...(titleBarBrowserTaskId && phoneScreenAvailable
                ? [
                    {
                      id: "phone-screen",
                      label: "Open phone screen",
                      icon: <Smartphone />,
                      onSelect: () => openPhoneScreen(titleBarBrowserTaskId),
                    },
                  ]
                : []),
              ...(showTitleBarTerminalToggle &&
              (!isBrowserHost || (Boolean(selectedTaskId) && hasHostMethod("createTerminalTab")))
                ? [
                    {
                      id: "terminal",
                      label: "Terminal",
                      icon: <SquareTerminal />,
                      active: terminalTabsOpen,
                      onSelect: () => setTerminalTabsOpen((open) => !open),
                    },
                  ]
                : []),
              {
                id: "theme",
                label: themeSwitchLabel,
                icon: getEffectiveTheme(themeMode) === "dark" ? <Sun /> : <Moon />,
                onSelect: toggleTheme,
              },
              // Focused density offers no way back from the title bar (it is
              // changed in Settings), as with the old standalone toggle.
              ...(uiDensity === "full"
                ? [
                    {
                      id: "density",
                      label: "Switch to Focused mode",
                      icon: <PanelTop />,
                      onSelect: () => handleUiDensityChange("focused"),
                    },
                  ]
                : []),
            ]}
          />
          {currentView === "main" &&
            (uiDensity === "full" || Boolean(selectedTaskId)) &&
            hasHostMethod("readFileForViewer") && (
              <button
                ref={rightPanelToggleRef}
                type="button"
                className="title-bar-btn title-bar-panel-toggle"
                onClick={handleRightSidebarToggle}
                title={effectiveRightCollapsed ? "Show panel" : "Hide panel"}
                aria-label={effectiveRightCollapsed ? "Show panel" : "Hide panel"}
              >
                <svg
                  aria-hidden="true"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#6b7280"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  style={{ display: "block", flexShrink: 0 }}
                >
                  <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                  <line x1="15" y1="3" x2="15" y2="21" />
                </svg>
                {effectiveRightCollapsed && unseenOutputCount > 0 && (
                  <span
                    className="title-bar-output-badge"
                    aria-label={`${unseenOutputCount} new outputs`}
                  >
                    {unseenOutputCount > 9 ? "9+" : unseenOutputCount}
                  </span>
                )}
              </button>
            )}
        </div>
        {/* Windows custom window controls (minimize, maximize, close) */}
        {isWindows && !isBrowserHost && (
          <div className="win-controls">
            <button
              type="button"
              className="win-control-btn"
              onClick={() => window.electronAPI.windowMinimize()}
              aria-label="Minimize"
            >
              <svg viewBox="0 0 10 10" aria-hidden="true">
                <line x1="0" y1="5" x2="10" y2="5" />
              </svg>
            </button>
            <button
              type="button"
              className="win-control-btn"
              onClick={() => window.electronAPI.windowMaximize()}
              aria-label="Maximize"
            >
              <svg viewBox="0 0 10 10" aria-hidden="true">
                <rect x="0.5" y="0.5" width="9" height="9" />
              </svg>
            </button>
            <button
              type="button"
              className="win-control-btn win-close"
              onClick={() => window.electronAPI.windowClose()}
              aria-label="Close"
            >
              <svg viewBox="0 0 10 10" aria-hidden="true">
                <line x1="0" y1="0" x2="10" y2="10" />
                <line x1="10" y1="0" x2="0" y2="10" />
              </svg>
            </button>
          </div>
        )}
      </div>
      {SIDEBAR_SHELL_VIEWS.has(currentView) && (
        <>
          {isBrowserHost && !browserProviderReady && currentView !== "git" && (
            <section className="browser-provider-notice" role="status">
              <div>
                <strong>No model provider is configured on this host.</strong>
                <span>Connect a provider before starting tasks from this browser.</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSettingsTab("llm");
                  setCurrentView("settings");
                }}
              >
                Open AI &amp; Models
              </button>
            </section>
          )}
          <div
            className={`app-layout ${leftSidebarCollapsed ? "sidebar-panel-collapsed" : ""} ${leftSidebar.drawerOpen ? "sidebar-drawer-open" : ""} ${effectiveRightCollapsed ? "right-collapsed" : ""}`}
          >
            {!ownSessionId && sidebarRail}
            {leftSidebar.drawerOpen && <SidebarDrawerBackdrop onClose={closeSidebarDrawer} />}
            {isLeftSidebarShown && (
              <Sidebar
                workspace={currentWorkspace}
                tasks={tasks}
                pairedComputers={pairedComputers}
                botTasks={botConversationTasks}
                selectedTaskId={listedTaskId}
                highlightSelection={currentView === "main"}
                selectedBotConversationProjection={selectedBotConversationProjection}
                botConversationProjections={botConversationProjections}
                activeTab={sidebarPanelTab}
                headerAccessory={sidebarNotificationBell}
                activeDestinationId={getActiveSidebarDestination(
                  currentView,
                  sidebarPanelTab,
                  sidebarDestinationContext,
                )}
                onNavigate={handleSidebarNavigate}
                pinnedPersonalApps={pinnedPersonalApps}
                onOpenPersonalApp={handleOpenSidebarApp}
                isDevicesActive={currentView === "devices"}
                isLoadingSessions={isInitialTaskListLoading}
                isLoadingMoreTasks={isLoadingMoreTasks}
                completionAttentionTaskIds={unseenCompletedTaskIds}
                attentionWaiting={attentionWaiting}
                deferredQuestions={workQuestions.deferred}
                onNextAttentionSession={goToNextAttentionSession}
                onSelectTask={handleSelectTaskFromShell}
                onOpenTaskInNewTab={handleOpenTaskInNewTab}
                onOpenAgents={() => setCurrentView("agents")}
                onOpenBot={handleOpenBot}
                onReopenBot={handleReopenBot}
                onBotDeleted={(botId) => {
                  if (selectedTask?.assignedAgentRoleId === botId) {
                    handleClearTaskView();
                  }
                }}
                onNewSession={handleNewSession}
                onNewProjectSession={handleNewProjectSession}
                onOpenBotMemory={handleOpenBotMemory}
                onTasksChanged={refreshTaskLists}
                onLoadMoreTasks={loadMoreTasks}
                onProjectWorkspaceIdsChange={handleSidebarProjectWorkspaceIdsChange}
                onOpenWorkspaceStudio={isBrowserHost ? undefined : handleOpenWorkspaceStudio}
                onOpenWorkspacePlan={
                  (getSidebarDestination("projectPlan").isVisible?.(sidebarDestinationContext) ??
                    true) &&
                  isSidebarDestinationAvailable(getSidebarDestination("projectPlan"))
                    ? handleOpenWorkspacePlan
                    : undefined
                }
                onSessionOrderChange={handleSidebarSessionOrderChange}
                hasMoreTasks={hasMoreTasks}
                uiDensity={uiDensity}
              />
            )}
            {!leftSidebarCollapsed && <SidebarResizeHandle />}
            <Suspense fallback={<TaskViewSkeleton />}>
              {currentView === "automations" ? (
                <main className="main-content automation-studio-main">
                  <AutomationStudioPanel
                    workspaceId={currentWorkspace?.id}
                    focusRoutine={focusAutomationRoutine}
                    onOpenAdvanced={(owner, id) => {
                      const tabByOwner = {
                        routines: "routines",
                        scheduled: "scheduled",
                        hooks: "hooks",
                        triggers: "triggers",
                      } as const;
                      setFocusAutomationOwner(id ? { owner, id } : null);
                      setSettingsTab(tabByOwner[owner]);
                      setCurrentView("settings");
                    }}
                    onOpenTask={(taskId) => {
                      void selectTaskAfterDraftFlush(taskId);
                      setCurrentView("main");
                    }}
                  />
                </main>
              ) : currentView === "home" ? (
                <HomeDashboard
                  workspace={currentWorkspace}
                  tasks={tasks}
                  selectedProvider={selectedProvider}
                  selectedModel={selectedModel}
                  providers={availableProviders}
                  automationInboxFocusTick={homeAutomationFocusTick}
                  onOpenTask={(taskId) => {
                    void selectTaskAfterDraftFlush(taskId);
                    setCurrentView("main");
                  }}
                  onNewSession={handleNewSession}
                  onViewAllTasks={handleClearTaskView}
                  onViewAllFiles={() => setCurrentView("library")}
                  onOpenScheduledTasks={() => {
                    setSettingsTab("scheduled");
                    setCurrentView("settings");
                  }}
                  onOpenMissionControl={() => {
                    setMissionControlInitialCompanyId(null);
                    setMissionControlInitialIssueId(null);
                    setCurrentView("missionControl");
                  }}
                  onOpenEventTriggers={() => {
                    setSettingsTab("triggers");
                    setCurrentView("settings");
                  }}
                  onOpenSelfImprove={() => {
                    setSettingsTab("subconscious");
                    setCurrentView("settings");
                  }}
                  onOpenModelSettings={() => {
                    setSettingsTab("llm");
                    setCurrentView("settings");
                  }}
                  onCreateTask={(title, prompt) =>
                    handleCreateTask(title, prompt, { generateTitle: true })
                  }
                />
              ) : currentView === "devices" ? (
                <DevicesPanel
                  initialDeviceId={devicesFocus?.deviceId}
                  openPairing={devicesFocus?.pairing === true}
                  onOpenTask={(taskId, remote) => {
                    if (remote) {
                      void openRemoteTaskView(taskId, remote);
                      return;
                    }
                    clearRemoteTaskView();
                    void selectTaskAfterDraftFlush(taskId);
                    setCurrentView("main");
                  }}
                  onCreateTaskHere={async (prompt, options) => {
                    const title = titleFromRequest(prompt);
                    clearRemoteTaskView();
                    await handleCreateTask(title, prompt, {
                      generateTitle: true,
                      ...(options
                        ? {
                            autonomousMode: options.autonomousMode,
                            collaborativeMode: options.collaborativeMode,
                            executionMode: options.executionMode,
                            agentConfig: { interactionMode: options.interactionMode },
                            taskDomain: options.taskDomain,
                            chronicleMode: options.chronicleMode,
                            accessProfileId: options.accessProfileId,
                          }
                        : {}),
                    });
                    loadTasks();
                  }}
                  onNewTaskForDevice={async (nodeId, prompt, options) => {
                    try {
                      const res = await window.electronAPI?.deviceAssignTask?.({
                        nodeId,
                        prompt,
                        workspaceId: currentWorkspace?.id,
                        agentConfig: options
                          ? {
                              ...(options.interactionMode
                                ? { interactionMode: options.interactionMode }
                                : {}),
                              ...(options.autonomousMode && {
                                autonomousMode: true,
                                allowUserInput: false,
                                humanInputPolicy: "none" as const,
                              }),
                              ...(options.collaborativeMode && { collaborativeMode: true }),
                              ...(options.executionMode && {
                                executionMode: options.executionMode,
                              }),
                              ...(options.taskDomain && { taskDomain: options.taskDomain }),
                              ...(options.chronicleMode && {
                                chronicleMode: options.chronicleMode,
                              }),
                              ...(options.accessProfileId && {
                                accessProfileId: options.accessProfileId,
                              }),
                            }
                          : undefined,
                        accessProfileId: options?.accessProfileId,
                        shellAccess: options?.shellAccess,
                      });

                      if (res?.ok) {
                        addToast({
                          type: "success",
                          title: "Task Started Remotely",
                          message: "The task is now running on the remote device.",
                        });
                        // Refresh task list to show the new task in the sidebar/dashboard
                        loadTasks();
                      } else {
                        throw new Error(res?.error || "Unknown error assigning task");
                      }
                    } catch (err: unknown) {
                      console.error("[Devices] deviceAssignTask record failed:", err);
                      addToast({
                        type: "error",
                        title: "Remote Task Failed",
                        message:
                          err instanceof Error
                            ? err.message
                            : "Failed to start task on remote device",
                      });
                    }
                  }}
                  workspace={currentWorkspace}
                  onOpenSettings={(tab) => {
                    setSettingsTab(
                      tab === "improvement"
                        ? "subconscious"
                        : (tab as SettingsTab | undefined) || "general",
                    );
                    setCurrentView("settings");
                  }}
                />
              ) : currentView === "inboxAgent" ? (
                <InboxAgentPanel
                  externalAskRequest={inboxAgentAskRequest}
                  onOpenMissionControlIssue={(companyId, issueId) => {
                    setMissionControlInitialCompanyId(companyId);
                    setMissionControlInitialIssueId(issueId);
                    setCurrentView("missionControl");
                  }}
                  onOpenTask={(taskId) => {
                    void selectTaskAfterDraftFlush(taskId);
                    setCurrentView("main");
                  }}
                />
              ) : currentView === "agents" ? (
                <main className="main-content">
                  <AgentsHubPanel
                    bots={{
                      workspaceId: currentWorkspace?.id,
                      onOpenBot: handleOpenBot,
                      onSelectTask: handleSelectTaskFromShell,
                      onOpenBotMemory: handleOpenBotMemory,
                    }}
                    onOpenMissionControl={() => {
                      setMissionControlInitialCompanyId(null);
                      setMissionControlInitialIssueId(null);
                      setCurrentView("missionControl");
                    }}
                    onOpenSlackSettings={() => {
                      setSettingsTab("slack");
                      setCurrentView("settings");
                    }}
                    onOpenSettings={(tab) => {
                      setSettingsTab(tab);
                      setCurrentView("settings");
                    }}
                    onOpenTask={handleOpenManagedAgentTask}
                  />
                </main>
              ) : currentView === "work" ? (
                <WorkView
                  tabs={sessionTabs.store}
                  paneStates={workPaneStates}
                  tasks={tasks}
                  questions={workQuestions}
                  onNextAttentionSession={goToNextAttentionSession}
                  onOpenTask={(taskId) => void openTaskById(taskId)}
                  onStartGitHubItem={(project, item) => void handleStartGitHubItem(project, item)}
                  onTasksChanged={refreshTaskLists}
                  hasMoreTasks={hasMoreTasks}
                  onLoadMoreTasks={loadMoreTasks}
                />
              ) : currentView === "team" ? (
                <TeamView
                  tasks={tasks}
                  onOpenTask={(taskId) => {
                    void selectTaskAfterDraftFlush(taskId);
                    setCurrentView("main");
                  }}
                  onOpenBots={() => setCurrentView("agents")}
                  onOpenSchedules={() => {
                    setSettingsTab("scheduled");
                    setCurrentView("settings");
                  }}
                  onOpenRoutine={(routineId) => {
                    setFocusAutomationRoutine({ id: routineId });
                    setCurrentView("automations");
                  }}
                  onOpenDevices={(deviceId) => {
                    setDevicesFocus(deviceId ? { deviceId } : null);
                    setCurrentView("devices");
                  }}
                  onAddDevice={() => {
                    setDevicesFocus({ pairing: true });
                    setCurrentView("devices");
                  }}
                />
              ) : currentView === "library" ? (
                <LibraryPanel
                  key={paneNavigation.id}
                  paneNavigation={paneNavigation}
                  tasks={tasks}
                  workspaceId={currentWorkspace?.id}
                  workspaceName={currentWorkspace?.name}
                  onOpenSourceTask={openLibrarySourceTask}
                  onUseArtifact={reuseLibraryArtifact}
                />
              ) : currentView === "project" ? (
                <ProjectPanel
                  workspace={projectWorkspace ?? currentWorkspace}
                  onOpenTask={(taskId) => void openTaskById(taskId)}
                  onPickFolder={
                    isBrowserHost && !hasBrowserHostFolderPicker()
                      ? undefined
                      : () => void handlePickBuildFolder()
                  }
                />
              ) : currentView === "git" ? (
                <GitChangesPanel workspace={currentWorkspace} />
              ) : currentView === "personalApps" ? (
                <PersonalAppsPanel
                  key={`${appWorkspaceId ?? "pick-workspace"}-${personalAppNavigation}`}
                  initialPrompt={personalAppPrompt}
                  workspace={appWorkspaceId ? currentWorkspace : null}
                  initialRowId={
                    personalAppRecord?.workspaceId === appWorkspaceId
                      ? personalAppRecord?.rowId
                      : null
                  }
                  initialAppId={
                    personalAppRecord?.workspaceId === appWorkspaceId && personalAppRecord
                      ? personalAppRecord.appId
                      : currentWorkspaceApps.some((app) => app.id === personalAppSelection)
                        ? personalAppSelection
                        : null
                  }
                  onPickWorkspace={handlePickBuildFolder}
                  onPinsChanged={refreshPersonalApps}
                />
              ) : currentView === "build" ? (
                <BuildPanel
                  draft={buildDraft}
                  onOpenPersonalApps={isBrowserHost ? undefined : openPersonalAppBuilder}
                  onStart={handleCreateTaskFromPrompt}
                  workspace={currentWorkspace}
                  onSelectWorkspace={(workspace) => void selectWorkspaceForDraft(workspace)}
                  recentBuilds={recentBuilds}
                  onOpenBuild={(taskId) => void openTaskById(taskId)}
                  onOpenSettings={(tab) => {
                    if (tab) setSettingsTab(tab);
                    setCurrentView("settings");
                  }}
                  onPickFolder={handlePickBuildFolder}
                  folderPickerUnavailableReason={
                    isBrowserHost && !hasBrowserHostFolderPicker()
                      ? "Browser sessions cannot select arbitrary computer folders. Workspace switching is limited to folders made available to this browser session; use the desktop app to choose another folder."
                      : undefined
                  }
                  showWorkspacePaths={!isBrowserHost}
                  model={{
                    models: buildPicker.models,
                    selectedModel: buildPicker.modelKey,
                    stepModel: buildPicker.stepModel,
                    selectedProvider: buildPicker.providerType,
                    selectedReasoningEffort: buildPicker.reasoningEffort,
                    providers: availableProviders,
                    scopeLabel: "This build",
                    onModelChange: (selection) =>
                      buildDraft.update({
                        program: undefined,
                        model: {
                          ...selection,
                          providerType: selection.providerType ?? buildPicker.providerType,
                        },
                      }),
                    onOpenSettings: (tab) => {
                      if (tab) setSettingsTab(tab);
                      setCurrentView("settings");
                    },
                  }}
                />
              ) : currentView === "studio" ? (
                <StudioView
                  folder={openStudioFolder}
                  onFolderOpened={() => setOpenStudioFolder(null)}
                  crewOf={openStudioCrew}
                  onCrewOpened={() => setOpenStudioCrew(null)}
                  tabs={sessionTabs.store}
                  onOpenSession={(taskId) => void openTaskById(taskId)}
                  onOpenSettings={(target) => {
                    setSettingsTab({ target });
                    setCurrentView("settings");
                  }}
                  onNotify={addToast}
                  requests={{
                    pending: pendingInputRequests,
                    tasks,
                    respond: handleInputRequestResponse,
                  }}
                />
              ) : currentView === "missionControl" ? (
                <main className="main-content mission-control-main">
                  <MissionControlPanel
                    // In Calm, Team is where agents live: what each does, waits on and runs on.
                    onOpenAgents={() =>
                      setCurrentView(sidebarDestinationContext.isCalm ? "team" : "agents")
                    }
                    agentsLabel={sidebarDestinationContext.isCalm ? "Team" : undefined}
                    onOpenAttention={handleAttentionClick}
                    onOpenTask={(id) => void openTaskById(id)}
                    initialCompanyId={missionControlInitialCompanyId}
                    initialIssueId={missionControlInitialIssueId}
                  />
                </main>
              ) : (
                <SessionFolderContext.Provider value={sessionFolderState}>
                  <SelectedTaskWorkspaceView
                    workbenchNavigation={workbenchNavigation}
                    task={selectedTask}
                    homeSessions={homeSessions}
                    selectedTaskId={selectedTaskId}
                    workspace={currentWorkspace}
                    onViewRoutine={(routineId) => {
                      setFocusAutomationRoutine({ id: routineId });
                      setCurrentView("automations");
                    }}
                    onReviewApproval={reviewApprovalInPlace}
                    replayControls={replayControls}
                    sharedTaskEventUi={sharedTaskEventUi}
                    remoteTaskView={remoteTaskView}
                    remoteSession={remoteSession}
                    remoteApprovalCard={remoteApprovalCard}
                    botConversations={botConversationTasks}
                    isLoadingBotConversations={isLoadingBotConversations}
                    draftValue={composerDraft.draft?.text ?? ""}
                    draftRevision={composerDraft.draft?.revision ?? 0}
                    onDraftValueChange={handleComposerDraftValueChange}
                    onDraftAccepted={handleComposerDraftAccepted}
                    draftSnapshot={composerDraft.draft}
                    draftOwner={composerDraftReady ? composerDraft.owner : undefined}
                    onReadDraftForSubmission={composerDraft.readForSubmission}
                    onDraftPatch={handleComposerDraftPatch}
                    onStageDraftAttachment={handleStageDraftAttachment}
                    onResolveDraftAttachment={handleResolveDraftAttachment}
                    onReleaseDraftAttachment={handleReleaseDraftAttachment}
                    childTasks={childTasks}
                    childEvents={childEvents}
                    attentionLabel={
                      selectedTaskId ? attentionWaiting.get(selectedTaskId) : undefined
                    }
                    activeInputRequest={activeInputRequest}
                    pendingInputRequests={pendingInputRequests}
                    selectedModel={threadModel.modelKey}
                    stepModel={threadModel.stepModel}
                    selectedProvider={threadModel.providerType}
                    selectedReasoningEffort={threadModel.reasoningEffort}
                    availableModels={threadModel.models}
                    availableProviders={availableProviders}
                    uiDensity={uiDensity}
                    homeResearchVaultEnabled={homeResearchVaultEnabled}
                    homeNextActionsEnabled={homeNextActionsEnabled}
                    todayFeedEnabled={todayFeedEnabled}
                    costReceiptEnabled={costReceiptEnabled}
                    subAgentStatsEnabled={subAgentStatsEnabled}
                    autoOpenTurnOutput={autoOpenTurnOutput}
                    runningSendMode={runningSendMode}
                    paneNavigation={paneNavigation}
                    windowCaptureRequest={windowCaptureRequest}
                    onAttachPicture={handleAttachPicture}
                    onWindowCaptureConsumed={handleWindowCaptureConsumed}
                    rendererPerfLoggingEnabled={rendererPerfLoggingEnabled}
                    taskSwitchId={selectedTaskSwitchId}
                    hasMoreTimelineHistory={
                      !searchTranscript?.historical && selectedTaskTimelineHistory.hasMoreHistory
                    }
                    isLoadingTimelineHistory={
                      !searchTranscript?.historical && selectedTaskTimelineHistory.isLoadingMore
                    }
                    timelineHistoryError={
                      searchTranscript?.historical ? null : selectedTaskTimelineHistory.error
                    }
                    onLoadMoreTimelineHistory={handleLoadMoreTaskTimelineHistory}
                    transcriptSearchJump={activeSearchLocation?.jump ?? null}
                    transcriptSearchEvents={searchTranscript?.events}
                    onReturnToLatestMessages={
                      searchTranscript?.historical ? returnToLatestMessages : undefined
                    }
                    onTranscriptSearchJumpResult={onTranscriptSearchJumpResult}
                    onLoadTaskEventDetail={handleLoadTaskEventDetail}
                    onReleaseTaskEventDetail={handleReleaseTaskEventDetail}
                    effectiveRightCollapsed={effectiveRightCollapsed}
                    onCloseRightPanel={handleRightSidebarToggle}
                    rightPanelMode={rightPanelMode}
                    onRightPanelModeChange={handleRightPanelModeChange}
                    onCollapseRightPanel={handleCollapseRightPanel}
                    rightPanelOpen={!rightSidebarCollapsed}
                    rightPanelRoomRef={rightPanelRoomRef}
                    rightPanelAnchorRef={rightPanelToggleRef}
                    terminalTabsOpen={terminalTabsOpen}
                    terminalFocusRequest={terminalFocusRequest}
                    browserWorkbenchRequest={browserWorkbenchRequest}
                    consumeBrowserRequest={consumeBrowserRequest}
                    sideChat={sideChat}
                    sideChatDraftValue={sideChatDraft.draft?.text ?? ""}
                    sideChatDraftRevision={sideChatDraft.draft?.revision ?? 0}
                    sideChatDraftSnapshot={sideChatDraft.draft}
                    onSideChatDraftValueChange={handleSideChatDraftValueChange}
                    onSideChatDraftAccepted={handleSideChatDraftAccepted}
                    rightPanelInput={visibleRightPanelInput}
                    inFlight={inFlight}
                    onSelectChildTask={handleSelectChildTaskFromMainContent}
                    onSelectBotConversation={handleSelectBotConversation}
                    onNewBotConversation={handleNewBotConversation}
                    onSelectTask={handleSelectTaskFromShell}
                    onSendMessage={handleSendMessage}
                    onOpenSideChat={
                      hasHostMethod("forkTaskSession") ? handleOpenSideChat : undefined
                    }
                    onSendInBackground={
                      hasHostMethod("forkTaskSession") ? handleSendInBackground : undefined
                    }
                    onSendSideChatMessage={handleSendSideChatMessage}
                    onCloseSideChat={handleCloseSideChat}
                    onOpenSideChatFullThread={handleOpenSideChatFullThread}
                    onStartOnboarding={handleShowOnboarding}
                    onStartFreshSession={handleClearTaskView}
                    onOpenPersonalAppBuilder={
                      isBrowserHost || remoteTaskView ? undefined : openPersonalAppBuilder
                    }
                    onCreateTask={handleCreateTask}
                    onAskInbox={handleAskInboxFromComposer}
                    onChangeWorkspace={handleChangeWorkspace}
                    onSelectWorkspace={handleSelectWorkspace}
                    onOpenSettings={(tab) => {
                      setSettingsTab((tab as SettingsTab | undefined) || "general");
                      setCurrentView("settings");
                    }}
                    browserApproval={browserTabApproval}
                    onBrowserApprovalRespond={respondToBrowserApproval}
                    onBrowserApprovalDockedChange={setDockedBrowserApprovalId}
                    onStopTask={handleCancelTask}
                    onContinueWithoutCommandsForPausedTask={
                      handleContinueWithoutCommandsForPausedTask
                    }
                    onWrapUpTask={handleWrapUpTask}
                    onSubmitInputRequest={handleSubmitInputRequestFromMainContent}
                    onDismissInputRequest={handleDismissInputRequestFromMainContent}
                    onOpenBrowserView={handleOpenBrowserView}
                    onRevealRightSidebar={handleRevealRightSidebar}
                    onViewTaskOutputs={handleViewTaskOutputsFromMainContent}
                    onViewSubAgents={handleViewSubAgents}
                    subAgentsFocusRequest={subAgentsFocusRequest}
                    filesFocusRequest={filesFocusRequest}
                    onFilesFocusConsumed={handleFilesFocusConsumed}
                    onSubAgentsFocusConsumed={handleSubAgentsFocusConsumed}
                    onTasksChanged={refreshTaskLists}
                    onTaskUpdated={applyUpdatedTask}
                    onCancelTaskById={handleCancelTaskById}
                    onHighlightConsumed={handleRightPanelHighlightConsumed}
                    onCloseTerminalTabs={handleCloseTerminalTabs}
                    onModelChange={handleModelChange}
                  />
                </SessionFolderContext.Provider>
              )}
            </Suspense>
          </div>

          {directReview && (
            <Suspense fallback={null}>
              <OpenBranchReviewDialog
                key={reviewRowId(directReview)}
                initialRepository={directReview.repository}
                initialView={directReview.view}
                initialReviewId={directReview.reviewId}
                workspaceId={directReview.workspaceId}
                initialTaskId={directReview.taskId}
                initialSection={directReview.section}
                onClose={() => setDirectReview(undefined)}
                onSelectTask={(id) => void handleSelectTaskFromShell(id)}
              />
            </Suspense>
          )}
          {handoff && (
            <Suspense fallback={null}>
              <AgentHandoffDialog
                key={handoff.taskId}
                action={handoff}
                onClose={() => setHandoff(undefined)}
                onOpen={async (created) => {
                  setTasks((old) => upsertTaskPreservingIdentity(old, created));
                  await handleSelectTaskFromShell(created.id);
                  addToast({
                    type: "success",
                    title: "Handoff ready",
                    message:
                      "Send your next instruction to start. Your original session is unchanged.",
                  });
                }}
              />
            </Suspense>
          )}
          {/* Quick Task FAB */}
          {currentWorkspace && currentView === "main" && (
            <QuickTaskFAB onCreateTask={handleQuickTask} />
          )}

          {approveAllSessionWarningOpen ? (
            <ApproveAllSessionWarningDialog
              onConfirm={() => {
                setApproveAllSessionWarningOpen(false);
                void handleSessionApproveAllConfirm();
              }}
              onCancel={() => {
                setApproveAllSessionWarningOpen(false);
                reshowPendingApprovalToasts();
              }}
            />
          ) : computerUseAppGrantApproval ? (
            <ComputerUseApprovalDialog
              approval={computerUseAppGrantApproval}
              onAllowSession={() => void handleApprovalResponse(computerUseAppGrantApproval, true)}
              onDeny={() => void handleApprovalResponse(computerUseAppGrantApproval, false)}
            />
          ) : genericApproval &&
            genericApproval.id === dockedBrowserApprovalId ? null : genericApproval &&
            isBrowserUseDomainApproval(genericApproval) ? (
            <BrowserUseApprovalDialog
              approval={genericApproval}
              onRespond={(action) =>
                void handleApprovalResponse(genericApproval, action.startsWith("allow_"), action)
              }
            />
          ) : genericApproval ? (
            <Suspense fallback={null}>
              <GenericApprovalDialog
                approval={genericApproval}
                onRespond={(action, expectedRevisionHash) =>
                  void handleApprovalResponse(
                    genericApproval,
                    action.startsWith("allow_"),
                    action,
                    expectedRevisionHash,
                  )
                }
                onApproveAllSession={showApproveAllWarning}
              />
            </Suspense>
          ) : null}

          {/* Ask for Pulse consent after the first successful real task, not at install. */}
          <PulseConsentPrompt tasks={tasks} />

          {/* Toast Notifications */}
          <ToastContainer
            toasts={toasts}
            onDismiss={dismissToast}
            onTaskClick={(taskId) => {
              void selectTaskAfterDraftFlush(taskId);
              setCurrentView("main");
            }}
          />
        </>
      )}
      {currentView === "settings" && (
        // Settings keeps the rail, so ⌘1–9 and the destinations still work, but
        // has no session panel; it lays out like the shell with the panel hidden.
        <div className="app-layout app-layout-settings sidebar-panel-collapsed">
          {sidebarRail}
          <Suspense fallback={<TaskViewSkeleton />}>
            <Settings
              key={settingsNavKey}
              onBack={closeSettings}
              onSettingsChanged={loadLLMConfig}
              themeMode={themeMode}
              visualTheme={visualTheme}
              accentColor={accentColor}
              transparencyEffectsEnabled={transparencyEffectsEnabled}
              onThemeChange={handleThemeChange}
              onVisualThemeChange={handleVisualThemeChange}
              onAccentChange={handleAccentChange}
              onTransparencyEffectsEnabledChange={handleTransparencyEffectsEnabledChange}
              uiDensity={uiDensity}
              onUiDensityChange={handleUiDensityChange}
              typography={typography}
              onTypographyChange={setTypography}
              commandOutputStyle={commandOutputStyle}
              onCommandOutputStyleChange={handleCommandOutputStyleChange}
              devRunLoggingEnabled={devRunLoggingEnabled}
              onDevRunLoggingEnabledChange={handleDevRunLoggingEnabledChange}
              homeResearchVaultEnabled={homeResearchVaultEnabled}
              homeNextActionsEnabled={homeNextActionsEnabled}
              onHomeResearchVaultEnabledChange={handleHomeResearchVaultEnabledChange}
              onHomeNextActionsEnabledChange={handleHomeNextActionsEnabledChange}
              todayFeedEnabled={todayFeedEnabled}
              onTodayFeedEnabledChange={handleTodayFeedEnabledChange}
              costReceiptEnabled={costReceiptEnabled}
              onCostReceiptEnabledChange={handleCostReceiptEnabledChange}
              subAgentStatsEnabled={subAgentStatsEnabled}
              onSubAgentStatsEnabledChange={handleSubAgentStatsEnabledChange}
              autoOpenTurnOutput={autoOpenTurnOutput}
              onAutoOpenTurnOutputChange={handleAutoOpenTurnOutputChange}
              runningSendMode={runningSendMode}
              onRunningSendModeChange={handleRunningSendModeChange}
              initialTab={typeof settingsTab === "string" ? settingsTab : undefined}
              initialSetting={typeof settingsTab === "string" ? undefined : settingsTab}
              onInitialSettingOpened={handleInitialSettingOpened}
              initialConnector={settingsConnector}
              memoryReviewRequest={memoryReviewRequest}
              focusAutomation={focusAutomationOwner}
              onShowOnboarding={handleShowOnboarding}
              onboardingCompletedAt={onboardingCompletedAt}
              workspaceId={currentWorkspace?.id}
              onCreateTask={(title, prompt, connectorsOff) => {
                setCurrentView("main");
                void handleCreateTask(title, prompt, {
                  generateTitle: true,
                  ...(connectorsOff?.length ? { agentConfig: { connectorsOff } } : {}),
                });
              }}
              onOpenTask={(taskId) => {
                setCurrentView("main");
                void selectTaskAfterDraftFlush(taskId);
                setRightSidebarCollapsed(false);
              }}
            />
          </Suspense>
        </div>
      )}
      {currentView === "browser" && (
        <Suspense fallback={<TaskViewSkeleton />}>
          <BrowserView initialUrl={browserUrl} onBack={() => setCurrentView("main")} />
        </Suspense>
      )}
      {continueChat && (
        <Suspense fallback={null}>
          <ContinueChatDialog
            request={continueChat}
            onClose={() => setContinueChat(undefined)}
            onOpened={({ task, shows, newProject }) => {
              closeSidebarDrawer();
              if (newProject) showProjectsInSidebar([task.workspaceId]);
              void openTaskById(task.id, task);
              if (shows === "all") return;
              addToast({
                type: "info",
                title:
                  shows === "newest"
                    ? "Only the newest messages are shown"
                    : "The earlier messages can't be shown here",
                message: "The program still has the whole chat and goes on from there.",
              });
            }}
            onOpenSettings={(source) => {
              setContinueChat(undefined);
              handleCommandMenuOpenSetting({
                tab: "aimodels",
                sub: source?.program === "claude" ? "claude" : "agents",
              });
            }}
          />
        </Suspense>
      )}
      {commandMenuOpen && (
        <Suspense fallback={null}>
          <CommandMenu
            key={commandMenuOpenCount}
            initialScope={commandMenuScope}
            shortcuts={keyboardShortcuts}
            tasks={commandMenuTasks}
            workspaceId={currentWorkspace?.id}
            actions={commandMenuActions}
            onClose={closeCommandMenu}
            onRunAction={handleCommandMenuAction}
            onOpenSession={handleSelectTaskFromShell}
            onOpenMessageHit={(target) => void openMessageSearchHit(target)}
            onOpenSetting={handleCommandMenuOpenSetting}
            onOpenFile={hasHostMethod("searchWorkspaceFiles") ? setCommandMenuFile : undefined}
          />
        </Suspense>
      )}
      {commandMenuFile && (
        <Suspense fallback={null}>
          <DocumentAwareFileModal
            filePath={commandMenuFile.path}
            workspacePath={commandMenuFile.root}
            onClose={() => setCommandMenuFile(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
import { reviewRowId } from "../shared/project-repositories";
