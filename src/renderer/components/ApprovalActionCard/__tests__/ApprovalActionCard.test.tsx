import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApprovalActionCard, attendeeInitials } from "../ApprovalActionCard";
import type { ApprovalActionCard as Card } from "../../../../shared/approval-action-card";

const email: Card = {
  kind: "email",
  provider: "gmail",
  operation: "send",
  to: { items: Array.from({ length: 14 }, (_, index) => `reader${index}@example.com`), omitted: 5 },
  cc: { items: [], omitted: 0 },
  bcc: { items: ["hidden@example.com"], omitted: 0 },
  subject: "Weekly report",
  texts: [{ label: "Message", text: "The <b>numbers</b> are in.", omittedChars: 1200 }],
  attachments: { items: [], omitted: 0 },
  notes: [],
};

const card: Card = {
  kind: "calendar_event",
  provider: "google_calendar",
  operation: "create",
  title: "Proposal review with Sophie",
  attendees: ["Sophie Laurent", "ops@example.com"],
  attendeesOmitted: 1,
  location: "Zoom",
};

describe("ApprovalActionCard", () => {
  it("shows an approved receipt in place of the buttons", () => {
    const html = renderToStaticMarkup(
      createElement(ApprovalActionCard, { card, state: "approved" }),
    );
    expect(html).toContain('data-state="approved"');
    expect(html).toContain("Approved — sending invite");
    expect(html).toContain("+1 more");
    expect(html).not.toContain("approval-action-card-actions");
  });

  it("shows a declined receipt with the reply the person typed", () => {
    const html = renderToStaticMarkup(
      createElement(ApprovalActionCard, { card, state: "declined", reply: "Use 10:00 instead" }),
    );
    expect(html).toContain("Not sent");
    expect(html).toContain("Use 10:00 instead");
  });

  it("renders card text as text, never markup", () => {
    const html = renderToStaticMarkup(
      createElement(ApprovalActionCard, {
        card: { ...card, title: "<img src=x onerror=alert(1)>" },
        state: "approved",
      }),
    );
    expect(html).not.toContain("<img");
  });

  it("shows an email with its recipients and says how many are not shown", () => {
    const html = renderToStaticMarkup(
      createElement(ApprovalActionCard, { card: email, state: "pending" }),
    );
    expect(html).toContain("Send email · Gmail");
    expect(html).toContain("Weekly report");
    expect(html).toContain("hidden@example.com");
    expect(html).not.toContain("<dt>Cc</dt>");
    expect(html).toContain("reader7@example.com");
    expect(html).not.toContain("reader8@example.com");
    expect(html).toContain("Show 6 more");
    expect(html).toContain("5 more are not shown on this card.");
    expect(html).toContain("The &lt;b&gt;numbers&lt;/b&gt; are in.");
    expect(html).toContain("1,200 more characters are not shown.");
  });

  it("keeps who an email went to on its receipt, without the text", () => {
    const html = renderToStaticMarkup(
      createElement(ApprovalActionCard, { card: email, state: "approved" }),
    );
    expect(html).toContain("Approved — sending email");
    expect(html).toContain("hidden@example.com");
    expect(html).not.toContain("numbers");
  });

  it("says what is missing or could not be read", () => {
    const html = renderToStaticMarkup(
      createElement(ApprovalActionCard, {
        card: { ...email, to: undefined, subject: undefined, texts: [], notes: ["Not readable."] },
        state: "pending",
      }),
    );
    expect(html).toContain("Subject could not be read");
    expect(html).toContain("Could not be read");
    expect(html).toContain("Not readable.");
    expect(html).not.toContain("No message text");
  });

  it("makes initials from names and addresses", () => {
    expect(attendeeInitials("Sophie Laurent")).toBe("SL");
    expect(attendeeInitials("ops@example.com")).toBe("O");
    expect(attendeeInitials("jean-luc.picard@example.com")).toBe("JP");
  });
});
