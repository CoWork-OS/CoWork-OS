/**
 * What an agent can work with: Claude Code and added agents with the person's own sign-ins,
 * models of the person's providers, and programs signed in on servers. Pure functions that turn
 * what the app knows and what the person picked (`RuntimeDraft`) into a `StudioRuntime`.
 * Reading it is in use-agent-sources.ts, the picker in RuntimePicker.tsx.
 */
import {
  CLAUDE_CODE_MODEL_LABELS,
  type ClaudeCodeState,
} from "../../../shared/claude-code-runtime";
import {
  CONNECTED_AGENT_PROGRAM_LABELS,
  optionsForModel,
  type ConnectedAgentChoices,
  type ConnectedAgentsState,
} from "../../../shared/connected-agents";
import { CLAUDE_OPUS_5_6_MODEL, isGpt63Astra } from "../../../shared/llm-provider-catalog";
import { serverSignInKey } from "../../../shared/studio";
import type {
  StudioRuntime,
  StudioServerAccess,
  StudioServerAccount,
  StudioServerProgram,
} from "../../../shared/studio";
import type { ClaudeCodeModel, LLMProviderType } from "../../../shared/types";
import { describeClaudeCodeOffer } from "../../claude-code/composer";
import {
  describeAgentModel,
  describeAgentProblem,
} from "../../connected-agents/use-connected-agents";
import type { SettingsTarget } from "../SettingsNav/settings-pages";
import { shortModelName } from "./crew-model";

export const PROGRAM_NAME: Record<StudioServerProgram, string> = {
  claude: "Claude Code",
  codex: "Codex",
};

export const PROGRAM_ICON: Record<StudioServerProgram, string> = {
  claude: "claude-code",
  codex: "codex",
};

export interface ProviderInfo {
  type: LLMProviderType;
  name: string;
  configured: boolean;
}

export interface ProviderModel {
  key: string;
  displayName: string;
}

export interface ProviderStatus {
  currentProvider: string;
  currentModel: string;
  providers: ProviderInfo[];
}

/** Everything on this computer an agent can work with, as far as it is read already. */
export interface AgentSources {
  claude: ClaudeCodeState | null;
  agents: ConnectedAgentsState | null;
  providers: ProviderStatus | null;
}

export interface LocalSource {
  /** `claude_code`, `agent:<id>` or `provider:<type>`; for something not added yet `add:<name>`. */
  id: string;
  icon: string;
  name: string;
  /** Whose account it uses. */
  detail: string;
  /** One line on what to do before it can be used. */
  problem: string | null;
  settings: SettingsTarget;
}

const MODELS: SettingsTarget = { tab: "aimodels", sub: "llm" };
const CLAUDE: SettingsTarget = { tab: "aimodels", sub: "claude" };
const AGENTS: SettingsTarget = { tab: "aimodels", sub: "agents" };

/** Offered even without a key, so that a new crew finds them. */
const SUGGESTED: ReadonlyArray<{ type: LLMProviderType; name: string; same?: LLMProviderType }> = [
  { type: "openai", name: "OpenAI" },
  { type: "gemini", name: "Google Gemini" },
  { type: "zai", name: "GLM (Z.AI)", same: "glm" },
];

/** Every choice on this computer: own sign-ins first, then models, then what needs a step. */
export function localSources({ claude, agents, providers }: AgentSources): LocalSource[] {
  const sources: LocalSource[] = [];
  if (claude) {
    const problem = describeClaudeCodeOffer(claude);
    sources.push({
      id: "claude_code",
      icon: "claude-code",
      name: "Claude Code",
      detail: "Your sign-in on this computer",
      problem:
        problem === undefined ? "Turn it on in Settings to use your own Claude account." : problem,
      settings: CLAUDE,
    });
  }
  for (const agent of agents?.agents ?? []) {
    sources.push({
      id: `agent:${agent.id}`,
      icon: agent.program,
      name: agent.name,
      detail: "Your sign-in on this computer",
      problem: agent.enabled ? describeAgentProblem(agent) : "It is turned off in Settings.",
      settings: AGENTS,
    });
  }
  for (const provider of providers?.providers ?? []) {
    if (!provider.configured) continue;
    sources.push({
      id: `provider:${provider.type}`,
      icon: provider.type,
      name: provider.name,
      detail: "Set up in CoWork OS",
      problem: null,
      settings: MODELS,
    });
  }
  for (const { program, installed } of agents?.programs ?? []) {
    if (agents?.agents.some((agent) => agent.program === program)) continue;
    if (!installed && program !== "codex-acp") continue;
    sources.push({
      id: `add:${program}`,
      icon: program,
      name: CONNECTED_AGENT_PROGRAM_LABELS[program],
      detail: "",
      problem: installed
        ? "Installed here. Add it in Settings to use its sign-in."
        : "Add it in Settings to use your own ChatGPT account.",
      settings: AGENTS,
    });
  }
  if (providers) {
    const configured = (type: LLMProviderType | undefined) =>
      providers.providers.some((entry) => entry.type === type && entry.configured);
    for (const { type, name, same } of SUGGESTED) {
      if (configured(type) || configured(same)) continue;
      sources.push({
        id: `add:${type}`,
        icon: type,
        name,
        detail: "",
        problem: "Add an API key in Settings.",
        settings: MODELS,
      });
    }
  }
  return [
    ...sources.filter((source) => !source.problem),
    ...sources.filter((source) => source.problem),
  ];
}

// ---- What the person picked ------------------------------------------------------------------

export interface RuntimeDraft {
  place: "local" | "server";
  /** Id of a `LocalSource`; null takes the first one that is ready, until `withDefaults`. */
  source: string | null;
  /** Id of a sign-in on a server; null takes the first one that is ready, as above. */
  accountId: string | null;
  /** Picked model by source or account. Empty leaves it to the program. */
  models: Record<string, string>;
  effort: string | null;
  /** Options of added agents, by agent. */
  choices: Record<string, ConnectedAgentChoices>;
  serverAccess: StudioServerAccess;
  /** A full-access confirmation belongs to this sign-in, even if its entry is edited in place. */
  serverGrant?: string;
  serverFolder: string;
}

export const NEW_RUNTIME: RuntimeDraft = {
  place: "local",
  source: null,
  accountId: null,
  models: {},
  effort: null,
  choices: {},
  serverAccess: "edit",
  serverFolder: "",
};

/**
 * The picked source, or the first ready one while nothing is picked. Undefined when there is none
 * to use: one that was picked is never replaced by another account.
 */
export function sourceOf(
  draft: Pick<RuntimeDraft, "source">,
  sources: readonly LocalSource[],
): LocalSource | undefined {
  return sources.find(
    (source) => !source.problem && (draft.source === null || source.id === draft.source),
  );
}

export const providerTypeOf = (source: LocalSource | undefined): string | null =>
  source?.id.startsWith("provider:") ? source.id.slice("provider:".length) : null;

export { serverSignInKey };

/** What to do before an agent can use this sign-in, or null when it looks ready. */
export function describeAccountProblem({ program, status }: StudioServerAccount): string | null {
  const name = PROGRAM_NAME[program];
  if (status.error) return status.error;
  if (status.checkedAt === undefined) return "Not checked yet.";
  if (status.installed === false) return `${name} isn't installed on this machine.`;
  if (status.signedIn !== true) return "Not signed in.";
  return null;
}

/** The picked sign-in, by the same rule as `sourceOf`. */
export function accountOf(
  draft: Pick<RuntimeDraft, "accountId">,
  accounts: readonly StudioServerAccount[],
): StudioServerAccount | undefined {
  return accounts.find(
    (account) =>
      !describeAccountProblem(account) &&
      (draft.accountId === null || account.id === draft.accountId),
  );
}

/** A change by the person. Access that was allowed for one sign-in does not go to another. */
export function changedRuntime(draft: RuntimeDraft, change: Partial<RuntimeDraft>): RuntimeDraft {
  const moved = change.accountId !== undefined && change.accountId !== draft.accountId;
  return {
    ...draft,
    ...(moved ? { serverAccess: "edit" as const, serverGrant: undefined } : {}),
    ...change,
  };
}

/**
 * The draft with what is preselected now written into it, so that a source that is found a few
 * seconds later only adds a choice and does not move the selection.
 */
export function withDefaults(
  draft: RuntimeDraft,
  sources: AgentSources,
  accounts: readonly StudioServerAccount[],
): RuntimeDraft {
  const source =
    draft.place === "local" ? (sourceOf(draft, localSources(sources))?.id ?? null) : null;
  const accountId = draft.place === "server" ? (accountOf(draft, accounts)?.id ?? null) : null;
  const next = {
    source: draft.source ?? source,
    accountId: draft.accountId ?? accountId,
  };
  return next.source === draft.source && next.accountId === draft.accountId
    ? draft
    : { ...draft, ...next };
}

/** Every source on this computer has answered, so the first ready one stays the first. */
export const areSourcesRead = ({ claude, agents, providers }: AgentSources): boolean =>
  providers !== null && agents !== null && claude !== null && (!claude.enabled || !!claude.status);

const OPUS = [
  CLAUDE_OPUS_5_6_MODEL.key,
  CLAUDE_OPUS_5_6_MODEL.id,
  CLAUDE_OPUS_5_6_MODEL.bedrockId,
  CLAUDE_OPUS_5_6_MODEL.gatewayId,
] as string[];

/**
 * What a new project's first agent can work with: everything that is ready and needs no further
 * yes. An added agent needs one to Full access, which "Add agent" asks for.
 */
export const leadSources = (sources: AgentSources): LocalSource[] =>
  localSources(sources).filter((source) => !source.problem && !source.id.startsWith("agent:"));

/**
 * The one to preselect: the provider CoWork uses now, else the first one. Null when there is
 * none, undefined while a better one may still turn up.
 */
export function defaultLeadSource(sources: AgentSources): LocalSource | null | undefined {
  const ready = leadSources(sources);
  const current = sources.providers && `provider:${sources.providers.currentProvider}`;
  const used = ready.find((source) => source.id === current);
  if (used) return used;
  return areSourcesRead(sources) ? (ready[0] ?? null) : undefined;
}

/** The model CoWork uses now, when it is this provider's; else a strong one; else the first. */
export function defaultModel(
  type: string,
  models: readonly ProviderModel[],
  status: Pick<ProviderStatus, "currentProvider" | "currentModel"> | null,
): ProviderModel | undefined {
  return (
    (status?.currentProvider === type
      ? models.find((model) => model.key === status.currentModel)
      : undefined) ??
    models.find((model) => isGpt63Astra(model.key) || OPUS.includes(model.key)) ??
    models[0]
  );
}

export type PickedRuntime =
  /** `name` is what a handle can be made from. */
  { runtime: StudioRuntime; name: string } | { runtime: null; problem: string };

const notYet = (problem: string): PickedRuntime => ({ runtime: null, problem });

/** The runtime that will be added, or what is still missing for it. */
export function pickedRuntime(
  draft: RuntimeDraft,
  input: {
    sources: AgentSources;
    accounts: readonly StudioServerAccount[];
    /** Models of the picked provider; null while they are read. */
    models: readonly ProviderModel[] | null;
  },
): PickedRuntime {
  if (draft.place === "server") {
    const account = accountOf(draft, input.accounts);
    if (!account) {
      const chosen = input.accounts.find((entry) => entry.id === draft.accountId);
      const problem = chosen && describeAccountProblem(chosen);
      if (problem) return notYet(`${chosen.label} is not ready: ${problem}`);
      return notYet("Choose a sign-in on a server.");
    }
    const model = draft.models[account.id]?.trim();
    const folder = draft.serverFolder.trim();
    return {
      name: shortModelName(model || PROGRAM_NAME[account.program]),
      runtime: {
        kind: "server",
        accountId: account.id,
        access: draft.serverGrant === serverSignInKey(account) ? draft.serverAccess : "edit",
        ...(model ? { model } : {}),
        ...(folder ? { folder } : {}),
      },
    };
  }
  const sources = localSources(input.sources);
  const source = sourceOf(draft, sources);
  if (!source) {
    const chosen = sources.find((entry) => entry.id === draft.source);
    return notYet(
      chosen?.problem
        ? `${chosen.name} is not ready: ${chosen.problem}`
        : "Choose what the agent works with.",
    );
  }
  const picked = draft.models[source.id];
  if (source.id === "claude_code") {
    const own = input.sources.claude?.newSession;
    const model = picked ?? own?.model ?? "opus";
    const effort = draft.effort ?? own?.effort ?? "";
    return {
      name: shortModelName(CLAUDE_CODE_MODEL_LABELS[model as ClaudeCodeModel] ?? "claude"),
      runtime: {
        kind: "claude_code",
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}),
      },
    };
  }
  const type = providerTypeOf(source);
  if (type) {
    if (!input.models) return notYet("Reading the models…");
    const model =
      input.models.find((entry) => entry.key === picked) ??
      defaultModel(type, input.models, input.sources.providers);
    if (!model) return notYet(`${source.name} offers no models. Look at it in Settings.`);
    return {
      name: shortModelName(model.displayName || model.key),
      runtime: { kind: "provider", providerType: type, modelKey: model.key },
    };
  }
  const agent = input.sources.agents?.agents.find((entry) => `agent:${entry.id}` === source.id);
  if (!agent) return notYet("This agent was removed. Choose another one.");
  const options = agentChoices(draft, agent);
  return {
    name: shortModelName(
      (describeAgentModel(agent, options)?.chosen && describeAgentModel(agent, options)?.name) ||
        agent.name,
    ),
    runtime: {
      kind: "agent",
      agentId: agent.id,
      ...(Object.keys(options).length > 0 ? { options } : {}),
    },
  };
}

/** The picked options that the agent still offers; until something is picked, its last ones. */
export function agentChoices(
  draft: Pick<RuntimeDraft, "choices">,
  agent: ConnectedAgentsState["agents"][number],
): ConnectedAgentChoices {
  const choices = draft.choices[agent.id] ?? agent.choices;
  const offered = optionsForModel(agent, choices);
  return Object.fromEntries(
    Object.entries(choices).filter(([id, value]) =>
      offered.some((option) => option.id === id && option.values.some((e) => e.value === value)),
    ),
  );
}
