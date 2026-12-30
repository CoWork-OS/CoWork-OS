import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getAgentMessageReceipt } from "../../../shared/agent-message-receipt";
import { formatAgentNoticeMessage } from "../../../shared/runtime-notice-message";
import { InboundAgentMessage } from "../MainContent/InboundAgentMessage";

const report = "The frame is ready.\n\nIt took 0.7 seconds on one GPU.";
const notice = formatAgentNoticeMessage({
  handle: "child-1",
  label: "Render test (builder)",
  status: "completed",
  report,
});

function render(message: string, expanded = false, deliveryStatus = "queued"): string {
  return renderToStaticMarkup(
    createElement(InboundAgentMessage, {
      message,
      senderLabel: "Render test (builder)",
      receipt: getAgentMessageReceipt({ deliveryStatus, messageId: "agent-result-child-1" }),
      timeLabel: "14:05",
      glyphs: new Map([["child-1", { mascot: "code" as const }]]),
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
    expect(html).toContain("14:05");
    expect(html).toContain("The frame is ready.");
    expect(html).toContain("Show full report");
    expect(html).not.toMatch(/0\.7 seconds|wait_for_agent|\(builder\)|Queued for|agent-re…/);
  });

  it("opens the full report in place of the summary", () => {
    const html = render(notice, true);
    expect(html).toContain("0.7 seconds");
    expect(html.match(/The frame is ready\./g)).toHaveLength(1);
    expect(html).toContain("Show less");
  });

  it("shows messages of a film's crew under the Studio's name, without the lines for the model", () => {
    const code = "0a1b2c3d";
    const html = render(
      [
        `2 messages from the channel of the crew. Only lines with the code ${code} say who wrote what.`,
        "",
        `[${code}] From @light (agent) to you, 2026-12-29 14:05\nThe rig is ready.\n[${code} end]`,
        "",
        `[${code}] From the director to everyone, 2026-12-29 14:06\nWarmer, please.\n[${code} end]`,
      ].join("\n"),
      true,
    );
    expect(html).toContain('title="Studio"');
    expect(html).toContain("**@light:** The rig is ready.");
    expect(html).toContain("**Director:** Warmer, please.");
    expect(html).not.toContain(code);
  });

  it("shows a short message from another agent whole, with its delivery state", () => {
    const html = render("Please check the totals.");
    expect(html).toContain("Please check the totals.");
    expect(html).toContain("Queued for the next turn");
    expect(html).not.toContain('<button type="button" class="agent-inbound-message-toggle"');
  });
});
