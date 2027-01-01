/** The Studio crew that the open session belongs to, kept current while the session is open. */
import { useEffect, useState } from "react";
import type { StudioSessionCrew } from "../../../shared/studio";
import { studioApi, studioRequest } from "../../state/film-studio-store";

/** Null reads nothing, and a session outside of every crew has none. */
export function useSessionCrew(taskId: string | null): StudioSessionCrew | null {
  const [found, setFound] = useState<{ taskId: string; crew: StudioSessionCrew } | null>(null);

  useEffect(() => {
    const api = studioApi();
    if (!api || !taskId) return;
    let current = true;
    let filmId: string | null = null;
    // Without an answer the session is shown like any other.
    const read = () =>
      studioRequest("seats.ofSession", { taskId }).then(
        (crew) => {
          if (!current) return;
          filmId = crew?.filmId ?? null;
          setFound((last) =>
            last?.taskId === taskId && JSON.stringify(last.crew) === JSON.stringify(crew)
              ? last
              : crew && { taskId, crew },
          );
        },
        () => undefined,
      );
    // Other sessions do not ask again when something changes in Studio.
    const stop = api.onChanged((change) => {
      if (filmId !== null && change.scope === "film" && change.filmId === filmId) void read();
    });
    void read();
    return () => {
      current = false;
      stop();
    };
  }, [taskId]);

  // The answer for the session before this one says nothing about this one.
  return found?.taskId === taskId ? found.crew : null;
}
