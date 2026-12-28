import { useCallback, useEffect, useRef, useState } from "react";
import {
  allowsConnectedAgent,
  connectedAgentAccessMessage,
  getConnectedAgentRuntime,
  type ConnectedAgentChoices,
  type ConnectedAgentsState,
  type ConnectedAgentView,
} from "../../shared/connected-agents";
import type { AccessProfileDefinition } from "../../shared/access-profiles";
import type { ConnectedAgentRuntimeConfig, Task } from "../../shared/types";
import { hasHostMethods } from "../host/browser-capabilities";

/** Sent by the settings section, so an open composer follows a change at once. */
const CHANGED_EVENT = "cowork:connected-agents-changed";

export const connectedAgentsAvailable = (): boolean =>
  hasHostMethods("getConnectedAgents", "addConnectedAgent");

export function announceConnectedAgents(state: ConnectedAgentsState): void {
  window.dispatchEvent(new CustomEvent<ConnectedAgentsState>(CHANGED_EVENT, { detail: state }));
}

/** The added agents as the main process knows them. Null in the browser app. */
export function useConnectedAgents(): ConnectedAgentsState | null {
  const [state, setState] = useState<ConnectedAgentsState | null>(null);
  useEffect(() => {
    if (!connectedAgentsAvailable()) return;
    void window.electronAPI
      .getConnectedAgents?.()
      .then(setState)
      .catch(() => {});
    const onChanged = (event: Event) =>
      setState((event as CustomEvent<ConnectedAgentsState>).detail);
    window.addEventListener(CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(CHANGED_EVENT, onChanged);
  }, []);
  return state;
}

/** The added agents in the model menu, beside the models and Claude Code. */
export interface AgentChoice {
  /** Those that are turned on. */
  agents: ConnectedAgentView[];
  /** The one this session runs in, or the next one starts in. */
  chosen: ConnectedAgentView | null;
  choices: ConnectedAgentChoices;
  /** Null goes back to the models. Rejects when a session could not take the choice. */
  onChoose: (agent: ConnectedAgentView | null, choices: ConnectedAgentChoices) => Promise<void>;
  /** Set for a session that already has messages. */
  session: boolean;
  onOpenSettings?: () => void;
}

export interface AgentSessions {
  /** The agent the next new session starts in. */
  chosen: ConnectedAgentView | null;
  chosenRuntime: ConnectedAgentRuntimeConfig | null;
  /** The agent the open session runs in. */
  running: ConnectedAgentRuntimeConfig | null;
  forNewSession?: AgentChoice;
  forSession?: AgentChoice;
  /** Claude Code was picked for the next new session instead. */
  clear: () => void;
}

export function useAgentSessions(input: {
  task: Task | null | undefined;
  /** New sessions here can run in an agent. */
  offerNew: boolean;
  /** The open session runs in an agent or may move to one. */
  offerSession: boolean;
  /** Called when an agent is picked, which rules out Claude Code. */
  onPicked: () => void;
  onTaskUpdated?: (task: Task) => void;
  onOpenSettings?: () => void;
}): AgentSessions {
  const { task, offerNew, offerSession, onPicked, onTaskUpdated, onOpenSettings } = input;
  const state = useConnectedAgents();
  const stateRef = useRef(state);
  stateRef.current = state;
  const agents = (state?.agents ?? []).filter((agent) => agent.enabled);
  const chosen = (offerNew && agents.find((agent) => agent.id === state?.chosen)) || null;
  const running = getConnectedAgentRuntime(task?.agentConfig);

  const keep = useCallback((agentId: string | null, choices?: ConnectedAgentChoices) => {
    const current = stateRef.current;
    if (!current || (agentId === null && current.chosen === null)) return;
    const next: ConnectedAgentsState = {
      ...current,
      chosen: agentId,
      agents: current.agents.map((agent) =>
        agent.id === agentId && choices ? { ...agent, choices } : agent,
      ),
    };
    stateRef.current = next;
    announceConnectedAgents(next);
    // A failed save costs only the memory of it: the choice still holds in this window.
    void window.electronAPI.setConnectedAgentNewSession?.({ agentId, choices }).catch(() => {});
  }, []);

  const chooseForTask = async (
    agent: ConnectedAgentView | null,
    choices: ConnectedAgentChoices,
  ) => {
    if (!task || !agent) return; // Picking a model is what takes a session out of its agent.
    const updated = await window.electronAPI.setTaskConnectedAgent?.({
      taskId: task.id,
      agentId: agent.id,
      choices,
    });
    if (!updated) throw new Error("The choice was not saved. Try again.");
    onTaskUpdated?.(updated);
  };

  const runningAgent = running
    ? (state?.agents.find((agent) => agent.id === running.agentId) ?? goneAgent(running))
    : null;
  return {
    chosen,
    chosenRuntime: chosen
      ? { kind: "agent", agentId: chosen.id, name: chosen.name, options: chosen.choices }
      : null,
    running,
    forNewSession:
      offerNew && agents.length > 0
        ? {
            agents,
            chosen,
            choices: chosen?.choices ?? {},
            onChoose: async (agent, choices) => {
              if (agent) onPicked();
              keep(agent?.id ?? null, choices);
            },
            session: false,
            onOpenSettings,
          }
        : undefined,
    forSession:
      offerSession && (agents.length > 0 || runningAgent)
        ? {
            agents,
            chosen: runningAgent,
            choices: running?.options ?? {},
            onChoose: chooseForTask,
            session: true,
            onOpenSettings,
          }
        : undefined,
    clear: () => keep(null),
  };
}

/** The agent of an older session, after it was removed from the list. */
const goneAgent = (runtime: ConnectedAgentRuntimeConfig): ConnectedAgentView => ({
  id: runtime.agentId,
  program: "opencode",
  name: runtime.name || "Removed agent",
  enabled: false,
  variables: [],
  status: { state: "failed", message: "This agent was removed.", signIn: [] },
  options: [],
  choices: {},
});

/** The access menu's text for a profile while an agent is selected. */
export const describeAgentAccess = (name: string, profile: AccessProfileDefinition): string =>
  allowsConnectedAgent(profile)
    ? `${name} changes files, runs commands and uses the network, and decides itself what to ask. CoWork's protected locations and blocked commands stay off limits for what it asks about.`
    : connectedAgentAccessMessage(name);

/** What an agent needs before it can take a session, or null when it is ready or unchecked. */
export function describeAgentProblem(agent: ConnectedAgentView): string | null {
  const { state, message } = agent.status;
  if (state === "ready" || state === "unchecked") return null;
  if (state === "not_installed") return `${agent.name} isn't installed on this computer any more.`;
  if (state === "sign_in") return `${agent.name} isn't signed in.`;
  return message || `The last check of ${agent.name} failed.`;
}

/** The chosen model, or what the agent uses itself. */
export function describeAgentModel(
  agent: ConnectedAgentView,
  choices: ConnectedAgentChoices,
): { name: string; chosen: boolean } | null {
  const model = agent.options.find((option) => option.kind === "model");
  if (!model) return null;
  const picked = model.values.find((entry) => entry.value === choices[model.id]);
  const own = model.values.find((entry) => entry.value === model.current);
  const name = picked?.name ?? own?.name;
  return name ? { name, chosen: Boolean(picked) } : null;
}
