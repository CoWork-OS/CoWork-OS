import { detectsCorrection, detectsCorrectionAfterAnswer } from "./correction-detection";
import type { LLMMessage } from "./llm/types";
import type { SkillDraftOpportunity } from "./skills/SkillDraftService";

/**
 * What the executor remembers for skill drafts (skills/SkillDraftService.ts): the words the
 * person typed in this session, and whether they corrected the agent in the turn under way.
 */

const MESSAGES_KEPT = 20;
const TOOL_CALLS_KEPT = 60;
const TOOL_ERRORS_KEPT = 12;

/** A finished turn, taken when it completes. */
export type SkillDraftTurn = Pick<
  SkillDraftOpportunity,
  "correction" | "messages" | "steps" | "toolCalls" | "toolErrors" | "usedSkill"
> & { runId: string | undefined };

export class TypedMessageLog {
  private messages: string[] = [];
  private correction?: string;
  /** Whether the agent answered in this session before the turn under way. */
  private answered = false;

  /**
   * A message that opens a turn. `typed` is empty for one the person did not type. A reply that
   * continues a paused turn keeps the correction made earlier in it.
   *
   * The task's own prompt doesn't come here, so a new turn follows an answer, also in a session
   * that was opened again after a restart. (The exception is a first message that is edited and
   * run again: a wish in it can cost one model request.) A reply to a paused turn answers the
   * agent's question ("No, the blue one"), so only clear corrections count in it.
   */
  startTurn(typed: string, options: { continues: boolean }): void {
    if (!options.continues) {
      this.correction = undefined;
      this.answered = true;
    }
    this.record(typed, !options.continues);
  }

  /** A message the person typed while the turn was running. */
  add(typed: string): void {
    this.record(typed, this.answered);
  }

  private record(typed: string, followsAnswer: boolean): void {
    const text = typed.trim();
    if (!text) return;
    // A message that is sent again after a turn limit counts once.
    if (this.messages.at(-1) !== text) this.messages.push(text);
    if (this.messages.length > MESSAGES_KEPT) this.messages.shift();
    // A wish typed later in the turn does not replace the correction it already has.
    const wishCounts = followsAnswer && !this.correction;
    if (detectsCorrection(text) || (wishCounts && detectsCorrectionAfterAnswer(text))) {
      this.correction = text;
    }
  }

  /** The turn's correction, if it had one, and everything else the person typed. Once per turn. */
  takeTurn(): { correction?: string; messages: string[] } {
    const { correction } = this;
    this.correction = undefined;
    return {
      ...(correction ? { correction } : {}),
      messages: this.messages.filter((message) => message !== correction),
    };
  }
}

/** The tool calls and tool errors of a conversation, newest last. Results are left out. */
export function toolWork(history: LLMMessage[]): {
  toolCalls: Array<{ tool: string; input: unknown }>;
  toolErrors: string[];
} {
  const toolCalls: Array<{ tool: string; input: unknown }> = [];
  const toolErrors: string[] = [];
  const toolNames = new Map<string, string>();
  for (const message of history) {
    if (!Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (block.type === "tool_use") {
        toolCalls.push({ tool: block.name, input: block.input });
        toolNames.set(block.id, block.name);
      } else if (block.type === "tool_result" && block.is_error) {
        toolErrors.push(
          `${toolNames.get(block.tool_use_id) ?? "tool"}: ${errorLine(String(block.content))}`,
        );
      }
    }
  }
  return {
    toolCalls: toolCalls.slice(-TOOL_CALLS_KEPT),
    toolErrors: toolErrors.slice(-TOOL_ERRORS_KEPT),
  };
}

/** The first line of an error. Tools answer with JSON that has it under `error`. */
function errorLine(content: string): string {
  let text = content;
  try {
    const parsed = JSON.parse(content) as { error?: unknown; message?: unknown } | null;
    const message = parsed?.error ?? parsed?.message;
    if (typeof message === "string") text = message;
  } catch {
    // Plain text.
  }
  return text.trim().split("\n", 1)[0].slice(0, 300);
}
