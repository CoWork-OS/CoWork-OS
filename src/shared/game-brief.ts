/**
 * The workspace game brief (`.cowork/GAME.md`): one page about the game in a workspace.
 *
 * Pure helpers shared by the main process and the renderer: the default template, the
 * field parser, the paid-generation ceiling parser and the guide/brief classifier. No
 * filesystem access here; confined readers live in `src/electron/context/game-brief-file.ts`.
 *
 * The paid-generation ceiling is a note for people. It never approves spending, and the
 * spend gate never reads it.
 */

export const GAME_BRIEF_FILE = "GAME.md";
export const GAME_BRIEF_REL_PATH = ".cowork/GAME.md";
/** Largest brief CoWork reads; bigger files are reported as too large and never opened. */
export const GAME_BRIEF_MAX_READ_BYTES = 64 * 1024;
/** Over this size a GAME.md is treated as a pasted guide rather than a brief. */
export const GAME_BRIEF_GUIDE_BYTES = 12 * 1024;
export const GAME_BRIEF_FIELD_MAX_CHARS = 240;
export const GAME_BRIEF_MAX_RULES = 6;
/** Heading of the five-line section, also used by the "Core loop N/5" badge. */
export const GAME_BRIEF_CORE_LOOP_LABEL = "Core loop";

export type GameBriefTier = "full" | "labels" | "facts";

export type GameBriefFieldId =
  | "engine"
  | "runsOn"
  | "launch"
  | "controls"
  | "fantasy"
  | "decision"
  | "signal"
  | "recovery"
  | "proof"
  | "start"
  | "runA"
  | "runB"
  | "recoveryRun"
  | "sendBackIf"
  | "spendCeiling"
  | "keepPlayable"
  | "leaveAlone";

export type GameBriefSection = "The game" | "Core loop" | "Two takes" | "Limits";

export interface GameBriefFieldDef {
  id: GameBriefFieldId;
  section: GameBriefSection;
  label: string;
  aliases?: readonly string[];
}

/**
 * Every field in template order. Labels are unique across the brief: "Retry" and
 * "Retry run" are different fields. The single-word aliases keep briefs written with
 * the earlier labels working; they are read under the current names.
 */
export const GAME_BRIEF_FIELDS: readonly GameBriefFieldDef[] = [
  { id: "engine", section: "The game", label: "Engine" },
  { id: "runsOn", section: "The game", label: "Runs on" },
  { id: "launch", section: "The game", label: "Launch", aliases: ["Launch path", "Run with"] },
  { id: "controls", section: "The game", label: "Controls" },
  { id: "fantasy", section: "Core loop", label: "Player fantasy", aliases: ["Fantasy"] },
  { id: "decision", section: "Core loop", label: "Key choice", aliases: ["Decision"] },
  { id: "signal", section: "Core loop", label: "Feedback", aliases: ["Signal"] },
  { id: "recovery", section: "Core loop", label: "Retry", aliases: ["Recovery"] },
  { id: "proof", section: "Core loop", label: "Proof runs", aliases: ["Proof"] },
  { id: "start", section: "Two takes", label: "Start" },
  { id: "runA", section: "Two takes", label: "Run A" },
  { id: "runB", section: "Two takes", label: "Run B" },
  { id: "recoveryRun", section: "Two takes", label: "Retry run", aliases: ["Recovery run"] },
  { id: "sendBackIf", section: "Two takes", label: "Send back if" },
  {
    id: "spendCeiling",
    section: "Limits",
    label: "Paid generation ceiling",
    aliases: ["Spend ceiling", "Spend cap"],
  },
  { id: "keepPlayable", section: "Limits", label: "Keep playable", aliases: ["Last good build"] },
  { id: "leaveAlone", section: "Limits", label: "Leave alone" },
];

export const GAME_BRIEF_RULE_LABEL = "Rule";

/** The five core-loop fields, in order. */
export const GAME_BRIEF_FIVE_LINES: readonly GameBriefFieldId[] = [
  "fantasy",
  "decision",
  "signal",
  "recovery",
  "proof",
];

export interface GameSpendCeiling {
  kind: "default_zero" | "amount" | "invalid";
  usd?: number;
  text: string;
}

export interface GameBriefFields {
  values: Partial<Record<GameBriefFieldId, string>>;
  rules: string[];
}

export type GameDocKind = "empty" | "brief" | "guide";

export interface GameBriefSummary {
  kind: GameDocKind;
  /** Core-loop lines filled, 0..5. */
  fiveLinesFilled: number;
  /** Labels of the core-loop lines still blank. */
  missingFiveLines: string[];
  hasLaunch: boolean;
  hasControls: boolean;
  /** Start, Run A and Run B are all filled. */
  hasTwoTakes: boolean;
  engine?: string;
  spendCeiling: GameSpendCeiling;
  sizeBytes: number;
}

export interface GameBriefStatus {
  present: boolean;
  relPath: typeof GAME_BRIEF_REL_PATH;
  summary?: GameBriefSummary;
  unreadable?: "symlink" | "too_large" | "error";
  /** A GAME.md at the workspace root (never read; only noted). */
  rootGuidePresent: boolean;
}

const ENGINE_MAX_CHARS = 120;

const TEMPLATE = `# Game brief

One page about the game in this workspace: what the player does, how to start it, and how CoWork OS checks a build. CoWork OS reads it on game tasks only. A figure written here is a note, never an approval: paid generation is still checked on every call. Keep keys, private links and billing details out of this file.

## The game
> Which engine, where it runs, the command or file that starts it, and the keys or buttons.
- Engine:
- Runs on:
- Launch:
- Controls:

## Core loop
> One line each, in your own words. Player fantasy: who the player gets to be, or what they get to do. Key choice: the moment the player commits to something that might not work out. Feedback: what the player sees or hears right after, so they know the result. Retry: how a miss is put right and how soon the player is back in. Proof runs: two short plays with different inputs that should not end the same way.
- Player fantasy:
- Key choice:
- Feedback:
- Retry:
- Proof runs:

## Two takes
> Two short plays from the same starting point and state, using the usual controls. The retry run shows a miss being recovered. Send back if names what fails the check.
- Start:
- Run A:
- Run B:
- Retry run:
- Send back if:

## Limits
> House rules for this game, one "Rule:" line each. Keep playable names the last build that worked.
- Paid generation ceiling: $0
- Keep playable:
- Leave alone:
- Rule:
`;

/** The default brief, without kit frontmatter. Every field is blank except a $0 ceiling. */
export function buildDefaultGameBriefMarkdown(): string {
  return TEMPLATE;
}

const BULLET_RE = /^\s*[-*]\s+([^:\n]{1,40}):[ \t]*(.*)$/;
const FENCE_RE = /^\s*(```|~~~)/;
const RULE_KEY = GAME_BRIEF_RULE_LABEL.toLowerCase();

const LABEL_LOOKUP: ReadonlyMap<string, GameBriefFieldId> = (() => {
  const map = new Map<string, GameBriefFieldId>();
  for (const field of GAME_BRIEF_FIELDS) {
    map.set(field.label.toLowerCase(), field.id);
    for (const alias of field.aliases ?? []) map.set(alias.toLowerCase(), field.id);
  }
  return map;
})();

const FIELD_BY_ID: ReadonlyMap<GameBriefFieldId, GameBriefFieldDef> = new Map(
  GAME_BRIEF_FIELDS.map((field) => [field.id, field]),
);

function normalizeLabel(raw: string): string {
  return raw
    .replace(/^[\s*_`]+|[\s*_`]+$/g, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function clampText(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

function cleanValue(raw: string): string {
  // "- **Engine:** Godot" leaves "** Godot"; drop the closing markup.
  const flat = raw
    .replace(/^[*_`]+\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
  return clampText(flat, GAME_BRIEF_FIELD_MAX_CHARS);
}

/**
 * Read `- Label: value` bullets from the whole brief. Labels match case-insensitively,
 * blank values stay unset, "Rule" repeats (up to GAME_BRIEF_MAX_RULES) and any other
 * repeated label keeps its first value. Blockquotes, paragraphs, fenced code and unknown
 * labels are ignored.
 */
export function parseGameBrief(rawBody: string): GameBriefFields {
  const values: Partial<Record<GameBriefFieldId, string>> = {};
  const rules: string[] = [];
  let inFence = false;
  for (const line of String(rawBody ?? "").split(/\r?\n/)) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = BULLET_RE.exec(line);
    if (!match) continue;
    const label = normalizeLabel(match[1]);
    const value = cleanValue(match[2]);
    if (!value) continue;
    if (label === RULE_KEY) {
      if (rules.length < GAME_BRIEF_MAX_RULES) rules.push(value);
      continue;
    }
    const id = LABEL_LOOKUP.get(label);
    if (!id || values[id] !== undefined) continue;
    values[id] = value;
  }
  return { values, rules };
}

const AMOUNT_RE = /^(?:\$\s*|usd\s+)?(\d{1,7}(?:\.\d{1,2})?)\s*(?:usd|dollars?)?$/i;

/** `$0`, `0`, `$5`, `5 USD`, `5.50` are amounts; blank or `none` is the default of zero. */
export function parseSpendCeiling(value: string | undefined): GameSpendCeiling {
  const text = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || /^none$/i.test(text)) return { kind: "default_zero", text };
  const match = AMOUNT_RE.exec(text);
  if (!match) return { kind: "invalid", text };
  const usd = Number(match[1]);
  if (!Number.isFinite(usd)) return { kind: "invalid", text };
  return { kind: "amount", usd, text };
}

const AGENT_HEADING_RE =
  /^#{1,6}\s*(start here if you(’|')?re the agent|if you are the agent|instructions for (the )?agent)/im;

function countH2(rawBody: string): number {
  return (String(rawBody ?? "").match(/^##\s+\S/gm) ?? []).length;
}

function isZeroCeiling(value: string | undefined): boolean {
  const parsed = parseSpendCeiling(value);
  return parsed.kind === "default_zero" || (parsed.kind === "amount" && parsed.usd === 0);
}

/**
 * `guide` for a pasted playbook (too big, addressed to an agent, or many sections and
 * almost no fields), `empty` when nothing but a zero ceiling is filled, else `brief`.
 */
export function classifyGameDoc(
  rawBody: string,
  sizeBytes: number,
  fields?: GameBriefFields,
): GameDocKind {
  const parsed = fields ?? parseGameBrief(rawBody);
  const filled = Object.keys(parsed.values).length + parsed.rules.length;
  if (sizeBytes > GAME_BRIEF_GUIDE_BYTES) return "guide";
  if (AGENT_HEADING_RE.test(String(rawBody ?? ""))) return "guide";
  if (countH2(rawBody) >= 8 && filled < 2) return "guide";
  const meaningful = (Object.keys(parsed.values) as GameBriefFieldId[]).filter(
    (id) => !(id === "spendCeiling" && isZeroCeiling(parsed.values.spendCeiling)),
  );
  if (meaningful.length === 0 && parsed.rules.length === 0) return "empty";
  return "brief";
}

export function summarizeGameBrief(rawBody: string, sizeBytes: number): GameBriefSummary {
  const fields = parseGameBrief(rawBody);
  const { values } = fields;
  const missingFiveLines = GAME_BRIEF_FIVE_LINES.filter((id) => !values[id]).map(
    (id) => FIELD_BY_ID.get(id)?.label ?? id,
  );
  const engine = values.engine ? clampText(values.engine, ENGINE_MAX_CHARS) : undefined;
  return {
    kind: classifyGameDoc(rawBody, sizeBytes, fields),
    fiveLinesFilled: GAME_BRIEF_FIVE_LINES.length - missingFiveLines.length,
    missingFiveLines,
    hasLaunch: Boolean(values.launch),
    hasControls: Boolean(values.controls),
    hasTwoTakes: Boolean(values.start && values.runA && values.runB),
    ...(engine ? { engine } : {}),
    spendCeiling: parseSpendCeiling(values.spendCeiling),
    sizeBytes,
  };
}
