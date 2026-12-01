import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type {
  PersonalAppGmailDraftAction,
  PersonalAppGmailReview,
} from "../../../../shared/personal-apps";
import { returnsTrackerDefinition } from "../../../../shared/personal-app-examples";
import { DefinitionPreview } from "../PersonalAppForms";
import {
  GmailDraftReviewDetails,
  PersonalAppGmailDraft,
  confirmPersonalAppGmailDraft,
  openPersonalAppGmailAction,
} from "../PersonalAppGmailDraft";

const review: PersonalAppGmailReview = {
  status: "ready",
  reviewId: "host-generated",
  accountEmail: "owner@example.com",
  to: "store@example.com",
  subject: "Return request",
  body: "Return the <item>.",
};
const callbacks = {
  onResolve: vi.fn(),
  onEdit: vi.fn(),
  onCreate: vi.fn(),
  onRefresh: vi.fn(),
  onClose: vi.fn(),
};
const action: PersonalAppGmailDraftAction = {
  id: "gmail",
  label: "Draft in Gmail",
  type: "gmail_draft",
  template: "Return {{item}}.",
  subjectTemplate: "Request for {{item}}",
  toFieldId: "merchant",
};
function reviewMarkup(receipt: PersonalAppGmailReview) {
  return renderToStaticMarkup(
    <GmailDraftReviewDetails review={receipt} busy={false} {...callbacks} />,
  );
}

describe("personal app Gmail review", () => {
  const scope = { workspaceId: "workspace", appId: "app", rowId: "row", actionId: "action" };

  it("recovers a lost successful response from the exact local receipt without issuing again", async () => {
    const saved: PersonalAppGmailReview = { ...review, status: "created", draftId: "d-5" };
    const api = {
      createGmailDraft: vi.fn().mockRejectedValue(new Error("Lost confirmation")),
      latestGmailReceipt: vi.fn().mockResolvedValue(saved),
    };
    expect(await confirmPersonalAppGmailDraft(api, scope, review)).toEqual({
      review: saved,
      error: "",
    });
    expect(api.createGmailDraft).toHaveBeenCalledTimes(1);
    expect(api.latestGmailReceipt).toHaveBeenCalledWith({ ...scope, reviewId: review.reviewId });
  });

  it("keeps an uncertain result closed to writes when both confirmation and reconciliation fail", async () => {
    const api = {
      createGmailDraft: vi.fn().mockRejectedValue(new Error("Transport failed")),
      latestGmailReceipt: vi.fn().mockRejectedValue(new Error("IPC unavailable")),
    };
    const result = await confirmPersonalAppGmailDraft(api, scope, review);
    expect(result.review.status).toBe("unknown");
    expect(api.createGmailDraft).toHaveBeenCalledTimes(1);
    expect(reviewMarkup(result.review)).not.toContain("Create Gmail draft");
  });

  it("reopens the prior edited receipt by row/action even after all accounts disconnect", async () => {
    const prior: PersonalAppGmailReview = {
      ...review,
      subject: "Hand-edited subject",
      body: "Hand-edited body",
      status: "created",
      draftId: "d-6",
    };
    const api = {
      latestGmailReceipt: vi.fn().mockResolvedValue(prior),
      gmailAccounts: vi.fn().mockResolvedValue([]),
    };
    const open = await openPersonalAppGmailAction(api, scope, false);
    expect(open.prior).toEqual(prior);
    expect(api.latestGmailReceipt).toHaveBeenCalledWith(scope);
    expect(api.gmailAccounts).not.toHaveBeenCalled();
    expect((await openPersonalAppGmailAction(api, scope, true)).accounts).toEqual([]);
  });

  it("treats a manual resolution as a user report and requires fresh review for another draft", () => {
    const html = reviewMarkup({ ...review, status: "resolved", resolution: "not_found" });
    expect(html).toContain("You reported that the draft was missing in Gmail.");
    expect(html).toContain("New draft");
    expect(html).not.toContain("Draft created in Gmail.");
    expect(html).not.toContain("Create Gmail draft");
    expect(reviewMarkup({ ...review, status: "pending" })).not.toContain("Record what I found");
    expect(reviewMarkup({ ...review, status: "unknown" })).toContain("Record what I found");
  });

  it("explains external draft creation and shows the declared outbound field mapping before install", () => {
    const html = renderToStaticMarkup(
      <DefinitionPreview definition={{ ...returnsTrackerDefinition, actions: [action] }} />,
    );
    expect(html).toContain("saves the reviewed content in that mailbox");
    expect(html).toContain("Subject template");
    expect(html).toContain("Request for {{item}}");
    expect(html).toContain("Message template");
    expect(html).toContain("Return {{item}}.");
  });

  it("shows all four immutable approved fields and requires an explicit create", () => {
    const html = reviewMarkup(review);
    for (const text of [
      review.accountEmail,
      review.to,
      review.subject,
      "Return the &lt;item&gt;.",
      "Create Gmail draft",
      "Edit draft",
      "Cancel",
    ])
      expect(html).toContain(text);
    expect(callbacks.onCreate).not.toHaveBeenCalled();
  });

  it.each(["unknown", "pending"] as const)(
    "offers reconciliation only for a %s result",
    (status) => {
      const html = reviewMarkup({ ...review, status });
      expect(html).toContain("Check draft status");
      expect(html).not.toContain("Create Gmail draft");
      expect(html).not.toContain("Edit draft");
    },
  );

  it("displays the provider receipt and removes the create control after successful creation", () => {
    const html = reviewMarkup({ ...review, status: "created", draftId: "fake-provider-id" });
    expect(html).toContain("Draft created in Gmail.");
    expect(html).toContain("fake-provider-id");
    expect(html).not.toContain("Create Gmail draft");
  });

  it("renders a disposable preview with no account, prepare or create capability", () => {
    const app = {
      id: "preview",
      workspaceId: "preview",
      revision: 1,
      pinned: false,
      definition: returnsTrackerDefinition,
    };
    const row = {
      id: "example",
      revision: 1,
      values: { item: "Lamp", merchant: "shop@example.com" },
    };
    const html = renderToStaticMarkup(
      <PersonalAppGmailDraft row={row} app={app} action={action} onClose={vi.fn()} />,
    );
    expect(html).toContain("Gmail draft preview");
    expect(html).toContain("Request for Lamp");
    expect(html).toContain("shop@example.com");
    expect(html).not.toContain("Create Gmail draft");
    expect(html).not.toContain("Checking connected accounts");
  });
});
