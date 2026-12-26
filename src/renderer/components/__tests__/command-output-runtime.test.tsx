import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CommandOutput } from "../CommandOutput";
import { followsAfterScroll } from "../timeline/VirtualizedActivityList";

describe("a running command", () => {
  const render = (props: object, variant: "minimal" | "terminal") =>
    renderToStaticMarkup(
      <CommandOutput
        command="ls"
        output=""
        isRunning
        defaultOpen
        taskId="t"
        variant={variant}
        {...props}
      />,
    );

  it.each(["minimal", "terminal"] as const)("offers only what works (%s)", (variant) => {
    expect(render({}, variant)).toMatch(/Stop.*Type input/s);
    expect(render({ acceptsInput: false }, variant)).not.toContain("Type input");
    expect(render({ acceptsInput: false }, variant)).toContain("Stop command");
    expect(render({ canStop: false }, variant)).not.toContain("Stop command");
  });
});

describe("following the newest step", () => {
  const last = { top: 640, height: 1_000 };
  it("goes on when the content grows, and stops when the reader moves up", () => {
    expect(followsAfterScroll(true, last, { top: 640, height: 1_400, viewport: 360 })).toBe(true);
    expect(followsAfterScroll(true, last, { top: 300, height: 1_000, viewport: 360 })).toBe(false);
    expect(followsAfterScroll(false, last, { top: 700, height: 1_400, viewport: 360 })).toBe(false);
    expect(followsAfterScroll(false, last, { top: 1_030, height: 1_400, viewport: 360 })).toBe(
      true,
    );
    expect(followsAfterScroll(true, last, { top: 300, height: 700, viewport: 300 })).toBe(true);
  });
});
