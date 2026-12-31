/**
 * Game-task wiring for TaskExecutor: activation from the task's own text and workspace,
 * the turn guidance strings, the extra tools a full-tier game step gets, and what counts
 * as having played the game.
 *
 * Everything here applies only when game activation says so; the executor keys every
 * exemption on the `full` tier, so a non-game task behaves exactly as before.
 */
import { classifyGameTaskText } from "../../shared/game-task-signals";
import type { TaskDomain } from "../../shared/types";
import {
  GAME_ACTIVATION_OFF,
  gameTextHintsWeb,
  resolveGameActivation,
  type GameActivation,
} from "./game/game-activation";
import { probeGameWorkspace, type GameWorkspaceProbe } from "./game/game-workspace-signals";

/** The bundled skill that carries the game method. */
export const GAME_MD_SKILL_ID = "game-md";

export const GAME_PLANNING_GUIDANCE_MAX_CHARS = 700;

export function buildGamePlanningGuidance(): string {
  return [
    "GAME TASK PLANNING:",
    "- First step: make one key choice playable in the project's existing engine. In an empty folder, build one offline HTML file that exposes window.__coworkGame.state() where practical.",
    "- Plan paid generation at $0: any paid call is its own step naming the service, inputs and worst-case price. CoWork OS asks a person before each one; when no one can answer, it runs only calls with a listed price inside the vendor's task limit and refuses the rest, so never wait.",
    "- Final verification plays two takes, Run A and Run B, from the same start and compares outcomes; a file existing never passes it.",
    "- Last step: update NEXT.md.",
  ].join("\n");
}

export const GAME_PLANNING_VERIFICATION_CLAUSE =
  "For game tasks, two recorded takes from the same start (inputs, outcome, first difference) are objective checks.";

export function buildGameVerificationStepGuidance(surface: GameActivation["surface"]): string {
  const how =
    surface === "native"
      ? "Use the engine's own launch or scripted mode, or open the running game and send it keys."
      : surface === "web"
        ? "For an HTML game, call preview_web_page with key actions (hold_ms for held keys) and a state action, one fresh call per take."
        : "For an HTML game, call preview_web_page with key actions (hold_ms for held keys) and a state action, one fresh call per take; for an engine project, use its own launch or scripted mode.";
  return [
    "GAME CHECK:",
    `- Play both takes the way a player would. ${how}`,
    "- Record the inputs, outcome and first difference of each take in evidence/run.md.",
    "- Answer FAIL_BLOCKING if the game does not launch, the controls do nothing, console errors appear, or Run B ends the same way as Run A.",
  ].join("\n");
}

export function buildGameFinalReplyGuidance(): string {
  return [
    "FINAL GAME REPLY:",
    "- Start with the playable file and one line of controls.",
    "- Say what was played and what was not checked, and give the honest label: concept, scripted-input capture, live-input capture or playable build.",
    "- Name the next single change.",
    "- CoWork OS lists paid calls below your reply; do not state amounts yourself.",
  ].join("\n");
}

export function buildGameFollowUpGuidance(): string {
  return "GAME FOLLOW-UP: Keep the last playable build launchable and replay the shortest take after a change; every paid generation call goes through CoWork OS's spend check first.";
}

/** One stable workspace_context line naming the engine, or "". */
export function gameEnvironmentLine(probe: GameWorkspaceProbe | undefined): string {
  if (!probe || (probe.marker !== "native" && probe.marker !== "web") || !probe.engine) return "";
  return probe.engineEvidence
    ? `Game project: ${probe.engine} (${probe.engineEvidence}).`
    : `Game project: ${probe.engine}.`;
}

/** Step text that names the in-app canvas itself, not just game words. */
const EXPLICIT_CANVAS_PATTERN =
  /\b(?:canvas|canvas_create|canvas_push|in-app canvas|app canvas)\b/i;

/**
 * A native game's verification step is played in the engine, not in the in-app canvas,
 * so its game words ("gameplay", "scoring") must not route it to canvas_session.
 */
export function gameStepSkipsCanvasSession(
  activation: GameActivation,
  stepDescription: string,
): boolean {
  return (
    activation.tier === "full" &&
    activation.surface === "native" &&
    !EXPLICIT_CANVAS_PATTERN.test(String(stepDescription || ""))
  );
}

const NATIVE_PLAY_TOOLS = [
  "open_application",
  "screenshot",
  "click",
  "keypress",
  "type_text",
  "wait",
] as const;

/**
 * Tools a full-tier game step adds to its allowlist. Web (or unknown) games get the
 * hidden page preview in every step and the page interaction tools when verifying;
 * native games get computer use for verification (per-app consent still applies).
 */
export function gameStepToolAdditions(
  activation: GameActivation,
  stepKind: "analysis" | "mutation_required" | "verification",
  webInteractionTools: readonly string[],
): string[] {
  if (activation.tier !== "full") return [];
  if (activation.surface === "native") {
    return stepKind === "verification" ? [...NATIVE_PLAY_TOOLS] : [];
  }
  return stepKind === "verification"
    ? ["preview_web_page", ...webInteractionTools]
    : ["preview_web_page"];
}

const PLAY_ACTION_TYPES = new Set(["key", "click", "type"]);
const BROWSER_PLAY_TOOLS = new Set([
  "browser_press",
  "browser_click",
  "browser_type",
  "browser_fill",
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** A state read that returned the page's game state (not "missing", not an error). */
function readableState(item: Record<string, unknown> | null): string | null {
  const action = asRecord(item?.action);
  if (item?.ok !== true || action?.type !== "state") return null;
  const state = typeof item.state === "string" ? item.state : null;
  return state && state !== "missing" ? state : null;
}

/**
 * Whether a tool call actually played the game.
 *
 * A preview counts only when an input (key, click or type) worked and a later state read
 * returned the game's state; when the take also read the state before that input, the
 * later read must differ, so input the game ignored is not play. A bare render, a wait-only
 * preview, or input with no readable state afterwards never counts. A browser input call
 * that did not fail counts: it sends real input events in a visible session, which the
 * browser checklist verifies separately.
 */
export function isPlayEvidence(toolName: string, _input: unknown, result: unknown): boolean {
  const record = asRecord(result);
  if (toolName === "preview_web_page") {
    if (!record || record.success !== true || !Array.isArray(record.actions)) return false;
    let baseline: string | null = null;
    let inputRan = false;
    for (const entry of record.actions) {
      const item = asRecord(entry);
      const action = asRecord(item?.action);
      const state = readableState(item);
      if (state !== null) {
        if (inputRan && (baseline === null || state !== baseline)) return true;
        if (!inputRan) baseline = state;
        continue;
      }
      if (
        item?.ok === true &&
        typeof action?.type === "string" &&
        PLAY_ACTION_TYPES.has(action.type)
      ) {
        inputRan = true;
      }
    }
    return false;
  }
  if (BROWSER_PLAY_TOOLS.has(toolName)) {
    return !(record && record.success === false);
  }
  return false;
}

/**
 * Whether a game preview may stand in for browser navigation and inspection evidence: it
 * must have sent at least one key action that worked. A preview that only rendered the
 * page (or clicked around it) is not a played take.
 */
export function previewRanGameKeyAction(toolName: string, result: unknown): boolean {
  if (toolName !== "preview_web_page") return false;
  const record = asRecord(result);
  if (!record || record.success !== true || !Array.isArray(record.actions)) return false;
  return record.actions.some((entry) => {
    const item = asRecord(entry);
    return item?.ok === true && asRecord(item.action)?.type === "key";
  });
}

/** Companion (chat or think) work never gets game mode. */
export function isGameCompanionMode(params: {
  explicitChatMode: boolean;
  conversationMode?: string;
  taskIntent?: string;
}): boolean {
  return (
    params.explicitChatMode ||
    params.conversationMode === "chat" ||
    params.conversationMode === "think" ||
    params.taskIntent === "chat" ||
    params.taskIntent === "thinking"
  );
}

export interface TaskGameActivationParams {
  /** The task's own text: title and undecorated request (never skill text). */
  taskText: string;
  /** Extra user text (a follow-up message); classified on its own. */
  extraText?: string;
  workspacePath: string | undefined;
  readGuard?: (absPath: string) => boolean;
  domain: TaskDomain;
  skillApplied: boolean;
  companionMode: boolean;
  /** A probe already taken for this task, reused so the workspace is listed once. */
  probe?: GameWorkspaceProbe;
}

/** Resolve game activation for a task, returning the probe so the caller can cache it. */
export function resolveTaskGameActivation(params: TaskGameActivationParams): {
  activation: GameActivation;
  probe: GameWorkspaceProbe | undefined;
} {
  if (!params.workspacePath) return { activation: { ...GAME_ACTIVATION_OFF }, probe: undefined };
  const probe = params.probe ?? probeGameWorkspace(params.workspacePath, params.readGuard);
  const text = params.extraText ?? params.taskText;
  const activation = resolveGameActivation({
    text: classifyGameTaskText(text),
    skillApplied: params.skillApplied,
    probe,
    domain: params.domain,
    companionMode: params.companionMode,
    textHintsWeb: gameTextHintsWeb(`${params.taskText}\n${params.extraText ?? ""}`),
  });
  return { activation, probe };
}
