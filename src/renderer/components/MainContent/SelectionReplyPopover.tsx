import { useTranslation } from "../../i18n/useTranslation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUp } from "lucide-react";
import type { QuotedAssistantMessage } from "../../../shared/types";
import { createSelectionQuote, getSelectionReplySource } from "./selection-reply";

const HIGHLIGHT_NAME = "cowork-reply-quote";
const POPOVER_GAP = 8;

interface SelectionReplyState {
  range: Range;
  quote: QuotedAssistantMessage;
}

interface PopoverPosition {
  top: number;
  left: number;
}

function computePosition(rect: DOMRect, menu: HTMLElement): PopoverPosition {
  const { offsetWidth: width, offsetHeight: height } = menu;
  const left = Math.max(
    12,
    Math.min(rect.left + (rect.width - width) / 2, window.innerWidth - width - 12),
  );
  const above = rect.top - height - POPOVER_GAP;
  const top =
    above >= 8 ? above : Math.min(rect.bottom + POPOVER_GAP, window.innerHeight - height - 8);
  return { left, top: Math.max(8, top) };
}

interface SelectionReplyPopoverProps {
  /** Scroll container holding the conversation; selections outside it are ignored. */
  containerRef: React.RefObject<HTMLElement | null>;
  agentName: string;
  /** Sends the reply with its quote. Resolves false when the message was not accepted. */
  onReply: (reply: string, quote: QuotedAssistantMessage) => Promise<boolean>;
  onAskInSideChat?: (quote: QuotedAssistantMessage) => void;
}

export function SelectionReplyPopover({
  containerRef,
  agentName,
  onReply,
  onAskInSideChat,
}: SelectionReplyPopoverProps) {
  const { language, t } = useTranslation();
  const [state, setState] = useState<SelectionReplyState | null>(null);
  const [position, setPosition] = useState<PopoverPosition | null>(null);
  const [composing, setComposing] = useState(false);
  const [reply, setReply] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    setComposing(false);
    setState(null);
    setPosition(null);
    setReply("");
    setError(null);
  }, []);

  // Open on a finished selection inside an assistant message.
  useEffect(() => {
    let pending: number | undefined;
    const cancelSelection = (event: MouseEvent) => {
      if (popoverRef.current?.contains(event.target as Node)) return;
      window.clearTimeout(pending);
      close();
    };
    const handleSelectionEnd = (event: MouseEvent | KeyboardEvent) => {
      // Secondary clicks can select the link text on macOS. Only a primary
      // selection or a keyboard selection should offer to quote it.
      if (event instanceof MouseEvent && (event.button !== 0 || event.ctrlKey)) return;
      if (event instanceof KeyboardEvent && !event.shiftKey) return;
      if (event.target instanceof Element && event.target.closest('[role="menu"]')) return;
      if (popoverRef.current?.contains(event.target as Node)) return;
      const container = containerRef.current;
      if (!container) return;
      // Let the browser settle the selection before reading it.
      window.clearTimeout(pending);
      pending = window.setTimeout(() => {
        const found = getSelectionReplySource(window.getSelection(), container);
        if (!found) return close();
        setComposing(false);
        setReply("");
        setError(null);
        setState({ range: found.range, quote: createSelectionQuote(found.text, found.source) });
      }, 0);
    };
    document.addEventListener("contextmenu", cancelSelection, true);
    document.addEventListener("mouseup", handleSelectionEnd);
    document.addEventListener("keyup", handleSelectionEnd);
    return () => {
      window.clearTimeout(pending);
      document.removeEventListener("contextmenu", cancelSelection, true);
      document.removeEventListener("mouseup", handleSelectionEnd);
      document.removeEventListener("keyup", handleSelectionEnd);
    };
  }, [containerRef, close]);

  // Keep native selection and copy behavior until an action is chosen.
  useEffect(() => {
    if (!state) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (popoverRef.current?.contains(event.target as Node)) return;
      close();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [close, state]);

  // Keep the quoted text highlighted after focus moves into the reply field, which clears the
  // document selection.
  useEffect(() => {
    if (!composing || !state || typeof CSS === "undefined" || !("highlights" in CSS)) return;
    const highlights = (CSS as unknown as { highlights: Map<string, unknown> }).highlights;
    const HighlightCtor = (window as unknown as { Highlight?: new (range: Range) => unknown })
      .Highlight;
    if (!HighlightCtor) return;
    highlights.set(HIGHLIGHT_NAME, new HighlightCtor(state.range));
    return () => {
      highlights.delete(HIGHLIGHT_NAME);
    };
  }, [state, composing]);

  // Follow the selection while the conversation scrolls or the window resizes.
  useLayoutEffect(() => {
    if (!state) return;
    const update = () => {
      const menu = popoverRef.current;
      if (!menu) return;
      const rect = state.range.getBoundingClientRect();
      const container = containerRef.current?.getBoundingClientRect();
      // Hide while the quoted text is scrolled out of view (or its row was virtualized away).
      const detached = rect.width === 0 && rect.height === 0;
      const scrolledOut =
        container !== undefined && (rect.bottom < container.top || rect.top > container.bottom);
      setPosition(detached || scrolledOut ? null : computePosition(rect, menu));
    };
    update();
    const observer = new ResizeObserver(update);
    if (popoverRef.current) observer.observe(popoverRef.current);
    const container = containerRef.current;
    container?.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      container?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [containerRef, state, composing, onAskInSideChat]);

  const submit = useCallback(async () => {
    if (!state || isSending) return;
    const text = reply.trim();
    if (!text) return;
    setIsSending(true);
    setError(null);
    try {
      const accepted = await onReply(text, state.quote);
      if (accepted) {
        window.getSelection()?.removeAllRanges();
        close();
      } else {
        setError(t("conversationPanel.selectionReply.sendFailed"));
      }
    } catch {
      setError(t("conversationPanel.selectionReply.sendFailed"));
    } finally {
      setIsSending(false);
    }
  }, [close, isSending, onReply, reply, state, t]);

  if (!state) return null;
  return createPortal(
    <div
      ref={popoverRef}
      className={`selection-reply-popover ${composing ? "is-composing" : "is-choosing"}`}
      style={position ? { top: position.top, left: position.left } : { visibility: "hidden" }}
      role={composing ? "dialog" : "group"}
      aria-label={
        composing
          ? t("conversationPanel.selectionReply.dialogLabel", { agentName })
          : t("conversationPanel.selectionReply.actions")
      }
      lang={language}
      onMouseDown={composing ? undefined : (event) => event.preventDefault()}
    >
      {!composing ? (
        <>
          {onAskInSideChat && (
            <button
              type="button"
              onClick={() => {
                window.getSelection()?.removeAllRanges();
                close();
                onAskInSideChat(state.quote);
              }}
            >
              {t("conversationPanel.selectionReply.askInSideChat")}
            </button>
          )}
          <button type="button" onClick={() => setComposing(true)}>
            {t("conversationPanel.selectionReply.quote")}
          </button>
        </>
      ) : (
        <>
          <blockquote className="selection-reply-quote" title={state.quote.message}>
            {state.quote.message}
          </blockquote>
          <div className="selection-reply-field">
            <textarea
              autoFocus
              className="selection-reply-input"
              rows={1}
              value={reply}
              placeholder={t("conversationPanel.selectionReply.replyTo", { agentName })}
              aria-label={t("conversationPanel.selectionReply.replyTo", { agentName })}
              disabled={isSending}
              onChange={(event) => setReply(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void submit();
                }
              }}
            />
            <button
              type="button"
              className="selection-reply-send"
              onClick={() => void submit()}
              disabled={isSending || reply.trim().length === 0}
              aria-label={t("conversationPanel.selectionReply.send")}
              title={t("conversationPanel.selectionReply.send")}
            >
              <ArrowUp size={18} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
          {error ? <div className="selection-reply-error">{error}</div> : null}
        </>
      )}
    </div>,
    document.body,
  );
}
