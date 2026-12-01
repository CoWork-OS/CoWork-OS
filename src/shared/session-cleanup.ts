/** Settings > Storage session cleanup: automatic archiving, and deleting old archived sessions. */

export const SESSION_CLEANUP_DAY_CHOICES = [7, 14, 30, 60, 90, 180, 365] as const;

export interface SessionCleanupSettings {
  /** Archive sessions with no activity for this many days; 0 = off. */
  archiveAfterDays: number;
  /** Delete sessions archived more than this many days ago; 0 = off. */
  deleteArchivedAfterDays: number;
}

export interface SessionCleanupResult {
  archived: number;
  deleted: number;
  dryRun: boolean;
}

/** One of the offered day counts, or 0 (off). */
export function cleanupDays(value: unknown): number {
  return typeof value === "number" &&
    (SESSION_CLEANUP_DAY_CHOICES as readonly number[]).includes(value)
    ? value
    : 0;
}

export function normalizeSessionCleanupSettings(value: unknown): SessionCleanupSettings {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    archiveAfterDays: cleanupDays(record.archiveAfterDays),
    deleteArchivedAfterDays: cleanupDays(record.deleteArchivedAfterDays),
  };
}
