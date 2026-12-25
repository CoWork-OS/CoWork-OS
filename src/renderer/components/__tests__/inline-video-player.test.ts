import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { InlineVideoPlayer } from "../InlineVideoPlayer";

function render(props: Partial<Parameters<typeof InlineVideoPlayer>[0]> = {}) {
  return renderToStaticMarkup(
    createElement(InlineVideoPlayer, { src: "media://clip", label: "clip.mp4", ...props }),
  );
}

describe("InlineVideoPlayer", () => {
  it("draws the picture with its own controls and names it for screen readers", () => {
    const html = render();
    expect(html).toContain('role="group" aria-label="clip.mp4"');
    expect(html).not.toContain("controls=");
    expect(html).toContain('aria-label="Play"');
    expect(html).toContain('aria-label="Seek"');
    expect(html).toContain("0:00 / 0:00");
    // The controls stay out of the way until the pointer is on the video.
    expect(html).not.toContain("data-controls");
  });

  it("offers the larger player only where there is one to open", () => {
    expect(render()).not.toContain("Open larger");
    expect(render({ onExpand: () => {} })).toContain('aria-label="Open larger"');
  });

  it("loads only the metadata of a file that is streamed from disk", () => {
    expect(render()).toContain('preload="metadata"');
    expect(render({ src: "blob:clip" })).toContain('preload="auto"');
  });

  it("starts muted when the answer asked for it", () => {
    expect(render({ muted: true })).toContain('aria-label="Unmute"');
    expect(render()).toContain('aria-label="Mute"');
  });
});
