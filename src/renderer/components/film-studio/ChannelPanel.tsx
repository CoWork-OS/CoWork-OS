/**
 * The channel the whole crew writes in, oldest message first.
 *
 * Props: ProjectPageContext (studio-page.ts) and
 *   draft        a message somebody asked to write (`writeTo`): its agents and its shot go into
 *                the message box, which takes the focus, and
 *   onDraftDone  is called right away, so that opening the channel again does not repeat it
 *   onClose      given when it stands beside the tabs; shows a close button then
 *
 * It fills a flex column whose height is fixed (`.fs-channel-side`) and scrolls by itself. The
 * list is one tab stop, however long it is: the arrow keys, Home and End go through the messages,
 * Enter answers the one in focus, and Tab goes on to its buttons and then to the message box.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { ArrowDown, CheckCheck, X } from "lucide-react";
import { STUDIO_LIMITS, type StudioMessage } from "../../../shared/studio";
import { keepUnchanged, useStudioNow, type StudioActions } from "../../state/film-studio-store";
import { formatCount } from "../../utils/plural";
import { ChannelComposer, type ComposerTarget } from "./ChannelComposer";
import { ChannelMessage, type MessageWriter } from "./ChannelMessage";
import { ChannelNotice, ChannelNotices } from "./ChannelNotices";
import {
  channelRows,
  describeDelivery,
  formatDay,
  openQuestions,
  withNewest,
  withOlder,
  type ChannelHistory,
} from "./crew-model";
import { HandOver } from "./HandOver";
import { Button, Chip, EmptyState, IconButton, InlineError } from "./primitives";
import { settleAll, settleMessage, useSettledMessages } from "./settled-messages";
import type { ProjectPageContext, MessageDraft } from "./studio-page";
import { useStickToEnd } from "./use-stick-to-end";
import "./crew.css";

export interface ChannelPanelProps extends ProjectPageContext {
  draft: MessageDraft | null;
  onDraftDone: () => void;
  onClose?: () => void;
}

const scrollerOf = (content: HTMLElement) => content.parentElement;

const entriesOf = (root: HTMLElement | null): HTMLElement[] =>
  Array.from(root?.querySelectorAll<HTMLElement>("[data-message-id]") ?? []);

/** Names and colours of the agents; the same list until one of those changes. */
function useWriters(seats: ProjectPageContext["snapshot"]["seats"]): readonly MessageWriter[] {
  const [writers, setWriters] = useState<readonly MessageWriter[]>([]);
  const next = useMemo(
    () =>
      keepUnchanged(
        writers,
        seats.map(({ id, handle, color }) => ({ id, handle, color })),
      ),
    [seats, writers],
  );
  if (next !== writers) setWriters(next);
  return next;
}

export function ChannelPanel({
  snapshot,
  actions,
  draft,
  onDraftDone,
  onClose,
  openTab,
}: ChannelPanelProps) {
  const { film, messages, seats, shots } = snapshot;
  const contentRef = useRef<HTMLDivElement>(null);
  const [reply, setReply] = useState<ComposerTarget | null>(null);
  const now = useStudioNow(60_000);
  const history = useEarlierMessages(film.id, messages, actions, contentRef);
  const newest = messages.at(-1);
  const { hasNews, toEnd } = useStickToEnd(contentRef, scrollerOf, newest?.id);
  const settled = useSettledMessages(film.id);
  const writers = useWriters(seats);
  /** The entry the keyboard was in last. */
  const [entered, setEntered] = useState<string | null>(null);

  const all = useMemo(() => [...history.earlier, ...messages], [history.earlier, messages]);
  const rows = useMemo(() => channelRows(all), [all]);
  const byId = useMemo(() => new Map(all.map((message) => [message.id, message])), [all]);
  const open = useMemo(() => openQuestions(messages, settled), [messages, settled]);
  const handles = useMemo(() => new Set(writers.map((seat) => seat.handle)), [writers]);
  const codes = useMemo(() => new Map(shots.map((shot) => [shot.id, shot.code])), [shots]);
  const firstOpen = messages.find((message) => open.has(message.id));
  const firstLive = messages[0]?.seq ?? 0;
  const current = entered !== null && byId.has(entered) ? entered : newest?.id;

  const showMessage = useCallback((messageId: string) => {
    const entry = entriesOf(contentRef.current).find(
      (element) => element.dataset.messageId === messageId,
    );
    if (!entry) return;
    entry.scrollIntoView({ block: "center" });
    entry.focus({ preventScroll: true });
    // Read by crew.css: the entry lights up once, also when it is shown a second time.
    delete entry.dataset.shown;
    requestAnimationFrame(() => (entry.dataset.shown = "true"));
  }, []);
  const answer = useCallback((message: StudioMessage) => {
    if (!message.fromSeatId) return;
    setReply({
      seatIds: [message.fromSeatId],
      shotId: message.shotId,
      answers: { id: message.id, body: message.body },
    });
  }, []);
  const tellOthers = useCallback(
    (message: StudioMessage) => {
      const seatIds = seats.map((seat) => seat.id).filter((id) => !message.toSeatIds.includes(id));
      // Without a name the box would write to everyone.
      if (seatIds.length > 0) setReply({ seatIds, shotId: message.shotId, body: message.body });
    },
    [seats],
  );
  const done = useCallback(
    (message: StudioMessage) => settleMessage(film.id, message.id),
    [film.id],
  );
  const seenAll = () => {
    // The button goes away; the focus stays in the channel.
    entriesOf(contentRef.current)
      .find((entry) => entry.dataset.messageId === current)
      ?.focus({ preventScroll: true });
    if (newest) settleAll(film.id, newest.seq);
  };
  const enter = (event: FocusEvent<HTMLElement>) => {
    const entry = event.target.closest<HTMLElement>("[data-message-id]");
    if (entry?.dataset.messageId) setEntered(entry.dataset.messageId);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const entry = event.target instanceof HTMLElement ? event.target : null;
    const message = byId.get(entry?.dataset.messageId ?? "");
    if (!entry || !message) return;
    if (event.key === "Enter" && message.fromSeatId) {
      event.preventDefault();
      answer(message);
      return;
    }
    const entries = entriesOf(event.currentTarget);
    const next = {
      ArrowDown: entries.indexOf(entry) + 1,
      ArrowUp: entries.indexOf(entry) - 1,
      Home: 0,
      End: entries.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    entries[next]?.focus();
  };
  const targetDone = useCallback(() => {
    setReply(null);
    onDraftDone();
  }, [onDraftDone]);

  return (
    <>
      <header className="fs-channel-head">
        <h2>Channel</h2>
        {firstOpen && (
          <>
            <Chip
              tone="attention"
              title="Show the oldest one"
              onClick={() => showMessage(firstOpen.id)}
            >
              {formatCount(open.size, "message")} for you
            </Chip>
            <IconButton size="sm" icon={CheckCheck} label="Mark all as seen" onClick={seenAll} />
          </>
        )}
        {onClose && <IconButton size="sm" icon={X} label="Close the channel" onClick={onClose} />}
      </header>
      <div className="fs-channel-scroll">
        <div className="fs-channel-messages">
          <div ref={contentRef}>
            {history.more && (
              <div className="fs-channel-earlier">
                <Button size="sm" variant="plain" pending={history.pending} onClick={history.load}>
                  Show earlier messages
                </Button>
              </div>
            )}
            {history.error && <InlineError onRetry={history.load}>{history.error}</InlineError>}
            {all.length === 0 ? (
              <EmptyState
                title="No messages yet"
                actions={
                  seats.length === 0 && (
                    <Button size="sm" onClick={() => openTab("crew")}>
                      Go to the crew
                    </Button>
                  )
                }
              >
                {seats.length === 0
                  ? "Here you and your agents write to one another. Add an agent first."
                  : "Here you and your agents write to one another. Everyone in the crew can read it."}
              </EmptyState>
            ) : (
              <div
                role="log"
                aria-label="Messages"
                aria-relevant="additions"
                aria-live={history.quiet ? "off" : "polite"}
                onFocus={enter}
                onKeyDown={onKeyDown}
              >
                <ol className="fs-messages">
                  {rows.map((row) =>
                    row.kind === "day" ? (
                      <li key={row.key} className="fs-message-day">
                        <span>{formatDay(row.at, now)}</span>
                      </li>
                    ) : row.kind === "notices" ? (
                      <ChannelNotices
                        key={row.key}
                        messages={row.messages}
                        handles={handles}
                        current={row.messages.some((message) => message.id === current)}
                      />
                    ) : row.message.kind === "system" ? (
                      <ChannelNotice
                        key={row.key}
                        message={row.message}
                        handles={handles}
                        open={open.has(row.key)}
                        current={row.key === current}
                        onDone={done}
                      />
                    ) : (
                      <ChannelMessage
                        key={row.key}
                        message={row.message}
                        follows={row.follows}
                        seats={writers}
                        handles={handles}
                        shotCode={row.message.shotId && codes.get(row.message.shotId)}
                        answers={
                          row.message.replyToId ? byId.get(row.message.replyToId) : undefined
                        }
                        open={open.has(row.key)}
                        // For old messages the hand-over is not read again.
                        delivery={
                          row.message.seq >= firstLive
                            ? describeDelivery(row.message, seats, film.paused)
                            : null
                        }
                        current={row.key === current}
                        onReply={answer}
                        onTellOthers={tellOthers}
                        onDone={done}
                        onShow={showMessage}
                      />
                    ),
                  )}
                </ol>
              </div>
            )}
          </div>
        </div>
        {hasNews && (
          <Button size="sm" className="fs-channel-news" icon={ArrowDown} onClick={toEnd}>
            New messages
          </Button>
        )}
      </div>
      <footer className="fs-channel-foot">
        <HandOver filmId={film.id} seats={seats} actions={actions} />
        <ChannelComposer
          filmId={film.id}
          draftKey={film.id}
          seats={seats}
          shots={shots}
          messages={messages}
          actions={actions}
          target={draft ?? reply}
          onTargetDone={targetDone}
          onSent={toEnd}
        />
      </footer>
    </>
  );
}

/**
 * Messages before the newest ones, which the snapshot holds. They are read on request; how the
 * two are joined is in crew-model.ts.
 */
function useEarlierMessages(
  filmId: string,
  messages: readonly StudioMessage[],
  actions: StudioActions,
  contentRef: RefObject<HTMLElement | null>,
) {
  const [kept, setKept] = useState<ChannelHistory>({
    newest: messages,
    earlier: [],
    atStart: false,
  });
  const history = kept.newest === messages ? kept : withNewest(kept, messages);
  if (history !== kept) setKept(history);
  const latest = useRef(history);
  latest.current = history;
  /** Old messages are not news, so nobody has to hear them read aloud. */
  const [quiet, setQuiet] = useState(false);

  /** How far the view was from the end before older messages came in above it. */
  const fromEnd = useRef<number | null>(null);
  const oldest = history.earlier[0]?.id;
  useLayoutEffect(() => {
    const scroller = contentRef.current?.parentElement;
    if (!scroller || fromEnd.current === null) return;
    scroller.scrollTop = scroller.scrollHeight - fromEnd.current;
    fromEnd.current = null;
  }, [contentRef, oldest]);
  useEffect(() => {
    if (!quiet) return;
    const timer = setTimeout(() => setQuiet(false), 1_000);
    return () => clearTimeout(timer);
  }, [oldest, quiet]);

  const key = `messages-older:${filmId}`;
  const load = async () => {
    const beforeSeq = (history.earlier[0] ?? messages[0])?.seq;
    if (beforeSeq === undefined) return;
    const answer = await actions.request(key, "messages.older", { filmId, beforeSeq });
    if (!answer.ok) return;
    const next = withOlder(latest.current, answer.value, beforeSeq);
    if (next.earlier !== latest.current.earlier) {
      const scroller = contentRef.current?.parentElement;
      fromEnd.current = scroller ? scroller.scrollHeight - scroller.scrollTop : null;
      setQuiet(true);
    }
    setKept(next);
  };

  return {
    earlier: history.earlier,
    quiet,
    more:
      !history.atStart && history.earlier.length + messages.length >= STUDIO_LIMITS.messagesShown,
    pending: actions.isPending(key),
    error: actions.errorOf(key),
    load: () => void load(),
  };
}
