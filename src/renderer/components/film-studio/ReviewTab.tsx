/**
 * Cuts of a film: watch them, write notes at a frame, approve or send notes to the crew.
 *
 * Props: FilmPageContext (studio-page.ts). The tab panel around it scrolls. The list stands
 * beside the player from 820 px on and above it below that.
 *
 * Parts: CutPlayer, NoteList, FindCutsDialog.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { Check, Ellipsis, Film, FileVideo, FolderOpen, Plus, Trash2 } from "lucide-react";
import type { StudioCut, StudioCutState, StudioFilmSnapshot } from "../../../shared/studio";
import { formatCount } from "../../utils/plural";
import { ConfirmDialog } from "../ConfirmDialog";
import {
  FrameClock,
  isStill,
  keyPlace,
  repeats,
  resolvePlayerKey,
  type PlayerCommand,
} from "./cut-playback";
import { CutPlayer, type CutMarker, type CutPlayerHandle } from "./CutPlayer";
import { countedProgress, pictureVersion, progressOf, seatOf } from "./film-model";
import { showFolder } from "./FilmHeader";
import { FindCutsDialog } from "./FindCuts";
import { CUT_STATE, cutLabel, decisionOn, isReplaced, waitsForDecision } from "./format";
import { FramePicture, PICTURE_SMALL } from "./FramePicture";
import { draftFrame, NoteList } from "./NoteList";
import {
  AgentName,
  Button,
  Chip,
  EmptyState,
  InlineError,
  Menu,
  RelativeTime,
  Section,
} from "./primitives";
import type { FilmPageContext } from "./studio-page";
import { useCutMedia, useCutVersion } from "./use-cut-player";
import "./review.css";

export type ReviewTabProps = FilmPageContext;

/** The cut last looked at, per film, so that going to another tab and back keeps the place. */
const lastCut = new Map<string, string>();

/** Review opens on this cut next time. */
export function showOnReview(cut: Pick<StudioCut, "id" | "filmId">): void {
  lastCut.set(cut.filmId, cut.id);
}

/** The one chosen before, else the newest that waits for a decision, else the newest. */
export function firstCut(cuts: readonly StudioCut[], remembered?: string): StudioCut | undefined {
  const sorted = [...cuts].sort((a, b) => b.createdAt - a.createdAt);
  return (
    sorted.find((cut) => cut.id === remembered) ??
    sorted.find((cut) => waitsForDecision(cut, cuts) && !cut.missing) ??
    sorted[0]
  );
}

/** Which cut is on screen, and one just added that is to follow once it is in the list. */
export interface CutChoice {
  shown?: string;
  wanted?: string;
}

/**
 * The cut on screen stays until the person chooses another one or it is removed. A new cut from
 * an agent, or a decision that takes the shown one off the waiting ones, never changes it: the
 * next click would hit a cut nobody looked at. Answers the same object when nothing changes.
 */
export function keepCut(cuts: readonly StudioCut[], choice: CutChoice): CutChoice {
  if (choice.wanted && cuts.some((cut) => cut.id === choice.wanted)) {
    return { shown: choice.wanted };
  }
  const shown = firstCut(cuts, choice.shown)?.id;
  return shown === choice.shown ? choice : { ...choice, shown };
}

export function ReviewTab(page: ReviewTabProps) {
  const { snapshot, actions } = page;
  const { film, cuts } = snapshot;
  const [asked, setAsked] = useState<CutChoice>(() => ({ shown: lastCut.get(film.id) }));
  const [finding, setFinding] = useState(false);
  const review = useRef<HTMLElement>(null);
  const keys = useRef<PlayerKeys>(null);
  /** The cut whose player gets the keys, once it is on screen. */
  const focusOn = useRef<string | null>(null);
  const choice = keepCut(cuts, asked);
  if (choice !== asked) setAsked(choice);
  const cut = cuts.find((entry) => entry.id === choice.shown);
  const sorted = useMemo(() => [...cuts].sort((a, b) => b.createdAt - a.createdAt), [cuts]);
  const key = `cut-add:${film.id}`;
  const error = actions.errorOf(key);
  useEffect(() => {
    if (cut) lastCut.set(film.id, cut.id);
    if (!cut || focusOn.current !== cut.id) return;
    focusOn.current = null;
    review.current?.focus({ preventScroll: true });
  });
  const choose = (id: string) => {
    focusOn.current = id;
    // A new object also for the same cut, so that the keys go to its player again.
    setAsked({ shown: id });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented) return;
    const command = resolvePlayerKey(event, keyPlace(event.target));
    if (!command) return;
    event.preventDefault();
    if (!event.repeat || repeats(command)) keys.current?.(command);
  };
  const add = async () => {
    const answer = await actions.request(key, "cuts.add", { filmId: film.id, shotId: null });
    const added = answer.ok ? answer.value[0] : undefined;
    if (added) setAsked((current) => ({ ...current, wanted: added.id }));
  };
  const adding = actions.isPending(key);

  return (
    <div className="fs-tab-content">
      {error && <InlineError>{error}</InlineError>}
      {!cut ? (
        <EmptyState
          title="Nothing to review yet"
          actions={
            <>
              <Button pending={adding} onClick={() => void add()}>
                Add a video or picture…
              </Button>
              <Button onClick={() => setFinding(true)}>Find videos in the folder…</Button>
            </>
          }
        >
          Agents add cuts when they are ready. You watch them here, write notes at a frame and send
          them back.
        </EmptyState>
      ) : (
        <div className="fs-review" onKeyDown={onKeyDown}>
          <Section
            className="fs-cuts"
            title="Cuts"
            note={cuts.length}
            actions={
              <Menu
                label="Add a cut"
                triggerClassName="fs-icon-button sm"
                items={[
                  {
                    id: "add",
                    label: "Add a video or picture…",
                    icon: FileVideo,
                    disabled: adding,
                    onSelect: () => void add(),
                  },
                  {
                    id: "find",
                    label: "Find videos in the folder…",
                    icon: FolderOpen,
                    onSelect: () => setFinding(true),
                  },
                ]}
              >
                <Plus size={16} aria-hidden="true" />
              </Menu>
            }
          >
            <ul className="fs-cut-list" aria-label="Cuts">
              {sorted.map((entry) => (
                <CutRow
                  key={entry.id}
                  cut={entry}
                  snapshot={snapshot}
                  selected={entry.id === cut.id}
                  onChoose={choose}
                />
              ))}
            </ul>
          </Section>
          <CutReview
            key={cut.id}
            page={page}
            cut={cut}
            others={otherCuts(sorted, cut)}
            rootRef={review}
            keysRef={keys}
          />
        </div>
      )}
      {finding && (
        <FindCutsDialog
          filmId={film.id}
          cuts={cuts}
          actions={actions}
          onClose={() => setFinding(false)}
        />
      )}
    </div>
  );
}

/** Cuts of the same shot first: those are the versions one compares. */
function otherCuts(cuts: readonly StudioCut[], cut: StudioCut): StudioCut[] {
  const others = cuts.filter((entry) => entry.id !== cut.id);
  return others.sort((a, b) => Number(b.shotId === cut.shotId) - Number(a.shotId === cut.shotId));
}

export function CutRow({
  cut,
  snapshot,
  selected,
  onChoose,
}: {
  cut: StudioCut;
  snapshot: StudioFilmSnapshot;
  selected: boolean;
  onChoose: (id: string) => void;
}) {
  const seat = seatOf(snapshot, cut.fromSeatId);
  const shot = snapshot.shots.find(({ id }) => id === cut.shotId);
  const counted = shot && countedProgress(shot, progressOf(snapshot, shot.id));
  const open = snapshot.notes.filter((note) => note.cutId === cut.id && !note.done).length;
  const state = isReplaced(cut, snapshot.cuts)
    ? ({ label: "Replaced", tone: "neutral" } as const)
    : cutLabel(cut);
  return (
    <li className="fs-cut" data-selected={selected}>
      <button
        type="button"
        className="fs-cut-open"
        aria-current={selected || undefined}
        aria-label={`${cut.label}, ${state.label}${open > 0 ? `, ${formatCount(open, "open note")}` : ""}`}
        onClick={() => onChoose(cut.id)}
      />
      <span className="fs-cut-thumb" aria-hidden="true">
        {shot && counted?.newest ? (
          <FramePicture
            filmId={cut.filmId}
            shotId={shot.id}
            frame={counted.newest.frame}
            version={pictureVersion(shot, counted)}
            width={PICTURE_SMALL}
            alt=""
          />
        ) : (
          <Film size={16} />
        )}
      </span>
      <span className="fs-cut-text">
        <strong className="fs-truncate" title={cut.path}>
          {cut.label}
        </strong>
        <span className="fs-cut-meta">
          {(seat || !cut.fromSeatId) && <AgentName seat={seat ?? null} />}
          <RelativeTime at={cut.createdAt} />
          {open > 0 && <span className="fs-num">{formatCount(open, "note")}</span>}
        </span>
      </span>
      <Chip tone={state.tone}>{state.label}</Chip>
    </li>
  );
}

/** What a key of the player does; the keys also come from the list beside it. */
type PlayerKeys = ((command: PlayerCommand) => void) | null;

function CutReview({
  page,
  cut,
  others,
  rootRef,
  keysRef,
}: {
  page: FilmPageContext;
  cut: StudioCut;
  others: readonly StudioCut[];
  rootRef: RefObject<HTMLElement | null>;
  keysRef: RefObject<PlayerKeys>;
}) {
  const { snapshot, actions } = page;
  const { film, shots, workspacePath } = snapshot;
  // A note that was begun here belongs to its frame, so the player goes back to it.
  const [clock] = useState(() => new FrameClock(draftFrame(cut.id)));
  const newer = useCutVersion(cut) > 0;
  const decision = decisionOn(cut);
  const media = useCutMedia(cut.missing ? null : cut.path, workspacePath, cut.fileVersion);
  // A click that was meant for the earlier version must not decide about one nobody saw yet.
  const opening = newer && media.media === null && media.problem === null;
  // Nothing can be decided either about a file that is gone or was not found yet.
  const ready = cut.fileVersion !== undefined && !opening;
  const [said, setSaid] = useState("");
  const [removing, setRemoving] = useState(false);
  const player = useRef<CutPlayerHandle>(null);
  const noteField = useRef<HTMLTextAreaElement>(null);
  const still = isStill(cut.path);
  const shot = shots.find((entry) => entry.id === cut.shotId);
  const stateKey = `cut-state:${cut.id}`;
  const removeKey = `cut-remove:${cut.id}`;
  const error = actions.errorOf(stateKey) ?? actions.errorOf(removeKey);

  const notes = useMemo(
    () =>
      snapshot.notes
        .filter((note) => note.cutId === cut.id)
        .sort((a, b) => a.frame - b.frame || a.createdAt - b.createdAt),
    [cut.id, snapshot.notes],
  );
  const markers = useMemo<CutMarker[]>(
    () => notes.map(({ id, frame, body, done }) => ({ id, frame, text: body, done })),
    [notes],
  );

  /**
   * Pressing the chosen one again takes the decision back; the second click of a double click
   * does not. The keys go back to the player, or Space would undo the decision.
   */
  const decide = async (chosen: StudioCutState, { detail }: { detail: number }) => {
    if (detail > 1) return;
    const state = decision === chosen ? "new" : chosen;
    rootRef.current?.focus({ preventScroll: true });
    const answer = await actions.request(stateKey, "cuts.state", {
      filmId: film.id,
      cutId: cut.id,
      state,
      createdAt: cut.createdAt,
      fileVersion: cut.fileVersion,
      decision: cut.decision,
    });
    if (answer.ok) setSaid(state === "new" ? "Decision taken back" : CUT_STATE[state].label);
  };
  useEffect(() => {
    const writeNote = async () => {
      // The field is outside the player, so in full screen nobody would see what is typed.
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
      noteField.current?.focus();
    };
    keysRef.current = (command) => {
      if (command.kind === "note") void writeNote();
      else player.current?.run(command);
    };
    return () => {
      keysRef.current = null;
    };
  }, [keysRef]);
  const pending = actions.isPending(stateKey);

  return (
    <article ref={rootRef} className="fs-cut-review" aria-label={cut.label} tabIndex={-1}>
      <header className="fs-cut-head">
        <h2 className="fs-truncate" title={cut.path}>
          {cut.label} {shot && <span>{shot.code}</span>}
        </h2>
        <span className="fs-visually-hidden" role="status">
          {said}
        </span>
        {cut.versionUnverified ? (
          <Chip
            tone="attention"
            title={`The earlier decision was “${CUT_STATE[cut.state].label}”. Check this file again because the old record cannot identify it.`}
          >
            Review again
          </Chip>
        ) : cut.changed ? (
          <Chip
            tone="attention"
            title={`“${CUT_STATE[cut.state].label}” was your answer to an earlier version of this file`}
          >
            File changed
          </Chip>
        ) : (
          decision === "new" &&
          newer && (
            <Chip tone="attention" title="The file changed while you had it open">
              New version
            </Chip>
          )
        )}
        <Button
          size="sm"
          icon={decision === "changes" ? Check : undefined}
          aria-pressed={decision === "changes"}
          disabled={!ready && decision !== "changes"}
          pending={pending}
          onClick={(event) => void decide("changes", event)}
        >
          Needs changes
        </Button>
        <Button
          size="sm"
          icon={decision === "approved" ? Check : undefined}
          aria-pressed={decision === "approved"}
          disabled={!ready && decision !== "approved"}
          pending={pending}
          onClick={(event) => void decide("approved", event)}
        >
          {decision === "approved" ? "Approved" : "Approve"}
        </Button>
        <Menu
          label={`More for ${cut.label}`}
          items={[
            {
              id: "folder",
              label: "Show file in its folder",
              icon: FolderOpen,
              disabled: cut.missing,
              onSelect: () => void showFolder(page, cut.path),
            },
            {
              id: "remove",
              label: "Remove from the list…",
              icon: Trash2,
              danger: true,
              separated: true,
              onSelect: () => setRemoving(true),
            },
          ]}
        >
          <Ellipsis size={16} aria-hidden="true" />
        </Menu>
      </header>
      {error && <InlineError>{error}</InlineError>}
      <CutPlayer
        ref={player}
        cut={cut}
        media={media}
        film={film}
        workspacePath={workspacePath}
        clock={clock}
        markers={markers}
        others={others}
      />
      <NoteList
        snapshot={snapshot}
        cut={cut}
        notes={notes}
        clock={clock}
        still={still}
        actions={actions}
        fieldRef={noteField}
        onShow={(frame) => player.current?.show(frame)}
        onWrite={() => player.current?.pause()}
      />
      {removing && (
        <ConfirmDialog
          title={`Remove ${cut.label}?`}
          message={
            notes.length > 0
              ? `Its ${formatCount(notes.length, "note")} ${notes.length === 1 ? "is" : "are"} deleted with it. The file stays where it is.`
              : "The file stays where it is."
          }
          confirmLabel="Remove"
          danger
          onConfirm={() => {
            setRemoving(false);
            void actions.request(removeKey, "cuts.remove", { filmId: film.id, cutId: cut.id });
          }}
          onCancel={() => setRemoving(false)}
        />
      )}
    </article>
  );
}
