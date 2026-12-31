import { randomUUID } from "node:crypto";
import type {
  VisualCheckDetail,
  VisualCheckScreen,
  VisualCheckSummary,
} from "../../shared/visual-checks";
import {
  DELETE_SECURE_SETTINGS,
  type SecureSettingsRepository,
} from "../database/SecureSettingsRepository";
import type { PreviewCheckout } from "./preview-checkout";

export interface SavedVisualCheck extends Omit<VisualCheckDetail, "status" | "currentRevision"> {
  /** Kept private. Only a source registered by the host has a content key. */
  contentKey: string;
  sourceId: string;
}

type CheckHistory = { entries: SavedVisualCheck[] };
const MAX_CHECKS = 8;
const key = (taskId: string) => `visual-checks:${taskId}` as const;

/** Evidence from a historical attempt stays visible without claiming it still applies. */
export function summarizeVisualCheck(
  entry: SavedVisualCheck,
  current?: PreviewCheckout,
): VisualCheckSummary {
  const applies = Boolean(
    entry.contentKey &&
    current &&
    current.taskId === entry.taskId &&
    current.branch === entry.branch &&
    current.head === entry.head &&
    current.contentKey === entry.contentKey,
  );
  return {
    id: entry.id,
    taskId: entry.taskId,
    branch: entry.branch,
    head: entry.head,
    gesture: entry.gesture,
    expected: entry.expected,
    route: entry.route,
    createdAt: entry.createdAt,
    revision: entry.revision,
    ...(applies && current ? { currentRevision: current.revision } : {}),
    status: !entry.contentKey ? "unverified" : !applies ? "stale" : (entry.verdict ?? "pending"),
    ...(entry.verdict ? { verdict: entry.verdict, reviewedAt: entry.reviewedAt } : {}),
  };
}

export function visualCheckDetail(
  entry: SavedVisualCheck,
  current?: PreviewCheckout,
): VisualCheckDetail {
  return { ...summarizeVisualCheck(entry, current), start: entry.start, result: entry.result };
}

/** Bounded encrypted storage per task. No screenshots in task events, the Git tree, or list results. */
export class VisualCheckStore {
  constructor(
    private readonly settings: Pick<SecureSettingsRepository, "loadWithStatus" | "update">,
  ) {}

  history(taskId: string): SavedVisualCheck[] {
    const row = this.settings.loadWithStatus<CheckHistory>(key(taskId), { recordBaseline: false });
    if (row.status === "not_found") return [];
    if (row.status !== "success" || !row.data || !Array.isArray(row.data.entries)) {
      throw new Error("Could not read the encrypted visual checks on this computer.");
    }
    return row.data.entries.filter((entry) => entry.taskId === taskId);
  }

  get(taskId: string, id: string): SavedVisualCheck {
    const entry = this.history(taskId).find((item) => item.id === id);
    if (!entry) throw new Error("This check is no longer available.");
    return entry;
  }

  save(
    data: Omit<SavedVisualCheck, "id" | "createdAt" | "verdict" | "reviewedAt" | "result">,
  ): SavedVisualCheck {
    const entry = { ...data, id: randomUUID(), createdAt: Date.now() };
    this.settings.update<CheckHistory>(key(data.taskId), (current) => {
      const entries = current?.entries ?? [];
      if (entries.length >= MAX_CHECKS) {
        throw new Error("This task has eight saved checks. Remove an old check to make room.");
      }
      return { entries: [entry, ...entries] };
    });
    return entry;
  }

  review(
    taskId: string,
    id: string,
    verdict: "passed" | "failed",
    result: VisualCheckScreen,
    current: PreviewCheckout,
    sourceId: string,
  ): SavedVisualCheck {
    const update = this.settings.update<CheckHistory>(key(taskId), (history) => {
      const entry = history?.entries.find((row) => row.taskId === taskId && row.id === id);
      if (
        !history ||
        !entry ||
        !sourceId ||
        entry.sourceId !== sourceId ||
        summarizeVisualCheck(entry, current).status !== "pending"
      ) {
        throw new Error("This check needs a new starting screen on the current preview.");
      }
      const reviewed = { ...entry, verdict, reviewedAt: Date.now(), result };
      return { entries: history.entries.map((row) => (row.id === id ? reviewed : row)) };
    });
    const saved = update.value?.entries.find((entry) => entry.id === id);
    if (!saved) throw new Error("The result was not saved. Reopen this check.");
    return saved;
  }

  remove(taskId: string, id: string): void {
    this.settings.update<CheckHistory>(key(taskId), (history) => {
      if (!history) return undefined;
      const entries = history.entries.filter((entry) => entry.id !== id);
      return entries.length ? { entries } : DELETE_SECURE_SETTINGS;
    });
  }
}
