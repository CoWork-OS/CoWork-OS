/**
 * Saving shots. A request holds only what changes, so nothing an agent wrote meanwhile is put
 * back. Changes of one shot wait for one another, so that the last one the person made stays.
 */
import type { StudioShot, StudioShotChange } from "../../../shared/studio";
import {
  showShotOrder,
  type StudioActions,
  type StudioResult,
} from "../../state/film-studio-store";

const last = new Map<string, Promise<unknown>>();

function afterLast<T>(name: string, work: () => Promise<T>): Promise<T> {
  // A request never rejects; one that failed must not hold up the next.
  const mine = (last.get(name) ?? Promise.resolve()).then(work, work);
  last.set(name, mine);
  const forget = () => {
    if (last.get(name) === mine) last.delete(name);
  };
  void mine.then(forget, forget);
  return mine;
}

export const notesKey = (shotId: string) => `shot-notes:${shotId}`;

export function saveShot(
  actions: Pick<StudioActions, "request">,
  key: string,
  { id, filmId }: Pick<StudioShot, "id" | "filmId">,
  change: Omit<StudioShotChange, "id" | "filmId">,
): Promise<StudioResult<StudioShot>> {
  return afterLast(id, () => actions.request(key, "shots.save", { ...change, id, filmId }));
}

export const shotOrderKey = (filmId: string) => `shot-order:${filmId}`;

/** `ids` with one entry at another place, counted from 0; the same list when nothing moves. */
export function movedTo(ids: readonly string[], id: string, place: number): string[] {
  const rest = ids.filter((entry) => entry !== id);
  const at = Math.min(rest.length, Math.max(0, place));
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/** Puts a shot at another place. The page shows it at once, so moves can follow one another. */
export function moveShot(
  actions: Pick<StudioActions, "request">,
  filmId: string,
  shots: ReadonlyArray<Pick<StudioShot, "id">>,
  shotId: string,
  place: number,
): void {
  const before = shots.map((shot) => shot.id);
  const shotIds = movedTo(before, shotId, place);
  if (shotIds.every((id, index) => id === before[index])) return;
  showShotOrder(filmId, shotIds);
  void afterLast(`order:${filmId}`, () =>
    actions.request(shotOrderKey(filmId), "shots.reorder", { filmId, shotIds }),
  );
}
