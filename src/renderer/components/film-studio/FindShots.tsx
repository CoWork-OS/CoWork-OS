/**
 * Folders of numbered frames found in a film's folder, to be added as shots.
 *
 *   useFoundShots(filmId, shots)  looks once and keeps which ones are checked
 *   FoundShots                    the list with check marks
 *   FindShotsDialog               the same for a film that is already open
 *
 * NewFilmDialog shows the list as its second step.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { StudioDetectedShot, StudioShot } from "../../../shared/studio";
import { studioRequest, type StudioActions } from "../../state/film-studio-store";
import { formatCount } from "../../utils/plural";
import { detectedInputs, knownFolders, suggestedFolders } from "./film-model";
import { formatNumber, formatRange } from "./format";
import {
  Button,
  Checkbox,
  Dialog,
  EmptyState,
  InlineError,
  LoadingNote,
  RelativeTime,
} from "./primitives";
import { useFreshStart } from "./use-answer";

export interface FoundShotsState {
  /** Null while CoWork looks. */
  found: StudioDetectedShot[] | null;
  error: string | null;
  chosen: ReadonlySet<string>;
  toggle: (framesDir: string, on: boolean) => void;
  retry: () => void;
}

type ShotKey = Pick<StudioShot, "code" | "framesDir">;

/** Null looks for nothing. `shots` are those the film already has. */
export function useFoundShots(filmId: string | null, shots: readonly ShotKey[]): FoundShotsState {
  const [found, setFound] = useState<StudioDetectedShot[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [attempt, setAttempt] = useState(0);
  // A live re-read of the film must not check boxes again that the person cleared.
  const [present] = useState(shots);

  useEffect(() => {
    if (!filmId) return;
    let current = true;
    setFound(null);
    setError(null);
    studioRequest("shots.detect", { filmId }).then(
      (answer) => {
        if (!current) return;
        setFound(answer);
        setChosen(suggestedFolders(answer, present));
      },
      (reason: unknown) => {
        if (current) setError(reason instanceof Error ? reason.message : String(reason));
      },
    );
    return () => {
      current = false;
    };
  }, [attempt, filmId, present]);

  const toggle = useCallback((framesDir: string, on: boolean) => {
    setChosen((before) => {
      const next = new Set(before);
      if (on) next.add(framesDir);
      else next.delete(framesDir);
      return next;
    });
  }, []);
  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  return { found, error, chosen, toggle, retry };
}

export function FoundShots({
  state: { found, error, chosen, toggle, retry },
  shots,
}: {
  state: FoundShotsState;
  shots: readonly ShotKey[];
}) {
  const known = useMemo(() => knownFolders(shots), [shots]);
  if (error) return <InlineError onRetry={retry}>{error}</InlineError>;
  if (!found) return <LoadingNote>Looking for folders with numbered frames…</LoadingNote>;
  if (found.length === 0) {
    return (
      <EmptyState title="No numbered frames yet">
        CoWork OS looks for folders with at least five files such as 0001.exr or shot_0001.png. You
        can look again once something is drawn.
      </EmptyState>
    );
  }
  return (
    <ul className="fs-list fs-found" aria-label="Folders with numbered frames">
      {found.map((shot) => {
        const added = known.has(shot.framesDir);
        return (
          <li key={shot.framesDir}>
            <Checkbox
              checked={added || chosen.has(shot.framesDir)}
              disabled={added}
              onChange={(on) => toggle(shot.framesDir, on)}
            >
              <strong className="fs-truncate">{shot.code}</strong>
              <span className="fs-num">
                {formatCount(shot.frames, "frame")} ({formatRange([shot.frameStart, shot.frameEnd])}
                )
              </span>
              <small className="fs-truncate" title={shot.framesDir}>
                {shot.framesDir}
              </small>
              <small>
                {added ? (
                  "In the film"
                ) : (
                  <>
                    Newest <RelativeTime at={shot.modifiedAt} />
                  </>
                )}
              </small>
            </Checkbox>
          </li>
        );
      })}
    </ul>
  );
}

/** Adds the checked folders. Answers whether that worked. */
export async function addFoundShots(
  actions: StudioActions,
  filmId: string,
  { found, chosen }: Pick<FoundShotsState, "found" | "chosen">,
  shots: readonly ShotKey[],
): Promise<boolean> {
  const wanted = (found ?? []).filter((shot) => chosen.has(shot.framesDir));
  if (wanted.length === 0) return true;
  const answer = await actions.request(`shots-add:${filmId}`, "shots.saveMany", {
    filmId,
    shots: detectedInputs(filmId, wanted, shots),
  });
  return answer.ok;
}

export function FindShotsDialog({
  filmId,
  shots,
  actions,
  onClose,
}: {
  filmId: string;
  shots: readonly ShotKey[];
  actions: StudioActions;
  onClose: () => void;
}) {
  const state = useFoundShots(filmId, shots);
  const key = `shots-add:${filmId}`;
  useFreshStart(actions, key);
  const error = actions.errorOf(key);
  const count = state.chosen.size;
  return (
    <Dialog
      title="Find shots in the folder"
      description={
        state.found?.length
          ? `CoWork OS found ${formatCount(state.found.length, "folder")} with numbered frames. Files stay where they are.`
          : undefined
      }
      onClose={onClose}
      onSubmit={() => {
        if (count === 0) return;
        void addFoundShots(actions, filmId, state, shots).then((added) => added && onClose());
      }}
      footer={
        <>
          <Button onClick={onClose}>{count ? "Cancel" : "Close"}</Button>
          {count > 0 && (
            <Button type="submit" variant="primary" pending={actions.isPending(key)}>
              Add {formatNumber(count)} {count === 1 ? "shot" : "shots"}
            </Button>
          )}
        </>
      }
    >
      <FoundShots state={state} shots={shots} />
      {error && <InlineError>{error}</InlineError>}
    </Dialog>
  );
}
