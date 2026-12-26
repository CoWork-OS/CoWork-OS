import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { rememberPicture, rememberPictureSize } from "../../utils/shown-pictures";
import { InlineImagePreview } from "../InlineImagePreview";
import { OutputThumbnailStrip } from "../MainContent/OutputThumbnailStrip";
import { MarkdownImagePreview } from "../MarkdownImagePreview";

const SRC = "data:image/png;base64,AAAA";
const views = {
  strip: (path: string) =>
    createElement(OutputThumbnailStrip, {
      items: [{ path, eventIndex: 0, seen: true }],
      workspacePath: "/work",
      expanded: false,
      onExpand: () => {},
      onOpen: () => {},
    }),
  preview: (path: string) =>
    createElement(InlineImagePreview, { filePath: path, workspacePath: "/work" }),
  markdown: (path: string) =>
    createElement(MarkdownImagePreview, { src: path, workspacePath: "/work" }),
};

describe("a picture whose row is drawn anew", () => {
  it.each(Object.entries(views))("is there in the first frame: %s", (name, view) => {
    const path = `${name}.png`;
    expect(renderToStaticMarkup(view(path))).not.toContain("<img");

    rememberPicture(path, "/work", { fileType: "image", content: SRC } as never);
    rememberPictureSize(path, "/work", { naturalWidth: 1100, naturalHeight: 600 });
    const html = renderToStaticMarkup(view(path));
    expect(html).toContain(`src="${SRC}"`);
    expect(html).toContain('width="1100" height="600"');
    expect(html).not.toContain("Loading");
  });
});
