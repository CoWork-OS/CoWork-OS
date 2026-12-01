/**
 * The person's own sidebar sections ("Client work", "Research"): named groups sessions can be
 * moved into from their "…" menu. Kept with the sidebar's other organization in this window's
 * storage, like pinned and collapsed projects.
 */

export interface SidebarSection {
  id: string;
  name: string;
}

export interface SidebarSectionsState {
  sections: SidebarSection[];
  /** Session (root task) id → section id. */
  taskSections: Record<string, string>;
  collapsedSectionIds: string[];
}

export const MAX_SIDEBAR_SECTIONS = 30;
export const MAX_SECTION_NAME_CHARS = 40;
/** Assignments kept; the oldest go first past this. */
export const MAX_SECTION_ASSIGNMENTS = 2000;

export const EMPTY_SIDEBAR_SECTIONS: SidebarSectionsState = {
  sections: [],
  taskSections: {},
  collapsedSectionIds: [],
};

/** A section name: one line, no control characters, at most 40 characters; "" when empty. */
export function cleanSectionName(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/\p{Cc}|\p{Cf}/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_SECTION_NAME_CHARS);
}

/** Reads the stored sections, dropping anything malformed and assignments to missing sections. */
export function normalizeSidebarSections(value: {
  sections?: unknown;
  taskSections?: unknown;
  collapsedSectionIds?: unknown;
}): SidebarSectionsState {
  const sections: SidebarSection[] = [];
  const ids = new Set<string>();
  if (Array.isArray(value.sections)) {
    for (const entry of value.sections) {
      if (!entry || typeof entry !== "object") continue;
      const id = (entry as { id?: unknown }).id;
      const name = cleanSectionName((entry as { name?: unknown }).name);
      if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id) || !name || ids.has(id)) continue;
      ids.add(id);
      sections.push({ id, name });
      if (sections.length >= MAX_SIDEBAR_SECTIONS) break;
    }
  }
  const taskSections: Record<string, string> = {};
  if (value.taskSections && typeof value.taskSections === "object") {
    const entries = Object.entries(value.taskSections as Record<string, unknown>).filter(
      (entry): entry is [string, string] =>
        typeof entry[0] === "string" && typeof entry[1] === "string" && ids.has(entry[1]),
    );
    for (const [taskId, sectionId] of entries.slice(-MAX_SECTION_ASSIGNMENTS)) {
      taskSections[taskId] = sectionId;
    }
  }
  const collapsedSectionIds = Array.isArray(value.collapsedSectionIds)
    ? value.collapsedSectionIds.filter(
        (id): id is string => typeof id === "string" && ids.has(id),
      )
    : [];
  return { sections, taskSections, collapsedSectionIds };
}

function newSectionId(): string {
  const random =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `sec_${random}`;
}

/** Adds a section at the end; returns the state unchanged (and no id) when it can't. */
export function addSidebarSection(
  state: SidebarSectionsState,
  name: string,
  id: string = newSectionId(),
): { state: SidebarSectionsState; id?: string } {
  const cleaned = cleanSectionName(name);
  if (!cleaned || state.sections.length >= MAX_SIDEBAR_SECTIONS) return { state };
  return { state: { ...state, sections: [...state.sections, { id, name: cleaned }] }, id };
}

export function renameSidebarSection(
  state: SidebarSectionsState,
  id: string,
  name: string,
): SidebarSectionsState {
  const cleaned = cleanSectionName(name);
  if (!cleaned) return state;
  return {
    ...state,
    sections: state.sections.map((section) =>
      section.id === id ? { ...section, name: cleaned } : section,
    ),
  };
}

/** Removes a section; its sessions go back to where they were (by day or project). */
export function removeSidebarSection(state: SidebarSectionsState, id: string): SidebarSectionsState {
  return {
    sections: state.sections.filter((section) => section.id !== id),
    taskSections: Object.fromEntries(
      Object.entries(state.taskSections).filter(([, sectionId]) => sectionId !== id),
    ),
    collapsedSectionIds: state.collapsedSectionIds.filter((sectionId) => sectionId !== id),
  };
}

/** Moves a section up (-1) or down (+1) in the sidebar. */
export function moveSidebarSection(
  state: SidebarSectionsState,
  id: string,
  delta: -1 | 1,
): SidebarSectionsState {
  const index = state.sections.findIndex((section) => section.id === id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= state.sections.length) return state;
  const sections = [...state.sections];
  [sections[index], sections[target]] = [sections[target], sections[index]];
  return { ...state, sections };
}

/** Puts a session in a section, or takes it out (null). */
export function assignSessionToSection(
  state: SidebarSectionsState,
  taskId: string,
  sectionId: string | null,
): SidebarSectionsState {
  const taskSections = { ...state.taskSections };
  delete taskSections[taskId];
  if (sectionId && state.sections.some((section) => section.id === sectionId)) {
    taskSections[taskId] = sectionId;
  }
  const entries = Object.entries(taskSections);
  return {
    ...state,
    taskSections:
      entries.length > MAX_SECTION_ASSIGNMENTS
        ? Object.fromEntries(entries.slice(-MAX_SECTION_ASSIGNMENTS))
        : taskSections,
  };
}

export function toggleSidebarSectionCollapsed(
  state: SidebarSectionsState,
  id: string,
): SidebarSectionsState {
  const collapsed = state.collapsedSectionIds.includes(id);
  return {
    ...state,
    collapsedSectionIds: collapsed
      ? state.collapsedSectionIds.filter((sectionId) => sectionId !== id)
      : [...state.collapsedSectionIds, id],
  };
}

/** The section a session is in, when that section exists. */
export function sectionOfSession(state: SidebarSectionsState, taskId: string): string | undefined {
  const sectionId = state.taskSections[taskId];
  return sectionId && state.sections.some((section) => section.id === sectionId)
    ? sectionId
    : undefined;
}

/** Splits sessions into each section's (in section order) and the rest, keeping their order. */
export function splitBySections<T extends { task: { id: string } }>(
  nodes: readonly T[],
  state: SidebarSectionsState,
): { bySection: Map<string, T[]>; rest: T[] } {
  const bySection = new Map<string, T[]>(state.sections.map((section) => [section.id, []]));
  const rest: T[] = [];
  for (const node of nodes) {
    const sectionId = sectionOfSession(state, node.task.id);
    if (sectionId) bySection.get(sectionId)!.push(node);
    else rest.push(node);
  }
  return { bySection, rest };
}
