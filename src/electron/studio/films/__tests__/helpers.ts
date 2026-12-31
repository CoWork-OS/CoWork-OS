import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { StudioFilm, StudioNote, StudioProject, StudioShot } from "../../../../shared/studio";
import type { StoredCut, StoredSeat, StudioStore } from "../../contracts";

/** A temporary folder with links resolved, as macOS keeps its own behind one. */
export async function tempFolder(): Promise<string> {
  return fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "studio-films-")));
}

/** Writes files; the value is the content, `null` an empty file. */
export async function put(root: string, files: Record<string, string | null>): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content ?? "");
  }
}

export function frames(
  folder: string,
  from: number,
  to: number,
  name: (number: string) => string = (number) => `${number}.exr`,
  digits = 4,
): Record<string, string> {
  const files: Record<string, string> = {};
  for (let number = from; number <= to; number += 1) {
    files[`${folder}/${name(String(number).padStart(digits, "0"))}`] = "x";
  }
  return files;
}

export function shotOf(extra: Partial<StudioShot> = {}): StudioShot {
  return {
    id: "shot-1",
    filmId: "film-1",
    code: "s1",
    title: "",
    notes: "",
    frameStart: 0,
    frameEnd: 9,
    framesDir: "s1",
    status: "working",
    ownerSeatId: null,
    position: 0,
    updatedAt: 0,
    ...extra,
  };
}

export function filmOf(extra: Partial<StudioFilm> = {}): StudioFilm {
  return {
    id: "film-1",
    workspaceId: "ws",
    name: "Foundry",
    brief: "",
    folder: "foundry",
    fps: 24,
    width: 1920,
    height: 1080,
    paused: false,
    crewMachineIds: [],
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  };
}

/** The part of the store the films use, in memory. */
export class MemoryStore {
  films = new Map<string, StudioProject>();
  shots = new Map<string, StudioShot>();
  cuts = new Map<string, StoredCut>();
  notes = new Map<string, StudioNote & { filmId: string }>();
  seats = new Map<string, StoredSeat>();

  asStore(): StudioStore {
    const inFilm = <T extends { filmId: string }>(map: Map<string, T>, filmId: string) =>
      [...map.values()].filter((item) => item.filmId === filmId).map((item) => ({ ...item }));
    const methods: Partial<StudioStore> = {
      listFilms: async (archived) =>
        [...this.films.values()].filter((film) => Boolean(film.archivedAt) === archived),
      getFilm: async (id) => this.films.get(id) ?? null,
      putFilm: async (film) => void this.films.set(film.id, film),
      listShots: async (filmId) =>
        inFilm(this.shots, filmId).sort((a, b) => a.position - b.position),
      putShots: async (shots) => {
        for (const shot of shots) this.shots.set(shot.id, shot);
      },
      deleteShot: async (_filmId, shotId) => void this.shots.delete(shotId),
      reorderShots: async (_filmId, ids) => {
        ids.forEach((id, position) => this.shots.set(id, { ...this.shots.get(id)!, position }));
      },
      getSeat: async (id) => this.seats.get(id) ?? null,
      putCut: async (cut) => void this.cuts.set(cut.id, cut),
      listCuts: async (filmId) => inFilm(this.cuts, filmId),
      deleteCut: async (_filmId, cutId) => void this.cuts.delete(cutId),
      putNote: async (filmId, note) => void this.notes.set(note.id, { ...note, filmId }),
      listNotes: async (filmId) => inFilm(this.notes, filmId),
      deleteNote: async (_filmId, noteId) => void this.notes.delete(noteId),
    };
    return methods as StudioStore;
  }
}
