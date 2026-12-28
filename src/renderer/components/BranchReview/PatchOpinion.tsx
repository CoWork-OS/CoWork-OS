import { useState, useEffect, useCallback, useRef } from "react";
import { ShieldCheck, ArrowUpRight } from "lucide-react";
import {
  SECOND_OPINION_VERDICT_LABELS,
  type SecondOpinionView,
  type PatchReviewPreview,
} from "../../../shared/second-opinion";
import type { MergeReviewTask } from "../../../shared/types";
import {
  findReviewer,
  loadReviewers,
  reviewerId,
  type ReviewerGroup,
} from "../../second-opinion/reviewers";
import { ipcErrorMessage } from "../../utils/ipc-error-message";

import type { PatchFocus } from "./CandidatePatch";
import { selectPatchReview, selectedFindings } from "./patch-review-selection";
export default function PatchOpinion({
  row,
  initialFile,
  initialReviewId,
  onInspect,
}: {
  row: MergeReviewTask;
  initialFile?: string;
  initialReviewId?: string;
  onInspect?: (focus: PatchFocus) => void;
}) {
  const taskId = row.taskId;
  const revision = row.candidate!.revision;
  const [preview, setPreview] = useState<PatchReviewPreview>();
  const [paths, setPaths] = useState<string[]>([]);
  const [includeCheck, setIncludeCheck] = useState(true);
  const [reviewers, setReviewers] = useState<ReviewerGroup[]>([]);
  const [selected, setSelected] = useState("");
  const [question, setQuestion] = useState("");
  const [reviews, setReviews] = useState<SecondOpinionView[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [reviewId, setReviewId] = useState(initialReviewId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState(!!initialFile);
  const [selections, setSelections] = useState<Record<string, number[]>>({});
  const inFlight = useRef(false);
  const picked = findReviewer(reviewers, selected);
  const refresh = useCallback(async () => {
    const found = await window.electronAPI.listSecondOpinions({ taskId });
    setReviews(found.filter((review) => review.patch).reverse());
    setLoaded(true);
  }, [taskId]);
  useEffect(() => {
    let live = true;
    void refresh().catch((e) => {
      if (live) setError(ipcErrorMessage(e));
    });
    void loadReviewers()
      .then((groups) => {
        if (!live) return;
        const options = groups.filter((g) => g.type !== "claude-code");
        setReviewers(options);
        if (!options.length) setError("Connect a model to request a review without tools.");
      })
      .catch((e) => {
        if (live) setError(ipcErrorMessage(e));
      });
    void window.electronAPI
      .previewSecondOpinion({ taskId, eventId: "worktree:" + revision })
      .then((value) => {
        if (!live || !value.patch) return;
        setPreview(value.patch);
        setPaths(initialFile ? value.files.filter((file) => file === initialFile) : value.files);
      })
      .catch((e) => {
        if (live) setError(ipcErrorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [refresh, taskId, revision, initialFile]);
  const { choices, current } = selectPatchReview(reviews, revision, reviewId);
  const points = selectedFindings(current, current ? (selections[current.id] ?? []) : []);
  const unavailable = loaded && !!reviewId && !current;
  const running = reviews.some((r) => r.status === "running");
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(
      () => void refresh().catch((e) => setError(ipcErrorMessage(e))),
      1500,
    );
    return () => window.clearInterval(timer);
  }, [running, refresh]);
  const perform = async (action: () => Promise<unknown>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
      setChoosing(false);
      await refresh();
    } catch (reason) {
      setError(ipcErrorMessage(reason));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  return (
    <section className="br-opinion" aria-label="Independent review">
      {error && (
        <p role="alert" data-tone="attention">
          {error}
        </p>
      )}
      {unavailable && !choosing && (
        <p role="status" data-tone="attention">
          This review is unavailable for the current change. Its findings cannot be returned.
        </p>
      )}
      {!choosing && (choices.length > 1 || (unavailable && choices.length > 0)) && (
        <label className="br-field">
          Reviews of this version
          <select
            aria-label="Review findings"
            value={current?.id ?? ""}
            disabled={busy}
            onChange={(event) => setReviewId(event.target.value)}
          >
            {!current && (
              <option value="" disabled>
                Choose a current review
              </option>
            )}
            {choices.map((review, index) => {
              const count =
                review.result?.points.filter((point) => !review.sent.includes(point.number))
                  .length ?? 0;
              return (
                <option key={review.id} value={review.id}>
                  #{choices.length - index} · {review.reviewer.label} ·{" "}
                  {review.status === "done" ? count + " remaining" : review.status}
                </option>
              );
            })}
          </select>
        </label>
      )}
      {current && !choosing && (
        <div className="br-findings" data-review-id={current.id}>
          <h3>
            {current.status === "running"
              ? "Reviewing…"
              : current.result
                ? SECOND_OPINION_VERDICT_LABELS[current.result.verdict]
                : current.status === "failed"
                  ? "Review failed"
                  : "Second opinion"}
          </h3>
          <p>
            {current.reviewer.label} · {current.patch?.head.slice(0, 8)} ·{" "}
            {current.patch?.paths.length} {current.patch?.paths.length === 1 ? "file" : "files"}{" "}
            included · {current.patch?.omitted} omitted
          </p>
          <p>{current.error || current.result?.summary || current.text}</p>
          {current.result?.points.map((p) => (
            <div key={p.number} className="br-point">
              <label className="br-selectable">
                <input
                  type="checkbox"
                  disabled={current.sent.includes(p.number) || busy}
                  checked={points.includes(p.number) || current.sent.includes(p.number)}
                  onChange={(event) => {
                    const next = event.target.checked
                      ? [...points, p.number]
                      : points.filter((n) => n !== p.number);
                    setSelections((prev) => ({ ...prev, [current.id]: next }));
                  }}
                />
                <span>
                  {p.file && (
                    <code>
                      {p.file}
                      {p.line ? `:${p.line}` : ""}{" "}
                    </code>
                  )}
                  {p.text} {p.unsure ? "· unconfirmed" : ""}{" "}
                  {current.sent.includes(p.number) ? "· returned" : ""}
                </span>
              </label>
              {onInspect && p.file && current.patch?.paths.includes(p.file) && (
                <button
                  type="button"
                  title={p.file}
                  aria-label={"Inspect " + p.file + (p.line ? ":" + p.line : "")}
                  onClick={() => onInspect({ file: p.file!, line: p.line })}
                >
                  Inspect in diff
                </button>
              )}
            </div>
          ))}
          <div className="br-operation">
            {current.status === "running" ? (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void perform(() => window.electronAPI.stopSecondOpinion({ id: current.id }))
                }
              >
                Stop review
              </button>
            ) : (
              <button type="button" disabled={busy} onClick={() => setChoosing(true)}>
                Ask another reviewer
              </button>
            )}
            {!!current.result?.points.length && (
              <span role="status">
                {points.length} {points.length === 1 ? "finding" : "findings"} selected
              </span>
            )}
            {!!current.result?.points.length && (
              <button
                type="button"
                className="br-primary"
                disabled={busy || !points.length}
                onClick={() =>
                  void perform(() =>
                    window.electronAPI.sendSecondOpinion({ id: current.id, points }),
                  )
                }
              >
                Return selected to session <ArrowUpRight size={14} />
              </button>
            )}
          </div>
          {!!current.result?.points.length && (
            <p>
              Returning findings starts a new turn in the original session. It can change the
              branch.
            </p>
          )}
        </div>
      )}
      {((loaded && !current) || choosing) && preview && (
        <div>
          <h3>Review this change</h3>
          <p className="br-privacy">
            <ShieldCheck size={15} />
            Read-only · selected text only · no tools, shell, attachments or conversation history
          </p>
          <label className="br-field">
            Reviewer
            <select
              value={selected}
              onChange={(event) => setSelected(event.target.value)}
              aria-label="Independent reviewer"
            >
              <option value="">Choose a connected model</option>
              {reviewers.map((group) => (
                <optgroup key={group.type} label={group.name}>
                  {group.models.map((m) => (
                    <option key={m.key} value={reviewerId(group.type, m.key)}>
                      {m.displayName}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <p>
            {picked
              ? `Uses your configured ${picked.group.name} connection · ${picked.reviewer.modelKey}. `
              : ""}
            Provider limits and prices apply where relevant. Exact cost unknown.
          </p>
          <div className="br-review-inputs">
            <b>Included in this request</b>
            {initialFile && !preview.changes.some((change) => change.path === initialFile) && (
              <p role="status" data-tone="attention">
                This file cannot be sent. Review the exclusions below. No other file was selected.
              </p>
            )}
            <p>{preview.goal}</p>
            <p>
              {preview.branch} · {preview.head.slice(0, 8)} → {preview.target.slice(0, 8)}
            </p>
            {preview.check && (
              <label className="br-selectable">
                <input
                  type="checkbox"
                  checked={includeCheck}
                  onChange={(event) => setIncludeCheck(event.target.checked)}
                />
                <span>{preview.check}</span>
              </label>
            )}
            {preview.changes.map((change) => (
              <div key={change.path} className="br-packet-file">
                <label className="br-selectable">
                  <input
                    type="checkbox"
                    aria-label={`Include ${change.path}`}
                    checked={paths.includes(change.path)}
                    onChange={(event) =>
                      setPaths((prev) =>
                        event.target.checked
                          ? [...prev, change.path]
                          : prev.filter((p) => p !== change.path),
                      )
                    }
                  />
                  <code>{change.path}</code>
                </label>
                <details>
                  <summary>Preview text</summary>
                  <pre>{change.text}</pre>
                </details>
              </div>
            ))}
            {preview.exclusions.map((item, i) => (
              <p key={i}>{item}</p>
            ))}
            <p>
              {paths.length} selected ·{" "}
              {preview.changes.length - paths.length + preview.exclusions.length} omitted
            </p>
          </div>
          <label className="br-field">
            Question
            <textarea
              value={question}
              maxLength={2000}
              rows={2}
              placeholder="What could still go wrong with this change?"
              onChange={(e) => setQuestion(e.target.value)}
            />
          </label>
          <div className="br-operation">
            {choosing && current && (
              <button type="button" disabled={busy} onClick={() => setChoosing(false)}>
                Back to findings
              </button>
            )}
            <button
              type="button"
              className="br-primary"
              disabled={busy || running || !picked || !paths.length}
              onClick={() => {
                if (!picked) return;
                void perform(async () => {
                  const started = await window.electronAPI.startSecondOpinion({
                    taskId,
                    eventId: "worktree:" + revision,
                    reviewer: picked.reviewer,
                    question: question.trim() || undefined,
                    patch: { revision, paths, includeCheck },
                  });
                  setReviewId(started.id);
                });
              }}
            >
              {busy ? "Starting…" : "Request read-only review"}
            </button>
          </div>
        </div>
      )}
      {reviews
        .filter((r) => !choices.includes(r))
        .map((r) => (
          <details key={r.id} className="br-history">
            <summary>
              {r.stale ? "Historical review" : "Previous review"} · {r.reviewer.label} ·{" "}
              {r.patch?.head.slice(0, 8)}
            </summary>
            <p>{r.result?.summary || r.text || r.status}</p>
            {r.result?.points.map((p) => (
              <p key={p.number}>
                {p.text}
                {r.sent.includes(p.number) ? " · returned" : ""}
              </p>
            ))}
          </details>
        ))}
    </section>
  );
}
