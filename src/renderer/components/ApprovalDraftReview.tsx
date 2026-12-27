import { useTranslation } from "../i18n/useTranslation";
import { useEffect, useState } from "react";
import type { InputRequest } from "../../shared/types";
import {
  RESPONSIBILITY_ACTION_REVIEW_DECISION_QUESTION_ID,
  resolveInlineApprovalDraftReviewResponse,
} from "../../shared/approval-draft-presentation";
import { describePdfPages, type VisualConsentSubject } from "../../shared/visual-consent";
import { formatSize } from "./file-hub-format";
import type {
  ApprovalDraftPresentation,
  ApprovalDraftPreview,
  InlineApprovalDraftPresentation as Review,
  ResponsibilityActionReviewPresentation,
} from "../../shared/approval-draft-presentation";
import { conversationCardCopy } from "../i18n/conversation-cards";

export function ApprovalDraftPreviewText({ preview }: { preview: ApprovalDraftPreview }) {
  const { language, t } = useTranslation();

  return (
    <>
      <pre>{preview.text}</pre>
      {preview.truncated && (
        <p lang={language}>{t("conversationCard.draftReview.previewTruncated")}</p>
      )}
    </>
  );
}

/** The picture or PDF pages the request would send, instead of a text preview. */
function VisualConsentReview({
  draft,
  subject,
  previews,
  loading,
}: {
  draft: ApprovalDraftPresentation;
  subject: VisualConsentSubject;
  previews: ApprovalDraftPreview[];
  loading: boolean;
}) {
  const [undecodable, setUndecodable] = useState<string>();
  const file = draft.state === "bound" ? draft.files[0] : undefined;
  const picture = previews.find(
    (preview) => preview.reference === file?.reference && preview.sha256 === file?.sha256,
  )?.picture;
  const shown = picture && undecodable !== picture.base64;
  const isPdf = subject.kind === "pdf";
  const caption = [
    subject.name,
    isPdf && describePdfPages(subject),
    file?.size !== undefined && formatSize(file.size),
  ].filter(Boolean);
  return (
    <section
      className="session-approval-draft session-approval-visual"
      aria-label={isPdf ? "PDF pages to send" : "Picture to send"}
    >
      {shown && (
        <img
          src={`data:${picture.mimeType};base64,${picture.base64}`}
          alt={isPdf ? `Page ${subject.firstPage} of ${subject.name}` : subject.name}
          onError={() => setUndecodable(picture.base64)}
        />
      )}
      <p className="session-approval-visual-caption" title={file?.sha256}>
        {caption.join(" · ")}
      </p>
      {!shown && (
        <p>
          {loading
            ? "Loading the preview…"
            : file?.status === "missing"
              ? "This file did not exist when CoWork asked."
              : isPdf
                ? "These pages can't be shown here. Open the PDF yourself to check them before you answer."
                : "This picture can't be shown here. Open it yourself to check it before you answer."}
        </p>
      )}
    </section>
  );
}

export function ApprovalDraftReview({
  draft,
  previews,
  loading = false,
  responsibilityActionReview,
}: {
  draft?: ApprovalDraftPresentation;
  previews: ApprovalDraftPreview[];
  loading?: boolean;
  responsibilityActionReview?: ResponsibilityActionReviewPresentation;
}) {
  const { language, t } = useTranslation();
  const copy = conversationCardCopy[language].draftReview;
  return (
    <>
      {/* What will be written leads; the file as it is now follows. */}
      {responsibilityActionReview && (
        <section
          className="session-approval-draft"
          aria-label={t("conversationCard.draftReview.responsibilityAria")}
        >
          <h4 lang={language}>{t("conversationCard.draftReview.responsibilityTitle")}</h4>
          {responsibilityActionReview.state === "invalid" ? (
            <p lang={language}>{t("conversationCard.draftReview.reviewInvalid")}</p>
          ) : (
            <>
              {responsibilityActionReview.review.targetGrant &&
                (responsibilityActionReview.review.targetGrant.permitted ? (
                  <p className="responsibility-grant-note" lang={language}>
                    {t("conversationCard.draftReview.grantNote")}
                  </p>
                ) : (
                  <p className="responsibility-grant-note outside" role="alert">
                    <strong>{t("conversationCard.draftReview.notPermitted")}</strong>{" "}
                    {t("conversationCard.draftReview.mayOnlyWrite", {
                      targets: responsibilityActionReview.review.targetGrant.grantedTargets.length
                        ? responsibilityActionReview.review.targetGrant.grantedTargets.join(", ")
                        : copy.noFiles,
                    })}
                  </p>
                ))}
              <dl>
                <dt lang={language}>{t("conversationCard.draftReview.targetLabel")}</dt>
                <dd>
                  <code>{responsibilityActionReview.review.canonicalPath}</code>
                </dd>
                <dt>SHA-256</dt>
                <dd>
                  <code>{responsibilityActionReview.review.contentSha256}</code>
                </dd>
                <dt lang={language}>{t("conversationCard.draftReview.contentSizeLabel")}</dt>
                <dd>{responsibilityActionReview.review.contentBytes.toLocaleString()} bytes</dd>
              </dl>
              <p lang={language}>{t("conversationCard.draftReview.exactContent")}</p>
              <pre aria-label={t("conversationCard.draftReview.fullContentAria")}>
                {responsibilityActionReview.review.content}
              </pre>
            </>
          )}
        </section>
      )}
      {draft?.subject && (
        <VisualConsentReview
          draft={draft}
          subject={draft.subject}
          previews={previews}
          loading={loading}
        />
      )}
      {draft && !draft.subject && (
        <section
          className="session-approval-draft"
          aria-label={t("conversationCard.draftReview.draftAria")}
        >
          <h4 lang={language}>{t("conversationCard.draftReview.draftTitle")}</h4>
          {draft.state === "unavailable" ? (
            <p lang={language}>{t("conversationCard.draftReview.draftUnavailable")}</p>
          ) : (
            <>
              <p lang={language}>{t("conversationCard.draftReview.draftCaptured")}</p>
              {draft.files.map((file) => (
                <details key={file.reference} open={draft.files.length === 1}>
                  <summary>
                    {file.reference} ·{" "}
                    {file.status === "missing"
                      ? t("conversationCard.draftReview.missingWhenRequested")
                      : `${file.size!.toLocaleString()} bytes`}
                  </summary>
                  {file.sha256 && (
                    <p className="session-approval-draft-version" title={file.sha256}>
                      {t("conversationCard.draftReview.fileVersion", {
                        sha: file.sha256.slice(0, 12),
                      })}
                    </p>
                  )}
                  {previews.find(
                    (preview) =>
                      preview.reference === file.reference && preview.sha256 === file.sha256,
                  ) ? (
                    <ApprovalDraftPreviewText
                      preview={previews.find(
                        (preview) =>
                          preview.reference === file.reference && preview.sha256 === file.sha256,
                      )!}
                    />
                  ) : (
                    file.status === "present" && (
                      <p lang={language}>
                        {loading
                          ? t("conversationCard.draftReview.loadingRevision")
                          : t("conversationCard.draftReview.previewUnavailable")}
                      </p>
                    )
                  )}
                </details>
              ))}
            </>
          )}
        </section>
      )}
    </>
  );
}

export type InlineResponsibilityActionReviewLoadState = "valid" | "invalid";

export function InlineApprovalDraftReview({
  request,
  onResponsibilityActionReviewStateChange,
}: {
  request: InputRequest;
  onResponsibilityActionReviewStateChange?: (
    key: string,
    state: InlineResponsibilityActionReviewLoadState,
  ) => void;
}) {
  const [review, setReview] = useState<{ key: string; value: Review }>();
  const { language, t } = useTranslation();

  const key = `${request.taskId}:${request.id}:${request.requestedAt}:${request.status}:${JSON.stringify(request.questions)}`;
  const requiresResponsibilityActionReview = request.questions.some(
    (question) => question.id === RESPONSIBILITY_ACTION_REVIEW_DECISION_QUESTION_ID,
  );
  useEffect(() => {
    let current = true;
    setReview(undefined);
    const markInvalid = () => {
      if (!current || !requiresResponsibilityActionReview) return;
      onResponsibilityActionReviewStateChange?.(key, "invalid");
      const value = resolveInlineApprovalDraftReviewResponse(undefined, true)!;
      setReview({
        key,
        value,
      });
    };
    if (request.status === "pending") {
      const readReview =
        typeof window === "undefined" ? undefined : window.electronAPI?.getInputRequestDraftReview;
      if (!readReview) {
        markInvalid();
      } else {
        void readReview(request.id, request.taskId)
          .then((value) => {
            if (!current) return;
            const normalized = resolveInlineApprovalDraftReviewResponse(
              value,
              requiresResponsibilityActionReview,
            );
            if (!normalized) {
              if (requiresResponsibilityActionReview) markInvalid();
              return;
            }
            if (requiresResponsibilityActionReview) {
              const state =
                normalized.responsibilityActionReview?.state === "valid" ? "valid" : "invalid";
              onResponsibilityActionReviewStateChange?.(key, state);
              setReview({ key, value: normalized });
              return;
            }
            setReview({ key, value: normalized });
          })
          .catch(() => {
            if (requiresResponsibilityActionReview) markInvalid();
          });
      }
    }
    return () => {
      current = false;
    };
  }, [
    key,
    onResponsibilityActionReviewStateChange,
    request.id,
    request.status,
    request.taskId,
    requiresResponsibilityActionReview,
  ]);
  if (request.status !== "pending") return null;
  if (review?.key !== key && requiresResponsibilityActionReview) {
    return (
      <section
        className="session-approval-draft"
        aria-label={t("conversationCard.draftReview.loadingAria")}
      >
        <h4 lang={language}>{t("conversationCard.draftReview.responsibilityTitle")}</h4>
        <p lang={language}>{t("conversationCard.draftReview.loadingReview")}</p>
      </section>
    );
  }
  if (review?.key !== key) return null;
  return (
    <ApprovalDraftReview
      draft={review.value.draft}
      previews={review.value.previews}
      responsibilityActionReview={review.value.responsibilityActionReview}
    />
  );
}
