import { useState } from "react";
import { AlarmClock, AlarmClockOff } from "lucide-react";
import { snoozeSession, useSnoozedSessions, wakeSession } from "../../state/session-snooze-store";
import { snoozeChoices, snoozeTime } from "../../utils/session-snooze";
import "./sidebar-sections.css";

/** "Snooze" in a session's "…" menu, which opens the times in place, or "Bring back now". */
export function SnoozeMenuItems({
  taskId,
  itemClassName,
  iconSize,
  waiting,
  onDone,
}: {
  taskId: string;
  itemClassName: string;
  iconSize: number;
  /** It asks for something, which a snooze would not hide. */
  waiting: boolean;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const until = useSnoozedSessions().asleep.get(taskId);
  const now = new Date();
  if (until)
    return (
      <button
        type="button"
        className={itemClassName}
        role="menuitem"
        data-menu-option="wake"
        onClick={() => {
          wakeSession(taskId);
          onDone();
        }}
      >
        <AlarmClockOff size={iconSize} aria-hidden="true" />
        <span>Bring back now</span>
      </button>
    );
  return (
    <>
      <button
        type="button"
        className={itemClassName}
        role="menuitem"
        data-menu-option="snooze"
        aria-expanded={open}
        disabled={waiting}
        title={waiting ? "This session waits for you. Answer it first." : undefined}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(!open);
        }}
      >
        <AlarmClock size={iconSize} aria-hidden="true" />
        <span>Snooze</span>
      </button>
      {open && !waiting && (
        <div role="group" aria-label="Snooze until">
          {snoozeChoices(now).map((choice) => (
            <button
              key={choice.id}
              type="button"
              className={`${itemClassName} session-snooze-time`}
              role="menuitem"
              data-snooze={choice.id}
              onClick={() => {
                snoozeSession(taskId, choice.until);
                onDone();
              }}
            >
              <span>{choice.label}</span>
              <small>{snoozeTime(choice.until, now)}</small>
            </button>
          ))}
        </div>
      )}
    </>
  );
}
