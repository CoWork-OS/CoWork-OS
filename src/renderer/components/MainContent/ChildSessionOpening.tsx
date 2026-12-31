import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { splitChildSessionPrompt, type StartedFrom } from "../../../shared/child-sessions";
import type { Task } from "../../../shared/types";
import "./child-sessions.css";

/** The other session's title: undefined until it is read, null when it no longer exists. */
function useSessionTitle(taskId: string): string | null | undefined {
  const [title, setTitle] = useState<string | null>();
  useEffect(() => {
    let open = true;
    setTitle(undefined);
    const reading = window.electronAPI?.getTask?.(taskId);
    void reading
      ?.then((task: Task | null | undefined) => {
        if (open) setTitle(task ? task.title || "Session" : null);
      })
      .catch(() => undefined);
    return () => {
      open = false;
    };
  }, [taskId]);
  return title;
}

/** The first lines of the task, with "Show more" when there is more. */
function TaskText({ children }: { children: ReactNode }) {
  const textRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const node = textRef.current;
    if (!node || open) return;
    const measure = () => setCut(node.scrollHeight > node.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [children, open]);
  return (
    <>
      <div
        ref={textRef}
        className={`child-session-task-text markdown-content${open ? " open" : cut ? " cut" : ""}`}
      >
        {children}
      </div>
      {(cut || open) && (
        <button
          type="button"
          className="child-session-more"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </>
  );
}

/**
 * How a session started from another one begins: a link back, then what it was asked to do. The
 * agent of the first session wrote that, so it is a card and not a message from the person.
 */
export function ChildSessionOpening({
  startedFrom,
  title,
  prompt,
  actions,
  renderText,
  onOpenTask,
}: {
  startedFrom: StartedFrom;
  title: string;
  prompt: string;
  actions?: ReactNode;
  renderText: (text: string) => ReactNode;
  onOpenTask?: (taskId: string) => void;
}) {
  const parentTitle = useSessionTitle(startedFrom.taskId);
  const [contextOpen, setContextOpen] = useState(false);
  const contextId = useId();
  const { task, context } = splitChildSessionPrompt(prompt);
  return (
    <div className="child-session-opening">
      {parentTitle !== null && (
        <p className="child-session-origin" aria-busy={parentTitle === undefined}>
          Started from{" "}
          {onOpenTask ? (
            <button type="button" onClick={() => onOpenTask(startedFrom.taskId)}>
              {parentTitle}
            </button>
          ) : (
            <strong>{parentTitle}</strong>
          )}
        </p>
      )}
      <section className="child-session-task" aria-label="Task for this session">
        <header>
          <span className="child-session-task-kind">Task</span>
          <h3>{title}</h3>
          {actions}
        </header>
        <TaskText>{renderText(task)}</TaskText>
        {context && (
          <div className="child-session-context">
            <button
              type="button"
              aria-expanded={contextOpen}
              aria-controls={contextId}
              onClick={() => setContextOpen(!contextOpen)}
            >
              Context
              <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
            {contextOpen && (
              <div id={contextId} className="child-session-context-text markdown-content">
                {renderText(context)}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
