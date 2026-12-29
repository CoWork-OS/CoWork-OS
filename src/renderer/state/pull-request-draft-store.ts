import { useCallback, useRef, useSyncExternalStore } from "react";
import type { PatchSide, ReviewEvent } from "../../shared/pull-request-review";

/** A line comment that hasn't been sent. */
export interface DraftComment {
  id: string;
  path: string;
  side: PatchSide;
  line: number;
  /** What the line said, to find it again after a newer commit. */
  quote: string;
  body: string;
  /** Goes with the next review. False while it is being written. */
  added: boolean;
  /** The text before the current change. */
  saved?: string;
}

/** Everything the person wrote about one pull request and hasn't sent. */
export interface PullRequestDraft {
  comments: readonly DraftComment[];
  text: string;
  event: ReviewEvent;
  /** Unsent replies, by thread. */
  replies: Readonly<Record<string, string>>;
}

export const NO_DRAFT: PullRequestDraft = { comments: [], text: "", event: "COMMENT", replies: {} };

/** One entry per pull request, so a broken one costs nothing else. */
export const DRAFT_KEY_PREFIX = "cowork:pull-request-draft:v1:";
/** Pull requests whose drafts are kept. The one changed longest ago goes first. */
export const MAX_KEPT_DRAFTS = 40;
const SAVE_DELAY_MS = 250;

type Entry = Record<string, unknown>;
const isText = (value: unknown): value is string => typeof value === "string";

function readComment(value: unknown): DraftComment[] {
  const item = (value && typeof value === "object" ? value : {}) as Entry;
  const { id, path, side, line, quote, body, saved } = item;
  if (!isText(id) || !isText(path) || !isText(body) || !Number.isSafeInteger(line)) return [];
  // A box that was opened and left empty is not worth bringing back.
  if (!body.trim() && !isText(saved)) return [];
  return [
    {
      id,
      path,
      side: side === "LEFT" ? "LEFT" : "RIGHT",
      line: line as number,
      quote: isText(quote) ? quote : "",
      body,
      added: item.added === true && !!body.trim(),
      ...(isText(saved) ? { saved } : {}),
    },
  ];
}

/** What a stored entry holds, as far as it can be read. */
export function readStoredDraft(json: string | null): PullRequestDraft {
  if (!json) return NO_DRAFT;
  try {
    const stored = JSON.parse(json) as Entry | null;
    if (!stored || typeof stored !== "object") return NO_DRAFT;
    const { comments, text, event, replies } = stored;
    return {
      comments: Array.isArray(comments) ? comments.flatMap(readComment) : [],
      text: isText(text) ? text : "",
      event: event === "APPROVE" || event === "REQUEST_CHANGES" ? event : "COMMENT",
      replies: Object.fromEntries(
        Object.entries((replies && typeof replies === "object" ? replies : {}) as Entry).filter(
          (reply): reply is [string, string] => isText(reply[1]) && reply[1] !== "",
        ),
      ),
    };
  } catch {
    return NO_DRAFT;
  }
}

const isEmpty = (draft: PullRequestDraft) =>
  !draft.text &&
  Object.keys(draft.replies).length === 0 &&
  draft.comments.every((comment) => !comment.body.trim() && comment.saved === undefined);

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/** Keeps what was typed in memory at once, and on this computer a moment later. */
export class PullRequestDraftStore {
  private readonly drafts = new Map<string, PullRequestDraft>();
  private readonly waiting = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** False once this computer took no more, for example because its room is used up. */
  stored = true;

  constructor(
    private readonly storage: () => DraftStorage | undefined,
    private readonly now: () => number = Date.now,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get(pullRequest: string): PullRequestDraft {
    const key = pullRequest.toLowerCase();
    let draft = this.drafts.get(key);
    if (!draft) {
      draft = NO_DRAFT;
      try {
        draft = readStoredDraft(this.storage()?.getItem(DRAFT_KEY_PREFIX + key) ?? null);
      } catch {
        // Without storage the drafts live as long as the window.
      }
      this.drafts.set(key, draft);
    }
    return draft;
  }

  update(pullRequest: string, change: (draft: PullRequestDraft) => PullRequestDraft): void {
    const key = pullRequest.toLowerCase();
    const before = this.get(key);
    const draft = change(before);
    if (draft === before) return;
    this.drafts.set(key, draft);
    this.waiting.add(key);
    this.timer ??= setTimeout(() => this.flush(), SAVE_DELAY_MS);
    this.publish();
  }

  /** Changes one comment, or removes it when `change` gives nothing back. */
  updateComment(
    pullRequest: string,
    id: string,
    change: (comment: DraftComment) => DraftComment | null,
  ): void {
    this.update(pullRequest, (draft) => ({
      ...draft,
      comments: draft.comments.flatMap((comment) => {
        const next = comment.id === id ? change(comment) : comment;
        return next ? [next] : [];
      }),
    }));
  }

  setReply(pullRequest: string, threadId: string, text: string): void {
    this.update(pullRequest, (draft) => {
      const { [threadId]: _, ...replies } = draft.replies;
      return { ...draft, replies: text ? { ...replies, [threadId]: text } : replies };
    });
  }

  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.waiting.size) return;
    let stored = true;
    for (const key of [...this.waiting]) {
      try {
        const storage = this.storage();
        if (!storage) throw new Error("No storage");
        const draft = this.get(key);
        if (isEmpty(draft)) storage.removeItem(DRAFT_KEY_PREFIX + key);
        else {
          storage.setItem(
            DRAFT_KEY_PREFIX + key,
            JSON.stringify({ ...draft, updatedAt: this.now() }),
          );
          this.dropOldest(storage, key);
        }
        this.waiting.delete(key);
      } catch {
        // Tried again with the next change. The text stays on screen.
        stored = false;
      }
    }
    if (stored !== this.stored) {
      this.stored = stored;
      this.publish();
    }
  }

  private dropOldest(storage: DraftStorage, current: string): void {
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(
      (key): key is string => !!key?.startsWith(DRAFT_KEY_PREFIX),
    );
    if (keys.length <= MAX_KEPT_DRAFTS) return;
    const age = (key: string) => {
      try {
        return Number((JSON.parse(storage.getItem(key) ?? "") as Entry).updatedAt) || 0;
      } catch {
        return 0;
      }
    };
    const oldest = keys
      .filter((key) => key !== DRAFT_KEY_PREFIX + current)
      .sort((a, b) => age(a) - age(b));
    for (const key of oldest.slice(0, keys.length - MAX_KEPT_DRAFTS)) storage.removeItem(key);
  }

  private publish(): void {
    for (const listener of this.listeners) listener();
  }
}

export const pullRequestDrafts = new PullRequestDraftStore(() =>
  typeof window === "undefined" ? undefined : window.localStorage,
);
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  // The window can close before the short wait is over.
  window.addEventListener("pagehide", () => pullRequestDrafts.flush());
  window.addEventListener("beforeunload", () => pullRequestDrafts.flush());
}

/** One value of a draft. `select` returns a text, number or something the draft holds as it is. */
export function useDraft<T>(pullRequest: string, select: (draft: PullRequestDraft) => T): T {
  const read = useRef(select);
  read.current = select;
  return useSyncExternalStore(
    pullRequestDrafts.subscribe,
    useCallback(() => read.current(pullRequestDrafts.get(pullRequest)), [pullRequest]),
  );
}

export const useDraftsStored = (): boolean =>
  useSyncExternalStore(pullRequestDrafts.subscribe, () => pullRequestDrafts.stored);

/** A draft without its text, and whether it has one. */
export type PlacedDraft = Omit<DraftComment, "body" | "saved"> & { empty?: boolean };

/** The line comments, as a list that stays the same while the person types in one of them. */
export function useDraftComments(pullRequest: string): readonly PlacedDraft[] {
  const shape = useDraft(pullRequest, (draft) =>
    JSON.stringify(
      draft.comments.map(({ id, path, side, line, quote, added, body }) => ({
        id,
        path,
        side,
        line,
        quote,
        added,
        ...(body.trim() ? {} : { empty: true }),
      })),
    ),
  );
  const last = useRef<{ shape: string; list: readonly PlacedDraft[] }>({ shape: "[]", list: [] });
  if (last.current.shape !== shape)
    last.current = { shape, list: JSON.parse(shape) as PlacedDraft[] };
  return last.current.list;
}
