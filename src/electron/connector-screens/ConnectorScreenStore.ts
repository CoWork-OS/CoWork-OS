import type Database from "better-sqlite3";
import { DatabaseManager } from "../database/schema";
import { serviceStatements } from "../database/service-statements";
import {
  CONNECTOR_SCREEN_SCHEMA,
  type ConnectorScreenAction,
  type ConnectorScreenRecord,
  type ConnectorScreenReport,
} from "./screen-sql";

/**
 * Connector screens (services-domain units over ConnectorScreenSqlStore). Without a database
 * nothing is kept, and the tool's text answer stands alone.
 */
export class ConnectorScreenStore {
  private static dbOverride: Database.Database | null | undefined;
  private static schemaReady = false;

  static setDatabaseForTests(db: Database.Database | null | undefined): void {
    this.dbOverride = db;
    this.schemaReady = false;
  }

  private static ready(): Database.Database | null {
    let db: Database.Database | null;
    if (this.dbOverride !== undefined) {
      db = this.dbOverride;
    } else {
      try {
        db = DatabaseManager.getInstance().getDatabase();
      } catch {
        db = null;
      }
    }
    if (!db) return null;
    if (!this.schemaReady) {
      try {
        db.exec(CONNECTOR_SCREEN_SCHEMA);
        this.schemaReady = true;
      } catch {
        return null;
      }
    }
    return db;
  }

  static async insert(screen: ConnectorScreenRecord, html: string): Promise<boolean> {
    const db = this.ready();
    return db ? serviceStatements(db).unit("connectorScreen_insert", [screen, html]) : false;
  }

  static async get(id: string): Promise<(ConnectorScreenRecord & { html: string }) | null> {
    const db = this.ready();
    return db ? serviceStatements(db).unit("connectorScreen_get", [id]) : null;
  }

  static async setViewState(id: string, state: string | null): Promise<void> {
    const db = this.ready();
    if (db) await serviceStatements(db).unit("connectorScreen_setViewState", [id, state]);
  }

  static async setModelContext(id: string, context: string | null): Promise<void> {
    const db = this.ready();
    if (db) await serviceStatements(db).unit("connectorScreen_setModelContext", [id, context]);
  }

  static async addAction(id: string, action: ConnectorScreenAction): Promise<void> {
    const db = this.ready();
    if (db) await serviceStatements(db).unit("connectorScreen_addAction", [id, action]);
  }

  static async takeReports(taskId: string): Promise<ConnectorScreenReport[]> {
    const db = this.ready();
    return db ? serviceStatements(db).unit("connectorScreen_takeReports", [taskId]) : [];
  }
}
