import { isTopModal, useModalDialog } from "./ModalDialog";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  MessageSquarePlus,
  Minus,
  Plus,
  ScanSearch,
  X,
} from "lucide-react";
import "./image-lightbox.css";
import { ImagePinLayer } from "./ImageComments/ImagePinLayer";
import { showInFileManagerLabel } from "../utils/file-manager-label";
import { ImageCommentsPanel } from "./ImageComments/ImageCommentsPanel";
import { useImageVersions } from "./ImageComments/useImageVersions";
import "./ImageComments/image-comments.css";
import {
  buildImageEditRequest,
  buildImagePinAnnotations,
  imageVersionOf,
  MAX_IMAGE_PINS,
  nextImageVersionName,
  usableImagePins,
  type ImagePin,
  type ImageVersion,
} from "../../shared/image-versions";

type ImageLightboxProps = {
  fileActions?: ReactNode;
  /** Image source. When empty the lightbox shows a loading state. */
  src?: string;
  fileName?: string;
  alt?: string;
  /** Secondary line under the file name, e.g. "PNG · 520×574 · 156 KB". */
  meta?: string;
  actionError?: string | null;
  /** Shown instead of the image when it could not be read. */
  loadError?: string | null;
  /** Set when the image is one of several: arrow keys and side buttons step through them. */
  gallery?: { index: number; count: number; onSelect: (index: number) => void };
  onClose: () => void;
  onShowInFinder?: () => void;
  onOpenExternal?: () => void;
  /**
   * Pinned comments for an image in a session's workspace: click the image to pin what should
   * change, then ask for all of it as one edit saved as a new version.
   */
  comments?: {
    taskId: string;
    /** The image file (absolute, inside the workspace). */
    filePath: string;
    workspacePath: string;
    workspaceId?: string;
  };
};

/** The path to name in a request: relative to the workspace when it's inside it. */
function workspaceRelative(filePath: string, workspacePath: string): string {
  const root = workspacePath.replace(/[\\/]+$/, "");
  return filePath.startsWith(`${root}/`) ? filePath.slice(root.length + 1) : filePath;
}

function fileNameOf(filePath: string): string {
  return filePath.split(/[\\/]/).pop() || filePath;
}

type Offset = { x: number; y: number };

const MIN_SCALE = 1;
const MAX_SCALE = 8;
const ZOOM_STEP = 1.25;

const clampScale = (value: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));

/** The image after (or before) `index`, or null when there is none on that side. */
export function stepGalleryIndex(index: number, count: number, direction: 1 | -1): number | null {
  const next = index + direction;
  return next >= 0 && next < count ? next : null;
}

/**
 * Index of the element Tab should move to so focus stays inside the dialog, or null when the
 * browser's default order already does. `currentIndex` is -1 when focus is outside the list.
 */
export function resolveFocusTrapIndex(
  count: number,
  currentIndex: number,
  backwards: boolean,
): number | null {
  if (count === 0) return null;
  if (currentIndex < 0) return backwards ? count - 1 : 0;
  if (backwards && currentIndex === 0) return count - 1;
  if (!backwards && currentIndex === count - 1) return 0;
  return null;
}

/**
 * Full-viewport image viewer: dimmed, blurred backdrop with the image floating
 * borderless in the middle. Supports wheel/pinch zoom toward the cursor,
 * drag-to-pan while zoomed, double-click to toggle zoom, and keyboard shortcuts
 * (Esc close, +/- zoom, 0 reset, left/right for the other images of a set).
 */
export function ImageLightbox({
  fileActions,
  src,
  fileName,
  alt,
  meta,
  actionError,
  loadError,
  gallery,
  onClose,
  onShowInFinder,
  onOpenExternal,
  comments,
}: ImageLightboxProps) {
  const [commentMode, setCommentMode] = useState(false);
  const [pins, setPins] = useState<ImagePin[]>([]);
  const [activePinId, setActivePinId] = useState<string | null>(null);
  const [commentStatus, setCommentStatus] = useState("");
  const [sendingComments, setSendingComments] = useState(false);
  const [shownVersion, setShownVersion] = useState<{
    path: string;
    name: string;
    src: string;
  } | null>(null);
  const [imageBox, setImageBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const showVersion = useCallback((version: ImageVersion, versionSrc: string) => {
    setShownVersion({ path: version.path, name: version.name, src: versionSrc });
    setPins([]);
    setActivePinId(null);
  }, []);
  const imageVersions = useImageVersions(comments?.filePath, comments?.workspacePath, (version) => {
    if (!comments) return;
    void Promise.resolve(window.electronAPI.readFileForViewer(version.path, comments.workspacePath))
      .then((result) => {
        if (result?.success && result.data?.fileType === "image" && result.data.content) {
          showVersion(version, result.data.content);
          setCommentStatus(`The new version is ready: ${version.name}.`);
        }
      })
      .catch(() => undefined);
  });
  const displaySrc = shownVersion?.src || src;
  const currentImagePath = shownVersion?.path || comments?.filePath || "";
  const rootRef = useRef<HTMLDivElement | null>(null);
  useModalDialog(rootRef, onClose);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origin: Offset; moved: boolean } | null>(
    null,
  );
  const copyTimerRef = useRef<number | null>(null);
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState<Offset>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [copied, setCopied] = useState(false);

  const label = shownVersion?.name || fileName || alt || "Image";

  // Mirror of `scale` so event handlers can compute the next zoom without stale closures.
  const scaleRef = useRef(1);

  const resetView = useCallback(() => {
    scaleRef.current = 1;
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    resetView();
    setNatural(null);
  }, [displaySrc, resetView]);

  // Pins sit over the image as shown (fitted, since zooming is off while commenting).
  const measureImageBox = useCallback(() => {
    const img = imgRef.current;
    const stage = stageRef.current;
    if (!img || !stage) return;
    const imgRect = img.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    setImageBox({
      left: imgRect.left - stageRect.left,
      top: imgRect.top - stageRect.top,
      width: imgRect.width,
      height: imgRect.height,
    });
  }, []);
  useLayoutEffect(() => {
    if (!commentMode) return;
    measureImageBox();
    // The image settles after its pop-in animation and any layout change.
    const timer = window.setTimeout(measureImageBox, 260);
    window.addEventListener("resize", measureImageBox);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", measureImageBox);
    };
  }, [commentMode, natural, displaySrc, measureImageBox]);

  const toggleCommentMode = () => {
    resetView();
    setCommentMode((current) => !current);
  };

  const addPin = (x: number, y: number) => {
    if (pins.length >= MAX_IMAGE_PINS) return;
    const id = `pin-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    setPins((current) => [...current, { id, x, y, text: "" }]);
    setActivePinId(id);
    setCommentStatus("");
  };

  const sendComments = async () => {
    if (!comments || sendingComments) return;
    const usable = usableImagePins(pins);
    if (usable.length === 0) return;
    const family = imageVersionOf(fileNameOf(currentImagePath));
    if (!family) {
      setCommentStatus("This kind of image can't be edited here.");
      return;
    }
    setSendingComments(true);
    setCommentStatus("");
    try {
      const versions = await imageVersions.refresh();
      const request = buildImageEditRequest({
        imagePath: workspaceRelative(currentImagePath, comments.workspacePath),
        pins: usable,
        nextName: nextImageVersionName(family.stem, versions),
      });
      if (typeof window.electronAPI?.createAnnotation === "function") {
        for (const annotation of buildImagePinAnnotations({
          taskId: comments.taskId,
          workspaceId: comments.workspaceId,
          filePath: currentImagePath,
          pins: usable,
        })) {
          // Each pin is tracked on the image; the request still goes out without them.
          await Promise.resolve(window.electronAPI.createAnnotation(annotation)).catch(
            () => undefined,
          );
        }
      }
      await window.electronAPI.sendMessage(comments.taskId, request);
      setPins([]);
      setActivePinId(null);
      setCommentStatus("Asked for the change. The new version shows here when it's saved.");
      imageVersions.watchForNewVersion();
    } catch {
      setCommentStatus("Couldn't send your comments. Try again.");
    } finally {
      setSendingComments(false);
    }
  };

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  /** Zoom to `nextScale`, keeping the point under (clientX, clientY) stationary. */
  const zoomTo = useCallback((nextScale: number, clientX?: number, clientY?: number) => {
    const prevScale = scaleRef.current;
    const target = clampScale(nextScale);
    if (target === prevScale) return;
    scaleRef.current = target;
    setScale(target);
    if (target === MIN_SCALE) {
      setOffset({ x: 0, y: 0 });
      return;
    }
    const stage = stageRef.current;
    if (stage && clientX !== undefined && clientY !== undefined) {
      const rect = stage.getBoundingClientRect();
      const cx = clientX - (rect.left + rect.width / 2);
      const cy = clientY - (rect.top + rect.height / 2);
      setOffset((prev) => ({
        x: cx - ((cx - prev.x) * target) / prevScale,
        y: cy - ((cy - prev.y) * target) / prevScale,
      }));
    } else {
      setOffset((prev) => ({
        x: (prev.x * target) / prevScale,
        y: (prev.y * target) / prevScale,
      }));
    }
  }, []);

  /** Scale at which the image is shown at its natural pixel size. */
  const actualSizeScale = useCallback(() => {
    const img = imgRef.current;
    if (!img || !natural || img.offsetWidth === 0) return 1;
    return natural.width / img.offsetWidth;
  }, [natural]);

  // Pins belong to the image on screen, so stepping is off while commenting.
  const canStep = Boolean(gallery && gallery.count > 1 && !commentMode);
  const stepTarget = (direction: 1 | -1) =>
    gallery && canStep ? stepGalleryIndex(gallery.index, gallery.count, direction) : null;
  const stepGallery = (direction: 1 | -1) => {
    const target = stepTarget(direction);
    if (target !== null) gallery?.onSelect(target);
  };
  const stepGalleryRef = useRef(stepGallery);
  stepGalleryRef.current = stepGallery;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isTopModal(rootRef.current) || event.defaultPrevented) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea, [contenteditable]"))
        return;
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        zoomTo(scaleRef.current * ZOOM_STEP);
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        zoomTo(scaleRef.current / ZOOM_STEP);
      } else if (event.key === "0") {
        event.preventDefault();
        resetView();
      } else if (
        (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
        !(event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
      ) {
        event.preventDefault();
        stepGalleryRef.current(event.key === "ArrowRight" ? 1 : -1);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose, resetView, zoomTo]);

  // Wheel needs a non-passive listener so we can stop the page from scrolling.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const handleWheel = (event: WheelEvent) => {
      if (!displaySrc || commentMode) return;
      event.preventDefault();
      // Trackpad pinch arrives as ctrl+wheel with small deltas; mouse wheels use larger ones.
      const intensity = event.ctrlKey ? 0.01 : 0.002;
      const factor = Math.exp(-event.deltaY * intensity);
      zoomTo(scaleRef.current * factor, event.clientX, event.clientY);
    };
    stage.addEventListener("wheel", handleWheel, { passive: false });
    return () => stage.removeEventListener("wheel", handleWheel);
  }, [displaySrc, commentMode, zoomTo]);

  const handlePointerDown = (event: React.PointerEvent<HTMLImageElement>) => {
    if (event.button !== 0 || scale <= MIN_SCALE) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      origin: offset,
      moved: false,
    };
    setDragging(true);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLImageElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    setOffset({ x: drag.origin.x + dx, y: drag.origin.y + dy });
  };

  const endDrag = () => {
    dragRef.current = null;
    setDragging(false);
  };

  const handleDoubleClick = (event: React.MouseEvent<HTMLImageElement>) => {
    if (commentMode) return;
    if (scale > MIN_SCALE) {
      resetView();
      return;
    }
    // Zoom to actual pixels when the image was downscaled, otherwise 2x.
    const actual = actualSizeScale();
    zoomTo(actual > 1.05 ? actual : 2, event.clientX, event.clientY);
  };

  const handleCopyImage = async () => {
    if (!displaySrc) return;
    try {
      const blob = await (await fetch(displaySrc)).blob();
      const pngBlob = blob.type === "image/png" ? blob : await convertToPng(blob).catch(() => null);
      if (!pngBlob) throw new Error("Unsupported image format");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob })]);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1400);
    } catch (err) {
      console.error("Failed to copy image:", err);
    }
  };

  const zoomPercent = (() => {
    const img = imgRef.current;
    if (!img || !natural || img.offsetWidth === 0) return Math.round(scale * 100);
    return Math.round(((img.offsetWidth * scale) / natural.width) * 100);
  })();

  const metaLine = [
    canStep && gallery ? `${gallery.index + 1} of ${gallery.count}` : "",
    meta || (natural ? `${natural.width}×${natural.height}` : ""),
  ]
    .filter(Boolean)
    .join(" · ");

  return createPortal(
    <div
      ref={rootRef}
      className={`image-lightbox${commentMode && comments ? " with-comments" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
      onClick={(event) => {
        // The portal still bubbles through the React tree, e.g. to a markdown link around the image.
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="image-lightbox-topbar" onClick={(event) => event.stopPropagation()}>
        <div className="image-lightbox-title">
          <span className="image-lightbox-filename" title={label}>
            {label}
          </span>
          {metaLine && <span className="image-lightbox-meta">{metaLine}</span>}
          {actionError && (
            <span className="image-lightbox-action-error" role="alert">
              {actionError}
            </span>
          )}
        </div>
        {fileActions}
        <div className="image-lightbox-actions">
          {comments && displaySrc && (
            <button
              type="button"
              className={`image-lightbox-btn${commentMode ? " active" : ""}`}
              onClick={toggleCommentMode}
              aria-pressed={commentMode}
              title={commentMode ? "Hide comments" : "Comment on this image"}
              aria-label="Comment on this image"
            >
              <MessageSquarePlus size={16} />
            </button>
          )}
          {displaySrc && (
            <button
              type="button"
              className="image-lightbox-btn"
              onClick={handleCopyImage}
              title={copied ? "Copied" : "Copy image"}
              aria-label="Copy image"
            >
              {copied ? <Check size={16} /> : <Copy size={16} />}
            </button>
          )}
          {displaySrc && (
            <a
              className="image-lightbox-btn"
              href={displaySrc}
              download={shownVersion?.name || fileName || "image.png"}
              title="Download"
              aria-label={`Download ${label}`}
            >
              <Download size={16} />
            </a>
          )}
          {onShowInFinder && (
            <button
              type="button"
              className="image-lightbox-btn"
              onClick={onShowInFinder}
              title={showInFileManagerLabel()}
              aria-label={showInFileManagerLabel()}
            >
              <FolderOpen size={16} />
            </button>
          )}
          {onOpenExternal && (
            <button
              type="button"
              className="image-lightbox-btn"
              onClick={onOpenExternal}
              title="Open in default app"
              aria-label="Open in default app"
            >
              <ExternalLink size={16} />
            </button>
          )}
          <span className="image-lightbox-divider" aria-hidden="true" />
          <button
            type="button"
            className="image-lightbox-btn"
            onClick={onClose}
            title="Close (Esc)"
            aria-label="Close image viewer"
          >
            <X size={18} />
          </button>
        </div>
      </div>

      {/* At either end the button stays, dimmed: a click meant for it would otherwise land on
          the backdrop and close the viewer. aria-disabled also keeps its keyboard focus. */}
      {canStep && (
        <>
          <button
            type="button"
            className="image-lightbox-btn image-lightbox-step is-previous"
            onClick={(event) => {
              event.stopPropagation();
              stepGallery(-1);
            }}
            title="Previous image (←)"
            aria-label="Previous image"
            aria-disabled={stepTarget(-1) === null}
          >
            <ChevronLeft size={22} />
          </button>
          <button
            type="button"
            className="image-lightbox-btn image-lightbox-step is-next"
            onClick={(event) => {
              event.stopPropagation();
              stepGallery(1);
            }}
            title="Next image (→)"
            aria-label="Next image"
            aria-disabled={stepTarget(1) === null}
          >
            <ChevronRight size={22} />
          </button>
        </>
      )}

      <div
        className="image-lightbox-stage"
        ref={stageRef}
        data-gallery={canStep ? "true" : undefined}
      >
        {displaySrc ? (
          <img
            ref={imgRef}
            src={displaySrc}
            alt={alt || label}
            className="image-lightbox-img"
            data-zoomed={scale > MIN_SCALE ? "true" : undefined}
            data-dragging={dragging ? "true" : undefined}
            draggable={false}
            style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
            onLoad={(event) => {
              const img = event.currentTarget;
              if (img.naturalWidth && img.naturalHeight) {
                setNatural({ width: img.naturalWidth, height: img.naturalHeight });
              }
            }}
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={handleDoubleClick}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          />
        ) : loadError ? (
          <p className="image-lightbox-load-error" role="alert">
            {loadError}
          </p>
        ) : (
          <div className="image-lightbox-spinner" aria-label="Loading image" />
        )}
        {comments && commentMode && displaySrc && imageBox && (
          <ImagePinLayer
            box={imageBox}
            pins={pins}
            activePinId={activePinId}
            canAdd={!sendingComments && pins.length < MAX_IMAGE_PINS}
            onAdd={addPin}
            onSelect={setActivePinId}
          />
        )}
      </div>

      {comments && commentMode && (
        <ImageCommentsPanel
          pins={pins}
          activePinId={activePinId}
          onSelectPin={setActivePinId}
          onChangePin={(id, text) =>
            setPins((current) => current.map((pin) => (pin.id === id ? { ...pin, text } : pin)))
          }
          onRemovePin={(id) => {
            setPins((current) => current.filter((pin) => pin.id !== id));
            setActivePinId((current) => (current === id ? null : current));
          }}
          onSend={() => void sendComments()}
          sending={sendingComments}
          status={commentStatus}
          versions={imageVersions.versions}
          currentName={fileNameOf(currentImagePath)}
          workspacePath={comments.workspacePath}
          onSelectVersion={showVersion}
        />
      )}

      {displaySrc && !commentMode && (
        <div className="image-lightbox-zoombar" onClick={(event) => event.stopPropagation()}>
          <button
            type="button"
            className="image-lightbox-btn"
            onClick={() => zoomTo(scale / ZOOM_STEP)}
            disabled={scale <= MIN_SCALE}
            title="Zoom out (-)"
            aria-label="Zoom out"
          >
            <Minus size={15} />
          </button>
          <button
            type="button"
            className="image-lightbox-zoom-label"
            onClick={resetView}
            title="Fit to screen (0)"
            aria-label="Fit to screen"
          >
            {zoomPercent}%
          </button>
          <button
            type="button"
            className="image-lightbox-btn"
            onClick={() => zoomTo(scale * ZOOM_STEP)}
            disabled={scale >= MAX_SCALE}
            title="Zoom in (+)"
            aria-label="Zoom in"
          >
            <Plus size={15} />
          </button>
          <span className="image-lightbox-divider" aria-hidden="true" />
          <button
            type="button"
            className="image-lightbox-btn"
            onClick={() => {
              const actual = actualSizeScale();
              if (actual > 1.05) zoomTo(actual);
            }}
            title="Actual size"
            aria-label="Actual size"
          >
            <ScanSearch size={15} />
          </button>
        </div>
      )}
    </div>,
    document.body,
  );
}

async function convertToPng(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((out) => (out ? resolve(out) : reject(new Error("Encode failed"))), "image/png"),
  );
}
