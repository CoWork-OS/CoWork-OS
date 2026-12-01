import { memo, useCallback, useState } from "react";
import { ChevronDown, CircleAlert, Hourglass, LoaderCircle, User } from "lucide-react";
import { resolveBotMascot } from "../../shared/bot-mascots";
import { BotMascot } from "./bot-mascot/BotMascot";
import type { InFlightGroup, InFlightItem, InFlightModel, InFlightState } from "../utils/in-flight";
import "./in-flight.css";

const OPEN_STORAGE_KEY = "cowork:right-panel:in-flight-open";

function readOpen(): boolean {
  try {
    return window.localStorage.getItem(OPEN_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

function writeOpen(open: boolean): void {
  try {
    window.localStorage.setItem(OPEN_STORAGE_KEY, open ? "true" : "false");
  } catch {
    // Storage can be unavailable; the section still toggles for this window.
  }
}

const STATE_LABEL: Record<InFlightState, string> = {
  "needs-you": "Needs you",
  blocked: "Waiting",
  running: "Running",
};

function StateGlyph({ state }: { state: InFlightState }) {
  const Icon = state === "needs-you" ? CircleAlert : state === "blocked" ? Hourglass : LoaderCircle;
  return (
    <span
      className={`in-flight-state in-flight-state--${state}`}
      role="img"
      aria-label={STATE_LABEL[state]}
      title={STATE_LABEL[state]}
    >
      <Icon size={12} strokeWidth={2.25} aria-hidden="true" />
    </span>
  );
}

function InFlightRow({
  item,
  currentTaskId,
  onSelectTask,
  nested = false,
}: {
  item: InFlightItem;
  currentTaskId?: string;
  onSelectTask: (taskId: string) => void;
  nested?: boolean;
}) {
  const current = item.taskId === currentTaskId;
  return (
    <li className="in-flight-item">
      <button
        type="button"
        className={`in-flight-row in-flight-row--${item.state}${nested ? " in-flight-row--nested" : ""}`}
        onClick={() => onSelectTask(item.taskId)}
        aria-current={current ? "page" : undefined}
        data-task-id={item.taskId}
      >
        <StateGlyph state={item.state} />
        <span className="in-flight-text">
          <span className="in-flight-title" title={item.title}>
            {item.title}
          </span>
          {item.detail ? (
            <span className="in-flight-detail" title={item.detail}>
              {item.detail}
            </span>
          ) : null}
        </span>
      </button>
      {item.children.length > 0 ? (
        <ul className="in-flight-children" aria-label="Sub-agents">
          {item.children.map((child) => (
            <InFlightRow
              key={child.taskId}
              item={child}
              currentTaskId={currentTaskId}
              onSelectTask={onSelectTask}
              nested
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function GroupAvatar({ group }: { group: InFlightGroup }) {
  if (group.kind === "you") {
    return (
      <span className="in-flight-avatar in-flight-avatar--you" aria-hidden="true">
        <User size={11} strokeWidth={2.25} />
      </span>
    );
  }
  return (
    <span className="in-flight-avatar" aria-hidden="true">
      <BotMascot
        mascot={resolveBotMascot(group.icon)}
        size={16}
        expression={group.needsYou > 0 ? "attention" : "working"}
        animated={false}
      />
    </span>
  );
}

/**
 * Everything in motion, grouped by who is doing it, at the top of the right panel. Hidden
 * when nothing is in flight; its open or closed state is remembered.
 */
export const InFlightSection = memo(function InFlightSection({
  model,
  currentTaskId,
  onSelectTask,
}: {
  model: InFlightModel;
  currentTaskId?: string;
  onSelectTask: (taskId: string) => void;
}) {
  const [open, setOpen] = useState(readOpen);
  const toggle = useCallback(() => {
    setOpen((value) => {
      writeOpen(!value);
      return !value;
    });
  }, []);
  if (model.total === 0) return null;
  return (
    <div className="right-panel-section cli-section in-flight-section">
      <button type="button" className="cli-section-header" onClick={toggle} aria-expanded={open}>
        <span className="cli-section-prompt">&gt;</span>
        <span className="cli-section-title">
          <span className="terminal-only">IN FLIGHT</span>
          <span className="modern-only">In flight</span>
        </span>
        <span className="cli-active-context-badge in-flight-total">{model.total}</span>
        <span className="cli-section-toggle">
          <span className="terminal-only">{open ? "[-]" : "[+]"}</span>
          <span className="modern-only cli-section-chevron">
            <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
          </span>
        </span>
      </button>
      {open ? (
        <div className="cli-section-content in-flight-content">
          {model.groups.map((group) => (
            <section
              key={group.id}
              className="in-flight-group"
              aria-label={`${group.name}, ${group.count} in flight`}
              data-group-id={group.id}
            >
              <div className="in-flight-group-header">
                <GroupAvatar group={group} />
                <span className="in-flight-group-name">{group.name}</span>
                <span className="in-flight-group-count">{group.count}</span>
              </div>
              <ul className="in-flight-list">
                {group.items.map((item) => (
                  <InFlightRow
                    key={item.taskId}
                    item={item}
                    currentTaskId={currentTaskId}
                    onSelectTask={onSelectTask}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : null}
    </div>
  );
});
