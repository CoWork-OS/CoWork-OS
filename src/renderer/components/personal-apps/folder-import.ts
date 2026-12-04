import {
  normalizePersonalAppSourceText,
  type InstalledPersonalApp,
  type PersonalAppImportFolder,
  type PersonalAppValues,
  type PersonalAppRow,
  type PersonalAppsAPI,
} from "../../../shared/personal-apps";
import { readPersonalAppSource } from "./personal-app-source";

export type FolderImportAPI = Pick<
  PersonalAppsAPI,
  | "chooseImportFolder"
  | "closeImportFolder"
  | "readImportFile"
  | "findImportedSource"
  | "extractImportSource"
  | "saveRow"
>;
export type ImportFile = PersonalAppImportFolder["files"][number];
export type ImportState =
  | "ready"
  | "extracted"
  | "unreadable"
  | "failed"
  | "save_failed"
  | "duplicate"
  | "saved";
export interface FolderCandidate {
  file: ImportFile;
  source: string;
  savedRow?: PersonalAppRow;
  duplicateOfId?: string;
  state: ImportState;
  message: string;
  selected: boolean;
  skipped: boolean;
  reviewed: boolean;
  extracted: PersonalAppValues;
  entered: PersonalAppValues;
  evidence: Record<string, string>;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
function scope(app: InstalledPersonalApp) {
  return { workspaceId: app.workspaceId, appId: app.id, expectedRevision: app.revision };
}
export function candidateValues(
  app: InstalledPersonalApp,
  item: FolderCandidate,
): PersonalAppValues {
  const values = Object.fromEntries(
    app.definition.fields
      .filter((field) => field.default !== undefined)
      .map((field) => [field.id, field.default!]),
  );
  return { ...values, ...item.extracted, ...item.entered };
}
export function canExtract(item: FolderCandidate) {
  return !item.skipped && !!item.source && (item.state === "ready" || item.state === "failed");
}
export function canEdit(item: FolderCandidate) {
  return (
    !item.skipped &&
    !!item.source &&
    (item.state === "ready" ||
      item.state === "failed" ||
      item.state === "extracted" ||
      item.state === "save_failed")
  );
}

export async function readFolderSelection(
  api: FolderImportAPI,
  app: InstalledPersonalApp,
  sessionId: string,
  files: ImportFile[],
  signal: AbortSignal,
  onFile: (item: FolderCandidate) => void,
  collectionId?: string,
) {
  const seen = new Map<string, ImportFile>();
  for (const file of files) {
    signal.throwIfAborted();
    const item: FolderCandidate = {
      file,
      source: "",
      state: "ready",
      message: "",
      selected: true,
      skipped: false,
      reviewed: false,
      extracted: {},
      entered: {},
      evidence: {},
    };
    try {
      const bytes = await api.readImportFile({ ...scope(app), sessionId, fileId: file.id });
      signal.throwIfAborted();
      item.source = await readPersonalAppSource(new File([new Uint8Array(bytes)], file.name));
      signal.throwIfAborted();
      const normalized = normalizePersonalAppSourceText(item.source);
      if (!normalized) {
        item.source = "";
        throw new Error("The file contains no text.");
      }
      const priorFile = seen.get(normalized);
      if (priorFile) {
        item.state = "duplicate";
        item.duplicateOfId = priorFile.id;
        item.message = "Same source as " + priorFile.name;
      } else {
        seen.set(normalized, file);
        const existing = await api.findImportedSource({
          ...scope(app),
          ...(collectionId && { collectionId }),
          sourceText: item.source,
        });
        signal.throwIfAborted();
        if (existing) {
          item.state = "duplicate";
          item.savedRow = existing;
          item.message = "Already imported into this app.";
        }
      }
    } catch (error) {
      signal.throwIfAborted();
      item.state = item.source ? "failed" : "unreadable";
      item.message = message(error);
    }
    item.selected = canExtract(item);
    onFile(item);
  }
}

function waitForModelCapacity(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function extractFolderSelection(
  api: FolderImportAPI,
  app: InstalledPersonalApp,
  items: FolderCandidate[],
  signal: AbortSignal,
  onFile: (id: string, patch: Partial<FolderCandidate>) => void,
  onProgress?: (file: ImportFile, retryAfterMs?: number) => void,
  collectionId?: string,
) {
  for (const item of items) {
    signal.throwIfAborted();
    if (!item.selected || !canExtract(item)) continue;
    try {
      for (;;) {
        signal.throwIfAborted();
        // Another import may have committed between local review, capacity waits and dispatch.
        const existing = await api.findImportedSource({
          ...scope(app),
          ...(collectionId && { collectionId }),
          sourceText: item.source,
        });
        signal.throwIfAborted();
        if (existing) {
          onFile(item.file.id, {
            state: "duplicate",
            savedRow: existing,
            selected: false,
            reviewed: false,
            message: "Already imported into this app.",
          });
          break;
        }
        onProgress?.(item.file);
        const result = await api.extractImportSource({
          ...scope(app),
          ...(collectionId && { collectionId }),
          text: item.source,
        });
        signal.throwIfAborted();
        if (result.status === "rate_limited") {
          const waitMs = Math.max(100, result.retryAfterMs);
          onProgress?.(item.file, waitMs);
          await waitForModelCapacity(waitMs, signal);
          continue;
        }
        onFile(item.file.id, {
          state: "extracted",
          selected: false,
          reviewed: false,
          extracted: result.draft.values,
          evidence: result.draft.evidence,
          message: "",
        });
        break;
      }
    } catch (error) {
      signal.throwIfAborted();
      const reason = message(error);
      onFile(item.file.id, { state: "failed", reviewed: false, message: reason });
      if (/rate.?limit|too many requests|\b429\b/i.test(reason)) {
        throw new Error(
          "The request limit was reached. Wait before retrying the remaining selected files, or enter their fields yourself.",
        );
      }
    }
  }
}

export async function saveFolderCandidate(
  api: FolderImportAPI,
  app: InstalledPersonalApp,
  item: FolderCandidate,
  signal: AbortSignal,
  collectionId?: string,
): Promise<PersonalAppRow> {
  signal.throwIfAborted();
  if (!canEdit(item)) throw new Error("Choose a record that is ready to review.");
  return api.saveRow({
    workspaceId: app.workspaceId,
    appId: app.id,
    expectedAppRevision: app.revision,
    ...(collectionId && { collectionId }),
    sourceText: item.source,
    sourceName: item.file.name,
    values: candidateValues(app, item),
  });
}
