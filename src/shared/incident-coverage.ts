/** Only names, aggregate counts and local incident references cross the desktop bridge. */
export const detectionStates = {
  gap: "Coverage gap",
  partial: "Partial coverage",
  untested: "Untested",
  checked: "Checks observed",
  verified: "Pause verified",
  inactive: "Inactive",
} as const;

export type DetectionState = keyof typeof detectionStates;
export type DetectionRoute = "mcp" | "native" | "shell" | "browser" | "api";
export type DetectionRow = {
  integration: string;
  route: DetectionRoute;
  tool: string;
  state: DetectionState;
  detail: string;
  calls: number;
  checks: number;
  triggers: number;
  lastChecked?: number;
  incident?: number;
};
export type IncidentCoverage = {
  generatedAt: number;
  since: number;
  rows: DetectionRow[];
};
