/**
 * Dreams over the memory folder as the Memory Hub shows them (docs/memory-repo-phase2-design.md
 * §7): the preload methods, and the text of the Dreaming row's hints and last-dream line and
 * the "Dream now" result. Pure functions, tested directly.
 */
import type {
  MemoryRepoDreamActionResult,
  MemoryRepoDreamNowResult,
  MemoryRepoDreamPart,
  MemoryRepoDreamSummary,
  MemoryRepoDreamsReport,
} from "../../../shared/memory-repo-types";
import type { SupportedLanguage } from "../../i18n";
import { translate, type CatalogStringKey } from "../../i18n/catalog";
import { formatRelative } from "./memory-knowledge-model";

/** The preload methods of the dream review surface (injected in tests). */
export type MemoryRepoDreamsApi = {
  getMemoryRepoDreams: () => Promise<MemoryRepoDreamsReport>;
  getMemoryRepoDreamDiff: (id: string, part: MemoryRepoDreamPart) => Promise<string>;
  acceptMemoryRepoDream: (id: string) => Promise<MemoryRepoDreamActionResult>;
  rejectMemoryRepoDream: (id: string) => Promise<MemoryRepoDreamActionResult>;
  undoMemoryRepoDream: (id: string) => Promise<MemoryRepoDreamActionResult>;
};

export const MEMORY_REPO_DREAM_METHODS = [
  "getMemoryRepoDreams",
  "getMemoryRepoDreamDiff",
  "acceptMemoryRepoDream",
  "rejectMemoryRepoDream",
  "undoMemoryRepoDream",
] as const;

const SKIP_REASON_KEYS: Record<string, CatalogStringKey> = {
  budget: "settings.memory.dreams.skip.budget",
  unavailable: "settings.memory.dreams.skip.unavailable",
  no_git: "settings.memory.dreams.skip.noGit",
  disabled: "settings.memory.dreams.skip.disabled",
  not_due: "settings.memory.dreams.skip.notDue",
  nothing_new: "settings.memory.dreams.skip.nothingNew",
  busy: "settings.memory.dreams.skip.busy",
  failed: "settings.memory.dreams.skip.failed",
};

export function dreamSkipReason(
  reason: string | undefined,
  language: SupportedLanguage = "en",
): string {
  const key = reason ? SKIP_REASON_KEYS[reason] : undefined;
  if (key) return translate(language, key);
  return reason || translate(language, "settings.memory.dreams.skip.default");
}

/** The hint of the Dreaming row: how often it runs, what it may cost and today's use. */
export function dreamScheduleHint(
  dailyBudget: number,
  report: MemoryRepoDreamsReport | null,
  language: SupportedLanguage = "en",
): string {
  const budget = dailyBudget.toLocaleString(language);
  if (!report) return translate(language, "settings.memory.dreams.scheduleHint", { budget });
  return translate(language, "settings.memory.dreams.scheduleHintUsed", {
    budget,
    used: report.tokensUsedToday.toLocaleString(language),
  });
}

/** The second line of the Dreaming row: it depends on Background upkeep (Advanced). */
export function dreamUpkeepHint(
  backgroundUpkeepOn: boolean,
  language: SupportedLanguage = "en",
): string {
  return translate(
    language,
    backgroundUpkeepOn ? "settings.memory.dreams.upkeepOn" : "settings.memory.dreams.upkeepOff",
  );
}

/** What one dream did, after its time: applied and waiting counts, or why it did nothing. */
export function dreamOutcomeText(
  dream: MemoryRepoDreamSummary,
  language: SupportedLanguage = "en",
): string {
  if (dream.status === "failed") {
    return translate(language, "settings.memory.dreams.outcome.failed", {
      error: dream.error || translate(language, "settings.memory.dreams.unknownError"),
    });
  }
  if (dream.status === "skipped") return dreamSkipReason(dream.skipReason, language);
  const parts = [
    translate(language, "settings.memory.dreams.outcome.applied", { count: dream.autoCount }),
  ];
  if (dream.reviewStatus === "pending") {
    parts.push(
      translate(language, "settings.memory.dreams.outcome.waiting", { count: dream.reviewCount }),
    );
  } else if (dream.reviewCount > 0 && dream.reviewStatus) {
    const status =
      dream.reviewStatus === "stale"
        ? translate(language, "settings.memory.dreams.outcome.stale")
        : dream.reviewStatus;
    parts.push(`${dream.reviewCount} ${status}`);
  }
  if (dream.undone) parts.push(translate(language, "settings.memory.dreams.outcome.undone"));
  return parts.join(", ");
}

/** "Last dream 2h ago: 3 applied, 2 waiting for review", or that none ran yet. */
export function dreamLastLine(
  report: MemoryRepoDreamsReport | null,
  language: SupportedLanguage = "en",
): string {
  const last = report?.dreams[0];
  if (!last) return translate(language, "settings.memory.dreams.noDreamYet");
  return translate(language, "settings.memory.dreams.lastDream", {
    when: formatRelative(last.startedAt, undefined, language),
    outcome: dreamOutcomeText(last, language),
  });
}

/** The message after "Dream now". */
export function dreamNowMessage(
  result: MemoryRepoDreamNowResult,
  language: SupportedLanguage = "en",
): {
  tone: "success" | "error";
  text: string;
} {
  if (result.ran && result.dream) {
    const dream = result.dream;
    let text: string;
    if (dream.autoCount === 0 && dream.reviewCount === 0) {
      text = translate(language, "settings.memory.dreams.nowNothing");
    } else if (dream.autoCount === 1) {
      text = translate(language, "settings.memory.dreams.nowFinishedOne", {
        review: dream.reviewCount,
      });
    } else {
      text = translate(language, "settings.memory.dreams.nowFinishedMany", {
        applied: dream.autoCount,
        review: dream.reviewCount,
      });
    }
    return { tone: "success", text };
  }
  if (result.reason === "failed") {
    return {
      tone: "error",
      text: translate(language, "settings.memory.dreams.nowFailed", {
        error:
          result.error ||
          result.dream?.error ||
          translate(language, "settings.memory.dreams.unknownError"),
      }),
    };
  }
  return {
    tone: "error",
    text: translate(language, "settings.memory.dreams.nowNoneRan", {
      reason: dreamSkipReason(result.reason, language),
    }),
  };
}

/** The CSS modifier of one diff line. */
export function dreamDiffLineKind(line: string): "add" | "del" | "meta" | "context" {
  if (line.startsWith("+++") || line.startsWith("---")) return "meta";
  if (line.startsWith("diff ") || line.startsWith("index ") || line.startsWith("@@")) return "meta";
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "del";
  return "context";
}

/** Pending review proposals and automatic changes, as the Review tab lists them. */
export function splitDreams(report: MemoryRepoDreamsReport | null): {
  pending: MemoryRepoDreamSummary[];
  automatic: MemoryRepoDreamSummary[];
} {
  const dreams = report?.dreams ?? [];
  return {
    pending: dreams.filter((dream) => dream.reviewStatus === "pending"),
    automatic: dreams.filter((dream) => dream.autoCount > 0).slice(0, 10),
  };
}

/** The message of an error from main, without Electron's "Error invoking remote method" prefix. */
export function dreamErrorMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const cleaned = raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, "").trim();
  return cleaned || fallback;
}
