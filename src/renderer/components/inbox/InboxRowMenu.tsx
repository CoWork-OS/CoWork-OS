import { CheckSquare, ClipboardPlus, Clock, MoreHorizontal, Undo2 } from "lucide-react";
import type { MailboxTriageTab } from "../../../shared/mailbox";
import { useTranslation } from "../../i18n/useTranslation";
import { MenuItem, Popover } from "./InboxMenu";

export type InboxRowMove = "later" | "archived" | "primary";

/** A thread row's menu: Create task and the triage moves for the tab it is in. */
export function InboxRowMenu({
  tab,
  disabled,
  onCreateTask,
  onMove,
}: {
  /** The tab the row is listed under; undefined outside the Inbox view. */
  tab?: MailboxTriageTab;
  disabled?: boolean;
  /** Left out where sessions can't be started from a message (the browser app). */
  onCreateTask?: () => void;
  onMove: (move: InboxRowMove) => void;
}) {
  const { t, language } = useTranslation();
  return (
    // The row opens its thread on click; nothing in this menu should do that.
    <div
      className="ibx-row-menu"
      role="presentation"
      lang={language}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <Popover
        trigger={({ open, toggle }) => (
          <button
            type="button"
            className={["ibx-row-menu-btn", open ? "is-open" : ""].filter(Boolean).join(" ")}
            onClick={toggle}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={t("inbox.row.threadActions")}
            title={t("inbox.row.threadActions")}
          >
            <MoreHorizontal size={14} />
          </button>
        )}
      >
        {(close) => {
          const pick = (run: () => void) => () => {
            close();
            run();
          };
          return (
            <div className="ibx-pop-section" role="menu">
              {onCreateTask && (
                <MenuItem
                  label={t("inbox.row.createTask")}
                  icon={<ClipboardPlus size={14} />}
                  disabled={disabled}
                  onSelect={pick(onCreateTask)}
                />
              )}
              {tab === "primary" && (
                <MenuItem
                  label={t("inbox.row.snoozeTomorrow")}
                  icon={<Clock size={14} />}
                  disabled={disabled}
                  onSelect={pick(() => onMove("later"))}
                />
              )}
              {(tab === "primary" || tab === "later") && (
                <MenuItem
                  label={t("inbox.row.markDone")}
                  icon={<CheckSquare size={14} />}
                  disabled={disabled}
                  onSelect={pick(() => onMove("archived"))}
                />
              )}
              {(tab === "later" || tab === "archived") && (
                <MenuItem
                  label={t("inbox.row.moveToPrimary")}
                  icon={<Undo2 size={14} />}
                  disabled={disabled}
                  onSelect={pick(() => onMove("primary"))}
                />
              )}
            </div>
          );
        }}
      </Popover>
    </div>
  );
}
