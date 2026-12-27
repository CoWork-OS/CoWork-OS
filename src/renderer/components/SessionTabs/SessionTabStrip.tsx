import { useTranslation } from "../../i18n/useTranslation";
import { memo, useEffect, useMemo, useRef, useSyncExternalStore, type ComponentType } from "react";
import { Globe, MessageSquare, Plus, Settings, X } from "lucide-react";
import type { Task } from "../../../shared/types";
import { appShellCopy } from "../../i18n/app-shell";
import { sidebarCopy } from "../../i18n/sidebar";
import type { SupportedLanguage } from "../../i18n";
import { sidebarDestinationLabel } from "../../i18n/sidebar-rail";

import type { SessionTabsStore } from "../../hooks/useSessionTabs";
import { withAttentionOverlay } from "../../utils/sidebar-session-state";
import { getTabDestination } from "../../utils/session-tabs";
import { getSidebarDestination, type SidebarDestinationId } from "../sidebar/sidebar-destinations";
import "./session-tabs.css";

/** Pages a tab can show, named and drawn as the rail names and draws them. */
const VIEW_DESTINATIONS: Readonly<Record<string, SidebarDestinationId>> = {
  main: "home",
  home: "home",
  work: "work",
  team: "team",
  devices: "devices",
  inboxAgent: "inbox",
  agents: "agents",
  automations: "automations",
  library: "library",
  git: "gitChanges",
  build: "build",
  project: "projectPlan",
  personalApps: "personalApps",
  missionControl: "missionControl",
};

type TabsCopy = (typeof appShellCopy)["en"]["tabs"];

const OTHER_PAGES: Readonly<
  Record<string, { label: "settings" | "browser"; icon: ComponentType<{ size?: number }> }>
> = {
  settings: { label: "settings", icon: Settings },
  browser: { label: "browser", icon: Globe },
};

function describePage(
  view: string,
  tabs: TabsCopy,
  language: SupportedLanguage,
): {
  label: string;
  icon: ComponentType<{ size?: number; strokeWidth?: number }>;
} {
  const destinationId = VIEW_DESTINATIONS[view];
  if (destinationId) {
    const destination = getSidebarDestination(destinationId);
    return { label: sidebarDestinationLabel(destination, language), icon: destination.icon };
  }
  const other = OTHER_PAGES[view];
  return other
    ? { label: tabs[other.label], icon: other.icon }
    : { label: tabs.page, icon: MessageSquare };
}

export interface SessionTabStripProps {
  store: SessionTabsStore;
  tasks: readonly Task[];
  botTasks?: readonly Task[];
  /** Sessions the shared queue says wait on the person, as the sidebar reads them. */
  attentionWaiting?: ReadonlyMap<string, string>;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onNewTab: () => void;
}

/**
 * The open tabs, in the title bar beside the open session's header. Shown only with two or
 * more tabs. Each tab is a real tab in a tablist: arrows move between them, Enter or Space
 * opens one, Delete closes one.
 */
function SessionTabStripImpl({
  store,
  tasks,
  botTasks,
  attentionWaiting,
  onSelectTab,
  onCloseTab,
  onNewTab,
}: SessionTabStripProps) {
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const listRef = useRef<HTMLDivElement>(null);
  const { language, t } = useTranslation();
  const tabs = appShellCopy[language].tabs;
  const activityLabels = sidebarCopy[language].activityLabels;
  const activityLabel = (label: string): string => activityLabels[label] ?? label;
  const tasksById = useMemo(() => {
    const byId = new Map<string, Task>();
    for (const task of botTasks ?? []) byId.set(task.id, task);
    for (const task of tasks) byId.set(task.id, task);
    return byId;
  }, [botTasks, tasks]);
  const activityOf = useMemo(() => withAttentionOverlay(attentionWaiting), [attentionWaiting]);

  // Keep the active tab in view when the row scrolls: after a switch, and when the row's width
  // changes (the session header beside it appears once the switched-to session opens).
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const reveal = () => {
      const item = list.querySelector('[role="tab"][aria-selected="true"]')?.parentElement;
      // The strip sits inside the visible title bar, so "nearest" only ever scrolls the row.
      item?.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    reveal();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [state.activeId, state.tabs.length]);

  const focusTabAt = (index: number) => {
    const tabs = listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]');
    if (!tabs || tabs.length === 0) return;
    tabs[(index + tabs.length) % tabs.length]?.focus();
  };

  const canClose = state.tabs.length > 1;

  return (
    <div className="session-tab-strip">
      <div
        ref={listRef}
        className="session-tab-list"
        role="tablist"
        aria-label={t("appShell.tabs.openTabs")}
        onWheel={(event) => {
          // A mouse wheel scrolls the row sideways.
          if (event.deltaX === 0 && event.deltaY !== 0)
            event.currentTarget.scrollLeft += event.deltaY;
        }}
      >
        {state.tabs.map((tab, index) => {
          const { view, taskId } = getTabDestination(tab);
          const active = tab.id === state.activeId;
          const task = taskId ? tasksById.get(taskId) : undefined;
          const activity = task ? activityOf(task) : null;
          const page = taskId ? null : describePage(view, tabs, language);
          const title = taskId
            ? task?.title?.trim() || tab.title || t("appShell.tabs.session")
            : page!.label;
          const PageIcon = page?.icon;
          const stateLabel = activity
            ? activity.category === "needs-you"
              ? t("appShell.tabs.needsYou")
              : t("appShell.tabs.running")
            : null;
          return (
            <div
              key={tab.id}
              className={`session-tab${active ? " session-tab-active" : ""}`}
              data-tab-destination={taskId ? `session:${taskId}` : `page:${view}`}
              onAuxClick={(event) => {
                if (event.button !== 1 || !canClose) return;
                event.preventDefault();
                onCloseTab(tab.id);
              }}
              onMouseDown={(event) => {
                // Stop the middle button's autoscroll; it closes the tab instead.
                if (event.button === 1) event.preventDefault();
              }}
            >
              <button
                type="button"
                role="tab"
                id={`session-tab-${tab.id}`}
                className="session-tab-button"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                title={activity ? `${title} · ${activityLabel(activity.label)}` : title}
                onClick={() => onSelectTab(tab.id)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
                    event.preventDefault();
                    focusTabAt(index + (event.key === "ArrowRight" ? 1 : -1));
                  } else if (event.key === "Home" || event.key === "End") {
                    event.preventDefault();
                    focusTabAt(event.key === "Home" ? 0 : state.tabs.length - 1);
                  } else if ((event.key === "Delete" || event.key === "Backspace") && canClose) {
                    event.preventDefault();
                    onCloseTab(tab.id);
                    focusTabAt(Math.min(index, state.tabs.length - 2));
                  }
                }}
              >
                {stateLabel ? (
                  <span
                    className={`session-tab-mark session-tab-mark-${activity!.category}`}
                    role="img"
                    aria-label={stateLabel}
                    lang={language}
                  />
                ) : PageIcon ? (
                  <span className="session-tab-icon" aria-hidden="true">
                    <PageIcon size={14} strokeWidth={1.9} />
                  </span>
                ) : null}
                <span className="session-tab-title">{title}</span>
              </button>
              {canClose && (
                <button
                  type="button"
                  className="session-tab-close"
                  tabIndex={-1}
                  aria-label={t("appShell.tabs.closeTabFor", { title })}
                  title={t("appShell.tabs.closeTab")}
                  lang={language}
                  onClick={() => onCloseTab(tab.id)}
                >
                  <X size={13} strokeWidth={2} aria-hidden="true" />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <button
        type="button"
        className="session-tab-new"
        aria-label={t("appShell.tabs.newTab")}
        title={t("appShell.tabs.newTab")}
        lang={language}
        onClick={onNewTab}
      >
        <Plus size={15} strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  );
}

export const SessionTabStrip = memo(SessionTabStripImpl);
