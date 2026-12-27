import { useTranslation } from "../i18n/useTranslation";
import { getLanguage } from "../i18n";
import { translate } from "../i18n/catalog";
import { useEffect, useMemo, useState } from "react";
import { Download } from "lucide-react";
import { usePictureRecall, usePreviewFileReader } from "../utils/preview-files";
import { rememberPicture, rememberPictureSize } from "../utils/shown-pictures";
import type { FileViewerResult } from "../../electron/preload";

type InlineImagePreviewProps = {
  filePath: string;
  workspacePath: string;
  onOpenViewer?: (path: string) => void;
};

const formatFileSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
};

export function InlineImagePreview({
  filePath,
  workspacePath,
  onOpenViewer,
}: InlineImagePreviewProps) {
  const { t, language } = useTranslation();
  const readFile = usePreviewFileReader();
  const recall = usePictureRecall();
  const [recalled] = useState(() => recall(filePath, workspacePath));
  const [loading, setLoading] = useState(!recalled);
  const [result, setResult] = useState<FileViewerResult["data"] | null>(recalled?.file ?? null);
  const [error, setError] = useState<string | null>(null);
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(
    recalled?.width && recalled.height ? { width: recalled.width, height: recalled.height } : null,
  );

  const meta = useMemo(() => {
    if (!result) return "";
    const size = typeof result.size === "number" ? formatFileSize(result.size) : "";
    const dims = dimensions ? `${dimensions.width}x${dimensions.height}` : "";
    return [dims, size].filter(Boolean).join(" • ");
  }, [result, dimensions]);

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      const before = recall(filePath, workspacePath);
      setLoading(!before);
      setError(null);
      setResult(before?.file ?? null);
      setDimensions(
        before?.width && before.height ? { width: before.width, height: before.height } : null,
      );
      // A picture that was shown stays, even when its file can't be read any more.
      const fail = (message: string) => {
        if (!before) setError(message);
      };

      try {
        const response = await readFile(filePath, workspacePath);
        if (cancelled) return;
        if (!response.success || !response.data) {
          fail(response.error || translate(getLanguage(), "inlinePreview.imageLoadFailed"));
          return;
        }
        if (response.data.fileType !== "image" || !response.data.content) {
          fail(translate(getLanguage(), "inlinePreview.imageUnsupported"));
          return;
        }
        rememberPicture(filePath, workspacePath, response.data);
        setResult(response.data);
      } catch (e: Any) {
        if (cancelled) return;
        fail(e?.message || translate(getLanguage(), "inlinePreview.imageLoadFailed"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    if (filePath && workspacePath) {
      void run();
    } else {
      setLoading(false);
    }

    return () => {
      cancelled = true;
    };
  }, [filePath, workspacePath, readFile, recall]);

  const handleOpen = async () => {
    if (onOpenViewer) {
      onOpenViewer(filePath);
      return;
    }
    try {
      await window.electronAPI.openFile(filePath, workspacePath);
    } catch (e) {
      console.error("Failed to open file:", e);
    }
  };

  return (
    <div lang={language} className="inline-image-preview">
      {loading && (
        <div className="inline-image-preview-loading">{t("inlinePreview.imageLoading")}</div>
      )}

      {!loading && error && <div className="inline-image-preview-error">{error}</div>}

      {!loading && !error && result?.content && (
        <>
          <div className="inline-image-preview-frame">
            <button
              className="inline-image-preview-button"
              type="button"
              onClick={handleOpen}
              title={t("inlinePreview.clickToPreview")}
              aria-label={t("inlinePreview.openImage")}
            >
              <img
                src={result.content}
                alt={result.fileName}
                className="inline-image-preview-image"
                width={dimensions?.width}
                height={dimensions?.height}
                decoding={recalled ? "sync" : undefined}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  rememberPictureSize(filePath, workspacePath, img);
                  if (img?.naturalWidth && img?.naturalHeight) {
                    setDimensions({ width: img.naturalWidth, height: img.naturalHeight });
                  }
                }}
              />
            </button>
            <a
              className="inline-image-preview-download-button"
              href={result.content}
              download={result.fileName || "image.png"}
              title={t("inlinePreview.downloadImage")}
              aria-label={
                result.fileName
                  ? t("inlinePreview.downloadNamed", { name: result.fileName })
                  : t("inlinePreview.downloadImage")
              }
              onClick={(event) => event.stopPropagation()}
            >
              <Download size={17} strokeWidth={2.2} aria-hidden="true" />
            </a>
          </div>
          {meta && <div className="inline-image-preview-meta">{meta}</div>}
        </>
      )}
    </div>
  );
}
