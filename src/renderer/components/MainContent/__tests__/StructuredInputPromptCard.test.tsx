import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  keyEventFromModalDialog,
  replyFieldEnterAction,
  responsibilityActionReviewDecisionAllowed,
  responsibilityActionReviewOptionDisabled,
  splitApprovalQuestion,
  StructuredInputPromptCard,
} from "../StructuredInputPromptCard";
import {
  ASSISTANT_APPROVAL_QUESTION_ID,
  RESPONSIBILITY_ACTION_REVIEW_DECISION_QUESTION_ID,
} from "../../../../shared/approval-draft-presentation";
import type { InputRequest, RequestUserInputPreview } from "../../../../shared/types";
import { CommandRisks, foldPreviewText } from "../QuestionPreview";

function request(
  questionId = RESPONSIBILITY_ACTION_REVIEW_DECISION_QUESTION_ID,
  labels = ["Deny once", "Allow once", "Allow for this task"],
): InputRequest {
  return {
    id: "input-1",
    taskId: "task-1",
    status: "pending",
    requestedAt: 10,
    questions: [
      {
        id: questionId,
        header: "Permission",
        question: "Continue?",
        options: labels.map((label) => ({ label, description: label })),
      },
    ],
  };
}

describe("StructuredInputPromptCard exact-write review gate", () => {
  it("keeps Allow disabled while the marked review is unresolved and leaves Deny available", () => {
    const html = renderToStaticMarkup(
      createElement(StructuredInputPromptCard, {
        request: request(),
        onSubmit: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );

    expect(html).toContain("Loading the exact proposed content");
    expect(html).toContain('<span class="input-request-option-label">Deny once</span>');
    expect(html).toContain('<span class="input-request-option-label">Allow once</span>');
    expect(html).toContain('disabled=""');
    expect(html).not.toContain("Allow for this task");
    expect(html).not.toContain("Something else");
  });

  it("still chooses first and confirms with Submit", () => {
    const html = renderToStaticMarkup(
      createElement(StructuredInputPromptCard, {
        request: request(),
        onSubmit: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );

    expect(html).toContain('role="radiogroup"');
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*>.*?Deny once/);
    expect(html).toContain('aria-hidden="true">1</span>');
    expect(html).toContain('aria-hidden="true">2</span>');
    expect(html).toContain(">Dismiss</button>");
    expect(html).toContain(">Submit</button>");
    expect(html).not.toContain(">Skip</button>");
  });

  it("scrolls the files apart from the decision, so the choices stay in view", () => {
    const html = renderToStaticMarkup(
      createElement(StructuredInputPromptCard, {
        request: request(),
        onSubmit: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );

    expect(html).toMatch(
      /input-request-card-review"><div class="input-request-review"><section.*?<\/section><\/div><div class="input-request-title">/,
    );
  });

  it("allows Allow once only after a valid review and never permits broader marked answers", () => {
    const question = request().questions[0];
    expect(responsibilityActionReviewDecisionAllowed(question, 0, "pending")).toBe(true);
    expect(responsibilityActionReviewDecisionAllowed(question, 1, "pending")).toBe(false);
    expect(responsibilityActionReviewDecisionAllowed(question, 1, "invalid")).toBe(false);
    expect(responsibilityActionReviewDecisionAllowed(question, 1, "valid")).toBe(true);
    expect(responsibilityActionReviewDecisionAllowed(question, 2, "valid")).toBe(false);
    expect(responsibilityActionReviewOptionDisabled(question, 1, "pending")).toBe(true);
    expect(responsibilityActionReviewOptionDisabled(question, 1, "invalid")).toBe(true);
    expect(responsibilityActionReviewOptionDisabled(question, 1, "valid")).toBe(false);
  });

  it("preserves ordinary structured-input options without applying the approval gate", () => {
    const ordinary = request("choose_format", ["Markdown", "Plain text"]);
    const html = renderToStaticMarkup(
      createElement(StructuredInputPromptCard, {
        request: ordinary,
        onSubmit: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );

    expect(html).toContain("Markdown");
    expect(html).toContain("Plain text");
    expect(html).toContain('placeholder="Something else"');
    expect(responsibilityActionReviewDecisionAllowed(ordinary.questions[0], 0, "invalid")).toBe(
      true,
    );
  });
});

describe("StructuredInputPromptCard ordinary questions", () => {
  function render(questionCount: number, labels = ["Zod (Recommended)", "Valibot"]): string {
    const ordinary = request("choice_1", labels);
    ordinary.questions = Array.from({ length: questionCount }, (_, index) => ({
      ...ordinary.questions[0],
      id: `choice_${index + 1}`,
      header: "Scope",
      question: `Which library for part ${index + 1}?`,
    }));
    return renderToStaticMarkup(
      createElement(StructuredInputPromptCard, {
        request: ordinary,
        onSubmit: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );
  }

  it("leads with the question, without a header or step dots", () => {
    const html = render(2);
    expect(html).toMatch(/<div class="input-request-title" id="[^"]+">Which library for part 1\?</);
    expect(html).not.toContain("Scope");
    expect(html).not.toContain("Which library for part 2?");
    expect(html).not.toContain("input-request-steps");
    expect(html).not.toContain("<kbd>");
  });

  it("letters the rows and highlights the first without counting it as answered", () => {
    const html = render(2);
    const letters = [...html.matchAll(/input-request-option-index" aria-hidden="true">(.)</g)];
    expect(letters.map((match) => match[1])).toEqual(["A", "B", "C"]);
    expect(html.match(/input-request-option selected/g)).toHaveLength(1);
    expect(html).not.toContain("aria-pressed");
    expect(html).toMatch(/aria-label="Next question" disabled=""/);
  });

  it("draws the recommendation as a pill beside the label", () => {
    const html = render(1);
    expect(html).toContain('<span class="input-request-option-label">Zod</span>');
    expect(html).toContain('<span class="input-request-option-recommended">Recommended</span>');
    expect(html.match(/input-request-option-recommended/g)).toHaveLength(1);
  });

  it("shows the pager and Skip only when there are several questions", () => {
    const several = render(3);
    expect(several).toContain('<span class="input-request-pager-word">Question </span>1 of 3');
    expect(several).toContain('aria-label="Previous question"');
    expect(several).toContain(">Skip</button>");

    const single = render(1);
    expect(single).not.toContain("input-request-pager");
    expect(single).toContain(">Dismiss</button>");
    expect(single).not.toContain(">Skip</button>");
    // Choosing answers; the filled button is only for a typed answer.
    expect(single).not.toContain("input-request-submit");
  });
});

describe("StructuredInputPromptCard keyboard shortcuts", () => {
  it("leaves keys pressed inside an open modal, like the image lightbox, to that modal", () => {
    const element = (modal: object | null) => ({
      closest: (selector: string) => (selector === '[aria-modal="true"]' ? modal : null),
    });

    expect(keyEventFromModalDialog(element({}) as unknown as EventTarget)).toBe(true);
    expect(keyEventFromModalDialog(element(null) as unknown as EventTarget)).toBe(false);
    expect(keyEventFromModalDialog({} as EventTarget)).toBe(false);
    expect(keyEventFromModalDialog(null)).toBe(false);
  });
});

describe("StructuredInputPromptCard approval preview", () => {
  it("shows the exact content an approval covers and what it leaves out", () => {
    const withPreview = request("approval_decision", ["Deny", "Allow once"]);
    withPreview.questions[0].preview = {
      label: "AppleScript",
      text: 'tell application "Pages"\n  count of pages of front document\nend tell',
      omittedChars: 1200,
    };
    const html = renderToStaticMarkup(
      createElement(StructuredInputPromptCard, {
        request: withPreview,
        onSubmit: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );
    expect(html).toContain("AppleScript");
    expect(html).toContain("count of pages of front document\nend tell");
    expect(html).toContain("1,200 more characters are not");
  });
});

describe("StructuredInputPromptCard compact approval", () => {
  const shellQuestion =
    'Approve this shell command and its potential network access for this invocation. Shell scripts can access the network even when the command text does not show it. Scope: commands starting with "wc -l notes.txt" (ordinary). Do you want CoWork OS to continue?';

  it("splits an approval into title, detail and scope without losing any of it", () => {
    expect(splitApprovalQuestion(shellQuestion)).toEqual({
      title: "Approve this shell command and its potential network access for this invocation.",
      detail: "Shell scripts can access the network even when the command text does not show it.",
      scope: 'commands starting with "wc -l notes.txt" (ordinary)',
    });
    expect(
      splitApprovalQuestion(
        "Export the report. Scope: domain api.example.com. Consent covers exports until this task ends. Do you want CoWork OS to continue?",
      ),
    ).toEqual({
      title: "Export the report.",
      detail: "Consent covers exports until this task ends.",
      scope: "domain api.example.com",
    });
    // Asked by a version that still used the short product name.
    expect(
      splitApprovalQuestion("Export the report. Do you want CoWork to continue?"),
    ).toMatchObject({ title: "Export the report.", detail: "" });
    expect(splitApprovalQuestion("Continue?")).toEqual({
      title: "Continue?",
      detail: "",
      scope: "",
    });
  });

  it("shows in full what Always allow covers, before any answer", () => {
    const coverage =
      "Always allow covers all pictures and PDF pages that tasks in Acme Inc. Plans look at. " +
      "Files outside the workspace can still ask first.";
    const question =
      "Allow CoWork OS to send this picture to your model provider? " +
      `Scope: analyze_image on path /work/a.png (sends data out). ${coverage} ` +
      "Do you want CoWork OS to continue?";
    expect(splitApprovalQuestion(question)).toEqual({
      title: "Allow CoWork OS to send this picture to your model provider?",
      detail: "",
      scope: "analyze_image on path /work/a.png (sends data out)",
      coverage,
    });
    const approval = request("approval_decision", ["Deny", "Allow once", "Always allow"]);
    approval.questions[0].question = question;
    const html = renderToStaticMarkup(
      createElement(StructuredInputPromptCard, {
        request: approval,
        onSubmit: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );
    expect(html).toContain(`<p class="input-request-approval-coverage">${coverage}</p>`);
  });

  it("says who asks, shows the exact command and keeps Deny first", () => {
    const approval = request("approval_decision", ["Deny", "Allow once"]);
    approval.questions[0].question = shellQuestion;
    approval.questions[0].preview = { label: "Command", text: "wc -l notes.txt && echo done" };
    const html = renderToStaticMarkup(
      createElement(StructuredInputPromptCard, {
        request: approval,
        onSubmit: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );
    expect(html).toContain("input-request-card-approval");
    expect(html).toContain("<code>wc -l notes.txt &amp;&amp; echo done</code>");
    expect(html).toContain("CoWork OS wants to run a command.");
    expect(html).toContain("May use the network");
    expect(html).not.toContain("Show all");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("Do you want CoWork OS to continue?");
    expect(html).not.toContain('role="radio"');
    expect(html.indexOf(">Deny<")).toBeLessThan(html.indexOf(">Allow once<"));
  });

  it("says on the card itself that a command runs without a sandbox", () => {
    const approval = request("approval_decision", ["Deny", "Allow once"]);
    approval.questions[0].question =
      "Approve this shell command and its potential network access for this invocation. This computer has no OS sandbox for shell commands. Do you want CoWork OS to continue?";
    approval.questions[0].preview = { label: "Command", text: "whoami" };
    const html = renderToStaticMarkup(
      createElement(StructuredInputPromptCard, {
        request: approval,
        onSubmit: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );
    expect(html).toContain("May use the network · Runs without a sandbox");
  });

  const longText = "echo step\n".repeat(20);

  it("gives only the reason for a short command, which is in plain view", () => {
    const risks = [{ reason: "Deletes files for good", text: "rm -r old" }];
    const markup = renderToStaticMarkup(
      createElement(CommandRisks, { preview: { label: "Command", text: "rm -r old", risks } }),
    );
    expect(markup).toContain("Deletes files for good");
    expect(markup).not.toContain("<code");
  });

  it("names the risky part of a command, also when it is far down", () => {
    const risks = [{ reason: "Deletes files for good", text: "rm -r old" }];
    const markup = renderToStaticMarkup(
      createElement(CommandRisks, {
        preview: { label: "Command", text: longText, risks, moreRisks: 2 },
      }),
    );
    expect(markup).toContain("Deletes files for good");
    expect(markup).toContain("rm -r old");
    expect(markup).toContain("And 2 more places in this command");
    expect(
      renderToStaticMarkup(
        createElement(CommandRisks, { preview: { label: "Command", text: "ls" } }),
      ),
    ).toBe("");
  });

  it("names a reason once for all its places", () => {
    const risks = ["dd if=a of=b", "dd if=c of=d"].map((text) => ({ reason: "Raw data", text }));
    const markup = renderToStaticMarkup(
      createElement(CommandRisks, { preview: { label: "Command", text: longText, risks } }),
    );
    expect(markup.split("Raw data")).toHaveLength(2);
    expect(markup).toContain("dd if=c of=d");
  });

  it("folds a long command and says how long it is", () => {
    const approval = request("approval_decision", ["Deny", "Allow once"]);
    approval.questions[0].question =
      "Claude Code wants to run a command outside CoWork OS's sandbox. Do you want CoWork OS to continue?";
    approval.questions[0].preview = {
      label: "Command",
      text: Array.from({ length: 40 }, (_, index) => `echo line-${index + 1}`).join("\n"),
      purpose: "Print the lines",
    };
    const html = renderToStaticMarkup(
      createElement(StructuredInputPromptCard, {
        request: approval,
        onSubmit: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );
    expect(html).toContain("Claude Code wants to run a command outside CoWork OS&#x27;s sandbox.");
    expect(html).toContain("“Print the lines”");
    expect(html).toContain("Show all 40 lines");
    expect(html).toContain("line-6");
    expect(html).not.toContain("line-7");
    // Nothing more to tell, so the link is the reply itself.
    expect(html).not.toContain(">Details<");
    expect(html).toContain(">Reply instead<");
  });

  it("folds one very long line, and leaves a text that is barely longer alone", () => {
    expect(foldPreviewText("x".repeat(601))).toHaveLength(600);
    expect(foldPreviewText("a\n".repeat(7) + "a")).toBeNull();
    expect(foldPreviewText("a\n".repeat(8) + "a")).toBe("a\na\na\na\na\na");
  });

  it("falls back to the approval sentence when there is no command", () => {
    const approval = request("approval_decision", ["Deny", "Allow once"]);
    approval.questions[0].question =
      "Export the report. It goes to api.example.com. Do you want CoWork OS to continue?";
    const html = renderToStaticMarkup(
      createElement(StructuredInputPromptCard, {
        request: approval,
        onSubmit: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );
    expect(html).toMatch(
      /class="input-request-approval-dot"[^>]*><\/span>Export the report\.<\/div>/,
    );
    expect(html).toContain("It goes to api.example.com.");
  });
});

describe("StructuredInputPromptCard for a file change", () => {
  const change = (preview: Partial<RequestUserInputPreview>) => {
    const approval = request("approval_decision", ["Deny", "Allow once"]);
    approval.questions[0].question =
      "OpenCode wants to change src/total.js. Do you want CoWork OS to continue?";
    approval.questions[0].preview = {
      label: "Change",
      text: "/work/src/total.js\n\n- return sum;\n+ return sum + tax;",
      ...preview,
    };
    return renderToStaticMarkup(
      createElement(StructuredInputPromptCard, {
        request: approval,
        onSubmit: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );
  };

  it("draws the lines that change under the question", () => {
    const html = change({
      changes: [
        {
          path: "src/total.js",
          target: "/work/src/total.js",
          before: "keep\nreturn sum;",
          after: "keep\nreturn sum + tax;",
        },
      ],
    });
    expect(html).toContain("OpenCode wants to change src/total.js.");
    expect(html).toContain("+1 −1");
    expect(html).toMatch(
      /file-change-row removed.*return sum;.*file-change-row added.*sum \+ tax/s,
    );
    expect(html.indexOf(">Allow once<")).toBeLessThan(html.indexOf("file-change-row"));
  });

  it("falls back to the text when the change can't be drawn", () => {
    const html = change({});
    expect(html).toContain("- return sum;");
    expect(html).not.toContain("file-change-row");
  });
});

describe("replyFieldEnterAction", () => {
  // Live 2026-11-09: Enter in the "Reply instead" box did nothing although the card says ↵ submit.
  it("sends a typed answer on Enter and keeps Shift+Enter and IME input as newlines", () => {
    const enter = { key: "Enter", shiftKey: false };
    expect(replyFieldEnterAction(enter, true, true)).toBe("submit");
    expect(replyFieldEnterAction(enter, false, true)).toBe("next");
    expect(replyFieldEnterAction(enter, true, false)).toBe("ignore");
    expect(replyFieldEnterAction({ ...enter, shiftKey: true }, true, true)).toBeNull();
    expect(replyFieldEnterAction({ ...enter, isComposing: true }, true, true)).toBeNull();
    expect(replyFieldEnterAction({ key: "a", shiftKey: false }, true, true)).toBeNull();
  });
});

describe("StructuredInputPromptCard calendar action card", () => {
  it("draws the event and names the buttons for what they do", () => {
    const base = request(ASSISTANT_APPROVAL_QUESTION_ID, ["Deny", "Always allow", "Allow once"]);
    base.questions[0].question =
      "Create a Google Calendar event. Do you want CoWork OS to continue?";
    base.questions[0].actionCard = {
      kind: "calendar_event",
      provider: "google_calendar",
      operation: "create",
      title: "Proposal review with Sophie",
      start: { dateTime: "2026-11-17T09:30:00Z" },
      end: { dateTime: "2026-11-17T09:50:00Z" },
      attendees: ["Sophie Laurent"],
      attendeesOmitted: 0,
    };
    const html = renderToStaticMarkup(
      createElement(StructuredInputPromptCard, {
        request: base,
        onSubmit: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );
    expect(html).toContain("Proposal review with Sophie");
    expect(html).toContain("Sophie Laurent");
    expect(html).toContain(">Send invite<");
    expect(html).toContain(">Don&#x27;t send<");
    // A broader grant keeps its own words.
    expect(html).toContain(">Always allow<");
    expect(html).not.toContain(">Allow once<");
  });

  it("ignores a malformed card and falls back to the plain approval row", () => {
    const base = request(ASSISTANT_APPROVAL_QUESTION_ID, ["Deny", "Allow once"]);
    base.questions[0].question =
      "Create a Google Calendar event. Do you want CoWork OS to continue?";
    (base.questions[0] as unknown as Record<string, unknown>).actionCard = {
      kind: "calendar_event",
    };
    const html = renderToStaticMarkup(
      createElement(StructuredInputPromptCard, {
        request: base,
        onSubmit: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );
    expect(html).toContain(">Allow once<");
    expect(html).not.toContain("approval-action-card");
  });
});

describe("StructuredInputPromptCard app card", () => {
  const app = request(ASSISTANT_APPROVAL_QUESTION_ID, ["Deny", "Always allow", "Allow once"]);
  app.questions[0].appCard = {
    name: "TextEdit",
    level: "open",
    purpose: "Show the letter.",
    alwaysCovers: "Always allow covers opening any app in this workspace.",
  };
  const render = (value: InputRequest) =>
    renderToStaticMarkup(
      createElement(StructuredInputPromptCard, {
        request: value,
        onSubmit: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );

  it("shows the app, the reason, the limits and the three answers", () => {
    const html = render(app);
    expect(html).toContain("CoWork OS wants to open TextEdit");
    expect(html).toContain("“Show the letter.”");
    expect(html).toContain("Open only");
    expect(html).toContain("Always allow covers opening any app in this workspace.");
    expect(html).toMatch(/Deny<kbd[^>]*>Esc<\/kbd>/);
    expect(html).toMatch(/>Always allow<\/button>/);
    expect(html).toMatch(/Allow once<kbd/);
  });

  it("is only for approvals: an agent's own question never draws one", () => {
    const own = request("choose_app", ["Yes", "No"]);
    own.questions[0].appCard = app.questions[0].appCard;
    expect(render(own)).not.toContain("CoWork OS wants to open");
  });
});

describe("StructuredInputPromptCard rental card", () => {
  const rent = request(ASSISTANT_APPROVAL_QUESTION_ID, ["Deny", "Allow once"]);
  rent.questions[0].rentalCard = {
    kind: "rent",
    name: "render-box",
    machine: "4 × RTX A6000",
    cloud: "Lambda",
    region: "Dallas, Texas",
    hourlyUsd: 4.36,
    previousHourlyUsd: 4.1,
    estimateMinutes: 60,
    estimateUsd: 4.36,
    budgetUsd: 8.72,
    runsMs: 7_080_000,
    disk: "films",
    sshKey: "laptop",
    endsItself: false,
    reason: "A test frame took 40 s.",
  };
  const render = (value: InputRequest) =>
    renderToStaticMarkup(
      createElement(StructuredInputPromptCard, {
        request: value,
        onSubmit: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );

  it("keeps estimate and budget apart, quotes the agent and names the amount on the button", () => {
    const html = render(rent);
    expect(html).toContain("Rent 4 × RTX A6000 at Lambda?");
    expect(html).toContain("“A test frame took 40 s.”");
    expect(html).toMatch(/<dt>Estimate<\/dt><dd>about \$4\.36<\/dd>/);
    expect(html).toMatch(/<dt>Budget<\/dt><dd>at most \$8\.72<\/dd>/);
    expect(html).toContain("$4.36 an hour, up from $4.10");
    expect(html).toContain("films, stays afterwards");
    expect(html).toContain("keep CoWork OS open");
    expect(html).toMatch(/Rent for up to \$8\.72<kbd/);
    expect(html).toMatch(/Deny<kbd[^>]*>Esc<\/kbd>/);
    expect(html).not.toContain("Always allow");
  });

  it("is only for approvals: an agent's own question never draws one", () => {
    const own = request("choose_machine", ["Yes", "No"]);
    own.questions[0].rentalCard = rent.questions[0].rentalCard;
    expect(render(own)).not.toContain("at most $8.72");
  });
});
