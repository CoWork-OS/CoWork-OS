/**
 * Lines of the Studio itself in the channel, such as the end of a job. They stand in a frame of
 * their own, so nobody takes one for the lower part of the message above it.
 *
 *   ChannelNotice    one of them
 *   ChannelNotices   several in a row behind one line that opens; `channelRows` decides which
 *
 * Both are one entry of the list, like a message (ChannelPanel.tsx).
 */
import { memo, useId, useState, type MouseEvent, type ReactNode } from "react";
import { Check, ChevronRight, Info } from "lucide-react";
import type { StudioMessage } from "../../../shared/studio";
import { SystemText } from "./ChannelMessage";
import { describeNotices } from "./crew-model";
import { formatClock } from "./format";
import { Button } from "./primitives";

interface NoticeProps {
  handles: ReadonlySet<string>;
  /** The entry that Tab reaches; the arrow keys reach the others. */
  current: boolean;
}

function NoticeTime({ at }: { at: number }) {
  const date = new Date(at);
  return (
    <time className="fs-num" dateTime={date.toISOString()} title={date.toLocaleString()}>
      {formatClock(at)}
    </time>
  );
}

function NoticeLine({ children }: { children: ReactNode }) {
  return (
    <div className="fs-notice-line">
      <Info size={14} aria-hidden="true" />
      {children}
    </div>
  );
}

export const ChannelNotice = memo(function ChannelNotice({
  message,
  open,
  handles,
  current,
  onDone,
}: NoticeProps & {
  message: StudioMessage;
  /** It waits for the person. */
  open: boolean;
  onDone: (message: StudioMessage) => void;
}) {
  const tabIndex = current ? 0 : -1;
  const done = (event: MouseEvent<HTMLElement>) => {
    // The button goes away; the focus stays with the notice.
    event.currentTarget.closest<HTMLElement>("[data-message-id]")?.focus({ preventScroll: true });
    onDone(message);
  };
  return (
    <li
      className="fs-notice"
      data-message-id={message.id}
      data-open={open || undefined}
      tabIndex={tabIndex}
    >
      <NoticeLine>
        <p>
          <SystemText text={message.body} handles={handles} tabIndex={tabIndex} />
        </p>
        <NoticeTime at={message.createdAt} />
      </NoticeLine>
      {open && (
        <Button size="sm" variant="plain" icon={Check} tabIndex={tabIndex} onClick={done}>
          Done
        </Button>
      )}
    </li>
  );
});

export function ChannelNotices({
  messages,
  handles,
  current,
}: NoticeProps & { messages: readonly StudioMessage[] }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const tabIndex = current ? 0 : -1;
  const newest = messages[messages.length - 1];
  return (
    <li className="fs-notice" data-message-id={newest.id} tabIndex={tabIndex}>
      <button
        type="button"
        className="fs-notice-line"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        tabIndex={tabIndex}
        onClick={() => setOpen((shown) => !shown)}
      >
        <ChevronRight size={14} aria-hidden="true" />
        <span>{describeNotices(messages)}</span>
        <NoticeTime at={newest.createdAt} />
      </button>
      {open && (
        <ul id={listId}>
          {messages.map((message) => (
            <li key={message.id}>
              <p>
                <SystemText text={message.body} handles={handles} tabIndex={tabIndex} />
              </p>
              <NoticeTime at={message.createdAt} />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
