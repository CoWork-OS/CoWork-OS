/**
 * Rentals that have no machine to show yet, or not any more: asked for, starting, without a
 * clear answer, switched off, being ended. Every one of them may cost money, so each says so.
 * `EarlierRentals` lists those that are over, with what they cost.
 */
import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { rentalPriceUnknown, STUDIO_CLOUD_LABELS, type StudioRental } from "../../../shared/studio";
import type { StudioActions } from "../../state/film-studio-store";
import { formatDuration, formatUsd } from "./format";
import { cloudConsoleUrl, describeRental, formatPrice } from "./machine-model";
import { RentalPlan } from "./MachineCard";
import { Button, InlineError, RelativeTime, Section, StatusDot } from "./primitives";

/** Opens a page in the person's browser. The main process checks the address again. */
export function openPage(url: string): void {
  void window.electronAPI.openExternal(url).catch(() => undefined);
}

export function RentalRow({
  rental,
  onEnd,
  onPlan,
}: {
  rental: StudioRental;
  onEnd: (rentalId: string) => void;
  onPlan: (rentalId: string) => void;
}) {
  const state = describeRental(rental);
  const cloud = STUDIO_CLOUD_LABELS[rental.cloud];
  return (
    <article className="fs-machine" aria-label={rental.name}>
      <header className="fs-machine-head">
        <StatusDot tone={state.tone} />
        <h3 className="fs-truncate" title={rental.name}>
          {rental.name}
        </h3>
        <span className="fs-quiet fs-truncate">
          {rental.title} · {cloud} · {rental.region}
        </span>
        <span className="fs-machine-price fs-num">
          {rentalPriceUnknown(rental) ? "Rate unknown" : `${formatPrice(rental.hourlyUsd)}/h`}
        </span>
      </header>
      {rental.error && <InlineError>{rental.error}</InlineError>}
      <footer className="fs-machine-foot">
        <RentalPlan rental={rental} />
        <Button
          size="sm"
          variant="plain"
          icon={ExternalLink}
          onClick={() => openPage(cloudConsoleUrl(rental.cloud))}
        >
          Open {cloud}
        </Button>
        {rental.state !== "ending" && (
          <>
            <Button size="sm" variant="plain" onClick={() => onPlan(rental.id)}>
              Change planned end…
            </Button>
            <Button size="sm" onClick={() => onEnd(rental.id)}>
              End machine…
            </Button>
          </>
        )}
      </footer>
    </article>
  );
}

const EARLIER_SHOWN = 8;

export function EarlierRentals({
  rentals,
  actions,
}: {
  rentals: readonly StudioRental[];
  actions: StudioActions;
}) {
  const [all, setAll] = useState(false);
  if (rentals.length === 0) return null;
  const sorted = [...rentals].sort(
    (a, b) => (b.endedAt ?? b.requestedAt) - (a.endedAt ?? a.requestedAt),
  );
  const shown = all ? sorted : sorted.slice(0, EARLIER_SHOWN);
  return (
    <Section title="Earlier rentals" note={rentals.length}>
      <ul className="fs-list">
        {shown.map((rental) => {
          const key = `rental-forget:${rental.id}`;
          const problem = actions.errorOf(key);
          const ran =
            rental.readyAt !== undefined && rental.endedAt !== undefined
              ? formatDuration((rental.endedAt - rental.readyAt) / 1_000)
              : null;
          return (
            <li key={rental.id}>
              <div className="fs-plain-row">
                <span className="fs-plain-row-main">
                  <span className="fs-truncate" title={rental.name}>
                    {rental.name}
                  </span>
                  <span className="fs-quiet fs-truncate">
                    {describeRental(rental).label} · {rental.title}
                    {ran && ` · ran ${ran}`}
                  </span>
                </span>
                <span className="fs-quiet">
                  <RelativeTime at={rental.endedAt ?? rental.requestedAt} />
                </span>
                <span className="fs-num">
                  {rentalPriceUnknown(rental) ? "Cost unknown" : formatUsd(rental.costUsd)}
                </span>
                <Button
                  size="sm"
                  variant="plain"
                  aria-label={`Remove ${rental.name} from the list`}
                  title="Its cost still counts for the month"
                  pending={actions.isPending(key)}
                  onClick={() =>
                    void actions.request(key, "rentals.forget", { rentalId: rental.id })
                  }
                >
                  Remove
                </Button>
              </div>
              {rental.error && <p className="fs-plain-row-note">{rental.error}</p>}
              {problem && <InlineError>{problem}</InlineError>}
            </li>
          );
        })}
      </ul>
      {sorted.length > EARLIER_SHOWN && (
        <div>
          <Button size="sm" variant="plain" onClick={() => setAll((current) => !current)}>
            {all ? "Show fewer" : `Show all ${sorted.length}`}
          </Button>
        </div>
      )}
    </Section>
  );
}
