import type { MouseEvent } from "react";
import { useFileActionMenu } from "./FileActionMenu";

/** A file name in the task panel: click opens the viewer, right-click shows file actions. */
export function ClickableFilePath({
  path,
  label,
  workspacePath,
  className = "",
  onOpenViewer,
}: {
  path: string;
  label?: string;
  workspacePath?: string;
  className?: string;
  onOpenViewer?: (path: string) => void;
}) {
  const { openFileActionMenu, menu } = useFileActionMenu({
    workspacePath,
    onOpenInPanel: workspacePath ? onOpenViewer : undefined,
  });
  const handleClick = async (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    // If viewer callback is provided and we have a workspace, use the in-app viewer
    if (onOpenViewer && workspacePath) {
      onOpenViewer(path);
      return;
    }

    // Fallback to external app
    try {
      const error = await window.electronAPI.openFile(path, workspacePath);
      if (error) {
        console.error("Failed to open file:", error);
      }
    } catch (err) {
      console.error("Error opening file:", err);
    }
  };

  const fileName = label ?? (path.split(/[\\/]/).pop() || path);

  return (
    <>
      <button
        type="button"
        className={`clickable-file-path ${className}`}
        onClick={handleClick}
        onContextMenu={(e) => openFileActionMenu(e, path)}
        title={`${path}\n\nClick to open • Right-click for more options`}
      >
        {fileName}
      </button>
      {menu}
    </>
  );
}
