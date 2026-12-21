import { pilotTools, type PilotCounts, type PilotSnapshot } from "../../shared/pilot-report";

export const assumptions = {
  volume: "New cases per month",
  rate: "Qualifying closures (%)",
  saved: "Minutes saved per closure",
  review: "Total review minutes per case",
  wage: "Loaded hourly cost ($)",
  other: "Other monthly costs ($)",
};
export type Scenario = Record<keyof typeof assumptions, string> & { model: string };
export const initialScenario: Scenario = {
  volume: "",
  rate: "",
  saved: "",
  review: "",
  wage: "",
  other: "",
  model: "",
};
export const decisions = ["Hold", "Draft only", "Supervised pilot"] as const;
export type Decision = (typeof decisions)[number];
export const notes = {
  scope: "Pilot scope",
  owner: "Who can stop the pilot?",
  trigger: "Stop immediately if",
  objection: "Strongest unresolved objection",
  evidence: "Evidence and observation period needed to expand",
};
export type Notes = Record<keyof typeof notes, string>;
export const initialNotes: Notes = {
  scope: "",
  owner: "",
  trigger: "",
  objection: "",
  evidence: "",
};
export type Sample = { seconds: number; at: number };

export function usd(value: number | null) {
  if (value === null) return "Unavailable";
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value !== 0 && Math.abs(value) < 1 ? 6 : 2,
  });
}
export function measuredUnitCost(s: PilotSnapshot) {
  const firstSeen = s.totals.cases - s.totals.returning;
  return firstSeen > 0 &&
    !s.totals.unlinked &&
    !s.tasksWithoutCalls &&
    !s.unpricedCalls &&
    s.calls > 0
    ? s.knownCost / firstSeen
    : null;
}
export function project(s: PilotSnapshot, input: Scenario) {
  const numbers = [input.volume, input.rate, input.saved, input.review, input.wage, input.other];
  const model = input.model.trim() ? Number(input.model) : measuredUnitCost(s);
  if (numbers.some((v) => !v.trim()) || model === null) return null;
  const [volume, rate, saved, review, wage, other] = numbers.map(Number);
  if (
    ![volume, rate, saved, review, wage, other, model].every(
      (n) => Number.isFinite(n) && n >= 0 && n <= 1e9,
    ) ||
    !Number.isInteger(volume) ||
    !volume ||
    rate > 100
  )
    return null;
  const modelSpend = volume * model;
  const laborValue = (volume * ((rate / 100) * saved - review) * wage) / 60;
  const net = laborValue - modelSpend - other;
  const delta = (volume * wage) / 60;
  return { model, modelSpend, laborValue, net, extraMinute: net - delta, delta };
}

export const columns = [
  "Cases",
  "Fields only",
  "Closures",
  "Repeat",
  "Blocked",
  "Mismatch",
  "Unknown",
  "Manual",
  "Failed",
];
export function cells(row: PilotCounts) {
  return [
    row.cases,
    row.confirmed,
    row.closures,
    row.repeatVerified,
    row.blocked,
    row.mismatched,
    row.unknown,
    row.manualObserved + row.manualNotApplied,
    row.failed,
  ];
}
export function sampleSummary(samples: Sample[]) {
  if (!samples.length) return "No timed reviews";
  const mean = samples.reduce((sum, s) => sum + s.seconds, 0) / samples.length;
  return `${(mean / 60).toFixed(2)} min average · n = ${samples.length} · last recorded ${new Date(samples[samples.length - 1].at).toLocaleDateString()}`;
}
export function costSummary(s: PilotSnapshot) {
  return `${s.calls} model calls including ${s.failedCalls} failed · ${s.unpricedCalls} unpriced · ${s.tasksWithoutCalls} tasks without call data`;
}
export function attention(s: PilotSnapshot) {
  const { mismatched, unknown, intents, closures } = s.totals;
  if (!intents) return "No update evidence in this window.";
  if (s.totals.unlinked)
    return "Some updates lack a reliable case identity. Review coverage before expanding.";
  if (mismatched || unknown)
    return "Review mismatches and unresolved updates before expanding the pilot.";
  if (!closures) return "No new qualifying closure in this window.";
  return "Check sample coverage and the emergency pause before expanding.";
}
export function caseSummary(t: PilotCounts) {
  return `${t.attempts} attempts across ${t.intents} logical updates. ${t.cases} distinct cases including ${t.returning} seen before this window. ${t.unlinked} unlinked updates excluded from outcomes.`;
}
export const caseRule =
  "Latest attempt per linked case. Closures require both field and business checks. Repeat shows successes already verified in earlier retained history.";
export function basis(s: PilotSnapshot) {
  return `${s.taskCount} tasks · ${s.contractVerified} verified by outcome contract · ${s.statusOnly} by task status alone`;
}
export function period(s: PilotSnapshot) {
  return [s.startMs, s.endMs].map((t) => new Date(t).toLocaleString()).join(" – ");
}
function escapeText(value: string) {
  return value
    .replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// Standalone, printable and offline. No task, customer, workspace or operator identifiers.
export function pilotMemo(
  s: PilotSnapshot,
  input: Scenario,
  samples: Sample[],
  decision: Decision,
  fields: Notes,
) {
  const t = s.totals;
  const estimate = project(s, input);
  const tableRow = (label: string, row: PilotCounts) =>
    `<tr><th>${label}</th>${cells(row)
      .map((n) => `<td>${n}</td>`)
      .join("")}</tr>`;
  const narrative = Object.entries(notes)
    .map(
      ([key, title]) =>
        `<dt>${title}</dt><dd>${escapeText(fields[key as keyof Notes].trim().slice(0, 140)) || "Unspecified"}</dd>`,
    )
    .join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <title>CoWork OS · Closure pilot</title>
  <style>
  @page{size:A4;margin:13mm}body{max-width:740px;margin:32px auto;padding:0 12px;color:#192e3c;font:14px/1.45 system-ui,sans-serif}
  header{border-top:4px solid #176a63;padding-top:12px;color:#176a63;font-weight:650;letter-spacing:.08em}
  h1{font-size:27px;margin:6px 0}h2{font-size:16px;margin:18px 0 6px}p{margin:5px 0}small{color:#485866}
  table{width:100%;font-size:12px;border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{text-align:right;border-bottom:1px solid #ccd7db;padding:6px 2px}th:first-child{text-align:left}
  tr:last-child{font-weight:bold}dl{display:grid;grid-template-columns:30% 1fr;gap:6px 14px}dt{font-weight:600}dd{margin:0;overflow-wrap:anywhere}
  @media print{body{margin:0;padding:0;font-size:9.5pt}table{font-size:8pt}h1{font-size:19pt}h2{font-size:12pt}th,td{padding:4px 2px}}
  </style><body><header>COWORK OS · CASE CLOSURE PILOT</header>
  <h1>Recommendation — ${escapeText(decision)}</h1>
  <small>${period(s)} · Snapshot ${new Date(s.generatedAt).toISOString()}</small>
  <h2>Observed outcomes in one workspace</h2>
  <p><b>${attention(s)}</b></p>
  <p>${basis(s)}. ${caseSummary(t)}</p>
  <table><tr><th>Workflow</th>${columns.map((c) => `<th>${c}</th>`).join("")}</tr>
  ${s.workflows.map((row) => tableRow(pilotTools[row.tool], row)).join("")}${tableRow("Total", t)}</table>
  <p>Manual decisions include ${t.manualObserved} observed and ${t.manualNotApplied} not applied. Failed includes cancellations. ${caseRule}</p>
  <h2>Model cost per qualifying closure · ${usd(s.costPerClosure)}</h2>
  <p>${costSummary(s)}. Known subtotal ${s.calls > s.unpricedCalls ? usd(s.knownCost) : "unavailable"}. Includes all recorded calls in the window for these tasks, including retries.</p>
  <p>Review observations · ${sampleSummary(samples)}. Timings are recorded separately from the activity window.</p>
  <h2>Modeled monthly capacity value · ${usd(estimate?.net ?? null)}</h2>
  ${
    estimate
      ? `<p>One extra review minute per case gives <b>${usd(estimate.extraMinute)}</b>, a reduction of ${usd(estimate.delta)}.</p>
  <p>Assumptions · ${Number(input.volume)} new cases, ${Number(input.rate)}% qualifying, ${Number(input.saved)} min saved per closure, ${Number(input.review)} min review per case, ${usd(Number(input.wage))}/hour, ${usd(estimate.model)} per case for models (${input.model.trim() ? "assumed" : "all recorded spend per first-seen case"}), ${usd(Number(input.other))} other monthly costs.</p>`
      : "<p>Incomplete assumptions or unavailable unit cost. No monthly value calculated.</p>"
  }
  <small>This scenario estimates capacity only. Actual savings and any omitted expenses remain unknown.</small>
  <h2>Decision and controls</h2><dl>${narrative}</dl>
  <small>Expansion requires representative observations and a tested emergency pause. This memo changes no permissions.</small></body></html>`;
}
