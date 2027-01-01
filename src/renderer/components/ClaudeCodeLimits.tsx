import { useCallback, useEffect, useRef, useState } from "react";
import {
  claudeCodeLimitLabel,
  type ClaudeCodeLimits,
  type ClaudeCodeState,
} from "../../shared/claude-code-runtime";
import {
  currentLimitNotice,
  formatLimitAge,
  formatLimitTime,
  hasReset,
  limitsAreDue,
  summarizeClaudeCodeLimits,
  type ClaudeCodeLimitSummary,
} from "../claude-code/limits-text";
import { usePageVisible } from "../hooks/usePageVisible";
import { useDismissable } from "./calm/useDismissable";
import "./claude-code.css";

/** Measurements by users, collected in Claude Code's own issue tracker. */
const CLAUDE_P_LIMIT_REPORT = "https://github.com/anthropics/claude-code/issues/97074";

/** One bar for each plan limit. */
export function LimitRows({ limits, now }: { limits: ClaudeCodeLimits; now: number }) {
  return limits.windows.map((window) => {
    const key = `${window.kind}:${window.scope ?? ""}`;
    // The figure is from before the reset. There is no right one until the next read.
    if (hasReset(window, now)) {
      return (
        <div className="claude-code-limit" key={key}>
          <div className="claude-code-limit-text">
            <span>{claudeCodeLimitLabel(window)}</span>
            <span>Reset {formatLimitTime(window.resetsAt!, now)} · no new figure yet</span>
          </div>
          <div className="claude-code-bar" aria-hidden="true" />
        </div>
      );
    }
    return (
      <div className="claude-code-limit" key={key}>
        <div className="claude-code-limit-text">
          <span>{claudeCodeLimitLabel(window)}</span>
          <span>
            {Math.round(window.percent)}% used
            {window.resetsAt ? ` · resets ${formatLimitTime(window.resetsAt, now)}` : ""}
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
    );
  });
}

export function ClaudeCodeLimitsView({
  limits,
  busy,
  now,
  onRefresh,
}: {
  limits: ClaudeCodeLimits;
  busy: boolean;
  /** From useCurrentLimits, so ages and passed reset times stay right while it is open. */
  now: number;
  onRefresh: () => void;
}) {
  const notice = currentLimitNotice(limits, now);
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
          disabled={busy || limits.stopped}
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
      <LimitRows limits={limits} now={now} />
      {limits.unreadable ? (
        <p className="claude-code-warning">
          Claude Code reported {limits.unreadable} more{" "}
          {limits.unreadable === 1 ? "limit" : "limits"} that CoWork OS can't read. Run /usage in
          Claude Code to see everything.
        </p>
      ) : null}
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
          {limits.stopped
            ? "This version of Claude Code would use a model call to report its limits, so CoWork OS stopped asking."
            : "Claude Code did not report readable limits."}{" "}
          Run /usage in Claude Code to see them.
        </p>
      )}
      {limits.state === "unchecked" && !busy && (
        <p className="settings-description">Not checked yet.</p>
      )}
      {limits.state === "available" && (
        <p className="settings-description">
          Read from Claude Code
          {limits.checkedAt
            ? ` ${formatLimitAge(limits.checkedAt, now)}, at ${formatLimitTime(limits.checkedAt, now)}`
            : ""}
          . Your use since then is not included. The figures cover all your use, also outside CoWork
          OS.
        </p>
      )}
      {limits.state === "available" && (
        <p className="settings-description">
          Your 5-hour limit can run out sooner here than in a terminal. CoWork OS starts Claude Code
          with <code>claude -p</code>, and people who compared the two measured about 1.5 to 2 times
          the use for the same work. Anthropic hasn't confirmed or explained it.{" "}
          <button
            type="button"
            className="claude-code-link"
            onClick={() => void window.electronAPI.openExternal(CLAUDE_P_LIMIT_REPORT)}
          >
            Read the report
          </button>
        </p>
      )}
      {limits.failedAt !== undefined && !limits.stopped && (
        <p className="claude-code-warning" role="status">
          The last refresh, at {formatLimitTime(limits.failedAt, now)}, failed.
          {limits.retryAt !== undefined && limits.retryAt > now
            ? ` CoWork OS tries again after ${formatLimitTime(limits.retryAt, now)}.`
            : ""}
        </p>
      )}
    </div>
  );
}

const RADIUS = 6;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
/** How often the figures on screen are looked at. They are read again only when that is due. */
const LOOK_INTERVAL_MS = 60 * 1000;

/**
 * Asks for the figures now, and again whenever those on screen are five minutes old or a limit has
 * reset. Each read starts the program once; the main process keeps them apart. Returns the way to stop.
 */
export function keepLimitsCurrent(
  current: () => ClaudeCodeLimits | undefined,
  read: () => void = () => {
    void window.electronAPI.getClaudeCodeLimits?.({ refresh: false }).catch(() => {});
  },
): () => void {
  read();
  const timer = window.setInterval(() => {
    if (limitsAreDue(current(), Date.now())) read();
  }, LOOK_INTERVAL_MS);
  return () => window.clearInterval(timer);
}

/** Keeps shown figures current while `active` and the window is visible, and returns the time. */
export function useCurrentLimits(
  limits: ClaudeCodeLimits | undefined,
  active: boolean,
  read?: () => void,
): number {
  // Ages grow and reset times pass without any event, so look again now and then.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), LOOK_INTERVAL_MS / 2);
    return () => window.clearInterval(timer);
  }, [limits]);
  const latest = useRef(limits);
  latest.current = limits;
  const shown = usePageVisible() && active;
  useEffect(
    () => (shown ? keepLimitsCurrent(() => latest.current, read) : undefined),
    [shown, read],
  );
  return now;
}

/** A ring filled as far as the fullest plan limit. A click opens every limit. */
export function LimitRingButton({
  summary,
  open,
  onClick,
}: {
  summary: ClaudeCodeLimitSummary;
  open: boolean;
  onClick: () => void;
}) {
  const label = `Plan limits: ${summary.text}`;
  return (
    <button
      type="button"
      className={`claude-code-ring ${summary.tone}`}
      title={label}
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={onClick}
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
  );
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
  const signedIn = Boolean(state?.enabled && state.status?.signedIn);
  const now = useCurrentLimits(state?.limits, signedIn);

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
  return (
    <div className="claude-code-popover-wrap" ref={ref}>
      <LimitRingButton
        summary={summary}
        open={open}
        onClick={() => {
          setOpen(!open);
          if (!open) void load(false);
        }}
      />
      {open && (
        <div
          className="claude-code-popover right"
          role="dialog"
          aria-label="Claude Code plan limits"
        >
          <ClaudeCodeLimitsView
            limits={state.limits}
            busy={busy}
            now={now}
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
