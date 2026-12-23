import type { ToolAttempt } from "../../../../shared/types";
import type { ToolAttemptPersistence } from "../../runtime/tool-attempts";

/** Ledger for unit hosts which deliberately replace SQLite. */
export function testToolAttemptStore(): ToolAttemptPersistence & {
  rows: Map<string, ToolAttempt>;
} {
  const rows = new Map<string, ToolAttempt>();
  return {
    rows,
    begin: async (input) => {
      const attempt: ToolAttempt = { ...input, status: "started" };
      rows.set(input.id, attempt);
      return attempt;
    },
    finish: async (id, status, finishedAt, reason) => {
      const row = rows.get(id);
      if (!row || (row.status !== "started" && row.status !== "unknown")) return row;
      const next = { ...row, status, finishedAt, ...(reason ? { reason } : {}) };
      rows.set(id, next);
      return next;
    },
  };
}
