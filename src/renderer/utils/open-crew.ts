export const OPEN_CREW_EVENT = "cowork:open-crew";

/** Opens the crew of a Studio project. App shows the page. */
export function requestCrew(filmId: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_CREW_EVENT, { detail: { filmId } }));
}
