import { useEffect, useState } from "react";
import type { ReleaseCriteria, ReleaseFile } from "../../../shared/release-review";
import { short, when, type ReleaseController } from "./use-release-board";
import { ipcErrorMessage } from "../../utils/ipc-error-message";

export function SaveDetails({ control }: { control: ReleaseController }) {
  return control.dirty ? (
    <div className="rr-actions">
      <button
        type="button"
        disabled={!!control.busy || control.changed}
        className="br-primary"
        onClick={() => void control.save()}
      >
        Save release details
      </button>
      <button type="button" disabled={!!control.busy} onClick={control.discard}>
        Discard edits
      </button>
    </div>
  ) : null;
}
export function FileEvidence({ control }: { control: ReleaseController }) {
  const { board, apply, perform, setError, dirty, draft, update, busy } = control;
  const { taskId, comparison, comparisonCurrent, inputs } = board;
  const [choices, setChoices] = useState<ReleaseFile[]>([]);
  const [query, setQuery] = useState("");
  const [reload, setReload] = useState(0);
  const [added, setAdded] = useState<ReleaseFile[]>([]);
  const { criteria } = draft;
  const setCriteria = (changes: Partial<ReleaseCriteria>) =>
    update({ criteria: { ...criteria, ...changes } });
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(
      () => {
        void window.electronAPI.findReleaseFiles({ taskId, search: query }).then(
          (values) => {
            if (live) setChoices(values);
          },
          (error) => {
            if (live) setError(ipcErrorMessage(error));
          },
        );
      },
      query ? 250 : 0,
    );
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [query, taskId, reload, setError]);
  const options = new Map(
    [...choices, ...added, inputs.input, inputs.output].flatMap((f) =>
      f ? [[f.artifactId, f] as const] : [],
    ),
  );
  const choose = (slot: "inputId" | "outputId", id?: string) => update({ [slot]: id || undefined });
  const pick = (slot: "inputId" | "outputId") =>
    perform("pick", async () => {
      const id = await window.electronAPI.addReleaseFile({ taskId });
      if (!id) return;
      const files = await window.electronAPI.findReleaseFiles({ taskId });
      setAdded((previous) => [...previous, ...files.filter((f) => f.artifactId === id)]);
      choose(slot, id);
      setReload((old) => old + 1);
    });
  return (
    <>
      <p>
        Compare the first row for each ID with the exported amount. CSVs must use UTF-8, decimal
        amounts and at most two decimal places. Up to 4 MB each.
      </p>
      <div className="rr-fields">
        {(["inputId", "outputId"] as const).map((slot) => {
          const file = slot === "inputId" ? inputs.input : inputs.output;
          const label = slot === "inputId" ? "Source CSV" : "Export CSV";
          const selected = draft[slot] ?? "";
          return (
            <div key={slot}>
              <label>
                {label}
                <select
                  aria-label={label}
                  value={selected}
                  onChange={(event) => choose(slot, event.target.value)}
                >
                  <option value="">Choose from Library…</option>
                  {selected && !options.has(selected) && (
                    <option value={selected}>Selected CSV</option>
                  )}
                  {Array.from(options.values()).map((f) => (
                    <option key={f.artifactId} value={f.artifactId}>
                      {f.name} · {f.workspace} · {f.task} · {short(f.hash || f.registered)}
                    </option>
                  ))}
                </select>
              </label>
              {file && selected === file.artifactId && (
                <p>
                  {file.mergedInto && (
                    <>
                      On <code>{file.mergedInto}</code> ·{" "}
                    </>
                  )}
                  {file.reason || (
                    <>
                      <code title={file.hash}>{short(file.hash)}</code>{" "}
                      {file.hash !== file.registered && " · newer than Library"}
                    </>
                  )}
                </p>
              )}
              <button type="button" disabled={!!busy} onClick={() => void pick(slot)}>
                Add {slot === "inputId" ? "source" : "export"} from checkout…
              </button>
            </div>
          );
        })}
      </div>
      <details className="rr-rule">
        <summary>
          Search Library or change columns · {criteria.keyColumn} / {criteria.amountColumn} ·{" "}
          {criteria.currency}
        </summary>
        <label>
          Filter available CSVs
          <input
            type="search"
            maxLength={150}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="File, session or project"
          />
        </label>
        <fieldset disabled={!!draft.recipeId} className="rr-fields">
          <label>
            ID column
            <input
              maxLength={100}
              value={criteria.keyColumn}
              onChange={(e) => setCriteria({ keyColumn: e.target.value })}
            />
          </label>
          <label>
            Amount column
            <input
              maxLength={100}
              value={criteria.amountColumn}
              onChange={(e) => setCriteria({ amountColumn: e.target.value })}
            />
          </label>
          <label>
            Units
            <select
              value={criteria.currency}
              onChange={(e) =>
                setCriteria({ currency: e.target.value as ReleaseCriteria["currency"] })
              }
            >
              {["USD", "EUR", "GBP", "none"].map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="rr-tick">
            <input
              type="checkbox"
              checked={criteria.ordered}
              onChange={(e) => setCriteria({ ordered: e.target.checked })}
            />
            Require first-seen order
          </label>
        </fieldset>
      </details>
      <SaveDetails control={control} />
      {comparison && (
        <div className="rr-inset">
          <b data-tone={!comparisonCurrent ? "muted" : comparison.passed ? "success" : "attention"}>
            {!comparisonCurrent
              ? "Previous result · check withdrawn"
              : comparison.passed
                ? "Rows verified"
                : "Export differs"}
          </b>
          <p>
            {comparison.sourceRows} source rows · {comparison.uniqueRows} unique ·{" "}
            {comparison.outputRows} exported
          </p>
          <p>
            Expected {comparison.expectedTotal || "—"} · exported {comparison.actualTotal || "—"}
          </p>
          {comparison.examples.length > 0 && <p>First IDs · {comparison.examples.join(" → ")}</p>}
          {comparison.issues.map((message, index) => (
            <p key={index} data-tone="attention">
              {message}
            </p>
          ))}
          <p>
            <code>
              {short(comparison.input)} → {short(comparison.output)}
            </code>{" "}
            · candidate {short(comparison.head)} · {when(comparison.at)}
          </p>
        </div>
      )}
      {!dirty && (
        <button
          type="button"
          className="br-primary"
          disabled={!!busy || !inputs.input?.hash || !inputs.output?.hash || !board.patch}
          onClick={() => void apply({ kind: "check" })}
        >
          {comparison ? "Recheck rows and total" : "Check rows and total"}
        </button>
      )}
      <p>
        Only these columns and rules are verified. The source data’s accuracy and the program that
        produced this file need independent confirmation.
      </p>
    </>
  );
}
