import type { ReactNode } from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import "./task-notice.css";

export type NoticeTone = "danger" | "warning" | "success" | "info" | "neutral";

function defaultIcon(tone: NoticeTone): ReactNode {
  if (tone === "success") return <CheckCircle2 />;
  if (tone === "info" || tone === "neutral") return <Info />;
  return <AlertCircle />;
}

/** The inside of a notice card: an icon, the message beside it, and controls at the right. */
export function NoticeLayout({
  tone,
  icon,
  side,
  children,
}: {
  tone: NoticeTone;
  icon?: ReactNode;
  side?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={`task-notice-main tone-${tone}`}>
      <span className="task-notice-icon" aria-hidden="true">
        {icon ?? defaultIcon(tone)}
      </span>
      {children}
      {side && <div className="task-notice-side">{side}</div>}
    </div>
  );
}

/** The one card for anything the app has to say around a task. */
export function TaskNotice({
  onDismiss,
  className = "",
  label,
  busy,
  ...layout
}: {
  tone: NoticeTone;
  icon?: ReactNode;
  children: ReactNode;
  onDismiss?: () => void;
  className?: string;
  /** Names the card as a region, for cards that hold controls of their own. */
  label?: string;
  busy?: boolean;
}) {
  const Tag = label ? "section" : "div";
  return (
    <Tag className={`task-notice ${className}`.trim()} aria-label={label} aria-busy={busy}>
      <NoticeLayout
        {...layout}
        side={
          onDismiss && (
            <button
              type="button"
              className="task-notice-dismiss"
              onClick={onDismiss}
              title="Dismiss"
              aria-label="Dismiss"
            >
              <X size={14} aria-hidden="true" />
            </button>
          )
        }
      />
    </Tag>
  );
}

/** A notice's message: what happened, what to do, and optionally the next steps. */
export function NoticeMessage({
  title,
  detail,
  reason,
  role,
  label,
  className = "",
  children,
}: {
  title: ReactNode;
  detail?: ReactNode;
  /** A failure in the provider's or tool's own words. */
  reason?: string;
  /** How screen readers announce the text when it appears. */
  role?: "alert" | "status";
  label?: string;
  className?: string;
  /** Anything below the text, such as NoticeActions. */
  children?: ReactNode;
}) {
  return (
    <div
      className={`notice-message ${className}`.trim()}
      role={label ? "group" : undefined}
      aria-label={label}
    >
      <div className="notice-text" role={role}>
        <div className="notice-title">{title}</div>
        {detail && <div className="notice-detail">{detail}</div>}
        {reason && <div className="notice-reason">{reason}</div>}
      </div>
      {children}
    </div>
  );
}

/** The next steps, as buttons with the `notice-btn` class. The main one also has `primary`. */
export function NoticeActions({ children }: { children: ReactNode }) {
  return <div className="notice-actions">{children}</div>;
}
