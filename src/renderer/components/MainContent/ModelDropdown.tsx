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
import { ChevronRight, Sparkles } from "lucide-react";
import { getLLMProviderIcon } from "../llm-provider-icons";
import { ModelSourcePicker } from "./ModelSourcePicker";
import {
  ClaudeCodeOption,
  ClaudeCodeOptionsPicker,
  type ClaudeCodeChoice,
} from "../ClaudeCodeComposer";
import { describeClaudeCodeOptions } from "../../claude-code/options";
import { useIsCalmTheme } from "../../hooks/useIsCalmTheme";
import type { SettingsTab } from "./main-content-types";

type ModelPickerView = "quick" | "advanced";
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
  providerType: LLMProviderType;
  providerLabel: string;
  accessLabel: string;
  selectedModelLabel: string;
  selectedModelInfo?: LLMModelInfo;
  selectedReasoningEffort?: LLMReasoningEffort;
  reasoningEffortOptions: ReasoningEffortOption[];
  onReasoningEffortChange: (reasoningEffort: LLMReasoningEffort) => void;
  onOpenAdvanced: () => void;
  children?: React.ReactNode;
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
  children,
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
  const modelDescription =
    selectedModelInfo?.description?.trim() ||
    REASONING_EFFORT_DESCRIPTIONS[selectedOption?.value || "medium"] ||
    "Choose how much reasoning to use for the next response.";
  const modelDetail =
    (modelDescription.toLowerCase().startsWith(selectedModelLabel.toLowerCase())
      ? modelDescription.slice(selectedModelLabel.length).trim()
      : modelDescription) || "Choose how much reasoning to use for the next response.";

  return (
    <div
      className="model-dropdown-panel model-quick-panel"
      role="dialog"
      aria-label={`${providerLabel} model and reasoning controls (${accessLabel})`}
    >
      <p className="model-quick-model-copy">
        <span className="model-quick-model-icon" aria-hidden="true">
          {getLLMProviderIcon(providerType)}
        </span>
        <strong>{selectedModelLabel}</strong>
        <span className="model-quick-model-detail">{modelDetail}</span>
      </p>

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

      <button
        ref={customRef}
        type="button"
        className="model-quick-custom"
        onClick={onOpenAdvanced}
        aria-label="Open custom model picker"
      >
        <strong>Custom</strong>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
      {children}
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
}: ModelDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [pickerView, setPickerView] = useState<ModelPickerView>("quick");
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

  // The panel opens upward from the trigger, so cap its height to the room above the
  // trigger; otherwise a short window pushes the top of the panel off-screen.
  usePositionUpdates(
    isOpen,
    () => {
      const container = containerRef.current;
      if (!container) return;
      // Top of the visible area: the app header, or the nearest clipping ancestor if lower.
      let limit =
        parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue("--header-height"),
        ) || 0;
      for (let el = container.parentElement; el; el = el.parentElement) {
        const { overflowY } = getComputedStyle(el);
        if (overflowY !== "visible") limit = Math.max(limit, el.getBoundingClientRect().top);
      }
      const room = Math.floor(container.getBoundingClientRect().top - limit - 8 - 12);
      container.style.setProperty("--model-dropdown-room", `${Math.max(room, 160)}px`);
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
  const selectedModelLabel = selectedModelInfo?.displayName || selectedModel || "Select Model";
  const claudeCodeChosen = claudeCode?.chosen === true;
  const currentProviderLabel =
    configuredProviders.find((provider) => provider.type === selectedProvider)?.name ||
    selectedProvider;
  const currentAccess = getModelAccessDescriptor(selectedProvider);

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
          claudeCodeChosen
            ? "This session runs in your own Claude Code"
            : `${currentProviderLabel}: ${selectedModelLabel} (${currentAccess.label})`
        }
        aria-label={
          claudeCodeChosen
            ? "Change model source, currently Claude Code"
            : `Change model source, currently ${currentProviderLabel}, ${selectedModelLabel}`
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
        {variant === "label" ? (
          <Sparkles className="model-label-icon" size={14} aria-hidden="true" />
        ) : (
          <svg
            className="model-selector-icon"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 3l1.5 4.5L18 9l-4.5 1.5L12 15l-1.5-4.5L6 9l4.5-1.5L12 3z" />
            <path d="M18 14l1 3 3 1-3 1-1 3-1-3-3-1 3-1 1-3z" />
          </svg>
        )}
        <span className="model-label-text">
          {claudeCodeChosen ? "Claude Code" : selectedModelLabel}
        </span>
        {claudeCodeChosen && describeClaudeCodeOptions(claudeCode.options) && (
          <span className="model-selector-effort">
            {describeClaudeCodeOptions(claudeCode.options)}
          </span>
        )}
        {effectiveReasoningEffort && !claudeCodeChosen && (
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
      {isOpen && (
        <div
          className={`model-dropdown ${pickerView === "quick" ? "model-dropdown-quick" : "model-dropdown-advanced"} ${align === "right" ? "align-right" : ""}`}
        >
          {pickerView === "quick" && claudeCodeChosen ? (
            <div
              className="model-dropdown-panel model-quick-panel claude-code-quick"
              role="dialog"
              aria-label="Claude Code model and reasoning"
            >
              <p className="model-quick-model-copy">
                <strong>Claude Code</strong>
                <span className="model-quick-model-detail">
                  {claudeCode.session
                    ? "Changes apply from your next message"
                    : "Runs this session with its own sign-in"}
                </span>
              </p>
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
              {claudeCode.session && (
                <p className="claude-code-switch-note">
                  Another provider gets this conversation with your next message and works in
                  CoWork, with the access set here.
                </p>
              )}
              <button
                type="button"
                className="model-quick-custom"
                onClick={() => setPickerView("advanced")}
              >
                <strong>Use another provider</strong>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </div>
          ) : pickerView === "quick" ? (
            <QuickModelPicker
              providerType={selectedProvider}
              providerLabel={currentProviderLabel}
              accessLabel={currentAccess.label}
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
            >
              {claudeCode && !claudeCode.session && <ClaudeCodeOption choice={claudeCode} />}
            </QuickModelPicker>
          ) : (
            <ModelSourcePicker
              providers={configuredProviders}
              selectedProvider={selectedProvider}
              // Nothing in this list is in use while Claude Code is.
              selectedModel={claudeCodeChosen ? "" : selectedModel}
              selectedReasoningEffort={effectiveReasoningEffort}
              reasoningOptions={
                claudeCodeChosen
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
            />
          )}
        </div>
      )}
    </div>
  );
}
