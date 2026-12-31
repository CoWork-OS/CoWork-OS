import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Maximize2, Minimize2, ShieldAlert, X } from "lucide-react";
import {
  SEVERITY_LABEL,
  TRIAGE_LABEL,
  buildFindingFixRequest,
  buildFindingValidationRequest,
  compareFindings,
  findingBucket,
  formatFindingLocation,
  triageDecisionFor,
  type FindingBucket,
  type SecurityFinding,
  type SecurityFindingsReport,
  type TriageDecision,
  type TriageStatus,
} from "../../../shared/security-findings";
import { hasHostMethod } from "../../host/browser-capabilities";
import "../artifact-viewers.css";
import "./security-findings.css";

type ViewerMode = "sidebar" | "fullscreen";

export interface SecurityFindingsViewerProps {
  filePath: string;
  workspacePath: string;
  mode: ViewerMode;
  onClose: () => void;
  onFullscreen: () => void;
  onExitFullscreen: () => void;
  onSendMessage?: (message: string) => Promise<void | boolean>;
  refreshKey?: string | number | null;
}

const BUCKET_LABEL: Record<FindingBucket, string> = {
  open: "To do",
  done: "Done",
  rejected: "Ruled out",
};

function badgeFor(finding: SecurityFinding): { label: string; tone: string } {
  if (finding.verdict === "needs_validation") return { label: "Unconfirmed", tone: "unconfirmed" };
  if (finding.verdict === "rejected") return { label: "Ruled out", tone: "rejected" };
  const severity = finding.severity ?? "informational";
  return { label: SEVERITY_LABEL[severity], tone: severity };
}

function describeRun(report: SecurityFindingsReport): string {
  const run = report.run;
  const parts: string[] = [];
  if (run?.depth) parts.push(`${run.depth[0].toUpperCase()}${run.depth.slice(1)} audit`);
  if (run?.status === "complete") parts.push("complete");
  else if (run?.status === "incomplete") parts.push("incomplete");
  else if (run?.status === "in_progress") parts.push("still running");
  if (run?.commit)
    parts.push(`commit ${run.commit.slice(0, 9)}${run.dirty ? " (with changes)" : ""}`);
  return parts.join(" · ");
}

function FindingDetails({ finding }: { finding: SecurityFinding }) {
  return (
    <dl className="security-finding-details">
      {finding.attacker && (
        <>
          <dt>Attacker</dt>
          <dd>{finding.attacker}</dd>
        </>
      )}
      {finding.impact && (
        <>
          <dt>Impact</dt>
          <dd>{finding.impact}</dd>
        </>
      )}
      {finding.trace && (
        <>
          <dt>How it happens</dt>
          <dd>
            <ol className="security-finding-trace">
              {finding.trace.entry && <li>{finding.trace.entry}</li>}
              {finding.trace.steps.map((step, index) => (
                <li key={index}>{step}</li>
              ))}
              {finding.trace.sink && <li>{finding.trace.sink}</li>}
            </ol>
          </dd>
        </>
      )}
      {finding.preconditions.length > 0 && (
        <>
          <dt>Only when</dt>
          <dd>
            <ul>
              {finding.preconditions.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          </dd>
        </>
      )}
      {finding.fix && (
        <>
          <dt>Suggested fix</dt>
          <dd>{finding.fix.summary}</dd>
        </>
      )}
      {finding.blockers.length > 0 && (
        <>
          <dt>Couldn't confirm because</dt>
          <dd>
            <ul>
              {finding.blockers.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          </dd>
        </>
      )}
      {finding.validationPlan.length > 0 && (
        <>
          <dt>To settle it</dt>
          <dd>
            <ul>
              {finding.validationPlan.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          </dd>
        </>
      )}
      {finding.reason && (
        <>
          <dt>Why it was ruled out</dt>
          <dd>{finding.reason}</dd>
        </>
      )}
      {finding.evidence.length > 0 && (
        <>
          <dt>Evidence</dt>
          <dd>
            <ul>
              {finding.evidence.map((item, index) => (
                <li key={index}>
                  {item.ref && <code>{item.ref}</code>} {item.note}
                </li>
              ))}
            </ul>
          </dd>
        </>
      )}
    </dl>
  );
}

interface FindingRowProps {
  finding: SecurityFinding;
  decision?: TriageDecision;
  expanded: boolean;
  busy: boolean;
  canSend: boolean;
  canTriage: boolean;
  onToggle: () => void;
  onFix: () => void;
  onValidate: () => void;
  onDecide: (status: TriageStatus | "open") => void;
}

export function FindingRow({
  finding,
  decision,
  expanded,
  busy,
  canSend,
  canTriage,
  onToggle,
  onFix,
  onValidate,
  onDecide,
}: FindingRowProps) {
  const badge = badgeFor(finding);
  const bucket = findingBucket(finding, decision);
  return (
    <li className={`security-finding${expanded ? " is-expanded" : ""}`}>
      <button
        type="button"
        className="security-finding-summary"
        aria-expanded={expanded}
        onClick={onToggle}
      >
        {expanded ? (
          <ChevronDown size={14} aria-hidden="true" />
        ) : (
          <ChevronRight size={14} aria-hidden="true" />
        )}
        <span className={`security-finding-badge tone-${badge.tone}`}>{badge.label}</span>
        <span className="security-finding-title">{finding.title}</span>
        {decision && (
          <span className="security-finding-decision">{TRIAGE_LABEL[decision.status]}</span>
        )}
      </button>
      <div className="security-finding-location" title={formatFindingLocation(finding)}>
        {formatFindingLocation(finding)}
      </div>
      {expanded && (
        <div className="security-finding-body">
          <FindingDetails finding={finding} />
          {bucket !== "rejected" && (
            <div className="security-finding-actions">
              {bucket === "open" ? (
                <>
                  {canSend && finding.verdict === "confirmed" && (
                    <button
                      type="button"
                      className="security-finding-primary"
                      onClick={onFix}
                      disabled={busy}
                    >
                      {decision?.status === "fix_requested" ? "Ask to fix again" : "Fix it"}
                    </button>
                  )}
                  {canSend && finding.verdict === "needs_validation" && (
                    <button
                      type="button"
                      className="security-finding-primary"
                      onClick={onValidate}
                      disabled={busy}
                    >
                      Check if it's real
                    </button>
                  )}
                  {canTriage && (
                    <>
                      {finding.verdict === "confirmed" && (
                        <button type="button" onClick={() => onDecide("fixed")} disabled={busy}>
                          Mark fixed
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDecide("accepted_risk")}
                        disabled={busy}
                      >
                        Accept risk
                      </button>
                      <button
                        type="button"
                        onClick={() => onDecide("false_positive")}
                        disabled={busy}
                      >
                        Not a problem
                      </button>
                    </>
                  )}
                </>
              ) : (
                canTriage && (
                  <button type="button" onClick={() => onDecide("open")} disabled={busy}>
                    Reopen
                  </button>
                )
              )}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * The side-panel workbench for a security audit's findings.json: what the audit found, sorted
 * by severity, with the person's decisions (kept in triage.json beside it) and a one-click
 * request to the task to fix or check a finding.
 */
export function SecurityFindingsViewer({
  filePath,
  workspacePath,
  mode,
  onClose,
  onFullscreen,
  onExitFullscreen,
  onSendMessage,
  refreshKey,
}: SecurityFindingsViewerProps) {
  const [report, setReport] = useState<SecurityFindingsReport | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [bucket, setBucket] = useState<FindingBucket>("open");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [reloadToken, setReloadToken] = useState(0);
  const canLoad = hasHostMethod("loadSecurityFindings");
  const canTriage = hasHostMethod("setSecurityFindingTriage");

  useEffect(() => {
    if (!canLoad) {
      setLoading(false);
      setError("Security findings can't be opened here.");
      return;
    }
    let cancelled = false;
    setLoading(true);
    void window.electronAPI
      .loadSecurityFindings({ filePath, workspacePath })
      .then((result) => {
        if (cancelled) return;
        if (result.success) {
          setReport(result.data);
          setError("");
        } else {
          setReport(null);
          setError(result.error);
        }
      })
      .catch(() => {
        if (!cancelled) setError("Could not read the findings.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canLoad, filePath, refreshKey, reloadToken, workspacePath]);

  useEffect(() => {
    setExpanded(null);
    setStatus("");
    setBucket("open");
  }, [filePath]);

  const sorted = useMemo(
    () => (report ? [...report.findings].sort(compareFindings) : []),
    [report],
  );
  const counts = useMemo(() => {
    const result: Record<FindingBucket, number> = { open: 0, done: 0, rejected: 0 };
    for (const finding of sorted) {
      result[
        findingBucket(
          finding,
          report ? triageDecisionFor(report.triage, finding.fingerprint) : undefined,
        )
      ] += 1;
    }
    return result;
  }, [report, sorted]);
  const shown = sorted.filter(
    (finding) =>
      findingBucket(
        finding,
        report ? triageDecisionFor(report.triage, finding.fingerprint) : undefined,
      ) === bucket,
  );

  const decide = useCallback(
    async (finding: SecurityFinding, decision: TriageStatus | "open", keepStatus = false) => {
      setBusy(true);
      if (!keepStatus) setStatus("");
      try {
        const result = await window.electronAPI.setSecurityFindingTriage({
          filePath,
          workspacePath,
          fingerprint: finding.fingerprint,
          status: decision,
        });
        if (!result.success) {
          setStatus(result.error);
          return false;
        }
        setReport((current) => (current ? { ...current, triage: result.triage } : current));
        return true;
      } catch {
        setStatus("Could not save the decision.");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [filePath, workspacePath],
  );

  const send = useCallback(
    async (finding: SecurityFinding, kind: "fix" | "validate") => {
      if (!onSendMessage || !report) return;
      setBusy(true);
      setStatus("");
      try {
        const message =
          kind === "fix"
            ? buildFindingFixRequest(finding, report.relativePath)
            : buildFindingValidationRequest(finding, report.relativePath);
        const accepted = await onSendMessage(message);
        if (accepted === false) {
          setStatus("Could not send the request. Try again.");
          return;
        }
        setStatus(
          kind === "fix"
            ? "Asked the agent to fix it in this session."
            : "Asked the agent to check it in this session.",
        );
      } catch {
        setStatus("Could not send the request. Try again.");
        return;
      } finally {
        setBusy(false);
      }
      if (kind === "fix" && canTriage) await decide(finding, "fix_requested", true);
    },
    [canTriage, decide, onSendMessage, report],
  );

  const fullscreenLabel = mode === "fullscreen" ? "Exit full screen" : "Full screen";
  const runLine = report ? describeRun(report) : "";

  return (
    <section
      className={`web-artifact-viewer web-artifact-viewer-${mode} security-findings-viewer`}
      aria-label="Security findings"
    >
      <div className="web-artifact-viewer-tabbar">
        <div className="web-artifact-viewer-tab">
          <ShieldAlert size={16} aria-hidden="true" />
          <span className="web-artifact-viewer-tab-title">Security findings</span>
        </div>
        <button
          type="button"
          className="web-artifact-viewer-header-fullscreen"
          onClick={mode === "fullscreen" ? onExitFullscreen : onFullscreen}
          title={fullscreenLabel}
          aria-label={fullscreenLabel}
        >
          {mode === "fullscreen" ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
        <button
          type="button"
          className="web-artifact-viewer-close"
          onClick={onClose}
          title="Close findings"
          aria-label="Close findings"
        >
          <X size={17} />
        </button>
      </div>

      <div className="security-findings-body">
        {loading && !report ? (
          <p className="security-findings-state">Loading findings…</p>
        ) : error ? (
          <div className="security-findings-state">
            <p role="alert">{error}</p>
            <button type="button" onClick={() => setReloadToken((token) => token + 1)}>
              Try again
            </button>
          </div>
        ) : report ? (
          <>
            <header className="security-findings-header">
              {runLine && <p className="security-findings-run">{runLine}</p>}
              {report.run?.incompleteReason && (
                <p className="security-findings-warning">
                  The audit stopped early: {report.run.incompleteReason}
                </p>
              )}
              {report.skipped > 0 && (
                <p className="security-findings-warning">
                  {report.skipped === 1
                    ? "1 record in the file couldn't be read."
                    : `${report.skipped} records in the file couldn't be read.`}
                </p>
              )}
              <div className="security-findings-tabs" role="tablist" aria-label="Show">
                {(["open", "done", "rejected"] as FindingBucket[]).map((value) => (
                  <button
                    key={value}
                    type="button"
                    role="tab"
                    aria-selected={bucket === value}
                    className={bucket === value ? "is-active" : ""}
                    onClick={() => setBucket(value)}
                  >
                    {BUCKET_LABEL[value]} <span>{counts[value]}</span>
                  </button>
                ))}
              </div>
            </header>
            {status && (
              <p className="security-findings-status" role="status">
                {status}
              </p>
            )}
            {shown.length === 0 ? (
              <p className="security-findings-state">
                {bucket === "open"
                  ? sorted.length === 0
                    ? "The audit recorded no findings."
                    : "Nothing left to do."
                  : bucket === "done"
                    ? "No decisions yet."
                    : "The audit ruled nothing out."}
              </p>
            ) : (
              <ul className="security-findings-list">
                {shown.map((finding) => (
                  <FindingRow
                    key={finding.fingerprint}
                    finding={finding}
                    decision={triageDecisionFor(report.triage, finding.fingerprint)}
                    expanded={expanded === finding.fingerprint}
                    busy={busy}
                    canSend={Boolean(onSendMessage)}
                    canTriage={canTriage}
                    onToggle={() =>
                      setExpanded((current) =>
                        current === finding.fingerprint ? null : finding.fingerprint,
                      )
                    }
                    onFix={() => void send(finding, "fix")}
                    onValidate={() => void send(finding, "validate")}
                    onDecide={(decision) => void decide(finding, decision)}
                  />
                ))}
              </ul>
            )}
            <p className="security-findings-footnote">
              Your decisions are kept by CoWork OS. A copy is saved as triage.json next to the
              findings for the next audit of this project, which notes them in its report.
            </p>
          </>
        ) : null}
      </div>
    </section>
  );
}
