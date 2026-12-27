import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { GripHorizontal, PanelRight, PictureInPicture2 } from "lucide-react";
import type { RightPanelMode } from "../../../shared/types";
import { useTranslation } from "../../i18n/useTranslation";
import { usePositionUpdates } from "../../hooks/usePositionUpdates";
import { getFloatingPosition } from "../../utils/floating-position";
import {
  getDockPreviewActive,
  getRestLimitBesideBrowser,
  RIGHT_PANEL_DOCK_GAP,
  shouldUndock,
} from "../../utils/right-panel-dock";
import "./right-panel-frame.css";

export interface RightPanelFrameProps {
  /** The mode to draw now (the saved mode, unless the layout forced a fallback). */
  mode: RightPanelMode;
  /** Whether letting go near the right edge may dock the panel (false when it would not fit). */
  canDock: boolean;
  /** The title-bar button a floating panel opens under. */
  anchorRef: RefObject<HTMLElement | null>;
  /** The workspace the panel docks into; its right edge is the dock target. */
  containerRef: RefObject<HTMLElement | null>;
  /** The column of the in-app browser while it is open; a floating panel rests to its left. */
  browserSlot?: HTMLElement | null;
  onModeChange: (mode: RightPanelMode) => void;
  /** Called when a drag opens or closes the dock column, so the layout can make room for it. */
  onDockPreviewChange?: (open: boolean) => void;
  onClose: () => void;
  /** Renders the panel; `header` is the grip strip to place at the top of the card. */
  children: (header: ReactNode) => ReactNode;
}

interface Point {
  left: number;
  top: number;
}

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  originLeft: number;
  originTop: number;
  width: number;
  mode: RightPanelMode;
  lastX: number;
  lastY: number;
  /** The furthest left the card's right edge has been in this drag. */
  leftmostRight: number;
  frame: number | null;
  preview: boolean;
}

const SETTLE_DURATION_MS = 220;
const SETTLE_EASING = "cubic-bezier(0.23, 1, 0.32, 1)";
/** How much of a dragged card must stay on screen. */
const MIN_VISIBLE_PX = 64;
/** Space between the title bar and a floating card; matches the docked card's top margin. */
const TITLE_BAR_GAP = 16;

/** Keep a dropped card reachable: at least MIN_VISIBLE_PX of it on screen, top below 8px. */
function clampToViewport(point: Point, width: number): Point {
  return {
    left: Math.round(
      Math.min(Math.max(point.left, MIN_VISIBLE_PX - width), window.innerWidth - MIN_VISIBLE_PX),
    ),
    top: Math.round(Math.min(Math.max(point.top, 8), window.innerHeight - MIN_VISIBLE_PX)),
  };
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  );
}

function samePoint(a: Point | null, b: Point | null): boolean {
  return a === b || (a !== null && b !== null && a.left === b.left && a.top === b.top);
}

/**
 * Holds the task panel as either a docked column or a floating card, and moves it between the
 * two: dragging a floating card to the workspace's right edge opens a column for it and docks
 * it on release; dragging a docked panel's grip to the left lifts it out.
 *
 * The panel stays one element in one place in the tree in both modes (floating is
 * `position: fixed`), so switching modes never remounts it or drops the drag.
 */
export function RightPanelFrame({
  mode,
  canDock,
  anchorRef,
  containerRef,
  browserSlot = null,
  onModeChange,
  onDockPreviewChange,
  onClose,
  children,
}: RightPanelFrameProps) {
  const { language, t } = useTranslation();
  const frameRef = useRef<HTMLDivElement | null>(null);
  const floating = mode === "floating";
  const [anchoredPosition, setAnchoredPosition] = useState<Point | null>(null);
  const [droppedPosition, setDroppedPosition] = useState<Point | null>(null);
  // The furthest right a resting card may start while the browser is open.
  const [restLimit, setRestLimit] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dockPreview, setDockPreview] = useState(false);
  const dragRef = useRef<DragState | null>(null);
  const settleFromRef = useRef<DOMRect | null>(null);
  const detachDragRef = useRef<(() => void) | null>(null);

  // Handlers read the latest props through a ref so the header (and the panel below it) does
  // not re-render on every pointer move.
  const latest = useRef({ mode, canDock, onModeChange, onDockPreviewChange, containerRef });
  latest.current = { mode, canDock, onModeChange, onDockPreviewChange, containerRef };

  const showDockPreview = useCallback((open: boolean) => {
    setDockPreview(open);
    latest.current.onDockPreviewChange?.(open);
  }, []);

  const getCard = useCallback(
    () => frameRef.current?.querySelector<HTMLElement>(":scope > .right-panel") ?? null,
    [],
  );

  const updateAnchoredPosition = useCallback(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const size = { width: frame.offsetWidth || 280, height: frame.offsetHeight || 0 };
    // Open at the docked card's height below the workspace top, not flush under the button.
    const titleBarBottom = containerRef.current?.getBoundingClientRect().top ?? 0;
    const anchor = anchorRef.current?.getBoundingClientRect();
    const next = anchor
      ? getFloatingPosition(
          {
            right: anchor.right,
            top: anchor.top,
            bottom: Math.max(anchor.bottom, titleBarBottom + TITLE_BAR_GAP - 8),
          },
          size,
          viewport,
        )
      : { left: viewport.width - size.width - 12, top: titleBarBottom + TITLE_BAR_GAP };
    const point = { left: Math.round(next.left), top: Math.round(next.top) };
    setAnchoredPosition((current) => (samePoint(current, point) ? current : point));
  }, [anchorRef, containerRef]);

  usePositionUpdates(
    floating && droppedPosition === null && !dragging,
    updateAnchoredPosition,
    anchorRef,
    frameRef,
  );

  // A docked panel forgets where it last floated; the next float opens under the button.
  useEffect(() => {
    if (!floating && !dragging) setDroppedPosition(null);
  }, [dragging, floating]);

  // A card dropped near an edge must stay reachable when the window gets smaller.
  useEffect(() => {
    if (!floating || droppedPosition === null || dragging) return;
    const onResize = () => {
      const width = frameRef.current?.offsetWidth ?? 280;
      setDroppedPosition((current) => {
        if (!current) return current;
        const next = clampToViewport(current, width);
        return samePoint(current, next) ? current : next;
      });
    };
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [dragging, droppedPosition === null, floating]);

  // The browser draws its page above the app's own UI, so a floating panel would vanish behind it.
  // The panel rests over the conversation instead: when it opens, when it is dropped on the
  // browser, and when the browser opens or grows under it. Only the drawn position moves, so the
  // panel goes back to its own place when the browser closes. Runs before paint.
  useLayoutEffect(() => {
    if (!floating || dragging) return;
    const measure = () => {
      const width = frameRef.current?.offsetWidth || 280;
      setRestLimit(
        browserSlot
          ? Math.round(getRestLimitBesideBrowser(width, browserSlot.getBoundingClientRect().left))
          : null,
      );
    };
    measure();
    if (!browserSlot) return;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(browserSlot);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [browserSlot, dragging, floating]);

  // Settle: after docking, slide the card from where it was dropped into its column.
  useLayoutEffect(() => {
    const from = settleFromRef.current;
    if (floating || !from) return;
    settleFromRef.current = null;
    const card = getCard();
    if (!card || prefersReducedMotion() || typeof card.animate !== "function") return;
    const to = card.getBoundingClientRect();
    const dx = from.left - to.left;
    const dy = from.top - to.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    card.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0, 0)" }], {
      duration: SETTLE_DURATION_MS,
      easing: SETTLE_EASING,
    });
  }, [floating, getCard]);

  useEffect(
    () => () => {
      detachDragRef.current?.();
      const drag = dragRef.current;
      dragRef.current = null;
      if (!drag) return;
      // The layout outlives the panel: it must not keep, or get, a dock column for it.
      if (drag.frame !== null) window.cancelAnimationFrame(drag.frame);
      if (drag.preview) latest.current.onDockPreviewChange?.(false);
    },
    [],
  );

  const applyPointerRef = useRef<() => void>(() => {});
  const applyPointer = useCallback(() => {
    const drag = dragRef.current;
    if (!drag) return;
    drag.frame = null;
    const dx = drag.lastX - drag.startX;
    const dy = drag.lastY - drag.startY;
    if (drag.mode === "floating" || shouldUndock(dx)) setRestLimit(null);

    if (drag.mode === "docked") {
      if (!shouldUndock(dx)) return;
      // Lift out: from here on the card follows the pointer as a floating panel. Its column is
      // drawn open for one more frame, so it closes smoothly instead of vanishing.
      drag.mode = "floating";
      drag.preview = latest.current.canDock;
      showDockPreview(drag.preview);
      setDroppedPosition({ left: drag.originLeft, top: drag.originTop + dy });
      latest.current.onModeChange("floating");
      drag.frame = window.requestAnimationFrame(applyPointerRef.current);
      return;
    }

    const { left, top } = clampToViewport(
      { left: drag.originLeft + dx, top: drag.originTop + dy },
      drag.width,
    );
    const container = latest.current.containerRef.current?.getBoundingClientRect();
    const cardRight = left + drag.width;
    drag.leftmostRight = Math.min(drag.leftmostRight, cardRight);
    const preview =
      latest.current.canDock && container
        ? getDockPreviewActive({
            cardRight,
            leftmostRight: drag.leftmostRight,
            containerRight: container.right,
            open: drag.preview,
          })
        : false;
    // While the column is open the card snaps into it, instead of sliding off screen.
    setDroppedPosition(
      preview && container
        ? { left: Math.round(container.right - RIGHT_PANEL_DOCK_GAP - drag.width), top }
        : { left, top },
    );
    if (preview !== drag.preview) {
      drag.preview = preview;
      showDockPreview(preview);
    }
  }, [showDockPreview]);
  applyPointerRef.current = applyPointer;

  const finishDrag = useCallback(() => {
    const drag = dragRef.current;
    // Settle where the pointer was released. A quick flick can end before its last move was
    // applied, or in the frame of the lift-out, whose open column does not mean "dock here".
    while (drag && drag.frame !== null) {
      window.cancelAnimationFrame(drag.frame);
      applyPointer();
    }
    detachDragRef.current?.();
    detachDragRef.current = null;
    dragRef.current = null;
    if (!drag) return;
    setDragging(false);
    showDockPreview(false);
    if (drag.mode === "floating" && drag.preview && latest.current.canDock) {
      // Lifted out and back within one frame: the card never left its column on screen.
      if (latest.current.mode === "floating") {
        settleFromRef.current = frameRef.current?.getBoundingClientRect() ?? null;
      }
      setDroppedPosition(null);
      latest.current.onModeChange("docked");
    }
  }, [applyPointer, showDockPreview]);

  const handleGripPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || dragRef.current) return;
      if ((event.target as HTMLElement).closest("button")) return;
      const currentMode = latest.current.mode;
      const rect =
        currentMode === "floating"
          ? frameRef.current?.getBoundingClientRect()
          : getCard()?.getBoundingClientRect();
      if (!rect) return;
      event.preventDefault();
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originLeft: rect.left,
        originTop: rect.top,
        width: rect.width,
        mode: currentMode,
        lastX: event.clientX,
        lastY: event.clientY,
        leftmostRight: rect.right,
        frame: null,
        preview: false,
      };
      setDragging(true);

      const handleMove = (moveEvent: PointerEvent) => {
        const drag = dragRef.current;
        if (!drag || moveEvent.pointerId !== drag.pointerId) return;
        drag.lastX = moveEvent.clientX;
        drag.lastY = moveEvent.clientY;
        if (drag.frame === null) drag.frame = window.requestAnimationFrame(applyPointer);
      };
      const handleUp = (upEvent: PointerEvent) => {
        if (upEvent.pointerId !== dragRef.current?.pointerId) return;
        finishDrag();
      };
      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", handleUp);
      window.addEventListener("pointercancel", handleUp);
      detachDragRef.current = () => {
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
        window.removeEventListener("pointercancel", handleUp);
      };
    },
    [applyPointer, finishDrag, getCard],
  );

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (!floating || event.key !== "Escape" || event.defaultPrevented) return;
      // React bubbles key events out of portals (the file viewer, menus) opened from the panel;
      // Escape there closes that layer, not the panel.
      if (!(event.target instanceof Node) || !frameRef.current?.contains(event.target)) return;
      event.preventDefault();
      onClose();
    },
    [floating, onClose],
  );

  const header = useMemo(
    () => (
      <div
        className="right-panel-frame-header"
        onPointerDown={handleGripPointerDown}
        title={
          floating ? t("rightPanel.frame.gripTitleFloating") : t("rightPanel.frame.gripTitleDocked")
        }
        lang={language}
      >
        <span className="right-panel-frame-grip" aria-hidden="true">
          <GripHorizontal size={14} />
        </span>
        <span className="right-panel-frame-header-spacer" />
        {floating ? (
          <button
            type="button"
            className="right-panel-frame-icon-btn"
            aria-label={t("rightPanel.frame.dockPanel")}
            title={
              canDock ? t("rightPanel.frame.dockPanel") : t("rightPanel.frame.dockDisabledTitle")
            }
            disabled={!canDock}
            onClick={() => onModeChange("docked")}
          >
            <PanelRight size={14} />
          </button>
        ) : (
          <button
            type="button"
            className="right-panel-frame-icon-btn"
            aria-label={t("rightPanel.frame.floatPanel")}
            title={t("rightPanel.frame.floatPanel")}
            onClick={() => onModeChange("floating")}
          >
            <PictureInPicture2 size={14} />
          </button>
        )}
      </div>
    ),
    // No close button: it would sit where "Float panel" just was, so a double click would
    // float and then close. The title-bar button and Escape close a floating panel.
    [canDock, floating, handleGripPointerDown, onModeChange, t, language],
  );

  const ownPosition = droppedPosition ?? anchoredPosition;
  const position =
    ownPosition && restLimit !== null && ownPosition.left > restLimit
      ? { ...ownPosition, left: restLimit }
      : ownPosition;
  // Geometry changes every frame while dragging, so it is set here rather than in CSS.
  const floatingStyle: CSSProperties | undefined =
    floating && position ? { left: position.left, top: position.top } : undefined;

  return (
    <>
      {floating && dragging && canDock ? (
        <div
          className={`right-panel-dock-ghost${dockPreview ? " is-active" : ""}`}
          aria-hidden="true"
        />
      ) : null}
      <div
        ref={frameRef}
        className={[
          "right-panel-frame",
          floating ? "is-floating" : "is-docked",
          dragging ? "is-dragging" : "",
          floating && !position ? "is-measuring" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        style={floatingStyle}
        onKeyDown={handleKeyDown}
      >
        {children(header)}
      </div>
    </>
  );
}
