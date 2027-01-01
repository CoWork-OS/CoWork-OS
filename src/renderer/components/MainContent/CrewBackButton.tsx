/** In the header of a session that is an agent of a Studio crew: the way back to that crew. */
import { ArrowLeft } from "lucide-react";
import type { StudioSessionCrew } from "../../../shared/studio";
import { requestCrew } from "../../utils/open-crew";

export function CrewBackButton({ crew }: { crew: StudioSessionCrew | null }) {
  if (!crew) return null;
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
