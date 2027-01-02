/**
 * One agent of the crew: what it works with, what it does in the film, what it does now, what it
 * reserved and what waits for it. Its place on the card is the same for every agent, so that a
 * crew can be read down a column.
 */
import { memo, useState } from "react";
import {
  Ellipsis,
  MessageSquare,
  MessageSquarePlus,
  Pause,
  Pencil,
  Play,
  Square,
  Trash2,
} from "lucide-react";
import type { StudioClaim, StudioItem, StudioSeat, StudioShot } from "../../../shared/studio";
import type { StudioActions } from "../../state/film-studio-store";
import { formatCount } from "../../utils/plural";
import { ConfirmDialog } from "../ConfirmDialog";
import { EditAgentDialog } from "./AgentFields";
import { claimName, handOverState } from "./crew-model";
import { SEAT_STATE } from "./format";
import { resumeSeat } from "./resume-seat";
import {
  Button,
  IconButton,
  InlineError,
  Menu,
  RelativeTime,
  RuntimeIcon,
  StatusDot,
  type MenuItem,
} from "./primitives";
import "./crew.css";

export interface AgentCardProps {
  kind?: import("../../../shared/studio").StudioProjectKind;
  seat: StudioSeat;
  /** Names of the whole crew. */
  handles: readonly string[];
  /** Shots it is responsible for. */
  shots: ReadonlyArray<Pick<StudioShot, "id" | "code">>;
  work?: ReadonlyArray<Pick<StudioItem, "code">>;
  claims: readonly StudioClaim[];
  /** The director paused the crew. */
  paused?: boolean;
  actions: StudioActions;
  onOpen: (seatId: string) => void;
  onWrite: (seatIds: string[]) => void;
}

const IN_A_TURN = new Set<StudioSeat["state"]>(["working", "needs_you", "offline"]);

export const AgentCard = memo(function AgentCard({
  seat,
  kind,
  handles,
  shots,
  work = [],
  claims,
  paused = false,
  actions,
  onOpen,
  onWrite,
}: AgentCardProps) {
  const [dialog, setDialog] = useState<"edit" | "startOver" | "remove" | null>(null);
  const [resuming, setResuming] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const { filmId, id, taskId } = seat;
  const resume = async (session: string) => {
    setResuming(true);
    setResumeError(null);
    setResumeError(await resumeSeat(session));
    setResuming(false);
  };
  const target = { filmId, seatId: id };
  const deliverKey = `seat-deliver:${id}`;
  const stopKey = `seat-stop:${id}`;
  const removeKey = `seat-remove:${id}`;
  const startOverKey = `seat-start-over:${id}`;
  const failedKey = [deliverKey, stopKey, startOverKey, removeKey].find((key) =>
    actions.errorOf(key),
  );
  const onServer = seat.runtime.kind === "server";
  const canOpen = onServer || seat.taskId !== null;
  const stopping = actions.isPending(stopKey) || actions.isPending(removeKey);

  const items: MenuItem[] = [
    {
      id: "message",
      label: "Message",
      icon: MessageSquare,
      onSelect: () => onWrite([id]),
    },
    { id: "edit", label: "Edit name and job", icon: Pencil, onSelect: () => setDialog("edit") },
    ...(IN_A_TURN.has(seat.state)
      ? [
          {
            id: "stop",
            label: "Stop",
            hint: "Ends its present turn. A message starts it again.",
            icon: Square,
            disabled: stopping,
            onSelect: () => void actions.request(stopKey, "seats.stop", target),
          },
        ]
      : []),
    // An agent on this computer gets a new session once its old one was deleted.
    ...(onServer
      ? [
          {
            id: "start-over",
            label: "Start a new conversation",
            icon: MessageSquarePlus,
            disabled:
              seat.state === "new" || IN_A_TURN.has(seat.state) || actions.isPending(startOverKey),
            onSelect: () => setDialog("startOver"),
          },
        ]
      : []),
    {
      id: "remove",
      label: "Remove from the crew",
      icon: Trash2,
      danger: true,
      separated: true,
      disabled: stopping,
      onSelect: () => setDialog("remove"),
    },
  ];

  return (
    <li className="fs-agent-card" data-agent={seat.color % 8} data-state={seat.state}>
      <header>
        <span className="fs-agent-mark">
          <RuntimeIcon icon={seat.icon} size={16} />
        </span>
        <div>
          <h3 className="fs-truncate">@{seat.handle}</h3>
          <p className="fs-truncate" title={seat.runtimeLabel}>
            {seat.runtimeLabel}
          </p>
        </div>
        <Menu label={`More for @${seat.handle}`} items={items}>
          <Ellipsis size={16} aria-hidden="true" />
        </Menu>
      </header>
      <AgentState seat={seat} stopping={stopping} paused={paused} />
      <p className="fs-agent-role" title={seat.role || undefined}>
        {seat.role || "No job written down"}
      </p>
      {(shots.length > 0 || work.length > 0 || claims.length > 0) && (
        <div className="fs-agent-holds">
          {shots.length > 0 && (
            <span className="fs-quiet fs-truncate">
              {shots.length === 1 ? "Shot" : "Shots"} {shots.map((shot) => shot.code).join(", ")}
            </span>
          )}
          {work.length > 0 && (
            <span className="fs-quiet fs-truncate">
              Assigned {work.map((item) => item.code).join(", ")}
            </span>
          )}
          {claims.map((claim) => (
            <ClaimChip key={claim.id} claim={claim} kind={kind} shots={shots} actions={actions} />
          ))}
        </div>
      )}
      <footer>
        {seat.interrupted && taskId && (
          <Button
            size="sm"
            variant="primary"
            icon={Play}
            title="Goes on with the turn that was cut off when CoWork OS closed."
            pending={resuming}
            onClick={() => void resume(taskId)}
          >
            Resume
          </Button>
        )}
        <HandOverPart
          seat={seat}
          pending={actions.isPending(deliverKey)}
          onHandOver={() =>
            void actions.request(deliverKey, "seats.deliver", { filmId, seatIds: [id] })
          }
        />
        {canOpen && (
          <Button
            size="sm"
            variant={seat.state === "needs_you" ? "primary" : "quiet"}
            onClick={() => onOpen(id)}
          >
            {onServer
              ? "Conversation"
              : seat.state === "needs_you"
                ? "Open to answer"
                : seat.state === "failed"
                  ? "Open to retry"
                  : "Open"}
          </Button>
        )}
        <IconButton
          size="sm"
          icon={MessageSquare}
          label={`Message @${seat.handle}`}
          onClick={() => onWrite([id])}
        />
      </footer>
      {failedKey && (
        <InlineError onDismiss={() => actions.clearError(failedKey)}>
          {actions.errorOf(failedKey)}
        </InlineError>
      )}
      {resumeError && seat.interrupted && (
        <InlineError onDismiss={() => setResumeError(null)}>{resumeError}</InlineError>
      )}
      {dialog === "edit" && (
        <EditAgentDialog
          kind={kind}
          seat={seat}
          taken={handles.filter((handle) => handle !== seat.handle)}
          actions={actions}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "startOver" && (
        <ConfirmDialog
          title="Start a new conversation?"
          message={`@${seat.handle} forgets what was said so far and gets the briefing again.`}
          confirmLabel="Start new conversation"
          onConfirm={() => {
            setDialog(null);
            void actions.request(startOverKey, "seats.startOver", target);
          }}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog === "remove" && (
        <ConfirmDialog
          title={`Remove @${seat.handle} from the crew?`}
          message={
            <>
              {IN_A_TURN.has(seat.state) && "Its present turn ends. "}
              {(shots.length > 0 || work.length > 0) &&
                `${[...shots, ...work].map((row) => row.code).join(", ")} will have nobody responsible. `}
              Its messages and files stay
              {onServer ? "." : ", and its session stays in the sidebar."}
            </>
          }
          confirmLabel="Remove agent"
          danger
          onConfirm={() => {
            setDialog(null);
            void actions.request(removeKey, "seats.remove", target);
          }}
          onCancel={() => setDialog(null)}
        />
      )}
    </li>
  );
});

const HOLD_TEXT: Record<NonNullable<StudioSeat["wakeHold"]>, string> = {
  retry: "The last start failed. Hand over to try again.",
  paused: "Messages wait until the pause ends.",
  hops: "The agents reached the message limit. Hand over to continue.",
  rate: "Hourly limit reached. Hand over now or wait for the next slot.",
  broadcast: "Announcements wait for the next turn.",
};

/**
 * State and present step in one line. In a paused crew an idle agent is "Paused", and one that was
 * asked to end its turn is "Pausing". Any other keeps its state and has the icon beside it.
 */
export function AgentState({
  seat,
  stopping = false,
  paused = false,
}: {
  seat: StudioSeat;
  stopping?: boolean;
  paused?: boolean;
}) {
  const state = SEAT_STATE[seat.state];
  const working = seat.state === "working" && !stopping;
  const step = seat.wakeHold ? HOLD_TEXT[seat.wakeHold] : seat.detail?.trim();
  const resting = paused && seat.state === "idle";
  const pause = paused && (
    <span
      className="fs-agent-pause"
      role="img"
      aria-label="Crew paused"
      title={
        seat.pausing
          ? "The crew is paused. This agent stops after its present step."
          : IN_A_TURN.has(seat.state)
            ? "The crew is paused. This turn still comes to its end."
            : "The crew is paused. Write to this agent to start it."
      }
    >
      <Pause size={12} fill="currentColor" strokeWidth={0} aria-hidden="true" />
    </span>
  );
  return (
    <div className="fs-agent-state" data-tone={state.tone}>
      {resting ? pause : <StatusDot tone={state.tone} />}
      <span className="fs-agent-state-label">
        {stopping
          ? "Stopping"
          : resting
            ? "Paused"
            : paused && seat.pausing
              ? "Pausing"
              : state.label}
      </span>
      {!resting && pause}
      {step ? (
        <span className="fs-agent-step" title={step}>
          {/* Its own element: the sweep paints the text, which the cut-off line would clip. */}
          <span className={working ? "work-sweep" : undefined}>{step}</span>
        </span>
      ) : (
        !working &&
        seat.lastActiveAt !== undefined && (
          <span>
            {resting && "Last turn "}
            <RelativeTime at={seat.lastActiveAt} />
          </span>
        )
      )}
    </div>
  );
}

/** The owner can also hand over explicitly while automatic turns are held. */
function HandOverPart({
  seat,
  pending,
  onHandOver,
}: {
  seat: StudioSeat;
  pending: boolean;
  onHandOver: () => void;
}) {
  if (seat.waiting === 0) return null;
  const count = formatCount(seat.waiting, "message");
  if (handOverState(seat) === "ready") {
    return (
      <Button size="sm" variant="primary" pending={pending} onClick={onHandOver}>
        Hand over {count}
      </Button>
    );
  }
  return (
    <span
      className="fs-quiet fs-num"
      title={
        seat.interrupted
          ? "Messages wait until you resume this agent."
          : seat.wakesItself
            ? "Messages wait until the agent reads them or can start another turn."
            : "It can read them in its turn. After the turn you can hand them over."
      }
    >
      {count} waiting
    </span>
  );
}

function ClaimChip({
  claim,
  kind,
  shots,
  actions,
}: {
  claim: StudioClaim;
  kind?: AgentCardProps["kind"];
  shots: ReadonlyArray<Pick<StudioShot, "code">>;
  actions: StudioActions;
}) {
  const name = claimName(claim.target, kind);
  const key = `claim-release:${claim.id}`;
  const error = actions.errorOf(key);
  const ofShot = shots.some((shot) => `shot:${shot.code}` === claim.target);
  const label = claim.target.startsWith("item:")
    ? "Reserved " + claim.target.slice(5)
    : ofShot
      ? "Reserved " + name
      : name.split("/").at(-1) || name;
  const until = new Date(claim.expiresAt).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
  return (
    <>
      <Menu
        label={`Reserved: ${name}`}
        title={[claim.note, claim.target.replace(/^path:/, ""), `Reserved until ${until}`]
          .filter(Boolean)
          .join("\n")}
        align="start"
        triggerClassName="fs-chip fs-claim"
        disabled={actions.isPending(key)}
        items={[
          {
            id: "release",
            label: "Release",
            hint: "Other agents may then change it. This one is not told.",
            onSelect: () =>
              void actions.request(key, "claims.release", {
                filmId: claim.filmId,
                claimId: claim.id,
              }),
          },
        ]}
      >
        <span className="fs-truncate">{label}</span>
      </Menu>
      {error && <InlineError onDismiss={() => actions.clearError(key)}>{error}</InlineError>}
    </>
  );
}
