/**
 * One shot: its newest finished frame with a slider through all finished ones, what is missing,
 * notes, who draws it, where the frames are and the render jobs for it. A shot handed in as
 * videos, such as the soundtrack, shows those instead (ShotVersions).
 */
import { useState, type KeyboardEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  Ellipsis,
  FolderOpen,
  MessageSquare,
  Pencil,
  Server,
  Trash2,
} from "lucide-react";
import {
  formatFrameTime,
  shotFrameCount,
  STUDIO_LIMITS,
  STUDIO_SHOT_STATUSES,
  type StudioShot,
  type StudioShotProgress,
} from "../../../shared/studio";
import type { StudioActions } from "../../state/film-studio-store";
import { SLOWER_JOB } from "./machine-model";
import { useThrottledValue } from "../../hooks/useThrottledValue";
import { formatCount } from "../../utils/plural";
import { ConfirmDialog } from "../ConfirmDialog";
import {
  countedProgress,
  finishedFrames,
  missingFrames,
  pictureVersion,
  progressOf,
  seatOf,
  shotVersions,
  type FrameRange,
} from "./film-model";
import { showFolder } from "./FilmHeader";
import {
  formatNumber,
  formatOf,
  formatPercent,
  formatRange,
  formatRangesForCommand,
  formatRate,
  formatTimeLeft,
  JOB_STATE,
  SHOT_STATUS,
} from "./format";
import { FramePicture, PICTURE_LARGE } from "./FramePicture";
import {
  AgentName,
  Button,
  Chip,
  CopyButton,
  EditableText,
  IconButton,
  InlineError,
  Menu,
  RelativeTime,
  Section,
} from "./primitives";
import { moveShot, notesKey, saveShot, shotOrderKey } from "./shot-saves";
import { MoveShotDialog, ShotDialog } from "./ShotDialog";
import { ShotVersions } from "./ShotVersions";
import type { FilmPageContext } from "./studio-page";
import { unsavedTexts } from "./unsaved-text";
import { useDialogActive } from "./use-answer";

const RANGES_SHOWN = 12;
const JOBS_SHOWN = 5;
/** While frames are drawn, any of them may be drawn again; looking every 5 s is enough. */
const LOOK_AGAIN_MS = 5_000;

export interface ShotDetailProps {
  page: FilmPageContext;
  shot: StudioShot;
  /** All shots in order, for moving this one. */
  shots: readonly StudioShot[];
  onRender: () => void;
  onRemoved: () => void;
}

export function ShotDetail({ page, shot, shots, onRender, onRemoved }: ShotDetailProps) {
  const { snapshot, actions } = page;
  const { film } = snapshot;
  const progress = progressOf(snapshot, shot.id);
  const counted = countedProgress(shot, progress);
  const total = shotFrameCount(shot);
  const versions = shotVersions(shot, snapshot.cuts);
  const isVideo = versions.length > 0;
  const jobs = snapshot.jobs
    .filter((job) => job.shotId === shot.id)
    .sort((a, b) => b.startedAt - a.startedAt);
  const folder = [film.folder, shot.framesDir].filter(Boolean).join("/");
  const failed = [`shot-owner:${shot.id}`, shotOrderKey(film.id), `shot-remove:${shot.id}`].find(
    (key) => actions.errorOf(key),
  );

  return (
    <article className="fs-shot-detail" aria-label={`Shot ${shot.code}`}>
      <div className="fs-shot-detail-head">
        <h2 className="fs-truncate">
          {shot.code} {shot.title && <span>{shot.title}</span>}
        </h2>
        <ShotStatusMenu shot={shot} actions={actions} />
        <ShotMenu page={page} shot={shot} shots={shots} onRemoved={onRemoved} />
      </div>
      {failed && (
        <InlineError onDismiss={() => actions.clearError(failed)}>
          {actions.errorOf(failed)}
        </InlineError>
      )}

      {isVideo ? (
        <ShotVersions page={page} shot={shot} versions={versions} />
      ) : (
        <>
          <FrameViewer page={page} shot={shot} progress={progress} />
          <div className="fs-row">
            <span className="fs-num">
              {counted ? `${formatOf(counted.done, total)} frames` : `– / ${total} frames`}
            </span>
            <span className="fs-quiet fs-num">
              {[
                counted && formatPercent(counted.done, total),
                formatRate(counted?.perMinute),
                formatTimeLeft(counted?.done ?? 0, total, counted?.perMinute),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            <span style={{ marginInlineStart: "auto" }}>
              <Button size="sm" icon={Server} onClick={onRender}>
                Render on a machine…
              </Button>
            </span>
          </div>
        </>
      )}
      {shot.framesDir && progress?.error && (
        <InlineError>
          {!counted && "The folder can't be read. "}
          {progress.error}
        </InlineError>
      )}
      {shot.framesDir && !progress?.error && progress?.uncounted && (
        <p className="fs-quiet">{progress.uncounted}</p>
      )}

      <dl className="fs-facts">
        {!isVideo && (
          <>
            <dt>Missing</dt>
            <dd>
              <MissingFrames shot={shot} progress={progress} />
            </dd>
          </>
        )}
        <dt>Agent</dt>
        <dd>
          <OwnerMenu page={page} shot={shot} />
        </dd>
        <dt>Frames</dt>
        <dd className="fs-num">
          {formatRange([shot.frameStart, shot.frameEnd])}
          <span className="fs-quiet"> · {formatFrameTime(total, film.fps)}</span>
        </dd>
        {!isVideo && (
          <>
            <dt>Folder</dt>
            <dd>
              {shot.framesDir ? (
                <span className="fs-row">
                  <span className="fs-mono">{shot.framesDir}</span>
                  <IconButton
                    size="sm"
                    icon={FolderOpen}
                    label="Show folder"
                    onClick={() => void showFolder(page, folder)}
                  />
                </span>
              ) : (
                <span className="fs-quiet">Not set, so no frames are counted</span>
              )}
            </dd>
          </>
        )}
        <dt>Notes</dt>
        <dd>
          <EditableText
            label={`Notes for ${shot.code}`}
            value={shot.notes}
            placeholder="What matters in this shot. Agents read it."
            maxLength={STUDIO_LIMITS.notes}
            error={actions.errorOf(notesKey(shot.id))}
            keepAs={notesKey(shot.id)}
            onSave={async (notes) =>
              (await saveShot(actions, notesKey(shot.id), shot, { notes })).ok
            }
          />
        </dd>
      </dl>

      {jobs.length > 0 && (
        <Section
          title="Renders"
          note={formatNumber(jobs.length)}
          actions={
            <Button size="sm" variant="plain" onClick={() => page.openTab("machines")}>
              Open machines
            </Button>
          }
        >
          <ul className="fs-list fs-shot-jobs">
            {jobs.slice(0, JOBS_SHOWN).map((job) => (
              <li key={job.id}>
                <span className="fs-truncate">
                  {job.name} <span className="fs-quiet">on {job.machineName}</span>
                </span>
                <span className="fs-quiet fs-num">
                  {job.frames
                    ? formatOf(job.framesDone ?? 0, job.frames.end - job.frames.start + 1)
                    : ""}{" "}
                  <RelativeTime at={job.endedAt ?? job.startedAt} />
                </span>
                <Chip tone={job.stalled || job.slower ? "warning" : JOB_STATE[job.state].tone}>
                  {job.stalled
                    ? "No new frames"
                    : (job.slower ? SLOWER_JOB : JOB_STATE[job.state]).label}
                </Chip>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </article>
  );
}

// ---- The picture -----------------------------------------------------------------------------

function FrameViewer({
  page,
  shot,
  progress,
}: {
  page: FilmPageContext;
  shot: StudioShot;
  progress: StudioShotProgress | undefined;
}) {
  const { film } = page.snapshot;
  const counted = countedProgress(shot, progress);
  const newestVersion = pictureVersion(shot, counted);
  const anyVersion = useThrottledValue(pictureVersion(shot, counted, true), LOOK_AGAIN_MS);
  /** Null follows the newest frame. */
  const [picked, setPicked] = useState<number | null>(null);
  const frames = finishedFrames(counted);
  const newest = counted?.newest?.frame ?? frames.at(-1) ?? null;
  const frame = picked !== null && frames.includes(picked) ? picked : newest;
  const index = frame === null ? -1 : frames.indexOf(frame);
  const words =
    frame === null ? "" : `Frame ${frame} · ${formatFrameTime(frame - shot.frameStart, film.fps)}`;

  const step = (by: number) => {
    const next = frames[index + by];
    if (next !== undefined) setPicked(next);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // The slider moves by itself.
    if (event.target instanceof HTMLInputElement) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    step(event.key === "ArrowLeft" ? -1 : 1);
  };

  return (
    <div className="fs-viewer" role="group" aria-label="Finished frames" onKeyDown={onKeyDown}>
      <span
        className="fs-viewer-picture"
        style={{ aspectRatio: `${Math.max(1, film.width)} / ${Math.max(1, film.height)}` }}
      >
        <FramePicture
          filmId={film.id}
          shotId={shot.id}
          frame={frame}
          version={frame === newest ? newestVersion : anyVersion}
          width={PICTURE_LARGE}
          alt={words}
          live={picked === null}
          explain
        />
        {frame === null && (
          <span className="fs-frame-note">
            {counted
              ? "No finished frame yet"
              : shot.framesDir
                ? "Frames not counted"
                : "No folder for the frames yet"}
          </span>
        )}
      </span>
      {frames.length > 0 && (
        <div className="fs-viewer-controls">
          <IconButton
            size="sm"
            icon={ChevronLeft}
            label="Frame before"
            inactive={index <= 0}
            onClick={() => step(-1)}
          />
          <input
            type="range"
            min={0}
            max={frames.length - 1}
            value={Math.max(0, index)}
            aria-label="Finished frame"
            aria-valuetext={words}
            onChange={(event) => setPicked(frames[Number(event.target.value)] ?? null)}
          />
          <IconButton
            size="sm"
            icon={ChevronRight}
            label="Next frame"
            inactive={index < 0 || index >= frames.length - 1}
            onClick={() => step(1)}
          />
          <IconButton
            size="sm"
            icon={ChevronsRight}
            label="Follow the newest frame"
            aria-pressed={picked === null}
            onClick={() => setPicked(null)}
          />
          <span className="fs-viewer-time fs-num" title="Frame and time in the shot">
            {words}
          </span>
        </div>
      )}
    </div>
  );
}

// ---- Missing frames --------------------------------------------------------------------------

export function MissingFrames({
  shot,
  progress,
}: {
  shot: StudioShot;
  progress: StudioShotProgress | undefined;
}) {
  const [copied, setCopied] = useState("");
  const counted = countedProgress(shot, progress);
  if (!counted) return <span className="fs-quiet">–</span>;
  const { ranges, more } = missingFrames(shot, counted);
  if (ranges.length === 0) return <span className="fs-quiet">None, all frames are here</span>;
  const isGap = ([first, last]: FrameRange) =>
    first > (counted.first ?? Infinity) && last < (counted.last ?? -Infinity);
  const hidden = ranges.length + (more?.gaps ?? 0) - RANGES_SHOWN;
  const copy = (range: FrameRange) => {
    const text = formatRangesForCommand([range]);
    void navigator.clipboard
      .writeText(text)
      .then(() => setCopied(text))
      .catch(() => undefined);
  };
  return (
    <div className="fs-ranges">
      {ranges.slice(0, RANGES_SHOWN).map((range) => {
        const text = formatRange(range);
        return (
          <Chip
            key={text}
            tone={isGap(range) ? "warning" : "neutral"}
            title={`${isGap(range) ? "A gap between finished frames" : "Not drawn yet"}. Click to copy.`}
            onClick={() => copy(range)}
          >
            {text}
          </Chip>
        );
      })}
      {hidden > 0 && <span className="fs-quiet">and {formatNumber(hidden)} more</span>}
      {more && (
        <span className="fs-quiet" title="CoWork OS lists the first 50 gaps of a shot">
          {formatCount(more.frames, "frame")} missing in gaps after {more.after}
        </span>
      )}
      <CopyButton
        text={formatRangesForCommand(
          more ? ranges.filter(([first]) => first < more.after) : ranges,
        )}
        label={more ? `Copy missing frames up to ${more.after}` : "Copy all missing frames"}
      />
      <span className="fs-quiet" role="status">
        {copied && `Copied ${copied}`}
      </span>
      {counted.empty > 0 && (
        <span
          className="fs-quiet"
          title="A worker claimed the frame, or it stopped while writing it"
        >
          {formatCount(counted.empty, "empty file")}
        </span>
      )}
    </div>
  );
}

// ---- Menus -----------------------------------------------------------------------------------

export function ShotStatusMenu({
  shot,
  actions,
  tabIndex,
}: {
  shot: StudioShot;
  actions: StudioActions;
  tabIndex?: number;
}) {
  const status = SHOT_STATUS[shot.status];
  return (
    <span className="fs-menu-anchor" data-tone={status.tone}>
      <Menu
        label={`State of ${shot.code}: ${status.label}`}
        title="Change the state"
        triggerClassName="fs-pill"
        tabIndex={tabIndex}
        items={STUDIO_SHOT_STATUSES.map((value) => ({
          id: value,
          label: SHOT_STATUS[value].label,
          tone: SHOT_STATUS[value].tone,
          checked: value === shot.status,
          onSelect: () => {
            if (value === shot.status) return;
            void saveShot(actions, `shot-status:${shot.id}`, shot, { status: value });
          },
        }))}
      >
        {status.label}
        <ChevronDown size={12} aria-hidden="true" />
      </Menu>
    </span>
  );
}

function OwnerMenu({
  page: { snapshot, actions },
  shot,
}: {
  page: FilmPageContext;
  shot: StudioShot;
}) {
  const owner = seatOf(snapshot, shot.ownerSeatId);
  const setOwner = (ownerSeatId: string | null) => {
    if (ownerSeatId === shot.ownerSeatId) return;
    void saveShot(actions, `shot-owner:${shot.id}`, shot, { ownerSeatId });
  };
  if (snapshot.seats.length === 0)
    return <span className="fs-quiet">No agents in the crew yet</span>;
  return (
    <Menu
      label={`Agent for ${shot.code}: ${owner ? `@${owner.handle}` : "none"}`}
      title="Choose who draws this shot"
      align="start"
      triggerClassName="fs-owner"
      items={[
        {
          id: "none",
          label: "No agent",
          checked: !owner,
          onSelect: () => setOwner(null),
        },
        ...snapshot.seats.map((seat) => ({
          id: seat.id,
          label: `@${seat.handle}`,
          hint: seat.runtimeLabel,
          checked: seat.id === owner?.id,
          onSelect: () => setOwner(seat.id),
        })),
      ]}
    >
      {owner ? <AgentName seat={owner} /> : <span className="fs-quiet">No agent</span>}
      <ChevronDown size={12} aria-hidden="true" />
    </Menu>
  );
}

function ShotMenu({
  page,
  shot,
  shots,
  onRemoved,
}: Pick<ShotDetailProps, "page" | "shot" | "shots" | "onRemoved">) {
  const { snapshot, actions } = page;
  const [dialog, setDialog] = useState<"edit" | "move" | "remove" | null>(null);
  const active = useDialogActive();
  const index = shots.findIndex((entry) => entry.id === shot.id);
  const move = (place: number) => moveShot(actions, snapshot.film.id, shots, shot.id, place);
  const remove = async () => {
    setDialog(null);
    const answer = await actions.request(`shot-remove:${shot.id}`, "shots.remove", {
      filmId: snapshot.film.id,
      shotId: shot.id,
    });
    if (!answer.ok) return;
    unsavedTexts.type(notesKey(shot.id), null);
    if (active.current) onRemoved();
  };
  return (
    <>
      <Menu
        label={`More for ${shot.code}`}
        items={[
          { id: "edit", label: "Edit shot…", icon: Pencil, onSelect: () => setDialog("edit") },
          {
            id: "write",
            label: "Write to the crew about it",
            icon: MessageSquare,
            disabled: snapshot.seats.length === 0,
            onSelect: () => page.writeTo(shot.ownerSeatId ? [shot.ownerSeatId] : [], shot.id),
          },
          {
            id: "earlier",
            label: "Move earlier",
            icon: ArrowUp,
            separated: true,
            disabled: index <= 0,
            onSelect: () => move(index - 1),
          },
          {
            id: "later",
            label: "Move later",
            icon: ArrowDown,
            disabled: index >= shots.length - 1,
            onSelect: () => move(index + 1),
          },
          {
            id: "place",
            label: "Move to place…",
            icon: ArrowUpDown,
            disabled: shots.length < 3,
            onSelect: () => setDialog("move"),
          },
          {
            id: "remove",
            label: "Remove from the film…",
            icon: Trash2,
            danger: true,
            separated: true,
            onSelect: () => setDialog("remove"),
          },
        ]}
      >
        <Ellipsis size={16} aria-hidden="true" />
      </Menu>
      {dialog === "edit" && (
        <ShotDialog
          film={snapshot.film}
          shots={shots}
          shot={shot}
          actions={actions}
          onClose={() => setDialog(null)}
          onSaved={() => setDialog(null)}
        />
      )}
      {dialog === "move" && (
        <MoveShotDialog
          code={shot.code}
          place={index + 1}
          places={shots.length}
          onClose={() => setDialog(null)}
          onMove={(place) => {
            setDialog(null);
            move(place - 1);
          }}
        />
      )}
      {dialog === "remove" && (
        <ConfirmDialog
          title={`Remove ${shot.code} from the film?`}
          message={
            shot.framesDir
              ? `Its frames stay in ${shot.framesDir}. Its title and notes are deleted.`
              : "Its title and notes are deleted."
          }
          confirmLabel="Remove shot"
          danger
          onConfirm={() => void remove()}
          onCancel={() => setDialog(null)}
        />
      )}
    </>
  );
}
