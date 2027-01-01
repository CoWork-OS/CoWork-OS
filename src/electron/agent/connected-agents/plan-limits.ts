/**
 * The plan limits that added agents reported, by agent. They stay in memory, and no figure ever
 * decides which account, model or agent is used.
 */
import type { PlanLimits } from "../../../shared/connected-agents";
import { CodexLimits } from "./codex-limits";

type Listener = (agentId: string, limits: PlanLimits | undefined) => void;

/** One for each agent, because its sessions share the account and each hears only a part. */
const accounts = new Map<string, CodexLimits>();
const reported = new Map<string, PlanLimits>();
let listener: Listener = () => {};

function show(agentId: string, limits: PlanLimits | undefined): void {
  if (limits) reported.set(agentId, limits);
  else if (!reported.delete(agentId)) return;
  listener(agentId, limits);
}

/** Where one running program reports to. */
export interface PlanLimitsReporter {
  /** The answer with all limits; undefined for a sign-in without any, such as an API key. */
  replace(answer: Record<string, unknown> | undefined): void;
  /** What changed since. */
  merge(update: unknown): void;
}

export const agentPlanLimits = {
  get: (agentId: string): PlanLimits | undefined => reported.get(agentId),
  /** What a program started before the last `clear` reports is ignored: it has the old account. */
  reporter(agentId: string): PlanLimitsReporter {
    const account = accounts.get(agentId) ?? new CodexLimits();
    accounts.set(agentId, account);
    const change = (apply: () => boolean | void) => {
      if (accounts.get(agentId) !== account || apply() === false) return;
      show(agentId, account.get());
    };
    return {
      replace: (answer) => change(() => account.replace(answer ?? {})),
      merge: (update) => change(() => account.merge(update)),
    };
  },
  /** The agent was removed, or may use another account from now on. */
  clear(agentId: string): void {
    accounts.delete(agentId);
    show(agentId, undefined);
  },
  setListener(next: Listener): void {
    listener = next;
  },
  resetsAt: (agentId: string): number | undefined => accounts.get(agentId)?.resetsAt(),
};
