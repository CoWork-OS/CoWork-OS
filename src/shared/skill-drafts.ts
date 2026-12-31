/**
 * Skill drafts: a skill CoWork OS wrote from the person's work, offered in the conversation with
 * Save, Edit and Not now. Nothing is saved as a skill until the person presses Save
 * (docs/skill-suggestions.md).
 */

export const SKILL_DRAFT_STATUSES = ["pending", "saved", "declined"] as const;
export type SkillDraftStatus = (typeof SKILL_DRAFT_STATUSES)[number];

/** Limits for what the person may type into the card's fields. */
export const SKILL_DRAFT_LIMITS = {
  nameMaxChars: 100,
  whenToUseMaxChars: 400,
  instructionsMaxChars: 20_000,
} as const;

/** Why a draft is offered. */
export type SkillDraftReason =
  /** The person asked for something similar this many times, this task included. */
  | { kind: "repeated"; count: number }
  /** The person corrected the agent; `correction` is what they typed, clipped. */
  | { kind: "corrected"; correction: string }
  /** The agent proposed it with the skill_proposal tool. */
  | { kind: "agent" };

/** A value the skill asks for when it runs. Only drafts the agent proposed can have these. */
export interface SkillDraftInput {
  name: string;
  type?: string;
  description?: string;
  required?: boolean;
  defaultValue?: string;
  options?: string[];
  /** Any further fields the draft would save, as "field: value". */
  other?: string[];
}

/** A draft as the window sees it. It carries no path. */
export interface SkillDraft {
  id: string;
  taskId: string;
  name: string;
  whenToUse: string;
  /** Markdown, exactly as it would be saved. */
  instructions: string;
  inputs?: SkillDraftInput[];
  reason: SkillDraftReason;
  /** The task read web pages, mail or other content from outside before the draft was written. */
  readUntrusted: boolean;
  status: SkillDraftStatus;
  /** Identifies the text above: Save sends it back, so only what was shown can be saved. */
  contentHash: string;
  createdAt: number;
}

/**
 * Payload of `skill_draft_created` and `skill_draft_updated`. The text stays out: task events are
 * kept, exported and shown to guests, and the card reads the draft itself (SKILL_DRAFT_LIST).
 */
export interface SkillDraftEventPayload {
  draftId: string;
  /** When the turn the draft is about ended. The card belongs under that turn. */
  turnEndedAt?: number;
}

/** What the person changed on the card before pressing Save. */
export interface SkillDraftEdits {
  name: string;
  whenToUse: string;
  instructions: string;
}

export interface SaveSkillDraftRequest {
  taskId: string;
  draftId: string;
  /** `contentHash` of the draft on screen. */
  contentHash: string;
  edits?: SkillDraftEdits;
}

export interface DeclineSkillDraftRequest {
  taskId: string;
  draftId: string;
}

/**
 * The answer to Save and Not now. A refusal carries a sentence for the card and, when the
 * draft is not what the card showed, the draft as it is now.
 */
export type SkillDraftResult =
  | { ok: true; draft: SkillDraft }
  | { ok: false; error: string; draft?: SkillDraft };
