import { useCallback, useEffect, useRef, useState } from "react";
import type {
  MemoryHostCreateRequest,
  MemoryHostCreateResult,
  MemoryHostListResult,
  MemoryHostRevokeRequest,
  MemoryHostTokenView,
} from "../../../shared/memory-host-types";
import {
  MEMORY_HOST_STDIO_COMMAND,
  MEMORY_HOST_TOKEN_NAME_MAX,
} from "../../../shared/memory-host-types";
import { hasHostMethods } from "../../host/browser-capabilities";
import { formatRelative } from "./memory-knowledge-model";
import { isUnsupportedHostError, linkedMemoryErrorMessage } from "./linked-memory-model";
import { SettingsBadge, SettingsFeedback } from "./SettingsRow";
import "./linked-memory.css";

/**
 * Settings → Memory → Memory for other agents (docs/linked-memory-design.md §5): the stdio
 * command, the loopback endpoint and its client tokens. A new token is shown once, here; the
 * app keeps only its hash.
 */

export const MEMORY_HOST_METHODS = [
  "listMemoryHostTokens",
  "createMemoryHostToken",
  "revokeMemoryHostToken",
] as const;

export type MemoryHostApi = {
  listMemoryHostTokens: () => Promise<MemoryHostListResult>;
  createMemoryHostToken: (request: MemoryHostCreateRequest) => Promise<MemoryHostCreateResult>;
  revokeMemoryHostToken: (request: MemoryHostRevokeRequest) => Promise<{ success: boolean }>;
};

type Feedback = { tone: "success" | "error"; text: string } | null;

export interface MemoryForAgentsCardProps {
  /** The workspace a new token may be scoped to (besides global memory). */
  workspace?: { id: string; name: string } | null;
  api?: () => MemoryHostApi;
  available?: boolean;
  /** Tests: clipboard. */
  copy?: (text: string) => Promise<void>;
  /** Tests: what is shown before the first load (static rendering runs no effects). */
  initial?: { state?: MemoryHostListResult; revealed?: { name: string; secret: string } };
}

function defaultApi(): MemoryHostApi {
  return window.electronAPI;
}

async function defaultCopy(text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
}

/** "Global memory" or "Global memory and <workspace>". */
export function memoryHostScopeLabel(
  token: Pick<MemoryHostTokenView, "workspaceId">,
  workspace: { id: string; name: string } | null | undefined,
): string {
  if (!token.workspaceId) return "Global memory";
  const name = workspace && workspace.id === token.workspaceId ? workspace.name : "a workspace";
  return `Global memory and ${name}`;
}

export function MemoryForAgentsCard(props: MemoryForAgentsCardProps) {
  const available = props.available ?? hasHostMethods(...MEMORY_HOST_METHODS);
  const apiRef = useRef(props.api ?? defaultApi);
  apiRef.current = props.api ?? defaultApi;
  const copy = props.copy ?? defaultCopy;
  const [state, setState] = useState<MemoryHostListResult | null>(props.initial?.state ?? null);
  const [unsupported, setUnsupported] = useState(!available);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [name, setName] = useState("");
  const [scopeWorkspace, setScopeWorkspace] = useState(false);
  const [includeHistory, setIncludeHistory] = useState(false);
  const [revealed, setRevealed] = useState<{ name: string; secret: string } | null>(
    props.initial?.revealed ?? null,
  );
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!available) return;
    try {
      const next = await apiRef.current().listMemoryHostTokens();
      if (!mounted.current) return;
      setState(next);
      setLoadError(null);
    } catch (error) {
      if (!mounted.current) return;
      if (isUnsupportedHostError(error)) {
        setUnsupported(true);
        return;
      }
      setLoadError(linkedMemoryErrorMessage(error, "Could not read memory tokens."));
    }
  }, [available]);

  useEffect(() => {
    void load();
  }, [load]);

  const copyText = async (text: string, what: string) => {
    try {
      await copy(text);
      setFeedback({ tone: "success", text: `${what} copied.` });
    } catch {
      setFeedback({ tone: "error", text: `Could not copy the ${what.toLowerCase()}.` });
    }
  };

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy("create");
    setFeedback(null);
    try {
      const result = await apiRef.current().createMemoryHostToken({
        name: trimmed,
        workspaceId: scopeWorkspace && props.workspace ? props.workspace.id : null,
        includeHistory,
      });
      if (!mounted.current) return;
      setRevealed({ name: result.token.name, secret: result.secret });
      setName("");
      setIncludeHistory(false);
      setScopeWorkspace(false);
      await load();
    } catch (error) {
      if (mounted.current) {
        setFeedback({
          tone: "error",
          text: linkedMemoryErrorMessage(error, "Could not create the token."),
        });
      }
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const revoke = async (token: MemoryHostTokenView) => {
    setBusy(token.id);
    setFeedback(null);
    try {
      await apiRef.current().revokeMemoryHostToken({ id: token.id });
      if (!mounted.current) return;
      setFeedback({ tone: "success", text: `Revoked "${token.name}".` });
      await load();
    } catch (error) {
      if (mounted.current) {
        setFeedback({
          tone: "error",
          text: linkedMemoryErrorMessage(error, "Could not revoke the token."),
        });
      }
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  if (unsupported) {
    return (
      <p className="settings-form-hint" data-testid="memory-for-agents-unsupported">
        Sharing memory with other agents is available in the desktop app.
      </p>
    );
  }

  const stdioCommand = state?.stdioCommand ?? MEMORY_HOST_STDIO_COMMAND;
  const tokens = state?.tokens ?? [];

  return (
    <div className="memory-agents" data-testid="memory-for-agents">
      <p className="settings-form-hint">
        Coding agents and other MCP clients on this computer can search your memory, read-only. They
        see saved facts and preferences, the memory folder, team repos and linked local notes.
        Private items, commitments, contact notes, bot and swarm notes, past conversations and
        remote linked sources are never shared. Each use is recorded in the activity feed.
      </p>

      <div className="memory-agents-block">
        <div className="settings-label">Run as an MCP server (stdio)</div>
        <div className="memory-agents-code-row">
          <code className="memory-agents-code" data-testid="memory-agents-stdio">
            {stdioCommand}
          </code>
          <button
            type="button"
            className="settings-button small"
            onClick={() => void copyText(stdioCommand, "Command")}
          >
            Copy
          </button>
        </div>
        <p className="settings-form-hint">
          Shares global memory. Add <code>--workspace &lt;name&gt;</code> for one workspace too, and{" "}
          <code>--history</code> for browsing history.
        </p>
      </div>

      <div className="memory-agents-block">
        <div className="settings-label">Connect over HTTP on this computer</div>
        {state && (
          <div className="memory-agents-code-row">
            <code className="memory-agents-code">{state.endpoint.url}</code>
            <SettingsBadge tone={state.endpoint.running ? "success" : "neutral"}>
              {state.endpoint.running ? "Listening" : "Off"}
            </SettingsBadge>
          </div>
        )}
        {state?.endpoint.error && (
          <p className="settings-form-hint linked-memory-warning">{state.endpoint.error}</p>
        )}
        <p className="settings-form-hint">
          Each client gets its own token, sent as <code>Authorization: Bearer &lt;token&gt;</code>.
          The endpoint runs while at least one token exists.
        </p>
      </div>

      {revealed && (
        <div className="memory-agents-reveal" role="status" data-testid="memory-agents-reveal">
          <div className="settings-label">Token for {revealed.name}</div>
          <div className="memory-agents-code-row">
            <code className="memory-agents-code" data-testid="memory-agents-secret">
              {revealed.secret}
            </code>
            <button
              type="button"
              className="settings-button small"
              onClick={() => void copyText(revealed.secret, "Token")}
            >
              Copy
            </button>
          </div>
          <p className="settings-form-hint">
            Copy it now. It is not shown again; CoWork OS keeps only a fingerprint of it.
          </p>
          <button type="button" className="settings-button small" onClick={() => setRevealed(null)}>
            Done
          </button>
        </div>
      )}

      {loadError && (
        <div role="alert" className="settings-feedback error">
          {loadError}{" "}
          <button type="button" className="settings-button small" onClick={() => void load()}>
            Retry
          </button>
        </div>
      )}

      {tokens.length > 0 && (
        <ul className="linked-memory-sources" data-testid="memory-agents-tokens">
          {tokens.map((token) => (
            <li key={token.id} className="linked-memory-source">
              <div className="memory-agents-token-head">
                <strong>{token.name}</strong>
                <span className="settings-form-hint">
                  {memoryHostScopeLabel(token, props.workspace)}
                  {token.includeHistory ? " · browsing history" : ""}
                </span>
              </div>
              <span className="settings-form-hint">
                Created {formatRelative(token.createdAt)} ·{" "}
                {token.lastUsedAt ? `last used ${formatRelative(token.lastUsedAt)}` : "never used"}
              </span>
              <div className="linked-memory-actions">
                <button
                  type="button"
                  className="settings-button small"
                  disabled={busy !== null}
                  onClick={() => void revoke(token)}
                >
                  {busy === token.id ? "Revoking…" : "Revoke"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="linked-memory-git-form" data-testid="memory-agents-create">
        <input
          className="settings-input"
          aria-label="Token name"
          placeholder="Client name, such as Editor on this computer"
          value={name}
          maxLength={MEMORY_HOST_TOKEN_NAME_MAX}
          autoComplete="off"
          disabled={busy !== null || !state}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void create();
          }}
        />
        {props.workspace && (
          <label className="memory-knowledge-checkbox">
            <input
              type="checkbox"
              aria-label={`Also share ${props.workspace.name}`}
              checked={scopeWorkspace}
              disabled={busy !== null}
              onChange={(event) => setScopeWorkspace(event.target.checked)}
            />
            <span>Also share {props.workspace.name}</span>
          </label>
        )}
        <label className="memory-knowledge-checkbox">
          <input
            type="checkbox"
            aria-label="Include browsing history"
            checked={includeHistory}
            disabled={busy !== null}
            onChange={(event) => setIncludeHistory(event.target.checked)}
          />
          <span>Include browsing history</span>
        </label>
        {includeHistory && state && !state.historyAvailable && (
          <p className="settings-form-hint linked-memory-notice">
            History is shared only while Awareness watches the browser and private mode is off.
          </p>
        )}
        <div>
          <button
            type="button"
            className="settings-button"
            disabled={busy !== null || !name.trim() || !state}
            onClick={() => void create()}
          >
            {busy === "create" ? "Creating…" : "Create token"}
          </button>
        </div>
      </div>
      <SettingsFeedback message={feedback} />
    </div>
  );
}
