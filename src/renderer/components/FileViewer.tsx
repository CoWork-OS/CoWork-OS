import { ModalDialog } from "./ModalDialog";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import plaintext from "highlight.js/lib/languages/plaintext";
import python from "highlight.js/lib/languages/python";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { FileViewerResult } from "../../electron/preload";
import {
  addFilePreviewHeadingFragments,
  buildFileViewerMarkdownComponents,
  focusFilePreviewFragment,
} from "./file-viewer-markdown";

if (!hljs.getLanguage("typescript")) {
  hljs.registerLanguage("bash", bash);
  hljs.registerLanguage("css", css);
  hljs.registerLanguage("javascript", javascript);
  hljs.registerLanguage("json", json);
  hljs.registerLanguage("markdown", markdown);
  hljs.registerLanguage("plaintext", plaintext);
  hljs.registerLanguage("python", python);
  hljs.registerLanguage("sql", sql);
  hljs.registerLanguage("typescript", typescript);
  hljs.registerLanguage("xml", xml);
  hljs.registerLanguage("yaml", yaml);
}
import { useAgentContext } from "../hooks/useAgentContext";
import { createVideoObjectUrl } from "../utils/videoPlayback";
import { PDFDocumentSurface } from "./PDFDocumentSurface";
import { PresentationViewer } from "./PresentationViewer";
import { ImageLightbox } from "./ImageLightbox";
import { ipcErrorMessage } from "../utils/ipc-error-message";
import { VideoLightbox } from "./VideoLightbox";
import { ThemeIcon } from "./ThemeIcon";
import type { CatalogStringKey } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import {
  AlertTriangleIcon,
  ClipboardIcon,
  CodeIcon,
  FileIcon,
  FileTextIcon,
  FolderIcon,
  GlobeIcon,
  ImageIcon,
  PresentationIcon,
} from "./LineIcons";

type FileViewerData = NonNullable<FileViewerResult["data"]>;
type FileType = FileViewerData["fileType"];

interface FileViewerProps {
  filePath: string;
  artifactId?: string;
  workspacePath?: string;
  initialFileActions?: (showingOriginal: boolean) => ReactNode;
  /** Images opened as a set, in order; the viewer steps through them with `onNavigate`. */
  galleryPaths?: string[];
  onNavigate?: (path: string) => void;
  onClose: () => void;
}

type FilePreviewLocation = { path: string; fragment?: string };

/**
 * A fixed, translatable fallback plus the raw adapter or IPC message when there is one.
 * Raw messages render verbatim; only the fallback translates with the interface language.
 */
type ViewerError = { key?: CatalogStringKey; message?: string };

const formatSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
};

const EXT_LANG_MAP: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  js: "javascript",
  jsx: "javascript",
  py: "python",
  json: "json",
  jsonl: "json",
  geojson: "json",
  yaml: "yaml",
  yml: "yaml",
  md: "markdown",
  markdown: "markdown",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  sql: "sql",
  html: "xml",
  htm: "xml",
  xml: "xml",
  css: "css",
  scss: "css",
  diff: "diff",
  patch: "diff",
  mjs: "javascript",
  cjs: "javascript",
  mts: "typescript",
  cts: "typescript",
  tex: "plaintext",
};

const detectLanguage = (fileName: string): string => {
  const ext = fileName.split(".").pop()?.toLowerCase() || "";
  return EXT_LANG_MAP[ext] || "plaintext";
};

const safeHighlight = (code: string, language: string): string => {
  try {
    if (hljs.getLanguage(language)) {
      return hljs.highlight(code, { language, ignoreIllegals: true }).value;
    }
  } catch {
    // fall through
  }
  // escape HTML for raw fallback
  return code.replace(
    /[&<>"]/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
      })[c] as string,
  );
};

// Minimal RFC 4180 parser supporting quoted fields with embedded commas/newlines
const parseDsv = (text: string, delimiter: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      cell += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === delimiter) {
      row.push(cell);
      cell = "";
      i += 1;
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
      if (ch === "\r" && text[i + 1] === "\n") i += 2;
      else i += 1;
      continue;
    }
    cell += ch;
    i += 1;
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
};

const formatDuration = (seconds: number): string => {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  return `${m}:${s.toString().padStart(2, "0")}`;
};

const IMAGE_PATH_RE = /\.(png|jpe?g|gif|webp|bmp|svg|ico|avif|hei[cf]|tiff?)$/i;
const VIDEO_PATH_RE = /\.(mp4|mov|m4v|webm|mkv|avi|mpe?g)$/i;

interface JsonNodeProps {
  value: unknown;
  name?: string;
  depth: number;
  defaultOpen: boolean;
}

function JsonNode({ value, name, depth, defaultOpen }: JsonNodeProps) {
  const [open, setOpen] = useState(defaultOpen);
  const isObject = value !== null && typeof value === "object";
  const isArray = Array.isArray(value);
  const keyLabel =
    name !== undefined ? <span className="json-node-key">{JSON.stringify(name)}:</span> : null;

  if (!isObject) {
    let valueClass = "json-node-value";
    let display: string;
    if (typeof value === "string") {
      valueClass += " json-node-string";
      display = JSON.stringify(value);
    } else if (typeof value === "number") {
      valueClass += " json-node-number";
      display = String(value);
    } else if (typeof value === "boolean") {
      valueClass += " json-node-boolean";
      display = String(value);
    } else if (value === null) {
      valueClass += " json-node-null";
      display = "null";
    } else {
      display = String(value);
    }
    return (
      <div className="json-node json-node-leaf" style={{ paddingLeft: depth * 14 }}>
        {keyLabel}
        <span className={valueClass}>{display}</span>
      </div>
    );
  }

  const entries = isArray
    ? (value as unknown[]).map((v, i) => [String(i), v] as const)
    : Object.entries(value as Record<string, unknown>);
  const summary = isArray ? `[${entries.length}]` : `{${entries.length}}`;
  const openBracket = isArray ? "[" : "{";
  const closeBracket = isArray ? "]" : "}";

  return (
    <div className="json-node">
      <div
        className="json-node-header"
        style={{ paddingLeft: depth * 14 }}
        onClick={() => setOpen(!open)}
      >
        <span className="json-node-toggle">{open ? "▾" : "▸"}</span>
        {keyLabel}
        <span className="json-node-bracket">{openBracket}</span>
        {!open && <span className="json-node-summary">{summary}</span>}
        {!open && <span className="json-node-bracket">{closeBracket}</span>}
      </div>
      {open && (
        <>
          {entries.map(([k, v]) => (
            <JsonNode
              key={k}
              name={isArray ? undefined : k}
              value={v}
              depth={depth + 1}
              defaultOpen={depth < 1}
            />
          ))}
          <div className="json-node-bracket-close" style={{ paddingLeft: depth * 14 }}>
            {closeBracket}
          </div>
        </>
      )}
    </div>
  );
}

export function FileViewer({
  filePath: initialFilePath,
  workspacePath,
  onClose,
  initialFileActions,
  artifactId,
  galleryPaths,
  onNavigate,
}: FileViewerProps) {
  const [fileHistory, setFileHistory] = useState<FilePreviewLocation[]>([
    { path: initialFilePath },
  ]);
  const { path: filePath, fragment } = fileHistory[fileHistory.length - 1];
  const originalArtifactId = filePath === initialFilePath ? artifactId : undefined;
  const [loading, setLoading] = useState(true);
  const [loadedFile, setLoadedFile] = useState<{ path: string; data: FileViewerData } | null>(null);
  const fileData = loadedFile?.path === filePath ? loadedFile.data : null;
  const [videoPlaybackUrl, setVideoPlaybackUrl] = useState<string | null>(null);
  const [error, setError] = useState<ViewerError | null>(null);
  const [linkError, setLinkError] = useState<ViewerError | null>(null);
  const [actionError, setActionError] = useState<ViewerError | null>(null);
  const [imageDimensions, setImageDimensions] = useState<{ width: number; height: number } | null>(
    null,
  );
  const [audioDurationSec, setAudioDurationSec] = useState<number | null>(null);
  const [jsonRaw, setJsonRaw] = useState(false);
  const [copyFlash, setCopyFlash] = useState(false);
  const agentContext = useAgentContext();
  const { t, language } = useTranslation();
  const copyTimerRef = useRef<number | null>(null);
  const actionRequest = useRef(0);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setFileHistory([{ path: initialFilePath }]);
  }, [initialFilePath, workspacePath]);

  // Ignore stale reads when navigating quickly or closing the viewer.
  useEffect(() => {
    let cancelled = false;
    const loadFile = async () => {
      setLoading(true);
      setLoadedFile(null);
      setError(null);
      setLinkError(null);
      setActionError(null);
      setCopyFlash(false);
      try {
        const result = await window.electronAPI.readFileForViewer(filePath, workspacePath, {
          includePdfBase64: true,
          ...(originalArtifactId ? { artifactId: originalArtifactId } : {}),
        });
        if (cancelled) return;
        if (result.success && result.data) {
          setLoadedFile({ path: filePath, data: result.data });
        } else {
          setError({ key: "fileHub.viewer.loadFailed", message: result.error || undefined });
        }
      } catch (err) {
        if (!cancelled)
          setError({
            key: "fileHub.viewer.loadFailed",
            message: ipcErrorMessage(err) || undefined,
          });
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    loadFile();
    return () => {
      cancelled = true;
      actionRequest.current++;
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, [filePath, workspacePath, originalArtifactId]);

  useEffect(() => {
    if (fragment && fileData && contentRef.current) {
      focusFilePreviewFragment(contentRef.current, fragment);
    }
  }, [fragment, fileData]);

  const markdownComponents = useMemo(
    () =>
      buildFileViewerMarkdownComponents({
        filePath: fileData?.path || filePath,
        onOpenFile: (path, fragment) => {
          setLinkError(null);
          setFileHistory((history) => [...history, { path, fragment }]);
        },
        onOpenFragment: (value) => {
          setLinkError(null);
          if (contentRef.current) focusFilePreviewFragment(contentRef.current, value);
        },
        onOpenExternal: (url) => {
          setLinkError(null);
          return window.electronAPI.openExternal(url);
        },
        onError: (cause) =>
          setLinkError({
            key: "fileHub.viewer.linkFailed",
            message: cause instanceof Error ? cause.message : undefined,
          }),
      }),
    [fileData?.path, filePath],
  );

  // Images render in ImageLightbox, which handles its own keyboard shortcuts.
  const showImageLightbox =
    fileData?.fileType === "image" || (loading && !fileData && IMAGE_PATH_RE.test(filePath));
  // Videos play in VideoLightbox, which shares the image viewer's look.
  const showVideoLightbox =
    fileData?.fileType === "video" || (loading && !fileData && VIDEO_PATH_RE.test(filePath));

  // Prepare video / audio playback URL
  useEffect(() => {
    const isMedia = fileData?.fileType === "video" || fileData?.fileType === "audio";
    const nextUrl = isMedia ? fileData?.playbackUrl : null;
    if (!nextUrl) {
      setVideoPlaybackUrl(null);
      return;
    }

    const resolvedUrl = createVideoObjectUrl(nextUrl);
    if (!resolvedUrl) {
      setVideoPlaybackUrl(null);
      setError({ key: "fileHub.viewer.mediaFailed" });
      return;
    }

    setVideoPlaybackUrl(resolvedUrl);
    setError((current) => (current?.key === "fileHub.viewer.mediaFailed" ? null : current));

    return () => {
      if (resolvedUrl !== nextUrl) {
        URL.revokeObjectURL(resolvedUrl);
      }
    };
  }, [fileData]);

  // Decode image dimensions for the subtitle metadata
  useEffect(() => {
    if (fileData?.fileType !== "image" || !fileData.content) {
      setImageDimensions(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      setImageDimensions({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      if (cancelled) return;
      setImageDimensions(null);
    };
    img.src = fileData.content;
    return () => {
      cancelled = true;
    };
  }, [fileData]);

  // Reset per-format state when fileData changes
  useEffect(() => {
    setAudioDurationSec(null);
    setJsonRaw(false);
  }, [fileData?.fileType, fileData?.path]);

  const runFileAction = async (action: () => Promise<string | void>, failure: ViewerError) => {
    const request = ++actionRequest.current;
    setActionError(null);
    try {
      const message = await action();
      if (request !== actionRequest.current) return false;
      if (message) setActionError({ message });
      return !message;
    } catch {
      if (request === actionRequest.current) setActionError(failure);
      return false;
    }
  };

  /** Raw messages render verbatim; only the fixed fallback translates. */
  const errorText = (value: ViewerError | null): string | null =>
    value ? value.message || (value.key ? t(value.key) : "") || null : null;

  const actionPath = originalArtifactId ? fileData?.path : filePath;
  const handleOpenExternal = () =>
    actionPath &&
    runFileAction(
      () =>
        originalArtifactId
          ? window.electronAPI.openFile(actionPath, workspacePath, originalArtifactId)
          : window.electronAPI.openFile(actionPath, workspacePath),
      { key: "fileHub.viewer.externalFailed" },
    );

  const handleShowInFinder = () =>
    actionPath &&
    runFileAction(
      () =>
        originalArtifactId
          ? window.electronAPI.showInFinder(actionPath, workspacePath, originalArtifactId)
          : window.electronAPI.showInFinder(actionPath, workspacePath),
      { key: "fileHub.viewer.finderFailed" },
    );

  const copyPath = () =>
    runFileAction(() => navigator.clipboard.writeText(filePath), {
      key: "fileHub.viewer.copyFailed",
    });

  const handleCopyPath = async () => {
    setCopyFlash(false);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    if (!(await copyPath())) return;
    setCopyFlash(true);
    copyTimerRef.current = window.setTimeout(() => setCopyFlash(false), 1400);
  };

  const getFileIcon = (type?: FileType): React.ReactNode => {
    switch (type) {
      case "markdown":
        return <ThemeIcon emoji="📝" icon={<FileTextIcon size={16} />} />;
      case "code":
      case "json":
        return <ThemeIcon emoji="💻" icon={<CodeIcon size={16} />} />;
      case "csv":
      case "xlsx":
        return <ThemeIcon emoji="📊" icon={<FileTextIcon size={16} />} />;
      case "text":
        return <ThemeIcon emoji="📄" icon={<FileIcon size={16} />} />;
      case "docx":
      case "document":
        return <ThemeIcon emoji="📘" icon={<FileTextIcon size={16} />} />;
      case "pdf":
        return <ThemeIcon emoji="📕" icon={<FileTextIcon size={16} />} />;
      case "latex":
        return <ThemeIcon emoji="📄" icon={<FileTextIcon size={16} />} />;
      case "image":
        return <ThemeIcon emoji="🖼️" icon={<ImageIcon size={16} />} />;
      case "video":
        return <ThemeIcon emoji="🎬" icon={<FileIcon size={16} />} />;
      case "audio":
        return <ThemeIcon emoji="🎵" icon={<FileIcon size={16} />} />;
      case "pptx":
        return <ThemeIcon emoji="📊" icon={<PresentationIcon size={16} />} />;
      case "html":
        return <ThemeIcon emoji="🌐" icon={<GlobeIcon size={16} />} />;
      default:
        return <ThemeIcon emoji="📁" icon={<FileIcon size={16} />} />;
    }
  };

  // Per-format subtitle (e.g. "PDF · 12 pages · 1.4 MB"). Format names that are
  // identical in Spanish (HTML, PDF, PowerPoint, Markdown, LaTeX, Word) and file
  // extensions stay literals; the differing type words and counts translate.
  const subtitle = useMemo<string>(() => {
    if (!fileData) return "";
    const sizeStr = formatSize(fileData.size);
    const parts: string[] = [];

    switch (fileData.fileType) {
      case "html":
        parts.push("HTML");
        if (sizeStr) parts.push(sizeStr);
        break;
      case "image": {
        const ext =
          fileData.fileName.split(".").pop()?.toUpperCase() || t("fileHub.viewer.typeImage");
        parts.push(ext);
        if (imageDimensions) parts.push(`${imageDimensions.width}×${imageDimensions.height}`);
        if (sizeStr) parts.push(sizeStr);
        break;
      }
      case "video":
        parts.push(t("fileHub.viewer.typeVideo"));
        if (sizeStr) parts.push(sizeStr);
        break;
      case "audio": {
        parts.push(t("fileHub.viewer.typeAudio"));
        if (audioDurationSec) parts.push(formatDuration(audioDurationSec));
        if (sizeStr) parts.push(sizeStr);
        break;
      }
      case "pdf": {
        parts.push("PDF");
        const pages = fileData.pdfReviewSummary?.pageCount;
        if (pages)
          parts.push(
            t(pages === 1 ? "fileHub.viewer.pageCount.one" : "fileHub.viewer.pageCount.many", {
              count: pages,
            }),
          );
        if (sizeStr) parts.push(sizeStr);
        break;
      }
      case "pptx": {
        parts.push("PowerPoint");
        const slideCount = fileData.presentationPreview?.slideCount;
        if (slideCount)
          parts.push(
            t(
              slideCount === 1 ? "fileHub.viewer.slideCount.one" : "fileHub.viewer.slideCount.many",
              { count: slideCount },
            ),
          );
        if (sizeStr) parts.push(sizeStr);
        break;
      }
      case "xlsx":
        parts.push(t("fileHub.viewer.typeSpreadsheet"));
        if (sizeStr) parts.push(sizeStr);
        break;
      case "csv": {
        const ext = fileData.fileName.toLowerCase().endsWith(".tsv") ? "TSV" : "CSV";
        parts.push(ext);
        const text = fileData.content || "";
        const rowCount = text ? text.split(/\r?\n/).filter((l) => l.length > 0).length : 0;
        if (rowCount)
          parts.push(
            t(rowCount === 1 ? "fileHub.viewer.rowCount.one" : "fileHub.viewer.rowCount.many", {
              count: rowCount,
            }),
          );
        if (sizeStr) parts.push(sizeStr);
        break;
      }
      case "json": {
        const ext = fileData.fileName.split(".").pop()?.toUpperCase() || "JSON";
        parts.push(ext);
        if (sizeStr) parts.push(sizeStr);
        break;
      }
      case "code": {
        const ext = fileData.fileName.split(".").pop()?.toLowerCase() || "code";
        parts.push(ext.toUpperCase());
        if (sizeStr) parts.push(sizeStr);
        break;
      }
      case "markdown":
        parts.push("Markdown");
        if (sizeStr) parts.push(sizeStr);
        break;
      case "latex":
        parts.push("LaTeX");
        if (sizeStr) parts.push(sizeStr);
        break;
      case "docx":
      case "document":
        parts.push("Word");
        if (fileData.documentPreview?.format) parts.push(fileData.documentPreview.format);
        if (sizeStr) parts.push(sizeStr);
        break;
      case "text":
      default:
        parts.push(t("fileHub.viewer.typeText"));
        if (sizeStr) parts.push(sizeStr);
    }
    return parts.join(" · ");
  }, [fileData, imageDimensions, audioDurationSec, language, t]);

  const renderContent = () => {
    if (!fileData) return null;

    switch (fileData.fileType) {
      case "markdown":
        return (
          <div className="file-viewer-markdown markdown-content">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              rehypePlugins={[addFilePreviewHeadingFragments]}
              components={markdownComponents}
            >
              {fileData.content || ""}
            </ReactMarkdown>
          </div>
        );

      case "code":
      case "latex": {
        const lang =
          fileData.fileType === "latex" ? "plaintext" : detectLanguage(fileData.fileName);
        const html = safeHighlight(fileData.content || "", lang);
        return (
          <div className="file-viewer-code-block">
            <pre className="file-viewer-code">
              <code
                className={`hljs language-${lang}`}
                dangerouslySetInnerHTML={{ __html: html }}
              />
            </pre>
          </div>
        );
      }

      case "text":
        return <pre className="file-viewer-code">{fileData.content}</pre>;

      case "json": {
        const raw = fileData.content || "";
        if (jsonRaw) {
          const html = safeHighlight(raw, "json");
          return (
            <div className="file-viewer-code-block">
              <pre className="file-viewer-code">
                <code className="hljs language-json" dangerouslySetInnerHTML={{ __html: html }} />
              </pre>
            </div>
          );
        }
        const isJsonl = fileData.fileName.toLowerCase().endsWith(".jsonl");
        let parsed: unknown;
        let parseError: string | null = null;
        try {
          if (isJsonl) {
            parsed = raw
              .split(/\r?\n/)
              .filter((l) => l.trim().length > 0)
              .map((l) => JSON.parse(l));
          } else {
            parsed = JSON.parse(raw);
          }
        } catch (e) {
          parseError = e instanceof Error ? e.message : t("fileHub.viewer.invalidJson");
        }

        if (parseError) {
          const html = safeHighlight(raw, "json");
          return (
            <div className="file-viewer-code-block">
              <div className="file-viewer-json-warning">
                {t("fileHub.viewer.jsonParseFailed", { error: parseError })}
              </div>
              <pre className="file-viewer-code">
                <code className="hljs language-json" dangerouslySetInnerHTML={{ __html: html }} />
              </pre>
            </div>
          );
        }

        return (
          <div className="file-viewer-json-tree">
            <JsonNode value={parsed} depth={0} defaultOpen />
          </div>
        );
      }

      case "csv": {
        const isTsv = fileData.fileName.toLowerCase().endsWith(".tsv");
        const rows = parseDsv(fileData.content || "", isTsv ? "\t" : ",");
        if (rows.length === 0) {
          return <div className="file-viewer-placeholder">{t("fileHub.viewer.emptyFile")}</div>;
        }
        const [header, ...body] = rows;
        return (
          <div className="file-viewer-tabular">
            <div className="file-viewer-tabular-scroll">
              <table className="file-viewer-tabular-table">
                <thead>
                  <tr>
                    {header.map((cell, ci) => (
                      <th key={ci}>{cell}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {body.map((row, ri) => (
                    <tr key={ri}>
                      {row.map((cell, ci) => (
                        <td key={ci}>{cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      }

      case "docx":
      case "document": {
        const preview = fileData.documentPreview;
        if (preview?.previewMode === "unavailable") {
          return (
            <div className="file-viewer-placeholder">
              {preview.conversionMessage || t("fileHub.viewer.docPreviewUnavailable")}
            </div>
          );
        }
        if (preview?.previewMode === "text") {
          return <pre className="file-viewer-code">{preview.text}</pre>;
        }
        return (
          <div
            className="file-viewer-docx"
            dangerouslySetInnerHTML={{ __html: preview?.htmlContent || fileData.htmlContent || "" }}
          />
        );
      }

      case "html":
        return (
          // No `allow-same-origin`: this renders the raw bytes of an arbitrary
          // workspace .html file (cloned repo, extracted archive, agent
          // download). Combined with `allow-scripts` it would keep the
          // renderer's origin, letting the previewed file reach
          // window.parent.electronAPI. Matches WebArtifactViewer and
          // InlineHtmlPreview, which both omit it.
          <iframe
            className="file-viewer-html"
            srcDoc={fileData.htmlContent || ""}
            sandbox="allow-scripts"
            title={fileData.fileName}
          />
        );

      case "pdf":
        return (
          <div className="file-viewer-pdf">
            {fileData.pdfReviewSummary && (
              <div className="file-viewer-pdf-summary">
                <div className="file-viewer-pdf-summary-row">
                  <span>{t("fileHub.viewer.pdf.pages")}</span>
                  <strong>{fileData.pdfReviewSummary.pageCount}</strong>
                </div>
                <div className="file-viewer-pdf-summary-row">
                  <span>{t("fileHub.viewer.pdf.nativeText")}</span>
                  <strong>{fileData.pdfReviewSummary.nativeTextPages}</strong>
                </div>
                <div className="file-viewer-pdf-summary-row">
                  <span>OCR</span>
                  <strong>{fileData.pdfReviewSummary.ocrPages}</strong>
                </div>
                {fileData.pdfReviewSummary.extractionMode && (
                  <div className="file-viewer-pdf-summary-row">
                    <span>{t("fileHub.viewer.pdf.mode")}</span>
                    <strong>{fileData.pdfReviewSummary.extractionMode}</strong>
                  </div>
                )}
                {fileData.pdfReviewSummary.truncatedPages && (
                  <div className="file-viewer-pdf-summary-note">
                    {t("fileHub.viewer.pdf.truncated")}
                  </div>
                )}
                {fileData.pdfReviewSummary.imageHeavy && (
                  <div className="file-viewer-pdf-summary-note">
                    {t("fileHub.viewer.pdf.imageHeavy")}
                  </div>
                )}
              </div>
            )}
            {fileData.pdfDataBase64 ? (
              <PDFDocumentSurface
                fileName={fileData.fileName}
                pdfDataBase64={fileData.pdfDataBase64}
                selection={null}
                onSelectionChange={() => {}}
                readOnly
              />
            ) : (
              <>
                {fileData.pdfThumbnailDataUrl && (
                  <div className="file-viewer-pdf-thumbnail">
                    <img
                      src={fileData.pdfThumbnailDataUrl}
                      alt={t("fileHub.viewer.pdf.firstPage", { name: fileData.fileName })}
                    />
                  </div>
                )}
                <pre className="file-viewer-code">{fileData.content}</pre>
              </>
            )}
          </div>
        );

      case "audio":
        return (
          <div className="file-viewer-audio-container">
            <div className="file-viewer-audio-icon">
              <ThemeIcon emoji="🎵" icon={<FileIcon size={36} />} />
            </div>
            <div className="file-viewer-audio-name">{fileData.fileName}</div>
            <audio
              key={videoPlaybackUrl || fileData.playbackUrl || ""}
              src={videoPlaybackUrl || ""}
              className="file-viewer-audio"
              controls
              preload="metadata"
              onLoadedMetadata={(e) => {
                const target = e.currentTarget;
                if (Number.isFinite(target.duration)) {
                  setAudioDurationSec(target.duration);
                }
              }}
            />
          </div>
        );

      case "pptx":
        if (fileData.presentationPreview) {
          return (
            <PresentationViewer
              fileName={fileData.fileName}
              sizeLabel={formatSize(fileData.size)}
              preview={fileData.presentationPreview}
              onOpenExternal={handleOpenExternal}
              onShowInFinder={handleShowInFinder}
            />
          );
        }
        return (
          <div className="file-viewer-placeholder">
            <span className="file-viewer-placeholder-icon">
              <ThemeIcon emoji="📊" icon={<PresentationIcon size={28} />} />
            </span>
            <p>{t("fileHub.viewer.pptxUnavailable")}</p>
            <button onClick={handleOpenExternal} className="file-viewer-open-btn">
              {t("fileHub.viewer.openInPowerPoint")}
            </button>
          </div>
        );

      case "xlsx": {
        const sheets = (fileData.content || "").split("\n\n").map((block) => {
          const lines = block.split("\n");
          // Sheet names come from the file content and pass through; only the fallback translates.
          let name = t("fileHub.viewer.sheet");
          let dataLines = lines;
          if (lines[0]?.startsWith("## Sheet: ")) {
            name = lines[0].replace("## Sheet: ", "");
            dataLines = lines.slice(1);
          }
          const rows = dataLines.map((line) => line.split("\t"));
          return { name, rows };
        });

        return (
          <div className="file-viewer-tabular">
            {sheets.map((sheet, si) => (
              <div key={si} className="file-viewer-tabular-sheet">
                {sheets.length > 1 && (
                  <h3 className="file-viewer-tabular-sheet-name">{sheet.name}</h3>
                )}
                <div className="file-viewer-tabular-scroll">
                  <table className="file-viewer-tabular-table">
                    {sheet.rows.length > 0 && (
                      <thead>
                        <tr>
                          {sheet.rows[0].map((cell, ci) => (
                            <th key={ci}>{cell}</th>
                          ))}
                        </tr>
                      </thead>
                    )}
                    <tbody>
                      {sheet.rows.slice(1).map((row, ri) => (
                        <tr key={ri}>
                          {row.map((cell, ci) => (
                            <td key={ci}>{cell}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        );
      }

      default:
        return (
          <div className="file-viewer-placeholder">
            <span className="file-viewer-placeholder-icon">
              <ThemeIcon emoji="📁" icon={<FileIcon size={28} />} />
            </span>
            <p>{t("fileHub.viewer.noPreview")}</p>
            <button onClick={handleOpenExternal} className="file-viewer-open-btn">
              {t("fileHub.viewer.openWithDefaultApp")}
            </button>
          </div>
        );
    }
  };

  const fileType = fileData?.fileType;
  const fileActions = initialFileActions?.(filePath === initialFilePath && !!fileData && !error);
  const showJsonRawToggle = fileType === "json";

  // The requested file, not the one still on screen, so fast key presses each count.
  const galleryIndex = galleryPaths?.indexOf(initialFilePath) ?? -1;
  const gallery =
    galleryPaths && onNavigate && galleryPaths.length > 1 && galleryIndex >= 0
      ? {
          index: galleryIndex,
          count: galleryPaths.length,
          onSelect: (index: number) => onNavigate(galleryPaths[index]),
        }
      : undefined;

  // A set always stays in one lightbox, also between files and when one can't be read, so
  // no key press is lost and the rest can still be reached.
  if (gallery || (showImageLightbox && !error)) {
    return (
      <ImageLightbox
        gallery={gallery}
        loadError={
          errorText(error) ||
          (fileData && fileData.fileType !== "image" ? "This image can't be previewed." : null)
        }
        fileActions={fileActions}
        src={fileData?.fileType === "image" ? fileData.content || undefined : undefined}
        fileName={fileData?.fileName || filePath.split("/").pop()}
        meta={subtitle || undefined}
        actionError={errorText(actionError)}
        onClose={onClose}
        onShowInFinder={actionPath ? handleShowInFinder : undefined}
        onOpenExternal={actionPath ? handleOpenExternal : undefined}
      />
    );
  }

  if (showVideoLightbox && !error) {
    const fileName = fileData?.fileName || filePath.split("/").pop();
    return (
      <VideoLightbox
        fileActions={fileActions}
        src={videoPlaybackUrl || undefined}
        poster={fileData?.posterDataUrl}
        fileName={fileName}
        formatLabel={fileName?.split(".").pop()?.toUpperCase() || t("fileHub.viewer.typeVideo")}
        sizeLabel={fileData ? formatSize(fileData.size) || undefined : undefined}
        actionError={errorText(actionError)}
        onClose={onClose}
        onCopyPath={copyPath}
        onShowInFinder={actionPath ? handleShowInFinder : undefined}
        onOpenExternal={actionPath ? handleOpenExternal : undefined}
      />
    );
  }

  return createPortal(
    <div className="file-viewer-overlay" onClick={onClose} lang={language}>
      <ModalDialog
        onClose={onClose}
        aria-label={fileData?.fileName || t("fileHub.viewer.ariaLabel")}
        className="file-viewer-modal"
        data-format={fileType || "loading"}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="file-viewer-header">
          <div className="file-viewer-title">
            <span className="file-viewer-icon">{getFileIcon(fileType)}</span>
            <div className="file-viewer-name-wrap">
              <span className="file-viewer-filename" title={fileData?.fileName}>
                {fileData?.fileName || filePath.split("/").pop()}
              </span>
              {subtitle && <span className="file-viewer-subtitle">{subtitle}</span>}
            </div>
          </div>
          <div className="file-viewer-actions">
            {fileHistory.length > 1 && (
              <button
                className="file-viewer-action-btn"
                onClick={() => setFileHistory((history) => history.slice(0, -1))}
                aria-label={t("fileHub.viewer.backAria")}
              >
                {t("fileHub.viewer.back")}
              </button>
            )}
            {showJsonRawToggle && (
              <button
                className={`file-viewer-action-btn ${jsonRaw ? "is-active" : ""}`}
                onClick={() => setJsonRaw((v) => !v)}
                title={jsonRaw ? t("fileHub.viewer.showTree") : t("fileHub.viewer.showRaw")}
              >
                <span className="file-viewer-action-text">
                  {jsonRaw ? t("fileHub.viewer.tree") : t("fileHub.viewer.raw")}
                </span>
              </button>
            )}
            <button
              className="file-viewer-action-btn"
              onClick={handleCopyPath}
              title={copyFlash ? t("fileHub.viewer.copied") : t("fileHub.viewer.copyPath")}
            >
              {copyFlash ? (
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M3 8l3.5 3.5L13 4.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              ) : (
                <ClipboardIcon size={16} />
              )}
            </button>
            <button
              className="file-viewer-action-btn"
              onClick={handleShowInFinder}
              disabled={!actionPath}
              title={t("fileHub.showInFinder")}
            >
              <FolderIcon size={16} />
            </button>
            <button
              className="file-viewer-action-btn"
              onClick={handleOpenExternal}
              disabled={!actionPath}
              title={t("fileHub.viewer.openExternal")}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                <path d="M8.636 3.5a.5.5 0 0 0-.5-.5H1.5A1.5 1.5 0 0 0 0 4.5v10A1.5 1.5 0 0 0 1.5 16h10a1.5 1.5 0 0 0 1.5-1.5V7.864a.5.5 0 0 0-1 0V14.5a.5.5 0 0 1-.5.5h-10a.5.5 0 0 1-.5-.5v-10a.5.5 0 0 1 .5-.5h6.636a.5.5 0 0 0 .5-.5z" />
                <path d="M16 .5a.5.5 0 0 0-.5-.5h-5a.5.5 0 0 0 0 1h3.793L6.146 9.146a.5.5 0 1 0 .708.708L15 1.707V5.5a.5.5 0 0 0 1 0v-5z" />
              </svg>
            </button>
            <button
              className="file-viewer-action-btn file-viewer-close-btn"
              onClick={onClose}
              title={t("fileHub.viewer.close")}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                <path d="M4.646 4.646a.5.5 0 0 1 .708 0L8 7.293l2.646-2.647a.5.5 0 0 1 .708.708L8.707 8l2.647 2.646a.5.5 0 0 1-.708.708L8 8.707l-2.646 2.647a.5.5 0 0 1-.708-.708L7.293 8 4.646 5.354a.5.5 0 0 1 0-.708z" />
              </svg>
            </button>
          </div>
        </div>

        {fileActions}
        {actionError && errorText(actionError) && (
          <p className="file-viewer-action-error" role="alert">
            {errorText(actionError)}
          </p>
        )}
        <div className="file-viewer-content" ref={contentRef}>
          {loading && (
            <div className="file-viewer-loading">
              <div className="file-viewer-spinner"></div>
              <span>{agentContext.getUiCopy("fileLoading")}</span>
            </div>
          )}

          {error && errorText(error) && (
            <div className="file-viewer-error">
              <span className="file-viewer-error-icon">
                <ThemeIcon emoji="⚠️" icon={<AlertTriangleIcon size={18} />} />
              </span>
              <p>{errorText(error)}</p>
              {actionPath && (
                <div className="file-viewer-error-actions">
                  <button
                    onClick={handleShowInFinder}
                    className="file-viewer-open-btn file-viewer-open-btn-secondary"
                  >
                    {t("fileHub.showInFinder")}
                  </button>
                  <button onClick={handleOpenExternal} className="file-viewer-open-btn">
                    {t("fileHub.viewer.openWithDefaultApp")}
                  </button>
                </div>
              )}
            </div>
          )}

          {linkError && errorText(linkError) && <p role="alert">{errorText(linkError)}</p>}
          {!loading && !error && renderContent()}
        </div>
      </ModalDialog>
    </div>,
    document.body,
  );
}
