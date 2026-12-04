import {
  BrowserWindow,
  dialog,
  ipcMain,
  type IpcMainInvokeEvent,
  type WebContents,
} from "electron";
import type Database from "better-sqlite3";
import { z } from "zod";
import { IPC_CHANNELS, isTempWorkspaceId, type Workspace } from "../../shared/types";
import {
  PERSONAL_APP_REMINDER_MESSAGE_LIMIT,
  PERSONAL_APP_ATTACHMENT_MAX_BYTES,
  parsePersonalAppDefinition,
  personalAppCollection,
} from "../../shared/personal-apps";
import { PERSONAL_APP_SOURCE_CHARACTER_LIMIT } from "../../shared/personal-app-source";
import { PersonalAppFolderImports } from "./folder-import";
import { serviceStatements } from "../database/service-statements";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";

const workspaceId = z.string().min(1).max(200);
const appId = z.string().uuid();
const revision = z.number().int().positive().safe();
const scope = z.strictObject({ workspaceId, appId });
const recordScope = scope.extend({ rowId: appId });
const collectionId = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);
const common = z.strictObject({ workspaceId });
const definitionInput = z.unknown().transform(parsePersonalAppDefinition);
const migrationScope = scope.extend({ expectedRevision: revision });
const proposedMigration = migrationScope.extend({
  definition: definitionInput,
  templateUpdate: z.literal(true).optional(),
});
const restoreMigration = migrationScope.extend({
  restoreRevision: revision,
  skipRecovery: z.boolean().optional(),
});
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const expected = revision.optional();
const sourceText = z.string().max(PERSONAL_APP_SOURCE_CHARACTER_LIMIT).trim().min(1);
const sourceName = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .regex(/^[^/\\\u0000-\u001f]+$/, "Use a file name")
  .optional();
const recordValues = z
  .record(
    z.string().max(64),
    z.union([z.string().max(16384), z.number().finite(), z.boolean(), z.null()]),
  )
  .refine((values) => Object.keys(values).length <= 64, "Too many fields");
const sourceRefresh = recordScope.extend({
  expectedRevision: revision,
  expectedAppRevision: revision,
  sourceText,
});

export function setupPersonalAppHandlers(
  db: Database.Database,
  assertTrusted: (event: IpcMainInvokeEvent) => void,
  lookupWorkspace: (workspaceId: string) => Promise<Workspace | undefined | null>,
  folderProfile: (workspace: Workspace) => Workspace = (workspace) => workspace,
): PersonalAppFolderImports {
  const sql = serviceStatements(db);
  const folders = new PersonalAppFolderImports(async (selection) => {
    const workspace = await lookupWorkspace(selection.workspaceId);
    if (
      !workspace ||
      workspace.isTemp ||
      isTempWorkspaceId(workspace.id) ||
      !workspace.permissions.read ||
      workspace.permissions.accessProfileUnavailable
    )
      throw new Error("This workspace no longer permits reading import files.");
    const effective = folderProfile(workspace);
    if (!effective.permissions.read || effective.permissions.accessProfileUnavailable)
      throw new Error("The workspace access profile does not permit reading import files.");
    const app = await sql.unit("personalApp_get", [
      { workspaceId: selection.workspaceId, appId: selection.appId },
    ]);
    if (app.revision !== selection.expectedRevision)
      throw new Error("The app changed. Choose the folder again.");
    return effective;
  });
  const tracked = new WeakSet<WebContents>();
  const channel = IPC_CHANNELS.PERSONAL_APPS_REQUEST;
  rateLimiter.configure(channel, RATE_LIMIT_CONFIGS.frequent);
  rateLimiter.configure(channel + ":model", RATE_LIMIT_CONFIGS.expensive);
  ipcMain.handle(channel, async (event, method: unknown, raw: unknown) => {
    assertTrusted(event);
    // Closing a grant remains available even if its workspace was removed or its profile changed.
    if (method === "closeImportFolder") {
      const input = scope.extend({ sessionId: appId }).parse(raw);
      folders.close(event.sender.id, input, input.sessionId);
      return;
    }
    if (!rateLimiter.check(channel)) throw new Error("Too many app requests. Try again shortly.");
    const { workspaceId: id } = common.passthrough().parse(raw);
    const workspace = await lookupWorkspace(id);
    if (!workspace || workspace.isTemp || isTempWorkspaceId(id)) {
      folders.closeWorkspace(id);
      throw new Error("Open a saved workspace to use personal apps.");
    }
    if (workspace.permissions.accessProfileUnavailable)
      throw new Error("The selected workspace access profile is unavailable.");
    if (!workspace.permissions.read) throw new Error("Read access is disabled for this workspace.");
    const changesData = [
      "save",
      "restore",
      "applyMigration",
      "importDefinition",
      "saveRow",
      "deleteRow",
      "setPinned",
      "setArchived",
      "prepareGmailDraft",
      "createGmailDraft",
      "resolveGmailReceipt",
      "discardGmailReview",
      "saveReminder",
      "cancelReminder",
      "applySourceRefresh",
      "addAttachment",
      "removeAttachment",
    ].includes(String(method));
    if (changesData && !workspace.permissions.write)
      throw new Error("Write access is disabled for this workspace.");
    if (method === "deleteRow" && !workspace.permissions.delete)
      throw new Error("Delete access is disabled for this workspace.");

    switch (method) {
      case "listAttachments":
      case "addAttachment":
      case "getAttachment":
      case "removeAttachment": {
        const effective = folderProfile(workspace).permissions;
        if (
          !effective.read ||
          effective.accessProfileUnavailable ||
          (changesData && !effective.write)
        )
          throw new Error("The access profile does not permit this attachment operation.");
        if (method === "listAttachments")
          return sql.unit("personalApp_listAttachments", [recordScope.parse(raw)]);
        if (method === "addAttachment") {
          const input = recordScope
            .extend({
              name: sourceName
                .unwrap()
                .refine(
                  (name) => name !== "." && name !== ".." && !/[:*?"<>|\u007f]/.test(name),
                  "Use a portable file name",
                ),
              content: z.string().max(Math.ceil(PERSONAL_APP_ATTACHMENT_MAX_BYTES / 3) * 4),
            })
            .parse(raw);
          return sql.unit("personalApp_addAttachment", [input, Date.now()]);
        }
        const input = recordScope.extend({ attachmentId: appId }).parse(raw);
        if (method === "getAttachment") return sql.unit("personalApp_getAttachment", [input]);
        if (!workspace.permissions.delete || !effective.delete)
          throw new Error("Delete access is disabled for this workspace.");
        return sql.unit("personalApp_removeAttachment", [input]);
      }
      case "inspectSourceRefresh":
      case "applySourceRefresh": {
        const effective = folderProfile(workspace).permissions;
        if (
          !effective.read ||
          effective.accessProfileUnavailable ||
          (changesData && !effective.write)
        )
          throw new Error("The access profile does not permit this source refresh.");
        if (method === "inspectSourceRefresh")
          return sql.unit("personalApp_inspectSourceRefresh", [sourceRefresh.parse(raw)]);
        return sql.unit("personalApp_applySourceRefresh", [
          sourceRefresh.extend({ sourceName, changes: recordValues }).parse(raw),
        ]);
      }
      case "getRow":
      case "linkedRecords":
      case "listReminders":
      case "saveReminder":
      case "cancelReminder": {
        const effective = folderProfile(workspace);
        if (!effective.permissions.read || effective.permissions.accessProfileUnavailable)
          throw new Error("The access profile does not permit reading this record.");
        if (changesData && !effective.permissions.write)
          throw new Error("The access profile does not permit changing reminders.");
        if (method === "getRow") return sql.unit("personalApp_getRow", [recordScope.parse(raw)]);
        if (method === "linkedRecords")
          return sql.unit("personalApp_linkedRecords", [recordScope.parse(raw)]);
        if (method === "listReminders")
          return sql.unit("personalApp_listReminders", [recordScope.parse(raw)]);
        if (method === "cancelReminder")
          return sql.unit("personalApp_cancelReminder", [
            recordScope.extend({ id: appId, expectedRevision: revision }).parse(raw),
          ]);
        const input = recordScope
          .extend({
            id: appId,
            expectedRevision: expected,
            expectedAppRevision: revision,
            rowRevision: revision,
            dueAt: z.number().int().min(1).max(8_640_000_000_000_000),
            message: z
              .string()
              .trim()
              .min(1)
              .max(PERSONAL_APP_REMINDER_MESSAGE_LIMIT)
              .refine((text) => !text.includes("\0")),
            actionId: z.string().min(1).max(64).optional(),
          })
          .parse(raw);
        return sql.unit("personalApp_saveReminder", [input, Date.now()]);
      }
      case "chooseImportFolder": {
        const input = scope.extend({ expectedRevision: revision }).parse(raw);
        const sender = event.sender;
        const owner = BrowserWindow.fromWebContents(sender);
        if (!owner || owner.isDestroyed())
          throw new Error("Open the import from the main desktop window.");
        if (!tracked.has(sender)) {
          tracked.add(sender);
          const ownerId = sender.id;
          const close = () => folders.closeOwner(ownerId);
          sender.once("destroyed", close);
          sender.on("render-process-gone", close);
          sender.on("did-start-navigation", (details) => {
            if (details.isMainFrame && !details.isSameDocument) close();
          });
        }
        return folders.choose(sender.id, input, async () => {
          const result = await dialog.showOpenDialog(owner, {
            title: "Import records from a folder",
            buttonLabel: "Choose folder",
            properties: ["openDirectory"],
          });
          return result.canceled ? null : (result.filePaths[0] ?? null);
        });
      }
      case "readImportFile": {
        const input = scope
          .extend({ expectedRevision: revision, sessionId: appId, fileId: appId })
          .parse(raw);
        return folders.read(event.sender.id, input, input.sessionId, input.fileId);
      }
      case "discardGmailReview":
      case "latestGmailReceipt":
      case "resolveGmailReceipt":
      case "gmailAccounts":
      case "prepareGmailDraft":
      case "createGmailDraft": {
        const { PersonalAppGmailService } = await import("./gmail");
        const gmail = new PersonalAppGmailService(sql, lookupWorkspace);
        const receiptScope = scope.extend({ rowId: appId, actionId: z.string().min(1).max(64) });
        if (method === "discardGmailReview") {
          const input = receiptScope.extend({ reviewId: appId }).parse(raw);
          await sql.unit("personalApp_gmailDiscard", [
            { workspaceId: id, appId: input.appId },
            input.rowId,
            input.actionId,
            input.reviewId,
          ]);
          return;
        }
        if (method === "latestGmailReceipt") {
          const input = receiptScope.extend({ reviewId: appId.optional() }).parse(raw);
          return gmail.latest(
            { workspaceId: id, appId: input.appId },
            input.rowId,
            input.actionId,
            input.reviewId ?? null,
          );
        }
        if (method === "resolveGmailReceipt") {
          const input = receiptScope
            .extend({ reviewId: appId, outcome: z.enum(["found", "not_found"]) })
            .parse(raw);
          return gmail.resolve(
            { workspaceId: id, appId: input.appId },
            input.rowId,
            input.actionId,
            input.reviewId,
            input.outcome,
          );
        }
        if (method === "gmailAccounts") return gmail.accounts(scope.parse(raw));
        if (method === "createGmailDraft") {
          const input = scope.extend({ reviewId: appId }).parse(raw);
          return gmail.confirm({ workspaceId: id, appId: input.appId }, input.reviewId);
        }
        // Reject controls in headers before trimming; recipient is one address or an empty draft.
        const header = z
          .string()
          .max(500)
          .regex(/^[^\u0000-\u001f\u007f]+$/u);
        const input = scope
          .extend({
            rowId: appId,
            rowRevision: revision,
            expectedRevision: revision,
            actionId: z.string().min(1).max(64),
            accountEmail: z
              .string()
              .email()
              .max(254)
              .transform((email) => email.toLowerCase()),
            to: z.union([
              z.literal(""),
              z
                .string()
                .email()
                .max(254)
                .regex(/^[^\s,;<>]+$/u),
            ]),
            subject: z.union([z.literal(""), header]),
            body: z.string().min(1).max(16384),
          })
          .parse(raw);
        return gmail.prepareDraft(input);
      }
      case "list":
        return sql.unit("personalApp_list", [
          common.extend({ archived: z.boolean().optional() }).parse(raw),
        ]);
      case "get":
        return sql.unit("personalApp_get", [scope.parse(raw)]);
      case "history":
        return sql.unit("personalApp_history", [scope.parse(raw)]);
      case "previewMigration":
      case "applyMigration": {
        const effective = folderProfile(workspace).permissions;
        if (
          !effective.read ||
          effective.accessProfileUnavailable ||
          (changesData && !effective.write)
        )
          throw new Error("The access profile does not permit this migration operation.");
        const target =
          raw && typeof raw === "object" && "restoreRevision" in raw
            ? restoreMigration
            : proposedMigration;
        if (method === "previewMigration")
          return sql.unit("personalApp_previewMigration", [target.parse(raw)]);
        return sql.unit("personalApp_applyMigration", [
          target.extend({ fingerprint, approveGmailChanges: z.boolean().optional() }).parse(raw),
          workspace.permissions.delete && effective.delete,
        ]);
      }
      case "restore":
        return sql.unit("personalApp_restore", [
          scope.extend({ revision, expectedRevision: revision }).parse(raw),
        ]);
      case "save": {
        const input = common
          .extend({
            appId: appId.optional(),
            expectedRevision: expected,
            definition: definitionInput,
          })
          .parse(raw);
        return sql.unit("personalApp_save", [input]);
      }
      case "importDefinition": {
        const input = common.extend({ definition: definitionInput }).parse(raw);
        return sql.unit("personalApp_save", [input]);
      }
      case "exportDefinition":
        return parsePersonalAppDefinition(
          (await sql.unit("personalApp_get", [scope.parse(raw)])).definition,
        );
      case "queryRows": {
        const input = scope
          .extend({
            viewId: z.string().min(1).max(64),
            collectionId: collectionId.optional(),
            calendar: z.string().max(7).optional(),
            search: z.string().max(512).optional(),
            offset: z.number().int().min(0).safe().optional(),
            limit: z.number().int().min(1).max(200).optional(),
          })
          .parse(raw);
        return sql.unit("personalApp_queryRows", [input]);
      }
      case "listRows": {
        const input = scope
          .extend({
            offset: z.number().int().min(0).safe().optional(),
            limit: z.number().int().min(1).max(1000).optional(),
            collectionId: collectionId.optional(),
          })
          .parse(raw);
        return sql.unit("personalApp_listRows", [input]);
      }
      case "relationOptions":
        return sql.unit("personalApp_relationOptions", [
          scope.extend({ collectionId, search: z.string().max(512).optional() }).parse(raw),
        ]);
      case "findImportedSource": {
        const input = scope
          .extend({ expectedRevision: revision, sourceText, collectionId: collectionId.optional() })
          .parse(raw);
        return sql.unit("personalApp_findImportedSource", [input]);
      }
      case "saveRow": {
        const input = scope
          .extend({
            rowId: appId.optional(),
            collectionId: collectionId.optional(),
            expectedRevision: expected,
            expectedAppRevision: expected,
            sourceText: sourceText.optional(),
            sourceName,
            values: recordValues,
          })
          .parse(raw);
        return sql.unit("personalApp_saveRow", [input]);
      }
      case "deleteRow":
        await sql.unit("personalApp_deleteRow", [
          scope.extend({ rowId: appId, expectedRevision: revision }).parse(raw),
        ]);
        return;
      case "exportData":
        return sql.unit("personalApp_exportData", [scope.parse(raw)]);
      case "setArchived":
        await sql.unit("personalApp_setArchived", [
          scope.extend({ archived: z.boolean() }).parse(raw),
        ]);
        return;
      case "setPinned":
        await sql.unit("personalApp_setPinned", [scope.extend({ pinned: z.boolean() }).parse(raw)]);
        return;
      case "generate": {
        const input = common
          .extend({
            prompt: z.string().trim().min(1).max(8000),
            appId: appId.optional(),
            expectedRevision: expected,
          })
          .parse(raw);
        const app = input.appId
          ? await sql.unit("personalApp_get", [{ workspaceId: id, appId: input.appId }])
          : undefined;
        if (input.expectedRevision !== app?.revision)
          throw new Error("The app changed. Reload it before generating a revision.");
        if (!rateLimiter.check(channel + ":model"))
          throw new Error("Too many model requests. Try again shortly.");
        const { authorPersonalApp } = await import("./authoring");
        return authorPersonalApp({
          workspaceId: id,
          prompt: input.prompt,
          currentDefinition: app?.definition,
        });
      }
      case "extract":
      case "extractImportSource": {
        const input = scope
          .extend({
            expectedRevision: revision,
            text: sourceText,
            collectionId: collectionId.optional(),
          })
          .parse(raw);
        const app = await sql.unit("personalApp_get", [{ workspaceId: id, appId: input.appId }]);
        if (input.expectedRevision !== app.revision)
          throw new Error("The app changed. Reload it before extracting fields.");
        if (!rateLimiter.check(channel + ":model")) {
          if (method === "extractImportSource") {
            return {
              status: "rate_limited",
              retryAfterMs: rateLimiter.getResetTime(channel + ":model"),
            };
          }
          throw new Error("Too many model requests. Try again shortly.");
        }
        const { extractPersonalAppRecord } = await import("./authoring");
        const draft = await extractPersonalAppRecord({
          workspaceId: id,
          definition: app.definition,
          collectionId: personalAppCollection(app.definition, input.collectionId).id,
          text: input.text,
        });
        return method === "extractImportSource" ? { status: "extracted", draft } : draft;
      }
      default:
        throw new Error("Unknown personal app operation.");
    }
  });
  return folders;
}
