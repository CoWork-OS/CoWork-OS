/**
 * The Studio without an open film: what costs money and needs a look, the films, the machines.
 * The first visit shows three steps instead of empty lists.
 */
import { useRef, useState } from "react";
import { Plus, Server, BookOpen, Library, Layers } from "lucide-react";
import { STUDIO_PROFILES, type StudioProjectSummary } from "../../../shared/studio";
import type {
  StudioFilmSummary,
  StudioMachinesSnapshot,
  StudioSeat,
  StudioShot,
} from "../../../shared/studio";
import {
  useStudioProject,
  useStudioProjects,
  type StudioActions,
  type StudioRead,
} from "../../state/film-studio-store";
import { formatCount, pluralize } from "../../utils/plural";
import {
  countedProgress,
  filmHourlyUsd,
  filmNeedsYou,
  filmTotals,
  isJobOpen,
  meanLoad,
  pictureVersion,
  progressOf,
  shotsInOrder,
} from "./film-model";
import {
  formatHourly,
  formatLoad,
  formatNumber,
  formatOf,
  formatPercent,
  formatUsd,
} from "./format";
import { FramePicture, useOnScreen } from "./FramePicture";
import { ADDED_PRICE_NOTE, addedHourlyUsd, openPriceUnknown } from "./machine-model";
import {
  AgentName,
  Button,
  Chip,
  InlineError,
  LoadingNote,
  ProgressBar,
  Section,
} from "./primitives";
import { useSettledMessages } from "./settled-messages";

const CARD_PICTURES = 5;
const CARD_AGENTS = 3;

export interface StudioHomeProps {
  folder?: { id: string; name: string };
  onAll: () => void;
  machines: StudioRead<StudioMachinesSnapshot>;
  actions: StudioActions;
  onNewFilm: () => void;
  onNewProject: () => void;
  onOpenFilm: (filmId: string) => void;
  onOpenMachines: (rent?: boolean) => void;
}

export function StudioHome({
  folder,
  onAll,
  machines,
  actions,
  onNewFilm,
  onNewProject,
  onOpenFilm,
  onOpenMachines,
}: StudioHomeProps) {
  const films = useStudioProjects(false);
  const [showArchived, setShowArchived] = useState(false);
  const projects = folder
    ? films.data?.filter((project) => project.workspaceId === folder.id)
    : films.data;
  const first = projects?.length === 0;
  const urgent = (machines.data?.alerts ?? []).filter((alert) => alert.level !== "info");

  return (
    <div className="fs-page">
      <header className="fs-title-row">
        <div>
          <h1 className="fs-page-title" tabIndex={-1}>
            Studio
          </h1>
          <p>Bring agents, Linux machines and files together in a project.</p>
        </div>
        <div className="fs-row">
          <Button onClick={onNewFilm}>New film</Button>
          <Button variant="primary" icon={Plus} onClick={onNewProject}>
            New project
          </Button>
        </div>
      </header>

      {folder && (
        <div className="fs-row">
          <Chip tone="accent">{folder.name}</Chip>
          <span className="fs-quiet">Showing projects in this folder</span>
          <Button variant="plain" size="sm" onClick={onAll}>
            All projects
          </Button>
        </div>
      )}
      {urgent.length > 0 && (
        <InlineError onRetry={() => onOpenMachines()} retryLabel="Open machines">
          {urgent[0].title}
          {urgent.length > 1 && ` (and ${urgent.length - 1} more)`}
        </InlineError>
      )}

      {films.error && <InlineError onRetry={() => void films.refresh()}>{films.error}</InlineError>}
      {films.loading && <LoadingNote>Loading projects…</LoadingNote>}
      {first && <FirstSteps onOpenMachines={() => onOpenMachines()} />}
      {projects && projects.length > 0 && (
        <ul className="fs-films" aria-label="Projects">
          {projects.map((film) =>
            !("shotCount" in film) ? (
              <ProjectCard key={film.id} project={film} onOpen={() => onOpenFilm(film.id)} />
            ) : (
              <FilmCard
                key={film.id}
                film={film}
                hourlyUsd={filmHourlyUsd(machines.data, film.id)}
                onOpen={() => onOpenFilm(film.id)}
              />
            ),
          )}
        </ul>
      )}

      {!first && <MachinesSummary machines={machines} onOpen={onOpenMachines} />}

      {films.data && !folder && (
        <ArchivedFilms
          shown={showArchived}
          actions={actions}
          onToggle={() => setShowArchived((current) => !current)}
        />
      )}
    </div>
  );
}

function FirstSteps({ onOpenMachines }: { onOpenMachines: () => void }) {
  return (
    <ol className="fs-steps">
      <li>
        <span className="fs-num" aria-hidden="true">
          1
        </span>
        <h3>Choose a folder</h3>
        <p>
          Start with a book, research, a film or your own project. Choose a folder and write the
          brief your agents will share.
        </p>
      </li>
      <li>
        <span className="fs-num" aria-hidden="true">
          2
        </span>
        <h3>Add agents</h3>
        <p>
          Give each agent a role. Mix models, connected agents and server sign-ins in one channel.
        </p>
      </li>
      <li>
        <span className="fs-num" aria-hidden="true">
          3
        </span>
        <h3>Add a machine if you need one</h3>
        <p>Work locally or run jobs on a Linux server. Choose which machines the team can use.</p>
        <Button icon={Server} onClick={onOpenMachines}>
          Open machines
        </Button>
      </li>
    </ol>
  );
}

// ---- Films -----------------------------------------------------------------------------------

export function FilmCard({
  film,
  hourlyUsd,
  onOpen,
}: {
  film: StudioFilmSummary;
  /** What the machines at work for it cost per hour; null when unknown or none. */
  hourlyUsd: number | null;
  onOpen: () => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  const seen = useOnScreen(ref);
  // The list has no shots or agents in it; the film itself has, and then opens at once.
  const { data: snapshot } = useStudioProject(seen ? film.id : null);
  const shots = snapshot ? shotsInOrder(snapshot) : [];
  const settled = useSettledMessages(film.id);
  const needsYou = snapshot ? filmNeedsYou(snapshot, settled) : film.needsYou;
  const { frames, done, uncounted } = snapshot
    ? filmTotals(snapshot)
    : { frames: film.framesTotal, done: film.framesDone, uncounted: film.uncountedShots };
  const counted = uncounted === 0 || uncounted < (snapshot ? shots.length : film.shotCount);
  return (
    <li ref={ref} className="fs-film">
      <button
        type="button"
        className="fs-film-open"
        data-film-id={film.id}
        aria-label={`Open ${film.name}`}
        onClick={onOpen}
      />
      <div className="fs-film-pictures" aria-hidden="true">
        {pickEvenly(shots, CARD_PICTURES).map((shot: StudioShot) => {
          const progress = countedProgress(
            shot,
            snapshot ? progressOf(snapshot, shot.id) : undefined,
          );
          return (
            <FramePicture
              key={shot.id}
              filmId={film.id}
              shotId={shot.id}
              frame={progress?.newest?.frame ?? null}
              version={pictureVersion(shot, progress)}
              live
            />
          );
        })}
      </div>
      <div>
        <div className="fs-film-line">
          <h3 className="fs-truncate">{film.name}</h3>
          {needsYou > 0 && <Chip tone="attention">Needs you {needsYou}</Chip>}
        </div>
        <div className="fs-film-line">
          <span className="fs-num">
            {frames === 0
              ? "No shots yet"
              : counted
                ? `${formatOf(done, frames)} frames`
                : `– / ${formatNumber(frames)} frames`}
          </span>
          {frames > 0 && (
            <span className="fs-num">
              {uncounted > 0
                ? `${formatCount(uncounted, "shot")} not counted`
                : formatPercent(done, frames)}
            </span>
          )}
        </div>
      </div>
      <ProgressBar label={`Frames of ${film.name}`} done={counted ? done : null} total={frames} />
      <div className="fs-film-line">
        <WhoWorks film={film} seats={snapshot?.seats} />
        {hourlyUsd !== null && <span className="fs-num">{formatHourly(hourlyUsd)}</span>}
      </div>
    </li>
  );
}

/** Up to `count` entries from all over the list, the first and the last included. */
export function pickEvenly<T>(items: readonly T[], count: number): T[] {
  if (items.length <= count) return [...items];
  return Array.from(
    { length: count },
    (_, index) => items[Math.round((index * (items.length - 1)) / (count - 1))],
  );
}

function ProjectCard({
  project,
  onOpen,
}: {
  project: Exclude<StudioProjectSummary, StudioFilmSummary>;
  onOpen: () => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  const seen = useOnScreen(ref);
  const { data: snapshot } = useStudioProject(seen ? project.id : null);
  const settled = useSettledMessages(project.id);
  const needsYou = snapshot ? filmNeedsYou(snapshot, settled) : project.needsYou;
  const Icon =
    project.kind === "writing" ? BookOpen : project.kind === "research" ? Library : Layers;
  return (
    <li ref={ref} className="fs-film fs-project-card">
      <button
        type="button"
        className="fs-film-open"
        data-film-id={project.id}
        aria-label={"Open " + project.name}
        onClick={onOpen}
      />
      <div className="fs-project-kind">
        <Icon size={20} aria-hidden="true" />
        {STUDIO_PROFILES[project.kind].label}
        <span className="fs-truncate">{project.folder || project.workspaceName}</span>
      </div>
      <div>
        <div className="fs-film-line">
          <h3 className="fs-truncate">{project.name}</h3>
          {project.pendingOutputs > 0 && (
            <Chip tone="attention">{project.pendingOutputs} to review</Chip>
          )}
          {needsYou > 0 && <Chip tone="attention">Needs you {needsYou}</Chip>}
        </div>
        <div className="fs-film-line">
          <span>
            {project.itemCount
              ? `${formatOf(project.doneItems, project.itemCount)} ${pluralize(project.itemCount, "item")} done`
              : "No work items yet"}
          </span>
          {project.runningJobs > 0 && (
            <span>{formatCount(project.runningJobs, "job")} running</span>
          )}
        </div>
      </div>
      <ProgressBar
        label={"Work in " + project.name}
        unit="work item"
        done={project.doneItems}
        total={project.itemCount}
      />
      <div className="fs-film-line">
        <WhoWorks film={project} seats={snapshot?.seats} />
      </div>
    </li>
  );
}

function WhoWorks({
  film,
  seats,
}: {
  film: StudioFilmSummary | StudioProjectSummary;
  seats?: readonly StudioSeat[];
}) {
  if (film.paused && film.seatCount > 0) return <span>Crew paused</span>;
  if (film.workingSeats === 0) {
    return (
      <span>
        {film.seatCount ? `${formatCount(film.seatCount, "agent")}, none working` : "No agents yet"}
      </span>
    );
  }
  const working = (seats ?? []).filter((seat) => seat.state === "working");
  if (working.length === 0) return <span>{formatCount(film.workingSeats, "agent")} working</span>;
  return (
    <span className="fs-film-crew">
      {working.slice(0, CARD_AGENTS).map((seat) => (
        <AgentName key={seat.id} seat={seat} />
      ))}
      <span>
        {working.length > CARD_AGENTS && `+${working.length - CARD_AGENTS} `}
        working
      </span>
    </span>
  );
}

function ArchivedFilms({
  shown,
  actions,
  onToggle,
}: {
  shown: boolean;
  actions: StudioActions;
  onToggle: () => void;
}) {
  return (
    <div>
      <Button variant="plain" size="sm" aria-expanded={shown} onClick={onToggle}>
        {shown ? "Hide archived projects" : "Show archived projects"}
      </Button>
      {shown && <ArchivedList actions={actions} />}
    </div>
  );
}

function ArchivedList({ actions }: { actions: StudioActions }) {
  const { data, error, loading, refresh } = useStudioProjects(true);
  const films = (data ?? []).filter((film) => film.archivedAt);
  return (
    <>
      {error && <InlineError onRetry={() => void refresh()}>{error}</InlineError>}
      {loading && <LoadingNote>Loading archived projects…</LoadingNote>}
      {data && films.length === 0 && <p className="fs-quiet">No project is archived.</p>}
      <ul className="fs-list">
        {films.map((film) => {
          const key = `film-archive:${film.id}`;
          const problem = actions.errorOf(key);
          return (
            <li key={film.id}>
              <div className="fs-film-line fs-archived">
                <span className="fs-truncate">{film.name}</span>
                <Button
                  size="sm"
                  pending={actions.isPending(key)}
                  onClick={() =>
                    void actions.request(key, "films.archive", { filmId: film.id, archived: false })
                  }
                >
                  Bring back
                </Button>
              </div>
              {problem && (
                <InlineError onDismiss={() => actions.clearError(key)}>{problem}</InlineError>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

// ---- Machines --------------------------------------------------------------------------------

export function MachinesSummary({
  machines: { data, error, loading, refresh },
  onOpen,
}: {
  machines: StudioRead<StudioMachinesSnapshot>;
  onOpen: (rent?: boolean) => void;
}) {
  const running = data?.jobs.filter(isJobOpen).length ?? 0;
  const added = data ? addedHourlyUsd(data.machines) : 0;
  const none = data !== null && data.machines.length === 0 && data.rentals.length === 0;
  const unknown = data?.rentals.some(openPriceUnknown);
  return (
    <Section
      title="Machines"
      actions={
        <>
          {!none && (
            <Button size="sm" onClick={() => onOpen()}>
              Open machines
            </Button>
          )}
          <Button size="sm" onClick={() => onOpen(true)}>
            Rent a GPU
          </Button>
        </>
      }
    >
      {error && <InlineError onRetry={() => void refresh()}>{error}</InlineError>}
      {loading && <LoadingNote>Loading machines…</LoadingNote>}
      {none && (
        <p className="fs-quiet">
          None yet. Films can render on this computer; a rented GPU is faster and costs money by the
          hour.
        </p>
      )}
      {data && !none && (
        <dl className="fs-readings">
          <Reading name="Machines" value={formatNumber(data.machines.length)} />
          <Reading name="Renders running" value={formatNumber(running)} />
          <Reading name="Mean load" value={formatLoad(meanLoad(data))} />
          <Reading
            name={added > 0 ? "Rented now" : "Cost now"}
            value={unknown ? "Unknown" : formatHourly(data.runningHourlyUsd)}
          />
          {added > 0 && (
            <Reading name="Own machines" value={formatHourly(added)} title={ADDED_PRICE_NOTE} />
          )}
          <Reading name="Today" value={unknown ? "Incomplete" : formatUsd(data.todayUsd)} />
        </dl>
      )}
    </Section>
  );
}

function Reading({ name, value, title }: { name: string; value: string; title?: string }) {
  return (
    <div title={title}>
      <dt>{name}</dt>
      <dd className="fs-num">{value}</dd>
    </div>
  );
}
