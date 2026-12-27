import { Task, TaskEvent, TaskOutputSummary } from "../../shared/types";
import type { SupportedLanguage } from "../i18n";
import { translate } from "../i18n/catalog";
import { getEffectiveTaskEventType } from "./task-event-compat";
import { extractAssistantMediaDirectives } from "./assistant-media-directives";

function normalizePath(raw: string): string {
  return raw.trim().replace(/\\/g, "/");
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function toUniqueNormalizedPaths(values: unknown[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (!isNonEmptyString(value)) continue;
    const normalized = normalizePath(value);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

function getParentFolder(filePath: string): string {
  const normalized = normalizePath(filePath);
  const idx = normalized.lastIndexOf("/");
  if (idx <= 0) return ".";
  return normalized.slice(0, idx);
}

function deriveFolders(paths: string[]): string[] {
  const seen = new Set<string>();
  const folders: string[] = [];
  for (const filePath of paths) {
    const folder = getParentFolder(filePath);
    if (seen.has(folder)) continue;
    seen.add(folder);
    folders.push(folder);
  }
  return folders;
}

function mapToSortedPaths(map: Map<string, number>): string[] {
  return Array.from(map.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([filePath]) => filePath);
}

function outputPathIdentity(value: string): {
  normalized: string;
  basename: string;
  absolute: boolean;
} {
  const normalized = normalizePath(value).replace(/\/+/g, "/").replace(/^\.\//, "");
  return {
    normalized,
    basename: normalized.slice(normalized.lastIndexOf("/") + 1),
    absolute: /^(?:\/|[A-Za-z]:\/)/.test(normalized),
  };
}

export function dedupeOutputPaths(paths: string[]): string[] {
  const seen = new Set<string>();
  const absolutes = new Map<string, string[]>();
  const relatives = new Map<string, string[]>();
  const result: string[] = [];
  for (const path of paths) {
    const { normalized, basename, absolute } = outputPathIdentity(path);
    if (seen.has(normalized)) continue;
    // Only opposite forms with the same basename can alias a different spelling.
    // Index accepted paths only: a discarded relative path must not hide a later absolute.
    const candidates = (absolute ? relatives : absolutes).get(basename);
    if (
      candidates?.some((candidate) => {
        const full = absolute ? normalized : candidate;
        const relative = absolute ? candidate : normalized;
        return !relative.includes("/") || full.endsWith(`/${relative}`);
      })
    )
      continue;
    seen.add(normalized);
    const index = absolute ? absolutes : relatives;
    const bucket = index.get(basename);
    if (bucket) bucket.push(normalized);
    else index.set(basename, [normalized]);
    result.push(path);
  }
  return result;
}

/** True when two paths name the same file: equal, or an absolute path ending in the relative one. */
export function isSameOutputPath(a: string, b: string): boolean {
  const left = outputPathIdentity(a);
  const right = outputPathIdentity(b);
  if (!left.normalized || !right.normalized) return false;
  if (left.normalized === right.normalized) return true;
  if (left.absolute === right.absolute) return false;
  const absolute = left.absolute ? left.normalized : right.normalized;
  const relative = left.absolute ? right.normalized : left.normalized;
  return absolute.endsWith(`/${relative}`);
}

/**
 * Files a `turn_changes_undone` event put back the way they were: a whole-turn undo, or Review's
 * Remove file / Revert file. Reverting one change ("change") leaves the file edited, so it has none.
 */
export function getUndoneFilePaths(event: TaskEvent): { turnKey: string; paths: string[] } | null {
  if (getEffectiveTaskEventType(event) !== "turn_changes_undone") return null;
  const payload = event.payload;
  if (!payload || payload.part === "change" || !Array.isArray(payload.files)) return null;
  const paths = toUniqueNormalizedPaths(payload.files);
  if (paths.length === 0) return null;
  return { turnKey: typeof payload.turnKey === "string" ? payload.turnKey : "", paths };
}

function collectDirectoryPaths(events: TaskEvent[] | undefined): Set<string> {
  const directoryPaths = new Set<string>();
  if (!Array.isArray(events) || events.length === 0) return directoryPaths;

  for (const event of events) {
    if (event.type !== "file_created") continue;
    if (event.payload?.type !== "directory") continue;
    if (!isNonEmptyString(event.payload?.path)) continue;
    directoryPaths.add(normalizePath(event.payload.path));
  }

  return directoryPaths;
}

function stripDirectoriesFromSummary(
  summary: TaskOutputSummary | null,
  directoryPaths: Set<string>,
): TaskOutputSummary | null {
  if (!summary || directoryPaths.size === 0) return summary;

  const created = summary.created.filter(
    (filePath) => !directoryPaths.has(normalizePath(filePath)),
  );
  const modifiedFallback = (summary.modifiedFallback || []).filter(
    (filePath) => !directoryPaths.has(normalizePath(filePath)),
  );
  const effective = created.length > 0 ? created : modifiedFallback;
  if (effective.length === 0) return null;

  const normalizedPrimary = isNonEmptyString(summary.primaryOutputPath)
    ? normalizePath(summary.primaryOutputPath)
    : "";
  const primaryOutputPath =
    normalizedPrimary && effective.includes(normalizedPrimary) ? normalizedPrimary : effective[0];

  return {
    created,
    ...(modifiedFallback.length > 0 ? { modifiedFallback } : {}),
    primaryOutputPath,
    outputCount: effective.length,
    folders: deriveFolders(effective),
  };
}

function buildSummary(created: string[], modifiedFallback: string[]): TaskOutputSummary | null {
  const effective = created.length > 0 ? created : modifiedFallback;
  if (effective.length === 0) return null;

  return {
    created,
    ...(modifiedFallback.length > 0 ? { modifiedFallback } : {}),
    primaryOutputPath: effective[0],
    outputCount: effective.length,
    folders: deriveFolders(effective),
  };
}

export function sanitizeTaskOutputSummary(raw: unknown): TaskOutputSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as {
    created?: unknown[];
    modifiedFallback?: unknown[];
    primaryOutputPath?: unknown;
    outputCount?: unknown;
    folders?: unknown[];
  };

  const created = dedupeOutputPaths(
    toUniqueNormalizedPaths(Array.isArray(candidate.created) ? candidate.created : []),
  );
  const modifiedFallback = dedupeOutputPaths(
    toUniqueNormalizedPaths(
      Array.isArray(candidate.modifiedFallback) ? candidate.modifiedFallback : [],
    ),
  );
  const effective = created.length > 0 ? created : modifiedFallback;
  if (effective.length === 0) return null;

  const providedPrimary = isNonEmptyString(candidate.primaryOutputPath)
    ? normalizePath(candidate.primaryOutputPath)
    : "";
  const primaryOutputPath =
    providedPrimary && effective.includes(providedPrimary) ? providedPrimary : effective[0];
  const foldersFromPayload = toUniqueNormalizedPaths(
    Array.isArray(candidate.folders) ? candidate.folders : [],
  );
  const outputCount =
    typeof candidate.outputCount === "number" &&
    Number.isFinite(candidate.outputCount) &&
    candidate.outputCount > 0
      ? Math.floor(candidate.outputCount)
      : effective.length;

  return {
    created,
    ...(modifiedFallback.length > 0 ? { modifiedFallback } : {}),
    primaryOutputPath,
    outputCount,
    folders: foldersFromPayload.length > 0 ? foldersFromPayload : deriveFolders(effective),
  };
}

export function deriveTaskOutputSummaryFromEvents(events: TaskEvent[]): TaskOutputSummary | null {
  const created = new Map<string, number>();
  const modified = new Map<string, number>();

  for (const event of events) {
    const effectiveType = getEffectiveTaskEventType(event);
    if (effectiveType === "file_created") {
      const path = event.payload?.path;
      if (!isNonEmptyString(path)) continue;
      if (event.payload?.type === "directory") continue;
      created.set(normalizePath(path), event.timestamp || Date.now());
      continue;
    }

    if (effectiveType === "artifact_created") {
      const path = event.payload?.path;
      if (!isNonEmptyString(path)) continue;
      created.set(normalizePath(path), event.timestamp || Date.now());
      continue;
    }

    if (event.type === "timeline_artifact_emitted") {
      const path = event.payload?.path;
      if (!isNonEmptyString(path)) continue;
      created.set(normalizePath(path), event.timestamp || Date.now());
      continue;
    }

    if (effectiveType === "file_modified") {
      const path = event.payload?.path || event.payload?.to || event.payload?.from;
      if (!isNonEmptyString(path)) continue;
      modified.set(normalizePath(path), event.timestamp || Date.now());
      continue;
    }

    if (effectiveType === "assistant_message") {
      const message = typeof event.payload?.message === "string" ? event.payload.message : "";
      for (const directive of extractAssistantMediaDirectives(message)) {
        created.set(normalizePath(directive.path), event.timestamp || Date.now());
      }
      continue;
    }

    if (effectiveType === "task_completed") {
      const candidateTexts = [
        event.payload?.resultSummary,
        event.payload?.semanticSummary,
        event.payload?.message,
        event.payload?.bestKnownOutcome?.resultSummary,
        event.payload?.bestKnownOutcome?.semanticSummary,
      ];
      for (const text of candidateTexts) {
        if (typeof text !== "string" || text.trim().length === 0) continue;
        for (const directive of extractAssistantMediaDirectives(text)) {
          created.set(normalizePath(directive.path), event.timestamp || Date.now());
        }
      }
    }
  }

  const createdPaths = dedupeOutputPaths(mapToSortedPaths(created));
  const modifiedPaths = dedupeOutputPaths(mapToSortedPaths(modified));
  return buildSummary(createdPaths, modifiedPaths);
}

export function resolveTaskOutputSummaryFromCompletionEvent(
  event: TaskEvent,
  fallbackEvents?: TaskEvent[],
): TaskOutputSummary | null {
  if (event.type !== "task_completed") return null;
  const directoryPaths = collectDirectoryPaths(fallbackEvents);

  const fromPayload = stripDirectoriesFromSummary(
    sanitizeTaskOutputSummary(event.payload?.outputSummary),
    directoryPaths,
  );
  if (fromPayload) return fromPayload;

  const fromBestKnownOutcome = stripDirectoriesFromSummary(
    sanitizeTaskOutputSummary(event.payload?.bestKnownOutcome?.outputSummary),
    directoryPaths,
  );
  if (fromBestKnownOutcome) return fromBestKnownOutcome;

  if (Array.isArray(fallbackEvents) && fallbackEvents.length > 0) {
    return deriveTaskOutputSummaryFromEvents(fallbackEvents);
  }

  return null;
}

export function hasTaskOutputs(
  summary: TaskOutputSummary | null | undefined,
): summary is TaskOutputSummary {
  return !!summary && summary.outputCount > 0;
}

export function resolveTaskOutputSummaryFromTask(
  task?: Pick<Task, "bestKnownOutcome"> | null,
  fallbackEvents?: TaskEvent[],
): TaskOutputSummary | null {
  return stripDirectoriesFromSummary(
    sanitizeTaskOutputSummary(task?.bestKnownOutcome?.outputSummary),
    collectDirectoryPaths(fallbackEvents),
  );
}

export function resolvePreferredTaskOutputSummary(params: {
  task?: Pick<Task, "bestKnownOutcome"> | null;
  latestCompletionEvent?: TaskEvent | null;
  fallbackEvents?: TaskEvent[];
}): TaskOutputSummary | null {
  if (params.latestCompletionEvent) {
    const fromCompletion = resolveTaskOutputSummaryFromCompletionEvent(
      params.latestCompletionEvent,
      params.fallbackEvents,
    );
    if (fromCompletion) return fromCompletion;
  }
  return resolveTaskOutputSummaryFromTask(params.task, params.fallbackEvents);
}

export function getFileName(filePath: string): string {
  const normalized = normalizePath(filePath);
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

export function getPrimaryOutputFileName(summary: TaskOutputSummary | null | undefined): string {
  if (!summary?.primaryOutputPath) return "";
  return getFileName(summary.primaryOutputPath);
}

export function getPrimaryOutputFolder(summary: TaskOutputSummary | null | undefined): string {
  if (!summary?.primaryOutputPath) return ".";
  return getParentFolder(summary.primaryOutputPath);
}

export function formatOutputLocationLabel(
  summary: TaskOutputSummary | null | undefined,
  language: SupportedLanguage = "en",
): string {
  const primaryFolder = getPrimaryOutputFolder(summary);
  return primaryFolder === "."
    ? translate(language, "home.files.workspaceRoot")
    : `${primaryFolder}/`;
}
