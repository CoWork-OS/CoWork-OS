import { memo, useCallback, useMemo, useState } from "react";
import { CircleAlert, Hourglass, LoaderCircle, User } from "lucide-react";
import { resolveBotMascot } from "../../shared/bot-mascots";
import { BotMascot } from "./bot-mascot/BotMascot";
import type { InFlightGroup, InFlightItem, InFlightModel, InFlightState } from "../utils/in-flight";
import { RightPanelSectionHeader } from "./RightPanelSectionHeader";
import "./in-flight.css";

const OPEN_STORAGE_KEY = "cowork:right-panel:in-flight-open";

function readOpen(): boolean {
  try {
    return window.localStorage.getItem(OPEN_STORAGE_KEY) === "true";
  } catch {
    return false;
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

/** Rows shown per group before "Show more"; the ones that need the user come first. */
const ITEMS_SHOWN = 4;

function StateGlyph({ state, detail }: { state: InFlightState; detail?: string }) {
  const label = detail ? `${STATE_LABEL[state]}: ${detail}` : STATE_LABEL[state];
  const Icon = state === "needs-you" ? CircleAlert : state === "blocked" ? Hourglass : LoaderCircle;
  return (
    <span
      className={`in-flight-state in-flight-state--${state}`}
      role="img"
      aria-label={label}
      title={label}
    >
      <Icon size={14} strokeWidth={1.75} aria-hidden="true" />
    </span>
  );
}

function InFlightRow({
  item,
  onSelectTask,
}: {
  item: InFlightItem;
  onSelectTask: (taskId: string) => void;
}) {
  return (
    <li className="in-flight-item">
      <button
        type="button"
        className={`in-flight-row in-flight-row--${item.state}`}
        onClick={() => onSelectTask(item.taskId)}
        data-task-id={item.taskId}
      >
        <StateGlyph state={item.state} detail={item.detail} />
        <span
          className="in-flight-title"
          title={item.detail ? `${item.title}\n${item.detail}` : item.title}
        >
          {item.title}
        </span>
      </button>
      {item.children.length > 0 ? (
        <ul className="in-flight-children" aria-label="Sub-agents">
          {item.children.map((child) => (
            <InFlightRow key={child.taskId} item={child} onSelectTask={onSelectTask} />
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

function GroupRows({
  items,
  onSelectTask,
}: {
  items: InFlightItem[];
  onSelectTask: (taskId: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  return (
    <>
      <ul className="in-flight-list">
        {(showAll ? items : items.slice(0, ITEMS_SHOWN)).map((item) => (
          <InFlightRow key={item.taskId} item={item} onSelectTask={onSelectTask} />
        ))}
      </ul>
      {items.length > ITEMS_SHOWN ? (
        <button
          type="button"
          className="cli-section-more"
          onClick={() => setShowAll((all) => !all)}
        >
          {showAll ? "Show less" : `Show ${items.length - ITEMS_SHOWN} more`}
        </button>
      ) : null}
    </>
  );
}

/** The groups without the open task, which the rest of the panel is about. */
export function withoutTask(model: InFlightModel, taskId: string | undefined): InFlightModel {
  if (!taskId) return model;
  const groups = model.groups
    .map((group) => {
      const items = group.items.filter((item) => item.taskId !== taskId);
      return {
        ...group,
        items,
        count: items.length,
        needsYou: items.filter((item) => item.needsYou).length,
      };
    })
    .filter((group) => group.count > 0);
  return { total: groups.reduce((sum, group) => sum + group.count, 0), groups };
}

/**
 * Every other task in motion, below what the panel says about the open one. Grouped by who is
 * doing it once a bot is involved. Hidden when nothing else is in flight; its open or closed
 * state is remembered, closed at first: the sidebar lists the same tasks.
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
  const others = useMemo(() => withoutTask(model, currentTaskId), [model, currentTaskId]);
  if (others.total === 0) return null;
  const needsYou = others.groups.reduce((sum, group) => sum + group.needsYou, 0);
  const onlyYou = others.groups.length === 1 && others.groups[0].kind === "you";
  return (
    <div className="right-panel-section cli-section in-flight-section">
      <RightPanelSectionHeader
        title="Other tasks"
        terminalTitle="OTHER TASKS"
        expanded={open}
        onToggle={toggle}
      >
        <span className="cli-section-meta">
          {needsYou > 0
            ? `${needsYou} ${needsYou === 1 ? "needs" : "need"} you`
            : `${others.total} active`}
        </span>
      </RightPanelSectionHeader>
      {open ? (
        <div className="cli-section-content in-flight-content">
          {others.groups.map((group) => (
            <section
              key={group.id}
              className="in-flight-group"
              aria-label={`${group.name}, ${group.count} in flight`}
              data-group-id={group.id}
            >
              {onlyYou ? null : (
                <div className="in-flight-group-header">
                  <GroupAvatar group={group} />
                  <span className="in-flight-group-name">{group.name}</span>
                </div>
              )}
              <GroupRows items={group.items} onSelectTask={onSelectTask} />
            </section>
          ))}
        </div>
      ) : null}
    </div>
  );
});
