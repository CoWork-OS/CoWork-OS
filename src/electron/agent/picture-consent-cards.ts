import type { PermissionPromptDetails } from "../../shared/types";
import { isVisualAnalysisConsentRequest } from "./visual-consent-policy";

/**
 * The open "send this picture to your model provider?" cards whose "Always allow" would cover a
 * whole workspace. A sub-agent has no card of its own, so one that calls a picture tool while such
 * a card is open waits for the answer (ToolRegistry.waitForPictureConsent). Nothing here gives
 * consent: when a card closes, the sub-agent only asks the permission engine again, which knows
 * what the person saved.
 *
 * In memory on purpose. A restart ends both the cards and the waiting sub-agents.
 */
export class PictureConsentCards {
  /** Changes whenever a card opens or closes, so a session can tell that it must look again. */
  version = 0;
  /** The workspace of each open card. */
  private readonly cards = new Map<symbol, string>();
  private readonly waits = new Set<{ workspaceId: string; taskId: string; wake: () => void }>();

  /** Notes a card that is about to be shown. Call the result once its answer has been saved. */
  open(workspaceId: string | undefined, approvalType: string, details: unknown): () => void {
    if (!workspaceId || !coversWorkspacePictures(approvalType, details)) return () => {};
    const card = Symbol();
    this.cards.set(card, workspaceId);
    this.version += 1;
    return () => {
      if (!this.cards.delete(card)) return;
      this.version += 1;
      // Also those that began to wait before this card opened: its answer may cover them.
      for (const wait of this.waits) if (wait.workspaceId === workspaceId) wait.wake();
    };
  }

  hasOpen(workspaceId: string): boolean {
    return [...this.cards.values()].includes(workspaceId);
  }

  isWaiting(taskId: string): boolean {
    return [...this.waits].some((wait) => wait.taskId === taskId);
  }

  /** Resolves when a card of the workspace closes, or when the signal aborts. */
  async waitForClose(workspaceId: string, taskId: string, signal: AbortSignal): Promise<void> {
    if (!this.hasOpen(workspaceId) || signal.aborted) return;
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
