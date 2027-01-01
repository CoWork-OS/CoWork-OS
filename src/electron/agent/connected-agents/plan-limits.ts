/**
 * The plan limits that added agents reported, by agent. They stay in memory, and no figure ever
 * decides which account, model or agent is used.
 */
import type { PlanLimits } from "../../../shared/connected-agents";

type Listener = (agentId: string, limits: PlanLimits | undefined) => void;

const reported = new Map<string, PlanLimits>();
let listener: Listener = () => {};

export const agentPlanLimits = {
  get: (agentId: string): PlanLimits | undefined => reported.get(agentId),
  set(agentId: string, limits: PlanLimits | undefined): void {
    if (limits) reported.set(agentId, limits);
    else if (!reported.delete(agentId)) return;
    listener(agentId, limits);
  },
  setListener(next: Listener): void {
    listener = next;
  },
  /** When the agent can work again: once every limit that is used up now has reset. */
  resetsAt(agentId: string, now = Date.now()): number | undefined {
    const full = (reported.get(agentId)?.windows ?? []).filter(
      ({ percent, resetsAt }) => percent >= 100 && resetsAt !== undefined && resetsAt > now,
    );
    return full.length > 0 ? Math.max(...full.map(({ resetsAt }) => resetsAt!)) : undefined;
  },
};
