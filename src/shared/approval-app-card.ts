/**
 * App cards: an approval to open or control an app, drawn with the app's own icon and name, how
 * far the access goes and how long it lasts. The main process builds the card from the request it
 * is about to approve. It is presentation only: the buttons answer with the approval's own option
 * labels, and nothing on the card grants anything.
 */

/** Why an app is sensitive: what controlling it could reach. */
export type SensitiveAppCategory = "cowork" | "passwords" | "commands" | "files" | "system";

/**
 * How far the access goes: `open` starts the app and nothing more; `background` never brings it to
 * the front; `live` is a live session; `visible` uses the person's mouse and keyboard in one
 * window; `connected` is control through a connected computer-use server.
 */
export type AppAccessLevel = "open" | "background" | "live" | "visible" | "connected";

/** What a tool says about the app it asks for. */
export interface AppAccessRequest {
  name: string;
  bundleId?: string;
  level: AppAccessLevel;
  /** A warning the caller found itself, for an app the main process has no id for. */
  sensitive?: SensitiveAppCategory;
  /** The agent's own words for why it needs the app. Shown in quotes, never used in a decision. */
  purpose?: string;
}

export interface ApprovalAppCard extends AppAccessRequest {
  /** What "Always allow" would cover, when the card offers it. */
  alwaysCovers?: string;
}

const MAX_NAME = 80;
const MAX_PURPOSE = 200;
const MAX_COVERAGE = 300;
const BUNDLE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/;
/** Control and invisible formatting characters, which could make one app's name read as another's. */
const HIDDEN_CHARS = /[\p{Cc}\p{Cf}]/gu;

const LEVELS: Record<AppAccessLevel, { badge: string; explain: (name: string) => string }> = {
  open: {
    badge: "Open only",
    explain: () =>
      "CoWork OS opens the app, which may come to the front. This doesn't let CoWork OS click or type in it.",
  },
  background: {
    badge: "Background control",
    explain: (name) =>
      `CoWork OS can see, click and type in ${name} until this task ends. It works in the background and can't use your clipboard.`,
  },
  live: {
    badge: "Live control",
    explain: (name) =>
      `CoWork OS can see, click and type in ${name} during this live session, also while it is in front. It waits until your mouse and keyboard are still, and pauses when you use the app.`,
  },
  visible: {
    badge: "Mouse and keyboard",
    explain: (name) =>
      `CoWork OS brings this ${name} window to the front and uses your mouse and keyboard in it until this task ends. Press Esc to stop it.`,
  },
  connected: {
    badge: "App control",
    explain: (name) => `CoWork OS can see, click, type and drag in ${name} until this task ends.`,
  },
};

const SENSITIVE_WARNINGS: Record<SensitiveAppCategory, string> = {
  cowork: "This is CoWork OS itself, so it could change its own settings.",
  passwords: "This app holds passwords and keys.",
  commands: "This app can run commands, which can change or delete your files.",
  files: "This app gives access to your files or to other computers.",
  system: "This app can change how your computer is set up.",
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function line(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const clean = value.replace(/\s+/g, " ").replace(HIDDEN_CHARS, "").replace(/ +/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** An app name as the card shows it, on one line and without invisible characters. */
export function appDisplayName(name: unknown): string {
  return line(name, MAX_NAME);
}

/** Cleans a request from a tool, or a card that crossed a process boundary. */
export function normalizeApprovalAppCard(value: unknown): ApprovalAppCard | undefined {
  const card = record(value);
  const name = appDisplayName(card?.name);
  const level = card?.level;
  if (!card || !name || typeof level !== "string" || !Object.hasOwn(LEVELS, level))
    return undefined;
  const purpose = line(card.purpose, MAX_PURPOSE);
  const alwaysCovers = line(card.alwaysCovers, MAX_COVERAGE);
  return {
    name,
    level: level as AppAccessLevel,
    ...(typeof card.bundleId === "string" && BUNDLE_ID.test(card.bundleId)
      ? { bundleId: card.bundleId }
      : {}),
    ...(purpose ? { purpose } : {}),
    ...(typeof card.sensitive === "string" && Object.hasOwn(SENSITIVE_WARNINGS, card.sensitive)
      ? { sensitive: card.sensitive as SensitiveAppCategory }
      : {}),
    ...(alwaysCovers ? { alwaysCovers } : {}),
  };
}

export function appCardTitle(card: ApprovalAppCard): string {
  return `CoWork OS wants to ${card.level === "open" ? "open" : "use"} ${card.name}`;
}

export function appCardBadge(card: ApprovalAppCard): string {
  return LEVELS[card.level].badge;
}

export function appCardExplanation(card: ApprovalAppCard): string {
  return LEVELS[card.level].explain(card.name);
}

export function appCardWarning(card: ApprovalAppCard): string {
  return card.sensitive ? SENSITIVE_WARNINGS[card.sensitive] : "";
}
