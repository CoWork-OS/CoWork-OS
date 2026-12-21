import { createHash } from "node:crypto";
import { userInfo } from "node:os";
import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import type Database from "better-sqlite3";
import { IPC_CHANNELS } from "../../shared/types";
import {
  incidentDecisions,
  incidentOutcomes,
  type IncidentEntry,
  type IncidentReport,
  type IncidentQuery,
} from "../../shared/incident-recovery";
import { connectorPauseStore } from "../mcp/connector-pause";
import { validateInput } from "../utils/validation";
import { getReportingReader } from "../database/async/runtime";
import { readIncidentEvidence } from "../database/incident-evidence";

const number = z.number().int().safe().positive();
const workspaceId = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .refine((v) => v !== "__all__");
const query = z
  .object({ workspaceId, revision: number.optional(), after: number.optional() })
  .strict();
const action = z
  .object({
    workspaceId,
    revision: number,
    member: number,
    version: z.string().regex(/^[a-f0-9]{64}$/),
    decision: z.enum(["investigate", "no_change", "corrected"]),
  })
  .strict();
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

async function snapshot(db: Database.Database, request: IncidentQuery) {
  const journal = await connectorPauseStore().incident(request);
  if (!journal) return null;
  const { entries, ...window } = journal;
  const args = {
    workspaceId: request.workspaceId,
    pausedAt: journal.incident.at,
    calls: entries.map(({ tool, taskId, attemptId }) => ({ tool, taskId, attemptId })),
  };
  const reader = await getReportingReader();
  const evidence = reader
    ? await reader.execute("usage.incidentEvidence", args)
    : readIncidentEvidence(db, args);
  const versions = new Map<number, { evidence: string; lastReview: number; state: string }>();
  const report: IncidentReport = {
    ...window,
    entries: entries.map((call, i): IncidentEntry => {
      const verified = evidence[i];
      let state = call.state;
      if (state === "in_flight" && call.pid !== process.pid) {
        try {
          process.kill(call.pid, 0);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ESRCH") state = "unknown";
        }
      }
      const hash = digest([call.id, state, verified]);
      const lastReview = call.reviews.at(-1)?.id ?? 0;
      versions.set(call.member, { evidence: hash, lastReview, state: call.state });
      const reviews = call.reviews.map((r) => ({
        actor: r.actor,
        decision: r.decision,
        at: r.at,
        current: r.id === lastReview && hash === r.evidence,
      }));
      const latest = reviews.at(-1);
      return {
        member: call.member,
        serverId: call.serverId,
        tool: call.tool,
        started: call.started,
        atPause: call.atPause,
        state,
        ...verified,
        version: digest([hash, lastReview]),
        reviews,
        pending:
          state === "in_flight" ||
          !!verified.unresolved ||
          !!verified.subsequent?.unresolved ||
          !latest?.current ||
          latest.decision === "investigate",
      };
    }),
  };
  return { report, versions };
}

export function setupIncidentRecovery(deps: {
  db: Database.Database;
  lookup: (event: IpcMainInvokeEvent, id: string) => Promise<{ name: string }>;
  trusted: (event: IpcMainInvokeEvent) => BrowserWindow;
  checkRateLimit?: (channel: string) => void;
}) {
  const { db, lookup, trusted } = deps;
  ipcMain.handle(IPC_CHANNELS.INCIDENT_REPORT, async (event, raw) => {
    trusted(event);
    deps.checkRateLimit?.(IPC_CHANNELS.INCIDENT_REPORT);
    const request = validateInput(query, raw);
    await lookup(event, request.workspaceId);
    const result = await snapshot(db, request);
    trusted(event);
    return result?.report ?? null;
  });
  let confirming = false;
  ipcMain.handle(IPC_CHANNELS.INCIDENT_REVIEW, async (event, raw) => {
    trusted(event);
    deps.checkRateLimit?.(IPC_CHANNELS.INCIDENT_REVIEW);
    const request = validateInput(action, raw);
    const { workspaceId, revision, member, decision, version } = request;
    const check = async () => {
      const workspace = await lookup(event, workspaceId);
      const result = await snapshot(db, { workspaceId, revision, after: member - 1 });
      trusted(event);
      const row = result?.report.entries[0];
      if (!result || !row || row.member !== member || row.version !== version)
        throw new Error("Incident changed. Refresh before reviewing.");
      const last = row.reviews.at(-1);
      if (last?.current && decision === last.decision) throw new Error("Review already recorded.");
      if (decision === "corrected" && last?.decision !== "investigate")
        throw new Error("Flag the correction before checking it.");
      if (
        decision !== "investigate" &&
        (row.state === "in_flight" || row.unresolved || row.subsequent?.unresolved)
      )
        throw new Error("Check the outstanding task first.");
      return { workspace, row, binding: result.versions.get(member)! };
    };
    if (confirming) throw new Error("An incident confirmation is already open.");
    confirming = true;
    try {
      const { workspace, row } = await check();
      const answer = await dialog.showMessageBox(trusted(event), {
        type: "warning",
        message: incidentDecisions[decision] + "?",
        detail: [
          workspace.name,
          `Incident #${revision} · Call #${member} · ${row.tool}`,
          row.record ? `Case ${row.record.slice(0, 12)}` : "No linked case",
          incidentOutcomes[row.outcome],
          ...(row.subsequent
            ? ["Later attempt · " + incidentOutcomes[row.subsequent.outcome]]
            : []),
          decision === "investigate"
            ? "Track this for follow-up. Use the normal approval process for any correction."
            : "Confirm you independently checked the destination. This records your judgment only.",
          "No request will be sent, reversed or retried. Task status and pauses stay unchanged.",
        ].join("\n"),
        buttons: ["Cancel", "Record decision"],
        cancelId: 0,
        defaultId: 0,
        noLink: true,
      });
      if (answer.response !== 1) return false;
      const { binding } = await check();
      await connectorPauseStore().review(
        request,
        userInfo().username,
        binding.evidence,
        binding.lastReview,
        binding.state,
      );
      return true;
    } finally {
      confirming = false;
    }
  });
}
