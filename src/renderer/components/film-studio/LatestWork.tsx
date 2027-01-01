/**
 * What the agents do in their own sessions, newest first: what they wrote about their work, what
 * they did since and the pictures they made or looked at. What they write to one another is in
 * the channel. Words selected here can be quoted in a message to the agent that wrote them.
 */
import { memo, useCallback, useEffect, useRef, useState } from "react";
import {
  STUDIO_LIMITS,
  type StudioSeat,
  type StudioUpdate,
  type StudioUpdatePicture,
} from "../../../shared/studio";
import { studioRequest, useStudioUpdates } from "../../state/film-studio-store";
import { formatCount } from "../../utils/plural";
import { ImageLightbox } from "../ImageLightbox";
import { SelectionReplyPopover } from "../MainContent/SelectionReplyPopover";
import { LongText } from "./ChannelMessage";
import { describeSend, describeWork, quoteMessage } from "./crew-model";
import { formatClock, formatNumber } from "./format";
import {
  PICTURE_LARGE,
  PICTURE_SMALL,
  PictureLoader,
  useOnScreen,
  type FrameAnswer,
} from "./FramePicture";
import { AgentName, Button, InlineError, Section } from "./primitives";
import type { ProjectPageContext } from "./studio-page";

const UPDATES_AT_FIRST = 12;
const PICTURES_AT_FIRST = 8;

interface PictureRequest {
  filmId: string;
  seatId: string;
  pictureId: string;
  width: number;
}

const pictures = new PictureLoader<PictureRequest>(
  ({ seatId, pictureId, width }) => `${seatId}/${pictureId}/${width}`,
  (request) => studioRequest("seats.picture", request),
);

/** The picture once it is wanted; the last answer stays while the next one loads. */
function usePicture(wanted: boolean, { filmId, seatId, pictureId, width }: PictureRequest) {
  const [answer, setAnswer] = useState<{ id: string; is: FrameAnswer } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    const { promise, release } = pictures.load({ filmId, seatId, pictureId, width });
    void promise.then((is) => {
      if (current && is) setAnswer({ id: pictureId, is });
    });
    return () => {
      current = false;
      release();
    };
  }, [wanted, filmId, seatId, pictureId, width]);
  return answer?.id === pictureId ? answer.is : null;
}

const fileName = (name: string) => name.split(/[\\/]/).at(-1) ?? name;

function Thumbnail({
  filmId,
  seatId,
  picture,
  onOpen,
}: {
  filmId: string;
  seatId: string;
  picture: StudioUpdatePicture;
  onOpen: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const answer = usePicture(useOnScreen(ref), {
    filmId,
    seatId,
    pictureId: picture.id,
    width: PICTURE_SMALL,
  });
  const problem = answer && "problem" in answer ? answer.problem : null;
  return (
    <button
      ref={ref}
      type="button"
      className="fs-frame fs-update-picture"
      title={problem ? `${picture.name}: ${problem}` : picture.name}
      aria-label={`${picture.seen ? "Looked at" : "Made"} ${fileName(picture.name)}`}
      onClick={onOpen}
    >
      {answer && "dataUrl" in answer && <img src={answer.dataUrl} alt="" draggable={false} />}
      {problem && <span className="fs-frame-note">{fileName(picture.name)}</span>}
    </button>
  );
}

function LargePicture({
  filmId,
  update,
  index,
  onSelect,
  onClose,
}: {
  filmId: string;
  update: StudioUpdate;
  index: number;
  onSelect: (index: number) => void;
  onClose: () => void;
}) {
  const picture = update.pictures[index];
  const answer = usePicture(true, {
    filmId,
    seatId: update.seatId,
    pictureId: picture.id,
    width: PICTURE_LARGE,
  });
  return (
    <ImageLightbox
      src={answer && "dataUrl" in answer ? answer.dataUrl : undefined}
      loadError={answer && "problem" in answer ? answer.problem : null}
      fileName={fileName(picture.name)}
      meta={picture.name}
      gallery={
        update.pictures.length > 1 ? { index, count: update.pictures.length, onSelect } : undefined
      }
      onClose={onClose}
    />
  );
}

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
  // By name: a picture the agent looks at again moves to the end of the list.
  const [openName, setOpenName] = useState<string | null>(null);
  const open = update.pictures.findIndex((picture) => picture.name === openName);
  const at = new Date(update.at);
  const work = describeWork(update);
  const more = update.pictures.length - PICTURES_AT_FIRST;
  const shown = all || more <= 0 ? update.pictures : update.pictures.slice(0, PICTURES_AT_FIRST);
  return (
    <li className="fs-update">
      <div className="fs-message-head">
        <AgentName seat={seat} />
        <time className="fs-num" dateTime={at.toISOString()} title={at.toLocaleString()}>
          {formatClock(update.at)}
        </time>
      </div>
      <div className="fs-update-content" data-reply-source="" data-reply-seat-id={update.seatId}>
        {update.text && <LongText text={update.text} handles={handles} />}
        {work && <p className="fs-message-note">{work}</p>}
        {shown.length > 0 && (
          <ul className="fs-update-pictures" aria-label="Pictures">
            {shown.map((picture) => (
              <li key={picture.id}>
                <Thumbnail
                  filmId={filmId}
                  seatId={update.seatId}
                  picture={picture}
                  onOpen={() => setOpenName(picture.name)}
                />
              </li>
            ))}
          </ul>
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
      {open >= 0 && (
        <LargePicture
          filmId={filmId}
          update={update}
          index={open}
          onSelect={(index) => setOpenName(update.pictures[index]?.name ?? null)}
          onClose={() => setOpenName(null)}
        />
      )}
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
