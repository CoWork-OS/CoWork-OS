/**
 * Texts that are typed where they stand and not saved yet, by field. They live outside the fields,
 * so that a text whose save failed is still there after the person looked at something else.
 *
 * One save of a field runs at a time. What was typed and left meanwhile is sent after it, and a
 * text is forgotten only once exactly that text was saved.
 */
import { useCallback, useSyncExternalStore } from "react";

export interface UnsavedText {
  text: string;
  saving: boolean;
  /** The last try failed. */
  failed: boolean;
}

export type SaveText = (text: string) => Promise<boolean>;

export class UnsavedTexts {
  private readonly entries = new Map<string, UnsavedText>();
  /** Fields that were left again while their save was running, with the newest way to save. */
  private readonly again = new Map<string, SaveText>();
  private readonly running = new Set<string>();
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get(key: string): UnsavedText | undefined {
    return this.entries.get(key);
  }

  /** Wait through any follow-up saves. Failed or still-edited text is not ready to send. */
  settled(key: string): Promise<boolean> {
    if (!this.entries.get(key)?.saving) return Promise.resolve(!this.entries.has(key));
    return new Promise((resolve) => {
      const stop = this.subscribe(() => {
        const entry = this.entries.get(key);
        if (entry?.saving) return;
        stop();
        resolve(!entry);
      });
    });
  }

  /** Null forgets what was typed; a save that is running goes on. */
  type(key: string, text: string | null): void {
    if (text === null) {
      this.again.delete(key);
      this.put(key, null);
    } else {
      this.put(key, { text, saving: this.running.has(key), failed: false });
    }
  }

  /** The field was left. `saved` is the text it had before. */
  async leave(key: string, saved: string, save: SaveText): Promise<void> {
    const entry = this.entries.get(key);
    if (!entry) return;
    if (this.running.has(key)) {
      this.again.set(key, save);
      return;
    }
    if (entry.text.trim() === saved.trim()) {
      this.put(key, null);
      return;
    }
    this.running.add(key);
    let next: SaveText | undefined = save;
    while (next) {
      const text = this.entries.get(key)?.text;
      if (text === undefined) break;
      this.put(key, { text, saving: true, failed: false });
      const done = await next(text.trim()).catch(() => false);
      next = this.again.get(key);
      this.again.delete(key);
      const now = this.entries.get(key);
      if (!now) break;
      if (done && now.text.trim() === text.trim()) {
        this.put(key, null);
        break;
      }
      // Still being typed, or it failed and nobody asked for another try.
      if (!next) this.put(key, { text: now.text, saving: false, failed: !done });
    }
    this.running.delete(key);
  }

  private put(key: string, entry: UnsavedText | null): void {
    if (entry) this.entries.set(key, entry);
    else if (!this.entries.delete(key)) return;
    for (const listener of this.listeners) listener();
  }
}

/** For fields with a name of their own, such as `shot-notes:<id>`. As long as the window lives. */
export const unsavedTexts = new UnsavedTexts();

export function useUnsavedText(texts: UnsavedTexts, key: string): UnsavedText | undefined {
  const read = useCallback(() => texts.get(key), [key, texts]);
  return useSyncExternalStore(texts.subscribe, read, read);
}
