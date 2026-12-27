/**
 * Memory Hub "What CoWork knows": grouping, labels and the IPC flows behind the tab.
 * Kept free of React so the flows can be tested with a mocked API.
 */
import type {
  MemoryHubAddableKind,
  MemoryHubItem,
  MemoryHubKind,
  MemoryHubListRequest,
  MemoryHubListResult,
  MemoryHubMutationResult,
  MemoryHubSource,
  MemoryHubWhy,
} from "../../../shared/memory-hub-types";
import type { SupportedLanguage } from "../../i18n";
import { translate, type CatalogStringKey } from "../../i18n/catalog";

export type MemoryKnowledgeApi = {
  listMemoryItems: (data: MemoryHubListRequest) => Promise<MemoryHubListResult>;
  addMemoryItem: (data: {
    workspaceId: string;
    content: string;
    kind: MemoryHubAddableKind;
    scope: "global" | "workspace";
    pinned?: boolean;
  }) => Promise<MemoryHubMutationResult>;
  updateMemoryItem: (data: {
    workspaceId: string;
    id: string;
    content: string;
  }) => Promise<MemoryHubMutationResult>;
  setMemoryItemPinned: (data: {
    workspaceId: string;
    id: string;
    pinned: boolean;
  }) => Promise<MemoryHubMutationResult>;
  deleteMemoryItem: (data: { workspaceId: string; id: string }) => Promise<MemoryHubMutationResult>;
  getMemoryItemWhy: (data: { workspaceId: string; id: string }) => Promise<MemoryHubWhy>;
  clearGlobalMemoryItems: (data: {
    workspaceId: string;
    confirm: true;
  }) => Promise<{ success: boolean; deleted: number }>;
};

export const MEMORY_KNOWLEDGE_PAGE_SIZE = 100;

export interface KnowledgeGroup {
  id: string;
  title: string;
  kinds: MemoryHubKind[];
  items: MemoryHubItem[];
}

const GROUPS: Array<{
  id: string;
  titleKey: CatalogStringKey;
  kinds: MemoryHubKind[];
}> = [
  { id: "identity", titleKey: "settings.memory.group.identity", kinds: ["identity"] },
  { id: "preferences", titleKey: "settings.memory.group.preferences", kinds: ["preference"] },
  { id: "rules", titleKey: "settings.memory.group.rules", kinds: ["rule"] },
  { id: "project_facts", titleKey: "settings.memory.group.projectFacts", kinds: ["project_fact"] },
  { id: "commitments", titleKey: "settings.memory.group.commitments", kinds: ["commitment"] },
  { id: "corrections", titleKey: "settings.memory.group.corrections", kinds: ["correction"] },
  {
    id: "decisions",
    titleKey: "settings.memory.group.decisions",
    kinds: ["decision", "insight", "outcome"],
  },
];

export const KIND_LABEL_KEYS: Record<MemoryHubKind, CatalogStringKey> = {
  identity: "settings.memory.kind.identity",
  preference: "settings.memory.kind.preference",
  rule: "settings.memory.kind.rule",
  project_fact: "settings.memory.kind.projectFact",
  commitment: "settings.memory.kind.commitment",
  correction: "settings.memory.kind.correction",
  decision: "settings.memory.kind.decision",
  insight: "settings.memory.kind.insight",
  outcome: "settings.memory.kind.outcome",
};

export const KIND_LABELS: Record<MemoryHubKind, string> = {
  identity: "Identity",
  preference: "Preference",
  rule: "Rule",
  project_fact: "Project fact",
  commitment: "Commitment",
  correction: "Correction",
  decision: "Decision",
  insight: "Insight",
  outcome: "Outcome",
};

export const SOURCE_LABEL_KEYS: Record<MemoryHubSource, CatalogStringKey> = {
  user_stated: "settings.memory.source.userStated",
  user_confirmed: "settings.memory.source.userConfirmed",
  curated: "settings.memory.source.curated",
  inferred: "settings.memory.source.inferred",
  third_party: "settings.memory.source.thirdParty",
  import: "settings.memory.source.import",
  system: "settings.memory.source.system",
};

export const SOURCE_LABELS: Record<MemoryHubSource, string> = {
  user_stated: "You said",
  user_confirmed: "You confirmed",
  curated: "Curated",
  inferred: "Inferred",
  third_party: "Third-party",
  import: "Imported",
  system: "Inferred",
};

export type SourceTone = "success" | "neutral" | "warning";

export function sourceTone(source: MemoryHubSource): SourceTone {
  if (source === "user_stated" || source === "user_confirmed") return "success";
  if (source === "third_party") return "warning";
  return "neutral";
}

export function scopeLabel(
  item: Pick<MemoryHubItem, "scope">,
  language: SupportedLanguage = "en",
): string {
  switch (item.scope) {
    case "global":
      return translate(language, "settings.memory.scope.global");
    case "workspace":
      return translate(language, "settings.memory.scope.workspace");
    case "contact":
      return translate(language, "settings.memory.scope.contact");
    case "task":
      return translate(language, "settings.memory.scope.task");
    default:
      return item.scope;
  }
}

/** Text written by or about other people (mail, contacts): kept apart from facts about you. */
export function isFromOtherPeople(item: Pick<MemoryHubItem, "scope" | "source">): boolean {
  return item.scope === "contact" || item.source === "third_party";
}

export function groupKnowledge(
  items: MemoryHubItem[],
  language: SupportedLanguage = "en",
): {
  groups: KnowledgeGroup[];
  fromOthers: MemoryHubItem[];
} {
  const fromOthers: MemoryHubItem[] = [];
  const groups = GROUPS.map((group) => ({
    id: group.id,
    title: translate(language, group.titleKey),
    kinds: group.kinds,
    items: [] as MemoryHubItem[],
  }));
  for (const item of items) {
    if (isFromOtherPeople(item)) {
      fromOthers.push(item);
      continue;
    }
    const group =
      groups.find((entry) => entry.kinds.includes(item.kind)) ?? groups[groups.length - 1];
    group.items.push(item);
  }
  return { groups: groups.filter((group) => group.items.length > 0), fromOthers };
}

export function formatRelative(
  timestamp: number | null | undefined,
  now = Date.now(),
  language: SupportedLanguage = "en",
): string {
  if (!timestamp) return translate(language, "settings.memory.relative.never");
  const minutes = Math.floor(Math.max(0, now - timestamp) / 60_000);
  if (minutes < 1) return translate(language, "settings.memory.relative.justNow");
  if (minutes < 60) {
    return translate(language, "settings.memory.relative.minutesAgo", { count: minutes });
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return translate(language, "settings.memory.relative.hoursAgo", { count: hours });
  }
  const days = Math.floor(hours / 24);
  if (days < 60) {
    return translate(language, "settings.memory.relative.daysAgo", { count: days });
  }
  return new Date(timestamp).toLocaleDateString(language);
}

export function formatPercent(value: number): string {
  return `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export interface KnowledgeFlowResult {
  items: MemoryHubItem[];
  error?: string;
  notice?: string;
  cancelled?: boolean;
}

/** Edit: the new revision replaces the edited item in place. */
export async function editKnowledgeItem(
  api: MemoryKnowledgeApi,
  workspaceId: string,
  items: MemoryHubItem[],
  id: string,
  content: string,
  language: SupportedLanguage = "en",
): Promise<KnowledgeFlowResult> {
  const text = content.trim();
  if (!text)
    return { items, error: translate(language, "settings.memory.knowledge.flow.emptyError") };
  try {
    const result = await api.updateMemoryItem({ workspaceId, id, content: text });
    if (!result.success) return { items, error: result.error };
    const next = result.item;
    const notice = translate(language, "settings.memory.knowledge.flow.updated");
    if (!next) return { items: items.filter((item) => item.id !== id), notice };
    const withoutDuplicate = items.filter((item) => item.id === id || item.id !== next.id);
    return {
      items: withoutDuplicate.map((item) => (item.id === id ? next : item)),
      notice,
    };
  } catch (error) {
    return {
      items,
      error: errorMessage(
        error,
        translate(language, "settings.memory.knowledge.flow.updateFailed"),
      ),
    };
  }
}

export async function toggleKnowledgePin(
  api: MemoryKnowledgeApi,
  workspaceId: string,
  items: MemoryHubItem[],
  item: MemoryHubItem,
  language: SupportedLanguage = "en",
): Promise<KnowledgeFlowResult> {
  try {
    const result = await api.setMemoryItemPinned({
      workspaceId,
      id: item.id,
      pinned: !item.pinned,
    });
    if (!result.success) return { items, error: result.error };
    const updated = result.item ?? { ...item, pinned: !item.pinned };
    return {
      items: items.map((entry) => (entry.id === item.id ? updated : entry)),
      notice: translate(
        language,
        updated.pinned
          ? "settings.memory.knowledge.flow.pinned"
          : "settings.memory.knowledge.flow.unpinned",
      ),
    };
  } catch (error) {
    return {
      items,
      error: errorMessage(error, translate(language, "settings.memory.knowledge.flow.pinFailed")),
    };
  }
}

export async function deleteKnowledgeItem(
  api: MemoryKnowledgeApi,
  workspaceId: string,
  items: MemoryHubItem[],
  item: MemoryHubItem,
  confirm: (message: string) => boolean,
  language: SupportedLanguage = "en",
): Promise<KnowledgeFlowResult> {
  if (!confirm(translate(language, "settings.memory.knowledge.flow.deleteConfirm"))) {
    return { items, cancelled: true };
  }
  try {
    const result = await api.deleteMemoryItem({ workspaceId, id: item.id });
    if (!result.success) return { items, error: result.error };
    return {
      items: items.filter((entry) => entry.id !== item.id),
      notice: translate(language, "settings.memory.knowledge.flow.forgotten"),
    };
  } catch (error) {
    return {
      items,
      error: errorMessage(
        error,
        translate(language, "settings.memory.knowledge.flow.forgetFailed"),
      ),
    };
  }
}

export async function addKnowledgeItem(
  api: MemoryKnowledgeApi,
  workspaceId: string,
  items: MemoryHubItem[],
  draft: { content: string; kind: MemoryHubAddableKind; scope: "global" | "workspace" },
  language: SupportedLanguage = "en",
): Promise<KnowledgeFlowResult> {
  const content = draft.content.trim();
  if (!content) {
    return { items, error: translate(language, "settings.memory.knowledge.flow.typeWhat") };
  }
  try {
    const result = await api.addMemoryItem({ workspaceId, ...draft, content });
    if (!result.success) return { items, error: result.error };
    const added = result.item;
    const notice = translate(
      language,
      result.action === "reinforced"
        ? "settings.memory.knowledge.flow.alreadyKnew"
        : "settings.memory.knowledge.flow.added",
    );
    if (!added) {
      // Saved as a line in the memory folder (the tab reloads the folder).
      if (!result.ref) return { items };
      return { items, notice };
    }
    return {
      items: [added, ...items.filter((item) => item.id !== added.id)],
      notice,
    };
  } catch (error) {
    return {
      items,
      error: errorMessage(error, translate(language, "settings.memory.knowledge.flow.addFailed")),
    };
  }
}

export async function clearGlobalKnowledge(
  api: MemoryKnowledgeApi,
  workspaceId: string,
  items: MemoryHubItem[],
  confirm: (message: string) => boolean,
  language: SupportedLanguage = "en",
): Promise<KnowledgeFlowResult> {
  const count = items.filter((item) => item.scope === "global").length;
  const message = count
    ? translate(language, "settings.memory.knowledge.flow.clearConfirmShown", { count })
    : translate(language, "settings.memory.knowledge.flow.clearConfirm");
  if (!confirm(message)) {
    return { items, cancelled: true };
  }
  try {
    const result = await api.clearGlobalMemoryItems({ workspaceId, confirm: true });
    const notice =
      result.deleted === 1
        ? translate(language, "settings.memory.knowledge.flow.clearedOne", {
            count: result.deleted,
          })
        : translate(language, "settings.memory.knowledge.flow.clearedMany", {
            count: result.deleted,
          });
    return {
      items: items.filter((item) => item.scope !== "global"),
      notice,
    };
  } catch (error) {
    return {
      items,
      error: errorMessage(error, translate(language, "settings.memory.knowledge.flow.clearFailed")),
    };
  }
}

const PURGE_LABEL_KEYS: Record<string, CatalogStringKey> = {
  memories: "settings.memory.purge.memories",
  curatedEntries: "settings.memory.purge.curatedEntries",
  durableContext: "settings.memory.purge.durableContext",
  knowledgeGraph: "settings.memory.purge.knowledgeGraph",
  transcripts: "settings.memory.purge.transcripts",
  topicFiles: "settings.memory.purge.topicFiles",
  dailySummaries: "settings.memory.purge.dailySummaries",
  chronicleObservations: "settings.memory.purge.chronicleObservations",
  dreaming: "settings.memory.purge.dreaming",
  coreMemoryCandidates: "settings.memory.purge.coreMemoryCandidates",
  playbookEvidence: "settings.memory.purge.playbookEvidence",
  playbookEntries: "settings.memory.purge.playbookEntries",
  suggestions: "settings.memory.purge.suggestions",
  memoryItems: "settings.memory.purge.memoryItems",
  pendingMemoryWrites: "settings.memory.purge.pendingMemoryWrites",
};

/** Per-store counts from Clear All Memories, largest first, zero counts left out. */
export function describePurgeCounts(
  counts: Record<string, number> | undefined,
  language: SupportedLanguage = "en",
): string[] {
  if (!counts) return [];
  return Object.entries(counts)
    .filter(([, value]) => typeof value === "number" && value > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([key, value]) => {
      const labelKey = PURGE_LABEL_KEYS[key];
      const label = labelKey ? translate(language, labelKey) : key;
      return `${value} ${label}`;
    });
}
