/**
 * What the agents do in their own sessions, newest first: what they wrote about their work, what
 * they did since and the pictures they made or looked at. What they write to one another is in
 * the channel. Words selected here can be quoted in a message to the agent that wrote them.
 */
import { memo, useCallback, useRef, useState } from "react";
import {
  pictureFileOf,
  STUDIO_LIMITS,
  type StudioSeat,
  type StudioUpdate,
} from "../../../shared/studio";
import { studioRequest, useStudioUpdates } from "../../state/film-studio-store";
import { formatCount } from "../../utils/plural";
import { SelectionReplyPopover } from "../MainContent/SelectionReplyPopover";
import { LongText } from "./ChannelMessage";
import { describeSend, describeWork, quoteMessage } from "./crew-model";
import { formatClock, formatNumber } from "./format";
import { PictureGrid, PictureInText } from "./PictureGrid";
import { AgentName, Button, InlineError, Section } from "./primitives";
import { SoundPlayer } from "./SoundPlayer";
import type { ProjectPageContext } from "./studio-page";

const UPDATES_AT_FIRST = 12;
const PICTURES_AT_FIRST = 8;

const Update = memo(function Update({
  filmId,
  update,
  seat,
  handles,
}: {
  filmId: string;
  update: StudioUpdate;
  seat: Pick<StudioSeat, "handle" | "color">;
  handles: ReadonlySet<string>;
}) {
  const [all, setAll] = useState(false);
  const at = new Date(update.at);
  const work = describeWork(update);
  const { seatId, pictures } = update;
  const below = pictures.filter(({ inText }) => !inText);
  const more = below.length - PICTURES_AT_FIRST;
  const pictureInText = useCallback(
    (address: string, words: string) => {
      const file = pictureFileOf(address);
      const picture = pictures.find(({ inText, name }) => inText && name === file);
      return picture ? (
        <PictureInText filmId={filmId} seatId={seatId} picture={picture} words={words} />
      ) : null;
    },
    [filmId, seatId, pictures],
  );
  return (
    <li className="fs-update">
      <div className="fs-message-head">
        <AgentName seat={seat} />
        <time className="fs-num" dateTime={at.toISOString()} title={at.toLocaleString()}>
          {formatClock(update.at)}
        </time>
      </div>
      <div className="fs-update-content" data-reply-source="" data-reply-seat-id={update.seatId}>
        {update.text && <LongText text={update.text} handles={handles} picture={pictureInText} />}
        {update.sounds?.map(({ id, name }) => (
          <SoundPlayer
            key={name}
            id={id}
            name={name}
            titled
            load={() => studioRequest("seats.sound", { filmId, seatId, soundId: id })}
          />
        ))}
        {work && <p className="fs-message-note">{work}</p>}
        {below.length > 0 && (
          <PictureGrid
            filmId={filmId}
            seatId={update.seatId}
            pictures={below}
            shown={all ? undefined : PICTURES_AT_FIRST}
            describe={({ seen }) => (seen ? "Looked at" : "Made")}
          />
        )}
        {more > 0 && (
          <Button
            size="sm"
            variant="plain"
            className="fs-message-more"
            aria-expanded={all}
            onClick={() => setAll((current) => !current)}
          >
            {all ? "Show fewer pictures" : `Show ${formatCount(more, "more picture")}`}
          </Button>
        )}
      </div>
    </li>
  );
});

export function LatestWork({
  filmId,
  seats,
  handles,
  actions,
  notify,
}: {
  filmId: string;
  seats: readonly StudioSeat[];
  handles: ReadonlySet<string>;
} & Pick<ProjectPageContext, "actions" | "notify">) {
  const { data, error, refresh } = useStudioUpdates(filmId);
  const [count, setCount] = useState(UPDATES_AT_FIRST);
  const scroller = useRef<HTMLElement | null>(null);
  const listRef = useCallback((list: HTMLUListElement | null) => {
    scroller.current = list?.closest<HTMLElement>(".fs-tabpanel") ?? null;
  }, []);
  const writerOf = (source: HTMLElement) =>
    seats.find(({ id }) => id === source.dataset.replySeatId);
  const reply = async (text: string, quote: string, source: HTMLElement) => {
    const seat = writerOf(source);
    if (!seat) return "This agent left the crew.";
    const body = quoteMessage(quote, text);
    if (body.length > STUDIO_LIMITS.message) {
      return `A message has up to ${formatNumber(STUDIO_LIMITS.message)} characters, with its quote.`;
    }
    const sent = await actions.request(`message-quote:${seat.id}`, "messages.send", {
      filmId,
      body,
      toSeatIds: [seat.id],
      toEveryone: false,
    });
    if (!sent.ok) return sent.error;
    notify({
      type: "success",
      title: `Sent to @${seat.handle}`,
      message: "Your message is in the project channel.",
    });
    return true;
  };
  const updates = (data ?? []).flatMap((update) => {
    const seat = seats.find(({ id }) => id === update.seatId);
    return seat ? [{ update, seat }] : [];
  });
  return (
    <Section title="Latest work">
      {error && <InlineError onRetry={() => void refresh()}>{error}</InlineError>}
      {updates.length > 0 ? (
        <ul ref={listRef} className="fs-updates">
          {updates.slice(0, count).map(({ update, seat }) => (
            <Update
              key={`${update.seatId}/${update.id}`}
              filmId={filmId}
              update={update}
              seat={seat}
              handles={handles}
            />
          ))}
        </ul>
      ) : (
        data && (
          <p className="fs-quiet">
            What the agents write about their work and the pictures they make show here.
          </p>
        )
      )}
      {updates.length > count && (
        <Button size="sm" variant="plain" onClick={() => setCount((now) => now + UPDATES_AT_FIRST)}>
          Show earlier work
        </Button>
      )}
      <SelectionReplyPopover
        containerRef={scroller}
        agentName={(source) => `@${writerOf(source)?.handle ?? "agent"}`}
        note={(source) => {
          const seat = writerOf(source);
          return seat ? describeSend([seat]) : "This agent left the crew.";
        }}
        onReply={(text, quote, _alternate, source) => reply(text, quote.message, source)}
      />
    </Section>
  );
}
