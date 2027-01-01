/**
 * The message box of the channel, and of the conversation with one agent (`only`).
 *
 * Who gets a message is chosen with the buttons above the text or by writing @name; the line
 * below always says whom it starts. At first that is whom the last message went to, and only
 * sending from this box changes it: a message from elsewhere must not turn a line for one agent
 * into one for everyone. What is typed is kept until it is sent (message-drafts.ts), and so are
 * pictures that are pasted into the text.
 *
 * Props: `draftKey` names the kept text. `target` is a message somebody asked to write: its
 * agents, shot and the message it answers go into the box, which takes the focus, and
 * `onTargetDone` is called right away.
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { ArrowUp, Film, X } from "lucide-react";
import {
  STUDIO_LIMITS,
  type StudioMessage,
  type StudioSeat,
  type StudioShot,
} from "../../../shared/studio";
import type { StudioActions } from "../../state/film-studio-store";
import {
  addressedHandles,
  describeSend,
  isAddress,
  lastReceivers,
  mentionAt,
  messagePreview,
  presentReceivers,
  type Receivers,
} from "./crew-model";
import { shotsInOrder } from "./film-model";
import { messageBoxes, useMessageBox, type MessageDraftText as Draft } from "./message-drafts";
import { MediaAbilities } from "./MediaAbilities";
import {
  pastedFiles,
  readPictures,
  releasePictures,
  takePictures,
  type DraftPicture,
} from "./message-pictures";
import { AgentName, Button, IconButton, InlineError, Menu } from "./primitives";

export interface ComposerTarget {
  /** Empty means everyone. */
  seatIds: string[];
  shotId?: string;
  answers?: Pick<StudioMessage, "id" | "body">;
}

const NOBODY: Receivers = { everyone: false, seatIds: [] };
const NO_PICTURES: readonly DraftPicture[] = [];

export interface ChannelComposerProps {
  filmId: string;
  draftKey: string;
  seats: readonly StudioSeat[];
  shots: StudioShot[];
  messages: readonly StudioMessage[];
  actions: StudioActions;
  /** Every message goes to this agent and nothing else is asked. */
  only?: StudioSeat;
  target?: ComposerTarget | null;
  onTargetDone?: () => void;
  onSent?: () => void;
}

export function ChannelComposer({
  filmId,
  draftKey,
  seats,
  shots,
  messages,
  actions,
  only,
  target,
  onTargetDone,
  onSent,
}: ChannelComposerProps) {
  const { draft, sending: pending, error } = useMessageBox(draftKey);
  const setDraft = useCallback(
    (change: (current: Draft) => Draft) => messageBoxes.change(draftKey, change),
    [draftKey],
  );
  const [mention, setMention] = useState<{ query: string; from: number } | null>(null);
  const [mediaOpen, setMediaOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const caretRef = useRef<number | null>(null);
  const id = useId();

  const known = messageBoxes.lastReceivers(draftKey);
  const found = useMemo(() => known ?? lastReceivers(messages, seats), [known, messages, seats]);
  useEffect(() => {
    if (!known && found) messageBoxes.remember(draftKey, found);
  }, [draftKey, found, known]);
  const last = found && presentReceivers(found, seats);
  const to = draft.to ?? last ?? NOBODY;
  const receivers = only
    ? [only]
    : to.everyone
      ? seats
      : seats.filter((seat) => to.seatIds.includes(seat.id));
  const shot = shots.find((entry) => entry.id === draft.shotId);
  const missingAgent =
    !only && !to.everyone && to.seatIds.some((id) => !seats.some((seat) => seat.id === id));
  const missingShot = !!draft.shotId && !shot;
  const pictures = draft.pictures ?? NO_PICTURES;
  const canSend =
    (draft.body.trim() !== "" || pictures.length > 0) &&
    receivers.length > 0 &&
    !missingAgent &&
    !missingShot;
  const onServers = receivers.filter((seat) => seat.runtime.kind === "server");

  useEffect(() => {
    if (!target) return;
    setDraft((current) => ({
      ...current,
      to: { everyone: target.seatIds.length === 0, seatIds: target.seatIds },
      shotId: target.shotId,
      answers: target.answers,
    }));
    fieldRef.current?.focus();
    onTargetDone?.();
  }, [onTargetDone, setDraft, target]);

  // After a name was put in, the caret stands behind it and not at the end of the text.
  useEffect(() => {
    if (caretRef.current === null) return;
    fieldRef.current?.setSelectionRange(caretRef.current, caretRef.current);
    caretRef.current = null;
  }, [draft.body]);

  const suggestions =
    mention && !only
      ? seats.filter((seat) => seat.handle.startsWith(mention.query)).slice(0, 8)
      : [];
  const listOpen = suggestions.length > 0;
  const marked = Math.min(cursor, suggestions.length - 1);

  const send = async () => {
    if (!canSend || pending) return;
    const sent = await messageBoxes.send(
      draftKey,
      async () =>
        actions.request(`message-send:${draftKey}`, "messages.send", {
          filmId,
          body: draft.body.trim(),
          toSeatIds: only ? [only.id] : to.seatIds,
          toEveryone: !only && to.everyone,
          ...(pictures.length > 0 ? { pictures: await readPictures(pictures) } : {}),
          ...(draft.shotId ? { shotId: draft.shotId } : {}),
          ...(draft.answers ? { replyToId: draft.answers.id } : {}),
        }),
      only ? undefined : to,
    );
    if (!sent) return;
    setMention(null);
    onSent?.();
  };

  /** A name at the start says who the message is for; one inside it adds its agent. */
  const receiversWith = (current: Draft, seat: StudioSeat, before: string): Receivers => {
    const now = current.to ?? last ?? NOBODY;
    const known = [...before.matchAll(/@([a-z0-9-]+)/gi)].map((match) => match[1].toLowerCase());
    if (isAddress(before)) {
      const named = seats.filter((entry) => known.includes(entry.handle)).map((entry) => entry.id);
      return { everyone: false, seatIds: [...new Set([...named, seat.id])] };
    }
    if (now.everyone || now.seatIds.includes(seat.id)) return now;
    return { everyone: false, seatIds: [...now.seatIds, seat.id] };
  };

  const pick = (seat: StudioSeat) => {
    if (!mention) return;
    const end = mention.from + 1 + mention.query.length;
    const name = `@${seat.handle} `;
    caretRef.current = mention.from + name.length;
    setDraft((current) => {
      const before = current.body.slice(0, mention.from);
      const after = current.body.slice(end).replace(/^ /, "");
      return {
        ...current,
        body: `${before}${name}${after}`.slice(0, STUDIO_LIMITS.message),
        to: receiversWith(current, seat, before),
      };
    });
    setMention(null);
    fieldRef.current?.focus();
  };

  const change = (body: string, caret: number) => {
    // A name typed to its end counts like one from the list.
    const typed = !only && /\s/.test(body[caret - 1] ?? "") ? mentionAt(body, caret - 1) : null;
    const seat = typed && seats.find((entry) => entry.handle === typed.query);
    const added = body.length > draft.body.length;
    // Text that comes in one piece, pasted or dictated, is addressed by the names it begins with.
    const pasted = !only && body.length > draft.body.length + 1 ? addressedHandles(body) : [];
    const named = seats.filter((entry) => pasted.includes(entry.handle)).map((entry) => entry.id);
    setDraft((current) => ({
      ...current,
      body,
      to:
        named.length > 0
          ? { everyone: false, seatIds: named }
          : typed && seat && added
            ? receiversWith(current, seat, body.slice(0, typed.from))
            : // Who it is for stays as it was when the first letter was typed.
              (current.to ?? last ?? NOBODY),
    }));
    setMention(only ? null : mentionAt(body, caret));
    setCursor(0);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (listOpen) {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (step) {
        event.preventDefault();
        setCursor((marked + step + suggestions.length) % suggestions.length);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setMention(null);
        return;
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        event.preventDefault();
        pick(suggestions[marked]);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = pastedFiles(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    if (pending) return;
    const { pictures: added, problem } = takePictures(files, pictures.length);
    if (added.length > 0) {
      setDraft((current) => ({
        ...current,
        pictures: [...(current.pictures ?? []), ...added],
        to: current.to ?? last ?? NOBODY,
      }));
    }
    messageBoxes.fail(draftKey, problem);
  };

  const removePicture = (picture: DraftPicture) => {
    setDraft((current) => ({
      ...current,
      pictures: current.pictures?.filter((entry) => entry !== picture),
    }));
    releasePictures([picture]);
    fieldRef.current?.focus();
  };

  /** Moving the caret away from a name closes its list. */
  const onSelect = (event: SyntheticEvent<HTMLTextAreaElement>) => {
    const { value, selectionStart, selectionEnd } = event.currentTarget;
    if (!mention) return;
    const next = selectionStart === selectionEnd ? mentionAt(value, selectionStart) : null;
    if (next?.from !== mention.from) setMention(null);
  };

  const toggle = (seatId: string) => {
    const seatIds = to.everyone
      ? [seatId]
      : to.seatIds.includes(seatId)
        ? to.seatIds.filter((entry) => entry !== seatId)
        : [...to.seatIds, seatId];
    setDraft((current) => ({ ...current, to: { everyone: false, seatIds } }));
  };

  return (
    <form
      className="fs-composer"
      aria-label={only ? `Write to @${only.handle}` : "Write to the crew"}
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      {!only && seats.length > 0 && (
        <div className="fs-composer-to" role="group" aria-label="Who gets the message">
          <span aria-hidden="true">To</span>
          <button
            type="button"
            className="fs-receiver"
            disabled={pending}
            aria-pressed={to.everyone}
            onClick={() =>
              setDraft((current) => ({ ...current, to: { everyone: true, seatIds: [] } }))
            }
          >
            Everyone
          </button>
          {seats.map((seat) => (
            <button
              key={seat.id}
              type="button"
              className="fs-receiver"
              disabled={pending}
              aria-pressed={!to.everyone && to.seatIds.includes(seat.id)}
              title={seat.runtimeLabel}
              onClick={() => toggle(seat.id)}
            >
              <AgentName seat={seat} />
            </button>
          ))}
        </div>
      )}
      {(draft.answers || draft.shotId || missingAgent) && (
        <div className="fs-composer-about">
          {missingAgent && (
            <Attached
              label="Remove former recipients"
              disabled={pending}
              onRemove={() =>
                setDraft((current) => ({ ...current, to: presentReceivers(to, seats) ?? NOBODY }))
              }
            >
              A selected agent left the crew.
            </Attached>
          )}
          {draft.answers && (
            <Attached
              label="Do not answer this message"
              disabled={pending}
              onRemove={() => setDraft((current) => ({ ...current, answers: undefined }))}
            >
              Answers: {messagePreview(draft.answers.body, 120)}
            </Attached>
          )}
          {draft.shotId && (
            <Attached
              label={shot ? `Not about ${shot.code}` : "Remove missing shot"}
              disabled={pending}
              onRemove={() => setDraft((current) => ({ ...current, shotId: undefined }))}
            >
              {shot
                ? `About ${shot.code}${shot.title ? ` · ${shot.title}` : ""}`
                : "This shot was removed."}
            </Attached>
          )}
        </div>
      )}
      <div className="fs-composer-box">
        {listOpen && (
          <ul id={`${id}-names`} className="fs-mentions" role="listbox" aria-label="Agents">
            {suggestions.map((seat, index) => (
              <li
                key={seat.id}
                id={`${id}-name-${index}`}
                role="option"
                aria-selected={index === marked}
                // The text keeps the focus.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(seat)}
              >
                <AgentName seat={seat} />
                <span className="fs-truncate">{seat.runtimeLabel}</span>
              </li>
            ))}
          </ul>
        )}
        {pictures.length > 0 && (
          <ul className="fs-composer-pictures" aria-label="Pictures in this message">
            {pictures.map((picture, index) => (
              <li key={picture.id}>
                <img src={picture.url} alt={`Picture ${index + 1}`} draggable={false} />
                <IconButton
                  size="sm"
                  icon={X}
                  label={`Remove picture ${index + 1}`}
                  disabled={pending}
                  onClick={() => removePicture(picture)}
                />
              </li>
            ))}
          </ul>
        )}
        <textarea
          ref={fieldRef}
          aria-label={only ? `Message to @${only.handle}` : "Message"}
          aria-describedby={`${id}-effect`}
          aria-autocomplete={only ? undefined : "list"}
          aria-controls={listOpen ? `${id}-names` : undefined}
          aria-activedescendant={listOpen ? `${id}-name-${marked}` : undefined}
          placeholder={
            seats.length === 0
              ? "Add an agent first"
              : only
                ? `Write to @${only.handle}`
                : "Write a message, @ names an agent"
          }
          disabled={seats.length === 0}
          readOnly={pending}
          rows={2}
          maxLength={STUDIO_LIMITS.message}
          value={draft.body}
          onChange={(event) => change(event.target.value, event.target.selectionStart)}
          onSelect={onSelect}
          onBlur={() => setMention(null)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        <div className="fs-composer-tools">
          {!only && shots.length > 0 && (
            <Menu
              label="Name the shot it is about"
              align="start"
              triggerClassName="fs-icon-button sm"
              disabled={pending || seats.length === 0}
              items={shotsInOrder({ shots }).map((entry) => ({
                id: entry.id,
                label: entry.title ? `${entry.code} · ${entry.title}` : entry.code,
                checked: entry.id === draft.shotId,
                onSelect: () =>
                  setDraft((current) => ({
                    ...current,
                    shotId: current.shotId === entry.id ? undefined : entry.id,
                  })),
              }))}
            >
              <Film size={14} aria-hidden="true" />
            </Menu>
          )}
          {(typeof window === "undefined" || window.coworkBrowserHost !== true) && (
            <Button size="sm" variant="plain" disabled={pending} onClick={() => setMediaOpen(true)}>
              Media
            </Button>
          )}
          {mediaOpen && (
            <MediaAbilities
              recipients={receivers}
              body={draft.body}
              onClose={() => setMediaOpen(false)}
              onChoose={(body) => {
                setDraft((current) => ({ ...current, body }));
                setMediaOpen(false);
                requestAnimationFrame(() => fieldRef.current?.focus());
              }}
            />
          )}
          <IconButton
            type="submit"
            size="sm"
            className="fs-composer-send"
            icon={ArrowUp}
            label="Send (Enter)"
            disabled={!canSend}
            pending={pending}
          />
        </div>
      </div>
      <p id={`${id}-effect`} className="fs-composer-effect">
        {missingAgent || missingShot
          ? "Review the removed selections before sending."
          : seats.length > 0 && describeSend(receivers)}
      </p>
      {pictures.length > 0 && onServers.length > 0 && (
        <p className="fs-composer-effect">
          {`${onServers.map((seat) => `@${seat.handle}`).join(", ")} ${onServers.length === 1 ? "works" : "work"} on a server and can't see pictures.`}
        </p>
      )}
      {error && (
        <InlineError onDismiss={() => messageBoxes.clearError(draftKey)}>{error}</InlineError>
      )}
    </form>
  );
}

function Attached({
  label,
  disabled,
  onRemove,
  children,
}: {
  /** What the cross does. */
  label: string;
  disabled: boolean;
  onRemove: () => void;
  children: ReactNode;
}) {
  return (
    <div className="fs-attached">
      <span className="fs-truncate">{children}</span>
      <IconButton size="sm" icon={X} label={label} disabled={disabled} onClick={onRemove} />
    </div>
  );
}
