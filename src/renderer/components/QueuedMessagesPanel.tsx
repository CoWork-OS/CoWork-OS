import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { QUEUED_EDIT_RENEW_MS, type QueuedTaskInput } from "../../shared/queued-task-input";
import { Clock } from "lucide-react";
import { ipcErrorMessage } from "../utils/ipc-error-message";
import "./queued-messages.css";

export interface QueuedMessagesControl {
  editLatest: () => boolean;
}

/** Render with key={taskId}: a reply from another session must never replace this draft. */
export function QueuedMessagesPanel({
  taskId,
  onChanged,
  onVisibleFollowUps,
  onFocusComposer,
  ref,
}: {
  taskId: string;
  onChanged?: () => void;
  onVisibleFollowUps?: (visible: { taskId: string; ids: ReadonlySet<string> } | undefined) => void;
  onFocusComposer?: () => void;
  ref?: Ref<QueuedMessagesControl>;
}) {
  const [items, setItems] = useState<QueuedTaskInput[]>([]);
  const [edit, setEdit] = useState<{ item: QueuedTaskInput; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [pendingAction, setPendingAction] = useState<{
    id: string;
    action: "send" | "delete";
  } | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ id: string; text: string } | null>(null);
  const generation = useRef(0);
  const mounted = useRef(true);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const writing = useRef(false);
  const editButtons = useRef(new Map<string, HTMLButtonElement>());
  const returnToEdit = useRef<string | null>(null);
  const mac = window.electronAPI?.getPlatform?.() === "darwin";
  const editingId = edit?.item.id;
  const editingKind = edit?.item.kind;
  const [held, setHeld] = useState(false);
  const openEditor = useRef<string | undefined>(undefined);
  const lastEditableId = items.filter((item) => !item.sending).at(-1)?.id;
  useImperativeHandle(
    ref,
    () => ({
      editLatest() {
        if (editorRef.current) {
          editorRef.current.focus();
          return true;
        }
        const button = lastEditableId && editButtons.current.get(lastEditableId);
        if (!button || button.disabled) return false;
        button.click();
        return true;
      },
    }),
    [lastEditableId],
  );
  // The transcript stays authoritative until the queue has actually loaded in this pane.
  useEffect(() => {
    const ids = new Set(items.filter((item) => item.kind === "follow_up").map((item) => item.id));
    onVisibleFollowUps?.(!readError && ids.size ? { taskId, ids } : undefined);
    return () => onVisibleFollowUps?.(undefined);
  }, [items, onVisibleFollowUps, readError, taskId]);

  // The Edit button that had the focus is gone once the editor opens.
  useEffect(() => {
    if (editingId) editorRef.current?.focus();
    else if (!saving && !pendingAction && returnToEdit.current) {
      const button =
        editButtons.current.get(returnToEdit.current) ??
        (lastEditableId && editButtons.current.get(lastEditableId));
      returnToEdit.current = null;
      if (
        document.activeElement !== document.body &&
        !document.activeElement?.closest(".queued-messages")
      )
        return;
      if (button) button.focus();
      else onFocusComposer?.();
    }
  }, [editingId, lastEditableId, onFocusComposer, pendingAction, saving]);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    try {
      const next = await window.electronAPI.getQueuedTaskInputs(taskId);
      if (mounted.current && request === generation.current) {
        setItems(next);
        setReadError(null);
      }
    } catch (cause) {
      if (mounted.current && request === generation.current) {
        setReadError(
          cause instanceof Error ? ipcErrorMessage(cause) : "Unable to read queued messages.",
        );
      }
    }
  }, [taskId]);
  useEffect(() => {
    mounted.current = true;
    void refresh();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = window.electronAPI.onTaskEvent((event) => {
      if (event.taskId !== taskId || timer) return;
      if (
        ![
          "user_message",
          "agent_follow_up_scheduled",
          "agent_follow_up_started",
          "task_created",
          "task_queued",
          "task_dequeued",
          "task_status",
          "task_completed",
          "task_cancelled",
          "task_interrupted",
        ].includes(event.legacyType || event.payload?.legacyType || event.type) &&
        !event.payload?.queuedInputUpdated
      )
        return;
      timer = setTimeout(() => {
        timer = undefined;
        void refresh();
      }, 150);
    });
    return () => {
      mounted.current = false;
      generation.current++;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [taskId, refresh]);

  // The queue must not send the old text while the new one is being written.
  useEffect(() => {
    const request = window.electronAPI.holdQueuedTaskInput;
    if (!editingId || !editingKind || !request) return;
    const editId = crypto.randomUUID();
    openEditor.current = editId;
    const send = (hold: boolean) =>
      request({ taskId, id: editingId, kind: editingKind, editId, hold });
    let open = true;
    const hold = () =>
      send(true).then(
        () => {
          if (open) setHeld(true);
        },
        () => {
          // It started first, or this host cannot hold it. The fresh queue tells which.
          if (!open) return;
          setHeld(false);
          void refresh();
        },
      );
    // One after the other: a hold that arrives after its release would stop the queue.
    let last = hold();
    const renewal = setInterval(() => {
      last = last.then(hold);
    }, QUEUED_EDIT_RENEW_MS);
    return () => {
      open = false;
      clearInterval(renewal);
      openEditor.current = undefined;
      setHeld(false);
      void last
        .then(() => send(false))
        .then(() => (mounted.current ? refresh() : undefined))
        .catch(() => undefined);
    };
  }, [editingId, editingKind, refresh, taskId]);

  const queuedVersion = edit
    ? items.find((item) => item.id === edit.item.id && item.kind === edit.item.kind)
    : undefined;
  const editConflict = edit
    ? !queuedVersion
      ? "This message is no longer queued."
      : queuedVersion.revision !== edit.item.revision || queuedVersion.message !== edit.item.message
        ? "This queued message changed while you were editing."
        : null
    : null;

  const cancelEdit = () => {
    if (writing.current) return;
    setEdit(null);
    setSaveError(null);
  };
  const save = async () => {
    if (!edit || writing.current || editConflict || !edit.text.trim()) return;
    const submitted = edit;
    writing.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      await window.electronAPI.editQueuedTaskInput({
        taskId,
        id: submitted.item.id,
        kind: submitted.item.kind,
        expectedMessage: submitted.item.message,
        expectedRevision: submitted.item.revision,
        message: submitted.text,
        ...(openEditor.current ? { editId: openEditor.current } : {}),
      });
      if (!mounted.current) return;
      setEdit(null);
      onChanged?.();
      await refresh();
    } catch (cause) {
      if (mounted.current) {
        setSaveError(
          cause instanceof Error ? ipcErrorMessage(cause) : "Unable to save this queued message.",
        );
        await refresh();
      }
    } finally {
      writing.current = false;
      if (mounted.current) setSaving(false);
    }
  };
  const runAction = async (item: QueuedTaskInput, action: "send" | "delete") => {
    if (writing.current || edit || item.sending || item.kind !== "follow_up") return;
    if (
      action === "send" &&
      (!(item.canSendNow || item.canSteerNext) || !window.electronAPI.sendQueuedInputNow)
    )
      return;
    const { id } = item;
    writing.current = true;
    returnToEdit.current = id;
    setPendingAction({ id, action });
    setActionError(null);
    try {
      if (action === "delete") {
        await window.electronAPI.deleteQueuedTaskInput({
          taskId,
          id,
          kind: item.kind,
          expectedMessage: item.message,
          expectedRevision: item.revision,
        });
        if (!mounted.current) return;
        setItems((current) => current.filter((entry) => entry.id !== id));
        onChanged?.();
      } else {
        await window.electronAPI.sendQueuedInputNow?.({
          taskId,
          id,
          expectedRevision: item.revision,
          ...(item.canSteerNext ? { delivery: "next_step" as const } : {}),
        });
        if (mounted.current) onChanged?.();
      }
    } catch (cause) {
      if (mounted.current) {
        const fallback =
          action === "delete"
            ? "Unable to delete this queued message."
            : "Unable to send this message now.";
        setActionError({ id, text: cause instanceof Error ? ipcErrorMessage(cause) : fallback });
      }
    } finally {
      if (mounted.current) {
        await refresh();
        if (mounted.current) setPendingAction(null);
      }
      writing.current = false;
    }
  };
  const actionsDisabled = Boolean(edit || pendingAction || saving);
  if (!items.length && !edit && !readError && !saveError) return null;
  // The editor takes the place of the message it edits, unless that one changed meanwhile.
  const rows = editConflict ? items : items.filter((item) => item !== queuedVersion);
  return (
    <section
      className="queued-messages"
      aria-label="Queued messages"
      onKeyDown={(event) => {
        if (
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          edit ||
          event.altKey ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey
        )
          return;
        if (event.key !== "Escape" && event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        const row = (event.target as Element).closest<HTMLElement>(".queued-messages-row");
        if (!row) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Escape") return onFocusComposer?.();
        const editable = rows.filter((item) => !item.sending);
        const index = editable.findIndex((item) => item.id === row.dataset.messageId);
        const next = editable[index + (event.key === "ArrowUp" ? -1 : 1)];
        if (next) editButtons.current.get(next.id)?.focus();
        else if (event.key === "ArrowDown") onFocusComposer?.();
      }}
    >
      {rows.length > 0 && (
        <div className="queued-messages-list">
          {rows.map((item) => (
            <div
              className="queued-messages-row"
              data-message-id={item.id}
              key={`${item.kind}:${item.id}`}
              role="group"
              aria-label={`Queued message · ${item.message.slice(0, 100)}`}
            >
              <Clock aria-hidden="true" />
              <em className="queued-messages-state">
                {item.sending
                  ? "Sent, read after this step"
                  : item.waitsForTurn
                    ? "After this run"
                    : item.steers
                      ? "At the next step"
                      : "Queued"}
              </em>
              <span className="queued-messages-text" title={item.message}>
                {item.message}
              </span>
              {!item.sending && item.kind === "follow_up" && (
                <button
                  type="button"
                  className="queued-messages-btn"
                  title="Delete this queued message"
                  disabled={actionsDisabled}
                  onClick={() => void runAction(item, "delete")}
                >
                  {pendingAction?.id === item.id && pendingAction.action === "delete"
                    ? "Deleting…"
                    : "Delete"}
                </button>
              )}
              {!item.sending && (
                <button
                  type="button"
                  className="queued-messages-btn"
                  title={
                    item.id === lastEditableId
                      ? "Press ↑ in an empty message box to edit this. Esc cancels the edit."
                      : "Edit this waiting message. Use ↑ and ↓ to move between messages."
                  }
                  aria-keyshortcuts={item.id === lastEditableId ? "ArrowUp" : undefined}
                  ref={(button) => {
                    if (button) editButtons.current.set(item.id, button);
                    else editButtons.current.delete(item.id);
                  }}
                  disabled={actionsDisabled}
                  onClick={() => {
                    returnToEdit.current = item.id;
                    setEdit({ item, text: item.message });
                    setSaveError(null);
                  }}
                >
                  {item.id === lastEditableId && <kbd aria-hidden="true">↑</kbd>}Edit
                </button>
              )}
              {!item.sending &&
                item.kind === "follow_up" &&
                (item.canSendNow || item.canSteerNext) &&
                typeof window.electronAPI.sendQueuedInputNow === "function" && (
                  <button
                    type="button"
                    className="queued-messages-btn primary"
                    title={
                      item.canSteerNext
                        ? "Use this at the next step. The current request will finish first."
                        : "Give this to the agent now instead of after its work"
                    }
                    disabled={actionsDisabled}
                    onClick={() => void runAction(item, "send")}
                  >
                    {pendingAction?.id === item.id && pendingAction.action === "send"
                      ? "Sending…"
                      : item.canSteerNext
                        ? "Steer next step"
                        : "Send now"}
                  </button>
                )}
            </div>
          ))}
        </div>
      )}
      {edit && (
        <div className="queued-message-edit">
          <textarea
            ref={editorRef}
            aria-label="Edit queued message"
            value={edit.text}
            disabled={saving}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                cancelEdit();
              } else if (
                event.key === "Enter" &&
                (mac ? event.metaKey : event.ctrlKey) &&
                !event.shiftKey &&
                !event.altKey
              ) {
                event.preventDefault();
                event.stopPropagation();
                void save();
              }
            }}
            onChange={(event) => setEdit({ ...edit, text: event.target.value })}
          />
          {editConflict && !saving && (
            <div role="status">{editConflict} Copy your draft before closing this editor.</div>
          )}
          <div className="queued-message-edit-actions">
            <span>
              {held && !editConflict && "Not sent while you edit · "}
              {mac ? "⌘↵" : "Ctrl+Enter"} to save · Esc to cancel
            </span>
            <button
              type="button"
              className="queued-messages-btn"
              aria-label="Cancel edit"
              aria-keyshortcuts="Escape"
              disabled={saving}
              onClick={cancelEdit}
            >
              Cancel
            </button>
            <button
              type="button"
              className="queued-messages-btn primary"
              aria-label="Save queued message"
              aria-keyshortcuts={mac ? "Meta+Enter" : "Control+Enter"}
              disabled={saving || Boolean(editConflict) || !edit.text.trim()}
              onClick={() => void save()}
            >
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      )}
      {readError && (
        <div role="alert">
          {readError}{" "}
          <button type="button" className="queued-messages-btn" onClick={() => void refresh()}>
            Refresh queue
          </button>
        </div>
      )}
      {/* Only while that message waits: once it started, there is nothing left to tell. */}
      {actionError && items.some((item) => item.id === actionError.id) && (
        <div role="alert">{actionError.text}</div>
      )}
      {saveError && (
        <div role="alert">
          {saveError} {edit && "Your draft is preserved here."}
        </div>
      )}
    </section>
  );
}
