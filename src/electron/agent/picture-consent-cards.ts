import type { PermissionPromptDetails } from "../../shared/types";
import { isVisualAnalysisConsentRequest } from "./visual-consent-policy";

/**
 * The open "send this picture to your model provider?" cards whose "Always allow" would cover a
 * whole workspace, and the sub-agent whose question is being asked on its main task's card. There
 * is one such question at a time: a sub-agent that calls a picture tool meanwhile waits for the
 * answer (ToolRegistry.waitForPictureConsent). It waits only for cards of its own task tree: an
 * unrelated task's card may stay unanswered for hours. Nothing here gives consent: when a card
 * closes, the sub-agent only asks the permission engine again, which knows what the person saved.
 *
 * In memory on purpose. A restart ends both the cards and the waiting sub-agents.
 */
export class PictureConsentCards {
  /** Changes whenever a card opens or closes, so a session can tell that it must look again. */
  version = 0;
  /** Each open card's workspace, and the main task it belongs to when that is known. */
  private readonly cards = new Map<symbol, { workspaceId: string; rootTaskId?: string }>();
  private readonly waits = new Set<{ workspaceId: string; taskId: string; wake: () => void }>();
  /** Main tasks on whose card a sub-agent's question is, or is about to be, shown. */
  private readonly asking = new Set<string>();
  /** When a picture card of a main task's tree was last denied, dismissed or left to lapse. */
  private readonly declinedAt = new Map<string, number>();
  /**
   * How long a picture question has held up each task: the sub-agent that asks or waits, and every
   * task above it.
   */
  private readonly heldUp = new Map<string, { calls: number; since: number; total: number }>();
  /** Tasks whose own tool call waits for a sub-agent to finish, with the number of such calls. */
  private readonly agentWaits = new Map<string, number>();

  /** Notes a card that is about to be shown. Call the result once its answer has been saved. */
  open(
    workspaceId: string | undefined,
    getRootTaskId: () => string | undefined,
    approvalType: string,
    details: unknown,
  ): () => void {
    if (!workspaceId || !coversWorkspacePictures(approvalType, details)) return () => {};
    const card = Symbol();
    this.cards.set(card, { workspaceId, rootTaskId: getRootTaskId() });
    this.version += 1;
    return () => {
      if (!this.cards.delete(card)) return;
      this.version += 1;
      // Every wait in the workspace, whatever it waits for: "Always allow" covers them all.
      for (const wait of this.waits) if (wait.workspaceId === workspaceId) wait.wake();
    };
  }

  /**
   * Takes the turn to ask on the main task's card. Undefined while another sub-agent has it;
   * otherwise call the result when the question is over. Nothing may be awaited between the last
   * look at hasOpen and this call.
   */
  takeTurn(rootTaskId: string): (() => void) | undefined {
    if (this.asking.has(rootTaskId)) return undefined;
    this.asking.add(rootTaskId);
    this.version += 1;
    return () => {
      if (!this.asking.delete(rootTaskId)) return;
      this.version += 1;
      for (const wait of this.waits) wait.wake();
    };
  }

  /**
   * The person said no. The sub-agents the main task has now ask no further picture question; one
   * started later, for new work, may.
   */
  noteDeclined(rootTaskId: string | undefined): void {
    if (!rootTaskId) return;
    this.declinedAt.set(rootTaskId, Date.now());
    this.version += 1;
  }

  wasDeclined(rootTaskId: string, subAgentCreatedAt: number | undefined): boolean {
    const declinedAt = this.declinedAt.get(rootTaskId);
    return declinedAt !== undefined && (subAgentCreatedAt ?? 0) <= declinedAt;
  }

  /** Whether a card of this task tree is open in the workspace. Never for an unknown tree. */
  hasOpen(workspaceId: string, rootTaskId: string | undefined): boolean {
    if (!rootTaskId) return false;
    if (this.asking.has(rootTaskId)) return true;
    return [...this.cards.values()].some(
      (card) => card.workspaceId === workspaceId && card.rootTaskId === rootTaskId,
    );
  }

  /** Notes that a sub-agent's question holds up these tasks. Call the result when it is over. */
  holdUp(taskIds: string[]): () => void {
    for (const id of taskIds) {
      const entry = this.heldUp.get(id) ?? { calls: 0, since: 0, total: 0 };
      if (entry.calls++ === 0) entry.since = Date.now();
      this.heldUp.set(id, entry);
    }
    return () => {
      for (const id of taskIds) {
        const entry = this.heldUp.get(id);
        if (entry && --entry.calls === 0) entry.total += Date.now() - entry.since;
      }
    };
  }

  /** The time so far that a question of this task, or of one below it, was open or waited for. */
  heldUpMs(taskId: string): number {
    const entry = this.heldUp.get(taskId);
    return entry ? entry.total + (entry.calls > 0 ? Date.now() - entry.since : 0) : 0;
  }

  /** Notes that a call of this task waits for a sub-agent. Call the result when it is over. */
  waitForAgent(taskId: string): () => void {
    this.agentWaits.set(taskId, (this.agentWaits.get(taskId) ?? 0) + 1);
    return () => {
      const left = (this.agentWaits.get(taskId) ?? 1) - 1;
      if (left > 0) this.agentWaits.set(taskId, left);
      else this.agentWaits.delete(taskId);
    };
  }

  /** Whether the task waits for an answer: on a card, or for a sub-agent that a question holds up. */
  isWaiting(taskId: string): boolean {
    if (this.agentWaits.has(taskId) && (this.heldUp.get(taskId)?.calls ?? 0) > 0) return true;
    return [...this.waits].some((wait) => wait.taskId === taskId);
  }

  /** Resolves when any card of the workspace closes, or when the signal aborts. */
  async waitForClose(workspaceId: string, taskId: string, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    let wake = () => {};
    const woken = new Promise<void>((resolve) => (wake = resolve));
    const wait = { workspaceId, taskId, wake };
    this.waits.add(wait);
    signal.addEventListener("abort", wake, { once: true });
    try {
      await woken;
    } finally {
      this.waits.delete(wait);
      signal.removeEventListener("abort", wake);
    }
  }
}

/** A picture card that offers "Always allow" for the workspace, not only for its own file. */
function coversWorkspacePictures(approvalType: string, details: unknown): boolean {
  const { tool, permissionPrompt } = (details ?? {}) as {
    tool?: string;
    permissionPrompt?: PermissionPromptDetails;
  };
  return (
    isVisualAnalysisConsentRequest(tool, approvalType) &&
    Boolean(
      permissionPrompt?.suggestedActions?.some(
        (option) => option.action === "allow_workspace" && option.scopes?.length,
      ),
    )
  );
}

/** Told to the model when the answer did not cover the sub-agent. */
export const NO_PICTURE_CONSENT_MESSAGE =
  "This tool is not available: there is no saved permission to send pictures to the model provider. " +
  "Do not call it again. Finish what you can without looking at the picture, and say plainly what you could not check.";

/**
 * A timer that does not count the time spent waiting for a picture card. `waitedMs` is the total
 * so far, including a wait that is still going on. Returns the function that stops the timer.
 */
export function startTimerWithoutWaits(
  onElapsed: () => void,
  delayMs: number,
  waitedMs: () => number,
): () => void {
  const startedAt = Date.now();
  const waitedBefore = waitedMs();
  let timer = setTimeout(check, delayMs);
  function check() {
    const waited = waitedMs() - waitedBefore;
    const remaining = delayMs + waited - (Date.now() - startedAt);
    // Without a wait the timer fires when it is due, as a plain one does.
    if (waited <= 0 || remaining <= 0) onElapsed();
    else timer = setTimeout(check, Math.max(remaining, 1_000));
  }
  return () => clearTimeout(timer);
}
