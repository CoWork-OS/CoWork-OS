import { useCallback, useEffect, useState } from "react";
import {
  CLAUDE_CODE_DISCLOSURE,
  CLAUDE_CODE_DISCLOSURE_VERSION,
  CLAUDE_CODE_MIN_VERSION,
  CLAUDE_CODE_SIGN_IN_COMMAND,
  CLAUDE_CODE_SIGN_IN_LABELS,
  CLAUDE_CODE_SIGN_OUT_COMMAND,
  type ClaudeCodeState,
  type ClaudeCodeStatus,
} from "../../shared/claude-code-runtime";
import { announceClaudeCodeState, claudeCodeAvailable } from "../claude-code/use-claude-code";
import { ClaudeCodeLimitsView, useCurrentLimits } from "./ClaudeCodeLimits";
import { SharedToolsSwitch } from "./SharedToolsSwitch";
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
      text: `Version ${status.version ?? "unknown"} is installed. CoWork OS needs ${CLAUDE_CODE_MIN_VERSION} or newer. Update Claude Code, then check again.`,
      tone: "action",
    };
  }
  if (status.problem === "sign_in_unreadable") {
    return { text: "Claude Code did not say whether it is signed in.", tone: "action" };
  }
  if (!status.signedIn) {
    return {
      text: `Version ${status.version} is installed but not signed in. CoWork OS doesn't sign in for you: run this command in your own terminal, then check again.`,
      tone: "action",
    };
  }
  return {
    text: `Version ${status.version} is ready. Signed in with: ${CLAUDE_CODE_SIGN_IN_LABELS[status.method]}.`,
    tone: "ok",
  };
}

/** A command for the person's own terminal, with a button that copies it. */
export function TerminalCommand({ command }: { command: string }) {
  const [result, setResult] = useState<"" | "copied" | "failed">("");
  return (
    <div className="claude-code-command">
      <code>{command}</code>
      <button
        type="button"
        className="button-secondary button-small"
        aria-label={`Copy ${command}`}
        onClick={() => {
          void navigator.clipboard.writeText(command).then(
            () => {
              setResult("copied");
              window.setTimeout(() => setResult(""), 2000);
            },
            () => setResult("failed"),
          );
        }}
      >
        {result === "copied" ? "Copied" : "Copy"}
      </button>
      {result === "failed" && <span role="alert">Could not copy. Select the command instead.</span>}
    </div>
  );
}

/** How to sign out or switch account. Only Claude Code itself can do it, in a terminal. */
export function ClaudeCodeAccountHelp() {
  return (
    <details className="claude-code-account">
      <summary>Change account or sign out</summary>
      <p className="settings-description">
        CoWork OS can't sign you in or out. Run these commands in your own terminal. They change the
        account for Claude Code everywhere on this computer, so let running sessions finish first.
      </p>
      <ol>
        <li>
          Sign out. To only sign out, stop here.
          <TerminalCommand command={CLAUDE_CODE_SIGN_OUT_COMMAND} />
        </li>
        <li>In your browser, open claude.ai and switch to the account you want.</li>
        <li>
          Sign in, and check the account shown before you approve.
          <TerminalCommand command={CLAUDE_CODE_SIGN_IN_COMMAND} />
        </li>
        <li>Come back here and choose Check again, then Refresh to see its plan limits.</li>
      </ol>
    </details>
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
  const readLimits = useCallback(() => void loadLimits(false), [loadLimits]);
  const now = useCurrentLimits(state?.limits, ready, readLimits);

  if (!available) {
    return (
      <div className="settings-section">
        <h3>Claude Code</h3>
        <p className="settings-description">Claude Code is set up in the CoWork OS desktop app.</p>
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

      {state?.noticeChanged && (
        <p className="claude-code-warning" role="status">
          This notice changed since you accepted it, so Claude Code is off. Read it, tick the box
          and turn it on again.
        </p>
      )}
      <ul className="claude-code-notice">
        {CLAUDE_CODE_DISCLOSURE.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="settings-description">
        <a href={DOCS_URL} target="_blank" rel="noreferrer">
          What CoWork OS reads, asks and refuses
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
            <span>I have read this and want to use my own Claude Code in CoWork OS.</span>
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

      {state?.enabled && (
        <SharedToolsSwitch
          agent="Claude Code"
          checked={state.sharesTools === true}
          disabled={busy === "switch"}
          onChange={(sharesTools) =>
            void run("switch", async () =>
              window.electronAPI.setClaudeCodeSharesTools?.({ sharesTools }),
            )
          }
        />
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
      {needsSignIn && <TerminalCommand command={CLAUDE_CODE_SIGN_IN_COMMAND} />}
      {status?.signedIn && status.method === "claude_account" && <ClaudeCodeAccountHelp />}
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
          now={now}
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
