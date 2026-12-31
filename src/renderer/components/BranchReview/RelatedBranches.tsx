import { useCallback, useEffect, useRef, useState } from "react";
import { GitBranch, Link2, Play, RefreshCw } from "lucide-react";
import type {
  RelatedBranchDetails,
  RelatedBranchOption,
  RelatedBranchesView,
  RelatedBranchTarget,
} from "../../../shared/related-branches";
import type { MergeReviewTask, WorktreeReviewResult } from "../../../shared/types";
import { ipcErrorMessage } from "../../utils/ipc-error-message";
import { CheckPermission } from "./CheckPermission";
import "./related-branches.css";

function Repository({ details, role }: { details: RelatedBranchDetails; role: "Client" | "API" }) {
  const [patch, setPatch] = useState<WorktreeReviewResult>();
  const [loading, setLoading] = useState(false);
  async function inspect() {
    if (patch) {
      setPatch(undefined);
      return;
    }
    setLoading(true);
    try {
      setPatch(
        await window.electronAPI.reviewWorktree({
          taskId: details.taskId,
          revision: details.revision,
          action: "inspect",
        }),
      );
    } catch (reason) {
      setPatch({ success: false, message: ipcErrorMessage(reason) });
    } finally {
      setLoading(false);
    }
  }
  return (
    <div className="br-repository">
      <div className="br-related-line">
        <span className="br-related-role">{role}</span>
        <strong>{details.project}</strong>
        <span title={details.checkout}>
          <GitBranch size={13} />
          {details.branch}
        </span>
        <code title={details.head}>{details.head.slice(0, 8)}</code>
        <span data-tone={details.state === "passed" ? "success" : "muted"}>{details.state}</span>
        <button
          type="button"
          disabled={loading}
          onClick={() => void inspect()}
          aria-expanded={!!patch}
        >
          {loading ? "Reading…" : patch ? "Hide diff" : `View diff · ${details.changedFiles}`}
        </button>
      </div>
      <details>
        <summary>Checkout and setup</summary>
        <code>{details.checkout}</code>
        <p>
          {details.setupCommand ? (
            <>
              Setup command · <code>{details.setupCommand}</code>
            </>
          ) : (
            "No setup command configured."
          )}
        </p>
        {details.setupFiles > 0 && <p>{details.setupFiles} files configured for new worktrees.</p>}
      </details>
      {patch &&
        (patch.success ? (
          <>
            {patch.truncated && (
              <p data-tone="attention">Partial diff. Open this checkout for all changes.</p>
            )}
            <pre className="br-related-patch">
              {[patch.diff, patch.pendingDiff].filter(Boolean).join("\n") || "No changed lines."}
            </pre>
          </>
        ) : (
          <p role="alert">{patch.message}</p>
        ))}
    </div>
  );
}

function IntegrationPermission({ taskId }: { taskId: string }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = panel.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (node.clientHeight > 0) node.scrollIntoView({ block: "nearest" });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={panel}>
      <CheckPermission taskId={taskId} />
    </div>
  );
}

export default function RelatedBranches({ row }: { row: MergeReviewTask }) {
  const [view, setView] = useState<RelatedBranchesView>();
  const [choices, setChoices] = useState<RelatedBranchOption[]>([]);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState("");
  const [issue, setIssue] = useState("");
  const [checking, setChecking] = useState("");
  const loading = useRef(0);
  const activeCheck = checking || view?.targets.find((target) => target.running)?.taskId;
  const disabled = Boolean(busy || activeCheck);
  const taskId = row.taskId;
  const revision = row.candidate?.revision;
  const refresh = useCallback(async () => {
    const seq = ++loading.current;
    try {
      const [data, options] = await Promise.all([
        window.electronAPI.listRelatedBranches({ taskId }),
        window.electronAPI.listRelatedBranchOptions({ taskId }),
      ]);
      if (seq !== loading.current) return;
      setView(data);
      setChoices(options);
      setChoice((value) => (options.some((item) => item.taskId === value) ? value : ""));
    } catch (reason) {
      if (seq !== loading.current) return;
      setView(undefined);
      setIssue(ipcErrorMessage(reason));
    }
  }, [taskId]);
  useEffect(() => {
    if (!busy) void refresh();
    return () => {
      loading.current++;
    };
  }, [refresh, revision, busy]);
  // A test may outlive this dialog. Reattach to the current approval on
  // reopen and refresh once the host has written its outcome.
  useEffect(() => {
    if (busy || !activeCheck) return;
    const timer = window.setTimeout(() => void refresh(), 2000);
    return () => window.clearTimeout(timer);
  }, [activeCheck, view, busy, refresh]);
  async function perform(action: string, fn: () => Promise<unknown>) {
    if (disabled) return;
    setIssue("");
    setBusy(action);
    try {
      await fn();
    } catch (reason) {
      setIssue(ipcErrorMessage(reason));
    } finally {
      setBusy("");
      setChecking("");
    }
  }
  function test(target: RelatedBranchTarget) {
    const binding = target.plan?.binding;
    if (!binding || disabled) return;
    setChecking(target.taskId);
    void perform("test", () =>
      window.electronAPI.checkRelatedBranch({
        taskId,
        relatedTaskId: target.taskId,
        binding,
        approved: true,
      }),
    );
  }

  return (
    <section className="br-related" aria-label="Linked repositories">
      <div className="br-related-line">
        <h3>Test a client and API together</h3>
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setIssue("");
            void refresh();
          }}
          aria-label="Refresh linked repositories"
          title="Refresh linked repositories"
        >
          <RefreshCw size={14} />
        </button>
      </div>
      <p>
        Link one task per API repository. Each branch keeps its own setup, checks and merge
        decision.
      </p>
      {issue && (
        <p role="alert" data-tone="attention">
          {issue}
        </p>
      )}
      {!view && !issue && <p role="status">Reading active branches…</p>}
      {view && (
        <>
          <Repository key={view.primary.revision} details={view.primary} role="Client" />
          {view.targets.map((target) => (
            <div key={target.taskId} className="br-related-target">
              {target.details ? (
                <Repository key={target.revision} details={target.details} role="API" />
              ) : (
                <strong>{target.project}</strong>
              )}
              <div className="br-related-line">
                {activeCheck === target.taskId ? (
                  <strong role="status">Checking integration…</strong>
                ) : (
                  <>
                    <strong
                      data-tone={
                        target.status === "passed"
                          ? "success"
                          : target.status === "failed"
                            ? "attention"
                            : "muted"
                      }
                    >
                      {target.status === "passed"
                        ? "Integration passed"
                        : target.status === "failed"
                          ? "Integration failed"
                          : target.status === "stale"
                            ? "Earlier result"
                            : target.status === "pending"
                              ? "Not yet tested"
                              : "Unavailable"}
                    </strong>
                    {target.checkedAt && <span>{new Date(target.checkedAt).toLocaleString()}</span>}
                  </>
                )}
                <button
                  type="button"
                  disabled={disabled}
                  title="Remove this link only. Both branches stay in place."
                  onClick={() =>
                    void perform("unlink", () =>
                      window.electronAPI.unlinkRelatedBranch({
                        taskId,
                        relatedTaskId: target.taskId,
                      }),
                    )
                  }
                >
                  Unlink
                </button>
              </div>
              {activeCheck !== target.taskId && (
                <>
                  {target.status !== "passed" && <p>{target.message}</p>}
                  {target.lastResult && (
                    <p>
                      Tested {target.lastResult.clientHead.slice(0, 8)} with{" "}
                      {target.lastResult.apiHead.slice(0, 8)}
                      {target.status !== "failed" && target.lastResult.exitCode !== undefined
                        ? " · exit " + target.lastResult.exitCode
                        : ""}
                    </p>
                  )}
                  {target.blocked && <p>{target.blocked}</p>}
                </>
              )}
              {target.details && target.canStartPreview && !target.preview && (
                <button
                  type="button"
                  disabled={disabled}
                  title="Start npm run dev in the linked API checkout"
                  onClick={() =>
                    void perform("preview", () =>
                      window.electronAPI.startLocalPreview({
                        taskId: target.taskId,
                        workspaceId: target.workspaceId,
                        templateId: "npm-dev",
                      }),
                    )
                  }
                >
                  <Play size={13} />
                  Start API preview · npm run dev
                </button>
              )}
              {target.preview?.stale && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    void perform("preview", () =>
                      window.electronAPI.restartLocalPreview(target.preview!.id),
                    )
                  }
                >
                  Restart API preview
                </button>
              )}
              {target.preview && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    void perform("preview", () =>
                      window.electronAPI.stopLocalPreview(target.preview!.id),
                    )
                  }
                >
                  Stop API preview
                </button>
              )}
              {target.plan && (
                <>
                  <pre className="br-related-script">{target.plan.script}</pre>
                  <div className="br-related-line">
                    <code>{target.plan.command}</code>
                    <button
                      type="button"
                      className="br-primary"
                      disabled={disabled}
                      onClick={() => test(target)}
                    >
                      {target.taskId === activeCheck ? "Checking…" : "Run integration test"}
                    </button>
                  </div>
                </>
              )}
              {activeCheck === target.taskId && <IntegrationPermission taskId={taskId} />}
            </div>
          ))}
          <div className="br-related-line br-related-picker">
            <select
              aria-label="API branch"
              value={choice}
              disabled={disabled || !choices.length}
              onChange={(event) => setChoice(event.target.value)}
            >
              <option value="">
                {choices.length ? "Choose an API branch" : "No other active branches"}
              </option>
              {choices.map((item) => (
                <option key={item.taskId} value={item.taskId}>
                  {item.project} · {item.branch} · {item.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={disabled || !choice}
              onClick={() =>
                void perform("link", () =>
                  window.electronAPI.linkRelatedBranch({
                    taskId,
                    relatedTaskId: choice,
                    revision: view.primary.revision,
                  }),
                )
              }
            >
              <Link2 size={14} />
              Link branch
            </button>
          </div>
          {!choices.length && !view.targets.length && (
            <p>
              Open the API folder in CoWork OS and start a task in a separate worktree. Only
              branches you can access appear here.
            </p>
          )}
        </>
      )}
    </section>
  );
}
