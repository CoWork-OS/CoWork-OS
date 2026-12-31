/** The agents the person added, encrypted at rest with the values of their variables. */
import { randomUUID } from "node:crypto";
import {
  agentVariableProblem,
  allowsAgentVariables,
  CONNECTED_AGENT_PROGRAM_LABELS,
  CONNECTED_AGENT_PROGRAMS,
  MAX_AGENT_VARIABLE_VALUE,
  MAX_AGENT_VARIABLES,
  MAX_CONNECTED_AGENT_NAME,
  MAX_CONNECTED_AGENTS,
  optionsForModel,
  type ConnectedAgentChoices,
  type ConnectedAgentKind,
  type ConnectedAgentModelOptions,
  type ConnectedAgentOption,
  type ConnectedAgentProgram,
  type ConnectedAgentStatus,
  type ConnectedAgentUpdate,
  type ConnectedAgentView,
} from "../../../shared/connected-agents";
import {
  assertNotAnthropicSubscriptionToken,
  isAnthropicSubscriptionToken,
} from "../../../shared/anthropic-subscription-token";
import type { ConnectedAgentRuntimeConfig } from "../../../shared/types";
import { SecureSettingsRepository } from "../../database/SecureSettingsRepository";
import { createLogger } from "../../utils/logger";
import { connectedAgentErrors } from "./errors";
import { launchSchema, startLine, type RegistryLaunch } from "./registry";
import { isRecord, text } from "./rpc";

const log = createLogger("ConnectedAgents");
const CATEGORY = "connected-agents";

export interface SavedAgent {
  id: string;
  program: ConnectedAgentKind;
  /** For an agent from the registry: how it starts, as it was listed when it was added. */
  launch?: RegistryLaunch;
  name: string;
  enabled: boolean;
  /** It may use the person's connectors and skills. Off until they turn it on. */
  sharesTools?: boolean;
  /** Values never leave the main process, except into the agent's own environment. */
  variables: Record<string, string>;
  status: ConnectedAgentStatus;
  options: ConnectedAgentOption[];
  modelOptions?: ConnectedAgentModelOptions[];
  choices: ConnectedAgentChoices;
}

interface StoredSettings {
  agents?: unknown;
  chosen?: unknown;
}

const UNCHECKED: ConnectedAgentStatus = { state: "unchecked", signIn: [] };

/** One line of plain text that is safe to show in a menu. */
export const cleanName = (value: string): string =>
  value
    .replace(/[\p{C}\s]+/gu, " ")
    .trim()
    .slice(0, MAX_CONNECTED_AGENT_NAME);

const stringRecord = (value: unknown): Record<string, string> =>
  Object.fromEntries(
    Object.entries(isRecord(value) ? value : {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );

/** One that was saved before they were refused is left out, and gone at the next change. */
const savedVariables = (value: unknown): Record<string, string> =>
  Object.fromEntries(
    Object.entries(stringRecord(value)).filter(([, entry]) => !isAnthropicSubscriptionToken(entry)),
  );

function readAgent(value: unknown): SavedAgent | null {
  if (!isRecord(value)) return null;
  const known = CONNECTED_AGENT_PROGRAMS.find((program) => program === value.program);
  const launch =
    value.program === "registry" ? launchSchema.safeParse(value.launch).data : undefined;
  const program = known ?? (launch && "registry");
  const id = text(value.id);
  if (!program || !id) return null;
  return {
    id,
    program,
    ...(launch ? { launch } : {}),
    name:
      cleanName(text(value.name)) ||
      (known ? CONNECTED_AGENT_PROGRAM_LABELS[known] : (launch?.id ?? "")),
    enabled: value.enabled === true,
    ...(value.sharesTools === true ? { sharesTools: true } : {}),
    variables: allowsAgentVariables(program) ? savedVariables(value.variables) : {},
    status: isRecord(value.status) ? (value.status as unknown as ConnectedAgentStatus) : UNCHECKED,
    options: Array.isArray(value.options) ? (value.options as ConnectedAgentOption[]) : [],
    ...(Array.isArray(value.modelOptions)
      ? { modelOptions: value.modelOptions as ConnectedAgentModelOptions[] }
      : {}),
    choices: stringRecord(value.choices),
  };
}

export class ConnectedAgentsStore {
  static list(): SavedAgent[] {
    const { agents } = this.read();
    return (Array.isArray(agents) ? agents : []).flatMap((entry) => readAgent(entry) ?? []);
  }

  static get(id: string): SavedAgent | undefined {
    return this.list().find((agent) => agent.id === id);
  }

  /** The agent the next new session starts in, while it can be used. */
  static getChosen(): string | null {
    const { chosen } = this.read();
    return this.list().find((agent) => agent.id === chosen && agent.enabled)?.id ?? null;
  }

  static setChosen(id: string | null): void {
    if (id !== null && !this.get(id)) throw new Error("This agent is no longer in the list.");
    this.store({ chosen: id });
  }

  static add(added: ConnectedAgentProgram | { name: string; launch: RegistryLaunch }): SavedAgent {
    const agents = this.list();
    if (agents.length >= MAX_CONNECTED_AGENTS) {
      throw new Error(`CoWork OS keeps up to ${MAX_CONNECTED_AGENTS} agents. Remove one first.`);
    }
    const known = typeof added === "string";
    const label = known
      ? CONNECTED_AGENT_PROGRAM_LABELS[added]
      : cleanName(added.name) || added.launch.id;
    const names = new Set(agents.map((agent) => agent.name));
    let name = label;
    for (let number = 2; names.has(name); number += 1) name = `${label} ${number}`;
    const agent: SavedAgent = {
      id: randomUUID(),
      program: known ? added : "registry",
      ...(known ? {} : { launch: added.launch }),
      name,
      enabled: true,
      variables: {},
      status: UNCHECKED,
      options: [],
      choices: {},
    };
    this.store({ agents: [...agents, agent] });
    return agent;
  }

  static update(change: ConnectedAgentUpdate): SavedAgent {
    return this.change(change.id, (agent) => {
      const variables = { ...agent.variables };
      if (change.removeVariable !== undefined) delete variables[change.removeVariable];
      if (change.setVariable) {
        if (!allowsAgentVariables(agent.program))
          throw new Error(
            "This agent uses its installed settings. Custom variables are unavailable.",
          );
        const { name, value } = change.setVariable;
        const problem = agentVariableProblem(name);
        if (problem) throw new Error(problem);
        if (value.length > MAX_AGENT_VARIABLE_VALUE || value.includes("\0")) {
          throw new Error("This value is too long or can't be used in a variable.");
        }
        assertNotAnthropicSubscriptionToken(value);
        variables[name] = value;
        if (Object.keys(variables).length > MAX_AGENT_VARIABLES) {
          throw new Error(`An agent takes up to ${MAX_AGENT_VARIABLES} variables.`);
        }
      }
      const name = change.name === undefined ? agent.name : cleanName(change.name);
      if (!name) throw new Error("Give the agent a name.");
      return {
        ...agent,
        name,
        enabled: change.enabled ?? agent.enabled,
        sharesTools: change.sharesTools ?? agent.sharesTools,
        variables,
        ...(change.setVariable || change.removeVariable ? { modelOptions: undefined } : {}),
      };
    });
  }

  static setChecked(
    id: string,
    status: ConnectedAgentStatus,
    options: ConnectedAgentOption[] | undefined,
  ): void {
    this.change(id, (agent) => ({
      ...agent,
      status,
      ...(options ? { options, modelOptions: undefined } : {}),
    }));
  }

  /** Keep a bounded list of models checked from the picker without replacing the defaults. */
  static setModelOptions(id: string, model: string, options: ConnectedAgentOption[]): void {
    this.change(id, (agent) => ({
      ...agent,
      modelOptions: [
        { model, options: options.filter((option) => option.kind !== "model") },
        ...(agent.modelOptions ?? []).filter((entry) => entry.model !== model),
      ].slice(0, 8),
    }));
  }

  static setChoices(id: string, choices: ConnectedAgentChoices): void {
    this.change(id, (agent) => ({
      ...agent,
      choices: offeredChoices(optionsForModel(agent, choices), choices),
    }));
  }

  static remove(id: string): void {
    const { chosen } = this.read();
    this.store({
      agents: this.list().filter((agent) => agent.id !== id),
      ...(chosen === id ? { chosen: null } : {}),
    });
  }

  private static change(id: string, apply: (agent: SavedAgent) => SavedAgent): SavedAgent {
    const agents = this.list();
    const index = agents.findIndex((agent) => agent.id === id);
    if (index < 0) throw new Error("This agent is no longer in the list.");
    agents[index] = apply(agents[index]);
    this.store({ agents });
    return agents[index];
  }

  private static read(): StoredSettings {
    if (!SecureSettingsRepository.isInitialized()) return {};
    try {
      const stored =
        SecureSettingsRepository.getInstance().loadWithStatus<StoredSettings>(CATEGORY);
      return (stored.status === "success" && stored.data) || {};
    } catch (error) {
      log.error("Failed to read the added agents:", error);
      return {};
    }
  }

  private static store(changes: StoredSettings): void {
    if (!SecureSettingsRepository.isInitialized()) {
      throw new Error("Settings storage is not available. Restart CoWork OS and try again.");
    }
    const repository = SecureSettingsRepository.getInstance();
    const stored = repository.loadWithStatus<StoredSettings>(CATEGORY);
    // Saving over a list that can't be read now would lose every agent in it.
    if (stored.status !== "success" && stored.status !== "not_found") {
      throw new Error("The added agents can't be read right now, so nothing was changed.");
    }
    if (!repository.save(CATEGORY, { ...stored.data, ...changes })) {
      throw new Error("The agent could not be saved, so nothing changed. Try again.");
    }
  }
}

/** Only values the agent offers, so an old choice can't linger or be made up. */
export function offeredChoices(
  options: readonly ConnectedAgentOption[],
  choices: ConnectedAgentChoices,
): ConnectedAgentChoices {
  return Object.fromEntries(
    options.flatMap(({ id, values }) =>
      values.some(({ value }) => value === choices[id]) ? [[id, choices[id]]] : [],
    ),
  );
}

/** What a task stores to run in this agent. Throws when it can't be used now. */
export function connectedAgentRuntime(
  agentId: string,
  choices: ConnectedAgentChoices = {},
): ConnectedAgentRuntimeConfig {
  const agent = ConnectedAgentsStore.get(agentId);
  if (!agent) throw connectedAgentErrors.unknown();
  if (!agent.enabled) throw connectedAgentErrors.disabled(agent.name);
  const options = offeredChoices(optionsForModel(agent, choices), choices);
  return {
    kind: "agent",
    agentId,
    name: agent.name,
    ...(Object.keys(options).length > 0 ? { options } : {}),
  };
}

export function toView(agent: SavedAgent): ConnectedAgentView {
  const { variables, launch, ...rest } = agent;
  return {
    ...rest,
    ...(launch ? { command: startLine(launch.command, launch) } : {}),
    variables: Object.keys(variables).sort(),
  };
}
