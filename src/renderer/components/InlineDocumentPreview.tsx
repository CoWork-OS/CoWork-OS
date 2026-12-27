import { useTranslation } from "../i18n/useTranslation";
import { getLanguage } from "../i18n";
import { translate, type Translator } from "../i18n/catalog";
import { useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { usePreviewFileReader } from "../utils/preview-files";
import { markdownTableComponents } from "./MarkdownTable";
import { TruncatedText } from "./TruncatedText";

type InlineDocumentPreviewProps = {
  filePath: string;
  workspacePath: string;
  onOpenViewer?: (path: string) => void;
};

type SupportedDocumentType = "pdf" | "docx" | "document" | "markdown" | "latex" | "text" | "code";

const PREVIEW_MAX_CHARS = 1600;

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

function isDocumentType(type: string): type is SupportedDocumentType {
  return (
    type === "pdf" ||
    type === "docx" ||
    type === "document" ||
    type === "markdown" ||
    type === "latex" ||
    type === "text" ||
    type === "code"
  );
}

function htmlToText(html: string): string {
  if (!html) return "";
  try {
    const parsed = new DOMParser().parseFromString(html, "text/html");
    return parsed.body?.textContent || "";
  } catch {
    return html.replace(/<[^>]+>/g, " ");
  }
}

function getTypeLabel(type: SupportedDocumentType, t: Translator): string {
  switch (type) {
    case "pdf":
      return "PDF";
    case "docx":
    case "document":
      return "Word";
    case "markdown":
      return "Markdown";
    case "latex":
      return "LaTeX";
    case "code":
      return t("inlinePreview.code");
    case "text":
    default:
      return t("inlinePreview.text");
  }
}

function getPreviewText(data: {
  fileType: SupportedDocumentType;
  content: string | null;
  htmlContent?: string;
  documentPreview?: { text: string; htmlContent?: string };
}): string {
  if (data.fileType === "docx" || data.fileType === "document") {
    return (
      data.documentPreview?.text ||
      htmlToText(data.documentPreview?.htmlContent || data.htmlContent || "")
    );
  }
  return data.content || "";
}

export function InlineDocumentPreview({
  filePath,
  workspacePath,
  onOpenViewer,
}: InlineDocumentPreviewProps) {
  const readFile = usePreviewFileReader();
  const { t, language } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [fileType, setFileType] = useState<SupportedDocumentType | null>(null);
  const [content, setContent] = useState("");
  const [size, setSize] = useState<number>(0);
  const [pdfThumbnailDataUrl, setPdfThumbnailDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      setLoading(true);
      setError(null);
      setFileName("");
      setFileType(null);
      setContent("");
      setSize(0);
      setPdfThumbnailDataUrl(null);

      try {
        const response = await readFile(filePath, workspacePath);
        if (cancelled) return;
        if (!response.success || !response.data) {
          setError(response.error || translate(getLanguage(), "inlinePreview.documentLoadFailed"));
          return;
        }
        const docType = response.data.fileType;
        if (!isDocumentType(docType)) {
          setError(translate(getLanguage(), "inlinePreview.documentUnsupported"));
          return;
        }

        setFileName(response.data.fileName || filePath.split("/").pop() || filePath);
        setFileType(docType);
        setSize(typeof response.data.size === "number" ? response.data.size : 0);
        setPdfThumbnailDataUrl(
          typeof response.data.pdfThumbnailDataUrl === "string"
            ? response.data.pdfThumbnailDataUrl
            : null,
        );
        setContent(
          getPreviewText({
            fileType: docType,
            content: response.data.content,
            htmlContent: response.data.htmlContent,
            documentPreview: response.data.documentPreview,
          }).replace(/\r\n/g, "\n"),
        );
      } catch (e: unknown) {
        if (cancelled) return;
        setError(
          e instanceof Error
            ? e.message
            : translate(getLanguage(), "inlinePreview.documentLoadFailed"),
        );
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
  }, [filePath, workspacePath, readFile]);

  const preview = useMemo(() => {
    const normalized = String(content || "").trim();
    if (!normalized) {
      return { text: "", truncated: false };
    }
    if (normalized.length <= PREVIEW_MAX_CHARS) {
      return { text: normalized, truncated: false };
    }
    return {
      text: `${normalized.slice(0, PREVIEW_MAX_CHARS).trimEnd()}\n…`,
      truncated: true,
    };
  }, [content]);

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

  if (loading) {
    return (
      <div lang={language} className="inline-document-preview">
        <div className="inline-document-loading">{t("documentEditor.loadingModal")}</div>
      </div>
    );
  }

  if (error) {
    return (
      <div lang={language} className="inline-document-preview">
        <div className="inline-document-error">{error}</div>
      </div>
    );
  }

  if (!fileType) return null;

  const subtitle = [getTypeLabel(fileType, t), formatFileSize(size)].filter(Boolean).join(" • ");
  const hasPdfThumbnail = fileType === "pdf" && typeof pdfThumbnailDataUrl === "string";

  return (
    <div lang={language} className="inline-document-preview">
      <div className="inline-document-header">
        <div className="inline-document-header-left">
          <div className={`inline-document-icon inline-document-icon-${fileType}`}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
              <path
                d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7z"
                stroke="currentColor"
                strokeWidth="2"
              />
              <polyline points="14 2 14 8 20 8" stroke="currentColor" strokeWidth="2" />
              <line x1="9" y1="13" x2="17" y2="13" stroke="currentColor" strokeWidth="2" />
              <line x1="9" y1="17" x2="15" y2="17" stroke="currentColor" strokeWidth="2" />
            </svg>
          </div>
          <div className="inline-document-name-wrap">
            <TruncatedText className="inline-document-filename" mode="middle" text={fileName} />
            {subtitle && <div className="inline-document-subtitle">{subtitle}</div>}
          </div>
        </div>

        <div className="inline-document-header-actions">
          <button
            className="inline-document-action-btn"
            onClick={handleOpen}
            title={t("inlinePreview.open")}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <polyline points="15 3 21 3 21 9" />
              <polyline points="9 21 3 21 3 15" />
              <line x1="21" y1="3" x2="14" y2="10" />
              <line x1="3" y1="21" x2="10" y2="14" />
            </svg>
          </button>
        </div>
      </div>

      {hasPdfThumbnail ? (
        <button
          className="inline-document-thumbnail-button"
          type="button"
          onClick={handleOpen}
          title={t("inlinePreview.openPdf")}
          aria-label={t("inlinePreview.openPdf")}
        >
          <div className="inline-document-thumbnail-wrap">
            <img
              src={pdfThumbnailDataUrl || ""}
              alt={t("inlinePreview.firstPage", { name: fileName })}
              className="inline-document-thumbnail-image"
            />
          </div>
        </button>
      ) : fileType === "markdown" ? (
        <div className="inline-document-markdown markdown-content">
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownTableComponents}>
            {preview.text || t("inlinePreview.noText")}
          </ReactMarkdown>
        </div>
      ) : (
        <pre className="inline-document-content">{preview.text || t("inlinePreview.noText")}</pre>
      )}
      {!hasPdfThumbnail && preview.truncated && (
        <div className="inline-document-truncated">
          {t("inlinePreview.truncated", { count: PREVIEW_MAX_CHARS.toLocaleString() })}
        </div>
      )}
    </div>
  );
}
