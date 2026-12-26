import { InlineImagePreview } from "../InlineImagePreview";
import { InlineVideoPreview } from "../InlineVideoPreview";
import type { GeneratedImageCard } from "./artifact-logic";
import { OutputThumbnailStrip } from "./OutputThumbnailStrip";
import { getOutputGalleryPaths } from "./output-strip-logic";

type GeneratedOutputStackProps = {
  items: GeneratedImageCard[];
  workspacePath: string;
  expanded: boolean;
  onExpand: () => void;
  /** `galleryPaths` are the images the viewer can step through from the opened one. */
  onOpenViewer: (path: string, galleryPaths?: string[]) => void;
};

/**
 * The transcript row for outputs a stretch of a turn generated: one output keeps the large
 * inline preview, two or more draw as a strip of labelled thumbnails, and pictures the agent
 * looked at as a row of pictures.
 */
export function GeneratedOutputStack({
  items,
  workspacePath,
  expanded,
  onExpand,
  onOpenViewer,
}: GeneratedOutputStackProps) {
  if (items.length === 0) return null;
  if (items.length === 1 && !items[0].seen) {
    const [item] = items;
    return (
      <div className="conversation-artifact-stack">
        <div className="conversation-artifact-image">
          {item.kind === "video" ? (
            <InlineVideoPreview
              filePath={item.path}
              workspacePath={workspacePath}
              onOpenViewer={onOpenViewer}
            />
          ) : (
            <InlineImagePreview
              filePath={item.path}
              workspacePath={workspacePath}
              onOpenViewer={onOpenViewer}
            />
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="conversation-artifact-stack">
      <OutputThumbnailStrip
        items={items}
        workspacePath={workspacePath}
        expanded={expanded}
        onExpand={onExpand}
        onOpen={(path) => onOpenViewer(path, getOutputGalleryPaths(items))}
      />
    </div>
  );
}
