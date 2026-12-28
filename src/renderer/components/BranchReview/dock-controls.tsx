import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Columns2 } from "lucide-react";
import type { Task, Workspace } from "../../../shared/types";
import { hasHostMethod } from "../../host/browser-capabilities";
import { navigationModalOpen } from "../../hooks/usePaneNavigation";
import { useShortcutKeys } from "../CommandMenu/keyboard-shortcuts";
import { matchesShortcut, type ShortcutPress } from "../CommandMenu/shortcut-overrides";

type Dock = { taskId: string; visible: boolean; toggle: () => void };
export const DockContext = createContext<Dock | null>(null);

/** Project changes are available only for tasks that explicitly use this
 * shared checkout. Never turn a lost or retired worktree into a local diff. */
export function sharedCheckoutId(task?: Task | null, workspace?: Workspace | null) {
  if (
    !task ||
    !workspace ||
    workspace.isTemp ||
    !workspace.permissions.read ||
    task.workspaceId !== workspace.id ||
    task.agentConfig?.worktreeMode !== "local" ||
    task.agentConfig.requireWorktree ||
    task.worktreeBranch ||
    task.worktreePath ||
    task.worktreeStatus ||
    task.agentConfig.botConversation ||
    task.source === "side_chat"
  )
    return;
  return workspace.id;
}

export function useSharedCheckout(workspaceId?: string) {
  const [available, setAvailable] = useState<string>();
  useEffect(() => {
    setAvailable(undefined);
    if (
      !workspaceId ||
      !hasHostMethod("getWorktreeWorkspaceInfo") ||
      !hasHostMethod("getRepositoryPreflight")
    )
      return;
    let active = true;
    void window.electronAPI
      .getWorktreeWorkspaceInfo(workspaceId)
      .then((info) => {
        if (active && info?.workspaceId === workspaceId && info.available)
          setAvailable(workspaceId);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [workspaceId]);
  return !!available && available === workspaceId;
}

/** Cmd/Ctrl+Shift+D unless changed. */
export function isDiffShortcut(key: ShortcutPress & Pick<KeyboardEvent, "repeat">) {
  return !key.repeat && matchesShortcut("repository-diff", key);
}

export function useDiffDock(taskId: string | undefined, onOpen: () => void) {
  const [id, setId] = useState<string>();
  const visible = !!taskId && taskId === id;
  useEffect(() => {
    if (id !== taskId) setId(undefined);
  }, [id, taskId]);
  const close = useCallback(() => setId(undefined), []);
  const toggle = useCallback(() => {
    if (!taskId) return;
    if (!visible) onOpen();
    setId(visible ? undefined : taskId);
    if (visible)
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLButtonElement>(".br-dock-button")
          ?.focus({ preventScroll: true });
      });
  }, [taskId, visible, onOpen]);
  useEffect(() => {
    if (!taskId) return;
    const listen = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        !isDiffShortcut(e) ||
        navigationModalOpen() ||
        (e.target as Element | null)?.closest?.(".xterm")
      )
        return;
      e.preventDefault();
      toggle();
    };
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, [toggle, taskId]);
  const dock = useMemo(
    () => (taskId ? { taskId, visible, toggle } : null),
    [taskId, visible, toggle],
  );
  return { dock, close };
}

export function DiffDockButton({ taskId }: { taskId: string }) {
  const dock = useContext(DockContext);
  const { keys, ariaKeys } = useShortcutKeys("repository-diff", navigator.platform.includes("Mac"));
  if (!dock || dock.taskId !== taskId) return null;
  const label = dock.visible ? "Close changes pane" : "Show changes beside conversation";
  return (
    <button
      type="button"
      className="br-entry br-dock-button"
      aria-label={label}
      title={`${label} (${keys})`}
      aria-pressed={dock.visible}
      aria-keyshortcuts={ariaKeys}
      onClick={dock.toggle}
    >
      <Columns2 size={14} aria-hidden="true" />
      <span>Diff</span>
    </button>
  );
}
