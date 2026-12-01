import { X } from "lucide-react";

/** "N new replies since you were last here", with a jump to the first and a close button. */
export function SessionCatchUpBanner({
  count,
  onJump,
  onDismiss,
}: {
  count: number;
  onJump: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className="session-catch-up" role="status">
      <span className="session-catch-up-text">
        {count === 1 ? "1 new reply" : `${count} new replies`} since you were last here.
      </span>
      <button type="button" className="session-catch-up-jump" onClick={onJump}>
        Jump to the first
      </button>
      <button
        type="button"
        className="session-catch-up-close"
        aria-label="Dismiss"
        onClick={onDismiss}
      >
        <X size={13} aria-hidden="true" />
      </button>
    </div>
  );
}
