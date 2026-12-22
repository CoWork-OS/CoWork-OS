/** Only aggregate data crosses the desktop bridge. Names are host-defined. */
export const pilotTools = {
  "salesforce.update_record": "Salesforce",
  "jira.update_issue": "Jira",
  "hubspot.update_object": "HubSpot",
  "servicenow.update_record": "ServiceNow",
  "zendesk.update_ticket": "Zendesk",
} as const;
export type PilotTool = keyof typeof pilotTools;

export interface PilotCounts {
  cases: number;
  returning: number;
  repeatVerified: number;
  unlinked: number;
  intents: number;
  attempts: number;
  confirmed: number;
  closures: number;
  blocked: number;
  mismatched: number;
  unknown: number;
  manualObserved: number;
  manualNotApplied: number;
  failed: number;
}

export interface PilotSnapshot {
  startMs: number;
  endMs: number;
  generatedAt: number;
  totals: PilotCounts;
  workflows: Array<PilotCounts & { tool: PilotTool }>;
  taskCount: number;
  contractVerified: number;
  statusOnly: number;
  calls: number;
  failedCalls: number;
  unpricedCalls: number;
  tasksWithoutCalls: number;
  knownCost: number;
  costPerClosure: number | null;
}

export interface PilotRequest {
  workspaceId: string;
  periodDays: number;
  range?: import("./usageInsightsDates").UsageInsightsDateRange;
}
