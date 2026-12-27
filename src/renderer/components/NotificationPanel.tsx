import { usePositionUpdates } from "../hooks/usePositionUpdates";
import { getFloatingPosition, type FloatingPosition } from "../utils/floating-position";
import { useState, useEffect, useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Info,
  MessageSquareReply,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import type { AppNotification } from "../../shared/types";
import type { AttentionItem } from "../../shared/attention";
import { normalizeMarkdownForCollab } from "../utils/markdown-inline-lists";
import { remarkOrdinalSentences } from "../utils/remark-ordinal-sentences";
import { hasHostMethods, isBrowserHost } from "../host/browser-capabilities";
import { useBrowserNotificationPreference } from "../hooks/useBrowserNotifications";
import { useTranslation } from "../i18n/useTranslation";
import type { Translator } from "../i18n/catalog";
import {
  groupNotifications,
  type NotificationGroup,
  type NotificationTone,
} from "../utils/notification-groups";
import "./notification-panel.css";

const NOTIFICATION_PANEL_METHODS = [
  "listNotifications",
  "getUnreadNotificationCount",
  "markNotificationRead",
  "markAllNotificationsRead",
  "deleteNotification",
  "deleteAllNotifications",
  "onNotificationEvent",
] as const;

export type NotificationPanelNotification = AppNotification;

interface NotificationEvent {
  type: "added" | "updated" | "removed" | "cleared";
  notification?: AppNotification;
  notifications?: AppNotification[];
}

/**
 * Pure list transition for a notification event, so the panel's event handling can be
 * tested with fixtures (added, updated, removed, cleared) without a mounted DOM.
 */
export function applyNotificationEvent(
  notifications: AppNotification[],
  event: NotificationEvent,
): AppNotification[] {
  if (event.type === "added" && event.notification) {
    return [event.notification, ...notifications];
  }
  if (event.type === "updated") {
    if (event.notification) {
      return notifications.map((n) => (n.id === event.notification!.id ? event.notification! : n));
    }
    if (event.notifications) return event.notifications;
    return notifications;
  }
  if (event.type === "removed" && event.notification) {
    return notifications.filter((n) => n.id !== event.notification!.id);
  }
  if (event.type === "cleared") return [];
  return notifications;
}

interface NotificationPanelProps {
  onNotificationClick?: (notification: AppNotification) => void;
  /**
   * The shared needs-you queue. When given, it owns the panel's "Needs you" section and the
   * bell's count, so they match Today and the sidebar.
   */
  attention?: readonly AttentionItem[];
  onAttentionClick?: (item: AttentionItem) => void;
  /** Opens Today, for the rest of a long "Needs you" list. */
  onOpenToday?: () => void;
  /**
   * `sidebar` renders a compact bell for the sidebar panel header. Its list
   * opens in a portal because the panel clips overflow.
   */
  placement?: "title-bar" | "sidebar";
}

const PANEL_WIDTH = 380;
/** "Needs you" rows in the panel before the rest are left to Today. */
const NEEDS_YOU_ROWS = 6;

const BellIcon = ({ color = "#6b7280" }: { color?: string }) => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke={color}
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    style={{ display: "block", flexShrink: 0 }}
  >
    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
    <path d="M13.73 21a2 2 0 0 1-3.46 0" />
  </svg>
);

const TONE_ICONS: Record<NotificationTone, LucideIcon> = {
  success: Check,
  failure: X,
  warning: AlertTriangle,
  request: MessageSquareReply,
  info: Info,
};

const notificationMarkdownPlugins = [remarkGfm, remarkBreaks, remarkOrdinalSentences];
const notificationInlineMarkdownComponents: Components = {
  p: ({ children }) => <span>{children}</span>,
  h1: ({ children }) => <strong>{children}</strong>,
  h2: ({ children }) => <strong>{children}</strong>,
  h3: ({ children }) => <strong>{children}</strong>,
  h4: ({ children }) => <strong>{children}</strong>,
  h5: ({ children }) => <strong>{children}</strong>,
  h6: ({ children }) => <strong>{children}</strong>,
  ul: ({ children }) => <span>{children}</span>,
  ol: ({ children }) => <span>{children}</span>,
  li: ({ children }) => <span>{children} </span>,
  a: ({ children }) => <span>{children}</span>,
  img: ({ alt }) => (alt ? <span>{alt}</span> : null),
};

export function NotificationMarkdownPreview({
  text,
  style,
  className,
}: {
  text: string;
  style?: React.CSSProperties;
  className?: string;
}) {
  return (
    <div style={style} className={className}>
      <ReactMarkdown
        remarkPlugins={notificationMarkdownPlugins}
        components={notificationInlineMarkdownComponents}
      >
        {normalizeMarkdownForCollab(text)}
      </ReactMarkdown>
    </div>
  );
}

/** Browser sessions only: opt in to system notifications for this browser. */
function BrowserNotificationsRow() {
  const { language, t } = useTranslation();
  const { state, enabled, turnOn, turnOff } = useBrowserNotificationPreference();
  let note: string;
  let action: ReactNode = null;
  if (state === "unsupported") {
    note = t("notifications.browser.unsupported");
  } else if (state === "insecure") {
    note = t("notifications.browser.insecure");
  } else if (state === "denied") {
    note = t("notifications.browser.denied");
  } else if (enabled) {
    note = t("notifications.browser.enabledNote");
    action = (
      <button type="button" className="notif-panel-text-btn" onClick={turnOff} lang={language}>
        {t("notifications.browser.turnOff")}
      </button>
    );
  } else {
    note = t("notifications.browser.disabledNote");
    action = (
      <button
        type="button"
        className="notif-panel-text-btn notif-browser-alerts-on"
        onClick={turnOn}
        lang={language}
      >
        {t("notifications.browser.turnOn")}
      </button>
    );
  }
  return (
    <div className="notif-browser-alerts">
      <div className="notif-browser-alerts-text">
        <span className="notif-browser-alerts-title" lang={language}>
          {t("notifications.browser.title")}
        </span>
        <span className="notif-browser-alerts-note" lang={language}>
          {note}
        </span>
      </div>
      {action}
    </div>
  );
}

function formatRelativeTime(timestamp: number, t: Translator): string {
  const now = Date.now();
  const diff = now - timestamp;
  const seconds = Math.floor(diff / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (seconds < 60) return t("notifications.relative.justNow");
  if (minutes < 60) return t("notifications.relative.minutesAgo", { count: minutes });
  if (hours < 24) return t("notifications.relative.hoursAgo", { count: hours });
  if (days < 7) return t("notifications.relative.daysAgo", { count: days });
  return new Date(timestamp).toLocaleDateString();
}

export function NotificationPanel({
  onNotificationClick,
  attention,
  onAttentionClick,
  onOpenToday,
  placement = "title-bar",
}: NotificationPanelProps) {
  const { language, t } = useTranslation();
  const queueMode = attention !== undefined;
  const needsYou = (attention ?? []).filter((item) => item.urgent);
  const canUseNotifications = hasHostMethods(...NOTIFICATION_PANEL_METHODS);
  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const bellButtonRef = useRef<HTMLButtonElement>(null);
  const dropdownId = useId();
  const [dropdownPosition, setDropdownPosition] = useState<FloatingPosition | null>(null);
  const inSidebar = placement === "sidebar";
  const showPanel = isOpen && canUseNotifications;
  const panelPositioned = !inSidebar || dropdownPosition !== null;

  usePositionUpdates(
    showPanel && inSidebar,
    () => {
      const rect = bellButtonRef.current?.getBoundingClientRect();
      if (!rect) return;
      const next = getFloatingPosition(
        { top: rect.top, bottom: rect.bottom, right: rect.left + PANEL_WIDTH },
        { width: PANEL_WIDTH, height: dropdownRef.current?.getBoundingClientRect().height || 420 },
        { width: window.innerWidth, height: window.innerHeight },
      );
      setDropdownPosition((current) =>
        current &&
        current.top === next.top &&
        current.left === next.left &&
        current.width === next.width &&
        current.maxHeight === next.maxHeight
          ? current
          : next,
      );
    },
    bellButtonRef,
    dropdownRef,
  );

  useLayoutEffect(() => {
    if (showPanel && panelPositioned) dropdownRef.current?.focus({ preventScroll: true });
  }, [showPanel, panelPositioned]);

  // Load notifications on mount
  useEffect(() => {
    if (!canUseNotifications) return;
    const loadNotifications = async () => {
      try {
        const list = await window.electronAPI.listNotifications();
        setNotifications(list);
        const count = await window.electronAPI.getUnreadNotificationCount();
        setUnreadCount(count);
      } catch (error) {
        console.error("Failed to load notifications:", error);
      }
    };
    loadNotifications();
  }, [canUseNotifications]);

  // Subscribe to notification events
  useEffect(() => {
    if (!canUseNotifications) return;
    const unsubscribe = window.electronAPI.onNotificationEvent((event: NotificationEvent) => {
      setNotifications((prev) => applyNotificationEvent(prev, event));
      if (event.type === "added" && event.notification) {
        setUnreadCount((prev) => prev + 1);
      } else if (event.type === "cleared") {
        setUnreadCount(0);
      } else if (event.type === "updated" || (event.type === "removed" && event.notification)) {
        // Recalculate unread count
        window.electronAPI.getUnreadNotificationCount().then(setUnreadCount);
      }
    });
    return unsubscribe;
  }, [canUseNotifications]);

  // Close panel when clicking outside or pressing Escape
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || dropdownRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setIsOpen(false);
      bellButtonRef.current?.focus();
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  const handleMarkAllRead = async () => {
    if (!canUseNotifications) return;
    try {
      await window.electronAPI.markAllNotificationsRead();
    } catch (error) {
      console.error("Failed to mark all as read:", error);
    }
  };

  const handleDeleteAll = async () => {
    if (!canUseNotifications) return;
    try {
      await window.electronAPI.deleteAllNotifications();
    } catch (error) {
      console.error("Failed to delete all:", error);
    }
  };

  // Opening a group opens its newest notification and marks the whole group read.
  const openGroup = async (group: NotificationGroup<AppNotification>) => {
    if (!canUseNotifications) return;
    const unread = group.items.filter((item) => !item.read);
    try {
      await Promise.all(unread.map((item) => window.electronAPI.markNotificationRead(item.id)));
    } catch (error) {
      console.error("Failed to mark as read:", error);
    }
    setIsOpen(false);
    onNotificationClick?.(group.latest);
  };

  const dismissGroup = async (
    event: React.MouseEvent<HTMLButtonElement>,
    group: NotificationGroup<AppNotification>,
  ) => {
    if (!canUseNotifications) return;
    if (document.activeElement === event.currentTarget) {
      dropdownRef.current?.focus({ preventScroll: true });
    }
    try {
      await Promise.all(group.items.map((item) => window.electronAPI.deleteNotification(item.id)));
    } catch (error) {
      console.error("Failed to delete notification:", error);
    }
  };

  const unreadLabel = [
    needsYou.length > 0 ? t("notifications.needYouCount", { count: needsYou.length }) : "",
    unreadCount > 0
      ? t("notifications.unreadCount", {
          count: String(unreadCount > 99 ? "99+" : unreadCount),
        })
      : "",
  ]
    .filter(Boolean)
    .join(", ");
  const renderDropdown = (dropdown: ReactNode) =>
    inSidebar ? createPortal(dropdown, document.body) : dropdown;
  // Position is measured from the bell; everything else is styled in notification-panel.css.
  const dropdownStyle: React.CSSProperties = inSidebar
    ? {
        position: "fixed",
        top: dropdownPosition?.top ?? 0,
        left: dropdownPosition?.left ?? 0,
        width: dropdownPosition?.width,
        maxHeight: dropdownPosition?.maxHeight,
        overflowY: "auto",
        visibility: dropdownPosition ? "visible" : "hidden",
      }
    : {
        position: "absolute",
        top: "calc(100% + 8px)",
        right: 0,
        width: `min(${PANEL_WIDTH}px, calc(100vw - 24px))`,
      };
  const sections = isOpen
    ? groupNotifications(notifications, Date.now(), {
        needsYouFromQueue: queueMode,
        language,
      })
    : [];

  const openAttention = (item: AttentionItem) => {
    setIsOpen(false);
    onAttentionClick?.(item);
  };

  const renderAttentionRow = (item: AttentionItem) => (
    <div
      key={item.id}
      role="button"
      tabIndex={0}
      className="notif-row tone-request unread"
      onClick={() => openAttention(item)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openAttention(item);
        }
      }}
      aria-label={t("notifications.attentionRowAria", { state: item.state, title: item.title })}
    >
      <span className="notif-row-icon" aria-hidden="true">
        <MessageSquareReply size={14} strokeWidth={2.2} />
      </span>
      <div className="notif-row-body">
        <span className="notif-row-title">{item.title}</span>
        {item.detail && <span className="notif-row-message">{item.detail}</span>}
        <div className="notif-row-meta">
          <span className="notif-row-tag">{item.state}</span>
          {item.actor.kind !== "you" && <span>{item.actor.name}</span>}
          <span>{formatRelativeTime(item.createdAt, t)}</span>
        </div>
      </div>
      <div className="notif-row-side">
        <span className="notif-row-cta" lang={language}>
          {t("notifications.open")}
        </span>
      </div>
    </div>
  );

  const renderGroup = (group: NotificationGroup<AppNotification>) => {
    const ToneIcon = TONE_ICONS[group.tone];
    const count = group.items.length;
    const opensSomething = Boolean(
      group.latest.taskId ||
      group.latest.suggestionId ||
      group.latest.cronJobId ||
      group.latest.openTarget,
    );
    return (
      <div key={group.key} className="notif-group">
        <div
          role="button"
          tabIndex={0}
          className={`notif-row tone-${group.tone}${group.unread ? " unread" : ""}`}
          onClick={() => void openGroup(group)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              void openGroup(group);
            }
          }}
          aria-label={`${group.title}${count > 1 ? t("notifications.timesSuffix", { count }) : ""}${group.unread ? t("notifications.unreadSuffix") : ""}`}
        >
          <span className="notif-row-icon" aria-hidden="true">
            <ToneIcon size={14} strokeWidth={2.2} />
          </span>
          <div className="notif-row-body">
            <NotificationMarkdownPreview text={group.title} className="notif-row-title" />
            {group.message &&
              (group.latest.openTarget === "personal_app_record" ? (
                <div className="notif-row-message">{group.message}</div>
              ) : (
                <NotificationMarkdownPreview text={group.message} className="notif-row-message" />
              ))}
            <div className="notif-row-meta">
              {count > 1 && <span className="notif-row-count">{count}×</span>}
              {group.tag && <span className="notif-row-tag">{group.tag}</span>}
              <span>{formatRelativeTime(group.latest.createdAt, t)}</span>
            </div>
          </div>
          <div className="notif-row-side">
            {group.needsAction && !queueMode ? (
              <span className="notif-row-cta" lang={language}>
                {t("notifications.respond")}
              </span>
            ) : opensSomething ? (
              <span className="notif-row-open" aria-hidden="true">
                <ChevronRight size={14} />
              </span>
            ) : null}
          </div>
        </div>
        <button
          type="button"
          className="notif-row-dismiss"
          onClick={(e) => void dismissGroup(e, group)}
          title={count > 1 ? t("notifications.dismissAll", { count }) : t("notifications.dismiss")}
          aria-label={
            count > 1 ? t("notifications.dismissAll", { count }) : t("notifications.dismiss")
          }
        >
          <X size={13} />
        </button>
      </div>
    );
  };

  return (
    <div className="notif-anchor" ref={panelRef}>
      {/* Both placements match their neighbours' icon buttons; unread shows as a dot. */}
      <button
        ref={bellButtonRef}
        type="button"
        className={`${inSidebar ? "sidebar-panel-icon-btn" : "title-bar-btn title-bar-notifications"}${isOpen ? " active" : ""}`}
        onClick={() => setIsOpen(!isOpen)}
        disabled={!canUseNotifications}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-controls={showPanel ? dropdownId : undefined}
        aria-label={
          canUseNotifications
            ? unreadLabel
              ? `${t("notifications.title")}, ${unreadLabel}`
              : t("notifications.title")
            : t("notifications.unavailableAria")
        }
        title={canUseNotifications ? t("notifications.title") : t("notifications.unavailableTitle")}
      >
        <BellIcon color="currentColor" />
        {needsYou.length > 0 ? (
          <span className="notif-bell-count" aria-hidden="true">
            {needsYou.length > 9 ? "9+" : needsYou.length}
          </span>
        ) : (
          unreadCount > 0 && <span className="sidebar-panel-icon-dot" aria-hidden="true" />
        )}
      </button>

      {showPanel &&
        renderDropdown(
          <div
            ref={dropdownRef}
            id={dropdownId}
            className="notif-panel"
            style={dropdownStyle}
            role="dialog"
            aria-label={t("notifications.title")}
            tabIndex={-1}
          >
            <div className="notif-panel-header">
              <span className="notif-panel-title" lang={language}>
                {t("notifications.title")}
              </span>
              {unreadCount > 0 && (
                <span
                  className="notif-panel-unread"
                  aria-label={t("notifications.unreadCount", { count: String(unreadCount) })}
                >
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              )}
              <div className="notif-panel-actions">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    className="notif-panel-text-btn"
                    onClick={handleMarkAllRead}
                    lang={language}
                  >
                    {t("notifications.markAllRead")}
                  </button>
                )}
                {notifications.length > 0 && (
                  <button
                    type="button"
                    className="notif-panel-icon-btn"
                    onClick={handleDeleteAll}
                    title={t("notifications.clearAll")}
                    aria-label={t("notifications.clearAll")}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>

            <div className="notif-panel-list">
              {needsYou.length > 0 && (
                <section
                  className="notif-section needs-you"
                  aria-label={t("notifications.sections.needsYou")}
                >
                  <div className="notif-section-label" lang={language}>
                    {t("notifications.sections.needsYou")}
                  </div>
                  {needsYou.slice(0, NEEDS_YOU_ROWS).map(renderAttentionRow)}
                  {needsYou.length > NEEDS_YOU_ROWS && onOpenToday && (
                    <button
                      type="button"
                      className="notif-panel-text-btn notif-section-more"
                      onClick={() => {
                        setIsOpen(false);
                        onOpenToday();
                      }}
                      lang={language}
                    >
                      {t("notifications.moreInToday", {
                        count: needsYou.length - NEEDS_YOU_ROWS,
                      })}
                    </button>
                  )}
                </section>
              )}
              {sections.length === 0 && needsYou.length === 0 ? (
                <div className="notif-panel-empty">
                  <BellIcon color="currentColor" />
                  <p lang={language}>{t("notifications.emptyTitle")}</p>
                  <span lang={language}>{t("notifications.emptyHint")}</span>
                </div>
              ) : (
                sections.map((section) => (
                  <section
                    key={section.id}
                    className={`notif-section${section.id === "needs-you" ? " needs-you" : ""}`}
                    aria-label={section.label}
                  >
                    <div className="notif-section-label" lang={language}>
                      {section.label}
                    </div>
                    {section.groups.map(renderGroup)}
                  </section>
                ))
              )}
            </div>
            {isBrowserHost() && <BrowserNotificationsRow />}
          </div>,
        )}
    </div>
  );
}
