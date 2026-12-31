import { Glasses } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePositionUpdates } from "../hooks/usePositionUpdates";
import { useSecondOpinionActions, useSecondOpinionReviews } from "./context";
import { SecondOpinionAsk } from "./SecondOpinionAsk";
import "./second-opinion.css";

const EDGE = 12;
const GAP = 6;

/** In a reply's row of icons: asks another model about it, in a small menu. */
export function SecondOpinionButton({
  taskId,
  eventId,
  showLabel = false,
}: {
  taskId: string;
  eventId: string;
  showLabel?: boolean;
}) {
  const actions = useSecondOpinionActions();
  const running = useSecondOpinionReviews().find((review) => review.status === "running");
  const [menuOpen, setMenuOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: 0, top: 0 });
  const closeMenu = useCallback(() => setMenuOpen(false), []);

  const updatePlace = useCallback(() => {
    const anchor = buttonRef.current?.getBoundingClientRect();
    const menu = menuRef.current?.getBoundingClientRect();
    if (!anchor || !menu) return;
    const above = anchor.top - GAP - menu.height;
    const below = anchor.bottom + GAP;
    // The last reply sits just above the message box, so the menu usually opens upward.
    const top = above >= EDGE ? above : Math.min(below, window.innerHeight - EDGE - menu.height);
    const left = Math.min(anchor.left, window.innerWidth - EDGE - menu.width);
    const next = { left: Math.max(EDGE, left), top: Math.max(EDGE, top) };
    setPlace((current) =>
      current.left === next.left && current.top === next.top ? current : next,
    );
  }, []);
  usePositionUpdates(menuOpen, updatePlace, buttonRef, menuRef);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      closeMenu();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Escape also stops a working session: this one only closes the menu.
      event.stopPropagation();
      closeMenu();
      buttonRef.current?.focus();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [closeMenu, menuOpen]);

  if (!actions || actions.taskId !== taskId) return null;
  const title = running
    ? `${running.reviewer.label} is writing a second opinion`
    : "Ask another model for a second opinion";
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`message-action-btn${showLabel ? " message-opinion-action" : ""}${menuOpen ? " active" : ""}`}
        title={title}
        aria-label={title}
        aria-haspopup={running ? undefined : "dialog"}
        aria-expanded={running ? undefined : menuOpen}
        onClick={() => (running ? actions.open(running.id) : setMenuOpen((open) => !open))}
      >
        <Glasses size={15} strokeWidth={1.75} aria-hidden="true" />
        {showLabel && <span>Second opinion</span>}
      </button>
      {menuOpen &&
        createPortal(
          <div
            ref={menuRef}
            className="second-opinion-menu"
            role="dialog"
            aria-label="Second opinion"
            style={place}
          >
            <div className="second-opinion-menu-title">Second opinion</div>
            <SecondOpinionAsk eventId={eventId} onStarted={closeMenu} />
          </div>,
          document.body,
        )}
    </>
  );
}
