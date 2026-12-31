import { TEAMS_CONVERSATION_REFERENCE_SCHEMA } from "../gateway/TeamsConversationReferenceStore";
import { CHANNEL_DECISION_SCHEMA } from "../gateway/channel-decision-schema";
import { BROWSER_HISTORY_SCHEMA_SQL } from "./BrowserHistoryRepository";
import { NOTIFICATION_INBOX_SCHEMA } from "../notifications/notification-inbox-schema";
import { BOT_NOTIFICATION_SCHEMA } from "../notifications/bot-notification-schema";
import {
  BOT_RESPONSIBILITY_SCHEMA,
  upgradeResponsibilityStateSchema,
} from "../automation/responsibility-schema";
import { SCHEDULER_LEASE_SCHEMA } from "../automation/scheduler-lease-store";
import { PERSONAL_APP_SCHEMA } from "../personal-apps/personal-app-schema";
import { ANSWER_SURFACE_STATE_SCHEMA } from "../answer-surfaces/answer-surface-state-sql";
import { ANSWER_TOOL_DATA_SCHEMA } from "../answer-surfaces/tool-data-sql";
import { CONNECTOR_SCREEN_SCHEMA } from "../connector-screens/screen-sql";
import { TASK_PROPOSAL_SCHEMA } from "../task-proposals/task-proposal-sql";
import { STUDIO_SCHEMA } from "../studio/store/studio-schema";
import { DISPATCH_BUDGET_SCHEMA } from "../automation/dispatch-budget-store";
import Database from "better-sqlite3";
import path from "path";
import fs from "fs";
import { getUserDataDir } from "../utils/user-data-dir";
import {
  removeLegacyHealthBridgeTempDirs,
  removeRetiredScrapingSettings,
} from "../utils/retired-feature-cleanup";
import { createLogger } from "../utils/logger";
import { runMemoryPayloadMigration } from "../memory/memory-payload-migration-sql";
import { ensureMemoryItemsSchema } from "../memory/memory-items-sql";
import { ensureMemoryCurationSchema } from "../memory/memory-curation-log-sql";
import { ensureMemorySourcesSchema } from "../memory/memory-source-sql";
import { ensureKnowledgeGraphQualitySchema } from "../knowledge-graph/knowledge-graph-maintenance-sql";
import type { DatabaseClient } from "./async/DatabaseClient";
import { ensureSecureSettingsSchema } from "./secure-settings-sql";
import { ensurePulseSchema } from "../telemetry/pulse-store-sql";
import { ensurePactSchema } from "../pact/schema";
import { APPLICATION_EXECUTION_SCHEMA } from "../applications/application-execution-schema";
import { runSchemaBootstrap } from "./schema-bootstrap";
import {
  acquireMigrationLock,
  assertSupportedSchemaVersion,
  beginRuntimeRun,
  checkpointBounded,
  endRuntimeRun,
  CURRENT_SCHEMA_VERSION,
  getMaintenanceStateValue,
  type IncompleteRun,
  readSchemaVersion,
  type RuntimeName,
  stampSchemaVersion,
} from "./profile-lifecycle";
import type { DatabaseCommandArgs, DatabaseCommandResult } from "./async/commands";
import {
  backfillTaskRunDurationsChunk,
  deleteOrphanTaskEventsChunk,
  dropLegacyNonAsciiEmbeddingsRange,
  LEGACY_EMBEDDING_TARGETS,
  recomputeDotlessIMarkdownEmbeddingsRange,
  repairControlPlaneOrphan,
  sanitizeLargeTaskEventPayloadsRange,
  setMaintenanceStateValue,
} from "./post-startup-maintenance";
import { instrumentDatabase } from "./sqlite-instrumentation";
import { TimelineProjectionOutboxRepository } from "./TimelineProjectionOutboxRepository";
import {
  applyConnectionPragmas,
  HOST_BUSY_TIMEOUT_MS,
  keepTemporaryDataInMemory,
  resolveDatabasePath,
} from "./connection";
import { initializeMailboxSearchIndex } from "./mailbox-search-index-schema";
import { THREAD_SUBSCRIPTIONS_SCHEMA_SQL } from "./thread-subscriptions-schema";
import { TASK_EVENT_MUTATION_JOURNAL_MAX_ROWS_PER_TASK } from "../../shared/task-event-mutation-journal-limits";

const schemaLogger = createLogger("DatabaseManager");
const STARTUP_PHASE_WARN_MS = 250;
const TASK_EVENT_PAYLOAD_SANITIZER_STATE_KEY = "task_event_payload_sanitizer_v1_completed";
/**
 * Set once the local embeddings written by earlier tokenizers are dropped or recomputed.
 * v2 replaces v1 because the tokenizer since folds dotless ı to i: v1 never shipped in a
 * release, so installs that completed it run the (idempotent) step once more.
 */
const LOCAL_EMBEDDING_UNICODE_STATE_KEY = "local_embedding_unicode_tokenizer_v2_completed";
const LEGACY_EMBEDDING_DROP_RANGE = 1_000;
const MARKDOWN_EMBEDDING_RECOMPUTE_RANGE = 500;
const RUN_DURATION_BACKFILL_CHUNK = 100;
const PAYLOAD_SANITIZER_RANGE = 5_000;
const ORPHAN_EVENT_DELETE_CHUNK = 1_000;
/** The columns `memory_observation_metadata_fts` indexes, in index order. */
const OBSERVATION_FTS_COLUMNS =
  "title, subtitle, narrative, facts, concepts, files_read, files_modified, tools";
type MaintenanceChunkCommand =
  | "maintenance.backfillRunDurationsChunk"
  | "maintenance.sanitizePayloadsRange"
  | "maintenance.setState"
  | "maintenance.repairOrphan"
  | "maintenance.deleteOrphanTaskEventsChunk"
  | "maintenance.dropLegacyNonAsciiEmbeddingsRange"
  | "maintenance.recomputeDotlessIMarkdownEmbeddingsRange";
const RETIRED_HEALTH_CHECKPOINT_PENDING_KEY = "retired_health_checkpoint_pending";

export class DatabaseManager {
  private static instance: DatabaseManager | null = null;
  private db: Database.Database;
  private dbPath: string;

  /**
   * Open the profile database. By default this prepares the profile directory and
   * initializes the schema in this thread. `dbPath` skips the filesystem preparation (a
   * bootstrap worker, handed an absolute path by the host); `schemaInitialized` opens a
   * database a bootstrap worker already brought to this build's schema version, without
   * running initialization again (DB6).
   */
  constructor(options: { dbPath?: string; schemaInitialized?: boolean } = {}) {
    const constructorStartedAt = Date.now();
    const logStartupPhase = (name: string, startedAt: number): void => {
      const durationMs = Date.now() - startedAt;
      const message = `[DatabaseManager] Startup phase "${name}" completed in ${durationMs} ms`;
      if (durationMs >= STARTUP_PHASE_WARN_MS) {
        schemaLogger.warn(message);
      } else {
        schemaLogger.debug(message);
      }
    };

    let phaseStartedAt = Date.now();
    const dbPath = options.dbPath ?? DatabaseManager.prepareProfileFilesystem().dbPath;
    logStartupPhase("prepare-profile-filesystem", phaseStartedAt);
    this.dbPath = dbPath;
    if (options.schemaInitialized) {
      this.db = instrumentDatabase(new Database(dbPath, { fileMustExist: true }));
      applyConnectionPragmas(this.db, { busyTimeoutMs: HOST_BUSY_TIMEOUT_MS });
      const version = readSchemaVersion(this.db);
      if (version !== CURRENT_SCHEMA_VERSION) {
        this.db.close();
        throw new Error(
          `The database schema version is ${version} after bootstrap; expected ${CURRENT_SCHEMA_VERSION}`,
        );
      }
      this.db.pragma("foreign_keys = ON");
      keepTemporaryDataInMemory(this.db);
      DatabaseManager.instance = this;
      logStartupPhase("constructor-total", constructorStartedAt);
      return;
    }
    // DB6: one process at a time opens and initializes the schema (desktop, daemon and
    // CLI may start together on one profile), and a schema from a newer build fails
    // clearly before this build touches it.
    phaseStartedAt = Date.now();
    const releaseMigrationLock = acquireMigrationLock(dbPath);
    logStartupPhase("migration-lock", phaseStartedAt);
    let opened: Database.Database | null = null;
    try {
      phaseStartedAt = Date.now();
      opened = instrumentDatabase(new Database(dbPath));
      this.db = opened;
      applyConnectionPragmas(this.db, { busyTimeoutMs: HOST_BUSY_TIMEOUT_MS });
      this.ensureRestrictedFile(dbPath);
      logStartupPhase("open-database", phaseStartedAt);

      assertSupportedSchemaVersion(this.db);

      phaseStartedAt = Date.now();
      this.ensureMaintenanceStateTable();
      logStartupPhase("maintenance-state-schema", phaseStartedAt);

      phaseStartedAt = Date.now();
      this.initializeSchema();
      ensureRunStateSchema(this.db);
      TimelineProjectionOutboxRepository.ensureSchema(this.db);
      logStartupPhase("initialize-schema", phaseStartedAt);

      phaseStartedAt = Date.now();
      this.retirePersonalHealthSettings();
      logStartupPhase("retire-personal-health-settings", phaseStartedAt);
      this.retireRemovedFeatureSettings();
      stampSchemaVersion(this.db);
    } catch (error) {
      releaseMigrationLock();
      try {
        opened?.close();
      } catch {
        // Already closed.
      }
      throw error;
    }
    releaseMigrationLock();

    phaseStartedAt = Date.now();
    this.repairLegacyHeartbeatRunReferences();
    logStartupPhase("repair-legacy-heartbeat-references", phaseStartedAt);

    phaseStartedAt = Date.now();
    this.db.pragma("foreign_keys = ON");
    logStartupPhase("enable-foreign-keys", phaseStartedAt);
    keepTemporaryDataInMemory(this.db);

    // Store as singleton instance
    DatabaseManager.instance = this;
    logStartupPhase("constructor-total", constructorStartedAt);
  }

  /**
   * Filesystem half of opening a profile (DB6): restrict the profile directory, migrate a
   * legacy profile directory, remove files of retired features, and resolve the absolute
   * database path. Runs in the host; workers receive the resulting path and never
   * rediscover Electron paths.
   */
  static prepareProfileFilesystem(): { userDataPath: string; dbPath: string } {
    const userDataPath = getUserDataDir();
    // Only filesystem helpers are used; no connection exists yet.
    const helper = Object.create(DatabaseManager.prototype) as DatabaseManager;
    helper.ensureRestrictedDirectory(userDataPath);
    // Run migration from old cowork-oss directory before opening database
    helper.migrateFromLegacyDirectory(userDataPath);
    try {
      const removedTempDirs = removeLegacyHealthBridgeTempDirs();
      if (removedTempDirs > 0) {
        schemaLogger.info(`Removed ${removedTempDirs} legacy HealthKit bridge temp folder(s)`);
      }
    } catch (error) {
      schemaLogger.warn("Could not remove legacy HealthKit bridge temp folders", error);
    }
    try {
      if (removeRetiredScrapingSettings(userDataPath)) {
        schemaLogger.info("Removed the settings file of the retired scraping tools");
      }
    } catch (error) {
      schemaLogger.warn("Could not remove the settings file of the retired scraping tools", error);
    }
    return { userDataPath, dbPath: resolveDatabasePath(userDataPath) };
  }

  /**
   * Open the profile with schema initialization in a bootstrap worker (DB6): the host
   * prepares the filesystem and passes the absolute path; the worker takes the migration
   * lock, checks the version, initializes and stamps the schema, and exits; the host then
   * opens a connection without initializing. Errors keep their type (an unsupported
   * version, a lock timeout). If the worker entry is missing from the build, the schema is
   * initialized in this thread instead, with an error logged.
   */
  static async open(
    options: { bootstrapWorkerPath?: string; timeoutMs?: number } = {},
  ): Promise<DatabaseManager> {
    const { dbPath } = DatabaseManager.prepareProfileFilesystem();
    try {
      await runSchemaBootstrap(dbPath, options);
    } catch (error) {
      if ((error as { code?: string }).code !== "bootstrap_unavailable") throw error;
      schemaLogger.error(
        "[DatabaseManager] Schema bootstrap worker unavailable; initializing the schema in this thread:",
        error,
      );
      return new DatabaseManager({ dbPath });
    }
    return new DatabaseManager({ dbPath, schemaInitialized: true });
  }

  /**
   * One-time and per-start repairs, run in bounded chunks (DB4). With the database worker
   * every chunk runs there; otherwise each chunk is a short host transaction, with an
   * event-loop yield between chunks so IPC and timers keep running.
   */
  async runPostStartupMaintenance(options: { client?: DatabaseClient | null } = {}): Promise<void> {
    const client = options.client ?? null;
    const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));
    await yieldToEventLoop();

    const runChunk = async <Name extends MaintenanceChunkCommand>(
      name: Name,
      args: DatabaseCommandArgs<Name>,
      host: () => DatabaseCommandResult<Name>,
    ): Promise<DatabaseCommandResult<Name>> => {
      const result = client
        ? await client.execute(name, args)
        : this.db.transaction(host).immediate();
      await yieldToEventLoop();
      return result;
    };
    const runMaintenanceStep = async (name: string, step: () => Promise<void>): Promise<void> => {
      const startedAt = Date.now();
      try {
        await step();
        schemaLogger.info(
          `[DatabaseManager] Maintenance step "${name}" completed in ${Date.now() - startedAt} ms`,
        );
      } catch (error) {
        schemaLogger.warn(`${name} failed:`, error);
      }
    };

    await runMaintenanceStep("backfillTaskLastRunDurations", async () => {
      for (;;) {
        const { done } = await runChunk(
          "maintenance.backfillRunDurationsChunk",
          { limit: RUN_DURATION_BACKFILL_CHUNK },
          () => backfillTaskRunDurationsChunk(this.db, RUN_DURATION_BACKFILL_CHUNK),
        );
        if (done) return;
      }
    });
    await runMaintenanceStep("sanitizeLargeTaskEventPayloads", async () => {
      if (this.getMaintenanceState(TASK_EVENT_PAYLOAD_SANITIZER_STATE_KEY) === "1") return;
      let afterRowid = 0;
      let updated = 0;
      for (;;) {
        const result = await runChunk(
          "maintenance.sanitizePayloadsRange",
          { afterRowid, span: PAYLOAD_SANITIZER_RANGE },
          () => sanitizeLargeTaskEventPayloadsRange(this.db, afterRowid, PAYLOAD_SANITIZER_RANGE),
        );
        updated += result.updated;
        afterRowid = result.nextRowid;
        if (result.done) break;
      }
      if (updated > 0) {
        schemaLogger.info(
          `[DatabaseManager] Sanitized ${updated} oversized task_event payload(s) during maintenance`,
        );
      }
      await runChunk(
        "maintenance.setState",
        { key: TASK_EVENT_PAYLOAD_SANITIZER_STATE_KEY, value: "1" },
        () => {
          this.setMaintenanceState(TASK_EVENT_PAYLOAD_SANITIZER_STATE_KEY, "1");
          return { ok: true as const };
        },
      );
    });
    await runMaintenanceStep("repairControlPlaneForeignKeyOrphans", async () => {
      let repaired = 0;
      for (let index = 0; ; index += 1) {
        const result = await runChunk("maintenance.repairOrphan", { index }, () =>
          repairControlPlaneOrphan(this.db, index),
        );
        if (result.changes > 0) {
          repaired += result.changes;
          schemaLogger.info(
            `[DatabaseManager] Repaired ${result.changes} orphaned ${result.label}.`,
          );
        }
        if (result.done) break;
      }
      let afterRowid = 0;
      for (;;) {
        const result = await runChunk(
          "maintenance.deleteOrphanTaskEventsChunk",
          { afterRowid, limit: ORPHAN_EVENT_DELETE_CHUNK },
          () => deleteOrphanTaskEventsChunk(this.db, afterRowid, ORPHAN_EVENT_DELETE_CHUNK),
        );
        if (result.deleted > 0) {
          repaired += result.deleted;
          schemaLogger.info(`[DatabaseManager] Repaired ${result.deleted} orphaned task events.`);
        }
        afterRowid = result.nextRowid;
        if (result.done) break;
      }
      if (repaired > 0) {
        schemaLogger.info(`[DatabaseManager] Repaired ${repaired} control-plane FK orphan(s).`);
      }
    });
    await runMaintenanceStep("dropLegacyNonAsciiEmbeddings", async () => {
      if (this.getMaintenanceState(LOCAL_EMBEDDING_UNICODE_STATE_KEY) === "1") return;
      let dropped = 0;
      for (const target of LEGACY_EMBEDDING_TARGETS) {
        let afterRowid = 0;
        for (;;) {
          const result = await runChunk(
            "maintenance.dropLegacyNonAsciiEmbeddingsRange",
            { target, afterRowid, span: LEGACY_EMBEDDING_DROP_RANGE },
            () =>
              dropLegacyNonAsciiEmbeddingsRange(
                this.db,
                target,
                afterRowid,
                LEGACY_EMBEDDING_DROP_RANGE,
              ),
          );
          dropped += result.deleted;
          afterRowid = result.nextRowid;
          if (result.done) break;
        }
      }
      if (dropped > 0) {
        schemaLogger.info(
          `[DatabaseManager] Dropped ${dropped} local embedding(s) of non-ASCII text for recomputation`,
        );
      }
      // The markdown index has no embedding backfill, so its chunks are re-embedded here.
      let recomputed = 0;
      let afterChunkRowid = 0;
      for (;;) {
        const result = await runChunk(
          "maintenance.recomputeDotlessIMarkdownEmbeddingsRange",
          { afterRowid: afterChunkRowid, span: MARKDOWN_EMBEDDING_RECOMPUTE_RANGE },
          () =>
            recomputeDotlessIMarkdownEmbeddingsRange(
              this.db,
              afterChunkRowid,
              MARKDOWN_EMBEDDING_RECOMPUTE_RANGE,
            ),
        );
        recomputed += result.updated;
        afterChunkRowid = result.nextRowid;
        if (result.done) break;
      }
      if (recomputed > 0) {
        schemaLogger.info(
          `[DatabaseManager] Recomputed ${recomputed} markdown index embedding(s) of text with dotless i`,
        );
      }
      await runChunk(
        "maintenance.setState",
        { key: LOCAL_EMBEDDING_UNICODE_STATE_KEY, value: "1" },
        () => {
          this.setMaintenanceState(LOCAL_EMBEDDING_UNICODE_STATE_KEY, "1");
          return { ok: true as const };
        },
      );
    });
  }

  private ensureMaintenanceStateTable(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS maintenance_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);
  }

  /**
   * Settings of retired features (the X integration, the Infrastructure tools and Supermemory,
   * including its API key) are removed on
   * every startup, including after an older database is restored. The encrypted wallet keys of
   * the Infrastructure tools (`infra-wallet`, `conway-wallet`) are kept so they can still be
   * exported.
   */
  private retireRemovedFeatureSettings(): void {
    const previousSecureDelete = this.db.pragma("secure_delete", { simple: true }) as number;
    this.db.pragma("secure_delete = ON");
    try {
      const result = this.db
        .prepare(
          "DELETE FROM secure_settings WHERE category IN ('x', 'infra', 'supermemory', 'autonomy-chief-of-staff')",
        )
        .run();
      if (result.changes > 0) {
        schemaLogger.info(`Retired ${result.changes} settings row(s) of removed features`);
      }
    } finally {
      this.db.pragma(`secure_delete = ${previousSecureDelete ? "ON" : "OFF"}`);
    }
  }

  /** Retire Health data on every startup, including after an older database is restored. */
  private retirePersonalHealthSettings(): void {
    const hasSettingsTable = this.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'secure_settings'")
      .get();
    if (!hasSettingsTable) return;

    const hasUnreadableBackupTable = Boolean(
      this.db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'secure_settings_unreadable_backup'",
        )
        .get(),
    );
    const settingsCount = (
      this.db
        .prepare("SELECT COUNT(*) AS count FROM secure_settings WHERE category = ?")
        .get("health") as {
        count: number;
      }
    ).count;
    const backupCount = hasUnreadableBackupTable
      ? (
          this.db
            .prepare(
              "SELECT COUNT(*) AS count FROM secure_settings_unreadable_backup WHERE category = ?",
            )
            .get("health") as { count: number }
        ).count
      : 0;
    const checkpointPending =
      this.getMaintenanceState(RETIRED_HEALTH_CHECKPOINT_PENDING_KEY) === "1";
    if (settingsCount === 0 && backupCount === 0 && !checkpointPending) return;

    if (settingsCount > 0 || backupCount > 0) {
      const previousSecureDelete = this.db.pragma("secure_delete", { simple: true }) as number;
      this.db.pragma("secure_delete = ON");
      try {
        this.db.transaction(() => {
          this.db.prepare("DELETE FROM secure_settings WHERE category = ?").run("health");
          if (hasUnreadableBackupTable) {
            this.db
              .prepare("DELETE FROM secure_settings_unreadable_backup WHERE category = ?")
              .run("health");
          }
          this.setMaintenanceState(RETIRED_HEALTH_CHECKPOINT_PENDING_KEY, "1");
        })();
      } finally {
        this.db.pragma(`secure_delete = ${previousSecureDelete ? "ON" : "OFF"}`);
      }
    }

    try {
      const checkpoint = this.db.pragma("wal_checkpoint(TRUNCATE)") as Array<{ busy: number }>;
      if (checkpoint[0]?.busy) {
        schemaLogger.warn("Health retirement committed, but the WAL checkpoint is busy");
      } else {
        this.setMaintenanceState(RETIRED_HEALTH_CHECKPOINT_PENDING_KEY, "0");
      }
    } catch (error) {
      schemaLogger.warn("Health retirement committed, but the WAL checkpoint failed", error);
    }
    schemaLogger.info(
      `Retired ${settingsCount} Health settings row(s) and ${backupCount} unreadable backup row(s)`,
    );
  }

  private getMaintenanceState(key: string): string | null {
    return getMaintenanceStateValue(this.db, key);
  }

  private setMaintenanceState(key: string, value: string): void {
    setMaintenanceStateValue(this.db, key, value);
  }

  private repairLegacyHeartbeatRunReferences(): void {
    try {
      const issuesSql = this.schemaObjectSql("table", "issues");
      if (!issuesSql?.includes("heartbeat_runs_legacy")) return;

      schemaLogger.info(
        "Fixing broken issues FK reference (heartbeat_runs_legacy -> active_run_id metadata)...",
      );
      const foreignKeysEnabled = this.db.pragma("foreign_keys", { simple: true }) as number;
      this.db.pragma("foreign_keys = OFF");
      try {
        const fixedSql = issuesSql
          .replace(
            /active_run_id\s+TEXT\s+REFERENCES\s+["'`]?heartbeat_runs_legacy["'`]?\(id\)\s+ON\s+DELETE\s+SET\s+NULL/i,
            "active_run_id TEXT",
          )
          .replace(
            /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`]?issues["'`]?/i,
            "CREATE TABLE issues_rebuild",
          );
        this.db.exec(fixedSql);
        const columns = (
          this.db.prepare("PRAGMA table_info(issues)").all() as Array<{ name: string }>
        )
          .map((column) => `"${column.name}"`)
          .join(", ");
        this.db.exec(`INSERT INTO issues_rebuild (${columns}) SELECT ${columns} FROM issues`);
        this.db.exec("DROP TABLE issues");
        this.db.exec("ALTER TABLE issues_rebuild RENAME TO issues");
        this.db.exec(`
          CREATE INDEX IF NOT EXISTS idx_issues_company ON issues(company_id, updated_at DESC);
          CREATE INDEX IF NOT EXISTS idx_issues_goal ON issues(goal_id, updated_at DESC);
          CREATE INDEX IF NOT EXISTS idx_issues_project ON issues(project_id, updated_at DESC);
          CREATE INDEX IF NOT EXISTS idx_issues_workspace ON issues(workspace_id, updated_at DESC);
          CREATE INDEX IF NOT EXISTS idx_issues_assignee ON issues(assignee_agent_role_id, updated_at DESC);
          CREATE INDEX IF NOT EXISTS idx_issues_status ON issues(status, updated_at DESC);
        `);
      } catch (error) {
        try {
          this.db.exec("DROP TABLE IF EXISTS issues_rebuild");
        } catch {
          // ignore cleanup error
        }
        throw error;
      } finally {
        this.db.pragma(`foreign_keys = ${foreignKeysEnabled ? "ON" : "OFF"}`);
      }
    } catch (error) {
      schemaLogger.error("Failed to fix broken issues FK reference:", error);
    }
  }

  /**
   * Get the singleton instance of DatabaseManager.
   * Must be called after the instance has been created in main.ts.
   */
  static getInstance(): DatabaseManager {
    if (!DatabaseManager.instance) {
      throw new Error(
        "DatabaseManager has not been initialized. Call new DatabaseManager() first in main.ts.",
      );
    }
    return DatabaseManager.instance;
  }

  // Migration version - increment this to force re-migration for users with partial migrations
  private static readonly MIGRATION_VERSION = 2;

  /**
   * Migrate data from the old cowork-oss directory to the new cowork-os directory.
   * This ensures users don't lose their data when upgrading.
   */
  // oxlint-disable-next-line no-unused-private-class-members -- called through `helper` in prepareProfileFilesystem
  private migrateFromLegacyDirectory(newDataPath: string): void {
    // Normalize path - remove trailing slash if present
    const normalizedNewPath = newDataPath.replace(/\/+$/, "");

    // Determine the old directory path
    // Handle both 'cowork-os' and 'cowork-os/' patterns
    const oldDataPath = normalizedNewPath.replace(/cowork-os$/, "cowork-oss");

    // Verify the replacement actually happened (paths should be different)
    if (oldDataPath === normalizedNewPath) {
      schemaLogger.warn("Cannot determine legacy path from:", newDataPath);
      return;
    }

    // Check if old directory exists
    if (!fs.existsSync(oldDataPath)) {
      schemaLogger.debug("No legacy directory found at:", oldDataPath);
      return; // No legacy data to migrate
    }

    const newDbPath = path.join(normalizedNewPath, "cowork-os.db");
    const oldDbPath = path.join(oldDataPath, "cowork-oss.db");
    const migrationMarker = path.join(normalizedNewPath, ".migrated-from-cowork-oss");

    // Check if migration already completed with current version
    if (fs.existsSync(migrationMarker)) {
      try {
        const markerContent = fs.readFileSync(migrationMarker, "utf-8");
        const markerData = JSON.parse(markerContent);
        if (markerData.version >= DatabaseManager.MIGRATION_VERSION) {
          return; // Already migrated with current or newer version
        }
        schemaLogger.info("Re-running migration (version upgrade)...");
      } catch {
        // Old format marker (just a date string) - re-run migration
        schemaLogger.info("Re-running migration (old marker format)...");
      }
    }

    schemaLogger.info("Migrating data from cowork-oss to cowork-os...");
    schemaLogger.info("Old path:", oldDataPath);
    schemaLogger.info("New path:", normalizedNewPath);

    let migrationSuccessful = true;
    const migratedFiles: string[] = [];
    const migratedDirs: string[] = [];

    try {
      // Ensure new directory exists
      if (!fs.existsSync(normalizedNewPath)) {
        fs.mkdirSync(normalizedNewPath, { recursive: true });
      }

      // 1. Migrate database if old exists and new doesn't (or new is smaller)
      if (fs.existsSync(oldDbPath)) {
        const oldDbSize = fs.statSync(oldDbPath).size;
        const oldDbHealthy = this.databasePassesIntegrityCheck(oldDbPath);
        const newDbExists = fs.existsSync(newDbPath);
        const newDbSize = newDbExists ? fs.statSync(newDbPath).size : 0;
        const newDbHealthy = newDbExists ? this.databasePassesIntegrityCheck(newDbPath) : false;

        if (!oldDbHealthy) {
          schemaLogger.warn("Legacy database failed integrity_check, skipping copy:", oldDbPath);
        } else if (!newDbExists || !newDbHealthy || oldDbSize > newDbSize) {
          schemaLogger.info(
            `Copying database (old: ${oldDbSize} bytes, new: ${newDbSize} bytes, newHealthy: ${newDbHealthy})...`,
          );
          fs.copyFileSync(oldDbPath, newDbPath);
          migratedFiles.push("cowork-os.db");
        } else {
          schemaLogger.info(
            "Database already exists, passed integrity_check, and is not smaller. Skipping copy.",
          );
        }
      }

      // 2. Migrate settings files - copy if old exists and (new doesn't exist OR old is larger)
      const settingsFiles = [
        "appearance-settings.json",
        "builtin-tools-settings.json",
        "claude-auth.enc",
        "control-plane-settings.json",
        "guardrail-settings.json",
        "hooks-settings.json",
        "llm-settings.json",
        "mcp-settings.json",
        "personality-settings.json",
        "search-settings.json",
      ];

      for (const file of settingsFiles) {
        const oldFile = path.join(oldDataPath, file);
        const newFile = path.join(normalizedNewPath, file);

        if (fs.existsSync(oldFile)) {
          const oldSize = fs.statSync(oldFile).size;
          const newExists = fs.existsSync(newFile);
          const newSize = newExists ? fs.statSync(newFile).size : 0;

          // Copy if new doesn't exist, or old file is larger (has more data)
          if (!newExists || oldSize > newSize) {
            schemaLogger.info(
              `[DatabaseManager] Migrating ${file} (old: ${oldSize} bytes, new: ${newSize} bytes)...`,
            );
            fs.copyFileSync(oldFile, newFile);
            migratedFiles.push(file);
          }
        }
      }

      // 3. Migrate directories (skills, whatsapp-auth, cron, canvas, notifications)
      const directories = ["skills", "whatsapp-auth", "cron", "canvas", "notifications"];

      for (const dir of directories) {
        const oldDir = path.join(oldDataPath, dir);
        const newDir = path.join(normalizedNewPath, dir);

        if (fs.existsSync(oldDir) && fs.statSync(oldDir).isDirectory()) {
          const oldDirCount = this.countFilesRecursive(oldDir);
          const newDirExists = fs.existsSync(newDir);
          const newDirCount = newDirExists ? this.countFilesRecursive(newDir) : 0;

          // Copy if new doesn't exist, is empty, or has significantly fewer files
          if (!newDirExists || newDirCount === 0 || oldDirCount > newDirCount * 2) {
            schemaLogger.info(
              `[DatabaseManager] Migrating ${dir}/ (old: ${oldDirCount} files, new: ${newDirCount} files)...`,
            );
            this.copyDirectoryRecursive(oldDir, newDir);
            migratedDirs.push(dir);
          }
        }
      }

      // Create migration marker with version info
      const markerData = {
        version: DatabaseManager.MIGRATION_VERSION,
        timestamp: new Date().toISOString(),
        migratedFiles,
        migratedDirs,
      };
      fs.writeFileSync(migrationMarker, JSON.stringify(markerData, null, 2));

      schemaLogger.info("Migration completed successfully.");
      schemaLogger.info("Migrated files:", migratedFiles);
      schemaLogger.info("Migrated directories:", migratedDirs);
    } catch (error) {
      schemaLogger.error("Migration failed:", error);
      migrationSuccessful = false;
      // Don't create marker if migration failed - allows retry on next startup
    }

    if (!migrationSuccessful) {
      schemaLogger.warn("Migration incomplete - will retry on next startup");
    }
  }

  /**
   * Restrict directory permissions so mailbox and settings data are not
   * accessible to other local users by default.
   */
  // oxlint-disable-next-line no-unused-private-class-members -- called through `helper` in prepareProfileFilesystem
  private ensureRestrictedDirectory(dirPath: string): void {
    try {
      if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
      }
      fs.chmodSync(dirPath, 0o700);
    } catch (error) {
      schemaLogger.warn("Failed to restrict userData directory permissions:", error);
    }
  }

  /**
   * Restrict file permissions for the main SQLite database file.
   */
  private ensureRestrictedFile(filePath: string): void {
    try {
      if (fs.existsSync(filePath)) {
        fs.chmodSync(filePath, 0o600);
      }
    } catch (error) {
      schemaLogger.warn("Failed to restrict database file permissions:", error);
    }
  }

  private databasePassesIntegrityCheck(filePath: string): boolean {
    if (!fs.existsSync(filePath)) {
      return false;
    }

    let probe: Database.Database | null = null;
    try {
      probe = new Database(filePath, { readonly: true, fileMustExist: true });
      const result = probe.prepare("PRAGMA integrity_check").pluck().get() as string | undefined;
      return result === "ok";
    } catch (error) {
      schemaLogger.warn(`integrity_check failed for ${filePath}:`, error);
      return false;
    } finally {
      try {
        probe?.close();
      } catch {
        // Best-effort cleanup only.
      }
    }
  }

  /**
   * Count files recursively in a directory
   */
  private countFilesRecursive(dirPath: string): number {
    let count = 0;
    try {
      const entries = fs.readdirSync(dirPath, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          count += this.countFilesRecursive(path.join(dirPath, entry.name));
        } else {
          count++;
        }
      }
    } catch {
      // Directory might not be readable
    }
    return count;
  }

  /**
   * Recursively copy a directory
   */
  private copyDirectoryRecursive(src: string, dest: string): void {
    if (!fs.existsSync(dest)) {
      fs.mkdirSync(dest, { recursive: true });
    }

    const entries = fs.readdirSync(src, { withFileTypes: true });

    for (const entry of entries) {
      const srcPath = path.join(src, entry.name);
      const destPath = path.join(dest, entry.name);

      if (entry.isDirectory()) {
        this.copyDirectoryRecursive(srcPath, destPath);
      } else {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  }

  private initializeSchema() {
    upgradeResponsibilityStateSchema(this.db);
    // Create tables
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER,
        permissions TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        prompt TEXT NOT NULL,
        raw_prompt TEXT,
        status TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        completed_at INTEGER,
        last_run_duration_ms INTEGER,
        budget_tokens INTEGER,
        budget_cost REAL,
        error TEXT,
        is_pinned INTEGER DEFAULT 0,
        worker_role TEXT,
        strategy_lock INTEGER DEFAULT 0,
        budget_profile TEXT,
        terminal_status TEXT,
        failure_class TEXT,
        verification_verdict TEXT,
        verification_report TEXT,
        best_known_outcome TEXT,
        budget_usage TEXT,
        continuation_count INTEGER DEFAULT 0,
        continuation_window INTEGER DEFAULT 1,
        lifetime_turns_used INTEGER DEFAULT 0,
        last_progress_score REAL,
        auto_continue_block_reason TEXT,
        awaiting_user_input_reason_code TEXT,
        compaction_count INTEGER DEFAULT 0,
        last_compaction_at INTEGER,
        last_compaction_tokens_before INTEGER,
        last_compaction_tokens_after INTEGER,
        no_progress_streak INTEGER DEFAULT 0,
        last_loop_fingerprint TEXT,
        risk_level TEXT,
        eval_case_id TEXT,
        eval_run_id TEXT,
        issue_id TEXT REFERENCES issues(id) ON DELETE SET NULL,
        heartbeat_run_id TEXT REFERENCES heartbeat_runs(id) ON DELETE SET NULL,
        company_id TEXT REFERENCES companies(id) ON DELETE SET NULL,
        goal_id TEXT REFERENCES goals(id) ON DELETE SET NULL,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        request_depth INTEGER,
        billing_code TEXT,
        semantic_summary TEXT,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
      );

      -- Idempotent task admission receipts intentionally do not cascade with task deletion.
      -- Reusing an old operation key must never silently create a second task.
      CREATE TABLE IF NOT EXISTS task_admission_receipts (
        operation_key TEXT PRIMARY KEY CHECK (length(operation_key) BETWEEN 1 AND 200),
        payload_hash TEXT NOT NULL CHECK (length(payload_hash) = 64),
        task_id TEXT NOT NULL UNIQUE,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_task_admission_receipts_created
        ON task_admission_receipts(created_at);

      -- Browser task cancellation reserves an operation key before dispatch.
      -- Receipts survive task deletion so an old key cannot silently start a new action.
      CREATE TABLE IF NOT EXISTS browser_task_cancel_receipts (
        scoped_key TEXT PRIMARY KEY CHECK (length(scoped_key) = 64),
        fingerprint TEXT NOT NULL CHECK (length(fingerprint) = 64),
        task_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        expected_status TEXT NOT NULL,
        expected_updated_at INTEGER NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('pending', 'completed')),
        result_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_browser_task_cancel_receipts_task
        ON browser_task_cancel_receipts(task_id, created_at);

      -- Git write intents survive lost replies and host restarts. Operation keys are
      -- installation/profile/audience scoped hashes; plaintext client keys are not stored.
      CREATE TABLE IF NOT EXISTS browser_git_mutation_receipts (
        scoped_key TEXT PRIMARY KEY CHECK (length(scoped_key) = 64),
        fingerprint TEXT NOT NULL CHECK (length(fingerprint) = 64),
        intent_json TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('pending', 'completed')),
        result_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_browser_git_mutation_receipts_created
        ON browser_git_mutation_receipts(created_at);

      CREATE TABLE IF NOT EXISTS task_session_metadata (
        session_id TEXT PRIMARY KEY,
        name TEXT,
        archived_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS composer_drafts (
        draft_key TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        task_id TEXT,
        surface TEXT NOT NULL CHECK (surface IN ('main', 'side-chat')),
        remote_device_id TEXT,
        payload_json TEXT NOT NULL,
        revision INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        expires_at INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_composer_drafts_expiry
        ON composer_drafts(expires_at);

      CREATE INDEX IF NOT EXISTS idx_composer_drafts_workspace
        ON composer_drafts(workspace_id, surface, updated_at DESC);

      ${DISPATCH_BUDGET_SCHEMA}
      ${SCHEDULER_LEASE_SCHEMA}
      ${PERSONAL_APP_SCHEMA}
      ${ANSWER_SURFACE_STATE_SCHEMA}
      ${ANSWER_TOOL_DATA_SCHEMA}
      ${TASK_PROPOSAL_SCHEMA}
      ${CONNECTOR_SCREEN_SCHEMA}
      ${STUDIO_SCHEMA}
      ${BOT_RESPONSIBILITY_SCHEMA}
      ${BOT_NOTIFICATION_SCHEMA}
      ${NOTIFICATION_INBOX_SCHEMA}

      CREATE TABLE IF NOT EXISTS bot_notification_preferences (
        agent_role_id TEXT PRIMARY KEY,
        on_finish INTEGER NOT NULL DEFAULT 1,
        on_input_required INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_bot_notification_preferences_updated
        ON bot_notification_preferences(updated_at);

      CREATE TABLE IF NOT EXISTS eval_cases (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        workspace_id TEXT REFERENCES workspaces(id),
        source_task_id TEXT REFERENCES tasks(id),
        prompt TEXT NOT NULL,
        sanitized_prompt TEXT NOT NULL,
        assertions TEXT,
        metadata TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS eval_suites (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        description TEXT,
        case_ids TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS eval_runs (
        id TEXT PRIMARY KEY,
        suite_id TEXT NOT NULL REFERENCES eval_suites(id),
        status TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        completed_at INTEGER,
        pass_count INTEGER NOT NULL DEFAULT 0,
        fail_count INTEGER NOT NULL DEFAULT 0,
        skipped_count INTEGER NOT NULL DEFAULT 0,
        metadata TEXT
      );

      CREATE TABLE IF NOT EXISTS eval_case_runs (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES eval_runs(id) ON DELETE CASCADE,
        case_id TEXT NOT NULL REFERENCES eval_cases(id),
        status TEXT NOT NULL,
        details TEXT,
        started_at INTEGER NOT NULL,
        completed_at INTEGER,
        duration_ms INTEGER
      );

      CREATE TABLE IF NOT EXISTS hook_sessions (
        session_key TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id),
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS hook_session_locks (
        session_key TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS task_events (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        type TEXT NOT NULL,
        payload TEXT NOT NULL,
        schema_version INTEGER NOT NULL DEFAULT 2,
        event_id TEXT,
        seq INTEGER,
        ts INTEGER,
        status TEXT,
        step_id TEXT,
        group_id TEXT,
        actor TEXT,
        legacy_type TEXT,
        FOREIGN KEY (task_id) REFERENCES tasks(id)
      );

      -- A compact, committed change journal. Payloads stay in task_events and are
      -- hydrated on reads from one SQLite snapshot. Per-task cursors keep replay
      -- positions scoped and monotonic even when unrelated tasks are active.
      CREATE TABLE IF NOT EXISTS task_event_mutation_journal_state (
        task_id TEXT PRIMARY KEY,
        high_water_cursor INTEGER NOT NULL CHECK (high_water_cursor >= 1),
        earliest_available_cursor INTEGER NOT NULL DEFAULT 1
          CHECK (earliest_available_cursor >= 1 AND earliest_available_cursor <= high_water_cursor + 1)
      );

      CREATE TABLE IF NOT EXISTS task_event_mutation_journal (
        task_id TEXT NOT NULL,
        cursor INTEGER NOT NULL CHECK (cursor >= 1),
        event_id TEXT NOT NULL,
        operation TEXT NOT NULL CHECK (operation IN ('insert', 'update', 'delete')),
        PRIMARY KEY (task_id, cursor)
      ) WITHOUT ROWID;

      CREATE TRIGGER IF NOT EXISTS task_events_mutation_journal_insert
      AFTER INSERT ON task_events BEGIN
        INSERT INTO task_event_mutation_journal_state (
          task_id, high_water_cursor, earliest_available_cursor
        ) VALUES (NEW.task_id, 1, 1)
        ON CONFLICT(task_id) DO UPDATE SET high_water_cursor = high_water_cursor + 1;

        INSERT INTO task_event_mutation_journal (task_id, cursor, event_id, operation)
        SELECT NEW.task_id, high_water_cursor, NEW.id, 'insert'
        FROM task_event_mutation_journal_state WHERE task_id = NEW.task_id;
      END;

      CREATE TRIGGER IF NOT EXISTS task_events_mutation_journal_update
      AFTER UPDATE ON task_events
      WHEN OLD.task_id = NEW.task_id AND OLD.id = NEW.id BEGIN
        INSERT INTO task_event_mutation_journal_state (
          task_id, high_water_cursor, earliest_available_cursor
        ) VALUES (NEW.task_id, 1, 1)
        ON CONFLICT(task_id) DO UPDATE SET high_water_cursor = high_water_cursor + 1;

        INSERT INTO task_event_mutation_journal (task_id, cursor, event_id, operation)
        SELECT NEW.task_id, high_water_cursor, NEW.id, 'update'
        FROM task_event_mutation_journal_state WHERE task_id = NEW.task_id;
      END;

      CREATE TRIGGER IF NOT EXISTS task_events_mutation_journal_rekey
      AFTER UPDATE ON task_events
      WHEN OLD.task_id <> NEW.task_id OR OLD.id <> NEW.id BEGIN
        INSERT INTO task_event_mutation_journal_state (
          task_id, high_water_cursor, earliest_available_cursor
        ) VALUES (OLD.task_id, 1, 1)
        ON CONFLICT(task_id) DO UPDATE SET high_water_cursor = high_water_cursor + 1;

        INSERT INTO task_event_mutation_journal (task_id, cursor, event_id, operation)
        SELECT OLD.task_id, high_water_cursor, OLD.id, 'delete'
        FROM task_event_mutation_journal_state WHERE task_id = OLD.task_id;

        INSERT INTO task_event_mutation_journal_state (
          task_id, high_water_cursor, earliest_available_cursor
        ) VALUES (NEW.task_id, 1, 1)
        ON CONFLICT(task_id) DO UPDATE SET high_water_cursor = high_water_cursor + 1;

        INSERT INTO task_event_mutation_journal (task_id, cursor, event_id, operation)
        SELECT NEW.task_id, high_water_cursor, NEW.id, 'update'
        FROM task_event_mutation_journal_state WHERE task_id = NEW.task_id;
      END;

      CREATE TRIGGER IF NOT EXISTS task_events_mutation_journal_delete
      AFTER DELETE ON task_events BEGIN
        INSERT INTO task_event_mutation_journal_state (
          task_id, high_water_cursor, earliest_available_cursor
        ) VALUES (OLD.task_id, 1, 1)
        ON CONFLICT(task_id) DO UPDATE SET high_water_cursor = high_water_cursor + 1;

        INSERT INTO task_event_mutation_journal (task_id, cursor, event_id, operation)
        SELECT OLD.task_id, high_water_cursor, OLD.id, 'delete'
        FROM task_event_mutation_journal_state WHERE task_id = OLD.task_id;
      END;

      -- Keep replay storage bounded per task while retaining a monotonic high-water
      -- cursor. A client older than this window receives cursor_expired and resnapshots.
      CREATE TRIGGER IF NOT EXISTS task_event_mutation_journal_prune
      AFTER INSERT ON task_event_mutation_journal BEGIN
        UPDATE task_event_mutation_journal_state
        SET earliest_available_cursor = MAX(
          earliest_available_cursor,
          NEW.cursor - ${TASK_EVENT_MUTATION_JOURNAL_MAX_ROWS_PER_TASK} + 1
        )
        WHERE task_id = NEW.task_id;

        DELETE FROM task_event_mutation_journal
        WHERE task_id = NEW.task_id
          AND cursor < (
            SELECT earliest_available_cursor
            FROM task_event_mutation_journal_state
            WHERE task_id = NEW.task_id
          );
      END;

      UPDATE task_event_mutation_journal_state
      SET earliest_available_cursor = MAX(
        earliest_available_cursor,
        high_water_cursor - ${TASK_EVENT_MUTATION_JOURNAL_MAX_ROWS_PER_TASK} + 1
      );
      -- Driven from the state rows: only tasks that passed the window and still hold rows
      -- below it are touched. Scanning the whole journal here cost hundreds of ms on every
      -- start, since the insert trigger above already keeps nearly every task in bounds.
      DELETE FROM task_event_mutation_journal
      WHERE task_id IN (
        SELECT s.task_id
        FROM task_event_mutation_journal_state AS s
        WHERE s.earliest_available_cursor > 1
          AND EXISTS (
            SELECT 1
            FROM task_event_mutation_journal AS j
            WHERE j.task_id = s.task_id AND j.cursor < s.earliest_available_cursor
          )
      )
        AND cursor < (
          SELECT earliest_available_cursor
          FROM task_event_mutation_journal_state
          WHERE task_id = task_event_mutation_journal.task_id
        );

      CREATE TABLE IF NOT EXISTS session_progress (
        task_id TEXT PRIMARY KEY,
        state_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_session_progress_updated
        ON session_progress(updated_at DESC);

      CREATE TABLE IF NOT EXISTS agent_security_findings (
        finding_id TEXT PRIMARY KEY,
        schema_version TEXT NOT NULL,
        task_id TEXT,
        session_id TEXT,
        source_agent TEXT NOT NULL,
        source_type TEXT NOT NULL,
        rule_id TEXT NOT NULL,
        rule_version TEXT NOT NULL,
        severity TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        detected_at TEXT NOT NULL,
        observed_at TEXT,
        project_path_hash TEXT,
        record_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS agent_security_decisions (
        decision_id TEXT PRIMARY KEY,
        schema_version TEXT NOT NULL,
        task_id TEXT,
        session_id TEXT,
        tool_call_id TEXT,
        decision TEXT NOT NULL,
        mode TEXT NOT NULL,
        reason TEXT NOT NULL,
        source_agent TEXT NOT NULL,
        finding_ids_json TEXT NOT NULL,
        rule_ids_json TEXT NOT NULL,
        host_outcome TEXT,
        record_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS agent_security_diagnostics (
        id TEXT PRIMARY KEY,
        task_id TEXT,
        level TEXT NOT NULL,
        code TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS agent_security_inventory (
        agent_id TEXT PRIMARY KEY,
        present INTEGER NOT NULL DEFAULT 0,
        wired INTEGER NOT NULL DEFAULT 0,
        live_mode TEXT,
        details_json TEXT NOT NULL,
        checked_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS managed_agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        status TEXT NOT NULL,
        current_version INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS managed_agent_versions (
        agent_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        model_json TEXT,
        system_prompt TEXT NOT NULL,
        execution_mode TEXT NOT NULL,
        runtime_defaults_json TEXT,
        skills_json TEXT,
        mcp_servers_json TEXT,
        team_template_json TEXT,
        metadata_json TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (agent_id, version),
        FOREIGN KEY (agent_id) REFERENCES managed_agents(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS managed_environments (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL,
        config_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS managed_sessions (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        agent_version INTEGER NOT NULL,
        environment_id TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        surface TEXT DEFAULT 'runtime',
        workspace_id TEXT NOT NULL,
        backing_task_id TEXT,
        backing_team_run_id TEXT,
        resumed_from_session_id TEXT,
        latest_summary TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        started_at INTEGER,
        completed_at INTEGER,
        FOREIGN KEY (agent_id) REFERENCES managed_agents(id),
        FOREIGN KEY (environment_id) REFERENCES managed_environments(id),
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
        FOREIGN KEY (backing_task_id) REFERENCES tasks(id),
        FOREIGN KEY (backing_team_run_id) REFERENCES agent_team_runs(id),
        FOREIGN KEY (resumed_from_session_id) REFERENCES managed_sessions(id)
      );

      CREATE TABLE IF NOT EXISTS managed_session_events (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        timestamp INTEGER NOT NULL,
        type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        source_task_id TEXT,
        source_task_event_id TEXT,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (session_id) REFERENCES managed_sessions(id) ON DELETE CASCADE,
        FOREIGN KEY (source_task_id) REFERENCES tasks(id)
      );

      CREATE INDEX IF NOT EXISTS idx_managed_agents_status ON managed_agents(status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_managed_agent_versions_agent ON managed_agent_versions(agent_id, version DESC);
      CREATE INDEX IF NOT EXISTS idx_managed_environments_status ON managed_environments(status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_managed_sessions_environment ON managed_sessions(environment_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_managed_sessions_workspace ON managed_sessions(workspace_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_managed_sessions_task ON managed_sessions(backing_task_id);
      CREATE INDEX IF NOT EXISTS idx_managed_sessions_team_run ON managed_sessions(backing_team_run_id);
      CREATE INDEX IF NOT EXISTS idx_managed_session_events_session_seq ON managed_session_events(session_id, seq ASC);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_managed_session_events_source_task_event
        ON managed_session_events(session_id, source_task_event_id)
        WHERE source_task_event_id IS NOT NULL;

      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        size INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id)
      );

      CREATE TABLE IF NOT EXISTS annotations (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        workspace_id TEXT,
        surface_type TEXT NOT NULL,
        surface_id TEXT,
        body TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        target_ref_json TEXT NOT NULL,
        style_patch_json TEXT,
        artifact_id TEXT,
        screenshot_path TEXT,
        created_by TEXT NOT NULL DEFAULT 'user',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        resolved_at INTEGER,
        resolved_by_event_id TEXT,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE SET NULL,
        FOREIGN KEY (artifact_id) REFERENCES artifacts(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        type TEXT NOT NULL,
        description TEXT NOT NULL,
        details TEXT NOT NULL,
        status TEXT NOT NULL,
        requested_at INTEGER NOT NULL,
        resolved_at INTEGER,
        resolved_by_principal_id TEXT,
        resolved_by_role TEXT,
        FOREIGN KEY (task_id) REFERENCES tasks(id)
      );

      CREATE TABLE IF NOT EXISTS responsibility_action_review_decisions (
        approval_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        request_revision_hash TEXT NOT NULL,
        action TEXT NOT NULL CHECK (action IN ('allow_once', 'deny_once')),
        decided_at INTEGER NOT NULL,
        FOREIGN KEY (approval_id) REFERENCES approvals(id) ON DELETE CASCADE,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS responsibility_action_review_claims (
        approval_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        request_revision_hash TEXT NOT NULL,
        execution_id TEXT NOT NULL,
        outcome TEXT NOT NULL CHECK (outcome IN ('claimed', 'committed', 'uncertain')) DEFAULT 'claimed',
        consumed_at INTEGER NOT NULL,
        committed_at INTEGER,
        FOREIGN KEY (approval_id) REFERENCES responsibility_action_review_decisions(approval_id) ON DELETE CASCADE,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS workspace_permission_rules (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        effect TEXT NOT NULL,
        scope_kind TEXT NOT NULL,
        scope_tool_name TEXT,
        scope_path TEXT,
        scope_prefix TEXT,
        scope_server_name TEXT,
        metadata_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS input_requests (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        questions TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        answers TEXT,
        requested_at INTEGER NOT NULL,
        resolved_at INTEGER,
        FOREIGN KEY (task_id) REFERENCES tasks(id)
      );

      CREATE TABLE IF NOT EXISTS approval_input_links (
        input_id TEXT PRIMARY KEY,
        approval_id TEXT NOT NULL UNIQUE,
        task_id TEXT NOT NULL,
        revision_hash TEXT NOT NULL,
        FOREIGN KEY (input_id) REFERENCES input_requests(id) ON DELETE CASCADE,
        FOREIGN KEY (approval_id) REFERENCES approvals(id) ON DELETE CASCADE,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS skills (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL,
        category TEXT NOT NULL,
        prompt TEXT NOT NULL,
        script_path TEXT,
        parameters TEXT
      );

      CREATE TABLE IF NOT EXISTS llm_models (
        id TEXT PRIMARY KEY,
        key TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        description TEXT NOT NULL,
        anthropic_model_id TEXT NOT NULL,
        bedrock_model_id TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS companies (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        description TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        is_default INTEGER NOT NULL DEFAULT 0,
        default_workspace_id TEXT,
        monthly_budget_cost REAL,
        budget_paused_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (default_workspace_id) REFERENCES workspaces(id)
      );

      CREATE TABLE IF NOT EXISTS goals (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        target_date INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        goal_id TEXT REFERENCES goals(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        description TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        monthly_budget_cost REAL,
        archived_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS project_workspace_links (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        is_primary INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(project_id, workspace_id)
      );

      CREATE TABLE IF NOT EXISTS issues (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        goal_id TEXT REFERENCES goals(id) ON DELETE SET NULL,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        parent_issue_id TEXT REFERENCES issues(id) ON DELETE SET NULL,
        workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
        task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        active_run_id TEXT,
        title TEXT NOT NULL,
        description TEXT,
        status TEXT NOT NULL DEFAULT 'backlog',
        priority INTEGER NOT NULL DEFAULT 1,
        assignee_agent_role_id TEXT REFERENCES agent_roles(id) ON DELETE SET NULL,
        reporter_agent_role_id TEXT REFERENCES agent_roles(id) ON DELETE SET NULL,
        request_depth INTEGER,
        billing_code TEXT,
        metadata TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        completed_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS issue_comments (
        id TEXT PRIMARY KEY,
        issue_id TEXT NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
        author_type TEXT NOT NULL,
        author_agent_role_id TEXT REFERENCES agent_roles(id) ON DELETE SET NULL,
        body TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS heartbeat_runs (
        id TEXT PRIMARY KEY,
        issue_id TEXT REFERENCES issues(id) ON DELETE CASCADE,
        task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        agent_role_id TEXT REFERENCES agent_roles(id) ON DELETE SET NULL,
        workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
        run_type TEXT DEFAULT 'dispatch',
        dispatch_kind TEXT,
        reason TEXT,
        status TEXT NOT NULL,
        summary TEXT,
        error TEXT,
        cost_stats TEXT,
        evidence_refs TEXT,
        resumed_from_run_id TEXT REFERENCES heartbeat_runs(id) ON DELETE SET NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        started_at INTEGER,
        completed_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS heartbeat_run_events (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES heartbeat_runs(id) ON DELETE CASCADE,
        timestamp INTEGER NOT NULL,
        type TEXT NOT NULL,
        payload TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mission_control_items (
        id TEXT PRIMARY KEY,
        fingerprint TEXT NOT NULL UNIQUE,
        category TEXT NOT NULL,
        severity TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        decision TEXT,
        next_step TEXT,
        agent_role_id TEXT,
        agent_name TEXT,
        workspace_id TEXT,
        workspace_name TEXT,
        company_id TEXT,
        company_name TEXT,
        task_id TEXT,
        issue_id TEXT,
        run_id TEXT,
        timestamp INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_mission_control_items_scope
        ON mission_control_items(workspace_id, company_id, timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_mission_control_items_category
        ON mission_control_items(category, severity, timestamp DESC);

      CREATE TABLE IF NOT EXISTS mission_control_item_evidence (
        id TEXT PRIMARY KEY,
        item_id TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_id TEXT,
        title TEXT NOT NULL,
        summary TEXT,
        payload_json TEXT,
        timestamp INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_mission_control_evidence_item
        ON mission_control_item_evidence(item_id, timestamp DESC);

      CREATE TABLE IF NOT EXISTS automation_run_outcomes (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        source_run_id TEXT,
        task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
        company_id TEXT REFERENCES companies(id) ON DELETE SET NULL,
        agent_role_id TEXT REFERENCES agent_roles(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        usefulness TEXT NOT NULL,
        trigger TEXT NOT NULL,
        notification_recommended INTEGER NOT NULL DEFAULT 0,
        notification_reason TEXT,
        notification_delivered_at INTEGER,
        notification_skipped_at INTEGER,
        notification_skip_reason TEXT,
        next_action TEXT,
        metrics_json TEXT,
        evidence_refs_json TEXT,
        change_hash TEXT,
        notification_key TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_automation_outcomes_created
        ON automation_run_outcomes(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_automation_outcomes_company
        ON automation_run_outcomes(company_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_automation_outcomes_workspace
        ON automation_run_outcomes(workspace_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_automation_outcomes_usefulness
        ON automation_run_outcomes(usefulness, created_at DESC);

      CREATE TABLE IF NOT EXISTS company_package_sources (
        id TEXT PRIMARY KEY,
        company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
        source_kind TEXT NOT NULL,
        name TEXT NOT NULL,
        root_uri TEXT NOT NULL,
        local_path TEXT,
        ref TEXT,
        pin TEXT,
        trust_level TEXT NOT NULL DEFAULT 'local',
        status TEXT NOT NULL DEFAULT 'ready',
        notes TEXT,
        last_synced_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(company_id, root_uri)
      );

      CREATE TABLE IF NOT EXISTS company_package_manifests (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL REFERENCES company_package_sources(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        slug TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT,
        relative_path TEXT NOT NULL,
        body TEXT NOT NULL,
        body_hash TEXT NOT NULL,
        frontmatter_json TEXT NOT NULL,
        provenance_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(source_id, relative_path)
      );

      CREATE TABLE IF NOT EXISTS company_org_nodes (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        source_id TEXT REFERENCES company_package_sources(id) ON DELETE CASCADE,
        manifest_id TEXT REFERENCES company_package_manifests(id) ON DELETE SET NULL,
        kind TEXT NOT NULL,
        slug TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT,
        relative_path TEXT,
        parent_node_id TEXT REFERENCES company_org_nodes(id) ON DELETE SET NULL,
        metadata_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS company_org_edges (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        source_id TEXT REFERENCES company_package_sources(id) ON DELETE CASCADE,
        from_node_id TEXT NOT NULL REFERENCES company_org_nodes(id) ON DELETE CASCADE,
        to_node_id TEXT NOT NULL REFERENCES company_org_nodes(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        metadata_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS company_sync_states (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        source_id TEXT REFERENCES company_package_sources(id) ON DELETE CASCADE,
        manifest_id TEXT REFERENCES company_package_manifests(id) ON DELETE SET NULL,
        org_node_id TEXT REFERENCES company_org_nodes(id) ON DELETE CASCADE,
        runtime_entity_kind TEXT NOT NULL,
        runtime_entity_id TEXT NOT NULL,
        sync_status TEXT NOT NULL DEFAULT 'unlinked',
        last_synced_at INTEGER,
        metadata_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      -- Indexes for performance
      CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
      CREATE INDEX IF NOT EXISTS idx_tasks_workspace ON tasks(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_tasks_workspace_created_at
        ON tasks(workspace_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_tasks_created_at
        ON tasks(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_task_session_metadata_archived
        ON task_session_metadata(archived_at);
      CREATE INDEX IF NOT EXISTS idx_hook_sessions_task ON hook_sessions(task_id);
      CREATE INDEX IF NOT EXISTS idx_hook_session_locks_expires ON hook_session_locks(expires_at);
      CREATE INDEX IF NOT EXISTS idx_task_events_task ON task_events(task_id);
      CREATE INDEX IF NOT EXISTS idx_task_events_timestamp
        ON task_events(timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_task_events_type_timestamp_task
        ON task_events(type, timestamp DESC, task_id);
      CREATE INDEX IF NOT EXISTS idx_task_events_task_type_timestamp
        ON task_events(task_id, type, timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_agent_security_findings_task_detected
        ON agent_security_findings(task_id, detected_at DESC);
      CREATE INDEX IF NOT EXISTS idx_agent_security_findings_status_severity
        ON agent_security_findings(status, severity, detected_at DESC);
      CREATE INDEX IF NOT EXISTS idx_agent_security_decisions_task_created
        ON agent_security_decisions(task_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_agent_security_diagnostics_created
        ON agent_security_diagnostics(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_artifacts_task ON artifacts(task_id);
      CREATE INDEX IF NOT EXISTS idx_artifacts_created_id ON artifacts(created_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_annotations_task_status_created
        ON annotations(task_id, status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_annotations_workspace_surface_updated
        ON annotations(workspace_id, surface_type, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_annotations_surface
        ON annotations(surface_type, surface_id);
      CREATE INDEX IF NOT EXISTS idx_annotations_artifact
        ON annotations(artifact_id);
      CREATE INDEX IF NOT EXISTS idx_approvals_task ON approvals(task_id);
      CREATE INDEX IF NOT EXISTS idx_approvals_status ON approvals(status);
      CREATE INDEX IF NOT EXISTS idx_workspace_permission_rules_workspace
        ON workspace_permission_rules(workspace_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_workspace_permission_rules_scope
        ON workspace_permission_rules(workspace_id, scope_kind);
      CREATE INDEX IF NOT EXISTS idx_input_requests_task_status ON input_requests(task_id, status);
      CREATE INDEX IF NOT EXISTS idx_input_requests_requested ON input_requests(requested_at);
      CREATE INDEX IF NOT EXISTS idx_llm_models_active ON llm_models(is_active);
      CREATE INDEX IF NOT EXISTS idx_eval_cases_workspace ON eval_cases(workspace_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_eval_cases_source_task ON eval_cases(source_task_id);
      CREATE INDEX IF NOT EXISTS idx_eval_runs_suite ON eval_runs(suite_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_eval_case_runs_run ON eval_case_runs(run_id);
      CREATE INDEX IF NOT EXISTS idx_eval_case_runs_case ON eval_case_runs(case_id);
      CREATE INDEX IF NOT EXISTS idx_companies_default ON companies(is_default, created_at);
      CREATE INDEX IF NOT EXISTS idx_goals_company ON goals(company_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_projects_company ON projects(company_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_projects_goal ON projects(goal_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_project_workspace_links_project ON project_workspace_links(project_id);
      CREATE INDEX IF NOT EXISTS idx_project_workspace_links_workspace ON project_workspace_links(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_issues_company ON issues(company_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_issues_goal ON issues(goal_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_issues_project ON issues(project_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_issues_workspace ON issues(workspace_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_issues_assignee ON issues(assignee_agent_role_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_issues_status ON issues(status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_issue_comments_issue ON issue_comments(issue_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_company_package_sources_company ON company_package_sources(company_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_company_package_manifests_source ON company_package_manifests(source_id, kind, relative_path);
      CREATE INDEX IF NOT EXISTS idx_company_org_nodes_company ON company_org_nodes(company_id, kind, name);
      CREATE INDEX IF NOT EXISTS idx_company_org_nodes_source ON company_org_nodes(source_id, kind, name);
      CREATE INDEX IF NOT EXISTS idx_company_org_edges_company ON company_org_edges(company_id, kind);
      CREATE INDEX IF NOT EXISTS idx_company_sync_states_company ON company_sync_states(company_id, runtime_entity_kind, runtime_entity_id);
      CREATE INDEX IF NOT EXISTS idx_company_sync_states_org_node ON company_sync_states(org_node_id, runtime_entity_kind);
      -- Channel Gateway tables
      ${CHANNEL_DECISION_SCHEMA}
      ${TEAMS_CONVERSATION_REFERENCE_SCHEMA}

      CREATE TABLE IF NOT EXISTS channels (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0,
        config TEXT NOT NULL,
        security_config TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'disconnected',
        bot_username TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS channel_users (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        channel_user_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        username TEXT,
        allowed INTEGER NOT NULL DEFAULT 0,
        pairing_code TEXT,
        pairing_attempts INTEGER NOT NULL DEFAULT 0,
        pairing_expires_at INTEGER,
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        FOREIGN KEY (channel_id) REFERENCES channels(id),
        UNIQUE(channel_id, channel_user_id)
      );

      CREATE TABLE IF NOT EXISTS channel_sessions (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        user_id TEXT,
        task_id TEXT,
        workspace_id TEXT,
        state TEXT NOT NULL DEFAULT 'idle',
        context TEXT,
        created_at INTEGER NOT NULL,
        last_activity_at INTEGER NOT NULL,
        FOREIGN KEY (channel_id) REFERENCES channels(id),
        FOREIGN KEY (user_id) REFERENCES channel_users(id),
        FOREIGN KEY (task_id) REFERENCES tasks(id),
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
      );

      CREATE TABLE IF NOT EXISTS channel_messages (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        session_id TEXT,
        channel_message_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        user_id TEXT,
        direction TEXT NOT NULL,
        content TEXT NOT NULL,
        attachments TEXT,
        timestamp INTEGER NOT NULL,
        FOREIGN KEY (channel_id) REFERENCES channels(id),
        FOREIGN KEY (session_id) REFERENCES channel_sessions(id),
        FOREIGN KEY (user_id) REFERENCES channel_users(id)
      );

      -- Channel indexes
      CREATE INDEX IF NOT EXISTS idx_channels_type ON channels(type);
      CREATE INDEX IF NOT EXISTS idx_channels_enabled ON channels(enabled);
      CREATE INDEX IF NOT EXISTS idx_channel_users_channel ON channel_users(channel_id);
      CREATE INDEX IF NOT EXISTS idx_channel_users_allowed ON channel_users(allowed);
      CREATE INDEX IF NOT EXISTS idx_channel_sessions_channel ON channel_sessions(channel_id);
      CREATE INDEX IF NOT EXISTS idx_channel_sessions_task ON channel_sessions(task_id);
      CREATE INDEX IF NOT EXISTS idx_channel_sessions_workspace ON channel_sessions(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_channel_sessions_state ON channel_sessions(state);
      CREATE INDEX IF NOT EXISTS idx_channel_messages_session ON channel_messages(session_id);
      CREATE INDEX IF NOT EXISTS idx_channel_messages_chat ON channel_messages(chat_id);

      -- Gateway Infrastructure Tables

      -- Message Queue for reliable delivery
      CREATE TABLE IF NOT EXISTS message_queue (
        id TEXT PRIMARY KEY,
        channel_type TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        message TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        last_attempt_at INTEGER,
        error TEXT,
        created_at INTEGER NOT NULL,
        scheduled_at INTEGER
      );

      -- Scheduled Messages
      CREATE TABLE IF NOT EXISTS scheduled_messages (
        id TEXT PRIMARY KEY,
        channel_type TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        message TEXT NOT NULL,
        scheduled_at INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        sent_message_id TEXT,
        error TEXT,
        created_at INTEGER NOT NULL
      );

      -- Delivery Tracking
      CREATE TABLE IF NOT EXISTS delivery_tracking (
        id TEXT PRIMARY KEY,
        channel_type TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        sent_at INTEGER,
        delivered_at INTEGER,
        read_at INTEGER,
        error TEXT,
        created_at INTEGER NOT NULL
      );

      -- Rate Limits
      CREATE TABLE IF NOT EXISTS rate_limits (
        id TEXT PRIMARY KEY,
        channel_type TEXT NOT NULL,
        user_id TEXT NOT NULL,
        message_count INTEGER NOT NULL DEFAULT 0,
        window_start INTEGER NOT NULL,
        is_limited INTEGER NOT NULL DEFAULT 0,
        limit_expires_at INTEGER,
        UNIQUE(channel_type, user_id)
      );

      -- Audit Log
      CREATE TABLE IF NOT EXISTS audit_log (
        id TEXT PRIMARY KEY,
        timestamp INTEGER NOT NULL,
        action TEXT NOT NULL,
        channel_type TEXT,
        user_id TEXT,
        chat_id TEXT,
        details TEXT,
        severity TEXT NOT NULL DEFAULT 'info'
      );

      -- Gateway Infrastructure Indexes
      CREATE INDEX IF NOT EXISTS idx_message_queue_status ON message_queue(status);
      CREATE INDEX IF NOT EXISTS idx_message_queue_scheduled ON message_queue(scheduled_at);
      CREATE INDEX IF NOT EXISTS idx_scheduled_messages_status ON scheduled_messages(status);
      CREATE INDEX IF NOT EXISTS idx_scheduled_messages_scheduled ON scheduled_messages(scheduled_at);
      CREATE INDEX IF NOT EXISTS idx_delivery_tracking_status ON delivery_tracking(status);
      CREATE INDEX IF NOT EXISTS idx_delivery_tracking_message ON delivery_tracking(message_id);
      CREATE INDEX IF NOT EXISTS idx_rate_limits_user ON rate_limits(channel_type, user_id);
      CREATE INDEX IF NOT EXISTS idx_audit_log_timestamp ON audit_log(timestamp);
      CREATE INDEX IF NOT EXISTS idx_audit_log_action ON audit_log(action);
      CREATE INDEX IF NOT EXISTS idx_audit_log_user ON audit_log(user_id);

      -- Memory System Tables

      -- Core memories table for persistent context
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        task_id TEXT,
        type TEXT NOT NULL,
        content TEXT NOT NULL,
        summary TEXT,
        tokens INTEGER NOT NULL DEFAULT 0,
        is_compressed INTEGER NOT NULL DEFAULT 0,
        is_private INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
        FOREIGN KEY (task_id) REFERENCES tasks(id)
      );

      -- curated_memory_entries and memory_summaries are retired (LegacyMemoryRetirement.ts)
      -- and no longer created.

      -- Local semantic embeddings for hybrid memory retrieval (offline)
      CREATE TABLE IF NOT EXISTS memory_embeddings (
        memory_id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        embedding TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
        FOREIGN KEY (memory_id) REFERENCES memories(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS memory_observation_metadata (
        memory_id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        task_id TEXT,
        origin TEXT NOT NULL DEFAULT 'unknown',
        observation_type TEXT NOT NULL,
        title TEXT NOT NULL,
        subtitle TEXT,
        narrative TEXT NOT NULL,
        facts TEXT NOT NULL DEFAULT '[]',
        concepts TEXT NOT NULL DEFAULT '[]',
        files_read TEXT NOT NULL DEFAULT '[]',
        files_modified TEXT NOT NULL DEFAULT '[]',
        tools TEXT NOT NULL DEFAULT '[]',
        source_event_ids TEXT NOT NULL DEFAULT '[]',
        content_hash TEXT NOT NULL,
        capture_reason TEXT NOT NULL DEFAULT 'memory_capture',
        privacy_state TEXT NOT NULL DEFAULT 'normal',
        generated_by TEXT NOT NULL DEFAULT 'capture',
        migration_status TEXT NOT NULL DEFAULT 'current',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (memory_id) REFERENCES memories(id) ON DELETE CASCADE,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
        FOREIGN KEY (task_id) REFERENCES tasks(id)
      );

      CREATE TABLE IF NOT EXISTS dreaming_runs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        scope_kind TEXT NOT NULL,
        scope_ref TEXT NOT NULL,
        status TEXT NOT NULL,
        trigger_source TEXT NOT NULL,
        trigger_heartbeat_run_id TEXT,
        source_task_id TEXT,
        instructions TEXT,
        summary TEXT,
        evidence_count INTEGER NOT NULL DEFAULT 0,
        candidate_count INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        started_at INTEGER NOT NULL,
        completed_at INTEGER,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
        FOREIGN KEY (source_task_id) REFERENCES tasks(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS dreaming_candidates (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT NOT NULL,
        current_value TEXT,
        proposed_value TEXT NOT NULL,
        rationale TEXT NOT NULL,
        confidence REAL NOT NULL,
        evidence_refs TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        reviewed_at INTEGER,
        resolution TEXT,
        FOREIGN KEY (run_id) REFERENCES dreaming_runs(id) ON DELETE CASCADE,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
      );

      CREATE TABLE IF NOT EXISTS pending_memory_writes (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        task_id TEXT,
        target TEXT NOT NULL,
        action TEXT NOT NULL,
        origin TEXT NOT NULL,
        summary TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        old_value TEXT,
        proposed_value TEXT,
        reason TEXT,
        evidence_json TEXT NOT NULL DEFAULT '[]',
        risk_score REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL,
        reviewed_at INTEGER,
        reviewed_by TEXT,
        resolution TEXT,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
      );

      -- Per-workspace memory settings
      CREATE TABLE IF NOT EXISTS memory_settings (
        workspace_id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 1,
        auto_capture INTEGER NOT NULL DEFAULT 1,
        compression_enabled INTEGER NOT NULL DEFAULT 1,
        retention_days INTEGER NOT NULL DEFAULT 90,
        max_storage_mb INTEGER NOT NULL DEFAULT 100,
        privacy_mode TEXT NOT NULL DEFAULT 'normal',
        excluded_patterns TEXT,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
      );

      -- Box Brain source/index state. Box content is copied into local private
      -- memories only after the user explicitly enables a bounded source.
      CREATE TABLE IF NOT EXISTS box_brain_sources (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        server_id TEXT NOT NULL,
        root_folder_id TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0,
        sync_interval_minutes INTEGER NOT NULL DEFAULT 60,
        max_items_per_run INTEGER NOT NULL DEFAULT 200,
        include_content INTEGER NOT NULL DEFAULT 1,
        use_box_ai_summaries INTEGER NOT NULL DEFAULT 0,
        improvement_enabled INTEGER NOT NULL DEFAULT 1,
        max_content_chars INTEGER NOT NULL DEFAULT 10000,
        last_run_at INTEGER,
        last_success_at INTEGER,
        last_improvement_run_at INTEGER,
        last_error TEXT,
        last_discovered_count INTEGER NOT NULL DEFAULT 0,
        last_indexed_count INTEGER NOT NULL DEFAULT 0,
        last_unchanged_count INTEGER NOT NULL DEFAULT 0,
        last_skipped_count INTEGER NOT NULL DEFAULT 0,
        last_deleted_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(workspace_id, server_id, root_folder_id),
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
      );

      CREATE TABLE IF NOT EXISTS box_brain_items (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        box_id TEXT NOT NULL,
        box_type TEXT NOT NULL,
        name TEXT NOT NULL,
        parent_id TEXT,
        path TEXT,
        etag TEXT,
        version_id TEXT,
        modified_at INTEGER,
        size_bytes INTEGER,
        source_url TEXT NOT NULL,
        content_hash TEXT,
        memory_id TEXT,
        status TEXT NOT NULL DEFAULT 'indexed',
        error TEXT,
        first_seen_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        indexed_at INTEGER,
        deleted_at INTEGER,
        UNIQUE(source_id, box_id),
        FOREIGN KEY (source_id) REFERENCES box_brain_sources(id) ON DELETE CASCADE,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
        FOREIGN KEY (memory_id) REFERENCES memories(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS box_brain_runs (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        status TEXT NOT NULL,
        discovered_count INTEGER NOT NULL DEFAULT 0,
        indexed_count INTEGER NOT NULL DEFAULT 0,
        unchanged_count INTEGER NOT NULL DEFAULT 0,
        skipped_count INTEGER NOT NULL DEFAULT 0,
        deleted_count INTEGER NOT NULL DEFAULT 0,
        improvement_run_id TEXT,
        error TEXT,
        started_at INTEGER NOT NULL,
        completed_at INTEGER,
        FOREIGN KEY (source_id) REFERENCES box_brain_sources(id) ON DELETE CASCADE,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
      );

      -- Memory System Indexes
      CREATE INDEX IF NOT EXISTS idx_memories_workspace ON memories(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_memories_task ON memories(task_id);
      CREATE INDEX IF NOT EXISTS idx_memories_type ON memories(type);
      CREATE INDEX IF NOT EXISTS idx_memories_created ON memories(created_at);
      CREATE INDEX IF NOT EXISTS idx_memories_compressed ON memories(is_compressed);
      CREATE INDEX IF NOT EXISTS idx_memories_workspace_private
        ON memories(workspace_id, is_private, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_memory_embeddings_workspace ON memory_embeddings(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_memory_observation_workspace_created
        ON memory_observation_metadata(workspace_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_memory_observation_type
        ON memory_observation_metadata(workspace_id, observation_type, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_memory_observation_hash
        ON memory_observation_metadata(workspace_id, content_hash, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_memory_observation_privacy
        ON memory_observation_metadata(workspace_id, privacy_state, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_dreaming_runs_workspace
        ON dreaming_runs(workspace_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_dreaming_runs_scope
        ON dreaming_runs(scope_kind, scope_ref, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_dreaming_candidates_run
        ON dreaming_candidates(run_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_dreaming_candidates_workspace_status
        ON dreaming_candidates(workspace_id, status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_pending_memory_writes_workspace_status
        ON pending_memory_writes(workspace_id, status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_box_brain_sources_enabled_due
        ON box_brain_sources(enabled, last_run_at, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_box_brain_sources_workspace
        ON box_brain_sources(workspace_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_box_brain_items_source_status
        ON box_brain_items(source_id, status, last_seen_at DESC);
      CREATE INDEX IF NOT EXISTS idx_box_brain_items_memory
        ON box_brain_items(memory_id);
      CREATE INDEX IF NOT EXISTS idx_box_brain_items_box
        ON box_brain_items(source_id, box_id);
      CREATE INDEX IF NOT EXISTS idx_box_brain_runs_source
        ON box_brain_runs(source_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_box_brain_runs_workspace
        ON box_brain_runs(workspace_id, started_at DESC);

      -- Workspace Markdown Memory Index (for kit notes, docs, and other durable markdown context)
      CREATE TABLE IF NOT EXISTS memory_markdown_files (
        workspace_id TEXT NOT NULL,
        path TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        mtime INTEGER NOT NULL,
        size INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (workspace_id, path),
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
      );

      CREATE TABLE IF NOT EXISTS memory_markdown_chunks (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        path TEXT NOT NULL,
        start_line INTEGER NOT NULL,
        end_line INTEGER NOT NULL,
        text TEXT NOT NULL,
        embedding TEXT NOT NULL,
        mtime INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
      );

      CREATE INDEX IF NOT EXISTS idx_memory_markdown_files_workspace ON memory_markdown_files(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_memory_markdown_files_mtime ON memory_markdown_files(workspace_id, mtime);
      CREATE INDEX IF NOT EXISTS idx_memory_markdown_chunks_workspace ON memory_markdown_chunks(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_memory_markdown_chunks_path ON memory_markdown_chunks(workspace_id, path);
      CREATE INDEX IF NOT EXISTS idx_memory_markdown_chunks_mtime ON memory_markdown_chunks(workspace_id, mtime);

      -- Mailbox domain cache for Inbox Agent
      CREATE TABLE IF NOT EXISTS mailbox_accounts (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        address TEXT NOT NULL,
        display_name TEXT,
        status TEXT NOT NULL DEFAULT 'connected',
        capabilities_json TEXT,
        sync_cursor TEXT,
        classification_initial_batch_at INTEGER,
        last_synced_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mailbox_threads (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        provider_thread_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        subject TEXT NOT NULL,
        snippet TEXT NOT NULL,
        participants_json TEXT,
        labels_json TEXT,
        category TEXT NOT NULL DEFAULT 'other',
        today_bucket TEXT NOT NULL DEFAULT 'more_to_browse',
        domain_category TEXT NOT NULL DEFAULT 'other',
        classification_rationale TEXT,
        priority_score REAL NOT NULL DEFAULT 0,
        urgency_score REAL NOT NULL DEFAULT 0,
        needs_reply INTEGER NOT NULL DEFAULT 0,
        stale_followup INTEGER NOT NULL DEFAULT 0,
        cleanup_candidate INTEGER NOT NULL DEFAULT 0,
        handled INTEGER NOT NULL DEFAULT 0,
        local_inbox_hidden INTEGER NOT NULL DEFAULT 0,
        unread_count INTEGER NOT NULL DEFAULT 0,
        message_count INTEGER NOT NULL DEFAULT 0,
        last_message_at INTEGER NOT NULL,
        last_synced_at INTEGER,
        classification_state TEXT NOT NULL DEFAULT 'pending',
        classification_fingerprint TEXT,
        classification_model_key TEXT,
        classification_prompt_version TEXT,
        classification_confidence REAL NOT NULL DEFAULT 0,
        classification_updated_at INTEGER,
        classification_error TEXT,
        classification_json TEXT,
        sensitive_content_json TEXT,
        metadata_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (account_id) REFERENCES mailbox_accounts(id)
      );

      CREATE TABLE IF NOT EXISTS mailbox_messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        provider_message_id TEXT NOT NULL,
        direction TEXT NOT NULL,
        from_name TEXT,
        from_email TEXT,
        to_json TEXT,
        cc_json TEXT,
        bcc_json TEXT,
        subject TEXT NOT NULL,
        snippet TEXT NOT NULL,
        body_text TEXT NOT NULL,
        received_at INTEGER NOT NULL,
        is_unread INTEGER NOT NULL DEFAULT 0,
        metadata_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES mailbox_threads(id)
      );

      CREATE TABLE IF NOT EXISTS mailbox_attachments (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        provider_message_id TEXT NOT NULL,
        provider_attachment_id TEXT,
        filename TEXT NOT NULL,
        mime_type TEXT,
        size INTEGER,
        extraction_status TEXT NOT NULL DEFAULT 'not_indexed',
        extraction_error TEXT,
        metadata_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES mailbox_threads(id),
        FOREIGN KEY (message_id) REFERENCES mailbox_messages(id)
      );

      CREATE TABLE IF NOT EXISTS mailbox_attachment_text (
        attachment_id TEXT PRIMARY KEY,
        text_content TEXT NOT NULL,
        extraction_mode TEXT NOT NULL,
        extracted_at INTEGER NOT NULL,
        FOREIGN KEY (attachment_id) REFERENCES mailbox_attachments(id)
      );

      CREATE TABLE IF NOT EXISTS mailbox_search_embeddings (
        record_type TEXT NOT NULL,
        record_id TEXT NOT NULL,
        account_id TEXT,
        thread_id TEXT NOT NULL,
        message_id TEXT,
        attachment_id TEXT,
        source_text_hash TEXT NOT NULL,
        embedding_json TEXT NOT NULL,
        snippet TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (record_type, record_id)
      );

      CREATE TABLE IF NOT EXISTS mailbox_folders (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        provider_folder_id TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'custom',
        unread_count INTEGER,
        total_count INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(account_id, provider_folder_id),
        FOREIGN KEY (account_id) REFERENCES mailbox_accounts(id)
      );

      CREATE TABLE IF NOT EXISTS mailbox_labels (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        provider_label_id TEXT NOT NULL,
        name TEXT NOT NULL,
        color TEXT,
        unread_count INTEGER,
        total_count INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(account_id, provider_label_id),
        FOREIGN KEY (account_id) REFERENCES mailbox_accounts(id)
      );

      CREATE TABLE IF NOT EXISTS mailbox_identities (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        provider_identity_id TEXT,
        email TEXT NOT NULL,
        display_name TEXT,
        signature_id TEXT,
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (account_id) REFERENCES mailbox_accounts(id)
      );

      CREATE TABLE IF NOT EXISTS mailbox_signatures (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        name TEXT NOT NULL,
        body_html TEXT,
        body_text TEXT NOT NULL,
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (account_id) REFERENCES mailbox_accounts(id)
      );

      CREATE TABLE IF NOT EXISTS mailbox_compose_drafts (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        thread_id TEXT,
        provider_draft_id TEXT,
        mode TEXT NOT NULL,
        status TEXT NOT NULL,
        subject TEXT NOT NULL,
        body_text TEXT NOT NULL,
        body_html TEXT,
        to_json TEXT NOT NULL,
        cc_json TEXT NOT NULL,
        bcc_json TEXT NOT NULL,
        identity_id TEXT,
        signature_id TEXT,
        attachments_json TEXT,
        scheduled_at INTEGER,
        send_after INTEGER,
        latest_error TEXT,
        metadata_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (account_id) REFERENCES mailbox_accounts(id),
        FOREIGN KEY (thread_id) REFERENCES mailbox_threads(id)
      );

      CREATE TABLE IF NOT EXISTS mailbox_outgoing_messages (
        id TEXT PRIMARY KEY,
        draft_id TEXT,
        account_id TEXT NOT NULL,
        status TEXT NOT NULL,
        provider_message_id TEXT,
        scheduled_at INTEGER,
        send_after INTEGER,
        latest_error TEXT,
        metadata_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (draft_id) REFERENCES mailbox_compose_drafts(id),
        FOREIGN KEY (account_id) REFERENCES mailbox_accounts(id)
      );

      CREATE TABLE IF NOT EXISTS mailbox_queued_actions (
        id TEXT PRIMARY KEY,
        account_id TEXT,
        thread_id TEXT,
        draft_id TEXT,
        action_type TEXT NOT NULL,
        status TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at INTEGER,
        latest_error TEXT,
        undo_of_action_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (account_id) REFERENCES mailbox_accounts(id),
        FOREIGN KEY (thread_id) REFERENCES mailbox_threads(id),
        FOREIGN KEY (draft_id) REFERENCES mailbox_compose_drafts(id)
      );

      CREATE TABLE IF NOT EXISTS mailbox_client_settings (
        id TEXT PRIMARY KEY,
        remote_content_policy TEXT NOT NULL DEFAULT 'load',
        send_delay_seconds INTEGER NOT NULL DEFAULT 30,
        sync_recent_days INTEGER NOT NULL DEFAULT 30,
        attachment_cache TEXT NOT NULL DEFAULT 'metadata_on_demand',
        notifications TEXT NOT NULL DEFAULT 'needs_reply',
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mailbox_summaries (
        thread_id TEXT PRIMARY KEY,
        summary_text TEXT NOT NULL,
        key_asks_json TEXT,
        extracted_questions_json TEXT,
        suggested_next_action TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES mailbox_threads(id)
      );

      CREATE TABLE IF NOT EXISTS mailbox_drafts (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        subject TEXT NOT NULL,
        body_text TEXT NOT NULL,
        tone TEXT NOT NULL,
        rationale TEXT NOT NULL,
        schedule_notes TEXT,
        metadata_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES mailbox_threads(id)
      );

      CREATE TABLE IF NOT EXISTS mailbox_action_proposals (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        proposal_type TEXT NOT NULL,
        title TEXT NOT NULL,
        reasoning TEXT NOT NULL,
        preview_json TEXT,
        status TEXT NOT NULL DEFAULT 'suggested',
        metadata_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES mailbox_threads(id)
      );

      CREATE TABLE IF NOT EXISTS mailbox_contacts (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        name TEXT,
        company TEXT,
        role TEXT,
        encryption_preference TEXT,
        policy_flags_json TEXT,
        crm_links_json TEXT,
        learned_facts_json TEXT,
        response_tendency TEXT,
        last_interaction_at INTEGER,
        open_commitments INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (account_id) REFERENCES mailbox_accounts(id)
      );

      CREATE TABLE IF NOT EXISTS mailbox_commitments (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        message_id TEXT,
        title TEXT NOT NULL,
        due_at INTEGER,
        state TEXT NOT NULL DEFAULT 'suggested',
        owner_email TEXT,
        source_excerpt TEXT,
        metadata_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES mailbox_threads(id)
      );

      CREATE TABLE IF NOT EXISTS mailbox_events (
        id TEXT PRIMARY KEY,
        fingerprint TEXT NOT NULL UNIQUE,
        workspace_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        account_id TEXT,
        thread_id TEXT,
        provider TEXT,
        subject TEXT,
        summary_text TEXT,
        evidence_refs_json TEXT,
        payload_json TEXT NOT NULL,
        duplicate_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agentmail_workspace_pods (
        workspace_id TEXT PRIMARY KEY,
        pod_id TEXT NOT NULL UNIQUE,
        pod_name TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
      );

      CREATE TABLE IF NOT EXISTS agentmail_inboxes (
        workspace_id TEXT NOT NULL,
        pod_id TEXT NOT NULL,
        inbox_id TEXT NOT NULL,
        email TEXT,
        display_name TEXT,
        client_id TEXT,
        metadata_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (pod_id, inbox_id),
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
      );

      CREATE TABLE IF NOT EXISTS agentmail_domains (
        domain_id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        pod_id TEXT NOT NULL,
        domain TEXT NOT NULL,
        status TEXT,
        feedback_enabled INTEGER NOT NULL DEFAULT 0,
        records_json TEXT,
        client_id TEXT,
        metadata_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
      );

      CREATE TABLE IF NOT EXISTS agentmail_lists (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        pod_id TEXT,
        inbox_id TEXT,
        direction TEXT NOT NULL,
        list_type TEXT NOT NULL,
        entry_value TEXT NOT NULL,
        entry_type TEXT,
        reason TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
      );

      CREATE TABLE IF NOT EXISTS agentmail_api_keys (
        api_key_id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        pod_id TEXT,
        inbox_id TEXT,
        name TEXT,
        prefix TEXT NOT NULL,
        permissions_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
      );

      CREATE TABLE IF NOT EXISTS agentmail_realtime_state (
        id TEXT PRIMARY KEY,
        connection_state TEXT NOT NULL,
        last_event_at INTEGER,
        last_error TEXT,
        subscribed_inboxes_json TEXT,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS contact_identities (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        primary_email TEXT,
        company_hint TEXT,
        kg_entity_id TEXT,
        confidence REAL NOT NULL DEFAULT 0.5,
        metadata_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS contact_identity_handles (
        id TEXT PRIMARY KEY,
        contact_identity_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        handle_type TEXT NOT NULL,
        normalized_value TEXT NOT NULL,
        display_value TEXT NOT NULL,
        source TEXT NOT NULL,
        channel_id TEXT,
        channel_type TEXT,
        channel_user_id TEXT,
        metadata_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (contact_identity_id) REFERENCES contact_identities(id)
      );

      CREATE TABLE IF NOT EXISTS contact_identity_suggestions (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        contact_identity_id TEXT NOT NULL,
        handle_type TEXT NOT NULL,
        normalized_value TEXT NOT NULL,
        display_value TEXT NOT NULL,
        source TEXT NOT NULL,
        source_label TEXT NOT NULL,
        channel_id TEXT,
        channel_type TEXT,
        channel_user_id TEXT,
        confidence REAL NOT NULL,
        status TEXT NOT NULL DEFAULT 'suggested',
        reason_codes_json TEXT NOT NULL,
        metadata_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (contact_identity_id) REFERENCES contact_identities(id)
      );

      CREATE TABLE IF NOT EXISTS contact_identity_audit (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        contact_identity_id TEXT,
        handle_id TEXT,
        suggestion_id TEXT,
        action TEXT NOT NULL,
        detail_json TEXT,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (contact_identity_id) REFERENCES contact_identities(id),
        FOREIGN KEY (handle_id) REFERENCES contact_identity_handles(id),
        FOREIGN KEY (suggestion_id) REFERENCES contact_identity_suggestions(id)
      );

      CREATE TABLE IF NOT EXISTS mailbox_automations (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT,
        thread_id TEXT,
        source TEXT NOT NULL,
        recipe_json TEXT NOT NULL,
        backing_trigger_id TEXT,
        backing_cron_job_id TEXT,
        latest_outcome TEXT,
        latest_fire_at INTEGER,
        latest_run_at INTEGER,
        next_run_at INTEGER,
        latest_error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mailbox_automation_audit (
        id TEXT PRIMARY KEY,
        automation_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        detail_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mailbox_mission_control_handoffs (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        company_id TEXT NOT NULL,
        company_name TEXT NOT NULL,
        operator_role_id TEXT NOT NULL,
        operator_display_name TEXT NOT NULL,
        issue_id TEXT NOT NULL,
        issue_title TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'mailbox_handoff',
        latest_outcome TEXT,
        latest_wake_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mailbox_snippets (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        shortcut TEXT NOT NULL,
        body_text TEXT NOT NULL,
        subject_hint TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mailbox_saved_views (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        instructions TEXT NOT NULL,
        seed_thread_id TEXT,
        show_in_inbox INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mailbox_saved_view_threads (
        view_id TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        score REAL,
        PRIMARY KEY (view_id, thread_id)
      );

      CREATE TABLE IF NOT EXISTS mailbox_triage_feedback (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        feedback_kind TEXT NOT NULL,
        payload_json TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_mailbox_snippets_workspace ON mailbox_snippets(workspace_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_mailbox_snippets_workspace_shortcut ON mailbox_snippets(workspace_id, shortcut);
      CREATE INDEX IF NOT EXISTS idx_mailbox_saved_views_workspace ON mailbox_saved_views(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_mailbox_saved_view_threads_thread ON mailbox_saved_view_threads(thread_id);
      CREATE INDEX IF NOT EXISTS idx_mailbox_saved_view_threads_view ON mailbox_saved_view_threads(view_id);
      CREATE INDEX IF NOT EXISTS idx_mailbox_triage_feedback_thread ON mailbox_triage_feedback(thread_id, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_mailbox_threads_account ON mailbox_threads(account_id);
      CREATE INDEX IF NOT EXISTS idx_mailbox_threads_priority ON mailbox_threads(priority_score DESC, urgency_score DESC, last_message_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mailbox_threads_flags ON mailbox_threads(needs_reply, cleanup_candidate, stale_followup);
      CREATE INDEX IF NOT EXISTS idx_mailbox_messages_thread ON mailbox_messages(thread_id, received_at);
      -- Sync reconciles each message by provider id; without this every message scanned the table.
      CREATE INDEX IF NOT EXISTS idx_mailbox_messages_provider_message
        ON mailbox_messages(provider_message_id);
      CREATE INDEX IF NOT EXISTS idx_mailbox_attachments_thread ON mailbox_attachments(thread_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mailbox_attachments_message ON mailbox_attachments(message_id);
      CREATE INDEX IF NOT EXISTS idx_mailbox_attachments_status ON mailbox_attachments(extraction_status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mailbox_search_embeddings_thread ON mailbox_search_embeddings(thread_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mailbox_search_embeddings_account ON mailbox_search_embeddings(account_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mailbox_folders_account ON mailbox_folders(account_id, role, name);
      CREATE INDEX IF NOT EXISTS idx_mailbox_labels_account ON mailbox_labels(account_id, name);
      CREATE INDEX IF NOT EXISTS idx_mailbox_identities_account ON mailbox_identities(account_id, is_default DESC);
      CREATE INDEX IF NOT EXISTS idx_mailbox_signatures_account ON mailbox_signatures(account_id, is_default DESC);
      CREATE INDEX IF NOT EXISTS idx_mailbox_compose_drafts_account ON mailbox_compose_drafts(account_id, status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mailbox_compose_drafts_thread ON mailbox_compose_drafts(thread_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mailbox_outgoing_status ON mailbox_outgoing_messages(status, send_after, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mailbox_queued_actions_status ON mailbox_queued_actions(status, next_attempt_at, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mailbox_queued_actions_thread ON mailbox_queued_actions(thread_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mailbox_drafts_thread ON mailbox_drafts(thread_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mailbox_proposals_thread ON mailbox_action_proposals(thread_id, status, proposal_type);
      CREATE INDEX IF NOT EXISTS idx_mailbox_commitments_thread ON mailbox_commitments(thread_id, state, due_at);
      CREATE INDEX IF NOT EXISTS idx_mailbox_contacts_email ON mailbox_contacts(email);
      CREATE INDEX IF NOT EXISTS idx_mailbox_events_workspace ON mailbox_events(workspace_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mailbox_events_thread ON mailbox_events(thread_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_agentmail_inboxes_workspace ON agentmail_inboxes(workspace_id, pod_id);
      CREATE INDEX IF NOT EXISTS idx_agentmail_domains_workspace ON agentmail_domains(workspace_id, pod_id);
      CREATE INDEX IF NOT EXISTS idx_agentmail_lists_workspace ON agentmail_lists(workspace_id, inbox_id, direction, list_type);
      CREATE INDEX IF NOT EXISTS idx_agentmail_api_keys_workspace ON agentmail_api_keys(workspace_id, inbox_id);
      CREATE INDEX IF NOT EXISTS idx_contact_identities_workspace ON contact_identities(workspace_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_contact_identities_email ON contact_identities(primary_email);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_contact_identity_handles_unique
        ON contact_identity_handles(workspace_id, handle_type, normalized_value);
      CREATE INDEX IF NOT EXISTS idx_contact_identity_handles_identity
        ON contact_identity_handles(contact_identity_id, handle_type);
      CREATE INDEX IF NOT EXISTS idx_contact_identity_handles_channel
        ON contact_identity_handles(channel_type, channel_user_id);
      CREATE INDEX IF NOT EXISTS idx_contact_identity_suggestions_workspace
        ON contact_identity_suggestions(workspace_id, status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_contact_identity_suggestions_identity
        ON contact_identity_suggestions(contact_identity_id, status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_contact_identity_audit_identity
        ON contact_identity_audit(contact_identity_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mailbox_automations_workspace ON mailbox_automations(workspace_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mailbox_automations_thread ON mailbox_automations(thread_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mailbox_automations_kind ON mailbox_automations(kind, status);
      CREATE INDEX IF NOT EXISTS idx_mailbox_automations_trigger ON mailbox_automations(backing_trigger_id);
      CREATE INDEX IF NOT EXISTS idx_mailbox_automations_cron ON mailbox_automations(backing_cron_job_id);
      CREATE INDEX IF NOT EXISTS idx_mailbox_automation_audit_automation
        ON mailbox_automation_audit(automation_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mailbox_mc_handoffs_thread
        ON mailbox_mission_control_handoffs(thread_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mailbox_mc_handoffs_issue
        ON mailbox_mission_control_handoffs(issue_id);
      CREATE INDEX IF NOT EXISTS idx_mailbox_mc_handoffs_company_operator
        ON mailbox_mission_control_handoffs(company_id, operator_role_id, updated_at DESC);
    `);

    this.upgradeMemoryEmbeddingsCascade();

    // Initialize FTS5 for memory search (separate exec to handle if not supported)
    this.initializeMemoryFTS();
    this.initializeMarkdownMemoryFTS();
    this.initializeMailboxSearchFTS();
    // Run migrations for task-retry tracking columns (SQLite ALTER TABLE ADD COLUMN is safe if column exists)
    this.runMigrations();
    this.upgradeTaskReferenceForeignKeysToSetNull();
    this.initializeKnowledgeGraphFTS();
    this.upgradeKnowledgeGraphQuality();
    this.dropRetiredFeatureTables();
    this.migrateMemoryPayloadTables();
    this.initializeMemoryItems();
    this.ensureForeignKeyChildIndexes();

    // Seed default models if table is empty
    this.seedDefaultModels();
  }

  private initializeMemoryFTS() {
    // Create FTS5 virtual table for full-text search on memories
    // Using external content table pattern for efficiency
    try {
      this.db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
          content,
          summary,
          content='memories',
          content_rowid='rowid'
        );

        -- Trigger to keep FTS in sync on INSERT
        CREATE TRIGGER IF NOT EXISTS memories_fts_insert AFTER INSERT ON memories BEGIN
          INSERT INTO memories_fts(rowid, content, summary)
          VALUES (NEW.rowid, NEW.content, NEW.summary);
        END;

        -- Trigger to keep FTS in sync on DELETE
        CREATE TRIGGER IF NOT EXISTS memories_fts_delete AFTER DELETE ON memories BEGIN
          INSERT INTO memories_fts(memories_fts, rowid, content, summary)
          VALUES('delete', OLD.rowid, OLD.content, OLD.summary);
        END;

        -- Trigger to keep FTS in sync on UPDATE (indexed columns only, DATA-8)
        CREATE TRIGGER IF NOT EXISTS memories_fts_update
        AFTER UPDATE OF content, summary ON memories BEGIN
          INSERT INTO memories_fts(memories_fts, rowid, content, summary)
          VALUES('delete', OLD.rowid, OLD.content, OLD.summary);
          INSERT INTO memories_fts(rowid, content, summary)
          VALUES (NEW.rowid, NEW.content, NEW.summary);
        END;
      `);
      this.upgradeMemoriesFtsUpdateTrigger();
    } catch (error) {
      // FTS5 might not be available in all SQLite builds
      schemaLogger.warn(
        "[DatabaseManager] FTS5 initialization failed, full-text search will be disabled:",
        error,
      );
    }
    this.ensureMemoryChildCleanupTrigger();

    try {
      this.db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS memory_observation_metadata_fts USING fts5(
          title,
          subtitle,
          narrative,
          facts,
          concepts,
          files_read,
          files_modified,
          tools,
          content='memory_observation_metadata',
          content_rowid='rowid'
        );

        CREATE TRIGGER IF NOT EXISTS memory_observation_metadata_fts_insert
        AFTER INSERT ON memory_observation_metadata BEGIN
          INSERT INTO memory_observation_metadata_fts(
            rowid, title, subtitle, narrative, facts, concepts, files_read, files_modified, tools
          )
          VALUES (
            NEW.rowid, NEW.title, NEW.subtitle, NEW.narrative, NEW.facts, NEW.concepts,
            NEW.files_read, NEW.files_modified, NEW.tools
          );
        END;

        CREATE TRIGGER IF NOT EXISTS memory_observation_metadata_fts_delete
        AFTER DELETE ON memory_observation_metadata BEGIN
          INSERT INTO memory_observation_metadata_fts(
            memory_observation_metadata_fts, rowid, title, subtitle, narrative, facts, concepts, files_read, files_modified, tools
          )
          VALUES (
            'delete', OLD.rowid, OLD.title, OLD.subtitle, OLD.narrative, OLD.facts, OLD.concepts,
            OLD.files_read, OLD.files_modified, OLD.tools
          );
        END;

        CREATE TRIGGER IF NOT EXISTS memory_observation_metadata_fts_update
        AFTER UPDATE OF ${OBSERVATION_FTS_COLUMNS} ON memory_observation_metadata BEGIN
          INSERT INTO memory_observation_metadata_fts(
            memory_observation_metadata_fts, rowid, title, subtitle, narrative, facts, concepts, files_read, files_modified, tools
          )
          VALUES (
            'delete', OLD.rowid, OLD.title, OLD.subtitle, OLD.narrative, OLD.facts, OLD.concepts,
            OLD.files_read, OLD.files_modified, OLD.tools
          );
          INSERT INTO memory_observation_metadata_fts(
            rowid, title, subtitle, narrative, facts, concepts, files_read, files_modified, tools
          )
          VALUES (
            NEW.rowid, NEW.title, NEW.subtitle, NEW.narrative, NEW.facts, NEW.concepts,
            NEW.files_read, NEW.files_modified, NEW.tools
          );
        END;
      `);
      this.upgradeObservationFtsUpdateTrigger();
    } catch (error) {
      schemaLogger.warn(
        "[DatabaseManager] Observation metadata FTS5 initialization failed:",
        error,
      );
    }
  }

  private initializeMarkdownMemoryFTS() {
    // Optional FTS5 index for workspace markdown notes (kit files, docs, etc).
    // When unavailable, MarkdownMemoryIndexService falls back to LIKE-based search.
    try {
      this.db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS memory_markdown_chunks_fts USING fts5(
          text,
          chunk_id UNINDEXED,
          workspace_id UNINDEXED,
          path UNINDEXED,
          start_line UNINDEXED,
          end_line UNINDEXED
        );
      `);
    } catch (error) {
      schemaLogger.warn(
        "[DatabaseManager] Markdown FTS5 initialization failed, markdown full-text search will be limited:",
        error,
      );
    }
  }

  private initializeMailboxSearchFTS() {
    initializeMailboxSearchIndex(this.db, (message, error) => schemaLogger.warn(message, error));
  }

  private runMigrations() {
    // Migration: Preserve the human principal and role that resolved an approval.
    for (const sql of [
      "ALTER TABLE approvals ADD COLUMN resolved_by_principal_id TEXT",
      "ALTER TABLE approvals ADD COLUMN resolved_by_role TEXT",
    ]) {
      try {
        this.db.exec(sql);
      } catch {
        // Column already exists, ignore.
      }
    }

    // Migration: Add stable automation outcome identity fields before the
    // notification-key index is created on older databases.
    for (const sql of [
      "ALTER TABLE automation_run_outcomes ADD COLUMN change_hash TEXT",
      "ALTER TABLE automation_run_outcomes ADD COLUMN notification_key TEXT",
      "ALTER TABLE automation_run_outcomes ADD COLUMN notification_skipped_at INTEGER",
      "ALTER TABLE automation_run_outcomes ADD COLUMN notification_skip_reason TEXT",
    ]) {
      try {
        this.db.exec(sql);
      } catch {
        // Column already exists, or the table will be created by the core schema.
      }
    }
    try {
      this.db.exec(
        "CREATE INDEX IF NOT EXISTS idx_automation_outcomes_notification_key ON automation_run_outcomes(notification_key, created_at DESC)",
      );
    } catch {
      // The table may be unavailable only during a partial/legacy startup.
    }

    // Migration: Add task-retry tracking columns to tasks table
    // SQLite ALTER TABLE ADD COLUMN fails if column exists, so we catch and ignore
    const taskRetryColumns = [
      "ALTER TABLE tasks ADD COLUMN success_criteria TEXT",
      "ALTER TABLE tasks ADD COLUMN max_attempts INTEGER DEFAULT 3",
      "ALTER TABLE tasks ADD COLUMN current_attempt INTEGER DEFAULT 1",
    ];

    for (const sql of taskRetryColumns) {
      try {
        this.db.exec(sql);
      } catch {
        // Column already exists, ignore
      }
    }

    // Migration: Add last_used_at to workspaces for recency ordering
    try {
      this.db.exec("ALTER TABLE workspaces ADD COLUMN last_used_at INTEGER");
    } catch {
      // Column already exists, ignore
    }

    // Migration: Add Sub-Agent / Parallel Agent columns to tasks table
    const subAgentColumns = [
      "ALTER TABLE tasks ADD COLUMN parent_task_id TEXT REFERENCES tasks(id)",
      'ALTER TABLE tasks ADD COLUMN agent_type TEXT DEFAULT "main"',
      "ALTER TABLE tasks ADD COLUMN agent_config TEXT",
      "ALTER TABLE tasks ADD COLUMN depth INTEGER DEFAULT 0",
      "ALTER TABLE tasks ADD COLUMN result_summary TEXT",
    ];

    for (const sql of subAgentColumns) {
      try {
        this.db.exec(sql);
      } catch {
        // Column already exists, ignore
      }
    }

    // Migration: Add strategy routing + execution result metadata columns to tasks table
    const strategyAndResultColumns = [
      "ALTER TABLE tasks ADD COLUMN completed_at INTEGER",
      "ALTER TABLE tasks ADD COLUMN raw_prompt TEXT",
      "ALTER TABLE tasks ADD COLUMN strategy_lock INTEGER DEFAULT 0",
      "ALTER TABLE tasks ADD COLUMN budget_profile TEXT",
      "ALTER TABLE tasks ADD COLUMN terminal_status TEXT",
      "ALTER TABLE tasks ADD COLUMN failure_class TEXT",
      "ALTER TABLE tasks ADD COLUMN last_run_duration_ms INTEGER",
      "ALTER TABLE tasks ADD COLUMN best_known_outcome TEXT",
      "ALTER TABLE tasks ADD COLUMN budget_usage TEXT",
      "ALTER TABLE tasks ADD COLUMN continuation_count INTEGER DEFAULT 0",
      "ALTER TABLE tasks ADD COLUMN continuation_window INTEGER DEFAULT 1",
      "ALTER TABLE tasks ADD COLUMN lifetime_turns_used INTEGER DEFAULT 0",
      "ALTER TABLE tasks ADD COLUMN last_progress_score REAL",
      "ALTER TABLE tasks ADD COLUMN auto_continue_block_reason TEXT",
      "ALTER TABLE tasks ADD COLUMN awaiting_user_input_reason_code TEXT",
      "ALTER TABLE tasks ADD COLUMN compaction_count INTEGER DEFAULT 0",
      "ALTER TABLE tasks ADD COLUMN last_compaction_at INTEGER",
      "ALTER TABLE tasks ADD COLUMN last_compaction_tokens_before INTEGER",
      "ALTER TABLE tasks ADD COLUMN last_compaction_tokens_after INTEGER",
      "ALTER TABLE tasks ADD COLUMN no_progress_streak INTEGER DEFAULT 0",
      "ALTER TABLE tasks ADD COLUMN last_loop_fingerprint TEXT",
      "ALTER TABLE tasks ADD COLUMN risk_level TEXT",
      "ALTER TABLE tasks ADD COLUMN eval_case_id TEXT",
      "ALTER TABLE tasks ADD COLUMN eval_run_id TEXT",
    ];

    for (const sql of strategyAndResultColumns) {
      try {
        this.db.exec(sql);
      } catch {
        // Column already exists, ignore
      }
    }

    // Migration: Task timeline v2 columns
    const taskEventColumns = [
      "ALTER TABLE task_events ADD COLUMN schema_version INTEGER NOT NULL DEFAULT 2",
      "ALTER TABLE task_events ADD COLUMN event_id TEXT",
      "ALTER TABLE task_events ADD COLUMN seq INTEGER",
      "ALTER TABLE task_events ADD COLUMN ts INTEGER",
      "ALTER TABLE task_events ADD COLUMN status TEXT",
      "ALTER TABLE task_events ADD COLUMN step_id TEXT",
      "ALTER TABLE task_events ADD COLUMN group_id TEXT",
      "ALTER TABLE task_events ADD COLUMN actor TEXT",
      "ALTER TABLE task_events ADD COLUMN legacy_type TEXT",
    ];

    for (const sql of taskEventColumns) {
      try {
        this.db.exec(sql);
      } catch {
        // Column already exists, ignore
      }
    }

    try {
      this.db.exec(
        "CREATE INDEX IF NOT EXISTS idx_task_events_task_seq ON task_events(task_id, seq)",
      );
    } catch {
      // Index already exists, ignore
    }
    try {
      this.db.exec(
        "CREATE INDEX IF NOT EXISTS idx_task_events_task_seq_timestamp ON task_events(task_id, seq, timestamp)",
      );
    } catch {
      // Index already exists, ignore
    }

    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS managed_agents (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT,
          status TEXT NOT NULL,
          current_version INTEGER NOT NULL DEFAULT 1,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS managed_agent_versions (
          agent_id TEXT NOT NULL,
          version INTEGER NOT NULL,
          model_json TEXT,
          system_prompt TEXT NOT NULL,
          execution_mode TEXT NOT NULL,
          runtime_defaults_json TEXT,
          skills_json TEXT,
          mcp_servers_json TEXT,
          team_template_json TEXT,
          metadata_json TEXT,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (agent_id, version),
          FOREIGN KEY (agent_id) REFERENCES managed_agents(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS managed_environments (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          kind TEXT NOT NULL,
          revision INTEGER NOT NULL DEFAULT 1,
          status TEXT NOT NULL,
          config_json TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS managed_sessions (
          id TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL,
          agent_version INTEGER NOT NULL,
          environment_id TEXT NOT NULL,
          title TEXT NOT NULL,
          status TEXT NOT NULL,
          surface TEXT DEFAULT 'runtime',
          workspace_id TEXT NOT NULL,
          backing_task_id TEXT,
          backing_team_run_id TEXT,
          resumed_from_session_id TEXT,
          latest_summary TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          started_at INTEGER,
          completed_at INTEGER,
          FOREIGN KEY (agent_id) REFERENCES managed_agents(id),
          FOREIGN KEY (environment_id) REFERENCES managed_environments(id),
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
          FOREIGN KEY (backing_task_id) REFERENCES tasks(id),
          FOREIGN KEY (backing_team_run_id) REFERENCES agent_team_runs(id),
          FOREIGN KEY (resumed_from_session_id) REFERENCES managed_sessions(id)
        );

        CREATE TABLE IF NOT EXISTS managed_session_events (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          seq INTEGER NOT NULL,
          timestamp INTEGER NOT NULL,
          type TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          source_task_id TEXT,
          source_task_event_id TEXT,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (session_id) REFERENCES managed_sessions(id) ON DELETE CASCADE,
          FOREIGN KEY (source_task_id) REFERENCES tasks(id)
        );

        CREATE INDEX IF NOT EXISTS idx_managed_agents_status
          ON managed_agents(status, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_managed_agent_versions_agent
          ON managed_agent_versions(agent_id, version DESC);
        CREATE INDEX IF NOT EXISTS idx_managed_environments_status
          ON managed_environments(status, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_managed_sessions_environment
          ON managed_sessions(environment_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_managed_sessions_workspace
          ON managed_sessions(workspace_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_managed_sessions_task
          ON managed_sessions(backing_task_id);
        CREATE INDEX IF NOT EXISTS idx_managed_sessions_team_run
          ON managed_sessions(backing_team_run_id);
        CREATE INDEX IF NOT EXISTS idx_managed_session_events_session_seq
          ON managed_session_events(session_id, seq ASC);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_managed_session_events_source_task_event
          ON managed_session_events(session_id, source_task_event_id)
          WHERE source_task_event_id IS NOT NULL;
      `);
      try {
        this.db.exec("ALTER TABLE managed_sessions ADD COLUMN surface TEXT DEFAULT 'runtime'");
      } catch {
        // Column already exists.
      }
      this.db.exec(`
        CREATE INDEX IF NOT EXISTS idx_managed_sessions_agent_surface
          ON managed_sessions(agent_id, surface, created_at DESC);
      `);
    } catch (error) {
      schemaLogger.error("[DatabaseManager] Failed managed agents migration:", error);
    }

    // Durable WorkContext containers group related tasks and managed sessions
    // without duplicating their transcripts or runtime snapshots.
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS work_contexts (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          name TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active',
          active_task_id TEXT,
          active_managed_session_id TEXT,
          state_json TEXT NOT NULL DEFAULT '{}',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          archived_at INTEGER,
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS work_context_members (
          id TEXT PRIMARY KEY,
          context_id TEXT NOT NULL,
          task_id TEXT,
          managed_session_id TEXT,
          role TEXT NOT NULL DEFAULT 'primary',
          created_at INTEGER NOT NULL,
          FOREIGN KEY (context_id) REFERENCES work_contexts(id) ON DELETE CASCADE,
          FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
          CHECK (task_id IS NOT NULL OR managed_session_id IS NOT NULL)
        );

        CREATE INDEX IF NOT EXISTS idx_work_contexts_workspace_updated
          ON work_contexts(workspace_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_work_context_members_context
          ON work_context_members(context_id, created_at ASC);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_work_context_members_task
          ON work_context_members(task_id)
          WHERE task_id IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_work_context_members_managed_session
          ON work_context_members(managed_session_id)
          WHERE managed_session_id IS NOT NULL;
      `);
    } catch (error) {
      schemaLogger.error("[DatabaseManager] Failed WorkContext migration:", error);
    }

    // Canonical WorkSession -> Turn -> Item protocol.  Task/TaskEvent remain
    // the compatibility projection while this append-first stream is rolled
    // out additively.  All sequence and idempotency constraints live in
    // SQLite so concurrent transports cannot manufacture duplicate positions.
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS work_sessions (
          id TEXT PRIMARY KEY,
          task_id TEXT UNIQUE,
          workspace_id TEXT NOT NULL,
          protocol_version INTEGER NOT NULL DEFAULT 1,
          status TEXT NOT NULL DEFAULT 'pending',
          current_turn_id TEXT,
          last_sequence INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL,
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS work_session_turns (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          task_id TEXT,
          ordinal INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          actor TEXT NOT NULL DEFAULT 'system',
          idempotency_key TEXT,
          started_at INTEGER NOT NULL,
          completed_at INTEGER,
          terminal_reason TEXT,
          UNIQUE (session_id, ordinal),
          FOREIGN KEY (session_id) REFERENCES work_sessions(id) ON DELETE CASCADE,
          FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS work_session_items (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          turn_id TEXT NOT NULL,
          sequence INTEGER NOT NULL,
          kind TEXT NOT NULL,
          actor TEXT NOT NULL DEFAULT 'system',
          payload_json TEXT NOT NULL DEFAULT '{}',
          causal_parent_item_id TEXT,
          idempotency_key TEXT,
          source_event_id TEXT,
          policy_snapshot_json TEXT,
          redaction_class TEXT NOT NULL DEFAULT 'standard',
          status TEXT,
          created_at INTEGER NOT NULL,
          UNIQUE (session_id, sequence),
          FOREIGN KEY (session_id) REFERENCES work_sessions(id) ON DELETE CASCADE,
          FOREIGN KEY (turn_id) REFERENCES work_session_turns(id) ON DELETE CASCADE,
          FOREIGN KEY (causal_parent_item_id) REFERENCES work_session_items(id) ON DELETE SET NULL
        );

        CREATE UNIQUE INDEX IF NOT EXISTS idx_work_session_turns_idempotency
          ON work_session_turns(session_id, idempotency_key)
          WHERE idempotency_key IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_work_session_items_idempotency
          ON work_session_items(session_id, idempotency_key)
          WHERE idempotency_key IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_work_session_items_source_event
          ON work_session_items(session_id, source_event_id)
          WHERE source_event_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_work_sessions_workspace_updated
          ON work_sessions(workspace_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_work_sessions_task
          ON work_sessions(task_id);
        CREATE INDEX IF NOT EXISTS idx_work_session_turns_session_ordinal
          ON work_session_turns(session_id, ordinal ASC);
        CREATE INDEX IF NOT EXISTS idx_work_session_items_session_sequence
          ON work_session_items(session_id, sequence ASC);
        CREATE INDEX IF NOT EXISTS idx_work_session_items_turn_sequence
          ON work_session_items(turn_id, sequence ASC);

        -- A task may keep its legacy session_id for sidebar/grouping semantics,
        -- while this binding points protocol events at an isolated canonical
        -- session (notably for child agents).
        CREATE TABLE IF NOT EXISTS work_session_task_bindings (
          task_id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          parent_session_id TEXT,
          isolation_key TEXT NOT NULL,
          inherited_policy_snapshot_json TEXT,
          owner TEXT NOT NULL DEFAULT 'system',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
          FOREIGN KEY (session_id) REFERENCES work_sessions(id) ON DELETE CASCADE,
          FOREIGN KEY (parent_session_id) REFERENCES work_sessions(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS idx_work_session_task_bindings_session
          ON work_session_task_bindings(session_id);
        CREATE INDEX IF NOT EXISTS idx_work_session_task_bindings_parent
          ON work_session_task_bindings(parent_session_id, created_at ASC);

        CREATE TABLE IF NOT EXISTS work_session_outcome_contracts (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          task_id TEXT,
          version INTEGER NOT NULL DEFAULT 1,
          objective TEXT NOT NULL,
          requirements_json TEXT NOT NULL DEFAULT '[]',
          status TEXT NOT NULL DEFAULT 'pending',
          source TEXT,
          summary TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          satisfied_at INTEGER,
          idempotency_key TEXT,
          UNIQUE (session_id, version),
          UNIQUE (session_id, idempotency_key),
          FOREIGN KEY (session_id) REFERENCES work_sessions(id) ON DELETE CASCADE,
          FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS idx_work_session_contracts_status
          ON work_session_outcome_contracts(session_id, status, version DESC);
        -- Verified AWU reads each completed task's latest outcome contract.
        CREATE INDEX IF NOT EXISTS idx_work_session_outcome_contracts_task
          ON work_session_outcome_contracts(task_id, version DESC);

        CREATE TABLE IF NOT EXISTS work_session_constraints (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          turn_id TEXT,
          kind TEXT NOT NULL,
          key TEXT NOT NULL,
          statement TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active',
          source_item_id TEXT,
          owner TEXT,
          metadata_json TEXT,
          idempotency_key TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          UNIQUE (session_id, idempotency_key),
          FOREIGN KEY (session_id) REFERENCES work_sessions(id) ON DELETE CASCADE,
          FOREIGN KEY (turn_id) REFERENCES work_session_turns(id) ON DELETE SET NULL,
          FOREIGN KEY (source_item_id) REFERENCES work_session_items(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS idx_work_session_constraints_session_status
          ON work_session_constraints(session_id, status, created_at ASC);
        CREATE INDEX IF NOT EXISTS idx_work_session_constraints_key
          ON work_session_constraints(session_id, key, updated_at DESC);

        CREATE TABLE IF NOT EXISTS work_session_evidence (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          contract_id TEXT,
          claim TEXT NOT NULL,
          source_type TEXT NOT NULL,
          source_ref TEXT NOT NULL,
          snippet TEXT,
          captured_at INTEGER NOT NULL,
          freshness_expires_at INTEGER,
          confidence REAL NOT NULL DEFAULT 0.5,
          status TEXT NOT NULL DEFAULT 'supporting',
          contradiction_group TEXT,
          item_id TEXT,
          artifact_revision_id TEXT,
          idempotency_key TEXT,
          basis TEXT,
          data_as_of INTEGER,
          created_at INTEGER NOT NULL,
          UNIQUE (session_id, idempotency_key),
          FOREIGN KEY (session_id) REFERENCES work_sessions(id) ON DELETE CASCADE,
          FOREIGN KEY (contract_id) REFERENCES work_session_outcome_contracts(id) ON DELETE SET NULL,
          FOREIGN KEY (item_id) REFERENCES work_session_items(id) ON DELETE SET NULL,
          FOREIGN KEY (artifact_revision_id) REFERENCES work_session_artifact_revisions(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS idx_work_session_evidence_session_captured
          ON work_session_evidence(session_id, captured_at DESC);
        CREATE INDEX IF NOT EXISTS idx_work_session_evidence_claim
          ON work_session_evidence(session_id, claim, status);

        CREATE TABLE IF NOT EXISTS work_session_artifact_revisions (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          task_id TEXT NOT NULL,
          artifact_id TEXT,
          revision INTEGER NOT NULL,
          path TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          sha256 TEXT NOT NULL,
          size INTEGER NOT NULL DEFAULT 0,
          parent_revision_id TEXT,
          status TEXT NOT NULL DEFAULT 'committed',
          created_by TEXT NOT NULL DEFAULT 'agent',
          metadata_json TEXT,
          idempotency_key TEXT,
          created_at INTEGER NOT NULL,
          UNIQUE (session_id, path, revision),
          UNIQUE (session_id, idempotency_key),
          FOREIGN KEY (session_id) REFERENCES work_sessions(id) ON DELETE CASCADE,
          FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
          FOREIGN KEY (artifact_id) REFERENCES artifacts(id) ON DELETE SET NULL,
          FOREIGN KEY (parent_revision_id) REFERENCES work_session_artifact_revisions(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS idx_work_session_artifacts_session_path
          ON work_session_artifact_revisions(session_id, path, revision DESC);
        CREATE INDEX IF NOT EXISTS idx_work_session_artifacts_task_created
          ON work_session_artifact_revisions(task_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS work_session_wait_states (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          task_id TEXT NOT NULL,
          turn_id TEXT,
          kind TEXT NOT NULL,
          request_id TEXT,
          reason TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          resume_token TEXT,
          payload_json TEXT,
          idempotency_key TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          resolved_at INTEGER,
          expires_at INTEGER,
          UNIQUE (session_id, kind, request_id),
          UNIQUE (session_id, idempotency_key),
          FOREIGN KEY (session_id) REFERENCES work_sessions(id) ON DELETE CASCADE,
          FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
          FOREIGN KEY (turn_id) REFERENCES work_session_turns(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS idx_work_session_wait_states_pending
          ON work_session_wait_states(session_id, status, created_at ASC);
        CREATE INDEX IF NOT EXISTS idx_work_session_wait_states_request
          ON work_session_wait_states(request_id, status);

        CREATE TABLE IF NOT EXISTS work_session_child_links (
          id TEXT PRIMARY KEY,
          parent_session_id TEXT NOT NULL,
          child_session_id TEXT NOT NULL UNIQUE,
          parent_task_id TEXT NOT NULL,
          child_task_id TEXT NOT NULL UNIQUE,
          owner TEXT,
          isolation_key TEXT NOT NULL,
          inherited_policy_snapshot_json TEXT,
          status TEXT NOT NULL DEFAULT 'pending',
          outcome TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          completed_at INTEGER,
          FOREIGN KEY (parent_session_id) REFERENCES work_sessions(id) ON DELETE CASCADE,
          FOREIGN KEY (child_session_id) REFERENCES work_sessions(id) ON DELETE CASCADE,
          FOREIGN KEY (parent_task_id) REFERENCES tasks(id) ON DELETE CASCADE,
          FOREIGN KEY (child_task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_work_session_child_links_parent
          ON work_session_child_links(parent_session_id, created_at ASC);
        CREATE INDEX IF NOT EXISTS idx_work_session_child_links_status
          ON work_session_child_links(parent_session_id, status, updated_at DESC);

        -- A recovery record is deliberately append-only and does not expose
        -- or copy the previous session's transcript.  Previous identifiers
        -- are retained only for audit/diagnostics; the replacement session is
        -- the only session that remains bound to the task.
        CREATE TABLE IF NOT EXISTS work_session_recovery_records (
          id TEXT PRIMARY KEY,
          task_id TEXT NOT NULL,
          previous_session_id TEXT,
          replacement_session_id TEXT NOT NULL,
          previous_workspace_id TEXT,
          workspace_id TEXT NOT NULL,
          code TEXT NOT NULL,
          details_json TEXT NOT NULL DEFAULT '{}',
          created_at INTEGER NOT NULL,
          FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
          FOREIGN KEY (replacement_session_id) REFERENCES work_sessions(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_work_session_recovery_task_created
          ON work_session_recovery_records(task_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_work_session_recovery_replacement
          ON work_session_recovery_records(replacement_session_id);
      `);
    } catch (error) {
      schemaLogger.error("[DatabaseManager] Failed WorkSession protocol migration:", error);
    }

    // Phase 4 contract tables were introduced additively.  Older databases
    // may already have the revision/wait tables from an early rollout, so add
    // the idempotency columns before creating their unique indexes.
    for (const statement of [
      "ALTER TABLE work_session_artifact_revisions ADD COLUMN idempotency_key TEXT",
      "ALTER TABLE work_session_wait_states ADD COLUMN idempotency_key TEXT",
      // Point at the result: an annotation's intent, values, and the revisions it links.
      "ALTER TABLE annotations ADD COLUMN intent TEXT",
      "ALTER TABLE annotations ADD COLUMN before_json TEXT",
      "ALTER TABLE annotations ADD COLUMN after_json TEXT",
      "ALTER TABLE annotations ADD COLUMN output_path TEXT",
      "ALTER TABLE annotations ADD COLUMN artifact_revision_id TEXT",
      "ALTER TABLE annotations ADD COLUMN result_revision_id TEXT",
      "ALTER TABLE annotations ADD COLUMN undo_token TEXT",
    ]) {
      try {
        this.db.exec(statement);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!/duplicate column name|already exists|no such table/i.test(message)) {
          schemaLogger.error(
            "[DatabaseManager] WorkSession contract migration failed:",
            statement,
            message,
          );
        }
      }
    }
    try {
      this.db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_work_session_artifacts_idempotency
          ON work_session_artifact_revisions(session_id, idempotency_key)
          WHERE idempotency_key IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_work_session_wait_states_idempotency
          ON work_session_wait_states(session_id, idempotency_key)
          WHERE idempotency_key IS NOT NULL;
      `);
    } catch (error) {
      schemaLogger.error(
        "[DatabaseManager] Failed WorkSession contract idempotency indexes:",
        error,
      );
    }

    // Phase 5 reliability records stay outside the user timeline.  Projection
    // cursors are rebuildable, leases are short-lived liveness state, metrics
    // are bounded operational samples, and rollout is an immediately
    // reversible read choice.  All tables are additive so older databases can
    // start without a destructive migration.
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS work_session_projection_cursors (
          session_id TEXT NOT NULL,
          projection_name TEXT NOT NULL,
          last_sequence INTEGER NOT NULL DEFAULT 0,
          state_json TEXT NOT NULL DEFAULT '{}',
          checksum TEXT NOT NULL,
          processed_items INTEGER NOT NULL DEFAULT 0,
          last_compared_at INTEGER,
          full_rebuild_checksum TEXT,
          last_comparison_matched INTEGER,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (session_id, projection_name),
          FOREIGN KEY (session_id) REFERENCES work_sessions(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_work_session_projection_updated
          ON work_session_projection_cursors(projection_name, updated_at DESC);

        CREATE TABLE IF NOT EXISTS work_session_activity_leases (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          turn_id TEXT,
          kind TEXT NOT NULL,
          operation_key TEXT NOT NULL,
          token_hash TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active',
          acquired_at INTEGER NOT NULL,
          heartbeat_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          released_at INTEGER,
          UNIQUE (session_id, operation_key),
          FOREIGN KEY (session_id) REFERENCES work_sessions(id) ON DELETE CASCADE,
          FOREIGN KEY (turn_id) REFERENCES work_session_turns(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS idx_work_session_activity_leases_active
          ON work_session_activity_leases(session_id, status, expires_at ASC);
        CREATE INDEX IF NOT EXISTS idx_work_session_activity_leases_expiry
          ON work_session_activity_leases(status, expires_at ASC);

        CREATE TABLE IF NOT EXISTS work_session_operational_metrics (
          id TEXT PRIMARY KEY,
          session_id TEXT,
          workspace_id TEXT,
          name TEXT NOT NULL,
          value REAL NOT NULL,
          unit TEXT,
          dimensions_json TEXT NOT NULL DEFAULT '{}',
          idempotency_key TEXT,
          recorded_at INTEGER NOT NULL,
          UNIQUE (session_id, idempotency_key),
          FOREIGN KEY (session_id) REFERENCES work_sessions(id) ON DELETE CASCADE,
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_work_session_metrics_session_recorded
          ON work_session_operational_metrics(session_id, recorded_at DESC);
        CREATE INDEX IF NOT EXISTS idx_work_session_metrics_workspace_recorded
          ON work_session_operational_metrics(workspace_id, recorded_at DESC);

        -- Durable attempts of tool calls that write or whose effect is unknown (WP4).
        CREATE TABLE IF NOT EXISTS tool_attempts (
          id TEXT PRIMARY KEY,
          task_id TEXT NOT NULL,
          step_id TEXT,
          tool_name TEXT NOT NULL,
          args_hash TEXT NOT NULL,
          idempotency_key TEXT NOT NULL,
          effect TEXT NOT NULL,
          target TEXT,
          status TEXT NOT NULL,
          reason TEXT,
          started_at INTEGER NOT NULL,
          finished_at INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_tool_attempts_task
          ON tool_attempts(task_id, started_at ASC);
        CREATE INDEX IF NOT EXISTS idx_tool_attempts_status
          ON tool_attempts(status, task_id);
        CREATE INDEX IF NOT EXISTS idx_tool_attempts_key
          ON tool_attempts(task_id, idempotency_key);

        -- Lifecycle of generated software: owner, use, dependencies, retire/keep (WP9).
        CREATE TABLE IF NOT EXISTS lifecycle_meta (
          kind TEXT NOT NULL,
          item_id TEXT NOT NULL,
          owner TEXT,
          created_by_task TEXT,
          last_used_at INTEGER,
          use_count INTEGER NOT NULL DEFAULT 0,
          depends_on_json TEXT,
          protects TEXT,
          evidence TEXT,
          retired_at INTEGER,
          kept_at INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (kind, item_id)
        );

        CREATE INDEX IF NOT EXISTS idx_lifecycle_meta_retired
          ON lifecycle_meta(kind, retired_at);

        -- Shared-change coordination: which task is changing which file (WP11).
        CREATE TABLE IF NOT EXISTS resource_claims (
          id TEXT PRIMARY KEY,
          task_id TEXT NOT NULL,
          workspace_id TEXT NOT NULL,
          resource_key TEXT NOT NULL,
          resource_label TEXT NOT NULL,
          intent TEXT,
          isolated INTEGER NOT NULL DEFAULT 0,
          family_root TEXT NOT NULL,
          claimed_at INTEGER NOT NULL,
          UNIQUE (task_id, resource_key)
        );

        CREATE INDEX IF NOT EXISTS idx_resource_claims_resource
          ON resource_claims(workspace_id, resource_key);
        CREATE INDEX IF NOT EXISTS idx_resource_claims_claimed_at
          ON resource_claims(claimed_at);

        -- Workspace projects: one per opted-in workspace, with immutable plan revisions and
        -- the runs started from them. A run's id is its orchestration graph run id.
        CREATE TABLE IF NOT EXISTS workspace_projects (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL UNIQUE REFERENCES workspaces(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          goal TEXT NOT NULL,
          due_at INTEGER,
          status TEXT NOT NULL DEFAULT 'active',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS workspace_project_plans (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES workspace_projects(id) ON DELETE CASCADE,
          revision INTEGER NOT NULL,
          brief_json TEXT NOT NULL,
          tasks_json TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          UNIQUE (project_id, revision)
        );

        CREATE TABLE IF NOT EXISTS workspace_project_runs (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES workspace_projects(id) ON DELETE CASCADE,
          plan_id TEXT NOT NULL REFERENCES workspace_project_plans(id) ON DELETE CASCADE,
          root_task_id TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_workspace_project_runs_project
          ON workspace_project_runs(project_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_workspace_project_runs_plan
          ON workspace_project_runs(plan_id);
        CREATE INDEX IF NOT EXISTS idx_workspace_project_runs_root
          ON workspace_project_runs(root_task_id);

        -- Acceptance is scoped to the bytes the person reviewed. Never copy file contents here.
        CREATE TABLE IF NOT EXISTS workspace_project_reviews (
          run_id TEXT NOT NULL REFERENCES workspace_project_runs(id) ON DELETE CASCADE,
          task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
          artifact_id TEXT NOT NULL,
          original_sha256 TEXT NOT NULL,
          reviewed_sha256 TEXT NOT NULL,
          accepted_at INTEGER NOT NULL,
          PRIMARY KEY (run_id, task_id, artifact_id, original_sha256, reviewed_sha256)
        );
        CREATE INDEX IF NOT EXISTS idx_workspace_project_reviews_task
          ON workspace_project_reviews(task_id);

        CREATE TABLE IF NOT EXISTS work_session_rollout_config (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          enabled INTEGER NOT NULL DEFAULT 1,
          cohort_percent INTEGER NOT NULL DEFAULT 100,
          salt TEXT NOT NULL DEFAULT 'cowork-work-session-vnext',
          legacy_read_rollback INTEGER NOT NULL DEFAULT 0,
          operator_configured INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL
        );
      `);
      // Evidence basis and source data time (WP5) on profiles created before them.
      const evidenceColumns = new Set(
        (this.db.pragma("table_info(work_session_evidence)") as Array<{ name?: string }>).map(
          (column) => column.name,
        ),
      );
      if (!evidenceColumns.has("basis")) {
        this.db.exec("ALTER TABLE work_session_evidence ADD COLUMN basis TEXT");
      }
      if (!evidenceColumns.has("data_as_of")) {
        this.db.exec("ALTER TABLE work_session_evidence ADD COLUMN data_as_of INTEGER");
      }
      const rolloutColumns = this.db
        .prepare("PRAGMA table_info(work_session_rollout_config)")
        .all() as Array<{ name?: string }>;
      if (!rolloutColumns.some((column) => column.name === "operator_configured")) {
        this.db.exec(
          "ALTER TABLE work_session_rollout_config ADD COLUMN operator_configured INTEGER NOT NULL DEFAULT 0",
        );
      }
      this.db
        .prepare(
          `INSERT OR IGNORE INTO work_session_rollout_config
             (id, enabled, cohort_percent, salt, legacy_read_rollback, operator_configured, updated_at)
           VALUES (1, 1, 100, 'cowork-work-session-vnext', 0, 0, ?)`,
        )
        .run(Date.now());
      this.db
        .prepare(
          `UPDATE work_session_rollout_config
           SET enabled = 1, cohort_percent = 100, legacy_read_rollback = 0,
               updated_at = ?
           WHERE id = 1 AND operator_configured = 0 AND enabled = 0 AND cohort_percent = 0`,
        )
        .run(Date.now());
    } catch (error) {
      schemaLogger.error("[DatabaseManager] Failed WorkSession Phase 5 migration:", error);
    }

    // Session membership, local invites, and security audit records are kept
    // separate from workspace membership and task execution history.
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS session_local_principal (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          principal_id TEXT NOT NULL UNIQUE,
          display_name TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS session_human_members (
          id TEXT PRIMARY KEY,
          context_id TEXT NOT NULL,
          principal_id TEXT NOT NULL,
          display_name TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('owner', 'contributor', 'reviewer', 'viewer')),
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
          joined_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          last_seen_at INTEGER,
          revoked_at INTEGER,
          UNIQUE (context_id, principal_id),
          FOREIGN KEY (context_id) REFERENCES work_contexts(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS session_invites (
          id TEXT PRIMARY KEY,
          context_id TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          role TEXT NOT NULL CHECK (role IN ('contributor', 'reviewer', 'viewer')),
          created_by TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          used_at INTEGER,
          revoked_at INTEGER,
          FOREIGN KEY (context_id) REFERENCES work_contexts(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS session_audit (
          id TEXT PRIMARY KEY,
          context_id TEXT NOT NULL,
          member_id TEXT,
          principal_id TEXT NOT NULL,
          action TEXT NOT NULL,
          target_id TEXT,
          metadata_json TEXT,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (context_id) REFERENCES work_contexts(id) ON DELETE CASCADE,
          FOREIGN KEY (member_id) REFERENCES session_human_members(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS idx_session_members_context_joined
          ON session_human_members(context_id, joined_at ASC);
        CREATE INDEX IF NOT EXISTS idx_session_members_principal_status
          ON session_human_members(principal_id, status);
        CREATE INDEX IF NOT EXISTS idx_session_invites_context_created
          ON session_invites(context_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_session_audit_context_created
          ON session_audit(context_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS recurring_approval_rules (
          id TEXT PRIMARY KEY,
          fingerprint TEXT NOT NULL UNIQUE,
          tool_name TEXT NOT NULL,
          workspace_id TEXT NOT NULL,
          policy_version TEXT NOT NULL,
          effect TEXT NOT NULL CHECK (effect IN ('allow', 'deny')),
          scope_preview TEXT NOT NULL,
          operation_json TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          revoked_at INTEGER,
          created_by_approval_id TEXT,
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
          FOREIGN KEY (created_by_approval_id) REFERENCES approvals(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS idx_recurring_approval_rules_workspace
          ON recurring_approval_rules(workspace_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_recurring_approval_rules_active
          ON recurring_approval_rules(revoked_at, expires_at);

        CREATE TABLE IF NOT EXISTS protected_credential_requests (
          id TEXT PRIMARY KEY,
          task_id TEXT,
          name TEXT NOT NULL,
          destination_allowlist_json TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('pending', 'fulfilled', 'denied', 'expired')),
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          resolved_at INTEGER,
          credential_id TEXT,
          FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS protected_credential_audit (
          id TEXT PRIMARY KEY,
          request_id TEXT,
          credential_id TEXT,
          action TEXT NOT NULL,
          destination TEXT,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (request_id) REFERENCES protected_credential_requests(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS idx_protected_credential_requests_task_status
          ON protected_credential_requests(task_id, status, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_protected_credential_requests_expiry
          ON protected_credential_requests(status, expires_at);
        CREATE INDEX IF NOT EXISTS idx_protected_credential_audit_request
          ON protected_credential_audit(request_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_protected_credential_audit_credential
          ON protected_credential_audit(credential_id, created_at DESC);
      `);
    } catch (error) {
      schemaLogger.error("[DatabaseManager] Failed session/security migration:", error);
    }

    // These indexes depend on the timeline-v2 legacy_type column, so create them
    // only after the migration above has had a chance to add the column on older DBs.
    try {
      const startedAt = Date.now();
      this.db.exec(`
        CREATE INDEX IF NOT EXISTS idx_task_events_legacy_type_timestamp_task
          ON task_events(legacy_type, timestamp DESC, task_id);
        CREATE INDEX IF NOT EXISTS idx_task_events_task_legacy_type_timestamp
          ON task_events(task_id, legacy_type, timestamp DESC);
        CREATE INDEX IF NOT EXISTS idx_task_events_task_order_expr
          ON task_events(task_id, COALESCE(seq, timestamp) DESC, timestamp DESC, id DESC);
        CREATE INDEX IF NOT EXISTS idx_task_events_task_effective_type_order_expr
          ON task_events(task_id, COALESCE(legacy_type, type), COALESCE(seq, timestamp) DESC, timestamp DESC, id DESC);
        CREATE INDEX IF NOT EXISTS idx_task_events_alias
          ON task_events(event_id) WHERE event_id IS NOT NULL AND event_id IS NOT id;
      `);
      const elapsedMs = Date.now() - startedAt;
      if (elapsedMs > 250) {
        schemaLogger.warn(
          `[DatabaseManager] task_events timeline index migration took ${elapsedMs}ms`,
        );
      } else {
        schemaLogger.debug(
          `[DatabaseManager] task_events timeline index migration took ${elapsedMs}ms`,
        );
      }
    } catch {
      // Column may still be unavailable on partially-corrupt DBs; a later repair can retry.
    }

    // Migration: Add pinned marker to tasks table
    try {
      this.db.exec("ALTER TABLE tasks ADD COLUMN is_pinned INTEGER DEFAULT 0");
    } catch {
      // Column already exists, ignore
    }

    try {
      this.db.exec(`
        CREATE INDEX IF NOT EXISTS idx_tasks_sidebar_order
          ON tasks(
            CASE WHEN COALESCE(is_pinned, 0) = 1 THEN 0 ELSE 1 END,
            CASE WHEN status IN ('executing', 'planning', 'interrupted', 'paused', 'blocked') THEN 0 ELSE 1 END,
            COALESCE(updated_at, created_at) DESC,
            created_at DESC
          );
        -- Project groups request the first page within one workspace. Include the
        -- final ID tie-breaker so SQLite can stop as soon as the page is full.
        CREATE INDEX IF NOT EXISTS idx_tasks_workspace_sidebar_order
          ON tasks(
            workspace_id,
            CASE WHEN COALESCE(is_pinned, 0) = 1 THEN 0 ELSE 1 END,
            CASE WHEN status IN ('executing', 'planning', 'interrupted', 'paused', 'blocked') THEN 0 ELSE 1 END,
            COALESCE(updated_at, created_at) DESC,
            created_at DESC,
            id DESC
          );
      `);
    } catch {
      // Index can be retried on the next startup after schema repair.
    }

    // Both bot lists filter on valid configs and read newest first. Leading with
    // that equality lets SQLite seek this sparse index even for workspace queries.
    try {
      this.db.exec(`
        CREATE INDEX IF NOT EXISTS idx_tasks_bot_conversations_recent
          ON tasks(json_valid(agent_config), COALESCE(updated_at, created_at) DESC, created_at DESC, id DESC)
          WHERE json_valid(agent_config) = 1 AND json_extract(agent_config, '$.botConversation') = 1;
      `);
    } catch {
      // Retry after schema repair on the next startup.
    }

    // Add index for parent_task_id lookups
    try {
      this.db.exec("CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_task_id)");
    } catch {
      // Index already exists, ignore
    }

    // Migration: Add reliability indexes for risk/eval metadata
    try {
      this.db.exec("CREATE INDEX IF NOT EXISTS idx_tasks_risk_level ON tasks(risk_level)");
      this.db.exec("CREATE INDEX IF NOT EXISTS idx_tasks_eval_case_id ON tasks(eval_case_id)");
      this.db.exec("CREATE INDEX IF NOT EXISTS idx_tasks_eval_run_id ON tasks(eval_run_id)");
    } catch {
      // Index already exists, ignore
    }

    // Migration: Create eval corpus and run tracking tables
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS eval_cases (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          workspace_id TEXT REFERENCES workspaces(id),
          source_task_id TEXT REFERENCES tasks(id),
          prompt TEXT NOT NULL,
          sanitized_prompt TEXT NOT NULL,
          assertions TEXT,
          metadata TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS eval_suites (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL UNIQUE,
          description TEXT,
          case_ids TEXT NOT NULL DEFAULT '[]',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS eval_runs (
          id TEXT PRIMARY KEY,
          suite_id TEXT NOT NULL REFERENCES eval_suites(id),
          status TEXT NOT NULL,
          started_at INTEGER NOT NULL,
          completed_at INTEGER,
          pass_count INTEGER NOT NULL DEFAULT 0,
          fail_count INTEGER NOT NULL DEFAULT 0,
          skipped_count INTEGER NOT NULL DEFAULT 0,
          metadata TEXT
        );

        CREATE TABLE IF NOT EXISTS eval_case_runs (
          id TEXT PRIMARY KEY,
          run_id TEXT NOT NULL REFERENCES eval_runs(id) ON DELETE CASCADE,
          case_id TEXT NOT NULL REFERENCES eval_cases(id),
          status TEXT NOT NULL,
          details TEXT,
          started_at INTEGER NOT NULL,
          completed_at INTEGER,
          duration_ms INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_eval_cases_workspace ON eval_cases(workspace_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_eval_cases_source_task ON eval_cases(source_task_id);
        CREATE INDEX IF NOT EXISTS idx_eval_runs_suite ON eval_runs(suite_id, started_at DESC);
        CREATE INDEX IF NOT EXISTS idx_eval_case_runs_run ON eval_case_runs(run_id);
        CREATE INDEX IF NOT EXISTS idx_eval_case_runs_case ON eval_case_runs(case_id);
      `);
    } catch {
      // Table or index already exists, ignore
    }

    // Migration: Create agent_roles table for Agent Squad feature
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS agent_roles (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL UNIQUE,
          role_kind TEXT DEFAULT 'custom',
          source_template_id TEXT,
          source_template_version TEXT,
          company_id TEXT REFERENCES companies(id) ON DELETE SET NULL,
          display_name TEXT NOT NULL,
          description TEXT,
          icon TEXT DEFAULT '🤖',
          color TEXT DEFAULT '#6366f1',
          personality_id TEXT,
          model_key TEXT,
          provider_type TEXT,
          system_prompt TEXT,
          capabilities TEXT NOT NULL,
          tool_restrictions TEXT,
          is_system INTEGER NOT NULL DEFAULT 0,
          is_active INTEGER NOT NULL DEFAULT 1,
          sort_order INTEGER NOT NULL DEFAULT 100,
          autonomy_level TEXT DEFAULT 'specialist',
          soul TEXT,
          heartbeat_enabled INTEGER DEFAULT 0,
          heartbeat_interval_minutes INTEGER DEFAULT 15,
          heartbeat_stagger_offset INTEGER DEFAULT 0,
          heartbeat_pulse_every_minutes INTEGER DEFAULT 15,
          heartbeat_dispatch_cooldown_minutes INTEGER DEFAULT 120,
          heartbeat_max_dispatches_per_day INTEGER DEFAULT 6,
          heartbeat_profile TEXT DEFAULT 'observer',
          heartbeat_active_hours TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          last_heartbeat_at INTEGER,
          last_pulse_at INTEGER,
          last_dispatch_at INTEGER,
          heartbeat_last_pulse_result TEXT,
          heartbeat_last_dispatch_kind TEXT,
          heartbeat_status TEXT DEFAULT 'idle',
          operator_mandate TEXT,
          allowed_loop_types TEXT,
          output_types TEXT,
          suppression_policy TEXT,
          max_autonomous_outputs_per_cycle INTEGER DEFAULT 1,
          last_useful_output_at INTEGER,
          operator_health_score REAL,
          monthly_budget_cost REAL,
          auto_paused_at INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_agent_roles_active ON agent_roles(is_active);
        CREATE INDEX IF NOT EXISTS idx_agent_roles_name ON agent_roles(name);
        CREATE INDEX IF NOT EXISTS idx_agent_roles_company ON agent_roles(company_id);
      `);
    } catch {
      // Table already exists, ignore
    }

    for (const sql of [
      "ALTER TABLE agent_roles ADD COLUMN monthly_budget_cost REAL",
      "ALTER TABLE agent_roles ADD COLUMN auto_paused_at INTEGER",
    ]) {
      try {
        this.db.exec(sql);
      } catch {
        // Column already exists, ignore.
      }
    }

    try {
      this.db.exec(`
        CREATE INDEX IF NOT EXISTS idx_tasks_workspace_completed_at
          ON tasks(workspace_id, completed_at DESC);
        CREATE INDEX IF NOT EXISTS idx_tasks_completed_at
          ON tasks(completed_at DESC);
      `);
    } catch {
      // A partially corrupt legacy table can retry after its schema is repaired.
    }

    // Migration: Add assigned_agent_role_id to tasks table
    const agentRoleColumns = [
      "ALTER TABLE tasks ADD COLUMN assigned_agent_role_id TEXT REFERENCES agent_roles(id)",
      "ALTER TABLE tasks ADD COLUMN worker_role TEXT",
      'ALTER TABLE tasks ADD COLUMN board_column TEXT DEFAULT "backlog"',
      "ALTER TABLE tasks ADD COLUMN priority INTEGER DEFAULT 0",
      "ALTER TABLE tasks ADD COLUMN verification_verdict TEXT",
      "ALTER TABLE tasks ADD COLUMN verification_report TEXT",
      "ALTER TABLE tasks ADD COLUMN semantic_summary TEXT",
    ];

    for (const sql of agentRoleColumns) {
      try {
        this.db.exec(sql);
      } catch {
        // Column already exists, ignore
      }
    }

    // Add index for agent role lookups on tasks
    try {
      this.db.exec(
        "CREATE INDEX IF NOT EXISTS idx_tasks_agent_role ON tasks(assigned_agent_role_id)",
      );
      this.db.exec("CREATE INDEX IF NOT EXISTS idx_tasks_board_column ON tasks(board_column)");
    } catch {
      // Index already exists, ignore
    }

    // Migration: Create activity_feed table for cross-agent activity stream
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS activity_feed (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          task_id TEXT,
          agent_role_id TEXT,
          actor_type TEXT NOT NULL,
          activity_type TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT,
          metadata TEXT,
          is_read INTEGER DEFAULT 0,
          is_pinned INTEGER DEFAULT 0,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
          FOREIGN KEY (task_id) REFERENCES tasks(id),
          FOREIGN KEY (agent_role_id) REFERENCES agent_roles(id)
        );

        CREATE INDEX IF NOT EXISTS idx_activity_workspace ON activity_feed(workspace_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_activity_unread ON activity_feed(workspace_id, is_read);
        CREATE INDEX IF NOT EXISTS idx_activity_type ON activity_feed(activity_type);
      `);
    } catch {
      // Table already exists, ignore
    }

    try {
      this.db.exec("ALTER TABLE activity_feed ADD COLUMN is_pinned INTEGER DEFAULT 0");
    } catch {
      // Column already exists, ignore
    }

    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS mission_control_items (
          id TEXT PRIMARY KEY,
          fingerprint TEXT NOT NULL UNIQUE,
          category TEXT NOT NULL,
          severity TEXT NOT NULL,
          title TEXT NOT NULL,
          summary TEXT NOT NULL,
          decision TEXT,
          next_step TEXT,
          agent_role_id TEXT,
          agent_name TEXT,
          workspace_id TEXT,
          workspace_name TEXT,
          company_id TEXT,
          company_name TEXT,
          task_id TEXT,
          issue_id TEXT,
          run_id TEXT,
          timestamp INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_mission_control_items_scope
          ON mission_control_items(workspace_id, company_id, timestamp DESC);
        CREATE INDEX IF NOT EXISTS idx_mission_control_items_category
          ON mission_control_items(category, severity, timestamp DESC);

        CREATE TABLE IF NOT EXISTS mission_control_item_evidence (
          id TEXT PRIMARY KEY,
          item_id TEXT NOT NULL,
          source_type TEXT NOT NULL,
          source_id TEXT,
          title TEXT NOT NULL,
          summary TEXT,
          payload_json TEXT,
          timestamp INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_mission_control_evidence_item
          ON mission_control_item_evidence(item_id, timestamp DESC);
      `);
    } catch {
      // Table already exists, ignore
    }

    // Migration: Create agent_mentions table for inter-agent communication
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS agent_mentions (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          task_id TEXT NOT NULL,
          from_agent_role_id TEXT,
          to_agent_role_id TEXT NOT NULL,
          mention_type TEXT NOT NULL,
          context TEXT,
          status TEXT DEFAULT 'pending',
          created_at INTEGER NOT NULL,
          acknowledged_at INTEGER,
          completed_at INTEGER,
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
          FOREIGN KEY (task_id) REFERENCES tasks(id),
          FOREIGN KEY (from_agent_role_id) REFERENCES agent_roles(id),
          FOREIGN KEY (to_agent_role_id) REFERENCES agent_roles(id)
        );

        CREATE INDEX IF NOT EXISTS idx_mentions_to_agent ON agent_mentions(to_agent_role_id, status);
        CREATE INDEX IF NOT EXISTS idx_mentions_task ON agent_mentions(task_id);
        CREATE INDEX IF NOT EXISTS idx_mentions_workspace ON agent_mentions(workspace_id, created_at DESC);
      `);
    } catch {
      // Table already exists, ignore
    }

    // Migration: Add mentioned_agent_role_ids to tasks table
    try {
      this.db.exec("ALTER TABLE tasks ADD COLUMN mentioned_agent_role_ids TEXT");
    } catch {
      // Column already exists, ignore
    }

    // Migration: Add task board columns to tasks table (Phase 1.4)
    try {
      this.db.exec("ALTER TABLE tasks ADD COLUMN board_column TEXT DEFAULT 'backlog'");
    } catch {
      // Column already exists, ignore
    }
    try {
      this.db.exec("ALTER TABLE tasks ADD COLUMN priority INTEGER DEFAULT 0");
    } catch {
      // Column already exists, ignore
    }
    try {
      this.db.exec("ALTER TABLE tasks ADD COLUMN labels TEXT");
    } catch {
      // Column already exists, ignore
    }
    try {
      this.db.exec("ALTER TABLE tasks ADD COLUMN due_date INTEGER");
    } catch {
      // Column already exists, ignore
    }
    try {
      this.db.exec("ALTER TABLE tasks ADD COLUMN estimated_minutes INTEGER");
    } catch {
      // Column already exists, ignore
    }
    try {
      this.db.exec("ALTER TABLE tasks ADD COLUMN actual_minutes INTEGER");
    } catch {
      // Column already exists, ignore
    }

    // Migration: Create task_labels table for custom labels
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS task_labels (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          name TEXT NOT NULL,
          color TEXT DEFAULT '#6366f1',
          created_at INTEGER NOT NULL,
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
          UNIQUE(workspace_id, name)
        );

        CREATE INDEX IF NOT EXISTS idx_task_labels_workspace ON task_labels(workspace_id);
      `);
    } catch {
      // Table already exists, ignore
    }

    // Migration: Create index for task board queries
    try {
      this.db.exec(
        "CREATE INDEX IF NOT EXISTS idx_tasks_board ON tasks(workspace_id, board_column)",
      );
    } catch {
      // Index already exists, ignore
    }
    try {
      this.db.exec("CREATE INDEX IF NOT EXISTS idx_tasks_priority ON tasks(priority DESC)");
    } catch {
      // Index already exists, ignore
    }

    // Migration: Create agent_working_state table (Phase 1.5)
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS agent_working_state (
          id TEXT PRIMARY KEY,
          agent_role_id TEXT NOT NULL,
          workspace_id TEXT NOT NULL,
          task_id TEXT,
          state_type TEXT NOT NULL,
          content TEXT NOT NULL,
          file_references TEXT,
          is_current INTEGER DEFAULT 1,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (agent_role_id) REFERENCES agent_roles(id),
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
          FOREIGN KEY (task_id) REFERENCES tasks(id)
        );

        CREATE INDEX IF NOT EXISTS idx_working_state_agent ON agent_working_state(agent_role_id, workspace_id, is_current);
        CREATE INDEX IF NOT EXISTS idx_working_state_task ON agent_working_state(task_id);
      `);
    } catch {
      // Table already exists, ignore
    }

    // Migration: Create context_policies table for per-context security (DM vs group)
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS context_policies (
          id TEXT PRIMARY KEY,
          channel_id TEXT NOT NULL,
          context_type TEXT NOT NULL CHECK(context_type IN ('dm', 'group')),
          security_mode TEXT NOT NULL DEFAULT 'pairing' CHECK(security_mode IN ('open', 'allowlist', 'pairing')),
          tool_restrictions TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE,
          UNIQUE(channel_id, context_type)
        );

        CREATE INDEX IF NOT EXISTS idx_context_policies_channel ON context_policies(channel_id);
      `);
    } catch {
      // Table already exists, ignore
    }

    // Migration: Create per-channel/chat/thread specialization table.
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS channel_specializations (
          id TEXT PRIMARY KEY,
          channel_id TEXT NOT NULL,
          chat_id TEXT,
          thread_id TEXT,
          name TEXT,
          workspace_id TEXT,
          agent_role_id TEXT,
          system_guidance TEXT,
          tool_restrictions TEXT,
          allow_shared_context_memory INTEGER NOT NULL DEFAULT 0,
          enabled INTEGER NOT NULL DEFAULT 1,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE,
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE SET NULL,
          FOREIGN KEY (agent_role_id) REFERENCES agent_roles(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS idx_channel_specializations_channel
          ON channel_specializations(channel_id);
        CREATE INDEX IF NOT EXISTS idx_channel_specializations_lookup
          ON channel_specializations(channel_id, chat_id, thread_id, enabled);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_channel_specializations_unique_scope
          ON channel_specializations(
            channel_id,
            COALESCE(chat_id, ''),
            COALESCE(thread_id, '')
          );
      `);
    } catch {
      // Table already exists, ignore
    }

    // Migration: Add shell_enabled and debug_mode columns to channel_sessions
    try {
      this.db.exec("ALTER TABLE channel_sessions ADD COLUMN shell_enabled INTEGER DEFAULT 0");
    } catch {
      // Column already exists, ignore
    }
    try {
      this.db.exec("ALTER TABLE channel_sessions ADD COLUMN debug_mode INTEGER DEFAULT 0");
    } catch {
      // Column already exists, ignore
    }

    // Migration: Add lockout_until column to channel_users
    // Separates brute-force lockout timestamp from pairing code expiration
    try {
      this.db.exec("ALTER TABLE channel_users ADD COLUMN lockout_until INTEGER");
    } catch {
      // Column already exists, ignore
    }

    // Admission provenance cannot be recovered from the legacy global flag.
    // Preserve user IDs/FKs, but require fresh context-specific grants and codes.
    this.db.transaction(() => {
      const columns = this.db.pragma("table_info(channel_users)") as Array<{
        name: string;
      }>;
      const names = new Set(columns.map((column) => column.name));
      const legacy =
        !names.has("allowed_dm") || !names.has("allowed_group") || !names.has("pairing_context");
      if (!names.has("allowed_dm"))
        this.db.exec("ALTER TABLE channel_users ADD COLUMN allowed_dm INTEGER NOT NULL DEFAULT 0");
      if (!names.has("allowed_group"))
        this.db.exec(
          "ALTER TABLE channel_users ADD COLUMN allowed_group INTEGER NOT NULL DEFAULT 0",
        );
      if (!names.has("pairing_context"))
        this.db.exec(
          "ALTER TABLE channel_users ADD COLUMN pairing_context TEXT CHECK (pairing_context IN ('dm', 'group'))",
        );
      if (legacy)
        this.db.exec(
          "UPDATE channel_users SET allowed = 0, allowed_dm = 0, allowed_group = 0, pairing_code = NULL, pairing_expires_at = NULL, pairing_context = NULL",
        );
    })();

    // ============ Secure Settings Table ============
    // All settings are encrypted using OS keychain (Electron safeStorage)
    // Only this app can decrypt the values
    // DB5: revisions, the revision clock, and the backup and canary tables are part of
    // the schema, so settings commits (host or worker) never need DDL.
    ensureSecureSettingsSchema(this.db);
    // Pulse's tables commit together with its settings row, possibly in the worker.
    ensurePulseSchema(this.db);
    // PACT business-agent state (descriptors, grants, turns, receipts); secrets stay in
    // secure settings. Units may run in the worker, so the tables exist before any unit.
    ensurePactSchema(this.db);
    this.db.exec(APPLICATION_EXECUTION_SCHEMA);

    // ============ Mission Control Migrations ============

    try {
      const missionControlForeignKeys = [
        ...(this.db
          .prepare("PRAGMA foreign_key_list(mission_control_items)")
          .all() as Array<unknown>),
        ...(this.db
          .prepare("PRAGMA foreign_key_list(mission_control_item_evidence)")
          .all() as Array<unknown>),
      ];

      if (missionControlForeignKeys.length > 0) {
        this.db.exec(`
          DROP TABLE IF EXISTS mission_control_item_evidence;
          DROP TABLE IF EXISTS mission_control_items;
        `);
      }

      this.db.exec(`
        CREATE TABLE IF NOT EXISTS mission_control_items (
          id TEXT PRIMARY KEY,
          fingerprint TEXT NOT NULL UNIQUE,
          category TEXT NOT NULL,
          severity TEXT NOT NULL,
          title TEXT NOT NULL,
          summary TEXT NOT NULL,
          decision TEXT,
          next_step TEXT,
          agent_role_id TEXT,
          agent_name TEXT,
          workspace_id TEXT,
          workspace_name TEXT,
          company_id TEXT,
          company_name TEXT,
          task_id TEXT,
          issue_id TEXT,
          run_id TEXT,
          timestamp INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_mission_control_items_scope
          ON mission_control_items(workspace_id, company_id, timestamp DESC);
        CREATE INDEX IF NOT EXISTS idx_mission_control_items_category
          ON mission_control_items(category, severity, timestamp DESC);

        CREATE TABLE IF NOT EXISTS mission_control_item_evidence (
          id TEXT PRIMARY KEY,
          item_id TEXT NOT NULL,
          source_type TEXT NOT NULL,
          source_id TEXT,
          title TEXT NOT NULL,
          summary TEXT,
          payload_json TEXT,
          timestamp INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_mission_control_evidence_item
          ON mission_control_item_evidence(item_id, timestamp DESC);
      `);
    } catch (error) {
      schemaLogger.warn("[DatabaseManager] Mission Control projection migration failed:", error);
    }

    // Migration: Add heartbeat and autonomy columns to agent_roles
    const missionControlColumns = [
      "ALTER TABLE agent_roles ADD COLUMN role_kind TEXT DEFAULT 'custom'",
      "ALTER TABLE agent_roles ADD COLUMN source_template_id TEXT",
      "ALTER TABLE agent_roles ADD COLUMN source_template_version TEXT",
      "ALTER TABLE agent_roles ADD COLUMN autonomy_level TEXT DEFAULT 'specialist'",
      "ALTER TABLE agent_roles ADD COLUMN soul TEXT",
      "ALTER TABLE agent_roles ADD COLUMN heartbeat_enabled INTEGER DEFAULT 0",
      "ALTER TABLE agent_roles ADD COLUMN heartbeat_interval_minutes INTEGER DEFAULT 15",
      "ALTER TABLE agent_roles ADD COLUMN heartbeat_stagger_offset INTEGER DEFAULT 0",
      "ALTER TABLE agent_roles ADD COLUMN heartbeat_pulse_every_minutes INTEGER DEFAULT 15",
      "ALTER TABLE agent_roles ADD COLUMN heartbeat_dispatch_cooldown_minutes INTEGER DEFAULT 120",
      "ALTER TABLE agent_roles ADD COLUMN heartbeat_max_dispatches_per_day INTEGER DEFAULT 6",
      "ALTER TABLE agent_roles ADD COLUMN heartbeat_profile TEXT DEFAULT 'observer'",
      "ALTER TABLE agent_roles ADD COLUMN heartbeat_active_hours TEXT",
      "ALTER TABLE agent_roles ADD COLUMN last_heartbeat_at INTEGER",
      "ALTER TABLE agent_roles ADD COLUMN last_pulse_at INTEGER",
      "ALTER TABLE agent_roles ADD COLUMN last_dispatch_at INTEGER",
      "ALTER TABLE agent_roles ADD COLUMN heartbeat_last_pulse_result TEXT",
      "ALTER TABLE agent_roles ADD COLUMN heartbeat_last_dispatch_kind TEXT",
      "ALTER TABLE agent_roles ADD COLUMN heartbeat_status TEXT DEFAULT 'idle'",
      "ALTER TABLE agent_roles ADD COLUMN company_id TEXT REFERENCES companies(id) ON DELETE SET NULL",
      "ALTER TABLE agent_roles ADD COLUMN operator_mandate TEXT",
      "ALTER TABLE agent_roles ADD COLUMN allowed_loop_types TEXT",
      "ALTER TABLE agent_roles ADD COLUMN output_types TEXT",
      "ALTER TABLE agent_roles ADD COLUMN suppression_policy TEXT",
      "ALTER TABLE agent_roles ADD COLUMN max_autonomous_outputs_per_cycle INTEGER DEFAULT 1",
      "ALTER TABLE agent_roles ADD COLUMN last_useful_output_at INTEGER",
      "ALTER TABLE agent_roles ADD COLUMN operator_health_score REAL",
      // "May do alone": the most access this agent's work may get (a ceiling, never a grant).
      "ALTER TABLE agent_roles ADD COLUMN access_profile_id TEXT",
      // "Works on": which computer a bot's tasks may drive (auto, this_computer, browser, off).
      "ALTER TABLE agent_roles ADD COLUMN works_on TEXT",
      // For "Its own desktop": the SSH host its desktop runs on (null = this computer).
      "ALTER TABLE agent_roles ADD COLUMN desktop_host TEXT",
      // For "Its own desktop": a shared desktop's name (null = a desktop of its own).
      "ALTER TABLE agent_roles ADD COLUMN desktop_group TEXT",
      // Which files unattended runs work on (own_folder, workspace; null = own_folder).
      "ALTER TABLE agent_roles ADD COLUMN file_access TEXT",
      // For "Its own desktop": what it may reach on the network (internet, off; null = internet).
      "ALTER TABLE agent_roles ADD COLUMN desktop_network TEXT",
      "ALTER TABLE agent_roles ADD COLUMN execution_environment TEXT",
    ];

    for (const sql of missionControlColumns) {
      try {
        this.db.exec(sql);
      } catch {
        // Column already exists, ignore
      }
    }

    try {
      this.db.exec("CREATE INDEX IF NOT EXISTS idx_agent_roles_company ON agent_roles(company_id)");
    } catch {
      // Index already exists, ignore
    }

    // Role metadata (kind and template provenance from the soul JSON), every start. Roles
    // used to be staged in `heartbeat_policies` here before the step below copied them into
    // `automation_profiles`; that table is retired (LegacyMemoryRetirement.ts drops it), so
    // the step below reads the role columns directly.
    const templatedRoleIds = new Set<string>();
    try {
      const roles = this.db
        .prepare(
          `SELECT id, name, role_kind, source_template_id, soul
         FROM agent_roles`,
        )
        .all() as Array<Record<string, unknown>>;
      const updateRoleMetadata = this.db.prepare(
        `UPDATE agent_roles
         SET role_kind = COALESCE(role_kind, ?),
             source_template_id = COALESCE(source_template_id, ?),
             source_template_version = COALESCE(source_template_version, ?)
         WHERE id = ?`,
      );

      for (const role of roles) {
        const roleId = typeof role.id === "string" ? role.id : "";
        if (!roleId) continue;

        let sourceTemplateId: string | null = null;
        let sourceTemplateVersion: string | null = null;

        if (typeof role.soul === "string" && role.soul.trim().length > 0) {
          try {
            const parsed = JSON.parse(role.soul) as Record<string, unknown>;
            sourceTemplateId =
              typeof parsed.sourceTemplateId === "string" ? parsed.sourceTemplateId : null;
            sourceTemplateVersion =
              typeof parsed.sourceTemplateVersion === "string"
                ? parsed.sourceTemplateVersion
                : null;
          } catch {
            // Ignore malformed soul JSON during migration.
          }
        }

        const derivedRoleKind =
          sourceTemplateId || (typeof role.name === "string" && role.name.startsWith("twin-"))
            ? "persona_template"
            : "custom";
        updateRoleMetadata.run(derivedRoleKind, sourceTemplateId, sourceTemplateVersion, roleId);

        // Templated roles never own automation; startup detaches them from core
        // automation, so backfilling one here would be recreated and deleted every launch.
        if (
          role.role_kind === "persona_template" ||
          derivedRoleKind === "persona_template" ||
          (typeof role.source_template_id === "string" && role.source_template_id !== "")
        ) {
          templatedRoleIds.add(roleId);
        }
      }
    } catch (error) {
      schemaLogger.error("Failed to migrate agent role metadata:", error);
    }

    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS automation_profiles (
          id TEXT PRIMARY KEY,
          agent_role_id TEXT NOT NULL UNIQUE REFERENCES agent_roles(id) ON DELETE CASCADE,
          enabled INTEGER NOT NULL DEFAULT 0,
          cadence_minutes INTEGER NOT NULL DEFAULT 15,
          stagger_offset_minutes INTEGER NOT NULL DEFAULT 0,
          dispatch_cooldown_minutes INTEGER NOT NULL DEFAULT 120,
          max_dispatches_per_day INTEGER NOT NULL DEFAULT 6,
          profile TEXT NOT NULL DEFAULT 'observer',
          active_hours TEXT,
          heartbeat_status TEXT NOT NULL DEFAULT 'idle',
          last_heartbeat_at INTEGER,
          last_pulse_at INTEGER,
          last_dispatch_at INTEGER,
          heartbeat_last_pulse_result TEXT,
          heartbeat_last_dispatch_kind TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_automation_profiles_enabled
          ON automation_profiles(enabled, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_automation_profiles_agent_role
          ON automation_profiles(agent_role_id);
      `);
    } catch {
      // Table already exists, ignore
    }

    try {
      const existingAutomationRoleIds = new Set(
        (
          this.db.prepare("SELECT agent_role_id FROM automation_profiles").all() as Array<{
            agent_role_id?: string;
          }>
        )
          .map((row) => (typeof row.agent_role_id === "string" ? row.agent_role_id : ""))
          .filter(Boolean),
      );
      // A legacy `heartbeat_policies` row (older profiles, until it is dropped) keeps the
      // values it was created with; other roles take their own heartbeat columns.
      const legacyPolicies = new Map<string, Record<string, unknown>>();
      if (this.schemaObjectSql("table", "heartbeat_policies")) {
        for (const row of this.db.prepare("SELECT * FROM heartbeat_policies").all() as Array<
          Record<string, unknown>
        >) {
          if (typeof row.agent_role_id === "string") legacyPolicies.set(row.agent_role_id, row);
        }
      }
      const policies = (
        this.db
          .prepare(
            `SELECT id AS agent_role_id, role_kind, name, heartbeat_enabled,
                  heartbeat_interval_minutes, heartbeat_pulse_every_minutes,
                  heartbeat_stagger_offset, heartbeat_dispatch_cooldown_minutes,
                  heartbeat_max_dispatches_per_day, heartbeat_profile, heartbeat_active_hours,
                  last_heartbeat_at, last_pulse_at, last_dispatch_at,
                  heartbeat_status, heartbeat_last_pulse_result, heartbeat_last_dispatch_kind,
                  created_at AS role_created_at, updated_at AS role_updated_at
           FROM agent_roles`,
          )
          .all() as Array<Record<string, unknown>>
      )
        .filter(
          (role) =>
            typeof role.agent_role_id === "string" &&
            (legacyPolicies.has(role.agent_role_id) || !templatedRoleIds.has(role.agent_role_id)),
        )
        .map((role): Record<string, unknown> => {
          const legacy = legacyPolicies.get(role.agent_role_id as string);
          if (legacy) return { ...legacy, ...role };
          return {
            ...role,
            enabled: role.heartbeat_enabled === 1 ? 1 : 0,
            cadence_minutes: Number(
              role.heartbeat_pulse_every_minutes || role.heartbeat_interval_minutes || 15,
            ),
            stagger_offset_minutes: Number(role.heartbeat_stagger_offset || 0),
            dispatch_cooldown_minutes: Number(role.heartbeat_dispatch_cooldown_minutes || 120),
            max_dispatches_per_day: Number(role.heartbeat_max_dispatches_per_day || 6),
            profile:
              typeof role.heartbeat_profile === "string" ? role.heartbeat_profile : "observer",
            active_hours:
              typeof role.heartbeat_active_hours === "string" ? role.heartbeat_active_hours : null,
          };
        });
      const insertAutomationProfile = this.db.prepare(
        `INSERT INTO automation_profiles (
          id, agent_role_id, enabled, cadence_minutes, stagger_offset_minutes,
          dispatch_cooldown_minutes, max_dispatches_per_day, profile, active_hours,
          heartbeat_status, last_heartbeat_at, last_pulse_at, last_dispatch_at,
          heartbeat_last_pulse_result, heartbeat_last_dispatch_kind, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const deleteTwinProfiles = this.db.prepare(
        `DELETE FROM automation_profiles
         WHERE agent_role_id IN (
           SELECT id FROM agent_roles WHERE role_kind = 'persona_template'
         )`,
      );

      deleteTwinProfiles.run();

      for (const policy of policies) {
        const agentRoleId = typeof policy.agent_role_id === "string" ? policy.agent_role_id : "";
        if (!agentRoleId || existingAutomationRoleIds.has(agentRoleId)) {
          continue;
        }
        if (policy.role_kind === "persona_template") {
          continue;
        }
        const createdAt = Number(policy.role_created_at || policy.created_at || Date.now());
        const updatedAt = Number(policy.role_updated_at || policy.updated_at || Date.now());
        insertAutomationProfile.run(
          typeof crypto?.randomUUID === "function"
            ? crypto.randomUUID()
            : `${agentRoleId}-automation-profile`,
          agentRoleId,
          policy.enabled === 1 ? 1 : 0,
          Number(policy.cadence_minutes || 15),
          Number(policy.stagger_offset_minutes || 0),
          Number(policy.dispatch_cooldown_minutes || 120),
          Number(policy.max_dispatches_per_day || 6),
          typeof policy.profile === "string" ? policy.profile : "observer",
          typeof policy.active_hours === "string" ? policy.active_hours : null,
          typeof policy.heartbeat_status === "string" ? policy.heartbeat_status : "idle",
          Number(policy.last_heartbeat_at || 0) || null,
          Number(policy.last_pulse_at || 0) || null,
          Number(policy.last_dispatch_at || 0) || null,
          typeof policy.heartbeat_last_pulse_result === "string"
            ? policy.heartbeat_last_pulse_result
            : null,
          typeof policy.heartbeat_last_dispatch_kind === "string"
            ? policy.heartbeat_last_dispatch_kind
            : null,
          createdAt,
          updatedAt,
        );
      }
    } catch (error) {
      schemaLogger.error("Failed to migrate automation profiles:", error);
    }

    // Fix broken FK reference in tasks table caused by previous heartbeat_runs migration.
    // SQLite 3.26.0+ automatically updates FK references in other tables when renaming a table.
    // If the prior migration renamed heartbeat_runs → heartbeat_runs_legacy without
    // PRAGMA legacy_alter_table = ON, the tasks table now has a broken FK to heartbeat_runs_legacy
    // (which was subsequently dropped), causing every INSERT INTO tasks to fail.
    try {
      const tasksSql = this.schemaObjectSql("table", "tasks");
      if (tasksSql?.includes("heartbeat_runs_legacy")) {
        schemaLogger.info(
          "Fixing broken tasks FK reference (heartbeat_runs_legacy -> heartbeat_runs)...",
        );
        const foreignKeysEnabled = this.db.pragma("foreign_keys", { simple: true }) as number;
        this.db.exec("PRAGMA foreign_keys = OFF");
        try {
          // writable_schema is blocked in this SQLite build — use standard table reconstruction instead.
          const fixedSql = tasksSql
            .replace(/heartbeat_runs_legacy/g, "heartbeat_runs")
            .replace(
              /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`]?tasks["'`]?/i,
              "CREATE TABLE tasks_rebuild",
            );
          this.db.exec(fixedSql);
          const columns = (
            this.db.prepare("PRAGMA table_info(tasks)").all() as Array<{ name: string }>
          )
            .map((col) => `"${col.name}"`)
            .join(", ");
          this.db.exec(`INSERT INTO tasks_rebuild (${columns}) SELECT ${columns} FROM tasks`);
          this.db.exec("DROP TABLE tasks");
          this.db.exec("ALTER TABLE tasks_rebuild RENAME TO tasks");
          schemaLogger.info("Fixed broken FK reference in tasks table.");
        } catch (rebuildErr) {
          try {
            this.db.exec("DROP TABLE IF EXISTS tasks_rebuild");
          } catch {
            // ignore cleanup error
          }
          throw rebuildErr;
        } finally {
          this.db.exec(`PRAGMA foreign_keys = ${foreignKeysEnabled ? "ON" : "OFF"}`);
        }
      }
    } catch (error) {
      schemaLogger.error("Failed to fix broken FK reference in tasks table:", error);
    }

    try {
      const heartbeatRunColumns = this.db
        .prepare("PRAGMA table_info(heartbeat_runs)")
        .all() as Array<{ name?: string; notnull?: number }>;
      const heartbeatRunColumnNames = new Set(
        heartbeatRunColumns
          .map((column) => (typeof column.name === "string" ? column.name : ""))
          .filter(Boolean),
      );
      const requiresHeartbeatRunMigration =
        heartbeatRunColumnNames.has("issue_id") &&
        (!heartbeatRunColumnNames.has("run_type") ||
          !heartbeatRunColumnNames.has("dispatch_kind") ||
          !heartbeatRunColumnNames.has("reason") ||
          !heartbeatRunColumnNames.has("cost_stats") ||
          !heartbeatRunColumnNames.has("evidence_refs") ||
          heartbeatRunColumns.some((column) => column.name === "issue_id" && column.notnull === 1));

      const heartbeatRunIndexStatements = [
        "CREATE INDEX IF NOT EXISTS idx_heartbeat_runs_issue ON heartbeat_runs(issue_id, updated_at DESC)",
        "CREATE INDEX IF NOT EXISTS idx_heartbeat_runs_status ON heartbeat_runs(status, updated_at DESC)",
        "CREATE INDEX IF NOT EXISTS idx_heartbeat_runs_agent ON heartbeat_runs(agent_role_id, updated_at DESC)",
        "CREATE INDEX IF NOT EXISTS idx_heartbeat_runs_workspace ON heartbeat_runs(workspace_id, updated_at DESC)",
        "CREATE INDEX IF NOT EXISTS idx_heartbeat_runs_type ON heartbeat_runs(run_type, updated_at DESC)",
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_heartbeat_runs_active_issue
          ON heartbeat_runs(issue_id)
          WHERE issue_id IS NOT NULL AND status IN ('queued', 'running')`,
        "CREATE INDEX IF NOT EXISTS idx_heartbeat_run_events_run ON heartbeat_run_events(run_id, timestamp ASC)",
      ];

      if (requiresHeartbeatRunMigration) {
        this.db.exec("PRAGMA foreign_keys = OFF");
        // Prevent SQLite 3.26.0+ from automatically rewriting FK references in other tables
        // (e.g. tasks.heartbeat_run_id) when we rename heartbeat_runs → heartbeat_runs_legacy.
        // Without this, those FK refs point to the legacy table after it is dropped.
        this.db.exec("PRAGMA legacy_alter_table = ON");
        try {
          this.db.exec(`
          DROP INDEX IF EXISTS idx_heartbeat_runs_issue;
          DROP INDEX IF EXISTS idx_heartbeat_runs_status;
          DROP INDEX IF EXISTS idx_heartbeat_runs_agent;
          DROP INDEX IF EXISTS idx_heartbeat_runs_workspace;
          DROP INDEX IF EXISTS idx_heartbeat_runs_type;
          DROP INDEX IF EXISTS idx_heartbeat_runs_active_issue;

          ALTER TABLE heartbeat_runs RENAME TO heartbeat_runs_legacy;
          ALTER TABLE heartbeat_run_events RENAME TO heartbeat_run_events_legacy;

          CREATE TABLE heartbeat_runs (
            id TEXT PRIMARY KEY,
            issue_id TEXT REFERENCES issues(id) ON DELETE CASCADE,
            task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
            agent_role_id TEXT REFERENCES agent_roles(id) ON DELETE SET NULL,
            workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
            run_type TEXT DEFAULT 'dispatch',
            dispatch_kind TEXT,
            reason TEXT,
            status TEXT NOT NULL,
            summary TEXT,
            error TEXT,
            cost_stats TEXT,
            evidence_refs TEXT,
            resumed_from_run_id TEXT REFERENCES heartbeat_runs(id) ON DELETE SET NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            started_at INTEGER,
            completed_at INTEGER
          );

          CREATE TABLE heartbeat_run_events (
            id TEXT PRIMARY KEY,
            run_id TEXT NOT NULL REFERENCES heartbeat_runs(id) ON DELETE CASCADE,
            timestamp INTEGER NOT NULL,
            type TEXT NOT NULL,
            payload TEXT NOT NULL
          );

          INSERT INTO heartbeat_runs (
            id, issue_id, task_id, agent_role_id, workspace_id, run_type, dispatch_kind, reason,
            status, summary, error, cost_stats, evidence_refs, resumed_from_run_id,
            created_at, updated_at, started_at, completed_at
          )
          SELECT
            id,
            issue_id,
            task_id,
            agent_role_id,
            workspace_id,
            'dispatch',
            CASE
              WHEN task_id IS NOT NULL THEN 'task'
              ELSE 'silent'
            END,
            'migrated_v2_run',
            status,
            summary,
            error,
            NULL,
            NULL,
            resumed_from_run_id,
            created_at,
            updated_at,
            started_at,
            completed_at
          FROM heartbeat_runs_legacy;

          INSERT INTO heartbeat_run_events (id, run_id, timestamp, type, payload)
          SELECT id, run_id, timestamp, type, payload
          FROM heartbeat_run_events_legacy;

          DROP TABLE heartbeat_run_events_legacy;
          DROP TABLE heartbeat_runs_legacy;
        `);
        } finally {
          this.db.exec("PRAGMA legacy_alter_table = OFF");
          this.db.exec("PRAGMA foreign_keys = ON");
        }
        for (const sql of heartbeatRunIndexStatements) {
          this.db.exec(sql);
        }
      } else {
        for (const sql of heartbeatRunIndexStatements) {
          this.db.exec(sql);
        }
      }
    } catch (error) {
      schemaLogger.error("[DatabaseManager] Failed heartbeat_runs migration:", error);
    }

    const taskLinkageColumns = [
      "ALTER TABLE tasks ADD COLUMN issue_id TEXT REFERENCES issues(id) ON DELETE SET NULL",
      "ALTER TABLE tasks ADD COLUMN heartbeat_run_id TEXT REFERENCES heartbeat_runs(id) ON DELETE SET NULL",
      "ALTER TABLE tasks ADD COLUMN company_id TEXT REFERENCES companies(id) ON DELETE SET NULL",
      "ALTER TABLE tasks ADD COLUMN goal_id TEXT REFERENCES goals(id) ON DELETE SET NULL",
      "ALTER TABLE tasks ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE SET NULL",
      "ALTER TABLE tasks ADD COLUMN request_depth INTEGER",
      "ALTER TABLE tasks ADD COLUMN billing_code TEXT",
    ];

    for (const sql of taskLinkageColumns) {
      try {
        this.db.exec(sql);
      } catch {
        // Column already exists, ignore
      }
    }

    try {
      this.db.exec("CREATE INDEX IF NOT EXISTS idx_tasks_issue_id ON tasks(issue_id)");
      this.db.exec(
        "CREATE INDEX IF NOT EXISTS idx_tasks_heartbeat_run_id ON tasks(heartbeat_run_id)",
      );
      this.db.exec("CREATE INDEX IF NOT EXISTS idx_tasks_company_id ON tasks(company_id)");
    } catch {
      // Index already exists, ignore
    }

    // Migration: Create task_subscriptions table for thread subscriptions
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS task_subscriptions (
          id TEXT PRIMARY KEY,
          task_id TEXT NOT NULL,
          agent_role_id TEXT NOT NULL,
          subscription_reason TEXT NOT NULL,
          subscribed_at INTEGER NOT NULL,
          FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
          FOREIGN KEY (agent_role_id) REFERENCES agent_roles(id) ON DELETE CASCADE,
          UNIQUE(task_id, agent_role_id)
        );

        CREATE INDEX IF NOT EXISTS idx_task_subscriptions_task ON task_subscriptions(task_id);
        CREATE INDEX IF NOT EXISTS idx_task_subscriptions_agent ON task_subscriptions(agent_role_id);
      `);
    } catch {
      // Table already exists, ignore
    }

    // The R&D Council feature was retired; its tables are dropped once on upgrade.
    this.db.exec(`
      DROP TABLE IF EXISTS council_memos;
      DROP TABLE IF EXISTS council_runs;
      DROP TABLE IF EXISTS council_configs;
    `);

    // ============ Agent Teams (Mission Control) ============

    // Migration: Create agent team tables (teams, members, runs, items)
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS agent_teams (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL REFERENCES workspaces(id),
          name TEXT NOT NULL,
          description TEXT,
          lead_agent_role_id TEXT NOT NULL REFERENCES agent_roles(id),
          max_parallel_agents INTEGER NOT NULL DEFAULT 4,
          default_model_preference TEXT,
          default_personality TEXT,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          UNIQUE(workspace_id, name)
        );

        CREATE INDEX IF NOT EXISTS idx_agent_teams_workspace ON agent_teams(workspace_id);
        CREATE INDEX IF NOT EXISTS idx_agent_teams_active ON agent_teams(workspace_id, is_active);
      `);
    } catch {
      // Table already exists, ignore
    }

    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS agent_team_members (
          id TEXT PRIMARY KEY,
          team_id TEXT NOT NULL REFERENCES agent_teams(id) ON DELETE CASCADE,
          agent_role_id TEXT NOT NULL REFERENCES agent_roles(id),
          member_order INTEGER NOT NULL DEFAULT 0,
          is_required INTEGER NOT NULL DEFAULT 0,
          role_guidance TEXT,
          created_at INTEGER NOT NULL,
          UNIQUE(team_id, agent_role_id)
        );

        CREATE INDEX IF NOT EXISTS idx_team_members_team ON agent_team_members(team_id);
        CREATE INDEX IF NOT EXISTS idx_team_members_role ON agent_team_members(agent_role_id);
      `);
    } catch {
      // Table already exists, ignore
    }

    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS agent_team_runs (
          id TEXT PRIMARY KEY,
          team_id TEXT NOT NULL REFERENCES agent_teams(id),
          root_task_id TEXT NOT NULL REFERENCES tasks(id),
          root_run_id TEXT,
          status TEXT NOT NULL,
          started_at INTEGER NOT NULL,
          completed_at INTEGER,
          error TEXT,
          summary TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_team_runs_team ON agent_team_runs(team_id);
        CREATE INDEX IF NOT EXISTS idx_team_runs_root_task ON agent_team_runs(root_task_id);
        CREATE INDEX IF NOT EXISTS idx_team_runs_status ON agent_team_runs(status);
      `);
    } catch {
      // Table already exists, ignore
    }

    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS agent_team_items (
          id TEXT PRIMARY KEY,
          team_run_id TEXT NOT NULL REFERENCES agent_team_runs(id) ON DELETE CASCADE,
          parent_item_id TEXT REFERENCES agent_team_items(id),
          title TEXT NOT NULL,
          description TEXT,
          owner_agent_role_id TEXT REFERENCES agent_roles(id),
          source_task_id TEXT REFERENCES tasks(id),
          status TEXT NOT NULL,
          result_summary TEXT,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_team_items_run ON agent_team_items(team_run_id);
        CREATE INDEX IF NOT EXISTS idx_team_items_source_task ON agent_team_items(source_task_id);
        CREATE INDEX IF NOT EXISTS idx_team_items_status ON agent_team_items(status);
      `);
    } catch {
      // Table already exists, ignore
    }

    // ============ Collaborative Thoughts (Team Multi-Agent Thinking) ============

    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS agent_team_thoughts (
          id TEXT PRIMARY KEY,
          team_run_id TEXT NOT NULL REFERENCES agent_team_runs(id) ON DELETE CASCADE,
          team_item_id TEXT REFERENCES agent_team_items(id),
          agent_role_id TEXT NOT NULL REFERENCES agent_roles(id),
          agent_display_name TEXT NOT NULL,
          agent_icon TEXT NOT NULL DEFAULT '🤖',
          agent_color TEXT NOT NULL DEFAULT '#6366f1',
          phase TEXT NOT NULL,
          content TEXT NOT NULL,
          is_streaming INTEGER NOT NULL DEFAULT 0,
          source_task_id TEXT REFERENCES tasks(id),
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_team_thoughts_run ON agent_team_thoughts(team_run_id, created_at ASC);
        CREATE INDEX IF NOT EXISTS idx_team_thoughts_source_task ON agent_team_thoughts(source_task_id);
      `);
    } catch {
      // Table already exists, ignore
    }

    // Never attach an old team to a later attempt by backfilling from the current task.
    const teamRunColumns = this.db.pragma("table_info(agent_team_runs)") as Array<{ name: string }>;
    if (!teamRunColumns.some((column) => column.name === "root_run_id")) {
      this.db.exec("ALTER TABLE agent_team_runs ADD COLUMN root_run_id TEXT");
    }

    // Migration: Add phase and collaborative_mode columns to agent_team_runs
    try {
      this.db.exec("ALTER TABLE agent_team_runs ADD COLUMN phase TEXT DEFAULT 'dispatch'");
    } catch {
      // Column already exists, ignore
    }
    try {
      this.db.exec("ALTER TABLE agent_team_runs ADD COLUMN collaborative_mode INTEGER DEFAULT 0");
    } catch {
      // Column already exists, ignore
    }

    // ============ Git Worktree Support ============

    // Add worktree columns to tasks table
    const worktreeColumns = [
      "ALTER TABLE tasks ADD COLUMN worktree_path TEXT",
      "ALTER TABLE tasks ADD COLUMN worktree_branch TEXT",
      "ALTER TABLE tasks ADD COLUMN worktree_status TEXT",
      "ALTER TABLE tasks ADD COLUMN session_id TEXT",
      "ALTER TABLE tasks ADD COLUMN branch_from_task_id TEXT REFERENCES tasks(id)",
      "ALTER TABLE tasks ADD COLUMN branch_from_event_id TEXT",
      "ALTER TABLE tasks ADD COLUMN branch_label TEXT",
      "ALTER TABLE tasks ADD COLUMN resume_strategy TEXT",
    ];
    for (const sql of worktreeColumns) {
      try {
        this.db.exec(sql);
      } catch {
        // Column already exists
      }
    }

    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS worktree_info (
          task_id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          repo_path TEXT,
          worktree_path TEXT NOT NULL,
          branch_name TEXT NOT NULL,
          base_branch TEXT NOT NULL,
          base_commit TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'creating',
          created_at INTEGER NOT NULL,
          last_commit_sha TEXT,
          last_commit_message TEXT,
          merge_result TEXT,
          repositories TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_worktree_info_workspace ON worktree_info(workspace_id);
      `);
    } catch {
      // Table already exists
    }

    try {
      this.db.exec("ALTER TABLE worktree_info ADD COLUMN repo_path TEXT");
    } catch {
      // Column already exists
    }

    try {
      this.db.exec("ALTER TABLE worktree_info ADD COLUMN repositories TEXT");
    } catch {
      // Column already exists
    }

    try {
      this.db.exec("CREATE INDEX IF NOT EXISTS idx_tasks_session_id ON tasks(session_id)");
    } catch {
      // Index already exists
    }
    try {
      this.db.exec(
        "CREATE INDEX IF NOT EXISTS idx_tasks_session_updated_at ON tasks(session_id, updated_at DESC)",
      );
    } catch {
      // Index already exists
    }

    // ============ Persistent Teams Migration ============
    try {
      this.db.exec("ALTER TABLE agent_teams ADD COLUMN persistent INTEGER DEFAULT 0");
    } catch {
      // Column already exists
    }
    try {
      this.db.exec("ALTER TABLE agent_teams ADD COLUMN default_workspace_id TEXT");
    } catch {
      // Column already exists
    }
    try {
      this.db.exec("ALTER TABLE companies ADD COLUMN default_workspace_id TEXT");
    } catch {
      // Column already exists
    }

    // ============ User Prompt for Agent-Dispatched Tasks ============
    try {
      this.db.exec("ALTER TABLE tasks ADD COLUMN user_prompt TEXT");
    } catch {
      // Column already exists
    }

    // ============ Task Source (manual, cron, hook, api) ============
    try {
      this.db.exec("ALTER TABLE tasks ADD COLUMN source TEXT DEFAULT 'manual'");
    } catch {
      // Column already exists
    }

    // ============ Hook Session Idempotency ============
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS hook_sessions (
          session_key TEXT PRIMARY KEY,
          task_id TEXT NOT NULL REFERENCES tasks(id),
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_hook_sessions_task ON hook_sessions(task_id);
      `);
    } catch {
      // Table/index already exists
    }

    // ============ Hook Session Locks ============
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS hook_session_locks (
          session_key TEXT PRIMARY KEY,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_hook_session_locks_expires ON hook_session_locks(expires_at);
      `);
    } catch {
      // Table/index already exists
    }

    // ============ Knowledge Graph Tables ============

    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS kg_entity_types (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT,
          color TEXT,
          icon TEXT,
          is_builtin INTEGER DEFAULT 0,
          created_at INTEGER NOT NULL,
          UNIQUE(workspace_id, name)
        );

        CREATE INDEX IF NOT EXISTS idx_kg_entity_types_workspace ON kg_entity_types(workspace_id);
        CREATE INDEX IF NOT EXISTS idx_kg_entity_types_name ON kg_entity_types(workspace_id, name);
      `);
    } catch {
      // Table already exists
    }

    // Older builds could install this trigger before its referenced core tables
    // existed. SQLite then rejects unrelated ALTER TABLE operations while
    // validating the broken trigger. Reinstall it after the core schema exists.
    this.db.exec("DROP TRIGGER IF EXISTS prevent_automation_profile_delete_with_core_history");

    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS kg_entities (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          entity_type_id TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT,
          properties TEXT DEFAULT '{}',
          confidence REAL DEFAULT 1.0,
          source TEXT DEFAULT 'manual',
          source_task_id TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (entity_type_id) REFERENCES kg_entity_types(id),
          UNIQUE(workspace_id, entity_type_id, name)
        );

        CREATE INDEX IF NOT EXISTS idx_kg_entities_workspace ON kg_entities(workspace_id);
        CREATE INDEX IF NOT EXISTS idx_kg_entities_type ON kg_entities(entity_type_id);
        CREATE INDEX IF NOT EXISTS idx_kg_entities_name ON kg_entities(workspace_id, name);
        CREATE INDEX IF NOT EXISTS idx_kg_entities_source ON kg_entities(source);
        CREATE INDEX IF NOT EXISTS idx_kg_entities_confidence ON kg_entities(confidence);
      `);
    } catch {
      // Table already exists
    }

    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS kg_edges (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          source_entity_id TEXT NOT NULL,
          target_entity_id TEXT NOT NULL,
          edge_type TEXT NOT NULL,
          properties TEXT DEFAULT '{}',
          confidence REAL DEFAULT 1.0,
          source TEXT DEFAULT 'manual',
          source_task_id TEXT,
          created_at INTEGER NOT NULL,
          valid_from INTEGER,
          valid_to INTEGER,
          FOREIGN KEY (source_entity_id) REFERENCES kg_entities(id) ON DELETE CASCADE,
          FOREIGN KEY (target_entity_id) REFERENCES kg_entities(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_kg_edges_workspace ON kg_edges(workspace_id);
        CREATE INDEX IF NOT EXISTS idx_kg_edges_source ON kg_edges(source_entity_id);
        CREATE INDEX IF NOT EXISTS idx_kg_edges_target ON kg_edges(target_entity_id);
        CREATE INDEX IF NOT EXISTS idx_kg_edges_type ON kg_edges(edge_type);
        CREATE INDEX IF NOT EXISTS idx_kg_edges_validity ON kg_edges(valid_from, valid_to);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_kg_edges_current_unique
          ON kg_edges(workspace_id, source_entity_id, target_entity_id, edge_type)
          WHERE valid_to IS NULL;
      `);
    } catch {
      // Table already exists
    }

    this.upgradeKnowledgeGraphEdgesForTemporalValidity();

    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS kg_observations (
          id TEXT PRIMARY KEY,
          entity_id TEXT NOT NULL,
          content TEXT NOT NULL,
          source TEXT DEFAULT 'manual',
          source_task_id TEXT,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (entity_id) REFERENCES kg_entities(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_kg_observations_entity ON kg_observations(entity_id);
        CREATE INDEX IF NOT EXISTS idx_kg_observations_created ON kg_observations(created_at);
      `);
    } catch {
      // Table already exists
    }

    // The improvement_* tables of the retired self-improvement loop are no longer created;
    // SubconsciousMigrationService copies what an older profile holds, and
    // LegacyMemoryRetirement.ts drops them afterwards.
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS subconscious_targets (
          target_key TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          workspace_id TEXT,
          ref_json TEXT NOT NULL,
          health TEXT NOT NULL,
          state TEXT NOT NULL,
          persistence TEXT NOT NULL DEFAULT 'durable',
          missed_run_policy TEXT NOT NULL DEFAULT 'catchUp',
          next_eligible_at INTEGER,
          last_observed_at INTEGER,
          last_action_at INTEGER,
          expires_at INTEGER,
          jitter_ms INTEGER,
          last_meaningful_outcome TEXT,
          last_winner TEXT,
          last_run_at INTEGER,
          last_evidence_at INTEGER,
          backlog_count INTEGER NOT NULL DEFAULT 0,
          evidence_fingerprint TEXT,
          last_dispatch_kind TEXT,
          last_dispatch_status TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_subconscious_targets_workspace
          ON subconscious_targets(workspace_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_subconscious_targets_kind
          ON subconscious_targets(kind, updated_at DESC);

        CREATE TABLE IF NOT EXISTS subconscious_runs (
          id TEXT PRIMARY KEY,
          target_key TEXT NOT NULL,
          workspace_id TEXT,
          stage TEXT NOT NULL,
          outcome TEXT,
          evidence_fingerprint TEXT NOT NULL,
          evidence_summary TEXT NOT NULL,
          artifact_root TEXT NOT NULL,
          dispatch_kind TEXT,
          dispatch_status TEXT,
          blocked_reason TEXT,
          error TEXT,
          confidence REAL,
          risk_level TEXT,
          evidence_sources_json TEXT,
          evidence_freshness REAL,
          permission_decision TEXT,
          notification_intent TEXT,
          rejected_hypothesis_ids_json TEXT NOT NULL,
          started_at INTEGER NOT NULL,
          completed_at INTEGER,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (target_key) REFERENCES subconscious_targets(target_key) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_subconscious_runs_target
          ON subconscious_runs(target_key, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_subconscious_runs_stage
          ON subconscious_runs(stage, created_at DESC);

        CREATE TABLE IF NOT EXISTS subconscious_hypotheses (
          id TEXT PRIMARY KEY,
          run_id TEXT NOT NULL,
          target_key TEXT NOT NULL,
          title TEXT NOT NULL,
          summary TEXT NOT NULL,
          rationale TEXT NOT NULL,
          confidence REAL NOT NULL DEFAULT 0,
          evidence_refs_json TEXT NOT NULL,
          status TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (run_id) REFERENCES subconscious_runs(id) ON DELETE CASCADE,
          FOREIGN KEY (target_key) REFERENCES subconscious_targets(target_key) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_subconscious_hypotheses_run
          ON subconscious_hypotheses(run_id, created_at ASC);

        CREATE TABLE IF NOT EXISTS subconscious_critiques (
          id TEXT PRIMARY KEY,
          run_id TEXT NOT NULL,
          target_key TEXT NOT NULL,
          hypothesis_id TEXT NOT NULL,
          verdict TEXT NOT NULL,
          objection TEXT NOT NULL,
          response TEXT,
          evidence_refs_json TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (run_id) REFERENCES subconscious_runs(id) ON DELETE CASCADE,
          FOREIGN KEY (target_key) REFERENCES subconscious_targets(target_key) ON DELETE CASCADE,
          FOREIGN KEY (hypothesis_id) REFERENCES subconscious_hypotheses(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_subconscious_critiques_run
          ON subconscious_critiques(run_id, created_at ASC);

        CREATE TABLE IF NOT EXISTS subconscious_decisions (
          id TEXT PRIMARY KEY,
          run_id TEXT NOT NULL UNIQUE,
          target_key TEXT NOT NULL,
          winning_hypothesis_id TEXT NOT NULL,
          winner_summary TEXT NOT NULL,
          recommendation TEXT NOT NULL,
          rejected_hypothesis_ids_json TEXT NOT NULL,
          rationale TEXT NOT NULL,
          next_backlog_json TEXT NOT NULL,
          outcome TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (run_id) REFERENCES subconscious_runs(id) ON DELETE CASCADE,
          FOREIGN KEY (target_key) REFERENCES subconscious_targets(target_key) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_subconscious_decisions_target
          ON subconscious_decisions(target_key, created_at DESC);

        CREATE TABLE IF NOT EXISTS subconscious_backlog_items (
          id TEXT PRIMARY KEY,
          target_key TEXT NOT NULL,
          title TEXT NOT NULL,
          summary TEXT NOT NULL,
          status TEXT NOT NULL,
          priority REAL NOT NULL DEFAULT 0,
          executor_kind TEXT,
          source_run_id TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (target_key) REFERENCES subconscious_targets(target_key) ON DELETE CASCADE,
          FOREIGN KEY (source_run_id) REFERENCES subconscious_runs(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS idx_subconscious_backlog_target
          ON subconscious_backlog_items(target_key, status, priority DESC, updated_at DESC);

        CREATE TABLE IF NOT EXISTS subconscious_dispatch_records (
          id TEXT PRIMARY KEY,
          run_id TEXT NOT NULL,
          target_key TEXT NOT NULL,
          kind TEXT NOT NULL,
          status TEXT NOT NULL,
          task_id TEXT,
          external_ref_id TEXT,
          summary TEXT NOT NULL,
          error TEXT,
          metadata_json TEXT,
          created_at INTEGER NOT NULL,
          completed_at INTEGER,
          FOREIGN KEY (run_id) REFERENCES subconscious_runs(id) ON DELETE CASCADE,
          FOREIGN KEY (target_key) REFERENCES subconscious_targets(target_key) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_subconscious_dispatch_target
          ON subconscious_dispatch_records(target_key, created_at DESC);

        CREATE TABLE IF NOT EXISTS core_traces (
          id TEXT PRIMARY KEY,
          profile_id TEXT NOT NULL REFERENCES automation_profiles(id) ON DELETE CASCADE,
          workspace_id TEXT,
          target_key TEXT,
          source_surface TEXT NOT NULL,
          trace_kind TEXT NOT NULL,
          status TEXT NOT NULL,
          task_id TEXT,
          heartbeat_run_id TEXT,
          subconscious_run_id TEXT,
          summary TEXT,
          error TEXT,
          started_at INTEGER NOT NULL,
          completed_at INTEGER,
          created_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_core_traces_profile
          ON core_traces(profile_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_core_traces_workspace
          ON core_traces(workspace_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_core_traces_target
          ON core_traces(target_key, created_at DESC);

        CREATE TABLE IF NOT EXISTS core_trace_events (
          id TEXT PRIMARY KEY,
          trace_id TEXT NOT NULL REFERENCES core_traces(id) ON DELETE CASCADE,
          phase TEXT NOT NULL,
          event_type TEXT NOT NULL,
          summary TEXT NOT NULL,
          details_json TEXT,
          created_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_core_trace_events_trace
          ON core_trace_events(trace_id, created_at ASC);

        CREATE TABLE IF NOT EXISTS core_memory_candidates (
          id TEXT PRIMARY KEY,
          trace_id TEXT NOT NULL REFERENCES core_traces(id) ON DELETE CASCADE,
          profile_id TEXT NOT NULL REFERENCES automation_profiles(id) ON DELETE CASCADE,
          workspace_id TEXT,
          scope_kind TEXT NOT NULL,
          scope_ref TEXT NOT NULL,
          candidate_type TEXT NOT NULL,
          summary TEXT NOT NULL,
          details TEXT,
          confidence REAL NOT NULL,
          novelty_score REAL NOT NULL,
          stability_score REAL NOT NULL,
          status TEXT NOT NULL,
          resolution TEXT,
          source_run_id TEXT,
          created_at INTEGER NOT NULL,
          resolved_at INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_core_memory_candidates_scope
          ON core_memory_candidates(scope_kind, scope_ref, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_core_memory_candidates_status
          ON core_memory_candidates(status, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_core_memory_candidates_profile
          ON core_memory_candidates(profile_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS core_memory_distill_runs (
          id TEXT PRIMARY KEY,
          profile_id TEXT NOT NULL REFERENCES automation_profiles(id) ON DELETE CASCADE,
          workspace_id TEXT,
          mode TEXT NOT NULL,
          source_trace_count INTEGER NOT NULL DEFAULT 0,
          candidate_count INTEGER NOT NULL DEFAULT 0,
          accepted_count INTEGER NOT NULL DEFAULT 0,
          pruned_count INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL,
          summary_json TEXT,
          error TEXT,
          started_at INTEGER NOT NULL,
          completed_at INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_core_memory_distill_runs_profile
          ON core_memory_distill_runs(profile_id, started_at DESC);

        CREATE TABLE IF NOT EXISTS core_memory_scope_state (
          scope_kind TEXT NOT NULL,
          scope_ref TEXT NOT NULL,
          last_trace_at INTEGER,
          last_distill_at INTEGER,
          last_prune_at INTEGER,
          stability_version INTEGER NOT NULL DEFAULT 1,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (scope_kind, scope_ref)
        );

        CREATE TABLE IF NOT EXISTS core_failure_records (
          id TEXT PRIMARY KEY,
          trace_id TEXT NOT NULL REFERENCES core_traces(id) ON DELETE CASCADE,
          profile_id TEXT NOT NULL REFERENCES automation_profiles(id) ON DELETE CASCADE,
          workspace_id TEXT,
          target_key TEXT,
          category TEXT NOT NULL,
          severity TEXT NOT NULL,
          fingerprint TEXT NOT NULL,
          summary TEXT NOT NULL,
          details TEXT,
          status TEXT NOT NULL,
          source_surface TEXT NOT NULL,
          task_id TEXT,
          created_at INTEGER NOT NULL,
          resolved_at INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_core_failure_records_profile
          ON core_failure_records(profile_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_core_failure_records_trace
          ON core_failure_records(trace_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_core_failure_records_fingerprint
          ON core_failure_records(fingerprint, created_at DESC);

        CREATE TABLE IF NOT EXISTS core_failure_clusters (
          id TEXT PRIMARY KEY,
          profile_id TEXT NOT NULL REFERENCES automation_profiles(id) ON DELETE CASCADE,
          workspace_id TEXT,
          category TEXT NOT NULL,
          fingerprint TEXT NOT NULL,
          root_cause_summary TEXT NOT NULL,
          status TEXT NOT NULL,
          recurrence_count INTEGER NOT NULL DEFAULT 1,
          linked_eval_case_id TEXT,
          linked_experiment_id TEXT,
          first_seen_at INTEGER NOT NULL,
          last_seen_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_core_failure_clusters_profile
          ON core_failure_clusters(profile_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_core_failure_clusters_fingerprint
          ON core_failure_clusters(fingerprint, updated_at DESC);

        CREATE TABLE IF NOT EXISTS core_failure_cluster_members (
          cluster_id TEXT NOT NULL REFERENCES core_failure_clusters(id) ON DELETE CASCADE,
          failure_record_id TEXT NOT NULL REFERENCES core_failure_records(id) ON DELETE CASCADE,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (cluster_id, failure_record_id)
        );

        CREATE TABLE IF NOT EXISTS core_eval_cases (
          id TEXT PRIMARY KEY,
          profile_id TEXT NOT NULL REFERENCES automation_profiles(id) ON DELETE CASCADE,
          workspace_id TEXT,
          cluster_id TEXT NOT NULL REFERENCES core_failure_clusters(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          spec_json TEXT NOT NULL,
          status TEXT NOT NULL,
          pass_count INTEGER NOT NULL DEFAULT 0,
          fail_count INTEGER NOT NULL DEFAULT 0,
          last_run_at INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_core_eval_cases_profile
          ON core_eval_cases(profile_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_core_eval_cases_cluster
          ON core_eval_cases(cluster_id, updated_at DESC);

        CREATE TABLE IF NOT EXISTS core_eval_case_runs (
          id TEXT PRIMARY KEY,
          case_id TEXT NOT NULL REFERENCES core_eval_cases(id) ON DELETE CASCADE,
          passed INTEGER NOT NULL,
          summary TEXT NOT NULL,
          details_json TEXT,
          created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS core_harness_experiments (
          id TEXT PRIMARY KEY,
          profile_id TEXT NOT NULL REFERENCES automation_profiles(id) ON DELETE CASCADE,
          workspace_id TEXT,
          cluster_id TEXT NOT NULL REFERENCES core_failure_clusters(id) ON DELETE CASCADE,
          change_kind TEXT NOT NULL,
          proposal_json TEXT NOT NULL,
          status TEXT NOT NULL,
          summary TEXT,
          promoted_at INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_core_harness_experiments_profile
          ON core_harness_experiments(profile_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_core_harness_experiments_cluster
          ON core_harness_experiments(cluster_id, updated_at DESC);

        CREATE TABLE IF NOT EXISTS core_harness_experiment_runs (
          id TEXT PRIMARY KEY,
          experiment_id TEXT NOT NULL REFERENCES core_harness_experiments(id) ON DELETE CASCADE,
          status TEXT NOT NULL,
          baseline_json TEXT,
          outcome_json TEXT,
          gate_result_id TEXT,
          summary TEXT,
          created_at INTEGER NOT NULL,
          started_at INTEGER,
          completed_at INTEGER
        );

        CREATE TABLE IF NOT EXISTS core_regression_gate_results (
          id TEXT PRIMARY KEY,
          experiment_run_id TEXT NOT NULL REFERENCES core_harness_experiment_runs(id) ON DELETE CASCADE,
          passed INTEGER NOT NULL,
          target_improved INTEGER NOT NULL,
          regressions_detected_json TEXT NOT NULL,
          summary TEXT NOT NULL,
          details_json TEXT,
          created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS core_learnings_log (
          id TEXT PRIMARY KEY,
          profile_id TEXT NOT NULL REFERENCES automation_profiles(id) ON DELETE CASCADE,
          workspace_id TEXT,
          kind TEXT NOT NULL,
          summary TEXT NOT NULL,
          details TEXT,
          related_cluster_id TEXT,
          related_experiment_id TEXT,
          created_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_core_learnings_profile
          ON core_learnings_log(profile_id, created_at DESC);
      `);
    } catch {
      // Table already exists
    }

    try {
      this.db.exec(`
        CREATE TRIGGER IF NOT EXISTS prevent_automation_profile_delete_with_core_history
        BEFORE DELETE ON automation_profiles
        FOR EACH ROW
        WHEN EXISTS (SELECT 1 FROM core_traces WHERE profile_id = OLD.id LIMIT 1)
          OR EXISTS (SELECT 1 FROM core_memory_candidates WHERE profile_id = OLD.id LIMIT 1)
          OR EXISTS (SELECT 1 FROM core_memory_distill_runs WHERE profile_id = OLD.id LIMIT 1)
          OR EXISTS (SELECT 1 FROM core_failure_records WHERE profile_id = OLD.id LIMIT 1)
          OR EXISTS (SELECT 1 FROM core_failure_clusters WHERE profile_id = OLD.id LIMIT 1)
          OR EXISTS (SELECT 1 FROM core_eval_cases WHERE profile_id = OLD.id LIMIT 1)
          OR EXISTS (SELECT 1 FROM core_harness_experiments WHERE profile_id = OLD.id LIMIT 1)
          OR EXISTS (SELECT 1 FROM core_learnings_log WHERE profile_id = OLD.id LIMIT 1)
        BEGIN
          SELECT RAISE(ABORT, 'Cannot delete automation profile with preserved core history');
        END;
      `);
    } catch (error) {
      schemaLogger.warn(
        "[DatabaseManager] Failed to install automation profile delete guard:",
        error,
      );
    }

    try {
      this.db.exec(`
        INSERT OR IGNORE INTO core_traces (
          id, profile_id, workspace_id, target_key, source_surface, trace_kind, status,
          task_id, heartbeat_run_id, subconscious_run_id, summary, error, started_at, completed_at, created_at
        )
        SELECT
          'hbtrace:' || r.id,
          ap.id,
          r.workspace_id,
          CASE WHEN r.agent_role_id IS NOT NULL THEN 'agent_role:' || r.agent_role_id ELSE NULL END,
          'heartbeat',
          'pulse_cycle',
          CASE
            WHEN r.status = 'failed' THEN 'failed'
            WHEN r.status = 'cancelled' THEN 'skipped'
            WHEN r.status = 'running' THEN 'running'
            ELSE 'completed'
          END,
          r.task_id,
          r.id,
          NULL,
          COALESCE(r.summary, r.reason),
          r.error,
          COALESCE(r.started_at, r.created_at),
          r.completed_at,
          r.created_at
        FROM heartbeat_runs r
        JOIN automation_profiles ap ON ap.agent_role_id = r.agent_role_id;

        INSERT OR IGNORE INTO core_trace_events (
          id, trace_id, phase, event_type, summary, details_json, created_at
        )
        SELECT
          'hbtrace-event:start:' || r.id,
          'hbtrace:' || r.id,
          'start',
          'heartbeat.run_started',
          COALESCE(r.reason, 'Heartbeat run started'),
          NULL,
          COALESCE(r.started_at, r.created_at)
        FROM heartbeat_runs r
        JOIN automation_profiles ap ON ap.agent_role_id = r.agent_role_id;

        INSERT OR IGNORE INTO core_trace_events (
          id, trace_id, phase, event_type, summary, details_json, created_at
        )
        SELECT
          'hbtrace-event:complete:' || r.id,
          'hbtrace:' || r.id,
          CASE
            WHEN r.status = 'failed' THEN 'error'
            WHEN r.run_type = 'dispatch' THEN 'dispatch'
            ELSE 'complete'
          END,
          CASE
            WHEN r.status = 'failed' THEN 'heartbeat.run_failed'
            WHEN r.run_type = 'dispatch' THEN 'heartbeat.dispatch_finished'
            ELSE 'heartbeat.run_finished'
          END,
          COALESCE(r.summary, r.reason, 'Heartbeat run completed'),
          NULL,
          COALESCE(r.completed_at, r.updated_at, r.created_at)
        FROM heartbeat_runs r
        JOIN automation_profiles ap ON ap.agent_role_id = r.agent_role_id
        WHERE r.status != 'running';

        INSERT OR IGNORE INTO core_traces (
          id, profile_id, workspace_id, target_key, source_surface, trace_kind, status,
          task_id, heartbeat_run_id, subconscious_run_id, summary, error, started_at, completed_at, created_at
        )
        SELECT
          'sctrace:' || r.id,
          ap.id,
          r.workspace_id,
          r.target_key,
          'subconscious',
          'subconscious_cycle',
          CASE
            WHEN r.stage = 'failed' OR r.outcome = 'failed' THEN 'failed'
            WHEN r.stage = 'blocked' THEN 'skipped'
            WHEN r.stage = 'completed' THEN 'completed'
            ELSE 'running'
          END,
          dr.task_id,
          NULL,
          r.id,
          r.evidence_summary,
          r.error,
          r.started_at,
          r.completed_at,
          r.created_at
        FROM subconscious_runs r
        LEFT JOIN subconscious_dispatch_records dr ON dr.run_id = r.id
        JOIN automation_profiles ap ON r.target_key = 'agent_role:' || ap.agent_role_id;

        INSERT OR IGNORE INTO core_trace_events (
          id, trace_id, phase, event_type, summary, details_json, created_at
        )
        SELECT
          'sctrace-event:start:' || r.id,
          'sctrace:' || r.id,
          'start',
          'subconscious.run_started',
          COALESCE(r.evidence_summary, 'Subconscious run started'),
          NULL,
          r.started_at
        FROM subconscious_runs r
        JOIN automation_profiles ap ON r.target_key = 'agent_role:' || ap.agent_role_id;

        INSERT OR IGNORE INTO core_trace_events (
          id, trace_id, phase, event_type, summary, details_json, created_at
        )
        SELECT
          'sctrace-event:complete:' || r.id,
          'sctrace:' || r.id,
          CASE
            WHEN r.stage = 'failed' OR r.outcome = 'failed' THEN 'error'
            WHEN r.dispatch_kind IS NOT NULL THEN 'dispatch'
            ELSE 'complete'
          END,
          CASE
            WHEN r.stage = 'failed' OR r.outcome = 'failed' THEN 'subconscious.run_failed'
            WHEN r.dispatch_kind IS NOT NULL THEN 'subconscious.dispatch_finished'
            ELSE 'subconscious.run_finished'
          END,
          COALESCE(r.evidence_summary, r.outcome, 'Subconscious run completed'),
          NULL,
          COALESCE(r.completed_at, r.created_at)
        FROM subconscious_runs r
        JOIN automation_profiles ap ON r.target_key = 'agent_role:' || ap.agent_role_id
        WHERE r.stage IN ('completed', 'failed', 'blocked');

        INSERT OR IGNORE INTO core_memory_scope_state (
          scope_kind, scope_ref, last_trace_at, last_distill_at, last_prune_at, stability_version, updated_at
        )
        SELECT
          'automation_profile',
          ap.id,
          MAX(ct.created_at),
          NULL,
          NULL,
          1,
          COALESCE(MAX(ct.created_at), CAST(strftime('%s','now') AS INTEGER) * 1000)
        FROM automation_profiles ap
        LEFT JOIN core_traces ct ON ct.profile_id = ap.id
        GROUP BY ap.id;

        INSERT OR IGNORE INTO core_failure_records (
          id, trace_id, profile_id, workspace_id, target_key, category, severity, fingerprint,
          summary, details, status, source_surface, task_id, created_at, resolved_at
        )
        SELECT
          'core-failure:' || ct.id,
          ct.id,
          ct.profile_id,
          ct.workspace_id,
          ct.target_key,
          CASE
            WHEN LOWER(COALESCE(ct.summary, '') || ' ' || COALESCE(ct.error, '')) LIKE '%cooldown%' THEN 'cooldown_policy_mismatch'
            WHEN LOWER(COALESCE(ct.summary, '') || ' ' || COALESCE(ct.error, '')) LIKE '%active hours%' THEN 'wake_timing'
            WHEN LOWER(COALESCE(ct.summary, '') || ' ' || COALESCE(ct.error, '')) LIKE '%no evidence%' THEN 'subconscious_low_signal'
            WHEN LOWER(COALESCE(ct.summary, '') || ' ' || COALESCE(ct.error, '')) LIKE '%duplicate%' THEN 'subconscious_duplication'
            WHEN LOWER(COALESCE(ct.summary, '') || ' ' || COALESCE(ct.error, '')) LIKE '%budget%' THEN 'budget_policy_mismatch'
            ELSE 'unknown'
          END,
          CASE WHEN ct.status = 'failed' THEN 'high' ELSE 'medium' END,
          LOWER(COALESCE(ct.source_surface, '') || '::' || COALESCE(ct.trace_kind, '') || '::' || COALESCE(ct.target_key, '') || '::' || COALESCE(ct.summary, '') || '::' || COALESCE(ct.error, '')),
          COALESCE(ct.summary, ct.error, 'Core runtime issue detected'),
          ct.error,
          CASE WHEN ct.status = 'completed' THEN 'clustered' ELSE 'open' END,
          ct.source_surface,
          ct.task_id,
          COALESCE(ct.completed_at, ct.created_at),
          CASE WHEN ct.status = 'completed' THEN COALESCE(ct.completed_at, ct.created_at) ELSE NULL END
        FROM core_traces ct
        WHERE ct.status IN ('failed', 'skipped')
           OR LOWER(COALESCE(ct.summary, '') || ' ' || COALESCE(ct.error, '')) LIKE '%no evidence%'
           OR LOWER(COALESCE(ct.summary, '') || ' ' || COALESCE(ct.error, '')) LIKE '%duplicate%'
           OR LOWER(COALESCE(ct.summary, '') || ' ' || COALESCE(ct.error, '')) LIKE '%cooldown%';
      `);
    } catch (error) {
      schemaLogger.error("[DatabaseManager] Failed core trace backfill:", error);
    }

    for (const statement of [
      "ALTER TABLE subconscious_targets ADD COLUMN persistence TEXT NOT NULL DEFAULT 'durable'",
      "ALTER TABLE subconscious_targets ADD COLUMN missed_run_policy TEXT NOT NULL DEFAULT 'catchUp'",
      "ALTER TABLE subconscious_targets ADD COLUMN next_eligible_at INTEGER",
      "ALTER TABLE subconscious_targets ADD COLUMN last_observed_at INTEGER",
      "ALTER TABLE subconscious_targets ADD COLUMN last_action_at INTEGER",
      "ALTER TABLE subconscious_targets ADD COLUMN expires_at INTEGER",
      "ALTER TABLE subconscious_targets ADD COLUMN jitter_ms INTEGER",
      "ALTER TABLE subconscious_targets ADD COLUMN last_meaningful_outcome TEXT",
      "ALTER TABLE subconscious_runs ADD COLUMN confidence REAL",
      "ALTER TABLE subconscious_runs ADD COLUMN risk_level TEXT",
      "ALTER TABLE subconscious_runs ADD COLUMN evidence_sources_json TEXT",
      "ALTER TABLE subconscious_runs ADD COLUMN evidence_freshness REAL",
      "ALTER TABLE subconscious_runs ADD COLUMN permission_decision TEXT",
      "ALTER TABLE subconscious_runs ADD COLUMN notification_intent TEXT",
    ]) {
      try {
        this.db.exec(statement);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/duplicate column name|already exists/i.test(msg)) {
          continue; // Expected when column exists
        }
        schemaLogger.error(
          "[DatabaseManager] Migration failed (schema may be inconsistent):",
          statement,
          msg,
        );
        throw err;
      }
    }

    // Device management: target_node_id on tasks + device_profiles table
    for (const statement of ["ALTER TABLE tasks ADD COLUMN target_node_id TEXT"]) {
      try {
        this.db.exec(statement);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/duplicate column name|already exists/i.test(msg)) {
          continue; // Expected when column exists
        }
        schemaLogger.error(
          "[DatabaseManager] Migration failed (schema may be inconsistent):",
          statement,
          msg,
        );
        throw err;
      }
    }

    // Who wrote the task's title and prompt (Task.promptProvenance). Existing rows stay NULL:
    // a task created before this column existed does not count its prompt as the user's words,
    // so only what the user types next can expose the admin-lane tools.
    for (const statement of ["ALTER TABLE tasks ADD COLUMN prompt_provenance TEXT"]) {
      try {
        this.db.exec(statement);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/duplicate column name|already exists/i.test(msg)) {
          continue; // Expected when column exists
        }
        schemaLogger.error(
          "[DatabaseManager] Migration failed (schema may be inconsistent):",
          statement,
          msg,
        );
        throw err;
      }
    }

    // Orchestration runs: DAG-based sub-agent orchestration persistence
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS orchestration_runs (
          id TEXT PRIMARY KEY,
          root_task_id TEXT NOT NULL,
          workspace_id TEXT NOT NULL,
          tasks TEXT NOT NULL,
          status TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          completed_at INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_orchestration_runs_root
          ON orchestration_runs(root_task_id);
        CREATE INDEX IF NOT EXISTS idx_orchestration_runs_status
          ON orchestration_runs(status, created_at DESC);
      `);
    } catch {
      // Table already exists
    }

    // Unified orchestration graph persistence
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS orchestration_graph_runs (
          id TEXT PRIMARY KEY,
          root_task_id TEXT NOT NULL,
          workspace_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          status TEXT NOT NULL,
          max_parallel INTEGER NOT NULL DEFAULT 1,
          metadata TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          completed_at INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_orchestration_graph_runs_root
          ON orchestration_graph_runs(root_task_id);
        CREATE INDEX IF NOT EXISTS idx_orchestration_graph_runs_status
          ON orchestration_graph_runs(status, updated_at DESC);

        CREATE TABLE IF NOT EXISTS orchestration_graph_nodes (
          id TEXT PRIMARY KEY,
          run_id TEXT NOT NULL REFERENCES orchestration_graph_runs(id) ON DELETE CASCADE,
          node_key TEXT NOT NULL,
          title TEXT NOT NULL,
          prompt TEXT NOT NULL,
          kind TEXT NOT NULL,
          status TEXT NOT NULL,
          dispatch_target TEXT NOT NULL,
          worker_role TEXT,
          parent_task_id TEXT,
          assigned_agent_role_id TEXT,
          capability_hint TEXT,
          acp_agent_id TEXT,
          agent_config TEXT,
          task_id TEXT,
          remote_task_id TEXT,
          public_handle TEXT,
          summary TEXT,
          output TEXT,
          error TEXT,
          team_run_id TEXT,
          team_item_id TEXT,
          acp_task_id TEXT,
          metadata TEXT,
          verification_verdict TEXT,
          verification_report TEXT,
          semantic_summary TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          started_at INTEGER,
          completed_at INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_orchestration_graph_nodes_run
          ON orchestration_graph_nodes(run_id);
        CREATE INDEX IF NOT EXISTS idx_orchestration_graph_nodes_status
          ON orchestration_graph_nodes(run_id, status, created_at);
        CREATE INDEX IF NOT EXISTS idx_orchestration_graph_nodes_handle
          ON orchestration_graph_nodes(public_handle);
        CREATE INDEX IF NOT EXISTS idx_orchestration_graph_nodes_task
          ON orchestration_graph_nodes(task_id);
        CREATE INDEX IF NOT EXISTS idx_orchestration_graph_nodes_remote_task
          ON orchestration_graph_nodes(remote_task_id);
        CREATE INDEX IF NOT EXISTS idx_orchestration_graph_nodes_team_item
          ON orchestration_graph_nodes(team_item_id);
        CREATE INDEX IF NOT EXISTS idx_orchestration_graph_nodes_acp_task
          ON orchestration_graph_nodes(acp_task_id);

        CREATE TABLE IF NOT EXISTS orchestration_graph_edges (
          id TEXT PRIMARY KEY,
          run_id TEXT NOT NULL REFERENCES orchestration_graph_runs(id) ON DELETE CASCADE,
          from_node_id TEXT NOT NULL REFERENCES orchestration_graph_nodes(id) ON DELETE CASCADE,
          to_node_id TEXT NOT NULL REFERENCES orchestration_graph_nodes(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_orchestration_graph_edges_run
          ON orchestration_graph_edges(run_id);
        CREATE INDEX IF NOT EXISTS idx_orchestration_graph_edges_to
          ON orchestration_graph_edges(run_id, to_node_id);

        CREATE TABLE IF NOT EXISTS orchestration_graph_node_events (
          id TEXT PRIMARY KEY,
          run_id TEXT NOT NULL REFERENCES orchestration_graph_runs(id) ON DELETE CASCADE,
          node_id TEXT NOT NULL REFERENCES orchestration_graph_nodes(id) ON DELETE CASCADE,
          event_type TEXT NOT NULL,
          payload TEXT,
          created_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_orchestration_graph_node_events_node
          ON orchestration_graph_node_events(node_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_orchestration_graph_node_events_run
          ON orchestration_graph_node_events(run_id, created_at DESC);
      `);
    } catch {
      // Tables already exist
    }

    // Migration: add worker-role and verifier metadata to orchestration graph nodes
    for (const statement of [
      "ALTER TABLE orchestration_graph_nodes ADD COLUMN worker_role TEXT",
      "ALTER TABLE orchestration_graph_nodes ADD COLUMN verification_verdict TEXT",
      "ALTER TABLE orchestration_graph_nodes ADD COLUMN verification_report TEXT",
      "ALTER TABLE orchestration_graph_nodes ADD COLUMN semantic_summary TEXT",
    ]) {
      try {
        this.db.exec(statement);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/duplicate column name|already exists/i.test(msg)) {
          continue;
        }
        schemaLogger.error("[DatabaseManager] Migration failed:", statement, msg);
      }
    }

    // Memory tier promotion: adds tier and reference tracking to memories
    for (const statement of [
      "ALTER TABLE memories ADD COLUMN tier TEXT NOT NULL DEFAULT 'short'",
      "ALTER TABLE memories ADD COLUMN reference_count INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE memories ADD COLUMN last_referenced_at INTEGER",
    ]) {
      try {
        this.db.exec(statement);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/duplicate column name|already exists/i.test(msg)) {
          continue;
        }
        schemaLogger.error("[DatabaseManager] Migration failed:", statement, msg);
      }
    }

    try {
      this.db.exec(`
        CREATE INDEX IF NOT EXISTS idx_memories_tier
          ON memories(workspace_id, tier, reference_count DESC);
      `);
    } catch {
      // Index already exists
    }

    try {
      this.db.exec(`
        CREATE INDEX IF NOT EXISTS idx_memories_workspace_recent
          ON memories(workspace_id, created_at DESC);
      `);
    } catch {
      // Index already exists
    }

    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS pending_memory_writes (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          task_id TEXT,
          target TEXT NOT NULL,
          action TEXT NOT NULL,
          origin TEXT NOT NULL,
          summary TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          old_value TEXT,
          proposed_value TEXT,
          reason TEXT,
          evidence_json TEXT NOT NULL DEFAULT '[]',
          risk_score REAL NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'pending',
          created_at INTEGER NOT NULL,
          reviewed_at INTEGER,
          reviewed_by TEXT,
          resolution TEXT,
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
          FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_pending_memory_writes_workspace_status
          ON pending_memory_writes(workspace_id, status, created_at DESC);
      `);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      schemaLogger.error("[DatabaseManager] Pending memory write migration failed:", msg);
    }

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS device_profiles (
        device_id TEXT PRIMARY KEY,
        custom_name TEXT,
        platform TEXT,
        model_identifier TEXT,
        last_seen_at INTEGER,
        settings_json TEXT,
        created_at INTEGER DEFAULT (strftime('%s', 'now') * 1000),
        updated_at INTEGER DEFAULT (strftime('%s', 'now') * 1000)
      );
    `);

    // Thread subscriptions: tasks that receive later events of an IM thread, PR or email chain.
    this.db.exec(THREAD_SUBSCRIPTIONS_SCHEMA_SQL);

    // Migration: Add body_html column to mailbox_messages for rendering original HTML email content
    try {
      this.db.exec("ALTER TABLE mailbox_messages ADD COLUMN body_html TEXT");
    } catch {
      // Column already exists, ignore
    }

    // Mailbox classifier state/provenance
    try {
      this.db.exec(
        "ALTER TABLE mailbox_accounts ADD COLUMN classification_initial_batch_at INTEGER",
      );
    } catch {
      // Column already exists, ignore
    }
    const mailboxThreadMigrations = [
      "ALTER TABLE mailbox_threads ADD COLUMN local_inbox_hidden INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE mailbox_threads ADD COLUMN classification_state TEXT NOT NULL DEFAULT 'pending'",
      "ALTER TABLE mailbox_threads ADD COLUMN classification_fingerprint TEXT",
      "ALTER TABLE mailbox_threads ADD COLUMN classification_model_key TEXT",
      "ALTER TABLE mailbox_threads ADD COLUMN classification_prompt_version TEXT",
      "ALTER TABLE mailbox_threads ADD COLUMN classification_confidence REAL NOT NULL DEFAULT 0",
      "ALTER TABLE mailbox_threads ADD COLUMN classification_updated_at INTEGER",
      "ALTER TABLE mailbox_threads ADD COLUMN classification_error TEXT",
      "ALTER TABLE mailbox_threads ADD COLUMN classification_json TEXT",
      "ALTER TABLE mailbox_threads ADD COLUMN today_bucket TEXT NOT NULL DEFAULT 'more_to_browse'",
      "ALTER TABLE mailbox_threads ADD COLUMN domain_category TEXT NOT NULL DEFAULT 'other'",
      "ALTER TABLE mailbox_threads ADD COLUMN classification_rationale TEXT",
    ];
    for (const migration of mailboxThreadMigrations) {
      try {
        this.db.exec(migration);
      } catch {
        // Column already exists, ignore
      }
    }
    try {
      this.db.exec(
        "UPDATE mailbox_threads SET classification_state = 'backfill_pending' WHERE classification_state = 'pending' AND classification_updated_at IS NULL",
      );
    } catch {
      // Ignore migration update failures
    }
    try {
      this.db.exec(
        "UPDATE mailbox_threads SET classification_state = 'backfill_pending' WHERE classification_state = 'classified' AND (classification_prompt_version IS NULL OR classification_prompt_version != 'v3')",
      );
    } catch {
      // Ignore migration update failures
    }

    // Migration: Add metadata_json to mailbox_commitments for follow-up task tracking
    try {
      this.db.exec("ALTER TABLE mailbox_commitments ADD COLUMN metadata_json TEXT");
    } catch {
      // Column already exists, ignore
    }

    // Migration: drop mailbox_summaries.confidence (no longer used)
    try {
      this.db.exec("ALTER TABLE mailbox_summaries DROP COLUMN confidence");
    } catch {
      // Column absent or SQLite without DROP COLUMN — ignore
    }

    // Mailbox rollout migrations: sensitive-content flags, contact preferences, and event log
    for (const sql of [
      "ALTER TABLE mailbox_threads ADD COLUMN sensitive_content_json TEXT",
      "ALTER TABLE mailbox_contacts ADD COLUMN encryption_preference TEXT",
      "ALTER TABLE mailbox_contacts ADD COLUMN policy_flags_json TEXT",
    ]) {
      try {
        this.db.exec(sql);
      } catch {
        // Column already exists, ignore
      }
    }

    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS mailbox_events (
          id TEXT PRIMARY KEY,
          fingerprint TEXT NOT NULL UNIQUE,
          workspace_id TEXT NOT NULL,
          event_type TEXT NOT NULL,
          account_id TEXT,
          thread_id TEXT,
          provider TEXT,
          subject TEXT,
          summary_text TEXT,
          evidence_refs_json TEXT,
          payload_json TEXT NOT NULL,
          duplicate_count INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          last_seen_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_mailbox_events_workspace ON mailbox_events(workspace_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_mailbox_events_thread ON mailbox_events(thread_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS mailbox_attachments (
          id TEXT PRIMARY KEY,
          thread_id TEXT NOT NULL,
          message_id TEXT NOT NULL,
          provider TEXT NOT NULL,
          provider_message_id TEXT NOT NULL,
          provider_attachment_id TEXT,
          filename TEXT NOT NULL,
          mime_type TEXT,
          size INTEGER,
          extraction_status TEXT NOT NULL DEFAULT 'not_indexed',
          extraction_error TEXT,
          metadata_json TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (thread_id) REFERENCES mailbox_threads(id),
          FOREIGN KEY (message_id) REFERENCES mailbox_messages(id)
        );
        CREATE TABLE IF NOT EXISTS mailbox_attachment_text (
          attachment_id TEXT PRIMARY KEY,
          text_content TEXT NOT NULL,
          extraction_mode TEXT NOT NULL,
          extracted_at INTEGER NOT NULL,
          FOREIGN KEY (attachment_id) REFERENCES mailbox_attachments(id)
        );
        CREATE TABLE IF NOT EXISTS mailbox_search_embeddings (
          record_type TEXT NOT NULL,
          record_id TEXT NOT NULL,
          account_id TEXT,
          thread_id TEXT NOT NULL,
          message_id TEXT,
          attachment_id TEXT,
          source_text_hash TEXT NOT NULL,
          embedding_json TEXT NOT NULL,
          snippet TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (record_type, record_id)
        );
        CREATE INDEX IF NOT EXISTS idx_mailbox_threads_today_bucket ON mailbox_threads(today_bucket, last_message_at DESC);
        CREATE INDEX IF NOT EXISTS idx_mailbox_threads_domain_category ON mailbox_threads(domain_category, last_message_at DESC);
        CREATE INDEX IF NOT EXISTS idx_mailbox_attachments_thread ON mailbox_attachments(thread_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_mailbox_attachments_message ON mailbox_attachments(message_id);
        CREATE INDEX IF NOT EXISTS idx_mailbox_attachments_status ON mailbox_attachments(extraction_status, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_mailbox_search_embeddings_thread ON mailbox_search_embeddings(thread_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_mailbox_search_embeddings_account ON mailbox_search_embeddings(account_id, updated_at DESC);

        CREATE TABLE IF NOT EXISTS mailbox_folders (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL,
          provider_folder_id TEXT NOT NULL,
          name TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'custom',
          unread_count INTEGER,
          total_count INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          UNIQUE(account_id, provider_folder_id),
          FOREIGN KEY (account_id) REFERENCES mailbox_accounts(id)
        );
        CREATE TABLE IF NOT EXISTS mailbox_labels (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL,
          provider_label_id TEXT NOT NULL,
          name TEXT NOT NULL,
          color TEXT,
          unread_count INTEGER,
          total_count INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          UNIQUE(account_id, provider_label_id),
          FOREIGN KEY (account_id) REFERENCES mailbox_accounts(id)
        );
        CREATE TABLE IF NOT EXISTS mailbox_identities (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL,
          provider_identity_id TEXT,
          email TEXT NOT NULL,
          display_name TEXT,
          signature_id TEXT,
          is_default INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (account_id) REFERENCES mailbox_accounts(id)
        );
        CREATE TABLE IF NOT EXISTS mailbox_signatures (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL,
          name TEXT NOT NULL,
          body_html TEXT,
          body_text TEXT NOT NULL,
          is_default INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (account_id) REFERENCES mailbox_accounts(id)
        );
        CREATE TABLE IF NOT EXISTS mailbox_compose_drafts (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL,
          thread_id TEXT,
          provider_draft_id TEXT,
          mode TEXT NOT NULL,
          status TEXT NOT NULL,
          subject TEXT NOT NULL,
          body_text TEXT NOT NULL,
          body_html TEXT,
          to_json TEXT NOT NULL,
          cc_json TEXT NOT NULL,
          bcc_json TEXT NOT NULL,
          identity_id TEXT,
          signature_id TEXT,
          attachments_json TEXT,
          scheduled_at INTEGER,
          send_after INTEGER,
          latest_error TEXT,
          metadata_json TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (account_id) REFERENCES mailbox_accounts(id),
          FOREIGN KEY (thread_id) REFERENCES mailbox_threads(id)
        );
        CREATE TABLE IF NOT EXISTS mailbox_outgoing_messages (
          id TEXT PRIMARY KEY,
          draft_id TEXT,
          account_id TEXT NOT NULL,
          status TEXT NOT NULL,
          provider_message_id TEXT,
          scheduled_at INTEGER,
          send_after INTEGER,
          latest_error TEXT,
          metadata_json TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (draft_id) REFERENCES mailbox_compose_drafts(id),
          FOREIGN KEY (account_id) REFERENCES mailbox_accounts(id)
        );
        CREATE TABLE IF NOT EXISTS mailbox_queued_actions (
          id TEXT PRIMARY KEY,
          account_id TEXT,
          thread_id TEXT,
          draft_id TEXT,
          action_type TEXT NOT NULL,
          status TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          next_attempt_at INTEGER,
          latest_error TEXT,
          undo_of_action_id TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (account_id) REFERENCES mailbox_accounts(id),
          FOREIGN KEY (thread_id) REFERENCES mailbox_threads(id),
          FOREIGN KEY (draft_id) REFERENCES mailbox_compose_drafts(id)
        );
        CREATE TABLE IF NOT EXISTS mailbox_client_settings (
          id TEXT PRIMARY KEY,
          remote_content_policy TEXT NOT NULL DEFAULT 'load',
          send_delay_seconds INTEGER NOT NULL DEFAULT 30,
          sync_recent_days INTEGER NOT NULL DEFAULT 30,
          attachment_cache TEXT NOT NULL DEFAULT 'metadata_on_demand',
          notifications TEXT NOT NULL DEFAULT 'needs_reply',
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_mailbox_folders_account ON mailbox_folders(account_id, role, name);
        CREATE INDEX IF NOT EXISTS idx_mailbox_labels_account ON mailbox_labels(account_id, name);
        CREATE INDEX IF NOT EXISTS idx_mailbox_identities_account ON mailbox_identities(account_id, is_default DESC);
        CREATE INDEX IF NOT EXISTS idx_mailbox_signatures_account ON mailbox_signatures(account_id, is_default DESC);
        CREATE INDEX IF NOT EXISTS idx_mailbox_compose_drafts_account ON mailbox_compose_drafts(account_id, status, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_mailbox_compose_drafts_thread ON mailbox_compose_drafts(thread_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_mailbox_outgoing_status ON mailbox_outgoing_messages(status, send_after, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_mailbox_queued_actions_status ON mailbox_queued_actions(status, next_attempt_at, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_mailbox_queued_actions_thread ON mailbox_queued_actions(thread_id, updated_at DESC);

        CREATE TABLE IF NOT EXISTS mailbox_automations (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          status TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT,
          thread_id TEXT,
          source TEXT NOT NULL,
          recipe_json TEXT NOT NULL,
          backing_trigger_id TEXT,
          backing_cron_job_id TEXT,
          latest_outcome TEXT,
          latest_fire_at INTEGER,
          latest_run_at INTEGER,
          next_run_at INTEGER,
          latest_error TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_mailbox_automations_workspace ON mailbox_automations(workspace_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_mailbox_automations_thread ON mailbox_automations(thread_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_mailbox_automations_kind ON mailbox_automations(kind, status);
        CREATE INDEX IF NOT EXISTS idx_mailbox_automations_trigger ON mailbox_automations(backing_trigger_id);
        CREATE INDEX IF NOT EXISTS idx_mailbox_automations_cron ON mailbox_automations(backing_cron_job_id);

        CREATE TABLE IF NOT EXISTS mailbox_automation_audit (
          id TEXT PRIMARY KEY,
          automation_id TEXT NOT NULL,
          workspace_id TEXT NOT NULL,
          event_type TEXT NOT NULL,
          detail_json TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_mailbox_automation_audit_automation
          ON mailbox_automation_audit(automation_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS mailbox_mission_control_handoffs (
          id TEXT PRIMARY KEY,
          thread_id TEXT NOT NULL,
          workspace_id TEXT NOT NULL,
          company_id TEXT NOT NULL,
          company_name TEXT NOT NULL,
          operator_role_id TEXT NOT NULL,
          operator_display_name TEXT NOT NULL,
          issue_id TEXT NOT NULL,
          issue_title TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT 'mailbox_handoff',
          latest_outcome TEXT,
          latest_wake_at INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_mailbox_mc_handoffs_thread
          ON mailbox_mission_control_handoffs(thread_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_mailbox_mc_handoffs_issue
          ON mailbox_mission_control_handoffs(issue_id);
        CREATE INDEX IF NOT EXISTS idx_mailbox_mc_handoffs_company_operator
          ON mailbox_mission_control_handoffs(company_id, operator_role_id, updated_at DESC);

        CREATE TABLE IF NOT EXISTS contact_identities (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          display_name TEXT NOT NULL,
          primary_email TEXT,
          company_hint TEXT,
          kg_entity_id TEXT,
          confidence REAL NOT NULL DEFAULT 0.5,
          metadata_json TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_contact_identities_workspace ON contact_identities(workspace_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_contact_identities_email ON contact_identities(primary_email);

        CREATE TABLE IF NOT EXISTS contact_identity_handles (
          id TEXT PRIMARY KEY,
          contact_identity_id TEXT NOT NULL,
          workspace_id TEXT NOT NULL,
          handle_type TEXT NOT NULL,
          normalized_value TEXT NOT NULL,
          display_value TEXT NOT NULL,
          source TEXT NOT NULL,
          channel_id TEXT,
          channel_type TEXT,
          channel_user_id TEXT,
          metadata_json TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (contact_identity_id) REFERENCES contact_identities(id)
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_contact_identity_handles_unique
          ON contact_identity_handles(workspace_id, handle_type, normalized_value);
        CREATE INDEX IF NOT EXISTS idx_contact_identity_handles_identity
          ON contact_identity_handles(contact_identity_id, handle_type);
        CREATE INDEX IF NOT EXISTS idx_contact_identity_handles_channel
          ON contact_identity_handles(channel_type, channel_user_id);

        CREATE TABLE IF NOT EXISTS contact_identity_suggestions (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          contact_identity_id TEXT NOT NULL,
          handle_type TEXT NOT NULL,
          normalized_value TEXT NOT NULL,
          display_value TEXT NOT NULL,
          source TEXT NOT NULL,
          source_label TEXT NOT NULL,
          channel_id TEXT,
          channel_type TEXT,
          channel_user_id TEXT,
          confidence REAL NOT NULL,
          status TEXT NOT NULL DEFAULT 'suggested',
          reason_codes_json TEXT NOT NULL,
          metadata_json TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (contact_identity_id) REFERENCES contact_identities(id)
        );
        CREATE INDEX IF NOT EXISTS idx_contact_identity_suggestions_workspace
          ON contact_identity_suggestions(workspace_id, status, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_contact_identity_suggestions_identity
          ON contact_identity_suggestions(contact_identity_id, status, updated_at DESC);

        CREATE TABLE IF NOT EXISTS contact_identity_audit (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          contact_identity_id TEXT,
          handle_id TEXT,
          suggestion_id TEXT,
          action TEXT NOT NULL,
          detail_json TEXT,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (contact_identity_id) REFERENCES contact_identities(id),
          FOREIGN KEY (handle_id) REFERENCES contact_identity_handles(id),
          FOREIGN KEY (suggestion_id) REFERENCES contact_identity_suggestions(id)
        );
        CREATE INDEX IF NOT EXISTS idx_contact_identity_audit_identity
          ON contact_identity_audit(contact_identity_id, created_at DESC);
      `);
    } catch {
      // Table already exists or SQLite build lacks support; best effort only.
    }

    // Seed built-in entity types for all workspaces that don't have them yet
    this.seedKnowledgeGraphTypes();

    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS llm_pricing (
          model_key TEXT PRIMARY KEY,
          provider TEXT NOT NULL,
          display_name TEXT NOT NULL,
          input_cost_per_mtok REAL NOT NULL DEFAULT 0,
          output_cost_per_mtok REAL NOT NULL DEFAULT 0,
          cached_input_cost_per_mtok REAL NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL
        );
      `);
    } catch {
      // Table already exists, ignore
    }

    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS llm_call_events (
          id TEXT PRIMARY KEY,
          timestamp INTEGER NOT NULL,
          workspace_id TEXT,
          task_id TEXT,
          source_kind TEXT NOT NULL,
          source_id TEXT,
          provider_type TEXT,
          model_key TEXT,
          model_id TEXT,
          input_tokens INTEGER NOT NULL DEFAULT 0,
          output_tokens INTEGER NOT NULL DEFAULT 0,
          cached_tokens INTEGER NOT NULL DEFAULT 0,
          cost REAL NOT NULL DEFAULT 0,
          success INTEGER NOT NULL DEFAULT 1,
          error_code TEXT,
          error_message TEXT,
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
          FOREIGN KEY (task_id) REFERENCES tasks(id)
        );

        CREATE INDEX IF NOT EXISTS idx_llm_call_events_timestamp
          ON llm_call_events(timestamp DESC);
        CREATE INDEX IF NOT EXISTS idx_llm_call_events_workspace
          ON llm_call_events(workspace_id, timestamp DESC);
        CREATE INDEX IF NOT EXISTS idx_llm_call_events_source
          ON llm_call_events(source_kind, timestamp DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_llm_call_events_source_id
          ON llm_call_events(source_kind, source_id);
      `);
    } catch {
      // An older database may contain duplicate LLM source ids. Do not let a
      // repairable legacy index failure suppress unrelated Jev telemetry DDL.
    }
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS jev_call_events (
          id TEXT PRIMARY KEY,
          timestamp INTEGER NOT NULL,
          workspace_id TEXT,
          task_id TEXT,
          source_kind TEXT NOT NULL,
          source_id TEXT,
          provider_type TEXT,
          model_id TEXT,
          purpose TEXT NOT NULL,
          input_tokens INTEGER NOT NULL DEFAULT 0,
          output_tokens INTEGER NOT NULL DEFAULT 0,
          cost REAL NOT NULL DEFAULT 0,
          latency_ms INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL,
          from_cache INTEGER NOT NULL DEFAULT 0,
          success INTEGER NOT NULL DEFAULT 1,
          request_id TEXT,
          error_code TEXT,
          error_message TEXT,
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
          FOREIGN KEY (task_id) REFERENCES tasks(id)
        );

        CREATE INDEX IF NOT EXISTS idx_jev_call_events_timestamp
          ON jev_call_events(timestamp DESC);
        CREATE INDEX IF NOT EXISTS idx_jev_call_events_workspace
          ON jev_call_events(workspace_id, timestamp DESC);
        CREATE INDEX IF NOT EXISTS idx_jev_call_events_task
          ON jev_call_events(task_id, timestamp DESC);
        CREATE INDEX IF NOT EXISTS idx_jev_call_events_purpose
          ON jev_call_events(purpose, timestamp DESC);
      `);
    } catch {
      // Table or indexes already exist, or an older database lacks a referenced
      // table. Jev telemetry is best effort and must never block startup.
    }
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS usage_insights_state (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS usage_insights_day (
          workspace_id TEXT NOT NULL,
          date_key TEXT NOT NULL,
          task_created_total INTEGER NOT NULL DEFAULT 0,
          task_completed_created INTEGER NOT NULL DEFAULT 0,
          task_failed_created INTEGER NOT NULL DEFAULT 0,
          task_cancelled_created INTEGER NOT NULL DEFAULT 0,
          completed_duration_total_ms_created INTEGER NOT NULL DEFAULT 0,
          completed_duration_count_created INTEGER NOT NULL DEFAULT 0,
          attempt_sum_created REAL NOT NULL DEFAULT 0,
          attempt_count_created INTEGER NOT NULL DEFAULT 0,
          retried_tasks_created INTEGER NOT NULL DEFAULT 0,
          max_attempt_created INTEGER NOT NULL DEFAULT 0,
          feedback_total INTEGER NOT NULL DEFAULT 0,
          feedback_accepted INTEGER NOT NULL DEFAULT 0,
          feedback_rejected INTEGER NOT NULL DEFAULT 0,
          awu_completed_ok INTEGER NOT NULL DEFAULT 0,
          awu_verified_ok INTEGER NOT NULL DEFAULT 0,
          awu_verified_by_contract INTEGER NOT NULL DEFAULT 0,
          awu_partial INTEGER NOT NULL DEFAULT 0,
          awu_needs_user_action INTEGER NOT NULL DEFAULT 0,
          intervention_approval_decisions INTEGER NOT NULL DEFAULT 0,
          intervention_input_answers INTEGER NOT NULL DEFAULT 0,
          intervention_steering_messages INTEGER NOT NULL DEFAULT 0,
          provider_escalations INTEGER NOT NULL DEFAULT 0,
          rework_runs INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (workspace_id, date_key),
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_usage_insights_day_date
          ON usage_insights_day(date_key);

        CREATE TABLE IF NOT EXISTS usage_insights_hour (
          workspace_id TEXT NOT NULL,
          date_key TEXT NOT NULL,
          day_of_week INTEGER NOT NULL,
          hour_of_day INTEGER NOT NULL,
          task_created_count INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (workspace_id, date_key, day_of_week, hour_of_day),
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_usage_insights_hour_date
          ON usage_insights_hour(date_key);

        CREATE TABLE IF NOT EXISTS usage_insights_skill_day (
          workspace_id TEXT NOT NULL,
          date_key TEXT NOT NULL,
          skill TEXT NOT NULL,
          count INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (workspace_id, date_key, skill),
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_usage_insights_skill_day_date
          ON usage_insights_skill_day(date_key);

        CREATE TABLE IF NOT EXISTS usage_insights_tool_day (
          workspace_id TEXT NOT NULL,
          date_key TEXT NOT NULL,
          tool TEXT NOT NULL,
          calls INTEGER NOT NULL DEFAULT 0,
          results INTEGER NOT NULL DEFAULT 0,
          errors INTEGER NOT NULL DEFAULT 0,
          blocked INTEGER NOT NULL DEFAULT 0,
          warnings INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (workspace_id, date_key, tool),
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_usage_insights_tool_day_date
          ON usage_insights_tool_day(date_key);

        CREATE TABLE IF NOT EXISTS usage_insights_persona_day (
          workspace_id TEXT NOT NULL,
          date_key TEXT NOT NULL,
          persona_id TEXT NOT NULL,
          persona_name TEXT NOT NULL,
          total INTEGER NOT NULL DEFAULT 0,
          completed INTEGER NOT NULL DEFAULT 0,
          failed INTEGER NOT NULL DEFAULT 0,
          cancelled INTEGER NOT NULL DEFAULT 0,
          completion_duration_total_ms INTEGER NOT NULL DEFAULT 0,
          completion_duration_count INTEGER NOT NULL DEFAULT 0,
          attempt_sum REAL NOT NULL DEFAULT 0,
          attempt_count INTEGER NOT NULL DEFAULT 0,
          total_cost REAL NOT NULL DEFAULT 0,
          PRIMARY KEY (workspace_id, date_key, persona_id),
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_usage_insights_persona_day_date
          ON usage_insights_persona_day(date_key);

        CREATE TABLE IF NOT EXISTS usage_insights_feedback_reason_day (
          workspace_id TEXT NOT NULL,
          date_key TEXT NOT NULL,
          reason TEXT NOT NULL,
          rejected_count INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (workspace_id, date_key, reason),
          FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_usage_insights_feedback_reason_day_date
          ON usage_insights_feedback_reason_day(date_key);
      `);
    } catch {
      // Usage insights rollup tables already exist, ignore.
    }
    try {
      // Verified AWU and intervention counts (WP7) on profiles created before them. The
      // projector's schema version bump rebuilds the rollups that fill them.
      const dayColumns = new Set(
        (this.db.pragma("table_info(usage_insights_day)") as Array<{ name?: string }>).map(
          (column) => column.name,
        ),
      );
      for (const column of [
        "awu_verified_ok",
        "awu_verified_by_contract",
        "awu_partial",
        "awu_needs_user_action",
        "intervention_approval_decisions",
        "intervention_input_answers",
        "intervention_steering_messages",
        "provider_escalations",
        "rework_runs",
      ]) {
        if (!dayColumns.has(column)) {
          this.db.exec(
            `ALTER TABLE usage_insights_day ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`,
          );
        }
      }
    } catch (error) {
      // Reports fall back to the live scan when the rollup cannot be extended.
      schemaLogger.warn("Could not extend usage_insights_day:", error);
    }
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS acp_agents (
          id TEXT PRIMARY KEY,
          origin TEXT NOT NULL,
          endpoint TEXT,
          name TEXT NOT NULL,
          provider TEXT,
          status TEXT NOT NULL,
          registered_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          card_json TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_acp_agents_origin_status
          ON acp_agents(origin, status, updated_at DESC);
      `);
    } catch {
      // Table or indexes already exist, ignore
    }
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS acp_tasks (
          id TEXT PRIMARY KEY,
          requester_id TEXT NOT NULL,
          assignee_id TEXT NOT NULL,
          title TEXT NOT NULL,
          prompt TEXT NOT NULL,
          status TEXT NOT NULL,
          result TEXT,
          error TEXT,
          cowork_task_id TEXT,
          remote_task_id TEXT,
          workspace_id TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          completed_at INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_acp_tasks_requester_status
          ON acp_tasks(requester_id, status, updated_at DESC);

        CREATE INDEX IF NOT EXISTS idx_acp_tasks_assignee_status
          ON acp_tasks(assignee_id, status, updated_at DESC);
      `);
    } catch {
      // Table or indexes already exist, ignore
    }
    try {
      // In-app browser history (URLs and titles only), per browser profile.
      this.db.exec(BROWSER_HISTORY_SCHEMA_SQL);
    } catch {
      // Table or indexes already exist, ignore
    }
    this.seedLlmPricing();
  }

  private initializeKnowledgeGraphFTS() {
    const hasKnowledgeGraphEntitiesTable = this.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kg_entities' LIMIT 1")
      .get();
    if (!hasKnowledgeGraphEntitiesTable) {
      return;
    }

    try {
      this.db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS kg_entities_fts USING fts5(
          name,
          description,
          content='kg_entities',
          content_rowid='rowid'
        );

        -- Trigger to keep FTS in sync on INSERT
        CREATE TRIGGER IF NOT EXISTS kg_entities_fts_insert AFTER INSERT ON kg_entities BEGIN
          INSERT INTO kg_entities_fts(rowid, name, description)
          VALUES (NEW.rowid, NEW.name, NEW.description);
        END;

        -- Trigger to keep FTS in sync on DELETE
        CREATE TRIGGER IF NOT EXISTS kg_entities_fts_delete AFTER DELETE ON kg_entities BEGIN
          INSERT INTO kg_entities_fts(kg_entities_fts, rowid, name, description)
          VALUES('delete', OLD.rowid, OLD.name, OLD.description);
        END;

        -- Trigger to keep FTS in sync on UPDATE
        CREATE TRIGGER IF NOT EXISTS kg_entities_fts_update AFTER UPDATE ON kg_entities BEGIN
          INSERT INTO kg_entities_fts(kg_entities_fts, rowid, name, description)
          VALUES('delete', OLD.rowid, OLD.name, OLD.description);
          INSERT INTO kg_entities_fts(rowid, name, description)
          VALUES (NEW.rowid, NEW.name, NEW.description);
        END;
      `);
    } catch (error) {
      schemaLogger.warn("[DatabaseManager] Knowledge Graph FTS5 initialization failed:", error);
    }
  }

  /**
   * Audit DATA-10: case-insensitive entity names (`normalized_name`, merged duplicates and
   * a unique index), description source, reinforcement time and observation fingerprints.
   */
  private upgradeKnowledgeGraphQuality(): void {
    try {
      const merged = ensureKnowledgeGraphQualitySchema(this.db);
      if (merged > 0) {
        schemaLogger.info(`[DatabaseManager] Merged ${merged} case-duplicate KG entities`);
      }
    } catch (error) {
      schemaLogger.warn("[DatabaseManager] Knowledge graph quality migration failed:", error);
    }
  }

  private seedKnowledgeGraphTypes() {
    try {
      const workspaces = this.db.prepare("SELECT id FROM workspaces").all() as Array<{
        id: string;
      }>;
      if (workspaces.length === 0) return;

      const builtinTypes: Array<{
        name: string;
        description: string;
        color: string;
        icon: string;
      }> = [
        { name: "person", description: "A person or individual", color: "#3b82f6", icon: "👤" },
        {
          name: "organization",
          description: "A company, team, or organization",
          color: "#8b5cf6",
          icon: "🏢",
        },
        {
          name: "project",
          description: "A project or initiative",
          color: "#10b981",
          icon: "📁",
        },
        {
          name: "technology",
          description: "A programming language, framework, or tool",
          color: "#f59e0b",
          icon: "⚙️",
        },
        {
          name: "concept",
          description: "An abstract idea, pattern, or principle",
          color: "#6366f1",
          icon: "💡",
        },
        {
          name: "file",
          description: "A file or document in the codebase",
          color: "#64748b",
          icon: "📄",
        },
        {
          name: "service",
          description: "A running service, microservice, or daemon",
          color: "#ef4444",
          icon: "🔧",
        },
        {
          name: "api_endpoint",
          description: "An API endpoint or route",
          color: "#14b8a6",
          icon: "🔌",
        },
        {
          name: "database_table",
          description: "A database table or collection",
          color: "#f97316",
          icon: "🗃️",
        },
        {
          name: "environment",
          description: "A deployment environment (dev, staging, production)",
          color: "#a855f7",
          icon: "🌐",
        },
      ];

      const insertStmt = this.db.prepare(`
      INSERT OR IGNORE INTO kg_entity_types (id, workspace_id, name, description, color, icon, is_builtin, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)
    `);

      const now = Date.now();
      for (const ws of workspaces) {
        for (const t of builtinTypes) {
          // Use deterministic ID: workspace_id + type name
          const id = `kg-builtin-${ws.id.slice(0, 8)}-${t.name}`;
          insertStmt.run(id, ws.id, t.name, t.description, t.color, t.icon, now);
        }
      }
    } catch (error) {
      schemaLogger.warn("[DatabaseManager] Failed to seed knowledge graph types:", error);
    }
  }

  private seedLlmPricing() {
    try {
      const now = Date.now();
      type P = {
        key: string;
        provider: string;
        display: string;
        input: number;
        output: number;
        cached: number;
      };
      const models: P[] = [
        // ── OpenAI 6 ──
        {
          key: "gpt-6-astra",
          provider: "OpenAI",
          display: "GPT-6 Astra",
          input: 10.0,
          output: 50.0,
          cached: 1.0,
        },
        {
          key: "gpt-6-sol",
          provider: "OpenAI",
          display: "GPT-6 Sol",
          input: 2.0,
          output: 10.0,
          cached: 0.2,
        },
        {
          key: "gpt-6-luna",
          provider: "OpenAI",
          display: "GPT-6 Luna",
          input: 0.1,
          output: 0.5,
          cached: 0.01,
        },
        // ── OpenAI 5.4 ──
        {
          key: "gpt-5.4",
          provider: "OpenAI",
          display: "GPT-5.4",
          input: 2.5,
          output: 15.0,
          cached: 0.25,
        },
        {
          key: "gpt-5.4-mini",
          provider: "OpenAI",
          display: "GPT-5.4 Mini",
          input: 0.75,
          output: 4.5,
          cached: 0.075,
        },
        {
          key: "gpt-5.4-nano",
          provider: "OpenAI",
          display: "GPT-5.4 Nano",
          input: 0.2,
          output: 1.25,
          cached: 0.02,
        },
        {
          key: "gpt-5.4-pro",
          provider: "OpenAI",
          display: "GPT-5.4 Pro",
          input: 30.0,
          output: 180.0,
          cached: 0,
        },
        // ── OpenAI 5.3 ──
        {
          key: "gpt-5.3-chat",
          provider: "OpenAI",
          display: "GPT-5.3 Chat",
          input: 1.75,
          output: 14.0,
          cached: 0.175,
        },
        {
          key: "gpt-5.3-codex-spark",
          provider: "OpenAI",
          display: "GPT-5.3 Codex Spark",
          input: 1.75,
          output: 14.0,
          cached: 0.175,
        },
        {
          key: "gpt-5.3-codex",
          provider: "OpenAI",
          display: "GPT-5.3 Codex",
          input: 1.75,
          output: 14.0,
          cached: 0.175,
        },
        // ── OpenAI 5.2 ──
        {
          key: "gpt-5.2",
          provider: "OpenAI",
          display: "GPT-5.2",
          input: 1.75,
          output: 14.0,
          cached: 0.175,
        },
        {
          key: "gpt-5.2-pro",
          provider: "OpenAI",
          display: "GPT-5.2 Pro",
          input: 21.0,
          output: 168.0,
          cached: 0,
        },
        // ── OpenAI 5.1 / 5.0 ──
        {
          key: "gpt-5.1",
          provider: "OpenAI",
          display: "GPT-5.1",
          input: 1.25,
          output: 10.0,
          cached: 0.125,
        },
        {
          key: "gpt-5.1-codex-mini",
          provider: "OpenAI",
          display: "GPT-5.1 Codex Mini",
          input: 0.25,
          output: 2.0,
          cached: 0.025,
        },
        {
          key: "gpt-5",
          provider: "OpenAI",
          display: "GPT-5",
          input: 1.25,
          output: 10.0,
          cached: 0.125,
        },
        {
          key: "gpt-5-mini",
          provider: "OpenAI",
          display: "GPT-5 Mini",
          input: 0.25,
          output: 2.0,
          cached: 0.025,
        },
        {
          key: "gpt-5-nano",
          provider: "OpenAI",
          display: "GPT-5 Nano",
          input: 0.05,
          output: 0.4,
          cached: 0.005,
        },
        {
          key: "gpt-5-pro",
          provider: "OpenAI",
          display: "GPT-5 Pro",
          input: 15.0,
          output: 120.0,
          cached: 0,
        },
        // ── OpenAI 4.x ──
        {
          key: "gpt-4.1",
          provider: "OpenAI",
          display: "GPT-4.1",
          input: 2.0,
          output: 8.0,
          cached: 0.5,
        },
        {
          key: "gpt-4.1-mini",
          provider: "OpenAI",
          display: "GPT-4.1 Mini",
          input: 0.4,
          output: 1.6,
          cached: 0.1,
        },
        {
          key: "gpt-4.1-nano",
          provider: "OpenAI",
          display: "GPT-4.1 Nano",
          input: 0.1,
          output: 0.4,
          cached: 0.025,
        },
        {
          key: "gpt-4o",
          provider: "OpenAI",
          display: "GPT-4o",
          input: 2.5,
          output: 10.0,
          cached: 1.25,
        },
        {
          key: "gpt-4o-mini",
          provider: "OpenAI",
          display: "GPT-4o Mini",
          input: 0.15,
          output: 0.6,
          cached: 0.075,
        },
        {
          key: "gpt-4-turbo",
          provider: "OpenAI",
          display: "GPT-4 Turbo",
          input: 10.0,
          output: 30.0,
          cached: 0,
        },
        {
          key: "gpt-3.5-turbo",
          provider: "OpenAI",
          display: "GPT-3.5 Turbo",
          input: 0.5,
          output: 1.5,
          cached: 0,
        },
        // ── OpenAI reasoning ──
        {
          key: "o4-mini",
          provider: "OpenAI",
          display: "o4-mini",
          input: 1.1,
          output: 4.4,
          cached: 0.275,
        },
        { key: "o3", provider: "OpenAI", display: "o3", input: 2.0, output: 8.0, cached: 0.5 },
        {
          key: "o3-mini",
          provider: "OpenAI",
          display: "o3-mini",
          input: 1.1,
          output: 4.4,
          cached: 0.55,
        },
        {
          key: "o3-pro",
          provider: "OpenAI",
          display: "o3-pro",
          input: 20.0,
          output: 80.0,
          cached: 0,
        },
        { key: "o1", provider: "OpenAI", display: "o1", input: 15.0, output: 60.0, cached: 7.5 },
        {
          key: "o1-mini",
          provider: "OpenAI",
          display: "o1-mini",
          input: 1.1,
          output: 4.4,
          cached: 0.55,
        },
        {
          key: "o1-pro",
          provider: "OpenAI",
          display: "o1-pro",
          input: 150.0,
          output: 600.0,
          cached: 0,
        },

        // ── Anthropic ──
        {
          key: "claude-opus-4-6",
          provider: "Anthropic",
          display: "Claude Opus 4.6",
          input: 5.0,
          output: 25.0,
          cached: 0.5,
        },
        {
          key: "claude-sonnet-4-6",
          provider: "Anthropic",
          display: "Claude Sonnet 4.6",
          input: 3.0,
          output: 15.0,
          cached: 0.3,
        },
        {
          key: "claude-opus-4-5",
          provider: "Anthropic",
          display: "Claude Opus 4.5",
          input: 5.0,
          output: 25.0,
          cached: 0.5,
        },
        {
          key: "claude-sonnet-4-5",
          provider: "Anthropic",
          display: "Claude Sonnet 4.5",
          input: 3.0,
          output: 15.0,
          cached: 0.3,
        },
        {
          key: "claude-opus-4-1",
          provider: "Anthropic",
          display: "Claude Opus 4.1",
          input: 15.0,
          output: 75.0,
          cached: 1.5,
        },
        {
          key: "claude-sonnet-4",
          provider: "Anthropic",
          display: "Claude Sonnet 4",
          input: 3.0,
          output: 15.0,
          cached: 0.3,
        },
        {
          key: "claude-opus-4",
          provider: "Anthropic",
          display: "Claude Opus 4",
          input: 15.0,
          output: 75.0,
          cached: 1.5,
        },
        {
          key: "claude-haiku-4-5",
          provider: "Anthropic",
          display: "Claude Haiku 4.5",
          input: 1.0,
          output: 5.0,
          cached: 0.1,
        },
        {
          key: "claude-haiku-3-5",
          provider: "Anthropic",
          display: "Claude Haiku 3.5",
          input: 0.8,
          output: 4.0,
          cached: 0.08,
        },
        {
          key: "claude-3-haiku",
          provider: "Anthropic",
          display: "Claude 3 Haiku",
          input: 0.25,
          output: 1.25,
          cached: 0.03,
        },
        {
          key: "claude-3-opus",
          provider: "Anthropic",
          display: "Claude 3 Opus",
          input: 15.0,
          output: 75.0,
          cached: 1.5,
        },
        {
          key: "claude-3-sonnet",
          provider: "Anthropic",
          display: "Claude 3 Sonnet",
          input: 3.0,
          output: 15.0,
          cached: 0.3,
        },
        {
          key: "claude-sonnet-3-7",
          provider: "Anthropic",
          display: "Claude Sonnet 3.7",
          input: 3.0,
          output: 15.0,
          cached: 0.3,
        },

        // ── Google Gemini ──
        {
          key: "gemini-3.1-pro",
          provider: "Google",
          display: "Gemini 3.1 Pro",
          input: 2.0,
          output: 12.0,
          cached: 0.2,
        },
        {
          key: "gemini-3.1-flash-lite",
          provider: "Google",
          display: "Gemini 3.1 Flash Lite",
          input: 0.25,
          output: 1.5,
          cached: 0.025,
        },
        {
          key: "gemini-3-flash",
          provider: "Google",
          display: "Gemini 3 Flash",
          input: 0.5,
          output: 3.0,
          cached: 0.05,
        },
        {
          key: "gemini-2.5-pro",
          provider: "Google",
          display: "Gemini 2.5 Pro",
          input: 1.25,
          output: 10.0,
          cached: 0.125,
        },
        {
          key: "gemini-2.5-flash",
          provider: "Google",
          display: "Gemini 2.5 Flash",
          input: 0.3,
          output: 2.5,
          cached: 0.03,
        },
        {
          key: "gemini-2.5-flash-lite",
          provider: "Google",
          display: "Gemini 2.5 Flash Lite",
          input: 0.1,
          output: 0.4,
          cached: 0.01,
        },
        {
          key: "gemini-2.0-flash",
          provider: "Google",
          display: "Gemini 2.0 Flash",
          input: 0.1,
          output: 0.4,
          cached: 0.025,
        },
        {
          key: "gemini-1.5-pro",
          provider: "Google",
          display: "Gemini 1.5 Pro",
          input: 1.25,
          output: 5.0,
          cached: 0.3125,
        },
        {
          key: "gemini-1.5-flash",
          provider: "Google",
          display: "Gemini 1.5 Flash",
          input: 0.075,
          output: 0.3,
          cached: 0.01875,
        },

        // ── xAI Grok ──
        {
          key: "grok-4",
          provider: "xAI",
          display: "Grok 4",
          input: 3.0,
          output: 15.0,
          cached: 0.75,
        },
        {
          key: "grok-4.20",
          provider: "xAI",
          display: "Grok 4.20",
          input: 2.0,
          output: 6.0,
          cached: 0.2,
        },
        {
          key: "grok-4-1-fast",
          provider: "xAI",
          display: "Grok 4.1 Fast",
          input: 0.2,
          output: 0.5,
          cached: 0.05,
        },
        {
          key: "grok-4.1-fast",
          provider: "xAI",
          display: "Grok 4.1 Fast",
          input: 0.2,
          output: 0.5,
          cached: 0.05,
        },
        {
          key: "grok-3",
          provider: "xAI",
          display: "Grok 3",
          input: 3.0,
          output: 15.0,
          cached: 0.75,
        },
        {
          key: "grok-3-mini",
          provider: "xAI",
          display: "Grok 3 Mini",
          input: 0.3,
          output: 0.5,
          cached: 0.075,
        },
        {
          key: "grok-code-fast-1",
          provider: "xAI",
          display: "Grok Code Fast 1",
          input: 0.2,
          output: 1.5,
          cached: 0.05,
        },

        // ── DeepSeek ──
        {
          key: "deepseek-chat",
          provider: "DeepSeek",
          display: "DeepSeek Chat V3.2",
          input: 0.28,
          output: 0.42,
          cached: 0.028,
        },
        {
          key: "deepseek-reasoner",
          provider: "DeepSeek",
          display: "DeepSeek Reasoner",
          input: 0.55,
          output: 2.19,
          cached: 0.14,
        },
        {
          key: "deepseek-v3",
          provider: "DeepSeek",
          display: "DeepSeek V3",
          input: 0.28,
          output: 0.42,
          cached: 0.028,
        },
        {
          key: "deepseek-v3.1",
          provider: "DeepSeek",
          display: "DeepSeek V3.1",
          input: 0.15,
          output: 0.75,
          cached: 0.015,
        },
        {
          key: "deepseek-r1",
          provider: "DeepSeek",
          display: "DeepSeek R1",
          input: 0.55,
          output: 2.19,
          cached: 0.14,
        },

        // ── Mistral ──
        {
          key: "mistral-large",
          provider: "Mistral",
          display: "Mistral Large 3",
          input: 0.5,
          output: 1.5,
          cached: 0.05,
        },
        {
          key: "mistral-small",
          provider: "Mistral",
          display: "Mistral Small 3.2",
          input: 0.07,
          output: 0.2,
          cached: 0.007,
        },
        {
          key: "mistral-small-4",
          provider: "Mistral",
          display: "Mistral Small 4",
          input: 0.15,
          output: 0.6,
          cached: 0.015,
        },
        {
          key: "codestral",
          provider: "Mistral",
          display: "Codestral",
          input: 0.3,
          output: 0.9,
          cached: 0.03,
        },
        {
          key: "mistral-medium",
          provider: "Mistral",
          display: "Mistral Medium",
          input: 2.75,
          output: 8.1,
          cached: 0.275,
        },

        // ── Meta Llama ──
        {
          key: "llama-4-maverick",
          provider: "Meta",
          display: "Llama 4 Maverick",
          input: 0.15,
          output: 0.6,
          cached: 0,
        },
        {
          key: "llama-4-scout",
          provider: "Meta",
          display: "Llama 4 Scout",
          input: 0.08,
          output: 0.3,
          cached: 0,
        },
        {
          key: "llama-3.3-70b",
          provider: "Meta",
          display: "Llama 3.3 70B",
          input: 0.1,
          output: 0.3,
          cached: 0,
        },
        {
          key: "llama-3.1-405b",
          provider: "Meta",
          display: "Llama 3.1 405B",
          input: 0.8,
          output: 0.8,
          cached: 0,
        },
        {
          key: "llama-3.1-70b",
          provider: "Meta",
          display: "Llama 3.1 70B",
          input: 0.1,
          output: 0.3,
          cached: 0,
        },
        {
          key: "llama-3.1-8b",
          provider: "Meta",
          display: "Llama 3.1 8B",
          input: 0.03,
          output: 0.05,
          cached: 0,
        },

        // ── Moonshot Kimi ──
        {
          key: "kimi-k2.5",
          provider: "Moonshot",
          display: "Kimi K2.5",
          input: 0.42,
          output: 2.2,
          cached: 0,
        },
        {
          key: "kimi-k2",
          provider: "Moonshot",
          display: "Kimi K2",
          input: 0.4,
          output: 2.0,
          cached: 0,
        },
        {
          key: "kimi-k2.5-turbo",
          provider: "Moonshot",
          display: "Kimi K2.5 Turbo",
          input: 0.6,
          output: 3.0,
          cached: 0,
        },
        {
          key: "moonshot-v1-8k",
          provider: "Moonshot",
          display: "Moonshot v1 8K",
          input: 0.42,
          output: 2.2,
          cached: 0,
        },

        // ── Cohere ──
        {
          key: "command-a",
          provider: "Cohere",
          display: "Command A",
          input: 2.5,
          output: 10.0,
          cached: 0,
        },
        {
          key: "command-r",
          provider: "Cohere",
          display: "Command R",
          input: 0.15,
          output: 0.6,
          cached: 0,
        },
        {
          key: "command-r-plus",
          provider: "Cohere",
          display: "Command R+",
          input: 2.5,
          output: 10.0,
          cached: 0,
        },
        {
          key: "command-r7b",
          provider: "Cohere",
          display: "Command R7B",
          input: 0.037,
          output: 0.15,
          cached: 0,
        },

        // ── MiniMax ──
        {
          key: "MiniMax-M2.7",
          provider: "MiniMax",
          display: "MiniMax M2.7",
          input: 0.3,
          output: 1.2,
          cached: 0,
        },
        {
          key: "MiniMax-M2.5",
          provider: "MiniMax",
          display: "MiniMax M2.5",
          input: 0.2,
          output: 1.1,
          cached: 0.1,
        },
        {
          key: "MiniMax-M2.5-highspeed",
          provider: "MiniMax",
          display: "MiniMax M2.5 Highspeed",
          input: 0.2,
          output: 2.4,
          cached: 0.1,
        },
        {
          key: "MiniMax-M2.1",
          provider: "MiniMax",
          display: "MiniMax M2.1",
          input: 0.2,
          output: 1.1,
          cached: 0.1,
        },
        {
          key: "MiniMax-M2",
          provider: "MiniMax",
          display: "MiniMax M2",
          input: 0.2,
          output: 1.1,
          cached: 0.1,
        },

        // ── Free: ":free" suffix ──
        {
          key: "nvidia/nemotron-3-nano-30b-a3b:free",
          provider: "NVIDIA",
          display: "Nemotron 3 Nano 30B (free)",
          input: 0,
          output: 0,
          cached: 0,
        },
        {
          key: "nvidia/nemotron-3-super-120b-a12b:free",
          provider: "NVIDIA",
          display: "Nemotron 3 Super 120B (free)",
          input: 0,
          output: 0,
          cached: 0,
        },

        // ── Local / Ollama — always free ──
        {
          key: "qwen3.5:latest",
          provider: "Local",
          display: "Qwen 3.5 (Ollama)",
          input: 0,
          output: 0,
          cached: 0,
        },
        {
          key: "llama3:latest",
          provider: "Local",
          display: "Llama 3 (Ollama)",
          input: 0,
          output: 0,
          cached: 0,
        },
        {
          key: "mistral:latest",
          provider: "Local",
          display: "Mistral (Ollama)",
          input: 0,
          output: 0,
          cached: 0,
        },
        {
          key: "codellama:latest",
          provider: "Local",
          display: "Code Llama (Ollama)",
          input: 0,
          output: 0,
          cached: 0,
        },
        {
          key: "phi-3:latest",
          provider: "Local",
          display: "Phi-3 (Ollama)",
          input: 0,
          output: 0,
          cached: 0,
        },
        {
          key: "gemma:latest",
          provider: "Local",
          display: "Gemma (Ollama)",
          input: 0,
          output: 0,
          cached: 0,
        },
      ];

      const stmt = this.db.prepare(`
        INSERT OR REPLACE INTO llm_pricing
          (model_key, provider, display_name, input_cost_per_mtok, output_cost_per_mtok, cached_input_cost_per_mtok, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);

      for (const m of models) {
        stmt.run(m.key, m.provider, m.display, m.input, m.output, m.cached, now);
      }
    } catch (error) {
      schemaLogger.warn("[DatabaseManager] Failed to seed LLM pricing:", error);
    }
  }

  private seedDefaultModels() {
    const count = this.db.prepare("SELECT COUNT(*) as count FROM llm_models").get() as {
      count: number;
    };
    if (count.count === 0) {
      const now = Date.now();
      const models = [
        {
          id: "model-opus-4-5",
          key: "opus-4-5",
          displayName: "Opus 4.5",
          description: "Most capable for complex work",
          anthropicModelId: "claude-opus-4-5-20251101",
          bedrockModelId: "anthropic.claude-opus-4-5-20251101",
          sortOrder: 1,
        },
        {
          id: "model-sonnet-4-5",
          key: "sonnet-4-5",
          displayName: "Sonnet 4.5",
          description: "Best for everyday tasks",
          anthropicModelId: "claude-sonnet-4-5",
          bedrockModelId: "anthropic.claude-sonnet-4-5-20250514",
          sortOrder: 2,
        },
        {
          id: "model-haiku-4-5",
          key: "haiku-4-5",
          displayName: "Haiku 4.5",
          description: "Fastest for quick answers",
          anthropicModelId: "claude-haiku-4-5",
          bedrockModelId: "anthropic.claude-haiku-4-5-20250514",
          sortOrder: 3,
        },
      ];

      const stmt = this.db.prepare(`
        INSERT INTO llm_models (id, key, display_name, description, anthropic_model_id, bedrock_model_id, sort_order, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `);

      for (const model of models) {
        stmt.run(
          model.id,
          model.key,
          model.displayName,
          model.description,
          model.anthropicModelId,
          model.bedrockModelId,
          model.sortOrder,
          now,
          now,
        );
      }
    }
  }

  getDatabase(): Database.Database {
    return this.db;
  }

  /** Absolute path of the profile database, for workers that open their own connection. */
  getDatabasePath(): string {
    return this.dbPath;
  }

  private runtime: RuntimeName | null = null;

  /**
   * Record this run (DB6) and return earlier runs whose shutdown did not complete; the
   * caller reports them. Call once per runtime after construction.
   */
  beginRun(runtime: RuntimeName): IncompleteRun[] {
    this.runtime = runtime;
    const incomplete = beginRuntimeRun(this.db, runtime);
    for (const run of incomplete) {
      schemaLogger.warn(
        `[DatabaseManager] The previous ${run.runtime} run (pid ${run.pid}) did not shut down cleanly (${run.state}); accepted writes are recovered from the database on this start.`,
      );
    }
    return incomplete;
  }

  /**
   * Close the host connection. `clean: false` (a shutdown step failed or the worker did
   * not drain) leaves this run's record marked incomplete for the next start. A passive
   * checkpoint runs first; it never waits on other connections.
   */
  close(options: { clean?: boolean } = {}) {
    if (!this.db.open) return;
    if (this.runtime) {
      try {
        endRuntimeRun(this.db, this.runtime, { clean: options.clean !== false });
      } catch (error) {
        schemaLogger.warn("[DatabaseManager] Could not record the end of this run:", error);
      }
    }
    try {
      checkpointBounded(this.db);
    } catch (error) {
      schemaLogger.debug("[DatabaseManager] Passive checkpoint at close failed:", error);
    }
    this.db.close();
  }

  /**
   * SQLite enforces a foreign key on parent delete by looking up child rows by the child
   * column. Without an index on that column every deleted parent row scans the whole child
   * table: deleting one temp workspace's 54 work-session items took ~4.8 s against a
   * 63k-row `work_session_items` (self-referencing `causal_parent_item_id`), and deleting
   * tasks scanned `activity_feed`, `llm_call_events` and others once per task.
   * Full (not partial) indexes, so foreign-key enforcement can always use them. Tables
   * created lazily by their owning service may not exist yet; those are skipped here and
   * picked up on a later start.
   */
  private ensureForeignKeyChildIndexes(): void {
    const childKeys: Array<[table: string, column: string]> = [
      ["work_session_items", "causal_parent_item_id"],
      ["work_session_constraints", "source_item_id"],
      ["work_session_constraints", "turn_id"],
      ["work_session_evidence", "item_id"],
      ["work_session_activity_leases", "turn_id"],
      ["work_session_wait_states", "turn_id"],
      ["work_session_wait_states", "task_id"],
      ["work_session_turns", "task_id"],
      ["work_session_outcome_contracts", "task_id"],
      ["activity_feed", "task_id"],
      ["llm_call_events", "task_id"],
      ["pending_memory_writes", "task_id"],
      ["managed_session_events", "source_task_id"],
      ["tasks", "branch_from_task_id"],
      ["heartbeat_runs", "task_id"],
      ["heartbeat_runs", "resumed_from_run_id"],
      ["memory_observation_metadata", "task_id"],
      ["core_failure_cluster_members", "failure_record_id"],
      ["agent_team_thoughts", "team_item_id"],
    ];
    for (const [table, column] of childKeys) {
      try {
        this.db.exec(`CREATE INDEX IF NOT EXISTS idx_fk_${table}_${column} ON ${table}(${column})`);
      } catch {
        // Table or column not created yet (lazy schema); the next start adds the index.
      }
    }
  }

  /**
   * LIFE-4: `dreaming_runs.source_task_id` and `pending_memory_writes.task_id` referenced
   * tasks(id) without an ON DELETE action, so deleting a task failed the foreign key check
   * whenever either row existed. Rebuild both tables with ON DELETE SET NULL (the SQLite
   * table-rebuild procedure: copy, drop, rename) when an older definition is found.
   */
  /**
   * Retired features (Everyday Agent, the first-task beta, Discord supervisor mode and the
   * Supermemory provider) have
   * their tables dropped once on upgrade, children first so the drop never violates a foreign key.
   */
  private dropRetiredFeatureTables(): void {
    this.db.exec(`
      DROP TABLE IF EXISTS everyday_agent_task_links;
      DROP TABLE IF EXISTS everyday_agent_routine_provenance;
      DROP TABLE IF EXISTS everyday_agent_browser_profile_metadata;
      DROP TABLE IF EXISTS everyday_agent_connector_summaries;
      DROP TABLE IF EXISTS everyday_agent_trust_patterns;
      DROP TABLE IF EXISTS everyday_agent_receipts;
      DROP TABLE IF EXISTS everyday_agent_action_previews;
      DROP TABLE IF EXISTS everyday_agent_pause_scopes;
      DROP TABLE IF EXISTS everyday_agent_consent_history;
      DROP TABLE IF EXISTS everyday_agent_profiles;
      DROP TABLE IF EXISTS first_task_real_work;
      DROP TABLE IF EXISTS first_task_attempts;
      DROP TABLE IF EXISTS first_task_setup;
      DROP TABLE IF EXISTS supervisor_exchange_messages;
      DROP TABLE IF EXISTS supervisor_exchanges;
      DROP TABLE IF EXISTS supermemory_remote_refs;
      DROP TABLE IF EXISTS standup_reports;
      DROP TABLE IF EXISTS agent_performance_reviews;
      DROP TRIGGER IF EXISTS trg_tasks_comparison_session_insert;
      DROP TRIGGER IF EXISTS trg_tasks_comparison_session_update;
      DROP TRIGGER IF EXISTS trg_tasks_comparison_session_delete;
      DROP INDEX IF EXISTS idx_tasks_comparison_session;
      DROP TABLE IF EXISTS comparison_sessions;
    `);
  }

  private upgradeTaskReferenceForeignKeysToSetNull(): void {
    const definitions: Array<{
      table: string;
      column: string;
      createSql: (name: string) => string;
      indexSql: string;
    }> = [
      {
        table: "dreaming_runs",
        column: "source_task_id",
        createSql: (name) => `
          CREATE TABLE ${name} (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            scope_kind TEXT NOT NULL,
            scope_ref TEXT NOT NULL,
            status TEXT NOT NULL,
            trigger_source TEXT NOT NULL,
            trigger_heartbeat_run_id TEXT,
            source_task_id TEXT,
            instructions TEXT,
            summary TEXT,
            evidence_count INTEGER NOT NULL DEFAULT 0,
            candidate_count INTEGER NOT NULL DEFAULT 0,
            error TEXT,
            started_at INTEGER NOT NULL,
            completed_at INTEGER,
            created_at INTEGER NOT NULL,
            FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
            FOREIGN KEY (source_task_id) REFERENCES tasks(id) ON DELETE SET NULL
          );`,
        indexSql: `
          CREATE INDEX IF NOT EXISTS idx_dreaming_runs_workspace
            ON dreaming_runs(workspace_id, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_dreaming_runs_scope
            ON dreaming_runs(scope_kind, scope_ref, created_at DESC);`,
      },
      {
        table: "pending_memory_writes",
        column: "task_id",
        createSql: (name) => `
          CREATE TABLE ${name} (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            task_id TEXT,
            target TEXT NOT NULL,
            action TEXT NOT NULL,
            origin TEXT NOT NULL,
            summary TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            old_value TEXT,
            proposed_value TEXT,
            reason TEXT,
            evidence_json TEXT NOT NULL DEFAULT '[]',
            risk_score REAL NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'pending',
            created_at INTEGER NOT NULL,
            reviewed_at INTEGER,
            reviewed_by TEXT,
            resolution TEXT,
            FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
            FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
          );`,
        indexSql: `
          CREATE INDEX IF NOT EXISTS idx_pending_memory_writes_workspace_status
            ON pending_memory_writes(workspace_id, status, created_at DESC);`,
      },
    ];

    for (const definition of definitions) {
      const rebuildName = `${definition.table}_fk_rebuild`;
      try {
        const foreignKeys = this.db.pragma(`foreign_key_list(${definition.table})`) as Array<{
          table?: string;
          from?: string;
          on_delete?: string;
        }>;
        const taskForeignKey = foreignKeys.find(
          (foreignKey) => foreignKey.table === "tasks" && foreignKey.from === definition.column,
        );
        if (
          !taskForeignKey ||
          String(taskForeignKey.on_delete || "").toUpperCase() === "SET NULL"
        ) {
          continue;
        }
        const existingColumns = new Set(
          (this.db.pragma(`table_info(${definition.table})`) as Array<{ name: string }>).map(
            (column) => column.name,
          ),
        );

        const foreignKeysEnabled = this.db.pragma("foreign_keys", { simple: true }) as number;
        try {
          this.db.pragma("foreign_keys = OFF");
          this.db.transaction(() => {
            this.db.exec(`DROP TABLE IF EXISTS ${rebuildName}`);
            this.db.exec(definition.createSql(rebuildName));
            const rebuildColumns = (
              this.db.pragma(`table_info(${rebuildName})`) as Array<{ name: string }>
            )
              .map((column) => column.name)
              .filter((name) => existingColumns.has(name))
              .map((name) => `"${name}"`)
              .join(", ");
            this.db.exec(
              `INSERT INTO ${rebuildName} (${rebuildColumns}) SELECT ${rebuildColumns} FROM ${definition.table}`,
            );
            // Rows that already point at a deleted task would fail the next FK check.
            this.db.exec(
              `UPDATE ${rebuildName} SET ${definition.column} = NULL
               WHERE ${definition.column} IS NOT NULL
                 AND ${definition.column} NOT IN (SELECT id FROM tasks)`,
            );
            this.db.exec(`DROP TABLE ${definition.table}`);
            this.db.exec(`ALTER TABLE ${rebuildName} RENAME TO ${definition.table}`);
            this.db.exec(definition.indexSql);
          })();
          schemaLogger.info(
            `[DatabaseManager] Upgraded ${definition.table}.${definition.column} to ON DELETE SET NULL`,
          );
        } finally {
          this.db.pragma(`foreign_keys = ${foreignKeysEnabled ? "ON" : "OFF"}`);
        }
      } catch (error) {
        try {
          this.db.exec(`DROP TABLE IF EXISTS ${rebuildName}`);
        } catch {
          // Preserve the original table when cleanup fails.
        }
        schemaLogger.error(
          `[DatabaseManager] Failed ${definition.table} task foreign key migration:`,
          error,
        );
      }
    }
  }

  /** The stored `CREATE` statement of a schema object, if it exists. */
  private schemaObjectSql(type: "table" | "trigger", name: string): string | undefined {
    const row = this.db
      .prepare("SELECT sql FROM sqlite_master WHERE type = ? AND name = ?")
      .get(type, name) as { sql?: string | null } | undefined;
    return row?.sql ?? undefined;
  }

  /**
   * Older databases have `memory_observation_metadata_fts_update` firing on any column
   * change, and observations used to be written with `INSERT OR REPLACE`, which deletes the
   * old row without firing the delete trigger (no `recursive_triggers`) and so left stale
   * FTS entries (audit DATA-8). Recreate the trigger to fire only when an indexed column
   * changes and rebuild the index once from its content table. Idempotent.
   */
  private upgradeObservationFtsUpdateTrigger(): void {
    const sql = this.schemaObjectSql("trigger", "memory_observation_metadata_fts_update");
    if (!sql || /AFTER\s+UPDATE\s+OF\s/i.test(sql)) return;
    this.db.transaction(() => {
      this.db.exec(`
        DROP TRIGGER IF EXISTS memory_observation_metadata_fts_update;
        CREATE TRIGGER memory_observation_metadata_fts_update
        AFTER UPDATE OF ${OBSERVATION_FTS_COLUMNS} ON memory_observation_metadata BEGIN
          INSERT INTO memory_observation_metadata_fts(
            memory_observation_metadata_fts, rowid, ${OBSERVATION_FTS_COLUMNS}
          )
          VALUES (
            'delete', OLD.rowid, OLD.title, OLD.subtitle, OLD.narrative, OLD.facts, OLD.concepts,
            OLD.files_read, OLD.files_modified, OLD.tools
          );
          INSERT INTO memory_observation_metadata_fts(rowid, ${OBSERVATION_FTS_COLUMNS})
          VALUES (
            NEW.rowid, NEW.title, NEW.subtitle, NEW.narrative, NEW.facts, NEW.concepts,
            NEW.files_read, NEW.files_modified, NEW.tools
          );
        END;
        INSERT INTO memory_observation_metadata_fts(memory_observation_metadata_fts)
        VALUES ('rebuild');
      `);
    })();
    schemaLogger.info(
      "[DatabaseManager] Narrowed the observation FTS update trigger and rebuilt its index",
    );
  }

  /**
   * Older databases have `memories_fts_update` firing on any column change, so every
   * reference-count bump rewrote the row's FTS entry (audit DATA-8). Recreate it to fire
   * only when an indexed column (content, summary) changes. Idempotent.
   */
  private upgradeMemoriesFtsUpdateTrigger(): void {
    const sql = this.schemaObjectSql("trigger", "memories_fts_update");
    if (!sql || /AFTER\s+UPDATE\s+OF\s+content\s*,\s*summary\s+ON/i.test(sql)) return;
    this.db.transaction(() => {
      this.db.exec(`
        DROP TRIGGER IF EXISTS memories_fts_update;
        CREATE TRIGGER memories_fts_update
        AFTER UPDATE OF content, summary ON memories BEGIN
          INSERT INTO memories_fts(memories_fts, rowid, content, summary)
          VALUES('delete', OLD.rowid, OLD.content, OLD.summary);
          INSERT INTO memories_fts(rowid, content, summary)
          VALUES (NEW.rowid, NEW.content, NEW.summary);
        END;
      `);
    })();
    schemaLogger.info("[DatabaseManager] Narrowed memories_fts_update to content/summary changes");
  }

  /**
   * Memory overhaul Phase 2 (audit item 6): create `suggestions`, `suggestion_feedback`
   * and `playbook_entries`, and move `[SUGGESTION]`, `[suggestion-feedback:…]` and
   * generated `[PLAYBOOK]` rows out of the `memories` archive once. A failure leaves the
   * marker unset, so the idempotent move is retried on the next start.
   */
  private migrateMemoryPayloadTables(): void {
    try {
      const result = runMemoryPayloadMigration(this.db, Date.now());
      if (result.ran) {
        schemaLogger.info("[DatabaseManager] Moved suggestion and Playbook rows out of memories", {
          ...result.counts,
        });
      }
    } catch (error) {
      schemaLogger.warn("[DatabaseManager] Memory payload table migration failed:", error);
    }
  }

  /**
   * Memory overhaul Phase 2 (docs/memory-engine.md): the `memory_items` fact store and its
   * FTS index. New tables only; the legacy lanes are copied in later by the deferred,
   * marker-recorded lane migration (MemoryItemsLaneMigration), not here.
   */
  private initializeMemoryItems(): void {
    try {
      ensureMemoryItemsSchema(this.db);
    } catch (error) {
      schemaLogger.warn("[DatabaseManager] memory_items schema initialization failed:", error);
    }
    // Phase 3: the memory curator's audit log and Dreaming columns (memory-curation-log-sql).
    try {
      ensureMemoryCurationSchema(this.db);
    } catch (error) {
      schemaLogger.warn("[DatabaseManager] memory curation schema initialization failed:", error);
    }
    // WP15: where a memory came from, so a changed source flags it for a recheck.
    try {
      ensureMemorySourcesSchema(this.db);
    } catch (error) {
      schemaLogger.warn("[DatabaseManager] memory sources schema initialization failed:", error);
    }
  }

  /**
   * Deleting a memory removes its embedding and observation on every delete path, also
   * on connections where foreign keys (and so ON DELETE CASCADE) are off; orphaned
   * embeddings used to accumulate that way.
   */
  private ensureMemoryChildCleanupTrigger(): void {
    try {
      this.db.exec(`
        CREATE TRIGGER IF NOT EXISTS memories_delete_children AFTER DELETE ON memories BEGIN
          DELETE FROM memory_embeddings WHERE memory_id = OLD.id;
          DELETE FROM memory_observation_metadata WHERE memory_id = OLD.id;
        END;
      `);
    } catch (error) {
      schemaLogger.warn("[DatabaseManager] Memory child cleanup trigger creation failed:", error);
    }
  }

  private upgradeMemoryEmbeddingsCascade(): void {
    try {
      const foreignKeys = this.db
        .prepare("PRAGMA foreign_key_list(memory_embeddings)")
        .all() as Array<{
        table?: string;
        from?: string;
        on_delete?: string;
      }>;
      const memoryForeignKey = foreignKeys.find(
        (foreignKey) => foreignKey.table === "memories" && foreignKey.from === "memory_id",
      );
      if (
        !memoryForeignKey ||
        String(memoryForeignKey.on_delete || "").toUpperCase() === "CASCADE"
      ) {
        return;
      }

      const foreignKeysEnabled = this.db.pragma("foreign_keys", { simple: true }) as number;
      try {
        this.db.pragma("foreign_keys = OFF");
        this.db.transaction(() => {
          this.db.exec("DROP TABLE IF EXISTS memory_embeddings_rebuild");
          this.db.exec(`
            CREATE TABLE memory_embeddings_rebuild (
              memory_id TEXT PRIMARY KEY,
              workspace_id TEXT NOT NULL,
              embedding TEXT NOT NULL,
              updated_at INTEGER NOT NULL,
              FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
              FOREIGN KEY (memory_id) REFERENCES memories(id) ON DELETE CASCADE
            );
          `);
          this.db.exec(`
            INSERT INTO memory_embeddings_rebuild (memory_id, workspace_id, embedding, updated_at)
            SELECT embedding.memory_id, embedding.workspace_id, embedding.embedding, embedding.updated_at
            FROM memory_embeddings embedding
            INNER JOIN memories memory ON memory.id = embedding.memory_id
            INNER JOIN workspaces workspace ON workspace.id = embedding.workspace_id;
          `);
          this.db.exec("DROP TABLE memory_embeddings");
          this.db.exec("ALTER TABLE memory_embeddings_rebuild RENAME TO memory_embeddings");
          this.db.exec(
            "CREATE INDEX IF NOT EXISTS idx_memory_embeddings_workspace ON memory_embeddings(workspace_id)",
          );
        })();
        schemaLogger.info(
          "[DatabaseManager] Upgraded memory_embeddings to cascade deleted memories",
        );
      } finally {
        this.db.pragma(`foreign_keys = ${foreignKeysEnabled ? "ON" : "OFF"}`);
      }
    } catch (error) {
      try {
        this.db.exec("DROP TABLE IF EXISTS memory_embeddings_rebuild");
      } catch {
        // Ignore cleanup failures and preserve the original table.
      }
      schemaLogger.error("[DatabaseManager] Failed memory_embeddings cascade migration:", error);
    }
  }

  private upgradeKnowledgeGraphEdgesForTemporalValidity(): void {
    try {
      const tableInfo = this.db.prepare("PRAGMA table_info(kg_edges)").all() as Array<{
        name?: string;
      }>;
      const columns = new Set(tableInfo.map((column) => String(column.name || "")));
      const tableSql = String(this.schemaObjectSql("table", "kg_edges") || "");
      const hasLegacyUniqueConstraint =
        /UNIQUE\s*\(\s*workspace_id\s*,\s*source_entity_id\s*,\s*target_entity_id\s*,\s*edge_type\s*\)/i.test(
          tableSql,
        );

      if (hasLegacyUniqueConstraint) {
        const foreignKeysEnabled = this.db.pragma("foreign_keys", { simple: true }) as number;
        try {
          this.db.pragma("foreign_keys = OFF");
          this.db.transaction(() => {
            this.db.exec("ALTER TABLE kg_edges RENAME TO kg_edges_legacy_temporal");
            this.db.exec(`
              CREATE TABLE kg_edges (
                id TEXT PRIMARY KEY,
                workspace_id TEXT NOT NULL,
                source_entity_id TEXT NOT NULL,
                target_entity_id TEXT NOT NULL,
                edge_type TEXT NOT NULL,
                properties TEXT DEFAULT '{}',
                confidence REAL DEFAULT 1.0,
                source TEXT DEFAULT 'manual',
                source_task_id TEXT,
                created_at INTEGER NOT NULL,
                valid_from INTEGER,
                valid_to INTEGER,
                FOREIGN KEY (source_entity_id) REFERENCES kg_entities(id) ON DELETE CASCADE,
                FOREIGN KEY (target_entity_id) REFERENCES kg_entities(id) ON DELETE CASCADE
              );
            `);
            this.db.exec(`
              INSERT INTO kg_edges (
                id,
                workspace_id,
                source_entity_id,
                target_entity_id,
                edge_type,
                properties,
                confidence,
                source,
                source_task_id,
                created_at,
                valid_from,
                valid_to
              )
              SELECT
                id,
                workspace_id,
                source_entity_id,
                target_entity_id,
                edge_type,
                properties,
                confidence,
                source,
                source_task_id,
                created_at,
                created_at,
                NULL
              FROM kg_edges_legacy_temporal;
            `);
            this.db.exec("DROP TABLE kg_edges_legacy_temporal");
          })();
        } finally {
          this.db.pragma(`foreign_keys = ${foreignKeysEnabled ? "ON" : "OFF"}`);
        }
      } else {
        if (!columns.has("valid_from")) {
          this.db.exec("ALTER TABLE kg_edges ADD COLUMN valid_from INTEGER");
          this.db.exec("UPDATE kg_edges SET valid_from = created_at WHERE valid_from IS NULL");
        }
        if (!columns.has("valid_to")) {
          this.db.exec("ALTER TABLE kg_edges ADD COLUMN valid_to INTEGER");
        }
      }

      this.db.exec(`
        CREATE INDEX IF NOT EXISTS idx_kg_edges_workspace ON kg_edges(workspace_id);
        CREATE INDEX IF NOT EXISTS idx_kg_edges_source ON kg_edges(source_entity_id);
        CREATE INDEX IF NOT EXISTS idx_kg_edges_target ON kg_edges(target_entity_id);
        CREATE INDEX IF NOT EXISTS idx_kg_edges_type ON kg_edges(edge_type);
        CREATE INDEX IF NOT EXISTS idx_kg_edges_validity ON kg_edges(valid_from, valid_to);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_kg_edges_current_unique
          ON kg_edges(workspace_id, source_entity_id, target_entity_id, edge_type)
          WHERE valid_to IS NULL;
      `);
    } catch (error) {
      schemaLogger.error("[DatabaseManager] Failed temporal KG edge migration:", error);
    }
  }
}

/**
 * The first run uses the task UUID. Even an old writer which only sets status invalidates
 * outstanding decisions. A title edit or a CLI heartbeat must not invalidate a verifier.
 */
export function ensureRunStateSchema(db: Database.Database): void {
  for (const [table, columns] of [
    [
      "tasks",
      [
        "run_id TEXT",
        "run_revision INTEGER NOT NULL DEFAULT 0",
        "outcome_reason TEXT",
        "provider_stop TEXT",
      ],
    ],
    [
      "tool_attempts",
      [
        "operation_id TEXT",
        "run_id TEXT",
        "expected_hash TEXT",
        "owner_pid INTEGER",
        "awaiting_dispatch INTEGER NOT NULL DEFAULT 0",
        "pilot_case_key TEXT",
        "pilot_issue_key TEXT",
        "job_hash TEXT",
        "application_id TEXT",
        "resolution TEXT",
      ],
    ],
  ] as const) {
    const existing = new Set(
      (db.pragma(`table_info(${table})`) as Array<{ name: string }>).map((row) => row.name),
    );
    for (const column of columns) {
      if (!existing.has(column.split(" ")[0])) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column}`);
    }
  }
  // The direct CLI intentionally skips daemon recovery. On first open, a historical
  // completion must not certify a change the old writer left unconfirmed. Seed the
  // initial projection before installing the revision trigger. Keep the original
  // lifecycle and receipts, and leave all active work to its owner or startup recovery.
  db.exec(`
    UPDATE tasks SET outcome_reason = 'tool_outcome_unknown',
      terminal_status = CASE WHEN status = 'completed' THEN 'needs_user_action'
                             ELSE terminal_status END
      WHERE outcome_reason IS NULL
        AND status IN ('completed','cancelled','failed','interrupted','paused','blocked')
        AND id IN (
          SELECT task_id FROM tool_attempts
          WHERE status IN ('started','unknown') AND operation_id IS NULL AND run_id IS NULL
        );
    CREATE TRIGGER IF NOT EXISTS task_run_revision
      AFTER UPDATE OF status, terminal_status, completed_at, current_attempt, outcome_reason, provider_stop ON tasks
      WHEN NEW.status IS NOT OLD.status OR NEW.terminal_status IS NOT OLD.terminal_status
           OR NEW.completed_at IS NOT OLD.completed_at OR NEW.current_attempt IS NOT OLD.current_attempt
           OR NEW.outcome_reason IS NOT OLD.outcome_reason OR NEW.provider_stop IS NOT OLD.provider_stop
      BEGIN
        UPDATE tasks SET run_revision = OLD.run_revision + 1,
          run_id = CASE WHEN (OLD.status IN ('completed','cancelled','failed') OR
                       NEW.current_attempt IS NOT OLD.current_attempt)
                     AND NEW.status IN ('pending','queued','planning','executing','blocked','interrupted')
                     AND NEW.terminal_status IS NOT 'awaiting_verification'
                     THEN lower(hex(randomblob(16))) ELSE OLD.run_id END
          WHERE id = NEW.id;
      END;
    CREATE INDEX IF NOT EXISTS idx_tool_attempts_pilot_issue ON tool_attempts(pilot_issue_key) WHERE pilot_issue_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_tool_attempts_pilot_case ON tool_attempts(pilot_case_key, started_at) WHERE pilot_case_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_tool_attempts_unresolved ON tool_attempts(task_id, status, started_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_tool_attempts_job ON tool_attempts(task_id, job_hash)
      WHERE job_hash IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_tool_attempts_application ON tool_attempts(task_id, application_id)
      WHERE application_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS task_submission_requests (
      request_id TEXT PRIMARY KEY,
      request_hash TEXT NOT NULL,
      task_id TEXT NOT NULL UNIQUE REFERENCES tasks(id) ON DELETE CASCADE
    );
    CREATE TRIGGER IF NOT EXISTS task_delete_tool_attempts AFTER DELETE ON tasks
      BEGIN DELETE FROM tool_attempts WHERE task_id = OLD.id; END;
  `);
}
