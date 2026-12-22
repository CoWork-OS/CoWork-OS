import { useEffect, useState } from "react";
import {
  detectionStates,
  type DetectionRow,
  type IncidentCoverage as Snapshot,
} from "../../shared/incident-coverage";

const needsReview = (row: DetectionRow) => ["gap", "partial", "untested"].includes(row.state);
const pageSize = 30;
export function IncidentCoverage({
  workspaceId,
  pauseKey,
  onReview,
  busy,
}: {
  workspaceId: string;
  pauseKey: string;
  onReview: (revision: number) => void;
  busy: boolean;
}) {
  const [data, setData] = useState<Snapshot>();
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [limit, setLimit] = useState(pageSize);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const next = await window.electronAPI.getIncidentCoverage({ workspaceId });
        if (active) {
          setData(next);
          setFailed(false);
        }
      } catch {
        if (active) {
          setData(undefined);
          setFailed(true);
        }
      }
      if (active) timer = setTimeout(() => void load(), 30000);
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [workspaceId, pauseKey, revision, open]);
  const rows = data?.rows ?? [];
  const search = query.trim().toLowerCase();
  const visible = rows.filter(
    (r) =>
      (filter === "all" || (filter === "review" ? needsReview(r) : r.state === filter)) &&
      [r.integration, r.route, r.tool].some((s) => s.toLowerCase().includes(search)),
  );
  return (
    <section className="detection-coverage" aria-label="Incident detection coverage">
      <div className="connector-pause-row">
        <button className="button-secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
          Detection coverage
        </button>
        {data && (
          <span className="incident-counts">
            <b>Needs review · {rows.filter(needsReview).length}</b>
            <span>Pause verified · {rows.filter((r) => r.state === "verified").length}</span>
            <span>Checks observed · {rows.filter((r) => r.state === "checked").length}</span>
            <span>Last 24 hours</span>
          </span>
        )}
        {!data &&
          (failed ? (
            <span role="alert">Coverage unavailable.</span>
          ) : (
            <span>Checking coverage…</span>
          ))}
        {(open || failed) && (
          <button className="button-secondary" onClick={() => refresh((v) => v + 1)}>
            Refresh coverage
          </button>
        )}
      </div>
      {open && data && (
        <>
          <p>
            Each row covers one operation or a route with no recent calls. Only an automatic pause
            earns “Pause verified”. Missing comparisons, partial coverage and untested operations
            need review. Updated {new Date(data.generatedAt).toLocaleTimeString()}.
          </p>
          <div className="connector-pause-row">
            <input
              type="search"
              aria-label="Search integrations and tools"
              placeholder="Integration or tool"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(pageSize);
              }}
            />
            <select
              aria-label="Detection status"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setLimit(pageSize);
              }}
            >
              <option value="all">All statuses</option>
              <option value="review">Needs review</option>
              {Object.entries(detectionStates).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
            <span>
              {visible.length} of {rows.length} rows
            </span>
          </div>
          <div className="incident-list">
            {visible.slice(0, limit).map((row, i) => (
              <div
                className="detection-row"
                key={JSON.stringify([row.route, row.integration, row.tool, i])}
              >
                <div className="connector-pause-row">
                  <strong>{row.integration}</strong>
                  <span>
                    {row.route.toUpperCase()} {row.tool && "· " + row.tool}
                  </span>
                  <b data-state={row.state}>{detectionStates[row.state]}</b>
                </div>
                <p>{row.detail}</p>
                <div className="connector-pause-row">
                  <span>
                    {row.checks}/{row.calls} calls checked · {row.triggers} automatic pauses
                  </span>
                  {row.lastChecked && (
                    <span>Last check {new Date(row.lastChecked).toLocaleString()}</span>
                  )}
                  {row.incident && (
                    <button
                      className="button-secondary"
                      disabled={busy}
                      onClick={() => onReview(row.incident!)}
                    >
                      Review incident #{row.incident}
                    </button>
                  )}
                </div>
              </div>
            ))}
            {!visible.length && <p>No matching operations.</p>}
            {visible.length > limit && (
              <button className="button-secondary" onClick={() => setLimit((v) => v + pageSize)}>
                Show more operations
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
