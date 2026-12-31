import { useCallback, useEffect, useState } from "react";
import {
  LIFECYCLE_HOOK_EVENT_LABEL,
  type LifecycleHookEntry,
  type LifecycleHooksStatus,
} from "../../../shared/lifecycle-hooks";
import "./lifecycle-hooks.css";

interface WorkspaceOption {
  id: string;
  name: string;
}

const EXAMPLE = `{
  "hooks": [
    { "event": "after_file_edit", "match": "*.ts", "command": "npx prettier --write \\"$3\\"" },
    { "event": "before_tool", "match": "run_command", "command": "./scripts/check.sh \\"$4\\"" },
    { "event": "before_finish", "command": "npm test", "timeoutSeconds": 120 }
  ]
}`;

function HookRow({
  hook,
  busy,
  onApprove,
}: {
  hook: LifecycleHookEntry;
  busy: boolean;
  onApprove: (approved: boolean) => void;
}) {
  return (
    <li className={`lifecycle-hook${hook.approved ? " approved" : ""}`}>
      <div className="lifecycle-hook-head">
        <span className="lifecycle-hook-event">{LIFECYCLE_HOOK_EVENT_LABEL[hook.event]}</span>
        {hook.match && <span className="lifecycle-hook-match">{hook.match}</span>}
        <span className={`lifecycle-hook-state${hook.approved ? " on" : ""}`}>
          {hook.approved ? "Approved" : "Not approved"}
        </span>
      </div>
      {hook.description && <div className="lifecycle-hook-description">{hook.description}</div>}
      <code className="lifecycle-hook-command">{hook.command}</code>
      <div className="lifecycle-hook-foot">
        <span className="lifecycle-hook-timeout">Stops after {hook.timeoutSeconds} s</span>
        <button
          type="button"
          className={`button-small ${hook.approved ? "button-secondary" : "button-primary"}`}
          disabled={busy}
          onClick={() => onApprove(!hook.approved)}
        >
          {hook.approved ? "Revoke" : "Approve"}
        </button>
      </div>
    </li>
  );
}

/**
 * Settings > Security > Permissions > Lifecycle hooks: the commands a workspace's `.cowork/policy/hooks.json`
 * defines, each shown exactly as it would run. Only hooks approved here run; a hook whose file
 * entry changes needs approval again.
 */
export function LifecycleHooksPanel() {
  const [workspaces, setWorkspaces] = useState<WorkspaceOption[]>([]);
  const [workspaceId, setWorkspaceId] = useState("");
  const [status, setStatus] = useState<LifecycleHooksStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const available = typeof window.electronAPI?.getLifecycleHooks === "function";

  useEffect(() => {
    if (!available || typeof window.electronAPI?.listWorkspaces !== "function") return;
    void Promise.resolve(window.electronAPI.listWorkspaces())
      .then((list) => {
        const options = (Array.isArray(list) ? list : [])
          .filter((workspace) => !workspace.isTemp)
          .map((workspace) => ({ id: workspace.id, name: workspace.name }));
        setWorkspaces(options);
        setWorkspaceId((current) => current || options[0]?.id || "");
      })
      .catch(() => undefined);
  }, [available]);

  const load = useCallback(async () => {
    if (!workspaceId || !available) return;
    setError(null);
    try {
      setStatus(await window.electronAPI.getLifecycleHooks(workspaceId));
    } catch (loadError) {
      setStatus(null);
      setError(loadError instanceof Error ? loadError.message : "Couldn't read the hooks.");
    }
  }, [workspaceId, available]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!available) return <p className="settings-description">Not available in this app.</p>;

  const approve = async (hook: LifecycleHookEntry, approved: boolean) => {
    setBusy(true);
    setError(null);
    try {
      setStatus(
        await window.electronAPI.setLifecycleHookApproval(workspaceId, hook.fingerprint, approved),
      );
    } catch (approveError) {
      setError(approveError instanceof Error ? approveError.message : "Couldn't change that hook.");
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lifecycle-hooks">
      <p className="settings-description">
        Commands a workspace runs before or after the agent's tools, after it edits a file, and
        before or after a session finishes. They come from <code>.cowork/policy/hooks.json</code> in
        the workspace, which the agent can't change. A hook runs only after you approve it here, in
        the OS sandbox without network, and only where the workspace allows shell commands. One that
        runs before a tool can stop it, and one that runs before a session finishes can send the
        agent back to fix what it reports, for up to three rounds.
      </p>
      {workspaces.length > 0 && (
        <div className="lifecycle-hooks-toolbar">
          <select
            className="settings-select"
            aria-label="Workspace"
            value={workspaceId}
            onChange={(event) => setWorkspaceId(event.target.value)}
          >
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="button-small button-secondary"
            onClick={() => void load()}
          >
            Read the file again
          </button>
        </div>
      )}
      {error && (
        <p className="settings-alert settings-alert-error" role="alert">
          {error}
        </p>
      )}
      {status && !status.exists && (
        <div className="lifecycle-hooks-empty">
          <p className="settings-description">
            This workspace has no hooks file. To add hooks, create <code>{status.file}</code>, for
            example:
          </p>
          <pre className="lifecycle-hooks-example">{EXAMPLE}</pre>
          <p className="settings-description">
            In a command, $1 is the event, $2 the tool, $3 the edited file and $4 the command a
            run_command call would run or the path a file tool works on.
          </p>
        </div>
      )}
      {status?.exists && status.error && <p className="settings-description">{status.error}</p>}
      {status?.exists && !status.shellAllowed && status.hooks.length > 0 && (
        <p className="settings-description">
          This workspace doesn't allow shell commands, so its hooks don't run. One that runs before
          a tool stops that tool, and one that runs before a session finishes makes it a partial
          result.
        </p>
      )}
      {status && status.hooks.length > 0 && (
        <ul className="lifecycle-hooks-list">
          {status.hooks.map((hook) => (
            <HookRow
              key={`${hook.index}:${hook.fingerprint}`}
              hook={hook}
              busy={busy}
              onApprove={(approved) => void approve(hook, approved)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
