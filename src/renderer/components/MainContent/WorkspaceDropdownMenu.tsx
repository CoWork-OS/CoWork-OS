import { useTranslation } from "../../i18n/useTranslation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, Folder, FolderPlus, FolderX, Search, Trash2 } from "lucide-react";
import type { Workspace } from "../../../shared/types";
import { folderLocation, shortenHomePath } from "../../utils/folder-location";
import { TruncatedText } from "../TruncatedText";
import "./workspace-dropdown.css";

/** Above this many folders the menu offers a filter field. */
const FILTER_THRESHOLD = 8;
/** Space kept between the menu and the folder button, and between the menu and any edge. */
const TRIGGER_GAP = 8;
const EDGE_GAP = 8;
/** Never squeeze the menu below this, even in a very short window. */
const MIN_MENU_HEIGHT = 160;

interface MenuFit {
  placement: "up" | "down";
  /** Distance from the viewport's top (opening down) or bottom (opening up) edge. */
  offset: number;
  left: number;
  maxHeight?: number;
  maxWidth?: number;
}

/** The window area a menu may cover: the viewport below the title bar, inset by a gap. */
function viewportBounds() {
  const titleBar = document.querySelector(".title-bar")?.getBoundingClientRect();
  return {
    top: Math.max(0, titleBar?.bottom ?? 0) + EDGE_GAP,
    left: EDGE_GAP,
    bottom: window.innerHeight - EDGE_GAP,
    right: window.innerWidth - EDGE_GAP,
  };
}

/** Render on <body> so no container can clip the menu; inline when there is no DOM. */
function inBodyPortal(node: ReactNode): ReactNode {
  return typeof document === "undefined" ? node : createPortal(node, document.body);
}

/** Case-insensitive match on a folder's name or path, also as shown with "~" for home. */
export function filterWorkspaces(workspaces: Workspace[], query: string): Workspace[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return workspaces;
  return workspaces.filter(
    (w) =>
      w.name.toLowerCase().includes(needle) ||
      w.path.toLowerCase().includes(needle) ||
      shortenHomePath(w.path).toLowerCase().includes(needle),
  );
}

/**
 * The composer's folder picker: recent folders, then "work in another folder" and "work
 * without a folder". Each folder except the current one can be removed from CoWork after
 * an inline confirmation; removing deletes its sessions, memory and personal apps.
 *
 * It renders in a portal so no scrolling or clipped container can cut it off, opens below
 * its button when it fits there (else on the side with more room), and caps its height to the
 * space it has so only the folder list scrolls. Every folder is listed; long lists get a
 * filter field. Arrow keys move through the rows, and typing goes back to the filter.
 */
export function WorkspaceDropdownMenu({
  workspaces,
  currentWorkspaceId,
  onSelect,
  onSelectNewFolder,
  onUseTempWorkspace,
  onRemove,
  onClose,
}: {
  workspaces: Workspace[];
  currentWorkspaceId?: string;
  onSelect: (workspace: Workspace) => void;
  onSelectNewFolder: () => void;
  /** Present when the user may switch to scratch work. */
  onUseTempWorkspace?: () => void;
  /** Resolves once the folder is gone; throws with a message to show otherwise. */
  onRemove?: (workspace: Workspace) => Promise<void>;
  /** Close the menu (Escape). */
  onClose?: () => void;
}) {
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const { language, t } = useTranslation();

  const [fit, setFit] = useState<MenuFit | null>(null);
  const [fade, setFade] = useState({ top: false, bottom: false });
  const anchorRef = useRef<HTMLSpanElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const returnToFolderId = useRef<string | null>(null);
  const placementRef = useRef<MenuFit["placement"] | null>(null);
  const isPlaced = fit !== null;
  const showFilter = workspaces.length > FILTER_THRESHOLD;
  const shown = showFilter ? filterWorkspaces(workspaces, query) : workspaces;
  const isFiltering = showFilter && query.trim() !== "";

  const updateFade = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    const top = list.scrollTop > 1;
    const bottom = list.scrollTop + list.clientHeight < list.scrollHeight - 1;
    setFade((current) =>
      current.top === top && current.bottom === bottom ? current : { top, bottom },
    );
  }, []);

  // Fit the menu to the space around its button before it paints. `keepSide` leaves it above or
  // below the button, so it doesn't jump across while filtering makes the list shorter.
  const measure = useCallback((keepSide = false) => {
    const menu = menuRef.current;
    const trigger = anchorRef.current?.parentElement;
    if (!menu || !trigger) return;
    const bounds = viewportBounds();
    const anchor = trigger.getBoundingClientRect();
    const list = listRef.current;
    // Natural height: the chrome around the list plus the list at its CSS cap.
    const listCap = list ? parseFloat(getComputedStyle(list).maxHeight) || Infinity : 0;
    const natural = list
      ? menu.offsetHeight - list.clientHeight + Math.min(list.scrollHeight, listCap)
      : menu.offsetHeight;
    const above = anchor.top - TRIGGER_GAP - bounds.top;
    const below = bounds.bottom - anchor.bottom - TRIGGER_GAP;
    const roomier = natural <= below || below >= above ? "down" : "up";
    const placement = (keepSide && placementRef.current) || roomier;
    placementRef.current = placement;
    const room = Math.floor(placement === "up" ? above : below);
    const maxWidth = Math.max(0, Math.floor(bounds.right - bounds.left));
    const width = Math.min(menu.offsetWidth, maxWidth);
    // Left-aligned with the button, slid back inside the window when it would cross an edge.
    const left = Math.round(Math.max(bounds.left, Math.min(anchor.left, bounds.right - width)));
    const next: MenuFit = {
      placement,
      offset: Math.round(
        placement === "up"
          ? window.innerHeight - (anchor.top - TRIGGER_GAP)
          : anchor.bottom + TRIGGER_GAP,
      ),
      left,
      maxHeight: natural > room ? Math.max(MIN_MENU_HEIGHT, room) : undefined,
      maxWidth: menu.offsetWidth > maxWidth ? maxWidth : undefined,
    };
    setFit((current) =>
      current &&
      current.placement === next.placement &&
      current.offset === next.offset &&
      current.left === next.left &&
      current.maxHeight === next.maxHeight &&
      current.maxWidth === next.maxWidth
        ? current
        : next,
    );
  }, []);

  useLayoutEffect(() => {
    measure(true);
    updateFade();
  }, [measure, updateFade, shown.length, confirmingId]);

  // Follow the button when the window resizes or anything around it scrolls.
  useEffect(() => {
    const onReflow = (event: Event) => {
      if (event.type === "scroll" && menuRef.current?.contains(event.target as Node)) return;
      measure();
      updateFade();
    };
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    return () => {
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
    };
  }, [measure, updateFade]);

  // Open on the current folder, wherever it sits in the list.
  useLayoutEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(".workspace-dropdown-item.active")
      ?.scrollIntoView({ block: "nearest" });
    updateFade();
  }, [updateFade]);

  const focusPicker = useCallback(() => {
    const target =
      filterRef.current ??
      listRef.current?.querySelector<HTMLButtonElement>(".workspace-dropdown-item.active") ??
      menuRef.current?.querySelector<HTMLButtonElement>(".workspace-dropdown-item");
    target?.focus();
  }, []);

  // The portal stays hidden until its first measurement.
  useLayoutEffect(() => {
    if (isPlaced) focusPicker();
  }, [isPlaced, focusPicker]);

  useLayoutEffect(() => {
    if (confirmingId) {
      cancelRef.current
        ?.closest(".workspace-dropdown-confirm")
        ?.scrollIntoView({ block: "nearest" });
      cancelRef.current?.focus({ preventScroll: true });
    } else if (returnToFolderId.current !== null) {
      const folderId = returnToFolderId.current;
      returnToFolderId.current = null;
      const trigger = listRef.current?.querySelector<HTMLButtonElement>(
        `.workspace-dropdown-remove[data-workspace-id="${CSS.escape(folderId)}"]`,
      );
      if (trigger) trigger.focus();
      else focusPicker();
    }
  }, [confirmingId, focusPicker]);

  const cancelRemoval = useCallback(() => {
    returnToFolderId.current = confirmingId;
    setConfirmingId(null);
    setError(null);
  }, [confirmingId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (confirmingId) {
        if (!removingId) cancelRemoval();
        return;
      }
      onClose?.();
      anchorRef.current?.parentElement?.querySelector("button")?.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [cancelRemoval, confirmingId, removingId, onClose]);

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const menu = menuRef.current;
    if (!menu || confirmingId || event.nativeEvent.isComposing) return;
    const filter = filterRef.current;
    const focused = document.activeElement;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const stops = Array.from(
        menu.querySelectorAll<HTMLElement>(
          ".workspace-dropdown-filter input, .workspace-dropdown-item",
        ),
      );
      // A remove button counts as its row, and a filter with matches as the first match,
      // which is already lit.
      const row = focused?.closest(".workspace-dropdown-row")?.querySelector("button") ?? focused;
      const from =
        row === filter && isFiltering && shown.length > 0 ? 1 : stops.indexOf(row as HTMLElement);
      const step = event.key === "ArrowDown" ? 1 : -1;
      stops[(from + step + stops.length) % stops.length]?.focus();
    } else if (
      filter &&
      focused !== filter &&
      (event.key === "Backspace" || (event.key.length === 1 && event.key !== " ")) &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      // The key itself then lands in the filter.
      filter.focus();
    }
  };

  // Until the first measurement (before paint) the menu sits hidden at the window origin.
  const menuStyle: CSSProperties = fit
    ? {
        left: fit.left,
        ...(fit.placement === "up" ? { bottom: fit.offset } : { top: fit.offset }),
        ...(fit.maxHeight !== undefined ? { maxHeight: fit.maxHeight } : {}),
        ...(fit.maxWidth !== undefined ? { maxWidth: fit.maxWidth } : {}),
      }
    : { left: 0, top: 0, visibility: "hidden" };

  const remove = async (workspace: Workspace) => {
    if (!onRemove || removingId) return;
    setRemovingId(workspace.id);
    setError(null);
    try {
      await onRemove(workspace);
      returnToFolderId.current = workspace.id;
      setConfirmingId(null);
    } catch (removeError) {
      setError(
        removeError instanceof Error
          ? removeError.message
          : t("conversationPicker.workspaceMenu.removeFailed"),
      );
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <>
      <span ref={anchorRef} hidden />
      {inBodyPortal(
        <div
          ref={menuRef}
          className={`workspace-dropdown workspace-dropdown-${fit?.placement ?? "down"}`}
          style={menuStyle}
          role="dialog"
          aria-label={t("conversationPicker.workspaceMenu.chooseFolder")}
          onKeyDown={onMenuKeyDown}
        >
          {workspaces.length > 0 && (
            <>
              {showFilter ? (
                <div className="workspace-dropdown-filter">
                  <Search size={15} aria-hidden="true" />
                  <input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && shown[0] && !event.nativeEvent.isComposing) {
                        event.preventDefault();
                        onSelect(shown[0]);
                      }
                    }}
                    placeholder={t("conversationPicker.workspaceMenu.filterPlaceholder", {
                      count: workspaces.length,
                    })}
                    aria-label={t("conversationPicker.workspaceMenu.filterAria")}
                    ref={filterRef}
                  />
                </div>
              ) : (
                <div className="workspace-dropdown-header" lang={language}>
                  {t("conversationPicker.workspaceMenu.recentFolders")}
                </div>
              )}
              <div
                ref={listRef}
                className={`workspace-dropdown-list${fade.top ? " fade-top" : ""}${fade.bottom ? " fade-bottom" : ""}`}
                onScroll={updateFade}
              >
                {shown.length === 0 && (
                  <div className="workspace-dropdown-empty" lang={language}>
                    {t("conversationPicker.workspaceMenu.noMatch", { query: query.trim() })}
                  </div>
                )}
                {shown.map((w, index) => {
                  const active = currentWorkspaceId === w.id;
                  if (confirmingId === w.id) {
                    return (
                      <div key={w.id} className="workspace-dropdown-confirm" role="group">
                        <div className="workspace-dropdown-confirm-text">
                          <strong>
                            {t("conversationPicker.workspaceMenu.removeConfirmTitle", {
                              name: w.name,
                            })}
                          </strong>
                          <span lang={language}>
                            {t("conversationPicker.workspaceMenu.removeConfirmBody")}
                          </span>
                          {error && (
                            <span className="workspace-dropdown-confirm-error">{error}</span>
                          )}
                        </div>
                        <div className="workspace-dropdown-confirm-actions">
                          <button
                            ref={cancelRef}
                            type="button"
                            className="workspace-dropdown-confirm-cancel"
                            lang={language}
                            onClick={cancelRemoval}
                            disabled={removingId === w.id}
                          >
                            {t("conversationPicker.workspaceMenu.cancel")}
                          </button>
                          <button
                            type="button"
                            className="workspace-dropdown-confirm-remove"
                            lang={language}
                            onClick={() => void remove(w)}
                            disabled={removingId === w.id}
                          >
                            {removingId === w.id
                              ? t("conversationPicker.workspaceMenu.removing")
                              : t("conversationPicker.workspaceMenu.remove")}
                          </button>
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div key={w.id} className="workspace-dropdown-row">
                      <button
                        type="button"
                        className={`workspace-dropdown-item${active ? " active" : ""}${
                          isFiltering && index === 0 ? " first-match" : ""
                        }`}
                        aria-current={active || undefined}
                        title={w.path}
                        onClick={() => onSelect(w)}
                      >
                        <Folder size={15} aria-hidden="true" />
                        <span className="workspace-item-name">{w.name}</span>
                        <TruncatedText
                          className="workspace-item-path"
                          mode="start"
                          text={folderLocation(w.name, w.path)}
                          title={null}
                        />
                        <span className="workspace-item-slot">
                          {active && <Check size={15} aria-hidden="true" />}
                        </span>
                      </button>
                      {onRemove && !active && (
                        <button
                          type="button"
                          className="workspace-dropdown-remove"
                          data-workspace-id={w.id}
                          disabled={removingId !== null}
                          aria-label={t("conversationPicker.workspaceMenu.removeAria", {
                            name: w.name,
                          })}
                          title={t("conversationPicker.workspaceMenu.removeTitle")}
                          onClick={() => {
                            setConfirmingId(w.id);
                            setError(null);
                          }}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="workspace-dropdown-divider" />
            </>
          )}
          <button
            type="button"
            className="workspace-dropdown-item new-folder"
            onClick={onSelectNewFolder}
          >
            <FolderPlus size={15} aria-hidden="true" />
            <span lang={language}>{t("conversationPicker.workspaceMenu.anotherFolder")}</span>
          </button>
          {onUseTempWorkspace && (
            <button
              type="button"
              className="workspace-dropdown-item new-folder"
              onClick={onUseTempWorkspace}
            >
              <FolderX size={15} aria-hidden="true" />
              <span lang={language}>{t("conversationPicker.workspaceMenu.withoutFolder")}</span>
            </button>
          )}
        </div>,
      )}
    </>
  );
}
