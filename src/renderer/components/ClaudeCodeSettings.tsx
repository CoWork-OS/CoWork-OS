import { useCallback, useEffect, useState } from "react";
import {
  CLAUDE_CODE_DISCLOSURE,
  CLAUDE_CODE_DISCLOSURE_VERSION,
  CLAUDE_CODE_MIN_VERSION,
  CLAUDE_CODE_SIGN_IN_COMMAND,
  CLAUDE_CODE_SIGN_IN_LABELS,
  claudeCodeLimitLabel,
  type ClaudeCodeLimits,
  type ClaudeCodeState,
  type ClaudeCodeStatus,
} from "../../shared/claude-code-runtime";
import { announceClaudeCodeState, claudeCodeAvailable } from "../claude-code/use-claude-code";
import { currentLimitNotice, formatLimitTime } from "../claude-code/limits-text";
import "./claude-code.css";

const DOCS_URL = "https://github.com/CoWork-OS/CoWork-OS/blob/main/docs/claude-code-runtime.md";

/** One sentence on what the check found, and what to do about it. */
export function describeClaudeCodeStatus(status: ClaudeCodeStatus): {
  text: string;
  tone: "ok" | "action";
} {
  if (!status.installed) {
    return {
      text: "Claude Code was not found on this computer. Install it from Anthropic, then check again.",
      tone: "action",
    };
  }
  if (status.problem === "version_unreadable") {
    return { text: "The installed Claude Code did not report its version.", tone: "action" };
  }
  if (!status.supported) {
    return {
      text: `Version ${status.version ?? "unknown"} is installed. CoWork needs ${CLAUDE_CODE_MIN_VERSION} or newer. Update Claude Code, then check again.`,
      tone: "action",
    };
  }
  if (status.problem === "sign_in_unreadable") {
    return { text: "Claude Code did not say whether it is signed in.", tone: "action" };
  }
  if (!status.signedIn) {
    return {
      text: `Version ${status.version} is installed but not signed in. CoWork doesn't sign in for you: run this command in your own terminal, then check again.`,
      tone: "action",
    };
  }
  return {
    text: `Version ${status.version} is ready. Signed in with: ${CLAUDE_CODE_SIGN_IN_LABELS[status.method]}.`,
    tone: "ok",
  };
}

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

/**
 * Settings > AI & Models > Claude Code: run tasks in the person's own installed Claude Code. It
 * is off until they accept the notice, and signing in happens in their terminal, never here.
 */
export function ClaudeCodeSettings() {
  const available = claudeCodeAvailable();
  const [state, setState] = useState<ClaudeCodeState | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState<"" | "status" | "switch">("");
  // Separate from `busy`: turning the runtime on starts a limits read that outlasts it.
  const [loadingLimits, setLoadingLimits] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  const run = useCallback(
    async (kind: "status" | "switch", action: () => Promise<ClaudeCodeState | void>) => {
      setBusy(kind);
      setError("");
      try {
        const next = await action();
        if (next) {
          setState(next);
          announceClaudeCodeState(next);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy("");
      }
    },
    [],
  );

  const loadLimits = useCallback(async (refresh: boolean) => {
    setLoadingLimits(true);
    try {
      const limits = await window.electronAPI.getClaudeCodeLimits?.({ refresh });
      if (limits) setState((current) => (current ? { ...current, limits } : current));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingLimits(false);
    }
  }, []);

  const check = useCallback(
    () => run("status", async () => window.electronAPI.checkClaudeCode?.()),
    [run],
  );

  useEffect(() => {
    if (!available) return;
    void check();
    return window.electronAPI.onClaudeCodeLimits?.((limits) =>
      setState((current) => (current ? { ...current, limits } : current)),
    );
  }, [available, check]);

  const ready = Boolean(state?.enabled && state.status?.supported && state.status.signedIn);
  useEffect(() => {
    // The main process leaves at least five minutes between automatic reads.
    if (ready) void loadLimits(false);
  }, [ready, loadLimits]);

  if (!available) {
    return (
      <div className="settings-section">
        <h3>Claude Code</h3>
        <p className="settings-description">Claude Code is set up in the CoWork desktop app.</p>
      </div>
    );
  }

  const status = state?.status ?? null;
  const summary = status ? describeClaudeCodeStatus(status) : null;
  const needsSignIn = Boolean(status?.installed && status.supported && !status.signedIn);

  return (
    <div className="settings-section claude-code-settings">
      <h3>Claude Code</h3>
      <p className="settings-description">
        Run a session in the Claude Code you already have on this computer. CoWork OS is not made or
        endorsed by Anthropic.
      </p>

      <ul className="claude-code-notice">
        {CLAUDE_CODE_DISCLOSURE.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="settings-description">
        <a href={DOCS_URL} target="_blank" rel="noreferrer">
          What CoWork reads, asks and refuses
        </a>
      </p>

      {state?.enabled ? (
        <div className="claude-code-row">
          <span>
            <strong>On.</strong> Pick Claude Code in the model menu of a new session.
          </span>
          <button
            type="button"
            className="button-secondary"
            disabled={busy === "switch"}
            onClick={() =>
              void run("switch", async () => {
                setAccepted(false);
                return window.electronAPI.setClaudeCodeEnabled?.({ enabled: false });
              })
            }
          >
            Turn off
          </button>
        </div>
      ) : (
        <div className="claude-code-row">
          <label className="claude-code-accept">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(event) => setAccepted(event.target.checked)}
            />
            <span>I have read this and want to use my own Claude Code in CoWork.</span>
          </label>
          <button
            type="button"
            className="button-primary"
            disabled={!accepted || busy === "switch"}
            onClick={() =>
              void run("switch", async () =>
                window.electronAPI.setClaudeCodeEnabled?.({
                  enabled: true,
                  acceptedDisclosureVersion: CLAUDE_CODE_DISCLOSURE_VERSION,
                }),
              )
            }
          >
            Turn on
          </button>
        </div>
      )}

      <div className="claude-code-row">
        <h4>Status</h4>
        <button
          type="button"
          className="button-secondary button-small"
          disabled={busy === "status"}
          onClick={() => void check()}
        >
          {busy === "status" ? "Checking…" : "Check again"}
        </button>
      </div>
      {summary && (
        <p
          className={summary.tone === "ok" ? "settings-description" : "claude-code-warning"}
          role="status"
        >
          {summary.text}
        </p>
      )}
      {needsSignIn && (
        <div className="claude-code-command">
          <code>{CLAUDE_CODE_SIGN_IN_COMMAND}</code>
          <button
            type="button"
            className="button-secondary button-small"
            onClick={() => {
              void navigator.clipboard.writeText(CLAUDE_CODE_SIGN_IN_COMMAND).then(
                () => {
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 2000);
                },
                () => setError("Could not copy. Select the command instead."),
              );
            }}
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      )}
      {status?.signedIn && status.method === "api_key" && (
        <p className="claude-code-warning" role="status">
          Claude Code is using an API key. Usage is billed to that key, not to a Claude plan. If you
          expected your plan, look for ANTHROPIC_API_KEY or a key helper in your own setup.
        </p>
      )}

      {ready && state && (
        <ClaudeCodeLimitsView
          limits={state.limits}
          busy={loadingLimits}
          onRefresh={() => void loadLimits(true)}
        />
      )}
      {error && (
        <p className="claude-code-warning" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
