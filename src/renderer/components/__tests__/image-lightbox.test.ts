import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

let portalContent: ReactElement<Record<string, unknown>> | null = null;

vi.mock("react-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-dom")>()),
  createPortal: (children: ReactElement<Record<string, unknown>>) => {
    portalContent = children;
    return null;
  },
}));

const { ImageLightbox, resolveFocusTrapIndex, stepGalleryIndex } = await import("../ImageLightbox");

describe("ImageLightbox", () => {
  it("closes on a backdrop click without letting it reach the surrounding link", () => {
    const onClose = vi.fn();
    vi.stubGlobal("document", { body: {} });
    try {
      renderToStaticMarkup(
        createElement(ImageLightbox, { src: "data:image/png;base64,", onClose }),
      );
    } finally {
      vi.unstubAllGlobals();
    }

    expect(portalContent?.props.role).toBe("dialog");
    expect(portalContent?.props.tabIndex).toBe(-1);
    const stopPropagation = vi.fn();
    const onClick = portalContent?.props.onClick as
      | ((event: { stopPropagation: () => void }) => void)
      | undefined;
    onClick?.({ stopPropagation });
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stops at the first and last image of a set", () => {
    expect(stepGalleryIndex(0, 6, 1)).toBe(1);
    expect(stepGalleryIndex(5, 6, 1)).toBeNull();
    expect(stepGalleryIndex(0, 6, -1)).toBeNull();
    expect(stepGalleryIndex(3, 6, -1)).toBe(2);
  });

  it("shows the position and step buttons only for a set of images", () => {
    const render = (count: number) => {
      vi.stubGlobal("document", { body: {} });
      try {
        renderToStaticMarkup(
          createElement(ImageLightbox, {
            src: "data:image/png;base64,",
            meta: "PNG",
            gallery: { index: 1, count, onSelect: vi.fn() },
            onClose: vi.fn(),
          }),
        );
      } finally {
        vi.unstubAllGlobals();
      }
      return renderToStaticMarkup(portalContent!);
    };
    const set = render(6);
    expect(set).toContain("2 of 6 · PNG");
    expect(set).toContain('aria-label="Previous image"');
    expect(set).toContain('aria-label="Next image"');
    expect(render(1)).not.toContain('aria-label="Next image"');
  });

  it("turns off the step button that has no image on its side", () => {
    const disabledButtons = (index: number) => {
      vi.stubGlobal("document", { body: {} });
      try {
        renderToStaticMarkup(
          createElement(ImageLightbox, {
            src: "data:image/png;base64,",
            gallery: { index, count: 3, onSelect: vi.fn() },
            onClose: vi.fn(),
          }),
        );
      } finally {
        vi.unstubAllGlobals();
      }
      const html = renderToStaticMarkup(portalContent!);
      return [...html.matchAll(/aria-label="(\w+ image)" aria-disabled="true"/g)].map((m) => m[1]);
    };
    expect(disabledButtons(0)).toEqual(["Previous image"]);
    expect(disabledButtons(1)).toEqual([]);
    expect(disabledButtons(2)).toEqual(["Next image"]);
  });

  it("wraps Tab focus between the first and last controls", () => {
    expect(resolveFocusTrapIndex(4, 3, false)).toBe(0);
    expect(resolveFocusTrapIndex(4, 0, true)).toBe(3);
    expect(resolveFocusTrapIndex(4, -1, false)).toBe(0);
    expect(resolveFocusTrapIndex(4, -1, true)).toBe(3);
    expect(resolveFocusTrapIndex(4, 1, false)).toBeNull();
    expect(resolveFocusTrapIndex(4, 2, true)).toBeNull();
    expect(resolveFocusTrapIndex(0, -1, false)).toBeNull();
  });
});
