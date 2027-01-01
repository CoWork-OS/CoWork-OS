/** Above the message box of an agent of a Studio crew: its director paused the crew. */
import { useState } from "react";
import { Pause } from "lucide-react";
import type { StudioSessionCrew } from "../../../shared/studio";
import { studioRequest } from "../../state/film-studio-store";
import { ipcErrorMessage } from "../../utils/ipc-error-message";
import { NoticeActions, NoticeMessage, TaskNotice } from "../TaskNotice/TaskNotice";

export function CrewPausedNotice({
  crew,
  working,
}: {
  crew: StudioSessionCrew | null;
  /** The agent is in a turn. A pause lets it finish. */
  working: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!crew?.paused) return null;
  const endPause = () => {
    setPending(true);
    setError(null);
    studioRequest("films.pause", { filmId: crew.filmId, paused: false })
      .catch((reason: unknown) => setError(ipcErrorMessage(reason)))
      .finally(() => setPending(false));
  };
  return (
    <TaskNotice tone="info" icon={<Pause />}>
      <NoticeMessage
        title="Paused by the director"
        detail={
          error ??
          (working
            ? `@${crew.handle} finishes this turn. After it, messages from other agents wait.`
            : `Messages from other agents wait. @${crew.handle} starts only when you write to it or hand them over.`)
        }
        role="status"
      >
        <NoticeActions>
          <button type="button" className="notice-btn" disabled={pending} onClick={endPause}>
            End pause
          </button>
        </NoticeActions>
      </NoticeMessage>
    </TaskNotice>
  );
}
