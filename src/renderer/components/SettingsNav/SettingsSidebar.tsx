import {
  memo,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Search, X } from "lucide-react";

import type { SettingsAnchor } from "./reveal-setting";
import { SETTINGS_PAGES, type SettingsPage, type SettingsTarget } from "./settings-pages";
import { buildSettingsSearchItems, searchSettings } from "./settings-search";
import "./settings-nav.css";

interface SettingsSidebarProps {
  activePageId: string | undefined;
  isMacPlatform: boolean;
  imessageOffered: boolean;
  onSelectPage: (page: SettingsPage) => void;
  /** Opens a search result; `anchor` is the setting to scroll to. */
  onOpenResult: (target: SettingsTarget, anchor?: SettingsAnchor) => void;
}

/** The page list, or the search results while something is typed. */
export const SettingsSidebar = memo(function SettingsSidebar({
  activePageId,
  isMacPlatform,
  imessageOffered,
  onSelectPage,
  onOpenResult,
}: SettingsSidebarProps) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const items = useMemo(
    () => buildSettingsSearchItems(isMacPlatform, imessageOffered),
    [isMacPlatform, imessageOffered],
  );
  const deferredQuery = useDeferredValue(query);
  const results = useMemo(() => searchSettings(items, deferredQuery), [items, deferredQuery]);
  const searching = query.trim().length > 0;

  /** Up and Down walk from the search box through the results and back. */
  const moveFocus = (event: KeyboardEvent, step: 1 | -1) => {
    const rows = Array.from(
      listRef.current?.querySelectorAll<HTMLButtonElement>(".settings-search-result") ?? [],
    );
    if (rows.length === 0) return;
    event.preventDefault();
    const next = rows.indexOf(document.activeElement as HTMLButtonElement) + step;
    if (next < 0) inputRef.current?.focus();
    else rows[Math.min(next, rows.length - 1)].focus();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!searching) return;
    if (event.key === "ArrowDown") moveFocus(event, 1);
    else if (event.key === "ArrowUp") moveFocus(event, -1);
    else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
      inputRef.current?.focus();
    }
  };

  // A short or narrow window can't show every page, so keep the open one in sight.
  useEffect(() => {
    listRef.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activePageId]);

  return (
    <div className="settings-sidebar" onKeyDown={onKeyDown}>
      {/* Leaving Settings is the navbar's back button. */}
      <h1 className="settings-sidebar-title">Settings</h1>
      <div className="settings-sidebar-search">
        <Search size={14} aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          aria-label="Search settings"
          placeholder="Search settings..."
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            // The list may still be catching up with fast typing, so search what is typed now.
            const first =
              event.key === "Enter" && !event.nativeEvent.isComposing
                ? searchSettings(items, query, 1)[0]
                : undefined;
            if (first) onOpenResult(first.target, first.anchor);
          }}
        />
        {searching && (
          <button
            type="button"
            className="settings-sidebar-search-clear"
            onClick={() => {
              setQuery("");
              inputRef.current?.focus();
            }}
            aria-label="Clear search"
          >
            <X size={12} aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="settings-nav-items" ref={listRef}>
        {searching ? (
          <>
            <div className="settings-search-count" role="status">
              {results.length === 0
                ? "No matching settings"
                : `${results.length} ${results.length === 1 ? "result" : "results"}`}
            </div>
            {results.map((result) => (
              <button
                key={result.id}
                type="button"
                className="settings-search-result"
                onClick={() => onOpenResult(result.target, result.anchor)}
              >
                <span className="settings-search-result-title">{result.title}</span>
                <span className="settings-search-result-path">{result.path}</span>
              </button>
            ))}
          </>
        ) : (
          SETTINGS_PAGES.map((page, index) => (
            <div key={page.id} className="settings-nav-entry">
              {page.group !== SETTINGS_PAGES[index - 1]?.group && (
                <div className="settings-nav-group-header">{page.group}</div>
              )}
              <button
                type="button"
                className={`settings-nav-item ${page.id === activePageId ? "active" : ""}`}
                aria-current={page.id === activePageId ? "page" : undefined}
                data-tab={page.id}
                onClick={() => onSelectPage(page)}
              >
                {page.icon}
                {page.label}
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
});
