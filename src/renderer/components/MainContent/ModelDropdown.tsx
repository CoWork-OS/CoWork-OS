import { usePositionUpdates } from "../../hooks/usePositionUpdates";
import {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useRef,
  useMemo,
  useImperativeHandle,
} from "react";
import type {
  LLMModelInfo,
  LLMProviderInfo,
  LLMProviderType,
  LLMReasoningEffort,
} from "../../../shared/types";
import {
  getLlmModelDefaultReasoningEffort,
  getLlmModelReasoningEfforts,
  getLlmReasoningEffortOptions,
} from "../../../shared/llm-model-selection";
import type { ClaudeCodeLimits } from "../../../shared/claude-code-runtime";
import {
  CapacityDetails,
  DraftCapacity,
  backupSource,
  type BackupReview,
  planCapacity,
  providerAccess,
  type ModelCapacity,
} from "./ProviderCapacity";
import { Check, ChevronRight } from "lucide-react";
import { LLMProviderIcon } from "../llm-provider-icons";
import { ModelSourcePicker } from "./ModelSourcePicker";
import { ModelFavorites } from "./ModelFavorites";
import {
  ClaudeCodeOption,
  ClaudeCodeOptionsPicker,
  type ClaudeCodeChoice,
} from "../ClaudeCodeComposer";
import { describeClaudeCodeOptions } from "../../claude-code/options";
import { useIsCalmTheme } from "../../hooks/useIsCalmTheme";
import type { SettingsTab } from "./main-content-types";
import { describeAgentModel, type AgentChoice } from "../../connected-agents/use-connected-agents";
import { AgentIcon } from "../AgentIcon";
import { canContinueChats, requestContinueChat } from "../ContinueChat/open-continue-chat";
import { CLAUDE_CODE_CHATS } from "../../../shared/outside-chats";

type ModelPickerView = "quick" | "advanced";
/** Room above the trigger that fits the quick controls; with less, the menu may open downward. */
const MENU_COMFORTABLE_ROOM = 300;
/** Space kept between the menu and the trigger, and between the menu and the edge of the view. */
const MENU_GAPS = 8 + 12;
type ReasoningEffortOption = ReturnType<typeof getLlmReasoningEffortOptions>[number];

const REASONING_EFFORT_DESCRIPTIONS: Partial<Record<LLMReasoningEffort, string>> = {
  low: "Quick responses for straightforward tasks",
  medium: "A balanced default for most tasks",
  high: "More deliberate analysis for harder work",
  extra_high: "Maximum depth on supported models",
  xhigh: "Maximum depth on supported models",
  max: "Maximum depth on supported models",
  ultra: "Deepest reasoning, with longer responses",
};

interface QuickModelPickerProps {
  favorites?: React.ReactNode;
  scopeLabel?: string;
  providerType: LLMProviderType;
  providerLabel: string;
  modelKey: string;
  capacity?: ModelCapacity;
  backup?: BackupReview;
  accessDetail: string;
  accessLabel: string;
  selectedModelLabel: string;
  /** Says which of two models does what, while profile-based routing is on. */
  routingNote?: string;
  selectedModelInfo?: LLMModelInfo;
  selectedReasoningEffort?: LLMReasoningEffort;
  reasoningEffortOptions: ReasoningEffortOption[];
  onReasoningEffortChange: (reasoningEffort: LLMReasoningEffort) => void;
  onOpenAdvanced: () => void;
  /** Set while Claude Code can be picked in place of the model. */
  claudeCode?: ClaudeCodeChoice;
}

function QuickModelPicker({
  favorites,
  scopeLabel,
  providerType,
  providerLabel,
  modelKey,
  capacity,
  backup,
  accessDetail,
  accessLabel,
  selectedModelLabel,
  routingNote,
  selectedModelInfo,
  selectedReasoningEffort,
  reasoningEffortOptions,
  onReasoningEffortChange,
  onOpenAdvanced,
  claudeCode,
}: QuickModelPickerProps) {
  const isCalm = useIsCalmTheme();
  const effortRef = useRef<HTMLInputElement>(null);
  const customRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const effort = effortRef.current;
    const initialControl = effort && !effort.disabled ? effort : customRef.current;
    initialControl?.focus({ preventScroll: true });
  }, []);
  const fallbackIndex = Math.max(
    0,
    reasoningEffortOptions.findIndex((option) => option.value === "medium"),
  );
  const selectedIndex = reasoningEffortOptions.findIndex(
    (option) => option.value === selectedReasoningEffort,
  );
  const sliderIndex = selectedIndex >= 0 ? selectedIndex : fallbackIndex;
  const selectedOption = reasoningEffortOptions[sliderIndex];
  const lastIndex = Math.max(reasoningEffortOptions.length - 1, 0);
  const progress = lastIndex > 0 ? (sliderIndex / lastIndex) * 100 : 100;
  const isEffortLocked = reasoningEffortOptions.length < 2;
  const effortDescription =
    REASONING_EFFORT_DESCRIPTIONS[selectedOption?.value || "medium"] ||
    "Choose how much reasoning to use for the next response.";
  // Calm says this under the slider already.
  const fallbackDetail = isCalm && selectedOption ? "" : effortDescription;
  const modelDescription = selectedModelInfo?.description?.trim() || "";
  const modelDetail =
    (modelDescription.toLowerCase().startsWith(selectedModelLabel.toLowerCase())
      ? modelDescription.slice(selectedModelLabel.length).trim()
      : modelDescription) || fallbackDetail;
  const modelCopy = (
    <>
      <span className="model-quick-model-icon" aria-hidden="true">
        <LLMProviderIcon provider={providerType} />
      </span>
      <span className="model-quick-model-text">
        <strong title={selectedModelLabel}>{selectedModelLabel}</strong>
        {(scopeLabel || modelDetail) && (
          <span className="model-quick-model-detail" title={modelDetail}>
            {scopeLabel ? `${scopeLabel} · ${providerLabel} · ${accessLabel}` : modelDetail}
          </span>
        )}
      </span>
    </>
  );

  return (
    <div
      className="model-dropdown-panel model-quick-panel"
      role="dialog"
      aria-label={`${providerLabel} model and reasoning controls (${accessLabel})`}
    >
      <div className="model-quick-model-copy">
        {modelCopy}
        {claudeCode && <Check size={15} aria-label="In use" />}
      </div>
      {routingNote && <span className="picker-access-detail">{routingNote}</span>}

      {reasoningEffortOptions.length > 0 ? (
        <div className="model-quick-effort-control" aria-label="Reasoning effort">
          <div
            className={`model-quick-effort-shell ${isEffortLocked ? "disabled" : ""}`}
            style={
              {
                "--model-quick-progress": `${progress}%`,
                "--model-quick-ratio": lastIndex > 0 ? sliderIndex / lastIndex : 1,
              } as React.CSSProperties
            }
          >
            {/* Markers render before the input so the thumb paints over them. */}
            <div className="model-quick-effort-markers" aria-hidden="true">
              {reasoningEffortOptions.map((option, index) => (
                <span
                  key={option.value}
                  className={`${index === sliderIndex ? "active" : ""} ${index < sliderIndex ? "filled" : ""}`}
                  style={
                    {
                      "--model-quick-marker": `${lastIndex > 0 ? (index / lastIndex) * 100 : 100}%`,
                    } as React.CSSProperties
                  }
                />
              ))}
            </div>
            <input
              ref={effortRef}
              className="model-quick-effort-range"
              type="range"
              min={0}
              max={lastIndex}
              step={1}
              value={sliderIndex}
              disabled={isEffortLocked}
              aria-label="Reasoning effort"
              aria-valuetext={selectedOption?.label || "Default"}
              onChange={(event) => {
                const nextOption = reasoningEffortOptions[Number(event.currentTarget.value)];
                if (nextOption) onReasoningEffortChange(nextOption.value);
              }}
            />
          </div>
          {isCalm && selectedOption && (
            <p className="model-quick-effort-caption" aria-hidden="true">
              <strong>{selectedOption.label}</strong>
              <span>
                {REASONING_EFFORT_DESCRIPTIONS[selectedOption.value] ||
                  "Reasoning depth for the next response"}
              </span>
            </p>
          )}
        </div>
      ) : (
        <div className="model-quick-empty-state">
          This model does not expose a reasoning-effort control.
        </div>
      )}

      {capacity ? (
        <CapacityDetails capacity={capacity} onBackup={onOpenAdvanced} backup={backup} />
      ) : (
        scopeLabel &&
        scopeLabel !== "This conversation" && (
          <DraftCapacity
            modelKey={modelKey}
            providerType={providerType}
            onBackup={onOpenAdvanced}
            backup={backup}
          />
        )
      )}
      <span className="picker-access-detail">{accessDetail}</span>
      {favorites}
      <button
        ref={customRef}
        type="button"
        className="model-quick-custom"
        onClick={onOpenAdvanced}
        aria-label="Open custom model picker · Choose model or agent"
      >
        <strong>Choose model or agent</strong>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
      {claudeCode && <ClaudeCodeOption choice={claudeCode} />}
    </div>
  );
}

/** The quick controls while Claude Code is picked: its own model and reasoning. */
export function ClaudeCodeQuickPanel({
  claudeCode,
  favorites,
  capacity,
  backup,
  modelLabel,
  onUseModel,
  onOpenAdvanced,
}: {
  claudeCode: ClaudeCodeChoice;
  favorites?: React.ReactNode;
  capacity?: ModelCapacity;
  backup?: BackupReview;
  /** The CoWork model a new session goes back to. */
  modelLabel: string;
  onUseModel: () => void;
  onOpenAdvanced: () => void;
}) {
  return (
    <div
      className="model-dropdown-panel model-quick-panel claude-code-quick"
      role="dialog"
      aria-label="Claude Code model and reasoning"
    >
      <div className="model-quick-model-copy">
        <span className="model-quick-model-text">
          <strong>Claude Code</strong>
          <span className="model-quick-model-detail">
            {claudeCode.session
              ? "Changes apply from your next message"
              : "Runs this session with its own sign-in"}
          </span>
        </span>
      </div>
      <ClaudeCodeOptionsPicker
        options={claudeCode.options}
        onChange={(options) => {
          // A failed save is shown below, by the session that owns it.
          void Promise.resolve(claudeCode.onOptionsChange(options)).catch(() => {});
        }}
      />
      {capacity ? (
        <CapacityDetails capacity={capacity} onBackup={onOpenAdvanced} backup={backup} />
      ) : (
        <span className="picker-access-detail">No current plan limits reported.</span>
      )}
      {claudeCode.session?.error && (
        <p className="claude-code-warning" role="alert">
          {claudeCode.session.error}
        </p>
      )}
      {favorites}
      {claudeCode.session ? (
        <p className="claude-code-switch-note">
          Review what to share and confirm access before continuing with another provider.
        </p>
      ) : (
        <button
          type="button"
          className="model-quick-custom"
          aria-label={`Use ${modelLabel} instead of Claude Code`}
          onClick={onUseModel}
        >
          <strong>Use {modelLabel} instead</strong>
        </button>
      )}
      {!claudeCode.session && <EarlierChats source={CLAUDE_CODE_CHATS} name="Claude Code" />}
      <button type="button" className="model-quick-custom" onClick={onOpenAdvanced}>
        <strong>Use another provider</strong>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

/** The quick controls while an added agent is picked. */
export function AgentQuickPanel({
  choice,
  favorites,
  capacity,
  backup,
  modelLabel,
  onUseModel,
  onOpenAdvanced,
}: {
  choice: AgentChoice & { chosen: NonNullable<AgentChoice["chosen"]> };
  favorites?: React.ReactNode;
  /** From the plan limits the agent reported, if it reports any. */
  capacity?: ModelCapacity;
  backup?: BackupReview;
  /** The CoWork model a new session goes back to. */
  modelLabel: string;
  onUseModel: () => void;
  onOpenAdvanced: () => void;
}) {
  const { chosen: agent } = choice;
  const model = describeAgentModel(agent, choice.choices);
  return (
    <div
      className="model-dropdown-panel model-quick-panel"
      role="dialog"
      aria-label={`${agent.name} model`}
    >
      <div className="model-quick-model-copy">
        <span className="model-quick-model-icon" aria-hidden="true">
          <AgentIcon program={agent.program} />
        </span>
        <span className="model-quick-model-text">
          <strong>{agent.name}</strong>
          <span className="model-quick-model-detail">
            {choice.session
              ? "Changes apply from your next message"
              : "Runs this session with its own sign-in"}
          </span>
        </span>
      </div>
      {choice.agents.some(({ id }) => id === agent.id) && (
        <button type="button" className="model-quick-custom" onClick={onOpenAdvanced}>
          <strong>{model ? `Model: ${model.name}` : "Model and options"}</strong>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      )}
      {capacity && (
        <CapacityDetails capacity={capacity} onBackup={onOpenAdvanced} backup={backup} />
      )}
      {favorites}
      {choice.session ? (
        <>
          <p className="claude-code-switch-note">
            Review what to share and confirm access before continuing with another provider.
          </p>
          <button type="button" className="model-quick-custom" onClick={onOpenAdvanced}>
            <strong>Use another provider</strong>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </>
      ) : (
        <>
          <button type="button" className="model-quick-custom" onClick={onUseModel}>
            <strong>Use {modelLabel} instead</strong>
          </button>
          <EarlierChats source={agent.id} name={agent.name} />
        </>
      )}
    </div>
  );
}

/** For a new session: go on with a chat that the program already has. */
function EarlierChats({ source, name }: { source: string; name: string }) {
  if (!canContinueChats()) return null;
  return (
    <button
      type="button"
      className="model-quick-custom"
      onClick={() => requestContinueChat({ source })}
    >
      <strong>Continue a {name} chat</strong>
      <ChevronRight size={16} aria-hidden="true" />
    </button>
  );
}

// Searchable Model Dropdown Component
export interface ModelDropdownProps {
  /** No source is implied for a second approach when the first is a program. */
  needsChoice?: boolean;
  /** Repository drafts expose the program and default effort before the first turn. */
  repositoryDraft?: boolean;
  searchRef?: React.Ref<() => void>;
  /** Keys that open the model search from the message box; named in the button's tooltip. */
  searchKeys?: { keys: string; ariaKeys: string };
  usage?: ModelCapacity;
  planLimits?: ClaudeCodeLimits;
  /** The draft, live conversation or comparison alternative this picker edits. */
  scopeLabel?: string;
  /** Current session access, distinct from the provider account used for billing. */
  sessionAccessLabel?: string;
  models: LLMModelInfo[];
  selectedModel: string;
  /** With profile-based routing, the model that carries out the steps; `selectedModel` plans. */
  stepModel?: string;
  selectedProvider: LLMProviderType;
  selectedReasoningEffort?: LLMReasoningEffort;
  providers?: LLMProviderInfo[];
  variant?: "button" | "label";
  align?: "left" | "right";
  onModelChange: (selection: {
    providerType?: LLMProviderType;
    modelKey: string;
    reasoningEffort?: LLMReasoningEffort;
  }) => void;
  onOpenSettings?: (tab?: SettingsTab) => void;
  /** Set while the person may run this session in their own Claude Code instead of a model. */
  claudeCode?: ClaudeCodeChoice;
  /** Set while the person may run this session in an agent they added. */
  agents?: AgentChoice;
}

export function ModelDropdown({
  needsChoice: missingSource,
  repositoryDraft,
  searchRef,
  searchKeys,
  usage,
  planLimits,
  scopeLabel,
  sessionAccessLabel,
  models,
  selectedModel,
  stepModel,
  selectedProvider,
  selectedReasoningEffort,
  providers = [],
  variant = "button",
  align = "left",
  onModelChange,
  onOpenSettings,
  claudeCode,
  agents,
}: ModelDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [opensDown, setOpensDown] = useState(false);
  const [pickerView, setPickerView] = useState<ModelPickerView>("quick");
  const [backupTab, setBackupTab] = useState<LLMProviderType>();
  const [providerModelCache, setProviderModelCache] = useState<Record<string, LLMModelInfo[]>>({});
  const [providerLoads, setProviderLoads] = useState<
    Record<string, "loading" | "error" | undefined>
  >({});
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchOrigin = useRef<HTMLElement | null>(null);

  const closeDropdown = useCallback(() => {
    searchOrigin.current = null;
    setIsOpen(false);
    setBackupTab(undefined);
    setPickerView("quick");
  }, []);

  const closeAndRestoreFocus = useCallback(() => {
    const origin = searchOrigin.current;
    closeDropdown();
    (origin?.isConnected ? origin : triggerRef.current)?.focus({ preventScroll: true });
  }, [closeDropdown]);

  useEffect(() => {
    setProviderModelCache((prev) => ({
      ...prev,
      [selectedProvider]: models,
    }));
  }, [models, selectedProvider]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        closeDropdown();
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [closeDropdown]);

  // The menu opens upward and is capped to the room there, so a short window can't push it
  // off-screen. On Home the composer sits high up, so it opens downward when that has more room.
  usePositionUpdates(
    isOpen,
    () => {
      const container = containerRef.current;
      if (!container) return;
      // The visible area: below the app header, inside every clipping ancestor.
      let top =
        parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue("--header-height"),
        ) || 0;
      let bottom = window.innerHeight;
      for (let el = container.parentElement; el; el = el.parentElement) {
        if (getComputedStyle(el).overflowY === "visible") continue;
        const rect = el.getBoundingClientRect();
        top = Math.max(top, rect.top);
        bottom = Math.min(bottom, rect.bottom);
      }
      const trigger = container.getBoundingClientRect();
      const above = Math.floor(trigger.top - top - MENU_GAPS);
      const below = Math.floor(bottom - trigger.bottom - MENU_GAPS);
      const down = above < MENU_COMFORTABLE_ROOM && below > above;
      setOpensDown(down);
      container.style.setProperty(
        "--model-dropdown-room",
        `${Math.max(down ? below : above, 160)}px`,
      );
    },
    containerRef,
  );
  useEffect(() => {
    if (!isOpen) containerRef.current?.style.removeProperty("--model-dropdown-room");
  }, [isOpen]);

  // Escape restores focus to the trigger from either picker surface.
  useEffect(() => {
    if (!isOpen) return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      closeAndRestoreFocus();
    };
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [closeAndRestoreFocus, isOpen]);

  const configuredProviders = useMemo(() => {
    const seen = new Set<string>();
    const list = providers.filter((provider) => provider.configured);
    const currentProvider = providers.find((provider) => provider.type === selectedProvider);
    if (currentProvider && !list.some((provider) => provider.type === currentProvider.type)) {
      list.unshift(currentProvider);
    }
    return list.filter((provider) => {
      if (seen.has(provider.type)) return false;
      seen.add(provider.type);
      return true;
    });
  }, [providers, selectedProvider]);

  const currentProviderModels = providerModelCache[selectedProvider] || models;
  const selectedModelInfo =
    currentProviderModels.find((model) => model.key === selectedModel) ||
    models.find((model) => model.key === selectedModel);
  const planModelLabel = selectedModelInfo?.displayName || selectedModel || "Select Model";
  const stepModelLabel =
    stepModel &&
    (currentProviderModels.find((model) => model.key === stepModel)?.displayName || stepModel);
  const selectedModelLabel = stepModelLabel
    ? `${planModelLabel} + ${stepModelLabel}`
    : planModelLabel;
  const routingNote = stepModelLabel
    ? `${planModelLabel} plans, ${stepModelLabel} carries out the steps. Choosing a model here uses only that one, and changing the effort uses only ${planModelLabel}.`
    : undefined;
  const claudeCodeChosen = claudeCode?.chosen === true;
  const agent = agents?.chosen ?? null;
  const agentModel = agent && describeAgentModel(agent, agents?.choices ?? {});
  const ownProgram = claudeCodeChosen ? "Claude Code" : agent?.name;
  const ownLimits = claudeCodeChosen ? planLimits : agent?.limits;
  const currentProviderLabel =
    configuredProviders.find((provider) => provider.type === selectedProvider)?.name ||
    selectedProvider;
  const currentAccess = providerAccess(selectedProvider, selectedModelInfo, stepModel);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!ownLimits) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, [ownLimits]);
  const capacity = ownLimits
    ? planCapacity(ownLimits, now, ownProgram)
    : ownProgram
      ? undefined
      : usage;
  const isDraft = scopeLabel && scopeLabel !== "This conversation";
  const disconnected = Boolean(
    isDraft &&
    !ownProgram &&
    providers.length &&
    !providers.some((entry) => entry.type === selectedProvider && entry.configured),
  );
  const needsSetup = disconnected && !providers.some((entry) => entry.configured);
  const needsChoice =
    missingSource || (needsSetup && Boolean(agents?.agents?.length || claudeCode));
  const setupOnly = needsSetup && !agents?.agents?.length && !claudeCode && Boolean(onOpenSettings);

  const selectedReasoningEfforts =
    selectedModelInfo?.reasoningEfforts ||
    getLlmModelReasoningEfforts(
      selectedProvider,
      selectedModel,
      selectedModelInfo?.openaiAuthMethod,
    );
  const reasoningEffortOptions = getLlmReasoningEffortOptions(
    selectedProvider,
    selectedModelInfo?.openaiAuthMethod,
    selectedReasoningEfforts,
  );
  // With no saved effort the provider sends none, which is the model's API default
  // (off for budget-thinking models), so show that rather than a generic "medium".
  const selectedModelDefaultEffort = getLlmModelDefaultReasoningEffort(
    selectedProvider,
    selectedModel,
  );
  const effectiveReasoningEffort =
    selectedReasoningEffort && selectedReasoningEfforts.includes(selectedReasoningEffort)
      ? selectedReasoningEffort
      : selectedModelDefaultEffort && selectedReasoningEfforts.includes(selectedModelDefaultEffort)
        ? selectedModelDefaultEffort
        : undefined;

  const loadProviderModels = useCallback(
    async (providerType: LLMProviderType) => {
      if (providerModelCache[providerType] || providerLoads[providerType] === "loading") return;
      setProviderLoads((previous) => ({ ...previous, [providerType]: "loading" }));
      try {
        const providerModels = await window.electronAPI.getProviderModels(providerType);
        setProviderModelCache((prev) => ({
          ...prev,
          [providerType]: providerModels || [],
        }));
        setProviderLoads((previous) => ({ ...previous, [providerType]: undefined }));
      } catch {
        setProviderLoads((previous) => ({ ...previous, [providerType]: "error" }));
      }
    },
    [providerModelCache, providerLoads],
  );

  const source = backupSource(
    configuredProviders,
    selectedProvider,
    selectedModelInfo,
    Boolean(ownProgram),
  );
  const backup = source && {
    label: source.label,
    open: () => {
      setBackupTab(source.type);
      void loadProviderModels(source.type);
      setPickerView("advanced");
    },
  };
  const selectModel = (
    providerType: LLMProviderType,
    modelKey: string,
    modelInfo?: LLMModelInfo,
  ) => {
    const reasoningEfforts =
      modelInfo?.reasoningEfforts ||
      getLlmModelReasoningEfforts(providerType, modelKey, modelInfo?.openaiAuthMethod);
    const modelDefaultEffort = getLlmModelDefaultReasoningEffort(providerType, modelKey);
    const reasoningEffort =
      selectedReasoningEffort && reasoningEfforts.includes(selectedReasoningEffort)
        ? selectedReasoningEffort
        : modelDefaultEffort && reasoningEfforts.includes(modelDefaultEffort)
          ? modelDefaultEffort
          : reasoningEfforts.includes("medium")
            ? "medium"
            : reasoningEfforts[0];

    if (claudeCodeChosen) claudeCode?.onChoose(false);
    if (agent && !agents?.session) void agents?.onChoose(null, {});
    onModelChange({
      providerType,
      modelKey,
      ...(reasoningEffort ? { reasoningEffort } : {}),
    });
    closeAndRestoreFocus();
  };

  const favorites = <ModelFavorites providers={configuredProviders} onSelect={selectModel} />;
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen && e.key === "ArrowDown") {
      e.preventDefault();
      if (setupOnly) return handleOpenProviders();
      if (needsChoice || disconnected || e.shiftKey) setPickerView("advanced");
      setIsOpen(true);
    }
  };

  const handleOpenProviders = () => {
    closeDropdown();
    onOpenSettings?.("llm");
  };
  useImperativeHandle(searchRef, () => () => {
    if (setupOnly) return handleOpenProviders();
    searchOrigin.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setBackupTab(undefined);
    setPickerView("advanced");
    setIsOpen(true);
  });
  return (
    <div
      className={`model-dropdown-container ${align === "right" ? "align-right" : ""} ${variant === "label" ? "model-dropdown-container-label" : ""}`}
      ref={containerRef}
    >
      <button
        ref={triggerRef}
        type="button"
        data-session-source={sessionAccessLabel ? "true" : undefined}
        aria-description={sessionAccessLabel ? `Access · ${sessionAccessLabel}` : undefined}
        className={`${variant === "label" ? "model-label-subtle" : "model-selector"} ${isOpen ? "open" : ""}`}
        title={
          needsChoice
            ? "Choose an agent or model"
            : needsSetup
              ? "Connect an AI account, installed agent or local model"
              : `${scopeLabel ? scopeLabel + " · " : ""}${
                  ownProgram
                    ? `This session runs in your own ${ownProgram}${agentModel ? ` (${agentModel.name})` : ""}`
                    : `${currentProviderLabel}: ${selectedModelLabel} (${currentAccess.label})`
                }${capacity?.warning ? " · " + capacity.summary : ""}${searchKeys ? ` (${searchKeys.keys})` : ""}`
        }
        aria-label={
          needsChoice
            ? `Change model source, ${scopeLabel} needs a choice`
            : needsSetup
              ? "Connect AI"
              : `${
                  ownProgram
                    ? `Change model source, currently ${ownProgram}`
                    : `Change model source, currently ${currentProviderLabel}, ${selectedModelLabel}`
                }${scopeLabel ? ", " + scopeLabel : ""}${capacity?.warning ? ", " + capacity.summary : ""}`
        }
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => {
          if (isOpen) {
            closeDropdown();
            return;
          }
          if (setupOnly) return handleOpenProviders();
          setPickerView(needsChoice || disconnected ? "advanced" : "quick");
          setIsOpen(true);
        }}
        onKeyDown={handleKeyDown}
        aria-keyshortcuts={`${searchKeys ? searchKeys.ariaKeys + " " : ""}ArrowDown Shift+ArrowDown`}
      >
        {scopeLabel === "Approach A" && <span className="model-comparison-label">A</span>}
        {needsChoice ? null : agent ? (
          <AgentIcon program={agent.program} size={14} />
        ) : (
          <LLMProviderIcon
            provider={claudeCodeChosen ? "claude-code" : selectedProvider}
            size={14}
          />
        )}
        <span
          className="model-label-text"
          hidden={claudeCodeChosen && !repositoryDraft && !sessionAccessLabel}
        >
          {needsChoice
            ? "Choose source"
            : needsSetup
              ? "Connect AI"
              : claudeCodeChosen
                ? repositoryDraft || sessionAccessLabel
                  ? "Claude Code"
                  : null
                : (agent?.name ?? selectedModelLabel)}
        </span>
        {agentModel?.chosen && (
          <span className="model-selector-effort">{agentModel.name.split("/").pop()}</span>
        )}
        {claudeCodeChosen && describeClaudeCodeOptions(claudeCode.options) && (
          <span className="model-selector-effort">
            {describeClaudeCodeOptions(claudeCode.options)}
          </span>
        )}
        {capacity?.warning && (
          <span className="picker-limit">{claudeCodeChosen ? "Plan limit" : "Budget"}</span>
        )}
        {repositoryDraft &&
          !needsChoice &&
          !effectiveReasoningEffort &&
          !ownProgram &&
          !needsSetup &&
          selectedReasoningEfforts.length > 0 && (
            <span
              className="model-selector-effort"
              title="The model chooses its default reasoning effort"
            >
              Default effort
            </span>
          )}
        {effectiveReasoningEffort && !ownProgram && !needsSetup && !needsChoice && (
          <span className="model-selector-effort">
            {
              reasoningEffortOptions.find((option) => option.value === effectiveReasoningEffort)
                ?.label
            }
          </span>
        )}
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className={`model-dropdown-chevron ${isOpen ? "chevron-up" : ""}`}
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {sessionAccessLabel && !isOpen && (
        <span className="session-source-detail" aria-hidden="true">
          <strong>{needsSetup ? "Connect AI" : (ownProgram ?? currentProviderLabel)}</strong>
          {!needsSetup && !ownProgram && <span>{selectedModelLabel}</span>}
          <span>Access · {sessionAccessLabel}</span>
        </span>
      )}
      {isOpen && (
        <div
          className={`model-dropdown ${pickerView === "quick" ? "model-dropdown-quick" : "model-dropdown-advanced"} ${align === "right" ? "align-right" : ""}${opensDown ? " opens-down" : ""}`}
        >
          {pickerView === "quick" && claudeCodeChosen ? (
            <ClaudeCodeQuickPanel
              claudeCode={claudeCode}
              favorites={favorites}
              capacity={capacity}
              backup={backup}
              modelLabel={selectedModelLabel}
              onUseModel={() => {
                claudeCode.onChoose(false);
                closeAndRestoreFocus();
              }}
              onOpenAdvanced={() => setPickerView("advanced")}
            />
          ) : pickerView === "quick" && agents && agent ? (
            <AgentQuickPanel
              choice={{ ...agents, chosen: agent }}
              favorites={favorites}
              capacity={capacity}
              backup={backup}
              modelLabel={selectedModelLabel}
              onUseModel={() => {
                void agents.onChoose(null, {});
                closeAndRestoreFocus();
              }}
              onOpenAdvanced={() => setPickerView("advanced")}
            />
          ) : pickerView === "quick" ? (
            <QuickModelPicker
              scopeLabel={scopeLabel}
              backup={backup}
              favorites={favorites}
              providerType={selectedProvider}
              providerLabel={currentProviderLabel}
              modelKey={selectedModel}
              capacity={capacity}
              accessDetail={currentAccess.detail}
              accessLabel={currentAccess.label}
              selectedModelLabel={selectedModelLabel}
              routingNote={routingNote}
              selectedModelInfo={selectedModelInfo}
              selectedReasoningEffort={effectiveReasoningEffort}
              reasoningEffortOptions={reasoningEffortOptions}
              onReasoningEffortChange={(reasoningEffort) =>
                onModelChange({
                  providerType: selectedProvider,
                  modelKey: selectedModel,
                  reasoningEffort,
                })
              }
              onOpenAdvanced={() => setPickerView("advanced")}
              claudeCode={claudeCode?.session ? undefined : claudeCode}
            />
          ) : (
            <ModelSourcePicker
              scopeLabel={scopeLabel}
              initialProvider={backupTab}
              providers={configuredProviders}
              selectedProvider={selectedProvider}
              selectedModel={selectedModel}
              modelInUse={!ownProgram && !needsChoice}
              selectedReasoningEffort={effectiveReasoningEffort}
              reasoningOptions={
                ownProgram
                  ? []
                  : reasoningEffortOptions.filter((option) =>
                      selectedReasoningEfforts.includes(option.value),
                    )
              }
              modelsByProvider={providerModelCache}
              providerLoads={providerLoads}
              onLoadProvider={(providerType) => void loadProviderModels(providerType)}
              onSelectModel={selectModel}
              onReasoningEffortChange={(reasoningEffort) =>
                onModelChange({
                  providerType: selectedProvider,
                  modelKey: selectedModel,
                  reasoningEffort,
                })
              }
              onBack={() => {
                setBackupTab(undefined);
                setPickerView("quick");
              }}
              onClose={closeAndRestoreFocus}
              onManageSources={handleOpenProviders}
              claudeCode={claudeCode}
              agents={agents}
            />
          )}
        </div>
      )}
    </div>
  );
}
