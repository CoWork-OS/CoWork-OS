import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

/** Keep optional answer actions beside their turn. The native controls and
 * their confirmation menus keep their own activation and focus behavior. */
export function AnswerTools({ children, retry }: { children: ReactNode; retry: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const controls = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const group = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (expanded) group.current?.scrollIntoView({ block: "nearest" });
  }, [expanded]);
  function close() {
    setExpanded(false);
    opener.current?.focus();
  }
  return (
    <>
      <button
        ref={opener}
        type="button"
        className="message-action-btn message-tools-toggle"
        aria-label="More answer actions"
        title={retry ? "Retry this answer or give feedback" : "Give feedback on this answer"}
        aria-expanded={expanded}
        aria-controls={controls}
        onClick={() => setExpanded((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && expanded) {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}
      >
        More <ChevronDown size={13} aria-hidden="true" />
      </button>
      <div
        id={controls}
        ref={group}
        hidden={!expanded}
        role="group"
        aria-label="Answer actions"
        className="message-answer-tools"
        onKeyDown={(event) => {
          if (
            event.defaultPrevented ||
            event.key !== "Escape" ||
            event.currentTarget.querySelector('[role="menu"]')
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          close();
        }}
      >
        {children}
      </div>
    </>
  );
}
