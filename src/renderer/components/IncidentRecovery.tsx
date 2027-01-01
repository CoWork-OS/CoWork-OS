import { triggerLabels } from "../../shared/connector-pause";
import { formatCount } from "../utils/plural";
import { IncidentCoverage } from "./IncidentCoverage";
import { useState } from "react";
import {
  incidentDecisions,
  incidentRecords,
  incidentOutstanding,
  recordPending,
  incidentOutcomes,
  type IncidentDecision,
  type IncidentEntry,
  type IncidentReport,
} from "../../shared/incident-recovery";

const stateLabels = {
  in_flight: "In flight",
  unknown: "Delivery uncertain",
  returned: "Reply received",
  observed: "Observed",
  not_applied: "Not applied",
};
const time = (at: number) => new Date(at).toLocaleString();
type Page = { revision?: number; after?: number };

export function IncidentRecovery({
  workspaceId,
  pauseKey,
  name,
  onOpenTask,
}: {
  workspaceId: string;
  pauseKey: string;
  name: (id?: string) => string;
  onOpenTask?: (id: string) => void;
}) {
  const [report, setReport] = useState<IncidentReport | null>();
  const [pages, setPages] = useState<Page[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pendingOnly, setPending] = useState(false);
  const [record, setRecord] = useState("");
  const [role, setRole] = useState("");
  const [selectedTask, setTask] = useState("");
  const [open, setOpen] = useState(false);
  const current = pages.at(-1) ?? {};
  async function load(
    stack: Page[],
    review?: { row: IncidentEntry; decision: IncidentDecision; target?: string },
  ) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (review && report) {
        await window.electronAPI.reviewIncidentCall({
          workspaceId,
          revision: report.incident.revision,
          member: review.row.member,
          version: review.row.version,
          decision: review.decision,
          record: review.target,
        });
      }
      const next = await window.electronAPI.getIncidentReport({ workspaceId, ...stack.at(-1) });
      setReport(next);
      if (next) {
        setPages([...stack.slice(0, -1), { ...stack.at(-1), revision: next.incident.revision }]);
      } else setPages([]);
      if (stack !== pages) {
        setTask("");
        setRole("");
        setRecord("");
        setPending(false);
      }
    } catch {
      setError("Could not confirm the latest incident state. Refresh before making a decision.");
    } finally {
      setBusy(false);
    }
  }
  const rows = report?.entries ?? [];
  const cases = new Set(rows.flatMap(incidentRecords));
  const tasks = new Map(rows.flatMap((r) => (r.taskId ? [[r.taskId, r.agent] as const] : [])));
  const roles = new Set(rows.flatMap((r) => (r.agent ? [r.agent] : [])));
  const pending = rows.filter((r) => r.pending).length;
  const visible = rows.filter(
    (r) =>
      (!pendingOnly || r.pending) &&
      (!record || incidentRecords(r).includes(record)) &&
      (!role || r.agent === role) &&
      (!selectedTask || r.taskId === selectedTask),
  );
  const cards = visible.flatMap<{ row: IncidentEntry; target?: string }>((row) =>
    row.affected?.length
      ? row.affected
          .filter(
            (item) =>
              (!record || item.record === record) &&
              (!pendingOnly || recordPending(row, item.record)),
          )
          .map((item) => ({
            target: item.record,
            row: {
              ...row,
              record: item.record,
              subsequent: item.subsequent,
              pending: recordPending(row, item.record),
              reviews: row.reviews.filter((r) => r.record === item.record),
            },
          }))
      : [{ row, target: undefined }],
  );
  const incident = report?.incident;
  return (
    <section className="incident-review" aria-label="Incident recovery" aria-busy={busy}>
      <IncidentCoverage
        workspaceId={workspaceId}
        pauseKey={pauseKey}
        busy={busy}
        onReview={(revision) => {
          setReport(undefined);
          setPages([{ revision }]);
          setOpen(true);
          void load([{ revision }]);
        }}
      />

      <div className="connector-pause-row">
        <button
          className="button-secondary"
          disabled={busy}
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
            if (!open) void load([{}]);
          }}
        >
          {open ? "Hide incident review" : "Review incidents"}
        </button>
        {open && (
          <>
            <button className="button-secondary" disabled={busy} onClick={() => void load(pages)}>
              Refresh incident
            </button>
            <button className="button-secondary" disabled={busy} onClick={() => void load([{}])}>
              Latest pause
            </button>
          </>
        )}
      </div>
      {open && (
        <>
          {error && <p role="alert">{error}</p>}
          {busy && <p role="status">Checking incident history…</p>}
          {report === null && !busy && (
            <p>
              No captured incidents in this workspace. History begins with the first pause after
              this update.
            </p>
          )}
          {incident && report && (
            <>
              <div>
                <strong>
                  Incident #{incident.revision} · {name(incident.serverId)}
                </strong>
                <p>
                  Paused by {incident.actor} at {time(incident.at)} ·{" "}
                  {incident.reason.replaceAll("_", " ")}
                </p>
                <p>
                  {incident.trigger && (
                    <>
                      <b>Automatic pause</b> · {triggerLabels[incident.trigger.kind]}{" "}
                      {incident.trigger.tool} · Call #{incident.trigger.member} · Checked{" "}
                      {time(incident.trigger.checkedAt)}
                      <br />
                    </>
                  )}
                  {report.ended
                    ? `${report.ended.paused ? "Pause replaced" : "Scope resumed"} by ${report.ended.actor} at ${time(report.ended.at)}`
                    : "Pause active at last refresh"}
                </p>
              </div>
              <p>
                Calls since {time(report.since)} plus earlier outstanding calls in this scope. A
                dispatch can affect zero or multiple records. Open the source task to inspect the
                target.
              </p>
              <div className="incident-counts">
                <strong>{formatCount(report.total, "call")}</strong>
                <span>{formatCount(tasks.size, "task")}</span>
                <span>{formatCount(roles.size, "agent role")}</span>
                <span>{formatCount(cases.size, "linked case")}</span>
                <span>
                  {rows.filter((row) => !incidentRecords(row).length).length} calls without case
                  links
                </span>
                <strong>{pending} awaiting review</strong>
              </div>
              {report.total > rows.length && (
                <p>
                  Showing {rows.length} calls. All counts except total calls and all filters apply
                  to this page.
                </p>
              )}
              <div className="connector-pause-row">
                <select
                  aria-label="Filter by agent role"
                  value={role}
                  onChange={(e) => {
                    setRole(e.target.value);
                    setTask("");
                  }}
                >
                  <option value="">All agent roles</option>
                  {[...roles].map((label) => (
                    <option key={label} value={label}>
                      {label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter by agent task"
                  value={selectedTask}
                  onChange={(e) => setTask(e.target.value)}
                >
                  <option value="">All agent tasks</option>
                  {[...tasks]
                    .filter(([, label]) => !role || role === label)
                    .map(([id, agent]) => (
                      <option key={id} value={id}>
                        {agent} · {id.slice(0, 8)}
                      </option>
                    ))}
                </select>
                <select
                  aria-label="Filter by linked case"
                  value={record}
                  onChange={(e) => setRecord(e.target.value)}
                >
                  <option value="">All cases and unlinked calls</option>
                  {[...cases].map((id) => (
                    <option key={id} value={id}>
                      Case {id.slice(0, 12)}
                    </option>
                  ))}
                </select>
                <label>
                  <input
                    type="checkbox"
                    checked={pendingOnly}
                    onChange={(e) => setPending(e.target.checked)}
                  />{" "}
                  Awaiting review only
                </label>
              </div>
              <p>
                Case references are local. Agent labels reflect the current task role. A reply alone
                cannot verify a change. Decisions below record manual checks. They never replay a
                write, resolve a task or resume agents.
              </p>
              <div className="incident-list">
                {!cards.length && <p>No calls to show.</p>}
                {cards.map(({ row, target }) => {
                  const latest = row.reviews.at(-1);
                  const last =
                    latest?.current || latest?.decision === "investigate"
                      ? latest.decision
                      : undefined;
                  const outstanding = incidentOutstanding(row, target);
                  const { position, contradiction } =
                    row.affected?.find((item) => item.record === target) ?? {};
                  const decision = (value: IncidentDecision) => (
                    <button
                      type="button"
                      className="button-secondary"
                      disabled={busy || !!error}
                      onClick={() => void load(pages, { row, decision: value, target })}
                    >
                      {incidentDecisions[value]}
                    </button>
                  );
                  return (
                    <article key={row.member + "-" + target} className="incident-entry">
                      {incident.trigger?.member === row.member &&
                        (!row.affected?.length || contradiction) && (
                          <strong>Triggered this pause</strong>
                        )}
                      <strong>
                        #{row.member} · {name(row.serverId)} · {row.tool}
                      </strong>
                      <p>
                        {row.taskId
                          ? `${row.agent} · Task ${row.taskId.slice(0, 8)}`
                          : "No linked task"}{" "}
                        ·{" "}
                        {row.record
                          ? "Case " + row.record.slice(0, 12)
                          : row.affected?.length
                            ? row.affected.length + " affected records"
                            : "No linked case"}
                      </p>
                      <p>
                        {time(row.started)} · {stateLabels[row.atPause]} at pause
                        {row.state !== row.atPause ? " → " + stateLabels[row.state] : ""}
                      </p>
                      <strong>
                        {contradiction
                          ? triggerLabels[contradiction]
                          : row.audit === "confirmed" && row.outcome === "unverified"
                            ? "Record changes confirmed"
                            : incidentOutcomes[row.outcome]}{" "}
                        · {row.pending ? "Awaiting review" : "Reviewed"}
                      </strong>
                      {row.audit && (
                        <p>
                          {
                            {
                              confirmed: "Destination confirmed the records changed",
                              waiting: "Awaiting a signed destination receipt",
                              invalid: "Invalid destination receipt. Check the original system.",
                              conflict: "Conflicting signed receipts. Record attribution withheld.",
                            }[row.audit]
                          }
                          {row.committedAt && " · " + time(row.committedAt)}
                        </p>
                      )}
                      {row.receiptId && position && (
                        <p>
                          Destination receipt <code>{row.receiptId}</code> · Entry {position}
                        </p>
                      )}
                      {row.affected && row.affected.length > 1 && (
                        <p>
                          This call changed {row.affected.length} records. Review each separately.
                        </p>
                      )}
                      {row.finishedAt && <p>Attempt finished {time(row.finishedAt)}</p>}
                      {row.contradictedBeforeReview && (
                        <p>
                          The original update had contradictory evidence before task reconciliation.
                        </p>
                      )}
                      {row.subsequent && (
                        <p>
                          {row.subsequent.unresolved
                            ? "Outstanding attempt"
                            : "Latest attempt after pause"}{" "}
                          · {time(row.subsequent.at)} · {incidentOutcomes[row.subsequent.outcome]}{" "}
                          {onOpenTask && (
                            <button
                              className="button-secondary"
                              onClick={() => onOpenTask(row.subsequent!.taskId)}
                            >
                              Open later task
                            </button>
                          )}
                        </p>
                      )}
                      {row.reviews.map((r, index) => (
                        <p key={index}>
                          {incidentDecisions[r.decision]} · {r.actor} · {time(r.at)}
                        </p>
                      ))}
                      {latest && !latest.current && (
                        <p>Evidence changed since review. Check again.</p>
                      )}
                      {outstanding && (
                        <p>
                          Wait for the call to finish or reconcile outstanding tasks before
                          recording a final decision.
                        </p>
                      )}
                      <div className="connector-pause-row">
                        {row.taskId && onOpenTask && (
                          <button
                            className="button-secondary"
                            onClick={() => onOpenTask(row.taskId!)}
                          >
                            Open task
                          </button>
                        )}
                        {last !== "investigate" && decision("investigate")}
                        {!outstanding && last === "investigate" && decision("corrected")}
                        {!outstanding &&
                          last !== "no_change" &&
                          last !== "corrected" &&
                          decision("no_change")}
                      </div>
                    </article>
                  );
                })}
              </div>
              <div className="connector-pause-row">
                {pages.length > 1 && (
                  <button
                    className="button-secondary"
                    disabled={busy}
                    onClick={() => void load(pages.slice(0, -1))}
                  >
                    Back
                  </button>
                )}
                {report.next && (
                  <button
                    className="button-secondary"
                    disabled={busy}
                    onClick={() => void load([...pages, { ...current, after: report.next }])}
                  >
                    More calls
                  </button>
                )}
                {report.previous && (
                  <button
                    className="button-secondary"
                    disabled={busy}
                    onClick={() => void load([...pages, { revision: report.previous }])}
                  >
                    Earlier pause
                  </button>
                )}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
