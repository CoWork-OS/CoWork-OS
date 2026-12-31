import { useEffect, useRef, useState } from "react";
import { CheckCircle2, CircleHelp, Plus, RefreshCw, Trash2, TriangleAlert, X } from "lucide-react";
import type {
  VisualCheckDetail,
  VisualCheckPage,
  VisualCheckScreen,
  VisualCheckSource,
  VisualCheckSummary,
} from "../../../shared/visual-checks";
import { ipcErrorMessage } from "../../utils/ipc-error-message";
import type { VisualStep } from "./open-visual-check";
import "./VisualChecks.css";

type Props = VisualCheckPage & {
  url: string;
  workspaceId?: string;
  requestedStep?: VisualStep;
  onStepHandled?(): void;
  loading: boolean;
  onClose(): void;
  onNavigate(url: string): void;
};

export function Screen({ label, screen }: { label: string; screen: VisualCheckScreen }) {
  const [big, setBig] = useState(false);
  return (
    <button
      className={big ? "visual-check-screen expanded" : "visual-check-screen"}
      type="button"
      title={big ? "Shrink screen" : "Inspect saved screen"}
      aria-expanded={big}
      onClick={() => setBig(!big)}
    >
      <img src={screen.dataUrl} alt={label + " screen"} />
      <span>
        {label} · {screen.width} × {screen.height}
      </span>
    </button>
  );
}

// Only an explicit user click may open a saved path on the current, verified local server.
// Web origins, parameters, fragments and protocol-relative paths are never replayed.
export function visualCheckStartUrl(url: string, route: string): string | undefined {
  try {
    const current = new URL(url);
    if (
      current.protocol !== "http:" ||
      current.hostname !== "127.0.0.1" ||
      !/^\/(?!\/)/.test(route) ||
      /[?#\\]/.test(route)
    )
      return undefined;
    const target = new URL(route, current.origin);
    if (target.origin === current.origin) return target.href;
  } catch {
    // No browser page is selected.
  }
  return undefined;
}

export function VisualChecks({
  taskId,
  workspaceId,
  requestedStep,
  onStepHandled,
  sessionId,
  tabId,
  url,
  loading,
  onClose,
  onNavigate,
}: Props) {
  const [source, setSource] = useState<VisualCheckSource>();
  const [records, setRecords] = useState<VisualCheckSummary[]>([]);
  // undefined selects the most recent attempt on first open. null starts a new check.
  const [selected, setSelected] = useState<string | null | undefined>(
    requestedStep ? null : undefined,
  );
  const [detail, setDetail] = useState<VisualCheckDetail>();
  const [gesture, setGesture] = useState(requestedStep?.gesture ?? "");
  const [expected, setExpected] = useState(requestedStep?.expected ?? "");
  const [step, setStep] = useState(requestedStep);
  const drawer = useRef<HTMLElement>(null);
  const [message, setMessage] = useState("");
  const [sourceError, setSourceError] = useState("");
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [revision, refresh] = useState(0);
  const currentId = selected === undefined ? records[0]?.id : selected;
  const check = detail?.id === currentId ? detail : undefined;
  const confirmed = source?.state === "confirmed";
  const correctStart = !step || (confirmed && source?.route === step.route);
  const canSave = Boolean(
    correctStart && source && (confirmed || source.state === "unknown") && !busy && !loading,
  );
  const canReview = confirmed && check?.status === "pending" && !loading && !busy;
  const startUrl =
    check && confirmed && check.status !== "unverified" && visualCheckStartUrl(url, check.route);

  function loadStep(next: VisualStep) {
    setGesture(next.gesture);
    setExpected(next.expected);
    setStep(next);
    setMessage("");
    setSelected(null);
    setRemoving(false);
  }
  const differentStep = requestedStep && requestedStep !== step;
  useEffect(() => {
    if (differentStep && !busy && !gesture && !expected) loadStep(requestedStep);
  }, [differentStep, requestedStep, busy, gesture, expected]);
  // A release action closes its modal. Put the keyboard at the requested check
  // instead of leaving it on the opener behind the browser.
  useEffect(() => {
    if (!requestedStep) return;
    drawer.current
      ?.querySelector<HTMLElement>(".visual-check-actions button:enabled, form input")
      ?.focus();
  }, [requestedStep, step]);

  async function openTaskPreview() {
    if (!workspaceId || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const previews = (await window.electronAPI.listLocalPreviews(workspaceId)).filter(
        (p) =>
          p.taskId === taskId &&
          p.workspaceId === workspaceId &&
          p.status === "ready" &&
          p.host === "127.0.0.1" &&
          p.url === "http://127.0.0.1:" + p.port + "/",
      );
      if (previews.length === 1) onNavigate(previews[0].url);
      else
        setMessage(
          previews.length
            ? "Open the correct preview for this task."
            : "Start Local preview for this task first.",
        );
    } catch (error) {
      setMessage(ipcErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let live = true;
    setSource(undefined);
    setSourceError("");
    if (!loading && url) {
      window.electronAPI
        .inspectVisualCheckPage({ taskId, sessionId, tabId })
        .then((value) => {
          if (live) setSource(value);
        })
        .catch((error) => {
          if (live) setSourceError(ipcErrorMessage(error));
        });
    }
    return () => {
      live = false;
    };
  }, [taskId, sessionId, tabId, loading, url, revision]);

  useEffect(() => {
    let live = true;
    window.electronAPI
      .listVisualChecks({ taskId })
      .then(({ checks }) => {
        if (!live) return;
        setRecords(checks);
        setSelected((id) => (id && !checks.some((entry) => entry.id === id) ? undefined : id));
      })
      .catch((error) => {
        if (live) setMessage(ipcErrorMessage(error));
      });
    return () => {
      live = false;
    };
  }, [taskId, revision]);

  useEffect(() => {
    setRemoving(false);
    if (!currentId) return;
    let live = true;
    window.electronAPI
      .readVisualCheck({ taskId, id: currentId })
      .then((value) => {
        if (live) setDetail(value);
      })
      .catch((error) => {
        if (live) setMessage(ipcErrorMessage(error));
      });
    return () => {
      live = false;
    };
  }, [taskId, currentId, revision]);

  function draft(previous?: VisualCheckSummary) {
    setStep(undefined);
    onStepHandled?.();
    setGesture(previous?.gesture || "");
    setExpected(previous?.expected || "");
    setMessage("");
    setSelected(null);
    setDetail(undefined);
    setRemoving(false);
  }

  async function record(action: "save" | "passed" | "failed" | "remove") {
    if (busy) return;
    setBusy(true);
    setMessage("");
    const page = { taskId, sessionId, tabId };
    try {
      if (action === "remove" && check) {
        await window.electronAPI.removeVisualCheck({ taskId, id: check.id });
        setRecords((rows) => rows.filter((item) => item.id !== check.id));
        setSelected(undefined);
        setDetail(undefined);
        setRemoving(false);
      } else if (action !== "remove" && source) {
        const updated =
          action === "save"
            ? await window.electronAPI.saveVisualCheck({
                ...page,
                gesture,
                expected,
                revision: source.revision,
                binding: source.binding,
              })
            : check &&
              (await window.electronAPI.reviewVisualCheck({
                ...page,
                id: check.id,
                verdict: action,
              }));
        if (updated) {
          setStep(undefined);
          onStepHandled?.();
          setGesture("");
          setExpected("");
          setDetail(updated);
          setSelected(updated.id);
        }
      }
    } catch (error) {
      setMessage(ipcErrorMessage(error));
    } finally {
      setBusy(false);
      refresh((value) => value + 1);
    }
  }

  const StatusIcon = confirmed
    ? CheckCircle2
    : source?.state === "mismatch" || source?.state === "stale" || sourceError
      ? TriangleAlert
      : CircleHelp;
  return (
    <section ref={drawer} className="visual-checks" aria-label="Visual checks" aria-busy={busy}>
      <div className="visual-check-row">
        <strong>Visual checks</strong>
        {records.length > 0 && (
          <select
            aria-label="Saved visual checks"
            value={currentId || ""}
            disabled={busy}
            onChange={(event) => {
              setSelected(event.target.value || null);
              setMessage("");
            }}
          >
            <option value="">New check</option>
            {records.map((item) => (
              <option key={item.id} value={item.id}>
                {item.status} · {item.gesture} · {new Date(item.createdAt).toLocaleString()}
              </option>
            ))}
          </select>
        )}
        <span className="visual-check-spacer" />
        {currentId && (
          <button
            type="button"
            disabled={busy}
            onClick={() => draft()}
            aria-label="New visual check"
            title="New check"
          >
            <Plus size={15} />
          </button>
        )}
        <button
          type="button"
          disabled={busy || loading}
          aria-label="Refresh visual checks"
          title="Refresh checkout and saved checks"
          onClick={() => {
            setMessage("");
            refresh((value) => value + 1);
          }}
        >
          <RefreshCw size={14} />
        </button>
        <button type="button" aria-label="Close visual checks" onClick={onClose}>
          <X size={15} />
        </button>
      </div>
      <div className="visual-check-body">
        <div className="visual-check-source" role="status" data-state={source?.state}>
          <StatusIcon size={14} aria-hidden="true" />
          <span>
            {source?.branch && (
              <strong>
                {source.branch} · {source.head.slice(0, 8)}{" "}
              </strong>
            )}
            {confirmed && source
              ? source.route
              : source?.message ||
                sourceError ||
                (url ? "Checking preview…" : "Open a page to capture the starting screen.")}
          </span>
        </div>
        {message && <div role="alert">{message}</div>}
        {differentStep && (gesture || expected) && (
          <div className="visual-check-actions">
            <span>Replace your unsaved check with “{requestedStep.gesture}”?</span>
            <button type="button" disabled={busy} onClick={() => loadStep(requestedStep)}>
              Load saved step
            </button>
            <button type="button" disabled={busy} onClick={onStepHandled}>
              Keep draft
            </button>
          </div>
        )}
        {check ? (
          <>
            <div className="visual-check-steps">
              <strong>{check.gesture}</strong>
              <span>Expected result · {check.expected}</span>
              <span>
                {check.status === "unverified"
                  ? check.route + " · "
                  : check.status === "stale" || !confirmed || check.route !== source?.route
                    ? `${check.branch} · ${check.head.slice(0, 8)} ${check.route} · `
                    : ""}
                {new Date(check.createdAt).toLocaleString()}
              </span>
            </div>
            <div className="visual-check-screens">
              <Screen key={check.id} label="Start" screen={check.start} />
              {check.result && (
                <Screen key={check.id + "-result"} label="Result" screen={check.result} />
              )}
            </div>
            {check.status === "pending" && (
              <span>
                {canReview
                  ? "Try the gesture, then save the result you see."
                  : "Open the original preview to finish your review."}
              </span>
            )}
            {check.status === "stale" && (
              <span>Earlier version. Repeat on the current checkout to update the evidence.</span>
            )}
            {check.status === "unverified" && (
              <span>Reference only. The source of this page could not be verified.</span>
            )}
            {check.verdict && (
              <strong data-state={check.status}>
                Your review · {check.verdict}
                {check.status === "stale" ? " on the earlier version" : ""}
              </strong>
            )}
            <div className="visual-check-actions">
              {canReview && (
                <>
                  <button type="button" className="primary" onClick={() => void record("passed")}>
                    Mark passed
                  </button>
                  <button type="button" onClick={() => void record("failed")}>
                    Mark failed
                  </button>
                </>
              )}
              <button type="button" disabled={busy} onClick={() => draft(check)}>
                Repeat check
              </button>
              {startUrl && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onNavigate(startUrl)}
                  title={"Open " + check.route + " in this preview"}
                >
                  Open start
                </button>
              )}
              <span className="visual-check-spacer" />
              {removing ? (
                <>
                  <button type="button" disabled={busy} onClick={() => setRemoving(false)}>
                    Cancel
                  </button>
                  <button type="button" disabled={busy} onClick={() => void record("remove")}>
                    Remove screens
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  aria-label="Remove visual check"
                  title="Remove visual check"
                  onClick={() => setRemoving(true)}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          </>
        ) : currentId ? (
          <span>Opening saved check…</span>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (canSave) void record("save");
            }}
          >
            {step && (
              <div className="visual-check-actions">
                <span>
                  Start at {step.route || "the original page"} in this task’s Local preview.
                </span>
                {!confirmed && workspaceId && (
                  <button
                    type="button"
                    disabled={busy || loading}
                    onClick={() => void openTaskPreview()}
                  >
                    Open task preview
                  </button>
                )}
                {confirmed && !correctStart && visualCheckStartUrl(url, step.route) && (
                  <button
                    type="button"
                    disabled={busy || loading}
                    onClick={() => onNavigate(visualCheckStartUrl(url, step.route)!)}
                  >
                    Open start
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setStep(undefined);
                    onStepHandled?.();
                  }}
                >
                  Use another page
                </button>
              </div>
            )}
            <label>
              Gesture
              <input
                value={gesture}
                maxLength={300}
                required
                placeholder="Click Add one"
                onChange={(event) => setGesture(event.target.value)}
              />
            </label>
            <label>
              Expected result
              <input
                value={expected}
                maxLength={500}
                required
                placeholder="The count changes to 1"
                onChange={(event) => setExpected(event.target.value)}
              />
            </label>
            <div className="visual-check-actions">
              <button
                type="submit"
                className="primary"
                disabled={!canSave || !gesture.trim() || !expected.trim()}
              >
                {source?.state === "unknown" ? "Save reference" : "Save starting screen"}
              </button>
              <span>Saved locally. Hide sensitive content first.</span>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
