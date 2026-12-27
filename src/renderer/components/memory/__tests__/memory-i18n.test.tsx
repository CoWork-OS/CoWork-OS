import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MemoryHealthCheck, MemoryHealthReport } from "../../../../shared/memory-health-types";
import type { MemoryLayerPreviewPayload, Workspace } from "../../../../shared/types";
import type { AwarenessConfig } from "../../../../shared/types";
import type { MemoryFeaturesSettings } from "../../../../shared/types";
import type { MemoryUsedForTask } from "../../../../shared/memory-used";
import { changeLanguage } from "../../../i18n/index";
import { AwarenessDetailsPanel } from "../AwarenessDetailsPanel";
import { GAME_BRIEF_BROWSER_HINT, GAME_BRIEF_ROOT_NOTICE, GameBriefRow } from "../GameBriefRow";
import { MemoryHealthView } from "../MemoryHealthTab";
import { MemoryInspectorPanel, backfillStatusLine } from "../MemoryInspectorPanel";
import {
  COMPACT_HISTORY_CONFIRM,
  compactHistoryConfirm,
  importResultMessage,
  MemoryRepoCard,
  MemoryRepoLocation,
  memoryRepoBadge,
  memoryRepoErrorMessage,
  memoryRepoStatusLine,
  teamMemorySummary,
  useMemoryRepoController,
} from "../MemoryRepoCard";
import {
  MemoryRepoSyncView,
  MemoryRepoTeamView,
  memoryRepoSyncLine,
  syncNowMessage,
  teamRepoDraftProblem,
  teamRepoStatusLine,
  teamRepoWorkspacesLabel,
} from "../MemoryRepoSyncTeam";
import { MemorySettingsTab, WorkspaceMemorySection } from "../MemorySettingsTab";
import {
  MemoryUsedAffordance,
  MemoryUsedView,
  describeMemoryWhy,
  describeRepoLineWhy,
  resolveMemoryUsedEntries,
  type MemoryUsedEntry,
} from "../MemoryUsedAffordance";
import type { MemoryUsedStore } from "../memory-used-store";
import {
  formatHealthThreshold,
  formatHealthValue,
  originLabel,
  sourceExplanation,
  storeLabel,
} from "../memory-health-model";
import {
  compressionCostNotice,
  formatMemoryRelative,
  retentionDaysLabel,
  scopeCaption,
  type WorkspaceMemorySettings,
} from "../memory-settings-model";
import { SettingsRow } from "../SettingsRow";
import { WakeUpLayersView } from "../WakeUpLayersPreview";
import { KitFileRoleBadges, WorkspaceKitPanel } from "../WorkspaceKitPanel";

// Server rendering reads the default snapshot of useSyncExternalStore; point it at the
// live language store instead so these tests see the language set by changeLanguage.
vi.mock("../../../i18n/useLanguage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../i18n/useLanguage")>();
  const { getLanguage: readLanguage } = await import("../../../i18n/index");
  return {
    ...actual,
    useLanguage: () => readLanguage(),
  };
});

afterEach(async () => {
  await changeLanguage("en");
  vi.unstubAllGlobals();
});

const noop = () => undefined;

const WORKSPACE = {
  id: "ws-1",
  name: "Acme",
  path: "/Users/sam/acme",
  permissions: { read: true, write: true, delete: true },
} as unknown as Workspace;

const FEATURES: MemoryFeaturesSettings = {
  contextPackInjectionEnabled: true,
  heartbeatMaintenanceEnabled: true,
  memoryRepoEnabled: true,
  memoryCompressionDailyTokenBudget: 20000,
};

const SETTINGS: WorkspaceMemorySettings = {
  workspaceId: "ws-1",
  enabled: true,
  autoCapture: true,
  compressionEnabled: true,
  retentionDays: 90,
  maxStorageMb: 100,
  privacyMode: "normal",
};

function check(overrides: Partial<MemoryHealthCheck> = {}): MemoryHealthCheck {
  return {
    id: "archive_telemetry_ratio",
    label: "Archive noise",
    status: "pass",
    value: 0.02,
    op: "<=",
    threshold: 0.05,
    unit: "ratio",
    detail: "2 of 100 archive rows are raw tool events.",
    ...overrides,
  };
}

function awarenessConfig(): AwarenessConfig {
  const policy = {
    enabled: true,
    ttlMinutes: 60,
    allowPromotion: true,
    allowPromptInjection: true,
    allowHeartbeat: true,
  };
  const sources = Object.fromEntries(
    [
      "conversation",
      "feedback",
      "files",
      "git",
      "apps",
      "browser",
      "calendar",
      "notifications",
      "clipboard",
      "tasks",
    ].map((source) => [source, policy]),
  ) as AwarenessConfig["sources"];
  return { privateModeEnabled: false, defaultTtlMinutes: 60, sources };
}

function preview(): MemoryLayerPreviewPayload {
  return {
    workspaceId: "ws-1",
    taskPrompt: "Hello",
    generatedAt: 1,
    injectedLayerIds: ["L0"],
    excludedLayerIds: [],
    layers: [
      {
        layer: "L0",
        title: "Profile",
        description: "Pinned profile",
        includedText: "Name: Sam",
        budget: { usedTokens: 3, budgetTokens: 100, excludedCount: 1 },
        injectedByDefault: true,
      },
    ],
  };
}

describe("memory state tab in es-ES", () => {
  it("renders the health view and formats values and labels in Spanish", async () => {
    await changeLanguage("es-ES");
    const report: MemoryHealthReport = {
      generatedAt: Date.now(),
      ok: false,
      checks: [
        check({ status: "warn", label: "Ruido", value: 2, threshold: 0, unit: "count" }),
        check({ id: "pass", status: "pass", label: "Bien" }),
      ],
    };
    const html = renderToStaticMarkup(
      <MemoryHealthView report={report} loading={false} error={null} onRefresh={noop} />,
    );
    expect(html).toContain('lang="es-ES"');
    expect(html).toContain("Las mismas comprobaciones que");
    expect(html).toContain("Actualizar");
    expect(html).toContain("1 comprobación necesita atención.");
    expect(html).toContain("Comprobado ahora mismo.");
    expect(html).toContain(">AVISO<");
    expect(html).toContain(">APROBADO<");
    expect(html).toContain("como máximo 0");
    expect(html).not.toContain("All checks pass.");

    expect(formatHealthValue(check({ value: null }), "es-ES")).toBe("-");
    expect(formatHealthValue(check({ unit: "mib", value: 12.5 }), "es-ES")).toBe("12,5 MiB");
    expect(formatHealthThreshold(check({ unit: "count", threshold: 25 }), "es-ES")).toBe(
      "como máximo 25",
    );
    expect(formatHealthThreshold(check({ op: ">=", unit: "count", threshold: 3 }), "es-ES")).toBe(
      "como mínimo 3",
    );
    expect(storeLabel("core_candidate", "es-ES").label).toBe("Rastros de tareas");
    expect(sourceExplanation("user_stated", "es-ES")).toContain("Datos que le dijiste a CoWork");
    expect(originLabel("chronicle", "es-ES")).toBe("Contexto de pantalla (Chronicle)");
    expect(storeLabel("something_new", "es-ES")).toEqual({
      label: "something_new",
      explanation: "",
    });
  });

  it("renders awareness, wake-up preview and inspector state in Spanish with lang", async () => {
    await changeLanguage("es-ES");
    const awareness = renderToStaticMarkup(
      <AwarenessDetailsPanel
        workspaceId="ws-1"
        awarenessConfig={awarenessConfig()}
        awarenessSaving={false}
        onUpdateAwarenessSource={noop}
        onError={noop}
      />,
    );
    expect(awareness).toContain('lang="es-ES"');
    expect(awareness).toContain("Qué señales locales puede observar CoWork");
    expect(awareness).toContain("Fuente");
    expect(awareness).toContain("Promover a creencias");
    expect(awareness).toContain("Lo que CoWork cree");
    expect(awareness).toContain("Conciencia actual");
    expect(awareness).toContain("Enfoque actual:");
    expect(awareness).toContain("Desconocido");
    expect(awareness).not.toContain("Current awareness");

    const layers = renderToStaticMarkup(<WakeUpLayersView preview={preview()} />);
    expect(layers).toContain('lang="es-ES"');
    expect(layers).toContain("Inyectado");
    expect(layers).toContain("3 tokens usados");
    expect(layers).toContain("1 fragmento excluido por presupuesto");

    const inspector = renderToStaticMarkup(
      <MemoryInspectorPanel workspaceId="ws-1" canDelete={false} onError={noop} onNotice={noop} />,
    );
    expect(inspector).toContain('lang="es-ES"');
    expect(inspector).toContain("Metadatos de observaciones");
    expect(inspector).toContain("Buscar observaciones");
    expect(inspector).toContain("Toda la privacidad");
    expect(inspector).toContain("Buscar");
    expect(inspector).toContain("No se encontraron observaciones de memoria.");
    expect(inspector).toContain("Selecciona una observación de memoria para inspeccionarla.");
    expect(backfillStatusLine(null, "es-ES")).toBe("Estado de metadatos no disponible.");
    expect(
      backfillStatusLine(
        { total: 5, processed: 3, failed: 1, pending: 1, running: false },
        "es-ES",
      ),
    ).toBe("3/5 procesados • 1 fallidos • 1 pendientes");
  });
});

describe("memory settings, repository and kit in es-ES", () => {
  it("renders the settings tab and workspace section in Spanish", async () => {
    await changeLanguage("es-ES");
    const html = renderToStaticMarkup(
      <MemorySettingsTab
        workspace={WORKSPACE}
        features={FEATURES}
        featuresSaving={false}
        onSaveFeatures={vi.fn(async () => undefined)}
        onFeaturesSaved={noop}
        canDelete
        onOpenSettingsTab={noop}
      />,
    );
    expect(html).toContain('lang="es-ES"');
    expect(html).toContain("Este espacio de trabajo");
    expect(html).toContain("Carpeta de memoria");
    expect(html).toContain("Conexiones");
    expect(html).toContain("Proactivo");
    expect(html).toContain("este espacio de trabajo: Acme");
    expect(html).toContain("todos los espacios de trabajo");
    expect(html).toContain(">Avanzado ");
    expect(html).toContain("ámbito mostrado por grupo");
    expect(html).not.toContain(">This workspace<");

    const sectionHtml = renderToStaticMarkup(
      <WorkspaceMemorySection
        settings={SETTINGS}
        language="es-ES"
        loadError={null}
        saving={false}
        clearing={false}
        clearSummary={null}
        canDelete
        onSave={noop}
        onClear={noop}
        onRetry={noop}
      />,
    );
    expect(sectionHtml).toContain('aria-label="Usar memoria"');
    expect(sectionHtml).toContain("Conservar historial durante");
    expect(sectionHtml).toContain(">90 días</option>");
    expect(sectionHtml).toContain("Borrar memoria");

    expect(scopeCaption({ kind: "workspace", name: "Acme" }, "es-ES")).toBe(
      "este espacio de trabajo: Acme",
    );
    expect(scopeCaption({ kind: "all" }, "es-ES")).toBe("todos los espacios de trabajo");
    expect(compressionCostNotice(20000, "es-ES")).toContain("hasta 20.000 tokens al día");
    expect(retentionDaysLabel(90, "es-ES")).toBe("90 días");
    expect(retentionDaysLabel(365, "es-ES")).toBe("1 año");
    expect(formatMemoryRelative(Date.now() - 5 * 60_000, "es-ES")).toBe("hace 5 min");
  });

  it("localizes repository, sync and team helpers and views in Spanish", async () => {
    await changeLanguage("es-ES");
    const now = Date.now();
    const status = {
      enabled: true,
      root: "/Users/sam/CoWork Memory",
      ready: true,
      writable: true,
      gitAvailable: true,
      clean: true,
      lastCommitAt: now - 5 * 60_000,
      inboxEntries: 0,
      lastWriteError: null,
    };
    expect(memoryRepoStatusLine(status, "es-ES")).toEqual({
      tone: "success",
      text: "Listo; último cambio hace 5 min.",
    });
    expect(memoryRepoBadge(status, "es-ES")).toEqual({ tone: "success", label: "Listo" });
    expect(memoryRepoBadge(null, "es-ES")).toEqual({ tone: "neutral", label: "..." });
    expect(teamMemorySummary([], "es-ES")).toMatch(/^Ninguna\./);
    expect(teamMemorySummary([{ name: "Platform", path: "/t/P" }], "es-ES")).toBe(
      "1 repositorio de equipo: Platform.",
    );
    expect(memoryRepoErrorMessage(new Error(""), "respaldo", "es-ES")).toBe("respaldo");
    expect(compactHistoryConfirm(false, "es-ES")).toContain("¿Compactar el historial");
    expect(compactHistoryConfirm(true, "es-ES")).toContain("También reemplaza el historial");
    expect(COMPACT_HISTORY_CONFIRM).toContain("Removes old versions");
    expect(
      importResultMessage(
        { files: 3, imported: 2, duplicates: 0, skipped: 0, truncated: false, folderName: "notas" },
        "es-ES",
      )?.text,
    ).toContain("Se importaron 2 notas de «notas»");

    const sync = {
      remoteUrl: "https://github.com/sam/memory.git",
      lastPullAt: now - 5 * 60_000,
      lastPushAt: now - 2 * 60_000,
      ahead: 1,
      behind: 0,
      conflict: null,
      lastError: null,
    };
    expect(
      memoryRepoSyncLine({ remoteUrl: "x", confirmed: true, folderReady: true, sync }, "es-ES"),
    ).toEqual({
      tone: "success",
      text: "Con https://github.com/sam/memory.git; última descarga hace 5 min; última subida hace 2 min; 1 por subir.",
    });
    expect(syncNowMessage({ error: "Sin conexión" }, "es-ES")).toEqual({
      tone: "error",
      text: "Sin conexión",
    });
    expect(teamRepoWorkspacesLabel(undefined, "es-ES")).toBe("Todos los espacios de trabajo");
    expect(teamRepoWorkspacesLabel(["w"], "es-ES")).toBe("1 espacio de trabajo");
    expect(teamRepoWorkspacesLabel(["w1", "w2"], "es-ES")).toBe("2 espacios de trabajo");
    expect(teamRepoDraftProblem({ name: "", path: "/t" }, [], "es-ES")).toMatch(/nombre/);
    expect(
      teamRepoStatusLine(
        {
          name: "A",
          root: "/t/A",
          ready: false,
          workspaceIds: [],
          lastPullAt: null,
          lastPullError: null,
        },
        "es-ES",
      ),
    ).toEqual({ tone: "warning", text: "No leído: no es un repositorio de memoria." });

    const syncHtml = renderToStaticMarkup(
      <MemoryRepoSyncView
        savedRemoteUrl="git@github.com:sam/memory.git"
        confirmed
        folderReady
        sync={sync}
        canSyncNow
        disabled={false}
        syncing={false}
        message={null}
        onSaveRemoteUrl={noop}
        onConfirmChange={noop}
        onSyncNow={noop}
      />,
    );
    expect(syncHtml).toContain('lang="es-ES"');
    expect(syncHtml).toContain("URL del repositorio");
    expect(syncHtml).toContain("Este repositorio es privado y mío");
    expect(syncHtml).toContain("Sincronizar ahora");

    const teamHtml = renderToStaticMarkup(
      <MemoryRepoTeamView
        repos={[{ name: "Platform", path: "/Users/sam/Team" }]}
        statuses={[]}
        workspaceId="w1"
        disabled={false}
        message={null}
        onSave={vi.fn(async () => true)}
      />,
    );
    expect(teamHtml).toContain('lang="es-ES"');
    expect(teamHtml).toContain("Memoria de solo lectura compartida por un equipo");
    expect(teamHtml).toContain("Añadir un repositorio de equipo");
    expect(teamHtml).toContain("Solo para este espacio de trabajo");
    expect(teamHtml).toContain(">Quitar</button>");

    function Fixture() {
      const repo = useMemoryRepoController({
        features: FEATURES,
        onFeaturesSaved: noop,
        api: (() => ({})) as never,
      });
      return (
        <>
          <MemoryRepoCard repo={repo} backgroundUpkeepOn />
          <MemoryRepoLocation repo={repo} />
        </>
      );
    }
    const repoHtml = renderToStaticMarkup(<Fixture />);
    expect(repoHtml).toContain('lang="es-ES"');
    expect(repoHtml).toContain("Carpeta de memoria");
    expect(repoHtml).toContain("Sincronización");
    expect(repoHtml).toContain("Memoria de equipo");
    expect(repoHtml).toContain("Ubicación de la carpeta");
    expect(repoHtml).toContain("Compactar historial");
  });

  it("localizes workspace kit and game brief while keeping English constants", async () => {
    await changeLanguage("es-ES");
    const kit = renderToStaticMarkup(<WorkspaceKitPanel workspace={WORKSPACE} onError={noop} />);
    expect(kit).toContain('lang="es-ES"');
    expect(kit).toContain("Preajuste del kit");
    expect(kit).toContain("Kit del espacio de trabajo");
    expect(kit).toContain("Proyectos");
    expect(kit).toContain("Archivos del kit");
    expect(kit).toContain("Abrir USER.md");

    const badges = renderToStaticMarkup(
      <KitFileRoleBadges
        file={{ relPath: ".cowork/GAME.md", exists: true, specialHandling: "game-brief" } as never}
        language="es-ES"
      />,
    );
    expect(badges).toContain(">juego<");

    const briefHtml = renderToStaticMarkup(
      <GameBriefRow
        gameBrief={{ present: false, relPath: ".cowork/GAME.md", rootGuidePresent: true }}
        busy={false}
        browserHost={false}
        onSetUp={vi.fn(async () => undefined)}
        onOpen={noop}
        language="es-ES"
      />,
    );
    expect(briefHtml).toContain('lang="es-ES"');
    expect(briefHtml).toContain("Resumen del juego");
    expect(briefHtml).toContain("Configurar GAME.md");
    expect(briefHtml).toContain("GAME.md en la raíz del espacio de trabajo");
    expect(briefHtml).not.toContain("Set up GAME.md");
    expect(GAME_BRIEF_BROWSER_HINT).toBe("Set it up from the desktop app.");
    expect(GAME_BRIEF_ROOT_NOTICE).toContain("not this game's brief");

    const settingsRow = renderToStaticMarkup(
      <SettingsRow label="Etiqueta" lang="es-ES">
        <span>control</span>
      </SettingsRow>,
    );
    expect(settingsRow).toContain('lang="es-ES"');
  });
});

describe("Memory used affordance in es-ES", () => {
  const entry: MemoryUsedEntry = {
    ref: "memory:item-1",
    lane: "memory",
    itemId: "item-1",
    text: "Prefiere respuestas breves",
    badge: { label: "Lo dijiste tú", tone: "success" },
  };

  it("renders the view, controls and lang attribute in Spanish", async () => {
    await changeLanguage("es-ES");
    const actions = {
      why: async () => "",
      correct: async () => null,
      remove: async () => null,
    };
    const html = renderToStaticMarkup(
      <MemoryUsedView
        count={1}
        expanded
        loading={false}
        error={null}
        entries={[entry]}
        canOpenHub
        onToggle={noop}
        onOpen={noop}
        actions={actions}
      />,
    );
    expect(html).toContain('lang="es-ES"');
    expect(html).toContain("Memoria usada (1)");
    expect(html).toContain('aria-label="Memoria usada para esta respuesta"');
    expect(html).toContain("Abrir en Memory Hub");
    expect(html).toContain(">Por qué</button>");
    expect(html).toContain(">Corregir</button>");
    expect(html).toContain(">Eliminar</button>");
    expect(html).not.toContain("Memory used (1)");

    const collapsed = renderToStaticMarkup(
      <MemoryUsedView
        count={1}
        expanded={false}
        loading
        error={null}
        entries={null}
        canOpenHub={false}
        onToggle={noop}
        onOpen={noop}
      />,
    );
    expect(collapsed).toContain("Memoria usada (1)");

    const loading = renderToStaticMarkup(
      <MemoryUsedView
        count={1}
        expanded
        loading
        error={null}
        entries={null}
        canOpenHub={false}
        onToggle={noop}
        onOpen={noop}
      />,
    );
    expect(loading).toContain("Cargando…");
  });

  it("localizes pure helper output and resolved entries in Spanish", async () => {
    await changeLanguage("es-ES");
    expect(
      describeMemoryWhy(
        {
          itemId: "item-1",
          source: "user_stated",
          summary: "Te lo conté a CoWork.",
          store: "user_profile",
          details: {},
          mergedRecords: 0,
          task: { id: "t1", title: "Planificar el lanzamiento", available: true },
          trust: 1,
          confidence: 1,
          reinforcedCount: 3,
          lastUsedAt: null,
        } as never,
        "es-ES",
      ),
    ).toBe("Te lo conté a CoWork. De la sesión «Planificar el lanzamiento». Confirmado 3 veces.");
    expect(
      describeRepoLineWhy(
        { ref: "repo:MEMORY.md#L3", hash: "h1", text: "x", path: "MEMORY.md", by: "agent" },
        "es-ES",
      ),
    ).toBe("Guardado por el agente en tu carpeta de memoria, MEMORY.md.");

    const entries = await resolveMemoryUsedEntries(
      [
        "memory:item-1",
        "memory:missing",
        "archive:a-1",
        "kit:.cowork/GAME.md",
        "repo:MEMORY.md#L3",
      ],
      "ws-1",
      {
        getMemoryItem: vi.fn(async ({ id }: { id: string }) => {
          if (id === "missing") throw new Error("not found");
          return {
            item: {
              id,
              content: "Prefiere respuestas breves",
              source: "user_stated",
              status: "active",
            },
            previous: [],
            supersededBy: null,
          } as never;
        }),
        getMemoryDetails: vi.fn(async () => []),
        readMemoryRepoLines: vi.fn(async () => []),
      },
      "es-ES",
    );
    expect(entries.map((item) => [item.badge.label, item.text])).toEqual([
      ["Lo dijiste tú", "Prefiere respuestas breves"],
      ["Memoria", "Esta memoria ya no está disponible."],
      ["Historial de tareas", "Una nota de tarea anterior que ya no está disponible."],
      [
        "Resumen del juego",
        "CoWork leyó el resumen del juego (.cowork/GAME.md) para esta respuesta.",
      ],
      ["Carpeta de memoria", "MEMORY.md, línea 3 en tu carpeta de memoria."],
    ]);

    const store: MemoryUsedStore = {
      getReply: () => ({ eventId: "r1", refs: ["memory:item-1"], surfaces: ["chat"] }),
      request: noop,
      subscribe: () => noop,
      invalidate: noop,
    };
    const replyTask: MemoryUsedForTask = {
      taskId: "task-1",
      replies: { r1: { eventId: "r1", refs: ["memory:item-1"], surfaces: ["chat"] } },
      replyEventIds: ["r1"],
    };
    expect(replyTask.replies.r1.refs).toHaveLength(1);
    vi.stubGlobal("window", {});
    const html = renderToStaticMarkup(
      <MemoryUsedAffordance taskId="task-1" workspaceId="ws-1" eventId="r1" store={store} />,
    );
    expect(html).toContain('lang="es-ES"');
    expect(html).toContain("Memoria usada (1)");
    expect(html).toContain('title="Memorias que CoWork usó para esta respuesta"');
  });
});
