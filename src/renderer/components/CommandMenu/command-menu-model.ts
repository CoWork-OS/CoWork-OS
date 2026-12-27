import type { Task, UnifiedRecallResult } from "../../../shared/types";
import type { WorkspaceFileSearchResult } from "../../../shared/workspace-file-search";
import type { SupportedLanguage } from "../../i18n";
import { getCatalog, translate, type CatalogStringKey } from "../../i18n/catalog";
import { commandMenuCopy, type CommandMenuCopy } from "../../i18n/command-menu";

/** What the menu searches. "all" shows a short list from every scope. */
export type CommandMenuScope =
  | "all"
  | "actions"
  | "sessions"
  | "files"
  | "settings"
  | "messages"
  | "shortcuts";

export const COMMAND_MENU_SCOPES: ReadonlyArray<{ id: CommandMenuScope; label: string }> = [
  { id: "all", label: "All" },
  { id: "actions", label: "Actions" },
  { id: "sessions", label: "Sessions" },
  { id: "files", label: "Files" },
  { id: "settings", label: "Settings" },
  { id: "messages", label: "Messages" },
  { id: "shortcuts", label: "Shortcuts" },
];

export type CommandMenuAction =
  | { type: "new-session" }
  | { type: "open-settings" }
  | { type: "open-personal-app"; appId: string }
  | { type: "navigate"; destination: string }
  | { type: "show-shortcuts" }
  | { type: "next-attention-session" }
  | { type: "mark-all-read" }
  | { type: "meeting-recorder"; command: "start" | "stop" }
  /** An action on the session on screen, published by the session view. */
  | { type: "session-command"; id: string };

/** An action the app offers, before any query is applied. */
export interface CommandMenuActionSpec {
  id: string;
  title: string;
  language?: SupportedLanguage;
  /** Extra words that should find it, such as "create" for "New session". */
  keywords?: readonly string[];
  /** Shortcut shown on the right, such as "⌘N". */
  shortcut?: string;
  action: CommandMenuAction;
}

/** A keyboard shortcut in the searchable list. Rows with an action run it on Enter. */
export interface CommandMenuShortcutSpec {
  id: string;
  title: string;
  /** Keys as shown on this platform, such as "⌘⇧B" or "Ctrl+Shift+B". */
  keys: string;
  /** Where the shortcut works, such as "Anywhere" or "Composer". */
  where: string;
  keywords?: readonly string[];
  action?: CommandMenuAction;
}

/** One Settings section the menu can open. */
export interface CommandMenuSettingsEntry {
  tab: string;
  label: string;
  group: string;
  terms: readonly string[];
}

export interface CommandMenuMessageTarget {
  workspaceId: string;
  taskId: string;
  eventId?: string;
  query: string;
  snippet: string;
}

export type CommandMenuItem =
  | {
      kind: "action";
      id: string;
      title: string;
      language?: SupportedLanguage;
      subtitle?: string;
      shortcut?: string;
      action: CommandMenuAction;
    }
  | { kind: "session"; id: string; title: string; subtitle?: string; taskId: string }
  | {
      kind: "file";
      id: string;
      title: string;
      subtitle?: string;
      /** Absolute path, and the workspace root it was found under. */
      path: string;
      root: string;
    }
  | { kind: "setting"; id: string; title: string; subtitle?: string; tab: string }
  | {
      kind: "message-group";
      id: string;
      title: string;
      subtitle?: string;
      taskId: string;
      expanded: boolean;
      count: number;
    }
  | {
      kind: "message";
      id: string;
      title: string;
      subtitle: string;
      taskId: string;
      eventId?: string;
      grouped: boolean;
      detail: string;
    }
  | {
      kind: "shortcut";
      id: string;
      title: string;
      subtitle?: string;
      shortcut: string;
      action?: CommandMenuAction;
    };

export interface CommandMenuSection {
  id: Exclude<CommandMenuScope, "all">;
  label: string;
  items: CommandMenuItem[];
}

/** Rows per section in "all", and in a single scope. */
const ALL_SCOPE_LIMITS = {
  actions: 5,
  sessions: 6,
  files: 5,
  settings: 5,
  messages: 5,
  shortcuts: 4,
} as const;
/** The shortcut list is short enough to show whole. */
const SHORTCUT_SCOPE_LIMIT = 100;
const SINGLE_SCOPE_LIMIT = 50;
/** Message search starts at this many characters; shorter queries match too much. */
export const MIN_MESSAGE_QUERY_LENGTH = 3;
/** File search starts at this many characters. */
export const MIN_FILE_QUERY_LENGTH = 2;
const MAX_SEARCHED_PROMPT_LENGTH = 2_000;
const MAX_SUBTITLE_LENGTH = 140;

export function normalizeCommandMenuQuery(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function queryTokens(query: string): string[] {
  const normalized = normalizeCommandMenuQuery(query);
  return normalized ? normalized.split(" ") : [];
}

/**
 * 0 when a token is missing. Otherwise higher is better: the title starts with the query,
 * then a word in the title starts with it, then the title contains it, then only the other
 * text (keywords, prompt, id) matches.
 */
export function commandMenuMatchScore(title: string, otherText: string, query: string): number {
  const tokens = queryTokens(query);
  if (tokens.length === 0) return 1;
  const normalizedTitle = normalizeCommandMenuQuery(title);
  const haystack = `${normalizedTitle} ${normalizeCommandMenuQuery(otherText)}`;
  if (!tokens.every((token) => haystack.includes(token))) return 0;
  const normalizedQuery = tokens.join(" ");
  if (normalizedTitle.startsWith(normalizedQuery)) return 4;
  if (normalizedTitle.split(" ").some((word) => word.startsWith(tokens[0]))) return 3;
  if (tokens.every((token) => normalizedTitle.includes(token))) return 2;
  return 1;
}

function rankByScore<T>(entries: Array<{ item: T; score: number }>, limit: number): T[] {
  return entries
    .filter((entry) => entry.score > 0)
    .map((entry, index) => ({ ...entry, index }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map((entry) => entry.item);
}

function shorten(value: string, maximum = MAX_SUBTITLE_LENGTH): string {
  const collapsed = value.replace(/\s+/g, " ").trim();
  return collapsed.length > maximum ? `${collapsed.slice(0, maximum - 1).trimEnd()}…` : collapsed;
}

export function buildActionItems(
  actions: readonly CommandMenuActionSpec[],
  query: string,
  limit: number,
): CommandMenuItem[] {
  return rankByScore(
    actions.map((spec) => ({
      item: {
        kind: "action" as const,
        id: `action:${spec.id}`,
        title: spec.title,
        ...(spec.language ? { language: spec.language } : {}),
        shortcut: spec.shortcut,
        action: spec.action,
      },
      score: commandMenuMatchScore(spec.title, (spec.keywords ?? []).join(" "), query),
    })),
    limit,
  );
}

export function buildShortcutItems(
  shortcuts: readonly CommandMenuShortcutSpec[],
  query: string,
  limit: number,
): CommandMenuItem[] {
  return rankByScore(
    shortcuts.map((spec) => ({
      item: {
        kind: "shortcut" as const,
        id: `shortcut:${spec.id}`,
        title: spec.title,
        subtitle: spec.where,
        shortcut: spec.keys,
        ...(spec.action ? { action: spec.action } : {}),
      },
      score: commandMenuMatchScore(
        spec.title,
        [spec.where, spec.keys, ...(spec.keywords ?? [])].join(" "),
        query,
      ),
    })),
    limit,
  );
}

type SessionTask = Pick<Task, "id" | "title" | "updatedAt"> & Partial<Task>;

function sessionSubtitle(task: SessionTask): string | undefined {
  const preview = (task.sidebarPromptPreview || task.prompt || "").trim();
  if (!preview || normalizeCommandMenuQuery(preview) === normalizeCommandMenuQuery(task.title)) {
    return undefined;
  }
  return shorten(preview);
}

/** Sessions already loaded in the app, most recently updated first when scores tie. */
export function buildSessionItems(
  tasks: readonly SessionTask[],
  query: string,
  limit: number,
  copy: CommandMenuCopy = commandMenuCopy.en,
): CommandMenuItem[] {
  // Temporary sessions aren't searched: they are deleted once you leave them.
  const recentFirst = tasks
    .filter((task) => task.agentConfig?.temporary !== true)
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  // The unfiltered menu only shows recent sessions. In either mode, format
  // potentially long subtitles only for the rows that will be displayed.
  const selected = normalizeCommandMenuQuery(query)
    ? rankByScore(
        recentFirst.map((task) => ({
          item: task,
          score: commandMenuMatchScore(
            task.title ?? "",
            [
              task.sidebarPromptPreview,
              (task.prompt ?? "").slice(0, MAX_SEARCHED_PROMPT_LENGTH),
              task.resultSummary,
              task.semanticSummary,
              task.id,
            ]
              .filter(Boolean)
              .join(" "),
            query,
          ),
        })),
        limit,
      )
    : recentFirst.slice(0, limit);
  return selected.map((task) => ({
    kind: "session",
    id: `session:${task.id}`,
    title: task.title?.trim() || copy.untitledSession,
    subtitle: sessionSubtitle(task),
    taskId: task.id,
  }));
}

/**
 * Localized Settings navigation label for a tab or group identifier. Tabs and groups
 * without a catalog key keep their literal English label.
 */
function localizedSettingsNavigationLabel(
  language: SupportedLanguage,
  key: string,
  fallback: string,
): string {
  return Object.hasOwn(getCatalog(language), key)
    ? translate(language, key as CatalogStringKey)
    : fallback;
}

/**
 * Settings sections from the Settings sidebar list and its search terms, so the menu finds
 * a section by the same words the Settings search box does. Labels and groups resolve
 * through the navigation catalog keys when they exist; the original English labels stay in
 * the search terms so the menu keeps finding sections in both languages.
 */
export function buildSettingsIndex(
  items: ReadonlyArray<{ tab: string; label: string; group: string; macOnly?: boolean }>,
  searchEntries: Readonly<Record<string, ReadonlyArray<{ terms: readonly string[] }> | undefined>>,
  isMac: boolean,
  language: SupportedLanguage = "en",
): CommandMenuSettingsEntry[] {
  return items
    .filter((item) => isMac || !item.macOnly)
    .map((item) => {
      const label = localizedSettingsNavigationLabel(
        language,
        `settings.navigation.tabs.${item.tab}`,
        item.label,
      );
      const group = localizedSettingsNavigationLabel(
        language,
        `settings.navigation.groups.${item.group}`,
        item.group,
      );
      return {
        tab: item.tab,
        label,
        group,
        terms: [
          ...(label === item.label ? [] : [item.label]),
          ...(group === item.group ? [] : [item.group]),
          ...(searchEntries[item.tab] ?? []).flatMap((entry) => entry.terms),
        ],
      };
    });
}

export function buildSettingItems(
  index: readonly CommandMenuSettingsEntry[],
  query: string,
  limit: number,
): CommandMenuItem[] {
  return rankByScore(
    index.map((entry) => ({
      item: {
        kind: "setting" as const,
        id: `setting:${entry.tab}`,
        title: entry.label,
        subtitle: entry.group,
        tab: entry.tab,
      },
      score: commandMenuMatchScore(entry.label, `${entry.group} ${entry.terms.join(" ")}`, query),
    })),
    limit,
  );
}

/** Workspace files, in the order the search ranked them. The folder is the subtitle. */
export function buildFileItems(
  result: WorkspaceFileSearchResult | null | undefined,
  limit: number,
): CommandMenuItem[] {
  if (!result) return [];
  return result.hits.slice(0, limit).map((hit) => {
    const folder = hit.relativePath.slice(0, Math.max(hit.relativePath.lastIndexOf("/"), 0));
    return {
      kind: "file" as const,
      id: `file:${hit.relativePath}`,
      title: hit.name,
      subtitle: folder ? shorten(folder) : undefined,
      path: hit.path,
      root: result.root,
    };
  });
}

/** Activity and other recall sources have no conversation-index identity. */
function isConversationHit(result: UnifiedRecallResult): boolean {
  return typeof result.metadata?.conversationId === "string";
}

const messageDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function buildMessageItems(
  results: readonly UnifiedRecallResult[],
  limit: number,
  sessionTitles: ReadonlyMap<string, string> = new Map(),
  expandedByTask: ReadonlyMap<string, boolean> = new Map(),
  initiallyExpanded = true,
  copy: CommandMenuCopy = commandMenuCopy.en,
): CommandMenuItem[] {
  const groups = new Map<string, UnifiedRecallResult[]>();
  const seen = new Set<string>();
  for (const result of [...results].sort((a, b) => b.rank - a.rank || b.timestamp - a.timestamp)) {
    if (!result.taskId || !isConversationHit(result)) continue;
    const identity = JSON.stringify([
      result.taskId,
      result.metadata?.eventId ? "event" : "index",
      result.metadata?.eventId || result.metadata?.conversationId,
    ]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    const group = groups.get(result.taskId);
    if (group) group.push(result);
    else groups.set(result.taskId, [result]);
  }
  const items: CommandMenuItem[] = [];
  for (const [taskId, hits] of [...groups].slice(0, limit)) {
    const indexedTitle = hits[0].metadata?.sessionTitle;
    const title =
      sessionTitles.get(taskId)?.trim() ||
      (typeof indexedTitle === "string" && indexedTitle.trim()) ||
      copy.untitledSession;
    const grouped = hits.length > 1;
    if (grouped) {
      const expanded = expandedByTask.get(taskId) ?? initiallyExpanded;
      items.push({
        kind: "message-group",
        id: `message-group:${taskId}`,
        title,
        taskId,
        expanded,
        count: hits.length,
        subtitle: expanded ? undefined : hits[0].snippet,
      });
      if (!expanded) continue;
    }
    for (const hit of hits) {
      const metadata = hit.metadata;
      const eventId = typeof metadata?.eventId === "string" ? metadata.eventId : undefined;
      const role =
        metadata?.eventType === "summary"
          ? copy.messageRoles.summary
          : metadata?.role === "user"
            ? copy.messageRoles.you
            : metadata?.role === "assistant"
              ? copy.messageRoles.assistant
              : metadata?.role === "tool"
                ? copy.messageRoles.tool
                : hit.title || copy.messageRoles.message;
      const timestamp = new Date(hit.timestamp);
      const date = Number.isFinite(timestamp.getTime()) ? messageDate.format(timestamp) : "";
      items.push({
        kind: "message",
        id: `message:${taskId}:${metadata?.conversationId}`,
        title: grouped ? role : title,
        subtitle: hit.snippet,
        detail: grouped ? date : [role, date].filter(Boolean).join(" · "),
        taskId,
        eventId,
        grouped,
      });
    }
  }
  return items;
}

export interface CommandMenuSources {
  scope: CommandMenuScope;
  query: string;
  actions: readonly CommandMenuActionSpec[];
  tasks: readonly SessionTask[];
  settings: readonly CommandMenuSettingsEntry[];
  messages: readonly UnifiedRecallResult[];
  expandedMessageGroups?: ReadonlyMap<string, boolean>;
  shortcuts?: readonly CommandMenuShortcutSpec[];
  files?: WorkspaceFileSearchResult | null;
  /** UI copy for section labels and row fallbacks; defaults to English. */
  copy?: CommandMenuCopy;
}

/**
 * The sections to show. With an empty query "all" lists the actions and the most recent
 * sessions; files, settings, messages and shortcuts appear once something is typed.
 */
export function buildCommandMenuSections(sources: CommandMenuSources): CommandMenuSection[] {
  const { scope, query } = sources;
  const copy = sources.copy ?? commandMenuCopy.en;
  const hasQuery = normalizeCommandMenuQuery(query).length > 0;
  const limitFor = (id: keyof typeof ALL_SCOPE_LIMITS) =>
    scope === "all" ? ALL_SCOPE_LIMITS[id] : SINGLE_SCOPE_LIMIT;
  const wants = (id: Exclude<CommandMenuScope, "all">) => scope === "all" || scope === id;

  const sections: CommandMenuSection[] = [];
  if (wants("actions")) {
    sections.push({
      id: "actions",
      label: copy.sections.actions,
      items: buildActionItems(sources.actions, query, limitFor("actions")),
    });
  }
  if (wants("settings") && (hasQuery || scope === "settings")) {
    sections.push({
      id: "settings",
      label: copy.sections.settings,
      items: buildSettingItems(sources.settings, query, limitFor("settings")),
    });
  }
  if (wants("sessions")) {
    sections.push({
      id: "sessions",
      label: hasQuery ? copy.sections.sessions : copy.sections.recentSessions,
      items: buildSessionItems(sources.tasks, query, limitFor("sessions"), copy),
    });
  }
  if (wants("files") && hasQuery) {
    sections.push({
      id: "files",
      label: copy.sections.files,
      items: buildFileItems(sources.files, limitFor("files")),
    });
  }
  if (wants("shortcuts") && (hasQuery || scope === "shortcuts")) {
    sections.push({
      id: "shortcuts",
      label: copy.sections.shortcuts,
      items: buildShortcutItems(
        sources.shortcuts ?? [],
        query,
        scope === "all" ? ALL_SCOPE_LIMITS.shortcuts : SHORTCUT_SCOPE_LIMIT,
      ),
    });
  }
  if (wants("messages") && hasQuery) {
    sections.push({
      id: "messages",
      label: copy.sections.messages,
      items: buildMessageItems(
        sources.messages,
        limitFor("messages"),
        new Map(sources.tasks.map((task) => [task.id, task.title ?? ""])),
        sources.expandedMessageGroups,
        scope === "messages",
        copy,
      ),
    });
  }
  return sections.filter((section) => section.items.length > 0);
}

export function flattenCommandMenuSections(
  sections: readonly CommandMenuSection[],
): CommandMenuItem[] {
  return sections.flatMap((section) => section.items);
}

/** Next selected row for an arrow key, wrapping at both ends. */
export function moveCommandMenuSelection(index: number, delta: number, count: number): number {
  if (count <= 0) return 0;
  return (((index + delta) % count) + count) % count;
}

/** True for the Cmd/Ctrl+K chord that opens the menu, with no other modifier held. */
export function isCommandMenuShortcut(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): boolean {
  return (
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === "k"
  );
}
