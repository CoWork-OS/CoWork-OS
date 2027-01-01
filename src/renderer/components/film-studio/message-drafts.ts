/**
 * What is typed into the message boxes and not sent yet, and whom each box writes to. It lives
 * as long as the window, outside the boxes: a box can be closed while its message is on its way.
 */
import { useCallback, useSyncExternalStore } from "react";
import type { StudioMessage } from "../../../shared/studio";
import type { Receivers } from "./crew-model";
import { releasePictures, type DraftPicture } from "./message-pictures";

export interface MessageDraftText {
  body: string;
  /** Null until the person chooses or starts to write: then whom the last message went to. */
  to: Receivers | null;
  /** The person chose `to` with the buttons, so names in the text take nobody out of it. */
  chosen?: boolean;
  pictures?: DraftPicture[];
  shotId?: string;
  answers?: Pick<StudioMessage, "id" | "body">;
}

export interface MessageBox {
  draft: MessageDraftText;
  sending: boolean;
  error: string | null;
}

export const NO_DRAFT: MessageDraftText = { body: "", to: null };
const EMPTY_BOX: MessageBox = { draft: NO_DRAFT, sending: false, error: null };

type Sent = { ok: true } | { ok: false; error: string };

export class MessageBoxes {
  private readonly boxes = new Map<string, MessageBox>();
  private readonly receivers = new Map<string, Receivers>();
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get(key: string): MessageBox {
    return this.boxes.get(key) ?? EMPTY_BOX;
  }

  change(key: string, change: (draft: MessageDraftText) => MessageDraftText): void {
    const box = this.get(key);
    this.put(key, { ...box, draft: change(box.draft) });
  }

  clearError(key: string): void {
    if (this.get(key).error) this.fail(key, null);
  }

  /** Says under the box what went wrong. */
  fail(key: string, error: string | null): void {
    this.put(key, { ...this.get(key), error });
  }

  /** Whom this box wrote to last. Messages sent from elsewhere do not change it. */
  lastReceivers(key: string): Receivers | undefined {
    return this.receivers.get(key);
  }

  remember(key: string, receivers: Receivers): void {
    this.receivers.set(key, receivers);
  }

  /** Answers whether it was sent. A message that is still on its way is not sent again. */
  async send(key: string, request: () => Promise<Sent>, to?: Receivers): Promise<boolean> {
    if (this.get(key).sending) return false;
    const { draft } = this.get(key);
    this.put(key, { draft, sending: true, error: null });
    const answer = await request().catch((error: unknown): Sent => ({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }));
    const now = this.get(key).draft;
    if (!answer.ok) {
      // A reply or a crew card can retarget the box while the text is read-only. A retry of
      // the same text must still address the original recipients, reply and shot.
      this.put(key, {
        draft: now.body === draft.body ? draft : now,
        sending: false,
        error: answer.error,
      });
      return false;
    }
    // Subscribers read the default recipients as soon as the sent draft disappears.
    if (to) this.remember(key, to);
    releasePictures(draft.pictures);
    const left =
      now === draft
        ? NO_DRAFT
        : { ...now, body: now.body === draft.body ? "" : now.body, pictures: undefined };
    this.put(key, { draft: left, sending: false, error: null });
    return true;
  }

  private put(key: string, box: MessageBox): void {
    if (box.draft === NO_DRAFT && !box.sending && !box.error) this.boxes.delete(key);
    else this.boxes.set(key, box);
    for (const listener of this.listeners) listener();
  }
}

export const messageBoxes = new MessageBoxes();

export function useMessageBox(key: string): MessageBox {
  const read = useCallback(() => messageBoxes.get(key), [key]);
  return useSyncExternalStore(messageBoxes.subscribe, read, read);
}
