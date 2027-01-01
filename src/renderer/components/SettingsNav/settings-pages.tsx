import type { ReactNode } from "react";
import {
  BarChart3,
  Bell,
  Brain,
  GitBranch,
  Globe,
  HardDrive,
  Keyboard,
  Layers,
  LayoutGrid,
  MessageCircle,
  Mic,
  Monitor,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Sun,
  User,
  Zap,
} from "lucide-react";

import type { SettingsTab } from "../Settings";

/**
 * The pages of Settings: what the sidebar lists, which tabs a page has, and the words that
 * find each of them. A page with one tab shows no tab row. The panels themselves are rendered
 * by Settings.tsx, by the tab's target.
 */

export type SecondaryChannel =
  | "teams"
  | "discord"
  | "imessage"
  | "signal"
  | "mattermost"
  | "matrix"
  | "line"
  | "bluebubbles"
  | "email"
  | "googlechat"
  | "feishu"
  | "wecom"
  | "whatsapp_cloud"
  | "twilio_sms";

export type AIModelsSubTab = "llm" | "claude" | "agents" | "image" | "video" | "search";

export type AutomationSettingsSubTab =
  | "routines"
  | "queue"
  | "subconscious"
  | "scheduled"
  | "hooks"
  | "triggers";

export type SettingsSubTab =
  | SecondaryChannel
  | AutomationSettingsSubTab
  | AIModelsSubTab
  | "custom"
  | "store"
  | "git"
  | "connectors"
  | "gpu"
  | "identity"
  | "controlplane"
  | "webaccess";

/** One place in Settings: a panel, and which part of it for panels that have parts. */
export interface SettingsTarget {
  tab: SettingsTab;
  sub?: SettingsSubTab;
}

export interface SettingsPageTab {
  target: SettingsTarget;
  label: string;
  /** Words that find this tab, beyond its own label and the page's. */
  terms: readonly string[];
}

export interface SettingsPage {
  id: string;
  label: string;
  group: string;
  icon: ReactNode;
  /** One line under the page title. */
  description?: string;
  /** The page's only panel already draws its own title. */
  ownHeader?: boolean;
  tabs: readonly SettingsPageTab[];
}

const I = { size: 18, strokeWidth: 1.5 } as const;

const channel = (
  sub: SecondaryChannel,
  label: string,
  terms: readonly string[] = [],
): SettingsPageTab => ({ target: { tab: "morechannels", sub }, label, terms });

export const SETTINGS_PAGES: readonly SettingsPage[] = [
  {
    id: "general",
    label: "General",
    group: "App",
    icon: <SlidersHorizontal {...I} />,
    description: "Messages, sessions, the Home screen and how the app runs.",
    tabs: [
      {
        target: { tab: "general" },
        label: "General",
        terms: ["preferences", "behavior", "composer", "menu bar", "tray", "onboarding"],
      },
    ],
  },
  {
    id: "appearance",
    label: "Appearance",
    group: "App",
    icon: <Sun {...I} />,
    description: "Colors, fonts and how much of the interface is shown.",
    tabs: [
      { target: { tab: "appearance" }, label: "Appearance", terms: ["theme", "look", "display"] },
    ],
  },
  {
    id: "notifications",
    label: "Notifications",
    group: "App",
    icon: <Bell {...I} />,
    description: "When CoWork OS alerts you, and how.",
    tabs: [
      {
        target: { tab: "notifications" },
        label: "Notifications",
        terms: ["alerts", "banners", "sound"],
      },
    ],
  },
  {
    id: "shortcuts",
    label: "Keyboard shortcuts",
    group: "App",
    icon: <Keyboard {...I} />,
    description: "See every shortcut and change the ones you use.",
    tabs: [
      {
        target: { tab: "shortcuts" },
        label: "Keyboard shortcuts",
        terms: ["keybindings", "key bindings", "hotkeys", "keys"],
      },
    ],
  },
  {
    id: "voice",
    label: "Voice Mode",
    group: "App",
    icon: <Mic {...I} />,
    ownHeader: true,
    tabs: [
      {
        target: { tab: "voice" },
        label: "Voice Mode",
        terms: ["speech", "microphone", "audio", "live session", "realtime"],
      },
    ],
  },
  {
    id: "aimodels",
    label: "AI & Models",
    group: "AI",
    icon: <Layers {...I} />,
    description: "The models and agents CoWork OS works with.",
    tabs: [
      {
        target: { tab: "aimodels", sub: "llm" },
        label: "AI Model",
        terms: [
          "ai model",
          "llm",
          "language model",
          "model provider",
          "provider routing",
          "fallback provider",
          "anthropic",
          "claude",
          "openai",
          "gpt",
          "azure",
          "gemini",
          "openrouter",
          "ollama",
          "local model",
          "run a model on this computer",
          "offline",
          "llama.cpp",
          "groq",
          "xai",
          "grok",
          "supergrok",
          "grok oauth",
          "kimi",
          "nano-gpt",
          "nanogpt",
          "bedrock",
          "pi",
          "deepseek",
          "mlx",
          "omlx",
          "rapid-mlx",
          "rapid mlx",
          "atomic chat",
          "opencode",
          "lm studio",
          "lmstudio",
          "openai-compatible",
          "local model",
          "api key",
          "base url",
        ],
      },
      {
        target: { tab: "aimodels", sub: "claude" },
        label: "Claude Code",
        terms: ["claude subscription", "plan limits", "local claude"],
      },
      {
        target: { tab: "aimodels", sub: "agents" },
        label: "Agents",
        terms: [
          "installed programs",
          "agent client protocol",
          "acp",
          "codex",
          "codex acp",
          "codex-acp",
          "antigravity",
          "agy acp",
          "muse code",
          "muse acp",
          "opencode agent",
          "hermes",
          "droid",
        ],
      },
      {
        target: { tab: "aimodels", sub: "image" },
        label: "Image Model",
        terms: [
          "image generation",
          "text to image",
          "text-to-image",
          "openai",
          "gpt-image",
          "gpt image",
          "nano-banana",
          "nano banana",
          "draw image",
          "create image",
        ],
      },
      {
        target: { tab: "aimodels", sub: "video" },
        label: "Video Model",
        terms: ["openai-compatible video", "kling", "vertex video", "video generation"],
      },
      {
        target: { tab: "aimodels", sub: "search" },
        label: "Web Search",
        terms: ["search provider", "search engine", "tavily", "exa", "keenable", "duckduckgo"],
      },
      {
        target: { tab: "jev" },
        label: "Jev",
        terms: ["jev decisions", "structured decisions", "typesafe", "typesafe ai"],
      },
    ],
  },
  {
    id: "personality",
    label: "Personality",
    group: "AI",
    icon: <User {...I} />,
    description: "How the assistant talks, what it knows about you and your taste.",
    tabs: [
      {
        target: { tab: "personality" },
        label: "Personality",
        terms: ["assistant behavior", "system prompt", "tone", "taste"],
      },
    ],
  },
  {
    id: "memory",
    label: "Memory",
    group: "AI",
    icon: <Brain {...I} />,
    ownHeader: true,
    tabs: [
      {
        target: { tab: "memory" },
        label: "Memory",
        terms: [
          "memories",
          "memory hub",
          "knowledge",
          "workspace kit",
          "kit files",
          "game brief",
          "game.md",
          "design.md",
        ],
      },
    ],
  },
  {
    id: "tools",
    label: "Tools & Integrations",
    group: "Tools",
    icon: <LayoutGrid {...I} />,
    description: "Everything your agent can use: connected apps, skills and built-in tools.",
    tabs: [
      {
        target: { tab: "addtools" },
        label: "Add tools",
        terms: ["discover tools", "browse", "plugins", "connectors", "skills", "mcp"],
      },
      {
        target: { tab: "integrations", sub: "connectors" },
        label: "Connectors",
        terms: ["integrations", "apps", "accounts"],
      },
      {
        target: { tab: "mcp" },
        label: "MCP Servers",
        terms: ["mcp", "model context protocol", "server registry"],
      },
      {
        target: { tab: "skills", sub: "custom" },
        label: "Skills",
        terms: ["custom skills", "local skills"],
      },
      {
        target: { tab: "skills", sub: "store" },
        label: "Skill Store",
        terms: ["skill hub", "skillhub", "marketplace"],
      },
      {
        target: { tab: "customize" },
        label: "Feature Packs",
        terms: [
          "plugin packs",
          "plugins",
          "packs",
          "registry",
          "customize",
          "claude for legal",
          "small business",
          "smb",
          "finance packs",
        ],
      },
      {
        target: { tab: "tools" },
        label: "Built-in Tools",
        terms: [
          "computer use",
          "builtin tools",
          "chronicle",
          "android",
          "phone",
          "phone-harness",
          "adb",
        ],
      },
      {
        target: { tab: "extensions" },
        label: "Extensions",
        terms: ["extension", "webhook tunnel"],
      },
    ],
  },
  {
    id: "browser",
    label: "Browser",
    group: "Tools",
    icon: <Globe {...I} />,
    ownHeader: true,
    tabs: [
      {
        target: { tab: "browser" },
        label: "Browser",
        terms: [
          "search engine",
          "restore tabs",
          "user agent",
          "browser downloads",
          "browser uploads",
          "browser engine",
          "browser profile",
          "browsing history",
          "site permissions",
          "cookies",
          "saved logins",
          "import passwords",
          "browsing data",
          "cache and storage",
          "camofox",
          "firefox",
          "fingerprint",
          "proxy",
          "cookies.txt",
          "agent identity",
        ],
      },
    ],
  },
  {
    id: "channels",
    label: "Channels",
    group: "Tools",
    icon: <MessageCircle {...I} />,
    description: "Talk to CoWork OS from the messaging apps you already use.",
    tabs: [
      { target: { tab: "whatsapp" }, label: "WhatsApp", terms: ["messaging"] },
      { target: { tab: "telegram" }, label: "Telegram", terms: ["messaging", "bot"] },
      { target: { tab: "slack" }, label: "Slack", terms: ["messaging", "workspace"] },
      channel("teams", "Teams", ["microsoft teams"]),
      channel("discord", "Discord", ["more channels"]),
      channel("imessage", "iMessage", ["ios messages", "apple messages"]),
      channel("signal", "Signal", ["secure messaging"]),
      channel("line", "LINE", ["line messenger"]),
      channel("email", "Email", ["mail"]),
      channel("googlechat", "Google Chat", ["gchat"]),
      channel("feishu", "Feishu / Lark", ["feishu", "lark"]),
      channel("wecom", "WeCom", ["wechat work", "enterprise wechat"]),
      channel("whatsapp_cloud", "WhatsApp Business", ["whatsapp cloud", "meta cloud api"]),
      channel("twilio_sms", "SMS (Twilio)", ["twilio", "sms", "text message", "mms"]),
      channel("mattermost", "Mattermost"),
      channel("matrix", "Matrix"),
      channel("bluebubbles", "BlueBubbles", ["blue bubbles"]),
      {
        target: { tab: "integrations", sub: "identity" },
        label: "Identity",
        terms: ["contacts", "crm", "contact identity"],
      },
    ],
  },
  {
    id: "automations",
    label: "Automations",
    group: "Tools",
    icon: <Zap {...I} />,
    description: "Work that starts on a schedule, on an event or on its own.",
    tabs: [
      {
        target: { tab: "automations", sub: "routines" },
        label: "Routines",
        terms: ["routine", "automation routines"],
      },
      {
        target: { tab: "automations", sub: "scheduled" },
        label: "Scheduled Tasks",
        terms: ["cron", "recurring tasks"],
      },
      {
        target: { tab: "automations", sub: "triggers" },
        label: "Event Triggers",
        terms: ["triggers", "events", "event gate", "event policies"],
      },
      {
        target: { tab: "automations", sub: "hooks" },
        label: "Webhooks",
        terms: ["hooks", "hook"],
      },
      {
        target: { tab: "automations", sub: "queue" },
        label: "Task Queue",
        terms: [
          "queued tasks",
          "watchdog",
          "progress watchdog",
          "stalled tasks",
          "stuck tasks",
          "concurrent tasks",
        ],
      },
      {
        target: { tab: "automations", sub: "subconscious" },
        label: "Workflow Intelligence",
        terms: [
          "continuity",
          "reflection",
          "workflow insights",
          "background reflection",
          "subconscious",
        ],
      },
      {
        target: { tab: "briefing" },
        label: "Daily Briefing",
        terms: ["morning summary", "digest"],
      },
      { target: { tab: "suggestions" }, label: "Suggestions", terms: ["recommendations"] },
    ],
  },
  {
    id: "security",
    label: "Security",
    group: "Security & data",
    icon: <Shield {...I} />,
    description: "What your agent may do, what it may spend and where secrets are kept.",
    tabs: [
      {
        target: { tab: "system" },
        label: "Permissions",
        terms: [
          "system & security",
          "privacy & security",
          "recurring approvals",
          "file deletion",
          "lifecycle hooks",
        ],
      },
      {
        target: { tab: "guardrails" },
        label: "Safety Limits",
        terms: ["guardrails", "budget", "sandbox"],
      },
      {
        target: { tab: "secrets" },
        label: "Secrets",
        terms: [
          "secret",
          "api key",
          "api keys",
          "token",
          "tokens",
          "credentials",
          "vault",
          "password managers",
          "1password",
          "bitwarden",
        ],
      },
      {
        target: { tab: "policies" },
        label: "Organization",
        terms: ["admin policies", "agent security", "numbat"],
      },
    ],
  },
  {
    id: "access",
    label: "Remote Access",
    group: "Security & data",
    icon: <Monitor {...I} />,
    description: "Reach this computer from other devices and from a browser.",
    tabs: [
      {
        target: { tab: "access", sub: "controlplane" },
        label: "Control Plane",
        terms: ["remote access", "controlplane", "tailscale"],
      },
      {
        target: { tab: "access", sub: "webaccess" },
        label: "Web Access",
        terms: ["browser access", "webaccess"],
      },
    ],
  },
  {
    id: "machines",
    label: "Git & Machines",
    group: "Security & data",
    icon: <GitBranch {...I} />,
    description: "Where code work happens: branches, worktrees and other computers.",
    tabs: [
      {
        target: { tab: "integrations", sub: "git" },
        label: "Git",
        terms: ["worktree", "repository", "branch"],
      },
      {
        target: { tab: "integrations", sub: "gpu" },
        label: "GPU Machines",
        terms: ["gpu", "ssh", "cuda", "lambda", "cloud gpu", "render"],
      },
    ],
  },
  {
    id: "data",
    label: "Storage & Data",
    group: "Security & data",
    icon: <HardDrive {...I} />,
    description: "Disk use, separate profiles and moving in from other apps.",
    tabs: [
      {
        target: { tab: "storage" },
        label: "Storage",
        terms: ["disk", "disk space", "space", "cache", "clear cache", "database", "backups"],
      },
      {
        target: { tab: "profiles" },
        label: "Profiles",
        terms: ["profile", "switch profile", "export profile"],
      },
      {
        target: { tab: "import" },
        label: "Import",
        terms: [
          "hermes",
          "hermes agent",
          "openclaw",
          "claude code",
          "cursor",
          "migrate",
          "migration",
          "move from",
        ],
      },
    ],
  },
  {
    id: "usage",
    label: "Usage & Diagnostics",
    group: "About",
    icon: <BarChart3 {...I} />,
    description: "What CoWork OS has done, what it cost and what went wrong.",
    tabs: [
      {
        target: { tab: "insights" },
        label: "Usage Insights",
        terms: ["analytics", "metrics", "cost", "tokens", "claude code usage", "codex usage"],
      },
      {
        target: { tab: "traces" },
        label: "Trace Debugger",
        terms: ["traces", "sessions", "debugger"],
      },
      {
        target: { tab: "pulse" },
        label: "CoWork OS Pulse",
        terms: ["anonymous telemetry", "usage telemetry", "privacy analytics"],
      },
    ],
  },
  {
    id: "updates",
    label: "About & Updates",
    group: "About",
    icon: <RefreshCw {...I} />,
    description: "This version of CoWork OS and how it updates.",
    tabs: [
      {
        target: { tab: "updates" },
        label: "About & Updates",
        terms: ["update", "release notes", "version"],
      },
    ],
  },
];

export const settingsTargetKey = (target: SettingsTarget): string =>
  target.sub ? `${target.tab}:${target.sub}` : target.tab;

const PAGE_TAB_BY_KEY = new Map(
  SETTINGS_PAGES.flatMap((page) =>
    page.tabs.map((tab) => [settingsTargetKey(tab.target), { page, tab }] as const),
  ),
);

/** The page and tab a target belongs to; undefined for a target no page lists. */
export function findSettingsPage(
  target: SettingsTarget,
): { page: SettingsPage; tab: SettingsPageTab } | undefined {
  return PAGE_TAB_BY_KEY.get(settingsTargetKey(target));
}

/** Tab names other parts of the app and older links use for a place that is now a part of one. */
const ALIASES: Partial<Record<SettingsTab, SettingsTarget>> = {
  tray: { tab: "general" },
  llm: { tab: "aimodels", sub: "llm" },
  claudecode: { tab: "aimodels", sub: "claude" },
  agents: { tab: "aimodels", sub: "agents" },
  image: { tab: "aimodels", sub: "image" },
  search: { tab: "aimodels", sub: "search" },
  aimodels: { tab: "aimodels", sub: "llm" },
  teams: { tab: "morechannels", sub: "teams" },
  morechannels: { tab: "morechannels", sub: "teams" },
  integrations: { tab: "integrations", sub: "connectors" },
  connectors: { tab: "integrations", sub: "connectors" },
  git: { tab: "integrations", sub: "git" },
  identity: { tab: "integrations", sub: "identity" },
  automations: { tab: "automations", sub: "routines" },
  routines: { tab: "automations", sub: "routines" },
  queue: { tab: "automations", sub: "queue" },
  subconscious: { tab: "automations", sub: "subconscious" },
  scheduled: { tab: "automations", sub: "scheduled" },
  hooks: { tab: "automations", sub: "hooks" },
  triggers: { tab: "automations", sub: "triggers" },
  skills: { tab: "skills", sub: "custom" },
  skillhub: { tab: "skills", sub: "store" },
  access: { tab: "access", sub: "controlplane" },
  controlplane: { tab: "access", sub: "controlplane" },
  webaccess: { tab: "access", sub: "webaccess" },
};

/** Where a tab name leads. Names no page knows open General. */
export function resolveSettingsTarget(tab: SettingsTab, sub?: SettingsSubTab): SettingsTarget {
  if (sub && PAGE_TAB_BY_KEY.has(settingsTargetKey({ tab, sub }))) return { tab, sub };
  const target = ALIASES[tab] ?? { tab };
  return PAGE_TAB_BY_KEY.has(settingsTargetKey(target)) ? target : { tab: "general" };
}
