import { useEffect, useState } from "react";
import {
  TEMP_WORKSPACE_NAME,
  isTempWorkspaceId,
  type RecurringApprovalRuleSummary,
} from "../../shared/types";
import { permissionSaveErrorMessage } from "./permission-settings-draft";

type RecurringApprovalsApi = Pick<
  Window["electronAPI"],
  "listRecurringApprovalRules" | "listWorkspaces" | "revokeRecurringApprovalRule"
>;

export type RecurringApprovalsListing =
  | { state: "loading" }
  | {
      state: "ready";
      rules: RecurringApprovalRuleSummary[];
      /** Workspace names by id; a workspace that is no longer listed has none. */
      workspaceNames: Record<string, string>;
    }
  | { state: "error"; message: string };

type RevokeOutcome = { message: string; error: boolean };

/** Active rules of every workspace, so none stays hidden behind the workspace that is open. */
export async function loadRecurringApprovals(
  api: Pick<RecurringApprovalsApi, "listRecurringApprovalRules" | "listWorkspaces">,
): Promise<RecurringApprovalsListing> {
  try {
    const [rules, workspaces] = await Promise.all([
      api.listRecurringApprovalRules(),
      // Names only label the rows: without them the rules can still be revoked.
      api.listWorkspaces().catch(() => []),
    ]);
    return {
      state: "ready",
      rules,
      workspaceNames: Object.fromEntries(workspaces.map(({ id, name }) => [id, name])),
    };
  } catch (error) {
    return {
      state: "error",
      message: permissionSaveErrorMessage(error, "Couldn't load recurring approvals."),
    };
  }
}

export async function revokeRecurringApproval(
  api: Pick<RecurringApprovalsApi, "revokeRecurringApprovalRule">,
  ruleId: string,
): Promise<RevokeOutcome> {
  try {
    const revoked = await api.revokeRecurringApprovalRule(ruleId);
    return {
      message: revoked
        ? "Revoked. CoWork OS asks again the next time."
        : "This recurring approval was already revoked.",
      error: false,
    };
  } catch (error) {
    return {
      message: permissionSaveErrorMessage(error, "Couldn't revoke the recurring approval."),
      error: true,
    };
  }
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/** The workspace list leaves out temporary workspaces, which sessions without a folder use. */
function workspaceLabel(workspaceId: string, names: Record<string, string>): string {
  if (isTempWorkspaceId(workspaceId)) return TEMP_WORKSPACE_NAME;
  return names[workspaceId] || "Workspace no longer listed";
}

interface RecurringApprovalsListProps {
  listing: RecurringApprovalsListing;
  revokingId: string | null;
  outcome: RevokeOutcome | null;
  onRevoke: (ruleId: string) => void;
  onRetry: () => void;
}

export function RecurringApprovalsList({
  listing,
  revokingId,
  outcome,
  onRevoke,
  onRetry,
}: RecurringApprovalsListProps) {
  return (
    <div className="settings-subsection">
      <h4 style={{ margin: "0 0 8px" }}>Recurring approvals</h4>
      <p className="settings-hint">
        Saved when you answer an approval prompt with Remember for set to Recurring. Each one
        answers the same exact request in its workspace until it expires. Revoke one to be asked
        again.
      </p>
      {outcome && (
        <p className="settings-hint" role={outcome.error ? "alert" : "status"}>
          {outcome.message}
        </p>
      )}
      {listing.state === "loading" ? (
        <p className="settings-hint loading-note" role="status">
          Loading recurring approvals...
        </p>
      ) : listing.state === "error" ? (
        <>
          <p className="settings-hint" role="alert">
            {listing.message}
          </p>
          <button type="button" className="button-small button-secondary" onClick={onRetry}>
            Retry recurring approvals
          </button>
        </>
      ) : listing.rules.length === 0 ? (
        <p className="settings-hint">No active recurring approvals.</p>
      ) : (
        <div style={{ display: "grid", gap: "8px" }}>
          {listing.rules.map((rule) => (
            <div key={rule.id} className="settings-list-row">
              <div style={{ minWidth: 0 }}>
                <div
                  className="settings-label settings-list-row-title"
                  style={{ overflowWrap: "anywhere" }}
                >
                  {rule.effect === "deny" ? "Deny" : "Allow"}: {rule.scopePreview || rule.toolName}
                </div>
                <div className="settings-hint">
                  {workspaceLabel(rule.workspaceId, listing.workspaceNames)} · Tool: {rule.toolName}
                </div>
                <div className="settings-hint">
                  Added {formatTime(rule.createdAt)} · Expires {formatTime(rule.expiresAt)}
                </div>
                {rule.requestPreview && (
                  <details className="settings-hint">
                    <summary style={{ cursor: "pointer" }}>Exact request</summary>
                    <pre
                      style={{
                        margin: "6px 0 0",
                        maxHeight: 240,
                        overflow: "auto",
                        whiteSpace: "pre-wrap",
                        overflowWrap: "anywhere",
                      }}
                    >
                      {rule.requestPreview}
                    </pre>
                  </details>
                )}
              </div>
              <button
                type="button"
                className="button-small button-secondary"
                aria-label={`Revoke ${rule.effect}: ${rule.scopePreview || rule.toolName}`}
                onClick={() => onRevoke(rule.id)}
                disabled={revokingId !== null}
              >
                {revokingId === rule.id ? "Revoking..." : "Revoke"}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Settings > Security > Permissions: the standing answers to exact requests. */
export function RecurringApprovalsSettings() {
  const [listing, setListing] = useState<RecurringApprovalsListing>({ state: "loading" });
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<RevokeOutcome | null>(null);

  useEffect(() => {
    let current = true;
    void loadRecurringApprovals(window.electronAPI).then((next) => {
      if (current) setListing(next);
    });
    return () => {
      current = false;
    };
  }, [loadAttempt]);

  const revoke = async (ruleId: string) => {
    if (revokingId) return;
    setRevokingId(ruleId);
    setOutcome(null);
    const result = await revokeRecurringApproval(window.electronAPI, ruleId);
    if (!result.error) {
      setListing((previous) =>
        previous.state === "ready"
          ? { ...previous, rules: previous.rules.filter((rule) => rule.id !== ruleId) }
          : previous,
      );
    }
    setOutcome(result);
    setRevokingId(null);
  };

  return (
    <RecurringApprovalsList
      listing={listing}
      revokingId={revokingId}
      outcome={outcome}
      onRevoke={(ruleId) => void revoke(ruleId)}
      onRetry={() => {
        setListing({ state: "loading" });
        setLoadAttempt((attempt) => attempt + 1);
      }}
    />
  );
}
