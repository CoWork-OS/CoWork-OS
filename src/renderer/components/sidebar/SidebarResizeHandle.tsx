import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import {
  applyLeftSidebarWidth,
  clampLeftSidebarWidth,
  getLeftSidebarMaxWidth,
  LEFT_SIDEBAR_MIN_WIDTH,
  readLeftSidebarWidth,
  saveLeftSidebarWidth,
} from "../../utils/left-sidebar-width";
import { ResizableDividerHandle } from "../ResizableDividerHandle";

const KEYBOARD_STEP = 16;
const RESIZING_CLASS = "left-sidebar-resizing";

/** The draggable right edge of the left sidebar. Render it directly after the sidebar. */
export function SidebarResizeHandle() {
  const handleRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ startX: number; startWidth: number; width: number | null } | null>(null);
  const [measuredWidth, setMeasuredWidth] = useState(LEFT_SIDEBAR_MIN_WIDTH);

  useLayoutEffect(() => {
    const root = document.documentElement;
    applyLeftSidebarWidth(root.style, readLeftSidebarWidth(window.localStorage));
    const sidebar = handleRef.current?.previousElementSibling;
    if (!sidebar) return;
    const measure = () => setMeasuredWidth(Math.round(sidebar.getBoundingClientRect().width));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(sidebar);
    return () => {
      observer.disconnect();
      // Hiding the sidebar mid-drag removes the handle before the pointer is released.
      root.classList.remove(RESIZING_CLASS);
    };
  }, []);

  const setWidth = (width: number | null) => {
    applyLeftSidebarWidth(document.documentElement.style, width);
    saveLeftSidebarWidth(window.localStorage, width);
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const sidebar = event.currentTarget.previousElementSibling;
    if (!sidebar) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      startX: event.clientX,
      startWidth: sidebar.getBoundingClientRect().width,
      width: null,
    };
    document.documentElement.classList.add(RESIZING_CLASS);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || (drag.width === null && event.clientX === drag.startX)) return;
    drag.width = clampLeftSidebarWidth(
      drag.startWidth + event.clientX - drag.startX,
      window.innerWidth,
    );
    applyLeftSidebarWidth(document.documentElement.style, drag.width);
  };

  // Also runs when the drag is cancelled: either way the pointer capture is lost.
  const handleDragEnd = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    document.documentElement.classList.remove(RESIZING_CLASS);
    // A click without movement must not turn the automatic width into a fixed one.
    if (drag && drag.width !== null) saveLeftSidebarWidth(window.localStorage, drag.width);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const maxWidth = getLeftSidebarMaxWidth(window.innerWidth);
    const nextWidth = {
      ArrowLeft: measuredWidth - KEYBOARD_STEP,
      ArrowRight: measuredWidth + KEYBOARD_STEP,
      Home: LEFT_SIDEBAR_MIN_WIDTH,
      End: maxWidth,
    }[event.key];
    if (nextWidth === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    setWidth(clampLeftSidebarWidth(nextWidth, window.innerWidth));
  };

  return (
    <ResizableDividerHandle
      ref={handleRef}
      className="spreadsheet-sidebar-resize-handle left-sidebar-resize-handle"
      aria-label="Resize sidebar"
      aria-valuemin={LEFT_SIDEBAR_MIN_WIDTH}
      aria-valuemax={getLeftSidebarMaxWidth(window.innerWidth)}
      aria-valuenow={measuredWidth}
      title="Drag to resize. Double-click to reset."
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onLostPointerCapture={handleDragEnd}
      onDoubleClick={() => setWidth(null)}
      onKeyDown={handleKeyDown}
    />
  );
}
