export type ConnectorScope = { workspaceId: string; serverId?: string };
export type ConnectorPauseRequest = ConnectorScope & {
  reason: "incident" | "maintenance" | "unexpected_activity";
};
export type ConnectorResumeRequest = ConnectorScope & { revision: number };
export type ConnectorPause = ConnectorPauseRequest & {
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
