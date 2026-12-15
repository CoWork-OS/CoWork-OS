/**
 * Which live-session actions need the person's click on "Do it" before they run.
 *
 * Deterministic rules decide first, from the target element's accessibility role, title,
 * description and identifier, the key combination and the typed text. A decision model
 * may then only ESCALATE: a "risky" answer adds a confirmation; a "safe" answer never
 * removes one. When the rules see a hint but no clear match ("looks risky"), a failed,
 * refused or unknown decider answer also confirms, because the stricter path wins.
 */
import {
  LIVE_DECISION_QUESTIONS,
  findRiskyActions,
  type Decider,
  type DecisionImage,
} from "../deciders";

export type LiveActionKind = "press" | "set_text" | "type_text" | "key" | "click" | "scroll";

export interface LiveRiskElement {
  role?: string;
  title?: string;
  description?: string;
  identifier?: string;
  value?: string;
}

export interface LiveRiskInput {
  action: LiveActionKind;
  /** The element acted on (press/set_text) or under the click point, when known. */
  element?: LiveRiskElement;
  key?: { name: string; modifiers: readonly string[] };
  /** Text typed or set. */
  text?: string;
  appName?: string;
  bundleId?: string;
  windowTitle?: string;
  /** Labels of the text fields in the current view, to tell a message composer. */
  fieldLabels?: readonly string[];
}

export interface LiveRiskAssessment {
  /** A rule matched: the action needs a confirmation whatever the decider says. */
  risky: boolean;
  /** A weaker hint: a failed or unknown decider answer confirms too. */
  looksRisky: boolean;
  reasons: string[];
}

/** Apps whose Return key usually sends what was typed. */
const MESSAGING_BUNDLE_IDS = new Set(
  [
    "com.apple.MobileSMS",
    "com.apple.mail",
    "com.tinyspeck.slackmacgap",
    "ru.keepcoder.Telegram",
    "org.telegram.desktop",
    "net.whatsapp.WhatsApp",
    "desktop.WhatsApp",
    "com.hnc.Discord",
    "com.microsoft.teams2",
    "com.microsoft.teams",
    "com.microsoft.Outlook",
    "us.zoom.xos",
    "com.facebook.archon",
    "org.whispersystems.signal-desktop",
    "com.readdle.smartemail-Mac",
    "com.google.Chrome.app.mail",
  ].map((id) => id.toLowerCase()),
);

const COMPOSE_HINT =
  /\b(?:message|messages|compose|composer|reply|chat|comment|post|tweet|send|imessage|new mail|write a)\b/i;

const RETURN_KEYS = new Set(["return", "enter"]);
const DELETE_KEYS = new Set(["delete", "forward_delete"]);

function elementText(element: LiveRiskElement | undefined): string {
  if (!element) return "";
  return [element.title, element.description, element.identifier]
    .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
    .join(" ");
}

function isMessagingContext(input: LiveRiskInput): boolean {
  if (input.bundleId && MESSAGING_BUNDLE_IDS.has(input.bundleId.toLowerCase())) return true;
  if (input.windowTitle && COMPOSE_HINT.test(input.windowTitle)) return true;
  return (input.fieldLabels ?? []).some((label) => COMPOSE_HINT.test(label));
}

/** Deterministic rules. Never asks a model. */
export function assessLiveActionRisk(input: LiveRiskInput): LiveRiskAssessment {
  const reasons: string[] = [];
  let risky = false;
  let looksRisky = false;

  const label = elementText(input.element);
  if (input.action === "press" || input.action === "click" || input.action === "set_text") {
    const rules = findRiskyActions(label);
    if (rules.length > 0) {
      risky = true;
      reasons.push(`The target is labelled for ${rules.join(", ").replace(/_/g, " ")}.`);
    }
  }
  if (input.action === "click" && !input.element) {
    looksRisky = true;
    reasons.push("The click target has no readable label.");
  }

  if (input.action === "key" && input.key) {
    const name = input.key.name.toLowerCase();
    const modifiers = new Set(input.key.modifiers.map((modifier) => modifier.toLowerCase()));
    if (modifiers.has("command") && RETURN_KEYS.has(name)) {
      risky = true;
      reasons.push("Command-Return usually sends or submits.");
    } else if (modifiers.has("command") && DELETE_KEYS.has(name)) {
      risky = true;
      reasons.push("Command-Delete usually deletes.");
    } else if (RETURN_KEYS.has(name)) {
      if (isMessagingContext(input)) {
        risky = true;
        reasons.push("Return in a message field usually sends it.");
      } else {
        looksRisky = true;
        reasons.push("Return can submit a form.");
      }
    } else if (modifiers.has("command") && (name === "w" || name === "d")) {
      looksRisky = true;
      reasons.push("This shortcut can close or discard.");
    }
  }

  if (
    (input.action === "type_text" || input.action === "set_text") &&
    typeof input.text === "string"
  ) {
    const rules = findRiskyActions(input.text);
    if (rules.length > 0) {
      risky = true;
      reasons.push(`The text asks to ${rules.join(", ").replace(/_/g, " ")}.`);
    }
    if (/[\r\n]/.test(input.text)) {
      if (isMessagingContext(input)) {
        risky = true;
        reasons.push("A line break in a message field usually sends it.");
      } else {
        looksRisky = true;
        reasons.push("A line break can submit a form.");
      }
    }
  }

  return { risky, looksRisky: looksRisky || risky, reasons };
}

/** One line describing the pending action, for the confirmation card and the decider. */
export function describeLiveAction(input: LiveRiskInput): string {
  const label = elementText(input.element).slice(0, 120);
  const target = label ? ` "${label}"` : "";
  const role = input.element?.role ? ` ${input.element.role.replace(/^AX/, "").toLowerCase()}` : "";
  switch (input.action) {
    case "press":
      return `Press the${role || " element"}${target}`;
    case "click":
      return `Click${target ? ` the${role}${target}` : " in the window"}`;
    case "set_text":
      return `Replace the text of the${role || " field"}${target} with "${(input.text ?? "").slice(0, 200)}"`;
    case "type_text":
      return `Type "${(input.text ?? "").slice(0, 200)}"`;
    case "key": {
      const mods = (input.key?.modifiers ?? []).join("+");
      return `Press ${mods ? `${mods}+` : ""}${input.key?.name ?? "a key"}`;
    }
    case "scroll":
      return "Scroll the window";
  }
}

export type LiveRiskDecision =
  | { confirm: false; decideMs: number; escalated: false }
  | { confirm: true; decideMs: number; escalated: boolean; reasons: string[] };

const RISKY_THRESHOLD = 0.5;

/**
 * Rules first, then the decider, which may only add a confirmation. A refused, failed or
 * unknown answer confirms only when the rules saw a hint (looksRisky).
 */
export async function decideLiveConfirmation(input: {
  assessment: LiveRiskAssessment;
  decider?: Decider;
  stateText: string;
  image?: DecisionImage;
  timeoutMs?: number;
  signal?: AbortSignal;
  now?: () => number;
}): Promise<LiveRiskDecision> {
  const now = input.now ?? Date.now;
  const started = now();
  const { assessment } = input;
  if (assessment.risky)
    return { confirm: true, decideMs: 0, escalated: false, reasons: assessment.reasons };
  if (!input.decider) {
    return assessment.looksRisky
      ? { confirm: true, decideMs: 0, escalated: false, reasons: assessment.reasons }
      : { confirm: false, decideMs: 0, escalated: false };
  }
  let pYes: number | undefined;
  try {
    const result = await input.decider.ask(
      {
        text: input.stateText,
        ...(input.image && input.decider.supportsImages ? { image: input.image } : {}),
      },
      [
        {
          id: LIVE_DECISION_QUESTIONS.risky,
          kind: "yesno",
          question:
            "Would the pending action send, delete, buy, pay, publish, share or otherwise do something hard to undo?",
        },
      ],
      { timeoutMs: input.timeoutMs ?? 1500, signal: input.signal },
    );
    const answer = result.answers.find((entry) => entry.id === LIVE_DECISION_QUESTIONS.risky);
    if (answer?.kind === "yesno" && !answer.unanswered) pYes = answer.pYes;
  } catch {
    // Timeouts, refusals, network and parse errors all mean "unknown".
    pYes = undefined;
  }
  const decideMs = Math.max(0, now() - started);
  if (pYes === undefined) {
    // Unknown: the stricter path only when the rules already saw a hint.
    return assessment.looksRisky
      ? {
          confirm: true,
          decideMs,
          escalated: false,
          reasons: [...assessment.reasons, "The quick check could not answer."],
        }
      : { confirm: false, decideMs, escalated: false };
  }
  if (pYes >= RISKY_THRESHOLD)
    return {
      confirm: true,
      decideMs,
      escalated: true,
      reasons: [...assessment.reasons, "The quick check rated this action risky."],
    };
  // A "safe" answer never removes a confirmation the rules asked for; looksRisky alone
  // is a hint, and the decider's answer settles it.
  return { confirm: false, decideMs, escalated: false };
}
