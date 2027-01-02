/**
 * The shots of a film as rows of 64 px and the selected one in detail: beside the list when the
 * tab is at least 720 px wide, below its row otherwise. The list is one tab stop: arrow keys go
 * through the rows, and with Alt they move the shot.
 */
import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from "react";
import { Film, FolderSearch, Plus } from "lucide-react";
import {
  shotFrameCount,
  STUDIO_LIMITS,
  type StudioCut,
  type StudioSeat,
  type StudioShot,
  type StudioShotProgress,
} from "../../../shared/studio";
import { useElementWidth } from "../../hooks/useElementWidth";
import type { StudioActions } from "../../state/film-studio-store";
import { formatCount } from "../../utils/plural";
import { FindShotsDialog } from "./FindShots";
import {
  countedProgress,
  filmTotals,
  newestPicture,
  pictureVersion,
  progressOf,
  seatOf,
  shotsInOrder,
  shotVersions,
  shotWithoutClick,
} from "./film-model";
import { formatNumber, formatOf, formatRate, formatTimeLeft } from "./format";
import { FramePicture } from "./FramePicture";
import {
  AgentName,
  Button,
  Chip,
  EmptyState,
  IconButton,
  InlineError,
  ProgressBar,
} from "./primitives";
import { moveShot, notesKey } from "./shot-saves";
import { ShotDetail, ShotStatusMenu } from "./ShotDetail";
import { ShotDialog } from "./ShotDialog";
import type { FilmPageContext } from "./studio-page";
import { unsavedTexts, useUnsavedText } from "./unsaved-text";

/** Reached by a window of 1440 px with the sidebar and the channel open. */
const SPLIT_WIDTH = 720;

export interface ShotsTabProps {
  page: FilmPageContext;
  selectedShotId: string | null;
  onSelect: (shotId: string | null) => void;
  /** Opens "New render" with this shot. */
  onRender: (shotId: string) => void;
}

export function ShotsTab({ page, selectedShotId, onSelect, onRender }: ShotsTabProps) {
  const { snapshot, actions } = page;
  const ref = useRef<HTMLDivElement>(null);
  const [dialog, setDialog] = useState<"find" | "add" | null>(null);
  const shots = shotsInOrder(snapshot);
  const empty = shots.length === 0;
  const split = useElementWidth(ref, !empty) >= SPLIT_WIDTH;
  const selected = shots.find((shot) => shot.id === selectedShotId);
  const firstId = shots[0]?.id;
  /** The row the keyboard was in last. */
  const [current, setCurrent] = useState<string | null>(null);
  const tabStop = shots.some((shot) => shot.id === current) ? current : (selected?.id ?? firstId);
  const [moved, setMoved] = useState("");

  const openedByItself = useRef<string | null>(null);
  useEffect(() => {
    const next = shotWithoutClick(split, selected?.id, firstId, openedByItself.current);
    if (next === undefined) return;
    openedByItself.current = next;
    onSelect(next);
  }, [firstId, onSelect, selected, split]);

  // Below its row, the detail closes with a second click.
  const selectedId = selected?.id;
  const open = useCallback(
    (shotId: string) => {
      openedByItself.current = null;
      onSelect(!split && shotId === selectedId ? null : shotId);
    },
    [onSelect, selectedId, split],
  );

  const noteRow = (event: FocusEvent<HTMLElement>) => {
    const row = event.target.closest<HTMLElement>("[data-shot]");
    if (row?.dataset.shot) setCurrent(row.dataset.shot);
  };
  const moveRow = (event: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    const row = document.activeElement?.closest<HTMLElement>("[data-shot]");
    if (!event.altKey || step === undefined || !row) return moveInList(event);
    if (!document.activeElement?.matches(".fs-shot-open")) return;
    event.preventDefault();
    const index = shots.findIndex((shot) => shot.id === row.dataset.shot);
    const shot = shots[index];
    if (!shot || !shots[index + step]) return;
    moveShot(actions, snapshot.film.id, shots, shot.id, index + step);
    setMoved(`${shot.code} is now ${index + step + 1} of ${shots.length}`);
  };

  const totals = filmTotals(snapshot);
  const full = shots.length >= STUDIO_LIMITS.shotsPerFilm;
  const detail = selected && (
    <ShotDetail
      key={selected.id}
      page={page}
      shot={selected}
      shots={shots}
      onRender={() => onRender(selected.id)}
      onRemoved={() => onSelect(null)}
    />
  );

  return (
    <>
      {empty ? (
        <EmptyState
          title="No shots yet"
          actions={
            <>
              <Button variant="primary" icon={FolderSearch} onClick={() => setDialog("find")}>
                Find shots in the folder
              </Button>
              <Button icon={Plus} onClick={() => setDialog("add")}>
                Add a shot
              </Button>
            </>
          }
        >
          A shot is a range of numbered frames. CoWork OS counts what is finished in its folder.
        </EmptyState>
      ) : (
        <div ref={ref} className="fs-shots" data-split={split}>
          <div className="fs-shots-list">
            <div className="fs-shots-head">
              <span className="fs-quiet fs-num fs-truncate">
                {formatCount(shots.length, "shot")} · {formatOf(totals.done, totals.frames)} frames
                {totals.approved > 0 && ` · ${totals.approved} approved`}
                {totals.uncounted > 0 && ` · ${formatCount(totals.uncounted, "shot")} not counted`}
              </span>
              <span className="fs-visually-hidden" role="status">
                {moved}
              </span>
              <div className="fs-row" style={{ flexWrap: "nowrap", gap: 0 }}>
                <IconButton
                  icon={FolderSearch}
                  label="Find shots in the folder"
                  disabled={full}
                  onClick={() => setDialog("find")}
                />
                <IconButton
                  icon={Plus}
                  label="Add a shot"
                  disabled={full}
                  onClick={() => setDialog("add")}
                />
              </div>
            </div>
            <ul className="fs-list" aria-label="Shots" onKeyDown={moveRow} onFocus={noteRow}>
              {shots.map((shot) => (
                <li key={shot.id} data-shot={shot.id}>
                  <ShotRow
                    shot={shot}
                    progress={progressOf(snapshot, shot.id)}
                    versions={shotVersions(shot, snapshot.cuts).length}
                    cut={newestPicture(shot, snapshot.cuts)}
                    owner={seatOf(snapshot, shot.ownerSeatId)}
                    selected={shot.id === selected?.id}
                    tabStop={shot.id === tabStop}
                    actions={actions}
                    onOpen={open}
                  />
                  {!split && shot.id === selected?.id && detail}
                </li>
              ))}
            </ul>
          </div>
          {split && detail}
        </div>
      )}
      {dialog === "find" && (
        <FindShotsDialog
          filmId={snapshot.film.id}
          shots={shots}
          actions={actions}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "add" && (
        <ShotDialog
          film={snapshot.film}
          shots={shots}
          actions={actions}
          onClose={() => setDialog(null)}
          onSaved={(shotId) => {
            setDialog(null);
            onSelect(shotId);
          }}
        />
      )}
    </>
  );
}

function moveInList(event: KeyboardEvent<HTMLElement>): void {
  const focused = document.activeElement;
  if (!focused?.matches(".fs-shot-open")) return;
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step === undefined && event.key !== "Home" && event.key !== "End") return;
  event.preventDefault();
  const rows = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".fs-shot-open"));
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? rows.length - 1
        : rows.indexOf(focused as HTMLButtonElement) + (step ?? 0);
  rows[next]?.focus();
}

export const ShotRow = memo(function ShotRow({
  shot,
  progress,
  versions,
  cut,
  owner,
  selected,
  tabStop,
  actions,
  onOpen,
}: {
  shot: StudioShot;
  progress: StudioShotProgress | undefined;
  /** Videos it was handed in as, when it has no frames to count (`shotVersions`). */
  versions: number;
  /** The one of them to show (`newestPicture`). */
  cut: StudioCut | undefined;
  owner: StudioSeat | undefined;
  selected: boolean;
  /** Tab reaches this row; the arrow keys reach the others. */
  tabStop: boolean;
  actions: StudioActions;
  onOpen: (shotId: string) => void;
}) {
  const total = shotFrameCount(shot);
  const counted = countedProgress(shot, progress);
  const done = counted?.done ?? 0;
  const rate = formatRate(counted?.perMinute);
  const left = formatTimeLeft(done, total, counted?.perMinute);
  const gaps = counted?.gapCount ?? 0;
  const doubt = progress?.error ?? progress?.uncounted;
  const made =
    versions > 0
      ? formatCount(versions, "version")
      : counted
        ? `${formatOf(done, total)} frames`
        : "frames not counted";
  const statusKey = `shot-status:${shot.id}`;
  const error = actions.errorOf(statusKey);
  const notes = useUnsavedText(unsavedTexts, notesKey(shot.id));
  return (
    <>
      <div className="fs-shot" data-selected={selected}>
        <button
          type="button"
          className="fs-shot-open"
          aria-pressed={selected}
          aria-label={`${shot.code}${shot.title ? `, ${shot.title}` : ""}, ${made}`}
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
          tabIndex={tabStop ? 0 : -1}
          onClick={() => onOpen(shot.id)}
        />
        {versions > 0 && !cut ? (
          <span className="fs-frame fs-shot-video" data-empty aria-hidden="true">
            <Film size={16} />
          </span>
        ) : (
          <FramePicture
            filmId={shot.filmId}
            shotId={shot.id}
            frame={counted?.newest?.frame ?? null}
            cut={cut}
            fallback={cut && <Film size={16} aria-hidden="true" />}
            version={pictureVersion(shot, counted)}
            live
          />
        )}
        <div className="fs-shot-name">
          <strong>{shot.code}</strong>
          <span className="fs-truncate">{shot.title}</span>
        </div>
        <div className="fs-shot-owner">
          {owner ? <AgentName seat={owner} /> : <span>No agent</span>}
          {notes?.failed && (
            <Chip tone="error" title="Open the shot to try again">
              Notes not saved
            </Chip>
          )}
          {shot.framesDir && doubt ? (
            <Chip tone={counted ? "warning" : "error"} title={doubt}>
              {counted ? "Count uncertain" : "Can't read folder"}
            </Chip>
          ) : (
            gaps > 0 && (
              <Chip tone="warning" title="Frames missing between finished ones">
                {formatCount(gaps, "gap")}
              </Chip>
            )
          )}
        </div>
        <div className="fs-shot-count fs-num">
          <span>
            {versions > 0 ? made : counted ? formatOf(done, total) : `– / ${formatNumber(total)}`}
          </span>
          {rate && (
            <span className="fs-shot-rate">
              {rate}
              {left && <span className="fs-shot-left"> · {left}</span>}
            </span>
          )}
        </div>
        {versions === 0 && (
          <div className="fs-shot-bar">
            <ProgressBar
              label={`Frames of ${shot.code}`}
              done={counted ? done : null}
              total={total}
              coverage={counted?.coverage}
              tone={shot.status === "approved" ? "success" : "accent"}
            />
          </div>
        )}
        <ShotStatusMenu shot={shot} actions={actions} tabIndex={tabStop ? 0 : -1} />
      </div>
      {error && (
        <InlineError onDismiss={() => actions.clearError(statusKey)}>
          The state was not changed. {error}
        </InlineError>
      )}
    </>
  );
});
