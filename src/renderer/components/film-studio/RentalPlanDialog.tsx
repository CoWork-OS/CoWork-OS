/** Changes until when a rented machine is planned, what it may cost, and whether it ends itself. */
import { useState } from "react";
import { rentalCapMissing, rentalPriceUnknown, type StudioRental } from "../../../shared/studio";
import { useStudioNow, type StudioActions } from "../../state/film-studio-store";
import { formatDuration, formatUsd } from "./format";
import {
  describePlannedEnd,
  END_ON_TIME_LABEL,
  END_ON_TIME_NOTE,
  endsItself,
  formatPlain,
  formatPrice,
  MAX_RENT_HOURS,
  rentPlan,
} from "./machine-model";
import { Button, Checkbox, Dialog, Field, InlineError } from "./primitives";
import { useFocusProblem, useFreshStart } from "./use-answer";

const HOUR_MS = 3_600_000;

/** No form: it can allow more money, and that needs a click on the amount, not an Enter. */
export function RentalPlanDialog({
  rental,
  actions,
  onClose,
}: {
  rental: StudioRental;
  actions: StudioActions;
  onClose: () => void;
}) {
  const now = useStudioNow();
  const unknown = rentalPriceUnknown(rental);
  const [before] = useState(() => ({
    hours: formatPlain((rental.endsAt - rental.requestedAt) / HOUR_MS),
    cap: rentalCapMissing(rental) ? "" : formatPlain(rental.capUsd),
    endWhenDone: rental.endWhenDone,
    endOnTime: rental.endOnTime === true,
  }));
  const [hoursText, setHoursText] = useState(before.hours);
  const [capText, setCapText] = useState(before.cap);
  const [endWhenDone, setEndWhenDone] = useState(before.endWhenDone);
  const [endOnTime, setEndOnTime] = useState(before.endOnTime);
  const [checked, setChecked] = useState(false);
  const key = `rental-plan:${rental.id}`;
  const focusProblem = useFocusProblem();
  useFreshStart(actions, key);

  const {
    hours,
    capUsd: cap,
    hoursUsd: total,
    usedUpAfterHours,
  } = rentPlan(rental.hourlyUsd, hoursText, capText);
  const left = hours === null ? null : rental.requestedAt + hours * HOUR_MS - now;
  const byItself = endsItself(rental.cloud);
  /** CoWork OS ends a session's machine at its budget, also where the provider ends nothing. */
  const isLimit = byItself || rental.task !== undefined;
  /** Until the amount is reached, when that comes before the hours are over. */
  const reachedIn =
    unknown || usedUpAfterHours === null
      ? null
      : rental.task && cap !== null
        ? // A session's budget goes by the real cost, which starts later than the order.
          ((cap - rental.costUsd) / rental.hourlyUsd) * HOUR_MS
        : rental.requestedAt + usedUpAfterHours * HOUR_MS - now;
  const paidLeft = isLimit ? reachedIn : null;
  const changing = hoursText !== before.hours || capText !== before.cap;
  const stopTooSoon =
    changing && rental.cloud === "runpod" && paidLeft !== null && Math.round(paidLeft) <= 60_000;
  const keepUnknownCap = unknown && before.cap === "" && capText === before.cap;
  const errors = {
    hours:
      hours === null
        ? `Use a number of hours up to ${MAX_RENT_HOURS}.`
        : hoursText !== before.hours && left !== null && left <= 60_000
          ? "Leave more than one minute to change the end, or end the machine now."
          : null,
    cap:
      changing && rental.cloud === "shadeform" && unknown && (cap === null || cap <= 0.01)
        ? "Wait for the hourly price or choose a spending limit above $0.01."
        : keepUnknownCap
          ? null
          : cap === null
            ? "Use an amount in US dollars, such as 40."
            : capText !== before.cap && cap <= rental.costUsd
              ? `It has already cost ${formatUsd(rental.costUsd)}.`
              : stopTooSoon
                ? "Leave more than one minute for Runpod to change the stop, or end the machine now."
                : null,
  };

  const save = async () => {
    setChecked(true);
    if (errors.hours || errors.cap || hours === null || (cap === null && !keepUnknownCap)) {
      focusProblem();
      return;
    }
    const answer = await actions.request(key, "rentals.update", {
      rentalId: rental.id,
      ...(hoursText === before.hours ? {} : { hours }),
      ...(capText === before.cap || cap === null ? {} : { capUsd: cap }),
      ...(endWhenDone === before.endWhenDone ? {} : { endWhenDone }),
      ...(endOnTime === before.endOnTime ? {} : { endOnTime }),
    });
    if (answer.ok) onClose();
  };
  const problem = actions.errorOf(key);
  const pending = actions.isPending(key);

  return (
    <Dialog
      title={`Planned end of ${rental.name}`}
      description={
        unknown
          ? "The hourly price is unknown. Charges may already apply."
          : `It costs ${formatPrice(rental.hourlyUsd)} an hour and has cost ${formatUsd(rental.costUsd)} so far.`
      }
      onClose={onClose}
      notice={problem ? <InlineError>Nothing was changed. {problem}</InlineError> : undefined}
      footer={
        <>
          <Button onClick={onClose}>{pending ? "Close" : "Cancel"}</Button>
          <Button variant="primary" pending={pending} onClick={() => void save()}>
            {isLimit && cap !== null && cap > rental.capUsd
              ? `Allow up to ${formatUsd(cap)}`
              : "Save"}
          </Button>
        </>
      }
    >
      <div className="fs-form-columns">
        <Field
          label="Hours in all"
          error={checked ? errors.hours : null}
          hint={
            left === null
              ? "Counted from when it was rented"
              : left > 0
                ? paidLeft !== null
                  ? "The cost limit ends it earlier"
                  : isLimit || endOnTime
                    ? `Ends in ${formatDuration(left / 1_000)}`
                    : `Planned end in ${formatDuration(left / 1_000)}, not automatic`
                : `Over for ${formatDuration(-left / 1_000)}`
          }
        >
          {(control) => (
            <input
              {...control}
              className="fs-input fs-num"
              inputMode="decimal"
              value={hoursText}
              onChange={(event) => setHoursText(event.target.value)}
            />
          )}
        </Field>
        <Field
          label={isLimit ? "Cost at most, in dollars" : "Spending alert, in dollars"}
          error={checked || stopTooSoon ? errors.cap : null}
          hint={unknown || total === null ? undefined : `${formatUsd(total)} for all the hours`}
        >
          {(control) => (
            <input
              {...control}
              className="fs-input fs-num"
              inputMode="decimal"
              value={capText}
              onChange={(event) => setCapText(event.target.value)}
            />
          )}
        </Field>
      </div>
      {paidLeft !== null && total !== null && (
        <div className="fs-price-changed" role="status">
          <span>
            {stopTooSoon
              ? "This amount leaves too little time to schedule a stop."
              : paidLeft > 0
                ? `It ends in ${formatDuration(paidLeft / 1_000)} all the same, when ${formatUsd(cap)} is used up.`
                : `${formatUsd(cap)} is used up already, so it ends all the same.`}
          </span>
          <Button size="sm" onClick={() => setCapText(formatPlain(total))}>
            Raise the limit to {formatUsd(total)}
          </Button>
        </div>
      )}
      {!isLimit && reachedIn !== null && total !== null && (
        <div className="fs-price-changed" role="status">
          <span>
            {reachedIn > 0
              ? `The alert comes in ${formatDuration(reachedIn / 1_000)}, before the planned end. It does not end the machine.`
              : "The alert amount is reached already. It does not end the machine."}
          </span>
          <Button size="sm" onClick={() => setCapText(formatPlain(total))}>
            Move the alert to {formatUsd(total)}
          </Button>
        </div>
      )}
      {!isLimit && (!rental.recovered || endOnTime) && (
        <Checkbox checked={endOnTime} onChange={setEndOnTime}>
          {END_ON_TIME_LABEL}
        </Checkbox>
      )}
      {rental.canEndWhenDone !== false || endWhenDone ? (
        <Checkbox checked={endWhenDone} onChange={setEndWhenDone}>
          {rental.task
            ? "End it by itself after its session is over, when nothing is left to save"
            : "End it by itself when all renders are over, every frame of their shots is here and no file is only there"}
        </Checkbox>
      ) : (
        <p className="fs-quiet">
          {byItself
            ? "Retrieve project files before the time or cost limit is reached."
            : "Retrieve project files before ending this machine."}
        </p>
      )}
      <p className="fs-quiet">
        {unknown
          ? "Check the provider for current charges and the scheduled stop."
          : rental.task
            ? "A session rented it, so CoWork OS ends it at the limit, whatever runs there. That needs CoWork OS open and this computer awake."
            : endOnTime
              ? END_ON_TIME_NOTE
              : describePlannedEnd(rental.cloud, rental.hourlyUsd)}
      </p>
    </Dialog>
  );
}
