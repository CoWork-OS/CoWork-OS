import { useContext, useState } from "react";
import type { VisualCheckDetail, VisualCheckSummary } from "../../../shared/visual-checks";
import { Screen } from "../BrowserWorkbench/VisualChecks";
import { VisualReviewContext, type VisualStep } from "../BrowserWorkbench/open-visual-check";
import { ipcErrorMessage } from "../../utils/ipc-error-message";
import { short, when } from "./use-release-board";

function Screens({ proof }: { proof: VisualCheckSummary }) {
  const [detail, setDetail] = useState<VisualCheckDetail>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function toggle() {
    if (busy) return;
    if (detail) {
      setDetail(undefined);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const current = await window.electronAPI.readVisualCheck({
        taskId: proof.taskId,
        id: proof.id,
      });
      if (
        current.taskId !== proof.taskId ||
        current.id !== proof.id ||
        current.head !== proof.head ||
        current.reviewedAt !== proof.reviewedAt ||
        current.verdict !== proof.verdict
      )
        throw new Error("The recorded check changed. Refresh release evidence.");
      setDetail(current);
    } catch (error) {
      setError(ipcErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button type="button" disabled={busy} aria-expanded={!!detail} onClick={() => void toggle()}>
        {detail ? "Hide screens" : "View screens"}
      </button>
      {error && <span role="alert">{error}</span>}
      {detail && (
        <div className="visual-check-screens" style={{ width: "100%" }}>
          <Screen label="Start" screen={detail.start} />
          {detail.result && <Screen label="Result" screen={detail.result} />}
        </div>
      )}
    </>
  );
}

export function VisualEvidence({
  step,
  proof,
  revision,
  disabled,
  beforeLeave,
}: {
  step: VisualStep;
  proof?: VisualCheckSummary;
  revision?: string;
  disabled: boolean;
  beforeLeave?(): boolean;
}) {
  const open = useContext(VisualReviewContext);
  const status = !proof
    ? "Missing screen"
    : proof.status === "passed" && (!revision || proof.currentRevision !== revision)
      ? "stale"
      : proof.status;
  return (
    <div className="rr-rule">
      <p>
        Visual check · {step.route} · {step.gesture} → {step.expected}
      </p>
      <div className="rr-actions">
        <span data-tone={status === "passed" ? "success" : "attention"}>{status}</span>
        {proof && (
          <span>
            <code title={proof.head}>{short(proof.head)}</code> ·{" "}
            {when(proof.reviewedAt || proof.createdAt)}
          </span>
        )}
        {open && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              if (!beforeLeave || beforeLeave()) open(step);
            }}
          >
            {proof ? "Repeat check" : "Record step"}
          </button>
        )}
        {proof && <Screens key={proof.id + ":" + proof.reviewedAt} proof={proof} />}
      </div>
    </div>
  );
}
