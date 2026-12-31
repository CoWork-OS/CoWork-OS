import { useState } from "react";
import type { ReleaseCriteria, ReviewRecipe } from "../../../shared/release-review";
import { short, when, type ReleaseController } from "./use-release-board";
import { SaveDetails } from "./FileEvidence";
import type { BranchReviewView } from "../BranchReview/open-review";
import { previewRecipe } from "./recipe-preview";
import { VisualEvidence } from "./VisualEvidence";

export function ReleaseConditions({ control }: { control: ReleaseController }) {
  const { board, draft, apply, dirty, update, busy } = control;
  const { remote, requests } = board;
  const { criteria } = draft;
  const [names, setNames] = useState<string>();
  const change = (patch: Partial<ReleaseCriteria>) =>
    update({ criteria: { ...criteria, ...patch } });
  const reading = remote.status;
  const active = dirty && names !== undefined ? names : criteria.requiredChecks.join(", ");
  return (
    <>
      <p>
        {remote.summary} · last read {when(remote.lastRead)}
      </p>
      {reading && (
        <div className="rr-inset">
          <b>
            {reading.owner}/{reading.repo} #{reading.number} · {reading.state}
          </b>
          <p>
            {reading.headBranch} <code title={reading.headSha}>{short(reading.headSha)}</code> →{" "}
            {reading.baseBranch} <code title={reading.baseSha}>{short(reading.baseSha)}</code>
          </p>
          <p>
            {reading.checks.passed} passed · {reading.checks.failed} failed ·{" "}
            {reading.checks.cancelled} cancelled · {reading.checks.pending} pending
          </p>
          {reading.successfulChecks?.length ? (
            <p>Successful · {reading.successfulChecks.join(", ")}</p>
          ) : null}
          {remote.missing.length > 0 && (
            <p>Required but unconfirmed · {remote.missing.join(", ")}</p>
          )}
          {reading.blockers.length > 0 && (
            <p>Needs attention · {reading.blockers.join(", ").replace(/_/g, " ")}</p>
          )}
        </div>
      )}
      <div className="rr-fields">
        <label>
          Evidence required for the draft
          <select
            disabled={!!draft.recipeId}
            value={criteria.remote}
            onChange={(event) =>
              change({ remote: event.target.value as ReleaseCriteria["remote"] })
            }
          >
            <option value="local">Local checks</option>
            <option value="checks">Local and GitHub checks</option>
            <option value="merged">All checks and a merged PR</option>
          </select>
        </label>
        <label>
          Pull request
          <select
            aria-label="Pull request"
            value={draft.pullRequest || ""}
            disabled={!requests.length}
            onChange={(event) => update({ pullRequest: event.target.value || undefined })}
          >
            <option value="">
              {requests.length ? "Choose a pull request…" : "No PR linked to this session"}
            </option>
            {requests.map((r) => (
              <option key={r.url} value={r.url}>
                {r.owner}/{r.repo} #{r.number}
              </option>
            ))}
          </select>
        </label>
      </div>
      {(criteria.remote !== "local" || draft.pullRequest) && (
        <label>
          Required check names, separated by commas
          <input
            type="text"
            disabled={!!draft.recipeId}
            placeholder="build, test"
            value={active}
            onChange={(event) => {
              const text = event.target.value;
              setNames(text);
              change({
                requiredChecks: Array.from(
                  new Set(
                    text
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean),
                  ),
                ),
              });
            }}
          />
        </label>
      )}
      <label className="rr-tick">
        <input
          type="checkbox"
          disabled={!!draft.recipeId}
          checked={criteria.includeReview}
          onChange={(e) => change({ includeReview: e.target.checked })}
        />
        Require an independent opinion on this revision
      </label>
      <SaveDetails control={control} />
      {draft.pullRequest && !dirty && (
        <button
          type="button"
          disabled={!!busy}
          onClick={() => void apply({ kind: "refresh-remote" })}
        >
          Refresh GitHub checks
        </button>
      )}
      <p>
        GitHub evidence expires after five minutes. Merging and delivery each need separate
        confirmation.
      </p>
      <p>Deployment · {board.deployment}</p>
      <p>Delivery · {board.delivery}</p>
    </>
  );
}

type RecipeProps = { control: ReleaseController; onInspect?: (view: BranchReviewView) => void };
function RecipePreview({
  recipe,
  control,
  onInspect,
  staged,
}: { recipe: ReviewRecipe; staged?: boolean } & RecipeProps) {
  const { board, dirty, busy } = control;
  const { command, review, projects, steps, missing } = previewRecipe(board, recipe);
  const c = recipe.criteria;
  const disabled = !!busy || dirty;
  return (
    <div className="rr-inset">
      <b>
        {recipe.name} ·{" "}
        {board.evidenceError
          ? "Evidence unavailable"
          : missing
            ? missing + (missing === 1 ? " branch requirement open" : " branch requirements open")
            : "Saved branch checks matched"}
      </b>
      {board.evidenceError && <p data-tone="attention">{board.evidenceError}</p>}
      <p>
        Local command · <code>{recipe.command}</code> · {command || "passed"}
      </p>
      {command && onInspect && (
        <button type="button" disabled={disabled} onClick={() => onInspect("patch")}>
          Inspect branch
        </button>
      )}
      {(c.includeReview || review) && <p>{review || "Second opinion received"}</p>}
      {review && onInspect && (
        <button type="button" disabled={disabled} onClick={() => onInspect("opinion")}>
          Second opinion
        </button>
      )}
      {projects.map((d) => (
        <div key={d.workspaceId} className="rr-actions">
          <p>
            Linked project · {d.project} · {d.issue || "passed"}
          </p>
          {d.issue && onInspect && (
            <button type="button" disabled={disabled} onClick={() => onInspect("repositories")}>
              {d.issue === "Missing link" ? "Link project" : "Inspect integration"}
            </button>
          )}
        </div>
      ))}
      {steps.map(({ step, proof }, i) => (
        <VisualEvidence
          key={i}
          step={step}
          proof={proof}
          revision={board.patch?.revision}
          disabled={disabled}
        />
      ))}
      {missing > 0 && board.patch?.mergedLocally && (
        <p>Use a current branch to gather new evidence.</p>
      )}
      <p>
        CSV · {c.keyColumn} and {c.amountColumn} · {c.currency} ·{" "}
        {c.ordered ? "first-seen order" : "any order"}
      </p>
      <p>
        {c.remote === "local" ? "Local checks" : c.remote === "merged" ? "Merge and CI" : "CI"}{" "}
        {c.requiredChecks.join(", ")}
      </p>
      {!staged && (
        <p>
          After staging, choose the source, export and recipient
          {c.remote !== "local" ? " and link the current pull request" : ""}. New approvals are
          required.
        </p>
      )}
    </div>
  );
}

export function ReviewRecipes({ control, onInspect }: RecipeProps) {
  const { board, busy, apply, dirty, update } = control;
  const [name, setName] = useState("");
  const [id, setId] = useState("");
  const choices = board.recipes.filter((r) => r.id !== board.recipe?.id);
  const recipe = choices.find((r) => r.id === id);
  return (
    <>
      {board.recipe && (
        <>
          <RecipePreview recipe={board.recipe} control={control} onInspect={onInspect} staged />
          <button type="button" onClick={() => update({ recipeId: undefined })}>
            Detach saved requirements
          </button>
        </>
      )}
      {board.localReady && !dirty && (
        <>
          <label>
            Save these checks for another session
            <input
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Review name"
            />
          </label>
          <button
            type="button"
            disabled={!name.trim() || !!busy}
            onClick={() =>
              void apply({ kind: "save-recipe", name }).then((ok) => {
                if (ok) setName("");
              })
            }
          >
            {board.recipes.some((r) => r.name === name.trim())
              ? "Replace saved review"
              : "Save review requirements"}
          </button>
        </>
      )}
      {choices.length > 0 ? (
        <label>
          Dry run a saved review
          <select value={recipe?.id || ""} onChange={(event) => setId(event.target.value)}>
            <option value="">Choose saved requirements…</option>
            {choices.map((r) => (
              <option value={r.id} key={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        !board.recipe && <p>Approve a current draft to save its review requirements.</p>
      )}
      {recipe && (
        <>
          <RecipePreview recipe={recipe} control={control} onInspect={onInspect} />
          <p>
            Dry run only. Staging clears the selected files, introduction, PR and recipient in the
            editor. Discard edits before saving to restore them.
          </p>
          <button
            type="button"
            disabled={!!busy || dirty}
            onClick={() =>
              update({
                recipeId: recipe.id,
                criteria: recipe.criteria,
                inputId: undefined,
                outputId: undefined,
                note: "",
                destination: "",
                pullRequest: undefined,
              })
            }
          >
            Stage requirements
          </button>
        </>
      )}
      <SaveDetails control={control} />
      <p>
        Saved reviews store checks and dependencies only. They never run commands, reuse permission
        grants, merge changes or send files.
      </p>
    </>
  );
}
