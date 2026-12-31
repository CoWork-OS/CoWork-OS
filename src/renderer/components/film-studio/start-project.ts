/** Turns what the person wants done into a project whose lead agent is at work on it. */
import {
  STUDIO_LEAD,
  STUDIO_LIMITS,
  type StudioProject,
  type StudioProjectKind,
  type StudioRuntime,
} from "../../../shared/studio";
import { titleFromRequest } from "../../../shared/session-title";
import type { StudioActions } from "../../state/film-studio-store";
import type { ProjectFolder } from "./NewFilmDialog";

export const START_KEY = "project-start";
export const LEAD_KEY = "project-lead";

export const PROJECT_NAME_LENGTH = 60;

/** `Write a travel memoir` out of the whole request; the person can rename it later. */
export function projectNameFrom(goal: string): string {
  // Without the number or dash of a list. `Dr.` or `e.g.` is too short to be a sentence.
  const text = goal.trim().replace(/^(?:\d+[.)]|[-*•])\s+/u, "");
  const first = text.split(/\n|(?<=.{12}[.!?]|[。！？])\s/u, 1)[0] ?? "";
  const name = titleFromRequest(first, PROJECT_NAME_LENGTH).replace(/[.。]+$/u, "");
  return name || titleFromRequest(goal, PROJECT_NAME_LENGTH).slice(0, STUDIO_LIMITS.name);
}

export interface ProjectStart {
  goal: string;
  kind: StudioProjectKind;
  /** Null makes a new one. */
  folder: ProjectFolder | null;
  /** Null makes the project without an agent. */
  lead: { runtime: StudioRuntime; accessProfileId?: string } | null;
}

/**
 * Makes the project and then adds its lead. `made` is the project of an earlier try whose lead
 * could not be added, so that trying again makes no second one. `goesOn` is asked in between:
 * an agent never starts for a dialog the person closed.
 */
export async function startProject(
  actions: StudioActions,
  { goal, kind, folder, lead }: ProjectStart,
  made: StudioProject | null,
  goesOn: () => boolean,
): Promise<{ project: StudioProject | null; done: boolean }> {
  let project = made;
  if (!project) {
    const answer = await actions.request(START_KEY, "projects.start", {
      kind,
      name: projectNameFrom(goal),
      brief: goal.trim(),
      ...(folder ? { place: { workspaceId: folder.workspaceId, folder: folder.folder } } : {}),
    });
    if (!answer.ok) return { project: null, done: false };
    project = answer.value;
  }
  if (!goesOn()) return { project, done: false };
  if (!lead) return { project, done: true };
  const seat = await actions.request(LEAD_KEY, "seats.add", {
    filmId: project.id,
    handle: STUDIO_LEAD.handle,
    role: STUDIO_LEAD.role,
    runtime: lead.runtime,
    ...(lead.accessProfileId ? { accessProfileId: lead.accessProfileId } : {}),
    firstMessage: STUDIO_LEAD.firstMessage,
  });
  return { project, done: seat.ok };
}
