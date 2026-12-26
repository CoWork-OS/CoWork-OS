import { useCallback, useEffect, useRef, useState } from "react";
import {
  claudeCodeLimitLabel,
  type ClaudeCodeLimits,
  type ClaudeCodeState,
} from "../../shared/claude-code-runtime";
import {
  currentLimitNotice,
  formatLimitTime,
  summarizeClaudeCodeLimits,
} from "../claude-code/limits-text";
import { usePageVisible } from "../hooks/usePageVisible";
import { useDismissable } from "./calm/useDismissable";
import "./claude-code.css";

export function ClaudeCodeLimitsView({
  limits,
  busy,
  onRefresh,
}: {
  limits: ClaudeCodeLimits;
  busy: boolean;
  onRefresh: () => void;
}) {
  const notice = currentLimitNotice(limits);
  const noticeText = notice?.usingExtraUsage
    ? "Claude Code reports that extra usage is being used. Anthropic bills it separately from your plan."
    : notice?.status === "rejected"
      ? `${notice.window ?? "A plan limit"} was reached${notice.resetsAt ? `; it resets ${formatLimitTime(notice.resetsAt)}` : ""}.`
      : notice?.status === "allowed_warning"
        ? `${notice.window ?? "A plan limit"} is almost reached${notice.resetsAt ? `; it resets ${formatLimitTime(notice.resetsAt)}` : ""}.`
        : null;
  return (
    <div className="claude-code-limits">
      <div className="claude-code-row">
        <h4>Plan limits</h4>
        <button
          type="button"
          className="button-secondary button-small"
          disabled={busy}
          onClick={onRefresh}
        >
          {busy ? "Checking…" : "Refresh"}
        </button>
      </div>
      {noticeText && (
        <p className="claude-code-warning" role="status">
          {noticeText}
        </p>
      )}
      {limits.windows.map((window) => (
        <div className="claude-code-limit" key={`${window.kind}:${window.scope ?? ""}`}>
          <div className="claude-code-limit-text">
            <span>{claudeCodeLimitLabel(window)}</span>
            <span>
              {Math.round(window.percent)}% used
              {window.resetsAt ? ` · resets ${formatLimitTime(window.resetsAt)}` : ""}
            </span>
          </div>
          <div
            className={`claude-code-bar ${window.severity}`}
            role="progressbar"
            aria-label={claudeCodeLimitLabel(window)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(window.percent)}
          >
            <span style={{ width: `${window.percent}%` }} />
          </div>
        </div>
      ))}
      {limits.extraUsage && (
        <p className="settings-description">
          Extra usage is {limits.extraUsage.enabled ? "on" : "off"} for your account
          {limits.extraUsage.enabled && limits.extraUsage.percent !== undefined
            ? `; ${Math.round(limits.extraUsage.percent)}% of this month's extra budget is used`
            : ""}
          .
        </p>
      )}
      {limits.state === "not_applicable" && (
        <p className="settings-description">
          This sign-in has no plan limits to show. Usage is billed by the provider behind it.
        </p>
      )}
      {limits.state === "unavailable" && (
        <p className="settings-description">
          Claude Code did not report readable limits. Run /usage in Claude Code to see them.
        </p>
      )}
      {limits.state === "unchecked" && !busy && (
        <p className="settings-description">Not checked yet.</p>
      )}
      {limits.state === "available" && (
        <p className="settings-description">
          Reported by Claude Code
          {limits.checkedAt ? ` at ${formatLimitTime(limits.checkedAt)}` : ""}
          {limits.refreshFailed ? "; the last refresh failed" : ""}. The figures cover all your use,
          also outside CoWork, and may lag.
        </p>
      )}
    </div>
  );
}

const RADIUS = 6;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
/** How often an open session asks for new figures. Each read starts the program once. */
const READ_INTERVAL_MS = 10 * 60 * 1000;

/**
 * Asks for the figures now and while the session stays on screen. Otherwise they come only when a turn
 * ends, so after a restart the ring would be missing for as long as the next turn takes. The main
 * process leaves at least five minutes between two reads. Returns the way to stop.
 */
export function keepLimitsCurrent(): () => void {
  const read = () => {
    void window.electronAPI.getClaudeCodeLimits?.({ refresh: false }).catch(() => {});
  };
  read();
  const timer = window.setInterval(read, READ_INTERVAL_MS);
  return () => window.clearInterval(timer);
}

/**
 * Beside the task type of a Claude Code session: a ring filled as far as the fullest plan limit.
 * A click opens every limit. Nothing is drawn while Claude Code has reported nothing current.
 */
export function ClaudeCodeLimitRing({ state }: { state: ClaudeCodeState | null }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismissable(ref, open, close);
  // A limit's reset time passes without any event, so look again now and then.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [state]);

  const signedIn = Boolean(state?.enabled && state.status?.signedIn);
  const shown = usePageVisible() && signedIn;
  useEffect(() => (shown ? keepLimitsCurrent() : undefined), [shown]);

  const summary = state ? summarizeClaudeCodeLimits(state.limits, now) : null;
  if (!state || !summary) return null;

  // New figures reach `state` through the limits event; the answer itself isn't needed.
  const load = async (refresh: boolean) => {
    setBusy(true);
    setFailed(false);
    try {
      await window.electronAPI.getClaudeCodeLimits?.({ refresh });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const label = `Plan limits: ${summary.text}`;
  return (
    <div className="claude-code-popover-wrap" ref={ref}>
      <button
        type="button"
        className={`claude-code-ring ${summary.tone}`}
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          if (!open) void load(false);
        }}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <circle className="claude-code-ring-track" cx="8" cy="8" r={RADIUS} />
          {summary.percent > 0 && (
            <circle
              className="claude-code-ring-fill"
              cx="8"
              cy="8"
              r={RADIUS}
              strokeDasharray={`${(summary.percent / 100) * CIRCUMFERENCE} ${CIRCUMFERENCE}`}
              transform="rotate(-90 8 8)"
            />
          )}
        </svg>
      </button>
      {open && (
        <div
          className="claude-code-popover right"
          role="dialog"
          aria-label="Claude Code plan limits"
        >
          <ClaudeCodeLimitsView
            limits={state.limits}
            busy={busy}
            onRefresh={() => void load(true)}
          />
          {failed && (
            <p className="claude-code-warning" role="alert">
              Could not refresh the limits.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
