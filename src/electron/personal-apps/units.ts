import type Database from "better-sqlite3";
import { storeUnit } from "../database/statements/store-units";
import { PersonalAppStore } from "./store";
import { PersonalAppReminderStore } from "./reminder-store";

import { PersonalAppGmailStore } from "./gmail-store";

const gmail = (db: Database.Database) => new PersonalAppGmailStore(db);
const make = (db: Database.Database) => new PersonalAppStore(db);
const reminders = (db: Database.Database) => new PersonalAppReminderStore(db);
export const PERSONAL_APP_UNITS = {
  personalApp_getRow: storeUnit(make, "getRow", { readonly: true }),
  personalApp_listAttachments: storeUnit(make, "listAttachments", { readonly: true }),
  personalApp_addAttachment: storeUnit(make, "addAttachment", { readonly: false }),
  personalApp_getAttachment: storeUnit(make, "getAttachment", { readonly: true }),
  personalApp_removeAttachment: storeUnit(make, "removeAttachment", { readonly: false }),
  personalApp_linkedRecords: storeUnit(make, "linkedRecords", { readonly: true }),
  personalApp_listReminders: storeUnit(reminders, "list", { readonly: true }),
  personalApp_saveReminder: storeUnit(reminders, "save", { readonly: false }),
  personalApp_cancelReminder: storeUnit(reminders, "cancel", { readonly: false }),
  personalApp_dueReminders: storeUnit(reminders, "due", { readonly: true }),
  personalApp_deliverReminder: storeUnit(reminders, "deliver", { readonly: false }),
  personalApp_gmailLatest: storeUnit(gmail, "latest", { readonly: true }),
  personalApp_gmailResolve: storeUnit(gmail, "resolve", { readonly: false }),
  personalApp_gmailDiscard: storeUnit(gmail, "discard", { readonly: false }),
  personalApp_gmailPrepare: storeUnit(gmail, "prepare", { readonly: false }),
  personalApp_gmailReview: storeUnit(gmail, "review", { readonly: true }),
  personalApp_gmailClaim: storeUnit(gmail, "claim", { readonly: false }),
  personalApp_gmailFinish: storeUnit(gmail, "finish", { readonly: false }),
  personalApp_gmailCheck: storeUnit(gmail, "check", { readonly: true }),
  personalApp_list: storeUnit(make, "list", { readonly: true }),
  personalApp_get: storeUnit(make, "get", { readonly: true }),
  personalApp_history: storeUnit(make, "history", { readonly: true }),
  personalApp_previewMigration: storeUnit(make, "previewMigration", {
    readonly: true,
    report: true,
  }),
  personalApp_applyMigration: storeUnit(make, "applyMigration", { readonly: false }),
  personalApp_save: storeUnit(make, "save", { readonly: false }),
  personalApp_restore: storeUnit(make, "restore", { readonly: false }),
  personalApp_queryRows: storeUnit(make, "queryRows", { readonly: true, report: true }),
  personalApp_listRows: storeUnit(make, "listRows", { readonly: true }),
  personalApp_relationOptions: storeUnit(make, "relationOptions", { readonly: true }),
  personalApp_findImportedSource: storeUnit(make, "findImportedSource", { readonly: true }),
  personalApp_inspectSourceRefresh: storeUnit(make, "inspectSourceRefresh", { readonly: true }),
  personalApp_applySourceRefresh: storeUnit(make, "applySourceRefresh", { readonly: false }),
  personalApp_saveRow: storeUnit(make, "saveRow", { readonly: false }),
  personalApp_deleteRow: storeUnit(make, "deleteRow", { readonly: false }),
  personalApp_setArchived: storeUnit(make, "setArchived", { readonly: false }),
  personalApp_exportData: storeUnit(make, "exportData", { readonly: true }),
  personalApp_setPinned: storeUnit(make, "setPinned", { readonly: false }),
};
