import { useEffect, useState } from "react";
import { createVideoObjectUrl } from "../../utils/videoPlayback";
import type { GeneratedImageCard } from "./artifact-logic";
import { getOutputTileLabel, getVisibleOutputStripItems } from "./output-strip-logic";
import "./output-thumbnail-strip.css";

type ThumbnailState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; kind: "image" | "video"; src: string };

/** Loads one tile's thumbnail through the same file read the large previews use. */
function useOutputThumbnail(
  filePath: string,
  workspacePath: string,
  kind: "image" | "video",
): [ThumbnailState, () => void] {
  const [state, setState] = useState<ThumbnailState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setState({ status: "loading" });

    const run = async () => {
      try {
        const response = await window.electronAPI.readFileForViewer(filePath, workspacePath);
        if (cancelled) return;
        const data = response.success ? response.data : undefined;
        if (kind === "image") {
          if (data?.fileType === "image" && data.content) {
            setState({ status: "ready", kind: "image", src: data.content });
            return;
          }
        } else if (data?.fileType === "video" && data.playbackUrl) {
          const url = createVideoObjectUrl(data.playbackUrl);
          if (url) {
            if (url !== data.playbackUrl) objectUrl = url;
            setState({ status: "ready", kind: "video", src: url });
            return;
          }
        }
        setState({ status: "failed" });
      } catch {
        if (!cancelled) setState({ status: "failed" });
      }
    };

    if (filePath && workspacePath) {
      void run();
    } else {
      setState({ status: "failed" });
    }

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [filePath, workspacePath, kind]);

  return [state, () => setState({ status: "failed" })];
}

function PlayGlyph() {
  return (
    <span className="output-strip-play" aria-hidden="true">
      <svg width="12" height="12" viewBox="0 0 24 24">
        <path d="M8 5.5v13l10.5-6.5L8 5.5Z" fill="currentColor" />
      </svg>
    </span>
  );
}

function OutputStripTile({
  item,
  workspacePath,
  pictures,
  onOpen,
}: {
  item: GeneratedImageCard;
  workspacePath: string;
  pictures: boolean;
  onOpen: (path: string) => void;
}) {
  const kind = item.kind === "video" ? "video" : "image";
  const [thumbnail, markFailed] = useOutputThumbnail(item.path, workspacePath, kind);
  const label = getOutputTileLabel(item.sourcePath ?? item.path);

  return (
    <li className="output-strip-item">
      <button
        type="button"
        className="output-strip-tile"
        data-status={thumbnail.status}
        data-kind={kind}
        title={item.sourcePath ?? item.path}
        aria-label={`Open ${label}`}
        onClick={() => onOpen(item.path)}
      >
        <span className="output-strip-thumb">
          {thumbnail.status === "ready" && thumbnail.kind === "image" && (
            <img
              className="output-strip-media"
              src={thumbnail.src}
              alt=""
              draggable={false}
              onError={markFailed}
            />
          )}
          {thumbnail.status === "ready" && thumbnail.kind === "video" && (
            <video
              className="output-strip-media"
              src={thumbnail.src}
              preload="metadata"
              muted
              playsInline
              tabIndex={-1}
              aria-hidden="true"
              onError={markFailed}
            />
          )}
          {thumbnail.status === "failed" && (
            <span className="output-strip-failed">Preview unavailable</span>
          )}
          {kind === "video" && <PlayGlyph />}
        </span>
        {!pictures && <span className="output-strip-label">{label}</span>}
      </button>
    </li>
  );
}

type OutputThumbnailStripProps = {
  items: GeneratedImageCard[];
  workspacePath: string;
  expanded: boolean;
  onExpand: () => void;
  onOpen: (path: string) => void;
};

/**
 * A turn's generated images and videos as one wrapping row of small labelled tiles. Each tile
 * opens its file in the viewer; a folded strip starts with a "+N earlier" tile for the rest.
 * Pictures the agent looked at draw larger, uncropped and without names.
 */
export function OutputThumbnailStrip({
  items,
  workspacePath,
  expanded,
  onExpand,
  onOpen,
}: OutputThumbnailStripProps) {
  const { visible, hiddenCount } = getVisibleOutputStripItems(items, expanded);
  const pictures = items.some((item) => item.seen);
  const noun = `${pictures ? "picture" : "generated output"}${items.length === 1 ? "" : "s"}`;
  const hiddenNoun = `${pictures ? "picture" : "output"}${hiddenCount === 1 ? "" : "s"}`;

  return (
    <ul
      className={`output-strip${pictures ? " output-strip-pictures" : ""}`}
      aria-label={`${items.length} ${noun}`}
    >
      {hiddenCount > 0 && (
        <li className="output-strip-item">
          <button
            type="button"
            className="output-strip-tile output-strip-more"
            aria-label={`Show ${hiddenCount} earlier ${hiddenNoun}`}
            onClick={onExpand}
          >
            <span className="output-strip-thumb">
              <span className="output-strip-more-count">+{hiddenCount}</span>
            </span>
            {!pictures && <span className="output-strip-label">earlier</span>}
          </button>
        </li>
      )}
      {visible.map((item) => (
        <OutputStripTile
          key={item.path}
          item={item}
          workspacePath={workspacePath}
          pictures={pictures}
          onOpen={onOpen}
        />
      ))}
    </ul>
  );
}
