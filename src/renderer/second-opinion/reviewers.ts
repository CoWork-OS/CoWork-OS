import { CLAUDE_CODE_MODEL_LABELS, isClaudeCodeReady } from "../../shared/claude-code-runtime";
import { CLAUDE_OPUS_5_6_MODEL, isGpt63Astra } from "../../shared/llm-provider-catalog";
import type { SecondOpinionReviewer } from "../../shared/second-opinion";
import { CLAUDE_CODE_MODELS, type ClaudeCodeModel, type LLMProviderType } from "../../shared/types";

export interface ReviewerGroup {
  type: LLMProviderType | "claude-code";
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

const CLAUDE_CODE_WAIT_MS = 4_000;
const wait = (ms: number) =>
  new Promise<ReviewerGroup[]>((resolve) => window.setTimeout(() => resolve([]), ms));

/** Every connected provider with its models. */
export async function loadReviewers(): Promise<ReviewerGroup[]> {
  const [status, claudeCode] = await Promise.all([
    window.electronAPI.getLLMConfigStatus(),
    // The first check starts the program, which can hang. The other models don't wait for it.
    Promise.race([loadClaudeCode(), wait(CLAUDE_CODE_WAIT_MS)]),
  ]);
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
  return [...groups, ...claudeCode].filter((group) => group.models.length > 0);
}

/** The person's own Claude Code, while it is turned on, installed and signed in. */
async function loadClaudeCode(): Promise<ReviewerGroup[]> {
  try {
    let state = await window.electronAPI.getClaudeCodeState?.();
    if (state?.enabled && !state.status) state = await window.electronAPI.checkClaudeCode?.();
    if (!isClaudeCodeReady(state)) return [];
    return [
      {
        type: "claude-code",
        name: "Your Claude Code",
        models: CLAUDE_CODE_MODELS.map((key) => ({
          key,
          displayName: CLAUDE_CODE_MODEL_LABELS[key],
        })),
      },
    ];
  } catch {
    return [];
  }
}

export const reviewerId = (provider: string, model: string) => `${provider}\n${model}`;

export function findReviewer(
  groups: readonly ReviewerGroup[],
  id: string,
): { group: ReviewerGroup; reviewer: SecondOpinionReviewer } | null {
  for (const group of groups) {
    const model = group.models.find((entry) => reviewerId(group.type, entry.key) === id);
    if (model) {
      const label = model.displayName;
      const reviewer: SecondOpinionReviewer =
        group.type === "claude-code"
          ? { label, runtime: "claude-code", modelKey: model.key as ClaudeCodeModel }
          : { label, providerType: group.type, modelKey: model.key };
      return { group, reviewer };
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
  const others = all.filter(
    ({ group }) => (group.type === "claude-code" ? "anthropic" : group.type) !== session.provider,
  );
  const { key: catalogKey, id, bedrockId, gatewayId } = CLAUDE_OPUS_5_6_MODEL;
  const strong = (key: string) =>
    isGpt63Astra(key) ||
    key === "opus" ||
    [catalogKey, id, bedrockId, gatewayId].some((name) => name === key);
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
