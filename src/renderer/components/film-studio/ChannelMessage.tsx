/**
 * One message of the channel: who wrote it, to whom, about which shot, and whether everybody has
 * it. The colour dots stand in a column of their own, so the writers can be told apart while
 * scrolling. Lines of the Studio itself are small and centred.
 *
 *   ChannelMessage   one entry of the list; give it props that stay the same between renders.
 *                    Only the `current` one and its buttons are tab stops (ChannelPanel.tsx)
 *   SystemText       compact status lines with literal paths and @names
 *   LongText         formatted prose, folded until the reader opens a longer message
 */
import { memo, useMemo, useState, type MouseEvent } from "react";
import { ArrowRight, Check, Forward, Reply } from "lucide-react";
import { messageWords, type StudioMessage, type StudioSeat } from "../../../shared/studio";
import { messagePieces, messagePreview } from "./crew-model";
import { StudioMarkdown, type StudioMarkdownProps } from "./StudioMarkdown";
import { formatClock } from "./format";
import { PictureGrid } from "./PictureGrid";
import { AgentName, Button, Chip, IconButton } from "./primitives";

const NO_HANDLES: ReadonlySet<string> = new Set();

/** What an entry shows of an agent. */
export type MessageWriter = Pick<StudioSeat, "id" | "handle" | "color">;

interface TextProps {
  text: string;
  /** Names that are shown as names; others stay ordinary text. */
  handles?: ReadonlySet<string>;
  /** -1 keeps links and buttons out of the tab order. */
  tabIndex?: number;
}

function SystemText({ text, handles = NO_HANDLES, tabIndex }: TextProps) {
  const pieces = useMemo(() => messagePieces(text, handles), [handles, text]);
  return pieces.map((piece, index) => {
    switch (piece.kind) {
      case "code":
        return <code key={index}>{piece.text}</code>;
      case "block":
        return <pre key={index}>{piece.text}</pre>;
      case "mention":
        return <strong key={index}>{piece.text}</strong>;
      case "link":
        // The address itself is the text, so it can't pretend to lead somewhere else.
        return (
          <a
            key={index}
            href={piece.text}
            title="Open in your browser"
            rel="noreferrer"
            tabIndex={tabIndex}
            onClick={(event) => {
              event.preventDefault();
              void window.electronAPI.openExternal(piece.text).catch(() => undefined);
            }}
          >
            {piece.text}
          </a>
        );
      default:
        return piece.text;
    }
  });
}

const LONG_CHARACTERS = 900;
const LONG_LINES = 14;

export const isLong = (text: string): boolean =>
  text.length > LONG_CHARACTERS || text.split("\n", LONG_LINES + 1).length > LONG_LINES;

export function LongText({
  text,
  handles,
  tabIndex,
  picture,
}: TextProps & Pick<StudioMarkdownProps, "picture">) {
  const [open, setOpen] = useState(false);
  const long = isLong(text);
  return (
    <>
      <div className="fs-message-body" data-cut={(long && !open) || undefined}>
        <StudioMarkdown text={text} handles={handles} tabIndex={tabIndex} picture={picture} />
      </div>
      {long && (
        <Button
          size="sm"
          variant="plain"
          className="fs-message-more"
          aria-expanded={open}
          tabIndex={tabIndex}
          onClick={() => setOpen((current) => !current)}
        >
          {open ? "Show less" : "Show all"}
        </Button>
      )}
    </>
  );
}

export interface ChannelMessageProps {
  message: StudioMessage;
  /** The same writer goes on: name and receivers are not repeated. */
  follows: boolean;
  seats: readonly MessageWriter[];
  handles: ReadonlySet<string>;
  shotCode?: string;
  /** The message it answers, when it is still in the list. */
  answers?: StudioMessage;
  /** It waits for the person. */
  open: boolean;
  /** Who has it and who does not yet (`describeDelivery`). */
  delivery: string | null;
  /** The entry that Tab reaches; the arrow keys reach the others. */
  current: boolean;
  onReply: (message: StudioMessage) => void;
  /** The person wants the agents that did not get this message of theirs to have it too. */
  onTellOthers: (message: StudioMessage) => void;
  /** The person is done with it and does not write an answer. */
  onDone: (message: StudioMessage) => void;
  onShow: (messageId: string) => void;
}

export const ChannelMessage = memo(function ChannelMessage({
  message,
  follows,
  seats,
  handles,
  shotCode,
  answers,
  open,
  delivery,
  current,
  onReply,
  onTellOthers,
  onDone,
  onShow,
}: ChannelMessageProps) {
  const tabIndex = current ? 0 : -1;
  const at = new Date(message.createdAt);
  const time = (
    <time className="fs-num" dateTime={at.toISOString()} title={at.toLocaleString()}>
      {formatClock(message.createdAt)}
    </time>
  );
  const done = (event: MouseEvent<HTMLElement>) => {
    // The button goes away; the focus stays with the message.
    event.currentTarget.closest<HTMLElement>("[data-message-id]")?.focus({ preventScroll: true });
    onDone(message);
  };
  if (message.kind === "system") {
    return (
      <li
        className="fs-message-system"
        data-message-id={message.id}
        data-open={open || undefined}
        tabIndex={tabIndex}
      >
        <SystemText text={message.body} handles={handles} tabIndex={tabIndex} /> {time}
        {open && (
          <Button size="sm" variant="plain" icon={Check} tabIndex={tabIndex} onClick={done}>
            Done
          </Button>
        )}
      </li>
    );
  }
  const from = seats.find((seat) => seat.id === message.fromSeatId);
  const canReply = from !== undefined;
  // A picture can't go along, and the words alone would say less than they seem to.
  const canTellOthers =
    message.kind === "message" &&
    message.fromSeatId === null &&
    !message.toEveryone &&
    message.body !== "" &&
    !message.pictures &&
    seats.some((seat) => !message.toSeatIds.includes(seat.id));
  return (
    <li
      className="fs-message"
      data-message-id={message.id}
      data-follows={follows || undefined}
      data-open={open || undefined}
      tabIndex={tabIndex}
    >
      {!follows && (
        <div className="fs-message-head">
          <Writer message={message} seat={from} />
          <ArrowRight size={12} role="img" aria-label="to" />
          <Receivers message={message} seats={seats} />
          {shotCode && <Chip>{shotCode}</Chip>}
          {time}
        </div>
      )}
      <div className="fs-message-content">
        {message.replyToId && (
          <Answered message={answers} seats={seats} tabIndex={tabIndex} onShow={onShow} />
        )}
        {message.body && <LongText text={message.body} handles={handles} tabIndex={tabIndex} />}
        {message.pictures && (
          <PictureGrid
            filmId={message.filmId}
            messageId={message.id}
            pictures={message.pictures.map((name) => ({ id: name, name }))}
            describe={() => "Open"}
            tabIndex={tabIndex}
          />
        )}
        {delivery && <p className="fs-message-note">{delivery}</p>}
        {open && (
          <div className="fs-message-choices">
            {canReply && (
              <Button size="sm" tabIndex={tabIndex} onClick={() => onReply(message)}>
                Answer @{from.handle}
              </Button>
            )}
            <Button size="sm" variant="plain" icon={Check} tabIndex={tabIndex} onClick={done}>
              Done
            </Button>
          </div>
        )}
      </div>
      {canReply && !open && (
        <IconButton
          size="sm"
          className="fs-message-reply"
          icon={Reply}
          label={`Answer @${from.handle}`}
          tabIndex={tabIndex}
          onClick={() => onReply(message)}
        />
      )}
      {canTellOthers && (
        <IconButton
          size="sm"
          className="fs-message-reply"
          icon={Forward}
          label="Tell the other agents too"
          tabIndex={tabIndex}
          onClick={() => onTellOthers(message)}
        />
      )}
    </li>
  );
});

function Writer({ message, seat }: { message: StudioMessage; seat: MessageWriter | undefined }) {
  if (message.fromSeatId === null) return <AgentName seat={null} />;
  if (seat) return <AgentName seat={seat} />;
  return <span className="fs-message-gone">An agent that left</span>;
}

function Receivers({
  message,
  seats,
}: {
  message: StudioMessage;
  seats: readonly MessageWriter[];
}) {
  const receivers = message.toSeatIds
    .map((id) => seats.find((seat) => seat.id === id))
    .filter((seat): seat is MessageWriter => seat !== undefined);
  const gone = message.toSeatIds.length - receivers.length;
  return (
    <>
      {message.toEveryone && <span>Everyone</span>}
      {receivers.map((seat) => (
        <AgentName key={seat.id} seat={seat} />
      ))}
      {gone > 0 && (
        <span className="fs-message-gone">
          {gone === 1 ? "an agent that left" : `${gone} agents that left`}
        </span>
      )}
      {(message.forDirector ||
        (!message.toEveryone && message.toSeatIds.length === 0 && message.fromSeatId !== null)) && (
        <span className="fs-message-you">You</span>
      )}
    </>
  );
}

function Answered({
  message,
  seats,
  tabIndex,
  onShow,
}: {
  message: StudioMessage | undefined;
  seats: readonly MessageWriter[];
  tabIndex: number;
  onShow: (messageId: string) => void;
}) {
  if (!message) return <p className="fs-message-note">Answers an earlier message</p>;
  const from = seats.find((seat) => seat.id === message.fromSeatId);
  const line = messagePreview(messageWords(message), 160);
  return (
    <button
      type="button"
      className="fs-message-quote"
      title="Show this message"
      tabIndex={tabIndex}
      onClick={() => onShow(message.id)}
    >
      <span className="fs-truncate">
        {from ? `@${from.handle}: ` : message.fromSeatId === null ? "You: " : ""}
        {line}
      </span>
    </button>
  );
}
