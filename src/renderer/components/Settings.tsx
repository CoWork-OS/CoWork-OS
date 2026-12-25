import { ConnectorWritePause } from "./ConnectorWritePause";
import type {
  BrowserProviderAuthApi,
  BrowserProviderSignIn,
} from "../../shared/host-api/provider-sign-in";
import { hasHostMethods } from "../host/browser-capabilities";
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
} from "../../shared/model-access";
import { getLlmModelReasoningEfforts } from "../../shared/llm-model-selection";
import { secretFieldInputType } from "../../shared/secret-references";
import { getLLMProviderIcon } from "./llm-provider-icons";
import { RetiredGroqModelNotice } from "./RetiredGroqModelNotice";
import { ipcErrorMessage } from "../utils/ipc-error-message";
import { providerBaseUrlProblem } from "../utils/provider-base-url";
import {
  buildClaudeCredentialInput,
  resolveOpenAIReasoningEffort,
  resolveOpenAITextVerbosity,
  resolveClaudeAuthMethod,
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

interface SettingsProps {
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
const OPENROUTER_PARETO_SCORE_ERROR =
  "Pareto minimum coding score must be a decimal number from 0 to 1.";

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
  placeholder = "Select...",
  className = "",
  allowCustomValue = false,
}: SearchableSelectProps) {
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
          {selectedOption ? selectedOption.label : value ? value : placeholder}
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
              placeholder="Search models..."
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
                  <span className="searchable-select-option-desc">Use custom model ID</span>
                </div>
              ) : (
                <div className="searchable-select-no-results">No models found</div>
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
  tab: SettingsTab;
  label: string;
  icon: ReactNode;
  macOnly?: boolean;
  group: string;
};

type SidebarSearchTarget = {
  tab?: SettingsTab;
  secondaryChannel?: SecondaryChannel;
  aiModelsSubTab?: "llm" | "image" | "video" | "search";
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
  addtools: [{ terms: ["add tools", "discover tools", "plugins", "connectors", "skills", "mcp"] }],
  appearance: [
    {
      terms: [
        "theme",
        "light mode",
        "dark mode",
        "accent color",
        "transparency effects",
        "ui density",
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
      ],
    },
  ],
  voice: [
    {
      terms: ["voice", "voice mode", "speech", "microphone", "audio", "live session", "realtime"],
    },
  ],
  aimodels: [
    {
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
      terms: [
        "image model",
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
      target: { tab: "aimodels", aiModelsSubTab: "image" },
    },
    {
      terms: [
        "video",
        "video model",
        "openai-compatible video",
        "kling",
        "vertex video",
        "video generation",
      ],
      target: { tab: "aimodels", aiModelsSubTab: "video" },
    },
    {
      terms: [
        "web search",
        "search provider",
        "search engine",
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
      terms: ["custom skills", "skills", "local skills"],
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
      ],
    },
  ],
  extensions: [{ terms: ["extensions", "browser extension", "extension"] }],
  insights: [{ terms: ["usage insights", "analytics", "metrics"] }],
  pulse: [
    {
      terms: [
        "cowork pulse",
        "pulse",
        "anonymous telemetry",
        "usage telemetry",
        "privacy analytics",
      ],
    },
  ],
  suggestions: [{ terms: ["suggestions", "recommendations"] }],
  traces: [{ terms: ["trace debugger", "traces", "sessions", "debugger"] }],
  updates: [{ terms: ["updates", "update", "release notes"] }],
};

const getSidebarItemLabel = (item: SidebarItem): string => item.label;

const normalizeSettingsSidebarSearchQuery = (value: string): string => value.trim().toLowerCase();

const matchesSettingsSidebarSearchQuery = (haystack: string, query: string): boolean => {
  const normalizedQuery = normalizeSettingsSidebarSearchQuery(query);
  if (!normalizedQuery) return true;
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  return tokens.every((token) => haystack.includes(token));
};

export const findSettingsSidebarSearchEntry = (
  entries: SidebarSearchEntry[],
  query: string,
  contextTerms: string[] = [],
): SidebarSearchEntry | undefined =>
  entries.find((entry) =>
    matchesSettingsSidebarSearchQuery(
      [...contextTerms, ...entry.terms].join(" ").toLowerCase(),
      query,
    ),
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
  const [sidebarSearch, setSidebarSearch] = useState("");
  const sidebarSearchRef = useRef<HTMLInputElement>(null);
  const deferredSidebarSearch = useDeferredValue(sidebarSearch);
  const hasSidebarSearch = sidebarSearch.trim().length > 0;

  const filteredSidebarItems = useMemo(() => {
    return settingsSidebarItems
      .filter((item) => !item.macOnly || isMacPlatform)
      .map((item) => {
        const entries: SidebarSearchEntry[] = [
          {
            terms: [getSidebarItemLabel(item), item.group],
            target: { tab: item.tab },
          },
          ...(sidebarSearchEntries[item.tab] ?? []),
        ];
        const matchedEntry = findSettingsSidebarSearchEntry(entries, deferredSidebarSearch, [
          getSidebarItemLabel(item),
          item.group,
        ]);
        return {
          item,
          matchedTarget: matchedEntry?.target,
          matches: Boolean(matchedEntry),
        };
      })
      .filter((entry) => entry.matches);
  }, [deferredSidebarSearch, isMacPlatform]);

  return (
    <div className="settings-sidebar">
      {/* Leaving Settings is the navbar's back button. */}
      <h1 className="settings-sidebar-title">Settings</h1>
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
          aria-label="Search settings"
          placeholder="Search settings..."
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
            aria-label="Clear search"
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
            (acc, { item, matchedTarget }) => {
              if (!hasSidebarSearch && !acc.seenGroups.has(item.group)) {
                acc.elements.push(
                  <div key={`group-${item.group}`} className="settings-nav-group-header">
                    {item.group}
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
                  {getSidebarItemLabel(item)}
                </button>,
              );
              return acc;
            },
            { seenGroups: new Set<string>(), elements: [] },
          ).elements
        }
        {hasSidebarSearch && filteredSidebarItems.length === 0 && (
          <div className="settings-nav-no-results">No matching settings</div>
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
  return (
    <section className={`settings-combined-section ${className}`}>
      <div className="settings-combined-section-header">
        <div className="settings-combined-section-icon">{icon}</div>
        <div className="settings-combined-section-copy">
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
  const normalizedInitialTab: SettingsTab =
    initialTab === "tray" || initialTab === "guardrails" || initialTab === "policies"
      ? "system"
      : initialTab === "skillhub"
        ? "skills"
        : initialTab === "llm" || initialTab === "image" || initialTab === "search"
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
    "llm" | "image" | "video" | "search"
  >(initialTab === "search" ? "search" : initialTab === "image" ? "image" : "llm");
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
      MODEL_ACCESS_GROUP_LABELS[access.group],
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
  const [anthropicSubscriptionToken, setAnthropicSubscriptionToken] = useState("");
  const [anthropicAuthMethod, setAnthropicAuthMethod] = useState<"api_key" | "subscription">(
    "api_key",
  );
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
      getOpenAIReasoningEffortOptions(openaiModel, openaiAuthMethod).map((option) =>
        openaiAuthMethod === "oauth" && option.value === "low"
          ? { ...option, label: "Light" }
          : option,
      ),
    [openaiModel, openaiAuthMethod],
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
            error: error instanceof Error ? error.message : "Account sign-in could not be checked.",
          });
          if (Date.now() >= browserSignIn.expiresAt) {
            sessionStorage.removeItem("cowork-openai-sign-in");
            setBrowserSignIn({
              ...browserSignIn,
              state: "failed",
              error: "Sign-in expired. Start again.",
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
                  claudeCredentials ||
                    buildClaudeCredentialInput({
                      apiKey: anthropicApiKey,
                      subscriptionToken: anthropicSubscriptionToken,
                      authMethod: anthropicAuthMethod,
                    }),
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
    [anthropicApiKey, anthropicAuthMethod, anthropicSubscriptionToken],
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
      name: "New mixture",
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
        name: preset.name?.trim() || id,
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
        claudeCredentials ||
          buildClaudeCredentialInput({
            apiKey: anthropicApiKey,
            subscriptionToken: anthropicSubscriptionToken,
            authMethod: anthropicAuthMethod,
          }),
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
      const loadedClaudeAuthMethod = resolveClaudeAuthMethod(loadedSettings.anthropic);
      const loadedClaudeCredentials = buildClaudeCredentialInput({
        ...loadedSettings.anthropic,
        authMethod: loadedClaudeAuthMethod,
      });

      if (loadedSettings.anthropic?.apiKey) {
        setAnthropicApiKey(loadedSettings.anthropic.apiKey);
      }
      if (loadedSettings.anthropic?.subscriptionToken) {
        setAnthropicSubscriptionToken(loadedSettings.anthropic.subscriptionToken);
      }
      setAnthropicAuthMethod(loadedClaudeAuthMethod);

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
          description: customEntry.description || "Atomic Chat model",
        }));
        discoverySuccess = discovery.status === "success" && models.length > 0;
        if (!discoverySuccess) {
          const messages: Record<string, string> = {
            valid_empty: "Atomic Chat is reachable, but no loaded model is available.",
            unreachable: "Atomic Chat is unavailable at the configured endpoint.",
            authentication_rejected: "Atomic Chat rejected the configured authentication.",
            invalid_response: "Atomic Chat returned an incompatible model response.",
            cancelled: "Atomic Chat model discovery was cancelled.",
            timeout: "Atomic Chat model discovery timed out.",
          };
          discoveryMessage =
            messages[discovery.status] || "Atomic Chat model discovery failed unexpectedly.";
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
            : `No models returned for ${customEntry.name}. Keeping the current/default model list.`),
      });
      onSettingsChanged?.();
    } catch (error) {
      console.error(`Failed to load models for ${customEntry.name}:`, error);
      // ipcRenderer.invoke wraps main-process errors; show only the provider's message.
      const message =
        error instanceof Error
          ? error.message.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, "")
          : `Failed to load models for ${customEntry.name}`;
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
          error: result.error || "OAuth failed",
        });
      }
    } catch (error: Any) {
      console.error("OpenAI OAuth error:", error);
      setTestResult({ success: false, error: error.message || "OAuth failed" });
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
        output: err.message || "Detection failed",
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
        lines: [`Error: ${(err as Any)?.message || "Unknown error"}`],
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
        setTestResult({ success: false, error: result.error || "Sign in with ChatGPT failed" });
      }
    } catch (error: Any) {
      setTestResult({ success: false, error: error.message || "Sign in with ChatGPT failed" });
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
        setTestResult({ success: false, error: result.error || "OpenRouter sign-in failed" });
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
      setTestResult({ success: false, error: error?.message || "OpenRouter sign-in failed" });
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
          error: result.error || "xAI OAuth failed",
        });
      }
    } catch (error: Any) {
      console.error("xAI OAuth error:", error);
      setTestResult({
        success: false,
        error: error.message || "xAI OAuth failed",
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
            provider: "Custom",
            description: "Currently selected (custom)",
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
          error:
            "Bedrock credentials were cleared. Configure AWS credentials via default chain (~/.aws/credentials, env vars, or IAM role) or enter access key + secret key, then refresh models.",
        });
      } else {
        setTestResult({
          success: false,
          error: rawMessage || "Failed to load Bedrock models.",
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
        setAnthropicSubscriptionToken("");
        setAnthropicAuthMethod("api_key");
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
        error: error?.message || "Failed to reset provider credentials",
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
      return { error: OPENROUTER_PARETO_SCORE_ERROR, shouldSave: true };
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
        subscriptionToken: anthropicSubscriptionToken || undefined,
        authMethod: anthropicAuthMethod,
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
      setSettingsSaveError(error instanceof Error ? error.message : "Failed to save settings.");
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
        subscriptionToken: anthropicSubscriptionToken || undefined,
        authMethod: anthropicAuthMethod,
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
      <h3>Jev decision support</h3>
      <p className="settings-description">
        Configure Jev for typed decisions in CoWork&apos;s collaboration path. Jev can choose an
        agent team; your configured chat model still runs the agents and writes the response.
      </p>
      <div className="jev-settings-overview" aria-label="Jev use cases">
        <div className="jev-settings-overview-title">Available in CoWork today</div>
        <div className="jev-settings-use-cases">
          <div className="jev-settings-use-case">
            <strong>Team composition</strong>
            <span>Choose complementary agents for collaborative tasks.</span>
          </div>
          <div className="jev-settings-use-case">
            <strong>Typed choices</strong>
            <span>Return structured decisions instead of free-form planning text.</span>
          </div>
          <div className="jev-settings-use-case">
            <strong>Separate from chat</strong>
            <span>Use Jev for routing decisions while the chat model does the work.</span>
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
        Enable Jev decision support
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
          <label className="settings-label">Provider route</label>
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
          <label className="settings-label">Team selection</label>
          <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
            <input
              type="checkbox"
              checked={jevTeamSelectionEnabled}
              disabled={!jevEnabled}
              onChange={(event) => setJevTeamSelectionEnabled(event.target.checked)}
            />
            Use Jev for automatic agent-team selection
          </label>
          <p className="settings-hint jev-settings-control-hint">
            {jevEnabled
              ? jevToolReviewMode === "active"
                ? "Jev can suggest a team. After you select Collab or /multitask, Jev can choose roles and divide the work."
                : "Used when CoWork starts a collaborative task with multiple agents."
              : "Enable Jev decision support to turn on automatic team selection."}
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
          Enable optional JEV harness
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
              Contextual tool review
            </label>
            <select
              id="jev-tool-review-mode"
              className="settings-select"
              value={jevToolReviewMode}
              disabled={!jevEnabled || !jevHarnessEnabled}
              onChange={(event) => setJevToolReviewMode(event.target.value as JevToolReviewMode)}
            >
              <option value="off">Off</option>
              <option value="observe">Observe</option>
              <option value="active">Active</option>
            </select>
          </div>
          <p className="settings-hint jev-settings-control-hint" style={{ marginTop: "22px" }}>
            {jevToolReviewMode === "active"
              ? "Use Jev for bounded harness decisions. A concerning review can request approval; uncertain or unavailable reviews stay advisory while hard policy, permissions, and security remain authoritative."
              : "Observe selected higher-risk tool calls with bounded, redacted context. Observation never changes permissions, approvals, security decisions, or tool execution."}
          </p>
        </div>
      </div>

      <div
        className={!jevEnabled || !jevHarnessEnabled ? "jev-settings-control-disabled" : undefined}
        style={{ marginTop: "12px" }}
      >
        <label className="settings-label">Active harness decisions</label>
        <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
          <input
            type="checkbox"
            checked={jevModelRoutingEnabled}
            disabled={!jevEnabled || !jevHarnessEnabled}
            onChange={(event) => setJevModelRoutingEnabled(event.target.checked)}
          />
          Adaptive model routing
        </label>
        <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
          <input
            type="checkbox"
            checked={jevAdaptiveStrategyEnabled}
            disabled={!jevEnabled || !jevHarnessEnabled}
            onChange={(event) => setJevAdaptiveStrategyEnabled(event.target.checked)}
          />
          Adaptive task strategy (single-agent, verification, and team suggestions)
        </label>
        <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
          <input
            type="checkbox"
            checked={jevBrowserActionSelectionEnabled}
            disabled={!jevEnabled || !jevHarnessEnabled}
            onChange={(event) => setJevBrowserActionSelectionEnabled(event.target.checked)}
          />
          Snapshot-bound browser action selection
        </label>
        <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
          <input
            type="checkbox"
            checked={jevLoopControlEnabled}
            disabled={!jevEnabled || !jevHarnessEnabled}
            onChange={(event) => setJevLoopControlEnabled(event.target.checked)}
          />
          Goal and stuck-loop checks
        </label>
        <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
          <input
            type="checkbox"
            checked={jevContextCompactionEnabled}
            disabled={!jevEnabled || !jevHarnessEnabled}
            onChange={(event) => setJevContextCompactionEnabled(event.target.checked)}
          />
          Context compaction retention advice
        </label>
        <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
          <input
            type="checkbox"
            checked={jevSkillToolSelectionEnabled}
            disabled={!jevEnabled || !jevHarnessEnabled}
            onChange={(event) => setJevSkillToolSelectionEnabled(event.target.checked)}
          />
          Eligible skill/tool reranking
        </label>
        <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
          <input
            type="checkbox"
            checked={jevOutputGuardrailsEnabled}
            disabled={!jevEnabled || !jevHarnessEnabled}
            onChange={(event) => setJevOutputGuardrailsEnabled(event.target.checked)}
          />
          Output and trace guardrails
        </label>
        <p className="settings-hint jev-settings-control-hint">
          These recommendations are bounded and fail closed. CoWork policies, permissions,
          approvals, execution caps, and verification remain authoritative. Compaction decisions are
          replayable and never remove pinned or active tool-pair context.
        </p>
      </div>

      {jevProvider === "typesafe" ? (
        <div style={{ marginTop: "12px" }}>
          <div className="settings-field">
            <label htmlFor="jev-typesafe-api-key">TypeSafe API key</label>
            <input
              id="jev-typesafe-api-key"
              type={secretFieldInputType(jevTypesafeApiKey)}
              className="settings-input"
              placeholder={
                jevTypesafeKeyConfigured
                  ? "Stored TypeSafe key configured; enter a replacement"
                  : "TypeSafe API key"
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
                Clear saved TypeSafe key
              </button>
            )}
          </div>
          <div className="settings-field">
            <label htmlFor="jev-typesafe-base-url">TypeSafe base URL</label>
            <input
              id="jev-typesafe-base-url"
              className="settings-input"
              placeholder="https://api.typesafe.ai"
              value={jevTypesafeBaseUrl}
              onChange={(event) => setJevTypesafeBaseUrl(event.target.value)}
            />
          </div>
          <div className="settings-field">
            <label htmlFor="jev-typesafe-model">Jev model</label>
            <input
              id="jev-typesafe-model"
              className="settings-input"
              placeholder="jev-latest"
              value={jevTypesafeModel}
              onChange={(event) => setJevTypesafeModel(event.target.value)}
            />
          </div>
          <p className="settings-hint">
            See the{" "}
            <a href="https://docs.typesafe.ai/api" target="_blank" rel="noopener noreferrer">
              TypeSafe API docs
            </a>
            .
          </p>
        </div>
      ) : (
        <div style={{ marginTop: "12px" }}>
          <p className="settings-description">
            Jev reuses the OpenRouter API key from AI &amp; Models, so you only need to enter it
            once.
          </p>
          <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
            <input
              type="checkbox"
              checked={jevReuseOpenRouterKey}
              onChange={(event) => setJevReuseOpenRouterKey(event.target.checked)}
            />
            Reuse the OpenRouter API key from OpenRouter settings for Jev
          </label>
          <p className="settings-hint">
            Disable this only if you already have a separate legacy Jev key saved.
          </p>
          <label className="settings-label settings-label--spaced">OpenRouter base URL</label>
          <input
            className="settings-input"
            placeholder="https://openrouter.ai"
            value={jevOpenRouterBaseUrl}
            onChange={(event) => setJevOpenRouterBaseUrl(event.target.value)}
          />
          <label className="settings-label settings-label--spaced">Jev model</label>
          <input
            list="jev-openrouter-model-options"
            className="settings-input"
            placeholder="~typesafe/jev-latest"
            value={jevOpenRouterModel}
            onChange={(event) => setJevOpenRouterModel(event.target.value)}
          />
          <datalist id="jev-openrouter-model-options">
            <option value="~typesafe/jev-latest">Recommended latest Jev model</option>
          </datalist>
          <p className="settings-hint">
            Recommended: <code>~typesafe/jev-latest</code>. Uses OpenRouter&apos;s
            structured-decisions endpoint for{" "}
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
          {jevTesting ? "Testing Jev..." : "Test Jev Connection"}
        </button>
        {jevTestResult && (
          <span
            className={`jev-test-result ${jevTestResult.success ? "is-success" : "is-error"}`}
            role={jevTestResult.success ? "status" : "alert"}
            aria-live="polite"
          >
            {jevTestResult.success ? (
              <>
                <strong>Connection succeeded</strong>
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
              jevTestResult.error || "Connection failed"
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
          >
            {testing ? "Testing..." : "Test Connection"}
          </button>
          <button
            className="button-secondary"
            onClick={handleResetProviderCredentials}
            disabled={loading || saving || testing || resettingCredentials}
          >
            {resettingCredentials ? "Resetting..." : "Reset Provider Credentials"}
          </button>
        </>
      )}
      <button
        className="button-primary"
        onClick={handleSave}
        disabled={loading || saving || resettingCredentials}
      >
        {saving ? "Saving..." : "Save Settings"}
      </button>
      {settingsSaveError && (
        <span className="settings-save-error" role="alert">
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
      name: "OpenAI Image",
      icon: <CircleDot {...S} />,
    },
    { type: "azure" as const, name: "Azure Image", icon: <Cloud {...S} /> },
    { type: "gemini" as const, name: "Gemini Image", icon: <Star {...S} /> },
    {
      type: "openrouter" as const,
      name: "OpenRouter",
      icon: <Globe {...S} />,
    },
    {
      type: "openai-codex" as const,
      name: "ChatGPT Subscription",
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
      name: "Automatic",
      icon: <Sparkles {...S} />,
    },
    ...imageProviders,
  ];

  const automaticImageRoutingDescription =
    currentProviderType === "openai" && openaiAuthMethod === "oauth"
      ? "With ChatGPT selected in AI Model, automatic image generation uses your ChatGPT subscription by default."
      : "Uses the best configured image provider. If AI Model is signed in with ChatGPT, automatic image generation will use that subscription first.";

  const getImageProviderModel = (provider: ImageGenProvider): ImageGenModel =>
    provider === "gemini" ? "nano-banana-2" : "gpt-image-2";

  const getImageModelLabel = (model: ImageGenModel): string =>
    model === "nano-banana-2" ? "nano-banana-2 (Gemini 3.1 Flash Image)" : model;

  const renderImageTimeoutField = (value: string, onChange: (value: string) => void) => (
    <>
      <label className="settings-label settings-label--spaced">
        Timeout before fallback (seconds)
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
      <p className="settings-hint">
        The next image provider or deployment is tried only after this timeout.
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
    { type: "local" as const, name: "Local model", icon: <Monitor {...S} /> },
  ];

  const renderImagePanel = () => (
    <div className="llm-provider-panel">
      <div className="llm-provider-header">
        <h2>Image Provider</h2>
        <p className="settings-description">
          Choose which service to use for image generation. The selected provider will be used by
          the image creation tool.
        </p>
      </div>
      <div className="llm-provider-tabs">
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
          <div className="settings-section">
            <h3>Automatic Image Routing</h3>
            <p className="settings-hint">{automaticImageRoutingDescription}</p>
            {currentProviderType === "openai" && openaiAuthMethod === "oauth" && (
              <p className="settings-hint">Current route: ChatGPT Subscription with gpt-image-2.</p>
            )}
            <p className="settings-hint">
              Pick a specific provider tab only when you want image generation to ignore the AI
              Model provider.
            </p>
          </div>
        )}

        {activeImageTab === "openai" && (
          <div className="settings-section">
            <h3>OpenAI GPT Image</h3>
            <p className="settings-hint">
              Optionally use a dedicated API key for image generation. Leave blank to reuse the
              OpenAI API key from AI Model.
            </p>
            <label className="settings-label">API Key (image-specific, optional)</label>
            <input
              className="settings-input"
              type={secretFieldInputType(imageOpenAIApiKey)}
              placeholder="Leave blank to use the OpenAI API key"
              value={imageOpenAIApiKey}
              onChange={(e) => setImageOpenAIApiKey(e.target.value)}
            />
            <label className="settings-label">Default model</label>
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
          <div className="settings-section">
            <h3>Azure OpenAI Image</h3>
            <p className="settings-hint">
              Optionally use a dedicated Azure resource for image generation. Leave credentials
              blank to reuse the Azure chat credentials from AI Model.
            </p>
            <label className="settings-label">API Key (image-specific, optional)</label>
            <input
              className="settings-input"
              type={secretFieldInputType(imageAzureApiKey)}
              placeholder="Leave blank to use the Azure chat API key"
              value={imageAzureApiKey}
              onChange={(e) => setImageAzureApiKey(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">
              Endpoint (image-specific, optional)
            </label>
            <input
              className="settings-input"
              type="text"
              placeholder="Leave blank to use the Azure chat endpoint"
              value={imageAzureEndpoint}
              onChange={(e) => setImageAzureEndpoint(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">Image deployment name</label>
            <input
              className="settings-input"
              type="text"
              placeholder="e.g. gpt-image-2"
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
            <label className="settings-label settings-label--spaced">API version</label>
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
          <div className="settings-section">
            <h3>Gemini Image</h3>
            <p className="settings-hint">
              Optionally use a dedicated Gemini API key for image generation. Leave blank to reuse
              the Gemini API key from AI Model.
            </p>
            <label className="settings-label">API Key (image-specific, optional)</label>
            <input
              className="settings-input"
              type={secretFieldInputType(imageGeminiApiKey)}
              placeholder="Leave blank to use the Gemini API key"
              value={imageGeminiApiKey}
              onChange={(e) => setImageGeminiApiKey(e.target.value)}
            />
            <label className="settings-label">Default model</label>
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
            <h3>OpenRouter Image</h3>
            <p className="settings-hint">
              Optionally use dedicated OpenRouter credentials for image generation. Leave blank to
              reuse OpenRouter settings from AI Model.
            </p>
            <label className="settings-label">API Key (image-specific, optional)</label>
            <input
              className="settings-input"
              type={secretFieldInputType(imageOpenRouterApiKey)}
              placeholder="Leave blank to use the OpenRouter API key"
              value={imageOpenRouterApiKey}
              onChange={(e) => setImageOpenRouterApiKey(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">Base URL</label>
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
            >
              {loadingOpenRouterImageModels ? "Loading..." : "Refresh Image Models"}
            </button>
            <label className="settings-label">Default model</label>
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
                placeholder="Select an image model..."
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
            <p className="settings-hint">
              Refresh to load every image-generation model currently available on OpenRouter,
              including Meta Muse Image. Custom model IDs are also accepted.
            </p>
            {renderImageTimeoutField(
              imageOpenRouterTimeoutSeconds,
              setImageOpenRouterTimeoutSeconds,
            )}
          </div>
        )}

        {activeImageTab === "openai-codex" && (
          <div className="settings-section">
            <h3>ChatGPT Subscription Image</h3>
            <p className="settings-hint">Uses the ChatGPT sign-in configured in AI Model.</p>
            <label className="settings-label">Default model</label>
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

        <div className="settings-section" style={{ marginTop: "16px" }}>
          <label className="settings-label">Fallback provider</label>
          <p className="settings-hint">If the selected provider fails, fall back to this one.</p>
          <select
            className="settings-select"
            value={imageGenBackupProvider}
            onChange={(e) =>
              selectImageBackupProvider((e.target.value || "") as ImageGenProvider | "")
            }
          >
            <option value="">None</option>
            {imageProviders.map((provider) => (
              <option key={provider.type} value={provider.type}>
                {provider.name}
              </option>
            ))}
          </select>
          {imageGenBackupProvider && (
            <>
              <label className="settings-label settings-label--spaced">Fallback model</label>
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
                <option value="">Auto (recommended)</option>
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
      <div className="llm-provider-header">
        <h2>Video Provider</h2>
        <p className="settings-description">
          Choose which service to use for video generation. The selected provider will be used by
          the video creation tool.
        </p>
      </div>
      <div className="llm-provider-tabs">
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
          <div className="settings-section">
            <h3>OpenAI-compatible</h3>
            <p className="settings-hint">
              Any service that speaks the OpenAI Videos API (POST /videos). Enter its API root, the
              model name it documents and a dedicated API key. Supports text-to-video and
              image-to-video.
            </p>
            <label className="settings-label">API Key</label>
            <input
              className="settings-input"
              type={secretFieldInputType(videoOpenAICompatApiKey)}
              placeholder="Enter the service's API key"
              value={videoOpenAICompatApiKey}
              onChange={(e) => setVideoOpenAICompatApiKey(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">Base URL</label>
            <input
              className="settings-input"
              type="text"
              placeholder="https://api.example.com/v1"
              value={videoOpenAICompatBaseUrl}
              onChange={(e) => setVideoOpenAICompatBaseUrl(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">Model</label>
            <input
              className="settings-input"
              type="text"
              placeholder="Model name, as the service documents it"
              value={videoOpenAICompatModel}
              onChange={(e) => setVideoOpenAICompatModel(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">
              Default duration (seconds)
            </label>
            <input
              className="settings-input"
              type="number"
              min={1}
              max={60}
              value={videoOpenAICompatDuration}
              onChange={(e) => setVideoOpenAICompatDuration(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">Default aspect ratio</label>
            <select
              className="settings-select"
              value={videoOpenAICompatAspectRatio}
              onChange={(e) => setVideoOpenAICompatAspectRatio(e.target.value)}
            >
              <option value="16:9">16:9 (landscape)</option>
              <option value="9:16">9:16 (portrait)</option>
              <option value="1:1">1:1 (square)</option>
            </select>
            <label className="settings-label settings-label--spaced">Default resolution</label>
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
          <div className="settings-section">
            <h3>Gemini Veo 3.1</h3>
            <p className="settings-hint">
              Uses the Gemini API key configured in AI Model. Supports text-to-video and
              image-to-video via long-running operations.
            </p>
            <label className="settings-label">Default model</label>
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
              Default duration (seconds)
            </label>
            <input
              className="settings-input"
              type="number"
              min={1}
              max={30}
              value={videoGeminiDuration}
              onChange={(e) => setVideoGeminiDuration(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">Default aspect ratio</label>
            <select
              className="settings-select"
              value={videoGeminiAspectRatio}
              onChange={(e) => setVideoGeminiAspectRatio(e.target.value)}
            >
              <option value="16:9">16:9 (landscape)</option>
              <option value="9:16">9:16 (portrait)</option>
              <option value="1:1">1:1 (square)</option>
            </select>
          </div>
        )}

        {activeVideoTab === "vertex" && (
          <div className="settings-section">
            <h3>Vertex AI Veo 3 / 3.1</h3>
            <p className="settings-hint">
              Requires a Google Cloud project, location, and an access token. Output can be saved to
              a GCS bucket.
            </p>
            <label className="settings-label">Model</label>
            <select
              className="settings-select"
              value={videoVertexModel}
              onChange={(e) => setVideoVertexModel(e.target.value as "veo-3" | "veo-3.1")}
            >
              <option value="veo-3">Veo 3</option>
              <option value="veo-3.1">Veo 3.1</option>
            </select>
            <label className="settings-label settings-label--spaced">GCP Project ID</label>
            <input
              className="settings-input"
              type="text"
              placeholder="my-project-id"
              value={videoVertexProjectId}
              onChange={(e) => setVideoVertexProjectId(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">Location</label>
            <input
              className="settings-input"
              type="text"
              placeholder="us-central1"
              value={videoVertexLocation}
              onChange={(e) => setVideoVertexLocation(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">
              Output GCS URI (optional)
            </label>
            <input
              className="settings-input"
              type="text"
              placeholder="gs://my-bucket/videos/"
              value={videoVertexOutputGcsUri}
              onChange={(e) => setVideoVertexOutputGcsUri(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">Access Token</label>
            <p
              className="settings-hint"
              style={{
                marginBottom: "4px",
                color: "var(--color-warning, #b45309)",
              }}
            >
              OAuth access tokens expire in ~1 hour. Re-paste a fresh token when generation fails.
              For long-running use, consider a service account key instead.
            </p>
            <input
              className="settings-input"
              type={secretFieldInputType(videoVertexAccessToken)}
              placeholder="ya29...."
              value={videoVertexAccessToken}
              onChange={(e) => setVideoVertexAccessToken(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">
              Default duration (seconds)
            </label>
            <input
              className="settings-input"
              type="number"
              min={1}
              max={30}
              value={videoVertexDuration}
              onChange={(e) => setVideoVertexDuration(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">Default aspect ratio</label>
            <select
              className="settings-select"
              value={videoVertexAspectRatio}
              onChange={(e) => setVideoVertexAspectRatio(e.target.value)}
            >
              <option value="16:9">16:9 (landscape)</option>
              <option value="9:16">9:16 (portrait)</option>
              <option value="1:1">1:1 (square)</option>
            </select>
          </div>
        )}

        {activeVideoTab === "kling" && (
          <div className="settings-section">
            <h3>Kling</h3>
            <p className="settings-hint">
              Dedicated Kling API key. Supports text-to-video and image-to-video.
            </p>
            <label className="settings-label">API Key</label>
            <input
              className="settings-input"
              type={secretFieldInputType(videoKlingApiKey)}
              placeholder="Enter Kling API key"
              value={videoKlingApiKey}
              onChange={(e) => setVideoKlingApiKey(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">Base URL</label>
            <input
              className="settings-input"
              type="text"
              placeholder="https://api.klingai.com"
              value={videoKlingBaseUrl}
              onChange={(e) => setVideoKlingBaseUrl(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">Model</label>
            <input
              className="settings-input"
              type="text"
              placeholder="kling-v2"
              value={videoKlingModel}
              onChange={(e) => setVideoKlingModel(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">
              Default duration (seconds)
            </label>
            <input
              className="settings-input"
              type="number"
              min={1}
              max={60}
              value={videoKlingDuration}
              onChange={(e) => setVideoKlingDuration(e.target.value)}
            />
            <label className="settings-label settings-label--spaced">Default aspect ratio</label>
            <select
              className="settings-select"
              value={videoKlingAspectRatio}
              onChange={(e) => setVideoKlingAspectRatio(e.target.value)}
            >
              <option value="16:9">16:9 (landscape)</option>
              <option value="9:16">9:16 (portrait)</option>
              <option value="1:1">1:1 (square)</option>
            </select>
          </div>
        )}

        {activeVideoTab === "local" && (
          <div className="settings-section">
            <h3>Local model</h3>
            <p className="settings-hint">
              Runs an open video model on this computer (Wan 2.2 via mlx-video on Apple Silicon). No
              API key and no per-clip cost; a short clip takes several minutes. Supports
              text-to-video and image-to-video.
            </p>
            <label className="settings-label">Python interpreter</label>
            <input
              className="settings-input"
              type="text"
              placeholder="/path/to/venv/bin/python"
              value={videoLocalPythonPath}
              onChange={(e) => setVideoLocalPythonPath(e.target.value)}
            />
            <p className="settings-hint">The environment where mlx-video is installed.</p>
            <label className="settings-label settings-label--spaced">Model folder</label>
            <input
              className="settings-input"
              type="text"
              placeholder="/path/to/wan2.2-ti2v-5b-mlx"
              value={videoLocalModelDir}
              onChange={(e) => setVideoLocalModelDir(e.target.value)}
            />
            <p className="settings-hint">
              The converted MLX model, with the google/umt5-xxl tokenizer folder copied inside it.
            </p>
            <label className="settings-label settings-label--spaced">Sampling steps</label>
            <input
              className="settings-input"
              type="number"
              min={1}
              max={100}
              placeholder="Model default"
              value={videoLocalSteps}
              onChange={(e) => setVideoLocalSteps(e.target.value)}
            />
            <p className="settings-hint">Fewer steps render faster with less detail.</p>
          </div>
        )}

        {/* Fallback provider */}
        <div className="settings-section" style={{ marginTop: "16px" }}>
          <label className="settings-label">Fallback provider</label>
          <p className="settings-hint">If the selected provider fails, fall back to this one.</p>
          <select
            className="settings-select"
            value={videoFallbackProvider}
            onChange={(e) =>
              setVideoFallbackProvider((e.target.value || "") as VideoProviderId | "")
            }
          >
            <option value="">None</option>
            <option value="openai-compatible">OpenAI-compatible</option>
            <option value="gemini">Gemini Veo 3.1</option>
            <option value="vertex">Vertex AI Veo</option>
            <option value="kling">Kling</option>
            <option value="local">Local model</option>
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
            <label className="settings-label">Provider</label>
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
                  {provider.configured ? "" : " (not configured)"}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="settings-label">Model</label>
            {modelOptions.length > 0 ? (
              <SearchableSelect
                options={modelOptions.map((model) => ({
                  value: model.key,
                  label: model.displayName,
                }))}
                value={slot.modelKey}
                onChange={(modelKey) => updateSlot({ modelKey })}
                placeholder="Select a model..."
              />
            ) : (
              <input
                className="settings-input"
                value={slot.modelKey}
                onChange={(event) => updateSlot({ modelKey: event.target.value })}
                placeholder="model-id"
              />
            )}
          </div>
        </div>
        <label className="settings-label settings-label--spaced">Role instruction</label>
        <textarea
          className="settings-input"
          rows={2}
          value={slot.roleInstruction || ""}
          onChange={(event) => updateSlot({ roleInstruction: event.target.value })}
          placeholder={
            slotKind === "aggregator" ? "Optional aggregation guidance" : "Optional advisor focus"
          }
        />
        {slotKind === "reference" && (
          <div style={{ marginTop: "10px", maxWidth: "220px" }}>
            <label className="settings-label">Max advisor tokens</label>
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
              placeholder="Preset default"
            />
          </div>
        )}
      </div>
    );
  };

  const renderLLMPanel = () => (
    <div className="llm-provider-panel">
      <div className="llm-provider-header">
        <h2>Model Access</h2>
        <p className="settings-description">
          Your model sources power the same CoWork OS tools, skills, memory, agents, approvals,
          artifacts, and workflows. CoWork is free; provider eligibility, limits, and charges remain
          separate.
        </p>
      </div>
      <div className="llm-provider-search">
        <Search size={16} aria-hidden="true" />
        <input
          type="search"
          className="settings-input"
          aria-label="Search providers"
          placeholder="Search providers..."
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
      <div className="llm-provider-groups" aria-label="Model access routes">
        {providerSearchTerms.length > 0 && matchingProviders.length === 0 && (
          <p className="settings-description" role="status">
            No providers match “{providerSearch.trim()}”.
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
              <div className="llm-provider-group-heading">{MODEL_ACCESS_GROUP_LABELS[group]}</div>
              <div className="llm-provider-tabs">
                {groupedProviders.map((provider) => {
                  const providerType = provider.type as LLMProviderType;
                  const resolvedCustomType = resolveCustomProviderId(providerType);
                  const customEntry = CUSTOM_PROVIDER_MAP.get(resolvedCustomType);
                  const icon = getLLMProviderIcon(providerType, customEntry);
                  const access = getModelAccessDescriptor(providerType);

                  return (
                    <button
                      key={provider.type}
                      type="button"
                      className={`llm-provider-tab ${settings.providerType === provider.type ? "active" : ""} ${provider.configured ? "configured" : ""}`}
                      onClick={() => handleProviderSelect(providerType)}
                      title={`${provider.name}: ${access.label}. ${access.billingNotice}`}
                    >
                      {icon}
                      <span className="llm-provider-tab-label">{provider.name}</span>
                      <span className="llm-provider-access-label">{access.label}</span>
                      {provider.configured && (
                        <span className="llm-provider-tab-status" title="Configured" />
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
            >
              {showAllProviders ? "Show fewer providers" : `More providers (${hiddenCount})`}
            </button>
          );
        })()}
      </div>
      <div className="llm-provider-content">
        <p className="settings-description">
          API key fields also accept a password manager reference, such as{" "}
          <code>op://Private/OpenAI/credential</code>. Set that up in System &amp; Security &gt;
          Password Managers.
        </p>
        {settings.providerType === "anthropic" && (
          <>
            <div className="settings-section">
              <h3>Claude</h3>
              <p className="settings-description">
                Choose between direct Claude API access and a Claude subscription token.
              </p>
              <div className="auth-method-tabs" style={{ marginBottom: "1rem" }}>
                <button
                  type="button"
                  className={`auth-method-tab ${anthropicAuthMethod === "api_key" ? "active" : ""}`}
                  onClick={() => setAnthropicAuthMethod("api_key")}
                >
                  Claude API
                </button>
                <button
                  type="button"
                  className={`auth-method-tab ${anthropicAuthMethod === "subscription" ? "active" : ""}`}
                  onClick={() => setAnthropicAuthMethod("subscription")}
                >
                  Claude Subscription
                </button>
              </div>
            </div>

            {anthropicAuthMethod === "api_key" ? (
              <div className="settings-section">
                <h3>Claude API Key</h3>
                <p className="settings-description">
                  Enter your API key from{" "}
                  <a
                    href="https://console.anthropic.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    console.anthropic.com
                  </a>
                </p>
                <input
                  type={secretFieldInputType(anthropicApiKey)}
                  className="settings-input"
                  placeholder="sk-ant-..."
                  value={anthropicApiKey}
                  onChange={(e) => setAnthropicApiKey(e.target.value)}
                />
              </div>
            ) : (
              <div className="settings-section">
                <h3>Claude Subscription Token</h3>
                <p className="settings-description">
                  Paste your Claude subscription token (for example, <code>sk-ant-oat...</code>).
                </p>
                <p className="settings-description">
                  To get one, install Claude Code, sign in by running <code>claude</code>, then run{" "}
                  <code>claude setup-token</code> locally and paste the generated token here.
                </p>
                <p className="settings-description">
                  Provider notice: third-party harness usage may draw from provider-controlled extra
                  usage rather than your included subscription allowance. Verify current Anthropic
                  eligibility, limits, and billing terms before using this route.
                </p>
                <input
                  type={secretFieldInputType(anthropicSubscriptionToken)}
                  className="settings-input"
                  placeholder="sk-ant-oat..."
                  value={anthropicSubscriptionToken}
                  onChange={(e) => setAnthropicSubscriptionToken(e.target.value)}
                />
              </div>
            )}

            <div className="settings-section">
              <h3>Model</h3>
              <p className="settings-description">
                Refresh the Claude model list if this selector is showing a stale model from another
                provider.
              </p>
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
                  {loadingClaudeModels ? "Loading..." : "Refresh Models"}
                </button>
              </div>
            </div>
          </>
        )}

        {settings.providerType === "gemini" && (
          <>
            <div className="settings-section">
              <h3>Gemini API Key</h3>
              <p className="settings-description">
                Enter your API key from{" "}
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
                  {loadingGeminiModels ? "Loading..." : "Refresh Models"}
                </button>
              </div>
            </div>

            <div className="settings-section">
              <h3>Model</h3>
              <p className="settings-description">
                Select a Gemini model. Enter your API key and click "Refresh Models" to load
                available models.
              </p>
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
                placeholder="Select a model..."
                allowCustomValue
              />
            </div>
          </>
        )}

        {settings.providerType === "openrouter" && (
          <>
            <div className="settings-section">
              <h3>OpenRouter Account</h3>
              <p className="settings-description">
                Sign in through OpenRouter in your browser and CoWork OS saves a key for your
                account. No key to copy. A first sign-in starts on free models.
              </p>
              <button
                className="button-primary oauth-login-btn"
                onClick={handleOpenRouterSignIn}
                disabled={openrouterSignIn === "waiting" || !hasHostMethods("openrouterOAuthStart")}
                title={
                  !hasHostMethods("openrouterOAuthStart")
                    ? "OAuth sign-in is available in the desktop app."
                    : undefined
                }
              >
                {openrouterSignIn === "waiting"
                  ? "Waiting for OpenRouter..."
                  : openrouterApiKey
                    ? "Sign in again with OpenRouter"
                    : "Sign in with OpenRouter"}
              </button>
              {openrouterSignIn === "signed_in" ? (
                <p className="settings-hint" role="status">
                  Signed in. The key below was created for CoWork OS; manage it at{" "}
                  <a href="https://openrouter.ai/keys" target="_blank" rel="noopener noreferrer">
                    openrouter.ai/keys
                  </a>
                  .
                </p>
              ) : window.coworkBrowserHost === true && !hasHostMethods("openrouterOAuthStart") ? (
                <p className="settings-hint" role="status">
                  OAuth sign-in is available in the desktop app. You can enter an API key below
                  instead.
                </p>
              ) : null}
            </div>

            <div className="settings-section">
              <h3>OpenRouter API Key</h3>
              <p className="settings-description">
                Enter your API key from{" "}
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
                  {loadingOpenRouterModels ? "Loading..." : "Refresh Models"}
                </button>
              </div>
            </div>

            <div className="settings-section">
              <h3>Base URL</h3>
              <p className="settings-description">
                Optional override for the OpenRouter API endpoint.
              </p>
              <input
                type="text"
                className="settings-input"
                placeholder="https://openrouter.ai/api/v1"
                value={openrouterBaseUrl}
                onChange={(e) => setOpenrouterBaseUrl(e.target.value)}
              />
            </div>

            <div className="settings-section">
              <h3>Model</h3>
              <p className="settings-description">
                Select a model from OpenRouter's catalog. Enter your API key and click "Refresh
                Models" to load available models.
              </p>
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
                  description: `${Math.round(model.context_length / 1000)}k context`,
                }))}
                value={openrouterModel}
                onChange={setOpenrouterModel}
                placeholder="Select a model..."
                allowCustomValue
              />

              <p className="settings-hint">
                OpenRouter provides access to many models from different providers (Claude, GPT-4,
                Llama, etc.) through a unified API.
              </p>
            </div>

            {openrouterParetoSelected && (
              <div className="settings-section">
                <h3>Pareto Router</h3>
                <p className="settings-description">
                  Optional minimum coding score for OpenRouter's Pareto Code router. Leave blank to
                  use OpenRouter's default high tier.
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
                <p className="settings-hint">
                  Use 0.66 or higher for the high tier, 0.33 to 0.65 for the medium tier, and below
                  0.33 for cheaper low-tier routing.
                </p>
              </div>
            )}
          </>
        )}

        {settings.providerType === "openai" && (
          <>
            <div className="settings-section">
              <h3>Authentication Method</h3>
              <p className="settings-description">Choose how to authenticate with OpenAI</p>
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
                    ? "Sign in with ChatGPT"
                    : "Sign in with ChatGPT (unofficial)"}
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
                  API Key
                </button>
              </div>
            </div>

            {openaiAuthMethod === "oauth" && (
              <div className="settings-section">
                <h3>ChatGPT Account</h3>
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
                      <span>Connected to ChatGPT</span>
                    </div>
                    {openaiOAuthVariant === "siwc" ? (
                      <>
                        <p className="settings-description">
                          Connected with Sign in with ChatGPT. Requests use the usage included in
                          your ChatGPT plan.
                        </p>
                        <p className="settings-hint">
                          You can set a weekly CoWork OS usage cap or revoke access in ChatGPT
                          settings. Image generation is not available with this sign-in.
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="settings-description">
                          Your ChatGPT account is connected. You can use Codex GPT models with your
                          subscription.
                        </p>
                        <p className="settings-hint">
                          Legacy Codex sign-in: this unofficial route may stop working at any time.
                          Disconnect and use Sign in with ChatGPT instead.
                        </p>
                      </>
                    )}
                    <button
                      className="button-small button-secondary"
                      onClick={handleOpenAIOAuthLogout}
                      disabled={openaiOAuthLoading || !hasHostMethods("openaiOAuthLogout")}
                      title={
                        !hasHostMethods("openaiOAuthLogout")
                          ? "OAuth account changes are available in the desktop app."
                          : undefined
                      }
                    >
                      {openaiOAuthLoading ? "Disconnecting..." : "Disconnect Account"}
                    </button>
                  </div>
                ) : (
                  <div className="oauth-login">
                    {hasHostMethods("openaiSiwcStart") ? (
                      <>
                        <p className="settings-description">
                          Sign in with your ChatGPT account to use the usage included in your
                          ChatGPT Plus or Pro plan. No API key needed.
                        </p>
                        <button
                          className="button-primary oauth-login-btn"
                          onClick={handleOpenAISiwcLogin}
                          disabled={openaiSiwcLoading || openaiOAuthLoading}
                        >
                          {openaiSiwcLoading
                            ? "Waiting for ChatGPT sign-in..."
                            : "Sign in with ChatGPT"}
                        </button>
                        <p className="settings-hint">
                          Legacy option: the unofficial Codex sign-in below may stop working at any
                          time.
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="settings-description">
                          Sign in with your ChatGPT account to use Codex GPT models with your
                          subscription.
                        </p>
                        <p className="settings-hint">
                          Unofficial: OpenAI does not support this ChatGPT sign-in in third-party
                          apps, so it may stop working at any time. An OpenAI API key is the
                          supported route.
                        </p>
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
                          ? "OAuth sign-in is available in the desktop app."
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
                          Connecting...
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
                            ? "Use legacy Codex sign-in"
                            : "Sign in with ChatGPT"}
                        </>
                      )}
                    </button>
                    {browserSignIn?.state === "pending" && (
                      <div className="settings-section" role="status">
                        <p>
                          Complete ChatGPT sign-in, then return here. This request expires after
                          fifteen minutes.
                        </p>
                        {browserSignIn.authorizationUrl && (
                          <a
                            href={browserSignIn.authorizationUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Continue ChatGPT sign-in
                          </a>
                        )}
                        <p className="settings-hint">
                          If your browser finishes on a localhost callback page but this screen
                          stays pending, paste that page’s complete address below.
                        </p>
                        <input
                          className="settings-input"
                          aria-label="ChatGPT callback URL"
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
                                      : "Callback could not be submitted.",
                                }),
                              );
                          }}
                        >
                          Finish sign-in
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
                                      : "Sign-in could not be cancelled.",
                                }),
                              );
                          }}
                        >
                          Cancel sign-in
                        </button>
                      </div>
                    )}
                    {window.coworkBrowserHost === true &&
                    !browserAuthAvailable &&
                    !hasHostMethods("openaiOAuthStart") ? (
                      <p className="settings-hint" role="status">
                        OAuth sign-in is available in the desktop app. You can configure an API key
                        here instead.
                      </p>
                    ) : null}
                  </div>
                )}
              </div>
            )}

            {openaiAuthMethod === "api_key" && (
              <div className="settings-section">
                <h3>OpenAI API Key</h3>
                <p className="settings-description">
                  Enter your API key from{" "}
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
                    {loadingOpenAIModels ? "Loading..." : "Refresh Models"}
                  </button>
                </div>
              </div>
            )}

            <div className="settings-section">
              <h3>Model</h3>
              <p className="settings-description">
                {openaiAuthMethod === "oauth"
                  ? openaiOAuthConnected
                    ? openaiOAuthVariant === "siwc"
                      ? 'Select a model included with your ChatGPT plan. Click "Refresh Models" to reload the list from OpenAI.'
                      : "Select a GPT model to use with your ChatGPT subscription."
                    : "Sign in with ChatGPT above to load the models included in your plan."
                  : 'Select a GPT model. Enter your API key and click "Refresh Models" to load available models.'}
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
                              description: "Visual reasoning, computer use, and writing",
                            },
                          ]),
                    ].map((model) => ({
                      value: model.id,
                      label: model.name,
                      description: model.description,
                    }))}
                    value={openaiModel}
                    onChange={setOpenaiModel}
                    placeholder="Select a model..."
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
                    {loadingOpenAIModels ? "Loading..." : "Refresh Models"}
                  </button>
                )}
              </div>
            </div>

            <div className="settings-section openai-request-controls">
              <h3>OpenAI Request Controls</h3>
              <p className="settings-description">
                Applies to OpenAI models that support reasoning effort and response verbosity.
                Unsupported models keep their existing request behavior.
              </p>
              <div className="settings-form-grid two-columns">
                <label className="settings-field">
                  <span>Reasoning effort</span>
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
                  <span>Response verbosity</span>
                  <select
                    className="settings-select"
                    value={openaiTextVerbosity}
                    onChange={(e) => setOpenaiTextVerbosity(e.target.value as LLMTextVerbosity)}
                  >
                    {OPENAI_TEXT_VERBOSITY_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <small>
                    {
                      OPENAI_TEXT_VERBOSITY_OPTIONS.find(
                        (option) => option.value === openaiTextVerbosity,
                      )?.description
                    }
                  </small>
                </label>
              </div>
            </div>
          </>
        )}

        {(settings.providerType === "azure" || settings.providerType === "azure-anthropic") && (
          <>
            <div className="settings-section">
              <h3>Azure</h3>
              <p className="settings-description">
                Configure Azure OpenAI (GPT models) or Azure Anthropic (Claude models).
              </p>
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
                  <h3>Azure OpenAI Endpoint</h3>
                  <p className="settings-description">
                    Enter your Azure OpenAI resource endpoint (for example,{" "}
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
                  <h3>Azure OpenAI API Key</h3>
                  <p className="settings-description">
                    Enter the API key for your Azure OpenAI resource.
                  </p>
                  <input
                    type={secretFieldInputType(azureApiKey)}
                    className="settings-input"
                    placeholder="Azure API key"
                    value={azureApiKey}
                    onChange={(e) => setAzureApiKey(e.target.value)}
                  />
                </div>

                <div className="settings-section">
                  <h3>Deployment Names</h3>
                  <p className="settings-description">
                    Enter your Azure deployment names, one per line. Use the model ID as the
                    deployment name to enable model-specific controls.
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
                  <h3>Default Deployment</h3>
                  <p className="settings-description">
                    Optional. Used for connection tests and initial selection. You can switch models
                    in the main view.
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
                  <h3>API Version</h3>
                  <p className="settings-description">
                    Optional override for the Azure OpenAI API version.
                  </p>
                  <input
                    type="text"
                    className="settings-input"
                    placeholder="2024-02-15-preview"
                    value={azureApiVersion}
                    onChange={(e) => setAzureApiVersion(e.target.value)}
                  />
                </div>

                <div className="settings-section">
                  <h3>Reasoning Effort</h3>
                  <p className="settings-description">
                    Choose the reasoning effort supported by your Azure deployment.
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
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}

            {settings.providerType === "azure-anthropic" && (
              <>
                <div className="settings-section">
                  <h3>Azure Anthropic Endpoint</h3>
                  <p className="settings-description">
                    Enter your Azure resource endpoint with the Anthropic path (for example,{" "}
                    <code>https://your-resource.openai.azure.com/anthropic</code>
                    ). The API uses the Anthropic Messages format with x-api-key and
                    anthropic-version headers.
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
                  <h3>Azure Anthropic API Key</h3>
                  <p className="settings-description">
                    Enter the API key for your Azure OpenAI resource (same key as Azure OpenAI).
                  </p>
                  <input
                    type={secretFieldInputType(azureAnthropicApiKey)}
                    className="settings-input"
                    placeholder="Azure API key"
                    value={azureAnthropicApiKey}
                    onChange={(e) => setAzureAnthropicApiKey(e.target.value)}
                  />
                </div>

                <div className="settings-section">
                  <h3>Deployment Names</h3>
                  <p className="settings-description">
                    Enter one or more deployment names (one per line), e.g. claude-opus-4-6,
                    claude-sonnet-4-6.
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
                  <h3>Default Deployment</h3>
                  <p className="settings-description">
                    The deployment name to use (e.g. claude-opus-4-6).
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
                  <h3>API Version</h3>
                  <p className="settings-description">
                    Anthropic API version (default 2023-06-01).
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
              <h3>Groq API Key</h3>
              <p className="settings-description">
                Enter your API key from{" "}
                <a href="https://console.groq.com/keys" target="_blank" rel="noopener noreferrer">
                  Groq Console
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
                  {loadingGroqModels ? "Loading..." : "Refresh Models"}
                </button>
              </div>
            </div>

            <div className="settings-section">
              <h3>Base URL</h3>
              <p className="settings-description">Optional override for the Groq API endpoint.</p>
              <input
                type="text"
                className="settings-input"
                placeholder="https://api.groq.com/openai/v1"
                value={groqBaseUrl}
                onChange={(e) => setGroqBaseUrl(e.target.value)}
              />
            </div>

            <div className="settings-section">
              <h3>Model</h3>
              <p className="settings-description">
                Select a Groq model. Enter your API key and click "Refresh Models" to load available
                models.
              </p>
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
                  placeholder="Select a model..."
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
              <h3>Grok Authentication</h3>
              <p className="settings-description">
                Use your SuperGrok subscription with browser OAuth, or use a direct xAI API key.
              </p>
              <div className="auth-method-tabs">
                <button
                  type="button"
                  className={`auth-method-tab ${settings.providerType === "xai-oauth" ? "active" : ""}`}
                  onClick={() => handleProviderSelect("xai-oauth")}
                >
                  SuperGrok Subscription
                </button>
                <button
                  type="button"
                  className={`auth-method-tab ${settings.providerType === "xai" ? "active" : ""}`}
                  onClick={() => handleProviderSelect("xai")}
                >
                  xAI API Key
                </button>
              </div>
            </div>

            {settings.providerType === "xai-oauth" ? (
              <div className="settings-section">
                <h3>Grok Account</h3>
                {xaiOAuthConnected ? (
                  <div className="oauth-connected">
                    <div className="oauth-status">
                      <span>Connected to Grok</span>
                    </div>
                    <p className="settings-description">
                      Your Grok account is connected. CoWork OS will refresh the OAuth session
                      automatically before model calls.
                    </p>
                    <button
                      className="button-small button-secondary"
                      onClick={handleXAIOAuthLogout}
                      disabled={xaiOAuthLoading || !hasHostMethods("xaiOAuthLogout")}
                      title={
                        !hasHostMethods("xaiOAuthLogout")
                          ? "OAuth account changes are available in the desktop app."
                          : undefined
                      }
                    >
                      {xaiOAuthLoading ? "Disconnecting..." : "Disconnect Account"}
                    </button>
                  </div>
                ) : (
                  <div className="oauth-login">
                    <p className="settings-description">
                      Sign in through xAI to use Grok 4.3 and related subscription models without an
                      API key.
                    </p>
                    <button
                      className="button-primary oauth-login-btn"
                      onClick={handleXAIOAuthLogin}
                      disabled={xaiOAuthLoading || !hasHostMethods("xaiOAuthStart")}
                      title={
                        !hasHostMethods("xaiOAuthStart")
                          ? "OAuth sign-in is available in the desktop app."
                          : undefined
                      }
                    >
                      {xaiOAuthLoading ? "Connecting..." : "Sign in with Grok"}
                    </button>
                    {window.coworkBrowserHost === true && !hasHostMethods("xaiOAuthStart") ? (
                      <p className="settings-hint" role="status">
                        OAuth sign-in is available in the desktop app. You can configure an API key
                        here instead.
                      </p>
                    ) : null}
                  </div>
                )}
              </div>
            ) : (
              <div className="settings-section">
                <h3>xAI API Key</h3>
                <p className="settings-description">
                  Enter your API key from{" "}
                  <a href="https://console.x.ai/" target="_blank" rel="noopener noreferrer">
                    xAI Console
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
                    {loadingXaiModels ? "Loading..." : "Refresh Models"}
                  </button>
                </div>
              </div>
            )}

            <div className="settings-section">
              <h3>Base URL</h3>
              <p className="settings-description">
                Optional override for the xAI API endpoint. OAuth defaults to the same
                Responses-compatible endpoint used by Hermes.
              </p>
              <input
                type="text"
                className="settings-input"
                placeholder="https://api.x.ai/v1"
                value={xaiBaseUrl}
                onChange={(e) => setXaiBaseUrl(e.target.value)}
              />
            </div>

            <div className="settings-section">
              <h3>Model</h3>
              <p className="settings-description">
                Select a Grok model. OAuth defaults to Grok 4.3.
              </p>
              {xaiModels.length > 0 ? (
                <SearchableSelect
                  options={xaiModels.map((model) => ({
                    value: model.id,
                    label: model.name,
                  }))}
                  value={xaiModel}
                  onChange={setXaiModel}
                  placeholder="Select a model..."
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
              <h3>DeepSeek API Key</h3>
              <p className="settings-description">
                Enter your API key from{" "}
                <a
                  href="https://platform.deepseek.com/api_keys"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  DeepSeek Platform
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
                  {loadingDeepseekModels ? "Loading..." : "Refresh Models"}
                </button>
              </div>
            </div>

            <div className="settings-section">
              <h3>Base URL</h3>
              <p className="settings-description">
                Optional override for the DeepSeek API endpoint.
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
              <h3>Model</h3>
              <p className="settings-description">
                DeepSeek Chat is enabled for agentic tool use. DeepSeek Reasoner is hidden until
                thinking-mode tool continuation is supported.
              </p>
              {deepseekModels.length > 0 ? (
                <SearchableSelect
                  options={deepseekModels.map((model) => ({
                    value: model.id,
                    label: model.name,
                  }))}
                  value={deepseekModel}
                  onChange={setDeepseekModel}
                  placeholder="Select a model..."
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
              <h3>Kimi API Key</h3>
              <p className="settings-description">
                Enter your API key from{" "}
                <a href="https://platform.moonshot.ai/" target="_blank" rel="noopener noreferrer">
                  Moonshot Platform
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
                  {loadingKimiModels ? "Loading..." : "Refresh Models"}
                </button>
              </div>
            </div>

            <div className="settings-section">
              <h3>Base URL</h3>
              <p className="settings-description">Optional override for the Kimi API endpoint.</p>
              <input
                type="text"
                className="settings-input"
                placeholder="https://api.moonshot.ai/v1"
                value={kimiBaseUrl}
                onChange={(e) => setKimiBaseUrl(e.target.value)}
              />
            </div>

            <div className="settings-section">
              <h3>Model</h3>
              <p className="settings-description">
                Select a Kimi model. Enter your API key and click "Refresh Models" to load available
                models.
              </p>
              {kimiModels.length > 0 ? (
                <SearchableSelect
                  options={kimiModels.map((model) => ({
                    value: model.id,
                    label: model.name,
                  }))}
                  value={kimiModel}
                  onChange={setKimiModel}
                  placeholder="Select a model..."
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
              <h3>Pi Backend Provider</h3>
              <p className="settings-description">
                Select which LLM provider to route through{" "}
                <a
                  href="https://github.com/badlogic/pi-mono"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Pi
                </a>
                's unified API.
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
              <h3>API Key</h3>
              <p className="settings-description">
                Enter the API key for the selected backend provider.
              </p>
              <div className="settings-input-group">
                <input
                  type={secretFieldInputType(piApiKey)}
                  className="settings-input"
                  placeholder="Enter API key..."
                  value={piApiKey}
                  onChange={(e) => setPiApiKey(e.target.value)}
                />
                <button
                  className="button-small button-secondary"
                  onClick={() => loadPiModels(piProvider)}
                  disabled={loadingPiModels}
                >
                  {loadingPiModels ? "Loading..." : "Refresh Models"}
                </button>
              </div>
            </div>

            <div className="settings-section">
              <h3>Model</h3>
              <p className="settings-description">Select a model from Pi's model registry.</p>
              {piModels.length > 0 ? (
                <SearchableSelect
                  options={piModels.map((model) => ({
                    value: model.id,
                    label: model.name,
                    description: model.description,
                  }))}
                  value={piModel}
                  onChange={setPiModel}
                  placeholder="Select a model..."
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
              <h3>Base URL</h3>
              <p className="settings-description">
                Enter the base URL of your OpenAI-compatible API endpoint (e.g. vLLM, LM Studio,
                LocalAI, text-generation-webui).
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
                  {loadingOpenAICompatModels ? "Loading..." : "Fetch Models"}
                </button>
              </div>
            </div>

            <div className="settings-section">
              <h3>API Key (Optional)</h3>
              <p className="settings-description">
                API key is optional for local servers. Required for remote endpoints that need
                authentication.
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
              <h3>Model</h3>
              <p className="settings-description">
                Select a model or enter a model ID. Click "Fetch Models" to load available models
                from the endpoint.
              </p>
              {openaiCompatModels.length > 0 ? (
                <SearchableSelect
                  options={openaiCompatModels.map((model) => ({
                    value: model.key,
                    label: model.displayName,
                    description: model.description,
                  }))}
                  value={openaiCompatModel}
                  onChange={setOpenaiCompatModel}
                  placeholder="Select a model..."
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
                  <h3>Mixture of Agents Presets</h3>
                  <p className="settings-description">
                    Presets appear as virtual models. Advisors run without tools; the aggregator
                    acts with the normal CoWork tool loop.
                  </p>
                </div>
                <button
                  className="button-small button-secondary"
                  type="button"
                  onClick={handleAddMoaPreset}
                >
                  Add Preset
                </button>
              </div>

              {moaPresetList.length > 0 ? (
                <div style={{ marginTop: "12px" }}>
                  <label className="settings-label">Selected preset</label>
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
                        {preset.enabled === false ? " (disabled)" : ""}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <p className="settings-description" style={{ marginTop: "12px" }}>
                  No presets configured.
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
                  <h3>Preset Details</h3>
                  <button
                    className="button-small button-secondary"
                    type="button"
                    onClick={() => handleDeleteMoaPreset(selectedMoaPreset.id)}
                  >
                    Delete
                  </button>
                </div>

                <label className="settings-label">Name</label>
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

                <label className="settings-label settings-label--spaced">Description</label>
                <input
                  className="settings-input"
                  value={selectedMoaPreset.description || ""}
                  onChange={(event) =>
                    updateMoaPreset(selectedMoaPreset.id, (preset) => ({
                      ...preset,
                      description: event.target.value,
                    }))
                  }
                  placeholder="Optional"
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
                  Enabled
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
                    <label className="settings-label">Advisor tokens</label>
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
                    <label className="settings-label">Advisor chars</label>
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
                    <label className="settings-label">Concurrency</label>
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
                <h3>Aggregator</h3>
                <p className="settings-description">
                  The aggregator is the acting model and receives tools.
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
                    <h3>Advisors</h3>
                    <p className="settings-description">
                      Advisors analyze the transcript in parallel without tools.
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
                    Add Advisor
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
                      <strong>Advisor {index + 1}</strong>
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
                        Remove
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
                  Enter your API key from{" "}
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
                <p className="settings-hint">API key is optional for this provider.</p>
              )}
            </div>

            {(selectedCustomProvider.requiresBaseUrl || selectedCustomProvider.baseUrl) && (
              <div className="settings-section">
                <h3>Base URL</h3>
                <p className="settings-description">
                  {selectedCustomProvider.requiresBaseUrl
                    ? "Base URL is required for this provider."
                    : "Override the default base URL if needed."}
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
              <h3>Model</h3>
              <p className="settings-description">
                Select a model for {selectedCustomProvider.name}.{" "}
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
                  {loadingCustomProviderModels ? "Loading..." : "Refresh Models"}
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
                  placeholder="Select a model..."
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
              <h3>Local AI Status</h3>
              {!canManageLocalAiRuntime ? (
                <p className="settings-description" role="status">
                  Runtime status is unavailable in this browser session. Check local model status in
                  the desktop app.
                </p>
              ) : hfStatus === null ? (
                <p className="settings-description">Checking hf-agents installation...</p>
              ) : hfStatus.installed ? (
                <p
                  className="settings-description"
                  style={{ color: "var(--color-success, #16a34a)" }}
                >
                  hf-agents {hfStatus.version} installed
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
                    {!hfStatus.hfInstalled && <span># Step 1 — install hf CLI</span>}
                    {!hfStatus.hfInstalled && <span>pip install huggingface_hub</span>}
                    <span style={{ marginTop: !hfStatus.hfInstalled ? "6px" : 0 }}>
                      {!hfStatus.hfInstalled
                        ? "# Step 2 — install agents extension"
                        : "# Install agents extension"}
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
                    ? "Local server status is unavailable in this browser session."
                    : hfServerStatus?.serverRunning
                      ? `Server running on :8080${hfServerStatus.models?.length ? ` · ${hfServerStatus.models[0]}` : ""}`
                      : hfServerStatus?.processAlive
                        ? "Starting… (model may be downloading)"
                        : "Server not running"}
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
                        ? `Downloading${serverLog.downloadingFile ? ` ${serverLog.downloadingFile}` : " model"}…`
                        : serverLog.state === "loading"
                          ? "Loading model into memory…"
                          : serverLog.state === "error"
                            ? "Server failed to start"
                            : "Starting server…"}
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
              <h3>Detect Hardware</h3>
              <p className="settings-description">
                Run <code>hf agents fit</code> to detect your hardware and get model
                recommendations. The best model will be selected automatically.
              </p>
              {window.coworkBrowserHost === true && !canManageLocalAiRuntime && (
                <p className="settings-description" role="status">
                  Local model runtime controls are unavailable in this browser session. Use the
                  desktop app to detect hardware or start and stop a local model server.
                </p>
              )}
              <button
                className="button-small button-secondary"
                onClick={handleHfDetectHardware}
                disabled={!canManageLocalAiRuntime || detectingHardware || !hfStatus?.installed}
              >
                {detectingHardware ? "Detecting..." : "Detect Hardware"}
              </button>
              {hfHardwareOutput &&
                (hfHardwareOutput.modelDetails?.length ?? hfHardwareOutput.models?.length ?? 0) >
                  0 && (
                  <div style={{ marginTop: "12px" }}>
                    {/* Model list — show all, mark MLX-only as not usable with llama-server */}
                    {(hfHardwareOutput.modelDetails ?? []).length > 0 ? (
                      <>
                        <p className="settings-description" style={{ marginBottom: "8px" }}>
                          Recommended models for your hardware. Click a model to select it.{" "}
                          <span style={{ color: "var(--color-success, #16a34a)" }}>GGUF</span> runs
                          via llama-server.{" "}
                          {hfStatus?.mlxInstalled === "ok" ? (
                            <>
                              <span style={{ color: "var(--color-accent)" }}>MLX</span> runs
                              natively on Apple Silicon via mlx_lm — fastest on your M-series Mac.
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
                              models require mlx_lm (see below).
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
                              requires Apple Silicon.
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
                                  {hfStatus.mlxMessage || "MLX installed but broken."}{" "}
                                  <code style={{ fontSize: "11px" }}>
                                    pip install mlx mlx-metal --force-reinstall --no-cache-dir
                                  </code>
                                </>
                              ) : (
                                <>
                                  MLX not installed. To use MLX models:{" "}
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
                                    ★ best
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
                            Smaller models (faster download, great for most tasks):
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
                        placeholder="e.g. unsloth/Qwen3-4B-GGUF:Q4_K_M"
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
                        Use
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
                    Raw output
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
              <h3>Server Control</h3>
              <p className="settings-description">
                Start the llama.cpp server with your selected model. The server exposes an
                OpenAI-compatible API at <code>http://localhost:8080/v1</code>.
              </p>
              {window.coworkBrowserHost === true && !canManageLocalAiRuntime && (
                <p className="settings-description" role="status">
                  Server controls are unavailable in this browser session. Use the desktop app to
                  start or stop the local model server.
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
                  {startingServer ? "Starting..." : "Start Server"}
                </button>
                <button
                  className="button-small button-secondary"
                  onClick={handleHfStopServer}
                  disabled={
                    !canManageLocalAiRuntime || stoppingServer || !hfServerStatus?.processAlive
                  }
                >
                  {stoppingServer ? "Stopping..." : "Stop Server"}
                </button>
              </div>
            </div>
          </>
        )}

        {resolvedProviderType === "mlx" && (
          <>
            <div className="settings-section">
              <h3>MLX-LM Status</h3>
              {!canManageLocalAiRuntime ? (
                <p className="settings-description" role="status">
                  Runtime status is unavailable in this browser session. Check MLX-LM status in the
                  desktop app.
                </p>
              ) : hfStatus === null ? (
                <p className="settings-description">Checking MLX-LM installation...</p>
              ) : !hfStatus.isAppleSilicon ? (
                <p
                  className="settings-description"
                  style={{ color: "var(--color-warning, #d97706)" }}
                >
                  MLX-LM requires an Apple Silicon Mac running macOS arm64.
                </p>
              ) : hfStatus.mlxInstalled === "ok" ? (
                <p
                  className="settings-description"
                  style={{ color: "var(--color-success, #16a34a)" }}
                >
                  MLX-LM is installed and ready for native Metal inference.
                </p>
              ) : (
                <div>
                  <p
                    className="settings-description"
                    style={{ color: "var(--color-warning, #d97706)" }}
                  >
                    {hfStatus.mlxMessage || "MLX-LM is not installed."}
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
              <p className="settings-hint">
                MLX-LM runs the model locally on Apple Silicon and does not require an API key.
              </p>
            </div>

            <div className="settings-section">
              <h3>Recommended MLX Models</h3>
              <p className="settings-description">
                Choose a quantized MLX model, or enter any compatible Hugging Face model ID above.
              </p>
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
              <h3>Server Control</h3>
              <p className="settings-description">
                Start MLX-LM with the selected model. CoWork connects to its local OpenAI-compatible
                API at <code>http://localhost:8080/v1</code>. This server is shared with HuggingFace
                Local AI, so stop one runtime before starting the other.
              </p>
              {window.coworkBrowserHost === true && !canManageLocalAiRuntime && (
                <p className="settings-description" role="status">
                  Server controls are unavailable in this browser session. Use the desktop app to
                  start or stop the local model server.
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
                    ? "Local server status is unavailable in this browser session."
                    : hfServerStatus?.serverRunning
                      ? `Server running${hfServerStatus.models?.length ? ` · ${hfServerStatus.models[0]}` : ""}`
                      : hfServerStatus?.processAlive
                        ? "Starting… (model may be downloading)"
                        : "Server not running"}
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
                  {startingServer ? "Starting..." : "Start MLX Server"}
                </button>
                <button
                  type="button"
                  className="button-small button-secondary"
                  onClick={handleMlxStopServer}
                  disabled={
                    !canManageLocalAiRuntime || stoppingServer || !hfServerStatus?.processAlive
                  }
                >
                  {stoppingServer ? "Stopping..." : "Stop Server"}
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
              <h3>AWS Region</h3>
              <select
                className="settings-select"
                value={awsRegion}
                onChange={(e) => setAwsRegion(e.target.value)}
              >
                <option value="us-east-1">US East (N. Virginia)</option>
                <option value="us-west-2">US West (Oregon)</option>
                <option value="eu-west-1">Europe (Ireland)</option>
                <option value="eu-central-1">Europe (Frankfurt)</option>
                <option value="ap-northeast-1">Asia Pacific (Tokyo)</option>
                <option value="ap-southeast-1">Asia Pacific (Singapore)</option>
                <option value="ap-southeast-2">Asia Pacific (Sydney)</option>
              </select>
            </div>

            <div className="settings-section">
              <h3>AWS Credentials</h3>

              <label className="settings-checkbox">
                <input
                  type="checkbox"
                  checked={useDefaultCredentials}
                  onChange={(e) => setUseDefaultCredentials(e.target.checked)}
                />
                <span>Use default credential chain (recommended)</span>
              </label>

              {useDefaultCredentials ? (
                <div className="settings-subsection">
                  <p className="settings-description">
                    Uses AWS credentials from environment variables, shared credentials file
                    (~/.aws/credentials), or IAM role.
                  </p>
                  <input
                    type="text"
                    className="settings-input"
                    placeholder="AWS Profile (optional, e.g., 'default')"
                    value={awsProfile}
                    onChange={(e) => setAwsProfile(e.target.value)}
                  />
                </div>
              ) : (
                <div className="settings-subsection">
                  <input
                    type="text"
                    className="settings-input"
                    placeholder="AWS Access Key ID"
                    value={awsAccessKeyId}
                    onChange={(e) => setAwsAccessKeyId(e.target.value)}
                  />
                  <input
                    type={secretFieldInputType(awsSecretAccessKey)}
                    className="settings-input"
                    placeholder="AWS Secret Access Key"
                    value={awsSecretAccessKey}
                    onChange={(e) => setAwsSecretAccessKey(e.target.value)}
                  />
                </div>
              )}
            </div>

            <div className="settings-section">
              <h3>Model</h3>
              <p className="settings-description">
                Select a Claude model from AWS Bedrock.{" "}
                <button
                  className="button-small button-secondary"
                  onClick={loadBedrockModels}
                  disabled={loadingBedrockModels}
                  style={{ marginLeft: "8px" }}
                >
                  {loadingBedrockModels ? "Loading..." : "Refresh Models"}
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
                  placeholder="Select a model..."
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
            <div className="settings-section">
              <h3>Ollama Server URL</h3>
              <p className="settings-description">
                URL of your Ollama server. Default is http://localhost:11434 for local
                installations.
              </p>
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
                  {loadingOllamaModels ? "Loading..." : "Refresh Models"}
                </button>
              </div>
            </div>

            <div className="settings-section">
              <h3>Model</h3>
              <p className="settings-description">
                Select from models available on your Ollama server, or enter a custom model name.
              </p>
              {ollamaModels.length > 0 ? (
                <SearchableSelect
                  options={ollamaModels.map((model) => ({
                    value: model.name,
                    label: model.name,
                    description: formatBytes(model.size),
                  }))}
                  value={ollamaModel}
                  onChange={setOllamaModel}
                  placeholder="Select a model..."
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
              <p className="settings-hint">
                Don't have models? Run <code>ollama pull llama3.2</code> to download a model.
              </p>
            </div>

            <div className="settings-section">
              <h3>API Key (Optional)</h3>
              <p className="settings-description">
                Only needed if connecting to a remote Ollama server that requires authentication.
              </p>
              <input
                type={secretFieldInputType(ollamaApiKey)}
                className="settings-input"
                placeholder="Optional API key for remote servers"
                value={ollamaApiKey}
                onChange={(e) => setOllamaApiKey(e.target.value)}
              />
            </div>
          </>
        )}

        <div className="settings-section profile-routing-section">
          <h3>Profile-Based Routing</h3>
          <p className="settings-description">
            Route strong tasks (planning/verification) and cheap execution tasks to different models
            for this provider.
          </p>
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
            <span>Enable profile-based routing</span>
          </label>

          {routingEnabled && (
            <div className="profile-routing-content">
              <div className="profile-routing-models">
                <div className="settings-subsection">
                  <h4>Strong / Planning Model</h4>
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
                  <h4>Cheap / Execution Model</h4>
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
                  <h4>Automated Tasks Model</h4>
                  <p className="settings-hint">
                    Optional. Dedicated model for cron, scheduled, and improvement tasks. When set,
                    uses faster/cheaper models (e.g. gpt-4o-mini, nano). Leave empty to use the
                    execution model above.
                  </p>
                  <select
                    className="settings-select"
                    value={automatedTaskRoutingModel}
                    onChange={(e) =>
                      setProviderRoutingConfig(currentProviderType, {
                        automatedTaskModelKey: e.target.value || undefined,
                      })
                    }
                  >
                    <option value="">Use execution model</option>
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
                  Use same model for both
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
                <span>Prefer strong model for verification tasks</span>
              </label>

              {routingModelsIdentical && (
                <p className="settings-hint">
                  Strong and cheap models are identical, so routing will not change model
                  cost/quality.
                </p>
              )}

              <div className="settings-subsection routing-runtime-panel">
                <div className="routing-runtime-header">
                  <h4>Live routing</h4>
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
                    Refresh
                  </button>
                </div>
                {routingRuntime ? (
                  <>
                    <div className="routing-runtime-grid">
                      <div className="routing-runtime-item">
                        <span>Active provider</span>
                        <strong>{routingRuntime.activeProvider}</strong>
                      </div>
                      <div className="routing-runtime-item">
                        <span>Active model</span>
                        <strong>{routingRuntime.activeModel}</strong>
                      </div>
                      <div className="routing-runtime-item">
                        <span>Route reason</span>
                        <strong>{routingRuntime.routeReason.replace("_", " ")}</strong>
                      </div>
                      <div className="routing-runtime-item">
                        <span>Fallback</span>
                        <strong>{routingRuntime.fallbackOccurred ? "Used" : "Not used"}</strong>
                      </div>
                    </div>
                    <p className="settings-hint">
                      Current provider/model: {routingRuntime.currentProvider} /{" "}
                      {routingRuntime.currentModel}
                      {routingRuntime.manualOverride
                        ? " Manual override is active."
                        : " Automatic routing is active."}
                    </p>
                    {routingRuntime.fallbackChain.length > 0 && (
                      <ul className="routing-runtime-fallbacks">
                        {routingRuntime.fallbackChain.map((step, index) => (
                          <li key={`${step.providerType}:${step.modelKey}:${index}`}>
                            <strong>{step.providerType}</strong> / {step.modelKey} - {step.reason}
                            {step.success ? " (success)" : " (failed)"}
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                ) : (
                  <p className="settings-hint">
                    No live routing snapshot yet. Open a task or refresh after a route change.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="settings-section">
          <h3>Provider Failover</h3>
          <p className="settings-description">
            Configure ordered fallback providers/models for {currentProviderLabel}. Each LLM
            provider keeps its own failover chain and retry cooldown. Task-level provider or model
            overrides skip automatic failover.
          </p>

          <div className="settings-subsection" style={{ marginBottom: "12px" }}>
            <label className="settings-label">Retry primary after (seconds)</label>
            <input
              className="settings-input"
              type="number"
              min={0}
              max={3600}
              step={1}
              value={providerFailover.failoverPrimaryRetryCooldownSeconds ?? ""}
              placeholder="60"
              onChange={(e) =>
                setProviderRoutingConfig(currentProviderType, {
                  failoverPrimaryRetryCooldownSeconds:
                    e.target.value.trim().length === 0
                      ? undefined
                      : Math.max(0, Math.min(3600, Math.floor(Number(e.target.value) || 0))),
                })
              }
            />
            <p className="settings-hint">
              How long to stay on a fallback route before trying this provider&apos;s primary route
              again. Leave blank for the default of 60 seconds. Set to 0 to retry the primary on the
              next route refresh.
            </p>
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
                    <label className="settings-label">Backup provider #{index + 1}</label>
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
                    <label className="settings-label">Fallback model</label>
                    <SearchableSelect
                      options={[
                        { value: "", label: "Use provider default" },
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
                      placeholder="Use provider default"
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
                      Up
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
                      Down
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
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="settings-hint">
              No backup providers configured yet for {currentProviderLabel}. Add at least one to
              enable ordered failover for this provider.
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
                  ? "You can configure up to five backup providers."
                  : configuredFallbackProviderOptions.some(
                        (provider) => provider.type !== currentProviderType,
                      )
                    ? undefined
                    : "Configure another provider before adding a backup."
              }
              disabled={
                configuredFallbackProviderOptions.filter(
                  (provider) => provider.type !== currentProviderType,
                ).length === 0 || currentFailoverProviders.length >= 5
              }
            >
              Add backup provider
            </button>
            <p className="settings-hint">
              Backups run in order from top to bottom. Leave the model blank to use that
              provider&apos;s default model.
            </p>
          </div>
        </div>

        {testResult && (
          <div className={`test-result ${testResult.success ? "success" : "error"}`}>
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
                Connection successful!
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
                    const error = testResult.error || "Connection failed";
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

        <div className="settings-section" style={{ marginTop: "16px" }}>
          <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
            <input
              type="checkbox"
              checked={settings.modelMetadataAutoRefresh === true}
              onChange={(event) => {
                const enabled = event.target.checked;
                setSettings((prev) => ({ ...prev, modelMetadataAutoRefresh: enabled }));
              }}
            />
            Refresh model prices and context limits daily
          </label>
          <p className="settings-hint">
            Off by default. CoWork ships with a price list that is updated with each release. When
            on, CoWork downloads the public models.dev catalogue once a day (one anonymous request,
            no prompts, usage or identifiers) so cost estimates stay current between releases.
          </p>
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
            <Suspense fallback={<div className="settings-loading">Loading settings...</div>}>
              {window.coworkBrowserHost === true &&
              (!BROWSER_SETTINGS_METHODS[activeTab] ||
                !hasHostMethods(...BROWSER_SETTINGS_METHODS[activeTab]!)) ? (
                <section className="settings-section" role="status">
                  <h2>This setting is unavailable on this browser host</h2>
                  <p className="settings-description">
                    The host does not expose this settings service yet. Configure it in the desktop
                    app. Your saved host settings remain in effect.
                  </p>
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
                  <div className="system-security-panel-header">
                    <h2>System &amp; Security</h2>
                    <p className="settings-description">
                      Manage local profiles, app presence, safety limits, permissions, and
                      organization controls from one place.
                    </p>
                  </div>
                  <SystemSettingsSection
                    className="system-security-section--profiles"
                    icon={<User {...S} />}
                    title="Profiles"
                    description="Keep user data isolated, switch profiles, and move profile bundles between machines."
                  >
                    <ProfileSettings />
                  </SystemSettingsSection>
                  <SystemSettingsSection
                    className="system-security-section--tray"
                    icon={<Monitor {...S} />}
                    title={
                      platform === "win32"
                        ? "System Tray"
                        : platform === "darwin"
                          ? "Menu Bar"
                          : "Tray"
                    }
                    description="Control how CoWork appears in the operating system and when it sends desktop alerts."
                  >
                    <TraySettings />
                  </SystemSettingsSection>
                  <SystemSettingsSection
                    className="system-security-section--safety"
                    icon={<Shield {...S} />}
                    title="Safety Limits"
                    description="Set budget, iteration, command, browser, and model guardrails for automated work."
                  >
                    <GuardrailSettings />
                  </SystemSettingsSection>
                  <SystemSettingsSection
                    className="system-security-section--permissions"
                    icon={<ShieldCheckIcon {...S} />}
                    title="Permissions"
                    description="Tune the default approval experience and manage profile or workspace-specific rules."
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
                    title="Password Managers"
                    description="Read provider keys and connector secrets from 1Password or Bitwarden instead of storing them in CoWork."
                  >
                    <PasswordManagersSettings />
                  </SystemSettingsSection>
                  <SystemSettingsSection
                    icon={<Shield {...S} />}
                    title="SPACE sandbox"
                    description="Choose remote Linux execution and the files it may exchange for this workspace."
                  >
                    <SpaceSandboxSettings workspaceId={workspaceId} />
                  </SystemSettingsSection>
                  <SystemSettingsSection
                    className="system-security-section--admin"
                    icon={<Building2 {...S} />}
                    title="Admin Policies"
                    description="Apply organization-level limits for plugin packs, connectors, installation, agents, and security enforcement."
                  >
                    <AdminPoliciesPanel />
                  </SystemSettingsSection>
                  <SystemSettingsSection
                    className="system-security-section--agent-security"
                    icon={<ShieldCheckIcon {...S} />}
                    title="Agent Security"
                    description="Monitor Numbat runtime health, findings, rules, scans, and external-agent hooks."
                  >
                    <AgentSecurityPanel />
                  </SystemSettingsSection>
                  <SystemSettingsSection
                    icon={<ShieldCheckIcon {...S} />}
                    title="Lifecycle hooks"
                    description="Approve the commands a workspace runs before or after the agent's tools, after file edits, and when a session finishes."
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
                      <div className="more-channels-header">
                        <h2>More Channels</h2>
                        <p className="settings-description">
                          Configure additional messaging platforms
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
                <div className="more-channels-panel">
                  <div className="more-channels-header">
                    <h2>Jev</h2>
                    <p className="settings-description">
                      Use Jev for automatic agent-team selection in collaborative tasks. It does not
                      replace your chat model.
                    </p>
                  </div>
                  <div className="more-channels-content">{renderJevSettingsSection()}</div>
                </div>
              ) : activeTab === "aimodels" ? (
                <div className="more-channels-panel">
                  <div className="more-channels-header">
                    <h2>AI & Models</h2>
                    <p className="settings-description">
                      Configure AI model, image model, video model, and web search
                    </p>
                  </div>
                  <div className="more-channels-tabs">
                    <button
                      className={`more-channels-tab ${activeAIModelsSubTab === "llm" ? "active" : ""}`}
                      onClick={() => setActiveAIModelsSubTab("llm")}
                    >
                      <Layers {...S} />
                      <span>AI Model</span>
                    </button>
                    <button
                      className={`more-channels-tab ${activeAIModelsSubTab === "image" ? "active" : ""}`}
                      onClick={() => setActiveAIModelsSubTab("image")}
                    >
                      <ImageIcon {...S} />
                      <span>Image Model</span>
                    </button>
                    <button
                      className={`more-channels-tab ${activeAIModelsSubTab === "video" ? "active" : ""}`}
                      onClick={() => setActiveAIModelsSubTab("video")}
                    >
                      <Film {...S} />
                      <span>Video Model</span>
                    </button>
                    <button
                      className={`more-channels-tab ${activeAIModelsSubTab === "search" ? "active" : ""}`}
                      onClick={() => setActiveAIModelsSubTab("search")}
                    >
                      <Search {...S} />
                      <span>Web Search</span>
                    </button>
                  </div>
                  <div className="more-channels-content">
                    {activeAIModelsSubTab === "llm" && renderLLMPanel()}
                    {activeAIModelsSubTab === "image" &&
                      (window.coworkBrowserHost &&
                      !hasHostMethods("getImageSettings", "saveImageSettings") ? (
                        <p role="status">
                          Image provider configuration is unavailable on this browser host.
                          Configure it in the desktop app.
                        </p>
                      ) : (
                        renderImagePanel()
                      ))}
                    {activeAIModelsSubTab === "video" &&
                      (window.coworkBrowserHost &&
                      !hasHostMethods("getVideoSettings", "saveVideoSettings") ? (
                        <p role="status">
                          Video provider configuration is unavailable on this browser host.
                          Configure it in the desktop app.
                        </p>
                      ) : (
                        renderVideoPanel()
                      ))}
                    {activeAIModelsSubTab === "search" &&
                      (window.coworkBrowserHost &&
                      !hasHostMethods("getSearchSettings", "saveSearchSettings") ? (
                        <p role="status">
                          Search provider configuration is unavailable on this browser host.
                          Configure it in the desktop app.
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
                    <h2>Automations</h2>
                    <p className="settings-description">
                      Routines first, then queueing, workflow intelligence, and the lower-level
                      automation engines that routines compile into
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
                    <h2>Skills</h2>
                    <p className="settings-description">
                      Manage custom skills and browse the Skill Store
                    </p>
                  </div>
                  <div className="more-channels-tabs">
                    <button
                      className={`more-channels-tab ${activeSkillsSubTab === "custom" ? "active" : ""}`}
                      onClick={() => setActiveSkillsSubTab("custom")}
                      disabled={!hasHostMethods("listCustomSkills", "getCustomSkillSettings")}
                      title={
                        !hasHostMethods("listCustomSkills", "getCustomSkillSettings")
                          ? "Manage custom skill files in the desktop app"
                          : undefined
                      }
                    >
                      <Wrench {...S} />
                      <span>Custom Skills</span>
                    </button>
                    <button
                      className={`more-channels-tab ${activeSkillsSubTab === "store" ? "active" : ""}`}
                      onClick={() => setActiveSkillsSubTab("store")}
                    >
                      <Store {...S} />
                      <span>Skill Store</span>
                    </button>
                  </div>
                  <div className="more-channels-content">
                    {activeSkillsSubTab === "custom" &&
                      (hasHostMethods("listCustomSkills", "getCustomSkillSettings") ? (
                        <SkillsSettings />
                      ) : (
                        <p className="settings-description">
                          Manage custom skill files in the desktop app. Browse installed skills and
                          catalogs in Skill Store.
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
                    <h2>Integrations</h2>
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
                      <span>Git</span>
                    </button>
                    <button
                      className={`more-channels-tab ${activeIntegrationsSubTab === "connectors" ? "active" : ""}`}
                      onClick={() => setActiveIntegrationsSubTab("connectors")}
                    >
                      <LayoutGrid {...S} />
                      <span>Connectors</span>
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
                      <span>Identity</span>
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
                    <h2>Access</h2>
                    <p className="settings-description">Remote access and web access</p>
                  </div>
                  <div className="more-channels-tabs">
                    <button
                      className={`more-channels-tab ${activeAccessSubTab === "controlplane" ? "active" : ""}`}
                      onClick={() => setActiveAccessSubTab("controlplane")}
                    >
                      <Monitor {...S} />
                      <span>Remote Access</span>
                    </button>
                    <button
                      className={`more-channels-tab ${activeAccessSubTab === "webaccess" ? "active" : ""}`}
                      onClick={() => setActiveAccessSubTab("webaccess")}
                    >
                      <Monitor {...S} />
                      <span>Web Access</span>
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
                <div className="settings-loading">Loading settings...</div>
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
