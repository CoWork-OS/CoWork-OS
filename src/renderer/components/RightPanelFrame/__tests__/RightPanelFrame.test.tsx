import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { RightPanelFrame, type RightPanelFrameProps } from "../RightPanelFrame";

function render(overrides: Partial<RightPanelFrameProps> = {}) {
  return renderToStaticMarkup(
    <RightPanelFrame
      mode="docked"
      canDock
      anchorRef={createRef<HTMLElement>()}
      containerRef={createRef<HTMLElement>()}
      onModeChange={vi.fn()}
      onClose={vi.fn()}
      {...overrides}
    >
      {(header) => <div className="right-panel">{header}panel body</div>}
    </RightPanelFrame>,
  );
}

describe("RightPanelFrame", () => {
  it("leaves a docked panel in the row with a grip strip and a float button", () => {
    const markup = render();
    expect(markup).toContain('class="right-panel-frame is-docked"');
    expect(markup).toContain("right-panel-frame-header");
    expect(markup).toContain('aria-label="Float panel"');
    expect(markup).not.toContain('aria-label="Close panel"');
    expect(markup).not.toContain("right-panel-dock-ghost");
    expect(markup).toContain("panel body");
  });

  it("draws a floating panel hidden until it has been measured under its button", () => {
    const markup = render({ mode: "floating" });
    expect(markup).toContain("right-panel-frame is-floating is-measuring");
    expect(markup).toContain('aria-label="Dock panel"');
    // Closing is the title-bar button or Escape; a close button would sit where Float was.
    expect(markup).not.toContain('aria-label="Close panel"');
    expect(markup).not.toContain('aria-label="Float panel"');
  });

  it("disables docking when there is no room beside the open file", () => {
    const markup = render({ mode: "floating", canDock: false });
    expect(markup).toMatch(/<button[^>]*aria-label="Dock panel"[^>]*disabled=""/);
    expect(markup).toContain("Not enough room to dock beside the open file");
  });
});
