import { CheckSquare, ClipboardPlus, Clock, MoreHorizontal, Undo2 } from "lucide-react";
import type { MailboxTriageTab } from "../../../shared/mailbox";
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
  return (
    // The row opens its thread on click; nothing in this menu should do that.
    <div
      className="ibx-row-menu"
      role="presentation"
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
            aria-label="Thread actions"
            title="Thread actions"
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
                  label="Create task"
                  icon={<ClipboardPlus size={14} />}
                  disabled={disabled}
                  onSelect={pick(onCreateTask)}
                />
              )}
              {tab === "primary" && (
                <MenuItem
                  label="Snooze until tomorrow"
                  icon={<Clock size={14} />}
                  disabled={disabled}
                  onSelect={pick(() => onMove("later"))}
                />
              )}
              {(tab === "primary" || tab === "later") && (
                <MenuItem
                  label="Mark done"
                  icon={<CheckSquare size={14} />}
                  disabled={disabled}
                  onSelect={pick(() => onMove("archived"))}
                />
              )}
              {(tab === "later" || tab === "archived") && (
                <MenuItem
                  label="Move to Primary"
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
