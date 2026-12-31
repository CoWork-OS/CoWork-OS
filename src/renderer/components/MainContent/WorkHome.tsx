import { useEffect, useState } from "react";
import {
  ArrowUpLeftIcon,
  ArrowUpRightIcon,
  CaretRightIcon,
  ChartBarIcon,
  ChatCircleTextIcon,
  ClockCounterClockwiseIcon,
  FileTextIcon,
  FolderOpenIcon,
  PauseCircleIcon,
  PlayCircleIcon,
  ShieldCheckIcon,
} from "@phosphor-icons/react";
import {
  formatHomeSessionTime,
  type HomeSessions,
  type HomeSessionSummary,
  type HomeWorkRow,
} from "../../utils/home-sessions";
import { formatHomeDate, homeGreeting } from "../../utils/home-today";
import "./work-home.css";

export function HomeHeading({ name, returning }: { name?: string; returning: boolean }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <header className="work-home-heading">
      <span className="work-home-mark" aria-hidden="true" />
      <div>
        <p>{formatHomeDate(now)}</p>
        <h1>
          {returning || name?.trim() ? homeGreeting(now, name) : "What would you like to work on?"}
        </h1>
      </div>
    </header>
  );
}

// These starters are stable and editable. None requires a connection or starts a task.
const starters = [
  {
    icon: ChartBarIcon,
    title: "Analyze a spreadsheet",
    detail: "Find changes and explain what drove them",
    prompt:
      "Compare the periods in the attached spreadsheet. Check the totals, explain the biggest changes and make a chart I can share.",
  },
  {
    icon: FileTextIcon,
    title: "Write a brief",
    detail: "Turn rough notes into a decision",
    prompt:
      "Turn my notes into a one-page brief. Lead with the decision, compare the options and flag any missing evidence.\n\n",
  },
  {
    icon: FolderOpenIcon,
    title: "Organize a folder",
    detail: "Review a plan before anything moves",
    prompt:
      "Look through this folder and suggest a clearer structure. Show me which files you would move or rename and wait for my approval before making changes.",
  },
];

function WorkRow({
  row,
  onOpen,
  now,
}: {
  row: HomeWorkRow | HomeSessionSummary;
  onOpen: (taskId: string) => void;
  now: number;
}) {
  const recent = "state" in row ? row : null;
  const Icon = recent
    ? recent.state === "active"
      ? PlayCircleIcon
      : recent.file
        ? FileTextIcon
        : ClockCounterClockwiseIcon
    : row.attention === "Approval needed"
      ? ShieldCheckIcon
      : row.attention === "Response needed"
        ? ChatCircleTextIcon
        : PauseCircleIcon;
  const label =
    recent?.state === "finished"
      ? (recent.file ?? recent.folder)
      : (recent?.label ?? row.attention);
  const description = [row.title, recent?.folder, recent?.file, recent?.label ?? row.attention]
    .filter(Boolean)
    .join(" · ");
  return (
    <button
      type="button"
      className="work-home-row"
      data-state={recent?.state ?? "waiting"}
      onClick={() => onOpen(row.id)}
      title={`Open session · ${description}`}
      aria-label={`Open session · ${description}`}
    >
      <Icon aria-hidden="true" size={19} />
      <span className="work-home-title">{row.title}</span>
      <span className="work-home-state">{label}</span>
      <span className="work-home-time">{formatHomeSessionTime(row.updatedAt, now)}</span>
      <ArrowUpRightIcon aria-hidden="true" size={15} className="work-home-open" />
    </button>
  );
}

const RECENT_OPEN_KEY = "cowork.home.recentWorkOpen";

function readRecentOpen(): boolean {
  try {
    return window.localStorage.getItem(RECENT_OPEN_KEY) === "true";
  } catch {
    return false;
  }
}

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
  // The sidebar lists the same sessions, so Home keeps them folded until asked for once.
  const [recentOpen, setRecentOpen] = useState(readRecentOpen);
  const toggleRecent = () => {
    setRecentOpen(!recentOpen);
    try {
      window.localStorage.setItem(RECENT_OPEN_KEY, String(!recentOpen));
    } catch {
      // Without storage the choice lasts until Home closes.
    }
  };
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const waiting = hasToday ? [] : sessions.needsYou;
  const recent = sessions.recent;
  const empty = !hasToday && !waiting.length && !recent.length;
  const examples = (
    <button type="button" className="work-home-link" onClick={onExamples}>
      Browse examples
    </button>
  );
  return (
    <div className="work-home-activity">
      {waiting.length > 0 && (
        <section aria-label="Needs you">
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
            {!recent.length && waiting.length <= 2 && examples}
          </div>
          {waiting.slice(0, expanded ? undefined : 2).map((row) => (
            <WorkRow key={row.id} row={row} onOpen={onOpen} now={now} />
          ))}
        </section>
      )}
      {recent.length > 0 && (
        <section aria-label="Recent work">
          <div className="work-home-section">
            <h2>
              <button
                type="button"
                className="work-home-toggle"
                aria-expanded={recentOpen}
                onClick={toggleRecent}
              >
                Recent work
                <CaretRightIcon aria-hidden="true" size={12} weight="bold" />
              </button>
            </h2>
            {examples}
          </div>
          {recentOpen &&
            recent.map((row) => <WorkRow key={row.id} row={row} onOpen={onOpen} now={now} />)}
        </section>
      )}
      {!recent.length && (hasToday || waiting.length > 2 || (empty && hasDraft)) && examples}
      {empty && !hasDraft && (
        <section aria-label="Start with a draft">
          <div className="work-home-section">
            <h2>Start with a draft</h2>
            {examples}
          </div>
          {starters.map(({ icon: Icon, title, detail, prompt }) => (
            <button
              type="button"
              key={title}
              className="work-home-row work-home-starter"
              onClick={() => onDraft(prompt)}
              title={prompt}
            >
              <Icon size={20} aria-hidden="true" />
              <span className="work-home-title">{title}</span>
              <span className="work-home-detail">{detail}</span>
              <ArrowUpLeftIcon aria-hidden="true" size={16} />
            </button>
          ))}
        </section>
      )}
    </div>
  );
}
