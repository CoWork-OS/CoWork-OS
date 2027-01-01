/**
 * The conversation with an agent whose program runs on a server: its turns live, a message box,
 * Stop and the files of the film there.
 *
 * Props: ProjectPageContext (studio-page.ts), `seat` (always one with a server runtime) and
 * `onClose`. Turns come from `useStudioTurns`. Text of the program is shown as text.
 */
import { memo, useMemo, useRef, useState } from "react";
import { ArrowDown, Check, Files, Minus, Square, X } from "lucide-react";
import type { StudioSeat, StudioTurn } from "../../../shared/studio";
import { useStudioTurns } from "../../state/film-studio-store";
import { formatCount } from "../../utils/plural";
import { AgentState } from "./AgentCard";
import { ChannelComposer } from "./ChannelComposer";
import { LongText } from "./ChannelMessage";
import { StudioMarkdown } from "./StudioMarkdown";
import { splitPrompt } from "./crew-model";
import { HandOver } from "./HandOver";
import {
  AgentName,
  Button,
  EmptyState,
  InlineError,
  LoadingNote,
  RelativeTime,
  Sheet,
} from "./primitives";
import { ServerFilesDialog } from "./ServerFilesDialog";
import type { ProjectPageContext } from "./studio-page";
import { isTurnOpen, turnParts, turnSummary, type TurnPart, type TurnTool } from "./turn-model";
import { useStickToEnd } from "./use-stick-to-end";
import "./crew.css";

export interface ConversationSheetProps extends ProjectPageContext {
  seat: StudioSeat;
  onClose: () => void;
}

const scrollerOf = (content: HTMLElement) => content.parentElement;

export function ConversationSheet({ snapshot, actions, seat, onClose }: ConversationSheetProps) {
  const { film, seats, shots, messages } = snapshot;
  const { data, error, loading, refresh } = useStudioTurns(film.id, seat.id);
  const [filesOpen, setFilesOpen] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const last = data?.at(-1);
  const { hasNews, toEnd } = useStickToEnd(
    contentRef,
    scrollerOf,
    last && `${last.id}/${last.events.length}/${last.state}`,
  );
  const stopKey = `seat-stop:${seat.id}`;
  const stopError = actions.errorOf(stopKey);
  const running = seat.state === "working" || seat.state === "offline";

  return (
    <>
      <Sheet
        title={`@${seat.handle}`}
        description={seat.runtimeLabel}
        onClose={onClose}
        actions={
          <>
            <Button size="sm" icon={Files} onClick={() => setFilesOpen(true)}>
              Files
            </Button>
            {running && (
              <Button
                size="sm"
                icon={Square}
                pending={actions.isPending(stopKey)}
                onClick={() =>
                  void actions.request(stopKey, "seats.stop", {
                    filmId: film.id,
                    seatId: seat.id,
                  })
                }
              >
                Stop
              </Button>
            )}
          </>
        }
        footer={
          <div className="fs-sheet-foot">
            {hasNews && (
              <Button size="sm" className="fs-channel-news" icon={ArrowDown} onClick={toEnd}>
                New lines
              </Button>
            )}
            {stopError && (
              <InlineError onDismiss={() => actions.clearError(stopKey)}>{stopError}</InlineError>
            )}
            <AgentState seat={seat} stopping={actions.isPending(stopKey)} paused={film.paused} />
            <HandOver filmId={film.id} seats={[seat]} actions={actions} />
            <ChannelComposer
              filmId={film.id}
              draftKey={`${film.id}/${seat.id}`}
              seats={seats}
              shots={shots}
              messages={messages}
              actions={actions}
              only={seat}
              onSent={toEnd}
            />
          </div>
        }
      >
        <div ref={contentRef} className="fs-turns">
          {error && <InlineError onRetry={() => void refresh()}>{error}</InlineError>}
          {loading && <LoadingNote>Loading the conversation…</LoadingNote>}
          {data?.length === 0 && (
            <EmptyState title="Nothing said yet">
              A message from you starts its first turn.
            </EmptyState>
          )}
          {data?.map((turn) => (
            <Turn key={turn.id} turn={turn} seat={seat} />
          ))}
        </div>
      </Sheet>
      {filesOpen && (
        <ServerFilesDialog
          project={!!film.kind && film.kind !== "film"}
          folder={
            seat.runtime.kind === "server" && seat.runtime.folder
              ? seat.runtime.folder
              : snapshot.serverFolder
          }
          filmId={film.id}
          seat={seat}
          actions={actions}
          onClose={() => setFilesOpen(false)}
        />
      )}
    </>
  );
}

const Turn = memo(
  function Turn({ turn, seat }: { turn: StudioTurn; seat: StudioSeat }) {
    const parts = useMemo(() => turnParts(turn.events), [turn.events]);
    const { briefing, task } = splitPrompt(turn.prompt);
    const open = isTurnOpen(turn);
    const summary = turnSummary(turn);
    return (
      <section className="fs-turn" aria-label={`Turn with @${seat.handle}`}>
        <div className="fs-turn-prompt">
          <p className="fs-message-head">
            <span>Handed over</span>
            <RelativeTime at={turn.startedAt} />
          </p>
          {briefing && (
            <details className="fs-thinking">
              <summary>Briefing</summary>
              <div className="fs-message-body">{briefing}</div>
            </details>
          )}
          <LongText text={task} />
        </div>
        <div className="fs-message-head">
          <AgentName seat={seat} />
        </div>
        {parts.map((part, index) => (
          // Parts are only added at the end, so their place names them.
          <Part key={index} part={part} open={open} />
        ))}
        {open && parts.length === 0 && (
          <p className="fs-quiet">
            <span className="work-sweep">Starting its turn</span>
          </p>
        )}
        {turn.reconnecting && (
          <p className="fs-quiet" role="status">
            The connection is lost. The turn goes on there, and CoWork OS catches up when it is
            back.
          </p>
        )}
        {turn.error && <InlineError>{turn.error}</InlineError>}
        {summary && <p className="fs-turn-end fs-num">{summary}</p>}
      </section>
    );
  },
  (before, after) =>
    before.turn === after.turn &&
    before.seat.handle === after.seat.handle &&
    before.seat.color === after.seat.color,
);

function Part({ part, open }: { part: TurnPart; open: boolean }) {
  switch (part.kind) {
    case "tools":
      return <Tools tools={part.tools} open={open} />;
    case "thinking":
      return (
        <details className="fs-thinking">
          <summary>Thinking</summary>
          <div className="fs-message-body">{part.text}</div>
        </details>
      );
    case "error":
      return <InlineError>{part.text}</InlineError>;
    case "notice":
      return <p className="fs-turn-end">{part.text}</p>;
    default:
      return (
        <div className="fs-message-body">
          <StudioMarkdown text={part.text} />
        </div>
      );
  }
}

/** Of a long row of tools only the last ones are shown at first. */
const TOOLS_SHOWN = 4;

function Tools({ tools, open }: { tools: readonly TurnTool[]; open: boolean }) {
  const [all, setAll] = useState(false);
  const hidden = all ? 0 : Math.max(0, tools.length - TOOLS_SHOWN);
  return (
    <div className="fs-tools">
      {(hidden > 0 || all) && (
        <Button size="sm" variant="plain" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer steps" : `Show ${formatCount(hidden, "earlier step")}`}
        </Button>
      )}
      <ul>
        {tools.slice(hidden).map((tool) => (
          <li key={tool.id} data-state={tool.state}>
            <ToolMark state={tool.state} open={open} />
            <span className="fs-tool-name">{tool.name}</span>
            <span className="fs-mono fs-truncate" title={tool.summary}>
              {tool.summary}
            </span>
            {tool.result && (
              <span className="fs-tool-result fs-truncate" title={tool.result}>
                {tool.result}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ToolMark({ state, open }: { state: TurnTool["state"]; open: boolean }) {
  if (state === "ok") return <Check size={13} role="img" aria-label="Done" />;
  if (state === "failed") return <X size={13} role="img" aria-label="Failed" />;
  // In a turn that ended, a tool without a result says nothing about how it went.
  return open ? (
    <span className="fs-dot" data-tone="working" role="img" aria-label="Running" />
  ) : (
    <Minus size={13} role="img" aria-label="No result" />
  );
}
