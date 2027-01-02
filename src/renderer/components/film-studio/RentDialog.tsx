/**
 * Rents a GPU in two steps: choose one of the offers, then name, time and the most it may cost.
 * Nothing is chosen beforehand. The button names the price; when the provider's price is higher
 * than the one on screen, nothing is rented, the new price is shown and needs another click.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, RefreshCw } from "lucide-react";
import {
  STUDIO_CLOUD_LABELS,
  STUDIO_CLOUDS,
  STUDIO_LIMITS,
  type StudioCloudId,
  type StudioMachinesSnapshot,
  type StudioMethods,
  type StudioOffer,
  type StudioRental,
} from "../../../shared/studio";
import type { StudioActions } from "../../state/film-studio-store";
import { formatCount } from "../../utils/plural";
import { CloudKeyForm } from "./CloudKeys";
import { formatDuration, formatUsd } from "./format";
import {
  describePlannedEnd,
  END_ON_TIME_LABEL,
  END_ON_TIME_NOTE,
  describeRental,
  endsItself,
  formatPlain,
  formatPrice,
  freeMachineName,
  isRentalClosed,
  openPriceUnknown,
  MAX_RENT_HOURS,
  OFFER_FILTERS,
  offerGroups,
  rentPlan,
  type OfferFilter,
} from "./machine-model";
import {
  Button,
  Checkbox,
  Chip,
  CloudIcon,
  Dialog,
  Field,
  InlineError,
  LoadingNote,
  RelativeTime,
  Segmented,
} from "./primitives";
import { useFocusProblem, useFreshStart, useStudioAnswer, type StudioAnswer } from "./use-answer";

const RENT_KEY = "rent";

const CLOUD_ICONS: Record<StudioCloudId, (props: { size?: number }) => ReactNode> = {
  lambda: ({ size }) => <CloudIcon cloud="lambda" size={size} />,
  shadeform: ({ size }) => <CloudIcon cloud="shadeform" size={size} />,
  runpod: ({ size }) => <CloudIcon cloud="runpod" size={size} />,
};

export interface RentDialogProps {
  snapshot: StudioMachinesSnapshot;
  /** Alerts about the machine name this film. */
  filmId: string | null;
  allowFrameCompletion?: boolean;
  actions: StudioActions;
  onClose: () => void;
}

export function RentDialog({
  snapshot,
  filmId,
  allowFrameCompletion = true,
  actions,
  onClose,
}: RentDialogProps) {
  const connected = snapshot.clouds.filter((account) => account.hasKey);
  const [offer, setOffer] = useState<StudioOffer | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [filters, setFilters] = useState<ReadonlySet<OfferFilter>>(new Set());
  const connect = connected.length === 0 || connecting;
  const answer = useStudioAnswer(
    "clouds.offers",
    connected.length > 0 ? {} : null,
    connected.map((account) => account.cloud).join(),
  );

  if (offer) {
    return (
      <RentForm
        offer={offer}
        snapshot={snapshot}
        filmId={filmId}
        allowFrameCompletion={allowFrameCompletion}
        actions={actions}
        onBack={() => setOffer(null)}
        onPriceChanged={() => void answer.refresh()}
        onClose={onClose}
      />
    );
  }
  return (
    <Dialog
      size="lg"
      title="Rent a GPU"
      description={
        connect
          ? "You rent with your own account. CoWork OS needs a key of it, and rents nothing without your approval."
          : "Prices are for the whole machine. The next step shows what it costs in all."
      }
      onClose={onClose}
      footer={
        connect ? undefined : (
          <>
            <span className="fs-footer-note">
              {answer.data && (
                <>
                  Prices read <RelativeTime at={answer.data.at} />
                </>
              )}
            </span>
            {connected.length < STUDIO_CLOUDS.length && (
              <Button variant="plain" onClick={() => setConnecting(true)}>
                Connect another company
              </Button>
            )}
            <Button icon={RefreshCw} pending={answer.reading} onClick={() => void answer.refresh()}>
              Read prices again
            </Button>
          </>
        )
      }
    >
      {connect ? (
        <ConnectCloud
          clouds={snapshot.clouds.filter((account) => !account.hasKey).map(({ cloud }) => cloud)}
          actions={actions}
          onSaved={() => setConnecting(false)}
          onCancel={connected.length > 0 ? () => setConnecting(false) : undefined}
        />
      ) : (
        <Offers answer={answer} filters={filters} onFilters={setFilters} onChoose={setOffer} />
      )}
    </Dialog>
  );
}

export function ConnectCloud({
  clouds,
  actions,
  onSaved,
  onCancel,
}: {
  clouds: readonly StudioCloudId[];
  actions: StudioActions;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const [chosen, setChosen] = useState<StudioCloudId | null>(clouds[0] ?? null);
  const cloud = chosen && clouds.includes(chosen) ? chosen : clouds[0];
  if (!cloud) return null;
  return (
    <>
      <div>
        <Segmented<StudioCloudId>
          label="Company"
          value={cloud}
          onChange={setChosen}
          options={clouds.map((id) => ({
            value: id,
            label: STUDIO_CLOUD_LABELS[id],
            icon: CLOUD_ICONS[id],
          }))}
        />
      </div>
      <CloudKeyForm
        key={cloud}
        cloud={cloud}
        actions={actions}
        onSaved={onSaved}
        onCancel={onCancel}
      />
    </>
  );
}

// ---- Offers ----------------------------------------------------------------------------------

export function Offers({
  answer: { data, error, loading, refresh },
  filters,
  onFilters,
  onChoose,
}: {
  answer: Pick<
    StudioAnswer<StudioMethods["clouds.offers"]["output"]>,
    "data" | "error" | "loading" | "refresh"
  >;
  filters: ReadonlySet<OfferFilter>;
  onFilters: (filters: ReadonlySet<OfferFilter>) => void;
  onChoose: (offer: StudioOffer) => void;
}) {
  const groups = offerGroups(data?.offers ?? [], filters);
  const toggle = (filter: OfferFilter) => {
    const next = new Set(filters);
    if (!next.delete(filter)) next.add(filter);
    onFilters(next);
  };
  return (
    <>
      <div className="fs-row" role="group" aria-label="Show only">
        {(Object.keys(OFFER_FILTERS) as OfferFilter[]).map((filter) => (
          <button
            key={filter}
            type="button"
            className="fs-toggle"
            aria-pressed={filters.has(filter)}
            title={OFFER_FILTERS[filter].hint}
            onClick={() => toggle(filter)}
          >
            {OFFER_FILTERS[filter].label}
          </button>
        ))}
      </div>
      {error && (
        <InlineError onRetry={() => void refresh()}>The prices can't be read. {error}</InlineError>
      )}
      {data?.problems.map((problem) => (
        <InlineError key={problem.cloud}>
          {STUDIO_CLOUD_LABELS[problem.cloud]}: {problem.message}
        </InlineError>
      ))}
      {loading && <LoadingNote>Reading prices…</LoadingNote>}
      {data && groups.length === 0 && (
        <p className="fs-quiet">
          {data.offers.length === 0 ? "No machine is offered right now." : "Nothing fits. "}
          {data.offers.length > 0 && filters.size > 0 && (
            <Button size="sm" onClick={() => onFilters(new Set())}>
              Show all {data.offers.length}
            </Button>
          )}
        </p>
      )}
      {groups.map((group) => (
        <section key={group.key} className="fs-offers" aria-label={group.gpuModel}>
          <header>
            <h3>{group.gpuModel}</h3>
            <span className="fs-quiet fs-num">{group.vramGb} GB each</span>
            <span className="fs-quiet" title="Cycles draws faster on cards with these cores">
              {group.rayTracing === null
                ? "Ray tracing unknown"
                : group.rayTracing
                  ? "Ray tracing"
                  : "No ray tracing"}
            </span>
          </header>
          <ul className="fs-list">
            {group.offers.map((offer) => (
              <OfferRow key={offer.id} offer={offer} onChoose={onChoose} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function OfferRow({
  offer,
  onChoose,
}: {
  offer: StudioOffer;
  onChoose: (offer: StudioOffer) => void;
}) {
  const parts = [
    offer.container && "Container, not a full machine",
    offer.vcpus !== undefined && `${offer.vcpus} CPUs`,
    offer.memoryGb !== undefined && `${Math.round(offer.memoryGb)} GB RAM`,
    offer.diskGb !== undefined && `${Math.round(offer.diskGb)} GB disk`,
  ].filter(Boolean);
  const cloud = STUDIO_CLOUD_LABELS[offer.cloud];
  const seller = offer.soldBy ? `${offer.soldBy} through ${cloud}` : cloud;
  return (
    <li className="fs-offer" data-sold-out={!offer.available || undefined}>
      <span className="fs-num">{formatCount(offer.gpuCount, "card")}</span>
      <span className="fs-offer-place">
        <span className="fs-truncate">
          {offer.available ? offer.regionLabel : "Sold out"} · {seller}
        </span>
        <span className="fs-quiet fs-truncate">{parts.join(", ")}</span>
      </span>
      <span className="fs-offer-price fs-num">
        <strong>{formatPrice(offer.hourlyUsd)}/h</strong>
        {offer.gpuCount > 1 && (
          <span className="fs-quiet">{formatPrice(offer.hourlyUsd / offer.gpuCount)} a card</span>
        )}
      </span>
      <Button
        size="sm"
        disabled={!offer.available}
        aria-label={`Choose ${offer.title}, ${offer.regionLabel}, ${seller}, ${formatPrice(offer.hourlyUsd)} an hour`}
        onClick={() => onChoose(offer)}
      >
        Choose
      </Button>
    </li>
  );
}

// ---- Name, time and money --------------------------------------------------------------------

/** No form: Enter in a field must never rent a machine. Only a click on the price does. */
export function RentForm({
  offer,
  snapshot,
  filmId,
  allowFrameCompletion = true,
  actions,
  onBack,
  onPriceChanged,
  onClose,
}: {
  offer: StudioOffer;
  snapshot: StudioMachinesSnapshot;
  filmId: string | null;
  allowFrameCompletion?: boolean;
  actions: StudioActions;
  onBack: () => void;
  /** The offers behind this step still show the old price. */
  onPriceChanged: () => void;
  onClose: () => void;
}) {
  const eraseId = useId();
  const taken = [...snapshot.machines, ...snapshot.rentals.filter((one) => !isRentalClosed(one))];
  const [name, setName] = useState(() =>
    freeMachineName(
      offer.cloud,
      taken.map((one) => one.name),
    ),
  );
  const [hourlyUsd, setHourlyUsd] = useState(offer.hourlyUsd);
  const [oldUsd, setOldUsd] = useState<number | null>(null);
  const [hoursText, setHoursText] = useState("8");
  /** Null follows the hours; an empty text only stands while the field is being changed. */
  const [capText, setCapText] = useState<string | null>(null);
  const [endWhenDone, setEndWhenDone] = useState(false);
  const [endOnTime, setEndOnTime] = useState(false);
  const [checked, setChecked] = useState(false);
  const [result, setResult] = useState<StudioRental | null>(null);
  const focusProblem = useFocusProblem();
  const newPrice = useRef<HTMLDivElement>(null);
  useFreshStart(actions, RENT_KEY);
  // Off the button, so that a key pressed twice does not accept a price nobody has read.
  useEffect(() => newPrice.current?.focus(), [oldUsd, hourlyUsd]);

  const cloud = STUDIO_CLOUD_LABELS[offer.cloud];
  const plan = rentPlan(hourlyUsd, hoursText, capText);
  const byItself = endsItself(offer.cloud);
  const followed = plan.hoursUsd === null ? "" : formatPlain(plan.hoursUsd);
  const errors = {
    name: !name.trim()
      ? "Give the machine a name."
      : taken.some((one) => one.name.toLowerCase() === name.trim().toLowerCase())
        ? "There is already a machine with this name."
        : null,
    hours: plan.hours === null ? `Use a number of hours up to ${MAX_RENT_HOURS}.` : null,
    cap:
      plan.capUsd === null && !(capText === null && plan.hours === null)
        ? "Use an amount in US dollars, such as 40."
        : null,
  };
  const pending = actions.isPending(RENT_KEY);
  const problem = actions.errorOf(RENT_KEY);
  const limit = snapshot.monthLimitUsd;
  const missingPrice = snapshot.rentals.some(openPriceUnknown);
  const budgetBlocked = missingPrice && limit !== undefined;
  // While it is rented the new machine is in the list already, under the name typed here.
  const shown = (field: keyof typeof errors) => (checked && !pending ? errors[field] : null);

  const rent = async () => {
    if (budgetBlocked) return;
    setChecked(true);
    if (Object.values(errors).some(Boolean) || plan.hours === null || plan.capUsd === null) {
      focusProblem();
      return;
    }
    const answer = await actions.request(RENT_KEY, "rentals.rent", {
      offerId: offer.id,
      name: name.trim(),
      hours: plan.hours,
      capUsd: plan.capUsd,
      endWhenDone,
      ...(endOnTime ? { endOnTime } : {}),
      shownHourlyUsd: hourlyUsd,
      ...(filmId ? { filmId } : {}),
    });
    if (!answer.ok) return;
    if ("priceChanged" in answer.value) {
      setOldUsd(hourlyUsd);
      setHourlyUsd(answer.value.priceChanged.hourlyUsd);
      onPriceChanged();
      return;
    }
    const { rental } = answer.value;
    if (rental.state === "failed" || rental.state === "unknown") setResult(rental);
    else onClose();
  };
  // While the provider is asked, the answer about the money must not get lost.
  const close = () => {
    if (!pending) onClose();
  };

  if (result) return <RentResult rental={result} onBack={onBack} onClose={onClose} />;
  return (
    <Dialog
      title={`Rent ${offer.title}`}
      description={[
        `${offer.vramGb} GB each`,
        offer.regionLabel,
        offer.soldBy ? `${offer.soldBy} through ${cloud}` : cloud,
      ].join(" · ")}
      onClose={close}
      notice={
        oldUsd !== null || pending || problem || budgetBlocked ? (
          <>
            {budgetBlocked && !pending && (
              <InlineError>
                An open rental has no hourly price. Wait for its price or end it before renting
                another machine under your monthly limit.
              </InlineError>
            )}
            {oldUsd !== null && !pending && (
              <div ref={newPrice} className="fs-price-changed" role="alert" tabIndex={-1}>
                <Chip tone="warning">New price</Chip>
                <span>
                  It costs {formatPrice(hourlyUsd)} an hour now, not {formatPrice(oldUsd)}. Nothing
                  was rented.
                </span>
              </div>
            )}
            {pending && (
              <p className="fs-quiet" role="status">
                Asking {cloud}. It is asked once, so please wait for the answer.
              </p>
            )}
            {problem && <InlineError>{problem}</InlineError>}
          </>
        ) : undefined
      }
      footer={
        <>
          <span className="fs-footer-note">
            <Button variant="plain" icon={ArrowLeft} disabled={pending} onClick={onBack}>
              Other offers
            </Button>
          </span>
          <Button disabled={pending} onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            pending={pending}
            disabled={budgetBlocked}
            aria-describedby={eraseId}
            onClick={() => void rent()}
          >
            Rent for {formatPrice(hourlyUsd)} an hour
          </Button>
        </>
      }
    >
      <Field label="Name" error={shown("name")}>
        {(control) => (
          <input
            {...control}
            className="fs-input"
            value={name}
            maxLength={Math.min(60, STUDIO_LIMITS.name)}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <div className="fs-form-columns">
        <Field
          label="Hours"
          error={shown("hours")}
          hint="Counted from the order. Starting can take 10 minutes or more of it."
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
          label={byItself ? "Cost at most, in dollars" : "Spending alert, in dollars"}
          error={shown("cap")}
          hint={
            plan.usedUpAfterHours !== null
              ? `${byItself ? "Used up" : "Alert amount reached"} after ${formatDuration(plan.usedUpAfterHours * 3_600)}`
              : undefined
          }
        >
          {(control) => (
            <input
              {...control}
              className="fs-input fs-num"
              inputMode="decimal"
              value={capText ?? followed}
              placeholder={followed}
              onChange={(event) => setCapText(event.target.value)}
              // Left empty it follows the hours again, but never while a new amount is typed.
              onBlur={() => setCapText((current) => (current?.trim() ? current : null))}
            />
          )}
        </Field>
      </div>

      <div className="fs-total" aria-live="polite">
        <strong className="fs-num">{formatUsd(byItself ? plan.capUsd : plan.hoursUsd)}</strong>
        <div>
          <p>
            {byItself ? "At most, at" : "Estimated at"}{" "}
            <span className="fs-num">{formatPrice(hourlyUsd)}</span> an hour
            {plan.hours !== null && ` for ${formatDuration(plan.hours * 3_600)}`}
          </p>
          <p className="fs-quiet fs-num">
            {missingPrice
              ? "This month’s total is incomplete."
              : `${formatUsd(snapshot.monthUsd)} spent this month`}
            {limit === undefined
              ? ""
              : missingPrice
                ? ` Monthly limit ${formatUsd(limit)}`
                : ` of your limit of ${formatUsd(limit)}`}
          </p>
        </div>
      </div>

      <div id={eraseId} className="fs-terms">
        <p>{endOnTime ? END_ON_TIME_NOTE : describePlannedEnd(offer.cloud, hourlyUsd)}</p>
        <p>
          Ending it erases everything on its disk. Frames that CoWork OS brought back and files on
          this computer stay.
        </p>
        {offer.container && (
          <p>It is a container without its own system, so some programs can't be installed.</p>
        )}
      </div>

      {!byItself && (
        <Checkbox checked={endOnTime} onChange={setEndOnTime}>
          {END_ON_TIME_LABEL}
        </Checkbox>
      )}
      {allowFrameCompletion && (
        <Checkbox checked={endWhenDone} onChange={setEndWhenDone}>
          End it by itself when all renders are over and every frame is here and identical. That
          needs at least one render, all frames of its shot, and no file that is only there. You get
          10 minutes to stop it.
        </Checkbox>
      )}
    </Dialog>
  );
}

/** Only for the two answers that need words: refused, and no clear answer. */
export function RentResult({
  rental,
  onBack,
  onClose,
}: {
  rental: StudioRental;
  onBack: () => void;
  onClose: () => void;
}) {
  const cloud = STUDIO_CLOUD_LABELS[rental.cloud];
  const unknown = rental.state === "unknown";
  return (
    <Dialog
      size="sm"
      title={unknown ? `${cloud} gave no clear answer` : `${rental.name} was not rented`}
      onClose={onClose}
      footer={
        <>
          {!unknown && <Button onClick={onBack}>Other offers</Button>}
          <Button variant="primary" onClick={onClose}>
            {unknown ? "Show it in the list" : "Close"}
          </Button>
        </>
      }
    >
      <p role="alert">
        {unknown
          ? describeRental(rental).detail
          : (rental.error ?? `${cloud} refused the request. It costs nothing.`)}
      </p>
      {unknown && (
        <p className="fs-quiet">
          It stays in your list of machines until this is clear. Look at {cloud}'s own page if you
          need to know now.
        </p>
      )}
    </Dialog>
  );
}
