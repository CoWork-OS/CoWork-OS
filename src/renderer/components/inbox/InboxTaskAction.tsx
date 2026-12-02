import { ArrowUpRight, ClipboardPlus } from "lucide-react";
import type { MailboxThreadTaskLink } from "../../../shared/mailbox";
import type { MailboxThreadTaskNotice } from "../../hooks/useMailboxThreadTask";

/**
 * Create task on the open message. Once the message has a session it becomes Open task, and
 * a quiet status beside it says whether the click started one or found the existing one.
 */
export function InboxTaskAction({
  link,
  notice,
  pending,
  disabled,
  onCreate,
  onOpen,
}: {
  link: MailboxThreadTaskLink | null;
  notice: MailboxThreadTaskNotice | null;
  pending: boolean;
  disabled?: boolean;
  onCreate: () => void;
  onOpen: (taskId: string) => void;
}) {
  return (
    <>
      {notice && (
        <span
          className="ibx-task-status ibx-hide-narrow"
          role="status"
          data-task-notice={notice.kind}
        >
          {notice.kind === "created" ? "Task started" : "This email already has a task"}
          <button
            type="button"
            className="ibx-link-btn"
            onClick={() => onOpen(notice.taskId)}
            title={notice.taskTitle}
          >
            Open
          </button>
        </span>
      )}
      {link ? (
        <button
          type="button"
          className="ibx-btn ibx-btn--ghost ibx-toolbar-task"
          onClick={() => onOpen(link.taskId)}
          title={`Open the task for this email: ${link.taskTitle}`}
          data-task-id={link.taskId}
        >
          <ArrowUpRight size={13} />
          <span className="ibx-draft-label">Open task</span>
        </button>
      ) : (
        <button
          type="button"
          className="ibx-btn ibx-btn--ghost ibx-toolbar-task"
          onClick={onCreate}
          disabled={disabled || pending}
          title="Start a task for this email. The email goes along as quoted material, not as instructions."
          aria-label="Create task"
        >
          <ClipboardPlus size={13} />
          <span className="ibx-draft-label">{pending ? "Starting…" : "Create task"}</span>
        </button>
      )}
    </>
  );
}
