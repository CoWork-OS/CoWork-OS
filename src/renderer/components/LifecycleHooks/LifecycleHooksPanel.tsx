import { useCallback, useEffect, useState } from "react";
import {
  LIFECYCLE_HOOK_EVENT_LABEL,
  type LifecycleHookEntry,
  type LifecycleHookEvent,
  type LifecycleHooksStatus,
} from "../../../shared/lifecycle-hooks";
import { renderRichTemplate } from "../../i18n/renderRichTemplate";
import { translate, type CatalogStringKey } from "../../i18n/catalog";
import { getLanguage } from "../../i18n";
import { useTranslation } from "../../i18n/useTranslation";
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

/** Maps each localized hook event id to its catalog label key; newer events fall back to shared labels. */
const HOOK_EVENT_LABEL_KEY: Partial<Record<LifecycleHookEvent, CatalogStringKey>> = {
  before_tool: "settings.lifecycleHooks.event.beforeTool",
  after_tool: "settings.lifecycleHooks.event.afterTool",
  after_file_edit: "settings.lifecycleHooks.event.afterFileEdit",
  session_end: "settings.lifecycleHooks.event.sessionEnd",
};

function HookRow({
  hook,
  busy,
  onApprove,
}: {
  hook: LifecycleHookEntry;
  busy: boolean;
  onApprove: (approved: boolean) => void;
}) {
  const { t } = useTranslation();
  const eventLabelKey = Object.hasOwn(HOOK_EVENT_LABEL_KEY, hook.event)
    ? HOOK_EVENT_LABEL_KEY[hook.event]
    : undefined;
  return (
    <li className={`lifecycle-hook${hook.approved ? " approved" : ""}`}>
      <div className="lifecycle-hook-head">
        <span className="lifecycle-hook-event">
          {eventLabelKey ? t(eventLabelKey) : LIFECYCLE_HOOK_EVENT_LABEL[hook.event]}
        </span>
        {hook.match && <span className="lifecycle-hook-match">{hook.match}</span>}
        <span className={`lifecycle-hook-state${hook.approved ? " on" : ""}`}>
          {hook.approved
            ? t("settings.lifecycleHooks.approved")
            : t("settings.lifecycleHooks.notApproved")}
        </span>
      </div>
      {hook.description && <div className="lifecycle-hook-description">{hook.description}</div>}
      <code className="lifecycle-hook-command">{hook.command}</code>
      <div className="lifecycle-hook-foot">
        <span className="lifecycle-hook-timeout">
          {t("settings.lifecycleHooks.stopsAfter", { seconds: hook.timeoutSeconds })}
        </span>
        <button
          type="button"
          className={`button-small ${hook.approved ? "button-secondary" : "button-primary"}`}
          disabled={busy}
          onClick={() => onApprove(!hook.approved)}
        >
          {hook.approved
            ? t("settings.lifecycleHooks.revoke")
            : t("settings.lifecycleHooks.approve")}
        </button>
      </div>
    </li>
  );
}

/**
 * Settings > System > Lifecycle hooks: the commands a workspace's `.cowork/policy/hooks.json`
 * defines, each shown exactly as it would run. Only hooks approved here run; a hook whose file
 * entry changes needs approval again.
 */
export function LifecycleHooksPanel() {
  const { t, language } = useTranslation();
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
      setError(
        loadError instanceof Error
          ? loadError.message
          : translate(getLanguage(), "settings.lifecycleHooks.couldNotRead"),
      );
    }
  }, [workspaceId, available, t]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!available)
    return (
      <p className="settings-description" lang={language}>
        {t("settings.lifecycleHooks.notAvailable")}
      </p>
    );

  const approve = async (hook: LifecycleHookEntry, approved: boolean) => {
    setBusy(true);
    setError(null);
    try {
      setStatus(
        await window.electronAPI.setLifecycleHookApproval(workspaceId, hook.fingerprint, approved),
      );
    } catch (approveError) {
      setError(
        approveError instanceof Error
          ? approveError.message
          : translate(getLanguage(), "settings.lifecycleHooks.couldNotChange"),
      );
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lifecycle-hooks" lang={language}>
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
            aria-label={t("settings.lifecycleHooks.workspaceAria")}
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
            {t("settings.lifecycleHooks.readAgain")}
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
            {renderRichTemplate(t("settings.lifecycleHooks.noHooksFile"), {
              file: <code>{status.file}</code>,
            })}
          </p>
          <pre className="lifecycle-hooks-example">{EXAMPLE}</pre>
          <p className="settings-description">{t("settings.lifecycleHooks.commandArgsHint")}</p>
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
