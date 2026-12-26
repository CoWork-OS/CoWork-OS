import { existsSync } from "fs";
import * as path from "path";

import type { RequirementEvidenceManifest, TaskOutputSummary } from "../../../shared/types";
import { isPathStrictlyInside } from "../../utils/path-containment";
import { COWORK_TASK_TMP_ROOT } from "../workspace-private-paths";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

/** Planning, reading the sources and writing the verdict, before any file is counted. */
const BASE_LIMIT_MS = 5 * MINUTE;
/** One look at a picture takes up to about 70 s, and a check often looks twice. */
const SLOW_FILE_MS = 90 * SECOND;
const OTHER_FILE_MS = 20 * SECOND;
const MAX_LIMIT_MS = 15 * MINUTE;
/** Longer than the 120 s a picture look may take, so one that times out does not end the check. */
const IDLE_LIMIT_MS = 150 * SECOND;

// Files a check judges by looking at them, or has to have parsed first.
const SLOW_FILE_REGEX =
  /\.(?:png|jpe?g|gif|webp|bmp|tiff?|heic|svg|mp4|m4v|mov|webm|avi|mkv|pdf|pptx?|docx?|xls[xm]?)$/i;

export interface ChildWaitLimit {
  timeoutMs: number;
  /** Ends the wait earlier when the child records no progress for this long. */
  idleTimeoutMs?: number;
}

/** How long an independent check may take for the files it was given. */
export function verificationWaitLimit(files: Iterable<string>): Required<ChildWaitLimit> {
  let timeoutMs = BASE_LIMIT_MS;
  for (const file of new Set(files)) {
    timeoutMs += SLOW_FILE_REGEX.test(file) ? SLOW_FILE_MS : OTHER_FILE_MS;
  }
  return { timeoutMs: Math.min(timeoutMs, MAX_LIMIT_MS), idleTimeoutMs: IDLE_LIMIT_MS };
}

export function filesToVerify(
  outputSummary?: TaskOutputSummary,
  manifest?: RequirementEvidenceManifest,
): string[] {
  return [
    ...(outputSummary?.created ?? []),
    ...(outputSummary?.modifiedFallback ?? []),
    ...(manifest?.requirements ?? []).flatMap((entry) => entry.targetPath ?? []),
  ];
}

/**
 * Leaves out scratch files the task has since moved or deleted. Any other missing file stays
 * listed: a deliverable that is gone is something the check has to find.
 */
export function withoutRemovedScratchFiles(
  summary: TaskOutputSummary | undefined,
  workspacePath: string | undefined,
): TaskOutputSummary | undefined {
  if (!summary || !workspacePath) return summary;
  const scratchRoot = path.resolve(workspacePath, COWORK_TASK_TMP_ROOT);
  const isKept = (file: string): boolean => {
    const absolute = path.resolve(workspacePath, file);
    return !isPathStrictlyInside(scratchRoot, absolute) || existsSync(absolute);
  };
  const created = (summary.created ?? []).filter(isKept);
  const modified = (summary.modifiedFallback ?? []).filter(isKept);
  const removed =
    (summary.created?.length ?? 0) +
    (summary.modifiedFallback?.length ?? 0) -
    created.length -
    modified.length;
  if (removed === 0) return summary;
  const files = created.length > 0 ? created : modified;
  if (files.length === 0) return undefined;
  const { modifiedFallback: _modified, primaryOutputPath, ...rest } = summary;
  return {
    ...rest,
    created,
    ...(modified.length > 0 ? { modifiedFallback: modified } : {}),
    primaryOutputPath: files.includes(primaryOutputPath ?? "") ? primaryOutputPath : files[0],
    outputCount: files.length,
    folders: Array.from(new Set(files.map((file) => path.posix.dirname(file)))),
  };
}

/**
 * Decides when to stop waiting for a child task. Without `idleTimeoutMs` this is a plain limit
 * from the moment the child was created. With it, time in the queue does not use up the child's
 * own time (the queue wait has the same limit), and a child that stops making progress ends early.
 */
export function createChildWaitClock(limit: ChildWaitLimit, createdAt = Date.now()) {
  let startedAt = createdAt;
  let lastProgressAt: number | undefined;
  return {
    expired(
      child: { status: string } | undefined,
      readLatestProgressAt: () => number | undefined,
      now = Date.now(),
    ): boolean {
      if (limit.idleTimeoutMs === undefined) return now - createdAt >= limit.timeoutMs;
      if (lastProgressAt === undefined) {
        if (child && child.status !== "pending" && child.status !== "queued") {
          startedAt = now;
          lastProgressAt = now;
        }
        return now - startedAt >= limit.timeoutMs;
      }
      if (now - startedAt >= limit.timeoutMs) return true;
      if (now - lastProgressAt < limit.idleTimeoutMs) return false;
      // Read the event log only once the child looks stuck, not on every poll.
      lastProgressAt = Math.max(lastProgressAt, readLatestProgressAt() ?? 0);
      return now - lastProgressAt >= limit.idleTimeoutMs;
    },
  };
}

/** Events that show real progress. A "still running" heartbeat is not one of them. */
export const CHILD_PROGRESS_EVENT_TYPES = [
  "plan_created",
  "llm_usage",
  "assistant_message",
  "tool_call",
  "tool_result",
  "tool_error",
  "step_completed",
  "step_failed",
];
