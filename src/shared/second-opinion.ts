/**
 * Second opinion: another connected model reads one reply of a session, and the files that turn
 * changed, and says what it would do differently (docs/second-opinion.md). It can only read.
 * Shared types, IPC channels, and the reading and writing of the reviewer's answer.
 */
import { isClaudeCodeRuntime } from "./claude-code-runtime";
import type { ClaudeCodeModel, LLMProviderType, Task } from "./types";

export const SECOND_OPINION_IPC_CHANNELS = {
  PREVIEW: "secondOpinion:preview",
  START: "secondOpinion:start",
  LIST: "secondOpinion:list",
  STOP: "secondOpinion:stop",
  SEND: "secondOpinion:send",
} as const;

export const SECOND_OPINION_QUESTION_MAX = 2_000;

/** Proof and disclosure summary only. The diff stays in the worktree until the person asks. */
export interface PatchReviewScope {
  /** Binds the one model request to the exact user-approved text packet. */
  requestDigest: string;
  revision: string;
  branch: string;
  head: string;
  target: string;
  paths: string[];
  omitted: number;
  includedCheck: boolean;
}

export interface PatchReviewPreview {
  revision: string;
  branch: string;
  head: string;
  target: string;
  goal: string;
  check?: string;
  changes: { path: string; text: string }[];
  exclusions: string[];
}

/** Who gives the opinion: a connected model, or the person's own installed Claude Code. */
export type SecondOpinionReviewer = {
  /** The model's name as the person picked it, for display only. */
  label: string;
} & (
  | { runtime?: undefined; providerType: LLMProviderType; modelKey: string }
  | { runtime: "claude-code"; modelKey: ClaudeCodeModel }
);

/** Stored with the review's own hidden session (AgentConfig.secondOpinion). */
export interface SecondOpinionConfig {
  patch?: PatchReviewScope;
  /** The reply it is about, as the conversation drew it. */
  eventId: string;
  /** The message itself. The conversation can draw the end of a turn in its place. */
  replyId: string;
  question?: string;
  reviewer: SecondOpinionReviewer;
  /** The changed files as they were when the review started, to notice later changes. */
  files: { path: string; hash: string }[];
  /** Numbers of the points the person sent back to the session. */
  sent?: number[];
}

export interface SecondOpinionPreview {
  patch?: PatchReviewPreview;
  /** Changed files the reviewer gets, relative to the session's folder. */
  files: string[];
  /** Changed files left out: secrets, files outside the folder or over the limit. */
  leftOut: number;
}

export interface SecondOpinionStartInput {
  patch?: { revision: string; paths: string[]; includeCheck: boolean };
  taskId: string;
  eventId: string;
  question?: string;
  reviewer: SecondOpinionReviewer;
}

export interface SecondOpinionSendInput {
  id: string;
  points: number[];
}

export type SecondOpinionVerdict = "agrees" | "would_change" | "disagrees" | "cant_tell";

export const SECOND_OPINION_VERDICT_LABELS: Record<SecondOpinionVerdict, string> = {
  agrees: "Agrees",
  would_change: "Would change",
  disagrees: "Disagrees",
  cant_tell: "Can't tell",
};

export interface SecondOpinionPoint {
  /** Its number in the reviewer's list. */
  number: number;
  text: string;
  file?: string;
  line?: number;
  /** The reviewer said it did not confirm this one. */
  unsure: boolean;
}

export interface SecondOpinionResult {
  verdict: SecondOpinionVerdict;
  summary: string;
  points: SecondOpinionPoint[];
}

export type SecondOpinionStatus = "running" | "done" | "stopped" | "failed";

/** One review as the window shows it. */
export interface SecondOpinionView {
  patch?: PatchReviewScope;
  /** The review's own session. */
  id: string;
  taskId: string;
  eventId: string;
  replyId: string;
  reviewer: SecondOpinionReviewer;
  question?: string;
  createdAt: number;
  status: SecondOpinionStatus;
  error?: string;
  /** The reviewer's answer as it wrote it. */
  text?: string;
  /** Null when the answer did not follow the format; the window then shows `text`. */
  result: SecondOpinionResult | null;
  filesRead: number;
  durationMs?: number;
  /** Points already sent to the session. */
  sent: number[];
  /** The files changed after the review started. */
  stale: boolean;
  /** Questions the person asked the reviewer afterwards, its answers, and why one is missing. */
  chat: { id: string; from: "person" | "reviewer" | "app"; text: string }[];
  /** It is working on one of those questions. */
  answering: boolean;
}

/** Why a session can't be reviewed, or undefined. */
export function whyNoSecondOpinion(task: Pick<Task, "source" | "agentConfig">): string | undefined {
  const config = task.agentConfig;
  if (task.source === "side_chat") return "Ask in the session itself, not in a side conversation.";
  // Nothing of a temporary session may outlive it, and a review is kept.
  if (config?.temporary) return "A temporary session can't be reviewed.";
  if (config?.botConversation || config?.liveSession || config?.missionBoardWorkflow) {
    return "This kind of session can't be reviewed.";
  }
  return undefined;
}

/**
 * A second opinion written by Claude Code. Only such a session may be read-only and run there:
 * the same answer lets it start (claude-code/admission.ts) and limits it to reading tools
 * (claude-code/task-runner.ts), so a task that claims to be one can only do less.
 */
export function isClaudeCodeReview(
  task: Pick<Task, "source" | "branchFromTaskId" | "parentTaskId" | "agentConfig">,
): boolean {
  const config = task.agentConfig;
  return (
    task.source === "side_chat" &&
    Boolean(task.branchFromTaskId) &&
    !task.parentTaskId &&
    config?.readOnlyExecution === true &&
    isClaudeCodeRuntime(config) &&
    config.secondOpinion?.reviewer.runtime === "claude-code"
  );
}

const VERDICTS: [RegExp, SecondOpinionVerdict][] = [
  [/^would\s+change/i, "would_change"],
  [/^disagree/i, "disagrees"],
  [/^agree/i, "agrees"],
  [/^can(?:['’]?t|not)\s+(?:tell|say)/i, "cant_tell"],
];

const VERDICT_LINE = /^[\s>#*_]*verdict[\s*_]*:[\s*_]*(.+?)[\s*_.]*$/i;
const SUMMARY_LINE = /^[\s>#*_]*summary[\s*_]*:[\s*_]*(.*)$/i;
const POINT_LINE = /^\s{0,3}(?:\*\*)?(\d{1,2})[.)](?:\*\*)?\s+(.+)$/;
const FILE_REF = /`([^`\s]+?\.[A-Za-z0-9]{1,8})(?::(\d{1,7}))?(?:[-–:]\d{1,7})?`/;
const CERTAINTY = /^\s*(?:\*\*)?\[(sure|unsure)\](?:\*\*)?\s*/i;

const readPoint = (number: number, lines: string[]): SecondOpinionPoint => {
  const raw = lines.join("\n").trim();
  const certainty = CERTAINTY.exec(raw)?.[1]?.toLowerCase();
  const text = raw.replace(CERTAINTY, "").trim();
  const ref = FILE_REF.exec(text);
  // Only a reference that opens the point says where it is; later ones are part of the text.
  const leads = ref !== null && ref.index === 0;
  return {
    number,
    text: leads ? text.slice(ref[0].length).replace(/^\s*(?:[-–—:]\s*)?/, "") || text : text,
    ...(leads ? { file: ref[1], ...(ref[2] ? { line: Number(ref[2]) } : {}) } : {}),
    unsure: certainty === "unsure",
  };
};

/**
 * Reads the reviewer's answer. The format is plain text that also reads well as it is, so an
 * answer that ignores it is still shown; without a verdict line this returns null.
 */
export function parseSecondOpinion(text: string): SecondOpinionResult | null {
  const lines = String(text || "")
    .replace(/\r\n/g, "\n")
    .split("\n");
  const at = lines.findIndex((line) => {
    const said = VERDICT_LINE.exec(line)?.[1];
    return said !== undefined && VERDICTS.some(([pattern]) => pattern.test(said));
  });
  if (at < 0) return null;
  const said = VERDICT_LINE.exec(lines[at])?.[1] ?? "";
  const verdict = VERDICTS.find(([pattern]) => pattern.test(said))?.[1] ?? "cant_tell";

  const summary: string[] = [];
  const points: SecondOpinionPoint[] = [];
  let current: { number: number; lines: string[] } | null = null;
  let part: "before" | "summary" | "points" = "before";
  let fenced = false;
  for (const line of lines.slice(at + 1)) {
    const isFence = /^\s*(?:```|~~~)/.test(line);
    if (isFence) fenced = !fenced;
    const summaryLine = fenced || isFence ? null : SUMMARY_LINE.exec(line);
    if (summaryLine && points.length === 0 && !current) {
      part = "summary";
      if (summaryLine[1].trim()) summary.push(summaryLine[1].trim());
      continue;
    }
    const point = fenced || isFence ? null : POINT_LINE.exec(line);
    if (point) {
      if (current) points.push(readPoint(current.number, current.lines));
      current = { number: points.length + 1, lines: [point[2]] };
      part = "points";
      continue;
    }
    if (part === "points" && current) current.lines.push(line);
    else if (part === "summary") {
      if (line.trim()) summary.push(line.trim());
      else if (summary.length > 0) part = "before";
    }
  }
  if (current) points.push(readPoint(current.number, current.lines));
  return { verdict, summary: summary.join(" ").trim(), points };
}

/** The message that takes the chosen points back to the session. */
export function composeSecondOpinionMessage(
  reviewer: Pick<SecondOpinionReviewer, "label">,
  points: readonly SecondOpinionPoint[],
): string {
  const many = points.length > 1;
  return [
    `A second opinion on your work, from ${reviewer.label}. Check ${many ? "each point" : "it"} yourself first: ${many ? "any of them" : "it"} may be wrong. Fix what holds, and tell me briefly what you did not follow and why.`,
    "",
    ...points.map((point, index) => {
      const place = point.file ? `\`${point.file}${point.line ? `:${point.line}` : ""}\`: ` : "";
      const body = `${place}${point.text}${point.unsure ? " (the reviewer was not sure)" : ""}`;
      return `${index + 1}. ${body.replace(/\n/g, "\n   ")}`;
    }),
  ].join("\n");
}
