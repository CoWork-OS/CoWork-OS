import { offersImessage } from "./SettingsNav/imessage-offer";
import type {
  ChannelStatus,
  ChannelType,
  IntegrationMentionOption,
  SkillRegistryEntry,
  SkillStatusEntry,
} from "../../shared/types";
import { skillEntryKey } from "../../shared/clawhub-skill-ref";
import { NATIVE_INTEGRATIONS, type NativeIntegrationKey } from "./native-integration-catalog";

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
  secondaryChannel?: Exclude<ChannelType, "telegram" | "slack" | "whatsapp">;
};

export interface ToolEntry {
  id: string;
  name: string;
  description: string;
  kind: "pack" | "skill" | "mcp" | "native" | "channel";
  /** Where the entry comes from. The page it opens uses this to find it again. */
  source: string;
  targetId?: string;
  route: AddToolsRoute;
  /** What it is, for the search results. */
  label: string;
  /** How it stands. Left out when there is nothing to say, such as for a tool you don't have. */
  state?: string;
  detail?: string;
  /** What choosing it is for. */
  action: string;
  /** Set up on this computer already. */
  added?: boolean;
  /** Something is wrong that you can put right. */
  attention?: boolean;
  matchedCatalogSearch?: true;
}

interface ChannelState {
  type: string;
  enabled: boolean;
  status: ChannelStatus;
}

export interface InstalledPack {
  name: string;
  displayName: string;
  description: string;
  state: string;
  enabled: boolean;
  policyBlocked?: boolean;
  recommendedConnectors?: string[];
}

export interface McpServer {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
}

export interface McpStatus {
  id: string;
  status: "disconnected" | "connecting" | "connected" | "reconnecting" | "error";
  error?: string;
  blockedByPolicy?: boolean;
}

const CHANNELS: Array<{ id: ChannelType; name: string; description?: string }> = [
  { id: "slack", name: "Slack" },
  { id: "telegram", name: "Telegram" },
  { id: "whatsapp", name: "WhatsApp" },
  { id: "teams", name: "Microsoft Teams" },
  { id: "discord", name: "Discord" },
  { id: "imessage", name: "iMessage" },
  { id: "signal", name: "Signal" },
  { id: "email", name: "Email", description: "Message CoWork OS by email." },
  { id: "googlechat", name: "Google Chat" },
  { id: "line", name: "LINE" },
  { id: "feishu", name: "Feishu / Lark" },
  { id: "wecom", name: "WeCom" },
  { id: "whatsapp_cloud", name: "WhatsApp Business" },
  { id: "twilio_sms", name: "SMS (Twilio)", description: "Message CoWork OS by text message." },
  { id: "mattermost", name: "Mattermost" },
  { id: "matrix", name: "Matrix" },
  { id: "bluebubbles", name: "BlueBubbles" },
];

/** The apps whose saved account the app can tell. The others only offer to open their setup. */
const ACCOUNT_OPTION: Partial<Record<NativeIntegrationKey, string>> = {
  notion: "builtin:notion",
  sharepoint: "builtin:sharepoint",
  onedrive: "builtin:onedrive",
  googleworkspace: "builtin:gmail",
  agentmail: "builtin:agentmail",
  box: "builtin:box",
  dropbox: "builtin:dropbox",
};

/** "a", "a and b", "a, b and c". */
export function joinWords(words: string[], last = "and"): string {
  if (words.length < 2) return words.join("");
  return `${words.slice(0, -1).join(", ")} ${last} ${words[words.length - 1]}`;
}

/** `options` is null when the saved accounts could not be read. */
export function appEntries(
  options: Pick<IntegrationMentionOption, "id">[] | null,
  teamsMeetings: boolean | null,
): ToolEntry[] {
  return NATIVE_INTEGRATIONS.map((integration) => {
    const option = ACCOUNT_OPTION[integration.key];
    const added =
      integration.key === "teams-meetings"
        ? teamsMeetings
        : option && options
          ? options.some((candidate) => candidate.id === option)
          : null;
    return {
      id: `native:${integration.key}`,
      targetId: integration.key,
      name: integration.name,
      description: integration.description,
      kind: "native",
      source: "Native integration",
      label: "App",
      // An account is saved. Whether its sign-in still holds shows when it is used.
      state: added ? "Account added" : undefined,
      action: added === false ? "Connect" : "Open",
      added: added === true,
      route: { tab: "integrations" },
    };
  });
}

const CHANNEL_STATES: Record<ChannelStatus, string> = {
  connected: "Connected",
  connecting: "Connecting",
  disconnected: "Not connected",
  error: "Could not connect",
};

/** `channels` is null when the channels could not be read. `isMac`: CoWork OS runs on a Mac. */
export function channelEntries(channels: ChannelState[] | null, isMac: boolean): ToolEntry[] {
  return CHANNELS.filter(({ id }) => id !== "imessage" || offersImessage(isMac, channels)).map(
    ({ id, name, description }) => {
      const all = (channels ?? []).filter((channel) => channel.type === id);
      const on = all.filter((channel) => channel.enabled);
      // A channel can be set up more than once. One that fails matters most, then one that works.
      const status = (["error", "connected", "connecting", "disconnected"] as const).find((state) =>
        on.some((channel) => channel.status === state),
      );
      const added = all.length > 0;
      return {
        id: `channel:${id}`,
        targetId: id,
        name,
        description: description ?? `Message CoWork OS from ${name}.`,
        kind: "channel",
        source: "Channel settings",
        label: "Channel",
        state: status ? CHANNEL_STATES[status] : added ? "Off" : undefined,
        action: status === "error" ? "Fix" : added || !channels ? "Open" : "Connect",
        added,
        attention: status === "error",
        route:
          id === "slack" || id === "telegram" || id === "whatsapp"
            ? { tab: id }
            : { tab: "morechannels", secondaryChannel: id },
      };
    },
  );
}

export function packEntry(pack: InstalledPack): ToolEntry {
  const broken = !pack.policyBlocked && pack.state === "error";
  return {
    id: `pack:${pack.name}`,
    targetId: pack.name,
    name: pack.displayName || pack.name,
    description: pack.description,
    kind: "pack",
    source: "Installed Feature Pack",
    label: "Feature Pack",
    state: pack.policyBlocked
      ? "Blocked by policy"
      : broken
        ? "Could not load"
        : pack.enabled
          ? "On"
          : "Off",
    detail: pack.recommendedConnectors?.length
      ? `Works best with ${joinWords(pack.recommendedConnectors)}`
      : undefined,
    action: broken ? "Fix" : "Open",
    added: true,
    attention: broken,
    route: { tab: "customize" },
  };
}

const OS_NAMES: Record<string, string> = { darwin: "macOS", linux: "Linux", win32: "Windows" };

/** What a skill still needs before it can run, or nothing. */
export function skillNeeds(missing: SkillStatusEntry["missing"]): string | undefined {
  if (missing.os.length > 0) {
    return `Only for ${joinWords(missing.os.map((os) => OS_NAMES[os] ?? os))}`;
  }
  const needs = [...missing.bins, ...missing.env, ...missing.config];
  if (missing.anyBins.length > 0) needs.push(joinWords(missing.anyBins, "or"));
  return needs.length > 0 ? `Needs ${joinWords(needs)}` : undefined;
}

export function skillEntry(skill: SkillStatusEntry): ToolEntry {
  const needs = skillNeeds(skill.missing);
  const canFix =
    Boolean(needs) && !skill.blockedByAllowlist && !skill.disabled && skill.missing.os.length === 0;
  return {
    id: `skill:${skill.id}`,
    targetId: skill.id,
    name: skill.name,
    description: skill.description,
    kind: "skill",
    source: `${skill.source || "Local"} skill`,
    label: "Skill",
    state: skill.blockedByAllowlist ? "Blocked by policy" : skill.disabled ? "Off" : needs || "On",
    action: canFix ? "Set up" : "Open",
    added: true,
    attention: canFix,
    route: { tab: "skills" },
  };
}

const MCP_STATES: Record<McpStatus["status"], string> = {
  connected: "Connected",
  connecting: "Connecting",
  reconnecting: "Connecting",
  disconnected: "Not connected",
  error: "Could not connect",
};

/** `statuses` is null when the connections could not be read. */
export function mcpEntry(server: McpServer, statuses: McpStatus[] | null): ToolEntry {
  const status = statuses?.find((candidate) => candidate.id === server.id);
  const blocked = status?.blockedByPolicy === true;
  const broken = !blocked && server.enabled && status?.status === "error";
  return {
    id: `mcp:${server.id}`,
    targetId: server.id,
    name: server.name,
    description: server.description ?? "",
    kind: "mcp",
    source: "Configured MCP server",
    label: "MCP server",
    state: blocked
      ? "Blocked by policy"
      : !server.enabled
        ? "Off"
        : statuses
          ? MCP_STATES[status?.status ?? "disconnected"]
          : undefined,
    detail: broken ? status?.error : undefined,
    action: broken ? "Fix" : "Open",
    added: true,
    attention: broken,
    route: { tab: "mcp" },
  };
}

export function registryPackEntry(pack: {
  id: string;
  name: string;
  displayName: string;
  description: string;
  skillCount?: number;
}): ToolEntry {
  return {
    id: `registry-pack:${pack.id}`,
    targetId: pack.id,
    name: pack.displayName || pack.name,
    description: pack.description,
    kind: "pack",
    source: "Feature Pack registry",
    label: "Feature Pack",
    detail: pack.skillCount
      ? `${pack.skillCount} ${pack.skillCount === 1 ? "skill" : "skills"}`
      : undefined,
    action: "Add",
    route: { tab: "customize" },
    matchedCatalogSearch: true,
  };
}

export function registrySkillEntry(skill: SkillRegistryEntry): ToolEntry {
  const clawHub = skill.source === "clawhub";
  return {
    id: `registry-skill:${skill.source || "registry"}:${skillEntryKey(skill)}`,
    targetId: skillEntryKey(skill),
    name: skill.name,
    description: skill.description,
    kind: "skill",
    source: clawHub ? "ClawHub" : "Skill Store",
    label: clawHub ? "ClawHub skill" : "Skill",
    // Many people publish a skill under the same name.
    detail:
      clawHub && skill.author && skill.author !== "ClawHub" ? `By ${skill.author}` : undefined,
    action: "Add",
    route: { tab: "skills" },
    matchedCatalogSearch: true,
  };
}

export function registryMcpEntry(server: {
  id: string;
  name: string;
  description?: string;
}): ToolEntry {
  return {
    id: `registry-mcp:${server.id}`,
    targetId: server.id,
    name: server.name,
    description: server.description ?? "",
    kind: "mcp",
    source: "MCP registry",
    label: "MCP server",
    action: "Add",
    route: { tab: "mcp" },
  };
}

/** One author can publish a skill under several ids. Only the first of the copies stays. */
export function withoutCopies(entries: ToolEntry[]): ToolEntry[] {
  const seen = new Set<string>();
  return entries.filter((entry) => {
    const copy = JSON.stringify([entry.source, entry.name, entry.detail, entry.description]);
    const known = seen.has(entry.id) || seen.has(copy);
    seen.add(entry.id).add(copy);
    return !known;
  });
}

export interface ToolGroup {
  title: string;
  entries: ToolEntry[];
}

/** The page before a search: what is broken, what you can connect and what you already have. */
export function groupTools(entries: ToolEntry[]): ToolGroup[] {
  // Skills and packs come with the app by the hundred. Their own pages and the search list them.
  const services = entries.filter((entry) => entry.kind !== "skill");
  const connections = services.filter((entry) => entry.kind !== "pack" && !entry.attention);
  return [
    { title: "Needs attention", entries: services.filter((entry) => entry.attention) },
    {
      title: "Apps",
      entries: connections.filter((entry) => entry.kind === "native" && !entry.added),
    },
    {
      title: "Channels",
      entries: connections.filter((entry) => entry.kind === "channel" && !entry.added),
    },
    { title: "Added", entries: connections.filter((entry) => entry.added) },
  ].filter((group) => group.entries.length > 0);
}

const KIND_ORDER: Record<ToolEntry["kind"], number> = {
  native: 0,
  channel: 1,
  mcp: 2,
  pack: 3,
  skill: 4,
};

function nameMatch(name: string, term: string): number {
  const value = name.toLowerCase();
  if (value === term) return 0;
  if (value.startsWith(term)) return 1;
  if (value.includes(` ${term}`)) return 2;
  return value.includes(term) ? 3 : 4;
}

/** The entries that match: named like the search, then ClawHub's, then only mentioning it. */
export function searchTools(entries: ToolEntry[], search: string): ToolEntry[] {
  const term = search.trim().toLowerCase();
  const matches = entries.filter(
    (entry) =>
      // A catalog can match a field that does not show on the card.
      entry.matchedCatalogSearch ||
      [entry.name, entry.description, entry.label, entry.detail ?? ""].some((value) =>
        value.toLowerCase().includes(term),
      ),
  );
  const rank = (entry: ToolEntry) => {
    const name = nameMatch(entry.name, term);
    const place = name === 4 ? 2 : entry.source === "ClawHub" ? 1 : 0;
    return [place, name, KIND_ORDER[entry.kind], entry.added ? 0 : 1];
  };
  return matches
    .map((entry) => ({ entry, rank: rank(entry) }))
    .sort((a, b) => {
      const at = a.rank.findIndex((value, index) => value !== b.rank[index]);
      return at < 0 ? a.entry.name.localeCompare(b.entry.name) : a.rank[at] - b.rank[at];
    })
    .map(({ entry }) => entry);
}
