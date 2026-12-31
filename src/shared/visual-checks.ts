export const VISUAL_CHECK_CHANNELS = {
  LIST: "visualCheck:list",
  READ: "visualCheck:read",
  PAGE: "visualCheck:page",
  SAVE: "visualCheck:save",
  REVIEW: "visualCheck:review",
  REMOVE: "visualCheck:remove",
} as const;

export interface VisualCheckPage {
  taskId: string;
  sessionId: string;
  tabId: string;
}

export type VisualCheckStatus = "pending" | "passed" | "failed" | "stale" | "unverified";

export interface VisualCheckSummary {
  id: string;
  taskId: string;
  gesture: string;
  expected: string;
  createdAt: number;
  branch: string;
  head: string;
  /** Exact review revision when the user saved the first screen. */
  revision: string;
  /** Returned only while the same checkout, branch, contents and merge target still match. */
  currentRevision?: string;
  route: string;
  status: VisualCheckStatus;
  reviewedAt?: number;
  verdict?: "passed" | "failed";
}

export interface VisualCheckScreen {
  dataUrl: string;
  width: number;
  height: number;
}

export interface VisualCheckDetail extends VisualCheckSummary {
  start: VisualCheckScreen;
  result?: VisualCheckScreen;
}

export interface VisualCheckSource {
  state: "confirmed" | "unknown" | "mismatch" | "stale";
  branch: string;
  head: string;
  revision: string;
  route: string;
  message: string;
  /** Opaque binding to this tab, page and revision. Never a URL or a file path. */
  binding: string;
}

export interface VisualCheckAPI {
  listVisualChecks(input: { taskId: string }): Promise<{ checks: VisualCheckSummary[] }>;
  readVisualCheck(input: { taskId: string; id: string }): Promise<VisualCheckDetail>;
  inspectVisualCheckPage(input: VisualCheckPage): Promise<VisualCheckSource>;
  saveVisualCheck(
    input: VisualCheckPage & {
      gesture: string;
      expected: string;
      revision: string;
      binding: string;
    },
  ): Promise<VisualCheckDetail>;
  reviewVisualCheck(
    input: VisualCheckPage & {
      id: string;
      verdict: "passed" | "failed";
    },
  ): Promise<VisualCheckDetail>;
  removeVisualCheck(input: { taskId: string; id: string }): Promise<void>;
}
