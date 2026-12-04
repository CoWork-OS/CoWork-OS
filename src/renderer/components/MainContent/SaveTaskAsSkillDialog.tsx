import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type {
  ApproveCompletedTaskSkill,
  CompletedTaskSkillDraft,
  SkillDraftContent,
} from "../../../shared/completed-task-skill";
import "./task-workflow-review.css";

interface SaveTaskAsSkillDialogProps {
  taskId: string;
  onClose: () => void;
  onSaved: () => void;
}

export function SaveTaskAsSkillDialog({ taskId, onClose, onSaved }: SaveTaskAsSkillDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<CompletedTaskSkillDraft>();
  const [content, setContent] = useState<SkillDraftContent>();
  const [previewVersion, setPreviewVersion] = useState<number>();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const preview = draft?.versions.find(({ version }) => version === previewVersion);
  const current = draft?.versions.at(-1);

  useEffect(() => {
    dialog.current?.showModal();
    let cancelled = false;
    window.electronAPI
      .draftCompletedTaskSkill(taskId)
      .then((value) => {
        if (cancelled) return;
        setDraft(value);
        setContent(value.content);
      })
      .catch((reason: Error) => {
        if (!cancelled) setError(reason.message || "Could not load the draft.");
      });
    return () => {
      cancelled = true;
    };
  }, [taskId]);

  function edit(field: keyof SkillDraftContent, value: string) {
    setSaved(false);
    setContent((previous) => previous && { ...previous, [field]: value });
  }

  async function approve(change: ApproveCompletedTaskSkill["change"]) {
    if (!draft || busy) return;
    setBusy(true);
    setError("");
    try {
      const updated = await window.electronAPI.approveCompletedTaskSkill({
        taskId,
        id: draft.id,
        currentDigest: draft.currentDigest,
        change,
      });
      setDraft(updated);
      setContent(updated.content);
      setPreviewVersion(undefined);
      setSaved(true);
      onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the version.");
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <dialog
      ref={dialog}
      className="task-workflow-review"
      aria-labelledby="save-task-skill-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <h2 id="save-task-skill-title">Save as skill</h2>
      {error && <p role="alert">{error}</p>}
      {!draft || !content ? (
        <>
          {!error && <p role="status">Preparing the draft…</p>}
          <div className="task-workflow-actions">
            <button type="button" onClick={onClose}>
              Close
            </button>
          </div>
        </>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void approve({ content });
          }}
        >
          <p>
            Workspace <strong>{draft.workspaceName}</strong> · <code>/{draft.id}</code>
          </p>
          <p>Review the steps and replace any run-specific details before approving.</p>
          <label>
            Name
            <input
              value={content.name}
              required
              maxLength={100}
              disabled={busy}
              onChange={(event) => edit("name", event.target.value)}
            />
          </label>
          <label>
            Description
            <input
              value={content.description}
              required
              maxLength={400}
              disabled={busy}
              onChange={(event) => edit("description", event.target.value)}
            />
          </label>
          <label>
            Instructions
            <textarea
              value={content.prompt}
              required
              maxLength={20_000}
              rows={10}
              disabled={busy}
              onChange={(event) => edit("prompt", event.target.value)}
            />
          </label>
          {current && (
            <details>
              <summary>Version history · v{current.version} active</summary>
              <ul className="task-workflow-versions">
                {[...draft.versions].reverse().map((version) => (
                  <li key={version.version}>
                    <button
                      type="button"
                      onClick={() => setPreviewVersion(version.version)}
                      aria-pressed={preview?.version === version.version}
                    >
                      v{version.version} · {new Date(version.approvedAt).toLocaleString()}
                      {version.restoredFrom ? ` · restored v${version.restoredFrom}` : ""}
                    </button>
                  </li>
                ))}
              </ul>
              {preview && (
                <section
                  className="task-workflow-version-preview"
                  aria-label={`Version ${preview.version} preview`}
                >
                  <strong>{preview.name}</strong>
                  <p>{preview.description}</p>
                  <pre>{preview.prompt}</pre>
                  <p>
                    Source task <code>{preview.sourceTaskId}</code>
                  </p>
                  {preview.version !== current.version && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void approve({ restoreVersion: preview.version })}
                    >
                      Approve restoring v{preview.version}
                    </button>
                  )}
                </section>
              )}
            </details>
          )}
          {saved && (
            <p role="status">
              Version {current?.version} saved. Use <code>/{draft.id}</code> in a new task in this
              workspace.
            </p>
          )}
          <div className="task-workflow-actions">
            <button type="button" disabled={busy} onClick={onClose}>
              {saved ? "Done" : "Cancel"}
            </button>
            {!saved && (
              <button type="submit" className="task-workflow-primary" disabled={busy}>
                {busy ? "Saving…" : current ? "Approve new version" : "Approve and save"}
              </button>
            )}
          </div>
        </form>
      )}
    </dialog>,
    document.body,
  );
}
