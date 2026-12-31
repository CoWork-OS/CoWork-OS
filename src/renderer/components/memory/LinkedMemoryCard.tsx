import { useCallback, useEffect, useRef, useState } from "react";
import {
  LETTA_CLOUD_BASE_URL,
  LINKED_MEMORY_API_KEY_MAX,
  LINKED_MEMORY_BASE_URL_MAX,
  LINKED_MEMORY_GIT_BRANCH_MAX,
  LINKED_MEMORY_GIT_URL_MAX,
  LINKED_MEMORY_KIND_LABELS,
  LINKED_MEMORY_MCP_PRESET_LABELS,
  LINKED_MEMORY_MAX_SOURCES,
  LINKED_MEMORY_NAME_MAX,
  LINKED_MEMORY_SOURCE_KINDS,
  isLinkedMemoryRemoteKind,
  type LinkedMemoryMcpPreset,
  type LinkedMemorySourceKind,
  type LinkedMemorySourceStatus,
} from "../../../shared/linked-memory-types";
import { hasHostMethods } from "../../host/browser-capabilities";
import {
  addLinkedSource,
  anyLinkedSourceIndexing,
  gbrainSearchTool,
  gbrainServers,
  isLinkedMemoryFull,
  isUnsupportedHostError,
  LETTA_HTTPS_FOR_KEY,
  lettaUrlIsHttps,
  LINKED_MEMORY_METHODS,
  LINKED_MEMORY_POLL_MS,
  linkedMemoryErrorMessage,
  linkedSourceBadge,
  linkedRemoteNotice,
  linkedSourceKindLine,
  linkedSourceLastErrorNote,
  linkedSourceService,
  linkedSourceStatusLine,
  linkedSourceSyncNote,
  linkedSourceTruncatedNote,
  linkedSourceUsesKey,
  loadLinkedMcpServers,
  openLinkedSource,
  refreshLinkedSource,
  removeLinkedSource,
  replaceLinkedSourceKey,
  testSearchLinkedSource,
  updateLinkedSource,
  upsertLinkedSource,
  type LinkedActionOutcome,
  type LinkedGitAddInput,
  type LinkedHostedAddInput,
  type LinkedMcpAddInput,
  type LinkedMcpServersState,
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
 * into CoWork's own folder and pulled on Refresh. Notion links the Notion integration; an MCP
 * server is linked by picking one of its tools to search with (and optionally one to read a
 * result). Both say that searches send the query to that service.
 *
 * Hosted presets: Supermemory (API key and namespace) and Letta (server, agent id, API key)
 * are searched with the user's own key, which is sent to main once and never shown again
 * ("Replace key" sends a new one). GBrain is linked through its MCP server: the form explains
 * how to add that server and then picks its search tool like any MCP server.
 */

/** What the add menu offers: a kind of source, or a preset of the MCP kind. */
export type LinkedAddOption = LinkedMemorySourceKind | LinkedMemoryMcpPreset;

const ADD_OPTIONS: readonly LinkedAddOption[] = LINKED_MEMORY_SOURCE_KINDS.flatMap((kind) =>
  // GBrain sits just before the generic MCP server entry.
  kind === "mcp" ? (["gbrain", "mcp"] as const) : [kind],
);

function addOptionLabel(option: LinkedAddOption): string {
  return option === "gbrain"
    ? LINKED_MEMORY_MCP_PRESET_LABELS.gbrain
    : LINKED_MEMORY_KIND_LABELS[option];
}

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
  onAdd: (
    kind: LinkedMemorySourceKind,
    git?: LinkedGitAddInput,
    mcp?: LinkedMcpAddInput,
    hosted?: LinkedHostedAddInput,
  ) => void;
  /** Replace the stored API key of a Supermemory or Letta source. */
  onReplaceKey?: (source: LinkedMemorySourceStatus, apiKey: string) => void;
  /** The Notion integration is connected (Settings > Tools & Integrations > Connectors). */
  notionConnected?: boolean;
  /** The MCP servers offered in the add form, loaded when "MCP server" is chosen. */
  mcpServers?: LinkedMcpServersState;
  onLoadMcpServers?: () => void;
  onAllowInChannels?: (source: LinkedMemorySourceStatus, allowInChannels: boolean) => void;
  /** The server and tools selected in the MCP form at first (tests). */
  initialMcp?: Partial<LinkedMcpAddInput>;
  /** The option selected in the add row at first (default a folder of notes). */
  initialAddKind?: LinkedAddOption;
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
  onAllowInChannels?: LinkedMemoryViewProps["onAllowInChannels"];
  onReplaceKey?: LinkedMemoryViewProps["onReplaceKey"];
}) {
  const { source } = props;
  const [replacingKey, setReplacingKey] = useState(false);
  const [keyDraft, setKeyDraft] = useState("");
  // A Letta server on plain http (this computer) runs without a key: none can be added.
  const usesKey =
    linkedSourceUsesKey(source) &&
    !(source.kind === "letta" && !lettaUrlIsHttps(source.baseUrl ?? ""));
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
  const lastError = linkedSourceLastErrorNote(source);
  const service = linkedSourceService(source);
  const isGit = source.kind === "git";
  const isRemote = isLinkedMemoryRemoteKind(source.kind);

  const saveName = () => {
    const next = nameDraft.trim();
    setRenaming(false);
    if (next && next !== source.name) props.onRename(source, next);
    else setNameDraft(source.name);
  };

  const saveKey = () => {
    const next = keyDraft.trim();
    if (!next || !props.onReplaceKey) return;
    props.onReplaceKey(source, next);
    setKeyDraft("");
    setReplacingKey(false);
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
          {lastError && <div className="settings-form-hint linked-memory-warning">{lastError}</div>}
          {usesKey && source.hasSecret === false && (
            <div className="settings-form-hint linked-memory-warning">No API key is stored.</div>
          )}
          {service && (
            <div className="settings-form-hint linked-memory-notice">
              {linkedRemoteNotice(service)}
            </div>
          )}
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

      {isRemote && props.onAllowInChannels && (
        <label className="memory-knowledge-checkbox">
          <input
            type="checkbox"
            checked={source.allowInChannels === true}
            disabled={props.busy || !source.enabled}
            onChange={(event) => props.onAllowInChannels?.(source, event.target.checked)}
          />
          Also search in tasks from messaging channels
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
        {!isGit && !isRemote && (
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
        {usesKey && props.onReplaceKey && (
          <button
            type="button"
            className="settings-button small"
            aria-expanded={replacingKey}
            disabled={props.busy}
            onClick={() => {
              setKeyDraft("");
              setReplacingKey((open) => !open);
            }}
          >
            Replace key
          </button>
        )}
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

      {replacingKey && (
        <div className="linked-memory-search" data-testid="linked-memory-replace-key">
          <div className="memory-hub-stack-gap">
            <input
              className="settings-input"
              type="password"
              aria-label={`New API key for ${source.name}`}
              placeholder="New API key or vault reference (op://...)"
              value={keyDraft}
              maxLength={LINKED_MEMORY_API_KEY_MAX}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => setKeyDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") saveKey();
                if (event.key === "Escape") setReplacingKey(false);
              }}
            />
            <button
              type="button"
              className="settings-button small"
              disabled={!keyDraft.trim() || props.busy}
              onClick={saveKey}
            >
              Save key
            </button>
          </div>
          <p className="settings-form-hint">
            The key is stored encrypted on this computer and is not shown again.
          </p>
        </div>
      )}

      {confirmingRemove && (
        <div className="linked-memory-confirm" role="group" aria-label="Confirm unlink">
          <span className="settings-form-hint">
            {isGit
              ? `Unlink "${source.name}"? CoWork OS stops searching it and deletes its own copy. The repository is not changed.`
              : usesKey
                ? `Unlink "${source.name}"? CoWork OS stops searching it and deletes its stored key. Nothing in ${service ?? "the service"} is changed.`
                : `Unlink "${source.name}"? CoWork OS stops searching it. Your files are not deleted.`}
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
              placeholder={service ? `Search ${service}` : "Search these notes"}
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

/** Pick a configured MCP server, its search tool and optionally its read tool. */
function McpAddForm(props: {
  state: LinkedMcpServersState;
  disabled: boolean;
  busy: boolean;
  onRetry?: () => void;
  onAdd: (mcp: LinkedMcpAddInput) => void;
  initial?: Partial<LinkedMcpAddInput>;
  /** A known service (GBrain): only its servers are offered, its search tool pre-selected. */
  preset?: LinkedMemoryMcpPreset;
}) {
  const allServers = props.state.status === "done" ? props.state.servers : [];
  const servers = props.preset === "gbrain" ? gbrainServers(allServers) : allServers;
  // A preset picks its server and search tool (when the list is already loaded, or once it
  // arrives), unless something is chosen.
  const firstPresetServer = props.preset ? (servers[0] ?? null) : null;
  const [serverId, setServerId] = useState(
    props.initial?.mcpServerId ?? firstPresetServer?.id ?? "",
  );
  const [searchTool, setSearchTool] = useState(
    props.initial?.searchTool ?? gbrainSearchTool(firstPresetServer),
  );
  const [readTool, setReadTool] = useState(props.initial?.readTool ?? "");
  const server = servers.find((entry) => entry.id === serverId) ?? null;
  useEffect(() => {
    if (!firstPresetServer || serverId) return;
    setServerId(firstPresetServer.id);
    setSearchTool(gbrainSearchTool(firstPresetServer));
  }, [firstPresetServer, serverId]);
  const searchable = server?.tools.filter((tool) => tool.searchable) ?? [];
  const readable = server?.tools.filter((tool) => tool.readable && tool.name !== searchTool) ?? [];
  // Listed, not selectable, with the reason (not read-only, write-like name, ...).
  const unusable = server?.tools.filter((tool) => tool.problem) ?? [];
  const serverProblem = server
    ? (server.problem ?? (server.connected ? null : `${server.name} is not connected.`))
    : null;
  const canLink = Boolean(server && !serverProblem && searchTool) && !props.disabled;

  return (
    <div className="linked-memory-git-form" data-testid="linked-memory-mcp-form">
      {props.state.status === "loading" || props.state.status === "idle" ? (
        <p className="settings-form-hint">Loading MCP servers…</p>
      ) : props.state.status === "error" ? (
        <div role="alert" className="settings-feedback error memory-settings-error">
          <span>{props.state.text}</span>
          {props.onRetry && (
            <button type="button" className="settings-button small" onClick={props.onRetry}>
              Retry
            </button>
          )}
        </div>
      ) : servers.length === 0 ? (
        <p className="settings-form-hint">
          {props.preset === "gbrain"
            ? "No GBrain server is set up yet. Add it in Settings > Tools & Integrations > MCP Servers (see above), then come back here."
            : "No MCP servers are set up. Add one in Settings > Tools & Integrations > MCP Servers first."}
        </p>
      ) : (
        <>
          <select
            className="settings-select"
            aria-label="MCP server"
            value={serverId}
            disabled={props.disabled}
            onChange={(event) => {
              setServerId(event.target.value);
              setSearchTool("");
              setReadTool("");
            }}
          >
            <option value="">Choose a server…</option>
            {servers.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
          {server && serverProblem && (
            <p className="settings-form-hint linked-memory-warning" role="status">
              {serverProblem}
            </p>
          )}
          {server && !serverProblem && searchable.length === 0 && (
            <p className="settings-form-hint linked-memory-warning" role="status">
              {server.name} has no tool that searches with a text query and only reads.
            </p>
          )}
          {server && !serverProblem && searchable.length > 0 && (
            <>
              <select
                className="settings-select"
                aria-label="Search tool"
                value={searchTool}
                disabled={props.disabled}
                onChange={(event) => {
                  setSearchTool(event.target.value);
                  if (event.target.value === readTool) setReadTool("");
                }}
              >
                <option value="">Choose the search tool…</option>
                {searchable.map((tool) => (
                  <option key={tool.name} value={tool.name} title={tool.description}>
                    {tool.name}
                  </option>
                ))}
              </select>
              <select
                className="settings-select"
                aria-label="Read tool (optional)"
                value={readTool}
                disabled={props.disabled || readable.length === 0}
                onChange={(event) => setReadTool(event.target.value)}
              >
                <option value="">No read tool (use search results)</option>
                {readable.map((tool) => (
                  <option key={tool.name} value={tool.name} title={tool.description}>
                    {tool.name}
                  </option>
                ))}
              </select>
            </>
          )}
          {server && !serverProblem && unusable.length > 0 && (
            <ul className="linked-memory-unusable" aria-label="Tools that cannot be used">
              {unusable.slice(0, 8).map((tool) => (
                <li key={tool.name} className="settings-form-hint">
                  <span className="linked-memory-tool-name">{tool.name}</span>: {tool.problem}
                </li>
              ))}
              {unusable.length > 8 && (
                <li className="settings-form-hint">…and {unusable.length - 8} more.</li>
              )}
            </ul>
          )}
          {server && (
            <p className="settings-form-hint linked-memory-notice">
              {linkedRemoteNotice(server.name)}
            </p>
          )}
          <div className="memory-hub-stack-gap">
            <button
              type="button"
              className="settings-button"
              disabled={!canLink}
              onClick={() =>
                server &&
                props.onAdd({
                  mcpServerId: server.id,
                  searchTool,
                  ...(readTool ? { readTool } : {}),
                  ...(props.preset ? { preset: props.preset } : {}),
                })
              }
            >
              {props.busy ? "Linking…" : props.preset ? "Link GBrain" : "Link server"}
            </button>
          </div>
          <p className="settings-form-hint">
            Only the tools chosen here are called, and only to read. Tools that look like they
            change data are not offered.
          </p>
        </>
      )}
    </div>
  );
}

/** The card without state: what tests render. */
export function LinkedMemoryView(props: LinkedMemoryViewProps) {
  const [option, setOption] = useState<LinkedAddOption>(props.initialAddKind ?? "folder");
  const kind: LinkedMemorySourceKind = option === "gbrain" ? "mcp" : option;
  const [remoteUrl, setRemoteUrl] = useState("");
  const [branch, setBranch] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [namespace, setNamespace] = useState("");
  const [baseUrl, setBaseUrl] = useState(LETTA_CLOUD_BASE_URL);
  const [agentId, setAgentId] = useState("");
  const full = isLinkedMemoryFull(props.sources);
  const addDisabled = full || props.busy === "add" || !props.loaded;
  const isGit = kind === "git";
  const isRemote = isLinkedMemoryRemoteKind(kind);
  const { onLoadMcpServers } = props;
  const mcpStatus = props.mcpServers?.status ?? "idle";
  useEffect(() => {
    if (kind === "mcp" && mcpStatus === "idle") onLoadMcpServers?.();
  }, [kind, mcpStatus, onLoadMcpServers]);
  const submitHosted = () => {
    if (addDisabled) return;
    if (kind === "supermemory") {
      if (!apiKey.trim() || !namespace.trim()) return;
      props.onAdd("supermemory", undefined, undefined, { apiKey, namespace });
    } else if (kind === "letta") {
      if (!agentId.trim()) return;
      props.onAdd("letta", undefined, undefined, { apiKey, baseUrl, agentId });
    } else return;
    // The key leaves the form once; it is not kept in the page.
    setApiKey("");
  };
  const keyInput = (service: string) => (
    <input
      className="settings-input"
      type="password"
      aria-label={`${service} API key`}
      placeholder="API key or vault reference (op://...)"
      value={apiKey}
      maxLength={LINKED_MEMORY_API_KEY_MAX}
      spellCheck={false}
      autoComplete="off"
      disabled={addDisabled}
      onChange={(event) => setApiKey(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") submitHosted();
      }}
    />
  );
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
        Notes you keep elsewhere, searched read-only when CoWork OS recalls memory. CoWork OS never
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
                  onAllowInChannels={props.onAllowInChannels}
                  onReplaceKey={props.onReplaceKey}
                />
              ))}
            </ul>
          )}

          <div className="memory-hub-stack-gap memory-hub-top-gap">
            <select
              className="settings-select"
              aria-label="Kind of notes to link"
              value={option}
              disabled={addDisabled}
              onChange={(event) => setOption(event.target.value as LinkedAddOption)}
            >
              {ADD_OPTIONS.map((entry) => (
                <option key={entry} value={entry}>
                  {addOptionLabel(entry)}
                </option>
              ))}
            </select>
            {!isGit && !isRemote && (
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
          {kind === "notion" && (
            <div className="linked-memory-git-form" data-testid="linked-memory-notion-form">
              <p className="settings-form-hint linked-memory-notice">
                {linkedRemoteNotice("Notion")}
              </p>
              {props.notionConnected ? (
                <p className="settings-form-hint">
                  Uses your Notion connection. Pages shared with it are searched.
                </p>
              ) : (
                <p className="settings-form-hint linked-memory-warning" role="status">
                  Notion is not connected. Connect it in Settings &gt; Tools & Integrations &gt;
                  Connectors &gt; Notion, then link it here.
                </p>
              )}
              <div className="memory-hub-stack-gap">
                <button
                  type="button"
                  className="settings-button"
                  disabled={addDisabled || !props.notionConnected}
                  onClick={() => props.onAdd("notion")}
                >
                  {props.busy === "add" ? "Linking…" : "Link Notion"}
                </button>
              </div>
            </div>
          )}
          {kind === "supermemory" && (
            <div className="linked-memory-git-form" data-testid="linked-memory-supermemory-form">
              <p className="settings-form-hint linked-memory-notice">
                {linkedRemoteNotice("Supermemory")}
              </p>
              {keyInput("Supermemory")}
              <div className="memory-hub-stack-gap">
                <input
                  className="settings-input"
                  aria-label="Supermemory namespace"
                  placeholder="Namespace, such as work_notes"
                  value={namespace}
                  maxLength={100}
                  spellCheck={false}
                  autoComplete="off"
                  disabled={addDisabled}
                  onChange={(event) => setNamespace(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") submitHosted();
                  }}
                />
                <button
                  type="button"
                  className="settings-button"
                  disabled={addDisabled || !apiKey.trim() || !namespace.trim()}
                  onClick={submitHosted}
                >
                  {props.busy === "add" ? "Linking…" : "Link Supermemory"}
                </button>
              </div>
              <p className="settings-form-hint">
                Only memory search is called, and only to read. Nothing is written to Supermemory.
                The key is stored encrypted on this computer and is not shown again.
              </p>
            </div>
          )}
          {kind === "letta" && (
            <div className="linked-memory-git-form" data-testid="linked-memory-letta-form">
              <p className="settings-form-hint linked-memory-notice">
                {linkedRemoteNotice("Letta")}
              </p>
              <input
                className="settings-input"
                aria-label="Letta server URL"
                placeholder={LETTA_CLOUD_BASE_URL}
                value={baseUrl}
                maxLength={LINKED_MEMORY_BASE_URL_MAX}
                spellCheck={false}
                autoComplete="off"
                disabled={addDisabled}
                onChange={(event) => setBaseUrl(event.target.value)}
              />
              <input
                className="settings-input"
                aria-label="Letta agent id"
                placeholder="agent-…"
                value={agentId}
                maxLength={64}
                spellCheck={false}
                autoComplete="off"
                disabled={addDisabled}
                onChange={(event) => setAgentId(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") submitHosted();
                }}
              />
              <div className="memory-hub-stack-gap">
                {keyInput("Letta")}
                <button
                  type="button"
                  className="settings-button"
                  disabled={
                    addDisabled ||
                    !agentId.trim() ||
                    (Boolean(apiKey.trim()) && !lettaUrlIsHttps(baseUrl))
                  }
                  onClick={submitHosted}
                >
                  {props.busy === "add" ? "Linking…" : "Link Letta"}
                </button>
              </div>
              {!lettaUrlIsHttps(baseUrl) && baseUrl.trim() && (
                <p className="settings-form-hint linked-memory-warning" role="status">
                  {LETTA_HTTPS_FOR_KEY}
                </p>
              )}
              <p className="settings-form-hint">
                Searches the agent&apos;s archival memory, read-only. Letta Cloud needs an API key;
                a server on this computer may use http, without a key.
              </p>
            </div>
          )}
          {option === "gbrain" && (
            <div className="linked-memory-git-form" data-testid="linked-memory-gbrain-form">
              <p className="settings-form-hint">
                GBrain is linked through its MCP server. Add it first in Settings &gt; Tools &
                Integrations &gt; MCP Servers, named gbrain:
              </p>
              <ul className="linked-memory-unusable">
                <li className="settings-form-hint">
                  On this computer: a command server running{" "}
                  <span className="linked-memory-tool-name">gbrain serve</span>.
                </li>
                <li className="settings-form-hint">
                  Hosted: a remote server at{" "}
                  <span className="linked-memory-tool-name">https://gbrain.io/mcp</span>, signed in
                  with your GBrain account.
                </li>
              </ul>
              <McpAddForm
                state={props.mcpServers ?? { status: "idle" }}
                disabled={addDisabled}
                busy={props.busy === "add"}
                onRetry={onLoadMcpServers}
                onAdd={(mcp) => props.onAdd("mcp", undefined, mcp)}
                initial={props.initialMcp}
                preset="gbrain"
              />
            </div>
          )}
          {option === "mcp" && (
            <McpAddForm
              state={props.mcpServers ?? { status: "idle" }}
              disabled={addDisabled}
              busy={props.busy === "add"}
              onRetry={onLoadMcpServers}
              onAdd={(mcp) => props.onAdd("mcp", undefined, mcp)}
              initial={props.initialMcp}
            />
          )}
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
                CoWork OS keeps a read-only copy in its own folder and pulls it on Refresh and every
                30 minutes while in use. It uses your git sign-in and stores no credentials.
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
  const [notionConnected, setNotionConnected] = useState(false);
  const [mcpServers, setMcpServers] = useState<LinkedMcpServersState>({ status: "idle" });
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
      setNotionConnected(result.notionConnected === true);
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

  const loadMcpServers = useCallback(async () => {
    setMcpServers({ status: "loading" });
    const next = await loadLinkedMcpServers(apiRef.current());
    if (mounted.current) setMcpServers(next);
  }, []);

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
      notionConnected={notionConnected}
      mcpServers={mcpServers}
      onLoadMcpServers={() => void loadMcpServers()}
      onAdd={(kind, git, mcp, hosted) =>
        void run("add", () => addLinkedSource(getApi(), kind, git, mcp, hosted))
      }
      onReplaceKey={(source, apiKey) =>
        void run(source.id, () => replaceLinkedSourceKey(getApi(), source, apiKey))
      }
      onAllowInChannels={(source, allowInChannels) =>
        void run(source.id, () => updateLinkedSource(getApi(), { id: source.id, allowInChannels }))
      }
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
      onTestSearch={async (source, query) => {
        const outcome = await testSearchLinkedSource(getApi(), source.id, query);
        // The search decides whether the source shows as ready or failed.
        void load();
        return outcome;
      }}
    />
  );
}
