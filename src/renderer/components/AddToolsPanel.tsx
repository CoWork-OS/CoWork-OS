import { useEffect, useMemo, useState } from "react";
import { ArrowRight, RefreshCw, Search } from "lucide-react";
import type { SkillStatusEntry } from "../../shared/types";
import { hasHostMethods } from "../host/browser-capabilities";
import { invokeMcpApi } from "../host/browser-mcp-bridge";
import { getCatalog, translate, type Translator } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import type { SupportedLanguage } from "../i18n";
import { NATIVE_INTEGRATIONS } from "./native-integration-catalog";
import { getAddToolsRouteAvailability } from "./add-tools-route-availability";
import "./add-tools.css";

export type AddToolsRoute = {
  tab:
    | "customize"
    | "skills"
    | "integrations"
    | "mcp"
    | "tools"
    | "system"
    | "telegram"
    | "slack"
    | "whatsapp"
    | "morechannels";
  secondaryChannel?:
    | "teams"
    | "discord"
    | "imessage"
    | "signal"
    | "line"
    | "email"
    | "googlechat"
    | "feishu"
    | "wecom"
    | "whatsapp_cloud"
    | "twilio_sms"
    | "mattermost"
    | "matrix"
    | "bluebubbles";
};
export type AddToolsSelection = Pick<
  DiscoveryEntry,
  "id" | "name" | "kind" | "source" | "targetId"
>;
type Kind = "pack" | "skill" | "mcp" | "native" | "channel";

interface DiscoveryEntry {
  id: string;
  name: string;
  description: string;
  kind: Kind;
  source: string;
  state: string;
  targetId?: string;
  detail?: string;
  route: AddToolsRoute;
  attention?: boolean;
  matchedCatalogSearch?: true;
}

interface DiscoverySearch {
  term: string;
  refreshKey: number;
  entries: DiscoveryEntry[];
  errors: string[];
}

interface AddToolsPanelProps {
  onNavigate: (route: AddToolsRoute, selection?: AddToolsSelection) => void;
}

const PATHS: Array<{
  route: AddToolsRoute;
  nameKey:
    | "settings.extensions.addTools.paths.featurePacks.name"
    | "settings.extensions.addTools.paths.skillStore.name"
    | "settings.extensions.addTools.paths.connectors.name"
    | "settings.extensions.addTools.paths.mcp.name"
    | "settings.extensions.addTools.paths.builtinTools.name";
  descriptionKey:
    | "settings.extensions.addTools.paths.featurePacks.description"
    | "settings.extensions.addTools.paths.skillStore.description"
    | "settings.extensions.addTools.paths.connectors.description"
    | "settings.extensions.addTools.paths.mcp.description"
    | "settings.extensions.addTools.paths.builtinTools.description";
  setupKey:
    | "settings.extensions.addTools.paths.featurePacks.setup"
    | "settings.extensions.addTools.paths.skillStore.setup"
    | "settings.extensions.addTools.paths.connectors.setup"
    | "settings.extensions.addTools.paths.mcp.setup"
    | "settings.extensions.addTools.paths.builtinTools.setup";
}> = [
  {
    route: { tab: "customize" },
    nameKey: "settings.extensions.addTools.paths.featurePacks.name",
    descriptionKey: "settings.extensions.addTools.paths.featurePacks.description",
    setupKey: "settings.extensions.addTools.paths.featurePacks.setup",
  },
  {
    route: { tab: "skills" },
    nameKey: "settings.extensions.addTools.paths.skillStore.name",
    descriptionKey: "settings.extensions.addTools.paths.skillStore.description",
    setupKey: "settings.extensions.addTools.paths.skillStore.setup",
  },
  {
    route: { tab: "integrations" },
    nameKey: "settings.extensions.addTools.paths.connectors.name",
    descriptionKey: "settings.extensions.addTools.paths.connectors.description",
    setupKey: "settings.extensions.addTools.paths.connectors.setup",
  },
  {
    route: { tab: "mcp" },
    nameKey: "settings.extensions.addTools.paths.mcp.name",
    descriptionKey: "settings.extensions.addTools.paths.mcp.description",
    setupKey: "settings.extensions.addTools.paths.mcp.setup",
  },
  {
    route: { tab: "tools" },
    nameKey: "settings.extensions.addTools.paths.builtinTools.name",
    descriptionKey: "settings.extensions.addTools.paths.builtinTools.description",
    setupKey: "settings.extensions.addTools.paths.builtinTools.setup",
  },
];

const MORE_CHANNELS = [
  ["teams", "Microsoft Teams"],
  ["discord", "Discord"],
  ["imessage", "iMessage"],
  ["signal", "Signal"],
  ["line", "LINE"],
  ["email", "Email"],
  ["googlechat", "Google Chat"],
  ["feishu", "Feishu / Lark"],
  ["wecom", "WeCom"],
  ["whatsapp_cloud", "WhatsApp Business"],
  ["twilio_sms", "SMS (Twilio)"],
  ["mattermost", "Mattermost"],
  ["matrix", "Matrix"],
  ["bluebubbles", "BlueBubbles"],
] as const;

function getChannelEntries(t: Translator) {
  return [
    {
      id: "slack",
      name: "Slack",
      description: t("settings.extensions.addTools.channels.slack.description"),
      route: { tab: "slack" } as AddToolsRoute,
    },
    {
      id: "telegram",
      name: "Telegram",
      description: t("settings.extensions.addTools.channels.telegram.description"),
      route: { tab: "telegram" } as AddToolsRoute,
    },
    {
      id: "whatsapp",
      name: "WhatsApp",
      description: t("settings.extensions.addTools.channels.whatsapp.description"),
      route: { tab: "whatsapp" } as AddToolsRoute,
    },
    ...MORE_CHANNELS.map(([id, name]) => ({
      id,
      name,
      description: t("settings.extensions.addTools.channels.defaultDescription", { name }),
      route: { tab: "morechannels", secondaryChannel: id } as AddToolsRoute,
    })),
  ];
}

function missingSkillRequirements(
  skill: SkillStatusEntry,
  language: SupportedLanguage,
): string | undefined {
  const missing = [
    ...skill.missing.bins,
    ...skill.missing.anyBins,
    ...skill.missing.env,
    ...skill.missing.config,
    ...skill.missing.os,
  ];
  return missing.length > 0
    ? translate(language, "settings.extensions.addTools.missingRequirements", {
        items: missing.join(", "),
      })
    : undefined;
}

export function AddToolsPanel({ onNavigate }: AddToolsPanelProps) {
  const { language, t } = useTranslation();
  const [query, setQuery] = useState("");
  const [installed, setInstalled] = useState<DiscoveryEntry[]>([]);
  const [catalogSearch, setCatalogSearch] = useState<DiscoverySearch | null>(null);
  const [loadingInstalled, setLoadingInstalled] = useState(true);
  const [errors, setErrors] = useState<string[]>([]);
  const [refreshKey, setRefreshKey] = useState(0);
  const term = query.trim();
  const currentSearch =
    catalogSearch?.term === term && catalogSearch.refreshKey === refreshKey ? catalogSearch : null;

  const channelEntries = useMemo(() => getChannelEntries(t), [t]);
  const localDiscoveryEntries = useMemo<DiscoveryEntry[]>(() => {
    const catalog = getCatalog(language);
    return [
      ...NATIVE_INTEGRATIONS.map((integration): DiscoveryEntry => {
        const prefix = `settings.storage.integration.${integration.key}`;
        return {
          id: `native:${integration.key}`,
          targetId: integration.key,
          name: catalog[`${prefix}.name`] || integration.name,
          description: catalog[`${prefix}.description`] || integration.description,
          kind: "native",
          source: t("settings.extensions.addTools.source.nativeIntegration"),
          state: t("settings.extensions.addTools.state.accountReadinessUnknown"),
          route: { tab: "integrations" },
        };
      }),
      ...channelEntries.map((channel): DiscoveryEntry => ({
        id: `channel:${channel.id}`,
        targetId: channel.id,
        name: channel.name,
        description: channel.description,
        kind: "channel",
        source: t("settings.extensions.addTools.source.channelSettings"),
        state: t("settings.extensions.addTools.state.channelReadinessUnknown"),
        route: channel.route,
      })),
    ];
  }, [channelEntries, language, t]);

  useEffect(() => {
    let cancelled = false;
    setLoadingInstalled(true);
    const load = async () => {
      const [packs, skills, settings, statuses] = await Promise.all([
        window.electronAPI.listPluginPacks().catch(() => null),
        window.electronAPI.getSkillStatus().catch(() => null),
        invokeMcpApi<{
          servers: Array<{ id: string; name: string; description?: string; enabled: boolean }>;
        }>("getMCPSettings").catch(() => null),
        invokeMcpApi<Array<{ id: string; name: string; status: string; error?: string }>>(
          "getMCPStatus",
        ).catch(() => null),
      ]);
      if (cancelled) return;
      const nextErrors: string[] = [];
      if (!packs) {
        nextErrors.push(
          translate(language, "settings.extensions.addTools.error.packStatusUnavailable"),
        );
      }
      if (!skills) {
        nextErrors.push(
          translate(language, "settings.extensions.addTools.error.skillStatusUnavailable"),
        );
      }
      if (!settings || !statuses) {
        nextErrors.push(
          translate(language, "settings.extensions.addTools.error.mcpStatusUnavailable"),
        );
      }
      const entries: DiscoveryEntry[] = [];
      for (const pack of packs ?? []) {
        const attention = Boolean(pack.policyBlocked || pack.state === "error");
        entries.push({
          id: `pack:${pack.name}`,
          targetId: pack.name,
          name: pack.displayName || pack.name,
          description: pack.description || t("settings.extensions.addTools.fallback.featurePack"),
          kind: "pack",
          source: t("settings.extensions.addTools.source.installedPack"),
          state: pack.policyBlocked
            ? t("settings.extensions.addTools.state.blockedByPolicy")
            : pack.state === "error"
              ? t("settings.extensions.addTools.state.errorWorkflowUnknown")
              : pack.enabled
                ? t("settings.extensions.addTools.state.enabledWorkflowUnknown")
                : t("settings.extensions.addTools.state.disabled"),
          detail: pack.recommendedConnectors?.length
            ? t("settings.extensions.addTools.detail.recommendedConnectors", {
                names: pack.recommendedConnectors.join(", "),
              })
            : undefined,
          route: { tab: "customize" },
          attention,
        });
      }
      for (const skill of skills?.skills ?? []) {
        const missing = missingSkillRequirements(skill, language);
        entries.push({
          id: `skill:${skill.id}`,
          targetId: skill.id,
          name: skill.name,
          description: skill.description || t("settings.extensions.addTools.fallback.skill"),
          kind: "skill",
          source: t("settings.extensions.addTools.source.skillSource", {
            source: skill.source || t("settings.extensions.addTools.source.local"),
          }),
          state: skill.blockedByAllowlist
            ? t("settings.extensions.addTools.state.blockedByPolicy")
            : skill.disabled
              ? t("settings.extensions.addTools.state.disabled")
              : missing
                ? t("settings.extensions.addTools.state.missingRequirements")
                : skill.eligible
                  ? t("settings.extensions.addTools.state.requirementsMet")
                  : t("settings.extensions.addTools.state.readinessUnknown"),
          detail: missing,
          route: { tab: "skills" },
          attention: Boolean(skill.blockedByAllowlist || missing),
        });
      }
      for (const server of settings?.servers ?? []) {
        const status = statuses?.find((item) => item.id === server.id);
        entries.push({
          id: `mcp:${server.id}`,
          targetId: server.id,
          name: server.name,
          description:
            server.description || t("settings.extensions.addTools.fallback.configuredMcp"),
          kind: "mcp",
          source: t("settings.extensions.addTools.source.configuredMcp"),
          state: status
            ? t("settings.extensions.addTools.state.mcpStatusWorkflowUnknown", {
                status: `${status.status[0].toUpperCase()}${status.status.slice(1)}`,
              })
            : t("settings.extensions.addTools.state.connectionStatusUnknown"),
          detail:
            status?.error ||
            (!server.enabled ? t("settings.extensions.addTools.detail.serverDisabled") : undefined),
          route: { tab: "mcp" },
          attention: status?.status === "error" || !server.enabled,
        });
      }
      setInstalled(entries);
      setErrors(nextErrors);
      setLoadingInstalled(false);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [refreshKey, language, t]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      const [packs, skills, clawHubSkills, registry] = await Promise.all([
        window.electronAPI.searchPackRegistry(term, { page: 1, pageSize: 24 }).catch(() => null),
        term
          ? window.electronAPI.searchSkillRegistry(term).catch(() => null)
          : Promise.resolve(null),
        term
          ? window.electronAPI.searchClawHubSkills(term).catch(() => null)
          : Promise.resolve(null),
        invokeMcpApi<{
          servers: Array<{
            id: string;
            name: string;
            description?: string;
            installMethod?: string;
          }>;
        }>("fetchMCPRegistry").catch(() => null),
      ]);
      if (cancelled) return;
      const nextErrors: string[] = [];
      if (!packs) {
        nextErrors.push(
          translate(language, "settings.extensions.addTools.error.packRegistryUnavailable"),
        );
      }
      if (term && !skills) {
        nextErrors.push(
          translate(language, "settings.extensions.addTools.error.skillStoreUnavailable"),
        );
      }
      if (term && !clawHubSkills) {
        nextErrors.push(
          translate(language, "settings.extensions.addTools.error.clawHubUnavailable"),
        );
      }
      if (!registry) {
        nextErrors.push(
          translate(language, "settings.extensions.addTools.error.mcpRegistryUnavailable"),
        );
      }
      const entries: DiscoveryEntry[] = [];
      for (const pack of packs?.results ?? []) {
        entries.push({
          id: `registry-pack:${pack.id}`,
          targetId: pack.id,
          name: pack.displayName || pack.name,
          description: pack.description || t("settings.extensions.addTools.fallback.featurePack"),
          kind: "pack",
          source: t("settings.extensions.addTools.source.packRegistry"),
          state: t("settings.extensions.addTools.state.setupReadinessUnknown"),
          detail: pack.skillCount
            ? t("settings.extensions.addTools.detail.listedSkills", { count: pack.skillCount })
            : undefined,
          route: { tab: "customize" },
          matchedCatalogSearch: true,
        });
      }
      const registrySkills = [...(skills?.results ?? []), ...(clawHubSkills?.results ?? [])].filter(
        (skill, index, all) =>
          all.findIndex(
            (candidate) => `${candidate.source}:${candidate.id}` === `${skill.source}:${skill.id}`,
          ) === index,
      );
      for (const skill of registrySkills) {
        entries.push({
          id: `registry-skill:${skill.source || "registry"}:${skill.id}`,
          targetId: skill.id,
          name: skill.name,
          description: skill.description || t("settings.extensions.addTools.fallback.skill"),
          kind: "skill",
          source:
            skill.source === "clawhub"
              ? "ClawHub"
              : t("settings.extensions.addTools.source.skillStore"),
          state: t("settings.extensions.addTools.state.requirementsReadinessUnknown"),
          route: { tab: "skills" },
          matchedCatalogSearch: true,
        });
      }
      for (const server of registry?.servers ?? []) {
        entries.push({
          id: `registry-mcp:${server.id}`,
          targetId: server.id,
          name: server.name,
          description: server.description || t("settings.extensions.addTools.fallback.mcpServer"),
          kind: "mcp",
          source: t("settings.extensions.addTools.source.mcpRegistry"),
          state: t("settings.extensions.addTools.state.connectionReadinessUnknown"),
          detail: server.installMethod
            ? t("settings.extensions.addTools.detail.installMethod", {
                method: server.installMethod,
              })
            : undefined,
          route: { tab: "mcp" },
        });
      }
      setCatalogSearch({ term, refreshKey, entries, errors: nextErrors });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [term, refreshKey, language, t]);

  const results = useMemo(() => {
    const needle = term.toLowerCase();
    const installedKeys = new Set(
      installed.map((entry) => `${entry.kind}:${entry.name.toLowerCase()}`),
    );
    const available = [...localDiscoveryEntries, ...(currentSearch?.entries ?? [])];
    return [
      ...installed,
      ...available.filter(
        (entry) => !installedKeys.has(`${entry.kind}:${entry.name.toLowerCase()}`),
      ),
    ]
      .filter(
        (entry) =>
          !needle ||
          // Catalogs can match fields that do not appear on the result card.
          entry.matchedCatalogSearch ||
          [entry.name, entry.description, entry.source, entry.detail || ""].some((value) =>
            value.toLowerCase().includes(needle),
          ),
      )
      .sort(
        (a, b) =>
          Number(Boolean(b.attention)) - Number(Boolean(a.attention)) ||
          a.name.localeCompare(b.name),
      );
  }, [currentSearch, installed, localDiscoveryEntries, term]);

  const notices = [...errors, ...(currentSearch?.errors ?? [])];
  const loading = loadingInstalled || !currentSearch;

  return (
    <div className="add-tools-panel" lang={language}>
      <div className="add-tools-header">
        <div>
          <h2>{t("settings.extensions.addTools.header.title")}</h2>
          <p>{t("settings.extensions.addTools.header.subtitle")}</p>
        </div>
        <button
          type="button"
          className="add-tools-refresh"
          onClick={() => setRefreshKey((key) => key + 1)}
          aria-label={t("settings.extensions.addTools.header.refreshAria")}
        >
          <RefreshCw size={16} /> {t("settings.extensions.addTools.header.refresh")}
        </button>
      </div>

      <div className="add-tools-search">
        <Search size={17} aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("settings.extensions.addTools.search.placeholder")}
          aria-label={t("settings.extensions.addTools.search.aria")}
        />
      </div>

      <div className="add-tools-paths">
        {PATHS.map((path) => {
          const availability = getAddToolsRouteAvailability(
            path.route.tab,
            window.coworkBrowserHost === true,
            hasHostMethods,
            language,
          );
          return (
            <button
              type="button"
              key={path.route.tab}
              className="add-tools-path"
              onClick={() => onNavigate(path.route)}
              disabled={availability.kind === "unavailable"}
              title={availability.kind === "unavailable" ? availability.message : undefined}
            >
              <strong>{t(path.nameKey)}</strong>
              <span>{t(path.descriptionKey)}</span>
              <small>{availability.message || t(path.setupKey)}</small>
              {availability.kind !== "unavailable" && <ArrowRight size={16} aria-hidden="true" />}
            </button>
          );
        })}
      </div>

      {notices.length > 0 && (
        <div className="add-tools-notice" role="status">
          {t("settings.extensions.addTools.noticesSuffix", { notices: notices.join(". ") })}
        </div>
      )}
      <div className="add-tools-results-heading">
        <div>
          <h3>
            {term
              ? t("settings.extensions.addTools.results.searchResults")
              : t("settings.extensions.addTools.results.toolsToExplore")}
          </h3>
          <p>{t("settings.extensions.addTools.results.hint")}</p>
        </div>
        {loading && <span role="status">{t("settings.extensions.addTools.results.loading")}</span>}
      </div>
      {results.length === 0 && !loading ? (
        <p className="add-tools-empty">{t("settings.extensions.addTools.results.empty")}</p>
      ) : (
        <div className="add-tools-results">
          {results.slice(0, 30).map((entry) => {
            const availability = getAddToolsRouteAvailability(
              entry.route.tab,
              window.coworkBrowserHost === true,
              hasHostMethods,
              language,
            );
            return (
              <button
                type="button"
                key={entry.id}
                className="add-tools-result"
                onClick={() => onNavigate(entry.route, entry)}
                disabled={availability.kind === "unavailable"}
                title={availability.kind === "unavailable" ? availability.message : undefined}
              >
                <span className="add-tools-result-top">
                  <strong>{entry.name}</strong>
                  <span>{entry.source}</span>
                </span>
                <span className="add-tools-result-description">{entry.description}</span>
                <span
                  className={`add-tools-state${entry.attention ? " add-tools-state-attention" : ""}`}
                >
                  {entry.state}
                </span>
                {entry.detail && <small>{entry.detail}</small>}
                {availability.message && <small>{availability.message}</small>}
                <span className="add-tools-result-action">
                  {availability.action}
                  {availability.kind !== "unavailable" && (
                    <ArrowRight size={14} aria-hidden="true" />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {results.length > 30 && (
        <p className="add-tools-more">
          {t("settings.extensions.addTools.results.showingMatches", { count: results.length })}
        </p>
      )}
      <div className="add-tools-permissions">
        <span>
          {window.coworkBrowserHost === true
            ? t("settings.extensions.addTools.permissions.browserHost")
            : t("settings.extensions.addTools.permissions.desktop")}
        </span>
        <button
          type="button"
          onClick={() => onNavigate({ tab: "system" })}
          disabled={window.coworkBrowserHost === true}
          title={
            window.coworkBrowserHost === true
              ? t("settings.extensions.addTools.permissions.reviewUnavailableTitle")
              : undefined
          }
        >
          {t("settings.extensions.addTools.permissions.review")} <ArrowRight size={14} />
        </button>
      </div>
    </div>
  );
}
