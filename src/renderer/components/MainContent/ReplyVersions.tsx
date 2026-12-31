import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import {
  cleanRetryChange,
  RETRY_CHOICE_LABELS,
  retryReplyMessage,
  type RetryChoice,
} from "../../utils/reply-versions";
import "./reply-versions.css";

/** Retry under the last reply: redo it as is, shorter, more detailed, or with a typed change. */
export function RetryReplyButton({ taskId, eventId }: { taskId: string; eventId: string }) {
  const [open, setOpen] = useState(false);
  const [change, setChange] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "failed">("idle");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        ref.current?.querySelector<HTMLButtonElement>(".message-action-btn")?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (typeof window.electronAPI?.sendMessage !== "function") return null;

  const retry = (choice: RetryChoice) => {
    setState("sending");
    void Promise.resolve(
      window.electronAPI.sendMessage(
        taskId,
        retryReplyMessage(choice, change),
        undefined,
        undefined,
        { retryOfEventId: eventId },
      ),
    )
      .then(() => {
        setState("idle");
        setChange("");
        setOpen(false);
      })
      .catch(() => setState("failed"));
  };

  return (
    <div className="reply-retry" ref={ref}>
      <button
        type="button"
        className={`message-action-btn${open ? " active" : ""}`}
        aria-label="Retry"
        title="Retry"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <RotateCcw size={14} aria-hidden="true" /> Retry
      </button>
      {open && (
        <div className="reply-retry-menu" role="menu" aria-label="Retry">
          {(Object.keys(RETRY_CHOICE_LABELS) as Array<keyof typeof RETRY_CHOICE_LABELS>).map(
            (choice) => (
              <button
                key={choice}
                type="button"
                role="menuitem"
                className="reply-retry-item"
                disabled={state === "sending"}
                onClick={() => retry(choice)}
              >
                {RETRY_CHOICE_LABELS[choice]}
              </button>
            ),
          )}
          <form
            className="reply-retry-change"
            onSubmit={(event) => {
              event.preventDefault();
              if (cleanRetryChange(change)) retry("custom");
            }}
          >
            <input
              type="text"
              className="reply-retry-input"
              aria-label="Ask for a change"
              placeholder="Ask for a change…"
              maxLength={500}
              value={change}
              onChange={(event) => setChange(event.target.value)}
            />
            <button
              type="submit"
              className="reply-retry-send"
              disabled={state === "sending" || !cleanRetryChange(change)}
            >
              Retry
            </button>
          </form>
          {state === "failed" && <p className="reply-retry-error">Couldn't send. Try again.</p>}
        </div>
      )}
    </div>
  );
}

/** "‹ 2 / 3 ›" on a reply that has been redone. */
export function ReplyVersionSwitcher({
  index,
  count,
  onChange,
}: {
  index: number;
  count: number;
  onChange: (index: number) => void;
}) {
  return (
    <div className="reply-version-switcher" role="group" aria-label="Reply versions">
      <button
        type="button"
        className="message-action-btn"
        aria-label="Previous version"
        disabled={index <= 0}
        onClick={() => onChange(index - 1)}
      >
        <ChevronLeft size={14} aria-hidden="true" />
      </button>
      <span className="reply-version-count" aria-live="polite">
        {index + 1} / {count}
      </span>
      <button
        type="button"
        className="message-action-btn"
        aria-label="Next version"
        disabled={index >= count - 1}
        onClick={() => onChange(index + 1)}
      >
        <ChevronRight size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

/** Stands in for a retry message: what was asked for. */
export function RetryNote({ label }: { label: string }) {
  return (
    <div className="reply-retry-note" role="note">
      <RotateCcw size={12} aria-hidden="true" /> Retried: {label}
    </div>
  );
}

/** Stands in for an earlier version of a reply; the newest one has the version switcher. */
export function ReplacedVersionNote() {
  return (
    <div className="reply-replaced-note" role="note">
      Earlier version of the reply below
    </div>
  );
}
