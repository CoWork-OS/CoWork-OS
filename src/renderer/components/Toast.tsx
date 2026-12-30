import {
  CircleAlert,
  CircleCheck,
  Info,
  Star,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import { ToastNotification } from "../../shared/types";

interface ToastContainerProps {
  toasts: ToastNotification[];
  onDismiss: (id: string) => void;
  onTaskClick?: (taskId: string) => void;
}

const TOAST_ICONS: Record<ToastNotification["type"], LucideIcon> = {
  success: CircleCheck,
  error: CircleAlert,
  warning: TriangleAlert,
  info: Info,
};

function renderToast(
  toast: ToastNotification,
  onDismiss: (id: string) => void,
  onTaskClick?: (taskId: string) => void,
) {
  const actions =
    toast.actions && toast.actions.length > 0 ? toast.actions : toast.action ? [toast.action] : [];
  const Icon = toast.icon === "star" ? Star : TOAST_ICONS[toast.type];

  return (
    <div
      key={toast.id}
      className="toast"
      onClick={() => toast.taskId && onTaskClick?.(toast.taskId)}
      style={{ cursor: toast.taskId ? "pointer" : "default" }}
    >
      <Icon
        className={`toast-icon toast-icon-${toast.icon ?? toast.type}`}
        size={16}
        aria-hidden="true"
      />
      <div className="toast-content">
        <div className="toast-title">{toast.title}</div>
        {toast.message && <div className="toast-message">{toast.message}</div>}
        {actions.length > 0 && (
          <div className="toast-actions">
            {actions.map((action, index) => (
              <button
                key={`${toast.id}-action-${index}`}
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
        title="Dismiss"
        aria-label="Dismiss notification"
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

export function ToastContainer({ toasts, onDismiss, onTaskClick }: ToastContainerProps) {
  if (toasts.length === 0) {
    return null;
  }

  // Approval/shell authorization toasts stay centered; everything else goes top-right
  const approvalToasts = toasts.filter((t) => t.approvalId);
  const regularToasts = toasts.filter((t) => !t.approvalId);

  return (
    <>
      {regularToasts.length > 0 && (
        <div className="toast-container toast-container-top-right">
          {regularToasts.map((toast) => renderToast(toast, onDismiss, onTaskClick))}
        </div>
      )}
      {approvalToasts.length > 0 && (
        <div className="toast-container toast-container-center">
          {approvalToasts.map((toast) => renderToast(toast, onDismiss, onTaskClick))}
        </div>
      )}
    </>
  );
}

export default ToastContainer;
