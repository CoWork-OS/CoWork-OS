import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ApprovalReceipt } from "../../../utils/approval-receipts";
import { ApprovalReceiptLine } from "../ApprovalReceiptLine";
import { renderEventTitle } from "../timeline-event-rendering";
import type { TaskEvent } from "../../../../shared/types";
import { watchMessage } from "../../../../shared/pull-request-watch";

const approved: ApprovalReceipt = {
  outcome: "approved",
  label: "Approved",
  subject: "git push origin main",
  subjectKind: "command",
  detail: "CoWork OS wants to run a shell command.",
  preview: { label: "Command", text: "git push origin main" },
};

describe("ApprovalReceiptLine", () => {
  it("draws the decision and its subject on one line, folded", () => {
    const html = renderToStaticMarkup(createElement(ApprovalReceiptLine, { receipt: approved }));
    expect(html).toContain('data-outcome="approved"');
    expect(html).toContain("Approved");
    expect(html).not.toContain("<code");
    expect(html).toContain("git push origin main");
    // The request stays behind the line until it is opened.
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("approval-receipt-detail");
    expect(html).not.toContain("CoWork OS wants to run a shell command.");
  });

  it("leaves the command to its own row when that row comes next", () => {
    const html = renderToStaticMarkup(
      createElement(ApprovalReceiptLine, { receipt: approved, subjectShownBelow: true }),
    );
    expect(html).toContain("Approved");
    expect(html).not.toContain("git push origin main");
  });

  it("is plain text, not a control, when there is nothing to open", () => {
    const html = renderToStaticMarkup(
      createElement(ApprovalReceiptLine, {
        receipt: {
          outcome: "denied",
          label: "Denied",
          subject: "Send the weekly report",
          subjectKind: "text",
          detail: "",
        },
      }),
    );
    expect(html).toContain('data-outcome="denied"');
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<code");
  });
});

describe("renderEventTitle for a follow-up", () => {
  it("does not print the event that woke a waiting task", () => {
    const woken = {
      id: "woken",
      taskId: "t",
      timestamp: 1,
      type: "follow_up_completed",
      payload: {
        followUpMessage: 'The gpu_job event you were waiting for arrived.\n{"job_id":"j"}',
      },
    } as unknown as Parameters<typeof renderEventTitle>[0];
    expect(renderEventTitle(woken)).toBe("Continued after the wait");
  });

  it("does not print what CoWork wrote to the agent about a watched pull request", () => {
    const pr = {
      url: "https://github.com/acme/widgets/pull/42",
      owner: "acme",
      repo: "widgets",
      number: 42,
    };
    const asked = {
      id: "asked",
      taskId: "t",
      timestamp: 1,
      type: "follow_up_completed",
      payload: { followUpMessage: watchMessage(pr, ["failing_checks"]) },
    } as unknown as Parameters<typeof renderEventTitle>[0];
    expect(renderEventTitle(asked)).toBe("Continued for the pull request");
  });
});

describe("renderEventTitle for approval outcomes", () => {
  const granted = {
    id: "granted",
    taskId: "task-1",
    timestamp: 1,
    type: "approval_granted",
    payload: {},
  } as TaskEvent;

  it("names the approval when its receipt is known", () => {
    const html = renderToStaticMarkup(
      createElement(
        "div",
        null,
        renderEventTitle(granted, undefined, undefined, undefined, { approvalReceipt: approved }),
      ),
    );
    expect(html).toContain("Approved");
    expect(html).toContain("git push origin main");
  });

  it("keeps the plain wording without one", () => {
    expect(renderEventTitle(granted)).toBe("Approval granted");
    expect(renderEventTitle({ ...granted, type: "approval_denied" } as TaskEvent)).toBe(
      "Approval denied",
    );
  });
});
