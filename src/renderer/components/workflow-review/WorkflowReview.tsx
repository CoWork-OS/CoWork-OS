import { useEffect, useRef, useState } from "react";
import {
  WORKFLOW_REVIEW_LINK_TTL_MS,
  type RoutineWorkflowStepRecord,
} from "../../../shared/routine-workflow";
import { hasHostMethods, isBrowserHost } from "../../host/browser-capabilities";
import {
  currentReview,
  parseReviewLink,
  reviewAge,
  reviewDestination,
  reviewLink,
  REVIEW_PREFIX,
} from "./review-link";
import "./workflow-review.css";

export const WORKFLOW_REVIEW_UPDATED = "cowork:workflow-review-updated";

function canUseReviewLink() {
  return (
    isBrowserHost() &&
    hasHostMethods("listRoutineWorkflowRunSteps", "respondToRoutineWorkflowApproval")
  );
}

function useReviewTime() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

export function WorkflowReviewFacts({
  step,
  linked = false,
}: {
  step: RoutineWorkflowStepRecord;
  linked?: boolean;
}) {
  const now = useReviewTime();
  const link = !linked && canUseReviewLink() ? reviewLink(step, window.location, now) : null;
  return (
    <div className="workflow-review-facts">
      <dl>
        <dt>Source</dt>
        <dd>
          {isBrowserHost() ? window.location.host : "This device"} ·{" "}
          {step.operation === "chat.notify" ? "Google Chat" : step.operation}
        </dd>
        <dt>Destination</dt>
        <dd dir="auto">{reviewDestination(step)}</dd>
        <dt>Version</dt>
        <dd>
          <code title={step.reviewDigest}>
            {step.reviewDigest?.slice(0, 12) ?? "Refresh required"}
          </code>
          {step.attemptCount > 0 && " · Retry"}
        </dd>
        <dt>Requested</dt>
        <dd>
          <time
            dateTime={new Date(step.updatedAt).toISOString()}
            title={new Date(step.updatedAt).toLocaleString()}
          >
            {reviewAge(step.updatedAt, now)}
          </time>
        </dd>
      </dl>
      {link && <a href={link}>Open review link</a>}
    </div>
  );
}

export function LinkedWorkflowReview() {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const changed = () => setHash(window.location.hash);
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  if (!hash.startsWith(REVIEW_PREFIX)) return null;
  function close() {
    if (window.location.hash === hash) {
      const url = new URL(window.location.href);
      url.hash = "";
      window.history.replaceState(window.history.state, "", url);
    }
    setHash(window.location.hash);
  }
  return <ReviewDialog key={hash} hash={hash} close={close} />;
}

const STALE =
  "This review link expired, changed or was answered. Open Automations → Activity to check the current status.";

function ReviewDialog({ hash, close }: { hash: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const [step, setStep] = useState<RoutineWorkflowStepRecord | null>(null);
  const [notice, setNotice] = useState("Checking this review…");
  const [copyStatus, setCopyStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const now = useReviewTime();
  const target = parseReviewLink(hash);
  const expired = !target || now >= target.linkedReviewUpdatedAt + WORKFLOW_REVIEW_LINK_TTL_MS;

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => {
    const review = parseReviewLink(hash);
    if (!review || expired || submitting.current) return;
    if (!canUseReviewLink()) {
      setNotice(
        "Review is unavailable in this browser session. Pair with the original host first.",
      );
      return;
    }
    let ignore = false;
    const visible = () => {
      if (document.visibilityState === "visible" && !submitting.current) {
        setStep(null);
        setNotice("Checking this review…");
        setRefresh((n) => n + 1);
      }
    };
    document.addEventListener("visibilitychange", visible);
    void window.electronAPI
      .listRoutineWorkflowRunSteps(review.runId)
      .then((steps) => {
        if (ignore) return;
        const match = currentReview(steps, review, Date.now());
        setStep(match);
        setNotice(match ? "" : STALE);
      })
      .catch(() => {
        if (!ignore)
          setNotice(
            "Could not verify this review with the host. Check the connection and reopen the link.",
          );
      });
    return () => {
      ignore = true;
      document.removeEventListener("visibilitychange", visible);
    };
  }, [hash, expired, refresh]);

  async function decide(approved: boolean) {
    if (!target || !step || submitting.current || window.location.hash !== hash) return;
    submitting.current = true;
    setBusy(true);
    try {
      const steps = await window.electronAPI.listRoutineWorkflowRunSteps(target.runId);
      if (window.location.hash !== hash || !currentReview(steps, target, Date.now())) {
        setNotice(STALE);
        return;
      }
      const result = await window.electronAPI.respondToRoutineWorkflowApproval({
        ...target,
        approved,
      });
      setNotice(
        result.status === "waiting_for_approval"
          ? "Another review is needed. Open Automations → Activity for the current details."
          : approved
            ? "Decision recorded. Check Activity for the delivery receipt."
            : "Action rejected.",
      );
    } catch {
      setNotice("Decision not confirmed. Check Activity on the original host before trying again.");
    } finally {
      setStep(null);
      setBusy(false);
      window.dispatchEvent(
        new CustomEvent(WORKFLOW_REVIEW_UPDATED, { detail: { runId: target.runId } }),
      );
    }
  }

  async function copy() {
    const url = step && reviewLink(step, window.location, Date.now());
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopyStatus("Link copied");
    } catch {
      setCopyStatus("Copy the link from the address bar");
    }
  }

  return (
    <dialog
      className="workflow-review-dialog"
      aria-labelledby="workflow-review-title"
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <header>
        <h2 id="workflow-review-title">Review action</h2>
        <button onClick={close}>Close</button>
      </header>
      {!step || expired ? (
        <p role="status">{expired ? STALE : notice}</p>
      ) : (
        <>
          <WorkflowReviewFacts step={step} linked />
          {step.error && <p role="alert">{step.error}</p>}
          {step.operation === "chat.notify" &&
          typeof step.input?.text === "string" &&
          Object.keys(step.input).every((key) => key === "text" || key === "spaceName") ? (
            <>
              <h3>Message to send</h3>
              <pre className="workflow-review-message" dir="auto">
                {step.input.text}
              </pre>
            </>
          ) : (
            <>
              <h3>Action details</h3>
              <pre>{JSON.stringify(step.input ?? {}, null, 2)}</pre>
            </>
          )}
          <div className="workflow-review-share">
            <button type="button" onClick={copy} disabled={busy}>
              Copy link
            </button>
            <span role="status">
              {copyStatus ||
                "Paired browsers only · Expires " +
                  new Date(step.updatedAt + WORKFLOW_REVIEW_LINK_TTL_MS).toLocaleString()}
            </span>
          </div>
          <footer>
            <button disabled={busy} onClick={() => void decide(false)}>
              Reject
            </button>
            <button
              className="workflow-review-confirm"
              disabled={busy}
              onClick={() => void decide(true)}
            >
              {busy ? "Checking…" : "Approve once"}
            </button>
          </footer>
        </>
      )}
    </dialog>
  );
}
