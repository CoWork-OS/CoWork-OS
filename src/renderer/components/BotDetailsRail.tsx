import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { getLanguage, type SupportedLanguage } from "../i18n";
import { translate } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { localizeBotProjectionText, localizeBotStateLabel } from "../utils/bot-projection-labels";
import {
  Bell,
  Check,
  ClipboardList,
  Copy,
  MessagesSquare,
  PanelRightClose,
  Settings2,
} from "lucide-react";
import { BotWorkDialog, type BotWorkDialogTab } from "./BotWorkDialog";
import { BotComputerSection } from "./BotComputerSection";
import { BOT_PROFILE_UPDATED_EVENT } from "./BotProfileDialog";
import { normalizeBotWorksOn } from "../../shared/bot-computer";
import { BotMemorySection } from "./BotMemorySection";
import { BotCapabilitySection } from "./BotCapabilitySection";
import { BOT_NOTIFICATION_POLICY_UPDATED_EVENT } from "./BotNotificationPanel";
import { hasHostMethods } from "../host/browser-capabilities";
import { BotMascot } from "./bot-mascot/BotMascot";
import {
  mascotExpressionForConversation,
  mascotExpressionForTaskStatus,
} from "./bot-mascot/mascot-expressions";
import { resolveBotMascot } from "../../shared/bot-mascots";
import { DEFAULT_BOT_COLOR } from "../utils/bot-colors";
import { botAttentionItems, withQueueNeedsYou } from "../utils/bot-attention";
import { useAttentionSnapshot } from "../hooks/useAttentionSnapshot";
import { formatBotUsage, useBotUsage } from "../hooks/useBotUsage";
import { useBotCapabilities } from "../hooks/useBotCapabilities";
import type { BotNotificationPolicy, BotWorkView, Task, TaskStatus } from "../../shared/types";
import type { BotConversationProjection } from "../../shared/bot-lifecycle";
import type { AgentRoleData } from "../../electron/preload";
import "./BotDetailsRail.css";

export interface BotDetailsRailProps {
  task: Task;
  /**
   * Bot conversations have a durable collaboration projection that can be
   * ahead of the compatibility task row (for example, a completed-looking
   * row while a teammate reply is still pending). Keep the inspector on that
   * same projection as the conversation header when it is available.
   */
  conversationProjection?: Pick<
    BotConversationProjection,
    "state" | "stateLabel" | "stateDetail" | "activityLabel"
  > | null;
  onEdit?: () => void;
  onOpenHistory?: () => void;
  onClose?: () => void;
  /** Opens a task from the bot's work view. */
  onSelectTask?: (taskId: string | null) => void;
}

/**
 * The status pill used a single hard-coded green, which read as "healthy" even
 * for failures. Map each status onto a tone so the colour matches the meaning.
 */
export function getBotStatusTone(status: TaskStatus | string): "busy" | "good" | "bad" | "idle" {
  switch (status) {
    case "working":
    case "waiting":
    case "planning":
    case "executing":
      return "busy";
    case "completed":
      return "good";
    case "failed":
    case "blocked":
    case "needs_input":
    case "interrupted":
      return "bad";
    default:
      return "idle";
  }
}

export function getBotStatusLabel(
  status: TaskStatus | string,
  language: SupportedLanguage = "en",
): string {
  switch (status) {
    case "working":
      return translate(language, "bots.details.status.workingWithTeam");
    case "waiting":
      return translate(language, "bots.details.status.waitingOnTeammate");
    case "needs_input":
      return translate(language, "bots.details.status.needsYourInput");
    case "pending":
    case "queued":
      return translate(language, "bots.details.status.readyToStart");
    case "planning":
    case "executing":
      return translate(language, "bots.details.status.working");
    case "paused":
    case "blocked":
    case "interrupted":
      return translate(language, "bots.details.status.needsInput");
    case "completed":
      return translate(language, "bots.details.status.finished");
    case "failed":
      return translate(language, "bots.details.status.failed");
    case "cancelled":
      return translate(language, "bots.details.status.cancelled");
    default:
      return translate(language, "bots.details.status.ready");
  }
}

export function getBotConversationStatusLabel(
  taskStatus: TaskStatus | string,
  projection?:
    | (Pick<BotConversationProjection, "state" | "stateLabel"> &
        Partial<Pick<BotConversationProjection, "activityLabel">>)
    | null,
  language: SupportedLanguage = "en",
): string {
  const activityLabel = projection?.activityLabel?.trim();
  if (
    activityLabel &&
    (projection?.state === "working" ||
      projection?.state === "waiting" ||
      projection?.state === "needs_input" ||
      projection?.state === "failed")
  ) {
    return localizeBotProjectionText(language, activityLabel);
  }
  const stateLabel = projection?.stateLabel;
  return (
    (stateLabel && projection
      ? localizeBotStateLabel(language, projection.state, stateLabel)
      : "") || getBotStatusLabel(taskStatus, language)
  );
}

export function BotDetailsRail({
  task,
  conversationProjection,
  onEdit,
  onOpenHistory,
  onClose,
  onSelectTask,
}: BotDetailsRailProps) {
  const { t, language } = useTranslation();
  const [role, setRole] = useState<AgentRoleData | null>(null);
  const [policy, setPolicy] = useState<BotNotificationPolicy | null>(null);
  const [policyUnavailable, setPolicyUnavailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [storeWorkCounts, setWorkCounts] = useState<Record<BotWorkView, number> | null>(null);
  const attention = useAttentionSnapshot(true);
  const [workTab, setWorkTab] = useState<BotWorkDialogTab | null>(null);
  const [workToken, setWorkToken] = useState(0);
  const copyResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const roleId = task.assignedAgentRoleId || "";
  const botName = role?.displayName || task.assignedAgentRoleId || t("bots.details.eyebrow");
  const description = role?.description?.trim() || "";
  const conversationStatusLabel = getBotConversationStatusLabel(
    task.status,
    conversationProjection,
    language,
  );
  const conversationStatusTone = conversationProjection
    ? getBotStatusTone(conversationProjection.state)
    : getBotStatusTone(task.status);
  const mascot = resolveBotMascot(role?.icon);
  const mascotExpression = conversationProjection
    ? mascotExpressionForConversation(conversationProjection.state)
    : mascotExpressionForTaskStatus(task.status);
  // Only offer the expand affordance for descriptions long enough to be clamped.
  const descriptionIsLong = useMemo(() => description.length > 180, [description]);

  useEffect(() => {
    let cancelled = false;
    if (!roleId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void Promise.all([
      window.electronAPI.getAgentRole(roleId),
      window.electronAPI.getBotNotificationPolicy(roleId).catch(() => "failed" as const),
    ])
      .then(([loadedRole, loadedPolicy]) => {
        if (cancelled) return;
        setRole(loadedRole || null);
        // A failed read must not pose as the defaults: that would show switches the user
        // turned off as on, and let them be saved from a guess.
        setPolicyUnavailable(loadedPolicy === "failed");
        setPolicy(
          loadedPolicy === "failed"
            ? null
            : loadedPolicy || {
                agentRoleId: roleId,
                onFinish: true,
                onInputRequired: true,
                updatedAt: 0,
              },
        );
        setError(null);
      })
      .catch((cause) => {
        if (!cancelled)
          setError(
            cause instanceof Error
              ? cause.message
              : translate(getLanguage(), "bots.details.error.load"),
          );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [roleId, task.id]);

  useEffect(() => {
    setDescriptionExpanded(false);
  }, [roleId]);

  // An edit in the bot dialog (such as Works on) shows here right away.
  useEffect(() => {
    const onUpdated = (event: Event) => {
      const updated = (event as CustomEvent<AgentRoleData>).detail;
      if (updated?.id === roleId) setRole(updated);
    };
    window.addEventListener(BOT_PROFILE_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(BOT_PROFILE_UPDATED_EVENT, onUpdated);
  }, [roleId]);

  // The bot's work at a glance; the full view opens in the work dialog.
  const workAvailable = Boolean(onSelectTask && task.workspaceId && hasHostMethods("listBotWork"));
  const usage = useBotUsage(task.workspaceId, roleId || undefined, task.updatedAt);
  const usageLine = usage ? formatBotUsage(usage, language) : null;
  // What it can do: re-read after a profile edit, a closed work dialog or a finished turn.
  const capabilities = useBotCapabilities(
    task.workspaceId,
    roleId || undefined,
    `${role?.updatedAt ?? 0}:${workToken}:${task.updatedAt}`,
  );
  const [memorySaved, setMemorySaved] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (!workAvailable || !roleId) return;
    let cancelled = false;
    void window.electronAPI
      .listBotWork({
        workspaceId: task.workspaceId,
        agentRoleId: roleId,
        view: "needs_you",
        limit: 1,
      })
      .then((page) => {
        if (!cancelled) setWorkCounts(page.counts);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [workAvailable, roleId, task.workspaceId, task.status, workToken]);

  // "Needs you" comes from the shared queue, so it matches Bots home, Today and the bell.
  const workCounts = useMemo(
    () =>
      attention.fromQueue
        ? withQueueNeedsYou(
            storeWorkCounts,
            botAttentionItems(attention.items, { workspaceId: task.workspaceId, botId: roleId })
              .length,
          )
        : storeWorkCounts,
    [attention, roleId, storeWorkCounts, task.workspaceId],
  );

  // The Setup tab edits the same toggles; follow its changes.
  useEffect(() => {
    const onUpdated = (event: Event) => {
      const updated = (event as CustomEvent<BotNotificationPolicy>).detail;
      if (updated?.agentRoleId === roleId) setPolicy(updated);
    };
    window.addEventListener(BOT_NOTIFICATION_POLICY_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(BOT_NOTIFICATION_POLICY_UPDATED_EVENT, onUpdated);
  }, [roleId]);

  useEffect(() => {
    return () => {
      if (copyResetRef.current) clearTimeout(copyResetRef.current);
    };
  }, []);

  const updatePolicy = async (
    patch: Partial<Pick<BotNotificationPolicy, "onFinish" | "onInputRequired">>,
  ) => {
    if (!roleId || !window.electronAPI.updateBotNotificationPolicy) return;
    setSavingPolicy(true);
    try {
      const updated = await window.electronAPI.updateBotNotificationPolicy({
        agentRoleId: roleId,
        ...patch,
      });
      setPolicy(updated);
      window.dispatchEvent(
        new CustomEvent(BOT_NOTIFICATION_POLICY_UPDATED_EVENT, { detail: updated }),
      );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : translate(getLanguage(), "bots.details.error.notifications"),
      );
    } finally {
      setSavingPolicy(false);
    }
  };

  const copyBotLink = async () => {
    if (!roleId) return;
    try {
      await navigator.clipboard.writeText(`cowork://bots/${roleId}`);
      setCopied(true);
      if (copyResetRef.current) clearTimeout(copyResetRef.current);
      copyResetRef.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      setError(translate(getLanguage(), "bots.details.error.copyLink"));
    }
  };

  return (
    <aside className="bot-details-rail" aria-label={t("bots.details.aria")} lang={language}>
      <header className="bot-details-rail-header">
        <span
          className="bot-details-rail-icon bot-details-rail-icon-mascot"
          /* Role colours are data, so they have to reach CSS as a variable. */
          style={{ "--bot-role-color": role?.color || DEFAULT_BOT_COLOR } as CSSProperties}
          aria-hidden="true"
        >
          <BotMascot mascot={mascot} size={34} expression={mascotExpression} />
        </span>
        <div className="bot-details-rail-heading">
          <span className="bot-details-eyebrow">{t("bots.details.eyebrow")}</span>
          <h2 title={botName}>{botName}</h2>
        </div>
        <div className="bot-details-rail-header-actions">
          <button
            type="button"
            className="bot-details-icon-button"
            onClick={() => void copyBotLink()}
            aria-label={copied ? t("bots.details.linkCopied") : t("bots.common.copyBotLink")}
            title={copied ? t("bots.common.copied") : t("bots.common.copyBotLink")}
            disabled={!roleId}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
          {onEdit && (
            <button
              type="button"
              className="bot-details-icon-button"
              onClick={onEdit}
              aria-label={t("bots.common.editBot")}
              title={t("bots.common.editBot")}
            >
              <Settings2 size={14} />
            </button>
          )}
          {onClose && (
            <button
              type="button"
              className="bot-details-icon-button"
              onClick={onClose}
              aria-label={t("bots.details.hideDetails")}
              title={t("bots.details.hidePanel")}
            >
              <PanelRightClose size={15} />
            </button>
          )}
        </div>
      </header>

      {loading ? (
        <div className="bot-details-skeleton" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      ) : null}

      {description ? (
        <div className="bot-details-description-block">
          <p className={`bot-details-description${descriptionExpanded ? " expanded" : ""}`}>
            {description}
          </p>
          {descriptionIsLong && (
            <button
              type="button"
              className="bot-details-link"
              aria-expanded={descriptionExpanded}
              onClick={() => setDescriptionExpanded((open) => !open)}
            >
              {descriptionExpanded ? t("bots.common.showLess") : t("bots.common.showMore")}
            </button>
          )}
        </div>
      ) : null}

      {roleId ? (
        <BotCapabilitySection
          summary={capabilities.summary}
          failed={capabilities.failed}
          memorySaved={memorySaved}
        />
      ) : null}

      {workAvailable && roleId ? (
        <section className="bot-details-section">
          <h3 className="bot-details-section-heading">
            <ClipboardList size={13} />
            <span>{t("bots.details.work")}</span>
          </h3>
          <div className="bot-details-work">
            {(
              [
                ["needs_you", "bots.common.needsYou"],
                ["working", "bots.common.working"],
                ["scheduled", "bots.common.scheduled"],
              ] as const
            ).map(([view, labelKey]) => (
              <button
                key={view}
                type="button"
                className={`bot-details-work-count${view === "needs_you" && (workCounts?.needs_you ?? 0) > 0 ? " attention" : ""}`}
                onClick={() => setWorkTab(view)}
              >
                <strong>{workCounts ? workCounts[view] : "–"}</strong>
                <span>{t(labelKey)}</span>
              </button>
            ))}
          </div>
          {usageLine ? (
            <p className="bot-details-usage" title={t("bots.details.usageTitle")}>
              {t("bots.details.usageLine", { days: usage?.days ?? 0, usage: usageLine })}
            </p>
          ) : null}
          <button type="button" className="bot-details-link" onClick={() => setWorkTab("setup")}>
            {t("bots.details.responsibilitiesAndSetup")}
          </button>
        </section>
      ) : null}

      {roleId && role ? (
        <BotComputerSection
          taskId={task.id}
          botName={botName}
          worksOn={normalizeBotWorksOn(role.worksOn)}
          desktopHost={role.desktopHost}
          desktopGroup={role.desktopGroup}
        />
      ) : null}

      <section className="bot-details-section">
        <h3 className="bot-details-section-heading">
          <MessagesSquare size={13} />
          <span>{t("bots.details.currentConversation")}</span>
        </h3>
        <div className="bot-details-conversation">
          <strong title={task.title || t("bots.common.conversation")}>
            {task.title || t("bots.common.conversation")}
          </strong>
          <span
            className={`bot-details-status ${conversationStatusTone}`}
            title={conversationProjection?.stateDetail}
          >
            {conversationStatusLabel}
          </span>
        </div>
        {onOpenHistory && (
          <button type="button" className="bot-details-link" onClick={onOpenHistory}>
            {t("bots.details.viewHistory")}
          </button>
        )}
      </section>

      {roleId ? (
        <BotMemorySection
          botId={roleId}
          refreshKey={task.updatedAt}
          onCountChange={setMemorySaved}
        />
      ) : null}

      <section className="bot-details-section">
        <h3 className="bot-details-section-heading">
          <Bell size={13} />
          <span>{t("bots.details.notifications")}</span>
        </h3>
        <label className="bot-details-toggle-row">
          <span className="bot-details-toggle-copy">
            <strong>{t("bots.details.whenFinished")}</strong>
            <small>{t("bots.details.notifyFinished")}</small>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="bot-details-switch"
            checked={policy?.onFinish ?? !policyUnavailable}
            disabled={savingPolicy || !policy}
            onChange={(event) => void updatePolicy({ onFinish: event.target.checked })}
          />
        </label>
        <label className="bot-details-toggle-row">
          <span className="bot-details-toggle-copy">
            <strong>{t("bots.details.needsMyInput")}</strong>
            <small>{t("bots.details.notifyInput")}</small>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="bot-details-switch"
            checked={policy?.onInputRequired ?? !policyUnavailable}
            disabled={savingPolicy || !policy}
            onChange={(event) => void updatePolicy({ onInputRequired: event.target.checked })}
          />
        </label>
        {policyUnavailable ? (
          <p className="bot-details-hint" role="status">
            {t("bots.details.notificationsLoadFailed")}
          </p>
        ) : null}
      </section>

      {error ? (
        <div className="bot-details-error" role="alert">
          {error}
        </div>
      ) : null}
      {workTab && onSelectTask && roleId ? (
        <BotWorkDialog
          key={`${task.workspaceId}:${roleId}`}
          workspaceId={task.workspaceId}
          botId={roleId}
          botName={botName}
          botIcon={role?.icon}
          initialTab={workTab}
          onClose={() => {
            setWorkTab(null);
            setWorkToken((value) => value + 1);
          }}
          onSelectTask={onSelectTask}
        />
      ) : null}
    </aside>
  );
}
