import type {
  ReleaseBoard,
  ReleaseApproval,
  ReleaseHistoryItem,
  ReleaseDraft,
  DeliveryRecord,
  CodeReviewAcceptance,
  ReleaseComparison,
  NoteApproval,
  ReleaseInvitation,
  ExternalReviewScope,
  ReviewRecipe,
} from "../../shared/release-review";
import { hashText } from "../agent/handoff/snapshot";
import type { StatusReading } from "./remote";

export interface StoredReview {
  seq: number;
  draft: ReleaseDraft;
  recipe?: ReviewRecipe;
  accepted?: CodeReviewAcceptance;
  comparison?: ReleaseComparison;
  note?: NoteApproval;
  history: ReleaseHistoryItem[];
  invitations: ReleaseInvitation[];
  reading?: StatusReading;
  deliveryRecords?: DeliveryRecord[];
}

export function record(review: StoredReview, action: string, detail: string) {
  review.history = [{ at: Date.now(), action, detail }, ...review.history].slice(0, 100);
}

export const digest = (...fields: unknown[]) => hashText(JSON.stringify(fields));
export function codeBinding(board: ReleaseBoard) {
  const { patch, reviews, integration, visual } = board;
  return digest(
    patch?.revision,
    patch?.hunks.map((h) => h.id),
    patch?.check?.checkedAt,
    board.draft.criteria.includeReview,
    board.recipe?.commandHash,
    board.recipe?.dependencies,
    board.recipe?.visualSteps,
    reviews
      .filter((r) => r.revision === patch?.revision)
      .map((r) => [r.id, r.status, r.verdict, r.summary, r.returned, r.findings]),
    visual.map((v) => [v.id, v.currentRevision, v.status, v.reviewedAt]),
    integration.map((i) => [i.taskId, i.currentRevision, i.revision, i.status, i.checkedAt]),
  );
}

export function exportBinding(board: ReleaseBoard) {
  const { keyColumn, amountColumn, ordered, currency } = board.draft.criteria;
  return digest(
    board.patch?.head,
    board.draft.inputId,
    board.inputs.input?.hash,
    board.draft.outputId,
    board.inputs.output?.hash,
    keyColumn,
    amountColumn,
    ordered,
    currency,
  );
}

export function noteBinding(board: ReleaseBoard) {
  const { criteria, pullRequest } = board.draft;
  return digest(
    codeBinding(board),
    exportBinding(board),
    board.currentText,
    board.draft.destination,
    criteria.remote,
    criteria.remote === "local"
      ? undefined
      : [
          pullRequest,
          criteria.requiredChecks,
          board.remote.status?.headSha,
          board.remote.checksPassed,
          criteria.remote === "merged" ? board.remote.merged : undefined,
        ],
  );
}

export function requestBinding(board: ReleaseBoard, scope: ExternalReviewScope) {
  if (scope === "patch") return digest(scope, codeBinding(board));
  if (scope === "evidence")
    return digest(scope, codeBinding(board), exportBinding(board), board.comparison?.at);
  return digest(scope, noteBinding(board), board.note?.at, board.note?.withdrawn);
}
export function ready(approval?: ReleaseApproval) {
  return !!approval && !approval.withdrawn;
}

function withdraw(
  state: StoredReview,
  approval: ReleaseApproval | undefined,
  label: string,
  reason: string,
) {
  if (!approval || approval.withdrawn) return;
  approval.withdrawn = { at: Date.now(), reason };
  record(state, label + " withdrawn", reason);
}

export function unresolved(board: ReleaseBoard, scope: ExternalReviewScope) {
  return board.invitations.some((i) => i.reply && !i.revoked && i.scope === scope);
}

export function codeProblem(board: ReleaseBoard): string | undefined {
  const { patch, evidenceError, reviews, integration, visual } = board;
  if (evidenceError) return evidenceError;
  if (!patch?.ready || !patch.check)
    return patch?.reason || "Open the current branch and check it.";
  if (unresolved(board, "patch")) return "Resolve the reviewer’s change request.";
  if (board.recipe) {
    if (board.recipe.commandHash !== hashText(patch.check.command))
      return "The saved review requires the same check command.";
    const missing = board.recipe.dependencies.find(
      (d) => !integration.some((i) => i.workspaceId === d.workspaceId),
    );
    if (missing) return "Link the required project · " + missing.project;
    const step = board.recipe.visualSteps.find(
      (s) =>
        !visual.some(
          (v) => v.route === s.route && v.expected === s.expected && v.gesture === s.gesture,
        ),
    );
    if (step) return "Record the required visual check · " + step.gesture;
  }
  if (
    board.draft.criteria.includeReview &&
    !reviews.some(
      (r) => r.revision === patch.revision && r.status === "done" && r.verdict !== "cant_tell",
    )
  )
    return "Get a second opinion on the checked revision.";
  if (reviews.some((r) => r.revision === patch.revision && r.status === "running"))
    return "Wait for the independent review.";
  if (visual.some((v) => v.status !== "passed" || v.currentRevision !== patch.revision))
    return "Repeat the branch’s visual checks.";
  if (
    integration.some(
      (t) => t.running || t.status !== "passed" || t.currentRevision !== patch.revision,
    )
  )
    return "Run linked repository checks against both current versions.";
  return undefined;
}

/** Re-evaluate the chain from the sources. A withdrawn approval never reappears after reverting
 * the file, undoing an edit, or reading an old cached approval. */
export function reconcile(board: ReleaseBoard, state: StoredReview) {
  const { criteria } = board.draft;
  const problem = codeProblem(board);
  board.codeProblem = problem;
  const binding = codeBinding(board);
  if (problem || state.accepted?.binding !== binding)
    withdraw(
      state,
      state.accepted,
      "Code review",
      problem || "The patch, check, review or linked evidence changed.",
    );
  if (
    state.comparison &&
    !state.comparison.invalidatedAt &&
    state.comparison.binding !== exportBinding(board)
  ) {
    state.comparison.invalidatedAt = Date.now();
    record(state, "Export check withdrawn", "The file, generating commit or criteria changed.");
  }
  const outputCurrent = !!state.comparison && !state.comparison.invalidatedAt;
  board.comparisonCurrent = outputCurrent;
  const passed = outputCurrent && state.comparison?.passed;
  const summary = passed ? state.comparison?.claim : "";
  board.currentText = [board.draft.note.trim(), summary].filter(Boolean).join("\n\n");
  const outstanding: string[] = [];
  if (!ready(state.accepted)) outstanding.push(problem || "Review and accept the current patch.");
  if (!board.inputs.input?.hash || !board.inputs.output?.hash)
    outstanding.push("Choose two available CSVs.");
  else if (!passed)
    outstanding.push(
      !state.comparison
        ? "Check the export against its source."
        : outputCurrent
          ? "Resolve the differences in the export."
          : "The file, generating commit or criteria changed. Check the export again.",
    );
  if (!board.draft.destination.trim()) outstanding.push("Name the recipient or destination.");
  if (unresolved(board, "note") || unresolved(board, "evidence"))
    outstanding.push("Resolve the open change request.");
  if (criteria.remote !== "local" && !board.remote.checksPassed)
    outstanding.push("Check required CI results on the linked PR.");
  if (criteria.remote === "merged" && !board.remote.merged)
    outstanding.push("Confirm the PR is merged.");
  if (outstanding.length || state.note?.binding !== noteBinding(board))
    withdraw(
      state,
      state.note,
      "Draft approval",
      outstanding[0] || "The text, recipient or required release evidence changed.",
    );
  board.outstanding = outstanding;
  board.localReady = ready(state.note) && !outstanding.length;
  board.history = state.history;
  board.version = digest(
    board.taskId,
    state.seq,
    binding,
    exportBinding(board),
    board.remote.summary,
    board.remote.lastRead,
    board.patch?.mergedLocally,
    board.patch?.ready,
    board.comparison?.at,
    board.currentText,
    board.outstanding,
    state.accepted?.withdrawn,
    state.note?.withdrawn,
    board.draft.destination,
    board.invitations,
  );
}
