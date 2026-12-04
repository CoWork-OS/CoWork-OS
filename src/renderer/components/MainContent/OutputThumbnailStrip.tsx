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
  onOpen,
}: {
  item: GeneratedImageCard;
  workspacePath: string;
  onOpen: (path: string) => void;
}) {
  const kind = item.kind === "video" ? "video" : "image";
  const [thumbnail, markFailed] = useOutputThumbnail(item.path, workspacePath, kind);
  const label = getOutputTileLabel(item.path);

  return (
    <li className="output-strip-item">
      <button
        type="button"
        className="output-strip-tile"
        data-status={thumbnail.status}
        data-kind={kind}
        title={item.path}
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
        <span className="output-strip-label">{label}</span>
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
 * opens its file in the viewer; past the cap a "+N more" tile shows the rest.
 */
export function OutputThumbnailStrip({
  items,
  workspacePath,
  expanded,
  onExpand,
  onOpen,
}: OutputThumbnailStripProps) {
  const { visible, hiddenCount } = getVisibleOutputStripItems(items, expanded);
  const outputNoun = items.length === 1 ? "output" : "outputs";

  return (
    <ul className="output-strip" aria-label={`${items.length} generated ${outputNoun}`}>
      {visible.map((item) => (
        <OutputStripTile
          key={item.path}
          item={item}
          workspacePath={workspacePath}
          onOpen={onOpen}
        />
      ))}
      {hiddenCount > 0 && (
        <li className="output-strip-item">
          <button
            type="button"
            className="output-strip-tile output-strip-more"
            aria-label={`Show ${hiddenCount} more generated ${hiddenCount === 1 ? "output" : "outputs"}`}
            onClick={onExpand}
          >
            <span className="output-strip-thumb">
              <span className="output-strip-more-count">+{hiddenCount}</span>
            </span>
            <span className="output-strip-label">more</span>
          </button>
        </li>
      )}
    </ul>
  );
}
