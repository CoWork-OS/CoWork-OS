/**
 * Messages to the person that they are done with without writing an answer: "s3 is finished" needs
 * to be read, not answered, and an answer would start a paid turn. Kept per film in the window's
 * storage; the messages themselves do not change.
 */
import { useCallback, useSyncExternalStore } from "react";
import type { SettledMessages } from "./crew-model";

const STORAGE_KEY = "cowork.studio.settled-messages.v1";
const MAX_FILMS = 200;
const MAX_IDS = 200;

export const NOTHING_SETTLED: SettledMessages = { upTo: 0, ids: [] };

let films: Map<string, SettledMessages> | null = null;
const listeners = new Set<() => void>();

/** What was stored, without anything that does not look right. Exported for tests. */
export function parseSettled(text: string | null): Map<string, SettledMessages> {
  const parsed = new Map<string, SettledMessages>();
  try {
    const value: unknown = JSON.parse(text ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return parsed;
    for (const [filmId, entry] of Object.entries(value).slice(-MAX_FILMS)) {
      const { upTo, ids } = (entry ?? {}) as Partial<SettledMessages>;
      parsed.set(filmId, {
        upTo: typeof upTo === "number" && Number.isFinite(upTo) ? upTo : 0,
        ids: Array.isArray(ids) ? ids.filter((id) => typeof id === "string").slice(-MAX_IDS) : [],
      });
    }
  } catch {
    // Storage can be damaged: then every message counts again.
  }
  return parsed;
}

function read(): Map<string, SettledMessages> {
  if (films) return films;
  try {
    films = parseSettled(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    // Storage can be off.
    films = new Map();
  }
  return films;
}

function change(filmId: string, next: SettledMessages): void {
  // The film that changed last stands at the end, so the oldest ones are dropped first.
  const known = new Map(read());
  known.delete(filmId);
  known.set(filmId, next);
  films = known;
  try {
    const kept = [...known].slice(-MAX_FILMS);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // It still holds in this window until it closes.
  }
  for (const listener of listeners) listener();
}

export function settleMessage(filmId: string, messageId: string): void {
  const { upTo, ids } = read().get(filmId) ?? NOTHING_SETTLED;
  if (!ids.includes(messageId)) change(filmId, { upTo, ids: [...ids, messageId].slice(-MAX_IDS) });
}

/** Everything up to and with this message. */
export function settleAll(filmId: string, seq: number): void {
  change(filmId, { upTo: seq, ids: [] });
}

const changedElsewhere = (event: StorageEvent) => {
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  films = null;
  for (const listener of listeners) listener();
};

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener("storage", changedElsewhere);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", changedElsewhere);
  };
}

export function useSettledMessages(filmId: string): SettledMessages {
  const get = useCallback(() => read().get(filmId) ?? NOTHING_SETTLED, [filmId]);
  return useSyncExternalStore(subscribe, get, get);
}
