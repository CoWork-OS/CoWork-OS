import type { TypographyProps } from "./TypographySettings";
import { ConnectorWritePause } from "./ConnectorWritePause";
import type {
  BrowserProviderAuthApi,
  BrowserProviderSignIn,
} from "../../shared/host-api/provider-sign-in";
import { hasHostMethods } from "../host/browser-capabilities";
import { settingsAiCopy } from "../i18n/settings/ai";
import { settingsCommonCopy } from "../i18n/settings/common";
import { settingsLlmCopy } from "../i18n/settings/llm";
import { settingsLlmProvidersCopy } from "../i18n/settings/llm-providers";
import { settingsMoaCopy } from "../i18n/settings/moa";
import { settingsLocalAiCopy } from "../i18n/settings/local-ai";
import { settingsAwsCopy } from "../i18n/settings/aws";
import { settingsRoutingCopy } from "../i18n/settings/routing";
import { settingsSystemSecurityCopy } from "../i18n/settings/system-security";
import { settingsChannelsCopy } from "../i18n/settings/channels";
import { settingsProviderHeadingsCopy } from "../i18n/settings/provider-headings";
import {
  appearanceSectionLabels,
  translate,
  type SettingsNavigationGroup,
  type SettingsNavigationTab,
} from "../i18n/catalog";
import { getLanguage } from "../i18n";
import { renderRichTemplate } from "../i18n/renderRichTemplate";
import { useLanguage } from "../i18n/useLanguage";
import { useTranslation } from "../i18n/useTranslation";
import {
  AUTOMATION_SUBTAB_METHOD_REQUIREMENTS,
  AutomationSubtabNavigation,
  getInitialAutomationSubtab,
  type AutomationSettingsSubTab,
} from "./AutomationSubtabNavigation";
import {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useDeferredValue,
  useRef,
  lazy,
  memo,
  Suspense,
  type ComponentType,
  type ReactNode,
  type SetStateAction,
} from "react";
import { recommendChatGPTModelForPlan } from "../../shared/chatgpt-plan";
import type { AddToolsRoute, AddToolsSelection } from "./AddToolsPanel";
import type { AutomationOwner } from "./automation-library";
import type { MemorySettingsLinkTab } from "./memory/MemorySettingsTab";
import {
  Bot,
  Sparkles,
  Sun,
  User,
  Mic,
  Layers,
  Search,
  MessageCircle,
  Send,
  Hash,
  UsersRound,
  MoreHorizontal,
  Shield,
  Brain,
  GitBranch,
  Wrench,
  Store,
  LayoutGrid,
  Zap,
  Monitor,
  Puzzle,
  BarChart3,
  Lightbulb,
  RefreshCw,
  MessageSquare,
  Image as ImageIcon,
  Smile,
  ShieldCheck as ShieldCheckIcon,
  MessagesSquare,
  Mail,
  Square,
  CircleDot,
  Cloud,
  Star,
  Globe,
  Hexagon,
  ChevronDown,
  Building2,
  HeartPulse,
  Film,
  Download,
  HardDrive,
  KeyRound,
  Trash2,
} from "lucide-react";
import {
  LLMSettingsData,
  ThemeMode,
  VisualTheme,
  AccentColor,
  UiDensity,
  CommandOutputStyle,
  type LLMProviderType,
  type JevDecisionProvider,
  type JevToolReviewMode,
  type LLMRoutingRuntimeState,
  type CustomProviderConfig,
  type AzureReasoningEffort,
  type OpenAIReasoningEffort,
  type LLMTextVerbosity,
  type LLMProviderFallbackConfig,
  type MoaModelSlot,
  type MoaPreset,
  type RunningSendMode,
} from "../../shared/types";
import {
  CUSTOM_PROVIDER_MAP,
  GEMINI_DEFAULT_MODEL,
  GEMINI_NEON_MODEL,
  getBundledModelInfo,
  QWEN4_MAX_MODEL,
  OPENROUTER_DEFAULT_MODEL_ID,
  GPT_6_FIXED_EFFORT_MODELS,
  GPT_6_3_ASTRA_MODEL,
  isGpt6FixedEffortModel,
} from "../../shared/llm-provider-catalog";
import { currentGroqModel, GROQ_DEFAULT_MODEL, selectGroqModel } from "../../shared/groq-models";
import { KIMI_DEFAULT_MODEL } from "../../shared/kimi-models";
import {
  getModelAccessDescriptor,
  isFeaturedProvider,
  MODEL_ACCESS_GROUP_LABELS,
  MODEL_ACCESS_GROUP_ORDER,
  type ModelAccessGroup,
  type ModelAccessKind,
} from "../../shared/model-access";
import { getLlmModelReasoningEfforts } from "../../shared/llm-model-selection";
import { secretFieldInputType } from "../../shared/secret-references";
import { LLMProviderIcon } from "./llm-provider-icons";
import { RetiredGroqModelNotice } from "./RetiredGroqModelNotice";
import { ipcErrorMessage } from "../utils/ipc-error-message";
import { providerBaseUrlProblem } from "../utils/provider-base-url";
import {
  buildClaudeCredentialInput,
  claudeKeyNotice,
  resolveOpenAIReasoningEffort,
  resolveOpenAITextVerbosity,
  resolveOpenRouterSignIn,
  selectClaudeModelKey,
} from "./settings-llm-helpers";
import "./settings.css";

function lazySettingsPanel<T extends ComponentType<Any>>(
  loader: () => Promise<Any>,
  exportName: string,
) {
  return lazy(async () => ({ default: (await loader())[exportName] as T }));
}

const TelegramSettings = lazySettingsPanel(() => import("./TelegramSettings"), "TelegramSettings");
const DiscordSettings = lazySettingsPanel(() => import("./DiscordSettings"), "DiscordSettings");
const SlackSettings = lazySettingsPanel(() => import("./SlackSettings"), "SlackSettings");
const WhatsAppSettings = lazySettingsPanel(() => import("./WhatsAppSettings"), "WhatsAppSettings");
const ImessageSettings = lazySettingsPanel(() => import("./ImessageSettings"), "ImessageSettings");
const SignalSettings = lazySettingsPanel(() => import("./SignalSettings"), "SignalSettings");
const MattermostSettings = lazySettingsPanel(
  () => import("./MattermostSettings"),
  "MattermostSettings",
);
const MatrixSettings = lazySettingsPanel(() => import("./MatrixSettings"), "MatrixSettings");
const LineSettings = lazySettingsPanel(() => import("./LineSettings"), "LineSettings");
const BlueBubblesSettings = lazySettingsPanel(
  () => import("./BlueBubblesSettings"),
  "BlueBubblesSettings",
);
const EmailSettings = lazySettingsPanel(() => import("./EmailSettings"), "EmailSettings");
const TeamsSettings = lazySettingsPanel(() => import("./TeamsSettings"), "TeamsSettings");
const GoogleChatSettings = lazySettingsPanel(
  () => import("./GoogleChatSettings"),
  "GoogleChatSettings",
);
const FeishuSettings = lazySettingsPanel(() => import("./FeishuSettings"), "FeishuSettings");
const WeComSettings = lazySettingsPanel(() => import("./WeComSettings"), "WeComSettings");
const WhatsAppCloudSettings = lazySettingsPanel(
  () => import("./WhatsAppCloudSettings"),
  "WhatsAppCloudSettings",
);
const TwilioSmsSettings = lazySettingsPanel(
  () => import("./TwilioSmsSettings"),
  "TwilioSmsSettings",
);
const SearchSettings = lazySettingsPanel(() => import("./SearchSettings"), "SearchSettings");
const UpdateSettings = lazySettingsPanel(() => import("./UpdateSettings"), "UpdateSettings");
const GuardrailSettings = lazySettingsPanel(
  () => import("./GuardrailSettings"),
  "GuardrailSettings",
);
const PermissionSettingsPanel = lazySettingsPanel(
  () => import("./PermissionSettingsPanel"),
  "PermissionSettingsPanel",
);
const AppearanceSettings = lazySettingsPanel(
  () => import("./AppearanceSettings"),
  "AppearanceSettings",
);
const QueueSettings = lazySettingsPanel(() => import("./QueueSettings"), "QueueSettings");
const SkillsSettings = lazySettingsPanel(() => import("./SkillsSettings"), "SkillsSettings");
const SkillHubBrowser = lazySettingsPanel(() => import("./SkillHubBrowser"), "SkillHubBrowser");
const MCPSettings = lazySettingsPanel(() => import("./MCPSettings"), "MCPSettings");
const ConnectorsSettings = lazySettingsPanel(
  () => import("./ConnectorsSettings"),
  "ConnectorsSettings",
);
const BuiltinToolsSettings = lazySettingsPanel(
  () => import("./BuiltinToolsSettings"),
  "BuiltinToolsSettings",
);
const ChronicleSettingsCard = lazySettingsPanel(
  () => import("./ChronicleSettings"),
  "ChronicleSettingsCard",
);
const ComputerUseSettings = lazySettingsPanel(
  () => import("./ComputerUseSettings"),
  "ComputerUseSettings",
);
const TraySettings = lazySettingsPanel(() => import("./TraySettings"), "TraySettings");
const ScheduledTasksSettings = lazySettingsPanel(
  () => import("./ScheduledTasksSettings"),
  "ScheduledTasksSettings",
);
const HooksSettings = lazySettingsPanel(() => import("./HooksSettings"), "HooksSettings");
const ControlPlaneSettings = lazySettingsPanel(
  () => import("./ControlPlaneSettings"),
  "ControlPlaneSettings",
);
const PersonalitySettings = lazySettingsPanel(
  () => import("./PersonalitySettings"),
  "PersonalitySettings",
);
const ExtensionsSettings = lazySettingsPanel(
  () => import("./ExtensionsSettings"),
  "ExtensionsSettings",
);
const VoiceSettings = lazySettingsPanel(() => import("./VoiceSettings"), "VoiceSettings");
const MemoryHubSettings = lazySettingsPanel(
  () => import("./MemoryHubSettings"),
  "MemoryHubSettings",
);
const WorktreeSettings = lazySettingsPanel(() => import("./WorktreeSettings"), "WorktreeSettings");
const GpuMachineSettings = lazySettingsPanel(
  () => import("./GpuMachineSettings"),
  "GpuMachineSettings",
);
const ConnectedAgentsSettings = lazySettingsPanel(
  () => import("./ConnectedAgentsSettings"),
  "ConnectedAgentsSettings",
);
const ClaudeCodeSettings = lazySettingsPanel(
  () => import("./ClaudeCodeSettings"),
  "ClaudeCodeSettings",
);
const UsageInsightsPanel = lazySettingsPanel(
  () => import("./UsageInsightsPanel"),
  "UsageInsightsPanel",
);
const PulseSettingsPanel = lazySettingsPanel(
  () => import("./PulseSettingsPanel"),
  "PulseSettingsPanel",
);
const StorageSettingsPanel = lazySettingsPanel(
  () => import("./StorageSettings/StorageSettingsPanel"),
  "StorageSettingsPanel",
);
const SecretsSettingsPanel = lazySettingsPanel(
  () => import("./SecretsSettings/SecretsSettingsPanel"),
  "SecretsSettingsPanel",
);
const AgentImportPanel = lazySettingsPanel(
  () => import("./AgentImport/AgentImportPanel"),
  "AgentImportPanel",
);
const SuggestionsPanel = lazySettingsPanel(() => import("./SuggestionsPanel"), "SuggestionsPanel");
const CustomizePanel = lazySettingsPanel(() => import("./CustomizePanel"), "CustomizePanel");
const AddToolsPanel = lazySettingsPanel(() => import("./AddToolsPanel"), "AddToolsPanel");
const ProfileSettings = lazySettingsPanel(() => import("./ProfileSettings"), "ProfileSettings");
const SpaceSandboxSettings = lazySettingsPanel(
  () => import("./SpaceSandboxSettings"),
  "SpaceSandboxSettings",
);
const WorkspaceFileDeletionSettings = lazySettingsPanel(
  () => import("./WorkspaceFileDeletionSettings"),
  "WorkspaceFileDeletionSettings",
);
const PasswordManagersSettings = lazySettingsPanel(
  () => import("./PasswordManagersSettings"),
  "PasswordManagersSettings",
);
const AdminPoliciesPanel = lazySettingsPanel(
  () => import("./AdminPoliciesPanel"),
  "AdminPoliciesPanel",
);
const AgentSecurityPanel = lazySettingsPanel(
  () => import("./AgentSecurityPanel"),
  "AgentSecurityPanel",
);
const LifecycleHooksPanel = lazySettingsPanel(
  () => import("./LifecycleHooks/LifecycleHooksPanel"),
  "LifecycleHooksPanel",
);
const EventTriggersPanel = lazySettingsPanel(
  () => import("./EventTriggersPanel"),
  "EventTriggersPanel",
);
const BriefingPanel = lazySettingsPanel(() => import("./BriefingPanel"), "BriefingPanel");
const BrowserSettingsPanel = lazySettingsPanel(
  () => import("./BrowserSettingsPanel"),
  "BrowserSettingsPanel",
);
const WebAccessSettingsPanel = lazySettingsPanel(
  () => import("./WebAccessSettingsPanel"),
  "WebAccessSettingsPanel",
);
const SubconsciousSettingsPanel = lazySettingsPanel(
  () => import("./SubconsciousSettingsPanel"),
  "SubconsciousSettingsPanel",
);
const RoutineSettingsPanel = lazySettingsPanel(
  () => import("./RoutineSettingsPanel"),
  "RoutineSettingsPanel",
);
const ContactIdentitySettings = lazySettingsPanel(
  () => import("./ContactIdentitySettings"),
  "ContactIdentitySettings",
);
const TaskTraceDebuggerPanel = lazySettingsPanel(
  () => import("./TaskTraceDebuggerPanel"),
  "TaskTraceDebuggerPanel",
);
export type SettingsTab =
  | "appearance"
  | "personality"
  | "system"
  | "tray"
  | "guardrails"
  | "policies"
  | "voice"
  | "aimodels"
  | "claudecode"
  | "agents"
  | "jev"
  | "llm"
  | "image"
  | "search"
  | "telegram"
  | "slack"
  | "whatsapp"
  | "teams"
  | "morechannels"
  | "integrations"
  | "updates"
  | "automations"
  | "routines"
  | "queue"
  | "skills"
  | "skillhub"
  | "connectors"
  | "identity"
  | "mcp"
  | "tools"
  | "scheduled"
  | "hooks"
  | "controlplane"
  | "extensions"
  | "memory"
  | "git"
  | "insights"
  | "pulse"
  | "suggestions"
  | "traces"
  | "customize"
  | "addtools"
  | "triggers"
  | "briefing"
  | "subconscious"
  | "access"
  | "webaccess"
  | "browser"
  | "import"
  | "storage"
  | "secrets";

// A missing browser service should produce an explanation, never an endless loading panel.
const BROWSER_SETTINGS_METHODS: Partial<Record<SettingsTab, string[]>> = {
  appearance: [],
  browser: ["getBrowserSettings", "saveBrowserSettings"],
  personality: ["getPersonalityConfigV2", "getRelationshipStats", "savePersonalityConfigV2"],
  aimodels: ["getLLMSettings", "saveLLMSettings"],
  jev: ["testJevProvider"],
  automations: AUTOMATION_SUBTAB_METHOD_REQUIREMENTS.routines,
  skills: [
    "listSkills",
    "getSkill",
    "getSkillStatus",
    "listQuarantinedImports",
    "searchSkillRegistry",
    "searchClawHubSkills",
  ],
  suggestions: ["listSuggestions", "dismissSuggestion"],
  mcp: ["getMCPSettings", "saveMCPSettings"],
  memory: ["getMemorySettings", "getMemoryFeaturesSettings", "getRecentMemories"],
  import: ["detectAgentImports", "applyAgentImport", "listWorkspaces"],
  storage: ["getStorageBreakdown"],
  secrets: ["listProtectedCredentials", "addProtectedCredential"],
  tools: ["getBuiltinToolsSettings", "saveBuiltinToolsSettings"],
  integrations: ["getConnectorSettings"],
  customize: ["listPluginPacks"],
  addtools: [
    "listPluginPacks",
    "getMCPSettings",
    "getSkillStatus",
    "getMCPStatus",
    "searchPackRegistry",
    "searchSkillRegistry",
    "searchClawHubSkills",
    "fetchMCPRegistry",
  ],
  access: ["getControlPlaneSettings", "getWebAccessStatus"],
  insights: ["getUsageInsights", "getUsageInsightsEarliest"],
};

// Secondary channels shown inside "More Channels" tab
type SecondaryChannel =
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

interface SettingsProps extends TypographyProps {
  onBack: () => void;
  onSettingsChanged?: () => void;
  themeMode: ThemeMode;
  visualTheme: VisualTheme;
  accentColor: AccentColor;
  transparencyEffectsEnabled: boolean;
  onThemeChange: (theme: ThemeMode) => void;
  onVisualThemeChange: (theme: VisualTheme) => void;
  onAccentChange: (accent: AccentColor) => void;
  onTransparencyEffectsEnabledChange: (enabled: boolean) => void;
  uiDensity: UiDensity;
  onUiDensityChange: (density: UiDensity) => void;
  commandOutputStyle: CommandOutputStyle;
  onCommandOutputStyleChange: (style: CommandOutputStyle) => void;
  devRunLoggingEnabled: boolean;
  onDevRunLoggingEnabledChange: (enabled: boolean) => void;
  homeResearchVaultEnabled: boolean;
  homeNextActionsEnabled: boolean;
  onHomeResearchVaultEnabledChange: (enabled: boolean) => void;
  onHomeNextActionsEnabledChange: (enabled: boolean) => void;
  todayFeedEnabled: boolean;
  onTodayFeedEnabledChange: (enabled: boolean) => void;
  costReceiptEnabled: boolean;
  onCostReceiptEnabledChange: (enabled: boolean) => void;
  subAgentStatsEnabled: boolean;
  onSubAgentStatsEnabledChange: (enabled: boolean) => void;
  autoOpenTurnOutput: boolean;
  onAutoOpenTurnOutputChange: (enabled: boolean) => void;
  runningSendMode: RunningSendMode;
  onRunningSendModeChange: (mode: RunningSendMode) => void;
  initialTab?: SettingsTab;
  /** A connector (registry id) to open on the Connectors tab, e.g. from a sidebar notice. */
  initialConnector?: string;
  /** Bumped to open the Memory tab's Review view (also when Settings is already open). */
  memoryReviewRequest?: number;
  focusAutomation?: { owner: AutomationOwner; id: string } | null;
  onShowOnboarding?: () => void;
  onboardingCompletedAt?: string;
  workspaceId?: string;
  onCreateTask?: (title: string, prompt: string, connectorsOff?: string[]) => void;
  onOpenTask?: (taskId: string) => void;
}

interface ModelOption {
  key: string;
  displayName: string;
}

const OPENROUTER_PARETO_CODE_MODEL = "openrouter/pareto-code";
export const DEFAULT_MOA_PRESET_NAME = "New mixture";

function isOpenRouterParetoCodeModel(model: string): boolean {
  return model.trim().toLowerCase().split(":")[0] === OPENROUTER_PARETO_CODE_MODEL;
}

interface ProviderInfo {
  type: LLMProviderType;
  name: string;
  configured: boolean;
}

interface ProviderRoutingConfig {
  fallbackProviders?: LLMProviderFallbackConfig[];
  failoverPrimaryRetryCooldownSeconds?: number;
  profileRoutingEnabled?: boolean;
  strongModelKey?: string;
  cheapModelKey?: string;
  automatedTaskModelKey?: string;
  preferStrongForVerification?: boolean;
}

const AZURE_REASONING_EFFORT_OPTIONS: Array<{
  value: AzureReasoningEffort;
  label: string;
  description: string;
}> = [
  { value: "none", label: "None (GPT-6)", description: "GPT-6 without reasoning tokens." },
  {
    value: "low",
    label: "Low",
    description: "Faster responses with less reasoning.",
  },
  {
    value: "medium",
    label: "Medium",
    description: "Balanced quality and latency.",
  },
  { value: "high", label: "High", description: "More thorough reasoning." },
  {
    value: "extra_high",
    label: "Extra High",
    description: "Maximum effort. Azure maps this to High on the request.",
  },
  { value: "xhigh", label: "Extra High (GPT-6)", description: "GPT-6 extra high reasoning." },
  { value: "max", label: "Max (GPT-6)", description: "GPT-6 maximum reasoning." },
];

const OPENAI_REASONING_EFFORT_OPTIONS: Array<{
  value: OpenAIReasoningEffort;
  label: string;
  description: string;
}> = [
  {
    value: "none",
    label: "None",
    description: "Skip reasoning tokens for faster direct API requests.",
  },
  {
    value: "low",
    label: "Low",
    description: "Faster reasoning for routine tool work.",
  },
  {
    value: "medium",
    label: "Medium",
    description: "Balanced quality, latency, and cost.",
  },
  {
    value: "high",
    label: "High",
    description: "More thorough reasoning for complex work.",
  },
  {
    value: "xhigh",
    label: "Extra High",
    description: "Maximum effort for the hardest asynchronous tasks.",
  },
  {
    value: "max",
    label: "Max",
    description: "Maximum reasoning depth for the hardest problems.",
  },
  {
    value: "ultra",
    label: "Ultra",
    description: "Maximum reasoning with automatic task delegation.",
  },
];

const DEFAULT_OPENAI_REASONING_EFFORTS: OpenAIReasoningEffort[] = [
  "low",
  "medium",
  "high",
  "xhigh",
];

function getOpenAIReasoningEffortOptions(
  modelKey: string,
  authMethod: "api_key" | "oauth" = "api_key",
) {
  const modelEfforts = getLlmModelReasoningEfforts("openai", modelKey, authMethod);
  const supportedEfforts =
    modelEfforts.length > 0 ? modelEfforts : DEFAULT_OPENAI_REASONING_EFFORTS;
  return OPENAI_REASONING_EFFORT_OPTIONS.filter((option) =>
    supportedEfforts.includes(option.value),
  );
}

const OPENAI_TEXT_VERBOSITY_OPTIONS: Array<{
  value: LLMTextVerbosity;
  label: string;
  description: string;
}> = [
  {
    value: "low",
    label: "Low",
    description: "Shorter final answers.",
  },
  {
    value: "medium",
    label: "Medium",
    description: "Balanced final answer detail.",
  },
  {
    value: "high",
    label: "High",
    description: "More detailed final answers.",
  },
];

// Helper to format bytes to human-readable size
function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
}

// Searchable Select Component
interface SearchableSelectOption {
  value: string;
  label: string;
  description?: string;
}

interface SearchableSelectProps {
  options: SearchableSelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  /** Allow entering a custom value that isn't in the options list */
  allowCustomValue?: boolean;
}

function SearchableSelect({
  options,
  value,
  onChange,
  placeholder,
  className = "",
  allowCustomValue = false,
}: SearchableSelectProps) {
  const language = useLanguage();
  const commonCopy = settingsCommonCopy[language];
  const selectPlaceholder = placeholder ?? commonCopy.selectPlaceholder;
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const selectedOption = options.find((opt) => opt.value === value);

  const filteredOptions = options.filter(
    (opt) =>
      opt.label.toLowerCase().includes(search.toLowerCase()) ||
      opt.value.toLowerCase().includes(search.toLowerCase()) ||
      (opt.description && opt.description.toLowerCase().includes(search.toLowerCase())),
  );

  const customValue = search.trim();
  const showCustomOption =
    allowCustomValue && filteredOptions.length === 0 && customValue.length > 0;
  const optionCount =
    filteredOptions.length > 0 ? filteredOptions.length : showCustomOption ? 1 : 0;

  // Reset highlighted index when search changes
  useEffect(() => {
    setHighlightedIndex(0);
  }, [search]);

  // Scroll highlighted option into view
  useEffect(() => {
    if (isOpen && listRef.current) {
      const highlightedEl = listRef.current.querySelector(`[data-index="${highlightedIndex}"]`);
      if (highlightedEl) {
        highlightedEl.scrollIntoView({ block: "nearest" });
      }
    }
  }, [highlightedIndex, isOpen]);

  // Close on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setSearch("");
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen) {
      if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") {
        e.preventDefault();
        setIsOpen(true);
      }
      return;
    }

    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        if (optionCount > 0) {
          setHighlightedIndex((i) => Math.min(i + 1, optionCount - 1));
        }
        break;
      case "ArrowUp":
        e.preventDefault();
        if (optionCount > 0) {
          setHighlightedIndex((i) => Math.max(i - 1, 0));
        }
        break;
      case "Enter":
        e.preventDefault();
        if (filteredOptions[highlightedIndex]) {
          onChange(filteredOptions[highlightedIndex].value);
          setIsOpen(false);
          setSearch("");
        } else if (showCustomOption) {
          onChange(customValue);
          setIsOpen(false);
          setSearch("");
        }
        break;
      case "Escape":
        e.preventDefault();
        setIsOpen(false);
        setSearch("");
        break;
    }
  };

  const handleSelect = (optionValue: string) => {
    onChange(optionValue);
    setIsOpen(false);
    setSearch("");
  };

  return (
    <div ref={containerRef} className={`searchable-select ${className}`}>
      <div
        className={`searchable-select-trigger ${isOpen ? "open" : ""}`}
        onClick={() => {
          setIsOpen(!isOpen);
          if (!isOpen) {
            setTimeout(() => inputRef.current?.focus(), 0);
          }
        }}
        onKeyDown={handleKeyDown}
        tabIndex={0}
      >
        <span className="searchable-select-value">
          {selectedOption ? (
            selectedOption.label
          ) : value ? (
            value
          ) : (
            <span lang={language}>{selectPlaceholder}</span>
          )}
        </span>
        <ChevronDown className="searchable-select-arrow" size={12} strokeWidth={2} />
      </div>

      {isOpen && (
        <div className="searchable-select-dropdown">
          <div className="searchable-select-search">
            <Search size={14} strokeWidth={2} />
            <input
              ref={inputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={commonCopy.searchModels}
              lang={language}
              autoFocus
            />
          </div>
          <div ref={listRef} className="searchable-select-options">
            {filteredOptions.length === 0 ? (
              showCustomOption ? (
                <div
                  key={`__custom__:${customValue}`}
                  data-index={0}
                  className={`searchable-select-option ${customValue === value ? "selected" : ""} ${highlightedIndex === 0 ? "highlighted" : ""}`}
                  onClick={() => handleSelect(customValue)}
                  onMouseEnter={() => setHighlightedIndex(0)}
                >
                  <span className="searchable-select-option-label">{customValue}</span>
                  <span className="searchable-select-option-desc" lang={language}>
                    {commonCopy.useCustomModelId}
                  </span>
                </div>
              ) : (
                <div className="searchable-select-no-results" lang={language}>
                  {commonCopy.noModelsFound}
                </div>
              )
            ) : (
              filteredOptions.map((opt, index) => (
                <div
                  key={opt.value}
                  data-index={index}
                  className={`searchable-select-option ${opt.value === value ? "selected" : ""} ${index === highlightedIndex ? "highlighted" : ""}`}
                  onClick={() => handleSelect(opt.value)}
                  onMouseEnter={() => setHighlightedIndex(index)}
                >
                  <span className="searchable-select-option-label">{opt.label}</span>
                  {opt.description && (
                    <span className="searchable-select-option-desc">{opt.description}</span>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// Sidebar navigation items configuration
const I = { size: 18, strokeWidth: 1.5 } as const;
type SidebarItem = {
  tab: SettingsNavigationTab;
  label: string;
  icon: ReactNode;
  macOnly?: boolean;
  group: SettingsNavigationGroup;
};

type SidebarSearchTarget = {
  tab?: SettingsTab;
  secondaryChannel?: SecondaryChannel;
  aiModelsSubTab?: "llm" | "claude" | "agents" | "image" | "video" | "search";
  automationsSubTab?: "routines" | "queue" | "subconscious" | "scheduled" | "hooks" | "triggers";
  skillsSubTab?: "custom" | "store";
  integrationsSubTab?: "git" | "connectors" | "gpu" | "identity";
  accessSubTab?: "controlplane" | "webaccess";
};

type SidebarSearchEntry = {
  terms: string[];
  target?: SidebarSearchTarget;
};

const sidebarItems: SidebarItem[] = [
  {
    tab: "addtools",
    label: "Add tools",
    group: "Skills & Tools",
    icon: <Puzzle {...I} />,
  },
  {
    tab: "appearance",
    label: "Appearance",
    group: "General",
    icon: <Sun {...I} />,
  },
  {
    tab: "personality",
    label: "Personality",
    group: "General",
    icon: <User {...I} />,
  },
  {
    tab: "system",
    label: "System & Security",
    group: "General",
    icon: <Shield {...I} />,
  },
  { tab: "voice", label: "Voice Mode", group: "General", icon: <Mic {...I} /> },
  {
    tab: "import",
    label: "Import",
    group: "General",
    icon: <Download {...I} />,
  },
  {
    tab: "storage",
    label: "Storage",
    group: "General",
    icon: <HardDrive {...I} />,
  },
  {
    tab: "aimodels",
    label: "AI & Models",
    group: "AI & Models",
    icon: <Layers {...I} />,
  },
  {
    tab: "jev",
    label: "Jev",
    group: "AI & Models",
    icon: <GitBranch {...I} />,
  },
  {
    tab: "whatsapp",
    label: "WhatsApp",
    group: "Communication",
    icon: <MessageCircle {...I} />,
  },
  {
    tab: "telegram",
    label: "Telegram",
    group: "Communication",
    icon: <Send {...I} />,
  },
  {
    tab: "slack",
    label: "Slack",
    group: "Communication",
    icon: <Hash {...I} />,
  },
  {
    tab: "morechannels",
    label: "More Channels",
    group: "Communication",
    icon: <MoreHorizontal {...I} />,
  },
  {
    tab: "memory",
    label: "Memory",
    group: "AI & Models",
    icon: <Brain {...I} />,
  },
  {
    tab: "automations",
    label: "Automations",
    group: "Automations",
    icon: <Zap {...I} />,
  },
  {
    tab: "integrations",
    label: "Integrations",
    group: "Integrations",
    icon: <LayoutGrid {...I} />,
  },
  {
    tab: "customize",
    label: "Feature Packs",
    group: "Skills & Tools",
    icon: <Sparkles {...I} />,
  },
  {
    tab: "skills",
    label: "Skills",
    group: "Skills & Tools",
    icon: <Wrench {...I} />,
  },
  {
    tab: "mcp",
    label: "MCP Servers",
    group: "Skills & Tools",
    icon: <Monitor {...I} />,
  },
  {
    tab: "tools",
    label: "Built-in Tools",
    group: "Skills & Tools",
    icon: <MessageSquare {...I} />,
  },
  {
    tab: "briefing",
    label: "Daily Briefing",
    group: "Automations",
    icon: <Sun {...I} />,
  },
  {
    tab: "access",
    label: "Access",
    group: "Advanced",
    icon: <Monitor {...I} />,
  },
  {
    tab: "secrets",
    label: "Secrets",
    group: "Advanced",
    icon: <KeyRound {...I} />,
  },
  {
    tab: "browser",
    label: "Browser",
    group: "Advanced",
    icon: <Globe {...I} />,
  },
  {
    tab: "extensions",
    label: "Extensions",
    group: "Advanced",
    icon: <Puzzle {...I} />,
  },
  {
    tab: "insights",
    label: "Usage Insights",
    group: "Advanced",
    icon: <BarChart3 {...I} />,
  },
  {
    tab: "pulse",
    label: "CoWork Pulse",
    group: "Advanced",
    icon: <HeartPulse {...I} />,
  },
  {
    tab: "suggestions",
    label: "Suggestions",
    group: "Advanced",
    icon: <Lightbulb {...I} />,
  },
  {
    tab: "traces",
    label: "Trace Debugger",
    group: "Advanced",
    icon: <MessagesSquare {...I} />,
  },
  {
    tab: "updates",
    label: "About & Updates",
    group: "Advanced",
    icon: <RefreshCw {...I} />,
  },
];

/**
 * The sidebar prints each group's header once, so every item has to sit with the rest of
 * its group. Groups keep the order they first appear in; items keep their order inside one.
 */
export function groupSettingsSidebarItems<T extends { group: string }>(items: readonly T[]): T[] {
  const groupOrder = new Map<string, number>();
  for (const item of items) {
    if (!groupOrder.has(item.group)) groupOrder.set(item.group, groupOrder.size);
  }
  return [...items].sort((a, b) => (groupOrder.get(a.group) ?? 0) - (groupOrder.get(b.group) ?? 0));
}

export const settingsSidebarItems: readonly SidebarItem[] = groupSettingsSidebarItems(sidebarItems);

// Secondary channel configuration for "More Channels" tab
const S = { size: 16, strokeWidth: 1.5 } as const;

type VideoProviderId = "openai-compatible" | "gemini" | "vertex" | "kling" | "local";
const VIDEO_PROVIDER_IDS: readonly VideoProviderId[] = [
  "openai-compatible",
  "gemini",
  "vertex",
  "kling",
  "local",
];
function isVideoProviderId(value: unknown): value is VideoProviderId {
  return typeof value === "string" && (VIDEO_PROVIDER_IDS as readonly string[]).includes(value);
}
const secondaryChannelItems: Array<{
  key: SecondaryChannel;
  label: string;
  icon: ReactNode;
}> = [
  { key: "teams", label: "Teams", icon: <UsersRound {...S} /> },
  { key: "discord", label: "Discord", icon: <MessageSquare {...S} /> },
  { key: "imessage", label: "iMessage", icon: <MessageCircle {...S} /> },
  { key: "signal", label: "Signal", icon: <ShieldCheckIcon {...S} /> },
  { key: "line", label: "LINE", icon: <MessagesSquare {...S} /> },
  { key: "email", label: "Email", icon: <Mail {...S} /> },
  { key: "googlechat", label: "Google Chat", icon: <MessagesSquare {...S} /> },
  { key: "feishu", label: "Feishu / Lark", icon: <MessageCircle {...S} /> },
  { key: "wecom", label: "WeCom", icon: <Building2 {...S} /> },
  { key: "whatsapp_cloud", label: "WhatsApp Business", icon: <MessageCircle {...S} /> },
  { key: "twilio_sms", label: "SMS (Twilio)", icon: <MessageSquare {...S} /> },
  { key: "mattermost", label: "Mattermost", icon: <Square {...S} /> },
  { key: "matrix", label: "Matrix", icon: <LayoutGrid {...S} /> },
  { key: "bluebubbles", label: "BlueBubbles", icon: <Smile {...S} /> },
];

const secondaryChannelSearchTerms: Partial<Record<SecondaryChannel, string[]>> = {
  teams: ["microsoft teams", "teams"],
  discord: ["discord"],
  imessage: ["imessage", "ios messages", "apple messages"],
  signal: ["signal", "secure messaging"],
  line: ["line", "line messenger"],
  email: ["email", "mail"],
  googlechat: ["google chat", "gchat"],
  feishu: ["feishu", "lark"],
  wecom: ["wecom", "wechat work", "enterprise wechat"],
  whatsapp_cloud: ["whatsapp business", "whatsapp cloud", "meta cloud api"],
  twilio_sms: ["twilio", "sms", "text message", "mms"],
  mattermost: ["mattermost"],
  matrix: ["matrix"],
  bluebubbles: ["bluebubbles", "blue bubbles"],
};

export const sidebarSearchEntries: Partial<Record<SettingsTab, SidebarSearchEntry[]>> = {
  addtools: [
    {
      terms: [
        "add tools",
        "discover tools",
        "plugins",
        "connectors",
        "skills",
        "mcp",
        "añadir herramientas",
        "descubrir herramientas",
        "conectores",
        "habilidades",
      ],
    },
  ],
  appearance: [
    {
      terms: [
        ...appearanceSectionLabels("en"),
        "theme",
        "light mode",
        "dark mode",
        "accent color",
        "transparency effects",
        "ui density",
        "typography",
        "word wrap",
        "interface font",
        "font size",
        "monospace",
        "developer logging",
        "onboarding",
        "composer",
        "predictions",
        "next message",
      ],
    },
  ],
  personality: [{ terms: ["personality", "assistant behavior", "system prompt"] }],
  system: [
    {
      terms: [
        "profiles",
        "security",
        "permissions",
        "recurring approvals",
        "guardrails",
        "admin policies",
        "tray",
        "menu bar",
        "system settings",
        "notifications",
        "alerts",
        "alert sound",
        "keep awake",
        "sleep",
        "quit",
        "perfiles",
        "perfil",
        "seguridad",
        "permisos",
        "bandeja del sistema",
        "barra de menús",
        "notificaciones",
        "alertas",
        "sonido de aviso",
        "mantener despierto",
        "suspensión",
        "salir",
      ],
    },
  ],
  voice: [
    {
      terms: [
        "voice",
        "voice mode",
        "speech",
        "microphone",
        "audio",
        "live session",
        "realtime",
        "voz",
        "modo de voz",
        "habla",
        "micrófono",
        "sesión en directo",
        "tiempo real",
      ],
    },
  ],
  aimodels: [
    {
      terms: [
        "ai model",
        "modelo de ia",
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
      target: { tab: "aimodels", aiModelsSubTab: "llm" },
    },
    {
      terms: ["claude code", "claude subscription", "plan limits", "local claude"],
      target: { tab: "aimodels", aiModelsSubTab: "claude" },
    },
    {
      terms: ["agents", "agent client protocol", "acp", "opencode agent", "hermes", "droid"],
      target: { tab: "aimodels", aiModelsSubTab: "agents" },
    },
    {
      terms: [
        "image model",
        "modelo de imagen",
        "image generation",
        "generación de imágenes",
        "text to image",
        "texto a imagen",
        "text-to-image",
        "proveedor de imagen",
        "enrutado automático de imágenes",
        "openai",
        "gpt-image",
        "gpt image",
        "nano-banana",
        "nano banana",
        "draw image",
        "dibujar imagen",
        "create image",
        "crear imagen",
      ],
      target: { tab: "aimodels", aiModelsSubTab: "image" },
    },
    {
      terms: [
        "video",
        "video model",
        "modelo de vídeo",
        "openai-compatible video",
        "kling",
        "vertex video",
        "video generation",
        "vídeo",
        "generación de vídeo",
        "veo",
      ],
      target: { tab: "aimodels", aiModelsSubTab: "video" },
    },
    {
      terms: [
        "web search",
        "búsqueda web",
        "search provider",
        "proveedor de búsqueda",
        "search engine",
        "motor de búsqueda",
        "tavily",
        "exa",
        "keenable",
        "duckduckgo",
      ],
      target: { tab: "aimodels", aiModelsSubTab: "search" },
    },
  ],
  jev: [
    {
      terms: ["jev", "jev decisions", "structured decisions", "typesafe", "typesafe ai"],
    },
  ],
  morechannels: secondaryChannelItems.map((item) => ({
    terms: [item.label, ...(secondaryChannelSearchTerms[item.key] ?? [])],
    target: { tab: "morechannels", secondaryChannel: item.key },
  })),
  memory: [
    {
      terms: [
        "memory",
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
  import: [
    {
      terms: [
        "import",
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
  secrets: [
    {
      terms: [
        "secrets",
        "secret",
        "api key",
        "api keys",
        "token",
        "tokens",
        "credentials",
        "vault",
      ],
    },
  ],
  storage: [
    {
      terms: [
        "storage",
        "disk",
        "disk space",
        "space",
        "cache",
        "clear cache",
        "database",
        "backups",
      ],
    },
  ],
  automations: [
    {
      terms: ["routines", "routine", "automation routines"],
      target: { tab: "automations", automationsSubTab: "routines" },
    },
    {
      terms: [
        "queue",
        "task queue",
        "queued tasks",
        "watchdog",
        "progress watchdog",
        "stalled tasks",
        "stuck tasks",
      ],
      target: { tab: "automations", automationsSubTab: "queue" },
    },
    {
      terms: [
        "workflow intelligence",
        "continuity",
        "reflection",
        "workflow insights",
        "background reflection",
        "subconscious",
      ],
      target: { tab: "automations", automationsSubTab: "subconscious" },
    },
    {
      terms: ["scheduled", "scheduled tasks", "cron", "recurring tasks"],
      target: { tab: "automations", automationsSubTab: "scheduled" },
    },
    {
      terms: ["hooks", "webhooks", "hook"],
      target: { tab: "automations", automationsSubTab: "hooks" },
    },
    {
      terms: ["triggers", "event triggers", "events", "event gate", "event policies"],
      target: { tab: "automations", automationsSubTab: "triggers" },
    },
  ],
  integrations: [
    {
      terms: ["git", "worktree", "repository"],
      target: { tab: "integrations", integrationsSubTab: "git" },
    },
    {
      terms: ["connectors", "integrations", "apps"],
      target: { tab: "integrations", integrationsSubTab: "connectors" },
    },
    {
      terms: ["gpu", "gpu machines", "ssh", "cuda", "lambda", "cloud gpu", "render"],
      target: { tab: "integrations", integrationsSubTab: "gpu" },
    },
    {
      terms: ["identity", "contacts", "crm", "contact identity"],
      target: { tab: "integrations", integrationsSubTab: "identity" },
    },
  ],
  customize: [
    {
      terms: [
        "feature packs",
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
  ],
  skills: [
    {
      terms: ["custom skills", "skills", "local skills", "habilidades"],
      target: { tab: "skills", skillsSubTab: "custom" },
    },
    {
      terms: ["skill store", "skill hub", "marketplace", "skillhub"],
      target: { tab: "skills", skillsSubTab: "store" },
    },
  ],
  mcp: [
    {
      terms: ["mcp", "mcp servers", "model context protocol", "server registry"],
    },
  ],
  tools: [
    {
      terms: [
        "built-in tools",
        "tools",
        "computer use",
        "builtin tools",
        "android",
        "phone",
        "phone-harness",
        "adb",
      ],
    },
  ],
  briefing: [{ terms: ["daily briefing", "briefing", "morning summary", "digest"] }],
  access: [
    {
      terms: ["remote access", "control plane", "controlplane"],
      target: { tab: "access", accessSubTab: "controlplane" },
    },
    {
      terms: ["web access", "browser access", "webaccess"],
      target: { tab: "access", accessSubTab: "webaccess" },
    },
  ],
  browser: [
    {
      terms: [
        "browser",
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
        "navegador",
        "motor de búsqueda",
        "restaurar pestañas",
        "user agent",
        "descargas del navegador",
        "subidas del navegador",
        "motor del navegador",
        "perfil del navegador",
        "historial de navegación",
        "permisos de sitios",
        "datos de navegación",
        "caché y almacenamiento",
        "firefox",
        "huella",
        "proxy",
        "identidad del agente",
      ],
    },
  ],
  extensions: [
    { terms: ["extensions", "browser extension", "extension", "extensiones", "extensión"] },
  ],
  insights: [
    {
      terms: [
        "usage insights",
        "analytics",
        "metrics",
        "estadísticas de uso",
        "analítica",
        "métricas",
      ],
    },
  ],
  pulse: [
    {
      terms: [
        "cowork pulse",
        "pulse",
        "anonymous telemetry",
        "usage telemetry",
        "privacy analytics",
        "telemetría anónima",
        "telemetría de uso",
        "privacidad",
      ],
    },
  ],
  suggestions: [{ terms: ["suggestions", "recommendations", "sugerencias", "recomendaciones"] }],
  traces: [
    {
      terms: ["trace debugger", "traces", "sessions", "debugger", "depurador de trazas", "trazas"],
    },
  ],
  updates: [
    {
      terms: [
        "updates",
        "update",
        "release notes",
        "actualizaciones",
        "actualización",
        "notas de la versión",
        "acerca de",
      ],
    },
  ],
};

const normalizeSettingsSidebarSearchQuery = (value: string): string =>
  value.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

const matchesSettingsSidebarSearchQuery = (haystack: string, query: string): boolean => {
  const normalizedQuery = normalizeSettingsSidebarSearchQuery(query);
  if (!normalizedQuery) return true;
  const normalizedHaystack = normalizeSettingsSidebarSearchQuery(haystack);
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  return tokens.every((token) => normalizedHaystack.includes(token));
};

export const findSettingsSidebarSearchEntry = (
  entries: SidebarSearchEntry[],
  query: string,
  contextTerms: string[] = [],
): SidebarSearchEntry | undefined =>
  entries.find((entry) =>
    matchesSettingsSidebarSearchQuery([...contextTerms, ...entry.terms].join(" "), query),
  );

interface SettingsSidebarProps {
  activeTab: SettingsTab;
  isMacPlatform: boolean;
  onSelect: (item: SidebarItem, target?: SidebarSearchTarget) => void;
}

const SettingsSidebar = memo(function SettingsSidebar({
  activeTab,
  isMacPlatform,
  onSelect,
}: SettingsSidebarProps) {
  const { t, language } = useTranslation();
  const [sidebarSearch, setSidebarSearch] = useState("");
  const sidebarSearchRef = useRef<HTMLInputElement>(null);
  const deferredSidebarSearch = useDeferredValue(sidebarSearch);
  const hasSidebarSearch = sidebarSearch.trim().length > 0;

  const filteredSidebarItems = useMemo(() => {
    return settingsSidebarItems
      .filter((item) => !item.macOnly || isMacPlatform)
      .map((item) => {
        const label = t(`settings.navigation.tabs.${item.tab}`);
        const groupLabel = t(`settings.navigation.groups.${item.group}`);
        // English identifiers stay in the terms so search works in both languages.
        const contextTerms = [item.label, item.group, label, groupLabel];
        const localizedTerms =
          item.tab === "appearance"
            ? [
                ...appearanceSectionLabels(language),
                ...t("settings.navigation.searchTerms.appearance"),
              ]
            : undefined;
        const entries: SidebarSearchEntry[] = [
          {
            terms: contextTerms,
            target: { tab: item.tab },
          },
          ...(localizedTerms ? [{ terms: localizedTerms }] : []),
          ...(sidebarSearchEntries[item.tab] ?? []),
        ];
        const matchedEntry = findSettingsSidebarSearchEntry(
          entries,
          deferredSidebarSearch,
          contextTerms,
        );
        return {
          item,
          label,
          groupLabel,
          matchedTarget: matchedEntry?.target,
          matches: Boolean(matchedEntry),
        };
      })
      .filter((entry) => entry.matches);
  }, [t, language, deferredSidebarSearch, isMacPlatform]);

  return (
    <div className="settings-sidebar" lang={language}>
      {/* Leaving Settings is the navbar's back button. */}
      <h1 className="settings-sidebar-title">{t("settings.navigation.heading")}</h1>
      <div className="settings-sidebar-search">
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <circle cx="11" cy="11" r="8" />
          <path d="M21 21l-4.35-4.35" />
        </svg>
        <input
          ref={sidebarSearchRef}
          type="text"
          aria-label={t("settings.navigation.search")}
          placeholder={t("settings.navigation.searchPlaceholder")}
          value={sidebarSearch}
          onChange={(e) => setSidebarSearch(e.target.value)}
        />
        {hasSidebarSearch && (
          <button
            type="button"
            className="settings-sidebar-search-clear"
            onClick={() => {
              setSidebarSearch("");
              sidebarSearchRef.current?.focus();
            }}
            aria-label={t("settings.navigation.clearSearch")}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        )}
      </div>
      <div className="settings-nav-items">
        {
          filteredSidebarItems.reduce<{ seenGroups: Set<string>; elements: ReactNode[] }>(
            (acc, { item, label, groupLabel, matchedTarget }) => {
              if (!hasSidebarSearch && !acc.seenGroups.has(item.group)) {
                acc.elements.push(
                  <div key={`group-${item.group}`} className="settings-nav-group-header">
                    {groupLabel}
                  </div>,
                );
                acc.seenGroups.add(item.group);
              }
              acc.elements.push(
                <button
                  key={item.tab}
                  className={`settings-nav-item ${activeTab === item.tab || (item.tab === "morechannels" && activeTab === "teams") ? "active" : ""}`}
                  data-tab={item.tab}
                  onClick={() => onSelect(item, matchedTarget)}
                >
                  {item.icon}
                  {label}
                </button>,
              );
              return acc;
            },
            { seenGroups: new Set<string>(), elements: [] },
          ).elements
        }
        {hasSidebarSearch && filteredSidebarItems.length === 0 && (
          <div className="settings-nav-no-results">{t("settings.navigation.noResults")}</div>
        )}
      </div>
    </div>
  );
});

const DEFAULT_DEEPSEEK_MODELS = [{ id: "deepseek-chat", name: "DeepSeek Chat" }];

interface SystemSettingsSectionProps {
  icon: ReactNode;
  title: string;
  description: string;
  children: ReactNode;
  className?: string;
}

function SystemSettingsSection({
  icon,
  title,
  description,
  children,
  className = "",
}: SystemSettingsSectionProps) {
  const language = useLanguage();
  return (
    <section className={`settings-combined-section ${className}`}>
      <div className="settings-combined-section-header">
        <div className="settings-combined-section-icon">{icon}</div>
        <div className="settings-combined-section-copy" lang={language}>
          <h2 className="settings-combined-heading">{title}</h2>
          <p className="settings-description">{description}</p>
        </div>
      </div>
      <div className="settings-combined-body">{children}</div>
    </section>
  );
}

export function Settings({
  onBack,
  onSettingsChanged,
  themeMode,
  visualTheme,
  accentColor,
  transparencyEffectsEnabled,
  onThemeChange,
  onVisualThemeChange,
  onAccentChange,
  onTransparencyEffectsEnabledChange,
  uiDensity,
  onUiDensityChange,
  typography,
  onTypographyChange,
  commandOutputStyle,
  onCommandOutputStyleChange,
  devRunLoggingEnabled,
  onDevRunLoggingEnabledChange,
  homeResearchVaultEnabled,
  homeNextActionsEnabled,
  onHomeResearchVaultEnabledChange,
  onHomeNextActionsEnabledChange,
  todayFeedEnabled,
  onTodayFeedEnabledChange,
  costReceiptEnabled,
  onCostReceiptEnabledChange,
  subAgentStatsEnabled,
  onSubAgentStatsEnabledChange,
  autoOpenTurnOutput,
  onAutoOpenTurnOutputChange,
  runningSendMode,
  onRunningSendModeChange,
  initialTab = "appearance",
  initialConnector,
  memoryReviewRequest = 0,
  focusAutomation,
  onShowOnboarding,
  onboardingCompletedAt,
  workspaceId,
  onCreateTask,
  onOpenTask,
}: SettingsProps) {
  const language = useLanguage();
  const { t } = useTranslation();
  const commonCopy = settingsCommonCopy[language];
  const aiCopy = settingsAiCopy[language];
  const llmCopy = settingsLlmCopy[language];
  const llmProvidersCopy = settingsLlmProvidersCopy[language];
  const moaCopy = settingsMoaCopy[language];
  const localAiCopy = settingsLocalAiCopy[language];
  const awsCopy = settingsAwsCopy[language];
  const routingCopy = settingsRoutingCopy[language];
  const systemSecurityCopy = settingsSystemSecurityCopy[language];
  const channelsCopy = settingsChannelsCopy[language];
  const providerHeadingsCopy = settingsProviderHeadingsCopy[language];
  const modelAccessGroupLabels: Record<ModelAccessGroup, string> = {
    accounts: llmCopy.groupAccounts,
    apis: llmCopy.groupApis,
    gateways: llmCopy.groupGateways,
    local: llmCopy.groupLocal,
    orchestration: llmCopy.groupOrchestration,
  };
  const modelAccessLabels: Record<ModelAccessKind, string> = {
    account: llmCopy.accessAccount,
    api: llmCopy.accessApi,
    gateway: llmCopy.accessGateway,
    cloud: llmCopy.accessCloud,
    local: llmCopy.accessLocal,
    mixed: llmCopy.accessMixed,
    orchestration: llmCopy.accessOrchestration,
  };
  const modelAccessBillingNotices: Record<ModelAccessKind, string> = {
    account: llmCopy.billingAccount,
    api: llmCopy.billingApi,
    gateway: llmCopy.billingGateway,
    cloud: llmCopy.billingCloud,
    local: llmCopy.billingLocal,
    mixed: llmCopy.billingMixed,
    orchestration: llmCopy.billingOrchestration,
  };
  const normalizedInitialTab: SettingsTab =
    initialTab === "tray" || initialTab === "guardrails" || initialTab === "policies"
      ? "system"
      : initialTab === "skillhub"
        ? "skills"
        : initialTab === "llm" ||
            initialTab === "claudecode" ||
            initialTab === "agents" ||
            initialTab === "image" ||
            initialTab === "search"
          ? "aimodels"
          : [
                "automations",
                "routines",
                "queue",
                "subconscious",
                "scheduled",
                "hooks",
                "triggers",
              ].includes(initialTab as string)
            ? "automations"
            : ["git", "connectors"].includes(initialTab as string)
              ? "integrations"
              : initialTab === "controlplane" || initialTab === "webaccess"
                ? "access"
                : (initialTab ?? "appearance");
  const [activeTab, setActiveTab] = useState<SettingsTab>(normalizedInitialTab);
  // A dream review notification opens the Memory tab even when Settings is already open.
  useEffect(() => {
    if (memoryReviewRequest > 0) setActiveTab("memory");
  }, [memoryReviewRequest]);
  const [addToolsSelection, setAddToolsSelection] = useState<AddToolsSelection | null>(() =>
    initialConnector
      ? {
          id: `connector:${initialConnector}`,
          name: initialConnector,
          kind: "native",
          source: "notice",
          targetId: initialConnector,
        }
      : null,
  );
  const [activeSecondaryChannel, setActiveSecondaryChannel] = useState<SecondaryChannel>("teams");
  const [activeSkillsSubTab, setActiveSkillsSubTab] = useState<"custom" | "store">(
    initialTab === "skillhub" || !hasHostMethods("listCustomSkills", "getCustomSkillSettings")
      ? "store"
      : "custom",
  );
  const [activeAIModelsSubTab, setActiveAIModelsSubTab] = useState<
    "llm" | "claude" | "agents" | "image" | "video" | "search"
  >(
    initialTab === "search"
      ? "search"
      : initialTab === "image"
        ? "image"
        : initialTab === "claudecode"
          ? "claude"
          : initialTab === "agents"
            ? "agents"
            : "llm",
  );
  const requestedAutomationSubTab = [
    "routines",
    "queue",
    "subconscious",
    "scheduled",
    "hooks",
    "triggers",
  ].includes(initialTab as string)
    ? (initialTab as AutomationSettingsSubTab)
    : "routines";
  const [activeAutomationsSubTab, setActiveAutomationsSubTab] = useState<AutomationSettingsSubTab>(
    () =>
      getInitialAutomationSubtab(
        requestedAutomationSubTab,
        window.coworkBrowserHost === true,
        hasHostMethods,
      ),
  );
  const [activeIntegrationsSubTab, setActiveIntegrationsSubTab] = useState<
    "git" | "connectors" | "gpu" | "identity"
  >(
    ["git", "connectors", "identity"].includes(initialTab as string)
      ? (initialTab as "git" | "connectors" | "identity")
      : "connectors",
  );
  const [activeAccessSubTab, setActiveAccessSubTab] = useState<"controlplane" | "webaccess">(
    initialTab === "webaccess" ? "webaccess" : "controlplane",
  );
  const settingsRef = useRef<LLMSettingsData>({
    providerType: "anthropic",
    modelKey: "sonnet-5-5",
  });
  const [settings, setSettingsState] = useState<LLMSettingsData>(settingsRef.current);
  const setSettings = (value: SetStateAction<LLMSettingsData>) => {
    setSettingsState((prev) => {
      const next = typeof value === "function" ? value(prev) : value;
      settingsRef.current = next;
      return next;
    });
  };
  const [models, setModels] = useState<ModelOption[]>([]);
  const [providerRoutingModels, setProviderRoutingModels] = useState<ModelOption[]>([]);
  const [providerModelOptionsByType, setProviderModelOptionsByType] = useState<
    Record<string, ModelOption[]>
  >({});
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [showAllProviders, setShowAllProviders] = useState(false);
  const [customModelDiscoveryError, setCustomModelDiscoveryError] = useState<{
    providerType: LLMProviderType;
    message: string;
  } | null>(null);
  const [providerSearch, setProviderSearch] = useState("");
  const providerSearchTerms = providerSearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matchingProviders = providers.filter((provider) => {
    const access = getModelAccessDescriptor(provider.type as LLMProviderType);
    const searchText = [
      provider.name,
      provider.type,
      access.name,
      access.label,
      modelAccessLabels[access.kind],
      MODEL_ACCESS_GROUP_LABELS[access.group],
      modelAccessGroupLabels[access.group],
    ]
      .join(" ")
      .toLowerCase();
    return providerSearchTerms.every((term) => searchText.includes(term));
  });
  const [routingRuntime, setRoutingRuntime] = useState<LLMRoutingRuntimeState | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [settingsSaveError, setSettingsSaveError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [resettingCredentials, setResettingCredentials] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    error?: string;
  } | null>(null);

  const platform =
    window.electronAPI?.getPlatform?.() ??
    (() => {
      if (typeof navigator === "undefined") return "unknown";
      const navPlatform = navigator.platform.toLowerCase();
      if (navPlatform.includes("win")) return "win32";
      if (navPlatform.includes("mac")) return "darwin";
      return "linux";
    })();
  const isMacPlatform = platform === "darwin";

  const handleSidebarItemSelect = useCallback((item: SidebarItem, target?: SidebarSearchTarget) => {
    setActiveTab(target?.tab ?? item.tab);
    if (target?.secondaryChannel) {
      setActiveSecondaryChannel(target.secondaryChannel);
    }
    if (target?.aiModelsSubTab) {
      setActiveAIModelsSubTab(target.aiModelsSubTab);
    }
    if (target?.automationsSubTab) {
      setActiveAutomationsSubTab(target.automationsSubTab);
    }
    if (target?.skillsSubTab) {
      setActiveSkillsSubTab(target.skillsSubTab);
    }
    if (target?.integrationsSubTab) {
      setActiveIntegrationsSubTab(target.integrationsSubTab);
    }
    if (target?.accessSubTab) {
      setActiveAccessSubTab(target.accessSubTab);
    }
  }, []);
  // Form state for credentials (not persisted directly)
  const [anthropicApiKey, setAnthropicApiKey] = useState("");
  const [anthropicSignInRemoved, setAnthropicSignInRemoved] = useState(false);
  const claudeKeyProblem = claudeKeyNotice(anthropicApiKey, anthropicSignInRemoved);
  const [loadingClaudeModels, setLoadingClaudeModels] = useState(false);
  const [awsRegion, setAwsRegion] = useState("us-east-1");
  const [awsAccessKeyId, setAwsAccessKeyId] = useState("");
  const [awsSecretAccessKey, setAwsSecretAccessKey] = useState("");
  const [awsProfile, setAwsProfile] = useState("");
  const [useDefaultCredentials, setUseDefaultCredentials] = useState(true);

  // Ollama state
  const [ollamaBaseUrl, setOllamaBaseUrl] = useState("http://localhost:11434");
  const [ollamaModel, setOllamaModel] = useState("llama3.2");
  const [ollamaApiKey, setOllamaApiKey] = useState("");
  const [ollamaModels, setOllamaModels] = useState<Array<{ name: string; size: number }>>([]);
  const [loadingOllamaModels, setLoadingOllamaModels] = useState(false);

  // Gemini state
  const [geminiApiKey, setGeminiApiKey] = useState("");
  const [geminiModel, setGeminiModel] = useState(GEMINI_DEFAULT_MODEL);
  const [geminiModels, setGeminiModels] = useState<
    Array<{ name: string; displayName: string; description: string }>
  >([]);
  const [loadingGeminiModels, setLoadingGeminiModels] = useState(false);

  // OpenRouter state
  const [openrouterApiKey, setOpenrouterApiKey] = useState("");
  const [openrouterBaseUrl, setOpenrouterBaseUrl] = useState("");
  const [openrouterModel, setOpenrouterModel] = useState(OPENROUTER_DEFAULT_MODEL_ID);
  const [openrouterParetoMinCodingScore, setOpenrouterParetoMinCodingScore] = useState("");
  const [openrouterSignIn, setOpenrouterSignIn] = useState<"idle" | "waiting" | "signed_in">(
    "idle",
  );
  const [openrouterModels, setOpenrouterModels] = useState<
    Array<{ id: string; name: string; context_length: number }>
  >([]);
  const [loadingOpenRouterModels, setLoadingOpenRouterModels] = useState(false);
  const [openrouterImageModels, setOpenrouterImageModels] = useState<
    Array<{
      id: string;
      name: string;
      description: string;
      supported_parameters: Record<string, Any>;
    }>
  >([]);
  const [loadingOpenRouterImageModels, setLoadingOpenRouterImageModels] = useState(false);

  // Jev structured-decision state
  const [jevEnabled, setJevEnabled] = useState(false);
  const [jevProvider, setJevProvider] = useState<JevDecisionProvider>("typesafe");
  const [jevTypesafeApiKey, setJevTypesafeApiKey] = useState("");
  const [jevTypesafeKeyConfigured, setJevTypesafeKeyConfigured] = useState(false);
  const [jevTypesafeClearKey, setJevTypesafeClearKey] = useState(false);
  const [jevTypesafeBaseUrl, setJevTypesafeBaseUrl] = useState("https://api.typesafe.ai");
  const [jevTypesafeModel, setJevTypesafeModel] = useState("jev-latest");
  const [jevOpenRouterBaseUrl, setJevOpenRouterBaseUrl] = useState("https://openrouter.ai");
  const [jevOpenRouterModel, setJevOpenRouterModel] = useState("~typesafe/jev-latest");
  const [jevReuseOpenRouterKey, setJevReuseOpenRouterKey] = useState(true);
  const [jevTeamSelectionEnabled, setJevTeamSelectionEnabled] = useState(false);
  const [jevHarnessEnabled, setJevHarnessEnabled] = useState(false);
  const [jevToolReviewMode, setJevToolReviewMode] = useState<JevToolReviewMode>("off");
  const [jevModelRoutingEnabled, setJevModelRoutingEnabled] = useState(true);
  const [jevAdaptiveStrategyEnabled, setJevAdaptiveStrategyEnabled] = useState(true);
  const [jevBrowserActionSelectionEnabled, setJevBrowserActionSelectionEnabled] = useState(true);
  const [jevLoopControlEnabled, setJevLoopControlEnabled] = useState(true);
  const [jevContextCompactionEnabled, setJevContextCompactionEnabled] = useState(true);
  const [jevSkillToolSelectionEnabled, setJevSkillToolSelectionEnabled] = useState(true);
  const [jevOutputGuardrailsEnabled, setJevOutputGuardrailsEnabled] = useState(true);
  const [jevTesting, setJevTesting] = useState(false);
  const [jevTestResult, setJevTestResult] = useState<{
    success: boolean;
    provider?: JevDecisionProvider;
    model?: string;
    latencyMs?: number;
    error?: string;
  } | null>(null);

  // OpenAI state
  const [openaiApiKey, setOpenaiApiKey] = useState("");
  const [openaiModel, setOpenaiModel] = useState("gpt-6-astra");
  const [openaiModels, setOpenaiModels] = useState<
    Array<{ id: string; name: string; description: string }>
  >([]);
  const [loadingOpenAIModels, setLoadingOpenAIModels] = useState(false);
  const [openaiAuthMethod, setOpenaiAuthMethod] = useState<"api_key" | "oauth">("api_key");
  const [openaiReasoningEffort, setOpenaiReasoningEffort] =
    useState<OpenAIReasoningEffort>("medium");
  const openaiReasoningEffortOptions = useMemo(
    () =>
      getOpenAIReasoningEffortOptions(openaiModel, openaiAuthMethod).map((option) => {
        const localized = {
          ...option,
          label: llmProvidersCopy.openaiReasoningLabels[option.value],
          description: llmProvidersCopy.openaiReasoningDescriptions[option.value],
        };
        return openaiAuthMethod === "oauth" && option.value === "low"
          ? { ...localized, label: llmProvidersCopy.openaiReasoningLightLabel }
          : localized;
      }),
    [openaiModel, openaiAuthMethod, llmProvidersCopy],
  );
  useEffect(() => {
    if (!openaiReasoningEffortOptions.some((option) => option.value === openaiReasoningEffort)) {
      setOpenaiReasoningEffort("medium");
    }
  }, [openaiReasoningEffort, openaiReasoningEffortOptions]);
  const [openaiTextVerbosity, setOpenaiTextVerbosity] = useState<LLMTextVerbosity>("medium");
  const [openaiOAuthConnected, setOpenaiOAuthConnected] = useState(false);
  const [openaiOAuthVariant, setOpenaiOAuthVariant] = useState<"codex" | "siwc">("codex");
  const [openaiSiwcLoading, setOpenaiSiwcLoading] = useState(false);
  const [openaiOAuthLoading, setOpenaiOAuthLoading] = useState(false);
  const [browserSignIn, setBrowserSignIn] = useState<BrowserProviderSignIn | null>(null);
  const [browserCallbackUrl, setBrowserCallbackUrl] = useState("");
  const browserAuthAvailable =
    window.coworkBrowserHost === true &&
    hasHostMethods(
      "beginOpenAIBrowserSignIn",
      "getOpenAIBrowserSignIn",
      "submitOpenAIBrowserSignIn",
      "cancelOpenAIBrowserSignIn",
    );
  const browserAuth = window.electronAPI as unknown as BrowserProviderAuthApi;
  useEffect(() => {
    if (!browserAuthAvailable) return;
    let disposed = false;
    const flowId = sessionStorage.getItem("cowork-openai-sign-in");
    if (flowId)
      void browserAuth
        .getOpenAIBrowserSignIn(flowId)
        .then((flow) => {
          if (!disposed) setBrowserSignIn(flow);
        })
        .catch(() => sessionStorage.removeItem("cowork-openai-sign-in"));
    return () => {
      disposed = true;
    };
  }, [browserAuthAvailable]);
  useEffect(() => {
    if (!browserAuthAvailable || browserSignIn?.state !== "pending") return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const next = await browserAuth.getOpenAIBrowserSignIn(browserSignIn.flowId);
        if (disposed) return;
        setBrowserSignIn(next);
        if (next.state === "completed") {
          sessionStorage.removeItem("cowork-openai-sign-in");
          await window.electronAPI.getLLMSettings();
          if (disposed) return;
          setOpenaiOAuthConnected(true);
          setOpenaiAuthMethod("oauth");
          setOpenaiApiKey("");
          if (!openaiModel || openaiModel === "gpt-4o-mini")
            setOpenaiModel(next.recommendedModel || "gpt-6-astra");
          onSettingsChanged?.();
          void loadOpenAIModels();
        } else if (next.state !== "pending") {
          sessionStorage.removeItem("cowork-openai-sign-in");
          if (next.error) setTestResult({ success: false, error: next.error });
        } else timer = setTimeout(poll, 1250);
      } catch (error) {
        if (!disposed) {
          setTestResult({
            success: false,
            error:
              error instanceof Error
                ? error.message
                : translate(getLanguage(), "settings.general.accountSignInCheckFailed"),
          });
          if (Date.now() >= browserSignIn.expiresAt) {
            sessionStorage.removeItem("cowork-openai-sign-in");
            setBrowserSignIn({
              ...browserSignIn,
              state: "failed",
              error: translate(getLanguage(), "settings.general.signInExpired"),
            });
          } else timer = setTimeout(poll, 2500);
        }
      }
    };
    void poll();
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
    };
  }, [browserAuthAvailable, browserSignIn?.flowId, browserSignIn?.state]);

  type ImageGenProvider = "openai" | "openai-codex" | "azure" | "openrouter" | "gemini";
  type ImageProviderTab = ImageGenProvider | "auto";
  type ImageGenModel = "gpt-image-2" | "gpt-image-1.5" | "nano-banana-2";

  // Image generation (text-to-image) state
  const [imageGenDefaultProvider, setImageGenDefaultProvider] = useState<ImageGenProvider | "">("");
  const [imageGenDefaultModel, setImageGenDefaultModel] = useState<ImageGenModel | "">("");
  const [imageGenBackupProvider, setImageGenBackupProvider] = useState<ImageGenProvider | "">("");
  const [imageGenBackupModel, setImageGenBackupModel] = useState<ImageGenModel | "">("");
  const [imageOpenAIApiKey, setImageOpenAIApiKey] = useState("");
  const [imageOpenAIModel, setImageOpenAIModel] = useState("gpt-image-2");
  const [imageAzureApiKey, setImageAzureApiKey] = useState("");
  const [imageAzureEndpoint, setImageAzureEndpoint] = useState("");
  const [imageAzureDeployment, setImageAzureDeployment] = useState("");
  const [imageAzureApiVersion, setImageAzureApiVersion] = useState("2024-02-15-preview");
  const [imageGeminiApiKey, setImageGeminiApiKey] = useState("");
  const [imageGeminiModel, setImageGeminiModel] = useState<"nano-banana-2">("nano-banana-2");
  const [imageOpenRouterApiKey, setImageOpenRouterApiKey] = useState("");
  const [imageOpenRouterBaseUrl, setImageOpenRouterBaseUrl] = useState("");
  const [imageOpenRouterModel, setImageOpenRouterModel] = useState("openai/gpt-image-2");
  const [imageOpenAICodexModel, setImageOpenAICodexModel] = useState("gpt-image-2");
  const [imageOpenAITimeoutSeconds, setImageOpenAITimeoutSeconds] = useState("300");
  const [imageOpenAICodexTimeoutSeconds, setImageOpenAICodexTimeoutSeconds] = useState("300");
  const [imageAzureTimeoutSeconds, setImageAzureTimeoutSeconds] = useState("300");
  const [imageOpenRouterTimeoutSeconds, setImageOpenRouterTimeoutSeconds] = useState("300");
  const [imageGeminiTimeoutSeconds, setImageGeminiTimeoutSeconds] = useState("300");

  // Video generation state
  const [videoDefaultProvider, setVideoDefaultProvider] = useState<VideoProviderId | "">("");
  const [videoFallbackProvider, setVideoFallbackProvider] = useState<VideoProviderId | "">("");
  // Local video model (runs on this computer)
  const [videoLocalPythonPath, setVideoLocalPythonPath] = useState("");
  const [videoLocalModelDir, setVideoLocalModelDir] = useState("");
  const [videoLocalSteps, setVideoLocalSteps] = useState("");
  // OpenAI-compatible Videos API service config
  const [videoOpenAICompatApiKey, setVideoOpenAICompatApiKey] = useState("");
  const [videoOpenAICompatBaseUrl, setVideoOpenAICompatBaseUrl] = useState("");
  const [videoOpenAICompatModel, setVideoOpenAICompatModel] = useState("");
  const [videoOpenAICompatDuration, setVideoOpenAICompatDuration] = useState("5");
  const [videoOpenAICompatAspectRatio, setVideoOpenAICompatAspectRatio] = useState("16:9");
  const [videoOpenAICompatResolution, setVideoOpenAICompatResolution] = useState("720p");
  // Gemini Veo config
  const [videoGeminiModel, setVideoGeminiModel] = useState<
    "veo-3.1" | "veo-3.1-fast-preview" | "veo-3.0"
  >("veo-3.1");
  const [videoGeminiDuration, setVideoGeminiDuration] = useState("5");
  const [videoGeminiAspectRatio, setVideoGeminiAspectRatio] = useState("16:9");
  // Vertex AI Veo config
  const [videoVertexModel, setVideoVertexModel] = useState<"veo-3" | "veo-3.1">("veo-3");
  const [videoVertexProjectId, setVideoVertexProjectId] = useState("");
  const [videoVertexLocation, setVideoVertexLocation] = useState("us-central1");
  const [videoVertexOutputGcsUri, setVideoVertexOutputGcsUri] = useState("");
  const [videoVertexAccessToken, setVideoVertexAccessToken] = useState("");
  const [videoVertexDuration, setVideoVertexDuration] = useState("5");
  const [videoVertexAspectRatio, setVideoVertexAspectRatio] = useState("16:9");
  // Kling config
  const [videoKlingApiKey, setVideoKlingApiKey] = useState("");
  const [videoKlingBaseUrl, setVideoKlingBaseUrl] = useState("https://api.klingai.com");
  const [videoKlingModel, setVideoKlingModel] = useState("kling-v2");
  const [videoKlingDuration, setVideoKlingDuration] = useState("5");
  const [videoKlingAspectRatio, setVideoKlingAspectRatio] = useState("16:9");

  // Azure OpenAI state
  const [azureApiKey, setAzureApiKey] = useState("");
  const [azureEndpoint, setAzureEndpoint] = useState("");
  const [azureDeployment, setAzureDeployment] = useState("");
  const [azureDeploymentsText, setAzureDeploymentsText] = useState("");
  const [azureApiVersion, setAzureApiVersion] = useState("2024-02-15-preview");
  const azureUsesFixedEfforts = isGpt6FixedEffortModel(azureDeployment);
  const [azureReasoningEffort, setAzureReasoningEffort] = useState<AzureReasoningEffort>("medium");

  // Azure Anthropic state
  const [azureAnthropicApiKey, setAzureAnthropicApiKey] = useState("");
  const [azureAnthropicEndpoint, setAzureAnthropicEndpoint] = useState("");
  const [azureAnthropicDeployment, setAzureAnthropicDeployment] = useState("");
  const [azureAnthropicDeploymentsText, setAzureAnthropicDeploymentsText] = useState("");
  const [azureAnthropicApiVersion, setAzureAnthropicApiVersion] = useState("2023-06-01");

  // Groq state
  const [groqApiKey, setGroqApiKey] = useState("");
  const [groqBaseUrl, setGroqBaseUrl] = useState("");
  const [groqModel, setGroqModel] = useState<string>(GROQ_DEFAULT_MODEL);
  const [groqModels, setGroqModels] = useState<Array<{ id: string; name: string }>>([]);
  const [loadingGroqModels, setLoadingGroqModels] = useState(false);

  // xAI state
  const [xaiApiKey, setXaiApiKey] = useState("");
  const [xaiBaseUrl, setXaiBaseUrl] = useState("");
  const [xaiModel, setXaiModel] = useState("grok-4.3");
  const [xaiModels, setXaiModels] = useState<Array<{ id: string; name: string }>>([]);
  const [loadingXaiModels, setLoadingXaiModels] = useState(false);
  const [xaiOAuthConnected, setXaiOAuthConnected] = useState(false);
  const [xaiOAuthLoading, setXaiOAuthLoading] = useState(false);

  // DeepSeek state
  const [deepseekApiKey, setDeepseekApiKey] = useState("");
  const [deepseekBaseUrl, setDeepseekBaseUrl] = useState("");
  const [deepseekModel, setDeepseekModel] = useState("deepseek-chat");
  const [deepseekModels, setDeepseekModels] =
    useState<Array<{ id: string; name: string }>>(DEFAULT_DEEPSEEK_MODELS);
  const [loadingDeepseekModels, setLoadingDeepseekModels] = useState(false);

  // Kimi state
  const [kimiApiKey, setKimiApiKey] = useState("");
  const [kimiBaseUrl, setKimiBaseUrl] = useState("");
  const [kimiModel, setKimiModel] = useState(KIMI_DEFAULT_MODEL);
  const [kimiModels, setKimiModels] = useState<Array<{ id: string; name: string }>>([]);
  const [loadingKimiModels, setLoadingKimiModels] = useState(false);

  // Pi state
  const [piProvider, setPiProvider] = useState("anthropic");
  const [piApiKey, setPiApiKey] = useState("");
  const [piModel, setPiModel] = useState("");
  const [piModels, setPiModels] = useState<
    Array<{ id: string; name: string; description: string }>
  >([]);
  const [piProviders, setPiProviders] = useState<Array<{ id: string; name: string }>>([]);
  const [loadingPiModels, setLoadingPiModels] = useState(false);

  // OpenAI-compatible state
  const [openaiCompatBaseUrl, setOpenaiCompatBaseUrl] = useState("");
  const [openaiCompatApiKey, setOpenaiCompatApiKey] = useState("");
  const [openaiCompatModel, setOpenaiCompatModel] = useState("");
  const [openaiCompatModels, setOpenaiCompatModels] = useState<
    Array<{ key: string; displayName: string; description: string }>
  >([]);
  const [loadingOpenAICompatModels, setLoadingOpenAICompatModels] = useState(false);

  // HuggingFace Local AI (hf-agents) state
  const [hfStatus, setHfStatus] = useState<{
    installed: boolean;
    hfInstalled?: boolean;
    version?: string;
    message?: string;
    mlxInstalled?: "ok" | "broken" | false;
    mlxMessage?: string;
    isMac?: boolean;
    isAppleSilicon?: boolean;
  } | null>(null);
  const [hfServerStatus, setHfServerStatus] = useState<{
    serverRunning: boolean;
    processAlive: boolean;
    models?: string[];
    lastError?: string | null;
  } | null>(null);
  const [hfHardwareOutput, setHfHardwareOutput] = useState<{
    models: string[];
    modelDetails?: Array<{
      spec: string;
      name: string;
      hasGguf: boolean;
      runtime: string;
      params: string;
      tps: number;
      memoryGb: number;
      quant: string;
      fitLevel: string;
    }>;
    output: string;
  } | null>(null);
  const [detectingHardware, setDetectingHardware] = useState(false);
  const [startingServer, setStartingServer] = useState(false);
  const [stoppingServer, setStoppingServer] = useState(false);
  const canManageLocalAiRuntime = hasHostMethods(
    "checkHf",
    "detectHardware",
    "startLocalAIServer",
    "stopLocalAIServer",
    "getLocalAIServerStatus",
    "getLocalAIServerLog",
  );
  const [serverLog, setServerLog] = useState<{
    lines: string[];
    state: "idle" | "downloading" | "loading" | "ready" | "error";
    downloadingFile?: string;
  } | null>(null);

  // Custom provider state
  const [customProviders, setCustomProviders] = useState<Record<string, CustomProviderConfig>>({});
  const [loadingCustomProviderModels, setLoadingCustomProviderModels] = useState(false);

  // Bedrock state
  const [bedrockModel, setBedrockModel] = useState("");
  const [bedrockModels, setBedrockModels] = useState<
    Array<{ id: string; name: string; description: string }>
  >([]);
  const [loadingBedrockModels, setLoadingBedrockModels] = useState(false);

  useEffect(() => {
    loadConfigStatus();
  }, []);

  useEffect(() => {
    if (!window.electronAPI?.onLLMRoutingEvent) return;
    const unsubscribe = window.electronAPI.onLLMRoutingEvent((event) => {
      setRoutingRuntime(event);
    });
    return unsubscribe;
  }, []);

  // Poll the shared local-AI server status when either local provider is active
  useEffect(() => {
    if (settings.providerType !== "hf-agents" && settings.providerType !== "mlx") return;
    if (!canManageLocalAiRuntime) return;
    window.electronAPI.checkHf?.().then((result: Any) => {
      if (result) setHfStatus(result);
    });
    const poll = () => {
      window.electronAPI.getLocalAIServerStatus?.().then((result: Any) => {
        if (result) setHfServerStatus(result);
      });
    };
    poll();
    const interval = setInterval(poll, 5000);
    return () => clearInterval(interval);
  }, [canManageLocalAiRuntime, settings.providerType]);

  const resolveCustomProviderId = (providerType: LLMProviderType) =>
    providerType === "kimi-coding" ? "kimi-code" : providerType;

  const updateCustomProvider = (
    providerType: LLMProviderType,
    updates: Partial<CustomProviderConfig>,
  ) => {
    const resolvedType = resolveCustomProviderId(providerType);
    setCustomProviders((prev) => ({
      ...prev,
      [resolvedType]: {
        ...prev[resolvedType],
        ...updates,
      },
    }));
  };

  const sanitizeFailoverProviders = (
    providers?: LLMProviderFallbackConfig[],
  ): LLMProviderFallbackConfig[] => {
    const normalized: LLMProviderFallbackConfig[] = [];
    const seen = new Set<string>();
    for (const entry of providers || []) {
      const providerType = resolveCustomProviderId(entry.providerType);
      const modelKey = entry.modelKey?.trim();
      if (!providerType) continue;
      const dedupeKey = `${providerType}:${modelKey || ""}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      normalized.push({
        providerType,
        ...(modelKey ? { modelKey } : {}),
      });
    }
    return normalized.slice(0, 5);
  };

  const sanitizeCustomProviders = (providers: Record<string, CustomProviderConfig>) => {
    const sanitized: Record<string, CustomProviderConfig> = {};
    Object.entries(providers).forEach(([key, value]) => {
      const apiKey = value.apiKey?.trim();
      const model = value.model?.trim();
      const baseUrl = value.baseUrl?.trim();
      const cachedModels = Array.isArray(value.cachedModels)
        ? value.cachedModels
            .map((entry) => ({
              key: entry.key?.trim(),
              displayName: entry.displayName?.trim(),
              description: entry.description?.trim(),
            }))
            .filter(
              (entry) =>
                typeof entry.key === "string" &&
                entry.key.length > 0 &&
                typeof entry.displayName === "string" &&
                entry.displayName.length > 0 &&
                typeof entry.description === "string" &&
                entry.description.length > 0,
            )
        : undefined;
      const strongModelKey = value.strongModelKey?.trim();
      const cheapModelKey = value.cheapModelKey?.trim();
      const automatedTaskModelKey = value.automatedTaskModelKey?.trim();
      const hasFallbackProviders = Object.prototype.hasOwnProperty.call(value, "fallbackProviders");
      const fallbackProviders = sanitizeFailoverProviders(value.fallbackProviders);
      const failoverPrimaryRetryCooldownSeconds =
        typeof value.failoverPrimaryRetryCooldownSeconds === "number" &&
        Number.isFinite(value.failoverPrimaryRetryCooldownSeconds)
          ? Math.max(0, Math.min(3600, Math.floor(value.failoverPrimaryRetryCooldownSeconds)))
          : undefined;
      const profileRoutingEnabled = value.profileRoutingEnabled === true;
      const preferStrongForVerification =
        typeof value.preferStrongForVerification === "boolean"
          ? value.preferStrongForVerification
          : undefined;
      if (
        apiKey ||
        model ||
        baseUrl ||
        value.reasoningEffort ||
        (cachedModels && cachedModels.length > 0) ||
        strongModelKey ||
        cheapModelKey ||
        automatedTaskModelKey ||
        hasFallbackProviders ||
        typeof failoverPrimaryRetryCooldownSeconds === "number" ||
        profileRoutingEnabled ||
        typeof preferStrongForVerification === "boolean"
      ) {
        sanitized[key] = {
          ...(apiKey ? { apiKey } : {}),
          ...(model ? { model } : {}),
          ...(baseUrl ? { baseUrl } : {}),
          ...(value.reasoningEffort ? { reasoningEffort: value.reasoningEffort } : {}),
          ...(cachedModels && cachedModels.length > 0 ? { cachedModels } : {}),
          ...(strongModelKey ? { strongModelKey } : {}),
          ...(cheapModelKey ? { cheapModelKey } : {}),
          ...(automatedTaskModelKey ? { automatedTaskModelKey } : {}),
          ...(hasFallbackProviders ? { fallbackProviders } : {}),
          ...(typeof failoverPrimaryRetryCooldownSeconds === "number"
            ? { failoverPrimaryRetryCooldownSeconds }
            : {}),
          ...(profileRoutingEnabled ? { profileRoutingEnabled: true } : {}),
          ...(typeof preferStrongForVerification === "boolean"
            ? { preferStrongForVerification }
            : {}),
        };
      }
    });
    return Object.keys(sanitized).length > 0 ? sanitized : undefined;
  };

  const parseAzureDeployments = (value: string): string[] => {
    const seen = new Set<string>();
    return value
      .split(/[\n,]+/)
      .map((entry) => entry.trim())
      .filter(Boolean)
      .filter((entry) => {
        if (seen.has(entry)) {
          return false;
        }
        seen.add(entry);
        return true;
      });
  };

  const buildAzureSettings = () => {
    const deployments = parseAzureDeployments(azureDeploymentsText);
    let deployment = azureDeployment.trim();
    if (deployment) {
      if (!deployments.includes(deployment)) {
        deployments.unshift(deployment);
      }
    } else if (deployments.length > 0) {
      deployment = deployments[0];
    }

    return {
      deployment: deployment || undefined,
      deployments: deployments.length > 0 ? deployments : undefined,
    };
  };

  const buildAzureAnthropicSettings = () => {
    const deployments = parseAzureDeployments(azureAnthropicDeploymentsText);
    let deployment = azureAnthropicDeployment.trim();
    if (deployment) {
      if (!deployments.includes(deployment)) {
        deployments.unshift(deployment);
      }
    } else if (deployments.length > 0) {
      deployment = deployments[0];
    }

    return {
      deployment: deployment || undefined,
      deployments: deployments.length > 0 ? deployments : undefined,
    };
  };

  const getProviderRoutingConfig = (providerType: LLMProviderType): ProviderRoutingConfig => {
    const resolvedType = resolveCustomProviderId(providerType);
    const customEntry = CUSTOM_PROVIDER_MAP.get(resolvedType);
    if (customEntry) {
      return customProviders[resolvedType] || {};
    }

    switch (providerType) {
      case "anthropic":
        return settings.anthropic || {};
      case "bedrock":
        return settings.bedrock || {};
      case "ollama":
        return settings.ollama || {};
      case "gemini":
        return settings.gemini || {};
      case "openrouter":
        return settings.openrouter || {};
      case "openai":
        return settings.openai || {};
      case "azure":
        return settings.azure || {};
      case "azure-anthropic":
        return settings.azureAnthropic || {};
      case "groq":
        return settings.groq || {};
      case "xai":
      case "xai-oauth":
        return settings.xai || {};
      case "deepseek":
        return settings.deepseek || {};
      case "kimi":
        return settings.kimi || {};
      case "pi":
        return settings.pi || {};
      case "openai-compatible":
        return settings.openaiCompatible || {};
      case "moa":
        return settings.moa || {};
      default:
        return {};
    }
  };

  const getProviderFailoverConfig = (
    providerType: LLMProviderType,
  ): Pick<ProviderRoutingConfig, "fallbackProviders" | "failoverPrimaryRetryCooldownSeconds"> => {
    const resolvedType = resolveCustomProviderId(providerType);
    const customEntry = CUSTOM_PROVIDER_MAP.get(resolvedType);
    if (customEntry) {
      const config = customProviders[resolvedType] || {};
      return {
        fallbackProviders: Object.prototype.hasOwnProperty.call(config, "fallbackProviders")
          ? config.fallbackProviders
          : settings.fallbackProviders,
        failoverPrimaryRetryCooldownSeconds: Object.prototype.hasOwnProperty.call(
          config,
          "failoverPrimaryRetryCooldownSeconds",
        )
          ? config.failoverPrimaryRetryCooldownSeconds
          : settings.failoverPrimaryRetryCooldownSeconds,
      };
    }

    const routing =
      (() => {
        switch (providerType) {
          case "anthropic":
            return settings.anthropic;
          case "bedrock":
            return settings.bedrock;
          case "ollama":
            return settings.ollama;
          case "gemini":
            return settings.gemini;
          case "openrouter":
            return settings.openrouter;
          case "openai":
            return settings.openai;
          case "azure":
            return settings.azure;
          case "azure-anthropic":
            return settings.azureAnthropic;
          case "groq":
            return settings.groq;
          case "xai":
          case "xai-oauth":
            return settings.xai;
          case "deepseek":
            return settings.deepseek;
          case "kimi":
            return settings.kimi;
          case "pi":
            return settings.pi;
          case "openai-compatible":
            return settings.openaiCompatible;
          case "moa":
            return settings.moa;
          default:
            return undefined;
        }
      })() || {};

    const shouldInheritGlobalFallbacks = providerType !== "moa";
    return {
      fallbackProviders: Object.prototype.hasOwnProperty.call(routing, "fallbackProviders")
        ? routing.fallbackProviders
        : shouldInheritGlobalFallbacks
          ? settings.fallbackProviders
          : undefined,
      failoverPrimaryRetryCooldownSeconds: Object.prototype.hasOwnProperty.call(
        routing,
        "failoverPrimaryRetryCooldownSeconds",
      )
        ? routing.failoverPrimaryRetryCooldownSeconds
        : settings.failoverPrimaryRetryCooldownSeconds,
    };
  };

  const setProviderRoutingConfig = (
    providerType: LLMProviderType,
    updates: Partial<ProviderRoutingConfig>,
  ) => {
    const resolvedType = resolveCustomProviderId(providerType);
    const customEntry = CUSTOM_PROVIDER_MAP.get(resolvedType);
    if (customEntry) {
      setCustomProviders((prev) => ({
        ...prev,
        [resolvedType]: {
          ...prev[resolvedType],
          ...updates,
        },
      }));
      return;
    }

    const patchSettings = <T extends keyof LLMSettingsData>(key: T) =>
      setSettings((prev) => ({
        ...prev,
        [key]: {
          ...(prev[key] as Record<string, unknown> | undefined),
          ...updates,
        },
      }));

    switch (providerType) {
      case "anthropic":
        patchSettings("anthropic");
        return;
      case "bedrock":
        patchSettings("bedrock");
        return;
      case "ollama":
        patchSettings("ollama");
        return;
      case "gemini":
        patchSettings("gemini");
        return;
      case "openrouter":
        patchSettings("openrouter");
        return;
      case "openai":
        patchSettings("openai");
        return;
      case "azure":
        patchSettings("azure");
        return;
      case "azure-anthropic":
        patchSettings("azureAnthropic");
        return;
      case "groq":
        patchSettings("groq");
        return;
      case "xai":
      case "xai-oauth":
        patchSettings("xai");
        return;
      case "deepseek":
        patchSettings("deepseek");
        return;
      case "kimi":
        patchSettings("kimi");
        return;
      case "pi":
        patchSettings("pi");
        return;
      case "openai-compatible":
        patchSettings("openaiCompatible");
        return;
      case "moa":
        patchSettings("moa");
        return;
      default:
        return;
    }
  };

  const getProviderPrimaryModel = (providerType: LLMProviderType): string => {
    const resolvedType = resolveCustomProviderId(providerType);
    const customEntry = CUSTOM_PROVIDER_MAP.get(resolvedType);
    if (customEntry) {
      return customProviders[resolvedType]?.model || customEntry.defaultModel || "";
    }

    switch (providerType) {
      case "anthropic":
        return settings.modelKey || "sonnet-5-5";
      case "bedrock":
        return bedrockModel || settings.bedrock?.model || settings.modelKey || "";
      case "ollama":
        return ollamaModel || settings.ollama?.model || "";
      case "gemini":
        return geminiModel || settings.gemini?.model || "";
      case "openrouter":
        return openrouterModel || settings.openrouter?.model || "";
      case "openai":
        return openaiModel || settings.openai?.model || "";
      case "azure": {
        const azureBuilt = buildAzureSettings();
        return azureBuilt.deployment || settings.azure?.deployment || "";
      }
      case "azure-anthropic": {
        const azureAnthropicBuilt = buildAzureAnthropicSettings();
        return azureAnthropicBuilt.deployment || settings.azureAnthropic?.deployment || "";
      }
      case "groq":
        return groqModel || settings.groq?.model || "";
      case "xai":
      case "xai-oauth":
        return xaiModel || settings.xai?.model || "";
      case "deepseek":
        return deepseekModel || settings.deepseek?.model || "";
      case "kimi":
        return kimiModel || settings.kimi?.model || "";
      case "pi":
        return piModel || settings.pi?.model || "";
      case "openai-compatible":
        return openaiCompatModel || settings.openaiCompatible?.model || "";
      case "moa":
        return (
          settings.moa?.defaultPreset ||
          Object.values(settings.moa?.presets || {}).find((preset) => preset.enabled !== false)
            ?.id ||
          ""
        );
      default:
        return settings.modelKey || "";
    }
  };

  const getRoutingModelOptions = (providerType: LLMProviderType): ModelOption[] => {
    const routing = getProviderRoutingConfig(providerType);
    const deduped = new Map<string, ModelOption>();
    const addOption = (value?: string, label?: string) => {
      const normalized = value?.trim();
      if (!normalized || deduped.has(normalized)) return;
      deduped.set(normalized, {
        key: normalized,
        displayName: label || normalized,
      });
    };

    providerRoutingModels.forEach((model) => addOption(model.key, model.displayName));
    models.forEach((model) => addOption(model.key, model.displayName));
    addOption(getProviderPrimaryModel(providerType));
    addOption(routing.strongModelKey);
    addOption(routing.cheapModelKey);
    addOption(routing.automatedTaskModelKey);

    return Array.from(deduped.values());
  };

  const loadProviderModelsForType = useCallback(
    async (
      providerType: LLMProviderType,
      claudeCredentials?: ReturnType<typeof buildClaudeCredentialInput>,
    ): Promise<ModelOption[]> => {
      try {
        const providerModels =
          providerType === "anthropic"
            ? (
                await window.electronAPI.getAnthropicModels(
                  claudeCredentials || buildClaudeCredentialInput({ apiKey: anthropicApiKey }),
                )
              ).map((model) => ({
                key: model.id,
                displayName: model.displayName,
                description: model.description,
              }))
            : await window.electronAPI.getProviderModels(providerType);
        const normalized = providerModels || [];
        setProviderModelOptionsByType((prev) => ({
          ...prev,
          [providerType]: normalized,
        }));
        return normalized;
      } catch (error) {
        console.error("Failed to load provider models:", error);
        setProviderModelOptionsByType((prev) => ({
          ...prev,
          [providerType]: [],
        }));
        return [];
      }
    },
    [anthropicApiKey],
  );

  const loadProviderRoutingModels = async (
    providerType: LLMProviderType,
    claudeCredentials?: ReturnType<typeof buildClaudeCredentialInput>,
  ) => {
    const providerModels = await loadProviderModelsForType(providerType, claudeCredentials);
    setProviderRoutingModels(providerModels);
  };

  const getMoaProviderOptions = (): ProviderInfo[] => {
    return providers
      .filter((provider) => provider.type !== "moa")
      .sort((a, b) => Number(b.configured) - Number(a.configured));
  };

  const getDefaultMoaProviderType = (): LLMProviderType => {
    return (
      getMoaProviderOptions().find((provider) => provider.configured)?.type ||
      getMoaProviderOptions()[0]?.type ||
      "anthropic"
    );
  };

  const getMoaModelOptions = (
    providerType: LLMProviderType,
    currentModelKey?: string,
  ): ModelOption[] => {
    const deduped = new Map<string, ModelOption>();
    const addOption = (value?: string, label?: string) => {
      const normalized = value?.trim();
      if (!normalized || deduped.has(normalized)) return;
      deduped.set(normalized, { key: normalized, displayName: label || normalized });
    };
    for (const model of providerModelOptionsByType[providerType] || []) {
      addOption(model.key, model.displayName);
    }
    addOption(getProviderPrimaryModel(providerType));
    addOption(currentModelKey);
    return Array.from(deduped.values());
  };

  const createDefaultMoaSlot = (
    providerType: LLMProviderType = getDefaultMoaProviderType(),
  ): MoaModelSlot => {
    return {
      providerType,
      modelKey:
        providerModelOptionsByType[providerType]?.[0]?.key ||
        getProviderPrimaryModel(providerType) ||
        "",
    };
  };

  const updateMoaPreset = (presetId: string, updater: (preset: MoaPreset) => MoaPreset) => {
    setSettings((prev) => {
      const presets = { ...prev.moa?.presets };
      const existing = presets[presetId];
      if (!existing) return prev;
      const updated = updater(existing);
      presets[presetId] = updated;
      const defaultPreset = prev.moa?.defaultPreset || presetId;
      return {
        ...prev,
        modelKey: prev.providerType === "moa" ? defaultPreset : prev.modelKey,
        moa: {
          ...prev.moa,
          defaultPreset,
          presets,
        },
      };
    });
  };

  const handleAddMoaPreset = () => {
    const providerOptions = getMoaProviderOptions();
    const aggregatorProvider =
      providerOptions.find((provider) => provider.configured)?.type ||
      providerOptions[0]?.type ||
      "anthropic";
    const referenceProvider =
      providerOptions.find((provider) => provider.type !== aggregatorProvider)?.type ||
      aggregatorProvider;
    const id = `mixture-${Date.now().toString(36)}`;
    const preset: MoaPreset = {
      id,
      name: DEFAULT_MOA_PRESET_NAME,
      enabled: true,
      referenceModels: [createDefaultMoaSlot(referenceProvider)],
      aggregator: createDefaultMoaSlot(aggregatorProvider),
      maxReferenceTokens: 1024,
      maxReferenceCharsPerModel: 12000,
      concurrency: 4,
    };
    void loadProviderModelsForType(aggregatorProvider);
    void loadProviderModelsForType(referenceProvider);
    setSettings((prev) => ({
      ...prev,
      providerType: "moa",
      modelKey: id,
      moa: {
        ...prev.moa,
        defaultPreset: id,
        presets: {
          ...prev.moa?.presets,
          [id]: preset,
        },
      },
    }));
  };

  const handleDeleteMoaPreset = (presetId: string) => {
    setSettings((prev) => {
      const presets = { ...prev.moa?.presets };
      delete presets[presetId];
      const nextDefault =
        prev.moa?.defaultPreset === presetId
          ? Object.values(presets).find((preset) => preset.enabled !== false)?.id
          : prev.moa?.defaultPreset;
      return {
        ...prev,
        modelKey: prev.providerType === "moa" && nextDefault ? nextDefault : prev.modelKey,
        moa: {
          ...prev.moa,
          defaultPreset: nextDefault,
          presets,
        },
      };
    });
  };

  const updateMoaSlotProvider = (
    presetId: string,
    slotKind: "aggregator" | "reference",
    providerType: LLMProviderType,
    referenceIndex?: number,
  ) => {
    void loadProviderModelsForType(providerType);
    const nextSlot = createDefaultMoaSlot(providerType);
    updateMoaPreset(presetId, (preset) => {
      if (slotKind === "aggregator") {
        return { ...preset, aggregator: nextSlot };
      }
      const references = [...preset.referenceModels];
      if (typeof referenceIndex === "number") {
        references[referenceIndex] = nextSlot;
      }
      return { ...preset, referenceModels: references };
    });
  };

  const updateMoaReference = (presetId: string, index: number, patch: Partial<MoaModelSlot>) => {
    updateMoaPreset(presetId, (preset) => {
      const references = [...preset.referenceModels];
      references[index] = { ...references[index], ...patch };
      return { ...preset, referenceModels: references };
    });
  };

  const sanitizeMoaSlot = (slot?: MoaModelSlot): MoaModelSlot | null => {
    const providerType = slot?.providerType;
    const modelKey = slot?.modelKey?.trim();
    if (!providerType || providerType === "moa" || !modelKey) return null;
    return {
      providerType,
      modelKey,
      ...(typeof slot.maxTokens === "number" && Number.isFinite(slot.maxTokens)
        ? { maxTokens: Math.max(1, Math.floor(slot.maxTokens)) }
        : {}),
      ...(typeof slot.temperature === "number" && Number.isFinite(slot.temperature)
        ? { temperature: Math.max(0, Math.min(2, slot.temperature)) }
        : {}),
      ...(slot.roleInstruction?.trim() ? { roleInstruction: slot.roleInstruction.trim() } : {}),
    };
  };

  const sanitizeMoaPresets = (presets?: Record<string, MoaPreset>): Record<string, MoaPreset> => {
    const sanitized: Record<string, MoaPreset> = {};
    for (const [presetId, preset] of Object.entries(presets || {})) {
      const id = preset.id?.trim() || presetId.trim();
      const aggregator = sanitizeMoaSlot(preset.aggregator);
      const referenceModels = (preset.referenceModels || [])
        .map((slot) => sanitizeMoaSlot(slot))
        .filter(Boolean) as MoaModelSlot[];
      if (!id || !aggregator || referenceModels.length === 0) continue;
      sanitized[id] = {
        id,
        name: preset.name?.trim() ? preset.name : id,
        ...(preset.description?.trim() ? { description: preset.description.trim() } : {}),
        enabled: preset.enabled !== false,
        referenceModels: referenceModels.slice(0, 8),
        aggregator,
        ...(typeof preset.maxReferenceTokens === "number" &&
        Number.isFinite(preset.maxReferenceTokens)
          ? {
              maxReferenceTokens: Math.max(
                64,
                Math.min(8192, Math.floor(preset.maxReferenceTokens)),
              ),
            }
          : {}),
        ...(typeof preset.maxReferenceCharsPerModel === "number" &&
        Number.isFinite(preset.maxReferenceCharsPerModel)
          ? {
              maxReferenceCharsPerModel: Math.max(
                500,
                Math.min(50000, Math.floor(preset.maxReferenceCharsPerModel)),
              ),
            }
          : {}),
        ...(typeof preset.concurrency === "number" && Number.isFinite(preset.concurrency)
          ? {
              concurrency: Math.max(1, Math.min(8, Math.floor(preset.concurrency))),
            }
          : {}),
      };
    }
    return sanitized;
  };

  const loadClaudeModels = async (
    currentModelKeyOverride?: string,
    claudeCredentials?: ReturnType<typeof buildClaudeCredentialInput>,
  ): Promise<ModelOption[]> => {
    try {
      setLoadingClaudeModels(true);
      const models = await window.electronAPI.getAnthropicModels(
        claudeCredentials || buildClaudeCredentialInput({ apiKey: anthropicApiKey }),
      );
      const providerModels = (models || []).map((model) => ({
        key: model.id,
        displayName: model.displayName,
        description: model.description,
      }));
      setProviderModelOptionsByType((prev) => ({
        ...prev,
        anthropic: providerModels,
      }));
      setModels(providerModels);
      const nextModelKey = selectClaudeModelKey(providerModels, currentModelKeyOverride);
      setSettings((prev) => {
        if (prev.providerType !== "anthropic") return prev;
        if (prev.modelKey === nextModelKey) {
          return prev;
        }
        return {
          ...prev,
          modelKey: nextModelKey,
        };
      });
      onSettingsChanged?.();
      return providerModels;
    } catch (error) {
      console.error("Failed to load Claude models:", error);
      setModels([]);
      return [];
    } finally {
      setLoadingClaudeModels(false);
    }
  };

  const getFailoverModelOptions = (
    providerType: LLMProviderType,
    currentModelKey?: string,
  ): SearchableSelectOption[] => {
    const deduped = new Map<string, SearchableSelectOption>();
    const addOption = (value?: string, label?: string) => {
      const normalized = value?.trim();
      if (!normalized || deduped.has(normalized)) return;
      deduped.set(normalized, {
        value: normalized,
        label: label || normalized,
      });
    };

    for (const model of providerModelOptionsByType[providerType] || []) {
      addOption(model.key, model.displayName);
    }
    addOption(getProviderPrimaryModel(providerType));
    addOption(currentModelKey);

    return Array.from(deduped.values());
  };

  const configuredFallbackProviderOptions = providers.filter((provider) => provider.configured);

  useEffect(() => {
    if (!azureDeployment) {
      const deployments = parseAzureDeployments(azureDeploymentsText);
      if (deployments[0]) {
        setAzureDeployment(deployments[0]);
      }
    }
  }, [azureDeploymentsText, azureDeployment]);

  useEffect(() => {
    if (!azureUsesFixedEfforts) return;
    if (azureReasoningEffort === "none") setAzureReasoningEffort("low");
    if (azureReasoningEffort === "extra_high") setAzureReasoningEffort("xhigh");
  }, [azureUsesFixedEfforts, azureReasoningEffort]);

  useEffect(() => {
    if (!azureAnthropicDeployment) {
      const deployments = parseAzureDeployments(azureAnthropicDeploymentsText);
      if (deployments[0]) {
        setAzureAnthropicDeployment(deployments[0]);
      }
    }
  }, [azureAnthropicDeploymentsText, azureAnthropicDeployment]);

  const loadConfigStatus = async () => {
    try {
      setLoading(true);
      // Load config status which includes settings, providers, and models
      const configStatus = await window.electronAPI.getLLMConfigStatus();

      // Set providers
      setProviders(configStatus.providers || []);
      setModels(configStatus.models || []);
      setProviderModelOptionsByType((prev) => ({
        ...prev,
        [configStatus.currentProvider]: configStatus.models || [],
      }));

      // Load full settings separately for bedrock config
      const loadedSettings = await window.electronAPI.getLLMSettings();
      setSettings(loadedSettings);
      if (window.electronAPI?.getLLMRoutingStatus) {
        try {
          setRoutingRuntime(await window.electronAPI.getLLMRoutingStatus());
        } catch (error) {
          console.error("Failed to load LLM routing status:", error);
          setRoutingRuntime(null);
        }
      }
      if (loadedSettings.customProviders) {
        const normalized = { ...loadedSettings.customProviders };
        if (normalized["kimi-coding"] && !normalized["kimi-code"]) {
          normalized["kimi-code"] = normalized["kimi-coding"];
        }
        if (normalized["kimi-coding"]) {
          delete normalized["kimi-coding"];
        }
        setCustomProviders(normalized);
      } else {
        setCustomProviders({});
      }
      const loadedClaudeCredentials = buildClaudeCredentialInput(loadedSettings.anthropic);

      if (loadedSettings.anthropic?.apiKey) {
        setAnthropicApiKey(loadedSettings.anthropic.apiKey);
      }
      setAnthropicSignInRemoved(loadedSettings.anthropic?.legacySignInRemoved === true);

      await loadProviderRoutingModels(
        loadedSettings.providerType as LLMProviderType,
        loadedClaudeCredentials,
      );
      if (loadedSettings.providerType === "anthropic") {
        const providerModels = await loadClaudeModels(
          loadedSettings.modelKey,
          loadedClaudeCredentials,
        );
        const nextModelKey = selectClaudeModelKey(providerModels, loadedSettings.modelKey);
        if (nextModelKey && nextModelKey !== loadedSettings.modelKey) {
          setSettings((prev) => ({ ...prev, modelKey: nextModelKey }));
        }
      }

      // Set form state from loaded settings
      if (loadedSettings.bedrock?.region) {
        setAwsRegion(loadedSettings.bedrock.region);
      }
      if (loadedSettings.bedrock?.profile) {
        setAwsProfile(loadedSettings.bedrock.profile);
      }
      setUseDefaultCredentials(loadedSettings.bedrock?.useDefaultCredentials ?? true);

      // Set Ollama form state
      if (loadedSettings.ollama?.baseUrl) {
        setOllamaBaseUrl(loadedSettings.ollama.baseUrl);
      }
      if (loadedSettings.ollama?.model) {
        setOllamaModel(loadedSettings.ollama.model);
      }
      if (loadedSettings.ollama?.apiKey) {
        setOllamaApiKey(loadedSettings.ollama.apiKey);
      }

      // Set Gemini form state
      if (loadedSettings.gemini?.apiKey) {
        setGeminiApiKey(loadedSettings.gemini.apiKey);
      }
      if (loadedSettings.gemini?.model) {
        setGeminiModel(loadedSettings.gemini.model);
      }

      // Set OpenRouter form state
      if (loadedSettings.openrouter?.apiKey) {
        setOpenrouterApiKey(loadedSettings.openrouter.apiKey);
      }
      if (loadedSettings.openrouter?.baseUrl) {
        setOpenrouterBaseUrl(loadedSettings.openrouter.baseUrl);
      }
      if (loadedSettings.openrouter?.model) {
        setOpenrouterModel(loadedSettings.openrouter.model);
      }
      setOpenrouterParetoMinCodingScore(
        typeof loadedSettings.openrouter?.paretoMinCodingScore === "number"
          ? String(loadedSettings.openrouter.paretoMinCodingScore)
          : "",
      );

      // Set Jev structured-decision form state
      const loadedJev = loadedSettings.jev;
      const loadedJevEnabled = loadedJev?.enabled === true;
      setJevEnabled(loadedJevEnabled);
      setJevProvider(loadedJev?.provider ?? "typesafe");
      setJevTypesafeApiKey("");
      setJevTypesafeKeyConfigured(loadedJev?.typesafe?.apiKeyConfigured === true);
      setJevTypesafeClearKey(false);
      setJevTypesafeBaseUrl(loadedJev?.typesafe?.baseUrl ?? "https://api.typesafe.ai");
      setJevTypesafeModel(loadedJev?.typesafe?.model ?? "jev-latest");
      setJevOpenRouterBaseUrl(loadedJev?.openrouter?.baseUrl ?? "https://openrouter.ai");
      setJevOpenRouterModel(loadedJev?.openrouter?.model ?? "~typesafe/jev-latest");
      setJevReuseOpenRouterKey(
        loadedJev?.openrouter ? loadedJev.openrouter.reuseOpenRouterKey === true : true,
      );
      setJevTeamSelectionEnabled(loadedJev?.teamSelectionEnabled === true);
      setJevHarnessEnabled(loadedJevEnabled && loadedJev?.harnessEnabled === true);
      setJevToolReviewMode(
        loadedJevEnabled &&
          (loadedJev?.toolReviewMode === "observe" || loadedJev?.toolReviewMode === "active")
          ? loadedJev.toolReviewMode
          : "off",
      );
      setJevModelRoutingEnabled(loadedJev?.modelRoutingEnabled !== false);
      setJevAdaptiveStrategyEnabled(loadedJev?.adaptiveStrategyEnabled !== false);
      setJevBrowserActionSelectionEnabled(loadedJev?.browserActionSelectionEnabled !== false);
      setJevLoopControlEnabled(loadedJev?.loopControlEnabled !== false);
      setJevContextCompactionEnabled(loadedJev?.contextCompactionEnabled !== false);
      setJevSkillToolSelectionEnabled(loadedJev?.skillToolSelectionEnabled !== false);
      setJevOutputGuardrailsEnabled(loadedJev?.outputGuardrailsEnabled !== false);

      // Set OpenAI form state
      if (loadedSettings.openai?.apiKey) {
        setOpenaiApiKey(loadedSettings.openai.apiKey);
      }
      if (loadedSettings.openai?.model) {
        setOpenaiModel(loadedSettings.openai.model);
      }
      setOpenaiReasoningEffort(resolveOpenAIReasoningEffort(loadedSettings.openai));
      setOpenaiTextVerbosity(resolveOpenAITextVerbosity(loadedSettings.openai));
      // Set OpenAI auth method and OAuth status
      if (loadedSettings.openai?.authMethod) {
        setOpenaiAuthMethod(loadedSettings.openai.authMethod);
        // If authMethod is 'oauth', check if tokens are available
        if (loadedSettings.openai.authMethod === "oauth") {
          setOpenaiOAuthVariant(loadedSettings.openai.oauthVariant === "siwc" ? "siwc" : "codex");
          if (!loadedSettings.openai.model) {
            setOpenaiModel(recommendChatGPTModelForPlan(loadedSettings.openai.chatgptPlanType));
          }
          if (
            loadedSettings.openai.accessToken ||
            loadedSettings.openai.refreshToken ||
            (loadedSettings.openai as Any).accessTokenConfigured ||
            (loadedSettings.openai as Any).refreshTokenConfigured
          ) {
            // Tokens available - fully connected
            setOpenaiOAuthConnected(true);
          } else {
            // Auth method is OAuth but tokens missing (decryption failed or expired)
            // Keep authMethod as oauth so user knows they configured it, but not connected
            setOpenaiOAuthConnected(false);
            console.log(
              "[Settings] OpenAI OAuth configured but tokens unavailable - re-authentication required",
            );
          }
        }
      } else if (loadedSettings.openai?.accessToken) {
        // Legacy: accessToken present but no authMethod set
        setOpenaiOAuthConnected(true);
        setOpenaiAuthMethod("oauth");
      }

      // Set Azure OpenAI form state
      if (loadedSettings.azure?.apiKey) {
        setAzureApiKey(loadedSettings.azure.apiKey);
      }
      if (loadedSettings.azure?.endpoint) {
        setAzureEndpoint(loadedSettings.azure.endpoint);
      }
      {
        const loadedDeployments =
          loadedSettings.azure?.deployments && loadedSettings.azure.deployments.length > 0
            ? loadedSettings.azure.deployments
            : loadedSettings.azure?.deployment
              ? [loadedSettings.azure.deployment]
              : [];
        if (loadedDeployments.length > 0) {
          setAzureDeploymentsText(loadedDeployments.join("\n"));
        }
        const selectedDeployment = loadedSettings.azure?.deployment || loadedDeployments[0];
        if (selectedDeployment) {
          setAzureDeployment(selectedDeployment);
        }
      }
      if (loadedSettings.azure?.apiVersion) {
        setAzureApiVersion(loadedSettings.azure.apiVersion);
      }
      setAzureReasoningEffort(loadedSettings.azure?.reasoningEffort || "medium");

      // Set Azure Anthropic form state
      if (loadedSettings.azureAnthropic?.apiKey) {
        setAzureAnthropicApiKey(loadedSettings.azureAnthropic.apiKey);
      }
      if (loadedSettings.azureAnthropic?.endpoint) {
        setAzureAnthropicEndpoint(loadedSettings.azureAnthropic.endpoint);
      }
      {
        const loadedDeployments =
          loadedSettings.azureAnthropic?.deployments &&
          loadedSettings.azureAnthropic.deployments.length > 0
            ? loadedSettings.azureAnthropic.deployments
            : loadedSettings.azureAnthropic?.deployment
              ? [loadedSettings.azureAnthropic.deployment]
              : [];
        if (loadedDeployments.length > 0) {
          setAzureAnthropicDeploymentsText(loadedDeployments.join("\n"));
        }
        const selectedDeployment =
          loadedSettings.azureAnthropic?.deployment || loadedDeployments[0];
        if (selectedDeployment) {
          setAzureAnthropicDeployment(selectedDeployment);
        }
      }
      if (loadedSettings.azureAnthropic?.apiVersion) {
        setAzureAnthropicApiVersion(loadedSettings.azureAnthropic.apiVersion);
      }

      // Set Groq form state
      if (loadedSettings.groq?.apiKey) {
        setGroqApiKey(loadedSettings.groq.apiKey);
      }
      if (loadedSettings.groq?.baseUrl) {
        setGroqBaseUrl(loadedSettings.groq.baseUrl);
      }
      if (loadedSettings.groq?.model) {
        setGroqModel(loadedSettings.groq.model);
      }

      // Set xAI form state
      if (loadedSettings.xai?.apiKey) {
        setXaiApiKey(loadedSettings.xai.apiKey);
      }
      if (loadedSettings.xai?.baseUrl) {
        setXaiBaseUrl(loadedSettings.xai.baseUrl);
      }
      if (loadedSettings.xai?.model) {
        setXaiModel(loadedSettings.xai.model);
      }
      setXaiOAuthConnected(
        Boolean(
          (loadedSettings.xai?.accessToken && loadedSettings.xai?.refreshToken) ||
          (loadedSettings.xai as Any)?.accessTokenConfigured ||
          (loadedSettings.xai as Any)?.refreshTokenConfigured,
        ),
      );

      // Set DeepSeek form state
      if (loadedSettings.deepseek?.apiKey) {
        setDeepseekApiKey(loadedSettings.deepseek.apiKey);
      }
      if (loadedSettings.deepseek?.baseUrl) {
        setDeepseekBaseUrl(loadedSettings.deepseek.baseUrl);
      }
      if (loadedSettings.deepseek?.model) {
        setDeepseekModel(loadedSettings.deepseek.model);
      }

      // Set Kimi form state
      if (loadedSettings.kimi?.apiKey) {
        setKimiApiKey(loadedSettings.kimi.apiKey);
      }
      if (loadedSettings.kimi?.baseUrl) {
        setKimiBaseUrl(loadedSettings.kimi.baseUrl);
      }
      if (loadedSettings.kimi?.model) {
        setKimiModel(loadedSettings.kimi.model);
      }

      // Set Pi form state
      if (loadedSettings.pi?.provider) {
        setPiProvider(loadedSettings.pi.provider);
      }
      if (loadedSettings.pi?.apiKey) {
        setPiApiKey(loadedSettings.pi.apiKey);
      }
      if (loadedSettings.pi?.model) {
        setPiModel(loadedSettings.pi.model);
      }

      // Set OpenAI-compatible form state
      if (loadedSettings.openaiCompatible?.baseUrl) {
        setOpenaiCompatBaseUrl(loadedSettings.openaiCompatible.baseUrl);
      }
      if (loadedSettings.openaiCompatible?.apiKey) {
        setOpenaiCompatApiKey(loadedSettings.openaiCompatible.apiKey);
      }
      if (loadedSettings.openaiCompatible?.model) {
        setOpenaiCompatModel(loadedSettings.openaiCompatible.model);
      }
      if (loadedSettings.cachedOpenAICompatibleModels) {
        setOpenaiCompatModels(loadedSettings.cachedOpenAICompatibleModels);
      }

      // Image generation (text-to-image) settings
      if (loadedSettings.imageGeneration?.defaultProvider) {
        setImageGenDefaultProvider(loadedSettings.imageGeneration.defaultProvider);
      } else {
        setImageGenDefaultProvider("");
      }
      if (loadedSettings.imageGeneration?.defaultModel) {
        setImageGenDefaultModel(loadedSettings.imageGeneration.defaultModel);
      } else {
        setImageGenDefaultModel("");
      }
      if (loadedSettings.imageGeneration?.backupProvider) {
        setImageGenBackupProvider(loadedSettings.imageGeneration.backupProvider);
      } else {
        setImageGenBackupProvider("");
      }
      if (loadedSettings.imageGeneration?.backupModel) {
        setImageGenBackupModel(loadedSettings.imageGeneration.backupModel);
      } else {
        setImageGenBackupModel("");
      }
      const ig = loadedSettings.imageGeneration;
      setImageOpenAIApiKey(ig?.openai?.apiKey ?? "");
      setImageOpenAIModel(ig?.openai?.model ?? "gpt-image-2");
      setImageAzureApiKey(ig?.azure?.imageApiKey ?? "");
      setImageAzureEndpoint(ig?.azure?.imageEndpoint ?? "");
      setImageAzureDeployment(ig?.azure?.imageDeployment ?? "");
      setImageAzureApiVersion(ig?.azure?.imageApiVersion ?? "2024-02-15-preview");
      setImageGeminiApiKey(ig?.gemini?.apiKey ?? "");
      setImageGeminiModel(ig?.gemini?.model ?? "nano-banana-2");
      setImageOpenRouterApiKey(ig?.openrouter?.apiKey ?? "");
      setImageOpenRouterBaseUrl(ig?.openrouter?.baseUrl ?? "");
      setImageOpenRouterModel(ig?.openrouter?.model ?? "openai/gpt-image-2");
      setImageOpenAICodexModel("gpt-image-2");
      setImageOpenAITimeoutSeconds(String(ig?.timeouts?.openai ?? 300));
      setImageOpenAICodexTimeoutSeconds(String(ig?.timeouts?.openaiCodex ?? 300));
      setImageAzureTimeoutSeconds(String(ig?.timeouts?.azure ?? 300));
      setImageOpenRouterTimeoutSeconds(String(ig?.timeouts?.openrouter ?? 300));
      setImageGeminiTimeoutSeconds(String(ig?.timeouts?.gemini ?? 300));

      // Video generation settings
      const vg = loadedSettings.videoGeneration;
      // Settings saved before the Sora providers were retired may still name them.
      const savedVideoDefault = vg?.defaultProvider;
      if (isVideoProviderId(savedVideoDefault)) setVideoDefaultProvider(savedVideoDefault);
      const savedVideoFallback = vg?.fallbackProvider;
      if (isVideoProviderId(savedVideoFallback)) setVideoFallbackProvider(savedVideoFallback);
      const vgCompat = vg?.openaiCompatible;
      if (vgCompat?.apiKey) setVideoOpenAICompatApiKey(vgCompat.apiKey);
      if (vgCompat?.baseUrl) setVideoOpenAICompatBaseUrl(vgCompat.baseUrl);
      if (vgCompat?.model) setVideoOpenAICompatModel(vgCompat.model);
      if (vgCompat?.defaultDuration) setVideoOpenAICompatDuration(String(vgCompat.defaultDuration));
      if (vgCompat?.defaultAspectRatio)
        setVideoOpenAICompatAspectRatio(vgCompat.defaultAspectRatio);
      if (vgCompat?.defaultResolution) setVideoOpenAICompatResolution(vgCompat.defaultResolution);
      if (vg?.gemini?.defaultModel) setVideoGeminiModel(vg.gemini.defaultModel);
      if (vg?.gemini?.defaultDuration) setVideoGeminiDuration(String(vg.gemini.defaultDuration));
      if (vg?.gemini?.defaultAspectRatio) setVideoGeminiAspectRatio(vg.gemini.defaultAspectRatio);
      if (vg?.vertex?.model) setVideoVertexModel(vg.vertex.model);
      if (vg?.vertex?.projectId) setVideoVertexProjectId(vg.vertex.projectId);
      if (vg?.vertex?.location) setVideoVertexLocation(vg.vertex.location);
      if (vg?.vertex?.outputGcsUri) setVideoVertexOutputGcsUri(vg.vertex.outputGcsUri);
      if (vg?.vertex?.accessToken) setVideoVertexAccessToken(vg.vertex.accessToken);
      if (vg?.vertex?.defaultDuration) setVideoVertexDuration(String(vg.vertex.defaultDuration));
      if (vg?.vertex?.defaultAspectRatio) setVideoVertexAspectRatio(vg.vertex.defaultAspectRatio);
      if (vg?.kling?.apiKey) setVideoKlingApiKey(vg.kling.apiKey);
      if (vg?.kling?.baseUrl) setVideoKlingBaseUrl(vg.kling.baseUrl);
      if (vg?.kling?.model) setVideoKlingModel(vg.kling.model);
      if (vg?.kling?.defaultDuration) setVideoKlingDuration(String(vg.kling.defaultDuration));
      if (vg?.kling?.defaultAspectRatio) setVideoKlingAspectRatio(vg.kling.defaultAspectRatio);
      if (vg?.local?.pythonPath) setVideoLocalPythonPath(vg.local.pythonPath);
      if (vg?.local?.modelDir) setVideoLocalModelDir(vg.local.modelDir);
      if (vg?.local?.steps) setVideoLocalSteps(String(vg.local.steps));

      // Set Bedrock form state (access key and secret key are set earlier)
      if (loadedSettings.bedrock?.accessKeyId) {
        setAwsAccessKeyId(loadedSettings.bedrock.accessKeyId);
      }
      if (loadedSettings.bedrock?.secretAccessKey) {
        setAwsSecretAccessKey(loadedSettings.bedrock.secretAccessKey);
      }
      if (loadedSettings.bedrock?.model) {
        setBedrockModel(loadedSettings.bedrock.model);
      }

      // Populate dropdown arrays from cached models
      if (loadedSettings.cachedGeminiModels && loadedSettings.cachedGeminiModels.length > 0) {
        setGeminiModels(
          loadedSettings.cachedGeminiModels.map((m: Any) => ({
            name: m.key,
            displayName: m.displayName,
            description: m.description,
          })),
        );
      }
      if (
        loadedSettings.cachedOpenRouterModels &&
        loadedSettings.cachedOpenRouterModels.length > 0
      ) {
        setOpenrouterModels(
          loadedSettings.cachedOpenRouterModels.map((m: Any) => ({
            id: m.key,
            name: m.displayName,
            context_length: m.contextLength || 0,
          })),
        );
      }
      if (loadedSettings.cachedOpenAIModels && loadedSettings.cachedOpenAIModels.length > 0) {
        setOpenaiModels(
          loadedSettings.cachedOpenAIModels.map((m: Any) => ({
            id: m.key,
            name: m.displayName,
            description: m.description || "",
          })),
        );
      }
      if (loadedSettings.cachedOllamaModels && loadedSettings.cachedOllamaModels.length > 0) {
        setOllamaModels(
          loadedSettings.cachedOllamaModels.map((m: Any) => ({
            name: m.key,
            size: m.size || 0,
          })),
        );
      }
      if (loadedSettings.cachedBedrockModels && loadedSettings.cachedBedrockModels.length > 0) {
        setBedrockModels(
          loadedSettings.cachedBedrockModels.map((m: Any) => ({
            id: m.key,
            name: m.displayName,
            description: m.description || "",
          })),
        );
      }
      if (loadedSettings.cachedPiModels && loadedSettings.cachedPiModels.length > 0) {
        setPiModels(
          loadedSettings.cachedPiModels.map((m: Any) => ({
            id: m.key,
            name: m.displayName,
            description: m.description || "",
          })),
        );
      }
    } catch (error) {
      console.error("Failed to load settings:", error);
    } finally {
      setLoading(false);
    }
  };

  const loadOllamaModels = async (baseUrl?: string) => {
    try {
      setLoadingOllamaModels(true);
      const models = await window.electronAPI.getOllamaModels(baseUrl || ollamaBaseUrl);
      console.log(`[Settings] Loaded ${models?.length || 0} Ollama models`, models);
      setOllamaModels(models || []);
      // If we got models and current model isn't in the list, select the first one
      if (models && models.length > 0 && !models.some((m) => m.name === ollamaModel)) {
        setOllamaModel(models[0].name);
      }
      // Notify main page that models were refreshed (they're now cached)
      onSettingsChanged?.();
    } catch (error) {
      console.error("Failed to load Ollama models:", error);
      setOllamaModels([]);
    } finally {
      setLoadingOllamaModels(false);
    }
  };

  const loadGeminiModels = async (apiKey?: string) => {
    try {
      setLoadingGeminiModels(true);
      const models = await window.electronAPI.getGeminiModels(apiKey || geminiApiKey);
      setGeminiModels(models || []);
      // If we got models and current model isn't in the list, select the first one
      if (models && models.length > 0 && !models.some((m) => m.name === geminiModel)) {
        setGeminiModel(models[0].name);
      }
      // Notify main page that models were refreshed (they're now cached)
      onSettingsChanged?.();
    } catch (error) {
      console.error("Failed to load Gemini models:", error);
      setGeminiModels([]);
    } finally {
      setLoadingGeminiModels(false);
    }
  };

  const loadOpenRouterModels = async (apiKey?: string) => {
    try {
      setLoadingOpenRouterModels(true);
      const models = await window.electronAPI.getOpenRouterModels(
        apiKey || openrouterApiKey,
        openrouterBaseUrl || undefined,
      );
      setOpenrouterModels(models || []);
      // If we got models and current model isn't in the list, select the first one
      if (models && models.length > 0 && !models.some((m) => m.id === openrouterModel)) {
        setOpenrouterModel(models[0].id);
      }
      // Notify main page that models were refreshed (they're now cached)
      onSettingsChanged?.();
    } catch (error) {
      console.error("Failed to load OpenRouter models:", error);
      setOpenrouterModels([]);
    } finally {
      setLoadingOpenRouterModels(false);
    }
  };

  const loadOpenRouterImageModels = async (apiKey?: string) => {
    try {
      setLoadingOpenRouterImageModels(true);
      const models = await window.electronAPI.getOpenRouterImageModels(
        apiKey || imageOpenRouterApiKey || openrouterApiKey,
        imageOpenRouterBaseUrl || openrouterBaseUrl || undefined,
      );
      setOpenrouterImageModels(models || []);
      if (models && models.length > 0 && !imageOpenRouterModel.trim()) {
        setImageOpenRouterModel(models[0].id);
      }
    } catch (error) {
      console.error("Failed to load OpenRouter image models:", error);
      setOpenrouterImageModels([]);
    } finally {
      setLoadingOpenRouterImageModels(false);
    }
  };

  const loadOpenAIModels = async (apiKey?: string) => {
    try {
      setLoadingOpenAIModels(true);
      const models = await window.electronAPI.getOpenAIModels(apiKey);
      setOpenaiModels(models || []);
      // If we got models and no model is selected yet, select the first one
      // (Don't override custom model IDs that may not be in the list.)
      if (models && models.length > 0 && !openaiModel) {
        setOpenaiModel(models[0].id);
      }
      // Notify main page that models were refreshed (they're now cached)
      onSettingsChanged?.();
    } catch (error) {
      console.error("Failed to load OpenAI models:", error);
      setOpenaiModels([]);
    } finally {
      setLoadingOpenAIModels(false);
    }
  };

  const replaceRetiredGroqModels = () => {
    setGroqModel((current) => currentGroqModel(current) ?? current);
    // Routing copies the main model when Groq is first selected, so move those too.
    const routing = getProviderRoutingConfig("groq");
    setProviderRoutingConfig("groq", {
      strongModelKey: currentGroqModel(routing.strongModelKey),
      cheapModelKey: currentGroqModel(routing.cheapModelKey),
      automatedTaskModelKey: currentGroqModel(routing.automatedTaskModelKey),
    });
  };

  const loadGroqModels = async (apiKey?: string) => {
    try {
      setLoadingGroqModels(true);
      const models = await window.electronAPI.getGroqModels(
        apiKey || groqApiKey,
        groqBaseUrl || undefined,
      );
      setGroqModels(models || []);
      // The user may have picked another model while the list was loading.
      setGroqModel((current) => selectGroqModel(models || [], current));
      onSettingsChanged?.();
    } catch (error) {
      console.error("Failed to load Groq models:", error);
      setGroqModels([]);
    } finally {
      setLoadingGroqModels(false);
    }
  };

  const loadXAIModels = async (apiKey?: string) => {
    try {
      setLoadingXaiModels(true);
      const models = await window.electronAPI.getXAIModels(
        apiKey || xaiApiKey,
        xaiBaseUrl || undefined,
      );
      setXaiModels(models || []);
      if (models && models.length > 0 && !models.some((m) => m.id === xaiModel)) {
        setXaiModel(models[0].id);
      }
      onSettingsChanged?.();
    } catch (error) {
      console.error("Failed to load xAI models:", error);
      setXaiModels([]);
    } finally {
      setLoadingXaiModels(false);
    }
  };

  const loadDeepSeekModels = async (apiKey?: string) => {
    try {
      setLoadingDeepseekModels(true);
      const models = await window.electronAPI.getDeepSeekModels(
        apiKey || deepseekApiKey,
        deepseekBaseUrl || undefined,
      );
      const availableModels = models && models.length > 0 ? models : DEFAULT_DEEPSEEK_MODELS;
      setDeepseekModels(availableModels);
      if (availableModels.length > 0 && !availableModels.some((m) => m.id === deepseekModel)) {
        setDeepseekModel(availableModels[0].id);
      }
      onSettingsChanged?.();
    } catch (error) {
      console.error("Failed to load DeepSeek models:", error);
      setDeepseekModels(DEFAULT_DEEPSEEK_MODELS);
    } finally {
      setLoadingDeepseekModels(false);
    }
  };

  const loadKimiModels = async (apiKey?: string) => {
    try {
      setLoadingKimiModels(true);
      const models = await window.electronAPI.getKimiModels(
        apiKey || kimiApiKey,
        kimiBaseUrl || undefined,
      );
      setKimiModels(models || []);
      if (models && models.length > 0 && !models.some((m) => m.id === kimiModel)) {
        setKimiModel(models[0].id);
      }
      onSettingsChanged?.();
    } catch (error) {
      console.error("Failed to load Kimi models:", error);
      setKimiModels([]);
    } finally {
      setLoadingKimiModels(false);
    }
  };

  const loadPiModels = async (provider?: string) => {
    try {
      setLoadingPiModels(true);
      const resolvedProvider = provider || piProvider;
      const models = await window.electronAPI.getPiModels(resolvedProvider);
      setPiModels(models || []);
      if (models && models.length > 0 && !models.some((m) => m.id === piModel)) {
        setPiModel(models[0].id);
      }
      onSettingsChanged?.();
    } catch (error) {
      console.error("Failed to load Pi models:", error);
      setPiModels([]);
    } finally {
      setLoadingPiModels(false);
    }
  };

  const loadPiProviders = async () => {
    try {
      const providers = await window.electronAPI.getPiProviders();
      setPiProviders(providers || []);
    } catch (error) {
      console.error("Failed to load Pi providers:", error);
    }
  };

  const loadOpenAICompatibleModels = async (
    baseUrl?: string,
    apiKey?: string,
    options: { reportErrors?: boolean } = {},
  ) => {
    try {
      setLoadingOpenAICompatModels(true);
      const resolvedBaseUrl = baseUrl || openaiCompatBaseUrl;
      if (!resolvedBaseUrl) return;
      if (options.reportErrors) setTestResult(null);
      const models = await window.electronAPI.getOpenAICompatibleModels(
        resolvedBaseUrl,
        apiKey || openaiCompatApiKey || undefined,
      );
      setOpenaiCompatModels(models || []);
      if (models && models.length > 0 && !models.some((m) => m.key === openaiCompatModel)) {
        setOpenaiCompatModel(models[0].key);
      }
      onSettingsChanged?.();
    } catch (error) {
      console.error("Failed to load OpenAI-compatible models:", error);
      // Keep the list already shown: the request failed, the endpoint did not report no models.
      // "Fetch Models" says why; the quiet load when the provider opens does not.
      if (options.reportErrors) setTestResult({ success: false, error: ipcErrorMessage(error) });
    } finally {
      setLoadingOpenAICompatModels(false);
    }
  };

  const loadCustomProviderModels = async (providerType: LLMProviderType) => {
    const resolvedType = resolveCustomProviderId(providerType);
    const customEntry = CUSTOM_PROVIDER_MAP.get(resolvedType);
    if (!customEntry) return;

    try {
      setLoadingCustomProviderModels(true);
      setTestResult(null);
      setCustomModelDiscoveryError(null);
      const currentConfig = customProviders[resolvedType] || {};
      let models: Array<{ key: string; displayName: string; description: string }>;
      let discoverySuccess = true;
      let discoveryMessage: string | undefined;
      if (resolvedType === "atomic-chat") {
        const discovery = await window.electronAPI.discoverAtomicChatModels({
          apiKey: currentConfig.apiKey,
          baseUrl: currentConfig.baseUrl || customEntry.baseUrl,
        });
        models = discovery.models.map((model) => ({
          key: model.id,
          displayName: model.name || model.id,
          description:
            customEntry.description || translate(getLanguage(), "settings.general.atomicChatModel"),
        }));
        discoverySuccess = discovery.status === "success" && models.length > 0;
        if (!discoverySuccess) {
          const messages: Record<string, string> = {
            valid_empty: translate(getLanguage(), "settings.general.atomicChatValidEmpty"),
            unreachable: translate(getLanguage(), "settings.general.atomicChatUnreachable"),
            authentication_rejected: translate(
              getLanguage(),
              "settings.general.atomicChatAuthRejected",
            ),
            invalid_response: translate(
              getLanguage(),
              "settings.general.atomicChatInvalidResponse",
            ),
            cancelled: translate(getLanguage(), "settings.general.atomicChatCancelled"),
            timeout: translate(getLanguage(), "settings.general.atomicChatTimeout"),
          };
          discoveryMessage =
            messages[discovery.status] ||
            translate(getLanguage(), "settings.general.atomicChatUnexpected");
        }
      } else {
        models = await window.electronAPI.refreshCustomProviderModels(resolvedType, {
          apiKey: currentConfig.apiKey,
          baseUrl: currentConfig.baseUrl || customEntry.baseUrl,
        });
      }

      setCustomProviders((prev) => {
        const existing = prev[resolvedType] || {};
        const nextModel =
          existing.model && models.some((entry) => entry.key === existing.model)
            ? existing.model
            : models[0]?.key || existing.model;

        return {
          ...prev,
          [resolvedType]: {
            ...existing,
            ...(nextModel ? { model: nextModel } : {}),
            cachedModels:
              models.length > 0 || resolvedType !== "atomic-chat" ? models : existing.cachedModels,
          },
        };
      });
      setTestResult({
        success: discoverySuccess,
        error:
          discoveryMessage ||
          (models.length > 0
            ? undefined
            : translate(getLanguage(), "settings.general.noModelsReturned", {
                name: customEntry.name,
              })),
      });
      onSettingsChanged?.();
    } catch (error) {
      console.error(`Failed to load models for ${customEntry.name}:`, error);
      // ipcRenderer.invoke wraps main-process errors; show only the provider's message.
      const message =
        error instanceof Error
          ? error.message.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, "")
          : translate(getLanguage(), "settings.general.loadModelsForFailed", {
              name: customEntry.name,
            });
      setCustomModelDiscoveryError({ providerType: resolvedType, message });
      setTestResult({ success: false, error: message });
    } finally {
      setLoadingCustomProviderModels(false);
    }
  };

  const handleProviderSelect = (providerType: LLMProviderType) => {
    setSettings((prev) => {
      if (providerType !== "moa") return { ...prev, providerType };
      const defaultPreset =
        prev.moa?.defaultPreset ||
        Object.values(prev.moa?.presets || {}).find((preset) => preset.enabled !== false)?.id ||
        "";
      return {
        ...prev,
        providerType,
        modelKey: defaultPreset || prev.modelKey,
        moa: {
          ...prev.moa,
          defaultPreset: defaultPreset || prev.moa?.defaultPreset,
        },
      };
    });

    const resolvedCustomType = resolveCustomProviderId(providerType);
    const customEntry = CUSTOM_PROVIDER_MAP.get(resolvedCustomType);
    if (customEntry) {
      setCustomProviders((prev) => {
        const existing = prev[resolvedCustomType] || {};
        const updated: CustomProviderConfig = { ...existing };
        if (!updated.model && customEntry.defaultModel) {
          updated.model = customEntry.defaultModel;
        }
        if (!updated.baseUrl && customEntry.baseUrl) {
          updated.baseUrl = customEntry.baseUrl;
        }
        return { ...prev, [resolvedCustomType]: updated };
      });
    }

    const currentRouting = getProviderRoutingConfig(providerType);
    const providerPrimaryModel = getProviderPrimaryModel(providerType);
    if (providerPrimaryModel && (!currentRouting.strongModelKey || !currentRouting.cheapModelKey)) {
      setProviderRoutingConfig(providerType, {
        strongModelKey: currentRouting.strongModelKey || providerPrimaryModel,
        cheapModelKey: currentRouting.cheapModelKey || providerPrimaryModel,
        preferStrongForVerification:
          typeof currentRouting.preferStrongForVerification === "boolean"
            ? currentRouting.preferStrongForVerification
            : true,
      });
    }
    void loadProviderRoutingModels(providerType);

    if (providerType === "ollama") {
      loadOllamaModels();
    } else if (providerType === "anthropic") {
      loadClaudeModels(settingsRef.current.modelKey);
    } else if (providerType === "gemini") {
      loadGeminiModels();
    } else if (providerType === "openrouter") {
      loadOpenRouterModels();
    } else if (providerType === "openai") {
      loadOpenAIModels();
    } else if (providerType === "groq") {
      loadGroqModels();
    } else if (providerType === "xai" || providerType === "xai-oauth") {
      loadXAIModels();
    } else if (providerType === "deepseek") {
      loadDeepSeekModels();
    } else if (providerType === "kimi") {
      loadKimiModels();
    } else if (providerType === "pi") {
      loadPiProviders();
      loadPiModels();
    } else if (providerType === "openai-compatible") {
      if (openaiCompatBaseUrl) {
        loadOpenAICompatibleModels();
      }
    } else if (providerType === "hf-agents" || providerType === "mlx") {
      window.electronAPI.checkHf?.().then((result: Any) => {
        if (result) setHfStatus(result);
      });
      window.electronAPI.getLocalAIServerStatus?.().then((result: Any) => {
        if (result) setHfServerStatus(result);
      });
    } else if (providerType === "moa") {
      const slots = Object.values(settingsRef.current.moa?.presets || {}).flatMap((preset) => [
        preset.aggregator,
        ...(preset.referenceModels || []),
      ]);
      for (const slot of slots) {
        if (slot.providerType !== "moa") {
          void loadProviderModelsForType(slot.providerType);
        }
      }
    }
  };

  const handleOpenAIOAuthLogin = async () => {
    try {
      setOpenaiOAuthLoading(true);
      setTestResult(null);
      if (browserAuthAvailable) {
        const flow = await browserAuth.beginOpenAIBrowserSignIn();
        sessionStorage.setItem("cowork-openai-sign-in", flow.flowId);
        setBrowserSignIn(flow);
        return;
      }
      const result = await window.electronAPI.openaiOAuthStart();
      if (result.success) {
        setOpenaiOAuthConnected(true);
        setOpenaiOAuthVariant("codex");
        setOpenaiAuthMethod("oauth");
        setOpenaiApiKey(""); // Clear API key when using OAuth
        if (!openaiModel || openaiModel === "gpt-4o-mini") {
          setOpenaiModel(result.recommendedModel || "gpt-6-astra");
        }
        onSettingsChanged?.();
        // Load models after OAuth success
        loadOpenAIModels();
      } else {
        setTestResult({
          success: false,
          error: result.error || translate(getLanguage(), "settings.general.oauthFailed"),
        });
      }
    } catch (error: Any) {
      console.error("OpenAI OAuth error:", error);
      setTestResult({
        success: false,
        error: error.message || translate(getLanguage(), "settings.general.oauthFailed"),
      });
    } finally {
      setOpenaiOAuthLoading(false);
    }
  };

  const handleHfDetectHardware = async () => {
    setDetectingHardware(true);
    try {
      const result = await window.electronAPI.detectHardware?.();
      setHfHardwareOutput(result || { models: [], output: "" });
    } catch (err: Any) {
      setHfHardwareOutput({
        models: [],
        output: err.message || translate(getLanguage(), "settings.general.detectionFailed"),
      });
    } finally {
      setDetectingHardware(false);
    }
  };

  const handleLocalAIServerStart = async (providerType: "hf-agents" | "mlx") => {
    setStartingServer(true);
    try {
      const configuredModel = customProviders[providerType]?.model;
      const defaultModel = CUSTOM_PROVIDER_MAP.get(providerType)?.defaultModel;
      const model = configuredModel?.trim() || defaultModel;
      const runtimeModel =
        providerType === "mlx" && model && !model.startsWith("mlx://") ? `mlx://${model}` : model;
      const result = await window.electronAPI.startLocalAIServer?.(runtimeModel);
      if (result && !result.ok && result.error) {
        // Show error in the server log panel — NOT in hfHardwareOutput
        setServerLog({ lines: result.error.split("\n"), state: "error" });
        setStartingServer(false);
        return;
      }
      // Poll status + log every 2s while the process is alive
      // (model may be downloading — could take many minutes)
      let pollCount = 0;
      const maxPolls = 450; // 15 min max at 2s intervals
      const poll = async () => {
        const [status, log] = await Promise.all([
          window.electronAPI.getLocalAIServerStatus?.(),
          window.electronAPI.getLocalAIServerLog?.(),
        ]);
        if (status) setHfServerStatus(status);
        if (log) setServerLog(log);
        if (status?.serverRunning || !status?.processAlive || pollCount >= maxPolls) {
          if (status?.serverRunning) setServerLog(null); // clear log panel on success
          setStartingServer(false);
          return;
        }
        pollCount++;
        setTimeout(poll, 2000);
      };
      setTimeout(poll, 2000);
    } catch (err: Any) {
      setServerLog({
        lines: [
          `Error: ${
            (err as Any)?.message || translate(getLanguage(), "settings.general.unknownError")
          }`,
        ],
        state: "error",
      });
      setStartingServer(false);
    }
  };

  const handleHfStartServer = () => handleLocalAIServerStart("hf-agents");
  const handleMlxStartServer = () => handleLocalAIServerStart("mlx");

  const handleLocalAIServerStop = async () => {
    setStoppingServer(true);
    setServerLog(null);
    try {
      await window.electronAPI.stopLocalAIServer?.();
      const status = await window.electronAPI.getLocalAIServerStatus?.();
      if (status) setHfServerStatus(status);
    } finally {
      setStoppingServer(false);
    }
  };

  const handleHfStopServer = () => handleLocalAIServerStop();
  const handleMlxStopServer = () => handleLocalAIServerStop();

  const handleOpenAISiwcLogin = async () => {
    try {
      setOpenaiSiwcLoading(true);
      setTestResult(null);
      const result = await window.electronAPI.openaiSiwcStart();
      if (result.success) {
        setOpenaiOAuthConnected(true);
        setOpenaiOAuthVariant("siwc");
        setOpenaiAuthMethod("oauth");
        setOpenaiApiKey(""); // Clear API key when using OAuth
        if (!openaiModel || openaiModel === "gpt-4o-mini") {
          setOpenaiModel(result.recommendedModel || "gpt-6-astra");
        }
        onSettingsChanged?.();
        loadOpenAIModels();
      } else {
        setTestResult({
          success: false,
          error:
            result.error || translate(getLanguage(), "settings.general.signInWithChatGptFailed"),
        });
      }
    } catch (error: Any) {
      setTestResult({
        success: false,
        error:
          error.message || translate(getLanguage(), "settings.general.signInWithChatGptFailed"),
      });
    } finally {
      setOpenaiSiwcLoading(false);
    }
  };

  const handleOpenAIOAuthLogout = async () => {
    try {
      setOpenaiOAuthLoading(true);
      await window.electronAPI.openaiOAuthLogout();
      setOpenaiOAuthConnected(false);
      setOpenaiAuthMethod("api_key");
      onSettingsChanged?.();
    } catch (error: Any) {
      console.error("OpenAI OAuth logout error:", error);
    } finally {
      setOpenaiOAuthLoading(false);
    }
  };

  // The key is created and stored in main; the form then shows it like a pasted key.
  const handleOpenRouterSignIn = async () => {
    try {
      setOpenrouterSignIn("waiting");
      setTestResult(null);
      const result = await window.electronAPI.openrouterOAuthStart();
      if (!result.success) {
        setOpenrouterSignIn("idle");
        setTestResult({
          success: false,
          error:
            result.error || translate(getLanguage(), "settings.general.openRouterSignInFailed"),
        });
        return;
      }
      const latest = await window.electronAPI.getLLMSettings();
      const { apiKey, model } = resolveOpenRouterSignIn(result, latest);
      setOpenrouterApiKey(apiKey);
      setOpenrouterModel(model);
      setSettings((prev) => ({
        ...prev,
        providerType: "openrouter",
        modelKey: model,
        openrouter: { ...prev.openrouter, ...latest?.openrouter, model },
      }));
      setOpenrouterSignIn("signed_in");
      onSettingsChanged?.();
    } catch (error: Any) {
      setOpenrouterSignIn("idle");
      setTestResult({
        success: false,
        error:
          error?.message || translate(getLanguage(), "settings.general.openRouterSignInFailed"),
      });
    }
  };

  const handleXAIOAuthLogin = async () => {
    try {
      setXaiOAuthLoading(true);
      setTestResult(null);
      const result = await window.electronAPI.xaiOAuthStart();
      if (result.success) {
        setXaiOAuthConnected(true);
        setXaiApiKey("");
        setXaiModel((current) => current || "grok-4.3");
        setSettings((prev) => ({
          ...prev,
          providerType: "xai-oauth",
          modelKey: xaiModel || "grok-4.3",
          xai: {
            ...prev.xai,
            authMethod: "oauth",
            model: xaiModel || prev.xai?.model || "grok-4.3",
            baseUrl: xaiBaseUrl || prev.xai?.baseUrl || "https://api.x.ai/v1",
          },
        }));
        onSettingsChanged?.();
        loadXAIModels();
      } else {
        setTestResult({
          success: false,
          error: result.error || translate(getLanguage(), "settings.general.xaiOauthFailed"),
        });
      }
    } catch (error: Any) {
      console.error("xAI OAuth error:", error);
      setTestResult({
        success: false,
        error: error.message || translate(getLanguage(), "settings.general.xaiOauthFailed"),
      });
    } finally {
      setXaiOAuthLoading(false);
    }
  };

  const handleXAIOAuthLogout = async () => {
    try {
      setXaiOAuthLoading(true);
      await window.electronAPI.xaiOAuthLogout();
      setXaiOAuthConnected(false);
      onSettingsChanged?.();
    } catch (error: Any) {
      console.error("xAI OAuth logout error:", error);
    } finally {
      setXaiOAuthLoading(false);
    }
  };

  const loadBedrockModels = async () => {
    try {
      setLoadingBedrockModels(true);
      const config = useDefaultCredentials
        ? { region: awsRegion, profile: awsProfile || undefined }
        : {
            region: awsRegion,
            accessKeyId: awsAccessKeyId || undefined,
            secretAccessKey: awsSecretAccessKey || undefined,
          };
      const models = await window.electronAPI.getBedrockModels(config);
      const normalizedModels = models || [];

      // Keep the user's currently selected model even if it isn't in the refreshed list
      // (for example, custom inference profile ARN/ID). Only auto-select when empty.
      const currentModel = bedrockModel?.trim();
      let nextModels = normalizedModels;
      if (currentModel && !normalizedModels.some((m: Any) => m.id === currentModel)) {
        nextModels = [
          {
            id: currentModel,
            name: currentModel,
            provider: translate(getLanguage(), "settings.general.customModelLabel"),
            description: translate(getLanguage(), "settings.general.currentlySelectedCustom"),
          },
          ...normalizedModels,
        ];
      }

      setBedrockModels(nextModels);
      if (!currentModel && nextModels.length > 0) {
        setBedrockModel(nextModels[0].id);
      }
      // Notify main page that models were refreshed (they're now cached)
      onSettingsChanged?.();
    } catch (error) {
      console.error("Failed to load Bedrock models:", error);
      setBedrockModels([]);
      const rawMessage = error instanceof Error ? error.message : String(error || "");
      if (rawMessage.includes("Could not load credentials from any providers")) {
        setTestResult({
          success: false,
          error: translate(getLanguage(), "settings.general.bedrockCredentialsCleared"),
        });
      } else {
        setTestResult({
          success: false,
          error: rawMessage || translate(getLanguage(), "settings.general.bedrockModelsLoadFailed"),
        });
      }
    } finally {
      setLoadingBedrockModels(false);
    }
  };

  const clearProviderFormState = (providerType: LLMProviderType) => {
    switch (providerType) {
      case "anthropic":
        setAnthropicApiKey("");
        setAnthropicSignInRemoved(false);
        break;
      case "bedrock":
        setAwsRegion("us-east-1");
        setAwsAccessKeyId("");
        setAwsSecretAccessKey("");
        setAwsProfile("");
        setUseDefaultCredentials(true);
        setBedrockModel("");
        setBedrockModels([]);
        break;
      case "ollama":
        setOllamaBaseUrl("http://localhost:11434");
        setOllamaModel("llama3.2");
        setOllamaApiKey("");
        setOllamaModels([]);
        break;
      case "gemini":
        setGeminiApiKey("");
        setGeminiModel(GEMINI_DEFAULT_MODEL);
        setGeminiModels([]);
        break;
      case "openrouter":
        setOpenrouterApiKey("");
        setOpenrouterBaseUrl("");
        setOpenrouterModel(OPENROUTER_DEFAULT_MODEL_ID);
        setOpenrouterModels([]);
        break;
      case "openai":
        setOpenaiApiKey("");
        setOpenaiModel("gpt-6-astra");
        setOpenaiModels([]);
        setOpenaiAuthMethod("api_key");
        setOpenaiOAuthConnected(false);
        break;
      case "azure":
        setAzureApiKey("");
        setAzureEndpoint("");
        setAzureDeployment("");
        setAzureDeploymentsText("");
        setAzureApiVersion("2024-02-15-preview");
        setAzureReasoningEffort("medium");
        break;
      case "azure-anthropic":
        setAzureAnthropicApiKey("");
        setAzureAnthropicEndpoint("");
        setAzureAnthropicDeployment("");
        setAzureAnthropicDeploymentsText("");
        setAzureAnthropicApiVersion("2023-06-01");
        break;
      case "groq":
        setGroqApiKey("");
        setGroqBaseUrl("");
        setGroqModel(GROQ_DEFAULT_MODEL);
        setGroqModels([]);
        break;
      case "xai":
        setXaiApiKey("");
        setXaiBaseUrl("");
        setXaiModel("grok-4.3");
        setXaiModels([]);
        break;
      case "xai-oauth":
        setXaiOAuthConnected(false);
        setXaiModel("grok-4.3");
        setXaiModels([]);
        break;
      case "deepseek":
        setDeepseekApiKey("");
        setDeepseekBaseUrl("");
        setDeepseekModel("deepseek-chat");
        setDeepseekModels(DEFAULT_DEEPSEEK_MODELS);
        break;
      case "kimi":
        setKimiApiKey("");
        setKimiBaseUrl("");
        setKimiModel(KIMI_DEFAULT_MODEL);
        setKimiModels([]);
        break;
      case "pi":
        setPiProvider("anthropic");
        setPiApiKey("");
        setPiModel("");
        setPiModels([]);
        break;
      case "openai-compatible":
        setOpenaiCompatBaseUrl("");
        setOpenaiCompatApiKey("");
        setOpenaiCompatModel("");
        setOpenaiCompatModels([]);
        break;
      default:
        setCustomProviders((prev) => {
          const next = { ...prev };
          delete next[providerType];
          if (providerType === "kimi-code") {
            delete next["kimi-coding"];
          }
          return next;
        });
        break;
    }
  };

  const handleResetProviderCredentials = async () => {
    try {
      setResettingCredentials(true);
      setTestResult(null);

      const providerType = resolveCustomProviderId(settings.providerType as LLMProviderType);
      await window.electronAPI.resetLLMProviderCredentials(providerType);

      clearProviderFormState(providerType);
      await loadConfigStatus();
      onSettingsChanged?.();
    } catch (error: Any) {
      console.error("Failed to reset provider credentials:", error);
      setTestResult({
        success: false,
        error:
          error?.message ||
          translate(getLanguage(), "settings.general.resetProviderCredentialsFailed"),
      });
    } finally {
      setResettingCredentials(false);
    }
  };

  const parseOpenRouterParetoMinCodingScore = (): {
    value?: number;
    error?: string;
    shouldSave: boolean;
  } => {
    if (!isOpenRouterParetoCodeModel(openrouterModel)) {
      return { shouldSave: false };
    }
    const trimmed = openrouterParetoMinCodingScore.trim();
    if (!trimmed) return { shouldSave: true };
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
      return { error: llmProvidersCopy.paretoScoreError, shouldSave: true };
    }
    return { value: parsed, shouldSave: true };
  };

  const handleSave = async () => {
    try {
      setSaving(true);
      setSettingsSaveError(null);
      setTestResult(null);

      const currentSettings = settingsRef.current;
      const openrouterParetoScore = parseOpenRouterParetoMinCodingScore();
      const shouldValidateOpenRouterParetoScore =
        currentSettings.providerType === "openrouter" && openrouterParetoScore.shouldSave;
      if (shouldValidateOpenRouterParetoScore && openrouterParetoScore.error) {
        setSettingsSaveError(openrouterParetoScore.error);
        setTestResult({ success: false, error: openrouterParetoScore.error });
        return;
      }
      // Only the provider being set up: an old value for another provider must not
      // block saving this one.
      const activeBaseUrl: Partial<Record<string, [string, string]>> = {
        "openai-compatible": ["OpenAI-Compatible", openaiCompatBaseUrl],
        ollama: ["Ollama", ollamaBaseUrl],
        openrouter: ["OpenRouter", openrouterBaseUrl],
        groq: ["Groq", groqBaseUrl],
        xai: ["xAI", xaiBaseUrl],
        deepseek: ["DeepSeek", deepseekBaseUrl],
        kimi: ["Kimi", kimiBaseUrl],
      };
      const activeBaseUrlEntry = activeBaseUrl[currentSettings.providerType];
      const baseUrlProblem = activeBaseUrlEntry
        ? providerBaseUrlProblem(activeBaseUrlEntry[0], activeBaseUrlEntry[1])
        : null;
      if (baseUrlProblem) {
        setSettingsSaveError(baseUrlProblem);
        setTestResult({ success: false, error: baseUrlProblem });
        return;
      }

      const sanitizedCustomProviders = sanitizeCustomProviders(customProviders) || {};
      const sanitizedMoaPresets = sanitizeMoaPresets(currentSettings.moa?.presets);
      const moaDefaultPreset =
        currentSettings.moa?.defaultPreset && sanitizedMoaPresets[currentSettings.moa.defaultPreset]
          ? currentSettings.moa.defaultPreset
          : Object.values(sanitizedMoaPresets).find((preset) => preset.enabled !== false)?.id;
      const resolvedProviderTypeForSave = resolveCustomProviderId(
        currentSettings.providerType as LLMProviderType,
      );
      const selectedCustomEntry = CUSTOM_PROVIDER_MAP.get(resolvedProviderTypeForSave);
      if (selectedCustomEntry) {
        const existing = sanitizedCustomProviders[resolvedProviderTypeForSave] || {};
        const withDefaults: CustomProviderConfig = { ...existing };
        if (!withDefaults.model && selectedCustomEntry.defaultModel) {
          withDefaults.model = selectedCustomEntry.defaultModel;
        }
        if (!withDefaults.baseUrl && selectedCustomEntry.baseUrl) {
          withDefaults.baseUrl = selectedCustomEntry.baseUrl;
        }
        sanitizedCustomProviders[resolvedProviderTypeForSave] = withDefaults;
      }
      const azureSettings = buildAzureSettings();
      const azureAnthropicSettings = buildAzureAnthropicSettings();
      const routingFor = (providerType: LLMProviderType): ProviderRoutingConfig => {
        const routing = getProviderRoutingConfig(providerType);
        const strongModelKey = routing.strongModelKey?.trim();
        const cheapModelKey = routing.cheapModelKey?.trim();
        const automatedTaskModelKey = routing.automatedTaskModelKey?.trim();
        return {
          profileRoutingEnabled: routing.profileRoutingEnabled === true,
          strongModelKey: strongModelKey || undefined,
          cheapModelKey: cheapModelKey || undefined,
          automatedTaskModelKey: automatedTaskModelKey || undefined,
          preferStrongForVerification:
            typeof routing.preferStrongForVerification === "boolean"
              ? routing.preferStrongForVerification
              : true,
        };
      };
      const failoverFor = (
        providerType: LLMProviderType,
      ): Pick<
        ProviderRoutingConfig,
        "fallbackProviders" | "failoverPrimaryRetryCooldownSeconds"
      > => {
        const failover = getProviderFailoverConfig(providerType);
        const fallbackProviders =
          failover.fallbackProviders !== undefined
            ? sanitizeFailoverProviders(failover.fallbackProviders)
            : undefined;
        const cooldown =
          typeof failover.failoverPrimaryRetryCooldownSeconds === "number" &&
          Number.isFinite(failover.failoverPrimaryRetryCooldownSeconds)
            ? Math.max(0, Math.min(3600, Math.floor(failover.failoverPrimaryRetryCooldownSeconds)))
            : undefined;
        return {
          ...(fallbackProviders !== undefined ? { fallbackProviders } : {}),
          ...(typeof cooldown === "number"
            ? { failoverPrimaryRetryCooldownSeconds: cooldown }
            : {}),
        };
      };
      const anthropicCredentialSettings = {
        apiKey: anthropicApiKey || undefined,
      };
      const xaiAuthMethod =
        currentSettings.providerType === "xai"
          ? "api_key"
          : currentSettings.providerType === "xai-oauth"
            ? "oauth"
            : currentSettings.xai?.authMethod;
      const imageTimeoutSeconds = (value: string): number | undefined => {
        const parsed = Number(value);
        if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
        return Math.min(1800, Math.max(30, Math.round(parsed)));
      };

      // Always save settings for ALL providers to preserve API keys and model selections
      // when switching between providers
      const settingsToSave: LLMSettingsData = {
        ...currentSettings,
        modelKey:
          currentSettings.providerType === "moa" && moaDefaultPreset
            ? moaDefaultPreset
            : currentSettings.modelKey,
        // Always include anthropic settings
        anthropic: {
          ...anthropicCredentialSettings,
          ...routingFor("anthropic"),
          ...failoverFor("anthropic"),
        },
        // Always include bedrock settings
        bedrock: {
          region: awsRegion,
          useDefaultCredentials,
          model: bedrockModel || undefined,
          ...routingFor("bedrock"),
          ...failoverFor("bedrock"),
          ...(useDefaultCredentials
            ? {
                profile: awsProfile || undefined,
              }
            : {
                accessKeyId: awsAccessKeyId || undefined,
                secretAccessKey: awsSecretAccessKey || undefined,
              }),
        },
        // Always include ollama settings
        ollama: {
          baseUrl: ollamaBaseUrl || undefined,
          model: ollamaModel || undefined,
          apiKey: ollamaApiKey || undefined,
          ...routingFor("ollama"),
          ...failoverFor("ollama"),
        },
        // Always include gemini settings
        gemini: {
          apiKey: geminiApiKey || undefined,
          model: geminiModel || undefined,
          ...routingFor("gemini"),
          ...failoverFor("gemini"),
        },
        // Always include openrouter settings
        openrouter: {
          apiKey: openrouterApiKey || undefined,
          model: openrouterModel || undefined,
          baseUrl: openrouterBaseUrl || undefined,
          ...(shouldValidateOpenRouterParetoScore
            ? { paretoMinCodingScore: openrouterParetoScore.value }
            : {}),
          ...routingFor("openrouter"),
          ...failoverFor("openrouter"),
        },
        jev: {
          enabled: jevEnabled,
          provider: jevProvider,
          typesafe: {
            apiKey: jevTypesafeApiKey || undefined,
            clearApiKey: jevTypesafeClearKey || undefined,
            baseUrl: jevTypesafeBaseUrl || undefined,
            model: jevTypesafeModel || undefined,
          },
          openrouter: {
            baseUrl: jevOpenRouterBaseUrl || undefined,
            model: jevOpenRouterModel || undefined,
            reuseOpenRouterKey: jevReuseOpenRouterKey,
          },
          teamSelectionEnabled: jevTeamSelectionEnabled,
          harnessEnabled: jevHarnessEnabled,
          toolReviewMode: jevToolReviewMode,
          modelRoutingEnabled: jevModelRoutingEnabled,
          adaptiveStrategyEnabled: jevAdaptiveStrategyEnabled,
          browserActionSelectionEnabled: jevBrowserActionSelectionEnabled,
          loopControlEnabled: jevLoopControlEnabled,
          contextCompactionEnabled: jevContextCompactionEnabled,
          skillToolSelectionEnabled: jevSkillToolSelectionEnabled,
          outputGuardrailsEnabled: jevOutputGuardrailsEnabled,
        },
        // Always include openai settings
        openai: {
          apiKey: openaiAuthMethod === "api_key" ? openaiApiKey || undefined : undefined,
          model: openaiModel || undefined,
          reasoningEffort: openaiReasoningEffort,
          textVerbosity: openaiTextVerbosity,
          authMethod: openaiAuthMethod,
          ...routingFor("openai"),
          ...failoverFor("openai"),
        },
        // Always include Azure OpenAI settings
        azure: {
          apiKey: azureApiKey || undefined,
          endpoint: azureEndpoint || undefined,
          deployment: azureSettings.deployment,
          deployments: azureSettings.deployments,
          apiVersion: azureApiVersion || undefined,
          reasoningEffort: azureReasoningEffort,
          ...routingFor("azure"),
          ...failoverFor("azure"),
        },
        // Always include Azure Anthropic settings
        azureAnthropic: {
          apiKey: azureAnthropicApiKey || undefined,
          endpoint: azureAnthropicEndpoint || undefined,
          deployment: azureAnthropicSettings.deployment,
          deployments: azureAnthropicSettings.deployments,
          apiVersion: azureAnthropicApiVersion || undefined,
          ...routingFor("azure-anthropic"),
          ...failoverFor("azure-anthropic"),
        },
        // Always include Groq settings
        groq: {
          apiKey: groqApiKey || undefined,
          model: groqModel || undefined,
          baseUrl: groqBaseUrl || undefined,
          ...routingFor("groq"),
          ...failoverFor("groq"),
        },
        // Always include xAI settings
        xai: {
          apiKey: xaiApiKey || undefined,
          model: xaiModel || undefined,
          baseUrl: xaiBaseUrl || undefined,
          authMethod: xaiAuthMethod,
          ...routingFor("xai"),
          ...failoverFor("xai"),
        },
        // Always include DeepSeek settings
        deepseek: {
          apiKey: deepseekApiKey || undefined,
          model: deepseekModel || undefined,
          baseUrl: deepseekBaseUrl || undefined,
          ...routingFor("deepseek"),
          ...failoverFor("deepseek"),
        },
        // Always include Kimi settings
        kimi: {
          apiKey: kimiApiKey || undefined,
          model: kimiModel || undefined,
          baseUrl: kimiBaseUrl || undefined,
          ...routingFor("kimi"),
          ...failoverFor("kimi"),
        },
        // Always include Pi settings
        pi: {
          provider: piProvider || undefined,
          apiKey: piApiKey || undefined,
          model: piModel || undefined,
          ...routingFor("pi"),
          ...failoverFor("pi"),
        },
        // Always include OpenAI-compatible settings
        openaiCompatible: {
          baseUrl: openaiCompatBaseUrl || undefined,
          apiKey: openaiCompatApiKey || undefined,
          model: openaiCompatModel || undefined,
          ...routingFor("openai-compatible"),
          ...failoverFor("openai-compatible"),
        },
        moa: {
          defaultPreset: moaDefaultPreset,
          presets: Object.keys(sanitizedMoaPresets).length > 0 ? sanitizedMoaPresets : undefined,
          ...routingFor("moa"),
          ...failoverFor("moa"),
        },
        imageGeneration:
          imageGenDefaultProvider ||
          imageGenDefaultModel ||
          imageGenBackupProvider ||
          imageGenBackupModel ||
          imageOpenAIApiKey ||
          imageOpenAIModel ||
          imageAzureApiKey ||
          imageAzureEndpoint ||
          imageAzureDeployment ||
          imageAzureApiVersion ||
          imageGeminiApiKey ||
          imageGeminiModel ||
          imageOpenRouterApiKey ||
          imageOpenRouterBaseUrl ||
          imageOpenRouterModel ||
          imageOpenAICodexModel ||
          imageOpenAITimeoutSeconds ||
          imageOpenAICodexTimeoutSeconds ||
          imageAzureTimeoutSeconds ||
          imageOpenRouterTimeoutSeconds ||
          imageGeminiTimeoutSeconds
            ? {
                defaultProvider: imageGenDefaultProvider || undefined,
                defaultModel: imageGenDefaultModel || undefined,
                backupProvider: imageGenBackupProvider || undefined,
                backupModel: imageGenBackupModel || undefined,
                timeouts: {
                  openai: imageTimeoutSeconds(imageOpenAITimeoutSeconds),
                  openaiCodex: imageTimeoutSeconds(imageOpenAICodexTimeoutSeconds),
                  azure: imageTimeoutSeconds(imageAzureTimeoutSeconds),
                  openrouter: imageTimeoutSeconds(imageOpenRouterTimeoutSeconds),
                  gemini: imageTimeoutSeconds(imageGeminiTimeoutSeconds),
                },
                openai: {
                  apiKey: imageOpenAIApiKey || undefined,
                  model: imageOpenAIModel || undefined,
                },
                azure: {
                  imageApiKey: imageAzureApiKey || undefined,
                  imageEndpoint: imageAzureEndpoint || undefined,
                  imageDeployment: imageAzureDeployment || undefined,
                  imageApiVersion: imageAzureApiVersion || undefined,
                },
                gemini: {
                  apiKey: imageGeminiApiKey || undefined,
                  model: imageGeminiModel || undefined,
                },
                openrouter: {
                  apiKey: imageOpenRouterApiKey || undefined,
                  baseUrl: imageOpenRouterBaseUrl || undefined,
                  model: imageOpenRouterModel || undefined,
                },
                openaiCodex: {
                  model: imageOpenAICodexModel || undefined,
                },
              }
            : undefined,
        videoGeneration: {
          defaultProvider: videoDefaultProvider || undefined,
          fallbackProvider: videoFallbackProvider || undefined,
          openaiCompatible: {
            apiKey: videoOpenAICompatApiKey || undefined,
            baseUrl: videoOpenAICompatBaseUrl.trim() || undefined,
            model: videoOpenAICompatModel.trim() || undefined,
            defaultDuration: videoOpenAICompatDuration
              ? Number(videoOpenAICompatDuration)
              : undefined,
            defaultAspectRatio:
              (videoOpenAICompatAspectRatio as "16:9" | "9:16" | "1:1") || undefined,
            defaultResolution:
              (videoOpenAICompatResolution as "480p" | "720p" | "1080p") || undefined,
          },
          gemini: {
            defaultModel: videoGeminiModel || undefined,
            defaultDuration: videoGeminiDuration ? Number(videoGeminiDuration) : undefined,
            defaultAspectRatio: (videoGeminiAspectRatio as "16:9" | "9:16" | "1:1") || undefined,
          },
          vertex: {
            model: videoVertexModel || undefined,
            projectId: videoVertexProjectId || undefined,
            location: videoVertexLocation || undefined,
            outputGcsUri: videoVertexOutputGcsUri || undefined,
            accessToken: videoVertexAccessToken || undefined,
            defaultDuration: videoVertexDuration ? Number(videoVertexDuration) : undefined,
            defaultAspectRatio: (videoVertexAspectRatio as "16:9" | "9:16" | "1:1") || undefined,
          },
          kling: {
            apiKey: videoKlingApiKey || undefined,
            baseUrl: videoKlingBaseUrl || undefined,
            model: videoKlingModel || undefined,
            defaultDuration: videoKlingDuration ? Number(videoKlingDuration) : undefined,
            defaultAspectRatio: (videoKlingAspectRatio as "16:9" | "9:16" | "1:1") || undefined,
          },
          local:
            videoLocalPythonPath.trim() || videoLocalModelDir.trim()
              ? {
                  pythonPath: videoLocalPythonPath.trim() || undefined,
                  modelDir: videoLocalModelDir.trim() || undefined,
                  steps: videoLocalSteps ? Number(videoLocalSteps) : undefined,
                }
              : undefined,
        },
        customProviders:
          Object.keys(sanitizedCustomProviders).length > 0 ? sanitizedCustomProviders : undefined,
      };

      await window.electronAPI.saveLLMSettings(settingsToSave);
      setSettingsSaveError(null);
      onSettingsChanged?.();
      onBack();
    } catch (error) {
      console.error("Failed to save settings:", error);
      setSettingsSaveError(
        error instanceof Error
          ? error.message
          : translate(getLanguage(), "settings.general.saveSettingsFailed"),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    try {
      setTesting(true);
      setTestResult(null);

      const openrouterParetoScore = parseOpenRouterParetoMinCodingScore();
      const shouldValidateOpenRouterParetoScore =
        settings.providerType === "openrouter" && openrouterParetoScore.shouldSave;
      if (shouldValidateOpenRouterParetoScore && openrouterParetoScore.error) {
        setTestResult({ success: false, error: openrouterParetoScore.error });
        return;
      }

      const sanitizedCustomProviders = sanitizeCustomProviders(customProviders) || {};
      const sanitizedMoaPresets = sanitizeMoaPresets(settings.moa?.presets);
      const moaDefaultPreset =
        settings.moa?.defaultPreset && sanitizedMoaPresets[settings.moa.defaultPreset]
          ? settings.moa.defaultPreset
          : Object.values(sanitizedMoaPresets).find((preset) => preset.enabled !== false)?.id;
      const azureSettings = buildAzureSettings();
      const azureAnthropicSettings = buildAzureAnthropicSettings();
      const anthropicCredentialSettings = {
        apiKey: anthropicApiKey || undefined,
      };

      const testConfig = {
        providerType: settings.providerType,
        modelKey: settings.modelKey,
        anthropic: settings.providerType === "anthropic" ? anthropicCredentialSettings : undefined,
        bedrock:
          settings.providerType === "bedrock"
            ? {
                region: awsRegion,
                ...(useDefaultCredentials
                  ? {
                      profile: awsProfile || undefined,
                    }
                  : {
                      accessKeyId: awsAccessKeyId || undefined,
                      secretAccessKey: awsSecretAccessKey || undefined,
                    }),
              }
            : undefined,
        ollama:
          settings.providerType === "ollama"
            ? {
                baseUrl: ollamaBaseUrl || undefined,
                model: ollamaModel || undefined,
                apiKey: ollamaApiKey || undefined,
              }
            : undefined,
        gemini:
          settings.providerType === "gemini"
            ? {
                apiKey: geminiApiKey || undefined,
                model: geminiModel || undefined,
              }
            : undefined,
        openrouter:
          settings.providerType === "openrouter"
            ? {
                apiKey: openrouterApiKey || undefined,
                model: openrouterModel || undefined,
                baseUrl: openrouterBaseUrl || undefined,
                ...(shouldValidateOpenRouterParetoScore
                  ? { paretoMinCodingScore: openrouterParetoScore.value }
                  : {}),
              }
            : undefined,
        openai:
          settings.providerType === "openai"
            ? {
                apiKey: openaiAuthMethod === "api_key" ? openaiApiKey || undefined : undefined,
                model: openaiModel || undefined,
                reasoningEffort: openaiReasoningEffort,
                textVerbosity: openaiTextVerbosity,
                authMethod: openaiAuthMethod,
                // OAuth tokens are handled by the backend from stored settings
              }
            : undefined,
        azure:
          settings.providerType === "azure"
            ? {
                apiKey: azureApiKey || undefined,
                endpoint: azureEndpoint || undefined,
                deployment: azureSettings.deployment,
                deployments: azureSettings.deployments,
                apiVersion: azureApiVersion || undefined,
                reasoningEffort: azureReasoningEffort,
              }
            : undefined,
        azureAnthropic:
          settings.providerType === "azure-anthropic"
            ? {
                apiKey: azureAnthropicApiKey || undefined,
                endpoint: azureAnthropicEndpoint || undefined,
                deployment: azureAnthropicSettings.deployment,
                deployments: azureAnthropicSettings.deployments,
                apiVersion: azureAnthropicApiVersion || undefined,
              }
            : undefined,
        groq:
          settings.providerType === "groq"
            ? {
                apiKey: groqApiKey || undefined,
                model: groqModel || undefined,
                baseUrl: groqBaseUrl || undefined,
              }
            : undefined,
        xai:
          settings.providerType === "xai" || settings.providerType === "xai-oauth"
            ? {
                apiKey: settings.providerType === "xai" ? xaiApiKey || undefined : undefined,
                model: xaiModel || undefined,
                baseUrl: xaiBaseUrl || undefined,
                authMethod: settings.providerType === "xai-oauth" ? "oauth" : "api_key",
              }
            : undefined,
        deepseek:
          settings.providerType === "deepseek"
            ? {
                apiKey: deepseekApiKey || undefined,
                model: deepseekModel || undefined,
                baseUrl: deepseekBaseUrl || undefined,
              }
            : undefined,
        kimi:
          settings.providerType === "kimi"
            ? {
                apiKey: kimiApiKey || undefined,
                model: kimiModel || undefined,
                baseUrl: kimiBaseUrl || undefined,
              }
            : undefined,
        pi:
          settings.providerType === "pi"
            ? {
                provider: piProvider || undefined,
                apiKey: piApiKey || undefined,
                model: piModel || undefined,
              }
            : undefined,
        openaiCompatible:
          settings.providerType === "openai-compatible"
            ? {
                baseUrl: openaiCompatBaseUrl || undefined,
                apiKey: openaiCompatApiKey || undefined,
                model: openaiCompatModel || undefined,
              }
            : undefined,
        moa:
          settings.providerType === "moa"
            ? {
                defaultPreset: moaDefaultPreset,
                presets:
                  Object.keys(sanitizedMoaPresets).length > 0 ? sanitizedMoaPresets : undefined,
              }
            : undefined,
        customProviders:
          Object.keys(sanitizedCustomProviders).length > 0 ? sanitizedCustomProviders : undefined,
      };

      const result = await window.electronAPI.testLLMProvider(testConfig);
      setTestResult(result);
    } catch (error: Any) {
      setTestResult({ success: false, error: error.message });
    } finally {
      setTesting(false);
    }
  };

  const handleTestJevConnection = async () => {
    try {
      setJevTesting(true);
      setJevTestResult(null);
      const result = await window.electronAPI.testJevProvider({
        settings: {
          enabled: true,
          provider: jevProvider,
          typesafe: {
            apiKey: jevTypesafeApiKey || undefined,
            clearApiKey: jevTypesafeClearKey || undefined,
            baseUrl: jevTypesafeBaseUrl || undefined,
            model: jevTypesafeModel || undefined,
          },
          openrouter: {
            baseUrl: jevOpenRouterBaseUrl || undefined,
            model: jevOpenRouterModel || undefined,
            reuseOpenRouterKey: jevReuseOpenRouterKey,
          },
        },
        mainOpenRouterApiKey: openrouterApiKey || undefined,
      });
      setJevTestResult(result);
    } catch (error: Any) {
      setJevTestResult({ success: false, error: error.message });
    } finally {
      setJevTesting(false);
    }
  };

  const renderJevSettingsSection = () => (
    <div className="settings-section">
      <h3>{aiCopy.jev.decisionSupportHeading}</h3>
      <p className="settings-description">{aiCopy.jev.decisionSupportDescription}</p>
      <div className="jev-settings-overview" aria-label={aiCopy.jev.useCasesLabel}>
        <div className="jev-settings-overview-title">{aiCopy.jev.availableToday}</div>
        <div className="jev-settings-use-cases">
          <div className="jev-settings-use-case">
            <strong>{aiCopy.jev.teamComposition.title}</strong>
            <span>{aiCopy.jev.teamComposition.description}</span>
          </div>
          <div className="jev-settings-use-case">
            <strong>{aiCopy.jev.typedChoices.title}</strong>
            <span>{aiCopy.jev.typedChoices.description}</span>
          </div>
          <div className="jev-settings-use-case">
            <strong>{aiCopy.jev.separateFromChat.title}</strong>
            <span>{aiCopy.jev.separateFromChat.description}</span>
          </div>
        </div>
      </div>
      <label className="settings-label jev-settings-enable" style={{ display: "flex", gap: "8px" }}>
        <input
          type="checkbox"
          checked={jevEnabled}
          onChange={(event) => {
            const enabled = event.target.checked;
            setJevEnabled(enabled);
            if (!enabled) {
              setJevTeamSelectionEnabled(false);
              setJevHarnessEnabled(false);
              setJevToolReviewMode("off");
            }
          }}
        />
        {aiCopy.jev.enableDecisionSupport}
      </label>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(160px, 220px) minmax(260px, 1fr)",
          gap: "12px",
          marginTop: "12px",
        }}
      >
        <div>
          <label className="settings-label">{aiCopy.jev.providerRoute}</label>
          <select
            className="settings-select"
            value={jevProvider}
            onChange={(event) => setJevProvider(event.target.value as JevDecisionProvider)}
          >
            <option value="typesafe">TypeSafe API</option>
            <option value="openrouter">OpenRouter</option>
          </select>
        </div>
        <div className={!jevEnabled ? "jev-settings-control-disabled" : undefined}>
          <label className="settings-label">{aiCopy.jev.teamSelection}</label>
          <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
            <input
              type="checkbox"
              checked={jevTeamSelectionEnabled}
              disabled={!jevEnabled}
              onChange={(event) => setJevTeamSelectionEnabled(event.target.checked)}
            />
            {aiCopy.jev.automaticTeamSelection}
          </label>
          <p className="settings-hint jev-settings-control-hint">
            {jevEnabled
              ? jevToolReviewMode === "active"
                ? aiCopy.jev.teamSelectionHintActive
                : aiCopy.jev.teamSelectionHintEnabled
              : aiCopy.jev.teamSelectionHintDisabled}
          </p>
        </div>
      </div>

      <div
        className={!jevEnabled ? "jev-settings-control-disabled" : undefined}
        style={{ marginTop: "12px" }}
      >
        <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
          <input
            type="checkbox"
            checked={jevHarnessEnabled}
            disabled={!jevEnabled}
            onChange={(event) => {
              const enabled = event.target.checked;
              setJevHarnessEnabled(enabled);
              setJevToolReviewMode(enabled ? "observe" : "off");
            }}
          />
          {aiCopy.jev.enableHarness}
        </label>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(160px, 220px) minmax(260px, 1fr)",
            gap: "12px",
            marginTop: "8px",
          }}
        >
          <div>
            <label className="settings-label" htmlFor="jev-tool-review-mode">
              {aiCopy.jev.contextualToolReview}
            </label>
            <select
              id="jev-tool-review-mode"
              className="settings-select"
              value={jevToolReviewMode}
              disabled={!jevEnabled || !jevHarnessEnabled}
              onChange={(event) => setJevToolReviewMode(event.target.value as JevToolReviewMode)}
            >
              <option value="off">{aiCopy.jev.reviewModes.off}</option>
              <option value="observe">{aiCopy.jev.reviewModes.observe}</option>
              <option value="active">{aiCopy.jev.reviewModes.active}</option>
            </select>
          </div>
          <p className="settings-hint jev-settings-control-hint" style={{ marginTop: "22px" }}>
            {jevToolReviewMode === "active"
              ? aiCopy.jev.reviewHintActive
              : aiCopy.jev.reviewHintObserve}
          </p>
        </div>
      </div>

      <div
        className={!jevEnabled || !jevHarnessEnabled ? "jev-settings-control-disabled" : undefined}
        style={{ marginTop: "12px" }}
      >
        <label className="settings-label">{aiCopy.jev.harnessDecisions}</label>
        <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
          <input
            type="checkbox"
            checked={jevModelRoutingEnabled}
            disabled={!jevEnabled || !jevHarnessEnabled}
            onChange={(event) => setJevModelRoutingEnabled(event.target.checked)}
          />
          {aiCopy.jev.adaptiveModelRouting}
        </label>
        <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
          <input
            type="checkbox"
            checked={jevAdaptiveStrategyEnabled}
            disabled={!jevEnabled || !jevHarnessEnabled}
            onChange={(event) => setJevAdaptiveStrategyEnabled(event.target.checked)}
          />
          {aiCopy.jev.adaptiveTaskStrategy}
        </label>
        <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
          <input
            type="checkbox"
            checked={jevBrowserActionSelectionEnabled}
            disabled={!jevEnabled || !jevHarnessEnabled}
            onChange={(event) => setJevBrowserActionSelectionEnabled(event.target.checked)}
          />
          {aiCopy.jev.snapshotBrowserAction}
        </label>
        <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
          <input
            type="checkbox"
            checked={jevLoopControlEnabled}
            disabled={!jevEnabled || !jevHarnessEnabled}
            onChange={(event) => setJevLoopControlEnabled(event.target.checked)}
          />
          {aiCopy.jev.goalLoopChecks}
        </label>
        <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
          <input
            type="checkbox"
            checked={jevContextCompactionEnabled}
            disabled={!jevEnabled || !jevHarnessEnabled}
            onChange={(event) => setJevContextCompactionEnabled(event.target.checked)}
          />
          {aiCopy.jev.contextCompaction}
        </label>
        <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
          <input
            type="checkbox"
            checked={jevSkillToolSelectionEnabled}
            disabled={!jevEnabled || !jevHarnessEnabled}
            onChange={(event) => setJevSkillToolSelectionEnabled(event.target.checked)}
          />
          {aiCopy.jev.skillToolReranking}
        </label>
        <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
          <input
            type="checkbox"
            checked={jevOutputGuardrailsEnabled}
            disabled={!jevEnabled || !jevHarnessEnabled}
            onChange={(event) => setJevOutputGuardrailsEnabled(event.target.checked)}
          />
          {aiCopy.jev.outputGuardrails}
        </label>
        <p className="settings-hint jev-settings-control-hint">{aiCopy.jev.recommendationsHint}</p>
      </div>

      {jevProvider === "typesafe" ? (
        <div style={{ marginTop: "12px" }}>
          <div className="settings-field">
            <label htmlFor="jev-typesafe-api-key">{aiCopy.jev.typesafeApiKey}</label>
            <input
              id="jev-typesafe-api-key"
              type={secretFieldInputType(jevTypesafeApiKey)}
              className="settings-input"
              placeholder={
                jevTypesafeKeyConfigured
                  ? aiCopy.jev.storedTypesafeKeyPlaceholder
                  : aiCopy.jev.typesafeApiKey
              }
              value={jevTypesafeApiKey}
              onChange={(event) => {
                setJevTypesafeApiKey(event.target.value);
                if (event.target.value) {
                  setJevTypesafeKeyConfigured(true);
                  setJevTypesafeClearKey(false);
                }
              }}
            />
            {jevTypesafeKeyConfigured && (
              <button
                type="button"
                className="button-secondary"
                style={{ marginTop: "8px" }}
                onClick={() => {
                  setJevTypesafeApiKey("");
                  setJevTypesafeKeyConfigured(false);
                  setJevTypesafeClearKey(true);
                }}
              >
                {aiCopy.jev.clearSavedTypesafeKey}
              </button>
            )}
          </div>
          <div className="settings-field">
            <label htmlFor="jev-typesafe-base-url">{aiCopy.jev.typesafeBaseUrl}</label>
            <input
              id="jev-typesafe-base-url"
              className="settings-input"
              placeholder="https://api.typesafe.ai"
              value={jevTypesafeBaseUrl}
              onChange={(event) => setJevTypesafeBaseUrl(event.target.value)}
            />
          </div>
          <div className="settings-field">
            <label htmlFor="jev-typesafe-model">{aiCopy.jev.modelLabel}</label>
            <input
              id="jev-typesafe-model"
              className="settings-input"
              placeholder="jev-latest"
              value={jevTypesafeModel}
              onChange={(event) => setJevTypesafeModel(event.target.value)}
            />
          </div>
          <p className="settings-hint">
            {aiCopy.jev.typesafeDocsLead}{" "}
            <a href="https://docs.typesafe.ai/api" target="_blank" rel="noopener noreferrer">
              {aiCopy.jev.typesafeDocsLink}
            </a>
            .
          </p>
        </div>
      ) : (
        <div style={{ marginTop: "12px" }}>
          <p className="settings-description">{aiCopy.jev.openRouterDescription}</p>
          <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
            <input
              type="checkbox"
              checked={jevReuseOpenRouterKey}
              onChange={(event) => setJevReuseOpenRouterKey(event.target.checked)}
            />
            {aiCopy.jev.reuseOpenRouterKey}
          </label>
          <p className="settings-hint">{aiCopy.jev.reuseOpenRouterKeyHint}</p>
          <label className="settings-label settings-label--spaced">
            {aiCopy.jev.openRouterBaseUrl}
          </label>
          <input
            className="settings-input"
            placeholder="https://openrouter.ai"
            value={jevOpenRouterBaseUrl}
            onChange={(event) => setJevOpenRouterBaseUrl(event.target.value)}
          />
          <label className="settings-label settings-label--spaced">{aiCopy.jev.modelLabel}</label>
          <input
            list="jev-openrouter-model-options"
            className="settings-input"
            placeholder="~typesafe/jev-latest"
            value={jevOpenRouterModel}
            onChange={(event) => setJevOpenRouterModel(event.target.value)}
          />
          <datalist id="jev-openrouter-model-options">
            <option value="~typesafe/jev-latest">{aiCopy.jev.recommendedModel}</option>
          </datalist>
          <p className="settings-hint">
            {aiCopy.jev.recommendedLead} <code>~typesafe/jev-latest</code>.{" "}
            {aiCopy.jev.openRouterEndpointLead}{" "}
            <a
              href="https://openrouter.ai/~typesafe/jev-latest"
              target="_blank"
              rel="noopener noreferrer"
            >
              Jev Latest
            </a>
            .
          </p>
        </div>
      )}

      <div className="settings-actions" style={{ marginTop: "12px" }}>
        <button
          type="button"
          className="button-secondary"
          onClick={handleTestJevConnection}
          disabled={jevTesting || saving}
        >
          {jevTesting ? aiCopy.jev.testing : aiCopy.jev.testConnection}
        </button>
        {jevTestResult && (
          <span
            className={`jev-test-result ${jevTestResult.success ? "is-success" : "is-error"}`}
            role={jevTestResult.success ? "status" : "alert"}
            aria-live="polite"
            lang={jevTestResult.success || !jevTestResult.error ? language : "en"}
          >
            {jevTestResult.success ? (
              <>
                <strong>{aiCopy.jev.connectionSucceeded}</strong>
                <span className="jev-test-result-meta">
                  {[
                    jevTestResult.provider === "openrouter" ? "OpenRouter" : "TypeSafe API",
                    jevTestResult.model,
                    typeof jevTestResult.latencyMs === "number"
                      ? `${jevTestResult.latencyMs} ms`
                      : undefined,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </>
            ) : (
              jevTestResult.error || commonCopy.connectionFailed
            )}
          </span>
        )}
      </div>
      {renderModelSettingsActions({ className: "jev-settings-save-bar" })}
    </div>
  );

  const renderModelSettingsActions = (options?: {
    includeProviderActions?: boolean;
    className?: string;
  }) => (
    <div className={`settings-actions ${options?.className || ""}`.trim()}>
      {options?.includeProviderActions && (
        <>
          <button
            className="button-secondary"
            onClick={handleTestConnection}
            disabled={loading || testing || resettingCredentials}
            lang={language}
          >
            {testing ? commonCopy.testing : commonCopy.testConnection}
          </button>
          <button
            className="button-secondary"
            onClick={handleResetProviderCredentials}
            disabled={loading || saving || testing || resettingCredentials}
            lang={language}
          >
            {resettingCredentials ? commonCopy.resetting : commonCopy.resetProviderCredentials}
          </button>
        </>
      )}
      <button
        className="button-primary"
        onClick={handleSave}
        disabled={loading || saving || resettingCredentials}
        lang={language}
      >
        {saving ? commonCopy.saving : commonCopy.saveSettings}
      </button>
      {settingsSaveError && (
        <span className="settings-save-error" role="alert" lang="en">
          {settingsSaveError}
        </span>
      )}
    </div>
  );

  const currentProviderType = settings.providerType as LLMProviderType;
  const resolvedProviderType = resolveCustomProviderId(currentProviderType);
  const mlxRuntimeReady = hfStatus?.isAppleSilicon === true && hfStatus.mlxInstalled === "ok";
  const selectedCustomProvider = CUSTOM_PROVIDER_MAP.get(resolvedProviderType);
  const selectedCustomConfig = selectedCustomProvider
    ? customProviders[resolvedProviderType] || {}
    : {};
  const bundledCustomModels = (selectedCustomProvider?.knownModels || [])
    .map(getBundledModelInfo)
    .filter((model) => model !== undefined);
  const cachedCustomModels = selectedCustomConfig.cachedModels || [];
  const selectedCustomModels = [
    ...cachedCustomModels,
    ...bundledCustomModels.filter(
      ({ key }) => !cachedCustomModels.some((model) => model.key === key),
    ),
  ];
  const currentProviderLabel =
    providers.find((provider) => provider.type === currentProviderType)?.name ||
    currentProviderType;
  const providerRouting = getProviderRoutingConfig(currentProviderType);
  const providerFailover = getProviderFailoverConfig(currentProviderType);
  const currentFailoverProviders = providerFailover.fallbackProviders || [];
  const updateCurrentFailoverProviders = (
    updater: (prev: LLMProviderFallbackConfig[]) => LLMProviderFallbackConfig[],
  ) => {
    setProviderRoutingConfig(currentProviderType, {
      fallbackProviders: updater(currentFailoverProviders),
    });
  };
  const routingEnabled = providerRouting.profileRoutingEnabled === true;
  const providerPrimaryModel = getProviderPrimaryModel(currentProviderType);
  const moaPresets = settings.moa?.presets || {};
  const moaPresetList = Object.values(moaPresets);
  const selectedMoaPresetId =
    settings.moa?.defaultPreset ||
    moaPresetList.find((preset) => preset.enabled !== false)?.id ||
    "";
  const selectedMoaPreset = selectedMoaPresetId ? moaPresets[selectedMoaPresetId] : undefined;
  const moaProviderOptions = getMoaProviderOptions();
  const strongRoutingModel = providerRouting.strongModelKey || providerPrimaryModel;
  const cheapRoutingModel = providerRouting.cheapModelKey || providerPrimaryModel;
  const automatedTaskRoutingModel = providerRouting.automatedTaskModelKey || "";
  const routingModelOptions = getRoutingModelOptions(currentProviderType);
  const routingModelsIdentical =
    routingEnabled &&
    !!strongRoutingModel &&
    !!cheapRoutingModel &&
    strongRoutingModel === cheapRoutingModel;
  const openrouterParetoSelected = isOpenRouterParetoCodeModel(openrouterModel);
  const openrouterParetoScoreError = openrouterParetoSelected
    ? parseOpenRouterParetoMinCodingScore().error
    : undefined;

  useEffect(() => {
    for (const entry of providerFailover.fallbackProviders || []) {
      if (!providerModelOptionsByType[entry.providerType]) {
        void loadProviderModelsForType(entry.providerType);
      }
    }
  }, [
    currentProviderType,
    providerFailover.fallbackProviders,
    loadProviderModelsForType,
    providerModelOptionsByType,
  ]);

  useEffect(() => {
    if (currentProviderType !== "moa") return;
    const providerTypes = new Set<LLMProviderType>();
    for (const preset of moaPresetList) {
      if (preset.aggregator?.providerType && preset.aggregator.providerType !== "moa") {
        providerTypes.add(preset.aggregator.providerType);
      }
      for (const slot of preset.referenceModels || []) {
        if (slot.providerType && slot.providerType !== "moa") {
          providerTypes.add(slot.providerType);
        }
      }
    }
    for (const providerType of providerTypes) {
      if (!providerModelOptionsByType[providerType]) {
        void loadProviderModelsForType(providerType);
      }
    }
  }, [currentProviderType, moaPresetList, loadProviderModelsForType, providerModelOptionsByType]);

  const activeImageTab: ImageProviderTab = imageGenDefaultProvider || "auto";

  const imageProviders = [
    {
      type: "openai" as const,
      name: aiCopy.aiModels.image.providers.openai,
      icon: <CircleDot {...S} />,
    },
    {
      type: "azure" as const,
      name: aiCopy.aiModels.image.providers.azure,
      icon: <Cloud {...S} />,
    },
    {
      type: "gemini" as const,
      name: aiCopy.aiModels.image.providers.gemini,
      icon: <Star {...S} />,
    },
    {
      type: "openrouter" as const,
      name: aiCopy.aiModels.image.providers.openrouter,
      icon: <Globe {...S} />,
    },
    {
      type: "openai-codex" as const,
      name: aiCopy.aiModels.image.providers.chatgptSubscription,
      icon: <Sparkles {...S} />,
    },
  ];
  const imageProviderTabs: Array<{
    type: ImageProviderTab;
    name: string;
    icon: ReactNode;
  }> = [
    {
      type: "auto",
      name: aiCopy.aiModels.image.providers.automatic,
      icon: <Sparkles {...S} />,
    },
    ...imageProviders,
  ];

  const automaticImageRoutingDescription =
    currentProviderType === "openai" && openaiAuthMethod === "oauth"
      ? aiCopy.aiModels.image.automaticRouting.descriptionWithChatgpt
      : aiCopy.aiModels.image.automaticRouting.descriptionDefault;

  const getImageProviderModel = (provider: ImageGenProvider): ImageGenModel =>
    provider === "gemini" ? "nano-banana-2" : "gpt-image-2";

  const getImageModelLabel = (model: ImageGenModel): string =>
    model === "nano-banana-2" ? "nano-banana-2 (Gemini 3.1 Flash Image)" : model;

  const renderImageTimeoutField = (value: string, onChange: (value: string) => void) => (
    <>
      <label className="settings-label settings-label--spaced" lang={language}>
        {aiCopy.aiModels.image.shared.timeoutLabel}
      </label>
      <input
        className="settings-input"
        type="number"
        min="30"
        max="1800"
        step="1"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <p className="settings-hint" lang={language}>
        {aiCopy.aiModels.image.shared.timeoutHint}
      </p>
    </>
  );

  const selectImageDefaultProvider = (provider: ImageGenProvider) => {
    setImageGenDefaultProvider(provider);
    const compatibleModel = getImageProviderModel(provider);
    if (imageGenDefaultModel && imageGenDefaultModel !== compatibleModel) {
      setImageGenDefaultModel(compatibleModel);
    }
  };

  const selectImageProviderTab = (provider: ImageProviderTab) => {
    if (provider === "auto") {
      setImageGenDefaultProvider("");
      setImageGenDefaultModel("");
      return;
    }
    selectImageDefaultProvider(provider);
  };

  const selectImageBackupProvider = (provider: ImageGenProvider | "") => {
    setImageGenBackupProvider(provider);
    if (!provider) return;
    const compatibleModel = getImageProviderModel(provider);
    if (imageGenBackupModel && imageGenBackupModel !== compatibleModel) {
      setImageGenBackupModel(compatibleModel);
    }
  };

  const activeVideoTab = videoDefaultProvider || "openai-compatible";

  const videoProviders = [
    {
      type: "openai-compatible" as const,
      name: "OpenAI-compatible",
      icon: <CircleDot {...S} />,
    },
    { type: "gemini" as const, name: "Gemini Veo", icon: <Star {...S} /> },
    {
      type: "vertex" as const,
      name: "Vertex AI Veo",
      icon: <Hexagon {...S} />,
    },
    { type: "kling" as const, name: "Kling", icon: <Zap {...S} /> },
    { type: "local" as const, name: commonCopy.localModel, icon: <Monitor {...S} /> },
  ];

  const renderImagePanel = () => (
    <div className="llm-provider-panel">
      <div className="llm-provider-header" lang={language}>
        <h2>{aiCopy.aiModels.image.heading}</h2>
        <p className="settings-description">{aiCopy.aiModels.image.description}</p>
      </div>
      <div className="llm-provider-tabs" lang={language}>
        {imageProviderTabs.map((provider) => (
          <button
            key={provider.type}
            type="button"
            className={`llm-provider-tab ${activeImageTab === provider.type ? "active" : ""}`}
            onClick={() => selectImageProviderTab(provider.type)}
          >
            {provider.icon}
            <span className="llm-provider-tab-label">{provider.name}</span>
          </button>
        ))}
      </div>
      <div className="llm-provider-content">
        {activeImageTab === "auto" && (
          <div className="settings-section" lang={language}>
            <h3>{aiCopy.aiModels.image.automaticRouting.heading}</h3>
            <p className="settings-hint">{automaticImageRoutingDescription}</p>
            {currentProviderType === "openai" && openaiAuthMethod === "oauth" && (
              <p className="settings-hint">{aiCopy.aiModels.image.automaticRouting.currentRoute}</p>
            )}
            <p className="settings-hint">
              {aiCopy.aiModels.image.automaticRouting.specificProviderHint}
            </p>
          </div>
        )}

        {activeImageTab === "openai" && (
          <div className="settings-section" lang={language}>
            <h3>{aiCopy.aiModels.image.openai.heading}</h3>
            <p className="settings-hint">{aiCopy.aiModels.image.openai.hint}</p>
            <label className="settings-label">
              {aiCopy.aiModels.image.shared.apiKeyOptionalLabel}
            </label>
            <input
              className="settings-input"
              type={secretFieldInputType(imageOpenAIApiKey)}
              placeholder={aiCopy.aiModels.image.openai.apiKeyPlaceholder}
              value={imageOpenAIApiKey}
              onChange={(e) => setImageOpenAIApiKey(e.target.value)}
            />
            <label className="settings-label">{commonCopy.defaultModel}</label>
            <select
              className="settings-select"
              value={imageOpenAIModel}
              onChange={(e) => {
                setImageOpenAIModel(e.target.value);
                setImageGenDefaultModel(
                  e.target.value === "gpt-image-2" ? "gpt-image-2" : "gpt-image-1.5",
                );
              }}
            >
              <option value="gpt-image-2">gpt-image-2</option>
              <option value="gpt-image-1.5">gpt-image-1.5</option>
              <option value="gpt-image-1">gpt-image-1</option>
              <option value="dall-e-3">dall-e-3</option>
              <option value="dall-e-2">dall-e-2</option>
            </select>
            {renderImageTimeoutField(imageOpenAITimeoutSeconds, setImageOpenAITimeoutSeconds)}
          </div>
        )}

        {activeImageTab === "azure" && (
          <div className="settings-section" lang={language}>
            <h3>{aiCopy.aiModels.image.azure.heading}</h3>
            <p className="settings-hint">{aiCopy.aiModels.image.azure.hint}</p>
            <label className="settings-label">
              {aiCopy.aiModels.image.shared.apiKeyOptionalLabel}
            </label>
            <input
              className="settings-input"
              type={secretFieldInputType(imageAzureApiKey)}
              placeholder={aiCopy.aiModels.image.azure.apiKeyPlaceholder}
              value={imageAzureApiKey}
              onChange={(e) => setImageAzureApiKey(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">
              {aiCopy.aiModels.image.azure.endpointLabel}
            </label>
            <input
              className="settings-input"
              type="text"
              placeholder={aiCopy.aiModels.image.azure.endpointPlaceholder}
              value={imageAzureEndpoint}
              onChange={(e) => setImageAzureEndpoint(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">
              {aiCopy.aiModels.image.azure.deploymentLabel}
            </label>
            <input
              className="settings-input"
              type="text"
              placeholder={aiCopy.aiModels.image.azure.deploymentPlaceholder}
              value={imageAzureDeployment}
              onChange={(e) => {
                setImageAzureDeployment(e.target.value);
                setImageGenDefaultModel(
                  e.target.value.trim().toLowerCase() === "gpt-image-2"
                    ? "gpt-image-2"
                    : "gpt-image-1.5",
                );
              }}
            />
            <label className="settings-label settings-label--spaced">
              {aiCopy.aiModels.image.azure.apiVersionLabel}
            </label>
            <input
              className="settings-input"
              type="text"
              placeholder="2024-02-15-preview"
              value={imageAzureApiVersion}
              onChange={(e) => setImageAzureApiVersion(e.target.value)}
            />
            {renderImageTimeoutField(imageAzureTimeoutSeconds, setImageAzureTimeoutSeconds)}
          </div>
        )}

        {activeImageTab === "gemini" && (
          <div className="settings-section" lang={language}>
            <h3>{aiCopy.aiModels.image.gemini.heading}</h3>
            <p className="settings-hint">{aiCopy.aiModels.image.gemini.hint}</p>
            <label className="settings-label">
              {aiCopy.aiModels.image.shared.apiKeyOptionalLabel}
            </label>
            <input
              className="settings-input"
              type={secretFieldInputType(imageGeminiApiKey)}
              placeholder={aiCopy.aiModels.image.gemini.apiKeyPlaceholder}
              value={imageGeminiApiKey}
              onChange={(e) => setImageGeminiApiKey(e.target.value)}
            />
            <label className="settings-label">{commonCopy.defaultModel}</label>
            <select
              className="settings-select"
              value={imageGeminiModel}
              onChange={(e) => {
                setImageGeminiModel(e.target.value as "nano-banana-2");
                setImageGenDefaultModel("nano-banana-2");
              }}
            >
              <option value="nano-banana-2">nano-banana-2 (Gemini 3.1 Flash Image)</option>
            </select>
            {renderImageTimeoutField(imageGeminiTimeoutSeconds, setImageGeminiTimeoutSeconds)}
          </div>
        )}

        {activeImageTab === "openrouter" && (
          <div className="settings-section">
            <h3 lang={language}>{aiCopy.aiModels.image.openrouter.heading}</h3>
            <p className="settings-hint" lang={language}>
              {aiCopy.aiModels.image.openrouter.hint}
            </p>
            <label className="settings-label" lang={language}>
              {aiCopy.aiModels.image.shared.apiKeyOptionalLabel}
            </label>
            <input
              className="settings-input"
              type={secretFieldInputType(imageOpenRouterApiKey)}
              placeholder={aiCopy.aiModels.image.openrouter.apiKeyPlaceholder}
              lang={language}
              value={imageOpenRouterApiKey}
              onChange={(e) => setImageOpenRouterApiKey(e.target.value)}
            />
            <label className="settings-label settings-label--spaced" lang={language}>
              {commonCopy.baseUrl}
            </label>
            <input
              className="settings-input"
              type="text"
              placeholder="https://openrouter.ai/api/v1"
              value={imageOpenRouterBaseUrl}
              onChange={(e) => setImageOpenRouterBaseUrl(e.target.value)}
            />
            <button
              type="button"
              className="button-small button-secondary"
              style={{ marginTop: "8px" }}
              onClick={() => loadOpenRouterImageModels()}
              disabled={loadingOpenRouterImageModels}
              lang={language}
            >
              {loadingOpenRouterImageModels
                ? aiCopy.aiModels.image.openrouter.loading
                : aiCopy.aiModels.image.openrouter.refreshModels}
            </button>
            <label className="settings-label" lang={language}>
              {commonCopy.defaultModel}
            </label>
            {openrouterImageModels.length > 0 ? (
              <SearchableSelect
                options={openrouterImageModels.map((model) => ({
                  value: model.id,
                  label: model.name,
                  description: model.description || model.id,
                }))}
                value={imageOpenRouterModel}
                onChange={(value) => {
                  setImageOpenRouterModel(value);
                  setImageGenDefaultModel(
                    value.toLowerCase().includes("nano-banana") ? "nano-banana-2" : "gpt-image-2",
                  );
                }}
                placeholder={aiCopy.aiModels.image.openrouter.selectModelPlaceholder}
                allowCustomValue
              />
            ) : (
              <input
                className="settings-input"
                type="text"
                placeholder="meta/muse-image"
                value={imageOpenRouterModel}
                onChange={(e) => {
                  setImageOpenRouterModel(e.target.value);
                  setImageGenDefaultModel(
                    e.target.value.toLowerCase().includes("nano-banana")
                      ? "nano-banana-2"
                      : "gpt-image-2",
                  );
                }}
              />
            )}
            <p className="settings-hint" lang={language}>
              {aiCopy.aiModels.image.openrouter.refreshHint}
            </p>
            {renderImageTimeoutField(
              imageOpenRouterTimeoutSeconds,
              setImageOpenRouterTimeoutSeconds,
            )}
          </div>
        )}

        {activeImageTab === "openai-codex" && (
          <div className="settings-section" lang={language}>
            <h3>{aiCopy.aiModels.image.chatgpt.heading}</h3>
            <p className="settings-hint">{aiCopy.aiModels.image.chatgpt.hint}</p>
            <label className="settings-label">{commonCopy.defaultModel}</label>
            <select
              className="settings-select"
              value={imageOpenAICodexModel}
              onChange={(e) => {
                setImageOpenAICodexModel(e.target.value);
                setImageGenDefaultModel("gpt-image-2");
              }}
            >
              <option value="gpt-image-2">gpt-image-2</option>
            </select>
            {renderImageTimeoutField(
              imageOpenAICodexTimeoutSeconds,
              setImageOpenAICodexTimeoutSeconds,
            )}
          </div>
        )}

        <div className="settings-section" style={{ marginTop: "16px" }} lang={language}>
          <label className="settings-label">{commonCopy.fallbackProvider}</label>
          <p className="settings-hint">{commonCopy.fallbackHint}</p>
          <select
            className="settings-select"
            value={imageGenBackupProvider}
            onChange={(e) =>
              selectImageBackupProvider((e.target.value || "") as ImageGenProvider | "")
            }
          >
            <option value="">{commonCopy.none}</option>
            {imageProviders.map((provider) => (
              <option key={provider.type} value={provider.type}>
                {provider.name}
              </option>
            ))}
          </select>
          {imageGenBackupProvider && (
            <>
              <label className="settings-label settings-label--spaced">
                {commonCopy.fallbackModel}
              </label>
              <select
                className="settings-select"
                value={
                  imageGenBackupModel === getImageProviderModel(imageGenBackupProvider)
                    ? imageGenBackupModel
                    : ""
                }
                onChange={(e) =>
                  setImageGenBackupModel((e.target.value || "") as ImageGenModel | "")
                }
              >
                <option value="">{commonCopy.autoRecommended}</option>
                <option value={getImageProviderModel(imageGenBackupProvider)}>
                  {getImageModelLabel(getImageProviderModel(imageGenBackupProvider))}
                </option>
              </select>
            </>
          )}
        </div>

        {renderModelSettingsActions()}
      </div>
    </div>
  );

  const renderVideoPanel = () => (
    <div className="llm-provider-panel">
      <div className="llm-provider-header" lang={language}>
        <h2>{t("settings.video.heading")}</h2>
        <p className="settings-description">{t("settings.video.description")}</p>
      </div>
      <div className="llm-provider-tabs" lang={language}>
        {videoProviders.map((vp) => (
          <button
            key={vp.type}
            type="button"
            className={`llm-provider-tab ${activeVideoTab === vp.type ? "active" : ""}`}
            onClick={() => setVideoDefaultProvider(vp.type)}
          >
            {vp.icon}
            <span className="llm-provider-tab-label">{vp.name}</span>
          </button>
        ))}
      </div>
      <div className="llm-provider-content">
        {activeVideoTab === "openai-compatible" && (
          <div className="settings-section" lang={language}>
            <h3>{providerHeadingsCopy.openaiCompatible}</h3>
            <p className="settings-hint">{t("settings.video.openaiHint")}</p>
            <label className="settings-label">{commonCopy.apiKey}</label>
            <input
              className="settings-input"
              type={secretFieldInputType(videoOpenAICompatApiKey)}
              placeholder={t("settings.video.openaiApiKeyPlaceholder")}
              value={videoOpenAICompatApiKey}
              onChange={(e) => setVideoOpenAICompatApiKey(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">{commonCopy.baseUrl}</label>
            <input
              className="settings-input"
              type="text"
              placeholder="https://api.example.com/v1"
              value={videoOpenAICompatBaseUrl}
              onChange={(e) => setVideoOpenAICompatBaseUrl(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">{commonCopy.model}</label>
            <input
              className="settings-input"
              type="text"
              placeholder={t("settings.video.openaiModelPlaceholder")}
              value={videoOpenAICompatModel}
              onChange={(e) => setVideoOpenAICompatModel(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">
              {commonCopy.defaultDurationSeconds}
            </label>
            <input
              className="settings-input"
              type="number"
              min={1}
              max={60}
              value={videoOpenAICompatDuration}
              onChange={(e) => setVideoOpenAICompatDuration(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">
              {commonCopy.defaultAspectRatio}
            </label>
            <select
              className="settings-select"
              value={videoOpenAICompatAspectRatio}
              onChange={(e) => setVideoOpenAICompatAspectRatio(e.target.value)}
            >
              <option value="16:9">{commonCopy.aspectLandscape}</option>
              <option value="9:16">{commonCopy.aspectPortrait}</option>
              <option value="1:1">{commonCopy.aspectSquare}</option>
            </select>
            <label className="settings-label settings-label--spaced">
              {t("settings.video.defaultResolution")}
            </label>
            <select
              className="settings-select"
              value={videoOpenAICompatResolution}
              onChange={(e) => setVideoOpenAICompatResolution(e.target.value)}
            >
              <option value="480p">480p</option>
              <option value="720p">720p</option>
              <option value="1080p">1080p</option>
            </select>
          </div>
        )}

        {activeVideoTab === "gemini" && (
          <div className="settings-section" lang={language}>
            <h3>{providerHeadingsCopy.geminiVeo}</h3>
            <p className="settings-hint">{t("settings.video.geminiHint")}</p>
            <label className="settings-label">{commonCopy.defaultModel}</label>
            <select
              className="settings-select"
              value={videoGeminiModel}
              onChange={(e) =>
                setVideoGeminiModel(
                  e.target.value as "veo-3.1" | "veo-3.1-fast-preview" | "veo-3.0",
                )
              }
            >
              <option value="veo-3.1">Veo 3.1 (standard)</option>
              <option value="veo-3.1-fast-preview">Veo 3.1 Fast Preview</option>
              <option value="veo-3.0">Veo 3.0</option>
            </select>
            <label className="settings-label settings-label--spaced">
              {commonCopy.defaultDurationSeconds}
            </label>
            <input
              className="settings-input"
              type="number"
              min={1}
              max={30}
              value={videoGeminiDuration}
              onChange={(e) => setVideoGeminiDuration(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">
              {commonCopy.defaultAspectRatio}
            </label>
            <select
              className="settings-select"
              value={videoGeminiAspectRatio}
              onChange={(e) => setVideoGeminiAspectRatio(e.target.value)}
            >
              <option value="16:9">{commonCopy.aspectLandscape}</option>
              <option value="9:16">{commonCopy.aspectPortrait}</option>
              <option value="1:1">{commonCopy.aspectSquare}</option>
            </select>
          </div>
        )}

        {activeVideoTab === "vertex" && (
          <div className="settings-section" lang={language}>
            <h3>{providerHeadingsCopy.vertexAiVeo}</h3>
            <p className="settings-hint">{t("settings.video.vertexHint")}</p>
            <label className="settings-label">{commonCopy.model}</label>
            <select
              className="settings-select"
              value={videoVertexModel}
              onChange={(e) => setVideoVertexModel(e.target.value as "veo-3" | "veo-3.1")}
            >
              <option value="veo-3">Veo 3</option>
              <option value="veo-3.1">Veo 3.1</option>
            </select>
            <label className="settings-label settings-label--spaced">
              {t("settings.video.gcpProjectId")}
            </label>
            <input
              className="settings-input"
              type="text"
              placeholder="my-project-id"
              value={videoVertexProjectId}
              onChange={(e) => setVideoVertexProjectId(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">
              {t("settings.video.location")}
            </label>
            <input
              className="settings-input"
              type="text"
              placeholder="us-central1"
              value={videoVertexLocation}
              onChange={(e) => setVideoVertexLocation(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">
              {t("settings.video.outputGcsUri")}
            </label>
            <input
              className="settings-input"
              type="text"
              placeholder="gs://my-bucket/videos/"
              value={videoVertexOutputGcsUri}
              onChange={(e) => setVideoVertexOutputGcsUri(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">
              {t("settings.video.accessToken")}
            </label>
            <p
              className="settings-hint"
              style={{
                marginBottom: "4px",
                color: "var(--color-warning, #b45309)",
              }}
            >
              {t("settings.video.oauthTokenHint")}
            </p>
            <input
              className="settings-input"
              type={secretFieldInputType(videoVertexAccessToken)}
              placeholder="ya29...."
              value={videoVertexAccessToken}
              onChange={(e) => setVideoVertexAccessToken(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">
              {commonCopy.defaultDurationSeconds}
            </label>
            <input
              className="settings-input"
              type="number"
              min={1}
              max={30}
              value={videoVertexDuration}
              onChange={(e) => setVideoVertexDuration(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">
              {commonCopy.defaultAspectRatio}
            </label>
            <select
              className="settings-select"
              value={videoVertexAspectRatio}
              onChange={(e) => setVideoVertexAspectRatio(e.target.value)}
            >
              <option value="16:9">{commonCopy.aspectLandscape}</option>
              <option value="9:16">{commonCopy.aspectPortrait}</option>
              <option value="1:1">{commonCopy.aspectSquare}</option>
            </select>
          </div>
        )}

        {activeVideoTab === "kling" && (
          <div className="settings-section" lang={language}>
            <h3>{providerHeadingsCopy.kling}</h3>
            <p className="settings-hint">{t("settings.video.klingHint")}</p>
            <label className="settings-label">{commonCopy.apiKey}</label>
            <input
              className="settings-input"
              type={secretFieldInputType(videoKlingApiKey)}
              placeholder={t("settings.video.klingApiKeyPlaceholder")}
              value={videoKlingApiKey}
              onChange={(e) => setVideoKlingApiKey(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">{commonCopy.baseUrl}</label>
            <input
              className="settings-input"
              type="text"
              placeholder="https://api.klingai.com"
              value={videoKlingBaseUrl}
              onChange={(e) => setVideoKlingBaseUrl(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">{commonCopy.model}</label>
            <input
              className="settings-input"
              type="text"
              placeholder="kling-v2"
              value={videoKlingModel}
              onChange={(e) => setVideoKlingModel(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">
              {commonCopy.defaultDurationSeconds}
            </label>
            <input
              className="settings-input"
              type="number"
              min={1}
              max={60}
              value={videoKlingDuration}
              onChange={(e) => setVideoKlingDuration(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">
              {commonCopy.defaultAspectRatio}
            </label>
            <select
              className="settings-select"
              value={videoKlingAspectRatio}
              onChange={(e) => setVideoKlingAspectRatio(e.target.value)}
            >
              <option value="16:9">{commonCopy.aspectLandscape}</option>
              <option value="9:16">{commonCopy.aspectPortrait}</option>
              <option value="1:1">{commonCopy.aspectSquare}</option>
            </select>
          </div>
        )}

        {activeVideoTab === "local" && (
          <div className="settings-section" lang={language}>
            <h3>{commonCopy.localModel}</h3>
            <p className="settings-hint">{t("settings.video.localHint")}</p>
            <label className="settings-label">{t("settings.video.pythonInterpreter")}</label>
            <input
              className="settings-input"
              type="text"
              placeholder="/path/to/venv/bin/python"
              value={videoLocalPythonPath}
              onChange={(e) => setVideoLocalPythonPath(e.target.value)}
            />
            <p className="settings-hint">{t("settings.video.pythonEnvironmentHint")}</p>
            <label className="settings-label settings-label--spaced">
              {t("settings.video.modelFolder")}
            </label>
            <input
              className="settings-input"
              type="text"
              placeholder="/path/to/wan2.2-ti2v-5b-mlx"
              value={videoLocalModelDir}
              onChange={(e) => setVideoLocalModelDir(e.target.value)}
            />
            <p className="settings-hint">{t("settings.video.convertedModelHint")}</p>
            <label className="settings-label settings-label--spaced">
              {t("settings.video.samplingSteps")}
            </label>
            <input
              className="settings-input"
              type="number"
              min={1}
              max={100}
              placeholder={commonCopy.modelDefault}
              value={videoLocalSteps}
              onChange={(e) => setVideoLocalSteps(e.target.value)}
            />
            <p className="settings-hint">{t("settings.video.fewerStepsHint")}</p>
          </div>
        )}

        {/* Fallback provider */}
        <div className="settings-section" style={{ marginTop: "16px" }} lang={language}>
          <label className="settings-label">{commonCopy.fallbackProvider}</label>
          <p className="settings-hint">{commonCopy.fallbackHint}</p>
          <select
            className="settings-select"
            value={videoFallbackProvider}
            onChange={(e) =>
              setVideoFallbackProvider((e.target.value || "") as VideoProviderId | "")
            }
          >
            <option value="">{commonCopy.none}</option>
            <option value="openai-compatible">OpenAI-compatible</option>
            <option value="gemini">Gemini Veo 3.1</option>
            <option value="vertex">Vertex AI Veo</option>
            <option value="kling">Kling</option>
            <option value="local">{commonCopy.localModel}</option>
          </select>
        </div>

        {renderModelSettingsActions()}
      </div>
    </div>
  );

  const renderMoaSlotEditor = (
    presetId: string,
    slot: MoaModelSlot,
    slotKind: "aggregator" | "reference",
    referenceIndex?: number,
  ) => {
    const modelOptions = getMoaModelOptions(slot.providerType, slot.modelKey);
    const updateSlot = (patch: Partial<MoaModelSlot>) => {
      if (slotKind === "aggregator") {
        updateMoaPreset(presetId, (preset) => ({
          ...preset,
          aggregator: { ...preset.aggregator, ...patch },
        }));
      } else if (typeof referenceIndex === "number") {
        updateMoaReference(presetId, referenceIndex, patch);
      }
    };

    return (
      <div className="settings-section" style={{ marginTop: "10px", padding: "12px" }}>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(120px, 180px) minmax(180px, 1fr)",
            gap: "10px",
          }}
        >
          <div>
            <label className="settings-label">{moaCopy.provider}</label>
            <select
              className="settings-select"
              value={slot.providerType}
              onChange={(event) =>
                updateMoaSlotProvider(
                  presetId,
                  slotKind,
                  event.target.value as LLMProviderType,
                  referenceIndex,
                )
              }
            >
              {moaProviderOptions.map((provider) => (
                <option key={provider.type} value={provider.type}>
                  {provider.name}
                  {provider.configured ? "" : t("settings.general.notConfiguredSuffix")}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="settings-label">{moaCopy.model}</label>
            {modelOptions.length > 0 ? (
              <SearchableSelect
                options={modelOptions.map((model) => ({
                  value: model.key,
                  label: model.displayName,
                }))}
                value={slot.modelKey}
                onChange={(modelKey) => updateSlot({ modelKey })}
                placeholder={moaCopy.selectModelPlaceholder}
              />
            ) : (
              <input
                className="settings-input"
                value={slot.modelKey}
                onChange={(event) => updateSlot({ modelKey: event.target.value })}
                placeholder={moaCopy.modelIdPlaceholder}
              />
            )}
          </div>
        </div>
        <label className="settings-label settings-label--spaced">{moaCopy.roleInstruction}</label>
        <textarea
          className="settings-input"
          rows={2}
          value={slot.roleInstruction || ""}
          onChange={(event) => updateSlot({ roleInstruction: event.target.value })}
          placeholder={
            slotKind === "aggregator"
              ? moaCopy.roleInstructionPlaceholderAggregator
              : moaCopy.roleInstructionPlaceholderAdvisor
          }
        />
        {slotKind === "reference" && (
          <div style={{ marginTop: "10px", maxWidth: "220px" }}>
            <label className="settings-label">{moaCopy.maxAdvisorTokens}</label>
            <input
              className="settings-input"
              type="number"
              min={64}
              max={8192}
              value={slot.maxTokens || ""}
              onChange={(event) =>
                updateSlot({
                  maxTokens: event.target.value ? Number(event.target.value) : undefined,
                })
              }
              placeholder={moaCopy.presetDefault}
            />
          </div>
        )}
      </div>
    );
  };

  const renderLLMPanel = () => (
    <div className="llm-provider-panel">
      <div className="llm-provider-header" lang={language}>
        <h2>{llmCopy.heading}</h2>
        <p className="settings-description">{llmCopy.description}</p>
      </div>
      <div className="llm-provider-search" lang={language}>
        <Search size={16} aria-hidden="true" />
        <input
          type="search"
          className="settings-input"
          aria-label={llmCopy.searchProvidersLabel}
          placeholder={llmCopy.searchProvidersPlaceholder}
          value={providerSearch}
          onChange={(event) => setProviderSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && providerSearch) {
              event.stopPropagation();
              setProviderSearch("");
            }
          }}
        />
      </div>
      <div className="llm-provider-groups" aria-label={llmCopy.modelAccessRoutesLabel}>
        {providerSearchTerms.length > 0 && matchingProviders.length === 0 && (
          <p className="settings-description" role="status">
            {llmCopy.noProvidersMatch(providerSearch.trim())}
          </p>
        )}
        {MODEL_ACCESS_GROUP_ORDER.map((group) => {
          const groupedProviders = matchingProviders.filter(
            (provider) =>
              getModelAccessDescriptor(provider.type as LLMProviderType).group === group &&
              (providerSearchTerms.length > 0 ||
                showAllProviders ||
                isFeaturedProvider(provider.type as LLMProviderType) ||
                provider.configured ||
                settings.providerType === provider.type),
          );
          if (groupedProviders.length === 0) return null;

          return (
            <section key={group} className="llm-provider-group">
              <div className="llm-provider-group-heading" lang={language}>
                {modelAccessGroupLabels[group]}
              </div>
              <div className="llm-provider-tabs">
                {groupedProviders.map((provider) => {
                  const providerType = provider.type as LLMProviderType;
                  const access = getModelAccessDescriptor(providerType);

                  return (
                    <button
                      key={provider.type}
                      type="button"
                      className={`llm-provider-tab ${settings.providerType === provider.type ? "active" : ""} ${provider.configured ? "configured" : ""}`}
                      onClick={() => handleProviderSelect(providerType)}
                      title={`${provider.name}: ${modelAccessLabels[access.kind]}. ${modelAccessBillingNotices[access.kind]}`}
                    >
                      <LLMProviderIcon provider={providerType} />
                      <span className="llm-provider-tab-label">{provider.name}</span>
                      <span className="llm-provider-access-label" lang={language}>
                        {modelAccessLabels[access.kind]}
                      </span>
                      {provider.configured && (
                        <span className="llm-provider-tab-status" title={llmCopy.configured} />
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
        {(() => {
          const hiddenCount = providers.filter(
            (provider) =>
              !isFeaturedProvider(provider.type as LLMProviderType) &&
              !provider.configured &&
              settings.providerType !== provider.type,
          ).length;
          if (providerSearchTerms.length > 0 || hiddenCount === 0) return null;
          return (
            <button
              type="button"
              className="button-small button-secondary llm-provider-more-button"
              onClick={() => setShowAllProviders((value) => !value)}
              aria-expanded={showAllProviders}
              lang={language}
            >
              {showAllProviders ? llmCopy.showFewerProviders : llmCopy.moreProviders(hiddenCount)}
            </button>
          );
        })()}
      </div>
      <div className="llm-provider-content">
        <p className="settings-description" lang={language}>
          {llmCopy.passwordManagerNoteLead} <code>op://Private/OpenAI/credential</code>
          {llmCopy.passwordManagerNoteRemainder}
        </p>
        {settings.providerType === "anthropic" && (
          <>
            <div className="settings-section" lang={language}>
              <h3>{llmProvidersCopy.anthropicApiKeyHeading}</h3>
              <p className="settings-description">
                {llmProvidersCopy.enterApiKeyFrom}{" "}
                <a href="https://console.anthropic.com/" target="_blank" rel="noopener noreferrer">
                  console.anthropic.com
                </a>
              </p>
              <input
                type={secretFieldInputType(anthropicApiKey)}
                className="settings-input"
                placeholder="sk-ant-api..."
                value={anthropicApiKey}
                onChange={(e) => setAnthropicApiKey(e.target.value)}
              />
              {claudeKeyProblem && (
                <p className="settings-hint warning" role="status">
                  {claudeKeyProblem}
                </p>
              )}
            </div>

            <div className="settings-section" lang={language}>
              <h3>{commonCopy.model}</h3>
              <p className="settings-description">{llmProvidersCopy.anthropicModelHint}</p>
              <div className="settings-input-group">
                <select
                  className="settings-select"
                  value={settings.modelKey}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      modelKey: e.target.value,
                    })
                  }
                >
                  {models.map((model) => (
                    <option key={model.key} value={model.key}>
                      {model.displayName}
                    </option>
                  ))}
                </select>
                <button
                  className="button-small button-secondary"
                  onClick={() => loadClaudeModels()}
                  disabled={loadingClaudeModels}
                >
                  {loadingClaudeModels ? llmCopy.loadingModels : llmCopy.refreshModels}
                </button>
              </div>
            </div>
          </>
        )}

        {settings.providerType === "gemini" && (
          <>
            <div className="settings-section" lang={language}>
              <h3>{llmProvidersCopy.geminiApiKeyHeading}</h3>
              <p className="settings-description">
                {llmProvidersCopy.enterApiKeyFrom}{" "}
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Google AI Studio
                </a>
              </p>
              <div className="settings-input-group">
                <input
                  type={secretFieldInputType(geminiApiKey)}
                  className="settings-input"
                  placeholder="AIza..."
                  value={geminiApiKey}
                  onChange={(e) => setGeminiApiKey(e.target.value)}
                />
                <button
                  className="button-small button-secondary"
                  onClick={() => loadGeminiModels(geminiApiKey)}
                  disabled={loadingGeminiModels}
                >
                  {loadingGeminiModels ? llmCopy.loadingModels : llmCopy.refreshModels}
                </button>
              </div>
            </div>

            <div className="settings-section" lang={language}>
              <h3>{commonCopy.model}</h3>
              <p className="settings-description">{llmProvidersCopy.geminiModelHint}</p>
              <SearchableSelect
                options={[
                  ...geminiModels,
                  ...(geminiModels.some(({ name }) => name === GEMINI_NEON_MODEL.id)
                    ? []
                    : [{ ...GEMINI_NEON_MODEL, name: GEMINI_NEON_MODEL.id }]),
                ].map((model) => ({
                  value: model.name,
                  label: model.displayName,
                  description: model.description,
                }))}
                value={geminiModel}
                onChange={setGeminiModel}
                placeholder={llmCopy.selectModel}
                allowCustomValue
              />
            </div>
          </>
        )}

        {settings.providerType === "openrouter" && (
          <>
            <div className="settings-section" lang={language}>
              <h3>{llmProvidersCopy.openrouterAccountHeading}</h3>
              <p className="settings-description">
                {llmProvidersCopy.openrouterAccountDescription}
              </p>
              <button
                className="button-primary oauth-login-btn"
                onClick={handleOpenRouterSignIn}
                disabled={openrouterSignIn === "waiting" || !hasHostMethods("openrouterOAuthStart")}
                title={
                  !hasHostMethods("openrouterOAuthStart")
                    ? llmProvidersCopy.oauthDesktopTitle
                    : undefined
                }
              >
                {openrouterSignIn === "waiting"
                  ? llmProvidersCopy.openrouterWaiting
                  : openrouterApiKey
                    ? llmProvidersCopy.openrouterSignInAgain
                    : llmProvidersCopy.openrouterSignIn}
              </button>
              {openrouterSignIn === "signed_in" ? (
                <p className="settings-hint" role="status">
                  {llmProvidersCopy.openrouterSignedInLead}{" "}
                  <a href="https://openrouter.ai/keys" target="_blank" rel="noopener noreferrer">
                    openrouter.ai/keys
                  </a>
                  .
                </p>
              ) : window.coworkBrowserHost === true && !hasHostMethods("openrouterOAuthStart") ? (
                <p className="settings-hint" role="status">
                  {llmProvidersCopy.openrouterOAuthUnavailableHint}
                </p>
              ) : null}
            </div>

            <div className="settings-section" lang={language}>
              <h3>{llmProvidersCopy.openrouterApiKeyHeading}</h3>
              <p className="settings-description">
                {llmProvidersCopy.enterApiKeyFrom}{" "}
                <a href="https://openrouter.ai/keys" target="_blank" rel="noopener noreferrer">
                  OpenRouter
                </a>
              </p>
              <div className="settings-input-group">
                <input
                  type={secretFieldInputType(openrouterApiKey)}
                  className="settings-input"
                  placeholder="sk-or-..."
                  value={openrouterApiKey}
                  onChange={(e) => setOpenrouterApiKey(e.target.value)}
                />
                <button
                  className="button-small button-secondary"
                  onClick={() => loadOpenRouterModels(openrouterApiKey)}
                  disabled={loadingOpenRouterModels}
                >
                  {loadingOpenRouterModels ? llmCopy.loadingModels : llmCopy.refreshModels}
                </button>
              </div>
            </div>

            <div className="settings-section" lang={language}>
              <h3>{commonCopy.baseUrl}</h3>
              <p className="settings-description">{llmProvidersCopy.openrouterBaseUrlHint}</p>
              <input
                type="text"
                className="settings-input"
                placeholder="https://openrouter.ai/api/v1"
                value={openrouterBaseUrl}
                onChange={(e) => setOpenrouterBaseUrl(e.target.value)}
              />
            </div>

            <div className="settings-section" lang={language}>
              <h3>{commonCopy.model}</h3>
              <p className="settings-description">{llmProvidersCopy.openrouterModelHint}</p>
              <SearchableSelect
                options={[
                  ...openrouterModels,
                  ...[
                    { ...GPT_6_3_ASTRA_MODEL, id: GPT_6_3_ASTRA_MODEL.gatewayId },
                    { ...GEMINI_NEON_MODEL, id: GEMINI_NEON_MODEL.gatewayId },
                    { ...QWEN4_MAX_MODEL, id: QWEN4_MAX_MODEL.openRouterId },
                  ]
                    .filter(({ id }) => !openrouterModels.some((model) => model.id === id))
                    .map(({ id, displayName, contextLength }) => ({
                      id,
                      name: displayName,
                      context_length: contextLength,
                    })),
                ].map((model) => ({
                  value: model.id,
                  label: model.name,
                  description: `${Math.round(model.context_length / 1000)}k ${llmProvidersCopy.contextLabel}`,
                }))}
                value={openrouterModel}
                onChange={setOpenrouterModel}
                placeholder={llmCopy.selectModel}
                allowCustomValue
              />

              <p className="settings-hint">{llmProvidersCopy.openrouterCatalogHint}</p>
            </div>

            {openrouterParetoSelected && (
              <div className="settings-section" lang={language}>
                <h3>{providerHeadingsCopy.paretoRouter}</h3>
                <p className="settings-description">
                  {llmProvidersCopy.openrouterParetoDescription}
                </p>
                <input
                  type="number"
                  className="settings-input"
                  min="0"
                  max="1"
                  step="0.01"
                  placeholder="0.8"
                  value={openrouterParetoMinCodingScore}
                  aria-invalid={!!openrouterParetoScoreError}
                  onChange={(e) => setOpenrouterParetoMinCodingScore(e.target.value)}
                />
                {openrouterParetoScoreError && (
                  <p className="settings-hint" style={{ color: "var(--color-error, #dc2626)" }}>
                    {openrouterParetoScoreError}
                  </p>
                )}
                <p className="settings-hint">{llmProvidersCopy.openrouterParetoTiersHint}</p>
              </div>
            )}
          </>
        )}

        {settings.providerType === "openai" && (
          <>
            <div className="settings-section">
              <h3>{llmProvidersCopy.authenticationMethodHeading}</h3>
              <p className="settings-description">
                {llmProvidersCopy.authenticationMethodDescription}
              </p>
              <div className="auth-method-tabs">
                <button
                  className={`auth-method-tab ${openaiAuthMethod === "oauth" ? "active" : ""}`}
                  onClick={() => setOpenaiAuthMethod("oauth")}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                    <circle cx="12" cy="7" r="4" />
                  </svg>
                  {hasHostMethods("openaiSiwcStart")
                    ? llmProvidersCopy.signInChatGPT
                    : llmProvidersCopy.signInChatGPTUnofficial}
                </button>
                <button
                  className={`auth-method-tab ${openaiAuthMethod === "api_key" ? "active" : ""}`}
                  onClick={() => setOpenaiAuthMethod("api_key")}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
                  </svg>
                  {commonCopy.apiKey}
                </button>
              </div>
            </div>

            {openaiAuthMethod === "oauth" && (
              <div className="settings-section">
                <h3>{llmProvidersCopy.chatgptAccountHeading}</h3>
                {openaiOAuthConnected ? (
                  <div className="oauth-connected">
                    <div className="oauth-status">
                      <svg
                        width="20"
                        height="20"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      >
                        <path d="M22 11.08V12a10 10 0 11-5.93-9.14" />
                        <path d="M22 4L12 14.01l-3-3" />
                      </svg>
                      <span>{llmProvidersCopy.connectedChatGPT}</span>
                    </div>
                    {openaiOAuthVariant === "siwc" ? (
                      <>
                        <p className="settings-description">
                          {llmProvidersCopy.connectedSiwcDescription}
                        </p>
                        <p className="settings-hint">{llmProvidersCopy.connectedSiwcHint}</p>
                      </>
                    ) : (
                      <>
                        <p className="settings-description">
                          {llmProvidersCopy.connectedCodexDescription}
                        </p>
                        <p className="settings-hint">{llmProvidersCopy.connectedCodexLegacyHint}</p>
                      </>
                    )}
                    <button
                      className="button-small button-secondary"
                      onClick={handleOpenAIOAuthLogout}
                      disabled={openaiOAuthLoading || !hasHostMethods("openaiOAuthLogout")}
                      title={
                        !hasHostMethods("openaiOAuthLogout")
                          ? llmProvidersCopy.oauthAccountChangesTitle
                          : undefined
                      }
                    >
                      {openaiOAuthLoading
                        ? llmProvidersCopy.disconnecting
                        : llmProvidersCopy.disconnectAccount}
                    </button>
                  </div>
                ) : (
                  <div className="oauth-login">
                    {hasHostMethods("openaiSiwcStart") ? (
                      <>
                        <p className="settings-description">
                          {llmProvidersCopy.siwcPlanDescription}
                        </p>
                        <button
                          className="button-primary oauth-login-btn"
                          onClick={handleOpenAISiwcLogin}
                          disabled={openaiSiwcLoading || openaiOAuthLoading}
                        >
                          {openaiSiwcLoading
                            ? llmProvidersCopy.waitingChatGPTSignIn
                            : llmProvidersCopy.signInChatGPT}
                        </button>
                        <p className="settings-hint">{llmProvidersCopy.legacyOptionHint}</p>
                      </>
                    ) : (
                      <>
                        <p className="settings-description">
                          {llmProvidersCopy.codexPlanDescription}
                        </p>
                        <p className="settings-hint">{llmProvidersCopy.unofficialCodexHint}</p>
                      </>
                    )}
                    <button
                      className={
                        hasHostMethods("openaiSiwcStart")
                          ? "button-small button-secondary"
                          : "button-primary oauth-login-btn"
                      }
                      onClick={handleOpenAIOAuthLogin}
                      disabled={
                        openaiOAuthLoading ||
                        openaiSiwcLoading ||
                        browserSignIn?.state === "pending" ||
                        (!browserAuthAvailable && !hasHostMethods("openaiOAuthStart"))
                      }
                      title={
                        !browserAuthAvailable && !hasHostMethods("openaiOAuthStart")
                          ? llmProvidersCopy.oauthDesktopTitle
                          : undefined
                      }
                    >
                      {openaiOAuthLoading ? (
                        <>
                          <svg
                            className="spinner"
                            width="16"
                            height="16"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                          >
                            <path d="M21 12a9 9 0 11-6.219-8.56" />
                          </svg>
                          {llmProvidersCopy.connecting}
                        </>
                      ) : (
                        <>
                          <svg
                            width="16"
                            height="16"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                          >
                            <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
                            <polyline points="10 17 15 12 10 7" />
                            <line x1="15" y1="12" x2="3" y2="12" />
                          </svg>
                          {hasHostMethods("openaiSiwcStart")
                            ? llmProvidersCopy.useLegacyCodexSignIn
                            : llmProvidersCopy.signInChatGPT}
                        </>
                      )}
                    </button>
                    {browserSignIn?.state === "pending" && (
                      <div className="settings-section" role="status">
                        <p>{llmProvidersCopy.pendingSignInDescription}</p>
                        {browserSignIn.authorizationUrl && (
                          <a
                            href={browserSignIn.authorizationUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {llmProvidersCopy.continueChatGPTSignIn}
                          </a>
                        )}
                        <p className="settings-hint">{llmProvidersCopy.callbackHint}</p>
                        <input
                          className="settings-input"
                          aria-label={llmProvidersCopy.callbackUrlLabel}
                          value={browserCallbackUrl}
                          onChange={(event) => setBrowserCallbackUrl(event.target.value)}
                          placeholder="http://localhost:1455/auth/callback?..."
                          autoComplete="off"
                        />
                        <button
                          className="settings-button"
                          disabled={!browserCallbackUrl.trim()}
                          onClick={() => {
                            void browserAuth
                              .submitOpenAIBrowserSignIn(browserSignIn.flowId, browserCallbackUrl)
                              .then(() => setBrowserCallbackUrl(""))
                              .catch((error) =>
                                setTestResult({
                                  success: false,
                                  error:
                                    error instanceof Error
                                      ? error.message
                                      : llmProvidersCopy.callbackSubmitError,
                                }),
                              );
                          }}
                        >
                          {llmProvidersCopy.finishSignIn}
                        </button>
                        <button
                          className="settings-button"
                          onClick={() => {
                            void browserAuth
                              .cancelOpenAIBrowserSignIn(browserSignIn.flowId)
                              .then(() => {
                                sessionStorage.removeItem("cowork-openai-sign-in");
                                setBrowserSignIn(null);
                                setBrowserCallbackUrl("");
                              })
                              .catch((error) =>
                                setTestResult({
                                  success: false,
                                  error:
                                    error instanceof Error
                                      ? error.message
                                      : llmProvidersCopy.cancelSignInError,
                                }),
                              );
                          }}
                        >
                          {llmProvidersCopy.cancelSignIn}
                        </button>
                      </div>
                    )}
                    {window.coworkBrowserHost === true &&
                    !browserAuthAvailable &&
                    !hasHostMethods("openaiOAuthStart") ? (
                      <p className="settings-hint" role="status">
                        {llmProvidersCopy.oauthDesktopHint}
                      </p>
                    ) : null}
                  </div>
                )}
              </div>
            )}

            {openaiAuthMethod === "api_key" && (
              <div className="settings-section">
                <h3>{llmProvidersCopy.openaiApiKeyHeading}</h3>
                <p className="settings-description">
                  {llmProvidersCopy.enterApiKeyFrom}{" "}
                  <a
                    href="https://platform.openai.com/api-keys"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    OpenAI Platform
                  </a>
                </p>
                <div className="settings-input-group">
                  <input
                    type={secretFieldInputType(openaiApiKey)}
                    className="settings-input"
                    placeholder="sk-..."
                    value={openaiApiKey}
                    onChange={(e) => setOpenaiApiKey(e.target.value)}
                  />
                  <button
                    className="button-small button-secondary"
                    onClick={() => loadOpenAIModels(openaiApiKey)}
                    disabled={loadingOpenAIModels}
                  >
                    {loadingOpenAIModels ? llmCopy.loadingModels : llmCopy.refreshModels}
                  </button>
                </div>
              </div>
            )}

            <div className="settings-section">
              <h3>{commonCopy.model}</h3>
              <p className="settings-description">
                {openaiAuthMethod === "oauth"
                  ? openaiOAuthConnected
                    ? openaiOAuthVariant === "siwc"
                      ? llmProvidersCopy.openaiModelSiwcHint
                      : llmProvidersCopy.openaiModelSubscriptionHint
                    : llmProvidersCopy.openaiModelSignedOutHint
                  : llmProvidersCopy.openaiModelApiKeyHint}
              </p>
              <div className="openai-model-picker">
                {openaiModels.length > 0 ? (
                  <SearchableSelect
                    options={[
                      ...openaiModels,
                      ...(openaiAuthMethod === "oauth" && openaiOAuthVariant === "siwc"
                        ? []
                        : GPT_6_FIXED_EFFORT_MODELS.filter(
                            ({ id }) => !openaiModels.some((model) => model.id === id),
                          )),
                      ...(openaiModels.some((model) => model.id === "gpt-6.1-terra")
                        ? []
                        : [
                            {
                              id: "gpt-6.1-terra",
                              name: "GPT-6.1 Terra",
                              description: llmProvidersCopy.terraDescription,
                            },
                          ]),
                    ].map((model) => ({
                      value: model.id,
                      label: model.name,
                      description: model.description,
                    }))}
                    value={openaiModel}
                    onChange={setOpenaiModel}
                    placeholder={llmCopy.selectModel}
                    allowCustomValue
                  />
                ) : (
                  <input
                    type="text"
                    className="settings-input"
                    placeholder="gpt-6-astra"
                    value={openaiModel}
                    onChange={(e) => setOpenaiModel(e.target.value)}
                  />
                )}
                {openaiAuthMethod === "oauth" && openaiOAuthConnected && (
                  <button
                    className="button-small button-secondary"
                    onClick={() => loadOpenAIModels()}
                    disabled={loadingOpenAIModels}
                  >
                    {loadingOpenAIModels ? llmCopy.loadingModels : llmCopy.refreshModels}
                  </button>
                )}
              </div>
            </div>

            <div className="settings-section openai-request-controls">
              <h3>{llmProvidersCopy.openaiRequestControlsHeading}</h3>
              <p className="settings-description">
                {llmProvidersCopy.openaiRequestControlsDescription}
              </p>
              <div className="settings-form-grid two-columns">
                <label className="settings-field">
                  <span>{llmProvidersCopy.reasoningEffortLabel}</span>
                  <select
                    className="settings-select"
                    value={openaiReasoningEffort}
                    onChange={(e) =>
                      setOpenaiReasoningEffort(e.target.value as OpenAIReasoningEffort)
                    }
                  >
                    {openaiReasoningEffortOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <small>
                    {
                      openaiReasoningEffortOptions.find(
                        (option) => option.value === openaiReasoningEffort,
                      )?.description
                    }
                  </small>
                </label>
                <label className="settings-field">
                  <span>{llmProvidersCopy.responseVerbosityLabel}</span>
                  <select
                    className="settings-select"
                    value={openaiTextVerbosity}
                    onChange={(e) => setOpenaiTextVerbosity(e.target.value as LLMTextVerbosity)}
                  >
                    {OPENAI_TEXT_VERBOSITY_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {llmProvidersCopy.openaiTextVerbosityLabels[option.value]}
                      </option>
                    ))}
                  </select>
                  <small>
                    {llmProvidersCopy.openaiTextVerbosityDescriptions[openaiTextVerbosity]}
                  </small>
                </label>
              </div>
            </div>
          </>
        )}

        {(settings.providerType === "azure" || settings.providerType === "azure-anthropic") && (
          <>
            <div className="settings-section">
              <h3>{providerHeadingsCopy.azure}</h3>
              <p className="settings-description">{llmProvidersCopy.azureDescription}</p>
              <div className="auth-method-tabs" style={{ marginBottom: "1rem" }}>
                <button
                  type="button"
                  className={`auth-method-tab ${settings.providerType === "azure" ? "active" : ""}`}
                  onClick={() => handleProviderSelect("azure")}
                >
                  Azure OpenAI
                </button>
                <button
                  type="button"
                  className={`auth-method-tab ${settings.providerType === "azure-anthropic" ? "active" : ""}`}
                  onClick={() => handleProviderSelect("azure-anthropic")}
                >
                  Azure Anthropic
                </button>
              </div>
            </div>

            {settings.providerType === "azure" && (
              <>
                <div className="settings-section">
                  <h3>{llmProvidersCopy.azureOpenAIEndpointHeading}</h3>
                  <p className="settings-description">
                    {llmProvidersCopy.azureOpenAIEndpointHintLead}{" "}
                    <code>https://your-resource.openai.azure.com</code>).
                  </p>
                  <input
                    type="text"
                    className="settings-input"
                    placeholder="https://your-resource.openai.azure.com"
                    value={azureEndpoint}
                    onChange={(e) => setAzureEndpoint(e.target.value)}
                  />
                </div>

                <div className="settings-section">
                  <h3>{llmProvidersCopy.azureOpenAIApiKeyHeading}</h3>
                  <p className="settings-description">
                    {llmProvidersCopy.azureOpenAIApiKeyDescription}
                  </p>
                  <input
                    type={secretFieldInputType(azureApiKey)}
                    className="settings-input"
                    placeholder={llmProvidersCopy.azureApiKeyPlaceholder}
                    value={azureApiKey}
                    onChange={(e) => setAzureApiKey(e.target.value)}
                  />
                </div>

                <div className="settings-section">
                  <h3>{llmProvidersCopy.deploymentNamesHeading}</h3>
                  <p className="settings-description">
                    {llmProvidersCopy.azureDeploymentNamesHint}
                  </p>
                  <textarea
                    className="settings-input"
                    placeholder={GPT_6_FIXED_EFFORT_MODELS.map(({ id }) => id).join("\n")}
                    rows={3}
                    value={azureDeploymentsText}
                    onChange={(e) => setAzureDeploymentsText(e.target.value)}
                  />
                </div>

                <div className="settings-section">
                  <h3>{llmProvidersCopy.defaultDeploymentHeading}</h3>
                  <p className="settings-description">
                    {llmProvidersCopy.azureDefaultDeploymentHint}
                  </p>
                  <input
                    type="text"
                    className="settings-input"
                    placeholder="gpt-4o-mini"
                    value={azureDeployment}
                    onChange={(e) => setAzureDeployment(e.target.value)}
                  />
                </div>

                <div className="settings-section">
                  <h3>{llmProvidersCopy.apiVersionHeading}</h3>
                  <p className="settings-description">{llmProvidersCopy.azureApiVersionHint}</p>
                  <input
                    type="text"
                    className="settings-input"
                    placeholder="2024-02-15-preview"
                    value={azureApiVersion}
                    onChange={(e) => setAzureApiVersion(e.target.value)}
                  />
                </div>

                <div className="settings-section">
                  <h3>{llmProvidersCopy.reasoningEffortHeading}</h3>
                  <p className="settings-description">
                    {llmProvidersCopy.azureReasoningEffortHint}
                  </p>
                  <select
                    className="settings-input"
                    value={azureReasoningEffort}
                    onChange={(e) =>
                      setAzureReasoningEffort(e.target.value as AzureReasoningEffort)
                    }
                  >
                    {AZURE_REASONING_EFFORT_OPTIONS.filter(
                      (option) =>
                        !azureUsesFixedEfforts ||
                        (option.value !== "none" && option.value !== "extra_high"),
                    ).map((option) => (
                      <option key={option.value} value={option.value}>
                        {llmProvidersCopy.azureReasoningLabels[option.value]}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}

            {settings.providerType === "azure-anthropic" && (
              <>
                <div className="settings-section">
                  <h3>{llmProvidersCopy.azureAnthropicEndpointHeading}</h3>
                  <p className="settings-description">
                    {llmProvidersCopy.azureAnthropicEndpointHintLead}{" "}
                    <code>https://your-resource.openai.azure.com/anthropic</code>
                    {llmProvidersCopy.azureAnthropicEndpointHintRemainder}
                  </p>
                  <input
                    type="text"
                    className="settings-input"
                    placeholder="https://your-resource.openai.azure.com/anthropic"
                    value={azureAnthropicEndpoint}
                    onChange={(e) => setAzureAnthropicEndpoint(e.target.value)}
                  />
                </div>

                <div className="settings-section">
                  <h3>{llmProvidersCopy.azureAnthropicApiKeyHeading}</h3>
                  <p className="settings-description">
                    {llmProvidersCopy.azureAnthropicApiKeyDescription}
                  </p>
                  <input
                    type={secretFieldInputType(azureAnthropicApiKey)}
                    className="settings-input"
                    placeholder={llmProvidersCopy.azureApiKeyPlaceholder}
                    value={azureAnthropicApiKey}
                    onChange={(e) => setAzureAnthropicApiKey(e.target.value)}
                  />
                </div>

                <div className="settings-section">
                  <h3>{llmProvidersCopy.deploymentNamesHeading}</h3>
                  <p className="settings-description">
                    {llmProvidersCopy.azureAnthropicDeploymentNamesHint}
                  </p>
                  <textarea
                    className="settings-input"
                    placeholder={"claude-opus-4-6\nclaude-fable-5-2"}
                    rows={3}
                    value={azureAnthropicDeploymentsText}
                    onChange={(e) => setAzureAnthropicDeploymentsText(e.target.value)}
                  />
                </div>

                <div className="settings-section">
                  <h3>{llmProvidersCopy.defaultDeploymentHeading}</h3>
                  <p className="settings-description">
                    {llmProvidersCopy.azureAnthropicDefaultDeploymentHint}
                  </p>
                  <input
                    type="text"
                    className="settings-input"
                    placeholder="claude-opus-4-6"
                    value={azureAnthropicDeployment}
                    onChange={(e) => setAzureAnthropicDeployment(e.target.value)}
                  />
                </div>

                <div className="settings-section">
                  <h3>{llmProvidersCopy.apiVersionHeading}</h3>
                  <p className="settings-description">
                    {llmProvidersCopy.azureAnthropicApiVersionHint}
                  </p>
                  <input
                    type="text"
                    className="settings-input"
                    placeholder="2023-06-01"
                    value={azureAnthropicApiVersion}
                    onChange={(e) => setAzureAnthropicApiVersion(e.target.value)}
                  />
                </div>
              </>
            )}
          </>
        )}

        {settings.providerType === "groq" && (
          <>
            <div className="settings-section">
              <h3>{providerHeadingsCopy.groqApiKey}</h3>
              <p className="settings-description">
                {t("settings.general.enterApiKeyFromPrefix")}{" "}
                <a href="https://console.groq.com/keys" target="_blank" rel="noopener noreferrer">
                  {t("settings.general.groqConsole")}
                </a>
              </p>
              <div className="settings-input-group">
                <input
                  type={secretFieldInputType(groqApiKey)}
                  className="settings-input"
                  placeholder="gsk_..."
                  value={groqApiKey}
                  onChange={(e) => setGroqApiKey(e.target.value)}
                />
                <button
                  className="button-small button-secondary"
                  onClick={() => loadGroqModels(groqApiKey)}
                  disabled={loadingGroqModels}
                >
                  {loadingGroqModels ? commonCopy.loadingShort : commonCopy.refreshModels}
                </button>
              </div>
            </div>

            <div className="settings-section">
              <h3>{commonCopy.baseUrl}</h3>
              <p className="settings-description">{providerHeadingsCopy.groqEndpointOverride}</p>
              <input
                type="text"
                className="settings-input"
                placeholder="https://api.groq.com/openai/v1"
                value={groqBaseUrl}
                onChange={(e) => setGroqBaseUrl(e.target.value)}
              />
            </div>

            <div className="settings-section">
              <h3>{commonCopy.model}</h3>
              <p className="settings-description">{providerHeadingsCopy.groqModelHint}</p>
              {groqModels.length > 0 ? (
                <SearchableSelect
                  options={(!groqModel || groqModels.some((model) => model.id === groqModel)
                    ? groqModels
                    : [{ id: groqModel, name: groqModel }, ...groqModels]
                  ).map((model) => ({
                    value: model.id,
                    label: model.name,
                  }))}
                  value={groqModel}
                  onChange={setGroqModel}
                  placeholder={moaCopy.selectModelPlaceholder}
                />
              ) : (
                <input
                  type="text"
                  className="settings-input"
                  placeholder={GROQ_DEFAULT_MODEL}
                  value={groqModel}
                  onChange={(e) => setGroqModel(e.target.value)}
                />
              )}
              <RetiredGroqModelNotice
                models={[
                  groqModel,
                  settings.groq?.strongModelKey,
                  settings.groq?.cheapModelKey,
                  settings.groq?.automatedTaskModelKey,
                ]}
                onReplace={replaceRetiredGroqModels}
              />
            </div>
          </>
        )}

        {(settings.providerType === "xai" || settings.providerType === "xai-oauth") && (
          <>
            <div className="settings-section">
              <h3>{providerHeadingsCopy.grokAuthentication}</h3>
              <p className="settings-description">{t("settings.general.grokAuthDescription")}</p>
              <div className="auth-method-tabs">
                <button
                  type="button"
                  className={`auth-method-tab ${settings.providerType === "xai-oauth" ? "active" : ""}`}
                  onClick={() => handleProviderSelect("xai-oauth")}
                >
                  {t("settings.general.superGrokSubscription")}
                </button>
                <button
                  type="button"
                  className={`auth-method-tab ${settings.providerType === "xai" ? "active" : ""}`}
                  onClick={() => handleProviderSelect("xai")}
                >
                  {t("settings.general.xaiApiKeyTab")}
                </button>
              </div>
            </div>

            {settings.providerType === "xai-oauth" ? (
              <div className="settings-section">
                <h3>{providerHeadingsCopy.grokAccount}</h3>
                {xaiOAuthConnected ? (
                  <div className="oauth-connected">
                    <div className="oauth-status">
                      <span>{providerHeadingsCopy.connectedToGrok}</span>
                    </div>
                    <p className="settings-description">
                      {t("settings.general.grokConnectedDescription")}
                    </p>
                    <button
                      className="button-small button-secondary"
                      onClick={handleXAIOAuthLogout}
                      disabled={xaiOAuthLoading || !hasHostMethods("xaiOAuthLogout")}
                      title={
                        !hasHostMethods("xaiOAuthLogout")
                          ? t("settings.general.oauthAccountChangesDesktop")
                          : undefined
                      }
                    >
                      {xaiOAuthLoading
                        ? llmProvidersCopy.disconnecting
                        : llmProvidersCopy.disconnectAccount}
                    </button>
                  </div>
                ) : (
                  <div className="oauth-login">
                    <p className="settings-description">{t("settings.general.signInThroughXai")}</p>
                    <button
                      className="button-primary oauth-login-btn"
                      onClick={handleXAIOAuthLogin}
                      disabled={xaiOAuthLoading || !hasHostMethods("xaiOAuthStart")}
                      title={
                        !hasHostMethods("xaiOAuthStart")
                          ? t("settings.general.oauthSignInDesktop")
                          : undefined
                      }
                    >
                      {xaiOAuthLoading
                        ? llmProvidersCopy.connecting
                        : llmProvidersCopy.signInWithGrok}
                    </button>
                    {window.coworkBrowserHost === true && !hasHostMethods("xaiOAuthStart") ? (
                      <p className="settings-hint" role="status">
                        {t("settings.general.oauthSignInDesktopApiKeyInstead")}
                      </p>
                    ) : null}
                  </div>
                )}
              </div>
            ) : (
              <div className="settings-section">
                <h3>{providerHeadingsCopy.xaiApiKey}</h3>
                <p className="settings-description">
                  {t("settings.general.enterApiKeyFromPrefix")}{" "}
                  <a href="https://console.x.ai/" target="_blank" rel="noopener noreferrer">
                    {t("settings.general.xaiConsole")}
                  </a>
                </p>
                <div className="settings-input-group">
                  <input
                    type={secretFieldInputType(xaiApiKey)}
                    className="settings-input"
                    placeholder="xai-..."
                    value={xaiApiKey}
                    onChange={(e) => setXaiApiKey(e.target.value)}
                  />
                  <button
                    className="button-small button-secondary"
                    onClick={() => loadXAIModels(xaiApiKey)}
                    disabled={loadingXaiModels}
                  >
                    {loadingXaiModels ? commonCopy.loadingShort : commonCopy.refreshModels}
                  </button>
                </div>
              </div>
            )}

            <div className="settings-section">
              <h3>{commonCopy.baseUrl}</h3>
              <p className="settings-description">{t("settings.general.xaiBaseUrlDescription")}</p>
              <input
                type="text"
                className="settings-input"
                placeholder="https://api.x.ai/v1"
                value={xaiBaseUrl}
                onChange={(e) => setXaiBaseUrl(e.target.value)}
              />
            </div>

            <div className="settings-section">
              <h3>{commonCopy.model}</h3>
              <p className="settings-description">{t("settings.general.xaiModelDescription")}</p>
              {xaiModels.length > 0 ? (
                <SearchableSelect
                  options={xaiModels.map((model) => ({
                    value: model.id,
                    label: model.name,
                  }))}
                  value={xaiModel}
                  onChange={setXaiModel}
                  placeholder={moaCopy.selectModelPlaceholder}
                />
              ) : (
                <input
                  type="text"
                  className="settings-input"
                  placeholder="grok-4.3"
                  value={xaiModel}
                  onChange={(e) => setXaiModel(e.target.value)}
                />
              )}
            </div>
          </>
        )}

        {settings.providerType === "deepseek" && (
          <>
            <div className="settings-section">
              <h3>{providerHeadingsCopy.deepseekApiKey}</h3>
              <p className="settings-description">
                {t("settings.general.enterApiKeyFromPrefix")}{" "}
                <a
                  href="https://platform.deepseek.com/api_keys"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t("settings.general.deepSeekPlatform")}
                </a>
              </p>
              <div className="settings-input-group">
                <input
                  type={secretFieldInputType(deepseekApiKey)}
                  className="settings-input"
                  placeholder="sk-..."
                  value={deepseekApiKey}
                  onChange={(e) => setDeepseekApiKey(e.target.value)}
                />
                <button
                  className="button-small button-secondary"
                  onClick={() => loadDeepSeekModels(deepseekApiKey)}
                  disabled={loadingDeepseekModels}
                >
                  {loadingDeepseekModels ? commonCopy.loadingShort : commonCopy.refreshModels}
                </button>
              </div>
            </div>

            <div className="settings-section">
              <h3>{commonCopy.baseUrl}</h3>
              <p className="settings-description">
                {t("settings.general.deepSeekBaseUrlDescription")}
              </p>
              <input
                type="text"
                className="settings-input"
                placeholder="https://api.deepseek.com"
                value={deepseekBaseUrl}
                onChange={(e) => setDeepseekBaseUrl(e.target.value)}
              />
            </div>

            <div className="settings-section">
              <h3>{commonCopy.model}</h3>
              <p className="settings-description">
                {t("settings.general.deepSeekModelDescription")}
              </p>
              {deepseekModels.length > 0 ? (
                <SearchableSelect
                  options={deepseekModels.map((model) => ({
                    value: model.id,
                    label: model.name,
                  }))}
                  value={deepseekModel}
                  onChange={setDeepseekModel}
                  placeholder={moaCopy.selectModelPlaceholder}
                />
              ) : (
                <input
                  type="text"
                  className="settings-input"
                  placeholder="deepseek-chat"
                  value={deepseekModel}
                  onChange={(e) => setDeepseekModel(e.target.value)}
                />
              )}
            </div>
          </>
        )}

        {settings.providerType === "kimi" && (
          <>
            <div className="settings-section">
              <h3>{providerHeadingsCopy.kimiApiKey}</h3>
              <p className="settings-description">
                {t("settings.general.enterApiKeyFromPrefix")}{" "}
                <a href="https://platform.moonshot.ai/" target="_blank" rel="noopener noreferrer">
                  {t("settings.general.moonshotPlatform")}
                </a>
              </p>
              <div className="settings-input-group">
                <input
                  type={secretFieldInputType(kimiApiKey)}
                  className="settings-input"
                  placeholder="sk-..."
                  value={kimiApiKey}
                  onChange={(e) => setKimiApiKey(e.target.value)}
                />
                <button
                  className="button-small button-secondary"
                  onClick={() => loadKimiModels(kimiApiKey)}
                  disabled={loadingKimiModels}
                >
                  {loadingKimiModels ? commonCopy.loadingShort : commonCopy.refreshModels}
                </button>
              </div>
            </div>

            <div className="settings-section">
              <h3>{commonCopy.baseUrl}</h3>
              <p className="settings-description">{providerHeadingsCopy.kimiEndpointOverride}</p>
              <input
                type="text"
                className="settings-input"
                placeholder="https://api.moonshot.ai/v1"
                value={kimiBaseUrl}
                onChange={(e) => setKimiBaseUrl(e.target.value)}
              />
            </div>

            <div className="settings-section">
              <h3>{commonCopy.model}</h3>
              <p className="settings-description">{providerHeadingsCopy.kimiModelHint}</p>
              {kimiModels.length > 0 ? (
                <SearchableSelect
                  options={kimiModels.map((model) => ({
                    value: model.id,
                    label: model.name,
                  }))}
                  value={kimiModel}
                  onChange={setKimiModel}
                  placeholder={moaCopy.selectModelPlaceholder}
                />
              ) : (
                <input
                  type="text"
                  className="settings-input"
                  placeholder={KIMI_DEFAULT_MODEL}
                  value={kimiModel}
                  onChange={(e) => setKimiModel(e.target.value)}
                />
              )}
            </div>
          </>
        )}

        {settings.providerType === "pi" && (
          <>
            <div className="settings-section">
              <h3>{providerHeadingsCopy.piBackendProvider}</h3>
              <p className="settings-description">
                {renderRichTemplate(t("settings.general.piUnifiedApiIntro"), {
                  link: (
                    <a
                      href="https://github.com/badlogic/pi-mono"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Pi
                    </a>
                  ),
                })}
              </p>
              <select
                className="settings-select"
                value={piProvider}
                onChange={(e) => {
                  setPiProvider(e.target.value);
                  setPiApiKey("");
                  setPiModels([]);
                  setPiModel("");
                  loadPiModels(e.target.value);
                }}
              >
                {piProviders.length > 0 ? (
                  piProviders.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))
                ) : (
                  <>
                    <option value="anthropic">Anthropic</option>
                    <option value="openai">OpenAI</option>
                    <option value="google">Google</option>
                    <option value="xai">xAI</option>
                    <option value="groq">Groq</option>
                    <option value="cerebras">Cerebras</option>
                    <option value="openrouter">OpenRouter</option>
                    <option value="mistral">Mistral</option>
                    <option value="amazon-bedrock">Amazon Bedrock</option>
                    <option value="minimax">MiniMax</option>
                    <option value="huggingface">HuggingFace</option>
                  </>
                )}
              </select>
            </div>

            <div className="settings-section">
              <h3>{commonCopy.apiKey}</h3>
              <p className="settings-description">{providerHeadingsCopy.enterApiKeyForBackend}</p>
              <div className="settings-input-group">
                <input
                  type={secretFieldInputType(piApiKey)}
                  className="settings-input"
                  placeholder={t("settings.general.piApiKeyPlaceholder")}
                  value={piApiKey}
                  onChange={(e) => setPiApiKey(e.target.value)}
                />
                <button
                  className="button-small button-secondary"
                  onClick={() => loadPiModels(piProvider)}
                  disabled={loadingPiModels}
                >
                  {loadingPiModels ? commonCopy.loadingShort : commonCopy.refreshModels}
                </button>
              </div>
            </div>

            <div className="settings-section">
              <h3>{commonCopy.model}</h3>
              <p className="settings-description">{t("settings.general.piModelDescription")}</p>
              {piModels.length > 0 ? (
                <SearchableSelect
                  options={piModels.map((model) => ({
                    value: model.id,
                    label: model.name,
                    description: model.description,
                  }))}
                  value={piModel}
                  onChange={setPiModel}
                  placeholder={moaCopy.selectModelPlaceholder}
                />
              ) : (
                <input
                  type="text"
                  className="settings-input"
                  placeholder="claude-sonnet-4-5-20250514"
                  value={piModel}
                  onChange={(e) => setPiModel(e.target.value)}
                />
              )}
            </div>
          </>
        )}

        {settings.providerType === "openai-compatible" && (
          <>
            <div className="settings-section">
              <h3>{commonCopy.baseUrl}</h3>
              <p className="settings-description">
                {t("settings.general.openAiCompatBaseUrlDescription")}
              </p>
              <div className="settings-input-group">
                <input
                  type="text"
                  className="settings-input"
                  placeholder="http://localhost:1234/v1"
                  value={openaiCompatBaseUrl}
                  onChange={(e) => setOpenaiCompatBaseUrl(e.target.value)}
                />
                <button
                  className="button-small button-secondary"
                  onClick={() =>
                    void loadOpenAICompatibleModels(undefined, undefined, { reportErrors: true })
                  }
                  disabled={loadingOpenAICompatModels || !openaiCompatBaseUrl}
                >
                  {loadingOpenAICompatModels ? commonCopy.loadingShort : commonCopy.fetchModels}
                </button>
              </div>
            </div>

            <div className="settings-section">
              <h3>{providerHeadingsCopy.apiKeyOptional}</h3>
              <p className="settings-description">
                {t("settings.general.openAiCompatApiKeyDescription")}
              </p>
              <input
                type={secretFieldInputType(openaiCompatApiKey)}
                className="settings-input"
                placeholder="sk-..."
                value={openaiCompatApiKey}
                onChange={(e) => setOpenaiCompatApiKey(e.target.value)}
              />
            </div>

            <div className="settings-section">
              <h3>{commonCopy.model}</h3>
              <p className="settings-description">{providerHeadingsCopy.openaiCompatModelHint}</p>
              {openaiCompatModels.length > 0 ? (
                <SearchableSelect
                  options={openaiCompatModels.map((model) => ({
                    value: model.key,
                    label: model.displayName,
                    description: model.description,
                  }))}
                  value={openaiCompatModel}
                  onChange={setOpenaiCompatModel}
                  placeholder={moaCopy.selectModelPlaceholder}
                />
              ) : (
                <input
                  type="text"
                  className="settings-input"
                  placeholder="model-name"
                  value={openaiCompatModel}
                  onChange={(e) => setOpenaiCompatModel(e.target.value)}
                />
              )}
            </div>
          </>
        )}

        {settings.providerType === "moa" && (
          <>
            <div className="settings-section">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "12px",
                }}
              >
                <div>
                  <h3>{moaCopy.presetsHeading}</h3>
                  <p className="settings-description">{moaCopy.presetsDescription}</p>
                </div>
                <button
                  className="button-small button-secondary"
                  type="button"
                  onClick={handleAddMoaPreset}
                >
                  {t("settings.general.moaAddPreset")}
                </button>
              </div>

              {moaPresetList.length > 0 ? (
                <div style={{ marginTop: "12px" }}>
                  <label className="settings-label">{moaCopy.selectedPreset}</label>
                  <select
                    className="settings-select"
                    value={selectedMoaPresetId}
                    onChange={(event) =>
                      setSettings((prev) => ({
                        ...prev,
                        modelKey: event.target.value,
                        moa: {
                          ...prev.moa,
                          defaultPreset: event.target.value,
                        },
                      }))
                    }
                  >
                    {moaPresetList.map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.name || preset.id}
                        {preset.enabled === false ? t("settings.general.disabledSuffix") : ""}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <p className="settings-description" style={{ marginTop: "12px" }}>
                  {t("settings.general.moaNoPresets")}
                </p>
              )}
            </div>

            {selectedMoaPreset && (
              <div className="settings-section">
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "12px",
                  }}
                >
                  <h3>{moaCopy.presetDetails}</h3>
                  <button
                    className="button-small button-secondary"
                    type="button"
                    onClick={() => handleDeleteMoaPreset(selectedMoaPreset.id)}
                  >
                    {t("settings.general.moaDelete")}
                  </button>
                </div>

                <label className="settings-label">{moaCopy.name}</label>
                <input
                  className="settings-input"
                  value={selectedMoaPreset.name}
                  onChange={(event) =>
                    updateMoaPreset(selectedMoaPreset.id, (preset) => ({
                      ...preset,
                      name: event.target.value,
                    }))
                  }
                />

                <label className="settings-label settings-label--spaced">
                  {moaCopy.description}
                </label>
                <input
                  className="settings-input"
                  value={selectedMoaPreset.description || ""}
                  onChange={(event) =>
                    updateMoaPreset(selectedMoaPreset.id, (preset) => ({
                      ...preset,
                      description: event.target.value,
                    }))
                  }
                  placeholder={moaCopy.optional}
                />

                <label
                  className="settings-label"
                  style={{
                    marginTop: "12px",
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={selectedMoaPreset.enabled !== false}
                    onChange={(event) =>
                      updateMoaPreset(selectedMoaPreset.id, (preset) => ({
                        ...preset,
                        enabled: event.target.checked,
                      }))
                    }
                  />
                  {t("settings.general.moaEnabled")}
                </label>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
                    gap: "10px",
                    marginTop: "12px",
                  }}
                >
                  <div>
                    <label className="settings-label">{moaCopy.advisorTokens}</label>
                    <input
                      className="settings-input"
                      type="number"
                      min={64}
                      max={8192}
                      value={selectedMoaPreset.maxReferenceTokens || 1024}
                      onChange={(event) =>
                        updateMoaPreset(selectedMoaPreset.id, (preset) => ({
                          ...preset,
                          maxReferenceTokens: Number(event.target.value),
                        }))
                      }
                    />
                  </div>
                  <div>
                    <label className="settings-label">{moaCopy.advisorChars}</label>
                    <input
                      className="settings-input"
                      type="number"
                      min={500}
                      max={50000}
                      value={selectedMoaPreset.maxReferenceCharsPerModel || 12000}
                      onChange={(event) =>
                        updateMoaPreset(selectedMoaPreset.id, (preset) => ({
                          ...preset,
                          maxReferenceCharsPerModel: Number(event.target.value),
                        }))
                      }
                    />
                  </div>
                  <div>
                    <label className="settings-label">{moaCopy.concurrency}</label>
                    <input
                      className="settings-input"
                      type="number"
                      min={1}
                      max={8}
                      value={selectedMoaPreset.concurrency || 4}
                      onChange={(event) =>
                        updateMoaPreset(selectedMoaPreset.id, (preset) => ({
                          ...preset,
                          concurrency: Number(event.target.value),
                        }))
                      }
                    />
                  </div>
                </div>
              </div>
            )}

            {selectedMoaPreset && (
              <div className="settings-section">
                <h3>{moaCopy.aggregator}</h3>
                <p className="settings-description">
                  {t("settings.general.moaAggregatorDescription")}
                </p>
                {renderMoaSlotEditor(
                  selectedMoaPreset.id,
                  selectedMoaPreset.aggregator,
                  "aggregator",
                )}
              </div>
            )}

            {selectedMoaPreset && (
              <div className="settings-section">
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "12px",
                  }}
                >
                  <div>
                    <h3>{moaCopy.advisors}</h3>
                    <p className="settings-description">
                      {t("settings.general.moaAdvisorsDescription")}
                    </p>
                  </div>
                  <button
                    className="button-small button-secondary"
                    type="button"
                    disabled={selectedMoaPreset.referenceModels.length >= 8}
                    onClick={() =>
                      updateMoaPreset(selectedMoaPreset.id, (preset) => ({
                        ...preset,
                        referenceModels: [...preset.referenceModels, createDefaultMoaSlot()],
                      }))
                    }
                  >
                    {t("settings.general.moaAddAdvisor")}
                  </button>
                </div>

                {selectedMoaPreset.referenceModels.map((slot, index) => (
                  <div key={`${selectedMoaPreset.id}:ref:${index}`}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        marginTop: "12px",
                      }}
                    >
                      <strong>
                        {t("settings.general.moaAdvisorNumbered", { index: index + 1 })}
                      </strong>
                      <button
                        className="button-small button-secondary"
                        type="button"
                        disabled={selectedMoaPreset.referenceModels.length <= 1}
                        onClick={() =>
                          updateMoaPreset(selectedMoaPreset.id, (preset) => ({
                            ...preset,
                            referenceModels: preset.referenceModels.filter(
                              (_, refIndex) => refIndex !== index,
                            ),
                          }))
                        }
                      >
                        {t("settings.general.moaRemove")}
                      </button>
                    </div>
                    {renderMoaSlotEditor(selectedMoaPreset.id, slot, "reference", index)}
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {selectedCustomProvider && (
          <>
            <div className="settings-section">
              <h3>{selectedCustomProvider.apiKeyLabel}</h3>
              {selectedCustomProvider.apiKeyUrl ? (
                <p className="settings-description">
                  {t("settings.general.enterApiKeyFromPrefix")}{" "}
                  <a
                    href={selectedCustomProvider.apiKeyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {selectedCustomProvider.name}
                  </a>
                </p>
              ) : selectedCustomProvider.description ? (
                <p className="settings-description">{selectedCustomProvider.description}</p>
              ) : null}
              <input
                type={secretFieldInputType(selectedCustomConfig.apiKey || "")}
                className="settings-input"
                placeholder={selectedCustomProvider.apiKeyPlaceholder || "sk-..."}
                value={selectedCustomConfig.apiKey || ""}
                onChange={(e) =>
                  updateCustomProvider(resolvedProviderType, {
                    apiKey: e.target.value,
                  })
                }
              />
              {selectedCustomProvider.apiKeyOptional && (
                <p className="settings-hint">{t("settings.general.customApiKeyOptional")}</p>
              )}
            </div>

            {(selectedCustomProvider.requiresBaseUrl || selectedCustomProvider.baseUrl) && (
              <div className="settings-section">
                <h3>{commonCopy.baseUrl}</h3>
                <p className="settings-description">
                  {selectedCustomProvider.requiresBaseUrl
                    ? t("settings.general.customBaseUrlRequired")
                    : t("settings.general.customBaseUrlOverride")}
                </p>
                <input
                  type="text"
                  className="settings-input"
                  placeholder={selectedCustomProvider.baseUrl || "https://..."}
                  value={selectedCustomConfig.baseUrl || ""}
                  onChange={(e) =>
                    updateCustomProvider(resolvedProviderType, {
                      baseUrl: e.target.value,
                    })
                  }
                />
              </div>
            )}

            <div className="settings-section">
              <h3>{commonCopy.model}</h3>
              <p className="settings-description">
                {t("settings.general.customSelectModelFor", {
                  name: selectedCustomProvider.name,
                })}{" "}
                <button
                  className="button-small button-secondary"
                  onClick={() => loadCustomProviderModels(resolvedProviderType)}
                  disabled={
                    loadingCustomProviderModels ||
                    (selectedCustomProvider.requiresBaseUrl &&
                      !(selectedCustomConfig.baseUrl || selectedCustomProvider.baseUrl))
                  }
                  style={{ marginLeft: "8px" }}
                >
                  {loadingCustomProviderModels ? commonCopy.loadingShort : commonCopy.refreshModels}
                </button>
              </p>
              {selectedCustomModels.length > 0 ? (
                <SearchableSelect
                  options={selectedCustomModels.map((model) => ({
                    value: model.key,
                    label: model.displayName,
                    description: model.description,
                  }))}
                  value={selectedCustomConfig.model || ""}
                  onChange={(value) => updateCustomProvider(resolvedProviderType, { model: value })}
                  placeholder={moaCopy.selectModelPlaceholder}
                  allowCustomValue={bundledCustomModels.length > 0}
                />
              ) : (
                <input
                  type="text"
                  className="settings-input"
                  placeholder={selectedCustomProvider.defaultModel || "model-id"}
                  value={selectedCustomConfig.model || ""}
                  onChange={(e) =>
                    updateCustomProvider(resolvedProviderType, {
                      model: e.target.value,
                    })
                  }
                />
              )}
              {customModelDiscoveryError?.providerType === resolvedProviderType && (
                <p
                  className="settings-description"
                  role="alert"
                  style={{ color: "var(--color-error)", marginTop: "8px" }}
                >
                  {customModelDiscoveryError.message}
                </p>
              )}
            </div>
          </>
        )}

        {resolvedProviderType === "hf-agents" && (
          <>
            {/* Installation status */}
            <div className="settings-section">
              <h3>{localAiCopy.statusHeading}</h3>
              {!canManageLocalAiRuntime ? (
                <p className="settings-description" role="status">
                  {t("settings.general.runtimeStatusUnavailable")}
                </p>
              ) : hfStatus === null ? (
                <p className="settings-description">{localAiCopy.checkingInstallation}</p>
              ) : hfStatus.installed ? (
                <p
                  className="settings-description"
                  style={{ color: "var(--color-success, #16a34a)" }}
                >
                  {t("settings.general.hfAgentsInstalled", {
                    version: String(hfStatus.version),
                  })}
                </p>
              ) : (
                <div>
                  <p
                    className="settings-description"
                    style={{ color: "var(--color-warning, #d97706)" }}
                  >
                    {hfStatus.message}
                  </p>
                  <div
                    style={{
                      background: "var(--color-bg-secondary, rgba(0,0,0,0.1))",
                      borderRadius: "6px",
                      padding: "10px 12px",
                      marginTop: "8px",
                      fontFamily: "monospace",
                      fontSize: "12px",
                      display: "flex",
                      flexDirection: "column",
                      gap: "4px",
                    }}
                  >
                    {!hfStatus.hfInstalled && <span>{t("settings.general.hfInstallStep1")}</span>}
                    {!hfStatus.hfInstalled && <span>pip install huggingface_hub</span>}
                    <span style={{ marginTop: !hfStatus.hfInstalled ? "6px" : 0 }}>
                      {!hfStatus.hfInstalled
                        ? t("settings.general.hfInstallStep2")
                        : t("settings.general.hfInstallExtension")}
                    </span>
                    <span>hf extensions install hf-agents</span>
                  </div>
                </div>
              )}
              {/* Server running indicator */}
              <div
                style={{
                  marginTop: "10px",
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                }}
              >
                <span
                  style={{
                    width: "10px",
                    height: "10px",
                    borderRadius: "50%",
                    background: hfServerStatus?.serverRunning
                      ? "var(--color-success, #16a34a)"
                      : hfServerStatus?.processAlive
                        ? "var(--color-warning, #d97706)"
                        : "var(--color-text-muted, #888)",
                    flexShrink: 0,
                  }}
                />
                <span className="settings-description" style={{ margin: 0 }}>
                  {!canManageLocalAiRuntime
                    ? t("settings.general.localServerStatusUnavailable")
                    : hfServerStatus?.serverRunning
                      ? hfServerStatus.models?.length
                        ? t("settings.general.serverRunningOn8080WithModel", {
                            model: hfServerStatus.models[0],
                          })
                        : t("settings.general.serverRunningOn8080")
                      : hfServerStatus?.processAlive
                        ? commonCopy.startingDownloading
                        : t("settings.general.serverNotRunning")}
                </span>
              </div>
              {/* Live server log panel — shown while starting or after error */}
              {serverLog && !hfServerStatus?.serverRunning && (
                <div
                  style={{
                    marginTop: "10px",
                    borderRadius: "8px",
                    overflow: "hidden",
                    border: "1px solid var(--color-border, rgba(0,0,0,0.1))",
                  }}
                >
                  {/* Status bar */}
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      padding: "6px 10px",
                      background:
                        serverLog.state === "error"
                          ? "rgba(220,38,38,0.08)"
                          : serverLog.state === "downloading"
                            ? "rgba(59,130,246,0.08)"
                            : "rgba(0,0,0,0.04)",
                      borderBottom: "1px solid var(--color-border, rgba(0,0,0,0.08))",
                    }}
                  >
                    {serverLog.state !== "error" && (
                      <span
                        className="settings-server-log-dot"
                        style={{
                          display: "inline-block",
                          width: "8px",
                          height: "8px",
                          borderRadius: "50%",
                          background: serverLog.state === "downloading" ? "#3b82f6" : "#f59e0b",
                          animation: "pulse 1.5s ease-in-out infinite",
                        }}
                      />
                    )}
                    {serverLog.state === "error" && (
                      <span style={{ color: "var(--color-error, #dc2626)" }}>⚠</span>
                    )}
                    <span style={{ fontSize: "12px", fontWeight: 500 }}>
                      {serverLog.state === "downloading"
                        ? serverLog.downloadingFile
                          ? t("settings.general.downloadingFile", {
                              file: serverLog.downloadingFile,
                            })
                          : t("settings.general.downloadingModel")
                        : serverLog.state === "loading"
                          ? commonCopy.loadingModelMemory
                          : serverLog.state === "error"
                            ? t("settings.general.serverFailedToStart")
                            : commonCopy.startingServer}
                    </span>
                  </div>
                  {/* Log lines */}
                  <pre
                    style={{
                      margin: 0,
                      padding: "8px 10px",
                      fontSize: "10px",
                      lineHeight: "1.5",
                      fontFamily: "monospace",
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-all",
                      maxHeight: "160px",
                      overflowY: "auto",
                      background: "var(--color-bg-secondary, rgba(0,0,0,0.04))",
                      color: "var(--color-text-secondary, #666)",
                    }}
                  >
                    {serverLog.lines.join("\n")}
                  </pre>
                </div>
              )}
            </div>

            {/* Hardware detection */}
            <div className="settings-section">
              <h3>{localAiCopy.detectHardware}</h3>
              <p className="settings-description">
                {renderRichTemplate(t("settings.general.hfDetectDescription"), {
                  command: <code>hf agents fit</code>,
                })}
              </p>
              {window.coworkBrowserHost === true && !canManageLocalAiRuntime && (
                <p className="settings-description" role="status">
                  {t("settings.general.localRuntimeControlsUnavailable")}
                </p>
              )}
              <button
                className="button-small button-secondary"
                onClick={handleHfDetectHardware}
                disabled={!canManageLocalAiRuntime || detectingHardware || !hfStatus?.installed}
              >
                {detectingHardware
                  ? t("settings.general.detecting")
                  : t("settings.general.detectHardwareButton")}
              </button>
              {hfHardwareOutput &&
                (hfHardwareOutput.modelDetails?.length ?? hfHardwareOutput.models?.length ?? 0) >
                  0 && (
                  <div style={{ marginTop: "12px" }}>
                    {/* Model list — show all, mark MLX-only as not usable with llama-server */}
                    {(hfHardwareOutput.modelDetails ?? []).length > 0 ? (
                      <>
                        <p className="settings-description" style={{ marginBottom: "8px" }}>
                          {t("settings.general.recommendedModelsHint")}{" "}
                          <span style={{ color: "var(--color-success, #16a34a)" }}>GGUF</span>{" "}
                          {t("settings.general.ggufRunsVia")}{" "}
                          {hfStatus?.mlxInstalled === "ok" ? (
                            <>
                              <span style={{ color: "var(--color-accent)" }}>MLX</span>{" "}
                              {t("settings.general.mlxRunsNatively")}
                            </>
                          ) : hfStatus?.isAppleSilicon ? (
                            <>
                              <span
                                style={{
                                  color: "var(--color-text-muted, #888)",
                                }}
                              >
                                MLX
                              </span>{" "}
                              {t("settings.general.mlxModelsRequire")}
                            </>
                          ) : (
                            <>
                              <span
                                style={{
                                  color: "var(--color-text-muted, #888)",
                                }}
                              >
                                MLX
                              </span>{" "}
                              {t("settings.general.mlxRequiresAppleSilicon")}
                            </>
                          )}
                        </p>
                        {hfStatus?.isAppleSilicon && hfStatus.mlxInstalled !== "ok" && (
                          <div
                            style={{
                              marginBottom: "8px",
                              padding: "7px 10px",
                              borderRadius: "6px",
                              background: "var(--color-accent-subtle)",
                              border: "1px solid var(--color-border)",
                            }}
                          >
                            <span style={{ fontSize: "12px" }}>
                              {hfStatus.mlxInstalled === "broken" ? (
                                <>
                                  {hfStatus.mlxMessage || t("settings.general.mlxInstalledBroken")}{" "}
                                  <code style={{ fontSize: "11px" }}>
                                    pip install mlx mlx-metal --force-reinstall --no-cache-dir
                                  </code>
                                </>
                              ) : (
                                <>
                                  {t("settings.general.mlxNotInstalledToUseModels")}{" "}
                                  <code style={{ fontSize: "11px" }}>pip install mlx-lm</code>
                                </>
                              )}
                            </span>
                          </div>
                        )}
                        <div
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: "4px",
                            marginBottom: "10px",
                            maxHeight: "280px",
                            overflowY: "auto",
                            paddingRight: "2px",
                          }}
                        >
                          {hfHardwareOutput.modelDetails!.map((m, i) => (
                            <div
                              key={m.spec}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: "8px",
                                padding: "6px 10px",
                                borderRadius: "6px",
                                background: "var(--color-bg-secondary, rgba(0,0,0,0.06))",
                                opacity:
                                  m.hasGguf ||
                                  (m.runtime === "MLX" && hfStatus?.mlxInstalled === "ok")
                                    ? 1
                                    : 0.4,
                                cursor:
                                  m.hasGguf ||
                                  (m.runtime === "MLX" && hfStatus?.mlxInstalled === "ok")
                                    ? "pointer"
                                    : "not-allowed",
                              }}
                              onClick={() => {
                                const input = document.getElementById(
                                  "hf-model-input",
                                ) as HTMLInputElement;
                                if (!input) return;
                                if (m.hasGguf) {
                                  input.value = m.spec;
                                } else if (m.runtime === "MLX" && hfStatus?.mlxInstalled === "ok") {
                                  input.value = `mlx://${m.name}`;
                                }
                              }}
                            >
                              <span
                                style={{
                                  fontSize: "10px",
                                  fontWeight: 600,
                                  padding: "1px 5px",
                                  borderRadius: "3px",
                                  background: m.hasGguf
                                    ? "var(--color-success, #16a34a)"
                                    : m.runtime === "MLX" && hfStatus?.mlxInstalled === "ok"
                                      ? "var(--color-accent)"
                                      : "var(--color-text-muted, #888)",
                                  color: "#fff",
                                  flexShrink: 0,
                                }}
                              >
                                {m.runtime}
                              </span>
                              <span
                                style={{
                                  flex: 1,
                                  fontSize: "12px",
                                  fontFamily: "monospace",
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {m.name}
                                {i === 0 && (
                                  <span
                                    style={{
                                      marginLeft: "6px",
                                      fontSize: "10px",
                                      color: "var(--color-text-muted, #888)",
                                    }}
                                  >
                                    {t("settings.general.bestBadge")}
                                  </span>
                                )}
                              </span>
                              <span
                                style={{
                                  fontSize: "11px",
                                  color: "var(--color-text-muted, #888)",
                                  flexShrink: 0,
                                }}
                              >
                                {m.params}
                                {m.memoryGb ? ` · ${m.memoryGb}GB` : ""}
                                {m.tps ? ` · ~${m.tps}tok/s` : ""}
                              </span>
                            </div>
                          ))}
                        </div>
                        {/* Smaller model quick-picks — always shown since hf agents fit only recommends top-scoring (large) models */}
                        <div
                          style={{
                            marginBottom: "8px",
                            padding: "8px 10px",
                            borderRadius: "6px",
                            background: "var(--color-bg-secondary, rgba(0,0,0,0.04))",
                            border: "1px solid var(--color-border, rgba(0,0,0,0.08))",
                          }}
                        >
                          <p
                            className="settings-description"
                            style={{ margin: "0 0 8px 0", fontSize: "11px" }}
                          >
                            {t("settings.general.smallerModelsHint")}
                          </p>
                          {hfStatus?.mlxInstalled === "ok" && (
                            <div style={{ marginBottom: "6px" }}>
                              <span
                                style={{
                                  fontSize: "10px",
                                  fontWeight: 600,
                                  color: "var(--color-accent)",
                                  marginRight: "6px",
                                }}
                              >
                                MLX
                              </span>
                              {[
                                {
                                  label: "Qwen3-8B · ~5GB · fast",
                                  spec: "mlx://mlx-community/Qwen3-8B-4bit",
                                },
                                {
                                  label: "Qwen3-14B · ~9GB",
                                  spec: "mlx://mlx-community/Qwen3-14B-4bit",
                                },
                                {
                                  label: "Qwen3-30B-A3B · ~19GB",
                                  spec: "mlx://mlx-community/Qwen3-30B-A3B-4bit",
                                },
                              ].map(({ label, spec }) => (
                                <button
                                  key={spec}
                                  className="button-small button-secondary"
                                  style={{ marginRight: "4px" }}
                                  onClick={() => {
                                    const input = document.getElementById(
                                      "hf-model-input",
                                    ) as HTMLInputElement;
                                    if (input) input.value = spec;
                                  }}
                                >
                                  {label}
                                </button>
                              ))}
                            </div>
                          )}
                          <div>
                            <span
                              style={{
                                fontSize: "10px",
                                fontWeight: 600,
                                color: "var(--color-success, #16a34a)",
                                marginRight: "6px",
                              }}
                            >
                              GGUF
                            </span>
                            {[
                              {
                                label: "Qwen3-8B · ~5GB · fast",
                                spec: "unsloth/Qwen3-8B-GGUF:Q4_K_M",
                              },
                              {
                                label: "Qwen3-14B · ~9GB",
                                spec: "unsloth/Qwen3-14B-GGUF:Q4_K_M",
                              },
                              {
                                label: "Qwen3-32B · ~20GB",
                                spec: "unsloth/Qwen3-32B-GGUF:Q4_K_M",
                              },
                            ].map(({ label, spec }) => (
                              <button
                                key={spec}
                                className="button-small button-secondary"
                                style={{ marginRight: "4px" }}
                                onClick={() => {
                                  const input = document.getElementById(
                                    "hf-model-input",
                                  ) as HTMLInputElement;
                                  if (input) input.value = spec;
                                }}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </>
                    ) : null}
                    <div
                      style={{
                        display: "flex",
                        gap: "8px",
                        alignItems: "center",
                      }}
                    >
                      <input
                        id="hf-model-input"
                        className="settings-input"
                        style={{ flex: 1 }}
                        defaultValue={hfHardwareOutput.models[0] ?? ""}
                        placeholder={localAiCopy.modelNamePlaceholder}
                      />
                      <button
                        className="button-small button-primary"
                        onClick={() => {
                          const input = document.getElementById(
                            "hf-model-input",
                          ) as HTMLInputElement;
                          if (input?.value)
                            updateCustomProvider("hf-agents", {
                              model: input.value,
                            });
                        }}
                      >
                        {t("settings.general.useModelButton")}
                      </button>
                    </div>
                  </div>
                )}
              {hfHardwareOutput && hfHardwareOutput.output && (
                <details style={{ marginTop: "8px" }}>
                  <summary
                    style={{
                      fontSize: "11px",
                      cursor: "pointer",
                      color: "var(--color-text-secondary, #888)",
                    }}
                  >
                    {t("settings.general.rawOutput")}
                  </summary>
                  <pre
                    style={{
                      marginTop: "4px",
                      fontSize: "11px",
                      maxHeight: "160px",
                      overflow: "auto",
                      background: "var(--color-bg-secondary, rgba(0,0,0,0.1))",
                      padding: "8px",
                      borderRadius: "4px",
                    }}
                  >
                    {hfHardwareOutput.output}
                  </pre>
                </details>
              )}
            </div>

            {/* Start / Stop server */}
            <div className="settings-section">
              <h3>{localAiCopy.serverControl}</h3>
              <p className="settings-description">
                {renderRichTemplate(t("settings.general.llamaCppServerDescription"), {
                  url: <code>http://localhost:8080/v1</code>,
                })}
              </p>
              {window.coworkBrowserHost === true && !canManageLocalAiRuntime && (
                <p className="settings-description" role="status">
                  {t("settings.general.serverControlsUnavailable")}
                </p>
              )}
              <div style={{ display: "flex", gap: "8px" }}>
                <button
                  className="button-small button-primary"
                  onClick={handleHfStartServer}
                  disabled={
                    !canManageLocalAiRuntime ||
                    startingServer ||
                    !hfStatus?.installed ||
                    hfServerStatus?.serverRunning
                  }
                >
                  {startingServer ? localAiCopy.starting : localAiCopy.startServer}
                </button>
                <button
                  className="button-small button-secondary"
                  onClick={handleHfStopServer}
                  disabled={
                    !canManageLocalAiRuntime || stoppingServer || !hfServerStatus?.processAlive
                  }
                >
                  {stoppingServer ? localAiCopy.stopping : localAiCopy.stopServer}
                </button>
              </div>
            </div>
          </>
        )}

        {resolvedProviderType === "mlx" && (
          <>
            <div className="settings-section">
              <h3>{localAiCopy.mlxlmStatus}</h3>
              {!canManageLocalAiRuntime ? (
                <p className="settings-description" role="status">
                  {t("settings.general.mlxLmStatusUnavailable")}
                </p>
              ) : hfStatus === null ? (
                <p className="settings-description">{localAiCopy.checkingMlxlmInstallation}</p>
              ) : !hfStatus.isAppleSilicon ? (
                <p
                  className="settings-description"
                  style={{ color: "var(--color-warning, #d97706)" }}
                >
                  {t("settings.general.mlxLmRequiresAppleSilicon")}
                </p>
              ) : hfStatus.mlxInstalled === "ok" ? (
                <p
                  className="settings-description"
                  style={{ color: "var(--color-success, #16a34a)" }}
                >
                  {t("settings.general.mlxLmReady")}
                </p>
              ) : (
                <div>
                  <p
                    className="settings-description"
                    style={{ color: "var(--color-warning, #d97706)" }}
                  >
                    {hfStatus.mlxMessage || t("settings.general.mlxLmNotInstalled")}
                  </p>
                  <code
                    style={{
                      display: "block",
                      marginTop: "8px",
                      padding: "8px 10px",
                      borderRadius: "6px",
                      background: "var(--color-bg-secondary, rgba(0,0,0,0.1))",
                      fontSize: "12px",
                    }}
                  >
                    pip install mlx-lm
                  </code>
                </div>
              )}
              <p className="settings-hint">{t("settings.general.mlxLmNoApiKey")}</p>
            </div>

            <div className="settings-section">
              <h3>{localAiCopy.recommendedMlxModels}</h3>
              <p className="settings-description">{t("settings.general.mlxChooseModelHint")}</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                {[
                  {
                    label: "Qwen3 8B · ~5 GB",
                    model: "mlx-community/Qwen3-8B-4bit",
                  },
                  {
                    label: "Qwen3 14B · ~9 GB",
                    model: "mlx-community/Qwen3-14B-4bit",
                  },
                  {
                    label: "Qwen3.6 35B A3B · ~21 GB",
                    model: "mlx-community/Qwen3.6-35B-A3B-4bit-DWQ",
                  },
                ].map(({ label, model }) => (
                  <button
                    key={model}
                    type="button"
                    className={`button-small button-secondary ${selectedCustomConfig.model === model ? "is-selected" : ""}`}
                    aria-pressed={selectedCustomConfig.model === model}
                    onClick={() => updateCustomProvider("mlx", { model })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="settings-section">
              <h3>{localAiCopy.serverControl}</h3>
              <p className="settings-description">
                {renderRichTemplate(t("settings.general.mlxServerDescription"), {
                  url: <code>http://localhost:8080/v1</code>,
                })}
              </p>
              {window.coworkBrowserHost === true && !canManageLocalAiRuntime && (
                <p className="settings-description" role="status">
                  {t("settings.general.serverControlsUnavailable")}
                </p>
              )}
              <div
                style={{
                  marginBottom: "10px",
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                }}
              >
                <span
                  style={{
                    width: "10px",
                    height: "10px",
                    borderRadius: "50%",
                    background: hfServerStatus?.serverRunning
                      ? "var(--color-success, #16a34a)"
                      : hfServerStatus?.processAlive
                        ? "var(--color-warning, #d97706)"
                        : "var(--color-text-muted, #888)",
                    flexShrink: 0,
                  }}
                />
                <span className="settings-description" style={{ margin: 0 }}>
                  {!canManageLocalAiRuntime
                    ? t("settings.general.localServerStatusUnavailable")
                    : hfServerStatus?.serverRunning
                      ? hfServerStatus.models?.length
                        ? t("settings.general.serverRunningWithModel", {
                            model: hfServerStatus.models[0],
                          })
                        : t("settings.general.serverRunning")
                      : hfServerStatus?.processAlive
                        ? commonCopy.startingDownloading
                        : t("settings.general.serverNotRunning")}
                </span>
              </div>
              <div style={{ display: "flex", gap: "8px" }}>
                <button
                  type="button"
                  className="button-small button-primary"
                  onClick={handleMlxStartServer}
                  disabled={
                    !canManageLocalAiRuntime ||
                    startingServer ||
                    !mlxRuntimeReady ||
                    hfServerStatus?.serverRunning
                  }
                >
                  {startingServer ? localAiCopy.starting : commonCopy.startMlxServer}
                </button>
                <button
                  type="button"
                  className="button-small button-secondary"
                  onClick={handleMlxStopServer}
                  disabled={
                    !canManageLocalAiRuntime || stoppingServer || !hfServerStatus?.processAlive
                  }
                >
                  {stoppingServer ? localAiCopy.stopping : localAiCopy.stopServer}
                </button>
              </div>
              {serverLog && !hfServerStatus?.serverRunning && (
                <pre
                  style={{
                    marginTop: "10px",
                    padding: "8px 10px",
                    maxHeight: "160px",
                    overflow: "auto",
                    borderRadius: "6px",
                    background: "var(--color-bg-secondary, rgba(0,0,0,0.06))",
                    color:
                      serverLog.state === "error"
                        ? "var(--color-error, #dc2626)"
                        : "var(--color-text-secondary, #666)",
                    fontSize: "10px",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                  }}
                >
                  {serverLog.lines.join("\n")}
                </pre>
              )}
            </div>
          </>
        )}

        {settings.providerType === "bedrock" && (
          <>
            <div className="settings-section">
              <h3>{awsCopy.region}</h3>
              <select
                className="settings-select"
                value={awsRegion}
                onChange={(e) => setAwsRegion(e.target.value)}
              >
                <option value="us-east-1">{t("settings.general.regionUsEastNVirginia")}</option>
                <option value="us-west-2">{t("settings.general.regionUsWestOregon")}</option>
                <option value="eu-west-1">{t("settings.general.regionEuIreland")}</option>
                <option value="eu-central-1">{t("settings.general.regionEuFrankfurt")}</option>
                <option value="ap-northeast-1">{t("settings.general.regionApTokyo")}</option>
                <option value="ap-southeast-1">{t("settings.general.regionApSingapore")}</option>
                <option value="ap-southeast-2">{t("settings.general.regionApSydney")}</option>
              </select>
            </div>

            <div className="settings-section">
              <h3>{awsCopy.credentials}</h3>

              <label className="settings-checkbox">
                <input
                  type="checkbox"
                  checked={useDefaultCredentials}
                  onChange={(e) => setUseDefaultCredentials(e.target.checked)}
                />
                <span>{awsCopy.useDefaultCredentialChain}</span>
              </label>

              {useDefaultCredentials ? (
                <div className="settings-subsection">
                  <p className="settings-description">{awsCopy.credentialsDescription}</p>
                  <input
                    type="text"
                    className="settings-input"
                    placeholder={awsCopy.profilePlaceholder}
                    value={awsProfile}
                    onChange={(e) => setAwsProfile(e.target.value)}
                  />
                </div>
              ) : (
                <div className="settings-subsection">
                  <input
                    type="text"
                    className="settings-input"
                    placeholder={awsCopy.accessKeyIdPlaceholder}
                    value={awsAccessKeyId}
                    onChange={(e) => setAwsAccessKeyId(e.target.value)}
                  />
                  <input
                    type={secretFieldInputType(awsSecretAccessKey)}
                    className="settings-input"
                    placeholder={awsCopy.secretAccessKeyPlaceholder}
                    value={awsSecretAccessKey}
                    onChange={(e) => setAwsSecretAccessKey(e.target.value)}
                  />
                </div>
              )}
            </div>

            <div className="settings-section">
              <h3>{commonCopy.model}</h3>
              <p className="settings-description">
                {t("settings.general.bedrockSelectClaude")}{" "}
                <button
                  className="button-small button-secondary"
                  onClick={loadBedrockModels}
                  disabled={loadingBedrockModels}
                  style={{ marginLeft: "8px" }}
                >
                  {loadingBedrockModels ? commonCopy.loadingShort : commonCopy.refreshModels}
                </button>
              </p>
              {bedrockModels.length > 0 ? (
                <SearchableSelect
                  options={bedrockModels.map((model) => ({
                    value: model.id,
                    label: model.name,
                    description: model.description,
                  }))}
                  value={bedrockModel}
                  onChange={setBedrockModel}
                  placeholder={moaCopy.selectModelPlaceholder}
                />
              ) : (
                <select
                  className="settings-select"
                  value={settings.modelKey}
                  onChange={(e) => setSettings({ ...settings, modelKey: e.target.value })}
                >
                  {models.map((model) => (
                    <option key={model.key} value={model.key}>
                      {model.displayName}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </>
        )}

        {settings.providerType === "ollama" && (
          <>
            <div className="settings-section" lang={language}>
              <h3>{llmCopy.ollamaServerUrlHeading}</h3>
              <p className="settings-description">{llmCopy.ollamaServerDescription}</p>
              <div className="settings-input-group">
                <input
                  type="text"
                  className="settings-input"
                  placeholder="http://localhost:11434"
                  value={ollamaBaseUrl}
                  onChange={(e) => setOllamaBaseUrl(e.target.value)}
                />
                <button
                  className="button-small button-secondary"
                  onClick={() => loadOllamaModels(ollamaBaseUrl)}
                  disabled={loadingOllamaModels}
                >
                  {loadingOllamaModels ? llmCopy.loadingModels : llmCopy.refreshModels}
                </button>
              </div>
            </div>

            <div className="settings-section" lang={language}>
              <h3>{commonCopy.model}</h3>
              <p className="settings-description">{llmCopy.ollamaModelDescription}</p>
              {ollamaModels.length > 0 ? (
                <SearchableSelect
                  options={ollamaModels.map((model) => ({
                    value: model.name,
                    label: model.name,
                    description: formatBytes(model.size),
                  }))}
                  value={ollamaModel}
                  onChange={setOllamaModel}
                  placeholder={llmCopy.selectModel}
                />
              ) : (
                <input
                  type="text"
                  className="settings-input"
                  placeholder="llama3.2"
                  value={ollamaModel}
                  onChange={(e) => setOllamaModel(e.target.value)}
                />
              )}
              <p className="settings-hint" lang={language}>
                {llmCopy.ollamaNoModelsLead} <code>ollama pull llama3.2</code>{" "}
                {llmCopy.ollamaNoModelsRemainder}
              </p>
            </div>

            <div className="settings-section" lang={language}>
              <h3>{llmCopy.optionalApiKeyHeading}</h3>
              <p className="settings-description">{llmCopy.optionalApiKeyDescription}</p>
              <input
                type={secretFieldInputType(ollamaApiKey)}
                className="settings-input"
                placeholder={llmCopy.optionalApiKeyPlaceholder}
                value={ollamaApiKey}
                onChange={(e) => setOllamaApiKey(e.target.value)}
              />
            </div>
          </>
        )}

        <div className="settings-section profile-routing-section">
          <h3>{routingCopy.profileBasedRouting}</h3>
          <p className="settings-description">{routingCopy.profileBasedRoutingDescription}</p>
          <label className="settings-checkbox profile-routing-enable">
            <input
              type="checkbox"
              checked={routingEnabled}
              onChange={(e) => {
                const enabled = e.target.checked;
                const fallbackModel = providerPrimaryModel || strongRoutingModel || "";
                setProviderRoutingConfig(currentProviderType, {
                  profileRoutingEnabled: enabled,
                  ...(enabled
                    ? {
                        strongModelKey: strongRoutingModel || fallbackModel || undefined,
                        cheapModelKey: cheapRoutingModel || fallbackModel || undefined,
                      }
                    : {}),
                  preferStrongForVerification:
                    typeof providerRouting.preferStrongForVerification === "boolean"
                      ? providerRouting.preferStrongForVerification
                      : true,
                });
              }}
            />
            <span>{routingCopy.enableProfileBasedRouting}</span>
          </label>

          {routingEnabled && (
            <div className="profile-routing-content">
              <div className="profile-routing-models">
                <div className="settings-subsection">
                  <h4>{routingCopy.strongPlanningModel}</h4>
                  <select
                    className="settings-select"
                    value={strongRoutingModel || ""}
                    onChange={(e) =>
                      setProviderRoutingConfig(currentProviderType, {
                        strongModelKey: e.target.value || undefined,
                      })
                    }
                  >
                    {routingModelOptions.map((model) => (
                      <option key={model.key} value={model.key}>
                        {model.displayName}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="settings-subsection">
                  <h4>{routingCopy.cheapExecutionModel}</h4>
                  <select
                    className="settings-select"
                    value={cheapRoutingModel || ""}
                    onChange={(e) =>
                      setProviderRoutingConfig(currentProviderType, {
                        cheapModelKey: e.target.value || undefined,
                      })
                    }
                  >
                    {routingModelOptions.map((model) => (
                      <option key={model.key} value={model.key}>
                        {model.displayName}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="settings-subsection">
                  <h4>{routingCopy.automatedTasksModel}</h4>
                  <p className="settings-hint">{t("settings.general.routingAutomatedModelHint")}</p>
                  <select
                    className="settings-select"
                    value={automatedTaskRoutingModel}
                    onChange={(e) =>
                      setProviderRoutingConfig(currentProviderType, {
                        automatedTaskModelKey: e.target.value || undefined,
                      })
                    }
                  >
                    <option value="">{routingCopy.cheapExecutionModel}</option>
                    {routingModelOptions.map((model) => (
                      <option key={model.key} value={model.key}>
                        {model.displayName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="settings-subsection profile-routing-sync">
                <button
                  className="button-small button-secondary"
                  type="button"
                  onClick={() =>
                    setProviderRoutingConfig(currentProviderType, {
                      strongModelKey: strongRoutingModel || providerPrimaryModel || undefined,
                      cheapModelKey: strongRoutingModel || providerPrimaryModel || undefined,
                    })
                  }
                >
                  {t("settings.general.routingUseSameModel")}
                </button>
              </div>

              <label className="settings-checkbox profile-routing-prefer">
                <input
                  type="checkbox"
                  checked={providerRouting.preferStrongForVerification !== false}
                  onChange={(e) =>
                    setProviderRoutingConfig(currentProviderType, {
                      preferStrongForVerification: e.target.checked,
                    })
                  }
                />
                <span>{routingCopy.preferStrongForVerification}</span>
              </label>

              {routingModelsIdentical && (
                <p className="settings-hint">{t("settings.general.routingModelsIdentical")}</p>
              )}

              <div className="settings-subsection routing-runtime-panel">
                <div className="routing-runtime-header">
                  <h4>{routingCopy.liveRouting}</h4>
                  <button
                    className="button-small button-secondary"
                    type="button"
                    onClick={() =>
                      void window.electronAPI
                        ?.getLLMRoutingStatus?.()
                        .then((state) => setRoutingRuntime(state))
                        .catch((error) => {
                          console.error("Failed to refresh routing status:", error);
                        })
                    }
                  >
                    {t("settings.general.routingRefresh")}
                  </button>
                </div>
                {routingRuntime ? (
                  <>
                    <div className="routing-runtime-grid">
                      <div className="routing-runtime-item">
                        <span>{routingCopy.activeProvider}</span>
                        <strong>{routingRuntime.activeProvider}</strong>
                      </div>
                      <div className="routing-runtime-item">
                        <span>{routingCopy.activeModel}</span>
                        <strong>{routingRuntime.activeModel}</strong>
                      </div>
                      <div className="routing-runtime-item">
                        <span>{routingCopy.routeReason}</span>
                        <strong>{routingRuntime.routeReason.replace("_", " ")}</strong>
                      </div>
                      <div className="routing-runtime-item">
                        <span>{routingCopy.fallbackModel}</span>
                        <strong>
                          {routingRuntime.fallbackOccurred
                            ? t("settings.general.routingUsed")
                            : t("settings.general.routingNotUsed")}
                        </strong>
                      </div>
                    </div>
                    <p className="settings-hint">
                      {t("settings.general.routingCurrentProviderModel")}{" "}
                      {routingRuntime.currentProvider} / {routingRuntime.currentModel}
                      {routingRuntime.manualOverride
                        ? t("settings.general.routingManualOverride")
                        : t("settings.general.routingAutomatic")}
                    </p>
                    {routingRuntime.fallbackChain.length > 0 && (
                      <ul className="routing-runtime-fallbacks">
                        {routingRuntime.fallbackChain.map((step, index) => (
                          <li key={`${step.providerType}:${step.modelKey}:${index}`}>
                            <strong>{step.providerType}</strong> / {step.modelKey} - {step.reason}
                            {step.success
                              ? t("settings.general.routingStepSuccess")
                              : t("settings.general.routingStepFailed")}
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                ) : (
                  <p className="settings-hint">{t("settings.general.routingNoSnapshot")}</p>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="settings-section">
          <h3>{routingCopy.providerFailover}</h3>
          <p className="settings-description">
            {t("settings.general.routingFailoverIntro", { provider: currentProviderLabel })}
          </p>

          <div className="settings-subsection" style={{ marginBottom: "12px" }}>
            <label className="settings-label">{routingCopy.retryPrimaryAfter}</label>
            <input
              className="settings-input"
              type="number"
              min={0}
              max={3600}
              step={1}
              value={providerFailover.failoverPrimaryRetryCooldownSeconds ?? ""}
              placeholder={routingCopy.retryPrimaryAfterPlaceholder}
              onChange={(e) =>
                setProviderRoutingConfig(currentProviderType, {
                  failoverPrimaryRetryCooldownSeconds:
                    e.target.value.trim().length === 0
                      ? undefined
                      : Math.max(0, Math.min(3600, Math.floor(Number(e.target.value) || 0))),
                })
              }
            />
            <p className="settings-hint">{t("settings.general.routingRetryCooldownHint")}</p>
          </div>

          {currentFailoverProviders.length > 0 ? (
            <div className="settings-subsection">
              {currentFailoverProviders.map((entry, index) => (
                <div
                  key={`${entry.providerType}:${index}`}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "minmax(180px, 220px) minmax(240px, 1fr) auto",
                    gap: "12px",
                    alignItems: "end",
                    marginBottom: "12px",
                  }}
                >
                  <div>
                    <label className="settings-label">
                      {t("settings.general.routingBackupProviderNumbered", { index: index + 1 })}
                    </label>
                    <select
                      className="settings-select"
                      value={entry.providerType}
                      onChange={(e) => {
                        const nextProvider = e.target.value as LLMProviderType;
                        void loadProviderModelsForType(nextProvider);
                        updateCurrentFailoverProviders((prev) =>
                          prev.map((candidate, candidateIndex) =>
                            candidateIndex === index
                              ? {
                                  providerType: nextProvider,
                                  modelKey: getProviderPrimaryModel(nextProvider) || undefined,
                                }
                              : candidate,
                          ),
                        );
                      }}
                    >
                      {configuredFallbackProviderOptions.map((provider) => (
                        <option key={provider.type} value={provider.type}>
                          {provider.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="settings-label">{routingCopy.fallbackModel}</label>
                    <SearchableSelect
                      options={[
                        { value: "", label: t("settings.general.routingUseProviderDefault") },
                        ...getFailoverModelOptions(entry.providerType, entry.modelKey),
                      ]}
                      value={entry.modelKey || ""}
                      onChange={(value) =>
                        updateCurrentFailoverProviders((prev) =>
                          prev.map((candidate, candidateIndex) =>
                            candidateIndex === index
                              ? {
                                  ...candidate,
                                  modelKey: value.trim() || undefined,
                                }
                              : candidate,
                          ),
                        )
                      }
                      placeholder={routingCopy.useProviderDefault}
                      allowCustomValue
                    />
                  </div>

                  <div
                    style={{
                      display: "flex",
                      gap: "8px",
                      justifyContent: "flex-end",
                      flexWrap: "wrap",
                    }}
                  >
                    <button
                      className="button-small button-secondary"
                      type="button"
                      onClick={() =>
                        updateCurrentFailoverProviders((prev) => {
                          if (index === 0) return prev;
                          const next = [...prev];
                          [next[index - 1], next[index]] = [next[index], next[index - 1]];
                          return next;
                        })
                      }
                      disabled={index === 0}
                    >
                      {t("settings.general.routingUp")}
                    </button>
                    <button
                      className="button-small button-secondary"
                      type="button"
                      onClick={() =>
                        updateCurrentFailoverProviders((prev) => {
                          if (index >= prev.length - 1) return prev;
                          const next = [...prev];
                          [next[index], next[index + 1]] = [next[index + 1], next[index]];
                          return next;
                        })
                      }
                      disabled={index >= currentFailoverProviders.length - 1}
                    >
                      {t("settings.general.routingDown")}
                    </button>
                    <button
                      className="button-small button-secondary"
                      type="button"
                      onClick={() =>
                        updateCurrentFailoverProviders((prev) =>
                          prev.filter((_, candidateIndex) => candidateIndex !== index),
                        )
                      }
                    >
                      {t("settings.general.routingRemove")}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="settings-hint">
              {t("settings.general.routingNoBackups", { provider: currentProviderLabel })}
            </p>
          )}

          <div className="settings-subsection">
            <button
              className="button-small button-secondary"
              type="button"
              onClick={() => {
                const usedProviders = new Set(
                  currentFailoverProviders.map((entry) => entry.providerType),
                );
                const nextProvider =
                  configuredFallbackProviderOptions.find(
                    (provider) =>
                      provider.type !== currentProviderType && !usedProviders.has(provider.type),
                  ) ||
                  configuredFallbackProviderOptions.find(
                    (provider) => provider.type !== currentProviderType,
                  );
                if (!nextProvider) {
                  return;
                }
                void loadProviderModelsForType(nextProvider.type);
                updateCurrentFailoverProviders((prev) => [
                  ...prev,
                  {
                    providerType: nextProvider.type,
                    modelKey: getProviderPrimaryModel(nextProvider.type) || undefined,
                  },
                ]);
              }}
              title={
                currentFailoverProviders.length >= 5
                  ? t("settings.general.routingMaxBackupsTitle")
                  : configuredFallbackProviderOptions.some(
                        (provider) => provider.type !== currentProviderType,
                      )
                    ? undefined
                    : t("settings.general.routingConfigureAnotherTitle")
              }
              disabled={
                configuredFallbackProviderOptions.filter(
                  (provider) => provider.type !== currentProviderType,
                ).length === 0 || currentFailoverProviders.length >= 5
              }
            >
              {t("settings.general.routingAddBackup")}
            </button>
            <p className="settings-hint">{t("settings.general.routingBackupsOrderHint")}</p>
          </div>
        </div>

        {testResult && (
          <div
            className={`test-result ${testResult.success ? "success" : "error"}`}
            lang={testResult.success || !testResult.error ? language : "en"}
          >
            {testResult.success ? (
              <>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M22 11.08V12a10 10 0 11-5.93-9.14" />
                  <path d="M22 4L12 14.01l-3-3" />
                </svg>
                {commonCopy.connectionSuccessful}
              </>
            ) : (
              <>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <circle cx="12" cy="12" r="10" />
                  <line x1="15" y1="9" x2="9" y2="15" />
                  <line x1="9" y1="9" x2="15" y2="15" />
                </svg>
                <span title={testResult.error}>
                  {(() => {
                    const error = testResult.error || commonCopy.connectionFailed;
                    // Extract meaningful part before JSON details
                    const jsonStart = error.indexOf(" [{");
                    const truncated = jsonStart > 0 ? error.slice(0, jsonStart) : error;
                    return truncated.length > 200 ? truncated.slice(0, 200) + "..." : truncated;
                  })()}
                </span>
              </>
            )}
          </div>
        )}

        <div className="settings-section" style={{ marginTop: "16px" }} lang={language}>
          <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
            <input
              type="checkbox"
              checked={settings.modelMetadataAutoRefresh === true}
              onChange={(event) => {
                const enabled = event.target.checked;
                setSettings((prev) => ({ ...prev, modelMetadataAutoRefresh: enabled }));
              }}
            />
            {llmCopy.metadataAutoRefresh}
          </label>
          <p className="settings-hint">{llmCopy.metadataAutoRefreshHint}</p>
        </div>

        {renderModelSettingsActions({ includeProviderActions: true })}
      </div>
    </div>
  );
  return (
    <div className="settings-page">
      <div className="settings-page-layout">
        <SettingsSidebar
          activeTab={activeTab}
          isMacPlatform={isMacPlatform}
          onSelect={handleSidebarItemSelect}
        />

        <div className="settings-content-card">
          <div className="settings-content">
            <Suspense
              fallback={
                <div className="settings-loading" lang={language}>
                  {commonCopy.loading}
                </div>
              }
            >
              {window.coworkBrowserHost === true &&
              (!BROWSER_SETTINGS_METHODS[activeTab] ||
                !hasHostMethods(...BROWSER_SETTINGS_METHODS[activeTab]!)) ? (
                <section className="settings-section" role="status" lang={language}>
                  <h2>{commonCopy.unavailableHeading}</h2>
                  <p className="settings-description">{commonCopy.unavailableDescription}</p>
                </section>
              ) : activeTab === "appearance" ? (
                <AppearanceSettings
                  themeMode={themeMode}
                  visualTheme={visualTheme}
                  accentColor={accentColor}
                  transparencyEffectsEnabled={transparencyEffectsEnabled}
                  onThemeChange={onThemeChange}
                  onVisualThemeChange={onVisualThemeChange}
                  onAccentChange={onAccentChange}
                  onTransparencyEffectsEnabledChange={onTransparencyEffectsEnabledChange}
                  uiDensity={uiDensity}
                  onUiDensityChange={onUiDensityChange}
                  typography={typography}
                  onTypographyChange={onTypographyChange}
                  commandOutputStyle={commandOutputStyle}
                  onCommandOutputStyleChange={onCommandOutputStyleChange}
                  devRunLoggingEnabled={devRunLoggingEnabled}
                  onDevRunLoggingEnabledChange={onDevRunLoggingEnabledChange}
                  homeResearchVaultEnabled={homeResearchVaultEnabled}
                  homeNextActionsEnabled={homeNextActionsEnabled}
                  onHomeResearchVaultEnabledChange={onHomeResearchVaultEnabledChange}
                  onHomeNextActionsEnabledChange={onHomeNextActionsEnabledChange}
                  todayFeedEnabled={todayFeedEnabled}
                  onTodayFeedEnabledChange={onTodayFeedEnabledChange}
                  costReceiptEnabled={costReceiptEnabled}
                  onCostReceiptEnabledChange={onCostReceiptEnabledChange}
                  subAgentStatsEnabled={subAgentStatsEnabled}
                  onSubAgentStatsEnabledChange={onSubAgentStatsEnabledChange}
                  autoOpenTurnOutput={autoOpenTurnOutput}
                  onAutoOpenTurnOutputChange={onAutoOpenTurnOutputChange}
                  runningSendMode={runningSendMode}
                  onRunningSendModeChange={onRunningSendModeChange}
                  onShowOnboarding={onShowOnboarding}
                  onboardingCompletedAt={onboardingCompletedAt}
                />
              ) : activeTab === "personality" ? (
                <PersonalitySettings
                  onSettingsChanged={onSettingsChanged}
                  onOpenMemoryHub={() => setActiveTab("memory")}
                />
              ) : activeTab === "system" ? (
                <div className="settings-combined-panel system-security-panel">
                  <div className="system-security-panel-header" lang={language}>
                    <h2>{systemSecurityCopy.heading}</h2>
                    <p className="settings-description">{systemSecurityCopy.description}</p>
                  </div>
                  <SystemSettingsSection
                    className="system-security-section--profiles"
                    icon={<User {...S} />}
                    title={systemSecurityCopy.profiles}
                    description={systemSecurityCopy.profilesDescription}
                  >
                    <ProfileSettings />
                  </SystemSettingsSection>
                  <SystemSettingsSection
                    className="system-security-section--tray"
                    icon={<Monitor {...S} />}
                    title={
                      platform === "win32"
                        ? t("settings.system.tray.systemTray")
                        : platform === "darwin"
                          ? t("settings.system.tray.menuBar")
                          : systemSecurityCopy.tray
                    }
                    description={systemSecurityCopy.trayDescription}
                  >
                    <TraySettings />
                  </SystemSettingsSection>
                  <SystemSettingsSection
                    className="system-security-section--safety"
                    icon={<Shield {...S} />}
                    title={systemSecurityCopy.safetyLimits}
                    description={systemSecurityCopy.safetyLimitsDescription}
                  >
                    <GuardrailSettings />
                  </SystemSettingsSection>
                  <SystemSettingsSection
                    className="system-security-section--permissions"
                    icon={<ShieldCheckIcon {...S} />}
                    title={systemSecurityCopy.permissions}
                    description={systemSecurityCopy.permissionsDescription}
                  >
                    <PermissionSettingsPanel workspaceId={workspaceId} />
                  </SystemSettingsSection>
                  <SystemSettingsSection
                    icon={<Trash2 {...S} />}
                    title="File deletion"
                    description="Choose whether the agent may delete, move, and replace files in this workspace."
                  >
                    <WorkspaceFileDeletionSettings workspaceId={workspaceId} />
                  </SystemSettingsSection>
                  <SystemSettingsSection
                    className="system-security-section--password-managers"
                    icon={<KeyRound {...S} />}
                    title={systemSecurityCopy.passwordManagers}
                    description={systemSecurityCopy.passwordManagersDescription}
                  >
                    <PasswordManagersSettings />
                  </SystemSettingsSection>
                  <SystemSettingsSection
                    icon={<Shield {...S} />}
                    title={systemSecurityCopy.spaceSandbox}
                    description={systemSecurityCopy.spaceSandboxDescription}
                  >
                    <SpaceSandboxSettings workspaceId={workspaceId} />
                  </SystemSettingsSection>
                  <SystemSettingsSection
                    className="system-security-section--admin"
                    icon={<Building2 {...S} />}
                    title={systemSecurityCopy.adminPolicies}
                    description={systemSecurityCopy.adminPoliciesDescription}
                  >
                    <AdminPoliciesPanel />
                  </SystemSettingsSection>
                  <SystemSettingsSection
                    className="system-security-section--agent-security"
                    icon={<ShieldCheckIcon {...S} />}
                    title={systemSecurityCopy.agentSecurity}
                    description={systemSecurityCopy.agentSecurityDescription}
                  >
                    <AgentSecurityPanel />
                  </SystemSettingsSection>
                  <SystemSettingsSection
                    icon={<ShieldCheckIcon {...S} />}
                    title={systemSecurityCopy.lifecycleHooks}
                    description={systemSecurityCopy.lifecycleHooksDescription}
                  >
                    <LifecycleHooksPanel />
                  </SystemSettingsSection>
                </div>
              ) : activeTab === "voice" ? (
                <VoiceSettings />
              ) : activeTab === "telegram" ? (
                <TelegramSettings />
              ) : activeTab === "slack" ? (
                <SlackSettings />
              ) : activeTab === "whatsapp" ? (
                <WhatsAppSettings />
              ) : activeTab === "morechannels" || activeTab === "teams" ? (
                (() => {
                  const effectiveSecondary =
                    activeTab === "teams" ? activeTab : activeSecondaryChannel;
                  return (
                    <div className="more-channels-panel">
                      <div className="more-channels-header" lang={language}>
                        <h2>{t("settings.navigation.tabs.morechannels")}</h2>
                        <p className="settings-description">
                          {t("settings.channels.panel.description")}
                        </p>
                      </div>
                      <div className="more-channels-tabs">
                        {secondaryChannelItems.map((item) => (
                          <button
                            key={item.key}
                            className={`more-channels-tab ${effectiveSecondary === item.key ? "active" : ""}`}
                            onClick={() => {
                              setActiveTab("morechannels");
                              setActiveSecondaryChannel(item.key);
                            }}
                          >
                            {item.icon}
                            <span>{item.label}</span>
                          </button>
                        ))}
                      </div>
                      <div className="more-channels-content">
                        {effectiveSecondary === "teams" && <TeamsSettings />}
                        {effectiveSecondary === "discord" && <DiscordSettings />}
                        {effectiveSecondary === "imessage" && <ImessageSettings />}
                        {effectiveSecondary === "signal" && <SignalSettings />}
                        {effectiveSecondary === "mattermost" && <MattermostSettings />}
                        {effectiveSecondary === "matrix" && <MatrixSettings />}
                        {effectiveSecondary === "line" && <LineSettings />}
                        {effectiveSecondary === "bluebubbles" && <BlueBubblesSettings />}
                        {effectiveSecondary === "email" && <EmailSettings />}
                        {effectiveSecondary === "googlechat" && <GoogleChatSettings />}
                        {effectiveSecondary === "feishu" && <FeishuSettings />}
                        {effectiveSecondary === "wecom" && <WeComSettings />}
                        {effectiveSecondary === "whatsapp_cloud" && <WhatsAppCloudSettings />}
                        {effectiveSecondary === "twilio_sms" && <TwilioSmsSettings />}
                      </div>
                    </div>
                  );
                })()
              ) : activeTab === "jev" ? (
                <div className="more-channels-panel" lang={language}>
                  <div className="more-channels-header">
                    <h2>{aiCopy.jev.heading}</h2>
                    <p className="settings-description">{aiCopy.jev.description}</p>
                  </div>
                  <div className="more-channels-content">{renderJevSettingsSection()}</div>
                </div>
              ) : activeTab === "aimodels" ? (
                <div className="more-channels-panel">
                  <div className="more-channels-header" lang={language}>
                    <h2>{aiCopy.aiModels.heading}</h2>
                    <p className="settings-description">{aiCopy.aiModels.description}</p>
                  </div>
                  <div className="more-channels-tabs" lang={language}>
                    <button
                      className={`more-channels-tab ${activeAIModelsSubTab === "llm" ? "active" : ""}`}
                      onClick={() => setActiveAIModelsSubTab("llm")}
                    >
                      <Layers {...S} />
                      <span>{aiCopy.aiModels.subTabs.llm}</span>
                    </button>
                    <button
                      className={`more-channels-tab ${activeAIModelsSubTab === "claude" ? "active" : ""}`}
                      onClick={() => setActiveAIModelsSubTab("claude")}
                    >
                      <LLMProviderIcon provider="claude-code" />
                      <span>Claude Code</span>
                    </button>
                    <button
                      className={`more-channels-tab ${activeAIModelsSubTab === "agents" ? "active" : ""}`}
                      onClick={() => setActiveAIModelsSubTab("agents")}
                    >
                      <Bot {...S} />
                      <span>Agents</span>
                    </button>
                    <button
                      className={`more-channels-tab ${activeAIModelsSubTab === "image" ? "active" : ""}`}
                      onClick={() => setActiveAIModelsSubTab("image")}
                    >
                      <ImageIcon {...S} />
                      <span>{aiCopy.aiModels.subTabs.image}</span>
                    </button>
                    <button
                      className={`more-channels-tab ${activeAIModelsSubTab === "video" ? "active" : ""}`}
                      onClick={() => setActiveAIModelsSubTab("video")}
                    >
                      <Film {...S} />
                      <span>{aiCopy.aiModels.subTabs.video}</span>
                    </button>
                    <button
                      className={`more-channels-tab ${activeAIModelsSubTab === "search" ? "active" : ""}`}
                      onClick={() => setActiveAIModelsSubTab("search")}
                    >
                      <Search {...S} />
                      <span>{aiCopy.aiModels.subTabs.search}</span>
                    </button>
                  </div>
                  <div className="more-channels-content">
                    {activeAIModelsSubTab === "llm" && renderLLMPanel()}
                    {activeAIModelsSubTab === "claude" && <ClaudeCodeSettings />}
                    {activeAIModelsSubTab === "agents" && <ConnectedAgentsSettings />}
                    {activeAIModelsSubTab === "image" &&
                      (window.coworkBrowserHost &&
                      !hasHostMethods("getImageSettings", "saveImageSettings") ? (
                        <p role="status" lang={language}>
                          {aiCopy.aiModels.unavailableImage}
                        </p>
                      ) : (
                        renderImagePanel()
                      ))}
                    {activeAIModelsSubTab === "video" &&
                      (window.coworkBrowserHost &&
                      !hasHostMethods("getVideoSettings", "saveVideoSettings") ? (
                        <p role="status" lang={language}>
                          {t("settings.video.unavailableHost")}
                        </p>
                      ) : (
                        renderVideoPanel()
                      ))}
                    {activeAIModelsSubTab === "search" &&
                      (window.coworkBrowserHost &&
                      !hasHostMethods("getSearchSettings", "saveSearchSettings") ? (
                        <p role="status" lang={language}>
                          {t("settings.search.unavailableHost")}
                        </p>
                      ) : (
                        <SearchSettings />
                      ))}
                  </div>
                </div>
              ) : activeTab === "updates" ? (
                <UpdateSettings />
              ) : activeTab === "automations" ? (
                <div className="more-channels-panel">
                  <div className="more-channels-header">
                    <h2>{channelsCopy.automations}</h2>
                    <p className="settings-description">
                      {t("settings.general.automationsDescription")}
                    </p>
                  </div>
                  <AutomationSubtabNavigation
                    activeTab={activeAutomationsSubTab}
                    isBrowserHost={window.coworkBrowserHost === true}
                    hasMethods={hasHostMethods}
                    onSelect={setActiveAutomationsSubTab}
                  />
                  <div className="more-channels-content">
                    {activeAutomationsSubTab === "routines" && (
                      <RoutineSettingsPanel
                        onOpenTask={onOpenTask}
                        focusRoutineId={
                          focusAutomation?.owner === "routines" ? focusAutomation.id : undefined
                        }
                      />
                    )}
                    {activeAutomationsSubTab === "queue" && <QueueSettings />}
                    {activeAutomationsSubTab === "subconscious" && (
                      <SubconsciousSettingsPanel
                        initialWorkspaceId={workspaceId}
                        onOpenTask={onOpenTask}
                      />
                    )}
                    {activeAutomationsSubTab === "scheduled" && (
                      <ScheduledTasksSettings
                        onOpenTask={onOpenTask}
                        focusJobId={
                          focusAutomation?.owner === "scheduled" ? focusAutomation.id : undefined
                        }
                      />
                    )}
                    {activeAutomationsSubTab === "hooks" && (
                      <HooksSettings
                        focusHookId={
                          focusAutomation?.owner === "hooks" ? focusAutomation.id : undefined
                        }
                      />
                    )}
                    {activeAutomationsSubTab === "triggers" && (
                      <EventTriggersPanel
                        workspaceId={workspaceId}
                        focusTriggerId={
                          focusAutomation?.owner === "triggers" ? focusAutomation.id : undefined
                        }
                      />
                    )}
                  </div>
                </div>
              ) : activeTab === "addtools" ? (
                <AddToolsPanel
                  onNavigate={(route: AddToolsRoute, selection?: AddToolsSelection) => {
                    setAddToolsSelection(selection ?? null);
                    setActiveTab(route.tab);
                    if (route.tab === "skills") setActiveSkillsSubTab("store");
                    if (route.tab === "integrations") setActiveIntegrationsSubTab("connectors");
                    if (route.secondaryChannel) setActiveSecondaryChannel(route.secondaryChannel);
                  }}
                />
              ) : activeTab === "skills" ? (
                <div className="more-channels-panel">
                  <div className="more-channels-header">
                    <h2>{channelsCopy.skills}</h2>
                    <p className="settings-description">
                      {t("settings.general.skillsDescription")}
                    </p>
                  </div>
                  <div className="more-channels-tabs">
                    <button
                      className={`more-channels-tab ${activeSkillsSubTab === "custom" ? "active" : ""}`}
                      onClick={() => setActiveSkillsSubTab("custom")}
                      disabled={!hasHostMethods("listCustomSkills", "getCustomSkillSettings")}
                      title={
                        !hasHostMethods("listCustomSkills", "getCustomSkillSettings")
                          ? t("settings.general.skillsCustomUnavailableTitle")
                          : undefined
                      }
                    >
                      <Wrench {...S} />
                      <span>{channelsCopy.customSkills}</span>
                    </button>
                    <button
                      className={`more-channels-tab ${activeSkillsSubTab === "store" ? "active" : ""}`}
                      onClick={() => setActiveSkillsSubTab("store")}
                    >
                      <Store {...S} />
                      <span>{channelsCopy.skillStore}</span>
                    </button>
                  </div>
                  <div className="more-channels-content">
                    {activeSkillsSubTab === "custom" &&
                      (hasHostMethods("listCustomSkills", "getCustomSkillSettings") ? (
                        <SkillsSettings />
                      ) : (
                        <p className="settings-description">
                          {t("settings.general.skillsCustomUnavailable")}
                        </p>
                      ))}
                    {activeSkillsSubTab === "store" && (
                      <SkillHubBrowser
                        initialSelection={
                          addToolsSelection?.kind === "skill" ? addToolsSelection : undefined
                        }
                      />
                    )}
                  </div>
                </div>
              ) : activeTab === "integrations" ? (
                <div className="more-channels-panel">
                  <div className="more-channels-header">
                    <h2>{channelsCopy.integrations}</h2>
                    <p className="settings-description">
                      Git, connectors, GPU machines, and identity
                    </p>
                  </div>
                  <div className="more-channels-tabs">
                    <button
                      className={`more-channels-tab ${activeIntegrationsSubTab === "git" ? "active" : ""}`}
                      onClick={() => setActiveIntegrationsSubTab("git")}
                    >
                      <GitBranch {...S} />
                      <span>{channelsCopy.git}</span>
                    </button>
                    <button
                      className={`more-channels-tab ${activeIntegrationsSubTab === "connectors" ? "active" : ""}`}
                      onClick={() => setActiveIntegrationsSubTab("connectors")}
                    >
                      <LayoutGrid {...S} />
                      <span>{channelsCopy.connectors}</span>
                    </button>
                    <button
                      className={`more-channels-tab ${activeIntegrationsSubTab === "gpu" ? "active" : ""}`}
                      onClick={() => setActiveIntegrationsSubTab("gpu")}
                    >
                      <Monitor {...S} />
                      <span>GPU Machines</span>
                    </button>
                    <button
                      className={`more-channels-tab ${activeIntegrationsSubTab === "identity" ? "active" : ""}`}
                      onClick={() => setActiveIntegrationsSubTab("identity")}
                    >
                      <UsersRound {...S} />
                      <span>{channelsCopy.identity}</span>
                    </button>
                  </div>
                  <div className="more-channels-content">
                    {activeIntegrationsSubTab === "git" && <WorktreeSettings />}
                    {activeIntegrationsSubTab === "connectors" && (
                      <>
                        <ConnectorWritePause workspaceId={workspaceId} onOpenTask={onOpenTask} />
                        <ConnectorsSettings
                          onCreateTask={workspaceId ? onCreateTask : undefined}
                          initialSelection={
                            addToolsSelection?.kind === "native" ? addToolsSelection : undefined
                          }
                        />
                      </>
                    )}
                    {activeIntegrationsSubTab === "gpu" && <GpuMachineSettings />}
                    {activeIntegrationsSubTab === "identity" && (
                      <ContactIdentitySettings workspaceId={workspaceId} />
                    )}
                  </div>
                </div>
              ) : activeTab === "mcp" ? (
                <>
                  <ConnectorWritePause workspaceId={workspaceId} onOpenTask={onOpenTask} />
                  <MCPSettings
                    initialSelection={
                      addToolsSelection?.kind === "mcp" ? addToolsSelection : undefined
                    }
                  />
                </>
              ) : activeTab === "tools" ? (
                <div className="settings-tools-stack">
                  <BuiltinToolsSettings />
                  <ChronicleSettingsCard />
                  <ComputerUseSettings />
                </div>
              ) : activeTab === "browser" ? (
                <BrowserSettingsPanel workspaceId={workspaceId} />
              ) : activeTab === "access" ? (
                <div className="more-channels-panel">
                  <div className="more-channels-header">
                    <h2>{channelsCopy.access}</h2>
                    <p className="settings-description">{channelsCopy.accessDescription}</p>
                  </div>
                  <div className="more-channels-tabs">
                    <button
                      className={`more-channels-tab ${activeAccessSubTab === "controlplane" ? "active" : ""}`}
                      onClick={() => setActiveAccessSubTab("controlplane")}
                    >
                      <Monitor {...S} />
                      <span>{channelsCopy.remoteAccess}</span>
                    </button>
                    <button
                      className={`more-channels-tab ${activeAccessSubTab === "webaccess" ? "active" : ""}`}
                      onClick={() => setActiveAccessSubTab("webaccess")}
                    >
                      <Monitor {...S} />
                      <span>{channelsCopy.webAccess}</span>
                    </button>
                  </div>
                  <div className="more-channels-content">
                    {activeAccessSubTab === "controlplane" && <ControlPlaneSettings />}
                    {activeAccessSubTab === "webaccess" && <WebAccessSettingsPanel />}
                  </div>
                </div>
              ) : activeTab === "extensions" ? (
                <ExtensionsSettings />
              ) : activeTab === "memory" ? (
                <MemoryHubSettings
                  initialWorkspaceId={workspaceId}
                  openReviewRequest={memoryReviewRequest}
                  onSettingsChanged={onSettingsChanged}
                  onOpenTask={onOpenTask}
                  onOpenSettingsTab={(tab: MemorySettingsLinkTab) => setActiveTab(tab)}
                />
              ) : activeTab === "insights" ? (
                <UsageInsightsPanel workspaceId={workspaceId} onOpenTask={onOpenTask} />
              ) : activeTab === "storage" ? (
                <StorageSettingsPanel />
              ) : activeTab === "secrets" ? (
                <SecretsSettingsPanel />
              ) : activeTab === "import" ? (
                <AgentImportPanel workspaceId={workspaceId} />
              ) : activeTab === "pulse" ? (
                <PulseSettingsPanel />
              ) : activeTab === "suggestions" ? (
                <SuggestionsPanel workspaceId={workspaceId} onCreateTask={onCreateTask} />
              ) : activeTab === "traces" ? (
                <TaskTraceDebuggerPanel workspaceId={workspaceId} onOpenTask={onOpenTask} />
              ) : activeTab === "customize" ? (
                <CustomizePanel
                  initialSelection={
                    addToolsSelection?.kind === "pack" ? addToolsSelection : undefined
                  }
                  onNavigateToConnectors={() => {
                    setActiveTab("integrations");
                    setActiveIntegrationsSubTab("connectors");
                  }}
                  onNavigateToSkills={() => setActiveTab("skills")}
                  onCreateTask={onCreateTask}
                />
              ) : activeTab === "briefing" ? (
                <BriefingPanel workspaceId={workspaceId} />
              ) : loading ? (
                <div className="settings-loading" lang={language}>
                  {commonCopy.loading}
                </div>
              ) : (
                renderLLMPanel()
              )}
            </Suspense>
          </div>
        </div>
      </div>
    </div>
  );
}
