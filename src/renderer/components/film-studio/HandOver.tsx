/**
 * Agents on the person's own sign-in take messages only after a click. This is the click for all
 * of them at once; it stands above the message box. An agent's own button is on its card.
 */
import type { StudioSeat } from "../../../shared/studio";
import type { StudioActions } from "../../state/film-studio-store";
import { formatCount } from "../../utils/plural";
import { handleNames, seatsToHandOver } from "./crew-model";
import { Button, InlineError } from "./primitives";

export const handOverKey = (filmId: string) => `seats-deliver:${filmId}`;

/** "Hand over 3 messages" for one agent; with several, how many start. */
export function handOverLabel(ready: readonly StudioSeat[]): string {
  return ready.length === 1
    ? `Hand over ${formatCount(ready[0].waiting, "message")}`
    : `Hand over to ${formatCount(ready.length, "agent")}`;
}

export function handOver(
  actions: StudioActions,
  filmId: string,
  ready: readonly StudioSeat[],
): void {
  if (ready.length === 0) return;
  void actions.request(handOverKey(filmId), "seats.deliver", {
    filmId,
    seatIds: ready.map((seat) => seat.id),
  });
}

export function HandOver({
  filmId,
  seats,
  actions,
}: {
  filmId: string;
  seats: readonly StudioSeat[];
  actions: StudioActions;
}) {
  const ready = seatsToHandOver(seats);
  const key = handOverKey(filmId);
  const error = actions.errorOf(key);
  const pending = actions.isPending(key);
  if (ready.length === 0 && !error) return null;
  return (
    <div className="fs-hand-over">
      {error && <InlineError onDismiss={() => actions.clearError(key)}>{error}</InlineError>}
      {ready.length > 0 && (
        <div className="fs-hand-over-line">
          <span className="fs-truncate" title={`Messages wait for ${handleNames(ready)}`}>
            {/* The button says what happens; this says for whom. */}
            For {handleNames(ready)}
          </span>
          <Button size="sm" pending={pending} onClick={() => handOver(actions, filmId, ready)}>
            {handOverLabel(ready)}
          </Button>
        </div>
      )}
    </div>
  );
}
