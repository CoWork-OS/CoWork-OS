import type { ReleaseBoard, ReviewRecipe } from "../../../shared/release-review";
import type { VisualStep } from "../BrowserWorkbench/open-visual-check";

export function visualProof(board: ReleaseBoard, step: VisualStep) {
  return board.visual.find(
    (v) => v.route === step.route && v.gesture === step.gesture && v.expected === step.expected,
  );
}

/** Project a saved recipe onto the currently inspected branch. No edits, permission
 * requests, remote lookups or old decisions are needed to see the gaps. */
export function previewRecipe(board: ReleaseBoard, recipe: ReviewRecipe) {
  const { patch } = board;
  const command = !patch?.check
    ? "Check required"
    : board.recipeCommandHash !== recipe.commandHash
      ? "Different command"
      : patch.ready
        ? undefined
        : patch.reason || "Check required";
  const reviews = board.reviews.filter((r) => r.revision === patch?.revision);
  const review = reviews.some((r) => r.status === "running")
    ? "Review in progress"
    : recipe.criteria.includeReview &&
        !reviews.some((r) => r.status === "done" && r.verdict !== "cant_tell")
      ? "Second opinion required"
      : undefined;
  const projects = recipe.dependencies.map((d) => {
    const target = board.integration.find((t) => t.workspaceId === d.workspaceId);
    const issue = !target
      ? "Missing link"
      : target.running
        ? "Test in progress"
        : target.status !== "passed"
          ? target.status
          : !patch || target.currentRevision !== patch.revision
            ? "stale"
            : undefined;
    return { ...d, issue };
  });
  const steps = recipe.visualSteps.map((step) => {
    const proof = visualProof(board, step);
    return {
      step,
      proof,
      passed: !!patch && proof?.status === "passed" && proof.currentRevision === patch.revision,
    };
  });
  const missing =
    Number(!!command) +
    Number(!!review) +
    projects.filter((d) => d.issue).length +
    steps.filter((s) => !s.passed).length;
  return { command, review, projects, steps, missing };
}
