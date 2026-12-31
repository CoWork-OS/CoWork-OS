import type Database from "better-sqlite3";
import { serviceStatements } from "../../database/service-statements";
import { storeFacade } from "../../database/statements/store-units";
import type { StudioStore, StudioStoreMethods } from "../contracts";
import type { StudioSqlStore } from "./studio-sql";
import { STUDIO_UNITS } from "./studio-units";

const PREFIX = "studio_";
const METHODS = Object.keys(STUDIO_UNITS).map(
  (name) => name.slice(PREFIX.length) as keyof StudioStoreMethods,
);

/**
 * The Studio's storage for its services. Each call runs as one transaction in the database
 * worker, or on the host connection when the services domain is not routed there. The database
 * manager has created the tables before anyone holds a connection.
 */
export function createStudioStore(db: Database.Database): StudioStore {
  const sql = serviceStatements(db);
  return storeFacade<StudioSqlStore, keyof StudioStoreMethods>(PREFIX, METHODS, (name, args) =>
    sql.unit(name as never, args as never),
  );
}
