/** Trace Engine lists online models as "cloud/<account>/<model>". */
const ONLINE_PREFIX = "cloud/";

/**
 * Accounts that answer through the person's signed-in Claude Code or Codex. An id without an
 * account can reach them too; Trace Engine still accepts that older form but never lists it.
 */
const PLAN_MODEL = /^cloud\/(?:(?:claude-code|codex)\/|[^/]*$)/;

/** Trace Engine 0.4.2 loads a model with at least this context for apps like CoWork. */
const CONTEXT_WINDOW = 16_384;

const normalize = (modelId: string | undefined) =>
  String(modelId || "")
    .trim()
    .toLowerCase();

export function isOnlineTraceEngineModel(modelId: string | undefined): boolean {
  return normalize(modelId).startsWith(ONLINE_PREFIX);
}

/**
 * Models that run on a Claude or ChatGPT plan. Claude Code runs only through
 * src/electron/agent/claude-code/, and this route also drops CoWork's tools.
 */
export function isTraceEnginePlanModel(modelId: string | undefined): boolean {
  return PLAN_MODEL.test(normalize(modelId));
}

/** The window to plan for, or undefined for online models, which the catalogue covers. */
export function getTraceEngineContextWindow(modelId: string | undefined): number | undefined {
  return isOnlineTraceEngineModel(modelId) ? undefined : CONTEXT_WINDOW;
}
