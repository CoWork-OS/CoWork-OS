import { useTranslation } from "../../i18n/useTranslation";
import {
  Suspense,
  lazy,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type DragEvent,
} from "react";
import { CircleArrowUp, Ellipsis, Pin, PinOff, Plus, RotateCcw, Settings } from "lucide-react";
import { useIsCalmTheme } from "../../hooks/useIsCalmTheme";
import { useInboxUnreadCount } from "../../hooks/useInboxUnreadCount";
import {
  sidebarDestinationLabel,
  sidebarRailCopy,
  type SidebarRailCopy,
} from "../../i18n/sidebar-rail";

import { useDismissable } from "../calm/useDismissable";
import { useMenuKeyboard } from "../calm/useMenuKeyboard";
import {
  getSidebarRailLayout,
  getSidebarRailShortcutTargets,
  isCustomSidebarRailOrder,
  moveSidebarDestination,
  readPinnedSidebarDestinations,
  readSidebarRailOrder,
  shiftSidebarDestination,
  togglePinnedSidebarDestination,
  writePinnedSidebarDestinations,
  writeSidebarRailOrder,
  type SidebarDestination,
  type SidebarDestinationId,
} from "./sidebar-destinations";
import type { SidebarStripItemsProps } from "./SidebarStripItems";
import { suppressMotionBriefly } from "../../utils/motion";
import "./sidebar-rail.css";

// Its icons are only needed while the panel is hidden, so they stay out of the start-up bundle.
const SidebarStripItems = lazy(() =>
  import("./SidebarStripItems").then((module) => ({ default: module.SidebarStripItems })),
);

export interface SidebarRailProps {
  activeId: SidebarDestinationId | null;
  /** Settings is open; its rail button reads as the current page. */
  settingsActive?: boolean;
  onNavigate: (id: SidebarDestinationId) => void;
  onOpenSettings: () => void;
  workspaceId?: string;
  updateAvailable?: boolean;
  /** False when this system can't install the update; it then only flags Settings. */
  updateSupported?: boolean;
  /** Opens Settings at the update. An installable update gets its own rail item. */
  onViewUpdate?: () => void;
  /**
   * Given while the panel is hidden: the rail then also starts sessions and lists the panel's
   * projects and current sessions as icons.
   */
  strip?: SidebarStripItemsProps & {
    onNewSession: () => void;
    /** Leaves the open session for Home. */
    onShowHome: () => void;
  };
  /** Test seams; the app reads pins and order from localStorage. */
  initialPinnedIds?: SidebarDestinationId[];
  initialRailOrder?: SidebarDestinationId[];
}

/** Icon only; the button's label is spoken and its `data-tooltip` shows on hover. */
function RailItemContent({
  icon: Icon,
  active = false,
  dot,
}: {
  icon: ComponentType<{ size?: number; strokeWidth?: number }>;
  active?: boolean;
  dot?: "unread" | "update";
}) {
  return (
    <span className="sidebar-rail-icon" aria-hidden="true">
      {/* 18px: the rail is primary navigation, on the same tier as the panel's
          New and Search icons; row and trailing icons in the panel are 16px. */}
      <Icon size={18} strokeWidth={active ? 2.1 : 1.75} />
      {dot && <span className={`sidebar-rail-dot sidebar-rail-dot-${dot}`} />}
    </span>
  );
}

/** Fixed rail items and pinned items reorder separately. */
type RailGroup = "rail" | "pinned";

const RAIL_DRAG_TYPE = "application/x-cowork-rail-destination";

interface RailDrag {
  id: SidebarDestinationId;
  group: RailGroup;
}

interface RailDrop {
  id: SidebarDestinationId;
  position: "before" | "after";
}

interface RailShortcut {
  /** Shown in the tooltip, e.g. "⌘2" or "Ctrl+2". */
  label: string;
  /** For aria-keyshortcuts, e.g. "Meta+2". */
  keys: string;
}

function isMacPlatform(): boolean {
  if (typeof window === "undefined") return false;
  const platform = window.electronAPI?.getPlatform?.();
  if (platform) return platform === "darwin";
  return typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
}

function railShortcut(index: number, mac: boolean): RailShortcut {
  const digit = index + 1;
  return mac
    ? { label: `⌘${digit}`, keys: `Meta+${digit}` }
    : { label: `Ctrl+${digit}`, keys: `Control+${digit}` };
}

function RailButton({
  destination,
  label,
  copy,
  active,
  badge = 0,
  shortcut,
  dragging = false,
  drop = null,
  onSelect,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onKeyboardMove,
}: {
  destination: SidebarDestination;
  /** The destination's name in the current language. */
  label: string;
  copy: SidebarRailCopy;
  active: boolean;
  badge?: number;
  shortcut?: RailShortcut;
  dragging?: boolean;
  drop?: RailDrop["position"] | null;
  onSelect: (id: SidebarDestinationId) => void;
  onDragStart: (event: DragEvent<HTMLButtonElement>) => void;
  onDragOver: (event: DragEvent<HTMLButtonElement>) => void;
  onDrop: (event: DragEvent<HTMLButtonElement>) => void;
  onDragEnd: () => void;
  onKeyboardMove: (delta: -1 | 1) => void;
}) {
  return (
    <button
      type="button"
      className={`sidebar-rail-btn${active ? " active" : ""}${dragging ? " dragging" : ""}${
        drop ? ` drop-${drop}` : ""
      }`}
      onClick={() => onSelect(destination.id)}
      onKeyDown={(event) => {
        // Alt+↑/↓ is the keyboard way to reorder, alongside dragging.
        if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
        event.preventDefault();
        onKeyboardMove(event.key === "ArrowUp" ? -1 : 1);
      }}
      draggable
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      aria-current={active ? "page" : undefined}
      aria-label={badge > 0 ? `${label}, ${copy.unread(badge)}` : label}
      aria-keyshortcuts={shortcut?.keys}
      data-tooltip={shortcut ? `${label} (${shortcut.label})` : label}
      data-destination={destination.id}
    >
      <RailItemContent
        icon={destination.icon}
        active={active}
        dot={badge > 0 ? "unread" : undefined}
      />
    </button>
  );
}

/** Left rail: icon-only destinations, pinned More items, and the More menu. */
function SidebarRailComponent({
  activeId,
  settingsActive = false,
  onNavigate: onNavigateView,
  onOpenSettings,
  workspaceId,
  updateAvailable = false,
  updateSupported = true,
  onViewUpdate,
  strip,
  initialPinnedIds,
  initialRailOrder,
}: SidebarRailProps) {
  const isCalm = useIsCalmTheme();
  const { language, t } = useTranslation();
  const copy = sidebarRailCopy[language];
  const isBrowserHost = typeof window !== "undefined" && window.coworkBrowserHost === true;
  const inboxUnreadCount = useInboxUnreadCount(workspaceId);
  const [pinnedIds, setPinnedIds] = useState<SidebarDestinationId[]>(
    () => initialPinnedIds ?? readPinnedSidebarDestinations(),
  );
  const [railOrder, setRailOrder] = useState<SidebarDestinationId[]>(
    () => initialRailOrder ?? readSidebarRailOrder(),
  );
  const [moreOpen, setMoreOpen] = useState(false);
  const [drag, setDrag] = useState<RailDrag | null>(null);
  const [drop, setDrop] = useState<RailDrop | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const closeMore = useCallback(() => setMoreOpen(false), []);
  useDismissable(moreRef, moreOpen, closeMore);
  useMenuKeyboard(moreRef, moreOpen, closeMore);
  const mac = useMemo(isMacPlatform, []);

  // The strip shows the open session as its own item, so Home leaves it. With the panel open,
  // Home stands for the session view as well and keeps the session.
  const sessionOpenInStrip = Boolean(strip?.selectedTaskId);
  const onShowHome = strip?.onShowHome;
  const onNavigate = useCallback(
    (id: SidebarDestinationId) => {
      if (id === "home" && sessionOpenInStrip) onShowHome?.();
      else onNavigateView(id);
    },
    [onNavigateView, onShowHome, sessionOpenInStrip],
  );

  const layout = useMemo(
    () => getSidebarRailLayout({ isCalm, isBrowserHost }, pinnedIds, railOrder),
    [isBrowserHost, isCalm, pinnedIds, railOrder],
  );
  const railIsCustom = isCustomSidebarRailOrder({ isCalm, isBrowserHost }, railOrder);
  const activeIsHiddenInMore =
    activeId !== null &&
    layout.more.some((item) => item.id === activeId) &&
    !pinnedIds.includes(activeId);

  const shortcutTargets = useMemo(() => getSidebarRailShortcutTargets(layout), [layout]);
  const shortcutFor = (id: SidebarDestinationId) => {
    const index = shortcutTargets.findIndex((destination) => destination.id === id);
    return index === -1 ? undefined : railShortcut(index, mac);
  };

  // ⌘1–⌘9 (Ctrl elsewhere) open the rail's destinations in the order shown.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const primary = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (!primary || event.altKey || event.shiftKey || event.defaultPrevented) return;
      // Leave the page behind an open dialog alone.
      if (document.querySelector('[aria-modal="true"]')) return;
      const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
      const target = digit ? shortcutTargets[Number(digit) - 1] : undefined;
      if (!target) return;
      event.preventDefault();
      suppressMotionBriefly();
      onNavigate(target.id);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mac, onNavigate, shortcutTargets]);

  const handleTogglePin = (id: SidebarDestinationId) => {
    setPinnedIds((current) => {
      const next = togglePinnedSidebarDestination(current, id);
      writePinnedSidebarDestinations(next);
      return next;
    });
  };

  const groupIds = (group: RailGroup) =>
    (group === "rail" ? layout.rail : layout.pinned).map((destination) => destination.id);

  const applyGroupOrder = (group: RailGroup, next: SidebarDestinationId[]) => {
    if (group === "rail") {
      // An order moved back to the default is stored as no order.
      const stored = isCustomSidebarRailOrder({ isCalm, isBrowserHost }, next) ? next : [];
      setRailOrder(stored);
      writeSidebarRailOrder(stored);
    } else {
      setPinnedIds(next);
      writePinnedSidebarDestinations(next);
    }
  };

  const clearDrag = () => {
    setDrag(null);
    setDrop(null);
  };

  /** Drag and keyboard handlers for one item; items only move within their group. */
  const reorderProps = (destination: SidebarDestination, group: RailGroup) => ({
    dragging: drag?.id === destination.id,
    drop: drop?.id === destination.id ? drop.position : null,
    onDragStart: (event: DragEvent<HTMLButtonElement>) => {
      event.dataTransfer.effectAllowed = "move";
      // A private type, so text fields and other drop targets ignore the drag.
      event.dataTransfer.setData(RAIL_DRAG_TYPE, destination.id);
      setMoreOpen(false);
      setDrag({ id: destination.id, group });
    },
    onDragOver: (event: DragEvent<HTMLButtonElement>) => {
      if (!drag || drag.group !== group) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      const rect = event.currentTarget.getBoundingClientRect();
      const position: RailDrop["position"] =
        event.clientY < rect.top + rect.height / 2 ? "before" : "after";
      const next: RailDrop | null =
        drag.id === destination.id ? null : { id: destination.id, position };
      if (next?.id !== drop?.id || next?.position !== drop?.position) setDrop(next);
    },
    onDrop: (event: DragEvent<HTMLButtonElement>) => {
      event.preventDefault();
      if (drag && drop && drag.group === group) {
        applyGroupOrder(
          group,
          moveSidebarDestination(groupIds(group), drag.id, drop.id, drop.position),
        );
      }
      clearDrag();
    },
    onDragEnd: clearDrag,
    onKeyboardMove: (delta: -1 | 1) => {
      const ids = groupIds(group);
      const next = shiftSidebarDestination(ids, destination.id, delta);
      if (next.join() === ids.join()) return;
      applyGroupOrder(group, next);
      // React moves the node, which can drop focus; keep it on the moved item.
      requestAnimationFrame(() => {
        navRef.current
          ?.querySelector<HTMLButtonElement>(`[data-destination="${destination.id}"]`)
          ?.focus();
      });
    },
  });

  const resetRailOrder = () => {
    setRailOrder([]);
    writeSidebarRailOrder([]);
    setMoreOpen(false);
  };

  const badgeFor = (id: SidebarDestinationId) => (id === "inbox" ? inboxUnreadCount : 0);
  // The strip marks the open session itself; Home would be a second highlight.
  const highlightedId = sessionOpenInStrip && activeId === "home" ? null : activeId;
  const showUpdateItem = updateAvailable && updateSupported && Boolean(onViewUpdate);
  const flagSettings = updateAvailable && !showUpdateItem;

  /** Destination names in the current language; English keeps `destination.label`. */
  const destinationName = (destination: SidebarDestination) =>
    sidebarDestinationLabel(destination, language);

  return (
    <nav
      className={`sidebar-rail${strip ? " sidebar-rail-strip" : ""}`}
      aria-label={t("sidebarRail.nav")}
      lang={language}
      ref={navRef}
    >
      {strip && (
        <button
          type="button"
          className="sidebar-rail-btn sidebar-strip-new"
          lang="en"
          onClick={strip.onNewSession}
          aria-label="New session"
          data-tooltip={mac ? "New session (⌘N)" : "New session"}
        >
          <span className="sidebar-rail-icon" aria-hidden="true">
            <span className="sidebar-strip-new-badge">
              <Plus size={15} strokeWidth={2.4} />
            </span>
          </span>
        </button>
      )}

      {layout.rail.map((destination) => (
        <RailButton
          key={destination.id}
          destination={destination}
          label={destinationName(destination)}
          copy={copy}
          active={destination.id === highlightedId}
          badge={badgeFor(destination.id)}
          shortcut={shortcutFor(destination.id)}
          onSelect={onNavigate}
          {...reorderProps(destination, "rail")}
        />
      ))}

      {layout.more.length > 0 && (
        <div className="sidebar-rail-more" ref={moreRef}>
          <button
            type="button"
            className={`sidebar-rail-btn${activeIsHiddenInMore ? " active" : ""}${moreOpen ? " open" : ""}`}
            onClick={() => setMoreOpen((open) => !open)}
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            aria-label={t("sidebarRail.more")}
            data-tooltip={moreOpen ? undefined : t("sidebarRail.more")}
          >
            <RailItemContent icon={Ellipsis} active={activeIsHiddenInMore} />
          </button>
          {moreOpen && (
            <div
              className="task-item-menu sidebar-workspace-menu sidebar-rail-menu"
              role="menu"
              aria-label={t("sidebarRail.moreDestinations")}
            >
              {layout.more.map((destination) => {
                const Icon = destination.icon;
                const pinned = pinnedIds.includes(destination.id);
                return (
                  <div key={destination.id} className="sidebar-rail-menu-row" role="none">
                    <button
                      type="button"
                      role="menuitem"
                      className={`sidebar-workspace-menu-option${destination.id === activeId ? " active" : ""}`}
                      onClick={() => {
                        setMoreOpen(false);
                        onNavigate(destination.id);
                      }}
                    >
                      <Icon size={16} />
                      <span>{destinationName(destination)}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      className={`sidebar-rail-pin${pinned ? " pinned" : ""}`}
                      onClick={() => handleTogglePin(destination.id)}
                      aria-checked={pinned}
                      aria-label={t("sidebarRail.pinToSidebar", {
                        label: destinationName(destination),
                      })}
                      title={pinned ? t("sidebarRail.unpin") : t("sidebarRail.pin")}
                    >
                      {pinned ? <PinOff size={14} /> : <Pin size={14} />}
                    </button>
                  </div>
                );
              })}
              {railIsCustom && (
                <>
                  <div className="sidebar-rail-menu-separator" role="separator" />
                  <button
                    type="button"
                    role="menuitem"
                    className="sidebar-workspace-menu-option"
                    onClick={resetRailOrder}
                  >
                    <RotateCcw size={16} />
                    <span>{t("sidebarRail.resetOrder")}</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {layout.pinned.length > 0 && (
        <>
          <div className="sidebar-rail-divider" role="separator" />
          {layout.pinned.map((destination) => (
            <RailButton
              key={destination.id}
              destination={destination}
              label={destinationName(destination)}
              copy={copy}
              active={destination.id === highlightedId}
              badge={badgeFor(destination.id)}
              shortcut={shortcutFor(destination.id)}
              onSelect={onNavigate}
              {...reorderProps(destination, "pinned")}
            />
          ))}
        </>
      )}

      {strip && (
        <Suspense fallback={null}>
          <SidebarStripItems {...strip} />
        </Suspense>
      )}

      <div className="sidebar-rail-spacer" />

      {showUpdateItem && (
        <button
          type="button"
          className="sidebar-rail-btn sidebar-rail-update"
          onClick={onViewUpdate}
          aria-label={t("sidebarRail.updateAvailable")}
          data-tooltip={t("sidebarRail.updateReady")}
        >
          <RailItemContent icon={CircleArrowUp} />
        </button>
      )}

      <button
        type="button"
        className={`sidebar-rail-btn${settingsActive ? " active" : ""}`}
        onClick={onOpenSettings}
        aria-current={settingsActive ? "page" : undefined}
        aria-label={flagSettings ? t("sidebarRail.settingsWithUpdate") : t("sidebarRail.settings")}
        data-tooltip={
          flagSettings
            ? updateSupported
              ? t("sidebarRail.updateAvailable")
              : t("sidebarRail.updateNeedsNewerMacOs")
            : t("sidebarRail.settings")
        }
      >
        <RailItemContent
          icon={Settings}
          active={settingsActive}
          dot={flagSettings ? "update" : undefined}
        />
      </button>
    </nav>
  );
}

export const SidebarRail = memo(SidebarRailComponent);
