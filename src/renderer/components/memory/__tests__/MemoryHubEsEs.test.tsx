import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MemoryHubItem } from "../../../../shared/memory-hub-types";
import type {
  MemoryRepoEntriesReport,
  MemoryRepoHubEntry,
} from "../../../../shared/memory-repo-types";
import type {
  MemoryCurationChange,
  MemoryReviewState,
} from "../../../../shared/memory-review-types";
import type {
  MemoryRepoDreamSummary,
  MemoryRepoDreamsReport,
} from "../../../../shared/memory-repo-types";
import type { MemorySourcesReport } from "../../../../shared/memory-health-types";
import { changeLanguage, prepareLanguageRestore } from "../../../i18n";
import { translate } from "../../../i18n/catalog";
import { MemoryFolderKnowledge } from "../MemoryFolderKnowledge";
import { MemoryImportButtons, MemoryImportSection } from "../MemoryImportSection";
import { MemoryKnowledgeView, type MemoryKnowledgeViewProps } from "../MemoryKnowledgeTab";
import {
  clearGlobalKnowledge,
  deleteKnowledgeItem,
  describePurgeCounts,
  editKnowledgeItem,
  formatRelative,
  groupKnowledge,
  scopeLabel,
  type MemoryKnowledgeApi,
} from "../memory-knowledge-model";
import { folderFileHint, keepFolderEntry, type MemoryFolderApi } from "../memory-folder-model";
import { changeLine, undoChange, type MemoryReviewApi } from "../memory-review-model";
import { MemoryReviewView, type MemoryReviewViewProps } from "../MemoryReviewTab";
import { MemoryRepoDreamsView, type MemoryRepoDreamsViewProps } from "../MemoryRepoDreamsSection";
import {
  dreamLastLine,
  dreamNowMessage,
  dreamScheduleHint,
  dreamSkipReason,
} from "../memory-repo-dreams-model";
import {
  ChronicleObservationsView,
  ImportedMemoriesView,
  parseImportTag,
} from "../MemorySourcesLists";
import { MemorySourcesView } from "../MemorySourcesTab";

// Server rendering reads the getServerSnapshot branch of useSyncExternalStore, which always
// returns the default language. Point the hook at the live store snapshot instead.
vi.mock("../../../i18n/useLanguage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../i18n/useLanguage")>();
  const { getLanguage: readLanguage } = await import("../../../i18n");
  return {
    ...actual,
    useLanguage: () => readLanguage(),
  };
});

const WS = "ws-1";
const noop = () => {};

afterEach(() => {
  prepareLanguageRestore()(undefined);
  vi.unstubAllGlobals();
});

function item(overrides: Partial<MemoryHubItem>): MemoryHubItem {
  return {
    id: "item",
    workspaceId: null,
    scope: "global",
    scopeRef: null,
    kind: "preference",
    subjectKey: "preference:0000000000000000",
    content: "Prefers concise answers",
    source: "user_stated",
    trust: 1,
    confidence: 1,
    status: "active",
    pinned: false,
    private: false,
    reinforcedCount: 0,
    lastUsedAt: null,
    supersedesId: null,
    taskId: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

const ITEMS: MemoryHubItem[] = [
  item({ id: "name", kind: "identity", content: "Preferred name: Alex", pinned: true }),
  item({ id: "pref", kind: "preference", content: "Prefers concise answers" }),
  item({
    id: "rule",
    kind: "rule",
    scope: "workspace",
    workspaceId: WS,
    source: "curated",
    content: "Never push to main",
  }),
  item({
    id: "dana",
    kind: "commitment",
    scope: "contact",
    scopeRef: "contact-dana",
    source: "third_party",
    private: true,
    content: "Dana asked for the Q3 numbers",
  }),
];

function folderEntry(overrides: Partial<MemoryRepoHubEntry>): MemoryRepoHubEntry {
  return {
    ref: "repo:me.md#L3",
    path: "me.md",
    line: 3,
    text: "Prefers short answers",
    by: "user",
    kind: "preference",
    added: "2026-10-05",
    taskId: null,
    hash: "a".repeat(64),
    source: null,
    ...overrides,
  };
}

const FOLDER: MemoryRepoEntriesReport = {
  available: true,
  writable: true,
  files: [
    {
      path: "me.md",
      title: "About me",
      role: "me",
      entries: [
        folderEntry({}),
        folderEntry({
          ref: "repo:me.md#L4",
          line: 4,
          text: "Prefers TypeScript",
          by: "agent",
          source: "import",
        }),
      ],
    },
  ],
  inbox: {
    path: "inbox.md",
    title: "Inbox",
    role: "inbox",
    entries: [
      folderEntry({
        ref: "repo:inbox.md#L3",
        path: "inbox.md",
        text: "Send reports elsewhere",
        by: "agent",
        kind: null,
        source: "import",
      }),
    ],
  },
};

function knowledgeProps(
  overrides: Partial<MemoryKnowledgeViewProps> = {},
): MemoryKnowledgeViewProps {
  return {
    items: ITEMS,
    total: ITEMS.length,
    hasMore: false,
    loading: false,
    error: null,
    notice: null,
    query: "",
    kindFilter: "",
    sourceFilter: "",
    pinnedOnly: false,
    editing: null,
    why: null,
    busyId: null,
    addDraft: { content: "", kind: "preference", scope: "global" },
    canWrite: true,
    canDelete: true,
    onQueryChange: noop,
    onKindFilterChange: noop,
    onSourceFilterChange: noop,
    onPinnedOnlyChange: noop,
    onAddDraftChange: noop,
    onAdd: noop,
    onStartEdit: noop,
    onEditDraftChange: noop,
    onSaveEdit: noop,
    onCancelEdit: noop,
    onTogglePin: noop,
    onDelete: noop,
    onToggleWhy: noop,
    onClearGlobal: noop,
    onLoadMore: noop,
    onDismissMessage: noop,
    ...overrides,
  };
}

const CHANGE: MemoryCurationChange = {
  id: "log-1",
  op: "expire_commitment",
  origin: "auto",
  summary: "Closed a commitment that was done",
  rationale: "Past due and later activity says it was done",
  items: [
    {
      id: "c1",
      kind: "commitment",
      content: "Send the quarterly report to finance",
      before: "active",
      after: "archived",
    },
  ],
  appliedAt: Date.now() - 60_000,
  undoneAt: null,
  canUndo: true,
};

function reviewProps(overrides: Partial<MemoryReviewViewProps> = {}): MemoryReviewViewProps {
  return {
    state: { recent: [CHANGE] } satisfies MemoryReviewState,
    loading: false,
    error: null,
    notice: null,
    busyId: null,
    canWrite: true,
    onUndo: noop,
    onDismissMessage: noop,
    ...overrides,
  };
}

function dream(overrides: Partial<MemoryRepoDreamSummary> = {}): MemoryRepoDreamSummary {
  return {
    id: "d1",
    trigger: "daily",
    status: "completed",
    startedAt: Date.now() - 3 * 60 * 60_000,
    finishedAt: Date.now() - 3 * 60 * 60_000,
    summary: "Merged duplicate preferences and moved a lesson.",
    tokens: 2000,
    autoCount: 0,
    undone: false,
    canUndo: false,
    reviewCount: 1,
    reviewStatus: "pending",
    rejected: 0,
    operations: [
      {
        decision: "review",
        description: "update MEMORY.md: Prefers short replies",
        reason: "The user corrected this twice",
        why: "it changes MEMORY.md",
      },
    ],
    ...overrides,
  };
}

const REPORT: MemoryRepoDreamsReport = {
  dreams: [
    dream(),
    dream({
      id: "d2",
      autoCount: 2,
      canUndo: true,
      reviewCount: 0,
      reviewStatus: null,
      summary: "Removed a stale entry.",
      operations: [
        { decision: "auto", description: "remove lessons.md: Use npm 8", reason: "outdated" },
        { decision: "auto", description: "merge me.md (2 entries)", reason: "duplicates" },
      ],
    }),
  ],
  tokensUsedToday: 2000,
  dailyBudget: 50_000,
  dreamingEnabled: true,
  folderReady: true,
  pendingReviews: 1,
};

function dreamsProps(
  overrides: Partial<MemoryRepoDreamsViewProps> = {},
): MemoryRepoDreamsViewProps {
  return {
    report: REPORT,
    loading: false,
    error: null,
    notice: null,
    busyId: null,
    diffs: {},
    onToggleDiff: noop,
    onAccept: noop,
    onReject: noop,
    onUndo: noop,
    ...overrides,
  };
}

const SOURCES: MemorySourcesReport = {
  generatedAt: 1,
  workspaceId: WS,
  facts: {
    total: 5,
    bySource: [
      { key: "user_stated", workspace: 2, global: 1, contacts: 0 },
      { key: "third_party", workspace: 0, global: 0, contacts: 1 },
      { key: "system", workspace: 0, global: 1, contacts: 0 },
    ],
    byStore: [
      { key: "memory_hub", workspace: 2, global: 1, contacts: 0 },
      { key: "custom_store", workspace: 0, global: 1, contacts: 0 },
    ],
  },
  archive: {
    total: 7,
    private: 1,
    byType: [{ key: "screen_context", count: 1 }],
    byOrigin: [{ key: "chronicle", count: 1 }],
  },
  imports: { archiveRows: 3, facts: 2 },
  chronicle: { enabled: true, archiveRows: 1 },
  knowledgeGraph: {
    entities: 4,
    edges: 2,
    observations: 1,
    byType: [{ key: "person", count: 4 }],
  },
};

describe("Lote 26A: Memory Hub in Spanish (es-ES)", () => {
  it("renders What CoWork knows in Spanish", async () => {
    await changeLanguage("es-ES");
    const html = renderToStaticMarkup(<MemoryKnowledgeView {...knowledgeProps()} />);
    for (const text of [
      translate("es-ES", "settings.memory.knowledge.searchAria"),
      translate("es-ES", "settings.memory.knowledge.filterKindAria"),
      translate("es-ES", "settings.memory.knowledge.filterSourceAria"),
      translate("es-ES", "settings.memory.knowledge.pinnedOnly"),
      translate("es-ES", "settings.memory.knowledge.addPlaceholder"),
      translate("es-ES", "settings.memory.knowledge.add"),
      translate("es-ES", "settings.memory.knowledge.fromOthers"),
      translate("es-ES", "settings.memory.knowledge.clearGlobal"),
      translate("es-ES", "settings.memory.scope.workspace"),
      translate("es-ES", "settings.memory.scope.contact"),
      translate("es-ES", "settings.memory.source.thirdParty"),
      translate("es-ES", "settings.memory.knowledge.why"),
      translate("es-ES", "settings.memory.knowledge.confidence", { percent: "100%" }),
      translate("es-ES", "settings.memory.knowledge.lastUsed", {
        when: translate("es-ES", "settings.memory.relative.never"),
      }),
    ]) {
      expect(html).toContain(text);
    }
    expect(html).toContain("Lo dijiste tú");
    expect(html).toContain("Curado");
    expect(html).not.toContain('aria-label="Search memories"');
    expect(html).not.toContain(">Pinned only<");
  });

  it("localizes knowledge and folder flows and purge counts", async () => {
    const api = {
      listMemoryItems: vi.fn(),
      addMemoryItem: vi.fn(),
      updateMemoryItem: vi.fn(async () => ({
        success: true,
        item: item({ id: "pref", content: "Prefers detailed answers" }),
      })),
      setMemoryItemPinned: vi.fn(),
      deleteMemoryItem: vi.fn(async () => ({ success: true, item: null })),
      getMemoryItemWhy: vi.fn(),
      clearGlobalMemoryItems: vi.fn(async () => ({ success: true, deleted: 3 })),
    } as unknown as MemoryKnowledgeApi;

    const edited = await editKnowledgeItem(
      api,
      WS,
      ITEMS,
      "pref",
      "Prefers detailed answers",
      "es-ES",
    );
    expect(edited.notice).toBe("Memoria actualizada.");

    const confirm = vi.fn((_message: string) => true);
    const deleted = await deleteKnowledgeItem(api, WS, ITEMS, ITEMS[2], confirm, "es-ES");
    expect(confirm.mock.calls[0][0]).toContain("¿Olvidar esta memoria?");
    expect(deleted.notice).toBe("Memoria olvidada.");

    const cleared = await clearGlobalKnowledge(api, WS, ITEMS, () => true, "es-ES");
    expect(cleared.notice).toBe("Se han borrado 3 memorias globales.");

    const folderApi = {
      getMemoryRepoEntries: vi.fn(async () => FOLDER),
      updateMemoryRepoEntry: vi.fn(),
      removeMemoryRepoEntry: vi.fn(),
      pinMemoryRepoEntry: vi.fn(),
      keepMemoryRepoEntry: vi.fn(async () => ({ ok: true, ref: "repo:lessons.md#L3" })),
    } as unknown as MemoryFolderApi;
    const kept = await keepFolderEntry(
      folderApi,
      WS,
      FOLDER,
      FOLDER.inbox!.entries[0],
      "lessons",
      "es-ES",
    );
    expect(kept.notice).toBe("Conservada en Lecciones.");

    expect(folderFileHint({ role: "bot" }, "es-ES")).toContain("Memoria propia de este bot");
    expect(groupKnowledge(ITEMS, "es-ES").groups.map((group) => group.title)).toEqual([
      "Identidad",
      "Preferencias",
      "Reglas",
    ]);
    expect(scopeLabel({ scope: "workspace" }, "es-ES")).toBe("Este espacio de trabajo");
    expect(formatRelative(Date.now() - 2 * 3600_000, undefined, "es-ES")).toBe("hace 2 h");
    expect(describePurgeCounts({ memories: 12, memoryItems: 3 }, "es-ES")).toEqual([
      "12 memorias archivadas",
      "3 datos (Lo que CoWork sabe)",
    ]);
  });

  it("renders Review and Dreaming in Spanish and localizes their helpers", async () => {
    await changeLanguage("es-ES");
    const review = renderToStaticMarkup(<MemoryReviewView {...reviewProps()} />);
    for (const text of [
      "Compromisos cerrados",
      "Compromiso",
      "abierto → cerrado",
      "Deshacer",
      translate("es-ES", "settings.memory.review.closedHint"),
    ]) {
      expect(review).toContain(text);
    }

    const dreams = renderToStaticMarkup(<MemoryRepoDreamsView {...dreamsProps()} />);
    for (const text of [
      "Carpeta de memoria",
      "1 cambio para revisar",
      "2 cambios aplicados",
      "Cambios recientes de Dreaming",
      "Mostrar el diff",
      "Aceptar",
      "Rechazar",
      "Motivo:",
      "Necesita tu revisión:",
      translate("es-ES", "settings.memory.dreams.hint"),
    ]) {
      expect(dreams).toContain(text);
    }
    expect(dreams).toContain("Necesita tu revisión:</strong> it changes MEMORY.md");

    const compacted = renderToStaticMarkup(
      <MemoryRepoDreamsView
        {...dreamsProps({
          report: {
            ...REPORT,
            dreams: [
              dream({
                id: "d3",
                autoCount: 1,
                canUndo: false,
                reviewCount: 0,
                reviewStatus: null,
                historyNote: "history compacted",
                operations: [{ decision: "auto", description: "remove me.md: old" }],
              }),
            ],
          },
        })}
      />,
    );
    expect(compacted).toContain("No se puede deshacer: history compacted");

    expect(changeLine(CHANGE.items[0], "es-ES")).toBe("abierto → cerrado");
    expect(dreamSkipReason("budget", "es-ES")).toContain("presupuesto de tokens");
    expect(dreamScheduleHint(20_000, null, "es-ES")).toContain("tokens/día");
    expect(dreamLastLine(null, "es-ES")).toBe("Aún no hay ejecuciones de Dreaming.");
    const now = dreamNowMessage(
      { ran: true, dream: dream({ autoCount: 3, reviewCount: 2, reviewStatus: "pending" }) },
      "es-ES",
    );
    expect(now.text).toContain("Dreaming finalizado: 3 cambios aplicados");

    const reviewApi = {
      getMemoryReview: vi.fn(async () => ({ recent: [] })),
      undoMemoryChange: vi.fn(async () => ({ success: true })),
    } as unknown as MemoryReviewApi;
    expect((await undoChange(reviewApi, WS, "log-1", "es-ES")).notice).toBe("Deshecho.");
  });

  it("renders Sources, imported memories and Chronicle observations in Spanish", async () => {
    await changeLanguage("es-ES");
    const sources = renderToStaticMarkup(
      <MemorySourcesView
        report={SOURCES}
        loading={false}
        error={null}
        onRefresh={noop}
        onShowSource={noop}
      />,
    );
    for (const text of [
      "Datos por fuente",
      "Datos por productor",
      "Lo dijiste tú",
      "De terceros",
      "Mostrar",
      "Memory Hub",
      "custom_store",
      "Contexto de pantalla (Chronicle)",
      "3 entradas de archivo, 2 datos",
      "Activado, 1 entradas privadas de archivo",
      "4 entidades, 2 relaciones, 1 observaciones",
      "Actualizar",
      translate("es-ES", "settings.memory.sources.hint"),
    ]) {
      expect(sources).toContain(text);
    }
    expect(sources).not.toContain(">Show<");
    expect(sources).not.toContain(">Refresh<");

    const imported = renderToStaticMarkup(
      <ImportedMemoriesView
        stats={{ count: 2, totalTokens: 900 }}
        expanded
        items={[
          {
            id: "m1",
            content: '[Imported from ChatGPT - "Trip plans"]\nBook the train',
            tokens: 400,
            createdAt: 1,
          },
          {
            id: "m2",
            content: "[cowork:prompt_recall=ignore]\n[Imported from Gemini]\nPrefers tea",
            tokens: 500,
            createdAt: 1,
          },
        ]}
        hasMore
        loading={false}
        canDelete
        busyId={null}
        updatingId={null}
        deletingAll={false}
        onToggleExpanded={noop}
        onToggleIgnored={noop}
        onDelete={noop}
        onLoadMore={noop}
        onDeleteAll={noop}
      />,
    );
    for (const text of [
      "Memorias importadas",
      "Ocultar",
      "De otros asistentes y exportaciones de ChatGPT",
      "ignorado en los prompts",
      "Usar en los prompts",
      "Ignorar en los prompts",
      "Cargar más",
      "Eliminar todas las memorias importadas",
      "ChatGPT: Trip plans",
      "Importado de Gemini",
    ]) {
      expect(imported).toContain(text);
    }
    expect(imported).not.toContain(">Ignore in prompts</button>");

    const chronicle = renderToStaticMarkup(
      <ChronicleObservationsView
        items={[
          {
            id: "o1",
            appName: "Safari",
            windowTitle: "Release notes",
            localTextSnippet: "Ship Friday",
            capturedAt: 1,
            memoryId: "m1",
          },
        ]}
        loaded
        canDelete
        clearing={false}
        deletingId={null}
        onClear={noop}
        onDelete={noop}
      />,
    );
    for (const text of [
      "Observaciones de Chronicle",
      "Borrar todo",
      "Contexto de pantalla de Chronicle",
      "Safari • Ship Friday",
      "memoria vinculada",
      "Eliminar",
    ]) {
      expect(chronicle).toContain(text);
    }

    expect(parseImportTag("[Imported from Gemini]\nLikes maps", "es-ES").title).toBe(
      "Importado de Gemini",
    );
  });

  it("renders the import buttons and section in Spanish", async () => {
    await changeLanguage("es-ES");
    const renderButtons = (importingFolder: boolean) =>
      renderToStaticMarkup(
        <MemoryImportButtons
          memoryInUse
          canImportChatGPT
          canImportFolder
          folderReady
          folderBusy={false}
          importingFolder={importingFolder}
          chatGPTOpen={false}
          onFromAssistant={noop}
          onChatGPT={noop}
          onFolder={noop}
        />,
      );
    const buttons = renderButtons(false);
    for (const text of [
      "De otro asistente",
      "Exportación de ChatGPT",
      "Carpeta de notas",
      "Importar memoria",
    ]) {
      expect(buttons).toContain(text);
    }
    expect(buttons).not.toContain("From another assistant");
    expect(renderButtons(true)).toContain("Importando...");

    const section = renderToStaticMarkup(
      <MemoryImportSection workspaceId={WS} memoryInUse repo={null} />,
    );
    expect(section).toContain(
      "Trae lo que otros asistentes saben sobre ti, una exportación de ChatGPT o una carpeta de notas.",
    );
  });

  it("keeps the folder view component localized on its own", async () => {
    await changeLanguage("es-ES");
    const html = renderToStaticMarkup(
      <MemoryFolderKnowledge
        files={FOLDER.files}
        inbox={FOLDER.inbox}
        editing={null}
        busyRef={null}
        canWrite
        canDelete
        canOpenFile
        onStartEdit={noop}
        onEditDraftChange={noop}
        onSaveEdit={noop}
        onCancelEdit={noop}
        onPin={noop}
        onDelete={noop}
        onOpenFile={noop}
        onKeep={noop}
      />,
    );
    expect(html).toContain("Por ti");
    expect(html).toContain("Sin revisar");
    expect(html).toContain("Conservar y fijar");
    expect(html).toContain("Abrir archivo");
    expect(html).not.toContain("Keep and pin");

    const knowledgeWithFolder = renderToStaticMarkup(
      <MemoryKnowledgeView
        {...knowledgeProps({
          folderView: {
            report: FOLDER,
            editing: null,
            busyRef: null,
            canWrite: true,
            canDelete: true,
            canOpenFile: true,
            onStartEdit: noop,
            onEditDraftChange: noop,
            onSaveEdit: noop,
            onCancelEdit: noop,
            onPin: noop,
            onDelete: noop,
            onOpenFile: noop,
            onKeep: noop,
          },
        })}
      />,
    );
    expect(knowledgeWithFolder).toContain("Por ti");
    expect(knowledgeWithFolder).toContain("Sin revisar");
    expect(knowledgeWithFolder).toContain("Conservar: sobre mí");
    expect(knowledgeWithFolder).toContain("Añadida el 2026-10-05");
    expect(knowledgeWithFolder).toContain(translate("es-ES", "settings.memory.folder.hint.me"));
    expect(knowledgeWithFolder).toContain(translate("es-ES", "settings.memory.folder.hint.inbox"));
    expect(knowledgeWithFolder).not.toContain('aria-label="Search memories"');
  });
});
