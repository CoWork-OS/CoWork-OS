import { NATIVE_INTEGRATIONS, type NativeIntegrationKey } from "../native-integration-catalog";
import type { SettingsTarget } from "./settings-pages";

/**
 * Single settings the settings search can open, page by page. The pages and tabs themselves are
 * in settings-pages.tsx; this list holds what is on them. The test next to it reads the panels'
 * source and fails when a label here is no longer on its page.
 */

export interface SettingsSearchEntry {
  /** What the person sees as the setting's name, exactly as the page shows it. */
  title: string;
  /** Other words for it: synonyms and the words people use when they don't know its name. */
  keywords?: readonly string[];
  target: SettingsTarget;
  /** Visible text on the page to scroll to, when it differs from the title. */
  anchor?: string;
  /** The button inside the page that shows the setting, such as one of Memory's own tabs. */
  innerTab?: string;
  /** Only the Mac app has this setting. */
  macOnly?: boolean;
}

/** The entries of one place in Settings. */
const at = (
  target: SettingsTarget,
  entries: readonly Omit<SettingsSearchEntry, "target">[],
): SettingsSearchEntry[] => entries.map((entry) => ({ ...entry, target }));

const INTEGRATION_KEYWORDS: Partial<Record<NativeIntegrationKey, readonly string[]>> = {
  notion: ["notes", "wiki"],
  sharepoint: ["microsoft 365", "office 365"],
  onedrive: ["microsoft 365", "cloud storage"],
  googleworkspace: ["google workspace", "google drive", "google calendar", "email"],
  agentmail: ["agent inbox", "email"],
  box: ["cloud storage"],
  dropbox: ["cloud storage"],
  "teams-meetings": ["microsoft teams", "meeting notes"],
  "meeting-recorder": ["record a call", "transcription", "meeting notes"],
  pact: ["business agent"],
};

export const SETTINGS_SEARCH_INDEX: readonly SettingsSearchEntry[] = [
  ...at({ tab: "general" }, [
    {
      title: "Enter while the agent works",
      keywords: ["steer", "queue", "follow-up", "send message", "enter key"],
    },
    { title: "Composer predictions", keywords: ["suggested reply", "autocomplete", "tab key"] },
    {
      title: "Code editor",
      keywords: ["vs code", "cursor", "zed", "sublime", "jetbrains", "xcode", "ide", "open in"],
    },
    { title: "Command output", keywords: ["terminal", "compact", "shell"] },
    {
      title: "Open new files when a turn finishes",
      keywords: ["auto open", "documents", "preview"],
    },
    { title: "Show cost receipt", keywords: ["price", "spend", "tokens"] },
    { title: "Show sub-agent stats", keywords: ["subagents", "tokens", "time"] },
    { title: "Fuller Today list", keywords: ["today feed", "home"] },
    { title: "Morning suggestions", keywords: ["daily", "prepare my day", "today"] },
    { title: "Show research vault", keywords: ["home widgets", "wiki"] },
    { title: "Show next actions", keywords: ["home widgets"] },
    {
      title: "Show menu bar icon",
      keywords: ["tray", "status bar"],
      macOnly: true,
    },
    {
      title: "Show Dock icon",
      keywords: ["hide from dock"],
      macOnly: true,
    },
    {
      title: "Start with window closed",
      keywords: ["start minimized", "startup", "launch", "login"],
    },
    {
      title: "Close button hides, does not quit",
      keywords: ["close window", "keep running", "background"],
    },
    { title: "Ask before quitting while tasks run", keywords: ["confirm quit", "exit"] },
    {
      title: "Keep the computer awake while tasks run",
      keywords: ["prevent sleep", "caffeinate", "stay awake"],
    },
    { title: "Setup wizard", keywords: ["onboarding", "start over", "first run"] },
    { title: "Developer logging", keywords: ["logs", "debug", "diagnostics"] },
  ]),
  ...at({ tab: "appearance" }, [
    { title: "Color mode", keywords: ["dark mode", "light mode", "system theme", "night"] },
    { title: "Visual style", keywords: ["theme", "calm", "modern"] },
    { title: "Accent color", keywords: ["highlight color", "brand color"] },
    { title: "Interface font", keywords: ["typography", "font size", "text size", "bigger text"] },
    { title: "Monospace font", keywords: ["code font", "font size", "terminal font"] },
    { title: "Word wrap", keywords: ["wrap long lines", "code blocks"] },
    { title: "Interface density", keywords: ["compact mode", "spacing", "power", "focused"] },
    {
      title: "Transparency effects",
      keywords: ["blur", "vibrancy", "translucent"],
      macOnly: true,
    },
  ]),
  ...at({ tab: "notifications" }, [
    { title: "Banner notifications", keywords: ["alerts", "desktop notifications", "mute"] },
    { title: "When a task finishes", keywords: ["done", "completed", "alert"] },
    { title: "Approval alerts", keywords: ["permission request", "notify"] },
    { title: "Question alerts", keywords: ["agent asks", "notify"] },
    { title: "Approval saved notifications", keywords: ["remembered approval"] },
    { title: "Alert sound", keywords: ["mute", "silent", "chime", "noise"] },
  ]),
  ...at({ tab: "shortcuts" }, [
    {
      title: "Capture the window in front with ⌘⇧2",
      keywords: ["screenshot", "global shortcut", "hotkey"],
      macOnly: true,
    },
    {
      title: "Dictate into any app with ⌃⇧Space",
      keywords: ["dictation", "voice typing", "global shortcut", "hotkey"],
      macOnly: true,
    },
    {
      title: "Start or steer a session by voice with ⌃⇧Return",
      keywords: ["voice command", "global shortcut", "hotkey"],
      macOnly: true,
    },
  ]),

  ...at({ tab: "voice" }, [
    { title: "Text-to-Speech Provider", keywords: ["tts", "read aloud", "elevenlabs", "azure"] },
    {
      title: "Speech-to-Text Provider",
      keywords: ["stt", "dictation", "whisper", "transcription"],
    },
    {
      title: "Phone Calls (ElevenLabs Agents)",
      keywords: ["outbound call", "phone number", "agent id"],
    },
    { title: "Voice Input Mode", keywords: ["push to talk", "voice activity", "hands-free"] },
    { title: "Volume", keywords: ["loudness", "louder"], anchor: "Voice Settings" },
    {
      title: "Speech Rate",
      keywords: ["speaking speed", "faster", "slower"],
      anchor: "Voice Settings",
    },
    { title: "Voice language", keywords: ["speech language", "accent"], anchor: "Language" },
    { title: "Vocabulary", keywords: ["custom words", "names", "jargon", "spelling"] },
    {
      title: "Live session",
      keywords: ["talk to cowork", "realtime voice", "voice agent", "screen sharing"],
      macOnly: true,
    },
    {
      title: "Spending per session ($)",
      keywords: ["live session limit", "voice cost", "budget"],
      anchor: "Live session",
      macOnly: true,
    },
  ]),

  ...at({ tab: "aimodels", sub: "llm" }, [
    {
      title: "Profile-Based Routing",
      keywords: ["strong model", "cheap model", "planning model", "verification model"],
    },
    {
      title: "Automated Tasks Model",
      keywords: ["background model", "scheduled task model"],
      anchor: "Profile-Based Routing",
    },
    {
      title: "Continue sessions after a usage limit resets",
      keywords: ["plan limit", "quota", "rate limit", "resume", "chatgpt limit"],
    },
    {
      title: "Provider Failover",
      keywords: ["backup provider", "fallback model", "outage", "retry"],
    },
    {
      title: "Refresh model prices and context limits daily",
      keywords: ["pricing", "cost estimates", "context window", "models.dev"],
    },
    {
      title: "Ollama Server URL",
      keywords: ["localhost", "11434", "local model server"],
      anchor: "Model Access",
    },
  ]),
  ...at({ tab: "aimodels", sub: "claude" }, [
    {
      title: "Turn on Claude Code",
      keywords: ["enable", "disable", "sign in", "sign out", "switch account"],
      anchor: "What CoWork OS reads, asks and refuses",
    },
  ]),
  ...at({ tab: "aimodels", sub: "agents" }, [
    {
      title: "Add an agent",
      keywords: [
        "coding agent",
        "external agent",
        "installed agent",
        "codex",
        "factory droid",
        "copilot cli",
        "cursor",
        "grok build",
        "kiro",
      ],
    },
    { title: "More agents", keywords: ["agent registry", "gemini cli", "goose", "cline", "acp"] },
  ]),
  ...at({ tab: "aimodels", sub: "image" }, [
    { title: "Image Provider", keywords: ["picture generator", "dall-e", "gemini", "openrouter"] },
    {
      title: "Image fallback provider",
      keywords: ["backup image model"],
      anchor: "Fallback provider",
    },
  ]),
  ...at({ tab: "aimodels", sub: "video" }, [
    { title: "Video Provider", keywords: ["veo", "gemini", "local video model"] },
    {
      title: "Default aspect ratio",
      keywords: ["landscape", "portrait", "square", "16:9", "vertical video"],
    },
    {
      title: "Video fallback provider",
      keywords: ["backup video model"],
      anchor: "Fallback provider",
    },
  ]),
  ...at({ tab: "aimodels", sub: "search" }, [
    {
      title: "Configure Search Providers",
      keywords: ["brave", "serpapi", "searxng", "google search", "api key"],
    },
    {
      title: "Fallback search provider",
      keywords: ["primary provider", "backup search"],
      anchor: "Configure Search Providers",
    },
  ]),
  ...at({ tab: "jev" }, [
    { title: "Enable Jev decision support", keywords: ["turn on jev"] },
    {
      title: "Use Jev for automatic agent-team selection",
      keywords: ["multitask", "collab", "agent roles"],
    },
    { title: "Contextual tool review", keywords: ["harness", "observe", "tool approval"] },
  ]),

  ...at({ tab: "personality" }, [
    { title: "Assistant Name", keywords: ["rename the assistant", "what it is called"] },
    { title: "Your Name", keywords: ["what it calls me", "nickname"] },
    {
      title: "Trait Mixer",
      keywords: ["personality sliders", "warmth", "humor"],
      innerTab: "Personality",
    },
    {
      title: "About the user",
      keywords: ["custom instructions", "about me", "my job"],
      innerTab: "Instructions",
    },
    {
      title: "Response guidance",
      keywords: ["custom instructions", "how to respond"],
      innerTab: "Instructions",
    },
    { title: "Behavioral Rules", keywords: ["always", "never"], innerTab: "Instructions" },
    { title: "Emoji Usage", keywords: ["emojis", "emoticons"], innerTab: "Style" },
    {
      title: "Response Length",
      keywords: ["short answers", "verbose", "concise", "detail"],
      innerTab: "Style",
    },
    {
      title: "Use my taste in design work",
      keywords: ["design style", "reference images", "moodboard"],
      innerTab: "Taste",
    },
    { title: "SOUL Document", keywords: ["soul.md", "persona file"], innerTab: "Advanced" },
    {
      title: "Import and export personality",
      keywords: ["json", "soul.md", "backup"],
      anchor: "Import / Export",
      innerTab: "Advanced",
    },
  ]),

  ...at({ tab: "memory" }, [
    {
      title: "What CoWork OS knows",
      keywords: ["saved facts", "forget", "delete a memory", "edit a memory"],
    },
    { title: "Use memory", keywords: ["turn off memory", "remember"], innerTab: "Settings" },
    {
      title: "Learn from chats",
      keywords: ["auto capture", "save automatically"],
      innerTab: "Settings",
    },
    {
      title: "Strict privacy",
      keywords: ["private memories", "sensitive data"],
      innerTab: "Settings",
    },
    {
      title: "Keep history for",
      keywords: ["memory retention", "days", "delete old memories"],
      innerTab: "Settings",
    },
    {
      title: "Clear this workspace's memory",
      keywords: ["erase", "wipe", "reset memory"],
      innerTab: "Settings",
    },
    {
      title: "Memory folder",
      keywords: ["markdown notes", "sync memory", "team memory", "dreaming"],
      innerTab: "Settings",
    },
    {
      title: "Linked memory",
      keywords: ["obsidian", "gbrain", "external memory", "git repository"],
      innerTab: "Settings",
    },
    {
      title: "Import memory",
      keywords: ["chatgpt export", "another assistant"],
      anchor: "From another assistant",
      innerTab: "Settings",
    },
    {
      title: "Session recovery",
      keywords: ["compaction", "checkpoints", "context recall"],
      anchor: "Advanced",
      innerTab: "Settings",
    },
    { title: "Workspace kit", keywords: [".cowork folder", "kit preset"], innerTab: "Settings" },
    { title: "Game brief", keywords: ["game design"], innerTab: "Settings" },
  ]),

  ...NATIVE_INTEGRATIONS.map(({ key, name }) => ({
    title: name,
    keywords: INTEGRATION_KEYWORDS[key],
    target: { tab: "integrations", sub: "connectors" } as const,
  })),
  ...at({ tab: "integrations", sub: "connectors" }, [
    {
      title: "Emergency pause for external writes",
      keywords: ["kill switch", "stop all writes", "block changes", "freeze"],
      anchor: "Pause writes",
    },
    {
      title: "Custom connector",
      keywords: ["add my own", "stdio command"],
      anchor: "+ Custom connector",
    },
  ]),
  ...at({ tab: "mcp" }, [
    { title: "Browse Registry", keywords: ["install a server", "mcp catalog"] },
    { title: "Secure Tunnels", keywords: ["relay", "remote mcp", "expose local tools"] },
    {
      title: "Auto-connect to enabled servers on startup",
      keywords: ["start automatically", "reconnect"],
      innerTab: "Settings",
    },
  ]),
  ...at({ tab: "skills", sub: "custom" }, [
    {
      title: "Suggest skills from my work",
      keywords: ["learn from corrections", "skill drafts", "save as a skill", "repeated tasks"],
    },
    { title: "External Skill Directories", keywords: ["shared skills folder", "skill path"] },
  ]),
  ...at({ tab: "skills", sub: "store" }, [
    { title: "ClawHub", keywords: ["community skills", "third-party skills"] },
    {
      title: "Import External Skill",
      keywords: ["skill.md", "github skill", "install from url"],
      anchor: "CoWork OS Registry",
    },
  ]),
  ...at({ tab: "tools" }, [
    { title: "Shell Commands", keywords: ["terminal", "bash", "command line"] },
    {
      title: "Auto-approve safe commands",
      keywords: ["run without asking", "fewer prompts"],
      anchor: "Shell Commands",
    },
    {
      title: "Command timeout",
      keywords: ["run_command", "time limit"],
      anchor: "Shell Commands",
    },
    { title: "Browser Automation", keywords: ["web pages", "playwright"] },
    {
      title: "Native desktop control",
      keywords: ["background control", "mouse", "keyboard", "visible control"],
      anchor: "Computer Use",
    },
    {
      title: "Always allowed apps",
      keywords: ["computer use apps", "allow list"],
      anchor: "Computer Use",
    },
    {
      title: "Tool priority",
      keywords: ["prefer tools", "high", "low"],
      anchor: "About Tool Priority",
    },
    {
      title: "Turn on Chronicle (Research Preview)",
      keywords: ["screen history", "screen recall", "screenshots"],
    },
    {
      title: "Never capture these apps",
      keywords: ["exclude apps", "screen privacy", "blocklist"],
    },
    {
      title: "Screen Recording",
      keywords: ["macos permission", "accessibility", "privacy settings"],
      macOnly: true,
    },
    { title: "Android phone", keywords: ["emulator", "mobile device"] },
    { title: "Cua Space", keywords: ["sandbox computer", "remote desktop"] },
  ]),
  ...at({ tab: "extensions" }, [
    { title: "Webhook Tunnel", keywords: ["ngrok", "localtunnel", "public url"] },
  ]),

  ...at({ tab: "browser" }, [
    { title: "Search engine", keywords: ["google", "bing", "duckduckgo", "brave", "kagi"] },
    { title: "Restore tabs", keywords: ["reopen tabs"] },
    {
      title: "Open links from conversations in the in-app browser",
      keywords: ["default browser", "system browser", "external links"],
    },
    {
      title: "Identify CoWork OS as an agent",
      keywords: ["user agent", "web bot auth", "signed requests"],
    },
    { title: "Save your downloads to", keywords: ["download folder", "download location"] },
    { title: "File uploads by CoWork OS", keywords: ["attach files", "allow uploads"] },
    {
      title: "What CoWork OS may do on each site",
      keywords: ["block a website", "allowed sites", "site rules"],
    },
    { title: "Developer mode", keywords: ["devtools", "inspect element", "page scripts"] },
    { title: "Browser engine", keywords: ["native tabs", "webview"] },
    { title: "Camofox", keywords: ["firefox", "fingerprint spoofing"] },
    {
      title: "Record browsing history",
      keywords: ["private browsing", "incognito", "clear history"],
    },
    {
      title: "Site permissions",
      keywords: ["camera", "microphone", "location", "clipboard"],
    },
    {
      title: "Import from another browser",
      keywords: ["chrome", "safari", "passwords", "cookies", "autofill"],
    },
    {
      title: "Browsing data",
      keywords: ["clear cache", "clear cookies", "sign out of all sites"],
    },
  ]),

  ...at({ tab: "integrations", sub: "identity" }, [
    {
      title: "Manual search and link",
      keywords: ["match contacts", "merge people", "same person"],
    },
  ]),

  ...at({ tab: "automations", sub: "routines" }, [
    {
      title: "Routine triggers",
      keywords: ["schedule", "api", "github event", "channel event", "mailbox event"],
      anchor: "New Routine",
    },
    {
      title: "Routine approval policy",
      keywords: ["run unattended", "connector policy"],
      anchor: "New Routine",
    },
  ]),
  ...at({ tab: "automations", sub: "scheduled" }, [
    {
      title: "Send results to a messaging channel",
      keywords: ["delivery", "notify me", "slack", "telegram"],
      anchor: "New Scheduled Task",
    },
  ]),
  ...at({ tab: "automations", sub: "triggers" }, [
    { title: "Event gate", keywords: ["filter events", "policies", "ignore messages"] },
  ]),
  ...at({ tab: "automations", sub: "hooks" }, [
    {
      title: "Enable Webhooks",
      keywords: ["webhook server", "authentication token", "endpoint", "http"],
    },
    { title: "Gmail Pub/Sub", keywords: ["email trigger", "google cloud", "watch inbox"] },
    { title: "Resend Inbound Webhook", keywords: ["inbound email", "signing secret"] },
  ]),
  ...at({ tab: "automations", sub: "queue" }, [
    {
      title: "Maximum concurrent tasks",
      keywords: ["parallel tasks", "how many at once", "simultaneous"],
      anchor: "Maximum concurrent tasks:",
    },
    {
      title: "Watchdog timeout",
      keywords: ["task time limit", "hung task", "hours"],
      anchor: "Watchdog timeout:",
    },
    {
      title: "Progress Watchdog",
      keywords: ["watch running tasks", "cancel drifting tasks"],
    },
  ]),
  ...at({ tab: "automations", sub: "subconscious" }, [
    { title: "Enable Workflow Intelligence", keywords: ["background thinking", "proactive"] },
    {
      title: "Auto-create after trusted patterns",
      keywords: ["create tasks automatically"],
    },
    { title: "Autonomy mode", keywords: ["independence", "ask first"] },
  ]),

  ...at({ tab: "system" }, [
    {
      title: "Approval experience",
      keywords: ["fewer prompts", "stop asking", "confirmations"],
    },
    {
      title: "New task access",
      keywords: ["full access", "default access", "sandbox", "ask for approval"],
    },
    {
      title: "Legacy fallback mode (advanced)",
      keywords: ["permission mode", "bypass permissions", "accept edits", "plan mode"],
    },
    { title: "Custom access profiles", keywords: ["permission profile", "narrow access"] },
    { title: "Profile rules", keywords: ["allow rule", "deny rule", "permission rules"] },
    { title: "Workspace-local rules", keywords: ["project rules", "always allow"] },
    { title: "Recurring approvals", keywords: ["standing approval", "revoke", "remembered"] },
    { title: "File deletion", keywords: ["delete files", "remove files", "rm"] },
    { title: "Lifecycle hooks", keywords: ["pre tool hook", "post tool hook", "hooks.json"] },
  ]),
  ...at({ tab: "guardrails" }, [
    { title: "Token Budget", keywords: ["max tokens", "token limit"] },
    {
      title: "Cost Budget",
      keywords: ["spending limit", "max cost per task", "money", "price cap"],
    },
    { title: "Iteration Limit", keywords: ["max steps", "infinite loop"] },
    {
      title: "Execution Continuation",
      keywords: ["auto continue", "keep going", "loop detection", "compaction"],
    },
    { title: "Lifetime Turn Cap", keywords: ["max turns"] },
    {
      title: "Dangerous Command Blocking",
      keywords: ["blocked commands", "sudo", "rm -rf", "blocklist"],
    },
    {
      title: "Auto-Approve Trusted Commands",
      keywords: ["allowlist", "trusted patterns", "run without asking"],
    },
    { title: "File Size Limit", keywords: ["max file size", "large files"] },
    {
      title: "Web Search Policy",
      keywords: ["max searches", "cached", "allowed domains", "blocked domains"],
    },
    { title: "Network Domain Allowlist", keywords: ["allowed websites", "block internet"] },
    { title: "Adaptive Style", keywords: ["learn my style", "reset learned style"] },
    { title: "SPACE sandbox", keywords: ["remote linux", "isolated environment"] },
  ]),
  ...at({ tab: "secrets" }, [
    { title: "Add a secret", keywords: ["store a key", "save a password"] },
    { title: "1Password", keywords: ["op://", "service account token"] },
    { title: "Bitwarden Secrets Manager", keywords: ["bws", "machine account"] },
    { title: "Bitwarden", keywords: ["bw", "master password", "unlock"] },
  ]),
  ...at({ tab: "policies" }, [
    {
      title: "Plugin Pack Policies",
      keywords: ["blocked packs", "required packs", "allowed packs"],
    },
    { title: "Blocked Connectors", keywords: ["disable connectors", "company policy"] },
    { title: "Max Concurrent Agents", keywords: ["agent limit"] },
    {
      title: "Agent Security Runtime",
      keywords: ["scheduled scans", "inspection", "rule profile"],
    },
    { title: "Shell Sandbox & Network", keywords: ["os sandbox", "policies.json"] },
    { title: "Installation Permissions", keywords: ["allow installs", "git", "custom packs"] },
  ]),

  ...at({ tab: "access", sub: "controlplane" }, [
    {
      title: "Enable Control Plane",
      keywords: ["start server", "websocket gateway", "remote management"],
    },
    {
      title: "Allow LAN Connections",
      keywords: ["local network", "wifi", "other devices"],
      anchor: "Enable Control Plane",
    },
    {
      title: "Operator Token",
      keywords: ["regenerate token", "access token", "pair a device"],
      anchor: "Enable Control Plane",
    },
    {
      title: "Remote Gateway",
      keywords: ["connect to another computer", "gateway url", "ssh tunnel"],
    },
  ]),
  ...at({ tab: "access", sub: "webaccess" }, [
    { title: "Enable Web Access", keywords: ["use in chrome", "port", "access url"] },
    {
      title: "Full app in the browser",
      keywords: ["sign-in link", "pairing code", "public https address"],
      anchor: "Enable Web Access",
    },
  ]),

  ...at({ tab: "integrations", sub: "git" }, [
    { title: "Enable Worktree Isolation", keywords: ["separate branch", "parallel work"] },
    { title: "Auto-Commit on Completion", keywords: ["commit automatically"] },
    { title: "Auto-Cleanup After Merge", keywords: ["delete worktree", "delete branch"] },
    { title: "Branch Prefix", keywords: ["branch name"] },
    { title: "Commit Message Prefix" },
  ]),

  ...at({ tab: "storage" }, [
    { title: "Cache", keywords: ["free up space", "clear cache", "temporary files"] },
    { title: "Backups", keywords: ["database copies", "restore"], anchor: "Show folder" },
    {
      title: "Archive sessions with no activity",
      keywords: ["old sessions", "auto archive", "clean up"],
    },
    {
      title: "Delete archived sessions for good",
      keywords: ["old sessions", "auto delete", "retention"],
    },
  ]),
  ...at({ tab: "profiles" }, [
    { title: "Create profile", keywords: ["second account", "work and personal"] },
    { title: "Import profile", keywords: ["move to a new computer", "restore"] },
  ]),

  ...at({ tab: "insights" }, [
    { title: "Token & Runtime", keywords: ["spend", "tokens used", "tool calls", "llm calls"] },
  ]),
  ...at({ tab: "pulse" }, [
    { title: "Opt in to Pulse", keywords: ["telemetry", "usage data", "tracking", "opt out"] },
    {
      title: "Status and control",
      keywords: ["installation id", "delete my data"],
    },
  ]),

  ...at({ tab: "updates" }, [
    { title: "Current Version", keywords: ["version number", "build"] },
    { title: "Check for Updates", keywords: ["upgrade", "new version", "latest"] },
    {
      title: "Automatically download updates",
      keywords: ["automatic updates", "auto update"],
      anchor: "Check for Updates",
    },
  ]),
];
