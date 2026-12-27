import { useEffect, useState } from "react";
import {
  ArrowUpLeftIcon,
  ArrowUpRightIcon,
  ChartBarIcon,
  ChatCircleTextIcon,
  ClockCounterClockwiseIcon,
  FileTextIcon,
  FolderOpenIcon,
  PauseCircleIcon,
  PlayCircleIcon,
  ShieldCheckIcon,
} from "@phosphor-icons/react";
import { useTranslation } from "../../i18n/useTranslation";
import {
  formatHomeSessionTime,
  type HomeSessions,
  type HomeSessionSummary,
  type HomeWorkRow,
} from "../../utils/home-sessions";
import { formatHomeDate, homeGreeting } from "../../utils/home-today";
import { localizeStatusLabel } from "../../utils/localized-status";
import "./work-home.css";

export function HomeHeading({ name, returning }: { name?: string; returning: boolean }) {
  const { language, t } = useTranslation();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <header className="work-home-heading" lang={language}>
      <span className="work-home-mark" aria-hidden="true" />
      <div>
        <p>{formatHomeDate(now, language)}</p>
        <h1>
          {returning || name?.trim() ? homeGreeting(now, name, language) : t("today.welcome")}
        </h1>
      </div>
    </header>
  );
}

// These starters are stable and editable. None requires a connection or starts a task.
const starters = [
  { id: "spreadsheet", icon: ChartBarIcon },
  { id: "brief", icon: FileTextIcon },
  { id: "folder", icon: FolderOpenIcon },
] as const;

function WorkRow({
  row,
  onOpen,
  now,
}: {
  row: HomeWorkRow | HomeSessionSummary;
  onOpen: (taskId: string) => void;
  now: number;
}) {
  const { language, t } = useTranslation();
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
  const rawLabel =
    recent?.state === "finished"
      ? (recent.file ?? recent.folder)
      : (recent?.label ?? row.attention);
  const label = rawLabel ? localizeStatusLabel(language, rawLabel) : rawLabel;
  const description = [
    row.title,
    recent?.folder,
    recent?.file,
    localizeStatusLabel(language, recent?.label ?? row.attention),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <button
      type="button"
      className="work-home-row"
      lang={language}
      data-state={recent?.state ?? "waiting"}
      onClick={() => onOpen(row.id)}
      title={t("today.openSession", { description })}
      aria-label={t("today.openSession", { description })}
    >
      <Icon aria-hidden="true" size={19} />
      <span className="work-home-title">{row.title}</span>
      <span className="work-home-state" lang={language}>
        {label}
      </span>
      <span className="work-home-time" lang={language}>
        {formatHomeSessionTime(row.updatedAt, now, language)}
      </span>
      <ArrowUpRightIcon aria-hidden="true" size={15} className="work-home-open" />
    </button>
  );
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
  const { language, t } = useTranslation();
  const [now, setNow] = useState(Date.now);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const waiting = hasToday ? [] : sessions.needsYou;
  const recent = sessions.recent;
  const empty = !hasToday && !waiting.length && !recent.length;
  const examples = (
    <button type="button" className="work-home-link" lang={language} onClick={onExamples}>
      {t("today.browseExamples")}
    </button>
  );
  const starterKeys = {
    spreadsheet: {
      title: "today.starters.spreadsheet.title",
      detail: "today.starters.spreadsheet.detail",
      prompt: "today.starters.spreadsheet.prompt",
    },
    brief: {
      title: "today.starters.brief.title",
      detail: "today.starters.brief.detail",
      prompt: "today.starters.brief.prompt",
    },
    folder: {
      title: "today.starters.folder.title",
      detail: "today.starters.folder.detail",
      prompt: "today.starters.folder.prompt",
    },
  } as const;
  return (
    <div className="work-home-activity">
      {waiting.length > 0 && (
        <section aria-label={t("today.needsYou")} lang={language}>
          <div className="work-home-section">
            <h2>{t("today.needsYou")}</h2>
            {waiting.length > 2 && (
              <button
                type="button"
                className="work-home-link"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? t("today.showFewer") : t("today.showMore")}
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
        <section aria-label={t("today.recentWork")} lang={language}>
          <div className="work-home-section">
            <h2>{t("today.recentWork")}</h2>
            {examples}
          </div>
          {recent.map((row) => (
            <WorkRow key={row.id} row={row} onOpen={onOpen} now={now} />
          ))}
        </section>
      )}
      {!recent.length && (hasToday || waiting.length > 2 || (empty && hasDraft)) && examples}
      {empty && !hasDraft && (
        <section aria-label={t("today.startDraft")} lang={language}>
          <div className="work-home-section">
            <h2>{t("today.startDraft")}</h2>
            {examples}
          </div>
          {starters.map(({ id, icon: Icon }) => {
            const keys = starterKeys[id];
            const title = t(keys.title);
            const detail = t(keys.detail);
            const prompt = t(keys.prompt);
            return (
              <button
                type="button"
                key={id}
                className="work-home-row work-home-starter"
                onClick={() => onDraft(prompt)}
                title={prompt}
              >
                <Icon size={20} aria-hidden="true" />
                <span className="work-home-title">{title}</span>
                <span className="work-home-detail">{detail}</span>
                <ArrowUpLeftIcon aria-hidden="true" size={16} />
              </button>
            );
          })}
        </section>
      )}
    </div>
  );
}
