import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getAgentMessageReceipt } from "../../../shared/agent-message-receipt";
import type { BotMascotId } from "../../../shared/bot-mascots";
import { formatAgentNoticeMessage } from "../../../shared/runtime-notice-message";
import { getAgentGlyphForIndex } from "../../utils/agent-glyphs";
import { InboundAgentMessage } from "../MainContent/InboundAgentMessage";

const report = "The frame is ready.\n\nIt took 0.7 seconds on one GPU.";
const notice = formatAgentNoticeMessage({
  handle: "child-1",
  label: "Render test (builder)",
  status: "completed",
  report,
});

function render(
  message: string,
  expanded = false,
  deliveryStatus = "queued",
  mascot?: BotMascotId,
): string {
  return renderToStaticMarkup(
    createElement(InboundAgentMessage, {
      message,
      mascot,
      senderLabel: "Render test (builder)",
      receipt: getAgentMessageReceipt({ deliveryStatus, messageId: "agent-result-child-1" }),
      timeLabel: "14:05",
      glyphs: new Map([["child-1", getAgentGlyphForIndex(2)]]),
      expanded,
      onToggle: () => {},
      onOpenAgent: () => {},
      renderText: (text) => text,
    }),
  );
}

describe("InboundAgentMessage", () => {
  it("shows a sub-agent's report as a short chat message with a link to the rest", () => {
    const html = render(notice);
    expect(html).toContain('title="Open Render test"');
    expect(html).toContain(`data-glyph="${getAgentGlyphForIndex(2).name}"`);
    expect(html).toContain("14:05");
    expect(html).toContain("The frame is ready.");
    expect(html).toContain("Show full report");
    expect(html).not.toMatch(/0\.7 seconds|wait_for_agent|\(builder\)|Queued for|agent-re…/);
  });

  it("keeps a bot sender's own mascot", () => {
    const html = render("Please check the totals.", false, "delivered", "code");
    expect(html).toContain("bot-mascot");
    expect(html).not.toContain("agent-glyph");
  });

  it("opens the full report in place of the summary", () => {
    const html = render(notice, true);
    expect(html).toContain("0.7 seconds");
    expect(html.match(/The frame is ready\./g)).toHaveLength(1);
    expect(html).toContain("Show less");
  });

  it("shows a short message from another agent whole, with its delivery state", () => {
    const html = render("Please check the totals.");
    expect(html).toContain("Please check the totals.");
    expect(html).toContain("Queued for the next turn");
    expect(html).not.toContain('<button type="button" class="agent-inbound-message-toggle"');
  });
});
