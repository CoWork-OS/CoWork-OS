import { useTranslation } from "../../i18n/useTranslation";
import { useState } from "react";
import type { MouseEvent } from "react";

/**
 * Undo for the change the agent made at a place the user pointed to: restores the revision the
 * user pointed at. The main process refuses when the file changed again since.
 */
export function AnnotationUndoButton({
  annotationId,
  undoToken,
}: {
  annotationId: string;
  undoToken: string;
}) {
  const { language, t } = useTranslation();

  const [state, setState] = useState<"idle" | "working" | "done" | "failed">("idle");
  const [error, setError] = useState("");
  if (typeof window === "undefined" || !window.electronAPI?.undoAnnotationChange) return null;
  if (state === "done")
    return (
      <span className="annotation-undo-status" lang={language}>
        {t("conversationPanel.annotationUndo.undone")}
      </span>
    );

  const undo = async (event: MouseEvent) => {
    event.stopPropagation();
    setState("working");
    setError("");
    try {
      const result = await window.electronAPI.undoAnnotationChange(annotationId, undoToken);
      if (result.ok) {
        setState("done");
      } else {
        setState("failed");
        // result.error comes from the main process and is shown literally.
        setError(result.error || t("conversationPanel.annotationUndo.failed"));
      }
    } catch (caught) {
      setState("failed");
      setError(
        caught instanceof Error ? caught.message : t("conversationPanel.annotationUndo.failed"),
      );
    }
  };

  return (
    <>
      <button
        type="button"
        className="annotation-undo-btn"
        onClick={(event) => void undo(event)}
        disabled={state === "working"}
        lang={language}
      >
        {state === "working"
          ? t("conversationPanel.annotationUndo.undoing")
          : t("conversationPanel.annotationUndo.undo")}
      </button>
      {state === "failed" && error && (
        <span className="annotation-undo-error" role="status">
          {error}
        </span>
      )}
    </>
  );
}
