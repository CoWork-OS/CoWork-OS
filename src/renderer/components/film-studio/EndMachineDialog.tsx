/**
 * Ends a rented machine. It first shows what would be lost: work that still runs, frames that
 * are not here and files that are only there, as CoWork found them. With something to lose, or
 * when that can't be counted, the button waits for a check mark. A machine that costs money can
 * always be ended.
 */
import { useState, type ReactNode } from "react";
import {
  STUDIO_CLOUD_LABELS,
  rentalPriceUnknown,
  type StudioEndReview,
  type StudioRental,
} from "../../../shared/studio";
import type { StudioActions } from "../../state/film-studio-store";
import { formatCount } from "../../utils/plural";
import { formatNumber, formatUsd } from "./format";
import { formatPrice } from "./machine-model";
import { Button, Checkbox, Dialog, InlineError, LoadingNote } from "./primitives";
import { useFreshStart, useStudioAnswer } from "./use-answer";

export interface EndMachineDialogProps {
  rental: StudioRental;
  /** Changes when jobs on the machine change, so that the review is counted again. */
  version: string;
  actions: StudioActions;
  onClose: () => void;
}

export function EndMachineDialog({ rental, version, actions, onClose }: EndMachineDialogProps) {
  const { data, error, reading, refresh } = useStudioAnswer(
    "rentals.reviewEnd",
    { rentalId: rental.id },
    version,
  );
  const key = `rental-end:${rental.id}`;
  const review = error ? null : data;
  const signature = review?.reviewId ?? "unchecked";
  const [accepted, setAccepted] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  useFreshStart(actions, key);

  const loses = !review || review.runningJobs.length > 0 || review.unsaved.length > 0;
  const agreed = !loses || accepted === signature;
  const problem = actions.errorOf(key);
  const ordered = actions.isPending(key);
  const end = async () => {
    if (reading || ordered || (!review && !error)) return;
    if (!agreed) {
      setAsked(true);
      return;
    }
    const answer = await actions.request(key, "rentals.end", {
      rentalId: rental.id,
      confirmation: review ? { reviewId: review.reviewId } : { withoutReview: true },
    });
    if (answer.ok) return onClose();
    setAccepted(null);
    setAsked(false);
    await refresh();
  };

  return (
    <Dialog
      title={`End ${rental.name}?`}
      description={`${rental.title} at ${STUDIO_CLOUD_LABELS[rental.cloud]}, ${rentalPriceUnknown(rental) ? "hourly price unknown" : `${formatPrice(rental.hourlyUsd)} an hour`}`}
      onClose={onClose}
      notice={
        ordered ? (
          <p className="fs-quiet" role="status">
            Checking and requesting the end. Closing this window won’t cancel the request.
          </p>
        ) : problem ? (
          <InlineError>The machine is not ended. {problem}</InlineError>
        ) : undefined
      }
      footer={
        <>
          <Button onClick={onClose}>{ordered ? "Close" : "Keep the machine"}</Button>
          <Button variant="danger" pending={ordered || reading} onClick={() => void end()}>
            End it and erase its disk
          </Button>
        </>
      }
    >
      {reading && <LoadingNote>Counting what is not saved…</LoadingNote>}
      {error && (
        <InlineError onRetry={() => void refresh()} retryLabel={reading ? "Trying…" : "Try again"}>
          CoWork OS can't tell what is on the machine now. {error}
        </InlineError>
      )}
      {!reading && review && <EndReview review={review} rental={rental} />}
      {!reading && loses && !ordered && (
        <div className="fs-field">
          <Checkbox
            checked={accepted === signature}
            onChange={(on) => {
              setAccepted(on ? signature : null);
              setAsked(false);
            }}
          >
            {review && !review.unsaved.some((entry) => entry.id === UNREADABLE_FILES)
              ? "I don't need what is listed above"
              : "End it without knowing"}
          </Checkbox>
          {asked && !agreed && (
            <p className="fs-field-note" data-error="true" role="alert">
              Check this first. What is only on the machine can't be brought back later.
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}

/** Ids of `StudioEndReview` that stand for no render of the list. */
const OTHER_WORK = new Set(["agents", "commands", "cards", "activity"]);
const isFiles = (entry: { id: string }) => /^files(?::|$)/.test(entry.id);
const UNREADABLE_FILES = "files";

export function EndReview({ review, rental }: { review: StudioEndReview; rental: StudioRental }) {
  const cloud = STUDIO_CLOUD_LABELS[rental.cloud];
  const isProject = rental.canEndWhenDone === false;
  const renders = review.runningJobs.filter((entry) => !OTHER_WORK.has(entry.id));
  const others = review.runningJobs.filter((entry) => OTHER_WORK.has(entry.id));
  const frames = review.unsaved.filter((entry) => !isFiles(entry));
  const files = review.unsaved.filter(isFiles);
  const missing = frames.reduce((sum, job) => sum + job.missing, 0);
  const unknown = files.filter((entry) => entry.id === UNREADABLE_FILES);
  const onlyThere = files.filter((entry) => entry.id !== UNREADABLE_FILES);
  return (
    <>
      <Loss
        title={`${formatCount(renders.length, isProject ? "job" : "render")} still running`}
        entries={renders}
      />
      <Loss title={renders.length > 0 ? "Other work there" : "Still at work"} entries={others} />
      <Loss
        title={
          missing > 0
            ? `${formatCount(missing, "frame")} not here yet`
            : "Frames that are not checked yet"
        }
        entries={frames}
        note={(job) => (job.missing > 0 ? `${formatNumber(job.missing)} missing` : "not checked")}
      />
      <Loss title="Files that would be lost" entries={onlyThere} />
      <Loss title="Files not compared" entries={unknown} />
      {review.runningJobs.length === 0 && review.unsaved.length === 0 && (
        <p>
          {isProject
            ? "CoWork OS found no running jobs or unsaved project files."
            : rental.state === "unknown" || !rental.machineId
              ? "CoWork OS has started no render on it."
              : "No render runs, and all frames CoWork OS knows of are here and identical."}
        </p>
      )}
      <p>
        {cloud} erases the machine with everything on its disk: caches, logs, installed programs and
        files CoWork OS did not bring back. Files on this computer stay.
      </p>
      <p>
        {rentalPriceUnknown(rental)
          ? `The hourly price is unknown. Charges can continue until ${cloud} confirms the end.`
          : rental.state === "unknown"
            ? `${cloud} gave no clear answer to the request, so it may be costing you money already. CoWork OS ends the machine as soon as it finds it.`
            : `It has cost ${formatUsd(review.costUsd)} so far. It stops costing money when ${cloud} confirms the end.`}
      </p>
    </>
  );
}

function Loss<Entry extends { id: string; name: string }>({
  title,
  entries,
  note,
}: {
  title: string;
  entries: readonly Entry[];
  note?: (entry: Entry) => ReactNode;
}) {
  if (entries.length === 0) return null;
  return (
    <div className="fs-loss">
      <h3>{title}</h3>
      <ul>
        {entries.map((entry) => (
          <li key={entry.id}>
            {note ? <span className="fs-truncate">{entry.name}</span> : entry.name}
            {note && <span className="fs-num fs-quiet">{note(entry)}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
