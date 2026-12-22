export type ConnectorScope = { workspaceId: string; serverId?: string };
export type ConnectorPauseRequest = ConnectorScope & {
  reason: "incident" | "maintenance" | "unexpected_activity";
};
export type ConnectorResumeRequest = ConnectorScope & { revision: number };
export type ConnectorPause = ConnectorPauseRequest & {
  trigger?: IncidentTrigger;
  revision: number;
  actor: string;
  at: number;
};
export interface ConnectorPauseStatus {
  workspaceName: string;
  servers: { id: string; name: string }[];
  pauses: ConnectorPause[];
  calls: {
    id: string;
    serverId: string;
    taskId: string | null;
    attemptId: string | null;
    tool: string;
    started: number;
    state: "in_flight" | "unknown" | "returned" | "observed" | "not_applied";
  }[];
}

export const triggerLabels = {
  record_mismatch: "The destination record differed from the approved update.",
  closure_contradiction: "The record changed, but the case failed its closure check.",
} as const;
export type IncidentTrigger = {
  kind: keyof typeof triggerLabels;
  tool: string;
  member: number;
  checkedAt: number;
};
