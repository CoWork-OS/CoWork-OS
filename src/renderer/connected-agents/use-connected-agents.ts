import { useEffect, useState } from "react";
import {
  askFirstWords,
  connectedAgentAccessFor,
  connectedAgentAccessMessage,
  getConnectedAgentRuntime,
  type ConnectedAgentChoices,
  type ConnectedAgentKind,
  type ConnectedAgentsState,
  type ConnectedAgentView,
  type PlanLimits,
} from "../../shared/connected-agents";
import type { AccessProfileDefinition } from "../../shared/access-profiles";
import type { ConnectedAgentRuntimeConfig, Task } from "../../shared/types";
import { hasHostMethods } from "../host/browser-capabilities";
import { requestAgentHandoff } from "../components/AgentHandoff/open-handoff";

/** Sent by the settings section, so an open composer follows a change at once. */
const CHANGED_EVENT = "cowork:connected-agents-changed";

export const connectedAgentsAvailable = (): boolean =>
  hasHostMethods("getConnectedAgents", "addConnectedAgent");

export function announceConnectedAgents(state: ConnectedAgentsState): void {
  window.dispatchEvent(new CustomEvent<ConnectedAgentsState>(CHANGED_EVENT, { detail: state }));
}

/** The added agents as the main process knows them. Null in the browser app. */
export function useConnectedAgents(enabled = true): ConnectedAgentsState | null {
  const [state, setState] = useState<ConnectedAgentsState | null>(null);
  useEffect(() => {
    if (!enabled || !connectedAgentsAvailable()) return;
    void window.electronAPI
      .getConnectedAgents?.()
      .then(setState)
      .catch(() => {});
    const onChanged = (event: Event) =>
      setState((event as CustomEvent<ConnectedAgentsState>).detail);
    window.addEventListener(CHANGED_EVENT, onChanged);
    const stopLimits = window.electronAPI.onConnectedAgentLimits?.(({ agentId, limits }) =>
      setState(
        (current) =>
          current && {
            ...current,
            agents: current.agents.map((agent) =>
              agent.id === agentId ? { ...agent, limits } : agent,
            ),
          },
      ),
    );
    return () => {
      window.removeEventListener(CHANGED_EVENT, onChanged);
      stopLimits?.();
    };
  }, [enabled]);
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
  installed?: ConnectedAgentsState["programs"];
  /** The agent the next new session starts in. */
  chosen: ConnectedAgentView | null;
  chosenRuntime: ConnectedAgentRuntimeConfig | null;
  /** The agent the open session runs in. */
  running: ConnectedAgentRuntimeConfig | null;
  /** Which program that is; undefined while it isn't known. */
  runningProgram?: ConnectedAgentKind;
  /** Its plan limits, once it reported them. */
  runningLimits?: PlanLimits;
  forNewSession?: AgentChoice;
  forSession?: AgentChoice;
}

export function useAgentSessions(input: {
  task: Task | null | undefined;
  /** New sessions here can run in an agent. */
  offerNew: boolean;
  /** The open session runs in an agent or may move to one. */
  offerSession: boolean;
  /** Undefined uses the preference, null means this draft picked a different source. */
  selection?: { agentId: string; choices: ConnectedAgentChoices } | null;
  onChoose: AgentChoice["onChoose"];
  onTaskUpdated?: (task: Task) => void;
  onOpenSettings?: () => void;
}): AgentSessions {
  const { task, offerNew, offerSession, selection, onTaskUpdated, onOpenSettings } = input;
  const state = useConnectedAgents();
  const agents = (state?.agents ?? []).filter((agent) => agent.enabled);
  const chosenId = selection === undefined ? state?.chosen : selection?.agentId;
  const chosen = (offerNew && agents.find((agent) => agent.id === chosenId)) || null;
  const choices = selection?.choices ?? chosen?.choices ?? {};
  const running = getConnectedAgentRuntime(task?.agentConfig);

  const chooseForTask = async (
    agent: ConnectedAgentView | null,
    choices: ConnectedAgentChoices,
    confirmed = false,
  ) => {
    if (!task || !agent) return; // Picking a model is what takes a session out of its agent.
    if (running?.agentId !== agent.id && !confirmed) {
      requestAgentHandoff({
        taskId: task.id,
        destination: { kind: "agent", agentId: agent.id, choices },
        keepConversation: () => chooseForTask(agent, choices, true),
      });
      return;
    }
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
    installed: state?.programs,
    chosen,
    chosenRuntime: chosen
      ? { kind: "agent", agentId: chosen.id, name: chosen.name, options: choices }
      : null,
    running,
    runningProgram: runningAgent?.program,
    runningLimits: runningAgent?.limits,
    forNewSession:
      offerNew && agents.length > 0
        ? {
            agents,
            chosen,
            choices,
            onChoose: input.onChoose,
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
  };
}

/** The agent of an older session, after it was removed from the list. */
const goneAgent = (runtime: ConnectedAgentRuntimeConfig): ConnectedAgentView => ({
  id: runtime.agentId,
  program: "registry",
  name: runtime.name || "Removed agent",
  enabled: false,
  variables: [],
  status: { state: "failed", message: "This agent was removed.", signIn: [] },
  options: [],
  choices: {},
});

/** The access menu's text for a profile while an agent is selected. */
export function describeAgentAccess(
  name: string,
  profile: AccessProfileDefinition,
  program?: ConnectedAgentKind,
): string {
  const access = connectedAgentAccessFor(profile, program);
  if (access === "ask") {
    return `${name} ${askFirstWords(program)} It runs outside CoWork OS's sandbox, so CoWork OS relies on it to ask.`;
  }
  return access === "full"
    ? `${name} changes files, runs commands and uses the network, and decides itself what to ask. CoWork OS's protected locations and blocked commands stay off limits for what it asks about.`
    : connectedAgentAccessMessage(name, program);
}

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
