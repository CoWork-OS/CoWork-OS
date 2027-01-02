/**
 * All shots of the film in order, every one equally wide, so a film with few shots leaves the rest of
 * the row empty. The bar shows which frames are finished; the ring marks the selected shot. One tab
 * stop; arrow keys move along the film.
 */
import { memo, useEffect, useRef, type KeyboardEvent } from "react";
import {
  shotFrameCount,
  type StudioCut,
  type StudioFilmSnapshot,
  type StudioShot,
  type StudioShotProgress,
} from "../../../shared/studio";
import { scrollBehavior } from "../../utils/motion";
import { countedProgress, newestPicture, pictureVersion, shotsInOrder } from "./film-model";
import { formatOf, SHOT_STATUS } from "./format";
import { FramePicture } from "./FramePicture";
import { ProgressBar } from "./primitives";

export const FilmStrip = memo(function FilmStrip({
  filmId,
  shots,
  progress,
  cuts,
  selectedShotId,
  onSelect,
}: {
  filmId: string;
  shots: StudioFilmSnapshot["shots"];
  progress: StudioFilmSnapshot["progress"];
  cuts: StudioFilmSnapshot["cuts"];
  selectedShotId: string | null;
  onSelect: (shotId: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const ordered = shotsInOrder({ shots });
  const tabStop = ordered.some((shot) => shot.id === selectedShotId)
    ? selectedShotId
    : ordered[0]?.id;

  useEffect(() => {
    ref.current
      ?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView({ behavior: scrollBehavior(), block: "nearest", inline: "nearest" });
  }, [selectedShotId]);

  if (ordered.length === 0) return null;

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (step === undefined && event.key !== "Home" && event.key !== "End") return;
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : index + (step ?? 0);
    event.preventDefault();
    items[next]?.focus();
    items[next]?.click();
  };

  return (
    <div ref={ref} className="fs-strip" role="group" aria-label="Shots in order" onKeyDown={move}>
      {ordered.map((shot) => (
        <StripShot
          key={shot.id}
          filmId={filmId}
          shot={shot}
          progress={progress.find((entry) => entry.shotId === shot.id)}
          cut={newestPicture(shot, cuts)}
          selected={shot.id === selectedShotId}
          tabStop={shot.id === tabStop}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
});

const StripShot = memo(function StripShot({
  filmId,
  shot,
  progress,
  cut,
  selected,
  tabStop,
  onSelect,
}: {
  filmId: string;
  shot: StudioShot;
  progress: StudioShotProgress | undefined;
  /** Shown when the shot has no frames (`newestPicture`). */
  cut: StudioCut | undefined;
  selected: boolean;
  tabStop: boolean;
  onSelect: (shotId: string) => void;
}) {
  const counted = countedProgress(shot, progress);
  const total = shotFrameCount(shot);
  const frames = counted ? `${formatOf(counted.done, total)} frames` : "frames not counted";
  return (
    <button
      type="button"
      className="fs-strip-shot"
      data-empty={(!cut && !counted?.newest) || undefined}
      aria-pressed={selected}
      aria-label={`${shot.code}${shot.title ? `, ${shot.title}` : ""}, ${SHOT_STATUS[shot.status].label}, ${frames}`}
      title={shot.title ? `${shot.code} · ${shot.title}` : shot.code}
      tabIndex={tabStop ? 0 : -1}
      onClick={() => onSelect(shot.id)}
    >
      <FramePicture
        filmId={filmId}
        shotId={shot.id}
        frame={counted?.newest?.frame ?? null}
        cut={cut}
        version={pictureVersion(shot, counted)}
        live
      />
      <span className="fs-strip-code fs-truncate">{shot.code}</span>
      <ProgressBar
        label={`Frames of ${shot.code}`}
        done={counted ? counted.done : null}
        total={total}
        coverage={counted?.coverage}
        tone={shot.status === "approved" ? "success" : "accent"}
      />
    </button>
  );
});
