import { ArrowUpRight, ClipboardPlus } from "lucide-react";
import type { MailboxThreadTaskLink } from "../../../shared/mailbox";
import { useTranslation } from "../../i18n/useTranslation";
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
  const { t, language } = useTranslation();
  return (
    <>
      {notice && (
        <span
          className="ibx-task-status ibx-hide-narrow"
          role="status"
          lang={language}
          data-task-notice={notice.kind}
        >
          {notice.kind === "created" ? t("inbox.task.started") : t("inbox.task.alreadyHas")}
          <button
            type="button"
            className="ibx-link-btn"
            onClick={() => onOpen(notice.taskId)}
            title={notice.taskTitle}
          >
            {t("inbox.task.open")}
          </button>
        </span>
      )}
      {link ? (
        <button
          type="button"
          className="ibx-btn ibx-btn--ghost ibx-toolbar-task"
          lang={language}
          onClick={() => onOpen(link.taskId)}
          title={t("inbox.task.openTitle", { title: link.taskTitle })}
          data-task-id={link.taskId}
        >
          <ArrowUpRight size={13} />
          <span className="ibx-draft-label">{t("inbox.task.openTask")}</span>
        </button>
      ) : (
        <button
          type="button"
          className="ibx-btn ibx-btn--ghost ibx-toolbar-task"
          lang={language}
          onClick={onCreate}
          disabled={disabled || pending}
          title={t("inbox.task.createHint")}
          aria-label={t("inbox.row.createTask")}
        >
          <ClipboardPlus size={13} />
          <span className="ibx-draft-label">
            {pending ? t("inbox.task.starting") : t("inbox.row.createTask")}
          </span>
        </button>
      )}
    </>
  );
}
