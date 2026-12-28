import { memo, useEffect, useMemo, useRef } from "react";
import { ArrowUp, Maximize2, Loader2, MessagesSquare, X } from "lucide-react";
import type { ComposerDraft } from "../../shared/composer-drafts";
import type { Task, TaskEvent } from "../../shared/types";
import { isIdleFork } from "../../shared/task-status";
import { getEffectiveTaskEventType } from "../utils/task-event-compat";
import { MarkdownRenderer } from "./MarkdownRenderer";
import "./side-chat-panel.css";

type SideChatPanelProps = {
  parentTask?: Task | null;
  sideTask?: Task | null;
  events: TaskEvent[];
  loading?: boolean;
  sending?: boolean;
  onSendMessage: (message: string) => void | boolean | Promise<void | boolean>;
  focusRequest?: number;
  draftValue?: string;
  draftRevision?: number;
  draftSnapshot?: ComposerDraft | null;
  onDraftValueChange?: (value: string) => ComposerDraft | void;
  onDraftAccepted?: (
    revision: number,
    submittedDraft?: ComposerDraft | null,
  ) => void | boolean | Promise<void | boolean>;
  onClose: () => void;
  onAddToChat?: (reply: string) => void;
  onOpenSideTask?: (taskId: string) => void;
};

type SideChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: number;
};

function getEventMessage(event: TaskEvent): string {
  const payload = event.payload && typeof event.payload === "object" ? event.payload : {};
  if (typeof payload.message === "string") return payload.message;
  if (typeof payload.text === "string") return payload.text;
  if (typeof payload.content === "string") return payload.content;
  return "";
}

function isForkedParentTranscriptEvent(event: TaskEvent): boolean {
  const payload = event.payload && typeof event.payload === "object" ? event.payload : undefined;
  if (!payload || Array.isArray(payload)) return false;
  return (
    typeof payload.forkedFromTaskId === "string" || typeof payload.forkedFromEventId === "string"
  );
}

function deriveMessages(events: TaskEvent[]): SideChatMessage[] {
  return events.flatMap((event) => {
    if (isForkedParentTranscriptEvent(event)) return [];
    const type = getEffectiveTaskEventType(event);
    if (type !== "user_message" && type !== "assistant_message") return [];
    const text = getEventMessage(event).trim();
    if (!text) return [];
    return [
      {
        id: event.id || event.eventId || `${event.taskId}:${event.timestamp}:${type}`,
        role: type === "user_message" ? "user" : "assistant",
        text,
        timestamp: event.timestamp,
      },
    ];
  });
}

function getTaskStatusLabel(task?: Task | null): string {
  if (!task) return "Unavailable";
  // A side chat is a branch of its parent, created pending and handed back to pending after
  // each answer: it waits for the user, not in a queue.
  if (isIdleFork(task)) return "Ready";
  switch (task.status) {
    case "executing":
    case "planning":
      return "Running";
    case "paused":
      return "Paused";
    case "blocked":
    case "interrupted":
      return "Needs input";
    case "completed":
      return "Completed";
    case "failed":
      return "Failed";
    case "cancelled":
      return "Cancelled";
    case "pending":
    case "queued":
      return "Queued";
    default:
      return task.status;
  }
}

function formatSideChatTime(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return "";
  return new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export const SideChatPanel = memo(function SideChatPanel({
  parentTask,
  sideTask,
  events,
  loading = false,
  sending = false,
  onSendMessage,
  focusRequest,
  draftValue = "",
  draftRevision = 0,
  draftSnapshot = null,
  onDraftValueChange,
  onDraftAccepted,
  onClose,
  onAddToChat,
  onOpenSideTask,
}: SideChatPanelProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const input = inputRef.current;
    if (!focusRequest || !input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, [focusRequest]);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const draftRevisionRef = useRef(draftRevision);
  const draftSnapshotRef = useRef<ComposerDraft | null>(draftSnapshot);
  if (draftSnapshotRef.current?.draftKey !== draftSnapshot?.draftKey) {
    draftRevisionRef.current = draftRevision;
    draftSnapshotRef.current = draftSnapshot;
  } else {
    draftRevisionRef.current = Math.max(draftRevisionRef.current, draftRevision);
    if (draftSnapshot && draftSnapshot.revision >= (draftSnapshotRef.current?.revision ?? -1)) {
      draftSnapshotRef.current = draftSnapshot;
    }
  }
  const messages = useMemo(() => deriveMessages(events), [events]);
  const latest = messages.at(-1);
  const lastReply = latest?.role === "assistant" ? latest : undefined;
  const sideStatus = getTaskStatusLabel(sideTask);
  const canSend = draftValue.trim().length > 0 && !sending && !!sideTask;
  const headerStatus = sideTask ? sideStatus : loading ? "Opening" : "Unavailable";

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    element.scrollTop = element.scrollHeight;
  }, [messages.length, loading, sending]);

  const submit = () => {
    const message = draftValue.trim();
    if (!message || !sideTask || sending) return;
    const submittedRevision = draftRevisionRef.current;
    const submittedDraft = draftSnapshotRef.current;
    void Promise.resolve(onSendMessage(message))
      .then(async (sent) => {
        if (sent === false || draftRevisionRef.current !== submittedRevision) return;
        const accepted = await onDraftAccepted?.(submittedRevision, submittedDraft);
        if (accepted === false) return;
        // The accepted callback owns the durable draft deletion. Its store
        // emission drives the controlled value to empty; updating it again
        // here would recreate a new empty draft row.
        if (!onDraftAccepted) onDraftValueChange?.("");
      })
      .catch(() => {
        // Keep the controlled draft intact so a failed side send is retryable.
      });
  };

  return (
    <aside className="side-chat-panel" aria-label="Side conversation">
      <header className="side-chat-header">
        <span className="side-chat-title">
          <MessagesSquare size={14} aria-hidden="true" />
          Side chat
        </span>
        <div className="side-chat-header-actions">
          {onAddToChat && (
            <button
              type="button"
              className="side-chat-add"
              title="Append the latest side reply to the main chat draft"
              disabled={loading || sending || !lastReply}
              onClick={() => lastReply && onAddToChat(lastReply.text)}
            >
              Add to chat
            </button>
          )}
          {sideTask?.id && onOpenSideTask ? (
            <button
              type="button"
              className="side-chat-icon-btn"
              onClick={() => onOpenSideTask(sideTask.id)}
              title="Open side conversation as a full thread"
              aria-label="Open side conversation as a full thread"
            >
              <Maximize2 size={15} aria-hidden="true" />
            </button>
          ) : null}
          <button
            type="button"
            className="side-chat-icon-btn"
            onClick={onClose}
            title="Close side conversation"
            aria-label="Close side conversation"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="side-chat-messages" ref={scrollRef}>
        {parentTask?.title && (
          <div
            className="side-chat-context"
            title={`${parentTask.title} · ${getTaskStatusLabel(parentTask)}`}
          >
            <MessagesSquare size={16} aria-hidden="true" />
            Context from <span>{parentTask.title}</span>
          </div>
        )}
        {loading ? (
          <div className="side-chat-empty">
            <Loader2 size={18} className="side-chat-spin" aria-hidden="true" />
            <span>Opening side conversation...</span>
          </div>
        ) : messages.length === 0 && !parentTask?.title ? (
          <div className="side-chat-empty">
            <MessagesSquare size={20} aria-hidden="true" />
            <span>Ask about this session without changing the active task.</span>
          </div>
        ) : (
          messages.map((message) => (
            <div
              key={message.id}
              className={`side-chat-message side-chat-message-${message.role}`}
              role="group"
              aria-label={`${message.role === "user" ? "You" : "Assistant"} · ${formatSideChatTime(message.timestamp)}`}
              title={formatSideChatTime(message.timestamp)}
            >
              <div className="side-chat-message-text markdown-content">
                <MarkdownRenderer>{message.text}</MarkdownRenderer>
              </div>
            </div>
          ))
        )}
        {sending ? (
          <div className="side-chat-thinking">
            <Loader2 size={15} className="side-chat-spin" aria-hidden="true" />
            <span>Thinking</span>
          </div>
        ) : null}
      </div>

      <footer className="side-chat-composer">
        <textarea
          ref={inputRef}
          value={draftValue}
          onChange={(event) => {
            const draft = onDraftValueChange?.(event.target.value);
            if (draft) {
              draftRevisionRef.current = draft.revision;
              draftSnapshotRef.current = draft;
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              submit();
            }
          }}
          placeholder="Ask anything about this session"
          aria-label="Ask a side question"
          rows={2}
          disabled={!sideTask}
        />
        <span
          role="status"
          className={`side-chat-status side-chat-status-${
            sideTask && isIdleFork(sideTask) ? "ready" : sideTask?.status || "unknown"
          }`}
        >
          {headerStatus}
        </span>
        <button
          type="button"
          className="side-chat-send"
          onClick={submit}
          disabled={!canSend}
          title="Send side question"
          aria-label="Send side question"
        >
          {sending ? (
            <Loader2 size={16} className="side-chat-spin" aria-hidden="true" />
          ) : (
            <ArrowUp size={17} aria-hidden="true" />
          )}
        </button>
      </footer>
    </aside>
  );
});
