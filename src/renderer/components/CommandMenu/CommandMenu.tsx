import { useTranslation } from "../../i18n/useTranslation";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  FileText,
  Keyboard,
  MessageSquare,
  Search,
  Settings as SettingsIcon,
  TextSearch,
} from "lucide-react";
import type { Task, UnifiedRecallResult } from "../../../shared/types";
import type { WorkspaceFileSearchResult } from "../../../shared/workspace-file-search";
import { commandMenuCopy } from "../../i18n/command-menu";

import { ModalDialog } from "../ModalDialog";
import {
  COMMAND_MENU_SCOPES,
  MIN_FILE_QUERY_LENGTH,
  MIN_MESSAGE_QUERY_LENGTH,
  buildCommandMenuSections,
  buildSettingsIndex,
  flattenCommandMenuSections,
  moveCommandMenuSelection,
  normalizeCommandMenuQuery,
  type CommandMenuAction,
  type CommandMenuActionSpec,
  type CommandMenuItem,
  type CommandMenuMessageTarget,
  type CommandMenuScope,
  type CommandMenuSettingsEntry,
  type CommandMenuShortcutSpec,
} from "./command-menu-model";
import "./command-menu.css";

const MESSAGE_SEARCH_DELAY_MS = 250;
const MESSAGE_SEARCH_LIMIT = 30;
const FILE_SEARCH_DELAY_MS = 120;
/** Hits asked for in the Files scope, and in "all" (which shows a few). */
const FILE_SEARCH_LIMIT = 50;
const FILE_SEARCH_LIMIT_IN_ALL = 5;
const LIST_ID = "command-menu-list";

// The Settings section list lives in the lazily loaded Settings chunk; cache the module
// so reopening the menu (or switching the language) does not repeat the dynamic import.
let settingsModulePromise: Promise<typeof import("../Settings")> | null = null;

function loadSettingsModule(): Promise<typeof import("../Settings")> {
  settingsModulePromise ??= import("../Settings").catch((error: unknown) => {
    settingsModulePromise = null;
    throw error;
  });
  return settingsModulePromise;
}

export interface CommandMenuProps {
  /** Sessions already loaded in the app. */
  tasks: readonly Task[];
  /** Message search covers this workspace. Without one the Messages scope stays empty. */
  workspaceId?: string;
  actions: readonly CommandMenuActionSpec[];
  /** The keyboard shortcut list, for the Shortcuts scope. */
  shortcuts?: readonly CommandMenuShortcutSpec[];
  /** Scope to open on. "Keyboard shortcuts" opens the menu on the Shortcuts scope. */
  initialScope?: CommandMenuScope;
  /** Settings sections, for hosts that already have them. Loaded on open otherwise. */
  settingsIndex?: readonly CommandMenuSettingsEntry[];
  onClose: () => void;
  onRunAction: (action: CommandMenuAction) => void;
  onOpenSession: (taskId: string) => void;
  /** A message hit may be in a session that is not loaded yet. */
  onOpenMessageHit: (target: CommandMenuMessageTarget) => void;
  onOpenSettingsTab: (tab: string) => void;
  /** Opens a workspace file. Without it the Files scope is hidden. */
  onOpenFile?: (file: { path: string; root: string }) => void;
}

function ItemIcon({ kind }: { kind: CommandMenuItem["kind"] }) {
  const props = { size: 15, strokeWidth: 1.75 } as const;
  if (kind === "session") return <MessageSquare {...props} />;
  if (kind === "setting") return <SettingsIcon {...props} />;
  if (kind === "message") return <TextSearch {...props} />;
  if (kind === "shortcut") return <Keyboard {...props} />;
  if (kind === "file") return <FileText {...props} />;
  return <ArrowRight {...props} />;
}

/**
 * One search box over actions, loaded sessions, workspace files, Settings sections and
 * message text.
 * Arrow keys move, Enter runs the selected row, Escape closes.
 */
export function CommandMenu({
  tasks,
  workspaceId,
  actions,
  shortcuts,
  initialScope = "all",
  settingsIndex: providedSettingsIndex,
  onClose,
  onRunAction,
  onOpenSession,
  onOpenMessageHit,
  onOpenSettingsTab,
  onOpenFile,
}: CommandMenuProps) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<CommandMenuScope>(initialScope);
  const { language, t } = useTranslation();
  const copy = commandMenuCopy[language];
  const [activeIndex, setActiveIndex] = useState(0);
  const [loadedSettingsIndex, setLoadedSettingsIndex] = useState<
    readonly CommandMenuSettingsEntry[]
  >([]);
  const [messageResponse, setMessageResponse] = useState<{
    workspaceId: string;
    query: string;
    results: UnifiedRecallResult[];
  }>();
  const [expandedMessageGroups, setExpandedMessageGroups] = useState(new Map<string, boolean>());
  const inputRef = useRef<HTMLInputElement>(null);
  const [searchingMessages, setSearchingMessages] = useState(false);
  const [files, setFiles] = useState<WorkspaceFileSearchResult | null>(null);
  const [searchingFiles, setSearchingFiles] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const settingsIndex = providedSettingsIndex ?? loadedSettingsIndex;

  // The Settings section list lives in the lazily loaded Settings chunk.
  useEffect(() => {
    if (providedSettingsIndex) return;
    let cancelled = false;
    void loadSettingsModule()
      .then((module) => {
        if (cancelled) return;
        const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
        setLoadedSettingsIndex(
          buildSettingsIndex(
            module.settingsSidebarItems,
            module.sidebarSearchEntries,
            isMac,
            language,
          ),
        );
      })
      .catch(() => {
        // The menu still works without the Settings rows.
      });
    return () => {
      cancelled = true;
    };
  }, [providedSettingsIndex, language]);

  const normalizedQuery = normalizeCommandMenuQuery(query);
  const wantsMessages = scope === "all" || scope === "messages";
  const canSearchMessages =
    wantsMessages &&
    !!workspaceId &&
    normalizedQuery.length >= MIN_MESSAGE_QUERY_LENGTH &&
    typeof window !== "undefined" &&
    typeof window.electronAPI?.queryUnifiedRecall === "function";

  useEffect(() => {
    if (!canSearchMessages || !workspaceId) {
      setMessageResponse(undefined);
      setSearchingMessages(false);
      return;
    }
    let cancelled = false;
    setSearchingMessages(true);
    const timer = setTimeout(() => {
      void window.electronAPI
        .queryUnifiedRecall({
          workspaceId,
          query: normalizedQuery,
          limit: MESSAGE_SEARCH_LIMIT,
          sourceTypes: ["message", "conversation"],
          conversationOnly: true,
        })
        .then((response) => {
          if (!cancelled)
            setMessageResponse({
              workspaceId,
              query: normalizedQuery,
              results: (response?.results ?? []).filter((hit) => hit.workspaceId === workspaceId),
            });
        })
        .catch(() => {
          if (!cancelled) setMessageResponse(undefined);
        })
        .finally(() => {
          if (!cancelled) setSearchingMessages(false);
        });
    }, MESSAGE_SEARCH_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [canSearchMessages, normalizedQuery, workspaceId]);

  const filesAvailable =
    !!onOpenFile &&
    typeof window !== "undefined" &&
    typeof window.electronAPI?.searchWorkspaceFiles === "function";
  const scopes = useMemo(
    () => COMMAND_MENU_SCOPES.filter((entry) => entry.id !== "files" || filesAvailable),
    [filesAvailable],
  );
  const wantsFiles = filesAvailable && (scope === "all" || scope === "files");
  const canSearchFiles =
    wantsFiles && !!workspaceId && normalizedQuery.length >= MIN_FILE_QUERY_LENGTH;
  const fileSearchLimit = scope === "files" ? FILE_SEARCH_LIMIT : FILE_SEARCH_LIMIT_IN_ALL;

  useEffect(() => {
    if (!canSearchFiles || !workspaceId) {
      setFiles(null);
      setSearchingFiles(false);
      return;
    }
    let cancelled = false;
    setSearchingFiles(true);
    const timer = setTimeout(() => {
      void window.electronAPI
        .searchWorkspaceFiles({ workspaceId, query: normalizedQuery, limit: fileSearchLimit })
        .then((result) => {
          if (!cancelled) setFiles(result ?? null);
        })
        .catch(() => {
          if (!cancelled) setFiles(null);
        })
        .finally(() => {
          if (!cancelled) setSearchingFiles(false);
        });
    }, FILE_SEARCH_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [canSearchFiles, fileSearchLimit, normalizedQuery, workspaceId]);

  const sections = useMemo(
    () =>
      buildCommandMenuSections({
        scope,
        query,
        actions,
        tasks,
        settings: settingsIndex,
        messages:
          messageResponse &&
          messageResponse.workspaceId === workspaceId &&
          messageResponse.query === normalizedQuery
            ? messageResponse.results
            : [],
        expandedMessageGroups,
        shortcuts,
        files: wantsFiles ? files : null,
        copy,
      }),
    [
      scope,
      query,
      actions,
      tasks,
      settingsIndex,
      messageResponse,
      expandedMessageGroups,
      workspaceId,
      normalizedQuery,
      shortcuts,
      wantsFiles,
      files,
      copy,
    ],
  );
  const items = useMemo(() => flattenCommandMenuSections(sections), [sections]);
  const selectedIndex = Math.min(activeIndex, Math.max(items.length - 1, 0));
  const selectedItem = items[selectedIndex];

  useEffect(() => {
    setActiveIndex(0);
    setExpandedMessageGroups(new Map());
  }, [normalizedQuery, scope, workspaceId]);

  useEffect(() => {
    if (!selectedItem) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(selectedItem.id)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selectedItem]);

  const runItem = (item: CommandMenuItem) => {
    // A shortcut row without an action is reference only: the menu stays open.
    if (item.kind === "shortcut") {
      if (!item.action) return;
      onRunAction(item.action);
    } else if (item.kind === "action") onRunAction(item.action);
    else if (item.kind === "session") onOpenSession(item.taskId);
    else if (item.kind === "message-group") {
      setExpandedMessageGroups((current) => new Map(current).set(item.taskId, !item.expanded));
      setActiveIndex(items.indexOf(item));
      inputRef.current?.focus();
      return;
    } else if (item.kind === "message") {
      if (!workspaceId) return;
      onOpenMessageHit({
        taskId: item.taskId,
        workspaceId,
        eventId: item.eventId,
        snippet: item.subtitle,
        query: query.trim(),
      });
    } else if (item.kind === "file") onOpenFile?.({ path: item.path, root: item.root });
    else onOpenSettingsTab(item.tab);
    onClose();
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex(
        moveCommandMenuSelection(selectedIndex, event.key === "ArrowDown" ? 1 : -1, items.length),
      );
    } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (selectedItem) runItem(selectedItem);
    }
  };

  const emptyText = (() => {
    if (scope === "files") {
      if (!workspaceId) return t("commandMenu.empty.openWorkspaceFiles");
      if (normalizedQuery.length < MIN_FILE_QUERY_LENGTH) {
        return t("commandMenu.empty.minCharsFiles", { min: MIN_FILE_QUERY_LENGTH });
      }
      if (searchingFiles) return t("commandMenu.empty.searchingFiles");
      return files?.partial
        ? t("commandMenu.empty.noMatchingFilesPartial")
        : t("commandMenu.empty.noMatchingFiles");
    }
    if (searchingMessages && wantsMessages) return t("commandMenu.empty.searchingMessages");
    if (searchingFiles && wantsFiles) return t("commandMenu.empty.searchingFiles");
    if (scope === "messages" && !workspaceId) return t("commandMenu.empty.openWorkspaceMessages");
    if (scope === "messages" && normalizedQuery.length < MIN_MESSAGE_QUERY_LENGTH) {
      return t("commandMenu.empty.minCharsMessages", { min: MIN_MESSAGE_QUERY_LENGTH });
    }
    return t("commandMenu.empty.noResults");
  })();
  // A very large folder is only partly searched; say so under the file results.
  const showPartialNote = scope === "files" && !!files?.partial && items.length > 0;
  const placeholder = filesAvailable
    ? t("commandMenu.placeholderWithFiles")
    : t("commandMenu.placeholderWithoutFiles");

  return (
    <div
      className="command-menu-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <ModalDialog
        className="command-menu"
        aria-label={t("commandMenu.dialogLabel")}
        onClose={onClose}
      >
        <div className="command-menu-input-row">
          <span className="command-menu-input-icon" aria-hidden="true">
            <Search size={16} strokeWidth={1.75} />
          </span>
          <input
            ref={inputRef}
            className="command-menu-input"
            type="text"
            role="combobox"
            lang={language}
            aria-label={placeholder}
            aria-expanded="true"
            aria-controls={LIST_ID}
            aria-activedescendant={selectedItem ? `command-menu-${selectedItem.id}` : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
            placeholder={placeholder}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleInputKeyDown}
          />
        </div>

        <div className="command-menu-list" id={LIST_ID} role="listbox" ref={listRef}>
          {sections.map((section) => (
            <div
              key={section.id}
              className="command-menu-section"
              role="group"
              aria-label={section.label}
            >
              <div className="command-menu-section-label" aria-hidden="true" lang={language}>
                {section.label}
              </div>
              {section.items.map((item) => {
                const selected = item.id === selectedItem?.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    id={`command-menu-${item.id}`}
                    data-item-id={item.id}
                    role="option"
                    lang={
                      item.kind === "action"
                        ? item.language
                        : item.kind === "setting"
                          ? language
                          : undefined
                    }
                    aria-selected={selected}
                    aria-expanded={item.kind === "message-group" ? item.expanded : undefined}
                    aria-describedby={
                      item.kind === "message" && item.grouped
                        ? `command-menu-message-group:${item.taskId}`
                        : undefined
                    }
                    data-message-child={(item.kind === "message" && item.grouped) || undefined}
                    tabIndex={-1}
                    className={`command-menu-item${selected ? " is-selected" : ""}`}
                    onMouseMove={() => {
                      const index = items.indexOf(item);
                      if (index >= 0 && index !== selectedIndex) setActiveIndex(index);
                    }}
                    onClick={() => runItem(item)}
                  >
                    <span className="command-menu-item-icon" aria-hidden="true">
                      {item.kind === "message-group" ? (
                        item.expanded ? (
                          <ChevronDown size={15} />
                        ) : (
                          <ChevronRight size={15} />
                        )
                      ) : (
                        <ItemIcon kind={item.kind} />
                      )}
                    </span>
                    <span className="command-menu-item-text">
                      <span className="command-menu-item-heading">
                        <span className="command-menu-item-title">{item.title}</span>
                        {item.kind === "message" && (
                          <span className="command-menu-item-detail">{item.detail}</span>
                        )}
                        {item.kind === "message-group" && (
                          <span className="command-menu-item-detail" lang={language}>
                            {copy.matches(item.count)}
                          </span>
                        )}
                      </span>
                      {item.subtitle && (
                        <span className="command-menu-item-subtitle">{item.subtitle}</span>
                      )}
                    </span>
                    {(item.kind === "action" || item.kind === "shortcut") && item.shortcut && (
                      <kbd className="command-menu-item-shortcut">{item.shortcut}</kbd>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
          {items.length === 0 && (
            <div className="command-menu-empty" lang={language}>
              {emptyText}
            </div>
          )}
          {showPartialNote && (
            <div className="command-menu-note" lang={language}>
              {t("commandMenu.partialNote")}
            </div>
          )}
        </div>

        <div
          className="command-menu-scopes"
          role="tablist"
          aria-label={t("commandMenu.searchScopeLabel")}
          lang={language}
        >
          {scopes.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={scope === entry.id}
              className={`command-menu-scope${scope === entry.id ? " is-active" : ""}`}
              onClick={() => {
                setScope(entry.id);
                inputRef.current?.focus();
              }}
            >
              {copy.scopes[entry.id]}
            </button>
          ))}
        </div>
      </ModalDialog>
    </div>
  );
}
