import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { CodeXml, Copy, ExternalLink, FolderOpen, PanelRight, RefreshCw } from "lucide-react";
import { opensInCodeEditor, splitFilePosition } from "../../shared/code-editors";
import { openInCodeEditor, useCodeEditors } from "../state/code-editor-store";
import { showInFileManagerLabel } from "../utils/file-manager-label";
import { getSidePanelViewerKind } from "../utils/open-file-in-panel";
import {
  TaskFilePrefixContext,
  taskFilePath,
  UNAVAILABLE_TASK_FILE,
} from "../utils/task-file-path";
import { useKeepFileCurrent } from "./KeepFileCurrent/keep-file-current-context";
import "./file-action-menu.css";

/** What a list adds to the menu of one of its files. */
export interface FileActionMenuExtras {
  /** Listed first, above the file actions. */
  items?: {
    label: string;
    /** One short line under the label. */
    detail?: string;
    icon: ReactNode;
    disabled?: boolean;
    onSelect: () => void;
  }[];
  /** A saved output is opened through its record, which works from any workspace. */
  artifactId?: string;
  /** Shows why an action failed. Without it the reason is only logged. */
  onError?: (error: unknown) => void;
}

type FileActionMenuState = {
  path: string;
  x: number;
  y: number;
  anchor?: HTMLElement;
  extras?: FileActionMenuExtras;
};

const MENU_VIEWPORT_PADDING = 8;

function FileActionMenu({
  state,
  workspacePath,
  onOpenInPanel,
  onClose,
}: {
  state: FileActionMenuState;
  workspacePath?: string;
  onOpenInPanel?: (path: string) => void;
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState({ top: state.y, left: state.x });
  const { extras } = state;
  // Only the editor can go to the line that a link such as "src/app.ts:42" names.
  const { path } = splitFilePosition(state.path);
  const prefix = useContext(TaskFilePrefixContext);
  const scopedPath = taskFilePath(prefix, workspacePath, path);
  const scopedPosition = taskFilePath(prefix, workspacePath, state.path);
  const opensInPanel = Boolean(getSidePanelViewerKind(path));
  const keepCurrent = useKeepFileCurrent();
  const kept = keepCurrent?.keptCurrent(path) ?? null;
  const { current: editor } = useCodeEditors();

  useLayoutEffect(() => {
    const rect = menuRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition({
      left: Math.max(
        MENU_VIEWPORT_PADDING,
        Math.min(state.x, window.innerWidth - rect.width - MENU_VIEWPORT_PADDING),
      ),
      top: Math.max(
        MENU_VIEWPORT_PADDING,
        state.y + rect.height + MENU_VIEWPORT_PADDING > window.innerHeight
          ? state.y - rect.height
          : state.y,
      ),
    });
  }, [state.x, state.y]);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        if (state.anchor?.isConnected) state.anchor.focus();
      } else if (
        menuRef.current?.contains(event.target as Node) &&
        ["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)
      ) {
        const items = Array.from(
          menuRef.current.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'),
        );
        if (!items.length) return;
        event.preventDefault();
        event.stopPropagation();
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? items.length - 1
              : (index + items.length + (event.key === "ArrowUp" ? -1 : 1)) % items.length;
        items[next]?.focus();
      }
    };
    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("scroll", onClose, true);
    menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [onClose, state.anchor]);

  const run = (action: () => unknown) => {
    onClose();
    void Promise.resolve()
      .then(action)
      .catch((error) => {
        console.error("File action failed:", error);
        extras?.onError?.(error);
      });
  };

  return createPortal(
    <div
      ref={menuRef}
      className="file-action-menu"
      role="menu"
      aria-label={`Actions for ${path.split(/[\\/]/).pop() || path}`}
      style={{ top: position.top, left: position.left }}
    >
      {extras?.items?.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          onClick={() => run(item.onSelect)}
        >
          {item.icon}
          {item.detail ? (
            <span>
              {item.label}
              <small>{item.detail}</small>
            </span>
          ) : (
            item.label
          )}
        </button>
      ))}
      {!!extras?.items?.length && <div className="file-action-menu-separator" role="separator" />}
      {onOpenInPanel && (
        <button type="button" role="menuitem" onClick={() => run(() => onOpenInPanel(path))}>
          <PanelRight size={14} aria-hidden="true" />
          {opensInPanel ? "Open in side panel" : "Preview"}
        </button>
      )}
      {editor &&
        workspacePath &&
        scopedPosition &&
        !extras?.artifactId &&
        opensInCodeEditor(path) && (
          <button
            type="button"
            role="menuitem"
            onClick={() => run(() => openInCodeEditor({ workspacePath, path: scopedPosition }))}
          >
            <CodeXml size={14} aria-hidden="true" />
            Open in {editor.name}
          </button>
        )}
      <button
        type="button"
        role="menuitem"
        onClick={() =>
          run(async () => {
            if (!scopedPath) return window.alert(UNAVAILABLE_TASK_FILE);
            const problem = await window.electronAPI.openFile(
              scopedPath,
              workspacePath,
              extras?.artifactId,
            );
            // The system answers with the reason instead of failing.
            if (problem) throw new Error(problem);
          })
        }
      >
        <ExternalLink size={14} aria-hidden="true" />
        Open with default app
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() =>
          run(() =>
            scopedPath
              ? window.electronAPI.showInFinder(scopedPath, workspacePath, extras?.artifactId)
              : window.alert(UNAVAILABLE_TASK_FILE),
          )
        }
      >
        <FolderOpen size={14} aria-hidden="true" />
        {showInFileManagerLabel()}
      </button>
      {keepCurrent?.canKeepCurrent(path) && (
        <button type="button" role="menuitem" onClick={() => run(() => keepCurrent.open(path))}>
          <RefreshCw size={14} aria-hidden="true" />
          {kept ? "Kept current…" : "Keep current…"}
        </button>
      )}
      <div className="file-action-menu-separator" role="separator" />
      <button
        type="button"
        role="menuitem"
        onClick={() => run(() => navigator.clipboard.writeText(scopedPath ?? path))}
      >
        <Copy size={14} aria-hidden="true" />
        Copy path
      </button>
    </div>,
    document.body,
  );
}

/**
 * Right-click / "…" menu for a file reference: open it in CoWork, with the default app,
 * reveal it in Finder, or copy its path. Render `menu` once next to the triggers.
 */
export function useFileActionMenu(options: {
  workspacePath?: string;
  onOpenInPanel?: (path: string) => void;
}): {
  openFileActionMenu: (
    event: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void },
    path: string,
    extras?: FileActionMenuExtras,
  ) => void;
  openFileActionMenuAt: (anchor: HTMLElement, path: string, extras?: FileActionMenuExtras) => void;
  menu: ReactNode;
} {
  const [state, setState] = useState<FileActionMenuState | null>(null);
  const close = useCallback(() => setState(null), []);
  const openFileActionMenu = useCallback(
    (
      event: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void },
      path: string,
      extras?: FileActionMenuExtras,
    ) => {
      event.preventDefault();
      event.stopPropagation();
      setState({ path, x: event.clientX, y: event.clientY, extras });
    },
    [],
  );
  const openFileActionMenuAt = useCallback(
    (anchor: HTMLElement, path: string, extras?: FileActionMenuExtras) => {
      const rect = anchor.getBoundingClientRect();
      setState({ path, x: rect.left, y: rect.bottom + 4, anchor, extras });
    },
    [],
  );
  const menu = state ? (
    <FileActionMenu
      state={state}
      workspacePath={options.workspacePath}
      onOpenInPanel={options.onOpenInPanel}
      onClose={close}
    />
  ) : null;
  return { openFileActionMenu, openFileActionMenuAt, menu };
}
