/**
 * Memory Hub "Sources" and "Health": labels, explanations and formatting for the two
 * tabs. Kept free of React so it can be tested on its own.
 */
import type {
  MemoryHealthCheck,
  MemoryHealthReport,
  MemorySourcesReport,
} from "../../../shared/memory-health-types";
import type { MemoryHubSource } from "../../../shared/memory-hub-types";
import { translate, type CatalogStringKey } from "../../i18n/catalog";
import type { SupportedLanguage } from "../../i18n/index";

export type MemoryHealthApi = {
  getMemorySources: (data: { workspaceId: string }) => Promise<MemorySourcesReport>;
  getMemoryHealth: (data: { workspaceId: string }) => Promise<MemoryHealthReport>;
};

export const MEMORY_SOURCES_METHODS = ["getMemorySources"] as const;
export const MEMORY_HEALTH_METHODS = ["getMemoryHealth"] as const;

/** What each `memory_items.source` means, in plain language. */
export const SOURCE_EXPLANATIONS: Record<MemoryHubSource, string> = {
  user_stated: "Facts you told CoWork directly: in a task, in the Memory Hub or in a kit file.",
  user_confirmed: "Facts CoWork proposed and you accepted.",
  curated: "Facts the agent curated into the workspace memory files.",
  inferred: "Facts CoWork inferred from your work. Dreaming may merge or archive them.",
  import: "Facts about you from a ChatGPT export or a pasted memory export.",
  third_party: "Text from messages other people sent you, kept per contact.",
  system: "Recorded by CoWork itself rather than learned from you.",
};

const SOURCE_EXPLANATION_KEYS: Record<MemoryHubSource, CatalogStringKey> = {
  user_stated: "settings.memory.sourceExplanation.user_stated",
  user_confirmed: "settings.memory.sourceExplanation.user_confirmed",
  curated: "settings.memory.sourceExplanation.curated",
  inferred: "settings.memory.sourceExplanation.inferred",
  import: "settings.memory.sourceExplanation.import",
  third_party: "settings.memory.sourceExplanation.third_party",
  system: "settings.memory.sourceExplanation.system",
};

export function sourceExplanation(
  source: MemoryHubSource,
  language: SupportedLanguage = "en",
): string {
  if (language === "en") return SOURCE_EXPLANATIONS[source];
  const key = SOURCE_EXPLANATION_KEYS[source];
  return key ? translate(language, key) : (SOURCE_EXPLANATIONS[source] ?? "");
}

/** The producers behind `source_ref.store`. Unknown stores are shown by name. */
export const STORE_LABELS: Record<string, { label: string; explanation: string }> = {
  memory_hub: { label: "Memory Hub", explanation: "Added or edited by you in this Hub." },
  kit_file: {
    label: "Kit files",
    explanation: "Written back from your edits to .cowork/USER.md or MEMORY.md.",
  },
  agent_tool: {
    label: "Agent memory tool",
    explanation: "Saved by the agent during a task (memory_remember).",
  },
  core_candidate: {
    label: "Task traces",
    explanation: "Distilled from what happened in tasks (core memory candidates).",
  },
  dreaming: {
    label: "Dreaming",
    explanation: "Learned by Dreaming from outcomes that recur across tasks.",
  },
  import: { label: "Imports", explanation: "From a ChatGPT export or a pasted memory export." },
  mailbox: { label: "Mailbox", explanation: "Taken from messages other people sent you." },
  awareness: { label: "Awareness", explanation: "Inferred by ambient awareness." },
  adaptive_style: {
    label: "Adaptive style",
    explanation: "Adapted from how you respond to answers.",
  },
  personality: { label: "Personality", explanation: "Your name from the personality settings." },
  user_profile: {
    label: "Profile (migrated)",
    explanation: "Profile facts moved over from the former profile store.",
  },
  relationship: {
    label: "Relationship (migrated)",
    explanation: "Moved over from the former relationship memory.",
  },
  curated: {
    label: "Curated (migrated)",
    explanation: "Moved over from the former curated memory entries.",
  },
  "(none)": { label: "Unknown", explanation: "No producer was recorded." },
};

const STORE_KEYS: Record<string, { label: CatalogStringKey; explanation: CatalogStringKey }> = {
  memory_hub: {
    label: "settings.memory.store.memory_hub.label",
    explanation: "settings.memory.store.memory_hub.explanation",
  },
  kit_file: {
    label: "settings.memory.store.kit_file.label",
    explanation: "settings.memory.store.kit_file.explanation",
  },
  agent_tool: {
    label: "settings.memory.store.agent_tool.label",
    explanation: "settings.memory.store.agent_tool.explanation",
  },
  core_candidate: {
    label: "settings.memory.store.core_candidate.label",
    explanation: "settings.memory.store.core_candidate.explanation",
  },
  dreaming: {
    label: "settings.memory.store.dreaming.label",
    explanation: "settings.memory.store.dreaming.explanation",
  },
  import: {
    label: "settings.memory.store.import.label",
    explanation: "settings.memory.store.import.explanation",
  },
  mailbox: {
    label: "settings.memory.store.mailbox.label",
    explanation: "settings.memory.store.mailbox.explanation",
  },
  awareness: {
    label: "settings.memory.store.awareness.label",
    explanation: "settings.memory.store.awareness.explanation",
  },
  adaptive_style: {
    label: "settings.memory.store.adaptive_style.label",
    explanation: "settings.memory.store.adaptive_style.explanation",
  },
  personality: {
    label: "settings.memory.store.personality.label",
    explanation: "settings.memory.store.personality.explanation",
  },
  user_profile: {
    label: "settings.memory.store.user_profile.label",
    explanation: "settings.memory.store.user_profile.explanation",
  },
  relationship: {
    label: "settings.memory.store.relationship.label",
    explanation: "settings.memory.store.relationship.explanation",
  },
  curated: {
    label: "settings.memory.store.curated.label",
    explanation: "settings.memory.store.curated.explanation",
  },
  "(none)": {
    label: "settings.memory.store.none.label",
    explanation: "settings.memory.store.none.explanation",
  },
};

export function storeLabel(
  store: string,
  language: SupportedLanguage = "en",
): { label: string; explanation: string } {
  const known = Object.prototype.hasOwnProperty.call(STORE_LABELS, store)
    ? STORE_LABELS[store]
    : undefined;
  if (language === "en") return known ?? { label: store, explanation: "" };
  const keys = Object.prototype.hasOwnProperty.call(STORE_KEYS, store)
    ? STORE_KEYS[store]
    : undefined;
  if (!keys) return { label: store, explanation: "" };
  return {
    label: translate(language, keys.label),
    explanation: translate(language, keys.explanation),
  };
}

/** What a capture origin of the archive means. */
export const ORIGIN_LABELS: Record<string, string> = {
  task: "Task outcomes",
  heartbeat: "Heartbeat",
  tool: "Agent notes",
  chronicle: "Screen context (Chronicle)",
  playbook: "Playbook",
  proactive: "Suggestions",
  import: "Imports",
  system: "System",
  unknown: "Not classified",
};

const ORIGIN_KEYS: Record<string, CatalogStringKey> = {
  task: "settings.memory.origin.task",
  heartbeat: "settings.memory.origin.heartbeat",
  tool: "settings.memory.origin.tool",
  chronicle: "settings.memory.origin.chronicle",
  playbook: "settings.memory.origin.playbook",
  proactive: "settings.memory.origin.proactive",
  import: "settings.memory.origin.import",
  system: "settings.memory.origin.system",
  unknown: "settings.memory.origin.unknown",
};

export function originLabel(origin: string, language: SupportedLanguage = "en"): string {
  const known = Object.prototype.hasOwnProperty.call(ORIGIN_LABELS, origin)
    ? ORIGIN_LABELS[origin]
    : origin;
  if (language === "en") return known;
  const key = Object.prototype.hasOwnProperty.call(ORIGIN_KEYS, origin)
    ? ORIGIN_KEYS[origin]
    : undefined;
  return key ? translate(language, key) : origin;
}

export const HEALTH_STATUS_LABELS: Record<MemoryHealthCheck["status"], string> = {
  pass: "PASS",
  warn: "WARN",
  skip: "SKIP",
  info: "INFO",
};

const HEALTH_STATUS_KEYS: Record<MemoryHealthCheck["status"], CatalogStringKey> = {
  pass: "settings.memory.health.status.pass",
  warn: "settings.memory.health.status.warn",
  skip: "settings.memory.health.status.skip",
  info: "settings.memory.health.status.info",
};

export function healthStatusLabel(
  status: MemoryHealthCheck["status"],
  language: SupportedLanguage = "en",
): string {
  if (language === "en") return HEALTH_STATUS_LABELS[status];
  return translate(language, HEALTH_STATUS_KEYS[status]);
}

export function healthStatusTone(
  status: MemoryHealthCheck["status"],
): "success" | "warning" | "neutral" {
  if (status === "pass") return "success";
  if (status === "warn") return "warning";
  return "neutral";
}

function formatNumber(
  value: number,
  unit: MemoryHealthCheck["unit"],
  language: SupportedLanguage,
): string {
  switch (unit) {
    case "ratio":
      return `${(value * 100).toFixed(1)}%`;
    case "mib":
      return `${value.toLocaleString(language)} MiB`;
    case "tokens":
      return `${value.toLocaleString(language)} tokens`;
    case "bytes":
      return value >= 1024
        ? `${(value / 1024).toFixed(1)} KB`
        : `${value.toLocaleString(language)} B`;
    default:
      return value.toLocaleString(language);
  }
}

/** The value column of a check ("-" when unavailable). */
export function formatHealthValue(
  check: MemoryHealthCheck,
  language: SupportedLanguage = "en",
): string {
  if (check.value === null) return "-";
  return formatNumber(check.value, check.unit, language);
}

/** The threshold column, e.g. "at most 5.0%"; empty for informational rows. */
export function formatHealthThreshold(
  check: MemoryHealthCheck,
  language: SupportedLanguage = "en",
): string {
  if (check.threshold === undefined || !check.op) return "";
  const unit = check.unit === "tokens" ? "count" : check.unit;
  const value = formatNumber(check.threshold, unit, language);
  const template =
    check.op === "<="
      ? translate(language, "settings.memory.health.threshold.atMost", { value })
      : translate(language, "settings.memory.health.threshold.atLeast", { value });
  return template;
}

export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
