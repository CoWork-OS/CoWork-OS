import type { AccessProfileDefinition } from "../../../shared/access-profiles";
import {
  CLAUDE_CODE_RUNTIME_CONFIG,
  withClaudeCodeOptions,
  type ClaudeCodeState,
} from "../../../shared/claude-code-runtime";
import {
  canPlanFirst,
  connectedAgentAccessFor,
  connectedAgentAccessMessage,
  optionsForModel,
  type ConnectedAgentsState,
  type ConnectedAgentView,
} from "../../../shared/connected-agents";
import type { DraftCheckout } from "../../../shared/draft-checkout";
import { sameDraftProgram, type DraftProgram } from "../../../shared/draft-model";
import type { AgentConfig } from "../../../shared/types";
import {
  describeClaudeCodeAccess,
  describeClaudeCodeDraftProblem,
  describeClaudeCodeOffer,
  describeUnsupportedDraft,
} from "../../claude-code/composer";
import { describeAgentProblem } from "../../connected-agents/use-connected-agents";
import type { ModelDropdownProps } from "./ModelDropdown";

/** Availability is advisory. Each program must still pass desktop task admission
 * and its own per-turn permission check. Drafts never provide a command. */
export interface ProgramOffers {
  claude?: ClaudeCodeState | null;
  agents?: readonly ConnectedAgentView[];
  installed?: ConnectedAgentsState["programs"];
}

export function programLabel(program: DraftProgram, offers?: ProgramOffers) {
  if (program.kind === "claude-code") return "Claude Code";
  return offers?.agents?.find((agent) => agent.id === program.agentId)?.name ?? "Unavailable agent";
}

/** A connected agent can act without asking CoWork. Do not apply a native
 * model's or Claude Code's permission description to both sides. */
export function comparisonProgramAccess(
  first: DraftProgram | undefined,
  second: DraftProgram | undefined,
  profile: AccessProfileDefinition,
  offers?: ProgramOffers,
): string {
  const connected = [first, second].filter(
    (program): program is Extract<DraftProgram, { kind: "agent" }> => program?.kind === "agent",
  );
  const shared = `Both runs use ${profile.label}.`;
  if (!connected.length) return `${shared} ${describeClaudeCodeAccess(profile)}`;
  const names = [...new Set(connected.map((program) => programLabel(program, offers)))];
  const access = connected.map((program) =>
    connectedAgentAccessFor(
      profile,
      offers?.agents?.find((agent) => agent.id === program.agentId)?.program,
    ),
  );
  if (access.includes(null))
    return "Both runs share one access profile. Installed programs run outside CoWork OS’s sandbox.";
  if (!access.includes("full")) {
    const one = names.length === 1;
    return `${shared} ${names.join(" and ")} ${one ? "runs" : "run"} outside CoWork OS’s sandbox and ${one ? "asks" : "ask"} you before every change.`;
  }
  return `${shared} ${names.join(" and ")} ${names.length === 1 ? "runs" : "run"} outside CoWork OS’s sandbox and ${names.length === 1 ? "decides" : "decide"} when to ask.`;
}

export function comparisonProgramProblem(
  checkout: DraftCheckout,
  first: DraftProgram | undefined,
  offers: ProgramOffers,
  access: AccessProfileDefinition | undefined,
  draft: Parameters<typeof describeUnsupportedDraft>[1] = {},
): string | undefined {
  const second = checkout.alternativeProgram;
  if (!first && !second) return;
  if (!access) return "Check the access profile before comparing installed programs.";
  if (checkout.variants === 3) return "Choose two variants to compare installed programs.";
  if (first && !second && !checkout.alternative)
    return "Choose a model or installed program for approach B.";
  if (first && second && sameDraftProgram(first, second))
    return "Choose a different program, model or effort for approach B.";
  for (const [index, program] of [first, second].entries()) {
    if (!program) continue;
    const label = index ? "Approach B" : "Approach A";
    if (program.kind === "claude-code") {
      const offered = describeClaudeCodeOffer(offers.claude ?? null);
      if (offered === undefined) return `${label} needs Claude Code enabled in Settings.`;
      const problem = offered || describeClaudeCodeDraftProblem({ ...draft, access });
      if (problem) return `${label} · ${problem}`;
      continue;
    }
    const agent = offers.agents?.find((entry) => entry.id === program.agentId && entry.enabled);
    if (!agent) return `${label}’s agent is unavailable. Reconnect it or choose another source.`;
    if (!connectedAgentAccessFor(access, agent.program))
      return `${label} · ${connectedAgentAccessMessage(agent.name, agent.program)}`;
    const problem =
      describeAgentProblem(agent) ||
      describeUnsupportedDraft(agent.name, draft, canPlanFirst(agent.program));
    if (problem) return `${label} · ${problem}`;
    if (
      agent.status.state !== "ready" ||
      // The list has only the programs CoWork knows by itself.
      (offers.installed &&
        agent.program !== "registry" &&
        !offers.installed.some((item) => item.program === agent.program && item.installed))
    )
      return `Check ${agent.name} in Settings before comparing.`;
    const options = optionsForModel(agent, program.choices);
    if (
      Object.entries(program.choices).some(
        ([id, value]) =>
          !options.some(
            (option) => option.id === id && option.values.some((entry) => entry.value === value),
          ),
      )
    )
      return `${label}’s agent options changed. Choose its model or effort again.`;
  }
  if (!checkout.check?.trim()) return "Enter the same check for both approaches.";
}

export function comparisonProgramConfig(
  program: DraftProgram,
  offers: ProgramOffers,
): Pick<AgentConfig, "externalRuntime"> {
  return {
    externalRuntime:
      program.kind === "claude-code"
        ? withClaudeCodeOptions(CLAUDE_CODE_RUNTIME_CONFIG, program)
        : {
            kind: "agent",
            agentId: program.agentId,
            name: programLabel(program, offers),
            options: program.choices,
          },
  };
}

/** Both pickers use the ordinary program option panels, but never update a
 * session, the account default or the other approach's choices. */
export function comparisonProgramPicker(
  offers: ProgramOffers | undefined,
  selected: DraftProgram | undefined,
  choose: (program?: DraftProgram) => void,
  settings?: ModelDropdownProps["onOpenSettings"],
): Pick<ModelDropdownProps, "agents" | "claudeCode" | "planLimits"> {
  if (!offers) return {};
  const agents = offers.agents?.filter((agent) => agent.enabled) ?? [];
  const agent = selected?.kind === "agent" ? selected : undefined;
  const problem = describeClaudeCodeOffer(offers.claude ?? null);
  const claude = selected?.kind === "claude-code" ? selected : undefined;
  return {
    planLimits: offers.claude?.limits,
    claudeCode:
      problem === undefined
        ? undefined
        : {
            chosen: Boolean(claude),
            options: claude ?? {},
            problem,
            onChoose: (chosen) => choose(chosen ? { kind: "claude-code" } : undefined),
            onOptionsChange: ({ model, effort }) => choose({ kind: "claude-code", model, effort }),
            onOpenSettings: settings ? () => settings("claudecode") : undefined,
          },
    agents: !agents.length
      ? undefined
      : {
          agents,
          chosen: agents.find((entry) => entry.id === agent?.agentId) ?? null,
          choices: agent?.choices ?? {},
          session: false,
          onChoose: async (target, choices) =>
            choose(target ? { kind: "agent", agentId: target.id, choices } : undefined),
          onOpenSettings: settings ? () => settings("agents") : undefined,
        },
  };
}
