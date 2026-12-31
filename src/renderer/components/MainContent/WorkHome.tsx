import { useEffect, useState } from "react";
import {
  ArrowUpRightIcon,
  ChartBarIcon,
  ChatCircleTextIcon,
  FileTextIcon,
  FolderOpenIcon,
  PauseCircleIcon,
  ShieldCheckIcon,
} from "@phosphor-icons/react";
import {
  formatHomeSessionTime,
  type HomeSessions,
  type HomeSessionSummary,
} from "../../utils/home-sessions";
import { homeGreeting } from "../../utils/home-today";
import "./work-home.css";

export function HomeHeading({ name, returning }: { name?: string; returning: boolean }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <h1 className="work-home-heading">
      {returning || name?.trim() ? homeGreeting(now, name) : "What would you like to work on?"}
    </h1>
  );
}

// These starters are stable and editable. None requires a connection or starts a task.
const starters = [
  {
    icon: ChartBarIcon,
    title: "Analyze a spreadsheet",
    prompt:
      "Compare the periods in the attached spreadsheet. Check the totals, explain the biggest changes and make a chart I can share.",
  },
  {
    icon: FileTextIcon,
    title: "Write a brief",
    prompt:
      "Turn my notes into a one-page brief. Lead with the decision, compare the options and flag any missing evidence.\n\n",
  },
  {
    icon: FolderOpenIcon,
    title: "Organize a folder",
    prompt:
      "Look through this folder and suggest a clearer structure. Show me which files you would move or rename and wait for my approval before making changes.",
  },
];

function WaitingRow({
  row,
  onOpen,
  now,
}: {
  row: HomeSessionSummary;
  onOpen: (taskId: string) => void;
  now: number;
}) {
  const Icon =
    row.attention === "Approval needed"
      ? ShieldCheckIcon
      : row.attention === "Response needed"
        ? ChatCircleTextIcon
        : PauseCircleIcon;
  const description = [row.title, row.attention].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      className="work-home-row"
      onClick={() => onOpen(row.id)}
      title={`Open session · ${description}`}
      aria-label={`Open session · ${description}`}
    >
      <Icon aria-hidden="true" size={16} />
      <span className="work-home-title">{row.title}</span>
      <span className="work-home-state">{row.attention}</span>
      <span className="work-home-time">{formatHomeSessionTime(row.updatedAt, now)}</span>
      <ArrowUpRightIcon aria-hidden="true" size={14} className="work-home-open" />
    </button>
  );
}

/**
 * What Home shows under the message box: sessions waiting on the person, or ideas for someone
 * with no sessions yet. Otherwise nothing, since the sidebar already lists recent work.
 */
export function HomeWork({
  sessions,
  onOpen,
  onExamples,
  onDraft,
  hasToday,
  hasDraft,
}: {
  sessions: HomeSessions;
  onOpen: (taskId: string) => void;
  onExamples: () => void;
  onDraft: (prompt: string) => void;
  /** Calm already has detailed decision cards and a list of handled work. */
  hasToday: boolean;
  hasDraft: boolean;
}) {
  const [now, setNow] = useState(Date.now);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  if (hasToday) return null;
  const waiting = sessions.needsYou;
  if (waiting.length > 0) {
    return (
      <section className="work-home-waiting" aria-label="Needs you">
        <div className="work-home-section">
          <h2>Needs you</h2>
          {waiting.length > 2 && (
            <button
              type="button"
              className="work-home-link"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? "Show fewer" : "Show more"}
            </button>
          )}
        </div>
        {waiting.slice(0, expanded ? undefined : 2).map((row) => (
          <WaitingRow key={row.id} row={row} onOpen={onOpen} now={now} />
        ))}
      </section>
    );
  }
  if (sessions.hasRecent || hasDraft) return null;
  return (
    <section className="work-home-ideas" aria-label="Start with a draft">
      {starters.map(({ icon: Icon, title, prompt }) => (
        <button
          type="button"
          key={title}
          className="work-home-link work-home-starter"
          onClick={() => onDraft(prompt)}
          title={prompt}
        >
          <Icon size={14} aria-hidden="true" />
          {title}
        </button>
      ))}
      <button type="button" className="work-home-link" onClick={onExamples}>
        Browse examples
      </button>
    </section>
  );
}
