/** In the header of a session that is an agent of a Studio crew: the way back to that crew. */
import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { studioApi, studioRequest } from "../../state/film-studio-store";
import { requestCrew } from "../../utils/open-crew";

type Crew = { taskId: string; filmId: string; filmName: string };

export function CrewBackButton({ taskId }: { taskId: string }) {
  const [crew, setCrew] = useState<Crew | null>(null);

  useEffect(() => {
    if (!studioApi()) return;
    let current = true;
    // Without an answer the session is shown like any other.
    studioRequest("seats.ofSession", { taskId }).then(
      (found) => current && setCrew(found && { ...found, taskId }),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [taskId]);

  // The answer for the session before this one says nothing about this one.
  if (crew?.taskId !== taskId) return null;
  const label = `Back to the crew of ${crew.filmName}`;
  return (
    <button
      type="button"
      className="main-header-parent-thread-btn"
      onClick={() => requestCrew(crew.filmId)}
      title={label}
      aria-label={label}
    >
      <ArrowLeft size={14} strokeWidth={1.5} aria-hidden="true" />
      <span>Crew</span>
    </button>
  );
}
