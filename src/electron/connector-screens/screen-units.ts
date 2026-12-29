import type Database from "better-sqlite3";
import type { UnitCatalog } from "../database/statements/statement-catalog";
import { storeUnit } from "../database/statements/store-units";
import { ConnectorScreenSqlStore } from "./screen-sql";

const make = (db: Database.Database) => new ConnectorScreenSqlStore(db);

/** Connector screen units, in the services domain. */
export const CONNECTOR_SCREEN_UNITS = {
  connectorScreen_insert: storeUnit(make, "insert", { readonly: false }),
  connectorScreen_get: storeUnit(make, "get", { readonly: true }),
  connectorScreen_setViewState: storeUnit(make, "setViewState", { readonly: false }),
  connectorScreen_setModelContext: storeUnit(make, "setModelContext", { readonly: false }),
  connectorScreen_addAction: storeUnit(make, "addAction", { readonly: false }),
  connectorScreen_takeReports: storeUnit(make, "takeReports", { readonly: false }),
} satisfies UnitCatalog;
