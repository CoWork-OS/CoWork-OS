import { CLAUDE_OPUS_5_6_MODEL, isGpt63Astra } from "../../shared/llm-provider-catalog";
import type { SecondOpinionReviewer } from "../../shared/second-opinion";
import type { LLMProviderType } from "../../shared/types";

export interface ReviewerGroup {
  type: LLMProviderType;
  /** The provider's name: the company or program the content goes to. */
  name: string;
  models: { key: string; displayName: string }[];
}

/** What the reviewed session runs on. */
export interface SessionModel {
  provider: string;
  model: string;
}

const REMEMBERED_KEY = "cowork:second-opinion-reviewer";

/** Every connected provider with its models. */
export async function loadReviewers(): Promise<ReviewerGroup[]> {
  const status = await window.electronAPI.getLLMConfigStatus();
  const groups = await Promise.all(
    status.providers
      .filter((provider) => provider.configured)
      .map(async ({ type, name }) => ({
        type,
        name,
        models: (await window.electronAPI.getProviderModels(type).catch(() => [])).map(
          ({ key, displayName }) => ({ key, displayName: displayName || key }),
        ),
      })),
  );
  return groups.filter((group) => group.models.length > 0);
}

export const reviewerId = (provider: string, model: string) => `${provider}\n${model}`;

export function findReviewer(
  groups: readonly ReviewerGroup[],
  id: string,
): { group: ReviewerGroup; reviewer: SecondOpinionReviewer } | null {
  for (const group of groups) {
    const model = group.models.find((entry) => reviewerId(group.type, entry.key) === id);
    if (model) {
      return {
        group,
        reviewer: { label: model.displayName, providerType: group.type, modelKey: model.key },
      };
    }
  }
  return null;
}

/**
 * The reviewer to start with: the last one picked, otherwise a strong model of another company
 * than the session's own, since that one has other blind spots.
 */
export function suggestReviewer(
  groups: readonly ReviewerGroup[],
  session: SessionModel,
  remembered: string | null,
): string | null {
  const all = groups.flatMap((group) =>
    group.models.map((model) => ({ group, key: model.key, id: reviewerId(group.type, model.key) })),
  );
  if (remembered && all.some((entry) => entry.id === remembered)) return remembered;
  const others = all.filter((entry) => entry.group.type !== session.provider);
  const { key: catalogKey, id, bedrockId, gatewayId } = CLAUDE_OPUS_5_6_MODEL;
  const strong = (key: string) =>
    isGpt63Astra(key) || [catalogKey, id, bedrockId, gatewayId].some((name) => name === key);
  const pick =
    others.find((entry) => strong(entry.key)) ??
    others[0] ??
    all.find((entry) => entry.key !== session.model) ??
    all[0];
  return pick?.id ?? null;
}

export function readRememberedReviewer(): string | null {
  try {
    return window.localStorage.getItem(REMEMBERED_KEY);
  } catch {
    return null;
  }
}

export function rememberReviewer(id: string): void {
  try {
    window.localStorage.setItem(REMEMBERED_KEY, id);
  } catch {
    // Storage can be unavailable; the pick still holds for this review.
  }
}
