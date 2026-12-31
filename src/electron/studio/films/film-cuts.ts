/** Cuts that wait for the person's review, and the notes they write on them. */
import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
  formatFrameTime,
  STUDIO_LIMITS,
  type StudioCut,
  type StudioFilm,
  type StudioMessage,
  type StudioNote,
  type StudioSeenCut,
  type StudioShot,
} from "../../../shared/studio";
import type { CheckCut, StoredCut, StudioBase } from "../contracts";
import { oneLine } from "../crew/message-text";
import { detectCuts, isCutFile } from "./cut-detect";
import {
  cutLabelSchema,
  cutPathsSchema,
  cutStateSchema,
  noteChangeSchema,
  noteInputSchema,
  parseInput,
  withChange,
} from "./film-input";
import { displayedVersion, isSameVersion, reviewedVersionOf } from "../../utils/file-version";
import { realPath, resolveInside, toStoredPath } from "../projects/project-paths";
import { inBatches } from "./frame-scan";

const CHECKED_AT_ONCE = 16;
/** Room for the first line and the line about what was left out. */
const NOTES_TEXT_RESERVE = 600;

export interface FilmPlace {
  film: StudioFilm;
  /** Both with links resolved. */
  workspaceRoot: string;
  filmRoot: string;
}

export interface FilmCutsDeps extends Pick<StudioBase, "store" | "publish" | "now"> {
  place: (filmId: string) => Promise<FilmPlace>;
  shot: (filmId: string, shotId: string) => Promise<StudioShot | null>;
  /** One change of a film after another. */
  lock: <T>(filmId: string, work: () => Promise<T>) => Promise<T>;
  signal: AbortSignal;
}

/** Which file lies there now, by the id of the cut; null for one whose file is gone. */
export type CutFiles = ReadonlyMap<string, string | null>;

/** Two decisions that say the same about the same file need no telling apart. */
const nameOfDecision = ({ state, decidedVersion }: StoredCut): string | undefined =>
  state === "new" ? undefined : `${state}:${decidedVersion ?? ""}`;

/** What the window gets. A decision counts for the file it was about, not for a later one. */
export function withFile(stored: StoredCut, files: CutFiles | undefined): StudioCut {
  const { decidedVersion, ...rest } = stored;
  const decision = nameOfDecision(stored);
  const cut: StudioCut = { ...rest, ...(decision ? { decision } : {}) };
  const fileVersion = files?.get(cut.id);
  if (fileVersion === undefined) return cut;
  if (fileVersion === null) return { ...cut, missing: true };
  const changed = decidedVersion !== undefined && !isSameVersion(decidedVersion, fileVersion);
  // Matching just size and date does not tell us whether this is still the
  // reviewed file. Preserve the decision, but require one look at the new identity.
  const versionUnverified = decision !== undefined && !changed && decidedVersion !== fileVersion;
  return {
    ...cut,
    fileVersion: displayedVersion(fileVersion),
    ...(changed ? { changed } : {}),
    ...(versionUnverified ? { versionUnverified } : {}),
  };
}

/** Whether the decision that counts now is the one the window showed. Asks nothing of the file. */
function wasShown(cut: StoredCut, { decision, fileVersion }: StudioSeenCut): boolean {
  if (decision !== undefined) return decision === nameOfDecision(cut);
  // Asked without its name, the file on screen must at least be the one that was decided on.
  if (fileVersion === undefined || cut.decidedVersion === undefined) return true;
  return isSameVersion(displayedVersion(cut.decidedVersion), fileVersion);
}

/** Sends the notes of a cut as one message; the crew's part. */
export type SendNotes = (notes: { text: string; shotId: string | null }) => Promise<StudioMessage>;

export class FilmCuts {
  constructor(private readonly deps: FilmCutsDeps) {}

  /** Null without the workspace: then nothing is known about the files, and none is missing. */
  async files(
    cuts: readonly StoredCut[],
    workspacePath: string,
    confirm = false,
  ): Promise<CutFiles | null> {
    const files = new Map<string, string | null>();
    const workspaceRoot = await fs.realpath(workspacePath).catch(() => null);
    if (!workspaceRoot) return null;
    await inBatches(cuts, CHECKED_AT_ONCE, this.deps.signal, async (cut) => {
      const file = await resolveInside(workspaceRoot, cut.path).catch(() => null);
      const stats = file === null ? null : await fs.stat(file).catch(() => null);
      files.set(
        cut.id,
        file !== null && stats?.isFile()
          ? await reviewedVersionOf(file, stats, cut.decidedVersion, confirm, this.deps.signal)
          : null,
      );
    });
    return files;
  }

  async detect(
    filmId: string,
  ): Promise<Array<{ path: string; bytes: number; modifiedAt: number }>> {
    const { workspaceRoot, filmRoot } = await this.deps.place(filmId);
    const found = await detectCuts({
      root: filmRoot,
      now: this.deps.now,
      signal: this.deps.signal,
    });
    return found.map(({ absolute, bytes, modifiedAt }) => ({
      path: toStoredPath(path.relative(workspaceRoot, absolute)),
      bytes,
      modifiedAt,
    }));
  }

  /** From an agent: `path` is relative to the film's folder. */
  async addFromCrew(input: {
    filmId: string;
    path: string;
    label: string;
    shotId: string | null;
    fromSeatId: string | null;
    check?: CheckCut;
  }): Promise<StudioCut> {
    const { workspaceRoot, filmRoot } = await this.deps.place(input.filmId);
    const file = await resolveInside(filmRoot, input.path);
    const [cut] = await this.add(input.filmId, workspaceRoot, [file], input);
    return cut;
  }

  /** From the window: paths relative to the workspace, as `detect` gives them. */
  async addPaths(filmId: string, paths: unknown, shotId: string | null): Promise<StudioCut[]> {
    const { workspaceRoot } = await this.deps.place(filmId);
    const files = await Promise.all(
      parseInput(cutPathsSchema, paths).map((relative) =>
        resolveInside(workspaceRoot, relative, OUTSIDE_WORKSPACE),
      ),
    );
    return this.add(filmId, workspaceRoot, files, { label: "", shotId, fromSeatId: null });
  }

  /** From the system's file dialog: absolute paths. */
  async addFiles(
    filmId: string,
    absolutePaths: readonly string[],
    shotId: string | null,
  ): Promise<StudioCut[]> {
    const { workspaceRoot } = await this.deps.place(filmId);
    const files = await Promise.all(
      absolutePaths.map(async (file) =>
        resolveInside(
          workspaceRoot,
          path.relative(workspaceRoot, await realPath(file)),
          OUTSIDE_WORKSPACE,
        ),
      ),
    );
    return this.add(filmId, workspaceRoot, files, { label: "", shotId, fromSeatId: null });
  }

  private async add(
    filmId: string,
    workspaceRoot: string,
    files: readonly string[],
    input: {
      label: string;
      shotId: string | null;
      fromSeatId: string | null;
      check?: CheckCut;
    },
  ): Promise<StudioCut[]> {
    const label = parseInput(cutLabelSchema, input.label);
    const shotId = input.shotId || null;
    if (shotId && !(await this.deps.shot(filmId, shotId))) {
      throw new Error("This shot is not in the film anymore.");
    }
    const unique = [...new Set(files)];
    for (const file of unique) {
      const name = path.basename(file);
      if (!isCutFile(name)) throw new Error(`"${name}" is not a video or a picture.`);
      const stats = await fs.stat(file).catch(() => null);
      if (!stats?.isFile()) throw new Error(`The file "${name}" is not there.`);
      if (stats.size === 0) throw new Error(`The file "${name}" is empty.`);
    }
    if (unique.length === 0) return [];
    const added = await this.deps.lock(filmId, async () => {
      const { store, now } = this.deps;
      const [cuts, notes] = await Promise.all([store.listCuts(filmId), store.listNotes(filmId)]);
      const result: StudioCut[] = [];
      for (const file of unique) {
        const relative = toStoredPath(path.relative(workspaceRoot, file));
        // Handing the same file in again before anyone looked at it adds no second entry. Once
        // there are notes or a decision, those belong to the older version.
        const same = cuts.find(
          (cut) =>
            cut.path === relative &&
            cut.state === "new" &&
            cut.fromSeatId === input.fromSeatId &&
            !notes.some((note) => note.cutId === cut.id),
        );
        const kept = shotId ?? same?.shotId ?? null;
        await input.check?.(kept ? await this.deps.shot(filmId, kept) : null);
        const cut: StoredCut = {
          id: same?.id ?? randomUUID(),
          filmId,
          shotId: kept,
          path: relative,
          label: label || same?.label || path.parse(file).name.slice(0, 200),
          fromSeatId: input.fromSeatId,
          state: "new",
          createdAt: now(),
        };
        await store.putCut(cut);
        result.push(cut);
      }
      return result;
    });
    this.changed(filmId);
    return added;
  }

  /**
   * A decision is about the version that was on screen. It is refused when the cut was handed in
   * again or another file lies there by now. Taking one back needs no look at the file, but only
   * takes back the decision that was on screen.
   */
  async setState(
    filmId: string,
    cutId: string,
    given: unknown,
    seen: StudioSeenCut,
  ): Promise<void> {
    const state = parseInput(cutStateSchema, given);
    try {
      // A drive can take long to answer, so this happens before the film is locked.
      const decidedVersion = state === "new" ? undefined : await this.seenFile(filmId, cutId, seen);
      await this.deps.lock(filmId, async () => {
        const stored = await this.cut(filmId, cutId);
        const { decidedVersion: _before, ...cut } = stored;
        if (cut.createdAt !== seen.createdAt) throw new Error(NEWER_VERSION);
        if (state === "new" && cut.state !== "new" && !wasShown(stored, seen)) {
          throw new Error(NEWER_DECISION);
        }
        await this.deps.store.putCut({
          ...cut,
          state,
          ...(decidedVersion ? { decidedVersion } : {}),
        });
      });
    } finally {
      // Also after a refusal: the window has to show the version that is there now.
      this.changed(filmId);
    }
  }

  /** The version that is there, if it is the one the window showed. Throws when it is not. */
  private async seenFile(
    filmId: string,
    cutId: string,
    { fileVersion }: Pick<StudioCut, "fileVersion">,
  ): Promise<string> {
    const cut = await this.cut(filmId, cutId);
    const { workspaceRoot } = await this.deps.place(filmId);
    const now = (await this.files([cut], workspaceRoot, true))?.get(cutId);
    if (!now) throw new Error(FILE_GONE);
    // A window without a version showed a missing file, or had not heard of the file yet.
    // Old size/date pairs serve as history, never as proof for a new decision.
    if (displayedVersion(now) !== fileVersion) throw new Error(NEWER_VERSION);
    return now;
  }

  /** Takes a cut off the list; the store removes its notes with it. The file stays. */
  async remove(filmId: string, cutId: string): Promise<void> {
    await this.deps.lock(filmId, () => this.deps.store.deleteCut(filmId, cutId));
    this.changed(filmId);
  }

  async saveNote(filmId: string, value: unknown): Promise<StudioNote> {
    const change = parseInput(noteChangeSchema, value);
    const note = await this.deps.lock(filmId, async () => {
      const before = change.id
        ? (await this.deps.store.listNotes(filmId)).find((item) => item.id === change.id)
        : undefined;
      if (change.id && (!before || (change.cutId ?? before.cutId) !== before.cutId)) {
        throw new Error("This note is not there anymore.");
      }
      const input = parseInput(noteInputSchema, withChange(before, change));
      await this.cut(filmId, input.cutId);
      const same = before && before.body === input.body && before.frame === input.frame;
      const next: StudioNote = {
        id: before?.id ?? randomUUID(),
        cutId: input.cutId,
        frame: input.frame,
        body: input.body,
        done: input.done,
        createdAt: before?.createdAt ?? this.deps.now(),
        // A note that says something else now was not sent in these words.
        ...(same && before.messageId ? { messageId: before.messageId } : {}),
      };
      await this.deps.store.putNote(filmId, next);
      return next;
    });
    this.changed(filmId);
    return note;
  }

  async removeNote(filmId: string, noteId: string): Promise<void> {
    await this.deps.lock(filmId, () => this.deps.store.deleteNote(filmId, noteId));
    this.changed(filmId);
  }

  /**
   * Hands the open notes of a cut to `send` as one text and marks them with the message. All of it
   * in the film's lock: a note that is saved meanwhile is in the message, or still counts as unsent.
   */
  async sendOpenNotes(film: StudioFilm, cutId: string, send: SendNotes): Promise<StudioMessage> {
    const message = await this.deps.lock(film.id, async () => {
      const { cut, text, notes } = await this.openNotes(film, cutId);
      const sent = await send({ text, shotId: cut.shotId });
      for (const note of notes) {
        await this.deps.store.putNote(film.id, { ...note, messageId: sent.id });
      }
      return sent;
    });
    this.changed(film.id);
    return message;
  }

  /** The notes that are in the text; those that did not fit are only counted in it. */
  private async openNotes(
    film: StudioFilm,
    cutId: string,
  ): Promise<{ cut: StoredCut; text: string; notes: StudioNote[] }> {
    const cut = await this.cut(film.id, cutId);
    const open = (await this.deps.store.listNotes(film.id))
      .filter((note) => note.cutId === cutId && !note.done)
      .sort((a, b) => a.frame - b.frame || a.createdAt - b.createdAt);
    if (open.length === 0) throw new Error("There are no open notes on this cut.");
    const shot = cut.shotId ? await this.deps.shot(film.id, cut.shotId) : null;
    // Both strings may come from an agent, including cuts saved before labels were normalized.
    const label = JSON.stringify(oneLine(cut.label, 200));
    const file = JSON.stringify(cut.path.slice(-300).replace(/[\r\n\u2028\u2029]/g, " "));
    const title = `Notes on ${label} (${file}${shot ? `, shot ${shot.code}` : ""}), at ${film.fps} frames per second:`;
    const room = STUDIO_LIMITS.message - Math.max(NOTES_TEXT_RESERVE, title.length + 60);

    const pick = (notes: StudioNote[]) => {
      const lines = new Map<string, string>();
      let length = 0;
      for (const note of notes) {
        const line = `- ${formatFrameTime(note.frame, film.fps)} (frame ${note.frame}): ${note.body.replace(/\r?\n/g, "\n  ")}`;
        if (length + line.length + 1 > room) break;
        lines.set(note.id, line);
        length += line.length + 1;
      }
      return lines;
    };
    let lines = pick(open);
    if (lines.size < open.length) {
      // Not all fit into one message: first those the crew has not got yet.
      const unsent = open.filter((note) => !note.messageId);
      if (unsent.length > 0) lines = pick(unsent);
    }
    const left = open.length - lines.size;
    return {
      cut,
      text: [title, ...lines.values(), ...(left > 0 ? [`(${left} more open notes.)`] : [])].join(
        "\n",
      ),
      notes: open.filter((note) => lines.has(note.id)),
    };
  }

  private async cut(filmId: string, cutId: string): Promise<StoredCut> {
    const cut = (await this.deps.store.listCuts(filmId)).find((item) => item.id === cutId);
    if (!cut) throw new Error("This cut is not in the film anymore.");
    return cut;
  }

  private changed(filmId: string): void {
    this.deps.publish({ scope: "film", filmId });
  }
}

const OUTSIDE_WORKSPACE = "Choose a file inside the film's workspace.";
const NEWER_VERSION =
  "This cut changed while you had it open. Nothing was decided. Look at the new version first.";
const NEWER_DECISION =
  "This cut was decided on again while you had it open. The newer decision was kept.";
const FILE_GONE = "The file of this cut is not there any more. Nothing was decided.";
