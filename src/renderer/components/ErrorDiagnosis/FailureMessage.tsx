import type { ReactNode } from "react";
import "./error-diagnosis.css";

/** A failure in plain words: what happened, what to do, and optionally the next steps. */
export function FailureMessage({
  title,
  detail,
  reason,
  alert = false,
  children,
}: {
  title: string;
  detail?: string;
  /** The failure in the provider's or tool's own words. */
  reason?: string;
  /** Announce the message to screen readers when it appears. */
  alert?: boolean;
  /** The next steps, as buttons. */
  children?: ReactNode;
}) {
  return (
    <div className="error-diagnosis" role="group" aria-label="What happened">
      <div className="error-diagnosis-text" role={alert ? "alert" : undefined}>
        <div className="error-diagnosis-title">{title}</div>
        {detail && <div className="error-diagnosis-detail">{detail}</div>}
        {reason && <div className="error-diagnosis-reason">{reason}</div>}
      </div>
      {children}
    </div>
  );
}
