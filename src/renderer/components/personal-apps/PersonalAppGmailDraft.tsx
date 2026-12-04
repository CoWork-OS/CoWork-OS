import { lazy, Suspense, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ModalDialog } from "../ModalDialog";
import { Check, Mail, RefreshCw, Settings } from "lucide-react";
import {
  renderPersonalAppGmailDraft,
  type InstalledPersonalApp,
  type PersonalAppGmailDraftAction,
  type PersonalAppGmailReview,
  type PersonalAppRow,
  type PersonalAppsAPI,
} from "../../../shared/personal-apps";
import { AppError, useAppOperation } from "./PersonalAppForms";

export type PersonalAppGmailAPI = Pick<
  PersonalAppsAPI,
  | "gmailAccounts"
  | "prepareGmailDraft"
  | "createGmailDraft"
  | "latestGmailReceipt"
  | "resolveGmailReceipt"
  | "discardGmailReview"
>;

const GoogleWorkspaceSettings = lazy(() =>
  import("../GoogleWorkspaceSettings").then((module) => ({
    default: module.GoogleWorkspaceSettings,
  })),
);
type ReceiptScope = { workspaceId: string; appId: string; rowId: string; actionId: string };

export async function openPersonalAppGmailAction(
  api: Pick<PersonalAppGmailAPI, "latestGmailReceipt" | "gmailAccounts">,
  scope: ReceiptScope,
  newDraft: boolean,
) {
  const prior = newDraft ? null : await api.latestGmailReceipt(scope);
  if (prior) return { prior, accounts: null };
  return {
    prior: null,
    accounts: await api.gmailAccounts({ workspaceId: scope.workspaceId, appId: scope.appId }),
  };
}

export async function confirmPersonalAppGmailDraft(
  api: Pick<PersonalAppGmailAPI, "createGmailDraft" | "latestGmailReceipt">,
  scope: ReceiptScope,
  review: PersonalAppGmailReview,
) {
  if (review.status !== "ready") throw new Error("This draft has no pending approval.");
  try {
    const receipt = await api.createGmailDraft({
      workspaceId: scope.workspaceId,
      appId: scope.appId,
      reviewId: review.reviewId,
    });
    return { review: { ...review, ...receipt }, error: "" };
  } catch (cause) {
    // Checking a local receipt can recover a lost response without dispatching a second write.
    const recovered = await api
      .latestGmailReceipt({ ...scope, reviewId: review.reviewId })
      .catch(() => null);
    return {
      review: recovered ?? { ...review, status: "unknown" as const },
      error:
        recovered?.status === "created"
          ? ""
          : cause instanceof Error
            ? cause.message
            : String(cause),
    };
  }
}

function GoogleDraftSettings({ onClose }: { onClose: () => void }) {
  return createPortal(
    <div className="mcp-modal-overlay">
      <ModalDialog
        className="cm-integration-modal"
        aria-label="Google Workspace settings"
        onClose={onClose}
      >
        <header className="cm-detail-header">
          <div className="cm-detail-title">
            <h2>Google Workspace</h2>
          </div>
          <button className="button-secondary" onClick={onClose}>
            Back to draft
          </button>
        </header>
        <div className="cm-integration-modal-body">
          <Suspense fallback={<p role="status">Opening Google Workspace settings…</p>}>
            <GoogleWorkspaceSettings />
          </Suspense>
        </div>
      </ModalDialog>
    </div>,
    document.body,
  );
}

export function GmailDraftReviewDetails({
  review,
  busy,
  onEdit,
  onCreate,
  onRefresh,
  onResolve,
  onClose,
}: {
  review: PersonalAppGmailReview;
  busy: boolean;
  onEdit: () => void;
  onCreate: () => void;
  onRefresh: () => void;
  onResolve: (outcome: "found" | "not_found") => void;
  onClose: () => void;
}) {
  const [outcome, setOutcome] = useState<"found" | "not_found" | "">("");
  const ready = review.status === "ready";
  const created = review.status === "created";
  return (
    <section className="pa-box pa-stack" aria-label="Gmail draft review">
      <h3>{ready ? "Review Gmail draft" : "Gmail draft receipt"}</h3>
      {created && (
        <p className="pa-gmail-status" role="status">
          <Check size={16} />
          Draft created in Gmail.
        </p>
      )}
      {review.status === "resolved" && (
        <p role="status">
          {review.resolution === "found"
            ? "You reported finding this draft in Gmail."
            : "You reported that the draft was missing in Gmail."}
        </p>
      )}
      {review.status === "pending" && (
        <p role="status">Draft creation is in progress. You can check its status.</p>
      )}
      {review.status === "unknown" && (
        <p role="status">
          Gmail may have created this draft. Check the account’s Drafts folder before taking any
          further action.
        </p>
      )}
      <dl className="pa-gmail-envelope">
        <dt>Gmail account</dt>
        <dd>{review.accountEmail}</dd>
        <dt>Recipient</dt>
        <dd>{review.to || "No recipient"}</dd>
        <dt>Subject</dt>
        <dd>{review.subject || "(No subject)"}</dd>
        {created && review.draftId && (
          <>
            <dt>Draft ID</dt>
            <dd>{review.draftId}</dd>
          </>
        )}
      </dl>
      <div>
        <h4 className="pa-message-label">Message</h4>
        <div className="pa-review-message">{review.body}</div>
      </div>
      {review.status === "unknown" && (
        <details className="pa-action-mapping">
          <summary>Record what I found in Gmail</summary>
          <div className="pa-stack">
            <label className="pa-label">
              After checking the Drafts folder for {review.accountEmail}
              <select
                disabled={busy}
                value={outcome}
                onChange={(e) => setOutcome(e.target.value as typeof outcome)}
              >
                <option value="">Choose the result of your check…</option>
                <option value="found">I found this draft</option>
                <option value="not_found">I checked and found no matching draft</option>
              </select>
            </label>
            <div>
              <button disabled={busy || !outcome} onClick={() => outcome && onResolve(outcome)}>
                Record my check
              </button>
            </div>
          </div>
        </details>
      )}
      <div className="pa-actions">
        {ready && (
          <>
            <button className="pa-primary" disabled={busy} onClick={onCreate}>
              <Mail size={15} />
              Create Gmail draft
            </button>
            <button disabled={busy} onClick={onEdit}>
              Edit draft
            </button>
          </>
        )}
        {(created || review.status === "resolved") && (
          <button onClick={onEdit} disabled={busy}>
            New draft
          </button>
        )}
        {(review.status === "unknown" || review.status === "pending") && (
          <button disabled={busy} onClick={onRefresh}>
            <RefreshCw size={14} />
            Check draft status
          </button>
        )}
        <button disabled={busy} onClick={onClose}>
          {ready ? "Cancel" : "Close"}
        </button>
      </div>
    </section>
  );
}

export function PersonalAppGmailDraft({
  app,
  row,
  action,
  api,
  onClose,
}: {
  app: InstalledPersonalApp;
  row: PersonalAppRow;
  action: PersonalAppGmailDraftAction;
  api?: PersonalAppGmailAPI;
  onClose: () => void;
}) {
  const [accounts, setAccounts] = useState<{ email: string }[] | null>(null);
  const [accountError, setAccountError] = useState("");
  const [accountEmail, setAccountEmail] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [newDraft, setNewDraft] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draft, setDraft] = useState(() => renderPersonalAppGmailDraft(action, row.values));
  const [review, setReview] = useState<PersonalAppGmailReview | null>(null);
  const { busy, error, run, clearError } = useAppOperation();
  const { workspaceId, id: appId, revision: expectedRevision } = app;
  useEffect(() => {
    if (!api || settingsOpen) return;
    let active = true;
    setAccounts(null);
    setAccountError("");
    void openPersonalAppGmailAction(
      api,
      { workspaceId, appId, rowId: row.id, actionId: action.id },
      newDraft,
    )
      .then(({ prior, accounts: items }) => {
        if (!active) return;
        if (prior) {
          setReview(prior);
          return;
        }
        if (!items) return;
        setAccounts(items);
        setAccountEmail((previous) =>
          items.some((item) => item.email === previous)
            ? previous
            : items.length === 1
              ? items[0].email
              : "",
        );
      })
      .catch((cause) => {
        if (active) setAccountError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      active = false;
    };
  }, [api, workspaceId, appId, action.id, row.id, refresh, newDraft, settingsOpen]);

  if (!api)
    return (
      <section className="pa-box pa-stack">
        <h3>Gmail draft preview</h3>
        <p>
          After installation, choose a connected account and review the draft before creating it in
          Gmail.
        </p>
        <dl className="pa-gmail-envelope">
          <dt>Recipient</dt>
          <dd>{draft.to || "Choose at review"}</dd>
          <dt>Subject</dt>
          <dd>{draft.subject || "(No subject)"}</dd>
        </dl>
        <div className="pa-review-message">{draft.body}</div>
        <div>
          <button onClick={onClose}>Close preview</button>
        </div>
      </section>
    );

  const scope = { workspaceId, appId, rowId: row.id, actionId: action.id };
  const prepare = () =>
    run(async () => {
      const prepared = await api.prepareGmailDraft({
        ...scope,
        expectedRevision,
        rowRevision: row.revision,
        accountEmail,
        ...draft,
      });
      setReview(prepared);
    });

  function editReview(prior: PersonalAppGmailReview) {
    clearError();
    setAccountEmail(prior.accountEmail);
    setDraft({ to: prior.to, subject: prior.subject, body: prior.body });
    setAccounts(null);
    setReview(null);
    setNewDraft(true);
    setRefresh((n) => n + 1);
  }

  // Cancel and Edit revoke the old confirmation before leaving its review screen.
  const leaveReview = (next: () => void) => {
    if (!review || review.status !== "ready") {
      next();
      return;
    }
    void run(async () => {
      const receiptScope = { ...scope, reviewId: review.reviewId };
      try {
        await api.discardGmailReview(receiptScope);
      } catch (cause) {
        const updated = await api.latestGmailReceipt(receiptScope).catch(() => null);
        if (updated) setReview(updated);
        throw cause;
      }
      next();
    });
  };

  if (settingsOpen)
    return (
      <GoogleDraftSettings
        onClose={() => {
          clearError();
          setSettingsOpen(false);
          setRefresh((n) => n + 1);
        }}
      />
    );

  const connectionError =
    /reconnect|account|credential|oauth|reauth|invalid.grant|authenticat|authoriz|scope|token|\b40[13]\b/i.test(
      error,
    );
  const settingsButton = (
    <button
      type="button"
      disabled={busy}
      onClick={() =>
        leaveReview(() => {
          if (review) editReview(review);
          setSettingsOpen(true);
        })
      }
    >
      <Settings size={14} />
      Open Google Workspace settings
    </button>
  );

  if (review)
    return (
      <>
        <GmailDraftReviewDetails
          key={review.reviewId}
          review={review}
          busy={busy}
          onClose={() => leaveReview(onClose)}
          onEdit={() => leaveReview(() => editReview(review))}
          onRefresh={() =>
            void run(async () => {
              const latest = await api.latestGmailReceipt({ ...scope, reviewId: review.reviewId });
              if (!latest) throw new Error("This local draft receipt is unavailable.");
              setReview(latest);
            })
          }
          onResolve={(outcome) =>
            void run(async () => {
              setReview(
                await api.resolveGmailReceipt({ ...scope, reviewId: review.reviewId, outcome }),
              );
            })
          }
          onCreate={() =>
            void run(async () => {
              const result = await confirmPersonalAppGmailDraft(api, scope, review);
              setReview(result.review);
              if (result.error) throw new Error(result.error);
            })
          }
        />
        {error && (
          <div className="pa-stack">
            <AppError>{error}</AppError>
            {review.status === "ready" && connectionError && <div>{settingsButton}</div>}
          </div>
        )}
      </>
    );

  return (
    <section className="pa-box pa-stack" aria-label="Prepare Gmail draft">
      <h3>Prepare Gmail draft</h3>
      {accountError || accounts?.length === 0 ? (
        <>
          <AppError>{accountError}</AppError>
          {!accountError && (
            <p>Connect a Google Workspace account with permission to create Gmail drafts.</p>
          )}
          <div className="pa-actions">
            {settingsButton}
            <button onClick={() => setRefresh((n) => n + 1)}>Check again</button>
            <button onClick={onClose}>Cancel</button>
          </div>
        </>
      ) : accounts === null ? (
        <>
          <p role="status">Loading Gmail action…</p>
          <div>
            <button onClick={onClose}>Cancel</button>
          </div>
        </>
      ) : (
        <form
          className="pa-stack"
          onSubmit={(event) => {
            event.preventDefault();
            void prepare();
          }}
        >
          <fieldset className="pa-form-fields" disabled={busy}>
            <label className="pa-label">
              Gmail account
              <select
                required
                value={accountEmail}
                onChange={(event) => setAccountEmail(event.target.value)}
              >
                <option value="">Choose account…</option>
                {accounts.map((account) => (
                  <option key={account.email} value={account.email}>
                    {account.email}
                  </option>
                ))}
              </select>
            </label>
            <label className="pa-label">
              Recipient
              <input
                type="email"
                placeholder="Optional"
                value={draft.to}
                onChange={(event) => setDraft({ ...draft, to: event.target.value })}
              />
            </label>
          </fieldset>
          <label className="pa-label">
            Subject
            <input
              value={draft.subject}
              maxLength={500}
              disabled={busy}
              onChange={(event) => setDraft({ ...draft, subject: event.target.value })}
            />
          </label>
          <label className="pa-label">
            Message
            <textarea
              rows={5}
              value={draft.body}
              maxLength={16000}
              required
              disabled={busy}
              onChange={(event) => setDraft({ ...draft, body: event.target.value })}
            />
          </label>
          <AppError>{error}</AppError>
          {connectionError && <div>{settingsButton}</div>}
          <div className="pa-actions">
            <button className="pa-primary" disabled={busy || !accountEmail || !draft.body.trim()}>
              {busy ? "Preparing…" : "Review Gmail draft"}
            </button>
            <button type="button" disabled={busy} onClick={onClose}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
