import { classifyRunOutcome } from "../../shared/run-outcome";
import { getLanguage, type SupportedLanguage } from "../i18n";
import { translate, type CatalogStringKey } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { describeOutcomeFollowUp } from "../../shared/run-outcome-presentation";
import { localizeOutcomeFollowUp, localizeOutcomeLabel } from "../utils/localized-status";
import { BotNotificationPanel } from "./BotNotificationPanel";
import { BotWorkResultCard } from "./BotWorkResultCard";
import { BotResponsibilityPanel } from "./BotResponsibilityPanel";
import { useEffect, useRef, useState, useMemo, useSyncExternalStore, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  BookOpen,
  CalendarClock,
  ClipboardList,
  LoaderCircle,
  MoreHorizontal,
  Pause,
  Play,
  RefreshCw,
  X,
} from "lucide-react";
import type { BotWorkItem, BotWorkPage, BotWorkView, Workspace } from "../../shared/types";
import { isTempWorkspaceId } from "../../shared/types";
import { BotWorkLoader } from "../utils/bot-work-loader";
import {
  BotWorkControls,
  controlNeedsReconciliation,
  type BotWorkControlState,
} from "../utils/bot-work-controls";
import { hasHostMethods } from "../host/browser-capabilities";
import { resolveBotMascot } from "../../shared/bot-mascots";
import { BotMascot } from "./bot-mascot/BotMascot";
import type { MascotExpression } from "./bot-mascot/mascot-eyes";
import { formatNextRun } from "../utils/next-run";
import { useAttentionSnapshot } from "../hooks/useAttentionSnapshot";
import { botAttentionItems, botAttentionLine, withQueueNeedsYou } from "../utils/bot-attention";
import "./bot-work.css";

export type BotWorkDialogTab = BotWorkView | "setup";
type DialogTab = BotWorkDialogTab;
const views: Array<{ id: BotWorkView; labelKey: CatalogStringKey; emptyKey: CatalogStringKey }> = [
  {
    id: "needs_you",
    labelKey: "bots.work.view.needsYou.label",
    emptyKey: "bots.work.view.needsYou.empty",
  },
  {
    id: "working",
    labelKey: "bots.work.view.working.label",
    emptyKey: "bots.work.view.working.empty",
  },
  {
    id: "scheduled",
    labelKey: "bots.work.view.scheduled.label",
    emptyKey: "bots.work.view.scheduled.empty",
  },
  {
    id: "results",
    labelKey: "bots.work.view.results.label",
    emptyKey: "bots.work.view.results.empty",
  },
];
const tabs: Array<{ id: DialogTab; labelKey: CatalogStringKey }> = [
  ...views.map(({ id, labelKey }) => ({ id, labelKey })),
  { id: "setup", labelKey: "bots.work.view.setup.label" },
];

function ago(timestamp: number, language: SupportedLanguage = "en"): string {
  const minutes = Math.round((Date.now() - timestamp) / 60_000);
  if (minutes < 1) return translate(language, "bots.work.ago.justNow");
  if (minutes < 60) return translate(language, "bots.work.ago.minutes", { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return translate(language, "bots.work.ago.hours", { count: hours });
  return translate(language, "bots.work.ago.days", { count: Math.round(hours / 24) });
}

/** The header character mirrors the bot's state. */
function headerExpression(
  paused: boolean,
  counts: Record<BotWorkView, number> | null,
): MascotExpression {
  if (paused) return "sleeping";
  if ((counts?.needs_you ?? 0) > 0) return "attention";
  if ((counts?.working ?? 0) > 0) return "working";
  return "idle";
}

/** One plain sentence for the latest bot control, instead of a receipt dump. */
function controlNotice(
  control: BotWorkControlState,
  language: SupportedLanguage = "en",
): string | null {
  const request = control.request;
  if (!request) return null;
  if (control.busy) {
    return translate(
      language,
      request.action === "pause_bot"
        ? "bots.work.notice.pausing"
        : request.action === "resume_bot"
          ? "bots.work.notice.resuming"
          : request.action === "resume_turn"
            ? "bots.work.notice.allowing"
            : "bots.work.notice.stopping",
    );
  }
  if (control.error) return translate(language, "bots.work.notice.failed");
  const receipt = control.receipt;
  if (!receipt) {
    return request.action === "resume_bot" && !controlNeedsReconciliation(control)
      ? translate(language, "bots.work.notice.replaced")
      : translate(language, "bots.work.notice.notConfirmedYet");
  }
  const running = receipt.stillActiveTaskIds.length;
  if (receipt.action === "pause_bot") {
    if (!running) return translate(language, "bots.work.notice.pausedNone");
    return running === 1
      ? translate(language, "bots.work.notice.pausedOne")
      : translate(language, "bots.work.notice.pausedMany", { count: running });
  }
  if (receipt.action === "resume_bot") return translate(language, "bots.work.notice.resumed");
  if (receipt.action === "resume_turn")
    return translate(language, "bots.work.notice.followUpReady");
  if (receipt.status === "pending") {
    return translate(language, "bots.work.notice.stoppingCleanup");
  }
  if (running) {
    return running === 1
      ? translate(language, "bots.work.notice.notStoppedOne")
      : translate(language, "bots.work.notice.notStoppedMany", { count: running });
  }
  const stopped = receipt.tasks.length;
  const suffix =
    receipt.action === "stop_and_pause"
      ? translate(language, "bots.work.notice.botPausedSuffix")
      : "";
  if (!stopped) return translate(language, "bots.work.notice.nothingRunning", { suffix });
  return stopped === 1
    ? translate(language, "bots.work.notice.stoppedOne", { suffix })
    : translate(language, "bots.work.notice.stoppedMany", { count: stopped, suffix });
}

function itemState(item: BotWorkItem, language: SupportedLanguage = "en"): string {
  if (item.schedulePaused === "bot") return translate(language, "bots.work.item.pausedWithBot");
  if (item.schedulePaused === "responsibility") {
    return translate(language, "bots.work.item.pausedResponsibility");
  }
  const outcome = classifyRunOutcome(item);
  if (outcome.exitCode !== null || item.terminalStatus === "awaiting_verification")
    return [
      localizeOutcomeLabel(language, outcome.label),
      localizeOutcomeFollowUp(language, describeOutcomeFollowUp(item, outcome)),
    ]
      .filter(Boolean)
      .join(" · ");
  if (item.waitingKind === "approval") return translate(language, "bots.attention.approval");
  if (item.waitingKind === "input") return translate(language, "bots.attention.question");
  if (item.waitingReason) return item.waitingReason;
  if (item.waitingKind === "child") {
    return translate(language, "bots.details.status.waitingOnTeammate");
  }
  if (item.waitingKind === "external") return translate(language, "bots.work.item.dependency");
  if (item.waitingKind === "reconnect") return translate(language, "bots.work.item.reconnect");
  if (item.status === "scheduled") {
    return item.scheduleId
      ? translate(language, "bots.common.scheduled")
      : translate(language, "bots.work.item.queued");
  }
  if (item.status === "paused") return translate(language, "bots.common.paused");
  if (item.status === "interrupted") return translate(language, "bots.work.item.interrupted");
  if (item.status === "executing" || item.status === "planning") {
    return translate(language, "bots.work.item.running");
  }
  return item.status.replaceAll("_", " ");
}

export function BotWorkDialog({
  workspaceId: initialWorkspaceId,
  botId,
  botName,
  botIcon,
  initialTab = "needs_you",
  onClose,
  onSelectTask,
  onOpenContext,
}: {
  workspaceId: string;
  botId: string;
  botName: string;
  /** The bot's icon value; the header shows its character. */
  botIcon?: string;
  initialTab?: DialogTab;
  onClose: () => void;
  onOpenContext?: (workspaceId: string) => void;
  onSelectTask: (id: string | null) => void;
}) {
  const { t, language } = useTranslation();
  const [workspaceId, setWorkspaceId] = useState(initialWorkspaceId);
  const [workspaces, setWorkspaces] = useState<Array<{ id: string; name: string; count?: number }>>(
    [],
  );
  const [tab, setTab] = useState<DialogTab>(initialTab);
  const view: BotWorkView = tab === "setup" ? "needs_you" : tab;
  const [page, setPage] = useState<BotWorkPage | null>(null);
  const [storeCounts, setCounts] = useState<Record<BotWorkView, number> | null>(null);
  const attention = useAttentionSnapshot(true);
  // "Needs you" lists the shared queue's decisions for this bot, so its count and rows match
  // Bots home, Today and the bell. Hosts without the queue keep the store's list.
  const queueItems = useMemo(
    () => (attention.fromQueue ? botAttentionItems(attention.items, { workspaceId, botId }) : null),
    [attention, workspaceId, botId],
  );
  const counts = queueItems ? withQueueNeedsYou(storeCounts, queueItems.length) : storeCounts;
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  // Bumped only by the user's own actions (controls, Refresh), not by background task events,
  // so panels with forms in progress reload only when something they show really changed.
  const [actionToken, setActionToken] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const loaderRef = useRef<BotWorkLoader | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // Settled results of controls from an earlier session are not news; only show newer ones.
  const openedAt = useRef(Date.now());
  const controlAvailable =
    hasHostMethods("stopBotWork", "getBotWorkControl") &&
    typeof window.electronAPI.stopBotWork === "function" &&
    typeof window.electronAPI.getBotWorkControl === "function";
  const futureAvailable =
    controlAvailable &&
    hasHostMethods("getBotFutureControl") &&
    typeof window.electronAPI.getBotFutureControl === "function";
  const workChanged = useCallback(() => {
    setRefresh((value) => value + 1);
    setActionToken((value) => value + 1);
  }, []);
  const controls = useMemo(
    () => new BotWorkControls(window.electronAPI, { workspaceId, agentRoleId: botId }, workChanged),
    [workspaceId, botId, workChanged],
  );
  const control = useSyncExternalStore(controls.subscribe, controls.getSnapshot);
  const controlLocked = control.busy || controlNeedsReconciliation(control);
  const paused = control.future?.futurePaused === true;
  useEffect(() => {
    if (controlAvailable) controls.activate();
    return () => controls.dispose();
  }, [controls, controlAvailable]);

  useEffect(() => {
    const previousFocus = document.activeElement;
    dialogRef.current?.showModal();
    return () => {
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
    };
  }, []);

  // Workspaces where this bot has work. A chat started from a temporary workspace
  // should not hide the bot's real work, so prefer the busiest saved workspace.
  useEffect(() => {
    let disposed = false;
    if (typeof window.electronAPI.listWorkspaces !== "function") return;
    void window.electronAPI
      .listWorkspaces()
      .then(async (all: Workspace[]) => {
        // The workspace the dialog opened from always stays a choice, even when it is a
        // temporary one (not listed) or past the first dozen.
        const opening: Pick<Workspace, "id" | "name"> = all.find(
          (workspace) => workspace.id === initialWorkspaceId,
        ) ?? { id: initialWorkspaceId, name: translate(getLanguage(), "bots.work.thisWorkspace") };
        const candidates = [
          opening,
          ...all.filter(
            (workspace) => workspace.id !== initialWorkspaceId && !isTempWorkspaceId(workspace.id),
          ),
        ].slice(0, 12);
        const probed = await Promise.all(
          candidates.map(async (workspace) => {
            try {
              const probe = await window.electronAPI.listBotWork({
                workspaceId: workspace.id,
                agentRoleId: botId,
                view: "needs_you",
                limit: 1,
              });
              const count = Object.values(probe.counts).reduce((sum, value) => sum + value, 0);
              return { id: workspace.id, name: workspace.name, count };
            } catch {
              return { id: workspace.id, name: workspace.name };
            }
          }),
        );
        if (disposed) return;
        setWorkspaces(probed);
        const current = probed.find((workspace) => workspace.id === initialWorkspaceId);
        // Move only when the opening workspace is known to be empty, not when its probe failed.
        if (current?.count === 0) {
          const busiest = [...probed].sort((a, b) => (b.count ?? 0) - (a.count ?? 0))[0];
          if (busiest?.count) setWorkspaceId(busiest.id);
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
    };
  }, [initialWorkspaceId, botId]);

  useEffect(() => {
    setPage(null);
    setError(null);
    setLoading(true);
    const loader = new BotWorkLoader(
      (query) => window.electronAPI.listBotWork(query),
      { workspaceId, agentRoleId: botId, view, limit: 25 },
      (state) => {
        setPage(state.page);
        setError(state.error);
        setLoading(state.loading);
        if (
          state.page &&
          state.page.workspaceId === workspaceId &&
          state.page.agentRoleId === botId
        )
          setCounts(state.page.counts);
      },
    );
    loaderRef.current = loader;
    void loader.load();
    return () => {
      loader.dispose();
      loaderRef.current = null;
    };
  }, [workspaceId, botId, view]);

  // Task activity refreshes the list in place: no blanking, and loaded pages and opened
  // results stay put.
  useEffect(() => {
    if (refresh === 0) return;
    void loaderRef.current?.refresh();
  }, [refresh]);

  useEffect(() => {
    setCounts(null);
    setDismissed(null);
  }, [workspaceId]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = window.electronAPI.onTaskEvent?.(() => {
      // Coalesce event bursts while the summary view is open; do not load transcripts.
      if (timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        setRefresh((value) => value + 1);
      }, 1000);
    });
    return () => {
      unsubscribe?.();
      if (timer) clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menuOpen]);

  // A prop change must hide the previous bot/view synchronously, before effects run.
  const current =
    page?.workspaceId === workspaceId && page.agentRoleId === botId && page.view === view
      ? page
      : null;
  const notice = controlNotice(control, language);
  const noticeKey = control.request ? `${control.request.requestId}:${notice}` : null;
  const recent = !control.receipt || control.receipt.updatedAt >= openedAt.current - 1000;
  const showNotice =
    !!notice &&
    (controlLocked || control.busy || !!control.error || (recent && dismissed !== noticeKey));
  const openTask = (taskId?: string) => {
    onSelectTask(taskId ?? null);
    onClose();
  };
  const titleFor = (taskId: string) =>
    current?.items.find((item) => item.taskId === taskId)?.title ?? t("bots.work.workItem");
  const currentWorkspace = workspaces.find((workspace) => workspace.id === workspaceId);

  return createPortal(
    <dialog
      ref={dialogRef}
      className="bot-work-dialog"
      aria-labelledby="bot-work-title"
      lang={language}
      onCancel={(event) => {
        // Escape closes the innermost layer: an open actions menu first, then the dialog.
        if (menuOpen) {
          event.preventDefault();
          setMenuOpen(false);
          return;
        }
        onClose();
      }}
    >
      <header className="bot-work-header">
        <div className="bot-work-identity">
          <BotMascot
            mascot={resolveBotMascot(botIcon)}
            size={40}
            expression={headerExpression(paused, counts)}
          />
          <h2 id="bot-work-title">{botName}</h2>
          {control.future && (
            <span className={`bot-work-status ${paused ? "paused" : "active"}`}>
              {paused ? t("bots.common.paused") : t("bots.common.active")}
            </span>
          )}
        </div>
        <div className="bot-work-header-actions">
          {futureAvailable && (
            <button
              type="button"
              disabled={controlLocked || !control.future || !!control.futureError}
              title={paused ? t("bots.work.resumeHint") : t("bots.work.pauseHint")}
              onClick={() =>
                void controls.start(
                  paused ? "resume_bot" : "pause_bot",
                  undefined,
                  undefined,
                  paused ? control.future?.futureControlVersion : undefined,
                )
              }
            >
              {paused ? <Play size={14} /> : <Pause size={14} />}
              {paused ? t("bots.work.resumeBot") : t("bots.work.pauseBot")}
            </button>
          )}
          <div className="bot-work-menu" ref={menuRef}>
            <button
              type="button"
              className="bot-work-icon"
              aria-label={t("bots.work.moreActions")}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
            >
              <MoreHorizontal size={18} />
            </button>
            {menuOpen && (
              <div role="menu" className="bot-work-menu-list">
                <button
                  type="button"
                  role="menuitem"
                  disabled={!controlAvailable || controlLocked}
                  onClick={() => {
                    setMenuOpen(false);
                    void controls.start("stop_bot");
                  }}
                >
                  {t("bots.work.stopAll")}
                  <small>{t("bots.work.stopAllHint")}</small>
                </button>
                {futureAvailable && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={controlLocked}
                    onClick={() => {
                      setMenuOpen(false);
                      void controls.start("stop_and_pause");
                    }}
                  >
                    {t("bots.work.stopAllAndPause")}
                    <small>{t("bots.work.stopAllAndPauseHint")}</small>
                  </button>
                )}
                {onOpenContext && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenContext(workspaceId);
                    }}
                  >
                    {t("bots.work.whatItKnows")}
                    <small>{t("bots.work.whatItKnowsHint")}</small>
                  </button>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            className="bot-work-icon"
            onClick={() => {
              setRefresh((value) => value + 1);
              setActionToken((value) => value + 1);
              void controls.refreshFuture();
            }}
            aria-label={t("bots.work.refresh")}
            disabled={loading}
          >
            <RefreshCw size={16} />
          </button>
          <button
            type="button"
            className="bot-work-icon"
            onClick={onClose}
            aria-label={t("bots.work.close")}
          >
            <X size={18} />
          </button>
        </div>
      </header>
      <div className="bot-work-subhead">
        {workspaces.length > 1 ? (
          <label className="bot-work-workspace">
            <span>{t("bots.work.workspace")}</span>
            <select value={workspaceId} onChange={(event) => setWorkspaceId(event.target.value)}>
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name}
                  {workspace.count ? ` · ${workspace.count}` : ""}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span className="bot-work-workspace">
            {currentWorkspace?.name ?? t("bots.work.thisWorkspace")}
          </span>
        )}
        {!controlAvailable && (
          <span className="bot-work-muted">{t("bots.work.controlsUnavailable")}</span>
        )}
        {control.futureError && <span className="bot-work-muted">{control.futureError}</span>}
      </div>
      {control.recoveryWarning && (
        <p className="bot-work-notice warning" role="alert">
          {control.recoveryWarning}
        </p>
      )}
      {showNotice && (
        <div className="bot-work-notice" role="status" aria-live="polite">
          <span>
            {control.busy && <LoaderCircle className="spinning" size={14} />}
            {notice}
            {control.error && <em> {control.error}</em>}
          </span>
          <span className="bot-work-notice-actions">
            {!!(control.receipt?.tasks.length || control.stopped.length) && (
              <button type="button" onClick={() => setShowDetails((open) => !open)}>
                {showDetails ? t("bots.common.hideDetails") : t("bots.common.details")}
              </button>
            )}
            {controlLocked && !control.busy && (
              <button
                type="button"
                disabled={!controlAvailable}
                onClick={() => void controls.retry()}
              >
                {t("bots.common.tryAgain")}
              </button>
            )}
            {control.request && !control.busy && controlLocked && (
              <button
                type="button"
                disabled={!controlAvailable}
                onClick={() => void controls.check()}
              >
                {t("bots.common.checkAgain")}
              </button>
            )}
            {!controlLocked && !control.busy && (
              <button
                type="button"
                aria-label={t("bots.common.dismiss")}
                className="bot-work-icon"
                onClick={() => setDismissed(noticeKey)}
              >
                <X size={14} />
              </button>
            )}
          </span>
          {showDetails && (
            <ul className="bot-work-notice-details">
              {control.receipt?.tasks.map((task) => (
                <li key={task.taskId}>
                  {titleFor(task.taskId)} —{" "}
                  {task.status === "requested"
                    ? t("bots.work.details.stopping")
                    : task.status === "failed"
                      ? t("bots.work.details.notConfirmed", {
                          error: task.error ? `: ${task.error}` : "",
                        })
                      : task.status === "released"
                        ? t("bots.work.details.followUpAllowed")
                        : t("bots.work.details.stopped")}
                </li>
              ))}
              {control.stopped.map((task) => (
                <li key={`release:${task.taskId}`}>
                  {t("bots.work.details.isStopped", { title: titleFor(task.taskId) })}{" "}
                  <button
                    type="button"
                    disabled={!controlAvailable || controlLocked}
                    onClick={() =>
                      void controls.start("resume_turn", task.taskId, task.stopVersion)
                    }
                  >
                    {t("bots.work.details.allowFollowUp")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="bot-work-tabs" role="tablist" aria-label={t("bots.work.viewsAria")}>
        {tabs.map((entry) => {
          const count = entry.id === "setup" ? undefined : counts?.[entry.id];
          return (
            <button
              key={entry.id}
              id={`bot-work-tab-${entry.id}`}
              type="button"
              role="tab"
              aria-label={t(entry.labelKey)}
              aria-selected={tab === entry.id}
              aria-controls="bot-work-content"
              tabIndex={tab === entry.id ? 0 : -1}
              onKeyDown={(event) => {
                const index = tabs.findIndex((candidate) => candidate.id === tab);
                const next =
                  event.key === "ArrowRight"
                    ? (index + 1) % tabs.length
                    : event.key === "ArrowLeft"
                      ? (index + tabs.length - 1) % tabs.length
                      : event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? tabs.length - 1
                          : -1;
                if (next < 0) return;
                event.preventDefault();
                setTab(tabs[next].id);
                document.getElementById(`bot-work-tab-${tabs[next].id}`)?.focus();
              }}
              onClick={() => setTab(entry.id)}
            >
              {t(entry.labelKey)}
              {!!count && (
                <span
                  className={entry.id === "needs_you" ? "bot-work-badge urgent" : "bot-work-badge"}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <section
        id="bot-work-content"
        role="tabpanel"
        aria-labelledby={`bot-work-tab-${tab}`}
        aria-busy={tab !== "setup" && !(tab === "needs_you" && queueItems) && loading}
      >
        {tab === "needs_you" && queueItems ? (
          <>
            {queueItems.length === 0 && (
              <div className="bot-work-empty">
                <ClipboardList size={24} />
                {t(
                  views.find((entry) => entry.id === "needs_you")?.emptyKey ??
                    "bots.work.view.needsYou.empty",
                )}
              </div>
            )}
            <ul className="bot-work-list">
              {queueItems.map((item) => (
                <li key={item.id}>
                  <div className="bot-work-item-head">
                    <strong>{item.title}</strong>
                    <span className="bot-work-tags">
                      {item.risk === "high" && <em>{t("bots.common.highRisk")}</em>}
                      <time>{ago(item.createdAt, language)}</time>
                    </span>
                  </div>
                  <p className="bot-work-state">{botAttentionLine(item, language)}</p>
                  <div className="bot-work-item-actions">
                    <button
                      type="button"
                      className="bot-work-primary"
                      onClick={() => openTask(item.taskId)}
                    >
                      {t("bots.common.respond")}
                    </button>
                    <button
                      type="button"
                      disabled={!controlAvailable || controlLocked}
                      title={t("bots.common.stopThisItem")}
                      onClick={() => void controls.start("stop_turn", item.taskId)}
                    >
                      {t("bots.common.stop")}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : tab === "setup" ? (
          <div className="bot-work-setup">
            <BotResponsibilityPanel
              key={`${workspaceId}:${botId}`}
              workspaceId={workspaceId}
              botId={botId}
              reloadToken={`${actionToken}:${paused}:${control.future?.futureControlVersion ?? 0}`}
            />
            <BotNotificationPanel
              key={`notifications:${workspaceId}:${botId}`}
              workspaceId={workspaceId}
              botId={botId}
            />
            {onOpenContext && (
              <div className="bot-work-card">
                <div>
                  <h3>{t("bots.work.memory")}</h3>
                  <p className="bot-work-muted">{t("bots.work.memoryHint")}</p>
                </div>
                <button type="button" onClick={() => onOpenContext(workspaceId)}>
                  <BookOpen size={14} /> {t("bots.work.openMemory")}
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            {error && (
              <div className="bot-work-empty" role="alert">
                <span>{error}</span>
                <button
                  type="button"
                  onClick={() => {
                    void loaderRef.current?.load(Boolean(current));
                  }}
                >
                  {t("bots.common.retry")}
                </button>
              </div>
            )}
            {!error && !current && (
              <div className="bot-work-empty">
                <LoaderCircle className="spinning" size={22} />
                {t("bots.common.loading")}
              </div>
            )}
            {current && (
              <>
                {view === "scheduled" &&
                  (current.scheduleAvailability === "unavailable" ||
                    current.scheduleRuntime !== "running") && (
                    <p className="bot-work-notice subtle">
                      {current.scheduleAvailability === "unavailable"
                        ? t("bots.work.schedulerUnavailable")
                        : t("bots.work.schedulerState", {
                            state:
                              current.scheduleRuntime === "disabled"
                                ? t("bots.work.schedulerTurnedOff")
                                : t("bots.work.schedulerNotRunning"),
                          })}
                    </p>
                  )}
                {current.items.length === 0 && (
                  <div className="bot-work-empty">
                    {view === "scheduled" ? (
                      <CalendarClock size={24} />
                    ) : (
                      <ClipboardList size={24} />
                    )}
                    {t(
                      views.find((entry) => entry.id === view)?.emptyKey ??
                        "bots.work.view.working.empty",
                    )}
                    {view === "scheduled" && (
                      <button type="button" onClick={() => setTab("setup")}>
                        {t("bots.work.giveResponsibility")}
                      </button>
                    )}
                  </div>
                )}
                <ul className="bot-work-list">
                  {current.items.map((item) => {
                    const active =
                      !!item.taskId && !["completed", "failed", "cancelled"].includes(item.status);
                    return (
                      <li key={item.id} className={item.schedulePaused ? "is-paused" : undefined}>
                        <div className="bot-work-item-head">
                          <strong>{item.title}</strong>
                          <span className="bot-work-tags">
                            {item.ownership === "delegated" && <em>{t("bots.work.delegated")}</em>}
                            {item.conversation && <em>{t("bots.work.chat")}</em>}
                            {item.schedulePaused && (
                              <em className="paused">{t("bots.common.paused")}</em>
                            )}
                            {!item.scheduleId && <time>{ago(item.updatedAt, language)}</time>}
                          </span>
                        </div>
                        {item.nextWakeAt !== undefined && !item.schedulePaused ? (
                          <p className="bot-work-state">
                            {t("bots.work.nextRun", {
                              when: formatNextRun(item.nextWakeAt, Date.now(), language),
                            })}
                          </p>
                        ) : view !== "results" ? (
                          <p className="bot-work-state">{itemState(item, language)}</p>
                        ) : null}
                        {view === "results" && (
                          <BotWorkResultCard
                            item={item}
                            workspaceId={workspaceId}
                            botId={botId}
                            onOpenWork={() => openTask(item.taskId)}
                          />
                        )}
                        {view !== "results" && (
                          <div className="bot-work-item-actions">
                            {item.scheduleId && (
                              <button type="button" onClick={() => setTab("setup")}>
                                {t("bots.work.manage")}
                              </button>
                            )}
                            {item.taskId && (
                              <button
                                type="button"
                                className={view === "needs_you" ? "bot-work-primary" : undefined}
                                onClick={() => openTask(item.taskId)}
                              >
                                {view === "needs_you"
                                  ? t("bots.common.respond")
                                  : t("bots.common.open")}
                              </button>
                            )}
                            {active && (
                              <button
                                type="button"
                                disabled={!controlAvailable || controlLocked}
                                title={t("bots.common.stopThisItem")}
                                onClick={() => void controls.start("stop_turn", item.taskId)}
                              >
                                {t("bots.common.stop")}
                              </button>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {current.nextCursor && (
                  <button
                    type="button"
                    className="bot-work-more"
                    disabled={loading}
                    onClick={() => {
                      void loaderRef.current?.load(true);
                    }}
                  >
                    {loading ? t("bots.common.loading") : t("bots.common.loadMore")}
                  </button>
                )}
              </>
            )}
          </>
        )}
      </section>
    </dialog>,
    document.body,
  );
}
