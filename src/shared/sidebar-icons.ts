/**
 * The icons a project or session can have in the sidebar's icon strip. The model picks one by
 * name from the title, in whatever language that is; the renderer draws it.
 */
export const SIDEBAR_ICON_IDS = [
  "chat",
  "folder",
  "code",
  "bug",
  "app",
  "web",
  "server",
  "data",
  "chart",
  "table",
  "video",
  "image",
  "music",
  "voice",
  "design",
  "presentation",
  "document",
  "book",
  "writing",
  "news",
  "mail",
  "announcement",
  "calendar",
  "clock",
  "checklist",
  "goal",
  "idea",
  "research",
  "science",
  "school",
  "money",
  "receipt",
  "shopping",
  "business",
  "law",
  "security",
  "tools",
  "robot",
  "launch",
  "package",
  "travel",
  "place",
  "home",
  "food",
  "health",
  "fitness",
  "nature",
  "animal",
  "weather",
  "car",
  "game",
  "gift",
  "puzzle",
  "language",
  "star",
] as const;

export type SidebarIconId = (typeof SIDEBAR_ICON_IDS)[number];

const ICON_IDS: ReadonlySet<string> = new Set(SIDEBAR_ICON_IDS);

export function isSidebarIconId(value: unknown): value is SidebarIconId {
  return typeof value === "string" && ICON_IDS.has(value);
}

export const SIDEBAR_ICONS_PICK_CHANNEL = "sidebarIcons:pick";
/** Most projects and sessions one request may name. */
export const SIDEBAR_ICONS_MAX_ITEMS = 24;

/** Ids only: the main process reads the names itself. */
export interface SidebarIconPickRequest {
  taskIds: string[];
  workspaceIds: string[];
}

/** Icon by task or workspace id. Ids the model gave no usable answer for are left out. */
export type SidebarIconPicks = Record<string, SidebarIconId>;
