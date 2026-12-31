/** Reads what an agent on this computer can work with; see agent-runtime.ts for its meaning. */
import { useCallback, useEffect, useState } from "react";
import { optionsForModel, type ConnectedAgentView } from "../../../shared/connected-agents";
import { useClaudeCodeState } from "../../claude-code/use-claude-code";
import {
  announceConnectedAgents,
  useConnectedAgents,
} from "../../connected-agents/use-connected-agents";
import { ipcErrorMessage } from "../../utils/ipc-error-message";
import type { AgentSources, ProviderModel, ProviderStatus, RuntimeDraft } from "./agent-runtime";
import { agentChoices } from "./agent-runtime";

export interface AgentSourcesRead extends AgentSources {
  /** The providers could not be read. */
  error: string | null;
  loading: boolean;
  retry: () => void;
}

export function useAgentSources(): AgentSourcesRead {
  const claude = useClaudeCodeState();
  const agents = useConnectedAgents();
  const [providers, setProviders] = useState<ProviderStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void Promise.resolve()
      .then(() => window.electronAPI.getLLMConfigStatus())
      .then((status) => active && setProviders(status))
      .catch((failure) => active && setError(ipcErrorMessage(failure)));
    return () => {
      active = false;
    };
  }, [attempt]);
  const retry = useCallback(() => {
    setError(null);
    setAttempt((current) => current + 1);
  }, []);
  return { claude, agents, providers, error, loading: !providers && !error, retry };
}

export interface ProviderModelsRead {
  /** Null while they are read, and after a failure. */
  models: readonly ProviderModel[] | null;
  error: string | null;
  retry: () => void;
}

/** Models of one provider. Those read already are kept, so going back and forth is instant. */
export function useProviderModels(type: string | null): ProviderModelsRead {
  const [read, setRead] = useState<Record<string, ProviderModel[] | { error: string }>>({});
  const entry = type ? read[type] : undefined;
  const missing = type !== null && entry === undefined;
  useEffect(() => {
    if (!missing || !type) return;
    let active = true;
    const keep = (value: ProviderModel[] | { error: string }) => {
      if (active) setRead((current) => ({ ...current, [type]: value }));
    };
    void Promise.resolve()
      .then(() => window.electronAPI.getProviderModels(type))
      .then(keep)
      .catch((failure) => keep({ error: ipcErrorMessage(failure) || "The models can't be read." }));
    return () => {
      active = false;
    };
  }, [missing, type]);
  const retry = useCallback(() => {
    if (!type) return;
    setRead(({ [type]: _failed, ...rest }) => rest);
  }, [type]);
  return {
    models: Array.isArray(entry) ? entry : null,
    error: entry && !Array.isArray(entry) ? entry.error : null,
    retry,
  };
}

/**
 * The options an added agent has with the picked model, such as its effort. Some are known only
 * after the agent was asked about that model, which is done here.
 */
export function useAgentOptions(
  agent: ConnectedAgentView | undefined,
  draft: Pick<RuntimeDraft, "choices">,
) {
  const [failed, setFailed] = useState<{ key: string; message: string } | null>(null);
  const choices = agent ? agentChoices(draft, agent) : {};
  const model = agent?.options.find((option) => option.kind === "model");
  const selected = model && choices[model.id];
  const agentId = agent?.id;
  const needsCheck =
    !!agent &&
    !!selected &&
    selected !== model?.current &&
    !agent.modelOptions?.some((entry) => entry.model === selected);
  const key = `${agentId}\n${selected}`;
  const error = failed?.key === key ? failed.message : null;
  useEffect(() => {
    if (!needsCheck || !agentId || !selected || error) return;
    const check = window.electronAPI.checkConnectedAgent;
    if (!check) return;
    let active = true;
    void check({ id: agentId, model: selected })
      .then((state) => active && announceConnectedAgents(state))
      .catch(
        (failure) =>
          active && setFailed({ key, message: ipcErrorMessage(failure) || "The check failed." }),
      );
    return () => {
      active = false;
    };
  }, [agentId, error, key, needsCheck, selected]);
  return {
    model,
    choices,
    others: agent && !needsCheck ? optionsForModel(agent, choices).filter((o) => o !== model) : [],
    checking: needsCheck && !error,
    error,
  };
}
