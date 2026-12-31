/** Adds a shot by hand or changes its code, title, frames and folder; moves one to a place. */
import { useId, useState } from "react";
import {
  formatFrameTime,
  isShotCode,
  STUDIO_LIMITS,
  type StudioFilm,
  type StudioShot,
} from "../../../shared/studio";
import type { StudioActions } from "../../state/film-studio-store";
import { changedFields, nextShotCode } from "./film-model";
import { formatNumber } from "./format";
import { wholeNumber } from "./NewFilmDialog";
import { Button, Dialog, Field, InlineError } from "./primitives";
import { saveShot } from "./shot-saves";
import { useDialogActive, useFocusProblem, useFreshStart } from "./use-answer";

const MAX_FRAME = 9_999_999;
/** Four seconds: a usual length to start from. */
const NEW_SHOT_SECONDS = 4;

export function ShotDialog({
  film,
  shots,
  shot,
  actions,
  onClose,
  onSaved,
}: {
  film: StudioFilm;
  /** All shots of the film in order. */
  shots: readonly StudioShot[];
  /** Changes this one instead of adding one. */
  shot?: StudioShot;
  actions: StudioActions;
  onClose: () => void;
  onSaved: (shotId: string) => void;
}) {
  // As it was when the form opened: what an agent changes meanwhile is no change of the person.
  const [before] = useState(shot);
  const [start] = useState(() => shot?.frameStart ?? (shots.at(-1)?.frameEnd ?? -1) + 1);
  const [code, setCode] = useState(() => shot?.code ?? nextShotCode(shots));
  const [title, setTitle] = useState(shot?.title ?? "");
  const [first, setFirst] = useState(String(start));
  const [last, setLast] = useState(
    String(shot?.frameEnd ?? start + Math.max(1, Math.round(film.fps * NEW_SHOT_SECONDS)) - 1),
  );
  const [framesDir, setFramesDir] = useState(shot?.framesDir ?? "");
  const [checked, setChecked] = useState(false);
  const framesId = useId();
  const showProblem = useFocusProblem();

  const active = useDialogActive();
  const key = shot ? `shot-save:${shot.id}` : `shot-save:new:${film.id}`;
  // An edit may be queued behind a note on this shot before the request starts.
  const [saving, setSaving] = useState(false);
  const pending = saving || actions.isPending(key);
  useFreshStart(actions, key);
  const error = actions.errorOf(key);
  const frameStart = wholeNumber(first, 0, MAX_FRAME);
  const frameEnd = wholeNumber(last, 0, MAX_FRAME);
  const codeTaken = shots.some(
    (other) => other.id !== shot?.id && other.code.toLowerCase() === code.trim().toLowerCase(),
  );
  const codeError = !isShotCode(code.trim())
    ? "Use up to 24 letters, digits, dashes and underscores."
    : codeTaken
      ? `There is already a shot ${code.trim()}.`
      : null;
  const frameError =
    frameStart === null || frameEnd === null
      ? "Use whole numbers from 0."
      : frameEnd < frameStart
        ? "The last frame comes before the first."
        : null;
  const count =
    frameError || frameStart === null || frameEnd === null ? 0 : frameEnd - frameStart + 1;

  const badFrames = {
    "aria-describedby": framesId,
    "aria-invalid": (checked && frameError !== null) || undefined,
  };
  const typed = [code, title, first, last, framesDir].join("\n");
  const [atFirst] = useState(typed);
  const dirty = typed !== atFirst;

  const save = async () => {
    if (pending) return;
    setChecked(true);
    if (codeError || frameStart === null || frameEnd === null || frameEnd < frameStart) {
      showProblem();
      return;
    }
    const values = {
      code: code.trim(),
      title: title.trim(),
      frameStart,
      frameEnd,
      framesDir: framesDir.trim().replace(/^\.\//, "").replace(/\/+$/, ""),
    };
    setSaving(true);
    const answer = before
      ? await saveShot(actions, key, before, changedFields(before, values))
      : await actions.request(key, "shots.save", {
          filmId: film.id,
          notes: "",
          status: "todo",
          ownerSeatId: null,
          ...values,
        });
    if (!active.current) return;
    setSaving(false);
    if (answer.ok) onSaved(answer.value.id);
  };

  return (
    <Dialog
      title={shot ? `Edit ${shot.code}` : "Add a shot"}
      size="sm"
      dirty={dirty}
      busy={pending}
      onClose={onClose}
      onSubmit={() => void save()}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" pending={pending}>
            {shot ? "Save" : "Add shot"}
          </Button>
        </>
      }
    >
      <Field label="Code" error={checked ? codeError : null} hint="Agents use it too, as in s3.">
        {(control) => (
          <input
            {...control}
            className="fs-input"
            value={code}
            maxLength={24}
            autoFocus
            onChange={(event) => setCode(event.target.value)}
          />
        )}
      </Field>
      <Field label="Title" optional>
        {(control) => (
          <input
            {...control}
            className="fs-input"
            value={title}
            maxLength={STUDIO_LIMITS.name}
            onChange={(event) => setTitle(event.target.value)}
          />
        )}
      </Field>
      <div className="fs-field">
        <div className="fs-form-columns">
          <Field label="First frame">
            {(control) => (
              <input
                {...control}
                {...badFrames}
                className="fs-input fs-num"
                inputMode="numeric"
                value={first}
                onChange={(event) => setFirst(event.target.value)}
              />
            )}
          </Field>
          <Field label="Last frame">
            {(control) => (
              <input
                {...control}
                {...badFrames}
                className="fs-input fs-num"
                inputMode="numeric"
                value={last}
                onChange={(event) => setLast(event.target.value)}
              />
            )}
          </Field>
        </div>
        <p
          id={framesId}
          className="fs-field-note fs-num"
          data-error={(checked && frameError) || undefined}
        >
          {checked && frameError
            ? frameError
            : count > 0
              ? `${formatNumber(count)} frames, ${formatFrameTime(count, film.fps)} at ${film.fps} fps`
              : "–"}
        </p>
      </div>
      <Field
        label="Folder of the frames"
        optional
        hint="Below the film's folder, such as frames/s3. CoWork OS counts the frames in it."
      >
        {(control) => (
          <input
            {...control}
            className="fs-input fs-mono"
            value={framesDir}
            maxLength={STUDIO_LIMITS.path}
            spellCheck={false}
            onChange={(event) => setFramesDir(event.target.value)}
          />
        )}
      </Field>
      {error && <InlineError>{error}</InlineError>}
    </Dialog>
  );
}

export function MoveShotDialog({
  code,
  place,
  places,
  onClose,
  onMove,
}: {
  code: string;
  /** Where it is now, counted from 1. */
  place: number;
  places: number;
  onClose: () => void;
  onMove: (place: number) => void;
}) {
  const [text, setText] = useState(String(place));
  const [checked, setChecked] = useState(false);
  const wanted = wholeNumber(text, 1, places);
  return (
    <Dialog
      title={`Move ${code}`}
      size="sm"
      onClose={onClose}
      onSubmit={() => {
        setChecked(true);
        if (wanted !== null) onMove(wanted);
      }}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">
            Move
          </Button>
        </>
      }
    >
      <Field
        label="Place in the film"
        hint={`From 1 to ${places}. Now it is ${place}.`}
        error={checked && wanted === null ? `Use a whole number from 1 to ${places}.` : null}
      >
        {(control) => (
          <input
            {...control}
            className="fs-input fs-num"
            inputMode="numeric"
            value={text}
            autoFocus
            onFocus={(event) => event.target.select()}
            onChange={(event) => setText(event.target.value)}
          />
        )}
      </Field>
    </Dialog>
  );
}
