/**
 * What the crew's sessions ask the person, answered on the project page: permission cards and
 * questions, the same cards as in the agent's own session. It stands above every tab, one
 * request at a time and the oldest first.
 */
import { useLayoutEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { StudioSeat } from "../../../shared/studio";
import type { InputRequest, InputRequestResponse, Task } from "../../../shared/types";
import {
  isPermissionCard,
  lapsesAt,
  showsInputRequest,
} from "../../utils/input-request-visibility";
import { useStudioNow } from "../../state/film-studio-store";
import { InputRequestCard } from "../MainContent/InputRequestCard";
import { AgentName, Button, IconButton, RelativeTime } from "./primitives";

/** The open requests of all sessions, as the app keeps them, and how to answer one. */
export interface SessionRequests {
  pending: readonly InputRequest[];
  /** To find the agent a helper works for. */
  tasks: Task[];
  respond: (response: InputRequestResponse) => Promise<void>;
}

export interface AgentRequest {
  seat: StudioSeat;
  request: InputRequest;
}

/** A card that just came up under the pointer takes no click meant for what was there before. */
export const CARD_PAUSE_MS = 500;

/** Requests of these agents and their helpers, the oldest first. */
export function requestsOfCrew(
  { pending, tasks }: Pick<SessionRequests, "pending" | "tasks">,
  seats: readonly StudioSeat[],
): AgentRequest[] {
  return pending
    .filter((request) => request.status === "pending")
    .flatMap((request) => {
      const seat = seats.find(
        ({ taskId }) => taskId !== null && showsInputRequest(request, taskId, tasks),
      );
      return seat ? [{ seat, request }] : [];
    })
    .sort((a, b) => a.request.requestedAt - b.request.requestedAt);
}

export function AgentRequests({
  requests,
  seats,
  onOpen,
  onOpenIntegrations,
}: {
  requests: SessionRequests;
  seats: readonly StudioSeat[];
  onOpen: (seatId: string) => void;
  onOpenIntegrations: () => void;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const waiting = requestsOfCrew(requests, seats);
  if (waiting.length === 0) return null;
  const index = Math.max(
    0,
    waiting.findIndex(({ request }) => request.id === chosen),
  );
  const { seat, request } = waiting[index];
  return (
    <section className="fs-requests" aria-label="Agents that wait for your answer">
      <header>
        <p role="status">
          <AgentName seat={seat} />
          {isPermissionCard(request) ? "asks for your permission" : "asks you"}
        </p>
        <RelativeTime at={request.requestedAt} />
        <Deadline at={lapsesAt(request)} />
        <span className="fs-requests-actions">
          {waiting.length > 1 && (
            <>
              <span className="fs-quiet fs-num">
                {index + 1} of {waiting.length}
              </span>
              <IconButton
                size="sm"
                icon={ChevronRight}
                label="Show the next request"
                onClick={() => setChosen(waiting[(index + 1) % waiting.length].request.id)}
              />
            </>
          )}
          <Button size="sm" onClick={() => onOpen(seat.id)}>
            Open session
          </Button>
        </span>
      </header>
      <AnswerCard
        key={request.id}
        request={request}
        respond={requests.respond}
        onOpenIntegrations={onOpenIntegrations}
      />
    </section>
  );
}

/** An agent in Full access goes on without the step when nobody answers, and waits until then. */
function Deadline({ at }: { at: number | null }) {
  const now = useStudioNow(10_000);
  if (at === null) return null;
  const minutes = Math.ceil((at - now) / 60_000);
  return (
    <span className="fs-requests-deadline fs-num">
      {minutes > 1
        ? `Counts as a no in ${minutes} min. The agent waits until then.`
        : "Counts as a no within a minute."}
    </span>
  );
}

function AnswerCard({
  request,
  respond,
  onOpenIntegrations,
}: {
  request: InputRequest;
  respond: SessionRequests["respond"];
  onOpenIntegrations: () => void;
}) {
  const shownAt = useRef(0);
  const sending = useRef(false);
  useLayoutEffect(() => {
    shownAt.current = performance.now();
  }, []);
  const answer = async (response: Omit<InputRequestResponse, "requestId">) => {
    if (sending.current) return;
    sending.current = true;
    try {
      await respond({ requestId: request.id, ...response });
    } finally {
      sending.current = false;
    }
  };
  return (
    <div
      onClickCapture={(event) => {
        // A click made with a key has no click count, and can't land here by accident.
        if (event.detail === 0 || performance.now() - shownAt.current >= CARD_PAUSE_MS) return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <InputRequestCard
        request={request}
        keys="card"
        onSubmit={(answers) => void answer({ status: "submitted", answers })}
        onDismiss={() => void answer({ status: "dismissed" })}
        onOpenIntegrations={onOpenIntegrations}
      />
    </div>
  );
}
