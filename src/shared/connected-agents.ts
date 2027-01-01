/**
 * Agents the person installed and added in Settings > AI & Models > Agents. CoWork starts the
 * program and talks to it over the Agent Client Protocol, or over Codex's own
 * (docs/connected-agents.md). Shared types, IPC channels and pure helpers.
 */
import type { AccessProfileDefinition } from "./access-profiles";
import { hasAccessProfileScope } from "./access-profiles";
import {
  claudeCodeAccessFor,
  isClaudeCodeRuntime,
  type ClaudeCodeLimits,
} from "./claude-code-runtime";
import type { AgentConfig, ConnectedAgentRuntimeConfig } from "./types";

export const CONNECTED_AGENT_IPC_CHANNELS = {
  GET_STATE: "connectedAgents:getState",
  ADD: "connectedAgents:add",
  UPDATE: "connectedAgents:update",
  REMOVE: "connectedAgents:remove",
  CHECK: "connectedAgents:check",
  SIGN_IN: "connectedAgents:signIn",
  SET_NEW_SESSION: "connectedAgents:setNewSession",
  SET_TASK_AGENT: "connectedAgents:setTaskAgent",
  SEARCH_REGISTRY: "connectedAgents:searchRegistry",
  /** To the window: an agent reported its plan limits. */
  LIMITS_UPDATED: "connectedAgents:limitsUpdated",
} as const;

/** The programs CoWork knows how to start. The main process alone knows their commands. */
export const CONNECTED_AGENT_PROGRAMS = [
  "codex",
  "codex-acp",
  "agy",
  "muse",
  "opencode",
  "hermes",
  "droid",
  "copilot",
  "cursor",
  "grok",
  "kiro",
  "pi",
] as const;
export type ConnectedAgentProgram = (typeof CONNECTED_AGENT_PROGRAMS)[number];
/** "registry": found in the public agent registry, started as it was listed when it was added. */
export type ConnectedAgentKind = ConnectedAgentProgram | "registry";

export const CONNECTED_AGENT_PROGRAM_LABELS: Record<ConnectedAgentProgram, string> = {
  codex: "Codex",
  "codex-acp": "Codex ACP",
  agy: "Antigravity",
  muse: "Muse Code",
  opencode: "OpenCode",
  hermes: "Hermes Agent",
  droid: "Factory Droid",
  copilot: "GitHub Copilot",
  cursor: "Cursor",
  grok: "Grok Build",
  kiro: "Kiro",
  pi: "Pi",
};

/** Where each program's maker says how to install it. */
export const CONNECTED_AGENT_LINKS: Record<ConnectedAgentProgram, string> = {
  codex: "https://github.com/openai/codex",
  "codex-acp": "https://github.com/agentclientprotocol/codex-acp",
  agy: "https://antigravity.google/docs/ide/extensions/acp/",
  muse: "https://meta-models.github.io/muse-code-sdk/next/guides/editors-acp/",
  opencode: "https://opencode.ai/docs/",
  hermes: "https://github.com/NousResearch/hermes-agent",
  droid: "https://docs.factory.ai/",
  copilot: "https://github.com/github/copilot-cli",
  cursor: "https://cursor.com/cli",
  grok: "https://x.ai/cli",
  kiro: "https://kiro.dev/docs/cli/",
  pi: "https://github.com/svkozak/pi-acp",
};

/** These programs use their own installed sign-in. CoWork does not offer a
 * custom environment or an alternate executable for them. */
export const INSTALLED_AGENT_SETUP: Partial<
  Record<
    ConnectedAgentKind,
    {
      description: string;
      signIn: string;
    }
  >
> = {
  "codex-acp": {
    description:
      "Uses the separate codex-acp adapter, which brings a Codex of its own. Codex itself no longer needs it.",
    signIn: "Sign in with Codex in your terminal, then check the adapter again.",
  },
  agy: {
    description: "Requires an Antigravity CLI release with agy acp.",
    signIn: "Sign in with the Antigravity CLI in your terminal, then check again.",
  },
  muse: {
    description: "Experimental. Requires a Muse Code release with muse acp enabled.",
    signIn: "Sign in with Muse Code in your terminal, then check again.",
  },
};

/** What else a program needs, said beside its name. */
export const CONNECTED_AGENT_NEEDS: Partial<Record<ConnectedAgentKind, string>> = {
  pi: "Requires Pi 0.99 or later and the separate pi-acp adapter, which is not made by Pi's authors.",
};

export function allowsAgentVariables(program: ConnectedAgentKind): boolean {
  return INSTALLED_AGENT_SETUP[program] === undefined;
}

export const MAX_CONNECTED_AGENTS = 20;
export const MAX_CONNECTED_AGENT_NAME = 40;
export const MAX_AGENT_VARIABLES = 20;
export const MAX_AGENT_VARIABLE_VALUE = 8_192;

/** What to say before an agent is added. */
export const CONNECTED_AGENT_NOTICE: readonly string[] = [
  "The agent runs outside CoWork OS's sandbox, with its own sign-in, settings and tools. Usage counts against its own account.",
  "The agent decides itself what it asks about. CoWork OS answers those questions by your permission rules, but it can't see or stop what the agent doesn't ask about.",
  "So most agents work only in sessions with Full access. Codex and OpenCode can also ask you before every change. All of them work only on messages you send yourself in this app.",
];

/** A choice the agent offers for a session, such as its model. */
export interface ConnectedAgentOption {
  id: string;
  kind: "model" | "model_config" | "speed" | "thought_level";
  name: string;
  /** What the agent uses when nothing is chosen. */
  current: string;
  values: Array<{ value: string; name: string; description?: string }>;
}

/** The person's choices, by option id. A missing one is left to the agent. */
export type ConnectedAgentChoices = Record<string, string>;

/** Options returned after selecting a particular model, excluding the model list itself. */
export interface ConnectedAgentModelOptions {
  model: string;
  options: ConnectedAgentOption[];
}

export function optionsForModel(
  agent: Pick<ConnectedAgentView, "options" | "modelOptions">,
  choices: ConnectedAgentChoices,
): ConnectedAgentOption[] {
  const model = agent.options.find((option) => option.kind === "model");
  if (!model || !model.values.some(({ value }) => value === choices[model.id]))
    return agent.options;
  const selected = agent.modelOptions?.find((entry) => entry.model === choices[model.id]);
  return selected ? [model, ...selected.options] : agent.options;
}

export interface ConnectedAgentSignIn {
  id: string;
  name: string;
  description?: string;
  /** To run in the person's own terminal. Without it, CoWork asks the agent to sign in. */
  command?: string;
}

export interface ConnectedAgentStatus {
  state: "unchecked" | "ready" | "sign_in" | "not_installed" | "failed";
  version?: string;
  /** The agent's own words on what went wrong, without secrets. */
  message?: string;
  /** Why it can't keep to Ask for approval here, although it knows how to. */
  cannotAsk?: string;
  signIn: ConnectedAgentSignIn[];
  checkedAt?: number;
}

/** What an agent reported about the plan behind it, in the form Claude Code's limits have. */
export type PlanLimits = ClaudeCodeLimits;

export interface ConnectedAgentLimitsUpdate {
  agentId: string;
  /** Undefined when what was known no longer counts. */
  limits?: PlanLimits;
}

/** One added agent, as the window sees it: never the value of a variable. */
export interface ConnectedAgentView {
  id: string;
  program: ConnectedAgentKind;
  /** For an agent from the registry: what CoWork starts, for example "goose acp". */
  command?: string;
  name: string;
  enabled: boolean;
  /** It may use the person's connectors and skills. */
  sharesTools?: boolean;
  variables: string[];
  status: ConnectedAgentStatus;
  options: ConnectedAgentOption[];
  modelOptions?: ConnectedAgentModelOptions[];
  /** The last choices, for the next new session. */
  choices: ConnectedAgentChoices;
  /** Set once the agent reported them; only Codex does. */
  limits?: PlanLimits;
}

export interface ConnectedAgentsState {
  agents: ConnectedAgentView[];
  /** The known programs, and whether each is installed here. */
  programs: Array<{ program: ConnectedAgentProgram; installed: boolean }>;
  /** The agent the next new session starts in; null for one of the models. */
  chosen: string | null;
}

/**
 * What to add: a program CoWork knows, or a registry entry. `starts` is what its row showed; the
 * entry is refused when it would start differently now. It is never run.
 */
export type ConnectedAgentAddition =
  | { program: ConnectedAgentProgram }
  | { registryId: string; starts: string };

/** One agent of the public registry, as the window sees it. */
export interface RegistryAgentView {
  id: string;
  name: string;
  description: string;
  authors: string;
  license: string;
  /** An https address, when the entry has one. */
  website?: string;
  /** The variables, installed program and arguments; undefined when it wasn't found. */
  starts?: string;
  /** When it wasn't found: for the person's own terminal, if it comes from a package manager. */
  install?: string;
}

export interface ConnectedAgentUpdate {
  id: string;
  name?: string;
  enabled?: boolean;
  sharesTools?: boolean;
  setVariable?: { name: string; value: string };
  removeVariable?: string;
}

/** What the next new session starts in, and the choices for it. */
export interface ConnectedAgentNewSession {
  agentId: string | null;
  choices?: ConnectedAgentChoices;
}

export interface ConnectedAgentForTask {
  taskId: string;
  agentId: string;
  choices: ConnectedAgentChoices;
}

const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;
/** They change which program or library is loaded, or belong to CoWork itself. */
const REFUSED_VARIABLE =
  /^(?:PATH|HOME|USERPROFILE|SHELL|IFS|ENV|BASH_ENV|PERL5.*|RUBYOPT|RUBYLIB|PYTHON.*|PI_ACP_PI_COMMAND|NODE_.*|NPM_CONFIG_.*|BUN_.*|DENO_.*|JAVA_TOOL_OPTIONS|LD_.*|DYLD_.*|COWORK_.*|ELECTRON_.*|VITE_.*)$/i;

/** Why a variable can't be set for an agent, or null when it can. */
export function agentVariableProblem(name: string): string | null {
  if (!VARIABLE_NAME.test(name)) {
    return "Use letters, digits and underscores for the variable's name.";
  }
  if (REFUSED_VARIABLE.test(name)) {
    return `${name} can't be set here, because it changes which code the agent runs.`;
  }
  return null;
}

export function getConnectedAgentRuntime(
  config: AgentConfig | null | undefined,
): ConnectedAgentRuntimeConfig | null {
  const runtime = config?.externalRuntime;
  return runtime?.kind === "agent" ? runtime : null;
}

/**
 * Whether the session runs in a program with the person's own account: Claude Code or an added
 * agent. Only a turn the person starts in the app's window may run there, and its conversation is
 * never sent to one of CoWork's own models on the side.
 */
export function isPersonalRuntime(config: AgentConfig | null | undefined): boolean {
  return isClaudeCodeRuntime(config) || getConnectedAgentRuntime(config) !== null;
}

/** The name to show for a session's runtime. */
export function personalRuntimeName(config: AgentConfig | null | undefined): string {
  if (isClaudeCodeRuntime(config)) return "Claude Code";
  return getConnectedAgentRuntime(config)?.name || "The agent";
}

/**
 * "full": the agent decides itself what to ask. "ask": it was started so that it asks before every
 * change, and the person answers each time.
 */
export type ConnectedAgentAccess = "full" | "ask";

/**
 * Programs that were seen to ask before every change, web page and server tool when CoWork starts
 * them for it, also against settings that allow everything. How, and what was tried, is in
 * ask-first.ts and codex-rpc.ts in the main process. A program that only usually asks doesn't
 * belong here.
 */
const ASK_FIRST_PROGRAMS: readonly ConnectedAgentKind[] = ["codex", "opencode"];

export const canAskFirst = (program: ConnectedAgentKind | undefined): boolean =>
  program !== undefined && ASK_FIRST_PROGRAMS.includes(program);

/**
 * Whether an added agent can plan without changing anything. It has to ask before every change, so
 * that CoWork can say no each time, and to know that it only plans. Tried with Codex.
 */
export const canPlanFirst = (program: ConnectedAgentKind | undefined): boolean =>
  program === "codex";

export const agentCannotPlanMessage = (name: string): string =>
  `${name} can't plan first in CoWork OS. For a plan, or an answer without changes, pick Claude Code, Codex or a connected model.`;

/** What one of them does with Ask for approval, to be read after its name or "it". */
export const askFirstWords = (program: ConnectedAgentKind | undefined): string =>
  program === "codex"
    ? "asks you before every change and before a command goes online. It can read files, also outside the workspace, without asking. Its web search is off."
    : "asks you before every change, command and web page. Reading in the workspace doesn't ask.";

/**
 * What a profile means for an added agent; null when the agent can't keep to it. Full access has
 * to be without any limit, because nothing holds the program to one.
 */
export function connectedAgentAccessFor(
  profile: AccessProfileDefinition,
  program?: ConnectedAgentKind,
): ConnectedAgentAccess | null {
  if (
    hasAccessProfileScope(profile) ||
    profile.network === "disabled" ||
    profile.shellAccess === false
  ) {
    return null;
  }
  if (canAskFirst(program) && claudeCodeAccessFor(profile) === "ask") return "ask";
  return profile.sandbox === "danger-full-access" ? "full" : null;
}

/** What to say before one program is turned on, with what is true for this one. */
export const connectedAgentNotice = (program: ConnectedAgentKind): readonly string[] => [
  "It runs outside CoWork OS's sandbox, with its own sign-in, settings and tools. Usage counts against its own account.",
  ...(canAskFirst(program)
    ? [`With Ask for approval, it ${askFirstWords(program)} CoWork OS relies on it to ask.`]
    : [
        "It decides itself what it asks about, so it works only in sessions with Full access. CoWork OS can't see or stop what it doesn't ask about.",
      ]),
  "It works only on messages you send yourself in this app.",
];

export const connectedAgentAccessMessage = (name: string, program?: ConnectedAgentKind): string =>
  canAskFirst(program)
    ? `${name} runs outside CoWork OS's sandbox, so it works only with Ask for approval or Full access, without folder or site rules. Choose one of them, or pick another model.`
    : `${name} runs outside CoWork OS's sandbox and decides itself what to ask, so it works only with Full access. Choose Full access, or pick another model.`;
