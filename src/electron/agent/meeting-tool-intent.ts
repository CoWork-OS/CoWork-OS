/**
 * When the meeting transcript tools are offered: when the task is about meetings or
 * transcripts, or names one of the tools (a "Write notes" request does). They read only
 * transcripts CoWork saved, so they are safe to offer whenever that is the subject.
 */
export const MEETING_ARTIFACT_TOOLS: ReadonlySet<string> = new Set([
  "meeting_artifacts_list",
  "meeting_artifact_get",
]);

// "_" is a word character, so the tool names are matched on their own.
const MEETING_INTENT_PATTERN =
  /\bmeetings?\b|\btranscripts?\b|\bmeeting_artifacts?_(?:get|list)\b/i;

export function hasMeetingArtifactIntent(text: string): boolean {
  return MEETING_INTENT_PATTERN.test(text || "");
}
