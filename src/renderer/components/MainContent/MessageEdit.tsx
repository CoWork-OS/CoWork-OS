import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ChevronLeft, ChevronRight, Pencil } from "lucide-react";
import {
  isPersonsMessage,
  messageRerunBlock,
  type MessageRerunPreview,
  type MessageVersions,
} from "../../../shared/message-rerun";
import { TURN_FILE_UNDO_BLOCK_TEXT, type TurnChangeSet } from "../../../shared/turn-changes";
import type { Task, TaskEvent } from "../../../shared/types";
import { hasHostMethods } from "../../host/browser-capabilities";
import {
  endMessageEdit,
  startMessageEdit,
  updateMessageEdit,
  useMessageEdit,
  type MessageEdit,
} from "../../state/message-edit-store";
import { ipcErrorMessage } from "../../utils/ipc-error-message";
import { TruncatedText } from "../TruncatedText";
import "./message-edit.css";

export interface MessageEditing {
  taskId: string;
  versions: MessageVersions[];
  /** Opens a session: another version, or the one a changed message just started. */
  onOpen: (taskId: string) => void;
  /** Stops the page from following the latest answer, which would carry the editor away. */
  onHoldView: () => void;
}

export const MessageEditingContext = createContext<MessageEditing | null>(null);

/** Whether the person wrote this message and it can be changed and run again. */
export function isEditableMessage(event: TaskEvent, taskId: string): boolean {
  const payload = event.payload as Record<string, unknown> | undefined;
  return (
    Boolean(event.id) &&
    event.taskId === taskId &&
    isPersonsMessage(payload) &&
    (payload?.deliveryStatus ?? payload?.status) !== "queued"
  );
}

/**
 * Editing for the open session, or null where it isn't possible: in the browser app, a guest's
 * window, a session on another device, a replay, and sessions whose messages can't run again.
 */
export function useMessageEditing(
  task: Task | null | undefined,
  options: {
    enabled: boolean;
    /** Changes when a message is added, which is when a new session learns its own version. */
    revision: number;
    onOpen?: (taskId: string) => void;
    onChanged?: () => unknown;
    onHoldView: () => void;
  },
): MessageEditing | null {
  const { enabled, revision, onOpen, onChanged, onHoldView } = options;
  const [loaded, setLoaded] = useState<{ taskId: string; versions: MessageVersions[] } | null>(
    null,
  );
  const taskId = task?.id;
  const available =
    enabled &&
    Boolean(task && onOpen && messageRerunBlock(task) === null) &&
    hasHostMethods("previewMessageRerun", "rerunMessage", "listMessageVersions") &&
    typeof window.electronAPI?.listMessageVersions === "function";

  useEffect(() => {
    if (!available || !taskId) return;
    let current = true;
    // Refused in a guest's window, which then shows no way to edit.
    Promise.resolve(window.electronAPI.listMessageVersions(taskId))
      .then((versions) => {
        if (current) setLoaded({ taskId, versions: Array.isArray(versions) ? versions : [] });
      })
      .catch(() => current && setLoaded(null));
    return () => {
      current = false;
    };
  }, [available, taskId, revision]);

  const versions = available && loaded?.taskId === taskId ? loaded?.versions : undefined;
  return useMemo(
    () =>
      versions && taskId && onOpen
        ? {
            taskId,
            versions,
            onHoldView,
            onOpen: (id: string) => {
              void Promise.resolve(onChanged?.()).finally(() => onOpen(id));
            },
          }
        : null,
    [versions, taskId, onOpen, onChanged, onHoldView],
  );
}

export function MessageEditButton({ messageId, text }: { messageId: string; text: string }) {
  const editing = useContext(MessageEditingContext);
  if (!editing) return null;
  return (
    <button
      type="button"
      className="message-action-btn message-edit-btn"
      onClick={() => startMessageEdit(editing.taskId, messageId, text)}
      title="Edit and run again"
      aria-label="Edit and run again"
    >
      <Pencil size={15} strokeWidth={1.75} aria-hidden="true" />
    </button>
  );
}

/** Shows the message, or the editor in its place, and the way to its other versions. */
export function EditableMessage({
  messageId,
  text,
  children,
}: {
  messageId: string;
  /** The message as it shows, which is what the person edits. */
  text: string;
  children: ReactNode;
}) {
  const editing = useContext(MessageEditingContext);
  const edit = useMessageEdit(editing?.taskId, messageId);
  if (!editing) return children;
  if (edit) return <MessageEditor edit={edit} shownText={text} {...editing} />;
  const taskIds = editing.versions.find((group) => group.messageIds.includes(messageId))?.taskIds;
  const index = taskIds?.indexOf(editing.taskId) ?? -1;
  return (
    <>
      {children}
      {taskIds && index >= 0 && (
        <div className="message-versions" role="group" aria-label="Versions of this message">
          <button
            type="button"
            className="message-action-btn"
            aria-label="Previous version"
            title="Previous version"
            disabled={index === 0}
            onClick={() => editing.onOpen(taskIds[index - 1]!)}
          >
            <ChevronLeft size={14} aria-hidden="true" />
          </button>
          <span className="message-versions-count">
            {index + 1} / {taskIds.length}
          </span>
          <button
            type="button"
            className="message-action-btn"
            aria-label="Next version"
            title="Next version"
            disabled={index === taskIds.length - 1}
            onClick={() => editing.onOpen(taskIds[index + 1]!)}
          >
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );
}

const files = (count: number) => (count === 1 ? "1 file" : `${count} files`);

/** What running again does, in the order it happens. */
export function describeRerun(preview: MessageRerunPreview): string[] {
  const lines = [
    `${preview.working ? "Stops this session, then runs" : "Runs"} in a new session${
      preview.branch ? " on a new branch, from the last commit before this message" : ""
    }. This one is kept.`,
  ];
  const uncommitted = preview.branch?.uncommittedFiles ?? 0;
  if (uncommitted > 0)
    lines.push(
      `${files(uncommitted)} with uncommitted changes ${uncommitted === 1 ? "stays" : "stay"} on this session's branch.`,
    );
  if (preview.missingPictures.length > 0)
    lines.push(
      `Not sent again, because it is no longer on disk: ${preview.missingPictures.join(", ")}.`,
    );
  return lines;
}

/** Why files changed since the message can't be put back, naming the first one, or null. */
export function describeKeptFiles(changes: TurnChangeSet): string | null {
  const blocked = changes.files.filter((file) => file.blocked);
  const first = blocked[0];
  if (!first) return null;
  const name = first.displayPath.split(/[\\/]/).pop() || first.displayPath;
  const reason =
    first.blocked === "changed_since"
      ? "has other changes too"
      : TURN_FILE_UNDO_BLOCK_TEXT[first.blocked!];
  const more = blocked.length > 1 ? `, and ${blocked.length - 1} more can't be put back` : "";
  return `${files(changes.files.length)} changed since this message ${
    changes.files.length === 1 ? "stays as it is" : "stay as they are"
  }: ${name} ${reason}${more}.`;
}

function MessageEditor({
  edit,
  shownText,
  onOpen,
  onHoldView,
}: {
  edit: MessageEdit;
  shownText: string;
} & Pick<MessageEditing, "onOpen" | "onHoldView">) {
  const { taskId, messageId } = edit;
  const [preview, setPreview] = useState<MessageRerunPreview | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const noteId = useId();

  useEffect(() => {
    const field = fieldRef.current;
    onHoldView();
    field?.focus({ preventScroll: true });
    field?.setSelectionRange(field.value.length, field.value.length);
  }, [onHoldView]);

  // It is taller than the message it replaces, and grows when the note and the files come in.
  useEffect(() => {
    formRef.current?.scrollIntoView({ block: "nearest" });
  }, [preview, filesOpen]);

  useEffect(() => {
    let current = true;
    window.electronAPI
      .previewMessageRerun({ taskId, messageId })
      .then((next) => current && setPreview(next))
      .catch(
        (error) =>
          current &&
          updateMessageEdit(
            { taskId, messageId },
            { error: ipcErrorMessage(error) || "This message can't be edited." },
          ),
      );
    return () => {
      current = false;
    };
  }, [taskId, messageId]);

  const changes = preview?.changes;
  const kept = changes ? describeKeptFiles(changes) : null;
  const ready = Boolean(preview && edit.text.trim() && !edit.sending);
  const close = () => {
    if (!edit.sending) endMessageEdit(edit);
  };
  const run = async () => {
    if (!ready) return;
    updateMessageEdit(edit, { sending: true, error: null });
    try {
      const task = await window.electronAPI.rerunMessage({
        taskId,
        messageId,
        shownText,
        text: edit.text,
        ...(changes?.canUndo && edit.undoFiles ? { undoFiles: true } : {}),
      });
      endMessageEdit(edit);
      onOpen(task.id);
    } catch (error) {
      updateMessageEdit(edit, {
        sending: false,
        error: ipcErrorMessage(error) || "Couldn't run this message again. Try once more.",
      });
    }
  };

  return (
    <form
      ref={formRef}
      className="message-editor"
      aria-label="Edit message"
      onSubmit={(event) => {
        event.preventDefault();
        void run();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      <textarea
        ref={fieldRef}
        className="message-editor-text"
        aria-label="Message"
        aria-describedby={noteId}
        rows={2}
        value={edit.text}
        readOnly={edit.sending}
        onChange={(event) => updateMessageEdit(edit, { text: event.target.value })}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          void run();
        }}
      />
      <div className="message-editor-note" id={noteId}>
        {preview ? describeRerun(preview).map((line) => <p key={line}>{line}</p>) : <p>&nbsp;</p>}
        {kept && <p>{kept}</p>}
      </div>
      {changes && !kept && (
        <div className="message-editor-files">
          <label>
            <input
              type="checkbox"
              checked={edit.undoFiles}
              disabled={edit.sending}
              onChange={(event) => updateMessageEdit(edit, { undoFiles: event.target.checked })}
            />
            Put back {files(changes.files.length)} changed since this message
          </label>
          <button
            type="button"
            className="message-editor-link"
            aria-expanded={filesOpen}
            onClick={() => setFilesOpen(!filesOpen)}
          >
            {filesOpen ? "Hide" : "Show"}
          </button>
          {filesOpen && (
            <ul className="turn-undo-files">
              {changes.files.map((file) => (
                <li key={file.path} className="turn-undo-file" title={file.path}>
                  <TruncatedText
                    className="turn-undo-file-name"
                    mode="start"
                    text={file.displayPath}
                  />
                  <span className="turn-undo-file-meta">
                    {file.kind === "created"
                      ? "moves to the Trash"
                      : file.kind === "deleted"
                        ? "comes back"
                        : "goes back"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {edit.error && (
        <p className="message-editor-error" role="alert">
          {edit.error}
        </p>
      )}
      <div className="message-editor-actions">
        <button
          type="button"
          className="message-editor-cancel"
          onClick={close}
          disabled={edit.sending}
        >
          Cancel
        </button>
        <button type="submit" className="message-editor-run" disabled={!ready}>
          {edit.sending ? "Starting…" : "Run again"}
        </button>
      </div>
    </form>
  );
}
