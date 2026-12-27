import { useTranslation } from "../../i18n/useTranslation";
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import { cleanRetryChange, retryReplyMessage, type RetryChoice } from "../../utils/reply-versions";
import { conversationPanelCopy } from "../../i18n/conversation-panels";

import "./reply-versions.css";

/** Retry under the last reply: redo it as is, shorter, more detailed, or with a typed change. */
export function RetryReplyButton({ taskId, eventId }: { taskId: string; eventId: string }) {
  const { language, t } = useTranslation();
  const copy = conversationPanelCopy[language].replyVersions;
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
      if (event.key === "Escape") setOpen(false);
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
        aria-label={t("conversationPanel.replyVersions.retry")}
        title={t("conversationPanel.replyVersions.retry")}
        aria-haspopup="menu"
        aria-expanded={open}
        lang={language}
        onClick={() => setOpen((value) => !value)}
      >
        <RotateCcw size={14} aria-hidden="true" />
      </button>
      {open && (
        <div
          className="reply-retry-menu"
          role="menu"
          aria-label={t("conversationPanel.replyVersions.retry")}
          lang={language}
        >
          {(Object.keys(copy.choiceLabels) as Array<keyof typeof copy.choiceLabels>).map(
            (choice) => (
              <button
                key={choice}
                type="button"
                role="menuitem"
                className="reply-retry-item"
                disabled={state === "sending"}
                onClick={() => retry(choice)}
              >
                {copy.choiceLabels[choice]}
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
              aria-label={t("conversationPanel.replyVersions.askForChange")}
              placeholder={t("conversationPanel.replyVersions.askForChangePlaceholder")}
              maxLength={500}
              value={change}
              onChange={(event) => setChange(event.target.value)}
            />
            <button
              type="submit"
              className="reply-retry-send"
              disabled={state === "sending" || !cleanRetryChange(change)}
            >
              {t("conversationPanel.replyVersions.retry")}
            </button>
          </form>
          {state === "failed" && (
            <p className="reply-retry-error">{t("conversationPanel.replyVersions.sendFailed")}</p>
          )}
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
  const { language, t } = useTranslation();

  return (
    <div
      className="reply-version-switcher"
      role="group"
      aria-label={t("conversationPanel.replyVersions.groupLabel")}
      lang={language}
    >
      <button
        type="button"
        className="message-action-btn"
        aria-label={t("conversationPanel.replyVersions.previousVersion")}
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
        aria-label={t("conversationPanel.replyVersions.nextVersion")}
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
  const { language, t } = useTranslation();

  // describeRetryMessage returns these English words parsed out of the retry prompt sent to
  // the agent; map the known ones and pass any custom change text through untouched.
  const known: Record<string, string> = {
    "Try again": t("conversationPanel.replyVersions.choiceLabels.again"),
    Shorter: t("conversationPanel.replyVersions.choiceLabels.shorter"),
    "More detailed": t("conversationPanel.replyVersions.choiceLabels.longer"),
  };
  return (
    <div className="reply-retry-note" role="note" lang={language}>
      <RotateCcw size={12} aria-hidden="true" />{" "}
      {t("conversationPanel.replyVersions.retried", { label: known[label] ?? label })}
    </div>
  );
}

/** Stands in for an earlier version of a reply; the newest one has the version switcher. */
export function ReplacedVersionNote() {
  const { language, t } = useTranslation();

  return (
    <div className="reply-replaced-note" role="note" lang={language}>
      {t("conversationPanel.replyVersions.earlierVersionNote")}
    </div>
  );
}
