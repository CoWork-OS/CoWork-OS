import type { PlanStep } from "../../shared/types";

/** Text that names CoWork's own canvas or one of its tools, not an HTML <canvas> or a painting. */
const APP_CANVAS_PATTERN =
  /\b(?:(?:live|in-app|app)\s+canvas|canvas_(?:create|push|eval|show|snapshot|open_url|add_asset|export))\b/;
const CANVAS_WORD_PATTERN = /\bcanvas\b/;
/** What people check on a playable page. These words alone never mean a canvas is involved. */
const PLAYABLE_PAGE_PATTERN =
  /\b(?:timer behavior|scoring|results rendering|restart\/reset|gameplay)\b/;

export function isCanvasToolName(toolName: string): boolean {
  return toolName.startsWith("canvas_");
}

/** Whether the wording could be about a page in the canvas. A hint, not a decision. */
export function descriptionHintsCanvasCheck(description: string): boolean {
  const desc = description.toLowerCase();
  return (
    APP_CANVAS_PATTERN.test(desc) ||
    CANVAS_WORD_PATTERN.test(desc) ||
    PLAYABLE_PAGE_PATTERN.test(desc) ||
    desc.includes("rendering")
  );
}

/**
 * Whether a verification step whose wording hints at a canvas really is about one.
 *
 * Judging pictures or video frames uses the same words ("rendering", "canvas texture"), so the
 * wording counts only when the run has a canvas, or when it names the in-app canvas itself.
 */
export function canvasHintIsAboutCanvas(params: {
  step: Pick<PlanStep, "description" | "outputs" | "requiredTools">;
  /** The task has a canvas, has used a canvas tool, or an earlier step has to use one. */
  taskHasCanvas: boolean;
  /** A web game is played for real; its check accepts a played preview as evidence. */
  playsWebGame: boolean;
}): boolean {
  const desc = String(params.step.description || "").toLowerCase();
  if (params.taskHasCanvas || APP_CANVAS_PATTERN.test(desc)) return true;
  // A web game usually draws on a <canvas>, so there the word is about the game itself.
  if (params.playsWebGame && (PLAYABLE_PAGE_PATTERN.test(desc) || CANVAS_WORD_PATTERN.test(desc))) {
    return true;
  }
  // A plain-text plan states no tools or outputs, so the word itself is all there is to go on.
  const planStatedFields =
    params.step.outputs !== undefined || params.step.requiredTools !== undefined;
  return !planStatedFields && CANVAS_WORD_PATTERN.test(desc);
}
