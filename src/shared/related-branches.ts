import type { WorktreeCandidate } from "./types";

export const RELATED_BRANCH_CHANNELS = {
  LIST: "related-branches:list",
  OPTIONS: "related-branches:options",
  LINK: "related-branches:link",
  UNLINK: "related-branches:unlink",
  CHECK: "related-branches:check",
} as const;

export interface RelatedBranchOption {
  taskId: string;
  workspaceId: string;
  project: string;
  title: string;
  branch: string;
}

export interface RelatedBranchDetails extends RelatedBranchOption {
  revision: string;
  head: string;
  checkout: string;
  state: WorktreeCandidate["state"];
  changedFiles: number;
  setupCommand?: string;
  setupFiles: number;
}

export type RelatedBranchStatus = "pending" | "passed" | "failed" | "stale" | "unavailable";

export interface RelatedBranchTarget extends RelatedBranchOption {
  details?: RelatedBranchDetails;
  /** Revision currently visible in the API branch. */
  revision?: string;
  /** Client revision, only for a test still matching both checkouts. */
  currentRevision?: string;
  status: RelatedBranchStatus;
  running?: boolean;
  canStartPreview?: boolean;
  message: string;
  checkedAt?: number;
  lastResult?: { clientHead: string; apiHead: string; passed: boolean; exitCode?: number };
  preview?: { id: string; url: string; stale: boolean };
  /** A host-derived plan. Only the opaque binding goes back on approval. */
  plan?: { binding: string; command: string; script: string };
  blocked?: string;
}

export interface RelatedBranchesView {
  primary: RelatedBranchDetails;
  targets: RelatedBranchTarget[];
}

type Primary = { taskId: string };
type Pair = Primary & { relatedTaskId: string };

export interface RelatedBranchesAPI {
  listRelatedBranches(input: Primary): Promise<RelatedBranchesView>;
  listRelatedBranchOptions(input: Primary): Promise<RelatedBranchOption[]>;
  linkRelatedBranch(input: Pair & { revision: string }): Promise<void>;
  unlinkRelatedBranch(input: Pair): Promise<void>;
  checkRelatedBranch(input: Pair & { binding: string; approved: true }): Promise<void>;
}
