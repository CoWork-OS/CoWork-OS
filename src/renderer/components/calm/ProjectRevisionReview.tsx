import { useEffect, useId, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { remarkGfm } from "../../utils/remark-gfm";
import { X } from "lucide-react";
import type { ProjectPreview, ProjectRevision } from "../../../shared/project-delivery";
import { PDFDocumentSurface } from "../PDFDocumentSurface";
import {
  BYTE_PAGE,
  bytePage,
  renderReviewBytes,
  verifyReviewBytes,
  type ReviewContent,
} from "./project-review-content";

function reviewError(error: unknown) {
  return error instanceof Error
    ? error.message.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, "")
    : "Unable to verify this file. Open it again.";
}

/** Markdown is inert. Embedded resources and links are shown without loading their targets. */
export function ProjectMarkdown({ text }: { text: string }) {
  const [source, setSource] = useState(false);
  return (
    <>
      <button type="button" className="project-panel-link" onClick={() => setSource(!source)}>
        {source ? "Show formatted text" : "Show source"}
      </button>
      {source ? (
        <pre>{text}</pre>
      ) : (
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            a: ({ children, href }) => (
              <span>
                {children} {href && <code>{href}</code>}
              </span>
            ),
            img: ({ alt, src }) => (
              <span>
                Image · {alt} {typeof src === "string" && <code>{src}</code>}
              </span>
            ),
          }}
        >
          {text}
        </ReactMarkdown>
      )}
    </>
  );
}

function ProjectBytes({ bytes }: { bytes: Uint8Array }) {
  const [page, setPage] = useState(0);
  const pages = Math.ceil(bytes.length / BYTE_PAGE);
  return (
    <>
      <p>Binary file · {bytes.length.toLocaleString()} bytes. Review its raw contents below.</p>
      <div className="project-panel-actions">
        <button disabled={!page} type="button" onClick={() => setPage(page - 1)}>
          Previous
        </button>
        <span>
          Page {page + 1} of {pages}
        </span>
        <button disabled={page + 1 >= pages} type="button" onClick={() => setPage(page + 1)}>
          Next
        </button>
      </div>
      <pre className="project-review-bytes">{bytePage(bytes, page)}</pre>
    </>
  );
}

// Long documents use a single mounted canvas. Avoid retaining one high-resolution
// bitmap per page just to review the selected revision.
const MAX_CONTINUOUS_PAGES = 4;

function ProjectPdf({
  path,
  data,
  onReady,
  onError,
}: {
  path: string;
  data: string;
  onReady: (ready: boolean) => void;
  onError: (message: string) => void;
}) {
  const [count, setCount] = useState(0);
  const [page, setPage] = useState(0);
  const currentPage = useRef(0);
  const drawn = useRef(new Set<number>());
  const paged = count > MAX_CONTINUOUS_PAGES;
  const move = (next: number) => {
    if (next === currentPage.current || next < 0 || next >= count) return;
    currentPage.current = next;
    onReady(false);
    setPage(next);
  };
  return (
    <>
      {paged && (
        <>
          <div className="project-panel-actions">
            <button type="button" disabled={page === 0} onClick={() => move(page - 1)}>
              Previous page
            </button>
            <span>
              Page {page + 1} of {count}
            </span>
            <input
              type="range"
              aria-label="Go to page"
              min={1}
              max={count}
              value={page + 1}
              onChange={(event) => move(event.currentTarget.valueAsNumber - 1)}
            />
            <button type="button" disabled={page + 1 === count} onClick={() => move(page + 1)}>
              Next page
            </button>
          </div>
          <p className="project-panel-meta">Acceptance applies to the whole PDF.</p>
        </>
      )}
      <PDFDocumentSurface
        fileName={path}
        pdfDataBase64={data}
        selection={null}
        onSelectionChange={() => {}}
        readOnly
        visiblePageIndex={!count || paged ? page : null}
        onPageCountChange={(total) => {
          setCount(total);
          if (!total) onError("This PDF has no pages to review.");
        }}
        onPageRendered={(index, total) => {
          if (total > MAX_CONTINUOUS_PAGES) {
            if (index === currentPage.current) onReady(true);
          } else if (drawn.current.add(index).size === total) {
            onReady(true);
          }
        }}
        onRenderError={() =>
          onError("Could not display this PDF. Check the file before accepting.")
        }
      />
    </>
  );
}

type View = { preview: ProjectPreview; content?: ReviewContent };

export function ProjectRevisionReview({
  revision,
  onClose,
}: {
  revision: ProjectRevision;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [view, setView] = useState<View>();
  const [error, setError] = useState("");
  const [opened, setOpened] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selection, setSelection] = useState<{ digest?: string }>({});

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => {
    let active = true;
    setError("");
    setView(undefined);
    setOpened(false);
    void (async () => {
      const preview = await window.electronAPI.previewProjectRevision({
        ...revision,
        reviewSha256: selection.digest,
      });
      if (!active) return;
      if (!preview.content) {
        setView({ preview });
        return;
      }
      const bytes = await verifyReviewBytes(revision, preview, selection.digest);
      const content = await renderReviewBytes(revision.path, bytes);
      if (!active) return;
      setView({ preview, content });
      setOpened(content.kind !== "image" && content.kind !== "pdf");
    })().catch((reason) => {
      if (active) setError(reviewError(reason));
    });
    return () => {
      active = false;
    };
  }, [revision, selection]);

  const preview = view?.preview;
  const content = view?.content;
  const accepted = preview?.history.find((item) => item.reviewedSha256 === preview.reviewedSha256);
  const accept = async () => {
    if (!preview?.content || !opened || accepted || saving || error) return;
    setSaving(true);
    try {
      const record = await window.electronAPI.acceptProjectRevision({
        ...revision,
        reviewId: preview.content.reviewId,
        reviewedSha256: preview.reviewedSha256,
      });
      setView({ content, preview: { ...preview, history: [record, ...preview.history] } });
    } catch (reason) {
      setOpened(false);
      setError(reviewError(reason));
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="project-review"
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onClose();
      }}
    >
      <div className="project-review-inner">
        <header className="project-panel-header">
          <div className="project-panel-heading">
            <h2 id={heading}>{revision.path}</h2>
            <p className="project-panel-meta">
              Run {revision.runId} · {revision.taskKey}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close review"
            className="project-panel-icon-button"
            disabled={saving}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>
        <div className="project-review-body">
          {preview?.check && (
            <p className="project-panel-help">
              <strong>Review guidance</strong> · {preview.check}
            </p>
          )}
          {preview?.changed && (
            <p role="status" className="project-review-change">
              This file changed after delivery. The original review applies only to the original
              bytes.
              {content
                ? " You are reviewing the current file."
                : !preview.issue && " Open the current revision for a separate review."}
            </p>
          )}
          <div className="project-review-digests">
            <span>Delivered SHA-256</span>
            <code>{revision.sha256}</code>
            {preview?.changed && (
              <>
                <span>Current SHA-256</span>
                <code>{preview.reviewedSha256}</code>
              </>
            )}
          </div>
          {preview?.issue && (
            <p className="project-panel-error" role="alert">
              {preview.issue}
            </p>
          )}
          {preview && !preview.issue && !content && !error && (
            <div className="project-panel-actions project-panel-actions-start">
              <button
                className="primary"
                type="button"
                onClick={() => setSelection({ digest: preview.reviewedSha256 })}
              >
                Review current revision
              </button>
            </div>
          )}
          {!error && !preview && <p role="status">Verifying the file…</p>}
          {content && (
            <article
              key={preview?.content?.reviewId}
              className="project-review-content"
              aria-label="Revision contents"
            >
              {content.kind === "text" && <pre>{content.text}</pre>}
              {content.kind === "document" && (
                <>
                  <p className="project-panel-meta">{content.note}</p>
                  <pre>{content.text}</pre>
                </>
              )}
              {content.kind === "markdown" && <ProjectMarkdown text={content.text} />}
              {content.kind === "image" && (
                <img
                  alt={revision.path}
                  src={content.data}
                  onLoad={() => setOpened(true)}
                  onError={() => {
                    setOpened(false);
                    setError("This image could not be displayed.");
                  }}
                />
              )}
              {content.kind === "pdf" && (
                <ProjectPdf
                  path={revision.path}
                  data={content.data}
                  onReady={setOpened}
                  onError={(message) => {
                    setOpened(false);
                    setError(message);
                  }}
                />
              )}
              {content.kind === "binary" && <ProjectBytes bytes={content.bytes} />}
            </article>
          )}
          {preview && preview.history.length > 0 && (
            <details className="project-review-history" open={preview.changed}>
              <summary>Acceptance history ({preview.history.length})</summary>
              {preview.history.map((item) => (
                <p key={item.reviewedSha256}>
                  {item.reviewedSha256 === revision.sha256 ? "Original" : "Revision"} ·{" "}
                  {new Date(item.acceptedAt).toLocaleString()}
                  <code>{item.reviewedSha256}</code>
                </p>
              ))}
            </details>
          )}
        </div>
        <footer>
          {error && (
            <p role="alert" className="project-panel-error">
              {error}
            </p>
          )}
          {accepted && !error && (
            <p role="status" className="project-panel-notice">
              Accepted this revision on {new Date(accepted.acceptedAt).toLocaleString()}
            </p>
          )}
          <div className="project-panel-actions">
            <button type="button" onClick={onClose} disabled={saving}>
              Close
            </button>
            {error || preview?.issue ? (
              <button type="button" onClick={() => setSelection({})}>
                Check file again
              </button>
            ) : (
              content &&
              !accepted && (
                <button
                  className="primary"
                  type="button"
                  disabled={!opened || saving}
                  onClick={() => void accept()}
                >
                  {saving ? "Accepting…" : "Accept this revision"}
                </button>
              )
            )}
          </div>
        </footer>
      </div>
    </dialog>
  );
}
