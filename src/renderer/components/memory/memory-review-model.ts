/**
 * Memory Hub "Review": labels and the IPC flows behind the tab's "Recent changes" list (the
 * commitments closed automatically, with undo). Kept free of React so the flows can be
 * tested with a mocked API.
 */
import type {
  MemoryCurationChange,
  MemoryReviewMutationResult,
  MemoryReviewState,
} from "../../../shared/memory-review-types";
import type { SupportedLanguage } from "../../i18n";
import { translate, type CatalogStringKey } from "../../i18n/catalog";

export type MemoryReviewApi = {
  getMemoryReview: (data: { workspaceId: string }) => Promise<MemoryReviewState>;
  undoMemoryChange: (data: {
    workspaceId: string;
    id: string;
  }) => Promise<MemoryReviewMutationResult>;
};

export const MEMORY_REVIEW_METHODS = ["getMemoryReview", "undoMemoryChange"] as const;

export const STATUS_LABELS: Record<string, string> = {
  active: "open",
  superseded: "merged away",
  archived: "closed",
  deleted: "removed",
};

const STATUS_LABEL_KEYS: Record<string, CatalogStringKey> = {
  active: "settings.memory.review.status.open",
  superseded: "settings.memory.review.status.mergedAway",
  archived: "settings.memory.review.status.closed",
  deleted: "settings.memory.review.status.removed",
};

function statusLabel(status: string, language: SupportedLanguage): string {
  const key = STATUS_LABEL_KEYS[status];
  return key ? translate(language, key) : status;
}

export function changeLine(
  item: MemoryCurationChange["items"][number],
  language: SupportedLanguage = "en",
): string {
  const before = item.before
    ? statusLabel(item.before, language)
    : translate(language, "settings.memory.review.status.new");
  const after = statusLabel(item.after, language);
  return before === after ? after : `${before} → ${after}`;
}

export interface ReviewFlowResult {
  state: MemoryReviewState | null;
  notice?: string;
  error?: string;
}

export async function undoChange(
  api: MemoryReviewApi,
  workspaceId: string,
  changeId: string,
  language: SupportedLanguage = "en",
): Promise<ReviewFlowResult> {
  try {
    const result = await api.undoMemoryChange({ workspaceId, id: changeId });
    const state = await api.getMemoryReview({ workspaceId });
    if (!result.success) return { state, error: result.error };
    return {
      state,
      notice: result.message ?? translate(language, "settings.memory.review.undone"),
    };
  } catch (error) {
    return {
      state: null,
      error:
        error instanceof Error
          ? error.message
          : translate(language, "settings.memory.review.undoFailed"),
    };
  }
}
