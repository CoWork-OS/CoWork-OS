import { AppWindow, PanelsTopLeft } from "lucide-react";
import { ownSessionId, sessionWindowsApi, useSessionWindows } from "../state/session-windows-store";
import { requestSessionWindow } from "../utils/session-window-events";

/** Moves a session between the main window and one of its own. */
export function SessionWindowMenuItem({
  taskId,
  itemClassName,
  iconSize,
  onDone,
}: {
  taskId: string;
  itemClassName: string;
  iconSize: number;
  onDone: () => void;
}) {
  const windows = useSessionWindows();
  if (!sessionWindowsApi()) return null;
  const own = taskId === ownSessionId || windows.has(taskId);
  const Icon = own ? PanelsTopLeft : AppWindow;
  return (
    <button
      type="button"
      className={itemClassName}
      role="menuitem"
      data-menu-option="session-window"
      onClick={(event) => {
        event.stopPropagation();
        onDone();
        if (own) void sessionWindowsApi()?.showInMain({ taskId });
        else requestSessionWindow(taskId);
      }}
    >
      <Icon size={iconSize} aria-hidden="true" />
      <span>{own ? "Move to main window" : "Open in own window"}</span>
    </button>
  );
}
