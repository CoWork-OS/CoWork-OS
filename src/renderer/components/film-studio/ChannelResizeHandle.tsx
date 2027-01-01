/**
 * The draggable left edge of the channel beside the tabs. Render it as a direct child of the
 * channel's `.fs-channel-side`, whose parent holds the width (`--fs-channel-width`). It works
 * like the left sidebar's edge (SidebarResizeHandle.tsx).
 */
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  applyStudioChannelWidth,
  clampStudioChannelWidth,
  getStudioChannelMaxWidth,
  readStudioChannelWidth,
  saveStudioChannelWidth,
  STUDIO_CHANNEL_DEFAULT_WIDTH,
  STUDIO_CHANNEL_MAX_WIDTH,
  STUDIO_CHANNEL_MIN_WIDTH,
} from "../../utils/studio-channel-width";
import { ResizableDividerHandle } from "../ResizableDividerHandle";

const KEYBOARD_STEP = 16;
const RESIZING_CLASS = "studio-channel-resizing";

const widthOf = (element: Element) => element.getBoundingClientRect().width;

export function ChannelResizeHandle() {
  const handleRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startX: number; startWidth: number; width: number | null } | null>(null);
  const [measured, setMeasured] = useState({
    width: STUDIO_CHANNEL_DEFAULT_WIDTH,
    max: STUDIO_CHANNEL_MAX_WIDTH,
  });

  /** The channel, and the page it shares with the tabs. */
  const parts = () => {
    const channel = handleRef.current?.parentElement;
    const page = channel?.parentElement;
    return channel && page ? { channel, page } : null;
  };

  useLayoutEffect(() => {
    const found = parts();
    if (!found) return;
    const { channel, page } = found;
    applyStudioChannelWidth(page.style, readStudioChannelWidth(window.localStorage));
    const measure = () => {
      const width = Math.round(widthOf(channel));
      const max = getStudioChannelMaxWidth(widthOf(page));
      setMeasured((now) => (now.width === width && now.max === max ? now : { width, max }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(channel);
    observer.observe(page);
    return () => {
      observer.disconnect();
      // Closing the channel mid-drag removes the handle before the pointer is released.
      document.documentElement.classList.remove(RESIZING_CLASS);
    };
  }, []);

  const setWidth = (width: number | null) => {
    const page = parts()?.page;
    if (page) applyStudioChannelWidth(page.style, width);
    saveStudioChannelWidth(window.localStorage, width);
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const channel = parts()?.channel;
    if (event.button !== 0 || !channel) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { startX: event.clientX, startWidth: widthOf(channel), width: null };
    document.documentElement.classList.add(RESIZING_CLASS);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const page = parts()?.page;
    if (!drag || !page || (drag.width === null && event.clientX === drag.startX)) return;
    drag.width = clampStudioChannelWidth(
      drag.startWidth + drag.startX - event.clientX,
      widthOf(page),
    );
    applyStudioChannelWidth(page.style, drag.width);
  };

  // Also runs when the drag is cancelled: either way the pointer capture is lost.
  const handleDragEnd = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    document.documentElement.classList.remove(RESIZING_CLASS);
    // A click without movement must not save a width.
    if (drag && drag.width !== null) saveStudioChannelWidth(window.localStorage, drag.width);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const page = parts()?.page;
    const nextWidth = {
      ArrowLeft: measured.width + KEYBOARD_STEP,
      ArrowRight: measured.width - KEYBOARD_STEP,
      Home: STUDIO_CHANNEL_MIN_WIDTH,
      End: measured.max,
    }[event.key];
    if (!page || nextWidth === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    setWidth(clampStudioChannelWidth(nextWidth, widthOf(page)));
  };

  return (
    <ResizableDividerHandle
      ref={handleRef}
      className="spreadsheet-sidebar-resize-handle fs-channel-resize"
      aria-label="Resize channel"
      aria-valuemin={STUDIO_CHANNEL_MIN_WIDTH}
      aria-valuemax={measured.max}
      aria-valuenow={measured.width}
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
