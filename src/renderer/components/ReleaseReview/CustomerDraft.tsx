import { useEffect, useState } from "react";
import type { Workspace } from "../../../shared/types";
import { prepareArtifactDraft } from "../../utils/prepare-artifact-draft";
import { ipcErrorMessage } from "../../utils/ipc-error-message";
import { short, when, type ReleaseController } from "./use-release-board";
import { SaveDetails } from "./FileEvidence";
import { downloadReview } from "./review-packet";

export function CustomerDraft({ control }: { control: ReleaseController }) {
  const { board, apply, perform, busy, draft, dirty, update, setError, setNote } = control;
  const { localReady, note, comparison, comparisonCurrent } = board;
  const [choices, setChoices] = useState<Workspace[]>([]);
  const [project, setProject] = useState("");
  const destination = choices.find((w) => w.id === project);
  useEffect(() => {
    if (!localReady) return;
    let live = true;
    void window.electronAPI.listWorkspaces().then(
      (items) => {
        if (live) setChoices(items.filter((w) => !w.isTemp && w.permissions.write));
      },
      (error) => {
        if (live) setError(ipcErrorMessage(error));
      },
    );
    return () => {
      live = false;
    };
  }, [localReady, setError]);
  const attach = () =>
    perform("attach", async () => {
      if (!destination) return;
      const result = await window.electronAPI.getApprovedReleaseArtifact({
        taskId: board.taskId,
        version: board.version,
        workspaceId: destination.id,
      });
      if (result.sha256 !== note?.output)
        throw new Error("The accepted file changed. Check the export again.");
      await prepareArtifactDraft(destination.id, result.artifactId, result.sha256);
      setNote(
        "Attached " +
          short(result.sha256) +
          " to the new-session draft in " +
          destination.name +
          ". Nothing sent.",
      );
    });
  const saveCopy = () =>
    perform("save-copy", async () => {
      const result = await window.electronAPI.getApprovedReleaseCopy({
        taskId: board.taskId,
        version: board.version,
      });
      if (result.sha256 !== note?.output)
        throw new Error("The approved file changed. Check the export again.");
      downloadReview("approved-" + short(result.sha256) + ".csv", result.bytes, "text/csv");
      setNote("Requested a local copy of " + short(result.sha256) + ". Nothing sent.");
    });
  const preview = dirty
    ? [draft.note.trim(), comparisonCurrent ? comparison?.claim : ""].filter(Boolean).join("\n\n")
    : board.currentText;
  return (
    <>
      <label>
        Recipient or destination
        <input
          maxLength={250}
          placeholder="Where will the update go?"
          value={draft.destination}
          onChange={(event) => update({ destination: event.target.value })}
        />
      </label>
      <label>
        Introduction · optional, written by you
        <textarea
          rows={2}
          maxLength={2000}
          placeholder="We checked the revised export."
          value={draft.note}
          onChange={(event) => update({ note: event.target.value })}
        />
      </label>
      <p>Only the checked sentence can contain figures. Confirm your introduction separately.</p>
      {preview && (
        <div className="rr-inset">
          <b>{dirty ? "Unsaved draft" : "Exact text"}</b>
          <p className="rr-prose">{preview}</p>
          {comparisonCurrent && comparison?.passed && (
            <p>
              Source <code>{short(comparison.input)}</code> · export{" "}
              <code>{short(comparison.output)}</code> · {when(comparison.at)}
            </p>
          )}
        </div>
      )}
      <SaveDetails control={control} />
      {note?.withdrawn && (
        <p data-tone="attention">
          Approval withdrawn · {note.withdrawn.reason} · {when(note.withdrawn.at)}
        </p>
      )}
      {localReady && note && !dirty ? (
        <>
          <p data-tone="success">
            Approved locally by {note.by} · {when(note.at)} · {note.destination}
          </p>
          <div className="rr-fields">
            <label>
              Attach to a new session in
              <select value={project} onChange={(event) => setProject(event.target.value)}>
                <option value="">Choose a project…</option>
                {choices.map((w) => (
                  <option value={w.id} key={w.id}>
                    {w.name} · {w.path}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="rr-actions">
            <button type="button" disabled={!!busy || !destination} onClick={() => void attach()}>
              Attach approved export
            </button>
            <button type="button" disabled={!!busy} onClick={() => void saveCopy()}>
              Save approved CSV
            </button>
            <button
              type="button"
              disabled={!!busy}
              onClick={() => void apply({ kind: "withdraw" })}
            >
              Withdraw approval
            </button>
          </div>
        </>
      ) : (
        !dirty && (
          <>
            {board.outstanding.length > 0 && (
              <ul>
                {board.outstanding.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            )}
            <button
              type="button"
              className="br-primary"
              disabled={!!busy || board.outstanding.length > 0}
              onClick={() => void apply({ kind: "approve" })}
            >
              Approve draft locally
            </button>
          </>
        )
      )}
      <p>
        This review sends nothing. Confirm any external action separately against the current file,
        text and destination.
      </p>
    </>
  );
}
