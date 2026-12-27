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
import { getLanguage } from "../../i18n";
import { translate } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";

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
  if (review.status !== "ready")
    throw new Error(translate(getLanguage(), "personalApps.gmail.noPendingApproval"));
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
  const { t, language } = useTranslation();
  return createPortal(
    <div className="mcp-modal-overlay" lang={language}>
      <ModalDialog
        className="cm-integration-modal"
        aria-label={t("personalApps.gmail.settingsAria")}
        onClose={onClose}
      >
        <header className="cm-detail-header">
          <div className="cm-detail-title">
            <h2>{t("personalApps.gmail.settingsTitle")}</h2>
          </div>
          <button className="button-secondary" onClick={onClose}>
            {t("personalApps.gmail.backToDraft")}
          </button>
        </header>
        <div className="cm-integration-modal-body">
          <Suspense fallback={<p role="status">{t("personalApps.gmail.openingSettings")}</p>}>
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
  const { t, language } = useTranslation();
  const ready = review.status === "ready";
  const created = review.status === "created";
  return (
    <section
      className="pa-box pa-stack"
      aria-label={t("personalApps.gmail.reviewAria")}
      lang={language}
    >
      <h3>
        {ready ? t("personalApps.gmail.reviewHeading") : t("personalApps.gmail.receiptHeading")}
      </h3>
      {created && (
        <p className="pa-gmail-status" role="status">
          <Check size={16} />
          {t("personalApps.gmail.created")}
        </p>
      )}
      {review.status === "resolved" && (
        <p role="status">
          {review.resolution === "found"
            ? t("personalApps.gmail.reportedFound")
            : t("personalApps.gmail.reportedMissing")}
        </p>
      )}
      {review.status === "pending" && <p role="status">{t("personalApps.gmail.pending")}</p>}
      {review.status === "unknown" && <p role="status">{t("personalApps.gmail.unknown")}</p>}
      <dl className="pa-gmail-envelope">
        <dt>{t("personalApps.gmail.account")}</dt>
        <dd>{review.accountEmail}</dd>
        <dt>{t("personalApps.gmail.recipient")}</dt>
        <dd>{review.to || t("personalApps.gmail.noRecipient")}</dd>
        <dt>{t("personalApps.gmail.subject")}</dt>
        <dd>{review.subject || t("personalApps.gmail.noSubject")}</dd>
        {created && review.draftId && (
          <>
            <dt>{t("personalApps.gmail.draftId")}</dt>
            <dd>{review.draftId}</dd>
          </>
        )}
      </dl>
      <div>
        <h4 className="pa-message-label">{t("personalApps.gmail.message")}</h4>
        <div className="pa-review-message">{review.body}</div>
      </div>
      {review.status === "unknown" && (
        <details className="pa-action-mapping">
          <summary>{t("personalApps.gmail.recordFoundSummary")}</summary>
          <div className="pa-stack">
            <label className="pa-label">
              {t("personalApps.gmail.checkedFolderFor", { account: review.accountEmail })}
              <select
                disabled={busy}
                value={outcome}
                onChange={(e) => setOutcome(e.target.value as typeof outcome)}
              >
                <option value="">{t("personalApps.gmail.chooseOutcome")}</option>
                <option value="found">{t("personalApps.gmail.outcomeFound")}</option>
                <option value="not_found">{t("personalApps.gmail.outcomeNotFound")}</option>
              </select>
            </label>
            <div>
              <button disabled={busy || !outcome} onClick={() => outcome && onResolve(outcome)}>
                {t("personalApps.gmail.recordCheck")}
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
              {t("personalApps.gmail.createDraft")}
            </button>
            <button disabled={busy} onClick={onEdit}>
              {t("personalApps.gmail.editDraft")}
            </button>
          </>
        )}
        {(created || review.status === "resolved") && (
          <button onClick={onEdit} disabled={busy}>
            {t("personalApps.gmail.newDraft")}
          </button>
        )}
        {(review.status === "unknown" || review.status === "pending") && (
          <button disabled={busy} onClick={onRefresh}>
            <RefreshCw size={14} />
            {t("personalApps.gmail.checkStatus")}
          </button>
        )}
        <button disabled={busy} onClick={onClose}>
          {ready ? t("personalApps.common.cancel") : t("personalApps.common.close")}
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
  const { t, language } = useTranslation();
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
      <section className="pa-box pa-stack" lang={language}>
        <h3>{t("personalApps.gmail.previewHeading")}</h3>
        <p>{t("personalApps.gmail.previewBody")}</p>
        <dl className="pa-gmail-envelope">
          <dt>{t("personalApps.gmail.recipient")}</dt>
          <dd>{draft.to || t("personalApps.gmail.chooseAtReview")}</dd>
          <dt>{t("personalApps.gmail.subject")}</dt>
          <dd>{draft.subject || t("personalApps.gmail.noSubject")}</dd>
        </dl>
        <div className="pa-review-message">{draft.body}</div>
        <div>
          <button onClick={onClose}>{t("personalApps.gmail.closePreview")}</button>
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
      {t("personalApps.gmail.openSettings")}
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
              if (!latest)
                throw new Error(translate(getLanguage(), "personalApps.gmail.receiptUnavailable"));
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
    <section
      className="pa-box pa-stack"
      aria-label={t("personalApps.gmail.prepareAria")}
      lang={language}
    >
      <h3>{t("personalApps.gmail.prepareHeading")}</h3>
      {accountError || accounts?.length === 0 ? (
        <>
          <AppError>{accountError}</AppError>
          {!accountError && <p>{t("personalApps.gmail.connectAccount")}</p>}
          <div className="pa-actions">
            {settingsButton}
            <button onClick={() => setRefresh((n) => n + 1)}>
              {t("personalApps.gmail.checkAgain")}
            </button>
            <button onClick={onClose}>{t("personalApps.common.cancel")}</button>
          </div>
        </>
      ) : accounts === null ? (
        <>
          <p role="status">{t("personalApps.gmail.loadingAction")}</p>
          <div>
            <button onClick={onClose}>{t("personalApps.common.cancel")}</button>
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
              {t("personalApps.gmail.accountLabel")}
              <select
                required
                value={accountEmail}
                onChange={(event) => setAccountEmail(event.target.value)}
              >
                <option value="">{t("personalApps.gmail.chooseAccount")}</option>
                {accounts.map((account) => (
                  <option key={account.email} value={account.email}>
                    {account.email}
                  </option>
                ))}
              </select>
            </label>
            <label className="pa-label">
              {t("personalApps.gmail.recipientLabel")}
              <input
                type="email"
                placeholder={t("personalApps.gmail.optional")}
                value={draft.to}
                onChange={(event) => setDraft({ ...draft, to: event.target.value })}
              />
            </label>
          </fieldset>
          <label className="pa-label">
            {t("personalApps.gmail.subjectLabel")}
            <input
              value={draft.subject}
              maxLength={500}
              disabled={busy}
              onChange={(event) => setDraft({ ...draft, subject: event.target.value })}
            />
          </label>
          <label className="pa-label">
            {t("personalApps.gmail.messageLabel")}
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
              {busy ? t("personalApps.gmail.preparing") : t("personalApps.gmail.reviewDraft")}
            </button>
            <button type="button" disabled={busy} onClick={onClose}>
              {t("personalApps.common.cancel")}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
