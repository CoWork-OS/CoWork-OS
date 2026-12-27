import { ToastNotification } from "../../shared/types";
import { useTranslation } from "../i18n/useTranslation";

interface ToastContainerProps {
  toasts: ToastNotification[];
  onDismiss: (id: string) => void;
  onTaskClick?: (taskId: string) => void;
}

function getToastIcon(type: ToastNotification["type"]): string {
  switch (type) {
    case "success":
      return "✓";
    case "error":
      return "!";
    case "info":
      return "i";
    default:
      return "?";
  }
}

function renderToast(
  toast: ToastNotification,
  onDismiss: (id: string) => void,
  onTaskClick: ((taskId: string) => void) | undefined,
  dismissLabel: string,
  dismissAria: string,
  language: string,
) {
  const actions =
    toast.actions && toast.actions.length > 0 ? toast.actions : toast.action ? [toast.action] : [];

  return (
    <div
      key={toast.id}
      className={`toast toast-${toast.type} ${actions.length > 0 ? "toast-with-action" : ""}`}
      onClick={() => toast.taskId && onTaskClick?.(toast.taskId)}
      style={{ cursor: toast.taskId ? "pointer" : "default" }}
    >
      <div className={`toast-icon toast-icon-${toast.type}`}>{getToastIcon(toast.type)}</div>
      <div className="toast-content">
        <div className="toast-title" lang={toast.language}>
          {toast.title}
        </div>
        {toast.message && (
          <div className="toast-message" lang={toast.messageLanguage}>
            {toast.message}
          </div>
        )}
        {actions.length > 0 && (
          <div className="toast-actions">
            {actions.map((action, index) => (
              <button
                key={`${toast.id}-action-${index}`}
                lang={toast.language}
                className={`toast-action-btn toast-action-btn-${action.variant || "primary"}`}
                onClick={(e) => {
                  e.stopPropagation();
                  action.callback();
                  if (action.dismissOnClick ?? true) {
                    onDismiss(toast.id);
                  }
                }}
              >
                {action.label}
              </button>
            ))}
          </div>
        )}
      </div>
      <button
        className="toast-dismiss"
        onClick={(e) => {
          e.stopPropagation();
          onDismiss(toast.id);
        }}
        title={dismissLabel}
        aria-label={dismissAria}
        lang={language}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M18 6L6 18M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
}

export function ToastContainer({ toasts, onDismiss, onTaskClick }: ToastContainerProps) {
  const { language, t } = useTranslation();
  if (toasts.length === 0) {
    return null;
  }
  const dismissLabel = t("conversation.composer.dismiss");
  const dismissAria = t("conversation.notices.dismissNotification");
  const render = (toast: ToastNotification) =>
    renderToast(toast, onDismiss, onTaskClick, dismissLabel, dismissAria, language);

  // Approval/shell authorization toasts stay centered; everything else goes top-right
  const approvalToasts = toasts.filter((t) => t.approvalId);
  const regularToasts = toasts.filter((t) => !t.approvalId);

  return (
    <>
      {regularToasts.length > 0 && (
        <div className="toast-container toast-container-top-right">
          {regularToasts.map((toast) => render(toast))}
        </div>
      )}
      {approvalToasts.length > 0 && (
        <div className="toast-container toast-container-center">
          {approvalToasts.map((toast) => render(toast))}
        </div>
      )}
    </>
  );
}

export default ToastContainer;
