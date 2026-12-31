import { scorePlaybookRelevance } from "../../memory/playbook-relevance";
import type { SkillProposalRecord } from "./SkillProposalService";

/**
 * When a skill draft is offered on its own (docs/skill-suggestions.md). Pure rules: the service
 * (SkillDraftService.ts) reads the evidence and the earlier drafts and asks here.
 */

/** Similar successful tasks needed, the one that just ended included. */
export const REPEATS_NEEDED = 3;
/** Two tasks did the work the same way when their tools overlap by at least this much. */
export const MIN_TOOL_OVERLAP = 0.5;
export const REPEATED_OFFER_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const DECLINED_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;

/** A successful task as the playbook evidence has it. */
export interface PastSuccess {
  id: string;
  taskId: string;
  title: string;
  request: string;
  toolsUsed: string[];
}

/** What a request was about, as one text to compare. */
export function requestTopic(title: string, request: string): string {
  return `${title}\n${request}`;
}

/**
 * Shared tools divided by all tools of both tasks. Tasks without tools have an unknown
 * approach, so they never count as the same.
 */
export function toolOverlap(left: string[], right: string[]): number {
  const normalize = (tools: string[]) =>
    new Set(tools.map((tool) => tool.trim().toLowerCase()).filter(Boolean));
  const a = normalize(left);
  const b = normalize(right);
  if (a.size === 0 || b.size === 0) return 0;
  const shared = [...a].filter((tool) => b.has(tool)).length;
  return shared / (a.size + b.size - shared);
}

/**
 * Earlier successes that asked for something similar and did it with similar tools, from other
 * tasks the person typed. `isPersonsTask` leaves out scheduled runs, heartbeats, channel
 * messages and sub-agents.
 */
export function similarSuccesses(
  current: PastSuccess,
  others: PastSuccess[],
  isPersonsTask: (taskId: string) => boolean,
): PastSuccess[] {
  const topic = requestTopic(current.title, current.request);
  return others.filter(
    (other) =>
      other.taskId !== current.taskId &&
      toolOverlap(current.toolsUsed, other.toolsUsed) >= MIN_TOOL_OVERLAP &&
      scorePlaybookRelevance(topic, requestTopic(other.title, other.request)).passes &&
      isPersonsTask(other.taskId),
  );
}

export type SkillDraftSkipReason =
  | "drafted_for_this_task"
  | "offered_recently"
  | "declined_recently"
  | "already_waiting"
  | "already_saved";

/** The words of an earlier draft that a new request is compared with. */
function draftTopic(record: SkillProposalRecord): string {
  const { name, description } = record.draftSkill;
  return record.request
    ? `${record.request}\n${name}`
    : `${name}\n${description}\n${record.problemStatement}`;
}

/** Whether earlier drafts of this project rule a new one out, and why. */
export function skipBecauseOfEarlierDrafts(input: {
  taskId: string;
  kind: "repeated" | "corrected";
  topic: string;
  records: SkillProposalRecord[];
  now: number;
}): SkillDraftSkipReason | null {
  // Old automatic drafts that nobody can approve say nothing about what the person wants.
  const records = input.records.filter((record) => record.evidenceStatus !== "unverified");
  if (records.some((record) => record.taskId === input.taskId)) return "drafted_for_this_task";
  if (
    input.kind === "repeated" &&
    records.some(
      (record) =>
        record.reason?.kind === "repeated" &&
        record.createdAt > input.now - REPEATED_OFFER_INTERVAL_MS,
    )
  ) {
    return "offered_recently";
  }
  for (const record of records) {
    const declinedAt = record.rejectedAt ?? record.updatedAt;
    if (record.status === "rejected" && declinedAt <= input.now - DECLINED_COOLDOWN_MS) continue;
    if (!scorePlaybookRelevance(input.topic, draftTopic(record)).passes) continue;
    if (record.status === "rejected") return "declined_recently";
    return record.status === "approved" ? "already_saved" : "already_waiting";
  }
  return null;
}
