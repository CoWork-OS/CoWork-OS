import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const cssPath = fileURLToPath(new URL("../../MainContent/main-content.css", import.meta.url));
const timelineCss = readFileSync(cssPath, "utf8");
const receiptCss = readFileSync(
  fileURLToPath(new URL("../../MainContent/approval-receipt.css", import.meta.url)),
  "utf8",
);

describe("StepFeed layout styles", () => {
  it("reserves a dedicated column for the step timestamp", () => {
    expect(timelineCss).toMatch(/\.step-feed-card \.event-header\s*\{[\s\S]*display:\s*grid;/);
    expect(timelineCss).toMatch(
      /\.step-feed-card \.event-header\s*\{[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto;/,
    );
    expect(timelineCss).toMatch(/\.step-feed-card \.event-time\s*\{[\s\S]*align-self:\s*start;/);
  });

  it("allows long step titles and details to wrap inside the reserved content area", () => {
    expect(timelineCss).toMatch(/\.step-feed-card \.event-title\s*\{[\s\S]*white-space:\s*normal;/);
    expect(timelineCss).toMatch(
      /\.step-feed-card \.event-title\s*\{[\s\S]*overflow-wrap:\s*anywhere;/,
    );
    expect(timelineCss).toMatch(
      /\.step-feed-card \.event-title > \*,[\s\S]*\.step-feed-card \.event-title > p,[\s\S]*\.step-feed-card \.event-title li\s*\{/,
    );
    expect(timelineCss).toMatch(/\.step-feed-card \.event-details\s*\{[\s\S]*max-width:\s*100%;/);
  });

  it("gives a link in a step title the theme's color, not the browser's blue", () => {
    expect(timelineCss).toMatch(
      /\.step-feed-card \.event-title a\s*\{[^}]*color:\s*var\(--color-accent\);/,
    );
  });

  it("leaves the look of a failure in the timeline to its notice card", () => {
    // No second box or fade around the card.
    expect(timelineCss).toMatch(
      /\.step-feed-card \.event-details:is\(\.event-details-failure, \.completion-output-card\) \{[^}]*border: 0;[^}]*mask-image: none;/,
    );
  });

  it("keeps step cards compact inside expanded action blocks", () => {
    expect(timelineCss).toMatch(/\.action-block-content\s*\{[\s\S]*padding:\s*0 8px;/);
    expect(timelineCss).toMatch(/\.action-block-events\s*\{[\s\S]*margin-top:\s*2px;/);
    expect(timelineCss).toMatch(
      /\.action-block-events > \.step-feed-card\s*\{[\s\S]*padding:\s*2px 0;/,
    );
    expect(timelineCss).toMatch(/\.step-feed-card \.event-details\s*\{[\s\S]*margin-top:\s*4px;/);
    expect(timelineCss).toMatch(
      /\.step-feed-card \.inline-document-header\s*\{[\s\S]*display:\s*none;/,
    );
    expect(timelineCss).toMatch(
      /\.step-feed-card \.inline-document-markdown,[\s\S]*\.step-feed-card \.inline-document-content\s*\{[\s\S]*padding:\s*0;/,
    );
    expect(timelineCss).toMatch(
      /\.step-feed-card \.edit-diff-preview\s*\{[\s\S]*padding:\s*2px 0;/,
    );
  });

  it("renders action block activity icons as compact line glyphs", () => {
    expect(timelineCss).toMatch(/\.action-block-kind-icon\s*\{[\s\S]*width:\s*20px;/);
    expect(timelineCss).toMatch(/\.action-block-kind-icon svg\s*\{[\s\S]*color:\s*currentColor;/);
  });

  it("keeps the icon of every activity row no larger than the text the rows share", () => {
    // Both dimensions must use the same interface scale at every font size.
    const basePixels = (name: string) => {
      const rule = new RegExp(
        String.raw`--cw-transcript-${name}: calc\(([\d.]+)px \* var\(--cw-ui-scale, 1\)\);`,
      );
      expect(timelineCss).toMatch(rule);
      return Number(timelineCss.match(rule)?.[1]);
    };
    const iconPixels = basePixels("icon-size");
    expect(iconPixels).toBeGreaterThan(0);
    expect(iconPixels).toBeLessThanOrEqual(basePixels("activity-size"));

    const iconSize = /width: var\(--cw-transcript-icon-size\);/;
    const textSize = /font-size: var\(--cw-transcript-activity-size\);/;
    // The last rule for a selector is the one that applies.
    const lastRule = (css: string, selector: string) => {
      const start = css.lastIndexOf(`\n${selector} {`);
      expect(start, selector).toBeGreaterThan(-1);
      return css.slice(start, css.indexOf("}", start));
    };
    expect(lastRule(timelineCss, ".action-block-kind-icon")).toMatch(iconSize);
    expect(
      lastRule(timelineCss, ".timeline-event.step-feed-card .event-indicator-icon > svg"),
    ).toMatch(iconSize);
    expect(lastRule(receiptCss, ".approval-receipt-glyph")).toMatch(iconSize);
    expect(lastRule(timelineCss, ".step-feed-card .event-title")).toMatch(textSize);
    expect(lastRule(timelineCss, ".agent-roster-row")).toMatch(textSize);
    expect(lastRule(receiptCss, ".approval-receipt")).toMatch(textSize);
  });
});
