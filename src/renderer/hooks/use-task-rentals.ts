/** The GPU machines that a session rented, kept current while it is open and one still costs money. */
import { useEffect, useRef, useState } from "react";
import type { StudioRental } from "../../shared/studio";
import { studioApi, studioRequest } from "../state/film-studio-store";

/** The cost moves by cents a minute. */
const READ_EVERY_MS = 20_000;
/** Changes of machines come in bursts. */
const SETTLE_MS = 1_000;
const NONE: readonly StudioRental[] = [];

export const isOpenRental = ({ state }: StudioRental): boolean =>
  state !== "ended" && state !== "failed";

export function useTaskRentals(taskId: string | undefined): readonly StudioRental[] {
  const [found, setFound] = useState<{ taskId: string; rentals: StudioRental[] } | null>(null);
  const open = useRef(false);

  useEffect(() => {
    const api = studioApi();
    if (!api || !taskId) return;
    let current = true;
    let reads = 0;
    let soon: ReturnType<typeof setTimeout> | undefined;
    open.current = false;
    const read = () => {
      const number = (reads += 1);
      studioRequest("rentals.ofTask", { taskId }).then(
        (rentals) => {
          // A later read knows better.
          if (!current || number !== reads) return;
          open.current = rentals.some(isOpenRental);
          setFound((last) =>
            last?.taskId === taskId && JSON.stringify(last.rentals) === JSON.stringify(rentals)
              ? last
              : { taskId, rentals },
          );
        },
        // The last known state stays; the next read may succeed.
        () => undefined,
      );
    };
    const stop = api.onChanged((change) => {
      if (change.scope !== "machines" || soon) return;
      soon = setTimeout(() => {
        soon = undefined;
        read();
      }, SETTLE_MS);
    });
    const timer = setInterval(() => {
      if (open.current && !document.hidden) read();
    }, READ_EVERY_MS);
    read();
    return () => {
      current = false;
      stop();
      clearInterval(timer);
      if (soon) clearTimeout(soon);
    };
  }, [taskId]);

  // The answer for the session before this one says nothing about this one.
  return found && found.taskId === taskId ? found.rentals : NONE;
}
