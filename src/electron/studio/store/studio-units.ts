import type Database from "better-sqlite3";
import type { UnitCatalog } from "../../database/statements/statement-catalog";
import { storeUnit } from "../../database/statements/store-units";
import type { StudioStoreMethods } from "../contracts";
import { StudioSqlStore } from "./studio-sql";

const make = (db: Database.Database) => new StudioSqlStore(db);
const read = { readonly: true } as const;
const write = { readonly: false } as const;

/** Studio units, in the services domain: one per store method, checked to be complete. */
export const STUDIO_UNITS = {
  studio_listFilms: storeUnit(make, "listFilms", read),
  studio_getFilm: storeUnit(make, "getFilm", read),
  studio_putFilm: storeUnit(make, "putFilm", write),
  studio_listItems: storeUnit(make, "listItems", read),
  studio_putItem: storeUnit(make, "putItem", write),
  studio_deleteItem: storeUnit(make, "deleteItem", write),
  studio_listOutputs: storeUnit(make, "listOutputs", read),
  studio_putOutput: storeUnit(make, "putOutput", write),
  studio_workCounts: storeUnit(make, "workCounts", read),
  studio_listShots: storeUnit(make, "listShots", read),
  studio_putShots: storeUnit(make, "putShots", write),
  studio_deleteShot: storeUnit(make, "deleteShot", write),
  studio_reorderShots: storeUnit(make, "reorderShots", write),
  studio_listSeats: storeUnit(make, "listSeats", read),
  studio_getSeat: storeUnit(make, "getSeat", read),
  studio_seatByTask: storeUnit(make, "seatByTask", read),
  studio_putSeat: storeUnit(make, "putSeat", write),
  studio_appendMessage: storeUnit(make, "appendMessage", write),
  studio_listMessages: storeUnit(make, "listMessages", read),
  studio_getMessage: storeUnit(make, "getMessage", read),
  studio_unreadFor: storeUnit(make, "unreadFor", read),
  studio_setDeliveries: storeUnit(make, "setDeliveries", write),
  studio_waitingCounts: storeUnit(make, "waitingCounts", read),
  studio_recordWake: storeUnit(make, "recordWake", write),
  studio_countWakes: storeUnit(make, "countWakes", read),
  studio_tryClaim: storeUnit(make, "tryClaim", write),
  studio_releaseClaim: storeUnit(make, "releaseClaim", write),
  studio_listClaims: storeUnit(make, "listClaims", read),
  studio_putJob: storeUnit(make, "putJob", write),
  studio_getJob: storeUnit(make, "getJob", read),
  studio_listJobs: storeUnit(make, "listJobs", read),
  studio_insertRental: storeUnit(make, "insertRental", write),
  studio_putRental: storeUnit(make, "putRental", write),
  studio_getRental: storeUnit(make, "getRental", read),
  studio_listRentals: storeUnit(make, "listRentals", read),
  studio_putAccount: storeUnit(make, "putAccount", write),
  studio_listAccounts: storeUnit(make, "listAccounts", read),
  studio_deleteAccount: storeUnit(make, "deleteAccount", write),
  studio_putTurn: storeUnit(make, "putTurn", write),
  studio_getTurn: storeUnit(make, "getTurn", read),
  studio_listTurns: storeUnit(make, "listTurns", read),
  studio_earlierTurnCost: storeUnit(make, "earlierTurnCost", read),
  studio_openTurns: storeUnit(make, "openTurns", read),
  studio_appendTurnEvents: storeUnit(make, "appendTurnEvents", write),
  studio_turnEvents: storeUnit(make, "turnEvents", read),
  studio_putCut: storeUnit(make, "putCut", write),
  studio_listCuts: storeUnit(make, "listCuts", read),
  studio_deleteCut: storeUnit(make, "deleteCut", write),
  studio_putNote: storeUnit(make, "putNote", write),
  studio_listNotes: storeUnit(make, "listNotes", read),
  studio_deleteNote: storeUnit(make, "deleteNote", write),
  studio_getValue: storeUnit(make, "getValue", read),
  studio_setValue: storeUnit(make, "setValue", write),
} satisfies UnitCatalog & Record<`studio_${keyof StudioStoreMethods}`, unknown>;
