import { useCallback, useEffect, useRef, useState } from "react";
import type { QueuedTaskInput } from "../../shared/queued-task-input";
import { Clock } from "lucide-react";
import { ipcErrorMessage } from "../utils/ipc-error-message";
import { useTranslation } from "../i18n/useTranslation";
import "./queued-messages.css";

/** Render with key={taskId}: a reply from another session must never replace this draft. */
export function QueuedMessagesPanel({
  taskId,
  onChanged,
}: {
  taskId: string;
  onChanged?: () => void;
}) {
  const { language, t } = useTranslation();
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
  const editingId = edit?.item.id;
  // The Edit button that had the focus is gone once the editor opens.
  useEffect(() => {
    if (editingId) editorRef.current?.focus();
  }, [editingId]);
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
          cause instanceof Error
            ? ipcErrorMessage(cause)
            : t("notifications.queued.readErrorFallback"),
        );
      }
    }
  }, [taskId, t]);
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

  const queuedVersion = edit
    ? items.find((item) => item.id === edit.item.id && item.kind === edit.item.kind)
    : undefined;
  const editConflict = edit
    ? !queuedVersion
      ? t("notifications.queued.noLongerQueued")
      : queuedVersion.revision !== edit.item.revision || queuedVersion.message !== edit.item.message
        ? t("notifications.queued.changedWhileEditing")
        : null
    : null;

  const save = async () => {
    if (!edit || saving || editConflict || !edit.text.trim()) return;
    const submitted = edit;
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
      });
      if (!mounted.current) return;
      setEdit(null);
      onChanged?.();
      await refresh();
    } catch (cause) {
      if (mounted.current) {
        setSaveError(
          cause instanceof Error
            ? ipcErrorMessage(cause)
            : t("notifications.queued.saveErrorFallback"),
        );
        await refresh();
      }
    } finally {
      if (mounted.current) setSaving(false);
    }
  };
  const runAction = async (item: QueuedTaskInput, action: "send" | "delete") => {
    if (pendingAction || edit || item.sending || item.kind !== "follow_up") return;
    const { id } = item;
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
        await window.electronAPI.sendQueuedInputNow?.({ taskId, id });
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
    }
  };
  const actionsDisabled = Boolean(edit || pendingAction);
  if (!items.length && !edit && !readError && !saveError) return null;
  // The editor takes the place of the message it edits, unless that one changed meanwhile.
  const rows = editConflict ? items : items.filter((item) => item !== queuedVersion);
  return (
    <section
      className="queued-messages"
      aria-label={t("notifications.queued.title")}
      lang={language}
    >
      {rows.length > 0 && (
        <div className="queued-messages-list">
          {rows.map((item) => (
            <div className="queued-messages-row" key={`${item.kind}:${item.id}`}>
              <Clock aria-hidden="true" />
              <em className="queued-messages-state">
                {item.sending
                  ? "Sent, read after this step"
                  : item.waitsForTurn
                    ? t("notifications.queued.afterThisRun")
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
                  title="Your change reaches the agent before this message starts."
                  disabled={actionsDisabled}
                  onClick={() => {
                    setEdit({ item, text: item.message });
                    setSaveError(null);
                  }}
                >
                  {t("notifications.queued.edit")}
                </button>
              )}
              {!item.sending && item.canSendNow && (
                <button
                  type="button"
                  className="queued-messages-btn primary"
                  title="Give this to the agent now instead of after its work"
                  disabled={actionsDisabled}
                  onClick={() => void runAction(item, "send")}
                >
                  Send now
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
            aria-label={t("notifications.queued.editAria")}
            value={edit.text}
            disabled={saving}
            onChange={(event) => setEdit({ ...edit, text: event.target.value })}
          />
          {editConflict && !saving && (
            <div role="status">
              {editConflict} {t("notifications.queued.copyDraftHint")}
            </div>
          )}
          <div className="queued-message-edit-actions">
            <button
              type="button"
              className="queued-messages-btn"
              aria-label={t("notifications.queued.cancelEdit")}
              disabled={saving}
              onClick={() => {
                setEdit(null);
                setSaveError(null);
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="queued-messages-btn primary"
              aria-label={t("notifications.queued.save")}
              disabled={saving || Boolean(editConflict) || !edit.text.trim()}
              onClick={() => void save()}
            >
              {saving ? t("notifications.queued.saving") : "Save"}
            </button>
          </div>
        </div>
      )}
      {readError && (
        <div role="alert">
          {readError}{" "}
          <button type="button" className="queued-messages-btn" onClick={() => void refresh()}>
            {t("notifications.queued.refresh")}
          </button>
        </div>
      )}
      {/* Only while that message waits: once it started, there is nothing left to tell. */}
      {actionError && items.some((item) => item.id === actionError.id) && (
        <div role="alert">{actionError.text}</div>
      )}
      {saveError && (
        <div role="alert">
          {saveError} {edit && t("notifications.queued.draftPreserved")}
        </div>
      )}
    </section>
  );
}
