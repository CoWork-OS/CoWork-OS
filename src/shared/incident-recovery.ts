import type { ConnectorPause, ConnectorPauseStatus } from "./connector-pause";

export const incidentDecisions = {
  investigate: "Correction required",
  no_change: "No correction needed",
  corrected: "Correction checked manually",
} as const;
export type IncidentDecision = keyof typeof incidentDecisions;
export const incidentOutcomes = {
  closures: "Closure verified",
  confirmed: "Fields verified",
  blocked: "Blocked before update",
  mismatched: "Evidence contradicted the update",
  manualObserved: "Operator observed the change",
  manualNotApplied: "Operator found no change",
  unknown: "Outcome unknown",
  failed: "Failed or cancelled",
  unverified: "No matching verification",
} as const;
export type IncidentQuery = { workspaceId: string; revision?: number; after?: number };
export type IncidentAction = {
  workspaceId: string;
  revision: number;
  member: number;
  version: string;
  decision: IncidentDecision;
};
export type IncidentCall = ConnectorPauseStatus["calls"][number];
export type IncidentMember = IncidentCall & { member: number; atPause: IncidentCall["state"] };
export type IncidentEvidence = {
  taskId: string | null;
  agent?: string;
  finishedAt?: number;
  record?: string;
  outcome: keyof typeof incidentOutcomes;
  unresolved?: boolean;
  contradictedBeforeReview?: boolean;
  subsequent?: {
    taskId: string;
    at: number;
    outcome: keyof typeof incidentOutcomes;
    unresolved: boolean;
  };
};
export type IncidentReview = {
  decision: IncidentDecision;
  actor: string;
  at: number;
  current: boolean;
};
export type IncidentEntry = Omit<IncidentMember, "id" | "attemptId"> &
  IncidentEvidence & {
    version: string;
    pending: boolean;
    reviews: IncidentReview[];
  };
export type IncidentReport = {
  incident: ConnectorPause;
  since: number;
  ended?: { at: number; actor: string; paused: boolean };
  previous?: number;
  total: number;
  next?: number;
  entries: IncidentEntry[];
};
