import { renderRichTemplate } from "../../i18n/renderRichTemplate";
import { useTranslation } from "../../i18n/useTranslation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type {
  ApproveCompletedTaskSkill,
  CompletedTaskSkillDraft,
  SkillDraftContent,
} from "../../../shared/completed-task-skill";
import { conversationPanelCopy } from "../../i18n/conversation-panels";

import "./task-workflow-review.css";

interface SaveTaskAsSkillDialogProps {
  taskId: string;
  onClose: () => void;
  onSaved: () => void;
}

export function SaveTaskAsSkillDialog({ taskId, onClose, onSaved }: SaveTaskAsSkillDialogProps) {
  const { language, t } = useTranslation();
  const copy = conversationPanelCopy[language].saveSkill;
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
        if (!cancelled) setError(reason.message || t("conversationPanel.saveSkill.loadFailed"));
      });
    return () => {
      cancelled = true;
    };
  }, [taskId, copy]);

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
      // reason.message comes from the main process and is shown literally.
      setError(
        reason instanceof Error ? reason.message : t("conversationPanel.saveSkill.saveFailed"),
      );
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
      <h2 id="save-task-skill-title" lang={language}>
        {t("conversationPanel.saveSkill.title")}
      </h2>
      {error && <p role="alert">{error}</p>}
      {!draft || !content ? (
        <>
          {!error && (
            <p role="status" lang={language}>
              {t("conversationPanel.saveSkill.preparing")}
            </p>
          )}
          <div className="task-workflow-actions" lang={language}>
            <button type="button" onClick={onClose}>
              {t("conversationPanel.saveSkill.close")}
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
            {t("conversationPanel.saveSkill.workspace")} <strong>{draft.workspaceName}</strong> ·{" "}
            <code>/{draft.id}</code>
          </p>
          <p lang={language}>{t("conversationPanel.saveSkill.reviewSteps")}</p>
          <label>
            {t("conversationPanel.saveSkill.name")}
            <input
              value={content.name}
              required
              maxLength={100}
              disabled={busy}
              onChange={(event) => edit("name", event.target.value)}
            />
          </label>
          <label>
            {t("conversationPanel.saveSkill.description")}
            <input
              value={content.description}
              required
              maxLength={400}
              disabled={busy}
              onChange={(event) => edit("description", event.target.value)}
            />
          </label>
          <label>
            {t("conversationPanel.saveSkill.instructions")}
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
              <summary lang={language}>
                {t("conversationPanel.saveSkill.versionHistory", { version: current.version })}
              </summary>
              <ul className="task-workflow-versions">
                {[...draft.versions].reverse().map((version) => (
                  <li key={version.version}>
                    <button
                      type="button"
                      onClick={() => setPreviewVersion(version.version)}
                      aria-pressed={preview?.version === version.version}
                    >
                      v{version.version} · {new Date(version.approvedAt).toLocaleString()}
                      {version.restoredFrom
                        ? t("conversationPanel.saveSkill.restored", {
                            version: version.restoredFrom,
                          })
                        : ""}
                    </button>
                  </li>
                ))}
              </ul>
              {preview && (
                <section
                  className="task-workflow-version-preview"
                  aria-label={t("conversationPanel.saveSkill.versionPreview", {
                    version: preview.version,
                  })}
                >
                  <strong>{preview.name}</strong>
                  <p>{preview.description}</p>
                  <pre>{preview.prompt}</pre>
                  <p>
                    {t("conversationPanel.saveSkill.sourceTask")}{" "}
                    <code>{preview.sourceTaskId}</code>
                  </p>
                  {preview.version !== current.version && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void approve({ restoreVersion: preview.version })}
                    >
                      {t("conversationPanel.saveSkill.approveRestoring", {
                        version: preview.version,
                      })}
                    </button>
                  )}
                </section>
              )}
            </details>
          )}
          {saved && (
            <p role="status" lang={language}>
              {renderRichTemplate(t("conversationPanel.saveSkill.saved"), {
                version: current?.version ?? 0,
                command: <code>/{draft.id}</code>,
              })}
            </p>
          )}
          <div className="task-workflow-actions" lang={language}>
            <button type="button" disabled={busy} onClick={onClose}>
              {saved
                ? t("conversationPanel.saveSkill.done")
                : t("conversationPanel.saveSkill.cancel")}
            </button>
            {!saved && (
              <button type="submit" className="task-workflow-primary" disabled={busy}>
                {busy
                  ? t("conversationPanel.saveSkill.saving")
                  : current
                    ? t("conversationPanel.saveSkill.approveNewVersion")
                    : t("conversationPanel.saveSkill.approveAndSave")}
              </button>
            )}
          </div>
        </form>
      )}
    </dialog>,
    document.body,
  );
}
