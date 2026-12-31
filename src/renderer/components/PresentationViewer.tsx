import { useMemo, useState } from "react";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, FolderOpen, ZoomIn } from "lucide-react";
import type { FileViewerResult } from "../../electron/preload";
import { showInFileManagerLabel } from "../utils/file-manager-label";
import "./artifact-viewers.css";
import {
  describeSlideElement,
  slideElementAtPoint,
  type SlideElement,
} from "../../shared/presentation-elements";

export type PresentationPreview = NonNullable<
  NonNullable<FileViewerResult["data"]>["presentationPreview"]
>;

type PresentationViewerProps = {
  fileName: string;
  sizeLabel?: string;
  preview: PresentationPreview;
  onOpenExternal: () => void;
  onShowInFinder: () => void;
  showExternalActions?: boolean;
  extraActions?: ReactNode;
  className?: string;
  /** Pointing at a part of the slide: on while `active`, `onPoint` gets the part clicked. */
  pointing?: {
    active: boolean;
    selected?: { slideIndex: number; elementId: string };
    onPoint: (slideIndex: number, element: SlideElement) => void;
  };
};

function elementBoxStyle(element: SlideElement) {
  return {
    left: `${element.x * 100}%`,
    top: `${element.y * 100}%`,
    width: `${element.width * 100}%`,
    height: `${element.height * 100}%`,
  };
}

const ZOOM_LEVELS = [75, 100, 125, 150] as const;

export function PresentationViewer({
  fileName,
  sizeLabel,
  preview,
  onOpenExternal,
  onShowInFinder,
  showExternalActions = true,
  extraActions,
  className,
  pointing,
}: PresentationViewerProps) {
  const [hoveredElementId, setHoveredElementId] = useState<string | null>(null);
  const [selectedSlideIndex, setActiveSlideIndex] = useState(0);
  const [zoom, setZoom] = useState<(typeof ZOOM_LEVELS)[number]>(100);
  const slides = preview.slides;
  const activeSlideIndex = Math.min(selectedSlideIndex, Math.max(0, slides.length - 1));
  const activeSlide = slides[activeSlideIndex] ?? null;
  const renderedCount = useMemo(
    () => slides.filter((slide) => Boolean(slide.imageUrl || slide.imageDataUrl)).length,
    [slides],
  );
  const getSlideImageSource = (slide: PresentationPreview["slides"][number] | null | undefined) =>
    slide?.imageUrl || slide?.imageDataUrl || "";

  const canGoBack = activeSlideIndex > 0;
  const canGoForward = activeSlideIndex < slides.length - 1;
  const subtitle = [
    `${preview.slideCount} slide${preview.slideCount === 1 ? "" : "s"}`,
    sizeLabel,
    preview.renderStatus === "rendered" || preview.renderStatus === "cached"
      ? `${renderedCount} rendered`
      : preview.renderStatus === "rendering"
        ? "Rendering previews"
        : "Text preview",
  ]
    .filter(Boolean)
    .join(" • ");

  const goBack = () => setActiveSlideIndex(activeSlideIndex - 1);
  const goForward = () => setActiveSlideIndex(activeSlideIndex + 1);
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    ) {
      return;
    }
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      target.closest("input, select, textarea, [contenteditable]")
    ) {
      return;
    }
    if (event.key === "ArrowLeft" && canGoBack) {
      event.preventDefault();
      goBack();
    } else if (event.key === "ArrowRight" && canGoForward) {
      event.preventDefault();
      goForward();
    }
  };
  const slideWidthPercent = zoom;
  const slideElements = activeSlide?.elements;
  const pointingActive = Boolean(pointing?.active && slideElements?.length);
  const hoveredElement = hoveredElementId
    ? slideElements?.find((element) => element.id === hoveredElementId)
    : undefined;
  const selectedElement =
    pointing?.selected && activeSlide && pointing.selected.slideIndex === activeSlide.index
      ? slideElements?.find((element) => element.id === pointing.selected?.elementId)
      : undefined;
  const elementUnderPointer = (event: MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return undefined;
    return slideElementAtPoint(
      slideElements,
      (event.clientX - box.left) / box.width,
      (event.clientY - box.top) / box.height,
    );
  };
  const handlePointerMove = (event: MouseEvent<HTMLDivElement>) => {
    const id = elementUnderPointer(event)?.id ?? null;
    if (id !== hoveredElementId) setHoveredElementId(id);
  };
  const handlePointerClick = (event: MouseEvent<HTMLDivElement>) => {
    const element = elementUnderPointer(event);
    if (element && activeSlide) pointing?.onPoint(activeSlide.index, element);
  };

  return (
    <div
      className={`presentation-viewer${className ? ` ${className}` : ""}`}
      role="region"
      aria-label="Slide preview"
      tabIndex={0}
      onKeyDown={handleKeyDown}
    >
      <aside className="presentation-viewer-sidebar" aria-label="Slides">
        <div className="presentation-viewer-file">
          <div className="presentation-viewer-file-name" title={fileName}>
            {preview.title || fileName}
          </div>
          <div className="presentation-viewer-file-meta">{subtitle}</div>
        </div>
        <div className="presentation-viewer-thumbnails">
          {slides.map((slide, index) => (
            <button
              key={slide.index}
              type="button"
              className={`presentation-viewer-thumb ${index === activeSlideIndex ? "active" : ""}`}
              onClick={() => setActiveSlideIndex(index)}
              title={`Slide ${slide.index}`}
              aria-current={index === activeSlideIndex ? "true" : undefined}
            >
              <span className="presentation-viewer-thumb-number">{slide.index}</span>
              {getSlideImageSource(slide) ? (
                <img src={getSlideImageSource(slide)} alt={`Slide ${slide.index}`} />
              ) : (
                <span className="presentation-viewer-thumb-text">
                  {slide.title || slide.text || "Blank slide"}
                </span>
              )}
            </button>
          ))}
        </div>
      </aside>

      <section className="presentation-viewer-main">
        <div className="presentation-viewer-toolbar">
          <div className="presentation-viewer-nav">
            <button
              type="button"
              className="presentation-viewer-icon-btn"
              onClick={goBack}
              disabled={!canGoBack}
              title="Previous slide"
            >
              <ChevronLeft size={16} />
            </button>
            <span className="presentation-viewer-counter">
              {activeSlide ? activeSlideIndex + 1 : 0}/{slides.length}
            </span>
            <button
              type="button"
              className="presentation-viewer-icon-btn"
              onClick={goForward}
              disabled={!canGoForward}
              title="Next slide"
            >
              <ChevronRight size={16} />
            </button>
          </div>

          <div className="presentation-viewer-actions">
            <label className="presentation-viewer-zoom" title="Zoom">
              <ZoomIn size={15} />
              <select
                aria-label="Zoom"
                value={zoom}
                onChange={(event) =>
                  setZoom(Number(event.target.value) as (typeof ZOOM_LEVELS)[number])
                }
              >
                {ZOOM_LEVELS.map((level) => (
                  <option key={level} value={level}>
                    {level}%
                  </option>
                ))}
              </select>
            </label>
            {extraActions}
            {showExternalActions && (
              <>
                <button
                  type="button"
                  className="presentation-viewer-icon-btn"
                  onClick={onShowInFinder}
                  title={showInFileManagerLabel()}
                >
                  <FolderOpen size={16} />
                </button>
                <button
                  type="button"
                  className="presentation-viewer-icon-btn"
                  onClick={onOpenExternal}
                  title="Open in external app"
                >
                  <ExternalLink size={16} />
                </button>
              </>
            )}
          </div>
        </div>

        <div className="presentation-viewer-slide-stage">
          {getSlideImageSource(activeSlide) ? (
            <div
              className={`presentation-viewer-slide-frame${pointingActive ? " pointing" : ""}`}
              style={{ width: `${slideWidthPercent}%` }}
              onMouseMove={pointingActive ? handlePointerMove : undefined}
              onMouseLeave={pointingActive ? () => setHoveredElementId(null) : undefined}
              onClick={pointingActive ? handlePointerClick : undefined}
            >
              <img
                src={getSlideImageSource(activeSlide)}
                alt={`Slide ${activeSlide.index}`}
                className="presentation-viewer-slide-image"
                draggable={false}
              />
              {pointingActive && hoveredElement && hoveredElement.id !== selectedElement?.id && (
                <div
                  className="presentation-viewer-element-box hovered"
                  style={elementBoxStyle(hoveredElement)}
                  aria-hidden="true"
                >
                  <span className="presentation-viewer-element-label">
                    {describeSlideElement(hoveredElement)}
                  </span>
                </div>
              )}
              {selectedElement && (
                <div
                  className="presentation-viewer-element-box selected"
                  style={elementBoxStyle(selectedElement)}
                  aria-hidden="true"
                />
              )}
            </div>
          ) : (
            <div
              className="presentation-viewer-slide-text"
              style={{ width: `${slideWidthPercent}%` }}
            >
              <div className="presentation-viewer-slide-text-kicker">
                Slide {activeSlide?.index ?? 0}
              </div>
              <h3>{activeSlide?.title || "Untitled slide"}</h3>
              <pre>{activeSlide?.text || "No extractable slide text."}</pre>
            </div>
          )}
        </div>

        <div className="presentation-viewer-notes">
          <div className="presentation-viewer-notes-title">Speaker notes</div>
          <pre>{activeSlide?.notes || "No speaker notes"}</pre>
        </div>

        {preview.renderStatus !== "rendered" &&
        preview.renderStatus !== "cached" &&
        preview.renderMessage ? (
          <div className="presentation-viewer-render-note">{preview.renderMessage}</div>
        ) : null}
      </section>
    </div>
  );
}
