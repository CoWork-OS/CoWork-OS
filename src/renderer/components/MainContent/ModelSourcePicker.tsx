import { Fragment, useEffect, useRef, useState } from "react";
import { useTranslation } from "../../i18n/useTranslation";
import { Check, ChevronLeft, Search, Settings2 } from "lucide-react";
import type {
  LLMModelInfo,
  LLMProviderInfo,
  LLMProviderType,
  LLMReasoningEffort,
} from "../../../shared/types";
import { getModelAccessDescriptor } from "../../../shared/model-access";
import { LLMProviderIcon } from "../llm-provider-icons";
import { getAccessKindLabel, getReasoningEffortLabel } from "../../i18n/conversation-pickers";
import { getModelDetail } from "../../utils/model-detail";
import type { ClaudeCodeChoice } from "../ClaudeCodeComposer";
import type { AgentChoice } from "../../connected-agents/use-connected-agents";
import { AgentIcon } from "../AgentIcon";
import { AgentSource } from "./AgentSource";
import { ClaudeCodeSource } from "./ClaudeCodeSource";
import "./model-source-picker.css";

interface ReasoningOption {
  value: LLMReasoningEffort;
  label: string;
}

interface ModelSourcePickerProps {
  /** Configured model sources, current one first. */
  providers: LLMProviderInfo[];
  selectedProvider: LLMProviderType;
  selectedModel: string;
  /** False while Claude Code or another agent is picked instead, so nothing here is marked as in use. */
  modelInUse: boolean;
  selectedReasoningEffort?: LLMReasoningEffort;
  /** Reasoning levels the current model supports. */
  reasoningOptions: ReasoningOption[];
  modelsByProvider: Record<string, LLMModelInfo[]>;
  providerLoads: Record<string, "loading" | "error" | undefined>;
  onLoadProvider: (providerType: LLMProviderType) => void;
  onSelectModel: (providerType: LLMProviderType, modelKey: string, model?: LLMModelInfo) => void;
  onReasoningEffortChange: (reasoningEffort: LLMReasoningEffort) => void;
  onBack: () => void;
  onClose: () => void;
  onManageSources: () => void;
  /** Set while the person's own Claude Code can run this session. */
  claudeCode?: ClaudeCodeChoice;
  /** Set while an added agent can run this session. */
  agents?: AgentChoice;
}

/**
 * Full model picker: switch between configured sources, search the source's models, and set
 * reasoning depth for the current model.
 */
export function ModelSourcePicker({
  providers,
  selectedProvider,
  selectedModel,
  modelInUse,
  selectedReasoningEffort,
  reasoningOptions,
  modelsByProvider,
  providerLoads,
  onLoadProvider,
  onSelectModel,
  onReasoningEffortChange,
  onBack,
  onClose,
  onManageSources,
  claudeCode,
  agents,
}: ModelSourcePickerProps) {
  const [browsingProvider, setBrowsingProvider] = useState<LLMProviderType>(selectedProvider);
  const [browsingClaudeCode, setBrowsingClaudeCode] = useState(false);
  const [browsingAgentId, setBrowsingAgentId] = useState(agents?.chosen?.id);
  const browsingAgent = agents?.agents.find((agent) => agent.id === browsingAgentId);
  const [search, setSearch] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const { language, t } = useTranslation();

  useEffect(() => {
    searchRef.current?.focus();
  }, [browsingProvider, browsingClaudeCode]);

  // The source in use comes first.
  const orderedProviders = [
    ...providers.filter((provider) => provider.type === selectedProvider),
    ...providers.filter((provider) => provider.type !== selectedProvider),
  ];
  const browsing = providers.find((provider) => provider.type === browsingProvider);
  const browsingLabel = browsing?.name || browsingProvider;
  const loadedModels = modelsByProvider[browsingProvider];
  const models = loadedModels ?? [];
  const loadState = loadedModels ? undefined : providerLoads[browsingProvider];
  const query = search.trim().toLowerCase();
  const filteredModels = query
    ? models.filter(
        (model) =>
          model.displayName.toLowerCase().includes(query) ||
          model.key.toLowerCase().includes(query) ||
          model.description.toLowerCase().includes(query),
      )
    : models;
  const isBrowsingCurrent = modelInUse && browsingProvider === selectedProvider;

  const browse = (providerType: LLMProviderType) => {
    setBrowsingClaudeCode(false);
    setBrowsingAgentId(undefined);
    setBrowsingProvider(providerType);
    setSearch("");
    onLoadProvider(providerType);
  };

  // Beside the source in use, so it is in view however many sources are set up.
  const claudeCodeTab = claudeCode && (
    <button
      type="button"
      role="tab"
      aria-selected={browsingClaudeCode}
      className={`msp-source${browsingClaudeCode ? " active" : ""}`}
      onClick={() => {
        setBrowsingAgentId(undefined);
        setBrowsingClaudeCode(true);
      }}
      title="The Claude Code installed on this computer, with its own sign-in"
    >
      <span className="msp-source-icon" aria-hidden="true">
        <LLMProviderIcon provider="claude-code" size={14} />
      </span>
      <span>Claude Code</span>
      {claudeCode.chosen && <span className="msp-source-dot" aria-label="in use" />}
    </button>
  );

  // Likewise beside the source in use, or first when one of them is in use.
  const agentTabs = agents?.agents.map((agent) => (
    <button
      key={agent.id}
      type="button"
      role="tab"
      aria-selected={browsingAgent === agent}
      className={`msp-source${browsingAgent === agent ? " active" : ""}`}
      onClick={() => {
        setBrowsingClaudeCode(false);
        setBrowsingAgentId(agent.id);
      }}
      title={`${agent.name} on this computer, with its own sign-in`}
    >
      <span className="msp-source-icon" aria-hidden="true">
        <AgentIcon program={agent.program} size={14} />
      </span>
      <span>{agent.name}</span>
      {agents.chosen?.id === agent.id && <span className="msp-source-dot" aria-label="in use" />}
    </button>
  ));

  return (
    <div
      className="model-dropdown-panel msp"
      role="dialog"
      aria-label={t("conversationPicker.modelSource.chooseModel")}
    >
      <div className="msp-header">
        <button
          type="button"
          className="msp-icon-btn"
          onClick={onBack}
          aria-label={t("conversationPicker.modelSource.backToQuickControls")}
          title={t("conversationPicker.modelSource.back")}
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <span className="msp-title" lang={language}>
          {t("conversationPicker.modelSource.chooseModel")}
        </span>
        <button
          type="button"
          className="msp-icon-btn msp-manage"
          onClick={onManageSources}
          aria-label={t("conversationPicker.modelSource.manageSources")}
          title={t("conversationPicker.modelSource.manageSources")}
        >
          <Settings2 size={15} aria-hidden="true" />
        </button>
      </div>

      {(providers.length > 1 || claudeCode || agentTabs) && (
        <div
          className="msp-sources"
          role="tablist"
          aria-label={t("conversationPicker.modelSource.sources")}
        >
          {claudeCode?.chosen && claudeCodeTab}
          {agents?.chosen && agentTabs}
          {orderedProviders.map((provider, index) => {
            const active =
              !browsingClaudeCode && !browsingAgent && provider.type === browsingProvider;
            return (
              <Fragment key={provider.type}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`msp-source${active ? " active" : ""}`}
                  onClick={() => browse(provider.type)}
                  title={`${provider.name} · ${getAccessKindLabel(getModelAccessDescriptor(provider.type).kind, language)}`}
                >
                  <span className="msp-source-icon" aria-hidden="true">
                    <LLMProviderIcon provider={provider.type} size={14} />
                  </span>
                  <span>{provider.name}</span>
                  {modelInUse && provider.type === selectedProvider && (
                    <span
                      className="msp-source-dot"
                      aria-label={t("conversationPicker.modelSource.inUse")}
                    />
                  )}
                </button>
                {index === 0 && !claudeCode?.chosen && claudeCodeTab}
                {index === 0 && !agents?.chosen && agentTabs}
              </Fragment>
            );
          })}
        </div>
      )}

      {claudeCode && browsingClaudeCode ? (
        <ClaudeCodeSource choice={claudeCode} onPicked={onClose} />
      ) : agents && browsingAgent ? (
        <AgentSource
          key={browsingAgent.id}
          agent={browsingAgent}
          choice={agents}
          onPicked={onClose}
        />
      ) : (
        <>
          <label className="msp-search">
            <Search size={15} aria-hidden="true" />
            <input
              ref={searchRef}
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Enter" && query && filteredModels[0]) {
                  event.preventDefault();
                  onSelectModel(browsingProvider, filteredModels[0].key, filteredModels[0]);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  onClose();
                }
              }}
              placeholder={t("conversationPicker.modelSource.searchModels", { browsingLabel })}
              aria-label={t("conversationPicker.modelSource.searchModels", { browsingLabel })}
            />
            <span className="msp-search-count">{filteredModels.length}</span>
          </label>

          <div
            className="msp-list"
            role={!loadState && filteredModels.length > 0 ? "listbox" : undefined}
            aria-label={
              !loadState && filteredModels.length > 0
                ? t("conversationPicker.modelSource.modelsAria", { browsingLabel })
                : undefined
            }
          >
            {loadState === "loading" ? (
              <div className="msp-empty" role="status" lang={language}>
                {t("conversationPicker.modelSource.loading")}
              </div>
            ) : loadState === "error" ? (
              <div className="msp-empty">
                <p role="alert" lang={language}>
                  {t("conversationPicker.modelSource.loadError")}
                </p>
                <button
                  type="button"
                  className="button-secondary"
                  lang={language}
                  onClick={() => onLoadProvider(browsingProvider)}
                >
                  {t("conversationPicker.modelSource.retry")}
                </button>
              </div>
            ) : filteredModels.length === 0 ? (
              <div className="msp-empty" lang={language}>
                {query
                  ? t("conversationPicker.modelSource.noMatch", { query: search.trim() })
                  : t("conversationPicker.modelSource.noneAvailable")}
              </div>
            ) : (
              filteredModels.map((model) => {
                const selected = isBrowsingCurrent && model.key === selectedModel;
                const detail = getModelDetail(model);
                return (
                  <button
                    key={model.key}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={`msp-model${selected ? " selected" : ""}`}
                    onClick={() => onSelectModel(browsingProvider, model.key, model)}
                    title={model.key}
                  >
                    <span className="msp-model-copy">
                      <span className="msp-model-name">{model.displayName}</span>
                      {detail && <span className="msp-model-detail">{detail}</span>}
                    </span>
                    {selected && <Check size={15} className="msp-model-check" aria-hidden="true" />}
                  </button>
                );
              })
            )}
          </div>

          {isBrowsingCurrent && reasoningOptions.length > 1 && (
            <div className="msp-footer">
              <span className="msp-reasoning-label" id="msp-reasoning-label" lang={language}>
                {t("conversationPicker.reasoningEffort.depth")}
              </span>
              <div
                className="msp-reasoning-options"
                role="radiogroup"
                aria-labelledby="msp-reasoning-label"
              >
                {reasoningOptions.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={option.value === selectedReasoningEffort}
                    className={`msp-reasoning-option${option.value === selectedReasoningEffort ? " active" : ""}`}
                    lang={language}
                    onClick={() => onReasoningEffortChange(option.value)}
                  >
                    {getReasoningEffortLabel(option, language)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
