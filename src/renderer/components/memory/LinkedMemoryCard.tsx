import { useCallback, useEffect, useRef, useState } from "react";
import {
  LINKED_MEMORY_GIT_BRANCH_MAX,
  LINKED_MEMORY_GIT_URL_MAX,
  LINKED_MEMORY_KIND_LABELS,
  LINKED_MEMORY_MAX_SOURCES,
  LINKED_MEMORY_NAME_MAX,
  LINKED_MEMORY_SOURCE_KINDS,
  type LinkedMemorySourceKind,
  type LinkedMemorySourceStatus,
} from "../../../shared/linked-memory-types";
import { hasHostMethods } from "../../host/browser-capabilities";
import {
  addLinkedSource,
  anyLinkedSourceIndexing,
  isLinkedMemoryFull,
  isUnsupportedHostError,
  LINKED_MEMORY_METHODS,
  LINKED_MEMORY_POLL_MS,
  linkedMemoryErrorMessage,
  linkedSourceBadge,
  linkedSourceKindLine,
  linkedSourceStatusLine,
  linkedSourceSyncNote,
  linkedSourceTruncatedNote,
  openLinkedSource,
  refreshLinkedSource,
  removeLinkedSource,
  testSearchLinkedSource,
  updateLinkedSource,
  upsertLinkedSource,
  type LinkedActionOutcome,
  type LinkedGitAddInput,
  type LinkedMemoryApi,
  type LinkedMemoryFeedback,
  type LinkedTestSearchState,
} from "./linked-memory-model";
import { SettingsBadge, SettingsFeedback, SettingsSwitch } from "./SettingsRow";
import "./linked-memory.css";

/**
 * Settings → Memory → Linked memory (docs/linked-memory-design.md): notes the user keeps
 * elsewhere, searched read-only by memory recall. Main opens the file or folder picker; the
 * renderer never sends a path. A Git repository is added by its URL (checked in main), cloned
 * into CoWork's own folder and pulled on Refresh.
 */

export interface LinkedMemoryViewProps {
  sources: readonly LinkedMemorySourceStatus[];
  memoryFolderReady: boolean;
  loaded: boolean;
  /** This host (a browser session) has no linked memory methods. */
  unsupported: boolean;
  loadError: string | null;
  /** A source id with an action in flight, or "add". */
  busy: string | null;
  feedback: LinkedMemoryFeedback;
  onAdd: (kind: LinkedMemorySourceKind, git?: LinkedGitAddInput) => void;
  /** The kind selected in the add row at first (default a folder of notes). */
  initialAddKind?: LinkedMemorySourceKind;
  onToggle: (source: LinkedMemorySourceStatus, enabled: boolean) => void;
  onPinInPrompt: (source: LinkedMemorySourceStatus, pinInPrompt: boolean) => void;
  onRename: (source: LinkedMemorySourceStatus, name: string) => void;
  onRefresh: (source: LinkedMemorySourceStatus) => void;
  onOpen: (source: LinkedMemorySourceStatus) => void;
  onRemove: (source: LinkedMemorySourceStatus) => void;
  onTestSearch?: (
    source: LinkedMemorySourceStatus,
    query: string,
  ) => Promise<LinkedTestSearchState>;
  onRetry?: () => void;
}

function LinkedSourceRow(props: {
  source: LinkedMemorySourceStatus;
  busy: boolean;
  onToggle: LinkedMemoryViewProps["onToggle"];
  onPinInPrompt: LinkedMemoryViewProps["onPinInPrompt"];
  onRename: LinkedMemoryViewProps["onRename"];
  onRefresh: LinkedMemoryViewProps["onRefresh"];
  onOpen: LinkedMemoryViewProps["onOpen"];
  onRemove: LinkedMemoryViewProps["onRemove"];
  onTestSearch?: LinkedMemoryViewProps["onTestSearch"];
}) {
  const { source } = props;
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(source.name);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<LinkedTestSearchState>({ status: "idle" });
  const status = linkedSourceStatusLine(source);
  const badge = linkedSourceBadge(source);
  const truncated = linkedSourceTruncatedNote(source);
  const syncNote = linkedSourceSyncNote(source);
  const kindLine = linkedSourceKindLine(source);
  const isGit = source.kind === "git";

  const saveName = () => {
    const next = nameDraft.trim();
    setRenaming(false);
    if (next && next !== source.name) props.onRename(source, next);
    else setNameDraft(source.name);
  };

  const runSearch = async () => {
    if (!props.onTestSearch || !query.trim()) return;
    setSearch({ status: "searching" });
    setSearch(await props.onTestSearch(source, query));
  };

  return (
    <li className="linked-memory-source" data-testid={`linked-memory-source-${source.id}`}>
      <div className="memory-hub-row-center">
        <div className="memory-hub-grow">
          {renaming ? (
            <div className="memory-hub-stack-gap">
              <input
                className="settings-input"
                aria-label={`Name of ${source.name}`}
                value={nameDraft}
                maxLength={LINKED_MEMORY_NAME_MAX}
                autoFocus
                onChange={(event) => setNameDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") saveName();
                  if (event.key === "Escape") {
                    setRenaming(false);
                    setNameDraft(source.name);
                  }
                }}
              />
              <button type="button" className="settings-button small" onClick={saveName}>
                Save
              </button>
            </div>
          ) : (
            <div className="memory-hub-text-primary">
              {source.name} <SettingsBadge tone={badge.tone}>{badge.label}</SettingsBadge>
            </div>
          )}
          <div className="memory-hub-text-secondary linked-memory-kind">{kindLine}</div>
          <div className="settings-form-hint" role="status">
            {status.text}
          </div>
          {truncated && <div className="settings-form-hint">{truncated}</div>}
          {syncNote && <div className="settings-form-hint linked-memory-warning">{syncNote}</div>}
        </div>
        <SettingsSwitch
          label={`Search ${source.name}`}
          checked={source.enabled}
          disabled={props.busy}
          onChange={(checked) => props.onToggle(source, checked)}
        />
      </div>

      {source.kind === "markdown_file" && (
        <label className="memory-knowledge-checkbox">
          <input
            type="checkbox"
            checked={source.pinInPrompt === true}
            disabled={props.busy || !source.enabled}
            onChange={(event) => props.onPinInPrompt(source, event.target.checked)}
          />
          Show in prompts (the file is added to private tasks next to the memory folder)
        </label>
      )}

      <div className="linked-memory-actions">
        <button
          type="button"
          className="settings-button small"
          disabled={props.busy || !source.enabled}
          onClick={() => props.onRefresh(source)}
        >
          Refresh
        </button>
        {!isGit && (
          <button
            type="button"
            className="settings-button small"
            disabled={props.busy}
            onClick={() => props.onOpen(source)}
          >
            Open
          </button>
        )}
        <button
          type="button"
          className="settings-button small"
          disabled={props.busy || renaming}
          onClick={() => {
            setNameDraft(source.name);
            setRenaming(true);
          }}
        >
          Rename
        </button>
        {props.onTestSearch && (
          <button
            type="button"
            className="settings-button small"
            aria-expanded={searchOpen}
            disabled={!source.enabled || source.state !== "ready"}
            onClick={() => setSearchOpen((open) => !open)}
          >
            {searchOpen ? "Hide search" : "Test search"}
          </button>
        )}
        <button
          type="button"
          className="settings-button small"
          aria-label={`Unlink ${source.name}`}
          disabled={props.busy}
          onClick={() => setConfirmingRemove(true)}
        >
          Remove
        </button>
      </div>

      {confirmingRemove && (
        <div className="linked-memory-confirm" role="group" aria-label="Confirm unlink">
          <span className="settings-form-hint">
            {isGit
              ? `Unlink "${source.name}"? CoWork stops searching it and deletes its own copy. The repository is not changed.`
              : `Unlink "${source.name}"? CoWork stops searching it. Your files are not deleted.`}
          </span>
          <div className="memory-hub-stack-gap">
            <button
              type="button"
              className="settings-button small settings-button-danger"
              disabled={props.busy}
              onClick={() => {
                setConfirmingRemove(false);
                props.onRemove(source);
              }}
            >
              Unlink
            </button>
            <button
              type="button"
              className="settings-button small"
              onClick={() => setConfirmingRemove(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {searchOpen && props.onTestSearch && (
        <div className="linked-memory-search">
          <div className="memory-hub-stack-gap">
            <input
              className="settings-input"
              aria-label={`Test search in ${source.name}`}
              placeholder="Search these notes"
              value={query}
              maxLength={300}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void runSearch();
              }}
            />
            <button
              type="button"
              className="settings-button small"
              disabled={!query.trim() || search.status === "searching"}
              onClick={() => void runSearch()}
            >
              {search.status === "searching" ? "Searching…" : "Search"}
            </button>
          </div>
          {search.status === "error" && (
            <div role="alert" className="settings-feedback error">
              {search.text}
            </div>
          )}
          {search.status === "done" &&
            (search.hits.length === 0 ? (
              <p className="settings-form-hint">No matches.</p>
            ) : (
              <ul className="linked-memory-hits">
                {search.hits.map((hit, index) => (
                  <li key={`${hit.file}-${index}`}>
                    <div className="memory-hub-text-primary">{hit.title}</div>
                    <div className="memory-hub-text-secondary">{hit.file}</div>
                    <div className="settings-form-hint">{hit.snippet}</div>
                  </li>
                ))}
              </ul>
            ))}
        </div>
      )}
    </li>
  );
}

/** The card without state: what tests render. */
export function LinkedMemoryView(props: LinkedMemoryViewProps) {
  const [kind, setKind] = useState<LinkedMemorySourceKind>(props.initialAddKind ?? "folder");
  const [remoteUrl, setRemoteUrl] = useState("");
  const [branch, setBranch] = useState("");
  const full = isLinkedMemoryFull(props.sources);
  const addDisabled = full || props.busy === "add" || !props.loaded;
  const isGit = kind === "git";
  const submitGit = () => {
    if (!remoteUrl.trim() || addDisabled) return;
    props.onAdd("git", {
      remoteUrl: remoteUrl.trim(),
      ...(branch.trim() ? { branch: branch.trim() } : {}),
    });
  };

  return (
    <div className="linked-memory-card" data-testid="linked-memory-card">
      <p className="settings-form-hint">
        Notes you keep elsewhere, searched read-only when CoWork recalls memory. CoWork never
        changes your notes.
      </p>

      {props.unsupported ? (
        <p className="settings-form-hint" role="status">
          Linked memory needs the desktop app.
        </p>
      ) : (
        <>
          {props.loaded && !props.memoryFolderReady && (
            <p className="settings-form-hint linked-memory-notice" role="status">
              Linked memory is searched while the memory folder is on.
            </p>
          )}

          {props.loadError ? (
            <div role="alert" className="settings-feedback error memory-settings-error">
              <span>{props.loadError}</span>
              {props.onRetry && (
                <button type="button" className="settings-button small" onClick={props.onRetry}>
                  Retry
                </button>
              )}
            </div>
          ) : !props.loaded ? (
            <p className="settings-form-hint">Loading linked memory…</p>
          ) : props.sources.length === 0 ? (
            <p className="settings-form-hint">Nothing linked yet.</p>
          ) : (
            <ul className="linked-memory-sources">
              {props.sources.map((source) => (
                <LinkedSourceRow
                  key={source.id}
                  source={source}
                  busy={props.busy === source.id}
                  onToggle={props.onToggle}
                  onPinInPrompt={props.onPinInPrompt}
                  onRename={props.onRename}
                  onRefresh={props.onRefresh}
                  onOpen={props.onOpen}
                  onRemove={props.onRemove}
                  onTestSearch={props.onTestSearch}
                />
              ))}
            </ul>
          )}

          <div className="memory-hub-stack-gap memory-hub-top-gap">
            <select
              className="settings-select"
              aria-label="Kind of notes to link"
              value={kind}
              disabled={addDisabled}
              onChange={(event) => setKind(event.target.value as LinkedMemorySourceKind)}
            >
              {LINKED_MEMORY_SOURCE_KINDS.map((option) => (
                <option key={option} value={option}>
                  {LINKED_MEMORY_KIND_LABELS[option]}
                </option>
              ))}
            </select>
            {!isGit && (
              <button
                type="button"
                className="settings-button"
                disabled={addDisabled}
                onClick={() => props.onAdd(kind)}
              >
                {props.busy === "add" ? "Choosing…" : "Add…"}
              </button>
            )}
          </div>
          {isGit && (
            <div className="linked-memory-git-form" data-testid="linked-memory-git-form">
              <input
                className="settings-input"
                aria-label="Repository URL"
                placeholder="https://host/team/notes.git or git@host:team/notes.git"
                value={remoteUrl}
                maxLength={LINKED_MEMORY_GIT_URL_MAX}
                spellCheck={false}
                autoComplete="off"
                disabled={addDisabled}
                onChange={(event) => setRemoteUrl(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") submitGit();
                }}
              />
              <div className="memory-hub-stack-gap">
                <input
                  className="settings-input"
                  aria-label="Branch (optional)"
                  placeholder="Branch (optional)"
                  value={branch}
                  maxLength={LINKED_MEMORY_GIT_BRANCH_MAX}
                  spellCheck={false}
                  autoComplete="off"
                  disabled={addDisabled}
                  onChange={(event) => setBranch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") submitGit();
                  }}
                />
                <button
                  type="button"
                  className="settings-button"
                  disabled={addDisabled || !remoteUrl.trim()}
                  onClick={submitGit}
                >
                  {props.busy === "add" ? "Linking…" : "Clone and link"}
                </button>
              </div>
              <p className="settings-form-hint">
                CoWork keeps a read-only copy in its own folder and pulls it on Refresh and every 30
                minutes while in use. It uses your git sign-in and stores no credentials.
              </p>
            </div>
          )}
          {full && (
            <p className="settings-form-hint">
              You can link up to {LINKED_MEMORY_MAX_SOURCES} sources; remove one to add another.
            </p>
          )}
          <SettingsFeedback message={props.feedback} />
        </>
      )}
    </div>
  );
}

function defaultApi(): LinkedMemoryApi {
  return window.electronAPI;
}

export interface LinkedMemoryCardProps {
  api?: () => LinkedMemoryApi;
  /** Whether this host offers the linked memory methods (false in a browser session without). */
  available?: boolean;
}

/** The Linked memory card with its state: loads the list, polls while indexing, runs actions. */
export function LinkedMemoryCard(props: LinkedMemoryCardProps) {
  const getApi = props.api ?? defaultApi;
  const available = props.available ?? hasHostMethods(...LINKED_MEMORY_METHODS);
  const [sources, setSources] = useState<LinkedMemorySourceStatus[]>([]);
  const [memoryFolderReady, setMemoryFolderReady] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [unsupported, setUnsupported] = useState(!available);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<LinkedMemoryFeedback>(null);
  const mounted = useRef(true);
  const apiRef = useRef(getApi);
  apiRef.current = getApi;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!available) return;
    try {
      const result = await apiRef.current().listLinkedMemorySources();
      if (!mounted.current) return;
      setSources(result.sources);
      setMemoryFolderReady(result.memoryFolderReady);
      setLoadError(null);
      setLoaded(true);
    } catch (error) {
      if (!mounted.current) return;
      if (isUnsupportedHostError(error)) {
        setUnsupported(true);
        return;
      }
      setLoadError(linkedMemoryErrorMessage(error, "Could not read linked memory."));
    }
  }, [available]);

  useEffect(() => {
    void load();
  }, [load]);

  const indexing = anyLinkedSourceIndexing(sources);
  useEffect(() => {
    if (!indexing) return;
    const timer = window.setInterval(() => void load(), LINKED_MEMORY_POLL_MS);
    return () => window.clearInterval(timer);
  }, [indexing, load]);

  const apply = (outcome: LinkedActionOutcome) => {
    if (!mounted.current) return;
    if (outcome.source) {
      const next = outcome.source;
      setSources((current) => upsertLinkedSource(current, next));
    }
    if (outcome.removedId) {
      const removed = outcome.removedId;
      setSources((current) => current.filter((source) => source.id !== removed));
    }
    setFeedback(outcome.feedback);
  };

  const run = async (key: string, action: () => Promise<LinkedActionOutcome>) => {
    setBusy(key);
    setFeedback(null);
    try {
      apply(await action());
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  return (
    <LinkedMemoryView
      sources={sources}
      memoryFolderReady={memoryFolderReady}
      loaded={loaded}
      unsupported={unsupported}
      loadError={loadError}
      busy={busy}
      feedback={feedback}
      onRetry={() => void load()}
      onAdd={(kind, git) => void run("add", () => addLinkedSource(getApi(), kind, git))}
      onToggle={(source, enabled) =>
        void run(source.id, () => updateLinkedSource(getApi(), { id: source.id, enabled }))
      }
      onPinInPrompt={(source, pinInPrompt) =>
        void run(source.id, () => updateLinkedSource(getApi(), { id: source.id, pinInPrompt }))
      }
      onRename={(source, name) =>
        void run(source.id, () => updateLinkedSource(getApi(), { id: source.id, name }))
      }
      onRefresh={(source) => void run(source.id, () => refreshLinkedSource(getApi(), source.id))}
      onRemove={(source) => void run(source.id, () => removeLinkedSource(getApi(), source))}
      onOpen={(source) =>
        void openLinkedSource(getApi(), source.id).then((message) => {
          if (message && mounted.current) setFeedback(message);
        })
      }
      onTestSearch={(source, query) => testSearchLinkedSource(getApi(), source.id, query)}
    />
  );
}
