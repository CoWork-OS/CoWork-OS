/**
 * Project identity is independent of the tools a project enables. Existing film rows predate
 * the kind field. Only that legacy representation may omit it. No media settings are synthesized
 * for other projects. Profiles are suggestions for people, never grants of access to an agent.
 */
export const STUDIO_WORK_KINDS = ["general", "research", "writing"] as const;
export type StudioWorkKind = (typeof STUDIO_WORK_KINDS)[number];
export type StudioProjectKind = StudioWorkKind | "film";

export interface StudioProjectCore {
  id: string;
  workspaceId: string;
  name: string;
  brief: string;
  /** Workspace-relative. Empty means the whole workspace folder. */
  folder: string;
  /** Pausing prevents automatic turns. Manually started work remains explicit. */
  paused: boolean;
  /**
   * The person's standing yes, off by default and missing then: messages of the crew may start
   * agents that run on their own sign-ins and plans, within the limits for automatic turns.
   */
  planStarts?: boolean;
  /** Only the machines on which this project's agents may start or stop jobs. */
  crewMachineIds: string[];
  createdAt: number;
  updatedAt: number;
  archivedAt?: number;
}

export interface StudioFilm extends StudioProjectCore {
  kind?: "film";
  fps: number;
  width: number;
  height: number;
}

export interface StudioWorkProject extends StudioProjectCore {
  kind: StudioWorkKind;
}

export type StudioProject = StudioWorkProject | StudioFilm;
type ProjectFields = Pick<StudioProjectCore, "workspaceId" | "name" | "brief" | "folder"> & {
  id?: string;
  /** Version displayed when the edit form was opened. Absent for new projects and legacy callers. */
  expectedUpdatedAt?: number;
};
export type StudioWorkInput = ProjectFields & { kind: StudioWorkKind };
export type StudioFilmInput = ProjectFields & Pick<StudioFilm, "fps" | "width" | "height">;
export type StudioProjectInput = StudioWorkInput | (StudioFilmInput & { kind: "film" });

/** What the person wants done. Without a `place` the project gets a new folder of its own. */
export type StudioProjectStart = Pick<StudioProjectCore, "name" | "brief"> & {
  kind: StudioProjectKind;
  place?: Pick<StudioProjectCore, "workspaceId" | "folder">;
};
/** A film that was only described. Its settings can be changed at any time. */
export const NEW_FILM_PICTURE = { fps: 24, width: 1920, height: 1080 } as const;

/** The agent a described project starts with. The brief itself is in what every agent reads. */
export const STUDIO_LEAD = {
  handle: "lead",
  role: "Plans the brief as a few work items, then works through them and submits files for review. Writes to the director when a decision is needed or the work is done, not to announce the plan. Says when another agent would help.",
  firstMessage: "Plan the work in the brief, then start on it.",
} as const;

export function isFilmProject(project: StudioProject): project is StudioFilm {
  return project.kind === undefined || project.kind === "film";
}
export function requireFilm(project: StudioProject): StudioFilm {
  if (!isFilmProject(project)) throw new Error("This action requires a film project.");
  return project;
}

export const STUDIO_PROFILES = {
  general: {
    label: "General",
    description: "Coordinate people, agents, files and jobs.",
    brief: "What should the team deliver? What needs your approval?",
    exampleCode: "draft-1",
    exampleTitle: "Prepare the first draft",
    roles: [
      [
        "lead",
        "Break the brief into work items. Coordinate handoffs and flag decisions for the owner.",
      ],
      ["maker", "Produce the assigned files and describe how to check the results."],
      [
        "reviewer",
        "Check the deliverable against the brief. Report concrete issues and missing evidence.",
      ],
    ],
  },
  research: {
    label: "Research",
    description: "Collect sources, compare findings and review evidence.",
    brief: "Describe the question, source criteria and expected report.",
    exampleCode: "sources",
    exampleTitle: "Review the reading list",
    roles: [
      [
        "sources",
        "Build an annotated reading list. Keep citations, dates and provenance with the notes.",
      ],
      [
        "analyst",
        "Compare the supplied sources. Separate evidence from interpretation and note uncertainty.",
      ],
      ["reviewer", "Check claims against the cited passages and flag unsupported conclusions."],
    ],
  },
  writing: {
    label: "Writing",
    description: "Plan chapters, draft text and collect editorial feedback.",
    brief: "Describe the book, readers, voice and editorial constraints.",
    exampleCode: "ch-01",
    exampleTitle: "Draft the first chapter",
    roles: [
      ["author", "Draft the assigned chapter using the outline and voice in the project brief."],
      ["editor", "Review structure, continuity and tone. Return specific edits to the writer."],
      [
        "checker",
        "Check references and consistency across chapters. Flag anything still uncertain.",
      ],
    ],
  },
  film: {
    label: "Film",
    description: "Track shots, render frames and review cuts with timecoded notes.",
    brief: "Describe the story and the visual direction.",
    exampleCode: "plan",
    exampleTitle: "Prepare the production plan",
    roles: [],
  },
} as const;

export const STUDIO_ITEM_STATUSES = ["todo", "working", "review", "done"] as const;
export type StudioItemStatus = (typeof STUDIO_ITEM_STATUSES)[number];
export const STUDIO_OUTPUT_STATES = ["new", "changes", "approved"] as const;
export type StudioOutputState = (typeof STUDIO_OUTPUT_STATES)[number];

export interface StudioItem {
  id: string;
  projectId: string;
  /** Stable within the project so reservations and handovers keep referring to the same work. */
  code: string;
  title: string;
  notes: string;
  status: StudioItemStatus;
  ownerSeatId: string | null;
  revision: number;
  updatedAt: number;
}
export type StudioItemInput = Omit<StudioItem, "id" | "revision" | "updatedAt"> &
  ({ id?: undefined; revision?: undefined } | { id: string; revision: number });

/** An entry describes a specific version of a file. Reviews never transfer to a newer file. */
export interface StudioOutput {
  id: string;
  projectId: string;
  itemId: string | null;
  fromSeatId: string | null;
  path: string;
  label: string;
  bytes: number;
  digest: string;
  state: StudioOutputState;
  /** An intervening submission recorded different bytes at the same project path. */
  superseded?: boolean;
  feedback: string;
  createdAt: number;
  revision: number;
}
export type StudioOutputInput = Pick<StudioOutput, "projectId" | "itemId" | "path" | "label">;
export type StudioOutputReview = Pick<
  StudioOutput,
  "projectId" | "id" | "revision" | "state" | "feedback"
>;
export interface StudioOutputPreview {
  version: "current" | "changed" | "missing";
  text?: string;
  truncated?: boolean;
  /** The address of a sound file for the window's player. */
  sound?: string;
}

export function isStudioItemCode(value: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,31}$/.test(value);
}
