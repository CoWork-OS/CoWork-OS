import { useEffect, useRef, useState } from "react";
import { ChevronDown, Download, RefreshCw, Timer } from "lucide-react";
import { pilotTools, type PilotRequest, type PilotSnapshot } from "../../shared/pilot-report";
import {
  assumptions,
  attention,
  basis,
  cells,
  columns,
  costSummary,
  decisions,
  initialNotes,
  initialScenario,
  measuredUnitCost,
  notes,
  period,
  pilotMemo,
  caseSummary,
  caseRule,
  project,
  sampleSummary,
  usd,
  type Decision,
  type Sample,
} from "./pilotMemo";
import "./PilotReport.css";

function readSamples(key: string): Sample[] {
  try {
    const list = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(list))
      return list
        .filter(
          (s) =>
            s &&
            Number.isSafeInteger(s.at) &&
            s.at > 0 &&
            s.at <= Date.now() &&
            Number.isSafeInteger(s.seconds) &&
            s.seconds > 0 &&
            s.seconds <= 86400,
        )
        .slice(-200);
  } catch {
    /* Read-only storage still allows timing this session. */
  }
  return [];
}

export function PilotReport({ request }: { request: PilotRequest | null }) {
  const [snapshot, setSnapshot] = useState<PilotSnapshot>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(false);
  if (window.coworkBrowserHost) return null;
  if (!request)
    return (
      <p className="settings-description">
        Select one workspace to see the outcomes and cost of its support case updates.
      </p>
    );
  async function load() {
    if (!request || pending) return;
    setError(false);
    setPending(true);
    try {
      setSnapshot(await window.electronAPI.getPilotReport(request));
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="pilot" aria-label="Case closure pilot">
      <div className="pilot-row">
        <button
          className="pilot-open"
          aria-expanded={open}
          onClick={() => {
            if (!open && !snapshot) void load();
            setOpen(!open);
          }}
        >
          <ChevronDown size={16} />
          Case closure pilot
        </button>
        {open ? (
          <button className="button-secondary" disabled={pending} onClick={() => void load()}>
            <RefreshCw size={13} /> Refresh evidence
          </button>
        ) : (
          <span>Outcomes, cost and decision memo</span>
        )}
      </div>
      <div hidden={!open}>
        {pending && <p role="status">Reading update receipts and model usage…</p>}
        {error && <p role="alert">Could not load current evidence. Refresh to try again.</p>}
        {snapshot && (
          <fieldset disabled={pending || error} hidden={error}>
            <PilotDetails snapshot={snapshot} workspaceId={request.workspaceId} />
          </fieldset>
        )}
      </div>
    </section>
  );
}

function PilotDetails({
  snapshot: s,
  workspaceId,
}: {
  snapshot: PilotSnapshot;
  workspaceId: string;
}) {
  const t = s.totals;
  const [input, setInput] = useState(initialScenario);
  const [fields, setFields] = useState(initialNotes);
  const [decision, setDecision] = useState<Decision>("Hold");
  const key = "cowork.pilot.review.v1." + workspaceId;
  const [samples, setSamples] = useState<Sample[]>(() => readSamples(key));
  const [saved, setSaved] = useState(true);
  const [seconds, setSeconds] = useState("0");
  const start = useRef<number | null>(null);
  const [timing, setTiming] = useState(false);
  useEffect(() => {
    if (!timing) return;
    const interval = setInterval(
      () => setSeconds(String(Math.floor((performance.now() - start.current!) / 1000))),
      250,
    );
    return () => clearInterval(interval);
  }, [timing]);
  const estimate = project(s, input);
  const measured = measuredUnitCost(s);
  function store(next: Sample[]) {
    setSamples(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setSaved(true);
    } catch {
      setSaved(false);
    }
  }
  function toggleTimer() {
    if (start.current === null) {
      start.current = performance.now();
      setSeconds("0");
      setTiming(true);
    } else {
      const duration = Math.max(1, Math.round((performance.now() - start.current) / 1000));
      setTiming(false);
      start.current = null;
      if (duration <= 86400) store([...samples, { at: Date.now(), seconds: duration }].slice(-200));
    }
  }
  function download() {
    const html = pilotMemo(s, input, samples, decision, fields);
    const href = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = href;
    a.download = "closure-pilot-" + new Date(s.generatedAt).toISOString().slice(0, 10) + ".html";
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 30000);
  }
  return (
    <>
      <p>
        {period(s)} · Evidence as of {new Date(s.generatedAt).toLocaleString()}
      </p>
      {t.intents > 0 && (
        <p>
          <strong>{attention(s)}</strong>
        </p>
      )}
      <div className="pilot-metrics">
        <div>
          Qualifying closures<strong>{t.closures}</strong>
        </div>
        <div>
          Model cost per closure<strong>{usd(s.costPerClosure)}</strong>
        </div>
        <div>
          Known model cost
          <strong>{s.calls > s.unpricedCalls ? usd(s.knownCost) : "Unavailable"}</strong>
        </div>
      </div>
      <p>
        {basis(s)}. {caseSummary(t)} {costSummary(s)}.
      </p>
      {t.intents === 0 ? (
        <p>No matching Salesforce, Jira, HubSpot, ServiceNow or Zendesk updates in this window.</p>
      ) : (
        <div className="pilot-table">
          <table>
            <thead>
              <tr>
                <th>Workflow</th>
                {columns.map((label) => (
                  <th key={label}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.workflows.map((row) => (
                <tr key={row.tool}>
                  <th scope="row">{pilotTools[row.tool]}</th>
                  {cells(row).map((count, i) => (
                    <td key={columns[i]}>{count}</td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                {cells(t).map((count, i) => (
                  <td key={columns[i]}>{count}</td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p>
        Manual decisions include {t.manualObserved} observed and {t.manualNotApplied} not applied.
        Failed includes cancellations. {caseRule}
      </p>
      <p>
        Spend includes all recorded model calls in this window for these tasks, including retries.
        Missing prices or call data make the subtotal a lower bound.
      </p>
      <h3>Review time</h3>
      <div className="pilot-row">
        <span>{sampleSummary(samples)}</span>
        <button className="button-secondary" onClick={toggleTimer}>
          <Timer size={14} />
          {timing ? "Record review · " + seconds + "s" : "Start review timer"}
        </button>
        {!!samples.length && !timing && (
          <>
            <button
              className="button-secondary"
              onClick={() =>
                setInput({
                  ...input,
                  review: (
                    samples.reduce((n, x) => n + x.seconds, 0) /
                    samples.length /
                    60
                  ).toFixed(2),
                })
              }
            >
              Use average
            </button>
            <button className="button-secondary" onClick={() => store(samples.slice(0, -1))}>
              Remove last
            </button>
          </>
        )}
      </div>
      <p>
        {saved
          ? "Last 200 timings saved locally per workspace, independent of the selected dates."
          : "Local storage unavailable. New timings apply to this session only."}
      </p>
      <h3>Monthly scenario · USD</h3>
      <p>
        Count each new case once. Include all retry reviews in the minutes per case and setup and
        incident allowances in other costs.
      </p>
      <div className="pilot-grid">
        {Object.entries(assumptions).map(([field, label]) => (
          <label key={field}>
            {label}
            <input
              type="number"
              step={field === "volume" ? 1 : "any"}
              min={field === "volume" ? 1 : 0}
              max={field === "rate" ? 100 : 1e9}
              value={input[field as keyof typeof assumptions]}
              onChange={(e) => setInput({ ...input, [field]: e.target.value })}
            />
          </label>
        ))}
        <label>
          Model cost per case ($)
          <input
            type="number"
            min={0}
            step="any"
            placeholder={measured === null ? "Enter assumption" : usd(measured)}
            value={input.model}
            onChange={(e) => setInput({ ...input, model: e.target.value })}
          />
        </label>
      </div>
      <p>
        {input.model.trim()
          ? "Model cost uses your assumption."
          : measured === null
            ? "Recorded cost per case is unavailable. Enter an explicit model cost to project value."
            : "Model cost divides all recorded spend, including retries, by first-seen cases unless overridden."}
      </p>
      {estimate ? (
        <div className="pilot-metrics">
          <div>
            Modeled capacity after costs<strong>{usd(estimate.net)}</strong>
          </div>
          <div>
            One extra review minute<strong>{usd(estimate.extraMinute)}</strong>
          </div>
          <div>
            Monthly reduction<strong>{usd(estimate.delta)}</strong>
          </div>
        </div>
      ) : (
        <p>
          Complete the scenario to estimate capacity. Enter a positive whole volume, a percentage up
          to 100 and nonnegative costs and times.
        </p>
      )}
      <h3>Decision memo</h3>
      <p>
        Expansion requires representative observations and a tested emergency pause. This
        recommendation changes no permissions. Use role names and omit customer details. Draft
        fields reset when leaving this period or workspace.
      </p>
      <div className="pilot-grid pilot-notes">
        <label>
          Recommendation
          <select value={decision} onChange={(e) => setDecision(e.target.value as Decision)}>
            {decisions.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </label>
        {Object.entries(notes).map(([field, label]) => (
          <label key={field}>
            {label}
            <input
              maxLength={140}
              value={fields[field as keyof typeof notes]}
              onChange={(e) => setFields({ ...fields, [field]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <div className="pilot-row">
        <button
          className="button-primary"
          disabled={timing || Object.values(fields).some((v) => !v.trim())}
          onClick={download}
        >
          <Download size={14} />
          Export decision memo
        </button>
        <span>Complete all decision fields to download a printable HTML page.</span>
      </div>
    </>
  );
}
