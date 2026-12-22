export type Comparison = { pin: string; checkedAt?: number; excluded?: boolean };

export type CoverageFact = {
  serverId: string;
  tool: string;
  pin: string | null;
  audit: string | null;
  calls: number;
  checks: number;
  lastChecked: number | null;
  triggers: number;
  incident: number | null;
};
