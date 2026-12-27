import { classifyRunOutcome } from "../../shared/run-outcome";
import { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import {
  ArrowRight,
  CheckCircle2,
  CircleDot,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Pause,
  Plus,
  Sparkles,
  TimerReset,
  Zap,
  Mail,
} from "lucide-react";
import { markdownTableComponents } from "./MarkdownTable";
import { BotGlyph } from "./BotGlyph";
import type { FileViewerResult } from "../../electron/preload";
import type { LLMProviderInfo, LLMProviderType, Task, Workspace } from "../../shared/types";
import { getModelAccessDescriptor } from "../../shared/model-access";
import type { SupportedLanguage } from "../i18n";
import { translate } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { getAccessKindLabel } from "../i18n/conversation-pickers";
import { localizeOutcomeLabel } from "../utils/localized-status";
import {
  formatOutputLocationLabel,
  getFileName,
  resolveTaskOutputSummaryFromTask,
} from "../utils/task-outputs";
import { buildCompletionOutputMessage } from "../utils/task-completion-ux";
import { normalizeMarkdownForCollab } from "../utils/markdown-inline-lists";
import { remarkOrdinalSentences } from "../utils/remark-ordinal-sentences";
import {
  isActiveSessionStatus,
  isAutomatedSession,
  shouldShowTaskInSidebarSessions,
} from "./Sidebar";
import { scrollBehavior } from "../utils/motion";
import "./MainContent/main-content.css";

interface RecentHubFile {
  id: string;
  name: string;
  path: string;
  source: string;
  mimeType: string;
  size: number;
  modifiedAt: number;
  isDirectory?: boolean;
  thumbnailUrl?: string;
}

type PreviewableFileType = NonNullable<FileViewerResult["data"]>["fileType"];

type HomeFilePreviewState =
  | { status: "loading" }
  | {
      status: "ready";
      fileType: PreviewableFileType;
      content: string | null;
      pdfThumbnailDataUrl?: string;
    }
  | { status: "error" };

interface HomeDashboardProps {
  workspace: Workspace | null;
  tasks: Task[];
  selectedProvider: LLMProviderType;
  selectedModel: string;
  providers: LLMProviderInfo[];
  onOpenTask: (taskId: string) => void;
  onCreateTask: (title: string, prompt: string) => void;
  onNewSession: () => void;
  onViewAllTasks: () => void;
  onViewAllFiles: () => void;
  onOpenScheduledTasks: () => void;
  onOpenMissionControl: () => void;
  onOpenEventTriggers: () => void;
  onOpenSelfImprove: () => void;
  onOpenModelSettings: () => void;
  automationInboxFocusTick?: number;
}

interface CompanionSuggestion {
  id: string;
  kind: "notification" | "suggestion";
  type: string;
  title: string;
  description: string;
  actionPrompt?: string;
  confidence: number;
  createdAt: number;
  expiresAt: number;
  urgency?: "low" | "medium" | "high";
  recommendedDelivery?: "briefing" | "inbox" | "nudge";
  companionStyle?: "email" | "note";
  workspaceScope?: "single" | "all";
  sourceEntity?: string;
  sourceTaskId?: string;
  workspaceId?: string;
  notificationId?: string;
  read?: boolean;
  workspaceName?: string;
}

interface CompanionTaskResultItem {
  id: string;
  kind: "task_result";
  title: string;
  description: string;
  createdAt: number;
  sourceTaskId: string;
  workspaceId?: string;
  workspaceName?: string;
  sourceEntity: string;
  automationTag: string;
  terminalLabel: string;
  outputLabel?: string;
  outputLocationLabel?: string;
  outputCount?: number;
}

type CompanionInboxItem = CompanionSuggestion | CompanionTaskResultItem;

function isCompanionTaskResultItem(item: CompanionInboxItem): item is CompanionTaskResultItem {
  return item.kind === "task_result";
}

interface CompanionNotification {
  id: string;
  type: string;
  title: string;
  message: string;
  read: boolean;
  createdAt: number;
  taskId?: string;
  workspaceId?: string;
  suggestionId?: string;
  recommendedDelivery?: "briefing" | "inbox" | "nudge";
  companionStyle?: "email" | "note";
}

type HomeCompanionApi = {
  listWorkspaces: () => Promise<Workspace[]>;
  listNotifications?: () => Promise<unknown[]>;
  listSuggestionsForWorkspaces: (
    workspaceIds: string[],
  ) => Promise<Array<{ workspaceId: string; suggestions: unknown[] }>>;
};

export async function loadHomeCompanionInbox(
  api: HomeCompanionApi,
  language: SupportedLanguage = "en",
): Promise<{
  workspaces: Workspace[];
  suggestions: CompanionSuggestion[];
}> {
  const loadedWorkspaces = await api.listWorkspaces();
  const workspaces = (Array.isArray(loadedWorkspaces) ? loadedWorkspaces : []).filter(
    (item) => !String(item.id || "").startsWith("__temp_workspace__"),
  );
  const [notificationResults, suggestionResults] = await Promise.all([
    api.listNotifications
      ? Promise.resolve()
          .then(() => api.listNotifications!())
          .catch(() => [])
      : Promise.resolve([]),
    workspaces.length
      ? api.listSuggestionsForWorkspaces(workspaces.map((item) => item.id))
      : Promise.resolve([]),
  ]);

  const companionNotifications = (
    Array.isArray(notificationResults) ? (notificationResults as CompanionNotification[]) : []
  ).filter((item) => item.type === "companion_suggestion");
  const merged = new Map<string, CompanionSuggestion>();
  for (const notification of companionNotifications) {
    const workspaceName =
      workspaces.find((item) => item.id === notification.workspaceId)?.name ||
      translate(language, "home.workspaceFallback");
    merged.set(notification.suggestionId || notification.id, {
      id: notification.suggestionId || notification.id,
      type: notification.type,
      title: notification.title,
      description: notification.message,
      actionPrompt: undefined,
      confidence: notification.recommendedDelivery === "nudge" ? 0.95 : 0.75,
      createdAt: notification.createdAt,
      expiresAt: notification.createdAt + 7 * 24 * 60 * 60 * 1000,
      urgency: notification.recommendedDelivery === "nudge" ? "high" : "medium",
      recommendedDelivery: notification.recommendedDelivery,
      companionStyle: notification.companionStyle,
      workspaceScope: "single",
      sourceEntity: workspaceName,
      sourceTaskId: notification.taskId,
      workspaceId: notification.workspaceId,
      notificationId: notification.id,
      read: notification.read,
      workspaceName,
      kind: "notification",
    });
  }
  for (const entry of suggestionResults) {
    const workspaceName =
      workspaces.find((item) => item.id === entry.workspaceId)?.name ||
      translate(language, "home.workspaceFallback");
    for (const suggestion of entry.suggestions as CompanionSuggestion[]) {
      const existing = merged.get(suggestion.id);
      merged.set(suggestion.id, {
        ...(existing || suggestion),
        ...suggestion,
        workspaceName,
        sourceEntity: suggestion.sourceEntity || workspaceName,
        workspaceId: entry.workspaceId,
        kind: "suggestion",
        notificationId: existing?.notificationId,
        read: existing?.read,
      });
    }
  }

  return {
    workspaces,
    suggestions: Array.from(merged.values()).sort((a, b) => {
      const aUrgency = a.urgency === "high" ? 0 : a.urgency === "medium" ? 1 : 2;
      const bUrgency = b.urgency === "high" ? 0 : b.urgency === "medium" ? 1 : 2;
      if (aUrgency !== bUrgency) return aUrgency - bUrgency;
      return (b.createdAt || 0) - (a.createdAt || 0);
    }),
  };
}

export function hasHomeFileTarget(recentHubFileCount: number, recentOutputCount: number): boolean {
  return recentHubFileCount > 0 || recentOutputCount > 0;
}

const inboxMarkdownPlugins = [remarkGfm, remarkBreaks, remarkOrdinalSentences];

function formatRelativeTime(timestamp: number | undefined, language: SupportedLanguage): string {
  if (!timestamp) return translate(language, "home.time.justNow");
  const diff = Date.now() - timestamp;
  const minutes = Math.max(1, Math.round(diff / 60000));
  if (minutes < 60) return translate(language, "home.time.minutesAgo", { minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return translate(language, "home.time.hoursAgo", { hours });
  const days = Math.round(hours / 24);
  if (days < 7) return translate(language, "home.time.daysAgo", { days });
  return new Date(timestamp).toLocaleDateString(language === "es-ES" ? language : undefined);
}

function formatFileSize(bytes: number | undefined, language: SupportedLanguage): string {
  if (!bytes || bytes <= 0) return translate(language, "home.files.file");
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function stripHtml(html: string): string {
  if (!html) return "";
  try {
    const parsed = new DOMParser().parseFromString(html, "text/html");
    return parsed.body?.textContent || "";
  } catch {
    return html.replace(/<[^>]+>/g, " ");
  }
}

function normalizePreviewText(value: string | null | undefined): string {
  return String(value || "")
    .replace(/\r\n/g, "\n")
    .replace(/\s+/g, " ")
    .trim();
}

function getPreviewLabel(
  fileType: PreviewableFileType | undefined,
  filePath: string | undefined,
  language: SupportedLanguage,
): string {
  switch (fileType) {
    case "image":
      return translate(language, "home.files.kind.image");
    case "pdf":
      return translate(language, "home.files.kind.pdf");
    case "docx":
      return translate(language, "home.files.kind.docx");
    case "xlsx":
      return translate(language, "home.files.kind.xlsx");
    case "pptx":
      return translate(language, "home.files.kind.pptx");
    case "markdown":
      return translate(language, "home.files.kind.markdown");
    case "code":
      return translate(language, "home.files.kind.code");
    case "html":
      return translate(language, "home.files.kind.html");
    case "text":
      return translate(language, "home.files.kind.text");
    case "json":
      return translate(language, "home.files.kind.json");
    case "csv":
      return translate(language, "home.files.kind.csv");
    case "audio":
      return translate(language, "home.files.kind.audio");
    case "video":
      return translate(language, "home.files.kind.video");
    case "latex":
      return translate(language, "home.files.kind.latex");
    default:
      return (
        filePath?.split(".").pop()?.toUpperCase() || translate(language, "home.files.kind.other")
      );
  }
}

function getTextPreviewContent(preview: HomeFilePreviewState): string {
  if (preview.status !== "ready") return "";
  if (preview.fileType === "docx") return normalizePreviewText(stripHtml(preview.content || ""));
  return normalizePreviewText(preview.content);
}

function HomeFilePreview({
  filePath,
  workspacePath,
  fileName,
  isDirectory,
  cloudThumbnailUrl,
}: {
  filePath: string;
  workspacePath?: string;
  fileName: string;
  isDirectory?: boolean;
  cloudThumbnailUrl?: string;
}) {
  const { language, t } = useTranslation();
  const [preview, setPreview] = useState<HomeFilePreviewState>(() =>
    isDirectory ? { status: "error" } : { status: "loading" },
  );

  useEffect(() => {
    let cancelled = false;

    if (isDirectory) {
      setPreview({ status: "error" });
      return () => {
        cancelled = true;
      };
    }

    if (cloudThumbnailUrl) {
      setPreview({
        status: "ready",
        fileType: "image",
        content: cloudThumbnailUrl,
      });
      return () => {
        cancelled = true;
      };
    }

    setPreview({ status: "loading" });

    void window.electronAPI
      .readFileForViewer(filePath, workspacePath, { includeImageContent: true })
      .then((result) => {
        if (cancelled) return;
        if (!result.success || !result.data) {
          setPreview({ status: "error" });
          return;
        }

        const content =
          result.data.fileType === "docx" ? result.data.htmlContent || "" : result.data.content;

        setPreview({
          status: "ready",
          fileType: result.data.fileType,
          content,
          pdfThumbnailDataUrl: result.data.pdfThumbnailDataUrl,
        });
      })
      .catch(() => {
        if (!cancelled) setPreview({ status: "error" });
      });

    return () => {
      cancelled = true;
    };
  }, [cloudThumbnailUrl, filePath, isDirectory, workspacePath]);

  if (isDirectory) {
    return (
      <div className="home-file-thumb-preview home-file-thumb-preview-fallback">
        <FolderOpen size={28} />
        <span>{t("home.files.folder")}</span>
      </div>
    );
  }

  if (preview.status === "ready" && preview.fileType === "image" && preview.content) {
    return (
      <div className="home-file-thumb-preview home-file-thumb-preview-media">
        <img src={preview.content} alt={fileName} className="home-file-thumb-preview-image" />
        <span className="home-file-thumb-preview-badge">
          {getPreviewLabel(preview.fileType, filePath, language)}
        </span>
      </div>
    );
  }

  if (preview.status === "ready" && preview.fileType === "pdf" && preview.pdfThumbnailDataUrl) {
    return (
      <div className="home-file-thumb-preview home-file-thumb-preview-media">
        <img
          src={preview.pdfThumbnailDataUrl}
          alt={t("home.files.previewAlt", { fileName })}
          className="home-file-thumb-preview-image"
        />
        <span className="home-file-thumb-preview-badge">
          {getPreviewLabel(preview.fileType, filePath, language)}
        </span>
      </div>
    );
  }

  const textPreview = getTextPreviewContent(preview);
  if (preview.status === "ready" && textPreview) {
    return (
      <div className="home-file-thumb-preview home-file-thumb-preview-text">
        <span className="home-file-thumb-preview-badge">
          {getPreviewLabel(preview.fileType, filePath, language)}
        </span>
        <p>{textPreview}</p>
      </div>
    );
  }

  return (
    <div className="home-file-thumb-preview home-file-thumb-preview-fallback">
      {preview.status === "loading" ? (
        <>
          <div className="home-file-thumb-preview-skeleton" />
          <div className="home-file-thumb-preview-skeleton home-file-thumb-preview-skeleton-short" />
        </>
      ) : (
        <>
          {filePath.endsWith(".xlsx") || filePath.endsWith(".xls") ? (
            <FileSpreadsheet size={28} />
          ) : filePath.match(/\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i) ? (
            <ImageIcon size={28} />
          ) : filePath.match(/\.(ts|tsx|js|jsx|json|css|html|py|go|rs|java|sh|sql|yml|yaml)$/i) ? (
            <FileCode2 size={28} />
          ) : (
            <FileText size={28} />
          )}
          <span>{getPreviewLabel(undefined, filePath, language)}</span>
        </>
      )}
    </div>
  );
}

function getTaskStatusInfo(
  task: Task,
  language: SupportedLanguage,
): { icon: "live" | "complete" | "paused"; label: string } {
  if (isActiveSessionStatus(task.status)) {
    if (task.source === "cron") {
      return { icon: "live", label: translate(language, "home.status.scheduledRun") };
    }
    if (task.source === "improvement" || task.source === "subconscious") {
      return {
        icon: "live",
        label: translate(language, "home.status.workflowIntelligenceRun"),
      };
    }
    return { icon: "live", label: translate(language, "home.status.working") };
  }
  const outcome = classifyRunOutcome(task);
  const label = localizeOutcomeLabel(language, outcome.label);
  if (outcome.kind === "waiting" && task.terminalStatus === "awaiting_verification") {
    return { icon: "live", label };
  }
  return { icon: outcome.successful ? "complete" : "paused", label };
}

function getTaskTone(task: Task): "live" | "queued" | "done" | "attention" {
  const outcome = classifyRunOutcome(task);
  if (outcome.kind === "active" || outcome.nextAction === "wait") return "live";
  if (outcome.kind === "waiting") return "queued";
  return outcome.successful ? "done" : "attention";
}

function getAutomationSender(task: Task, language: SupportedLanguage): string {
  if (task.heartbeatRunId) return translate(language, "home.automation.sender.heartbeat");
  if (task.source === "cron") return translate(language, "home.automation.sender.scheduledTask");
  if (task.source === "improvement" || task.source === "subconscious")
    return translate(language, "home.automation.sender.workflowIntelligence");
  if (task.source === "hook") return translate(language, "home.automation.sender.eventTrigger");
  if (task.source === "api") return translate(language, "home.automation.sender.api");
  return translate(language, "home.automation.sender.manual");
}

function getAutomationPreview(task: Task, language: SupportedLanguage): string {
  const text =
    task.resultSummary?.trim() ||
    task.bestKnownOutcome?.resultSummary?.trim() ||
    task.prompt?.trim() ||
    task.userPrompt?.trim() ||
    "";
  if (!text) return translate(language, "home.automation.previewEmpty");
  return text.length > 180 ? `${text.slice(0, 177).trimEnd()}...` : text;
}

function getAutomationTag(task: Task, language: SupportedLanguage): string {
  if (task.heartbeatRunId) return translate(language, "home.automation.tag.companion");
  if (task.source === "cron") return translate(language, "home.automation.tag.recurring");
  if (task.source === "improvement" || task.source === "subconscious")
    return translate(language, "home.automation.tag.workflowIntelligence");
  if (task.source === "hook") return translate(language, "home.automation.tag.triggered");
  if (task.source === "api") return translate(language, "home.automation.tag.api");
  return translate(language, "home.automation.tag.manual");
}

export function HomeDashboard({
  workspace,
  tasks,
  selectedProvider,
  selectedModel,
  providers,
  onOpenTask,
  onCreateTask,
  onNewSession,
  onViewAllTasks,
  onViewAllFiles,
  onOpenScheduledTasks,
  onOpenMissionControl,
  onOpenEventTriggers,
  onOpenSelfImprove,
  onOpenModelSettings,
  automationInboxFocusTick,
}: HomeDashboardProps) {
  const { language, t } = useTranslation();
  const AUTOMATION_VISIBLE_ROWS = 4;
  const AUTOMATION_ROW_HEIGHT = 72;
  const AUTOMATION_ROW_GAP = 8;
  const AUTOMATION_ROW_PITCH = AUTOMATION_ROW_HEIGHT + AUTOMATION_ROW_GAP;
  const AUTOMATION_OVERSCAN = 2;
  const AUTOMATION_BATCH_SIZE = 10;
  const [recentHubFiles, setRecentHubFiles] = useState<RecentHubFile[]>([]);
  const [automationLoadedCount, setAutomationLoadedCount] = useState(AUTOMATION_BATCH_SIZE);
  const [automationScrollTop, setAutomationScrollTop] = useState(0);
  const [knownWorkspaces, setKnownWorkspaces] = useState<Workspace[]>([]);
  const [companionSuggestions, setCompanionSuggestions] = useState<CompanionSuggestion[]>([]);
  const [companionLoading, setCompanionLoading] = useState(false);
  const [companionError, setCompanionError] = useState<string | null>(null);
  const [selectedCompanionItemId, setSelectedCompanionItemId] = useState<string | null>(null);
  const automationInboxRef = useRef<HTMLDivElement>(null);
  const currentWorkspaceName = workspace?.name || t("home.workspaceFallback");
  const selectedProviderName =
    providers.find((provider) => provider.type === selectedProvider)?.name || selectedProvider;
  const modelAccess = getModelAccessDescriptor(selectedProvider);
  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const electronApi = window.electronAPI;
        const recent = await electronApi.getRecentHubFiles(8);
        if (cancelled) return;
        setRecentHubFiles(Array.isArray(recent) ? (recent as RecentHubFile[]) : []);
      } catch {
        if (cancelled) return;
        setRecentHubFiles([]);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        setCompanionLoading(true);
        setCompanionError(null);

        const { workspaces, suggestions } = await loadHomeCompanionInbox(
          window.electronAPI,
          language,
        );

        if (cancelled) return;
        setKnownWorkspaces(workspaces);
        setCompanionSuggestions(suggestions);
      } catch (error) {
        if (cancelled) return;
        setCompanionError(
          error instanceof Error ? error.message : t("home.dashboard.inboxLoadFailed"),
        );
        setCompanionSuggestions([]);
      } finally {
        if (!cancelled) setCompanionLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [language, t]);

  useEffect(() => {
    if (!automationInboxFocusTick) return;
    automationInboxRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
  }, [automationInboxFocusTick]);

  const handleDismissCompanionSuggestion = async (id: string) => {
    const suggestion = companionSuggestions.find((item) => item.id === id);
    const workspaceId = suggestion?.workspaceId || workspace?.id;
    if (!workspaceId) return;
    try {
      await window.electronAPI.dismissSuggestion(workspaceId, id);
      setCompanionSuggestions((prev) => prev.filter((s) => s.id !== id));
      setSelectedCompanionItemId((current) => (current === id ? null : current));
    } catch {
      // best-effort
    }
  };

  const handleSnoozeCompanionSuggestion = async (id: string) => {
    const suggestion = companionSuggestions.find((item) => item.id === id);
    const workspaceId = suggestion?.workspaceId || workspace?.id;
    if (!workspaceId) return;
    try {
      await window.electronAPI.snoozeSuggestion(workspaceId, id, Date.now() + 24 * 60 * 60 * 1000);
      setCompanionSuggestions((prev) => prev.filter((s) => s.id !== id));
      setSelectedCompanionItemId((current) => (current === id ? null : current));
    } catch {
      // best-effort
    }
  };

  const handleActOnCompanionSuggestion = async (suggestion: CompanionSuggestion) => {
    const workspaceId = suggestion.workspaceId || workspace?.id;
    if (!workspaceId || !suggestion.actionPrompt) return;
    try {
      const result = await window.electronAPI.actOnSuggestion(workspaceId, suggestion.id);
      const prompt = typeof result === "string" ? result : suggestion.actionPrompt;
      if (prompt) {
        onCreateTask(suggestion.title, prompt);
      }
      setCompanionSuggestions((prev) => prev.filter((s) => s.id !== suggestion.id));
      setSelectedCompanionItemId(null);
    } catch {
      // best-effort
    }
  };

  const workspaceNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of knownWorkspaces) {
      map.set(item.id, item.name);
    }
    if (workspace?.id && workspace.name) {
      map.set(workspace.id, workspace.name);
    }
    return map;
  }, [knownWorkspaces, workspace?.id, workspace?.name]);

  useEffect(() => {
    if (!workspace?.id) return;
    setCompanionSuggestions((prev) =>
      prev.map((item) =>
        item.workspaceName && item.workspaceName !== currentWorkspaceName
          ? item
          : {
              ...item,
              workspaceName: currentWorkspaceName,
            },
      ),
    );
  }, [workspace?.id, currentWorkspaceName]);

  const rootTasks = useMemo(
    () =>
      tasks
        .filter((task) => !task.parentTaskId && shouldShowTaskInSidebarSessions(task))
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [tasks],
  );

  const activeTasks = useMemo(
    () =>
      rootTasks.filter(
        (task) =>
          isActiveSessionStatus(task.status) ||
          task.status === "paused" ||
          task.status === "blocked",
      ),
    [rootTasks],
  );

  const automatedTasks = useMemo(
    () => rootTasks.filter((task) => isAutomatedSession(task)),
    [rootTasks],
  );

  const completedAutomationInboxItems = useMemo<CompanionTaskResultItem[]>(() => {
    return automatedTasks
      .filter((task) => classifyRunOutcome(task).successful)
      .map((task) => {
        const outputSummary = resolveTaskOutputSummaryFromTask(task);
        const outputLabel = outputSummary
          ? buildCompletionOutputMessage(outputSummary, language)
          : undefined;
        const resultSummary =
          task.resultSummary?.trim() || task.bestKnownOutcome?.resultSummary?.trim() || "";
        const description = resultSummary
          ? resultSummary
          : outputLabel
            ? t("home.automation.completedWith", { outputLabel })
            : getAutomationPreview(task, language);
        const status = getTaskStatusInfo(task, language);
        return {
          id: `task-result:${task.id}`,
          kind: "task_result" as const,
          title: t("home.automation.completedTaskTitle", { title: task.title }),
          description,
          createdAt: task.completedAt || task.updatedAt || task.createdAt,
          sourceTaskId: task.id,
          workspaceId: task.workspaceId,
          workspaceName: workspaceNameById.get(task.workspaceId) || currentWorkspaceName,
          sourceEntity: getAutomationSender(task, language),
          automationTag: getAutomationTag(task, language),
          terminalLabel: status.label,
          ...(outputLabel ? { outputLabel } : {}),
          ...(outputSummary
            ? { outputLocationLabel: formatOutputLocationLabel(outputSummary, language) }
            : {}),
          ...(outputSummary?.outputCount ? { outputCount: outputSummary.outputCount } : {}),
        };
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [automatedTasks, currentWorkspaceName, workspaceNameById, language, t]);

  const companionInboxItems = useMemo(() => {
    const urgencyRank: Record<NonNullable<CompanionSuggestion["urgency"]>, number> = {
      high: 0,
      medium: 1,
      low: 2,
    };

    return [...companionSuggestions, ...completedAutomationInboxItems].sort((a, b) => {
      const urgencyA = a.kind === "task_result" ? 3 : a.urgency ? urgencyRank[a.urgency] : 3;
      const urgencyB = b.kind === "task_result" ? 3 : b.urgency ? urgencyRank[b.urgency] : 3;
      if (urgencyA !== urgencyB) return urgencyA - urgencyB;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
  }, [companionSuggestions, completedAutomationInboxItems]);

  const selectedCompanionItem = useMemo<CompanionInboxItem | null>(() => {
    if (companionInboxItems.length === 0) return null;
    if (!selectedCompanionItemId) return companionInboxItems[0];
    return (
      companionInboxItems.find((item) => item.id === selectedCompanionItemId) ||
      companionInboxItems[0]
    );
  }, [companionInboxItems, selectedCompanionItemId]);

  useEffect(() => {
    if (companionInboxItems.length === 0) {
      if (selectedCompanionItemId !== null) {
        setSelectedCompanionItemId(null);
      }
      return;
    }

    if (
      !selectedCompanionItemId ||
      !companionInboxItems.some((item) => item.id === selectedCompanionItemId)
    ) {
      setSelectedCompanionItemId(companionInboxItems[0].id);
    }
  }, [companionInboxItems, selectedCompanionItemId]);

  useEffect(() => {
    setAutomationLoadedCount(Math.min(automatedTasks.length, AUTOMATION_BATCH_SIZE));
    setAutomationScrollTop(0);
  }, [AUTOMATION_BATCH_SIZE, automatedTasks.length]);

  const automationVisibleStart = Math.max(
    0,
    Math.floor(automationScrollTop / AUTOMATION_ROW_PITCH),
  );
  const automationRenderStart = Math.max(0, automationVisibleStart - AUTOMATION_OVERSCAN);
  const automationRenderEnd = Math.min(
    automationLoadedCount,
    automationVisibleStart + AUTOMATION_VISIBLE_ROWS + AUTOMATION_OVERSCAN,
  );
  const visibleAutomatedTasks = automatedTasks.slice(automationRenderStart, automationRenderEnd);
  const automationTopSpacer = automationRenderStart * AUTOMATION_ROW_PITCH;
  const automationBottomSpacer = Math.max(
    0,
    (automationLoadedCount - automationRenderEnd) * AUTOMATION_ROW_PITCH,
  );

  const recentOutputs = useMemo(() => {
    const items = rootTasks
      .map((task) => {
        const summary = resolveTaskOutputSummaryFromTask(task);
        if (!summary?.primaryOutputPath) return null;
        return {
          taskId: task.id,
          taskTitle: task.title,
          fileName: getFileName(summary.primaryOutputPath),
          filePath: summary.primaryOutputPath,
          updatedAt: task.completedAt || task.updatedAt || task.createdAt,
          outputCount: summary.outputCount,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => b.updatedAt - a.updatedAt);

    const seen = new Set<string>();
    return items.filter((item) => {
      if (seen.has(item.filePath)) return false;
      seen.add(item.filePath);
      return true;
    });
  }, [rootTasks]);

  const automationGroups = useMemo(() => {
    const counts = {
      cron: 0,
      improvement: 0,
      hook: 0,
      api: 0,
      heartbeat: 0,
    };
    for (const task of rootTasks) {
      if (!isAutomatedSession(task)) continue;
      if (task.heartbeatRunId) counts.heartbeat += 1;
      else if (task.source === "cron") counts.cron += 1;
      else if (task.source === "improvement" || task.source === "subconscious")
        counts.improvement += 1;
      else if (task.source === "hook") counts.hook += 1;
      else if (task.source === "api") counts.api += 1;
    }
    return counts;
  }, [rootTasks]);

  const displayTasks = activeTasks.filter(isAutomatedSession).slice(0, 4);

  const loadMoreAutomationTasks = (element?: HTMLDivElement | null) => {
    if (automationLoadedCount >= automatedTasks.length) return;
    if (element) {
      const hasOverflow = element.scrollHeight > element.clientHeight + 1;
      const remaining = element.scrollHeight - element.scrollTop - element.clientHeight;
      if (hasOverflow && remaining > 120) return;
    }
    setAutomationLoadedCount((count) =>
      Math.min(automatedTasks.length, count + AUTOMATION_BATCH_SIZE),
    );
  };

  const handleAutomationListScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    setAutomationScrollTop(element.scrollTop);
    loadMoreAutomationTasks(element);
  };

  const inboxPillLabel = (item: CompanionInboxItem): string =>
    isCompanionTaskResultItem(item)
      ? t("home.dashboard.pill.completed")
      : item.recommendedDelivery === "nudge"
        ? t("home.dashboard.pill.nudge")
        : item.companionStyle === "email"
          ? t("home.dashboard.pill.inbox")
          : t("home.dashboard.pill.companion");
  const urgencyLabel = (urgency: string | undefined): string => {
    if (urgency === "high") return t("home.dashboard.urgency.high");
    if (urgency === "medium") return t("home.dashboard.urgency.medium");
    if (urgency === "low") return t("home.dashboard.urgency.low");
    return urgency ?? "";
  };
  const outputCountLabel = (count: number): string =>
    count === 1
      ? t("home.dashboard.outputCount.one", { count })
      : t("home.dashboard.outputCount.many", { count });
  const hasFiles = hasHomeFileTarget(recentHubFiles.length, recentOutputs.length);
  return (
    <main className="main-content home-main-content" lang={language}>
      <div className="home-dashboard">
        <section className="home-new-task-section">
          <button type="button" className="home-new-task-btn" onClick={onNewSession}>
            <Plus size={20} strokeWidth={2.5} />
            <span>{t("home.dashboard.startNewTask")}</span>
          </button>
          <button
            type="button"
            className="home-model-access"
            onClick={onOpenModelSettings}
            aria-label={t("home.dashboard.modelAccessAria", {
              provider: selectedProviderName,
              model: selectedModel,
            })}
          >
            <BotGlyph size={17} />
            <span className="home-model-access-copy">
              <strong>{selectedProviderName}</strong>
              <span>{selectedModel}</span>
            </span>
            <span className="home-model-access-kind">
              {getAccessKindLabel(modelAccess.kind, language)}
            </span>
          </button>
        </section>

        {/* Running Tasks */}
        <section className="home-section">
          <div className="home-section-header">
            <h2>{t("home.dashboard.runningTasks")}</h2>
            <button type="button" className="home-section-link" onClick={onViewAllTasks}>
              {t("home.dashboard.viewAllTasks")} <ArrowRight size={14} />
            </button>
          </div>
          <div className="home-task-grid">
            {displayTasks.map((task) => {
              const status = getTaskStatusInfo(task, language);
              const tone = getTaskTone(task);
              return (
                <button
                  type="button"
                  key={task.id}
                  className={`home-task-card tone-${tone}`}
                  onClick={() => onOpenTask(task.id)}
                >
                  <strong className="home-task-title">{task.title}</strong>
                  <div className="home-task-status-row">
                    <span className="home-task-status">
                      {status.icon === "live" && <CircleDot size={14} />}
                      {status.icon === "complete" && <CheckCircle2 size={14} />}
                      {status.icon === "paused" && <Pause size={14} />}
                      {status.label}
                    </span>
                    <span className="home-task-time">
                      {formatRelativeTime(task.updatedAt || task.createdAt, language)}
                    </span>
                  </div>
                </button>
              );
            })}
            {displayTasks.length === 0 && (
              <div className="home-empty-state home-empty-wide">
                <FileText size={18} />
                <span>{t("home.dashboard.noRunningTasks")}</span>
              </div>
            )}
          </div>
        </section>

        {/* Automation */}
        <section className="home-section">
          <div className="home-section-header">
            <h2>{t("home.dashboard.automations")}</h2>
          </div>
          <div ref={automationInboxRef} className="home-automation-inbox">
            <div className="home-automation-inbox-header">
              <div>
                <h3>{t("home.dashboard.companionInbox")}</h3>
                <p>{t("home.dashboard.companionInboxDescription")}</p>
              </div>
              <button
                type="button"
                className="home-section-link"
                onClick={() => {
                  if (automationInboxRef.current) {
                    automationInboxRef.current.scrollIntoView({
                      behavior: scrollBehavior(),
                      block: "start",
                    });
                  }
                }}
              >
                <Mail size={14} /> {t("home.dashboard.openInbox")}
              </button>
            </div>
            {companionLoading && companionInboxItems.length === 0 ? (
              <div className="home-automation-inbox-empty">{t("home.dashboard.loadingInbox")}</div>
            ) : companionError && companionInboxItems.length === 0 ? (
              <div className="home-automation-inbox-empty">{companionError}</div>
            ) : companionInboxItems.length === 0 ? (
              <div className="home-automation-inbox-empty">{t("home.dashboard.inboxEmpty")}</div>
            ) : (
              <>
                {selectedCompanionItem && (
                  <div className="home-automation-inbox-reader">
                    <div className="home-automation-inbox-reader-header">
                      <div className="home-automation-inbox-reader-from">
                        <span className="home-automation-inbox-pill">
                          {inboxPillLabel(selectedCompanionItem)}
                        </span>
                        <div>
                          <strong>
                            {selectedCompanionItem.sourceEntity ||
                              selectedCompanionItem.workspaceName ||
                              t("home.dashboard.heartbeatFallback")}
                          </strong>
                          <span>{t("home.dashboard.toYou")}</span>
                        </div>
                      </div>
                      <span className="home-automation-inbox-time">
                        {formatRelativeTime(selectedCompanionItem.createdAt, language)}
                      </span>
                    </div>
                    <div className="home-automation-inbox-reader-subject">
                      {t("home.dashboard.subject", { title: selectedCompanionItem.title })}
                    </div>
                    <div className="home-automation-inbox-reader-body markdown-content">
                      <ReactMarkdown
                        remarkPlugins={inboxMarkdownPlugins}
                        components={markdownTableComponents}
                      >
                        {normalizeMarkdownForCollab(selectedCompanionItem.description || "")}
                      </ReactMarkdown>
                    </div>
                    {!isCompanionTaskResultItem(selectedCompanionItem) &&
                      selectedCompanionItem.actionPrompt && (
                        <div className="home-automation-inbox-reader-box">
                          <span>{t("home.dashboard.suggestedAction")}</span>
                          <p>{selectedCompanionItem.actionPrompt}</p>
                        </div>
                      )}
                    {isCompanionTaskResultItem(selectedCompanionItem) &&
                      selectedCompanionItem.outputLabel && (
                        <div className="home-automation-inbox-reader-box">
                          <span>{t("home.dashboard.whatCameOut")}</span>
                          <p>
                            {selectedCompanionItem.outputLabel}
                            {selectedCompanionItem.outputLocationLabel
                              ? ` ${t("home.dashboard.inLocation", {
                                  location: selectedCompanionItem.outputLocationLabel,
                                })}`
                              : ""}
                          </p>
                        </div>
                      )}
                    <div className="home-automation-inbox-meta">
                      <span>
                        {isCompanionTaskResultItem(selectedCompanionItem)
                          ? selectedCompanionItem.terminalLabel
                          : selectedCompanionItem.urgency
                            ? t("home.dashboard.priority", {
                                urgency: urgencyLabel(selectedCompanionItem.urgency),
                              })
                            : t("home.dashboard.inboxItem")}
                      </span>
                      {isCompanionTaskResultItem(selectedCompanionItem) && (
                        <span>{selectedCompanionItem.automationTag}</span>
                      )}
                      <span>
                        {!isCompanionTaskResultItem(selectedCompanionItem) &&
                        selectedCompanionItem.workspaceScope === "all"
                          ? t("home.dashboard.allWorkspaces")
                          : selectedCompanionItem.workspaceName ||
                            t("home.dashboard.currentWorkspace")}
                      </span>
                      {isCompanionTaskResultItem(selectedCompanionItem) &&
                        selectedCompanionItem.outputCount && (
                          <span>{outputCountLabel(selectedCompanionItem.outputCount)}</span>
                        )}
                      {selectedCompanionItem.sourceTaskId && (
                        <span>{t("home.dashboard.relatedTaskAvailable")}</span>
                      )}
                    </div>
                    <div className="home-automation-inbox-actions">
                      {selectedCompanionItem.sourceTaskId && (
                        <button
                          type="button"
                          className="home-automation-inbox-action"
                          onClick={() => {
                            if (selectedCompanionItem.sourceTaskId) {
                              onOpenTask(selectedCompanionItem.sourceTaskId);
                            }
                          }}
                        >
                          {isCompanionTaskResultItem(selectedCompanionItem)
                            ? t("home.dashboard.openTask")
                            : t("home.dashboard.openRelatedTask")}
                        </button>
                      )}
                      {!isCompanionTaskResultItem(selectedCompanionItem) && (
                        <>
                          <button
                            type="button"
                            className="home-automation-inbox-action primary"
                            onClick={() =>
                              void handleActOnCompanionSuggestion(selectedCompanionItem)
                            }
                            disabled={!selectedCompanionItem.actionPrompt}
                          >
                            {t("home.dashboard.act")}
                          </button>
                          <button
                            type="button"
                            className="home-automation-inbox-action"
                            onClick={() =>
                              void handleSnoozeCompanionSuggestion(selectedCompanionItem.id)
                            }
                          >
                            {t("home.dashboard.snooze")}
                          </button>
                          <button
                            type="button"
                            className="home-automation-inbox-action"
                            onClick={() =>
                              void handleDismissCompanionSuggestion(selectedCompanionItem.id)
                            }
                          >
                            {t("home.dashboard.dismiss")}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}
                <div className="home-automation-inbox-list">
                  {companionInboxItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`home-automation-inbox-item ${
                        selectedCompanionItem?.id === item.id ? "selected" : ""
                      }`}
                      onClick={() => setSelectedCompanionItemId(item.id)}
                    >
                      <div className="home-automation-inbox-item-body">
                        <div className="home-automation-inbox-item-top">
                          <div className="home-automation-inbox-item-sender">
                            <span className="home-automation-inbox-pill">
                              {inboxPillLabel(item)}
                            </span>
                            <strong className="home-automation-inbox-item-sender-name">
                              {item.sourceEntity ||
                                item.workspaceName ||
                                t("home.dashboard.heartbeatFallback")}
                            </strong>
                          </div>
                          <span className="home-automation-inbox-time">
                            {formatRelativeTime(item.createdAt, language)}
                          </span>
                        </div>
                        <div className="home-automation-inbox-item-subject">{item.title}</div>
                        <p className="home-automation-inbox-preview">{item.description}</p>
                      </div>
                      <div className="home-automation-inbox-meta">
                        <span>
                          {isCompanionTaskResultItem(item)
                            ? item.terminalLabel
                            : item.urgency
                              ? t("home.dashboard.priority", {
                                  urgency: urgencyLabel(item.urgency),
                                })
                              : t("home.dashboard.inboxItem")}
                        </span>
                        {isCompanionTaskResultItem(item) && <span>{item.automationTag}</span>}
                        <span>
                          {!isCompanionTaskResultItem(item) && item.workspaceScope === "all"
                            ? t("home.dashboard.allWorkspaces")
                            : item.workspaceName || t("home.dashboard.currentWorkspace")}
                        </span>
                        {isCompanionTaskResultItem(item) && item.outputLabel && (
                          <span>{item.outputLabel}</span>
                        )}
                        {item.sourceTaskId && <span>{t("home.dashboard.taskLinked")}</span>}
                        {!isCompanionTaskResultItem(item) && item.read === false && (
                          <span>{t("home.dashboard.unread")}</span>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          <div className="home-automation-strip">
            <button type="button" className="home-auto-card" onClick={onOpenScheduledTasks}>
              <div className="home-auto-card-icon">
                <TimerReset size={20} />
              </div>
              <div className="home-auto-card-copy">
                <strong>{t("home.dashboard.triggeredWork")}</strong>
                <span>
                  {automationGroups.cron} {t("home.dashboard.recurring")}
                </span>
              </div>
            </button>
            <button type="button" className="home-auto-card" onClick={onOpenMissionControl}>
              <div className="home-auto-card-icon">
                <BotGlyph size={21} />
              </div>
              <div className="home-auto-card-copy">
                <strong>{t("home.dashboard.coreAutomation")}</strong>
                <span>
                  {automationGroups.heartbeat} {t("home.dashboard.heartbeatReviews")}
                </span>
              </div>
            </button>
            <button type="button" className="home-auto-card" onClick={onOpenEventTriggers}>
              <div className="home-auto-card-icon">
                <Zap size={20} />
              </div>
              <div className="home-auto-card-copy">
                <strong>{t("home.dashboard.triggers")}</strong>
                <span>
                  {automationGroups.hook + automationGroups.api} {t("home.dashboard.triggersCount")}
                </span>
              </div>
            </button>
            <button type="button" className="home-auto-card" onClick={onOpenSelfImprove}>
              <div className="home-auto-card-icon">
                <Sparkles size={20} />
              </div>
              <div className="home-auto-card-copy">
                <strong>{t("home.dashboard.workflowIntelligence")}</strong>
                <span>
                  {automationGroups.improvement} {t("home.dashboard.coreRuns")}
                </span>
              </div>
            </button>
          </div>
          {automatedTasks.length > 0 && (
            <div className="home-automation-panel">
              <div className="home-automation-panel-header">
                <span>
                  {automatedTasks.length === 1
                    ? t("home.dashboard.automatedTaskCount.one", {
                        count: automatedTasks.length,
                      })
                    : t("home.dashboard.automatedTaskCount.many", {
                        count: automatedTasks.length,
                      })}
                </span>
              </div>
              <div className="home-automation-list" onScroll={handleAutomationListScroll}>
                {automationTopSpacer > 0 && (
                  <div
                    aria-hidden="true"
                    style={{ height: `${automationTopSpacer}px`, flexShrink: 0 }}
                  />
                )}
                {visibleAutomatedTasks.map((task) => {
                  const status = getTaskStatusInfo(task, language);
                  const sender = getAutomationSender(task, language);
                  const tag = getAutomationTag(task, language);
                  const preview = getAutomationPreview(task, language);
                  const outputCount = resolveTaskOutputSummaryFromTask(task)?.outputCount;
                  return (
                    <button
                      type="button"
                      key={task.id}
                      className="home-automation-row home-automation-mail-row"
                      onClick={() => onOpenTask(task.id)}
                    >
                      <div className="home-automation-mail-row-top">
                        <div className="home-automation-mail-row-sender">
                          <span className="home-automation-inbox-pill">{tag}</span>
                          <strong>{sender}</strong>
                        </div>
                        <span className="home-automation-row-time">
                          {formatRelativeTime(task.updatedAt || task.createdAt, language)}
                        </span>
                      </div>
                      <div className="home-automation-mail-row-subject">{task.title}</div>
                      <div className="home-automation-mail-row-preview">{preview}</div>
                      <div className="home-automation-mail-row-meta">
                        <span>{status.label}</span>
                        {task.resultSummary?.trim() && (
                          <span>{t("home.dashboard.resultReady")}</span>
                        )}
                        {outputCount ? <span>{outputCountLabel(outputCount)}</span> : null}
                      </div>
                    </button>
                  );
                })}
                {automationBottomSpacer > 0 && (
                  <div
                    aria-hidden="true"
                    style={{ height: `${automationBottomSpacer}px`, flexShrink: 0 }}
                  />
                )}
              </div>
              <div className="home-automation-panel-footer">
                <span>{t("home.dashboard.clickRowHint")}</span>
              </div>
            </div>
          )}
        </section>

        {/* Files */}
        <section className="home-section">
          <div className="home-section-header">
            <h2>{t("home.dashboard.files")}</h2>
            <button
              type="button"
              className="home-section-link"
              onClick={onViewAllFiles}
              disabled={!hasFiles}
              title={
                hasFiles
                  ? t("home.dashboard.browseAllFiles")
                  : t("home.dashboard.noFilesAvailableTitle")
              }
              aria-label={
                hasFiles
                  ? t("home.dashboard.viewAllFiles")
                  : t("home.dashboard.viewAllFilesUnavailableAria")
              }
            >
              {t("home.dashboard.viewAllFiles")} <ArrowRight size={14} />
            </button>
          </div>
          <div className="home-files-scroll">
            {recentOutputs.slice(0, 6).map((output) => (
              <button
                type="button"
                key={output.filePath}
                className="home-file-thumb"
                onClick={() => onOpenTask(output.taskId)}
              >
                <HomeFilePreview
                  filePath={output.filePath}
                  workspacePath={workspace?.path}
                  fileName={output.fileName}
                />
                <div className="home-file-thumb-label">
                  <strong>{output.fileName}</strong>
                  <span>{output.taskTitle}</span>
                </div>
              </button>
            ))}
            {recentHubFiles.slice(0, 4).map((file) => (
              <button
                type="button"
                key={file.id}
                className="home-file-thumb"
                onClick={() => void window.electronAPI.openFile(file.path, workspace?.path)}
              >
                <HomeFilePreview
                  filePath={file.path}
                  workspacePath={workspace?.path}
                  fileName={file.name}
                  isDirectory={file.isDirectory}
                  cloudThumbnailUrl={file.thumbnailUrl}
                />
                <div className="home-file-thumb-label">
                  <strong>{file.name}</strong>
                  <span>
                    {file.isDirectory
                      ? t("home.files.folder")
                      : formatFileSize(file.size, language)}
                  </span>
                </div>
              </button>
            ))}
            {recentOutputs.length === 0 && recentHubFiles.length === 0 && (
              <div className="home-empty-state home-empty-wide">
                <FileText size={18} />
                <span>{t("home.dashboard.noFilesYet")}</span>
              </div>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
