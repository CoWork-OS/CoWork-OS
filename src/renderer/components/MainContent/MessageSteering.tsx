import { useId, useLayoutEffect, useRef, useState } from "react";
import { MessageSquare, Reply, TextSelect } from "lucide-react";
import { toPlainAnswerText } from "../../../shared/answer-surfaces/blocks";
import type { QuotedAssistantMessage } from "../../../shared/types";
import { createQuotedAssistantMessage } from "./message-ui";
import { movePassageCaret } from "./selection-reply";

type QuoteAction = (quote: QuotedAssistantMessage) => void;

/** Quotes the whole answer in the message box. The first stop when ↑ leaves an empty box. */
export function MessageReplyButton({
  text,
  eventId,
  taskId,
  onReply,
}: {
  text: string;
  eventId: string;
  taskId: string;
  onReply: QuoteAction;
}) {
  return (
    <button
      type="button"
      className="message-action-btn message-steering-action"
      title="Reply to this answer. From an empty message box press ↑ to reach these actions, Esc to return."
      aria-label="Reply"
      aria-keyshortcuts="ArrowUp"
      onClick={() => {
        const quote = createQuotedAssistantMessage(text, eventId, taskId);
        if (quote) onReply(quote);
      }}
    >
      <Reply size={15} strokeWidth={1.75} aria-hidden="true" />
    </button>
  );
}

/** Reuse the normal drafts. Choosing a passage never sends a message or starts a turn. */
export function MessageSteering({
  text,
  eventId,
  taskId,
  onReply,
  onAskAside,
}: {
  text: string;
  eventId: string;
  taskId: string;
  onReply: QuoteAction;
  onAskAside?: QuoteAction;
}) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const passage = useRef<HTMLTextAreaElement>(null);
  const [selected, setSelected] = useState("");
  const [passageText, setPassageText] = useState("");
  const apply = (action: QuoteAction, contents: string) => {
    const quote = createQuotedAssistantMessage(contents, eventId, taskId);
    if (!quote) return;
    dialog.current?.close();
    action(quote);
  };
  useLayoutEffect(() => {
    const field = passage.current;
    if (!field || !passageText || !dialog.current || dialog.current.open) return;
    dialog.current.showModal();
    field.focus();
    field.setSelectionRange(0, 0);
  }, [passageText]);

  return (
    <>
      {onAskAside && (
        <button
          type="button"
          className="message-action-btn"
          title="Draft a question in a side chat without interrupting this session"
          onClick={(event) => {
            if (event.detail <= 1) apply(onAskAside, text);
          }}
        >
          <MessageSquare size={15} strokeWidth={1.75} aria-hidden="true" />
          Ask aside
        </button>
      )}
      <button
        type="button"
        className="message-action-btn"
        aria-haspopup="dialog"
        title="Choose part of this answer to quote"
        onClick={() => setPassageText(toPlainAnswerText(text))}
      >
        <TextSelect size={15} strokeWidth={1.75} aria-hidden="true" />
        Select text
      </button>
      {passageText && (
        <dialog
          ref={dialog}
          className="message-passage"
          aria-labelledby={heading}
          onClose={() => {
            setPassageText("");
            setSelected("");
          }}
        >
          <h3 id={heading}>Select a passage</h3>
          <p>
            Drag over text or hold Shift and use the arrow keys. Press Tab to choose where to reply.
          </p>
          <textarea
            readOnly
            value={passageText}
            ref={passage}
            aria-label="Answer text"
            rows={8}
            onKeyDown={(event) => {
              if (
                event.altKey ||
                event.ctrlKey ||
                event.metaKey ||
                event.nativeEvent.isComposing ||
                (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
              )
                return;
              event.preventDefault();
              const field = event.currentTarget;
              const range = movePassageCaret(field, event.key, event.shiftKey);
              field.setSelectionRange(
                range.start,
                range.end,
                range.backward ? "backward" : "forward",
              );
              setSelected(field.value.slice(range.start, range.end).trim());
            }}
            onSelect={({ currentTarget: field }) => {
              setSelected(field.value.slice(field.selectionStart, field.selectionEnd).trim());
            }}
          />
          <div>
            <button type="button" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            {onAskAside && (
              <button
                type="button"
                disabled={!selected}
                onClick={() => apply(onAskAside, selected)}
              >
                Ask aside
              </button>
            )}
            <button type="button" disabled={!selected} onClick={() => apply(onReply, selected)}>
              Reply to selection
            </button>
          </div>
        </dialog>
      )}
    </>
  );
}
