import { useTranslation } from "../../i18n/useTranslation";
import { usePositionUpdates } from "../../hooks/usePositionUpdates";
import { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo } from "react";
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
import { getModelAccessDescriptor } from "../../../shared/model-access";
import { Check, ChevronRight } from "lucide-react";
import { LLMProviderIcon } from "../llm-provider-icons";
import {
  conversationPickerCopy,
  getAccessKindLabel,
  getReasoningEffortLabel,
} from "../../i18n/conversation-pickers";
import { ModelSourcePicker } from "./ModelSourcePicker";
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

type ModelPickerView = "quick" | "advanced";
/** Room above the trigger that fits the quick controls; with less, the menu may open downward. */
const MENU_COMFORTABLE_ROOM = 300;
/** Space kept between the menu and the trigger, and between the menu and the edge of the view. */
const MENU_GAPS = 8 + 12;
type ReasoningEffortOption = ReturnType<typeof getLlmReasoningEffortOptions>[number];

interface QuickModelPickerProps {
  providerType: LLMProviderType;
  providerLabel: string;
  accessLabel: string;
  selectedModelLabel: string;
  selectedModelInfo?: LLMModelInfo;
  selectedReasoningEffort?: LLMReasoningEffort;
  reasoningEffortOptions: ReasoningEffortOption[];
  onReasoningEffortChange: (reasoningEffort: LLMReasoningEffort) => void;
  onOpenAdvanced: () => void;
  /** Set while Claude Code can be picked in place of the model. */
  claudeCode?: ClaudeCodeChoice;
}

function QuickModelPicker({
  providerType,
  providerLabel,
  accessLabel,
  selectedModelLabel,
  selectedModelInfo,
  selectedReasoningEffort,
  reasoningEffortOptions,
  onReasoningEffortChange,
  onOpenAdvanced,
  claudeCode,
}: QuickModelPickerProps) {
  const isCalm = useIsCalmTheme();
  const { language, t } = useTranslation();
  const pickerCopy = conversationPickerCopy[language];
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
    pickerCopy.reasoningEffort.descriptions[selectedOption?.value || "medium"] ||
    t("conversationPicker.reasoningEffort.chooseHowMuch");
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
        {modelDetail && (
          <span className="model-quick-model-detail" title={modelDetail}>
            {modelDetail}
          </span>
        )}
      </span>
    </>
  );

  return (
    <div
      className="model-dropdown-panel model-quick-panel"
      role="dialog"
      aria-label={t("conversationPicker.reasoningEffort.controlsAria", {
        providerLabel,
        accessLabel,
      })}
    >
      <div className="model-quick-model-copy">
        {modelCopy}
        {claudeCode && <Check size={15} aria-label="In use" />}
      </div>

      {reasoningEffortOptions.length > 0 ? (
        <div
          className="model-quick-effort-control"
          aria-label={t("conversationPicker.reasoningEffort.effort")}
        >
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
              aria-label={t("conversationPicker.reasoningEffort.effort")}
              aria-valuetext={
                selectedOption
                  ? getReasoningEffortLabel(selectedOption, language)
                  : t("conversationPicker.reasoningEffort.default")
              }
              onChange={(event) => {
                const nextOption = reasoningEffortOptions[Number(event.currentTarget.value)];
                if (nextOption) onReasoningEffortChange(nextOption.value);
              }}
            />
          </div>
          {isCalm && selectedOption && (
            <p className="model-quick-effort-caption" aria-hidden="true" lang={language}>
              <strong>{getReasoningEffortLabel(selectedOption, language)}</strong>
              <span>
                {pickerCopy.reasoningEffort.descriptions[selectedOption.value] ||
                  t("conversationPicker.reasoningEffort.depthForNext")}
              </span>
            </p>
          )}
        </div>
      ) : (
        <div className="model-quick-empty-state" lang={language}>
          {t("conversationPicker.reasoningEffort.noControl")}
        </div>
      )}

      <button
        ref={customRef}
        type="button"
        className="model-quick-custom"
        onClick={onOpenAdvanced}
        aria-label={t("conversationPicker.reasoningEffort.openCustomPicker")}
        lang={language}
      >
        <strong>{t("conversationPicker.reasoningEffort.custom")}</strong>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
      {claudeCode && <ClaudeCodeOption choice={claudeCode} />}
    </div>
  );
}

/** The quick controls while Claude Code is picked: its own model and reasoning. */
export function ClaudeCodeQuickPanel({
  claudeCode,
  modelLabel,
  onUseModel,
  onOpenAdvanced,
}: {
  claudeCode: ClaudeCodeChoice;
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
      {claudeCode.session?.error && (
        <p className="claude-code-warning" role="alert">
          {claudeCode.session.error}
        </p>
      )}
      {claudeCode.session ? (
        <p className="claude-code-switch-note">
          Another provider gets this conversation with your next message and works in CoWork, with
          the access set here.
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
  modelLabel,
  onUseModel,
  onOpenAdvanced,
}: {
  choice: AgentChoice & { chosen: NonNullable<AgentChoice["chosen"]> };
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
      {choice.session ? (
        <>
          <p className="claude-code-switch-note">
            Another provider gets this conversation with your next message and works in CoWork, with
            the access set here.
          </p>
          <button type="button" className="model-quick-custom" onClick={onOpenAdvanced}>
            <strong>Use another provider</strong>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </>
      ) : (
        <button type="button" className="model-quick-custom" onClick={onUseModel}>
          <strong>Use {modelLabel} instead</strong>
        </button>
      )}
    </div>
  );
}

// Searchable Model Dropdown Component
export interface ModelDropdownProps {
  models: LLMModelInfo[];
  selectedModel: string;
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
  models,
  selectedModel,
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
  const { language, t } = useTranslation();

  const [providerModelCache, setProviderModelCache] = useState<Record<string, LLMModelInfo[]>>({});
  const [providerLoads, setProviderLoads] = useState<
    Record<string, "loading" | "error" | undefined>
  >({});
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const closeDropdown = useCallback(() => {
    setIsOpen(false);
    setPickerView("quick");
  }, []);

  const closeAndRestoreFocus = useCallback(() => {
    closeDropdown();
    triggerRef.current?.focus({ preventScroll: true });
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
  const selectedModelLabel =
    selectedModelInfo?.displayName ||
    selectedModel ||
    t("conversationPicker.reasoningEffort.selectModel");
  const claudeCodeChosen = claudeCode?.chosen === true;
  const agent = agents?.chosen ?? null;
  const agentModel = agent && describeAgentModel(agent, agents?.choices ?? {});
  const ownProgram = claudeCodeChosen ? "Claude Code" : agent?.name;
  const currentProviderLabel =
    configuredProviders.find((provider) => provider.type === selectedProvider)?.name ||
    selectedProvider;
  const currentAccess = getModelAccessDescriptor(selectedProvider);
  const currentAccessLabel = getAccessKindLabel(currentAccess.kind, language);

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
  const effectiveEffortOption = reasoningEffortOptions.find(
    (option) => option.value === effectiveReasoningEffort,
  );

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

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen && e.key === "ArrowDown") {
      e.preventDefault();
      setIsOpen(true);
    }
  };

  const handleOpenProviders = () => {
    closeDropdown();
    onOpenSettings?.("llm");
  };
  return (
    <div
      className={`model-dropdown-container ${align === "right" ? "align-right" : ""} ${variant === "label" ? "model-dropdown-container-label" : ""}`}
      ref={containerRef}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`${variant === "label" ? "model-label-subtle" : "model-selector"} ${isOpen ? "open" : ""}`}
        title={
          ownProgram
            ? t("conversationPicker.reasoningEffort.ownProgramTitle", {
                program: ownProgram,
                modelSuffix: agentModel ? ` (${agentModel.name})` : "",
              })
            : `${currentProviderLabel}: ${selectedModelLabel} (${currentAccessLabel})`
        }
        aria-label={
          ownProgram
            ? t("conversationPicker.reasoningEffort.ownProgramAria", { program: ownProgram })
            : t("conversationPicker.reasoningEffort.changeModelAria", {
                providerLabel: currentProviderLabel,
                modelLabel: selectedModelLabel,
              })
        }
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => {
          if (isOpen) {
            closeDropdown();
            return;
          }
          setPickerView("quick");
          setIsOpen(true);
        }}
        onKeyDown={handleKeyDown}
      >
        {agent ? (
          <AgentIcon program={agent.program} size={14} />
        ) : (
          <LLMProviderIcon
            provider={claudeCodeChosen ? "claude-code" : selectedProvider}
            size={14}
          />
        )}
        {/* The logo stands for Claude Code; the button's label and tooltip name it. */}
        <span className="model-label-text" hidden={claudeCodeChosen}>
          {claudeCodeChosen ? null : (agent?.name ?? selectedModelLabel)}
        </span>
        {agentModel?.chosen && (
          <span className="model-selector-effort">{agentModel.name.split("/").pop()}</span>
        )}
        {claudeCodeChosen && describeClaudeCodeOptions(claudeCode.options) && (
          <span className="model-selector-effort">
            {describeClaudeCodeOptions(claudeCode.options)}
          </span>
        )}
        {effectiveReasoningEffort && !ownProgram && (
          <span className="model-selector-effort">
            {effectiveEffortOption
              ? getReasoningEffortLabel(effectiveEffortOption, language)
              : null}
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
      {isOpen && (
        <div
          className={`model-dropdown ${pickerView === "quick" ? "model-dropdown-quick" : "model-dropdown-advanced"} ${align === "right" ? "align-right" : ""}${opensDown ? " opens-down" : ""}`}
        >
          {pickerView === "quick" && claudeCodeChosen ? (
            <ClaudeCodeQuickPanel
              claudeCode={claudeCode}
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
              modelLabel={selectedModelLabel}
              onUseModel={() => {
                void agents.onChoose(null, {});
                closeAndRestoreFocus();
              }}
              onOpenAdvanced={() => setPickerView("advanced")}
            />
          ) : pickerView === "quick" ? (
            <QuickModelPicker
              providerType={selectedProvider}
              providerLabel={currentProviderLabel}
              accessLabel={currentAccessLabel}
              selectedModelLabel={selectedModelLabel}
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
              providers={configuredProviders}
              selectedProvider={selectedProvider}
              selectedModel={selectedModel}
              modelInUse={!ownProgram}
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
              onBack={() => setPickerView("quick")}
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
