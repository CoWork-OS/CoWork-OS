/**
 * Notes of a cut: write one at the frame on screen, jump to it, check it off, and send the open
 * ones to agents as one message. A note that is not added yet is kept with its frame, also while
 * another cut or tab is open, and goes out with the others.
 */
import { useEffect, useRef, useState, type Ref } from "react";
import { Check, Trash2 } from "lucide-react";
import {
  formatFrameTime,
  STUDIO_LIMITS,
  type StudioCut,
  type StudioFilmSnapshot,
  type StudioNote,
} from "../../../shared/studio";
import type { StudioActions } from "../../state/film-studio-store";
import { formatCount } from "../../utils/plural";
import { ConfirmDialog } from "../ConfirmDialog";
import { ChangeQueue } from "./change-queue";
import { useFrame, type FrameClock } from "./cut-playback";
import {
  AgentName,
  Button,
  EditableText,
  Field,
  IconButton,
  InlineError,
  Section,
} from "./primitives";
import { unsavedTexts } from "./unsaved-text";

export interface NoteListProps {
  snapshot: StudioFilmSnapshot;
  cut: StudioCut;
  /** Notes of this cut in the order of their frames. */
  notes: readonly StudioNote[];
  clock: FrameClock;
  /** A still has one frame and no times. */
  still: boolean;
  actions: StudioActions;
  onShow: (frame: number) => void;
  /** Writing stops the video, so that the note belongs to the frame on screen. */
  onWrite: () => void;
  /** The field, for the N key. */
  fieldRef?: Ref<HTMLTextAreaElement>;
}

interface NoteDraft {
  body: string;
  frame: number;
}

/** Notes that were begun, per cut. They live as long as the window. */
const drafts = new Map<string, NoteDraft>();

/** The frame a begun note belongs to; the first one without such a note. */
export const draftFrame = (cutId: string): number => drafts.get(cutId)?.frame ?? 0;

export function keepDraft(cutId: string, draft: NoteDraft): void {
  if (draft.body.trim()) drafts.set(cutId, draft);
  else drafts.delete(cutId);
}

/** Text and check mark of a note. Each is sent on its own, in the order they were changed. */
type NoteParts = Pick<StudioNote, "body" | "done">;
type NoteQueues = Map<string, ChangeQueue<NoteParts>>;
const noteBodyKey = (id: string) => `note-body:${id}`;

export function NoteList({
  snapshot,
  cut,
  notes,
  clock,
  still,
  actions,
  onShow,
  onWrite,
  fieldRef,
}: NoteListProps) {
  const { fps } = snapshot.film;
  const open = notes.filter((note) => !note.done);
  const [body, setBody] = useState(() => drafts.get(cut.id)?.body ?? "");
  const bodyNow = useRef(body);
  const write = (text: string) => {
    bodyNow.current = text;
    setBody(text);
  };
  const adding = useRef(Promise.resolve(true));
  const [queues] = useState<NoteQueues>(() => new Map());
  const newKey = `note-new:${cut.id}`;
  const addNow = async (): Promise<boolean> => {
    const text = bodyNow.current.trim();
    if (!text) return true;
    const answer = await actions.request(newKey, "notes.save", {
      filmId: cut.filmId,
      cutId: cut.id,
      frame: still ? 0 : clock.get(),
      body: text,
      done: false,
    });
    if (!answer.ok) return false;
    // What was typed while it was saved stays. The map also counts when this is closed by now.
    if (drafts.get(cut.id)?.body.trim() === text) drafts.delete(cut.id);
    if (bodyNow.current.trim() === text) write("");
    return true;
  };
  /** One after another, so that no note is added twice. Answers whether nothing is left to add. */
  const add = (): Promise<boolean> => {
    adding.current = adding.current.then(addNow);
    return adding.current;
  };
  /** Changes still on their way would be missing in the message. */
  const settle = async () => {
    // A previous failed edit survives its row and queue. Never send the old text in its place.
    const keys = open.map(({ id }) => noteBodyKey(id));
    const saved = await Promise.all([
      ...[...queues.values()].map((queue) => queue.settled()),
      ...keys.map((key) => unsavedTexts.settled(key)),
    ]);
    if (!saved.every(Boolean) || !(await add())) return false;
    return keys.every((key) => !unsavedTexts.get(key));
  };
  return (
    <Section title="Notes" note={notes.length > 0 ? `${open.length} open` : undefined}>
      <NewNote
        cutId={cut.id}
        body={body}
        onBody={write}
        fps={fps}
        clock={clock}
        still={still}
        pending={actions.isPending(newKey)}
        error={actions.errorOf(newKey)}
        onSave={() => void add()}
        onWrite={onWrite}
        fieldRef={fieldRef}
      />
      {notes.length > 0 && (
        <ul className="fs-list" aria-label="Notes">
          {notes.map((note) => (
            <NoteRow
              key={note.id}
              note={note}
              filmId={cut.filmId}
              fps={fps}
              still={still}
              queues={queues}
              actions={actions}
              onShow={onShow}
            />
          ))}
        </ul>
      )}
      {open.length > 0 && (
        <SendNotes
          snapshot={snapshot}
          cut={cut}
          open={open}
          begun={body.trim() !== ""}
          settle={settle}
          actions={actions}
        />
      )}
    </Section>
  );
}

function NewNote({
  cutId,
  body,
  onBody,
  fps,
  clock,
  still,
  pending,
  error,
  onSave,
  onWrite,
  fieldRef,
}: Pick<NoteListProps, "clock" | "still" | "onWrite" | "fieldRef"> & {
  cutId: string;
  body: string;
  onBody: (body: string) => void;
  fps: number;
  pending: boolean;
  error: string | null;
  onSave: () => void;
}) {
  const frame = useFrame(clock);
  useEffect(() => keepDraft(cutId, { body, frame }), [body, cutId, frame]);
  return (
    <form
      className="fs-note-new"
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <Field
        label={still ? "Note" : `Note at ${formatFrameTime(frame, fps)} (frame ${frame})`}
        className="fs-num"
        error={error}
      >
        {(control) => (
          <textarea
            {...control}
            ref={fieldRef}
            className="fs-input"
            rows={2}
            value={body}
            maxLength={STUDIO_LIMITS.notes}
            placeholder="What should change here?"
            onFocus={onWrite}
            onChange={(event) => onBody(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                // Back to the player, whose keys work from there. The text stays.
                event.stopPropagation();
                event.currentTarget.closest<HTMLElement>(".fs-cut-review")?.focus();
                return;
              }
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              onSave();
            }}
          />
        )}
      </Field>
      <Button type="submit" size="sm" pending={pending} disabled={!body.trim()}>
        Add note
      </Button>
    </form>
  );
}

function NoteRow({
  note,
  filmId,
  fps,
  still,
  queues,
  actions,
  onShow,
}: {
  note: StudioNote;
  filmId: string;
  fps: number;
  still: boolean;
  queues: NoteQueues;
  actions: StudioActions;
  onShow: (frame: number) => void;
}) {
  const row = useRef<HTMLLIElement>(null);
  const [removing, setRemoving] = useState(false);
  const [emptied, setEmptied] = useState(false);
  const doneKey = `note-done:${note.id}`;
  const bodyKey = noteBodyKey(note.id);
  const removeKey = `note-remove:${note.id}`;
  const { id, frame, body, done } = note;
  const time = formatFrameTime(frame, fps);
  const error = actions.errorOf(doneKey) ?? actions.errorOf(removeKey);
  const save = (key: string, change: Partial<NoteParts>): Promise<boolean> => {
    let queue = queues.get(id);
    if (!queue) {
      queue = new ChangeQueue();
      queues.set(id, queue);
    }
    return queue.change(
      change,
      () => note,
      async () => (await actions.request(key, "notes.save", { filmId, id, ...change })).ok,
    );
  };
  const saveText = async (text: string) => {
    setEmptied(text === "");
    return text !== "" && save(bodyKey, { body: text });
  };
  const remove = async () => {
    setRemoving(false);
    const player = row.current?.closest<HTMLElement>(".fs-cut-review");
    const answer = await actions.request(removeKey, "notes.remove", { filmId, noteId: id });
    if (!answer.ok) return;
    unsavedTexts.type(bodyKey, null);
    // The row goes away with its button.
    if (row.current?.contains(document.activeElement)) player?.focus();
  };
  return (
    <li ref={row}>
      <div className="fs-note" data-done={done || undefined}>
        <input
          type="checkbox"
          checked={done}
          aria-label={still ? "Done" : `Done: note at ${time}`}
          title={done ? "Open it again" : "Check it off"}
          aria-busy={actions.isPending(doneKey) || undefined}
          onChange={(event) => void save(doneKey, { done: event.target.checked })}
        />
        {!still && (
          <button
            type="button"
            className="fs-note-time fs-num"
            title={`Show frame ${frame}`}
            onClick={() => onShow(frame)}
          >
            {time}
          </button>
        )}
        <EditableText
          label={still ? "Text of the note" : `Text of the note at ${time}`}
          value={body}
          keepAs={bodyKey}
          placeholder="Write what should change"
          maxLength={STUDIO_LIMITS.notes}
          error={emptied ? "A note needs text. Delete it with the bin." : actions.errorOf(bodyKey)}
          onSave={saveText}
        />
        <span className="fs-quiet fs-note-sent">{note.messageId ? "Sent" : ""}</span>
        <IconButton
          size="sm"
          icon={Trash2}
          label={still ? "Delete note…" : `Delete note at ${time}…`}
          pending={actions.isPending(removeKey)}
          onClick={() => setRemoving(true)}
        />
      </div>
      {error && <InlineError>{error}</InlineError>}
      {removing && (
        <ConfirmDialog
          title="Delete this note?"
          message={shorten(body)}
          confirmLabel="Delete note"
          danger
          onConfirm={() => void remove()}
          onCancel={() => setRemoving(false)}
        />
      )}
    </li>
  );
}

const shorten = (text: string) => (text.length > 200 ? `${text.slice(0, 200).trimEnd()}…` : text);

/** Who made the cut, else who draws its shot; nobody when both left the crew. */
export function firstAddressees(
  { seats, shots }: Pick<StudioFilmSnapshot, "seats" | "shots">,
  cut: Pick<StudioCut, "fromSeatId" | "shotId">,
): string[] {
  const owner = shots.find((shot) => shot.id === cut.shotId)?.ownerSeatId;
  const found = [cut.fromSeatId, owner].find((id) => seats.some((seat) => seat.id === id));
  return found ? [found] : [];
}

/** `begun`: one more note is still in the field and goes with them. */
export function sendLabel(
  open: readonly StudioNote[],
  handles: readonly string[],
  begun = false,
): string {
  const again = !begun && open.every((note) => note.messageId) ? " again" : "";
  const to = handles.length === 0 ? "" : ` to ${nameAgents(handles)}`;
  return `Send ${formatCount(open.length + (begun ? 1 : 0), "note")}${again}${to}`;
}

const nameAgents = (handles: readonly string[]) =>
  handles.length <= 2
    ? handles.map((handle) => `@${handle}`).join(" and ")
    : `${handles.length} agents`;

/** What the crew would get, to tell whether it has it already. */
export const notesText = (open: readonly StudioNote[]) =>
  JSON.stringify(open.map(({ id, body, frame }) => [id, frame, body]));

/** Who got the open notes last; null while one of them was not sent, or not in these words. */
export function sentTo(
  open: readonly StudioNote[],
  { messages, seats }: Pick<StudioFilmSnapshot, "messages" | "seats">,
): string | null {
  if (open.length === 0 || open.some((note) => !note.messageId)) return null;
  const ids = new Set(open.map((note) => note.messageId));
  const last = messages.filter(({ id }) => ids.has(id)).at(-1);
  const handles = seats.filter(({ id }) => last?.toSeatIds.includes(id)).map((seat) => seat.handle);
  return handles.length > 0 ? nameAgents(handles) : "the crew";
}

/** A partial selection needs a new decision, including when a handle is reused. */
export function noteRecipients(seats: StudioFilmSnapshot["seats"], picked: readonly string[]) {
  const members = seats.filter((seat) => picked.includes(seat.id));
  return members.length === picked.length ? members : null;
}

function SendNotes({
  snapshot,
  cut,
  open,
  begun,
  settle,
  actions,
}: {
  snapshot: StudioFilmSnapshot;
  cut: StudioCut;
  open: readonly StudioNote[];
  /** There is a note in the field that is not added yet. */
  begun: boolean;
  /** Saves what is on its way and the begun note; answers whether all of it is saved. */
  settle: () => Promise<boolean>;
  actions: StudioActions;
}) {
  /** Null follows the cut. */
  const [chosen, setChosen] = useState<readonly string[] | null>(null);
  const { seats } = snapshot;
  const picked = chosen ?? firstAddressees(snapshot, cut);
  const recipients = noteRecipients(seats, picked);
  const to = recipients ?? [];
  const key = `notes-send:${cut.id}`;
  const error = actions.errorOf(key);
  /**
   * The answer comes within milliseconds and the marks on the notes a little later. Until then
   * this tells the second click of a double click that all of it is sent.
   */
  const [justSent, setJustSent] = useState<{ text: string; to: string } | null>(null);
  const [settling, setSettling] = useState(false);
  const text = notesText(open);
  const latestText = useRef(text);
  latestText.current = text;
  const confirmation = useRef<HTMLSpanElement>(null);
  // The button that had the focus is gone, and no key may press the next one by accident.
  useEffect(() => {
    if (justSent) confirmation.current?.focus({ preventScroll: true });
  }, [justSent]);
  const pending = settling || actions.isPending(key);
  const sent = begun ? null : justSent?.text === text ? justSent.to : sentTo(open, snapshot);
  const send = async ({ detail }: { detail: number }) => {
    if (pending || detail > 1 || !to.length) return;
    const handles = to.map((seat) => seat.handle);
    setSettling(true);
    try {
      if (!(await settle())) return;
      const sentText = latestText.current;
      const answer = await actions.request(key, "notes.send", {
        filmId: cut.filmId,
        cutId: cut.id,
        toSeatIds: to.map((seat) => seat.id),
      });
      if (answer.ok) setJustSent({ text: sentText, to: nameAgents(handles) });
    } finally {
      setSettling(false);
    }
  };
  if (seats.length === 0) {
    return (
      <p className="fs-quiet">There is no crew yet. Add an agent, then send it these notes.</p>
    );
  }
  return (
    <div className="fs-note-send">
      <div className="fs-row" role="group" aria-label="Send the notes to">
        {seats.map((seat) => {
          const on = picked.includes(seat.id);
          return (
            <button
              key={seat.id}
              type="button"
              className="fs-toggle"
              disabled={pending || !recipients}
              aria-pressed={on}
              onClick={() =>
                setChosen(on ? picked.filter((id) => id !== seat.id) : [...picked, seat.id])
              }
            >
              <AgentName seat={seat} />
            </button>
          );
        })}
      </div>
      {!recipients && (
        <InlineError
          onRetry={() => setChosen(picked.filter((id) => seats.some((seat) => seat.id === id)))}
          retryLabel="Remove former recipients"
        >
          A selected agent left the crew. Review the recipients before sending.
        </InlineError>
      )}
      <div className="fs-row">
        {/* Never the same place for "sent" and for sending: a double click would send twice. */}
        {sent !== null && (
          <span ref={confirmation} className="fs-row fs-quiet" role="status" tabIndex={-1}>
            <Check size={14} aria-hidden="true" />
            Sent to {sent}
          </span>
        )}
        <Button
          key={sent === null ? "send" : "again"}
          variant={sent === null ? "primary" : "plain"}
          pending={pending}
          disabled={to.length === 0}
          onClick={(event) => void send(event)}
        >
          {sent === null
            ? sendLabel(
                open,
                to.map((seat) => seat.handle),
                begun,
              )
            : `Send again${to.length > 0 ? ` to ${nameAgents(to.map((seat) => seat.handle))}` : ""}`}
        </Button>
        <span className="fs-quiet">
          {!recipients
            ? ""
            : to.length === 0
              ? "Choose who should work on them."
              : begun
                ? "The note you are writing is added first."
                : sent === null
                  ? `One message in the channel. It starts ${to.length === 1 ? "that agent's turn" : "a turn of each"}.`
                  : ""}
        </span>
      </div>
      {error && <InlineError>The notes were not sent. {error}</InlineError>}
    </div>
  );
}
