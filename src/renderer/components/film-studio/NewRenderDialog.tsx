import type { StudioPageData } from "../../state/film-studio-store";
/**
 * Starts a command on a machine for a shot. The shot fills in the frames; its last render, or
 * else the film's, fills in the command and the files. The film's code goes along, so that the
 * machine draws the scene of today. A machine that costs money is never chosen beforehand.
 */
import { useState } from "react";
import { FolderOpen } from "lucide-react";
import {
  shotFrameCount,
  isFilmProject,
  STUDIO_LIMITS,
  type StudioCodePreview,
  type StudioJob,
  type StudioJobInput,
  type StudioMachine,
  type StudioMachinesSnapshot,
} from "../../../shared/studio";
import { useStudioNow, type StudioActions } from "../../state/film-studio-store";
import { formatCount } from "../../utils/plural";
import { isJobOpen, shotsInOrder, unpricedRental } from "./film-model";
import { formatBytes, formatDuration, formatLoad, formatUsd } from "./format";
import {
  ceilCents,
  describeCards,
  formatPrice,
  pathBelow,
  pathLines,
  plannedEndAt,
  positiveNumber,
  renderDraft,
  type RenderDraft,
} from "./machine-model";
import { wholeNumber } from "./NewFilmDialog";
import { Button, Checkbox, Dialog, Field, InlineError, RelativeTime } from "./primitives";
import { useFocusProblem, useFreshStart, useStudioAnswer } from "./use-answer";

const MAX_FRAME = 99_999_999;

/** Each opened form has its own request, so that one can be closed and another one started. */
let formsOpened = 0;

export interface NewRenderDialogProps {
  snapshot: StudioPageData;
  machines: StudioMachinesSnapshot | null;
  /** Chosen at first. */
  shotId: string | null;
  /** One that never started: everything it named is filled in, also its machine. */
  repeat?: StudioJob;
  actions: StudioActions;
  onClose: () => void;
  /** The render was started; it is in the list now. */
  onStarted: (jobId: string) => void;
}

/** The only machine when it is free of charge, else none. */
export function firstMachine(machines: readonly StudioMachine[]): string {
  const [only, ...others] = machines;
  return only && others.length === 0 && !only.hourlyUsd && !only.rentalId ? only.id : "";
}

export function machineLine(machine: StudioMachine): string {
  const cards = describeCards(machine.gpus);
  const price = unpricedRental(machine)
    ? "Rate unknown"
    : machine.hourlyUsd === undefined
      ? ""
      : `${formatPrice(machine.hourlyUsd)}/h`;
  const reach = {
    yes:
      machine.runningJobs > 0
        ? `${formatCount(machine.runningJobs, "job")} running`
        : machine.rentalId
          ? "idle"
          : "free",
    no: "does not answer",
    needs_trust: "waits for trust",
    unknown: "not read yet",
  }[machine.reachable];
  return [machine.name, cards, price, reach].filter(Boolean).join(" · ");
}

export function NewRenderDialog({
  snapshot,
  machines,
  shotId: firstShotId,
  repeat,
  actions,
  onClose,
  onStarted,
}: NewRenderDialogProps) {
  const now = useStudioNow();
  const { film, jobs, workspacePath } = snapshot;
  const movie = isFilmProject(film);
  const shots = shotsInOrder(snapshot);
  const list = machines?.machines.filter((entry) => !entry.startBlocked) ?? [];
  const blocked = list.length === 0 ? machines?.machines[0]?.startBlocked : undefined;
  const shotOf = (id: string | null) => shots.find((shot) => shot.id === id);
  const [first] = useState(() => renderDraft(shotOf(firstShotId), movie ? jobs : [], repeat));
  const [shotId, setShotId] = useState<string | null>(shotOf(firstShotId)?.id ?? null);
  const [machineId, setMachineId] = useState(() =>
    repeat && list.some((entry) => entry.id === repeat.machineId)
      ? repeat.machineId
      : firstMachine(list),
  );
  const [from, setFrom] = useState(first.from);
  const [otherShot, setOtherShot] = useState(first.otherShot);
  const [draft, setDraft] = useState<RenderDraft>(first.draft);
  /** What the person typed is not replaced when they choose another shot. */
  const [typed, setTyped] = useState<ReadonlySet<keyof RenderDraft>>(new Set());
  const [upload, setUpload] = useState(first.upload.join("\n"));
  const [uploadTyped, setUploadTyped] = useState(false);
  const [sendCode, setSendCode] = useState(movie && first.sendCode);
  const [codeChosen, setCodeChosen] = useState(false);
  const code = useStudioAnswer("jobs.preview", sendCode ? { filmId: film.id } : null);
  const [uploadProblem, setUploadProblem] = useState<string | null>(null);
  /** Null means every card. */
  const [cards, setCards] = useState<ReadonlySet<number> | null>(() =>
    repeat && repeat.gpus.length > 0 ? new Set(repeat.gpus) : null,
  );
  const [bringBack, setBringBack] = useState(true);
  const [checked, setChecked] = useState(false);
  const [key] = useState(() => {
    formsOpened += 1;
    return `job-start:${film.id}:${formsOpened}`;
  });
  const focusProblem = useFocusProblem();
  useFreshStart(actions, key);

  const machine = list.find((entry) => entry.id === machineId);
  const rental = machines?.rentals.find((entry) => entry.id === machine?.rentalId);
  const shot = shotOf(shotId);
  const filmFolder = [workspacePath, film.folder].filter(Boolean).join("/");

  const type = (field: keyof RenderDraft, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setTyped((current) => new Set(current).add(field));
  };
  const chooseShot = (id: string | null) => {
    const next = renderDraft(shotOf(id), jobs);
    setShotId(id);
    setFrom(next.from);
    setOtherShot(next.otherShot);
    if (!uploadTyped) setUpload(next.upload.join("\n"));
    if (!codeChosen) setSendCode(next.sendCode);
    setDraft((current) => {
      const merged = { ...next.draft };
      for (const field of typed) merged[field] = current[field];
      return merged;
    });
  };
  const chooseFiles = async () => {
    setUploadProblem(null);
    try {
      const files = (await window.electronAPI.selectFiles(filmFolder)) ?? [];
      const inside = files.map((file) => pathBelow(filmFolder, file.path));
      const paths = inside.filter((path): path is string => path !== null);
      if (paths.length < inside.length) {
        setUploadProblem("Files outside the project folder can't be sent, so they were left out.");
      }
      if (paths.length > 0) {
        setUpload((text) => pathLines(`${text}\n${paths.join("\n")}`).join("\n"));
        setUploadTyped(true);
      }
    } catch (error) {
      setUploadProblem(error instanceof Error ? error.message : String(error));
    }
  };

  const hours = positiveNumber(draft.hours, STUDIO_LIMITS.jobHours);
  const start = wholeNumber(draft.start, 0, MAX_FRAME);
  const end = wholeNumber(draft.end, 0, MAX_FRAME);
  const remoteDir = pathLines(draft.remoteDir)[0] ?? "";
  const counted = movie && remoteDir !== "";
  const chosenCards = machine
    ? machine.gpus.map((gpu) => gpu.index).filter((index) => cards === null || cards.has(index))
    : [];
  const errors = {
    machine: machine
      ? machine.reachable === "needs_trust"
        ? `Trust the key of ${machine.name} first.`
        : null
      : "Choose where it runs.",
    name: draft.name.trim() ? null : "Give the job a name.",
    command: draft.command.trim() ? null : "Write the command to run.",
    cards: machine && machine.gpus.length > 0 && chosenCards.length === 0 ? "Choose a card." : null,
    frames: !counted
      ? null
      : start === null || end === null
        ? "Use whole frame numbers."
        : end < start
          ? "The last frame comes before the first."
          : null,
    hours: hours === null ? `Use a number up to ${STUDIO_LIMITS.jobHours}.` : null,
  };
  const shown = (field: keyof typeof errors) => (checked ? errors[field] : null);
  const files = pathLines(upload);
  const problem = actions.errorOf(key);
  const pending = actions.isPending(key);

  const save = async () => {
    setChecked(true);
    if (pending) return;
    if (Object.values(errors).some(Boolean) || !machine || hours === null) {
      focusProblem();
      return;
    }

    const input: StudioJobInput = {
      filmId: film.id,
      shotId,
      machineId: machine.id,
      name: draft.name.trim(),
      command: draft.command.trim(),
      gpus: chosenCards,
      hours,
      upload: files,
      sendCode,
      ...(counted && start !== null && end !== null ? { frames: { remoteDir, start, end } } : {}),
      bringBack: bringBack && counted,
    };
    const answer = await actions.request(key, "jobs.start", input);
    if (answer.ok) onStarted(answer.value.id);
  };

  const open = machine
    ? (machines?.jobs ?? []).filter((job) => job.machineId === machine.id && isJobOpen(job)).length
    : 0;
  const rentLeft = rental ? (plannedEndAt(rental) - now) / 1_000 : null;

  return (
    <Dialog
      size="lg"
      title={movie ? "New render" : "New job"}
      dirty={!pending && (typed.size > 0 || uploadTyped)}
      description={
        repeat && from?.id === repeat.id ? (
          `${repeat.name} never started. Its command and files are filled in below.`
        ) : from ? (
          <>
            Command and files are from {from.name}, <RelativeTime at={from.startedAt} />.
          </>
        ) : movie ? (
          "Runs in the film's folder on the machine and goes on when CoWork OS is closed."
        ) : (
          "Runs in " +
          (snapshot.serverFolder ?? "the project folder") +
          " under the machine’s base folder. Continues after CoWork OS closes."
        )
      }
      onClose={onClose}
      onSubmit={() => void save()}
      notice={
        pending ? (
          <p className="fs-quiet" role="status">
            Starting the job. You can close this window and follow progress in Machines.
          </p>
        ) : problem ? (
          <InlineError>It was not started. {problem}</InlineError>
        ) : !movie ? (
          <p className="fs-field-note">
            {files.length
              ? "Only the listed inputs will be sent. A different remote copy is backed up before replacement."
              : "No inputs will be sent. This command uses files already on the machine."}{" "}
            Retrieve results from the job’s Server files action.
          </p>
        ) : !sendCode ? (
          <p className="fs-field-note" data-tone="warning">
            {files.length === 0
              ? "No files are sent. The machine draws with what it already has."
              : "The film's code is not sent. The machine uses the code it already has."}
          </p>
        ) : undefined
      }
      footer={
        <>
          <p className="fs-footer-note fs-num">
            <RenderCost machine={machine} hours={hours} />
          </p>
          <Button onClick={onClose}>{pending ? "Close" : "Cancel"}</Button>
          <Button type="submit" variant="primary" pending={pending} disabled={!!blocked}>
            {machine ? `Start on ${machine.name}` : movie ? "Start render" : "Start job"}
          </Button>
        </>
      }
    >
      <div className={movie ? "fs-form-pair" : undefined}>
        {movie && (
          <Field label="Shot" optional>
            {(control) => (
              <select
                {...control}
                className="fs-input"
                value={shotId ?? ""}
                onChange={(event) => chooseShot(event.target.value || null)}
              >
                <option value="">No shot</option>
                {shots.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {[entry.code, entry.title, formatCount(shotFrameCount(entry), "frame")]
                      .filter(Boolean)
                      .join(" · ")}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        <Field label="Name" error={shown("name")}>
          {(control) => (
            <input
              {...control}
              className="fs-input"
              value={draft.name}
              maxLength={STUDIO_LIMITS.name}
              onChange={(event) => type("name", event.target.value)}
            />
          )}
        </Field>
      </div>

      <Field
        label="Machine"
        error={shown("machine")}
        hint={
          list.length === 0
            ? (blocked ?? "There is no machine yet. Rent one, or add your own in Settings.")
            : machine?.reachable === "no"
              ? `${machine.name} does not answer right now, so the start may fail.`
              : open > 0
                ? `${formatCount(open, movie ? "render" : "job")} already ${open === 1 ? "runs" : "run"} there and may share the cards.`
                : undefined
        }
      >
        {(control) => (
          <select
            {...control}
            className="fs-input"
            value={machineId}
            disabled={list.length === 0}
            onChange={(event) => {
              setMachineId(event.target.value);
              setCards(null);
            }}
          >
            <option value="">Choose a machine</option>
            {list.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {machineLine(entry)}
              </option>
            ))}
          </select>
        )}
      </Field>

      {machine && machine.gpus.length > 1 && (
        <fieldset
          className="fs-cards"
          tabIndex={-1}
          data-invalid={shown("cards") ? true : undefined}
        >
          <legend>Cards</legend>
          <div className="fs-row">
            {machine.gpus.map((gpu) => (
              <Checkbox
                key={gpu.index}
                checked={cards === null || cards.has(gpu.index)}
                onChange={(on) => {
                  const next = new Set(chosenCards);
                  if (on) next.add(gpu.index);
                  else next.delete(gpu.index);
                  setCards(next);
                }}
              >
                <span className="fs-num">
                  GPU {gpu.index}{" "}
                  <span className="fs-quiet">
                    {gpu.utilization === null
                      ? ""
                      : gpu.utilization < 1
                        ? "idle"
                        : `${formatLoad(gpu.utilization)} busy`}
                  </span>
                </span>
              </Checkbox>
            ))}
          </div>
          {shown("cards") && (
            <p className="fs-field-note" data-error="true" role="alert">
              {errors.cards}
            </p>
          )}
        </fieldset>
      )}

      <Field
        label="Command"
        error={shown("command")}
        hint={
          !movie
            ? "Use a foreground command. Write results to named files under the project folder."
            : otherShot && shot && !typed.has("command")
              ? `This command drew something else. Change it for ${shot.code}.`
              : "It must stay in the foreground until the work is over; end background workers with wait. Let it skip frames that are already there, so that it can fill gaps later."
        }
      >
        {(control) => (
          <textarea
            {...control}
            className="fs-input fs-mono"
            rows={4}
            spellCheck={false}
            value={draft.command}
            maxLength={STUDIO_LIMITS.command}
            placeholder={
              !movie
                ? "wc -w chapters/*.md > counts.txt"
                : shot
                  ? `blender -b --factory-startup -P src/render.py -- --shot ${shot.code}`
                  : "blender -b scene.blend -a"
            }
            onChange={(event) => type("command", event.target.value)}
          />
        )}
      </Field>

      {movie && (
        <div className="fs-field">
          <Checkbox
            checked={sendCode}
            onChange={(on) => {
              setSendCode(on);
              setCodeChosen(true);
            }}
          >
            Send the film's code
          </Checkbox>
          {sendCode && <CodeNote code={code.data} error={code.error} />}
        </div>
      )}

      <div className="fs-field">
        <Field
          label={movie ? "Other files to send first" : "Input files and folders"}
          optional
          error={uploadProblem}
          hint={
            movie
              ? "Add .blend files, textures and models here. One file or folder of the film per line."
              : "One project-relative path per line. Leave empty to send nothing."
          }
        >
          {(control) => (
            <textarea
              {...control}
              className="fs-input fs-mono"
              rows={2}
              spellCheck={false}
              value={upload}
              placeholder={movie ? "assets/town.blend\ntextures" : "chapters/opening.md"}
              onChange={(event) => {
                setUpload(event.target.value);
                setUploadTyped(true);
              }}
            />
          )}
        </Field>
        <div>
          <Button size="sm" icon={FolderOpen} onClick={() => void chooseFiles()}>
            Choose files…
          </Button>
        </div>
      </div>

      <div className={movie ? "fs-render-numbers" : undefined}>
        {movie && (
          <>
            <Field
              label="Folder of the frames"
              optional
              hint={
                counted
                  ? "On the machine, inside the film's folder there"
                  : "Without it CoWork OS can't count frames or bring them back."
              }
            >
              {(control) => (
                <input
                  {...control}
                  className="fs-input fs-mono"
                  spellCheck={false}
                  value={draft.remoteDir}
                  onChange={(event) => type("remoteDir", event.target.value)}
                />
              )}
            </Field>
            <Field label="First frame" error={shown("frames")}>
              {(control) => (
                <input
                  {...control}
                  className="fs-input fs-num"
                  inputMode="numeric"
                  disabled={!counted}
                  value={draft.start}
                  onChange={(event) => type("start", event.target.value)}
                />
              )}
            </Field>
            <Field label="Last frame">
              {(control) => (
                <input
                  {...control}
                  className="fs-input fs-num"
                  inputMode="numeric"
                  disabled={!counted}
                  value={draft.end}
                  onChange={(event) => type("end", event.target.value)}
                />
              )}
            </Field>
          </>
        )}
        <Field label="Stop after, hours" error={shown("hours")}>
          {(control) => (
            <input
              {...control}
              className="fs-input fs-num"
              inputMode="decimal"
              value={draft.hours}
              onChange={(event) => type("hours", event.target.value)}
            />
          )}
        </Field>
      </div>

      {movie && (
        <Checkbox checked={bringBack && counted} disabled={!counted} onChange={setBringBack}>
          Bring finished frames back while it runs. Files here that differ are never replaced.
        </Checkbox>
      )}
      {rental && rentLeft !== null && hours !== null && rentLeft < hours * 3_600 && (
        <p className="fs-field-note" data-tone="warning">
          {rentLeft > 0
            ? `The planned end of ${machine?.name} is in ${formatDuration(rentLeft)}, before the job time limit.`
            : `The planned end of ${machine?.name} has passed.`}
        </p>
      )}
    </Dialog>
  );
}

/** What the check mark means right now, counted by CoWork in the film's folder. */
export function CodeNote({
  code,
  error,
}: {
  code: StudioCodePreview | null;
  error: string | null;
}) {
  if (error) {
    return (
      <p className="fs-field-note" data-error="true" role="alert">
        {error}
      </p>
    );
  }
  if (!code) return <p className="fs-field-note">Counting scripts and settings…</p>;
  const { files, bytes, leftOut } = code;
  return (
    <>
      <p className="fs-field-note fs-num">
        {files === 0
          ? "The film's folder has no scripts or settings to send."
          : `${formatCount(files, "file")} with scripts, settings and notes, ${formatBytes(bytes)} in all. Only what changed is sent.`}
      </p>
      {leftOut && (
        <p className="fs-field-note" data-tone="warning">
          Not sent: {leftOut.example}
          {leftOut.files > 1 && ` and ${formatCount(leftOut.files - 1, "other file")}`}. Files over{" "}
          {STUDIO_LIMITS.codeFileBytes / 1_000_000} MB, links and files that may hold keys stay
          here.
        </p>
      )}
    </>
  );
}

/** The machine costs the same whether it draws or not, so this is no extra price. */
export function RenderCost({
  machine,
  hours,
}: {
  machine: StudioMachine | undefined;
  hours: number | null;
}) {
  if (!machine) return null;
  if (!machine.hourlyUsd) {
    return <>{machine.rentalId ? "Its price is not known" : "No price is set for this machine"}</>;
  }
  return (
    <>
      {formatPrice(machine.hourlyUsd)} an hour
      {hours !== null &&
        `, at most ${formatUsd(ceilCents(machine.hourlyUsd * hours))} until the time limit`}
    </>
  );
}
