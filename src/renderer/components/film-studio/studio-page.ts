/**
 * What FilmStudioView hands to the parts of a film page. Every tab and panel takes
 * `StudioPageContext`; the film's snapshot is never null there, because the view shows the
 * loading and error states of the film itself.
 */
import type { StudioFilmSnapshot, StudioMachinesSnapshot } from "../../../shared/studio";
import type { ToastNotification } from "../../../shared/types";
import { isFilmProject } from "../../../shared/studio";
import type { StudioActions, StudioRead, StudioPageData } from "../../state/film-studio-store";
import type { SettingsTarget } from "../SettingsNav/settings-pages";

export type StudioTab = "work" | "files" | "shots" | "crew" | "machines" | "review" | "channel";

/** What a page was opened for. The page does it once and then calls `onIntentDone`. */
export type MachinesIntent =
  /** Open "Rent a GPU". */
  | { kind: "rent" }
  /** Open "New render"; with a shot, its frames are filled in. */
  | { kind: "render"; shotId: string | null };

/** A message somebody asked to write. Without agents it is for everyone. */
export interface MessageDraft {
  seatIds: string[];
  shotId?: string;
}

export interface StudioPageContext {
  /** Requests that change something. Shared by the page, so use keys with an id in them. */
  actions: StudioActions;
  /** Machines, rentals, clouds, alerts and jobs of all films, live. */
  machines: StudioRead<StudioMachinesSnapshot>;
  /** Opens the CoWork session of an agent on this computer. */
  openSession: (taskId: string) => void;
  /** Opens CoWork's settings, such as "llm" for models. */
  openSettings: (target: SettingsTarget) => void;
  /** A toast, for news that has no place on the page. Errors belong beside their button. */
  notify: (toast: Omit<ToastNotification, "id">) => void;
}

export interface ProjectPageContext extends StudioPageContext {
  snapshot: StudioPageData;
  openTab: (tab: StudioTab, itemId?: string) => void;
  /** Opens the agent: its session, or the conversation sheet for an agent on a server. */
  openSeat: (seatId: string) => void;
  /** Shows the channel with a new message addressed to these agents. */
  writeTo: (seatIds: string[], shotId?: string) => void;
}

export interface FilmPageContext extends ProjectPageContext {
  snapshot: StudioFilmSnapshot;
}
export function hasMedia(page: ProjectPageContext): page is FilmPageContext {
  return isFilmProject(page.snapshot.film);
}
