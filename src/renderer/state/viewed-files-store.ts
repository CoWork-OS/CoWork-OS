import { useCallback, useSyncExternalStore } from "react";

/** What a file looked like when the person ticked it, for each way its changes are shown. */
export type ViewedFiles = Readonly<Record<string, Readonly<Record<string, string>>>>;
/** "changed": it was ticked, and is different now. */
export type ViewedState = "viewed" | "changed" | undefined;

export const VIEWED_KEY_PREFIX = "cowork:viewed-files:v1:";
/** Reviews whose ticks are kept. The one ticked longest ago goes first. */
export const MAX_KEPT_REVIEWS = 60;
const NONE: ViewedFiles = {};
const DEFAULT_VIEW = "changes";

type Entry = Record<string, unknown>;
const isEntry = (value: unknown): value is Entry =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** A short text that differs when the changed lines or the lines around them do. */
export function patchMark(patch: string, ...more: string[]): string {
  const lines = patch
    // Only a committed new file has this line, and only what precedes another file a blank one.
    .replace(/^new file mode 100644\n/, "")
    .replace(/\n+$/, "")
    // Where a block starts moves with every edit above it, and says nothing about the block.
    .replace(/^@@ .*$/gm, "@@");
  const text = [...more, lines].join("\n");
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length.toString(36)}-${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}

/** The same changes count as viewed wherever they are shown, such as pending and then committed. */
export function viewedState(
  files: ViewedFiles,
  path: string,
  mark: string,
  view = DEFAULT_VIEW,
): ViewedState {
  const marks = Object.hasOwn(files, path) ? files[path] : undefined;
  if (!marks) return undefined;
  if (Object.values(marks).includes(mark)) return "viewed";
  return Object.hasOwn(marks, view) ? "changed" : undefined;
}

function readStored(json: string | null): ViewedFiles {
  if (!json) return NONE;
  try {
    const stored: unknown = JSON.parse(json);
    if (!isEntry(stored) || !isEntry(stored.files)) return NONE;
    return Object.fromEntries(
      Object.entries(stored.files).flatMap(([path, marks]) => {
        if (!isEntry(marks)) return [];
        const kept = Object.entries(marks).filter(
          (item): item is [string, string] => typeof item[1] === "string",
        );
        return kept.length ? [[path, Object.fromEntries(kept)]] : [];
      }),
    );
  } catch {
    return NONE;
  }
}

type ViewedStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/** Which changed files the person has gone through. Kept on this computer, never sent. */
export class ViewedFilesStore {
  private readonly reviews = new Map<string, ViewedFiles>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly storage: () => ViewedStorage | undefined,
    private readonly now: () => number = Date.now,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get(review: string): ViewedFiles {
    let files = this.reviews.get(review);
    if (!files) {
      files = NONE;
      try {
        files = readStored(this.storage()?.getItem(VIEWED_KEY_PREFIX + review) ?? null);
      } catch {
        // Without storage the ticks live as long as the window.
      }
      this.reviews.set(review, files);
    }
    return files;
  }

  /** Ticks a file as it is now, or without a mark takes its tick away. */
  set(review: string, path: string, mark: string | undefined, view = DEFAULT_VIEW): void {
    const { [path]: marks, ...others } = this.get(review);
    const files: ViewedFiles =
      mark === undefined ? others : { ...others, [path]: { ...marks, [view]: mark } };
    this.reviews.set(review, files);
    try {
      const storage = this.storage();
      if (storage) this.save(storage, review, files);
    } catch {
      // The tick stays for as long as the window is open.
    }
    this.publish();
  }

  /** Another window changed what is stored. Without a key, all of it was cleared. */
  reread(key: string | null): void {
    if (key === null) this.reviews.clear();
    else if (key.startsWith(VIEWED_KEY_PREFIX))
      this.reviews.delete(key.slice(VIEWED_KEY_PREFIX.length));
    else return;
    this.publish();
  }

  private save(storage: ViewedStorage, review: string, files: ViewedFiles): void {
    const key = VIEWED_KEY_PREFIX + review;
    if (Object.keys(files).length === 0) return storage.removeItem(key);
    storage.setItem(key, JSON.stringify({ updatedAt: this.now(), files }));
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(
      (item): item is string => !!item?.startsWith(VIEWED_KEY_PREFIX),
    );
    if (keys.length <= MAX_KEPT_REVIEWS) return;
    const age = (item: string) => {
      try {
        return Number((JSON.parse(storage.getItem(item) ?? "") as Entry).updatedAt) || 0;
      } catch {
        return 0;
      }
    };
    const oldest = keys
      .filter((item) => item !== key)
      .map((item) => ({ item, at: age(item) }))
      .sort((a, b) => a.at - b.at);
    for (const { item } of oldest.slice(0, keys.length - MAX_KEPT_REVIEWS))
      storage.removeItem(item);
  }

  private publish(): void {
    for (const listener of this.listeners) listener();
  }
}

export const viewedFiles = new ViewedFilesStore(() =>
  typeof window === "undefined" ? undefined : window.localStorage,
);
if (typeof window !== "undefined" && typeof window.addEventListener === "function")
  window.addEventListener("storage", (event) => viewedFiles.reread(event.key));

export function useViewedFiles(review: string): ViewedFiles {
  const read = useCallback(() => viewedFiles.get(review), [review]);
  return useSyncExternalStore(viewedFiles.subscribe, read, read);
}
