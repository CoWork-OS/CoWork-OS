/**
 * The project crew, handover controls and recent exchanges between agents.
 *
 * Props: ProjectPageContext (studio-page.ts). The tab panel around it scrolls.
 */
import { useMemo, useState } from "react";
import { ArrowRight, ChevronRight, UserPlus } from "lucide-react";
import { isFilmProject, STUDIO_LIMITS } from "../../../shared/studio";
import { formatCount } from "../../utils/plural";
import { AddAgentDialog, hasUnfinishedAgent } from "./AddAgentDialog";
import { AgentCard } from "./AgentCard";
import { StudioMarkdown } from "./StudioMarkdown";
import { messagePreview, seatsToHandOver } from "./crew-model";
import { shotsInOrder } from "./film-model";
import { formatClock } from "./format";
import { handOver, handOverKey, handOverLabel } from "./HandOver";
import { AgentName, Button, Chip, EmptyState, InlineError, Section } from "./primitives";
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
}: CrewTabProps) {
  const { film, seats, shots, claims } = snapshot;
  const [adding, setAdding] = useState(() => hasUnfinishedAgent(film.id));
  const handles = useMemo(() => seats.map((seat) => seat.handle), [seats]);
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
            </p>
          )}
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
                actions={actions}
                onOpen={openSeat}
                onWrite={writeTo}
              />
            ))}
          </ul>
        </Section>
      )}
      <AgentExchanges snapshot={snapshot} />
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

const RECEIPT = {
  waiting: { text: "Waiting", title: "Not handed over yet", tone: "attention" },
  delivered: { text: "Delivered", title: "Included in the agent’s turn", tone: "accent" },
  read: { text: "Read", title: "Retrieved from the agent’s inbox", tone: "success" },
} as const;

/** A view of the existing channel. Reading here never marks a message seen or starts a turn. */
function AgentExchanges({ snapshot }: Pick<CrewTabProps, "snapshot">) {
  const { messages, seats } = snapshot;
  const handles = useMemo(() => new Set(seats.map((seat) => seat.handle)), [seats]);
  const recent = messages
    .filter(
      (message) =>
        message.kind === "message" &&
        message.fromSeatId !== null &&
        !message.toEveryone &&
        message.toSeatIds.some((id) => id !== message.fromSeatId),
    )
    .sort((a, b) => a.seq - b.seq)
    .slice(-6);
  if (!recent.length) return null;
  const byId = new Map(seats.map((seat) => [seat.id, seat]));
  function name(id: string | null) {
    const seat = id && byId.get(id);
    return seat ? <AgentName seat={seat} /> : <span className="fs-message-gone">Former agent</span>;
  }
  return (
    <Section title="Between agents" note={formatCount(recent.length, "recent message")}>
      <ol className="fs-list">
        {recent.map((message) => {
          const sent = new Date(message.createdAt);
          return (
            <li key={message.id}>
              <details className="fs-exchange">
                <summary>
                  <span className="fs-message-head">
                    {name(message.fromSeatId)}
                    <ArrowRight size={13} role="img" aria-label="to" />
                    {message.toSeatIds.map((id) => {
                      const delivery = message.deliveries.find((row) => row.seatId === id);
                      const receipt = delivery && RECEIPT[delivery.state];
                      return (
                        <span className="fs-exchange-recipient" key={id}>
                          {name(id)}
                          {receipt && delivery && (
                            <Chip
                              tone={receipt.tone}
                              title={receipt.title + " · " + new Date(delivery.at).toLocaleString()}
                            >
                              {receipt.text}
                            </Chip>
                          )}
                        </span>
                      );
                    })}
                    {message.forDirector && <span>You</span>}
                    <time
                      className="fs-num"
                      dateTime={sent.toISOString()}
                      title={sent.toLocaleString()}
                    >
                      {formatClock(message.createdAt)}
                    </time>
                    <ChevronRight className="fs-exchange-chevron" size={15} aria-hidden="true" />
                  </span>
                  <span className="fs-exchange-preview">{messagePreview(message.body, 360)}</span>
                </summary>
                <div className="fs-message-body">
                  <StudioMarkdown text={message.body} handles={handles} />
                </div>
              </details>
            </li>
          );
        })}
      </ol>
    </Section>
  );
}
