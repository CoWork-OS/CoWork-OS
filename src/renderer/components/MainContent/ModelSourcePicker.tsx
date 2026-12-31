import { Fragment, useEffect, useId, useRef, useState } from "react";
import { Check, ChevronLeft, Search, Settings2, Star } from "lucide-react";
import { useModelFavorites } from "./ModelFavorites";
import type {
  LLMModelInfo,
  LLMProviderInfo,
  LLMProviderType,
  LLMReasoningEffort,
} from "../../../shared/types";
import { getModelAccessDescriptor } from "../../../shared/model-access";
import { LLMProviderIcon } from "../llm-provider-icons";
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
  scopeLabel?: string;
  initialProvider?: LLMProviderType;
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
  scopeLabel,
  initialProvider,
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
  const [browsingProvider, setBrowsingProvider] = useState<LLMProviderType>(
    initialProvider ?? selectedProvider,
  );
  const [browsingClaudeCode, setBrowsingClaudeCode] = useState(false);
  const [browsingAgentId, setBrowsingAgentId] = useState(agents?.chosen?.id);
  const browsingAgent = agents?.agents.find((agent) => agent.id === browsingAgentId);
  const [search, setSearch] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const { favorites, toggle, message } = useModelFavorites();
  const [cursor, setCursor] = useState(-1);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    searchRef.current?.focus();
    setCursor(-1);
  }, [browsingProvider, browsingClaudeCode, browsingAgentId]);
  useEffect(() => {
    if (cursor >= 0)
      listRef.current?.querySelectorAll(".msp-entry")[cursor]?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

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
          model.description?.toLowerCase().includes(query),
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
    <div className="model-dropdown-panel msp" role="dialog" aria-label="Choose a model">
      <div className="msp-header">
        <button
          type="button"
          className="msp-icon-btn"
          onClick={onBack}
          aria-label="Back to quick controls"
          title="Back"
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <span className="msp-title">{scopeLabel ?? "Choose a model"}</span>
        <button
          type="button"
          className="msp-icon-btn msp-manage"
          onClick={onManageSources}
          aria-label="Connect or manage model sources"
          title="Connect or manage model sources"
        >
          <Settings2 size={15} aria-hidden="true" />
        </button>
      </div>

      {(providers.length > 1 || claudeCode || agentTabs) && (
        <div
          className="msp-sources"
          role="tablist"
          aria-label="Model sources"
          onKeyDown={(event) => {
            if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
            const tabs = Array.from(
              event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
            );
            const index = tabs.indexOf(event.target as HTMLButtonElement);
            if (index < 0) return;
            event.preventDefault();
            tabs[
              (index + tabs.length + (event.key === "ArrowLeft" ? -1 : 1)) % tabs.length
            ]?.focus();
          }}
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
                  title={`${provider.name} · ${getModelAccessDescriptor(provider.type).label}`}
                >
                  <span className="msp-source-icon" aria-hidden="true">
                    <LLMProviderIcon provider={provider.type} size={14} />
                  </span>
                  <span>{provider.name}</span>
                  {modelInUse && provider.type === selectedProvider && (
                    <span className="msp-source-dot" aria-label="in use" />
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
      ) : browsing?.configured === false ? (
        <div className="msp-empty" role="status">
          <p>Connect {browsingLabel} or select a different source. Your draft will stay here.</p>
          <button type="button" className="button-secondary" onClick={onManageSources}>
            Connect {browsingLabel}
          </button>
        </div>
      ) : (
        <>
          <label className="msp-search">
            <Search size={15} aria-hidden="true" />
            <input
              ref={searchRef}
              type="text"
              value={search}
              role="combobox"
              aria-expanded={!!filteredModels.length && !loadState}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={filteredModels[cursor] ? listId + "-" + cursor : undefined}
              onChange={(event) => {
                setSearch(event.target.value);
                setCursor(-1);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (
                  filteredModels.length &&
                  (event.key === "ArrowDown" || event.key === "ArrowUp")
                ) {
                  event.preventDefault();
                  setCursor((position) =>
                    event.key === "ArrowDown"
                      ? (position + 1) % filteredModels.length
                      : position <= 0
                        ? filteredModels.length - 1
                        : position - 1,
                  );
                } else if (event.key === "Enter") {
                  event.preventDefault();
                  const model = filteredModels[cursor] ?? (query ? filteredModels[0] : undefined);
                  if (model) onSelectModel(browsingProvider, model.key, model);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  onClose();
                }
              }}
              placeholder={`Search ${browsingLabel} models`}
              aria-label={`Search ${browsingLabel} models`}
            />
            <span className="msp-search-count">{filteredModels.length}</span>
          </label>

          {message && (
            <div role="status" className="msp-favorite-message">
              {message}
            </div>
          )}
          <div
            className="msp-list"
            ref={listRef}
            id={listId}
            role={!loadState && filteredModels.length > 0 ? "listbox" : undefined}
            aria-label={
              !loadState && filteredModels.length > 0 ? `${browsingLabel} models` : undefined
            }
          >
            {loadState === "loading" ? (
              <div className="msp-empty" role="status">
                Loading models…
              </div>
            ) : loadState === "error" ? (
              <div className="msp-empty">
                <p role="alert">Could not load models.</p>
                <button
                  type="button"
                  className="button-secondary"
                  onClick={() => onLoadProvider(browsingProvider)}
                >
                  Retry
                </button>
              </div>
            ) : filteredModels.length === 0 ? (
              <div className="msp-empty">
                {query ? `No models match “${search.trim()}”` : "No models available"}
              </div>
            ) : (
              filteredModels.map((model, index) => {
                const selected = isBrowsingCurrent && model.key === selectedModel;
                const detail = getModelDetail(model);
                const favorite = favorites.some(
                  (f) => f.provider === browsingProvider && f.key === model.key,
                );
                const verb = favorite ? "Remove favorite" : "Save favorite";
                return (
                  <div key={model.key} className="msp-entry" role="presentation">
                    <button
                      id={listId + "-" + index}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-highlighted={index === cursor}
                      className={`msp-model${selected ? " selected" : ""}`}
                      onClick={() => onSelectModel(browsingProvider, model.key, model)}
                      title={model.key}
                    >
                      <span className="msp-model-copy">
                        <span className="msp-model-name">{model.displayName}</span>
                        {detail && <span className="msp-model-detail">{detail}</span>}
                      </span>
                      {selected && (
                        <Check size={15} className="msp-model-check" aria-hidden="true" />
                      )}
                    </button>
                    {browsing?.configured && (
                      <button
                        type="button"
                        className="msp-favorite"
                        aria-label={verb + " " + model.displayName}
                        aria-pressed={favorite}
                        title={verb + " · " + browsingLabel + " · " + model.displayName}
                        onClick={() => toggle(browsingProvider, model.key, model.displayName)}
                      >
                        <Star size={15} aria-hidden fill={favorite ? "currentColor" : "none"} />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {isBrowsingCurrent && reasoningOptions.length > 1 && (
            <div className="msp-footer">
              <span className="msp-reasoning-label" id="msp-reasoning-label">
                Reasoning depth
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
                    onClick={() => onReasoningEffortChange(option.value)}
                  >
                    {option.label}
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
