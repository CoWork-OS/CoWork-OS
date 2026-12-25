import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Plus } from "lucide-react";
import type { SidebarIconId } from "../../../shared/sidebar-icons";
import { isTempWorkspaceId, type Task, type Workspace } from "../../../shared/types";
import { bindMenuKeyboard } from "../calm/useMenuKeyboard";
import { readSidebarWorkspaceSettings } from "../Sidebar";
import {
  buildSidebarStrip,
  getStripWorkspaces,
  type StripProject,
  type StripState,
} from "./sidebar-strip";
import { SIDEBAR_STRIP_ICONS, useStripIcons } from "./sidebar-strip-icons";

export interface SidebarStripItemsProps {
  tasks: readonly Task[];
  currentWorkspace?: Workspace | null;
  /** The open session, or null while another view is shown. */
  selectedTaskId: string | null;
  attentionWaiting?: ReadonlyMap<string, string>;
  unseenCompletedTaskIds: readonly string[];
  onSelectTask: (id: string) => void;
  onNewProjectSession: (workspace: Workspace) => void;
  /** The panel reports these while it is open; the strip does while it is hidden. */
  onKnownWorkspaces?: (workspaces: ReadonlyMap<string, Workspace>) => void;
  onProjectWorkspaceIdsChange?: (workspaceIds: string[]) => void;
  onSessionOrderChange?: (taskIds: readonly string[]) => void;
}

interface Tip {
  title: string;
  detail: string | null;
  top: number;
}

function StateDot({ state }: { state: StripState | null }) {
  return state ? <span className={`sidebar-strip-dot sidebar-strip-dot-${state}`} /> : null;
}

function StripButton({
  kind,
  title,
  detail,
  icon,
  tint,
  state,
  active,
  open = false,
  hasMenu = false,
  itemId,
  onClick,
  onTip,
}: {
  kind: "project" | "session";
  title: string;
  detail: string | null;
  icon: SidebarIconId;
  tint: number;
  state: StripState | null;
  active: boolean;
  open?: boolean;
  hasMenu?: boolean;
  itemId: string;
  onClick: (button: HTMLButtonElement) => void;
  onTip: (tip: { title: string; detail: string | null; button: HTMLElement } | null) => void;
}) {
  const Icon = SIDEBAR_STRIP_ICONS[icon];
  const showTip = (button: HTMLElement) => onTip({ title, detail, button });
  return (
    <button
      type="button"
      className={`sidebar-rail-btn sidebar-strip-btn${active ? " active" : ""}${open ? " open" : ""}`}
      data-strip-item={itemId}
      aria-label={detail ? `${title}, ${detail}` : title}
      aria-current={active ? (kind === "session" ? "page" : "true") : undefined}
      aria-haspopup={hasMenu ? "menu" : undefined}
      aria-expanded={hasMenu ? open : undefined}
      onClick={(event) => {
        onTip(null);
        onClick(event.currentTarget);
      }}
      onMouseEnter={(event) => showTip(event.currentTarget)}
      onMouseLeave={() => onTip(null)}
      onFocus={(event) => {
        if (event.currentTarget.matches(":focus-visible")) showTip(event.currentTarget);
      }}
      onBlur={() => onTip(null)}
    >
      <span className="sidebar-rail-icon" aria-hidden="true">
        <span className={`sidebar-strip-icon sidebar-tint-${tint}`} data-icon={icon}>
          <Icon size={19} strokeWidth={1.9} />
        </span>
        <StateDot state={state} />
      </span>
    </button>
  );
}

/**
 * The strip's own list while the panel is hidden: a coloured icon per project and per session
 * that matters now, each with a dot for its state. A project opens a menu of its sessions; a
 * session opens at once.
 */
function SidebarStripItemsComponent({
  tasks,
  currentWorkspace,
  selectedTaskId,
  attentionWaiting,
  unseenCompletedTaskIds,
  onSelectTask,
  onNewProjectSession,
  onKnownWorkspaces,
  onProjectWorkspaceIdsChange,
  onSessionOrderChange,
}: SidebarStripItemsProps) {
  // Only the panel changes these settings, and it is not on screen together with the strip.
  const [settings] = useState(readSidebarWorkspaceSettings);
  const [loaded, setLoaded] = useState<Workspace[] | null>(null);
  const [openProjectId, setOpenProjectId] = useState<string | null>(null);
  const [menuTop, setMenuTop] = useState(0);
  const [tip, setTip] = useState<Tip | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    let live = true;
    void window.electronAPI
      ?.listWorkspaces?.()
      .then((list) => {
        if (live) setLoaded(Array.isArray(list) ? list : []);
      })
      .catch((error: unknown) => console.error("Failed to load sidebar workspaces:", error));
    return () => {
      live = false;
    };
  }, [currentWorkspace?.id]);

  const workspaces = useMemo(() => {
    const byId = new Map((loaded ?? []).map((workspace) => [workspace.id, workspace]));
    if (currentWorkspace) byId.set(currentWorkspace.id, currentWorkspace);
    return [...byId.values()].filter(
      (workspace) => !workspace.isTemp && !isTempWorkspaceId(workspace.id),
    );
  }, [currentWorkspace, loaded]);

  // Nothing is reported before the folders are known: an empty list would unload their sessions.
  useEffect(() => {
    if (!loaded) return;
    onKnownWorkspaces?.(new Map(workspaces.map((workspace) => [workspace.id, workspace])));
  }, [loaded, onKnownWorkspaces, workspaces]);
  const projectIdsKey = useMemo(
    () =>
      getStripWorkspaces(workspaces, settings)
        .map((workspace) => workspace.id)
        .sort()
        .join(","),
    [settings, workspaces],
  );
  useEffect(() => {
    if (!loaded) return;
    onProjectWorkspaceIdsChange?.(projectIdsKey ? projectIdsKey.split(",") : []);
  }, [loaded, onProjectWorkspaceIdsChange, projectIdsKey]);

  const strip = useMemo(
    () =>
      buildSidebarStrip({
        tasks,
        workspaces,
        settings,
        selectedTaskId,
        attentionWaiting,
        unseenCompletedTaskIds,
      }),
    [attentionWaiting, selectedTaskId, settings, tasks, unseenCompletedTaskIds, workspaces],
  );
  const iconItems = useMemo(
    () => [
      ...strip.projects.map(({ workspace, label }) => ({
        id: workspace.id,
        kind: "project" as const,
        title: label,
      })),
      ...strip.sessions.map(({ id, title }) => ({ id, kind: "session" as const, title })),
    ],
    [strip],
  );
  const icons = useStripIcons(iconItems);
  useEffect(() => {
    // Session 1–9 counts the icons as shown, so not the sessions inside a project's menu.
    onSessionOrderChange?.(strip.sessions.map((session) => session.id));
  }, [onSessionOrderChange, strip]);

  const openProject = strip.projects.find((project) => project.workspace.id === openProjectId);
  const menuOpen = Boolean(openProject);
  const closeMenu = useCallback(() => setOpenProjectId(null), []);

  // The list scrolls, which would clip a menu or tooltip inside it, so both sit beside it.
  const offsetOf = (element: HTMLElement) =>
    element.getBoundingClientRect().top - (rootRef.current?.getBoundingClientRect().top ?? 0);
  const handleTip = (
    next: { title: string; detail: string | null; button: HTMLElement } | null,
  ) => {
    if (!next || openProjectId) return setTip(null);
    setTip({
      title: next.title,
      detail: next.detail,
      top: offsetOf(next.button) + next.button.offsetHeight / 2,
    });
  };

  // Keep the whole menu inside the window for a project near the bottom.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const trigger = triggerRef.current;
    if (!menuOpen || !menu || !trigger || !rootRef.current) return;
    const rootTop = rootRef.current.getBoundingClientRect().top;
    const wanted = trigger.getBoundingClientRect().top;
    const lowest = window.innerHeight - menu.offsetHeight - 12;
    setMenuTop(Math.max(12, Math.min(wanted, lowest)) - rootTop);
  }, [menuOpen, openProjectId, openProject?.sessions.length]);

  useEffect(() => {
    if (!menuOpen) return;
    const menu = menuRef.current;
    const trigger = triggerRef.current;
    if (!menu) return;
    const unbind = bindMenuKeyboard(menu, trigger, closeMenu);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.contains(target) && !trigger?.contains(target)) closeMenu();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      unbind();
    };
  }, [closeMenu, menuOpen, openProjectId]);

  if (strip.projects.length === 0 && strip.sessions.length === 0) return null;

  const projectButton = (project: StripProject): ReactNode => {
    const id = project.workspace.id;
    return (
      <StripButton
        key={id}
        itemId={id}
        kind="project"
        title={project.label}
        detail={project.stateLabel}
        icon={icons.get(id)?.icon ?? "folder"}
        tint={project.tint}
        state={project.state}
        active={project.current}
        hasMenu
        open={openProjectId === id}
        onClick={(button) => {
          triggerRef.current = button;
          setOpenProjectId((current) => (current === id ? null : id));
        }}
        onTip={handleTip}
      />
    );
  };

  return (
    <div className="sidebar-strip" ref={rootRef}>
      <div className="sidebar-rail-divider" role="separator" />
      <div className="sidebar-strip-list" onScroll={() => setTip(null)}>
        {strip.projects.length > 0 && (
          <div className="sidebar-strip-group" role="group" aria-label="Projects">
            {strip.projects.map(projectButton)}
          </div>
        )}
        {strip.sessions.length > 0 && (
          <div className="sidebar-strip-group" role="group" aria-label="Sessions">
            {strip.sessions.map((session) => (
              <StripButton
                key={session.id}
                itemId={session.id}
                kind="session"
                title={session.title}
                detail={session.stateLabel}
                icon={icons.get(session.id)?.icon ?? session.standInIcon}
                tint={session.tint}
                state={session.state}
                active={session.current}
                onClick={() => onSelectTask(session.id)}
                onTip={handleTip}
              />
            ))}
          </div>
        )}
      </div>

      {tip && (
        <div className="sidebar-strip-tip" style={{ top: tip.top }} aria-hidden="true">
          <span className="sidebar-strip-tip-title">{tip.title}</span>
          {tip.detail && <span className="sidebar-strip-tip-detail">{tip.detail}</span>}
        </div>
      )}

      {openProject && (
        <div
          ref={menuRef}
          className="task-item-menu sidebar-workspace-menu sidebar-rail-menu sidebar-strip-menu"
          style={{ top: menuTop }}
          role="menu"
          aria-label={openProject.label}
        >
          <div className="sidebar-strip-menu-title" role="presentation">
            {openProject.label}
          </div>
          {openProject.sessions.map((session) => (
            <button
              key={session.id}
              type="button"
              role="menuitem"
              className={`sidebar-workspace-menu-option${session.current ? " active" : ""}`}
              onClick={() => {
                closeMenu();
                onSelectTask(session.id);
              }}
            >
              <span className="sidebar-strip-menu-state" aria-hidden="true">
                <StateDot state={session.state} />
              </span>
              <span className="sidebar-strip-menu-label">{session.title}</span>
              {session.stateLabel && (
                <span className="sidebar-strip-menu-detail">{session.stateLabel}</span>
              )}
            </button>
          ))}
          {openProject.sessions.length > 0 && (
            <div className="sidebar-rail-menu-separator" role="separator" />
          )}
          <button
            type="button"
            role="menuitem"
            className="sidebar-workspace-menu-option"
            onClick={() => {
              closeMenu();
              onNewProjectSession(openProject.workspace);
            }}
          >
            <Plus size={16} />
            <span>New session</span>
          </button>
        </div>
      )}
    </div>
  );
}

export const SidebarStripItems = memo(SidebarStripItemsComponent);
