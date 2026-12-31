import type { PullRequestRef, PullRequestStatus } from "./pull-request-follow-up";
import type { WorktreeCheck } from "./types";
import type { VisualCheckSummary } from "./visual-checks";
import type { RelatedBranchTarget } from "./related-branches";
import type { ReviewAttention } from "./review-attention";

export const RELEASE_CHANNELS = {
  READ: "release-review:read",
  ATTENTION: "release-review:attention",
  FILES: "release-review:files",
  PICK: "release-review:pick",
  APPLY: "release-review:apply",
  SHARE: "release-review:share",
  EXPORT_CSV: "release-review:export-csv",
  ARTIFACT: "release-review:artifact",
} as const;

export interface ReleaseCriteria {
  keyColumn: string;
  amountColumn: string;
  currency: "USD" | "EUR" | "GBP" | "none";
  ordered: boolean;
  includeReview: boolean;
  remote: "local" | "checks" | "merged";
  requiredChecks: string[];
}
export const DEFAULT_RELEASE_CRITERIA: ReleaseCriteria = {
  keyColumn: "id",
  amountColumn: "amount",
  currency: "USD",
  ordered: true,
  includeReview: false,
  remote: "local",
  requiredChecks: [],
};

export interface ReleaseDraft {
  recipeId?: string;
  inputId?: string;
  outputId?: string;
  destination: string;
  note: string;
  criteria: ReleaseCriteria;
  pullRequest?: string;
}
export interface ReleaseFile {
  artifactId: string;
  /** Set only when an original checkout file now follows its reviewed local merge. */
  mergedInto?: string;
  name: string;
  workspace: string;
  task: string;
  registered: string;
  hash?: string;
  reason?: string;
}
export interface ReleaseComparison {
  at: number;
  invalidatedAt?: number;
  binding: string;
  input: string;
  output: string;
  head: string;
  passed: boolean;
  issues: string[];
  sourceRows: number;
  uniqueRows: number;
  outputRows: number;
  expectedTotal: string;
  actualTotal: string;
  /** A small sample of identifiers only, never raw file content. */
  examples: string[];
  claim: string;
}

export interface ReleaseApproval {
  at: number;
  by: string;
  binding: string;
  withdrawn?: { at: number; reason: string };
}
export interface ReleaseHistoryItem {
  at: number;
  action: string;
  detail: string;
}
/** A historical effect survives a later withdrawal of permission to send. */
export interface DeliveryRecord {
  id: string;
  source: string;
  checkedAt: number;
  approvedAt: number;
  head: string;
  output: string;
  noteHash: string;
  destinationHash: string;
}
export interface ReleaseReviewStamp {
  id: string;
  by: string;
  revision: string;
  verdict: string;
  at: number;
  paths: string[];
  omitted: number;
  returned: number[];
  summary: string;
  status: string;
  includedCheck: boolean;
  findings: { number: number; text: string; unsure: boolean }[];
}
export interface ReleaseHunk {
  id: string;
  path: string;
  range: string;
  text: string;
}
export interface ReleasePatch {
  revision: string;
  head: string;
  target: string;
  branch: string;
  baseBranch: string;
  check?: WorktreeCheck;
  pending: string[];
  state: string;
  ready: boolean;
  reason: string;
  partial: boolean;
  mergedLocally: boolean;
  hunks: ReleaseHunk[];
}
export interface CodeReviewAcceptance extends ReleaseApproval {
  response?: string;
  revision: string;
  hunks: string[];
  head: string;
  target: string;
  check: WorktreeCheck;
  reviews: ReleaseReviewStamp[];
  integration: RelatedBranchTarget[];
  visual: VisualCheckSummary[];
}
export interface NoteApproval extends ReleaseApproval {
  text: string;
  destination: string;
  input: string;
  output: string;
  head: string;
}
export interface ReleaseRemote {
  summary: string;
  matches: boolean;
  checksPassed: boolean;
  merged: boolean;
  lastRead?: number;
  status?: PullRequestStatus;
  missing: string[];
}
export interface ReviewRecipe {
  id: string;
  name: string;
  criteria: ReleaseCriteria;
  command: string;
  commandHash: string;
  dependencies: { project: string; workspaceId: string }[];
  visualSteps: { route: string; gesture: string; expected: string }[];
}
export type ExternalReviewScope = "patch" | "evidence" | "note";
export interface ReleaseInvitation {
  id: string;
  by: string;
  scope: ExternalReviewScope;
  issuedAt: number;
  binding: string;
  reply?: { at: number; text: string };
  revoked?: boolean;
}
export interface ReviewPacket {
  invitation: ReleaseInvitation;
  subject: string;
  text: string;
}
export interface ReleaseBoard {
  taskId: string;
  /** A host-generated version of all dependencies and decisions at read time. */
  version: string;
  draft: ReleaseDraft;
  patch?: ReleasePatch;
  /** Hash of the complete command, including any text truncated for a recipe label. */
  recipeCommandHash?: string;
  reviews: ReleaseReviewStamp[];
  visual: VisualCheckSummary[];
  integration: RelatedBranchTarget[];
  evidenceError?: string;
  codeProblem?: string;
  recipe?: ReviewRecipe;
  accepted?: CodeReviewAcceptance;
  inputs: { input?: ReleaseFile; output?: ReleaseFile };
  comparison?: ReleaseComparison;
  comparisonCurrent: boolean;
  note?: NoteApproval;
  currentText: string;
  localReady: boolean;
  outstanding: string[];
  remote: ReleaseRemote;
  requests: PullRequestRef[];
  history: ReleaseHistoryItem[];
  invitations: ReleaseInvitation[];
  recipes: ReviewRecipe[];
  deployment: string;
  delivery: string;
  previousDelivery?: string;
  deliveryRecords?: DeliveryRecord[];
}

export type ReleaseAction =
  | { kind: "configure"; draft: ReleaseDraft }
  | { kind: "check" }
  | { kind: "accept"; hunks: string[]; response?: string }
  | { kind: "approve" }
  | { kind: "withdraw" }
  | { kind: "refresh-remote" }
  | { kind: "save-recipe"; name: string }
  | { kind: "reply"; invitationId: string; binding: string; text: string }
  | { kind: "revoke"; invitationId: string };

export interface ReleaseApply {
  taskId: string;
  version: string;
  action: ReleaseAction;
}

export interface ReviewPacketInput {
  taskId: string;
  version: string;
  scope: ExternalReviewScope;
  by: string;
  hunks: string[];
  issue: boolean;
}

export interface ReleaseReviewAPI {
  getReviewAttention(input: { taskIds: string[] }): Promise<ReviewAttention[]>;
  getReleaseBoard(input: { taskId: string }): Promise<ReleaseBoard>;
  addReleaseFile(input: { taskId: string }): Promise<string | undefined>;
  findReleaseFiles(input: { taskId: string; search?: string }): Promise<ReleaseFile[]>;
  applyReleaseDecision(input: ReleaseApply): Promise<ReleaseBoard>;
  prepareReleaseReviewPacket(input: ReviewPacketInput): Promise<ReviewPacket>;
  getApprovedReleaseCopy(input: {
    taskId: string;
    version: string;
  }): Promise<{ sha256: string; bytes: Uint8Array<ArrayBuffer> }>;
  getApprovedReleaseArtifact(input: {
    taskId: string;
    version: string;
    workspaceId: string;
  }): Promise<{ artifactId: string; sha256: string }>;
}
