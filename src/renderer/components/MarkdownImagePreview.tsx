import { useEffect, useMemo, useState } from "react";
import { usePictureRecall, usePreviewFileReader } from "../utils/preview-files";
import { rememberPicture, rememberPictureSize } from "../utils/shown-pictures";
import { ImageLightbox } from "./ImageLightbox";

type MarkdownImagePreviewProps = {
  src?: string;
  alt?: string;
  title?: string;
  workspacePath?: string;
  /** Render nothing (instead of a loading/error note) until the image is ready. */
  quiet?: boolean;
  /** The session the image is shown in: its lightbox can take pinned comments. */
  taskId?: string;
};

const REMOTE_IMAGE_RE = /^https?:\/\//i;
const DATA_IMAGE_RE = /^data:image\//i;

function normalizeFileSrc(src: string): string {
  if (src.startsWith("file://")) {
    const rawPath = src.replace(/^file:\/\//, "");
    try {
      return decodeURIComponent(rawPath)
        .replace(/^\/([a-zA-Z]:\/)/, "$1")
        .split(/[?#]/)[0];
    } catch {
      return rawPath.replace(/^\/([a-zA-Z]:\/)/, "$1").split(/[?#]/)[0];
    }
  }
  // Markdown renderers percent-encode destinations (e.g. spaces -> %20); decode relative paths.
  const withoutQuery = src.split(/[?#]/)[0];
  try {
    return decodeURIComponent(withoutQuery);
  } catch {
    return withoutQuery;
  }
}

function isLocalImageSrc(src: string): boolean {
  if (!src || src.startsWith("#")) return false;
  if (DATA_IMAGE_RE.test(src) || REMOTE_IMAGE_RE.test(src)) return false;
  // "C:\\Users" is a path, not a scheme.
  if (/^[a-zA-Z]:[\\/]/.test(src)) return true;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(src) && !src.startsWith("file://")) return false;
  return true;
}

export function MarkdownImagePreview({
  src = "",
  alt = "",
  title,
  workspacePath,
  quiet = false,
  taskId,
}: MarkdownImagePreviewProps) {
  const readFile = usePreviewFileReader();
  const recall = usePictureRecall();
  const trimmedSrc = src.trim();
  const localPath = useMemo(
    () => (isLocalImageSrc(trimmedSrc) ? normalizeFileSrc(trimmedSrc) : null),
    [trimmedSrc],
  );
  const [recalled] = useState(() =>
    localPath && workspacePath ? recall(localPath, workspacePath) : undefined,
  );
  const [resolvedPath, setResolvedPath] = useState(recalled?.file.path ?? "");
  const [displaySrc, setDisplaySrc] = useState(
    DATA_IMAGE_RE.test(trimmedSrc) || REMOTE_IMAGE_RE.test(trimmedSrc)
      ? trimmedSrc
      : (recalled?.file.content ?? ""),
  );
  const [fileName, setFileName] = useState(recalled?.file.fileName ?? "");
  const [loading, setLoading] = useState(Boolean(localPath && workspacePath && !recalled));
  const [error, setError] = useState("");
  const [isExpanded, setIsExpanded] = useState(false);

  useEffect(() => {
    if (!localPath || !workspacePath) {
      setDisplaySrc(
        DATA_IMAGE_RE.test(trimmedSrc) || REMOTE_IMAGE_RE.test(trimmedSrc) ? trimmedSrc : "",
      );
      setLoading(false);
      setError(localPath ? "Image preview needs an active workspace." : "");
      setFileName("");
      return;
    }

    let cancelled = false;
    const before = recall(localPath, workspacePath);
    setLoading(!before);
    setError("");
    setDisplaySrc(before?.file.content ?? "");
    setFileName(before?.file.fileName ?? "");
    setResolvedPath(before?.file.path ?? "");
    // A picture that was shown stays, even when its file can't be read any more.
    const fail = (message: string) => {
      if (!before) setError(message);
    };

    readFile(localPath, workspacePath)
      .then((response) => {
        if (cancelled) return;
        if (!response.success || !response.data?.content || response.data.fileType !== "image") {
          fail(response.error || "Image preview unavailable.");
          return;
        }
        rememberPicture(localPath, workspacePath, response.data);
        setDisplaySrc(response.data.content);
        setFileName(response.data.fileName || "");
        setResolvedPath(typeof response.data.path === "string" ? response.data.path : "");
      })
      .catch((err: Any) => {
        if (!cancelled) fail(err?.message || "Image preview unavailable.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [localPath, readFile, recall, trimmedSrc, workspacePath]);

  const label = title || alt || fileName || localPath || "Image";

  if (!trimmedSrc) return null;
  if (quiet && (loading || error || !displaySrc)) return null;

  return (
    <>
      <span className="markdown-image-preview">
        {loading && <span className="markdown-image-preview-placeholder">Loading image...</span>}
        {!loading && error && <span className="markdown-image-preview-error">{error}</span>}
        {!loading && !error && displaySrc && (
          <button
            type="button"
            className="markdown-image-preview-button"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setIsExpanded(true);
            }}
            title="Open larger preview"
            aria-label={`Open larger preview for ${label}`}
          >
            <img
              src={displaySrc}
              alt={alt || label}
              className="markdown-image-preview-img"
              width={recalled?.width}
              height={recalled?.height}
              loading={recalled ? undefined : "lazy"}
              decoding={recalled ? "sync" : undefined}
              onLoad={(event) => {
                if (localPath && workspacePath) {
                  rememberPictureSize(localPath, workspacePath, event.currentTarget);
                }
              }}
            />
          </button>
        )}
      </span>

      {isExpanded && displaySrc && (
        <ImageLightbox
          src={displaySrc}
          fileName={label}
          alt={alt || label}
          onClose={() => setIsExpanded(false)}
          comments={
            taskId && workspacePath && resolvedPath
              ? { taskId, filePath: resolvedPath, workspacePath }
              : undefined
          }
        />
      )}
    </>
  );
}
