import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, RefreshCw, Search } from "lucide-react";
import { hasHostMethods } from "../host/browser-capabilities";
import { invokeMcpApi } from "../host/browser-mcp-bridge";
import { hostIsMac } from "./SettingsNav/imessage-offer";
import {
  appEntries,
  channelEntries,
  groupTools,
  joinWords,
  mcpEntry,
  packEntry,
  registryMcpEntry,
  registryPackEntry,
  registrySkillEntry,
  searchTools,
  skillEntry,
  withoutCopies,
  type AddToolsRoute,
  type McpServer,
  type McpStatus,
  type ToolEntry,
} from "./add-tools-entries";
import { getAddToolsRouteAvailability } from "./add-tools-route-availability";
import "./add-tools.css";

export type { AddToolsRoute } from "./add-tools-entries";
export type AddToolsSelection = Pick<ToolEntry, "id" | "name" | "kind" | "source" | "targetId">;

/** Entries, and the names of the sources that could not be read. */
interface Loaded {
  entries: ToolEntry[];
  failed: string[];
}

interface CatalogSearch extends Loaded {
  term: string;
  refreshKey: number;
}

interface AddToolsPanelProps {
  onNavigate: (route: AddToolsRoute, selection?: AddToolsSelection) => void;
}

const RESULT_LIMIT = 30;

const PAGES: Array<{ route: AddToolsRoute; name: string; description: string }> = [
  {
    route: { tab: "integrations" },
    name: "Connectors",
    description: "Sign in to your apps and services.",
  },
  {
    route: { tab: "mcp" },
    name: "MCP servers",
    description: "Add a server or fix its connection.",
  },
  {
    route: { tab: "skills" },
    name: "Skill Store",
    description: "Add skills and see what each one needs.",
  },
  {
    route: { tab: "customize" },
    name: "Feature Packs",
    description: "Skills, commands and agent roles in one bundle.",
  },
  {
    route: { tab: "tools" },
    name: "Built-in tools",
    description: "Turn CoWork OS's own tools on or off.",
  },
];

async function loadInstalled(): Promise<Loaded> {
  const [packs, skills, settings, statuses, accounts, channels, teams] = await Promise.all([
    window.electronAPI.listPluginPacks().catch(() => null),
    window.electronAPI.getSkillStatus().catch(() => null),
    invokeMcpApi<{ servers: McpServer[] }>("getMCPSettings").catch(() => null),
    invokeMcpApi<McpStatus[]>("getMCPStatus").catch(() => null),
    window.electronAPI.listIntegrationMentionOptions().catch(() => null),
    window.electronAPI.getGatewayChannels().catch(() => null),
    window.electronAPI.getTeamsMeetingSettings().catch(() => null),
  ]);
  const failed: string[] = [];
  if (!packs) failed.push("your Feature Packs");
  if (!skills) failed.push("your skills");
  if (!settings || !statuses) failed.push("your MCP servers");
  // The browser version can't open these two, so it says nothing about them.
  if (!accounts && window.coworkBrowserHost !== true) failed.push("your apps");
  if (!channels && window.coworkBrowserHost !== true) failed.push("your channels");
  return {
    entries: [
      ...appEntries(accounts, teams ? teams.connected : null),
      ...channelEntries(channels, hostIsMac()),
      ...(packs ?? []).map(packEntry),
      ...(skills?.skills ?? []).map(skillEntry),
      ...(settings?.servers ?? []).map((server) => mcpEntry(server, statuses)),
    ],
    failed,
  };
}

async function searchCatalogs(term: string): Promise<Loaded> {
  const [packs, skills, clawHubSkills, registry] = await Promise.all([
    window.electronAPI.searchPackRegistry(term, { page: 1, pageSize: 24 }).catch(() => null),
    window.electronAPI.searchSkillRegistry(term).catch(() => null),
    window.electronAPI.searchClawHubSkills(term).catch(() => null),
    invokeMcpApi<{ servers: Array<{ id: string; name: string; description?: string }> }>(
      "fetchMCPRegistry",
    ).catch(() => null),
  ]);
  const failed: string[] = [];
  if (!packs || packs.failed) failed.push("the Feature Pack registry");
  if (!skills || skills.failed) failed.push("the Skill Store");
  if (!clawHubSkills || clawHubSkills.failed) failed.push("ClawHub");
  if (!registry) failed.push("the MCP registry");
  const entries = [
    ...(packs?.results ?? []).map(registryPackEntry),
    ...[...(skills?.results ?? []), ...(clawHubSkills?.results ?? [])].map(registrySkillEntry),
    ...(registry?.servers ?? []).map(registryMcpEntry),
  ];
  return { entries: withoutCopies(entries), failed };
}

export function AddToolsPanel({ onNavigate }: AddToolsPanelProps) {
  const [query, setQuery] = useState("");
  const [installed, setInstalled] = useState<Loaded | null>(null);
  const [loadingInstalled, setLoadingInstalled] = useState(true);
  const [catalogSearch, setCatalogSearch] = useState<CatalogSearch | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const term = query.trim();
  const currentSearch =
    catalogSearch?.term === term && catalogSearch.refreshKey === refreshKey ? catalogSearch : null;

  useEffect(() => {
    let cancelled = false;
    setLoadingInstalled(true);
    void loadInstalled().then((loaded) => {
      if (cancelled) return;
      setInstalled(loaded);
      setLoadingInstalled(false);
    });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  useEffect(() => {
    if (!term) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void searchCatalogs(term).then((found) => {
        if (!cancelled) setCatalogSearch({ term, refreshKey, ...found });
      });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [term, refreshKey]);

  const groups = useMemo(() => groupTools(installed?.entries ?? []), [installed]);
  const results = useMemo(() => {
    if (!term) return [];
    const mine = installed?.entries ?? [];
    const names = new Set(mine.map((entry) => `${entry.kind}:${entry.name.toLowerCase()}`));
    const available = (currentSearch?.entries ?? []).filter(
      (entry) => !names.has(`${entry.kind}:${entry.name.toLowerCase()}`),
    );
    return searchTools([...mine, ...available], term);
  }, [currentSearch, installed, term]);

  const failed = [...(installed?.failed ?? []), ...(currentSearch?.failed ?? [])];
  const loading = loadingInstalled || (term !== "" && !currentSearch);
  const browserHost = window.coworkBrowserHost === true;

  const renderEntry = (entry: ToolEntry, showLabel: boolean) => {
    const availability = getAddToolsRouteAvailability(entry.route.tab, browserHost, hasHostMethods);
    const unavailable = availability.kind === "unavailable";
    return (
      <button
        type="button"
        key={entry.id}
        className="add-tools-result"
        onClick={() => onNavigate(entry.route, entry)}
        disabled={unavailable}
        title={availability.message || undefined}
      >
        <span className="add-tools-result-top">
          <strong>{entry.name}</strong>
          {showLabel && <span>{entry.label}</span>}
        </span>
        {entry.description && (
          <span className="add-tools-result-description">{entry.description}</span>
        )}
        {entry.detail && <small>{entry.detail}</small>}
        <span className="add-tools-result-foot">
          {entry.state && (
            <span
              className={`add-tools-state${entry.attention ? " add-tools-state-attention" : ""}`}
            >
              {(entry.state === "Connected" || entry.state === "Account added") && (
                <Check size={13} aria-hidden="true" />
              )}
              {entry.state}
            </span>
          )}
          <span className="add-tools-result-action">
            {availability.action || entry.action}
            {!unavailable && <ArrowRight size={14} aria-hidden="true" />}
          </span>
        </span>
      </button>
    );
  };

  return (
    <div className="add-tools-panel">
      <div className="add-tools-bar">
        <div className="add-tools-search">
          <Search size={17} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search all tools"
            aria-label="Search tools"
          />
        </div>
        <button
          type="button"
          className="add-tools-refresh"
          onClick={() => setRefreshKey((key) => key + 1)}
          disabled={loading}
        >
          <RefreshCw size={15} aria-hidden="true" /> Refresh
        </button>
      </div>

      {failed.length > 0 && (
        <div className="add-tools-notice" role="status">
          Could not load {joinWords(failed)}. Choose Refresh to try again.
        </div>
      )}
      {loading && (
        <span className="loading-note" role="status">
          {term ? "Searching…" : "Loading…"}
        </span>
      )}

      {term ? (
        <>
          {results.length > 0 && (
            <section className="add-tools-group" aria-label="Search results">
              <div className="add-tools-results">
                {results.slice(0, RESULT_LIMIT).map((entry) => renderEntry(entry, true))}
              </div>
            </section>
          )}
          {results.length > RESULT_LIMIT && (
            <p className="add-tools-more">
              Showing the first {RESULT_LIMIT} of {results.length}. Add a word to narrow it down.
            </p>
          )}
          {results.length === 0 && !loading && (
            <p className="add-tools-empty">
              Nothing found for “{term}”.{failed.length === 0 && " Try another word."}
            </p>
          )}
        </>
      ) : (
        groups.map((group) => (
          <section className="add-tools-group" key={group.title} aria-label={group.title}>
            <h3>{group.title}</h3>
            <div className="add-tools-results">
              {group.entries.map((entry) => renderEntry(entry, group.title === "Needs attention"))}
            </div>
          </section>
        ))
      )}

      <section className="add-tools-group" aria-label="More places to look">
        <h3>More places to look</h3>
        <div className="add-tools-paths">
          {PAGES.map((page) => {
            const availability = getAddToolsRouteAvailability(
              page.route.tab,
              browserHost,
              hasHostMethods,
            );
            const unavailable = availability.kind === "unavailable";
            return (
              <button
                type="button"
                key={page.route.tab}
                className="add-tools-path"
                onClick={() => onNavigate(page.route)}
                disabled={unavailable}
              >
                <strong>{page.name}</strong>
                <span>{availability.message || page.description}</span>
                {!unavailable && <ArrowRight size={16} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      </section>

      <div className="add-tools-permissions">
        <span>
          {browserHost
            ? "What tools may do without asking is set in the desktop app, under Security."
            : "What tools may do without asking is set under Security."}
        </span>
        {!browserHost && (
          <button type="button" onClick={() => onNavigate({ tab: "system" })}>
            Open Security <ArrowRight size={14} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
