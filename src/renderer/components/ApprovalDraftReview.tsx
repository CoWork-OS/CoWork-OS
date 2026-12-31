import { useEffect, useState } from "react";
import type { InputRequest } from "../../shared/types";
import {
  RESPONSIBILITY_ACTION_REVIEW_DECISION_QUESTION_ID,
  resolveInlineApprovalDraftReviewResponse,
} from "../../shared/approval-draft-presentation";
import { describePdfPages, type VisualConsentSubject } from "../../shared/visual-consent";
import { formatSize } from "./file-hub-format";
import { TruncatedText } from "./TruncatedText";
import type {
  ApprovalDraftPresentation,
  ApprovalDraftPreview,
  InlineApprovalDraftPresentation as Review,
  ResponsibilityActionReviewPresentation,
} from "../../shared/approval-draft-presentation";

export function ApprovalDraftPreviewText({ preview }: { preview: ApprovalDraftPreview }) {
  return (
    <>
      <pre>{preview.text}</pre>
      {preview.truncated && <p>Preview truncated. Review the full file in the workspace.</p>}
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
              ? "This file did not exist when CoWork OS asked."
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
  return (
    <>
      {/* What will be written leads; the file as it is now follows. */}
      {responsibilityActionReview && (
        <section
          className="session-approval-draft"
          aria-label="Proposed write for responsibility review"
        >
          <h4>Proposed write for this request</h4>
          {responsibilityActionReview.state === "invalid" ? (
            <p>The proposed write review is invalid. Approval is unavailable; deny this request.</p>
          ) : (
            <>
              {responsibilityActionReview.review.targetGrant &&
                (responsibilityActionReview.review.targetGrant.permitted ? (
                  <p className="responsibility-grant-note">
                    This file is one this responsibility may write.
                  </p>
                ) : (
                  <p className="responsibility-grant-note outside" role="alert">
                    <strong>Not a permitted file.</strong> This responsibility may only write{" "}
                    {responsibilityActionReview.review.targetGrant.grantedTargets.length
                      ? responsibilityActionReview.review.targetGrant.grantedTargets.join(", ")
                      : "no files"}
                    . Allow only if you want this extra file written.
                  </p>
                ))}
              <dl>
                <dt>Target</dt>
                <dd>
                  <code>{responsibilityActionReview.review.canonicalPath}</code>
                </dd>
                <dt>SHA-256</dt>
                <dd>
                  <code>{responsibilityActionReview.review.contentSha256}</code>
                </dd>
                <dt>Content size</dt>
                <dd>{responsibilityActionReview.review.contentBytes.toLocaleString()} bytes</dd>
              </dl>
              <p>Exact proposed content</p>
              <pre aria-label="Full proposed file content">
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
        <section className="session-approval-draft" aria-label="Draft revision for review">
          <h4>
            {draft.state === "bound" && draft.files.length > 1 ? "Current files" : "Current file"}
          </h4>
          {draft.state === "unavailable" ? (
            <p>CoWork OS could not read it. Open it yourself before you answer.</p>
          ) : (
            <>
              {draft.files.map((file) => (
                <details key={file.reference} open={draft.files.length === 1}>
                  <summary
                    title={
                      file.sha256
                        ? `${file.reference}\nVersion ${file.sha256.slice(0, 12)}`
                        : file.reference
                    }
                  >
                    <TruncatedText text={file.reference} mode="start" title={null} />
                    <span>
                      {file.status === "missing" ? "Does not exist yet" : formatSize(file.size!)}
                    </span>
                  </summary>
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
                      <p>
                        {loading
                          ? "Loading the file…"
                          : "Its text can't be shown here. Open it yourself before you answer."}
                      </p>
                    )
                  )}
                </details>
              ))}
              <p>
                Your answer counts only while {draft.files.length > 1 ? "they stay" : "it stays"}{" "}
                like this.
              </p>
            </>
          )}
        </section>
      )}
    </>
  );
}

export type InlineResponsibilityActionReviewLoadState = "valid" | "invalid";

interface InlineApprovalDraftReviewProps {
  request: InputRequest;
  onResponsibilityActionReviewStateChange?: (
    key: string,
    state: InlineResponsibilityActionReviewLoadState,
  ) => void;
}

/** What the main process captured for this request. Undefined until it answers, or without any. */
export function useInlineApprovalDraftReview(
  { request, onResponsibilityActionReviewStateChange }: InlineApprovalDraftReviewProps,
  enabled = true,
): Review | undefined {
  const [review, setReview] = useState<{ key: string; value: Review }>();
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
    if (enabled && request.status === "pending") {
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
    enabled,
    key,
    onResponsibilityActionReviewStateChange,
    request.id,
    request.status,
    request.taskId,
    requiresResponsibilityActionReview,
  ]);
  return review?.key === key ? review.value : undefined;
}

export function InlineApprovalDraftReview(props: InlineApprovalDraftReviewProps) {
  const review = useInlineApprovalDraftReview(props);
  const requiresResponsibilityActionReview = props.request.questions.some(
    (question) => question.id === RESPONSIBILITY_ACTION_REVIEW_DECISION_QUESTION_ID,
  );
  if (props.request.status !== "pending") return null;
  if (!review && requiresResponsibilityActionReview) {
    return (
      <section className="session-approval-draft" aria-label="Proposed write review loading">
        <h4>Proposed write for this request</h4>
        <p>
          Loading the exact proposed content. Allow once remains unavailable until review loads.
        </p>
      </section>
    );
  }
  if (!review) return null;
  return (
    <ApprovalDraftReview
      draft={review.draft}
      previews={review.previews}
      responsibilityActionReview={review.responsibilityActionReview}
    />
  );
}
