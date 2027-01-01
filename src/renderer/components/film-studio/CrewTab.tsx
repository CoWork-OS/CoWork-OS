/**
 * The project crew, its handover controls and what the agents did last. What they write to one
 * another is in the channel.
 *
 * Props: ProjectPageContext (studio-page.ts). The tab panel around it scrolls.
 */
import { useMemo, useState } from "react";
import { UserPlus } from "lucide-react";
import { isFilmProject, STUDIO_LIMITS } from "../../../shared/studio";
import { formatCount } from "../../utils/plural";
import { AddAgentDialog, hasUnfinishedAgent } from "./AddAgentDialog";
import { AgentCard } from "./AgentCard";
import { handleNames, seatsToHandOver } from "./crew-model";
import { shotsInOrder } from "./film-model";
import { handOver, handOverKey, handOverLabel } from "./HandOver";
import { LatestWork } from "./LatestWork";
import { PlanStarts } from "./PlanStarts";
import { Button, EmptyState, InlineError, Section } from "./primitives";
import type { ProjectPageContext } from "./studio-page";
import "./crew.css";

export type CrewTabProps = ProjectPageContext;

export function CrewTab({
  snapshot,
  actions,
  machines,
  openSettings,
  openSeat,
  writeTo,
  notify,
}: CrewTabProps) {
  const { film, seats, shots, claims } = snapshot;
  const [adding, setAdding] = useState(() => hasUnfinishedAgent(film.id));
  const handles = useMemo(() => seats.map((seat) => seat.handle), [seats]);
  const names = useMemo(() => new Set(handles), [handles]);
  const held = useMemo(() => {
    const ordered = isFilmProject(film) ? shotsInOrder({ shots }) : [];
    return new Map(
      seats.map((seat) => [
        seat.id,
        {
          shots: ordered.filter((shot) => shot.ownerSeatId === seat.id),
          work: (snapshot.items ?? []).filter((item) => item.ownerSeatId === seat.id),
          claims: claims.filter((claim) => claim.seatId === seat.id),
        },
      ]),
    );
  }, [claims, seats, shots, film, snapshot.items]);
  const ready = seatsToHandOver(seats);
  const working = seats.filter((seat) => seat.state === "working");
  const pausing = working.filter((seat) => seat.pausing);
  const finishing = working.filter((seat) => !seat.pausing);
  const key = handOverKey(film.id);
  const error = actions.errorOf(key);
  const full = seats.length >= STUDIO_LIMITS.seatsPerFilm;
  const addButton = (
    <Button
      size={seats.length === 0 ? "md" : "sm"}
      variant={seats.length === 0 ? "primary" : "quiet"}
      icon={UserPlus}
      disabled={full}
      title={full ? `A project has up to ${STUDIO_LIMITS.seatsPerFilm} agents.` : undefined}
      onClick={() => setAdding(true)}
    >
      Add agent
    </Button>
  );

  return (
    <div className="fs-tab-content">
      {seats.length === 0 ? (
        <EmptyState title="No agents yet" actions={addButton}>
          Add Claude Code, Codex, Gemini, GLM or any model you use. They share this project, write
          to one another in the channel and see who works on what.
        </EmptyState>
      ) : (
        <Section
          title="Crew"
          note={formatCount(seats.length, "agent")}
          actions={
            <>
              {/* With one waiting agent the button on its card says it all. */}
              {ready.length > 1 && (
                <Button
                  size="sm"
                  pending={actions.isPending(key)}
                  onClick={() => handOver(actions, film.id, ready)}
                >
                  {handOverLabel(ready)}
                </Button>
              )}
              {addButton}
            </>
          }
        >
          {film.paused && (
            <p className="fs-quiet">
              The crew is paused: agents start only when you write to them or hand messages over.
              {pausing.length > 0 &&
                ` ${handleNames(pausing)} ${pausing.length === 1 ? "stops after its present step" : "stop after their present steps"}.`}
              {finishing.length > 0 &&
                ` ${handleNames(finishing)} ${finishing.length === 1 ? "finishes the turn it is in" : "finish the turns they are in"}.`}
              {working.length > 0 && " To end a turn now, choose Stop in the agent's menu."}
            </p>
          )}
          <PlanStarts snapshot={snapshot} actions={actions} />
          {error && <InlineError onDismiss={() => actions.clearError(key)}>{error}</InlineError>}
          <ul className="fs-crew" aria-label="Agents">
            {seats.map((seat) => (
              <AgentCard
                kind={film.kind}
                key={seat.id}
                seat={seat}
                handles={handles}
                shots={held.get(seat.id)?.shots ?? []}
                work={held.get(seat.id)?.work ?? []}
                claims={held.get(seat.id)?.claims ?? []}
                paused={film.paused}
                actions={actions}
                onOpen={openSeat}
                onWrite={writeTo}
              />
            ))}
          </ul>
        </Section>
      )}
      {seats.length > 0 && (
        <LatestWork
          filmId={film.id}
          seats={seats}
          handles={names}
          actions={actions}
          notify={notify}
        />
      )}
      {adding && (
        <AddAgentDialog
          snapshot={snapshot}
          actions={actions}
          machines={machines}
          openSettings={openSettings}
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  );
}
