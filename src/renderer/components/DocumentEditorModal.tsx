import { useTranslation } from "../i18n/useTranslation";
import { getLanguage, type SupportedLanguage } from "../i18n";
import { translate, type Translator } from "../i18n/catalog";
import { classifyRunOutcome } from "../../shared/run-outcome";
import { describeOutcomeFollowUp } from "../../shared/run-outcome-presentation";
import { localizeOutcomeFollowUp, localizeOutcomeLabel } from "../utils/localized-status";
import { getEffectiveTaskEventType } from "../utils/task-event-compat";
import { ModalDialog } from "./ModalDialog";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type {
  DocumentEditSelection,
  DocumentEditorSession,
  DocxBlockSelection,
  PdfRegionSelection,
  Task,
  TaskEvent,
} from "../../shared/types";
import { DOCXDocumentSurface } from "./DOCXDocumentSurface";
import { PDFDocumentSurface } from "./PDFDocumentSurface";
import { ipcErrorMessage } from "../utils/ipc-error-message";

type DocumentEditorModalProps = {
  filePath: string;
  artifactId?: string;
  workspacePath?: string;
  initialFileActions?: (showingOriginal: boolean) => ReactNode;
  onClose: () => void;
};

type TaskFeedItem = {
  text: string;
  kind: "log" | "tool" | "output" | "status";
};

function summarizeTaskEvent(
  event: TaskEvent,
  t: Translator,
  language: SupportedLanguage,
): TaskFeedItem | null {
  const type = getEffectiveTaskEventType(event);
  if (type === "log") {
    const msg = String((event.payload as Any)?.message || "").trim();
    if (!msg) return null;
    return { text: msg, kind: "log" };
  }
  if (type === "tool_call") {
    const tool = String((event.payload as Any)?.tool || "unknown");
    return { text: t("conversationFlow.toolLabels.usingTool", { name: tool }), kind: "tool" };
  }
  if (type === "file_created" || type === "artifact_created") {
    const path = String((event.payload as Any)?.path || "");
    const name = path.split("/").pop() || path;
    return { text: t("documentEditor.created", { name }), kind: "output" };
  }
  if (type === "task_status" || type === "task_completed") {
    const status = type === "task_completed" ? "completed" : String(event.payload?.status || "");
    if (!status) return null;
    const snapshot = { ...event.payload, status };
    const outcome = classifyRunOutcome(snapshot);
    return {
      text: outcome.successful
        ? t("documentEditor.applied")
        : [
            localizeOutcomeLabel(language, outcome.label),
            localizeOutcomeFollowUp(language, describeOutcomeFollowUp(snapshot, outcome)),
          ]
            .filter(Boolean)
            .join(" · "),
      kind: "status",
    };
  }
  return null;
}

function isPdfSelection(selection: DocumentEditSelection | null): selection is PdfRegionSelection {
  return selection?.kind === "pdf";
}

function isDocxSelection(selection: DocumentEditSelection | null): selection is DocxBlockSelection {
  return selection?.kind === "docx";
}

export function DocumentEditorModal({
  filePath,
  artifactId,
  workspacePath,
  initialFileActions,
  onClose,
}: DocumentEditorModalProps) {
  const { t, language } = useTranslation();
  const [session, setSession] = useState<DocumentEditorSession | null>(null);
  const [selection, setSelection] = useState<DocumentEditSelection | null>(null);
  const [instruction, setInstruction] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [activeTask, setActiveTask] = useState<Task | null>(null);
  const [taskEvents, setTaskEvents] = useState<TaskEvent[]>([]);
  const taskFeedRef = useRef<HTMLDivElement | null>(null);
  const taskWatchTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const taskWatchPathRef = useRef<string | null>(null);
  const [originalResolvedPath, setOriginalResolvedPath] = useState<string>();

  const loadSession = async (targetPath = filePath) => {
    setLoading(true);
    setError(null);
    setOpenError(null);
    try {
      const registeredArtifactId =
        artifactId &&
        (targetPath === filePath || targetPath === originalResolvedPath
          ? artifactId
          : session?.versions.find((version) => version.path === targetPath)?.artifactId);
      const result = await window.electronAPI.openDocumentEditorSession({
        filePath: targetPath,
        workspacePath,
        ...(registeredArtifactId ? { artifactId: registeredArtifactId } : {}),
      });
      if (targetPath === filePath && initialFileActions) setOriginalResolvedPath(result.filePath);
      setSession(result);
      setSelection(null);
    } catch (loadError: unknown) {
      setError(
        ipcErrorMessage(loadError) || translate(getLanguage(), "documentEditor.openEditorFailed"),
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSession();
  }, [filePath, workspacePath, artifactId]);

  useEffect(() => {
    if (!activeTask?.id || !window.electronAPI?.onTaskEvent) return;
    const unsubscribe = window.electronAPI.onTaskEvent((event: TaskEvent) => {
      if (event.taskId === activeTask.id) setTaskEvents((prev) => [...prev, event]);
    });
    return unsubscribe;
  }, [activeTask?.id, filePath, session?.currentPath]);

  useEffect(() => {
    const stopWatching = () => {
      if (taskWatchTimerRef.current) {
        clearInterval(taskWatchTimerRef.current);
        taskWatchTimerRef.current = null;
      }
    };

    if (!activeTask?.id || !window.electronAPI?.getTask) {
      stopWatching();
      return stopWatching;
    }

    const watchPath = taskWatchPathRef.current || session?.currentPath || filePath;
    let settled = false;
    let reading = false;

    const pollTask = async () => {
      if (settled || reading) return;
      reading = true;
      try {
        const latestTask = (await window.electronAPI.getTask(activeTask.id)) as Task | null;
        if (settled || !latestTask) return;
        setActiveTask(latestTask);
        const outcome = classifyRunOutcome(latestTask);
        if (outcome.exitCode !== null) {
          settled = true;
          stopWatching();
          if (outcome.successful || outcome.kind === "partial") {
            await loadSession(watchPath);
          }
        }
      } catch {
        // Keep polling while the task is being created.
      } finally {
        reading = false;
      }
    };

    void pollTask();
    taskWatchTimerRef.current = setInterval(() => {
      void pollTask();
    }, 500);

    return () => {
      settled = true;
      stopWatching();
    };
  }, [activeTask?.id, filePath, session?.currentPath]);

  const taskFeed = useMemo(
    () =>
      taskEvents
        .map((event) => summarizeTaskEvent(event, t, language))
        .filter((value): value is TaskFeedItem => Boolean(value))
        .slice(-20),
    [taskEvents, t, language],
  );

  useEffect(() => {
    const el = taskFeedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [taskFeed]);

  const outcome = activeTask && classifyRunOutcome(activeTask);
  const canSubmit =
    session !== null &&
    selection !== null &&
    instruction.trim().length > 0 &&
    ((isPdfSelection(selection) && selection.w > 0 && selection.h > 0) ||
      (isDocxSelection(selection) && selection.blockIds.length > 0));

  const handleSubmit = async () => {
    if (!session || !selection || !instruction.trim()) return;
    setSubmitting(true);
    setError(null);
    setTaskEvents([]);
    try {
      taskWatchPathRef.current = session.currentPath;
      const task = (await window.electronAPI.startDocumentEditTask({
        sessionId: session.sessionId,
        selection,
        instruction: instruction.trim(),
      })) as Task;
      setActiveTask(task);
      setInstruction("");
    } catch (submitError: unknown) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : translate(getLanguage(), "documentEditor.startEditFailed"),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const showingOriginal =
    !!session && !loading && !error && session.currentPath === originalResolvedPath;
  const actionPath = artifactId
    ? !loading && !error
      ? session?.currentPath
      : undefined
    : session?.currentPath || filePath;
  const openExternally = async () => {
    if (!actionPath) return;
    try {
      const currentVersionId = showingOriginal
        ? artifactId
        : session?.versions.find((version) => version.path === actionPath)?.artifactId;
      const message =
        artifactId && currentVersionId
          ? await window.electronAPI.openFile(actionPath, workspacePath, currentVersionId)
          : await window.electronAPI.openFile(actionPath, workspacePath);
      setOpenError(message || null);
    } catch (reason) {
      setOpenError(
        ipcErrorMessage(reason) || translate(getLanguage(), "documentEditor.openFailed"),
      );
    }
  };
  return createPortal(
    <div className="file-viewer-overlay" onClick={onClose}>
      <ModalDialog
        onClose={onClose}
        aria-label={t("documentEditor.modal")}
        lang={language}
        className="document-editor-modal"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="document-editor-header">
          <div>
            <div className="document-editor-title">
              {session?.currentFileName || t("documentEditor.modal")}
            </div>
            <div className="document-editor-subtitle">
              {session?.fileType === "pdf"
                ? t("documentEditor.selectPdf")
                : t("documentEditor.selectDocx")}
            </div>
          </div>
          <div className="document-editor-header-actions">
            <button
              className="file-viewer-action-btn"
              onClick={() => void openExternally()}
              disabled={!actionPath}
              title={t("documentEditor.openInApp")}
            >
              {t("artifactViewer.open")}
            </button>
            <button className="file-viewer-action-btn file-viewer-close-btn" onClick={onClose}>
              {t("artifactViewer.close")}
            </button>
          </div>
        </div>

        {initialFileActions?.(showingOriginal)}
        {openError && (
          <p className="file-viewer-action-error" role="alert">
            {openError}
          </p>
        )}
        <div className="document-editor-body">
          <div className="document-editor-main">
            {loading ? (
              <div className="document-editor-empty">{t("documentEditor.loadingModal")}</div>
            ) : error ? (
              <div className="document-editor-error">{error}</div>
            ) : session?.fileType === "pdf" && session.pdfDataBase64 ? (
              <PDFDocumentSurface
                fileName={session.currentFileName}
                pdfDataBase64={session.pdfDataBase64}
                selection={isPdfSelection(selection) ? selection : null}
                onSelectionChange={setSelection}
              />
            ) : session?.fileType === "docx" ? (
              <DOCXDocumentSurface
                blocks={session.docxBlocks || []}
                selection={isDocxSelection(selection) ? selection : null}
                onSelectionChange={setSelection}
              />
            ) : (
              <div className="document-editor-empty">{t("documentEditor.notEditable")}</div>
            )}
          </div>

          <aside className="document-editor-sidebar">
            <div className="document-editor-panel">
              <div className="document-editor-panel-title">{t("documentEditor.versions")}</div>
              <div className="document-editor-versions">
                {(session?.versions || []).map((version) => (
                  <button
                    key={version.path}
                    type="button"
                    className={`document-editor-version-btn ${version.isCurrent ? "active" : ""}`}
                    onClick={() => void loadSession(version.path)}
                  >
                    <span>{version.fileName}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="document-editor-panel">
              <div className="document-editor-panel-title">{t("documentEditor.selection")}</div>
              <div className="document-editor-selection-copy">
                {selection?.excerpt || t("documentEditor.selectionHint")}
              </div>
            </div>

            {session?.fileType === "pdf" && session.pdfReviewSummary && (
              <div className="document-editor-panel">
                <div className="document-editor-panel-title">{t("documentEditor.pdfReview")}</div>
                <div className="document-editor-pdf-stats">
                  <div>
                    <span>{t("documentEditor.pages")}</span>
                    <strong>{session.pdfReviewSummary.pageCount}</strong>
                  </div>
                  <div>
                    <span>{t("documentEditor.native")}</span>
                    <strong>{session.pdfReviewSummary.nativeTextPages}</strong>
                  </div>
                  <div>
                    <span>OCR</span>
                    <strong>{session.pdfReviewSummary.ocrPages}</strong>
                  </div>
                  {session.pdfReviewSummary.extractionMode && (
                    <div>
                      <span>{t("documentEditor.mode")}</span>
                      <strong>{session.pdfReviewSummary.extractionMode}</strong>
                    </div>
                  )}
                </div>
                <div className="document-editor-pdf-pages">
                  {session.pdfReviewSummary.pages.slice(0, 4).map((page) => (
                    <div key={page.pageIndex} className="document-editor-pdf-page">
                      <div className="document-editor-pdf-page-label">
                        {t("pdfPreview.page", { page: page.pageIndex + 1 })}
                        {page.usedOcr ? t("documentEditor.ocrSuffix") : ""}
                        {page.truncated ? t("documentEditor.excerptSuffix") : ""}
                      </div>
                      <div className="document-editor-pdf-page-text">{page.text}</div>
                    </div>
                  ))}
                </div>
                {session.pdfReviewSummary.truncatedPages && (
                  <div className="document-editor-pdf-note">
                    {t("documentEditor.truncatedPages")}
                  </div>
                )}
                {session.pdfReviewSummary.imageHeavy && (
                  <div className="document-editor-pdf-note">{t("documentEditor.imageHeavy")}</div>
                )}
              </div>
            )}

            <div className="document-editor-panel">
              <div className="document-editor-panel-title">
                {t("documentEditor.describeChange")}
              </div>
              <textarea
                className="document-editor-textarea"
                value={instruction}
                onChange={(event) => setInstruction(event.target.value)}
                placeholder={t("documentEditor.instructionPlaceholder")}
              />
              <button
                type="button"
                className="document-editor-submit"
                onClick={() => void handleSubmit()}
                disabled={!canSubmit || submitting}
              >
                {submitting ? t("documentEditor.starting") : t("documentEditor.apply")}
              </button>
            </div>

            <div className="document-editor-panel">
              <div className="document-editor-panel-title">{t("documentEditor.timeline")}</div>
              {activeTask ? (
                <>
                  <div className="document-editor-task-header">
                    <span className="document-editor-task-name">{activeTask.title}</span>
                    <span
                      className={`document-editor-task-badge document-editor-task-badge--${outcome?.successful ? "completed" : outcome?.exitCode === null ? "executing" : "paused"}`}
                    >
                      {(activeTask.status === "executing" || activeTask.status === "planning") && (
                        <span className="document-editor-spinner" />
                      )}
                      {outcome?.label}
                    </span>
                  </div>
                  <div className="document-editor-task-feed" ref={taskFeedRef}>
                    {taskFeed.length === 0 ? (
                      <div className="document-editor-task-item document-editor-task-item--status">
                        {outcome && outcome.exitCode !== null
                          ? localizeOutcomeFollowUp(
                              language,
                              describeOutcomeFollowUp(activeTask, outcome),
                            ) || localizeOutcomeLabel(language, outcome.label)
                          : t("documentEditor.waiting")}
                      </div>
                    ) : (
                      taskFeed.map((item, index) => (
                        <div
                          key={`${item.text}-${index}`}
                          className={`document-editor-task-item document-editor-task-item--${item.kind}`}
                        >
                          <span className="document-editor-task-item-dot" />
                          <span>{item.text}</span>
                        </div>
                      ))
                    )}
                  </div>
                </>
              ) : (
                <div className="document-editor-task-empty">{t("documentEditor.noTask")}</div>
              )}
            </div>
          </aside>
        </div>
      </ModalDialog>
    </div>,
    document.body,
  );
}
