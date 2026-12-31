import { useContext, useState } from "react";
import type { BranchReviewView } from "../BranchReview/open-review";
import { short, when, type ReleaseController } from "./use-release-board";
import { SECOND_OPINION_VERDICT_LABELS } from "../../../shared/second-opinion";
import { VisualReviewContext } from "../BrowserWorkbench/open-visual-check";
import { VisualEvidence } from "./VisualEvidence";
import { visualProof } from "./recipe-preview";

export function CodeEvidence({
  control,
  onInspect,
}: {
  control: ReleaseController;
  onInspect?: (view: BranchReviewView) => void;
}) {
  const { board, apply, dirty, busy } = control;
  const { accepted, patch, codeProblem, visual, integration, reviews } = board;
  const [selected, setSelected] = useState<string[]>([]);
  const [response, setResponse] = useState("");
  const openVisual = useContext(VisualReviewContext);
  if (!patch)
    return (
      <p data-tone="attention">{board.evidenceError || "Restore the branch to read the patch."}</p>
    );
  const { check, hunks } = patch;
  const current = accepted && !accepted.withdrawn;
  const inspected = current ? accepted.hunks : selected;
  const active = reviews.filter((r) => r.revision === patch.revision);
  const respond = active.some((r) => r.status === "done" && r.verdict !== "agrees");
  const count = hunks.filter((h) => inspected.includes(h.id)).length;
  const blocked = dirty || !!busy;
  const leave = () =>
    !!current ||
    (!selected.length && !response.trim()) ||
    window.confirm("Leave this review and discard the unsaved hunk selections and response?");
  return (
    <>
      <p>
        {patch.branch} <code title={patch.head}>{short(patch.head)}</code> → {patch.baseBranch}{" "}
        <code title={patch.target}>{short(patch.target)}</code>
        {patch.mergedLocally ? " · merged locally" : " · local candidate"}
      </p>
      {check && (
        <>
          <p>
            <code>{check.command}</code> ·{" "}
            {check.kind === "command" ? "exit " + (check.exitCode ?? "unknown") : check.message} ·{" "}
            {when(check.checkedAt)}
          </p>
          <p>
            {check.environment} · tree <code title={check.tree}>{short(check.tree)}</code> · attempt{" "}
            {check.attempt}
          </p>
        </>
      )}
      {codeProblem && <p data-tone="attention">{codeProblem}</p>}
      {patch.pending.length > 0 && <p>Outside this commit · {patch.pending.join(", ")}</p>}
      {visual.map((step) => (
        <VisualEvidence
          key={step.id}
          step={step}
          proof={step}
          revision={patch.revision}
          disabled={blocked}
          beforeLeave={leave}
        />
      ))}
      {board.recipe?.visualSteps
        .filter((step) => !visualProof(board, step))
        .map((step, i) => (
          <VisualEvidence key={i} step={step} disabled={blocked} beforeLeave={leave} />
        ))}
      {integration.map((other) => (
        <p key={other.taskId}>
          {other.project} · {other.branch} · {other.status} · {short(other.lastResult?.apiHead)} ·{" "}
          {when(other.checkedAt)}
          {other.status !== "passed" && " · " + other.message}
        </p>
      ))}
      {patch.mergedLocally && codeProblem && (
        <p>
          New tests or captures require a current branch. The merged version retains only evidence
          verified against the original commits.
        </p>
      )}
      {active.map((r) => (
        <div key={r.id} className="rr-inset">
          <b>
            {r.by} ·{" "}
            {r.status === "done"
              ? SECOND_OPINION_VERDICT_LABELS[
                  r.verdict as keyof typeof SECOND_OPINION_VERDICT_LABELS
                ]
              : r.status}
          </b>
          <p>{r.summary}</p>
          <p>
            {r.paths.join(", ")} · {r.omitted} excluded ·{" "}
            {r.includedCheck ? "includes test summary" : "patch only"} · {when(r.at)}
          </p>
          {r.findings.map((p) => (
            <p key={p.number}>
              {p.number}. {p.text} {p.unsure ? "· unconfirmed" : ""}{" "}
              {r.returned.includes(p.number) ? "· returned to session" : ""}
            </p>
          ))}
        </div>
      ))}
      {reviews.length > active.length && (
        <p>{reviews.length - active.length} past reviews belong to earlier revisions.</p>
      )}
      {current ? (
        <p data-tone="success">
          Accepted locally by {accepted.by} · {when(accepted.at)}
          {accepted.response && " · " + accepted.response}
        </p>
      ) : (
        accepted?.withdrawn && <p>Earlier decision withdrawn · {accepted.withdrawn.reason}</p>
      )}
      {hunks.map((h) => (
        <details
          className="rr-hunk"
          key={h.id}
          open={hunks.length === 1 && !current ? true : undefined}
        >
          <summary>
            {inspected.includes(h.id) ? "✓ " : ""}
            {h.path} <code>{h.range}</code>
          </summary>
          <pre>
            {h.text.split("\n").map((line, i) => (
              <span
                className={
                  line.startsWith("+") ? "rr-plus" : line.startsWith("-") ? "rr-minus" : ""
                }
                key={i}
              >
                {line}
                {"\n"}
              </span>
            ))}
          </pre>
          {!current && (
            <label className="rr-tick">
              <input
                type="checkbox"
                checked={selected.includes(h.id)}
                onChange={() =>
                  setSelected((prior) =>
                    prior.includes(h.id) ? prior.filter((v) => v !== h.id) : [...prior, h.id],
                  )
                }
              />
              Reviewed {h.path} {h.range}
            </label>
          )}
        </details>
      ))}
      {!current && respond && (
        <label>
          Resolution of the reviewer’s concerns
          <textarea
            maxLength={2000}
            rows={2}
            value={response}
            onChange={(event) => setResponse(event.target.value)}
          />
        </label>
      )}
      <div className="rr-actions">
        {!current && (
          <button
            type="button"
            className="br-primary"
            disabled={
              !!busy ||
              dirty ||
              !!codeProblem ||
              count !== hunks.length ||
              (respond && !response.trim())
            }
            onClick={() =>
              void apply({ kind: "accept", hunks: selected, response: response || undefined })
            }
          >
            Accept patch · {count} of {hunks.length}
          </button>
        )}
        {onInspect && (
          <>
            <button type="button" onClick={() => leave() && onInspect("patch")} disabled={blocked}>
              Inspect branch
            </button>
            <button
              type="button"
              onClick={() => leave() && onInspect("opinion")}
              disabled={blocked}
            >
              Second opinion
            </button>
            <button
              type="button"
              onClick={() => leave() && onInspect("repositories")}
              disabled={blocked}
            >
              {integration.length ? "Linked projects" : "Link project"}
            </button>
          </>
        )}
        {openVisual && (
          <button type="button" onClick={() => leave() && openVisual()} disabled={blocked}>
            Visual checks
          </button>
        )}
      </div>
      <p>
        Accepting records a review on this computer. Merging and publishing need separate decisions.
      </p>
    </>
  );
}
