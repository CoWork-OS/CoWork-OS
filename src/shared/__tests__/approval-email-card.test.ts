import { describe, expect, it } from "vitest";
import { sanitizeTimelinePayloadForStorage } from "../../electron/agent/timeline-payload-sanitizer";
import {
  actionCardButtonLabel,
  actionCardProviderLabel,
  normalizeApprovalActionCard,
} from "../approval-action-card";
import {
  EMAIL_CARD_MAX_ITEM_CHARS,
  EMAIL_CARD_MAX_ITEMS,
  EMAIL_CARD_MAX_LIST_CHARS,
  emailCardList,
  emailCardNotes,
  emailCardTexts,
  type ApprovalEmailCard,
} from "../approval-email-card";

const card: ApprovalEmailCard = {
  kind: "email",
  provider: "gmail",
  operation: "send",
  to: emailCardList(Array.from({ length: 130 }, (_, index) => `reader${index}@example.com`)),
  cc: emailCardList([`${"n".repeat(900)} <long@example.com>`]),
  bcc: emailCardList([]),
  subject: "Subject",
  texts: emailCardTexts([{ label: "Message", text: "x".repeat(25_000) }]),
  attachments: emailCardList(["report.pdf"]),
  notes: ["Part of this message could not be read: text/plain, encoded as x-uue."],
};

describe("normalizeApprovalActionCard for an email", () => {
  it("keeps a stored card and its counts as they are", () => {
    expect(card.to?.omitted).toBe(30);
    expect(card.texts[0].omittedChars).toBe(5_000);
    expect(normalizeApprovalActionCard(JSON.parse(JSON.stringify(card)))).toEqual(card);
  });

  it("keeps an email from the inbox apart from a Gmail one", () => {
    const inbox = { ...card, provider: "mailbox" as const };
    expect(normalizeApprovalActionCard(inbox)).toEqual(inbox);
    expect(actionCardProviderLabel(inbox)).toBe("Inbox");
    expect(actionCardProviderLabel(card)).toBe("Gmail");
    expect(normalizeApprovalActionCard({ ...card, provider: "other" })).toBeUndefined();
  });

  it("counts entries that are no longer text as left out", () => {
    const stored = { ...card, to: { items: ["a@example.com", { omitted: true }], omitted: 3 } };
    expect(normalizeApprovalActionCard(stored)).toMatchObject({
      to: { items: ["a@example.com"], omitted: 4 },
    });
  });

  it.each([
    ["an unknown operation", { operation: "delete" }],
    ["no Bcc list", { bcc: undefined }],
  ])("draws no card with %s", (_name, change) => {
    expect(normalizeApprovalActionCard({ ...card, ...change })).toBeUndefined();
  });
});

it("keeps the recipients when the stored event drops the text", () => {
  const sent = { ...card, texts: emailCardTexts([{ label: "Message", text: "data:image/ hi" }]) };
  const stored = sanitizeTimelinePayloadForStorage({ card: sent }) as { card: unknown };
  expect(normalizeApprovalActionCard(stored.card)).toMatchObject({
    to: card.to,
    texts: [],
    notes: ["Some of the message text could not be shown.", card.notes[0]],
  });
});

describe("limits", () => {
  it("counts recipients beyond the total length", () => {
    const long = Array.from({ length: 60 }, (_, index) => `${index}${"n".repeat(300)}@example.com`);
    const list = emailCardList(long);
    expect(list.items.length).toBeLessThan(EMAIL_CARD_MAX_ITEMS);
    expect(list.items.join("").length).toBeLessThanOrEqual(EMAIL_CARD_MAX_LIST_CHARS);
    expect(list.items.length + list.omitted).toBe(60);
    expect(card.cc.items[0].length).toBeLessThanOrEqual(EMAIL_CARD_MAX_ITEM_CHARS);
  });

  it("counts notes it leaves out", () => {
    const notes = emailCardNotes(Array.from({ length: 20 }, (_, index) => `Note ${index}`));
    expect(notes).toHaveLength(12);
    expect(notes.at(-1)).toBe("9 more parts could not be shown.");
  });
});

it("names only the one-time answers after the email", () => {
  expect(actionCardButtonLabel(card, "Allow once")).toBe("Send email");
  expect(actionCardButtonLabel(card, "Deny")).toBe("Don't send");
  expect(actionCardButtonLabel(card, "Always allow")).toBe("Always allow");
});
