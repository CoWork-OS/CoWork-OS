/**
 * Which live-session actions need the person's click on "Do it" before they run.
 *
 * Deterministic rules decide first, from the target element's accessibility role, title,
 * description and identifier, the key combination, the typed text and the kind of app. When
 * they ask for a confirmation (`looksRisky`, which includes every clear `risky` match), the
 * person always confirms, whatever a decision model would say. A decision model is asked only
 * about actions the rules let through, and may only ADD a confirmation; a failed, refused or
 * unknown answer leaves the rules' decision as it is.
 */
import {
  sensitiveAppCategory,
  type SensitiveAppCategory,
} from "../../computer-use/always-allowed-apps";
import {
  LIVE_DECISION_QUESTIONS,
  findRiskyActions,
  type Decider,
  type DecisionImage,
} from "../deciders";

export type LiveActionKind =
  | "press"
  | "set_text"
  | "type_text"
  | "key"
  | "click"
  | "scroll"
  | "drag";

export interface LiveRiskElement {
  role?: string;
  title?: string;
  description?: string;
  identifier?: string;
  value?: string;
  secure?: boolean;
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
  /** The element that had the app's focus when the window was last read. */
  focused?: LiveRiskElement;
}

export interface LiveRiskAssessment {
  /** A rule matched clearly. */
  risky: boolean;
  /** The rules ask for a confirmation: a clear match or a hint. Always confirmed. */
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

/**
 * Roles that group other elements: pressing or clicking one acts on whatever row or item it
 * holds, which its own label rarely says (a mail row, a file in a list).
 */
const CONTAINER_ROLES = new Set([
  "AXRow",
  "AXCell",
  "AXOutlineRow",
  "AXGroup",
  "AXList",
  "AXTable",
  "AXOutline",
  "AXGrid",
  "AXColumn",
  "AXBrowser",
  "AXScrollArea",
  "AXSplitGroup",
  "AXLayoutArea",
  "AXLayoutItem",
  "AXWebArea",
]);

/** Apps a live session never acts in: what they hold or change is too sensitive. */
const REFUSED_CATEGORIES = new Set<SensitiveAppCategory>(["passwords", "system"]);

/**
 * Plain reason a live session must not target this app, or undefined. Password managers,
 * Keychain Access and System Settings (and the other system apps listed with them) are
 * refused outright.
 */
export function refusedLiveTarget(bundleId: string): string | undefined {
  const category = sensitiveAppCategory(bundleId);
  if (category === undefined || !REFUSED_CATEGORIES.has(category)) return undefined;
  return category === "passwords"
    ? "Live sessions don't work in password managers or Keychain Access. Switch to another app and try again."
    : "Live sessions don't work in System Settings or other system apps. Switch to another app and try again.";
}

/** The element's title, description and identifier, each said once ("Clear", not "Clear Clear"). */
function elementText(element: LiveRiskElement | undefined): string {
  if (!element) return "";
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const part of [element.title, element.description, element.identifier]) {
    if (typeof part !== "string") continue;
    const text = part.trim();
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    parts.push(text);
  }
  return parts.join(" ");
}

function isMessagingContext(input: LiveRiskInput): boolean {
  if (input.bundleId && MESSAGING_BUNDLE_IDS.has(input.bundleId.toLowerCase())) return true;
  if (input.windowTitle && COMPOSE_HINT.test(input.windowTitle)) return true;
  return (input.fieldLabels ?? []).some((label) => COMPOSE_HINT.test(label));
}

function modifierSet(key: LiveRiskInput["key"]): Set<string> {
  return new Set((key?.modifiers ?? []).map((modifier) => modifier.toLowerCase()));
}

/** Deterministic rules. Never asks a model. */
export function assessLiveActionRisk(input: LiveRiskInput): LiveRiskAssessment {
  const reasons: string[] = [];
  let risky = false;
  let looksRisky = false;

  // Apps that run commands: every action but scrolling is confirmed.
  if (input.bundleId && sensitiveAppCategory(input.bundleId) === "commands") {
    if (input.action !== "scroll") {
      risky = true;
      reasons.push("This app can run commands, so every action is confirmed.");
    }
  }

  const label = elementText(input.element);
  if (input.action === "press" || input.action === "click" || input.action === "set_text") {
    const rules = findRiskyActions(label);
    if (rules.length > 0) {
      risky = true;
      reasons.push(`The target is labelled for ${rules.join(", ").replace(/_/g, " ")}.`);
    }
  }
  if (input.action === "press" || input.action === "click") {
    if (!label) {
      looksRisky = true;
      reasons.push("The target has no readable label.");
    } else if (input.element?.role && CONTAINER_ROLES.has(input.element.role)) {
      looksRisky = true;
      reasons.push("The target is a row or container, so what it does isn't labelled.");
    }
  }

  if (input.action === "key" && input.key) {
    const name = input.key.name.toLowerCase();
    const modifiers = modifierSet(input.key);
    const command = modifiers.has("command");
    if (command && RETURN_KEYS.has(name)) {
      risky = true;
      reasons.push("Command-Return usually sends or submits.");
    } else if (command && DELETE_KEYS.has(name)) {
      risky = true;
      reasons.push("Command-Delete usually deletes.");
    } else if (command && modifiers.has("shift") && name === "d") {
      risky = true;
      reasons.push("Command-Shift-D sends mail.");
    } else if (command && name === "q") {
      risky = true;
      reasons.push("Command-Q quits the app.");
    } else if (RETURN_KEYS.has(name)) {
      if (isMessagingContext(input)) {
        risky = true;
        reasons.push("Return in a message field usually sends it.");
      } else {
        looksRisky = true;
        reasons.push("Return can submit a form.");
      }
    } else if (command && (name === "w" || name === "d")) {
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

function roleName(element: LiveRiskElement | undefined): string {
  return element?.role ? element.role.replace(/^AX/, "").toLowerCase() : "";
}

/**
 * What a Return key would submit: the focused field and its text, truncated. For the
 * confirmation card and the decider only; never stored.
 */
export function describeSubmission(input: LiveRiskInput): string | undefined {
  if (input.action !== "key" || !RETURN_KEYS.has((input.key?.name ?? "").toLowerCase()))
    return undefined;
  const field = input.focused;
  if (!field) return "It submits whatever has the focus, which CoWork OS couldn't read.";
  const label = elementText(field).slice(0, 60);
  const role = roleName(field) || "element";
  const text = field.secure ? "" : (field.value ?? "").replace(/\s+/g, " ").trim();
  const shown = text.length > 160 ? `${text.slice(0, 159)}…` : text;
  const content = field.secure ? " (hidden text)" : shown ? `: "${shown}"` : " (empty)";
  return `It submits the focused ${role}${label ? ` "${label}"` : ""}${content}.`;
}

/**
 * One line describing the pending action, for the confirmation card and the decider. It may
 * quote typed text: never store it (see recordLiveAction).
 */
export function describeLiveAction(input: LiveRiskInput): string {
  const label = elementText(input.element).slice(0, 120);
  const target = label ? ` "${label}"` : "";
  const role = roleName(input.element) ? ` ${roleName(input.element)}` : "";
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
    case "drag":
      return "Drag in the window";
  }
}

/**
 * What the task record keeps about an action: its kind, and for text only its length. Never
 * the typed text, key names or element labels.
 */
export function recordLiveAction(input: LiveRiskInput): string {
  const role = roleName(input.element);
  const length = (input.text ?? "").length;
  const characters = `${length} character${length === 1 ? "" : "s"}`;
  switch (input.action) {
    case "press":
      return `Pressed ${role ? `a ${role}` : "an element"}`;
    case "click":
      return "Clicked in the window";
    case "set_text":
      return `Set a field's text (${characters})`;
    case "type_text":
      return `Typed ${characters}`;
    case "key":
      return "Pressed a key";
    case "scroll":
      return "Scrolled";
    case "drag":
      return "Dragged in the window";
  }
}

export type LiveRiskDecision =
  | { confirm: false; decideMs: number; escalated: false }
  | { confirm: true; decideMs: number; escalated: boolean; reasons: string[] };

const RISKY_THRESHOLD = 0.5;

/**
 * Rules first: when they ask for a confirmation, the person confirms and no model is asked.
 * Otherwise the decider may add one (p_yes at or above the threshold). A refused, failed or
 * unknown answer adds nothing: the rules already let the action through.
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
  if (assessment.looksRisky)
    return { confirm: true, decideMs: 0, escalated: false, reasons: assessment.reasons };
  if (!input.decider) return { confirm: false, decideMs: 0, escalated: false };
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
  if (pYes !== undefined && pYes >= RISKY_THRESHOLD)
    return {
      confirm: true,
      decideMs,
      escalated: true,
      reasons: ["The quick check rated this action risky."],
    };
  return { confirm: false, decideMs, escalated: false };
}
