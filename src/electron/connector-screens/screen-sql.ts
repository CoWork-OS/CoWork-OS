import type Database from "better-sqlite3";
import {
  CONNECTOR_SCREEN_LIMITS,
  type ConnectorScreenPageMeta,
  type ConnectorScreenTool,
  type ConnectorScreenToolResult,
} from "../../shared/connector-screens";

/**
 * Screens a connector showed in a conversation, one row per tool call, with the page kept once
 * however often it is shown. Rows belong to the task and are deleted with it.
 */
export const CONNECTOR_SCREEN_SCHEMA = `
  CREATE TABLE IF NOT EXISTS connector_screens (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    server_id TEXT NOT NULL,
    server_name TEXT NOT NULL,
    title TEXT NOT NULL,
    resource_uri TEXT NOT NULL,
    page_hash TEXT NOT NULL,
    page_meta TEXT NOT NULL,
    tool TEXT NOT NULL,
    input TEXT NOT NULL,
    result TEXT NOT NULL,
    view_state TEXT,
    model_context TEXT,
    screen_actions TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS connector_screen_pages (
    hash TEXT PRIMARY KEY,
    html TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_connector_screens_task ON connector_screens(task_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_connector_screens_page ON connector_screens(page_hash);
`;

export interface ConnectorScreenRecord {
  id: string;
  taskId: string;
  serverId: string;
  serverName: string;
  title: string;
  resourceUri: string;
  pageHash: string;
  pageMeta: ConnectorScreenPageMeta;
  tool: ConnectorScreenTool;
  input: Record<string, unknown>;
  result: ConnectorScreenToolResult;
  viewState?: unknown;
  createdAt: number;
}

/** Something a screen did through its connector since the agent's last turn. */
export interface ConnectorScreenAction {
  title: string;
  /** "unknown": it was sent, and no clear answer came back. */
  outcome: "done" | "failed" | "unknown";
}

/** What a screen has to tell the agent on its next turn. */
export interface ConnectorScreenReport {
  title: string;
  serverName: string;
  /** Text the page reported; untrusted. */
  context?: string;
  actions: ConnectorScreenAction[];
}

type ScreenRow = {
  id: string;
  task_id: string;
  server_id: string;
  server_name: string;
  title: string;
  resource_uri: string;
  page_hash: string;
  page_meta: string;
  tool: string;
  input: string;
  result: string;
  view_state: string | null;
  created_at: number;
};

const DROP_UNUSED_PAGES = `DELETE FROM connector_screen_pages
  WHERE hash NOT IN (SELECT page_hash FROM connector_screens)`;

const MAX_KEPT_ACTIONS = 20;

function parseActions(raw: string | null): ConnectorScreenAction[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ConnectorScreenAction[]) : [];
  } catch {
    return [];
  }
}

/** Deletes a task's screens inside the task-delete transaction. */
export function deleteConnectorScreensForTask(db: Database.Database, taskId: string): void {
  db.exec(CONNECTOR_SCREEN_SCHEMA);
  const removed = db.prepare("DELETE FROM connector_screens WHERE task_id = ?").run(taskId);
  if (removed.changes > 0) db.prepare(DROP_UNUSED_PAGES).run();
}

export class ConnectorScreenSqlStore {
  constructor(private readonly db: Database.Database) {}

  /** Keeps a screen for an existing task; returns false when the task is gone. */
  insert(screen: ConnectorScreenRecord, html: string): boolean {
    return this.db.transaction(() => {
      const hasTasks = this.db
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tasks'")
        .get();
      if (hasTasks && !this.db.prepare("SELECT 1 FROM tasks WHERE id = ?").get(screen.taskId))
        return false;
      this.db
        .prepare("INSERT OR IGNORE INTO connector_screen_pages (hash, html) VALUES (?, ?)")
        .run(screen.pageHash, html);
      this.db
        .prepare(
          `INSERT INTO connector_screens
             (id, task_id, server_id, server_name, title, resource_uri, page_hash, page_meta,
              tool, input, result, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          screen.id,
          screen.taskId,
          screen.serverId,
          screen.serverName,
          screen.title,
          screen.resourceUri,
          screen.pageHash,
          JSON.stringify(screen.pageMeta),
          JSON.stringify(screen.tool),
          JSON.stringify(screen.input),
          JSON.stringify(screen.result),
          screen.createdAt,
        );
      const dropped = this.db
        .prepare(
          `DELETE FROM connector_screens WHERE task_id = ? AND id NOT IN (
             SELECT id FROM connector_screens WHERE task_id = ?
             ORDER BY created_at DESC, rowid DESC LIMIT ?)`,
        )
        .run(screen.taskId, screen.taskId, CONNECTOR_SCREEN_LIMITS.perTask);
      if (dropped.changes > 0) this.db.prepare(DROP_UNUSED_PAGES).run();
      return true;
    })();
  }

  get(id: string): (ConnectorScreenRecord & { html: string }) | null {
    const row = this.db
      .prepare(
        `SELECT s.id, s.task_id, s.server_id, s.server_name, s.title, s.resource_uri, s.page_hash,
                s.page_meta, s.tool, s.input, s.result, s.view_state, s.created_at, p.html
         FROM connector_screens s JOIN connector_screen_pages p ON p.hash = s.page_hash
         WHERE s.id = ?`,
      )
      .get(id) as (ScreenRow & { html: string }) | undefined;
    if (!row) return null;
    return {
      id: row.id,
      taskId: row.task_id,
      serverId: row.server_id,
      serverName: row.server_name,
      title: row.title,
      resourceUri: row.resource_uri,
      pageHash: row.page_hash,
      pageMeta: JSON.parse(row.page_meta) as ConnectorScreenPageMeta,
      tool: JSON.parse(row.tool) as ConnectorScreenTool,
      input: JSON.parse(row.input) as Record<string, unknown>,
      result: JSON.parse(row.result) as ConnectorScreenToolResult,
      ...(row.view_state !== null ? { viewState: JSON.parse(row.view_state) as unknown } : {}),
      createdAt: row.created_at,
      html: row.html,
    };
  }

  /** Keeps the page's own state (null forgets it). The state is never read by the app. */
  setViewState(id: string, state: string | null): void {
    this.db.prepare("UPDATE connector_screens SET view_state = ? WHERE id = ?").run(state, id);
  }

  /** What the page wants the agent to know next; a later report replaces an earlier one. */
  setModelContext(id: string, context: string | null): void {
    this.db.prepare("UPDATE connector_screens SET model_context = ? WHERE id = ?").run(context, id);
  }

  addAction(id: string, action: ConnectorScreenAction): void {
    this.db.transaction(() => {
      const row = this.db
        .prepare("SELECT screen_actions FROM connector_screens WHERE id = ?")
        .get(id) as { screen_actions: string | null } | undefined;
      if (!row) return;
      const actions = [...parseActions(row.screen_actions), action].slice(-MAX_KEPT_ACTIONS);
      this.db
        .prepare("UPDATE connector_screens SET screen_actions = ? WHERE id = ?")
        .run(JSON.stringify(actions), id);
    })();
  }

  /** The reports the agent has not had yet, each handed over once. */
  takeReports(taskId: string): ConnectorScreenReport[] {
    return this.db.transaction(() => {
      const rows = this.db
        .prepare(
          `SELECT id, title, server_name, model_context, screen_actions FROM connector_screens
           WHERE task_id = ? AND (model_context IS NOT NULL OR screen_actions IS NOT NULL)
           ORDER BY created_at ASC, rowid ASC`,
        )
        .all(taskId) as Array<{
        id: string;
        title: string;
        server_name: string;
        model_context: string | null;
        screen_actions: string | null;
      }>;
      if (rows.length === 0) return [];
      this.db
        .prepare(
          "UPDATE connector_screens SET model_context = NULL, screen_actions = NULL WHERE task_id = ?",
        )
        .run(taskId);
      return rows.map((row) => ({
        title: row.title,
        serverName: row.server_name,
        ...(row.model_context ? { context: row.model_context } : {}),
        actions: parseActions(row.screen_actions),
      }));
    })();
  }
}
