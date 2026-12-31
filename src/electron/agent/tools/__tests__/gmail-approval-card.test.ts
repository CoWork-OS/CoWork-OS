import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../../../shared/types";
import {
  EMAIL_CARD_MAX_ITEMS,
  EMAIL_CARD_MAX_MESSAGE_CHARS,
  type ApprovalEmailCard,
} from "../../../../shared/approval-email-card";
import { GOOGLE_WORKSPACE_DEFAULT_SCOPES } from "../../../../shared/google-workspace";
import { GoogleWorkspaceSettingsManager } from "../../../settings/google-workspace-manager";
import { gmailRequest } from "../../../utils/gmail-api";
import {
  buildAssistantApprovalMessage,
  buildAssistantApprovalRequest,
} from "../../assistant-approval";
import { GmailTools } from "../gmail-tools";

vi.mock("../../../utils/gmail-api", () => ({ gmailRequest: vi.fn() }));

vi.mock("../../../automation/responsibility-task-policy", () => ({
  enforceResponsibilityToolPolicy: vi.fn().mockResolvedValue(undefined),
}));

const workspace: Workspace = {
  id: "workspace-1",
  name: "Test Workspace",
  path: "/tmp",
  createdAt: 0,
  permissions: { read: true, write: true, delete: true, network: true, shell: true },
};

/** A message or draft already in the mailbox, as Gmail returns it. */
const stored = {
  id: "message-1",
  threadId: "thread-1",
  raw: "stored-revision",
  payload: {
    mimeType: "text/plain",
    headers: [
      { name: "From", value: "me@example.com" },
      { name: "To", value: '"Doe, Jane" <jane@example.com>, ops@example.com' },
      { name: "Cc", value: "copy@example.com" },
      { name: "Bcc", value: "hidden@example.com" },
      { name: "Subject", value: "Stored subject" },
    ],
    body: { data: Buffer.from("Stored text").toString("base64url") },
  },
};

const fields = {
  to: '"Doe, Jane" <jane@example.com>, ops@example.com',
  cc: "copy@example.com",
  bcc: "hidden@example.com",
  subject: "Weekly report",
  body: "First line\nTo: someone-else@example.com",
};

const list = (...items: string[]) => ({ items, omitted: 0 });

const requestApproval = vi.fn();
let tools: GmailTools;

beforeEach(() => {
  vi.spyOn(GoogleWorkspaceSettingsManager, "loadSettings").mockReturnValue({
    enabled: true,
    connectionMode: "workspace",
    accessToken: "access",
    refreshToken: "refresh",
    clientId: "client",
    scopes: [...GOOGLE_WORKSPACE_DEFAULT_SCOPES],
  });
  vi.mocked(gmailRequest).mockReset();
  vi.mocked(gmailRequest).mockImplementation(async (_settings, { path }) => ({
    status: 200,
    data: path.includes("/drafts/") ? { id: "draft-1", message: stored } : stored,
  }));
  requestApproval.mockReset();
  // Declined, so no test goes past the approval.
  requestApproval.mockResolvedValue(false);
  tools = new GmailTools(
    workspace,
    {
      requestApproval,
      getToolEffectAuthority: vi.fn().mockResolvedValue("authority"),
      getEffectiveWorkspaceForTask: vi.fn(() => workspace),
      getDatabase: vi.fn(() => ({})),
      logEvent: vi.fn(),
    } as unknown as ConstructorParameters<typeof GmailTools>[1],
    "task-1",
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Runs a Gmail tool up to its approval and returns the question the person is asked. */
async function ask(tool: string, input: Record<string, unknown>) {
  const run =
    tool === "gmail_action"
      ? tools.executeAction(input as unknown as Parameters<GmailTools["executeAction"]>[0])
      : tools.executeCodexStyleTool(
          tool as Parameters<GmailTools["executeCodexStyleTool"]>[0],
          input,
        );
  await expect(run).rejects.toThrow("User denied Gmail action");
  const [, type, description, details] = requestApproval.mock.calls[0];
  return { type, description, details };
}

async function cardFor(tool: string, input: Record<string, unknown>): Promise<ApprovalEmailCard> {
  const { type, description, details } = await ask(tool, input);
  const card = buildAssistantApprovalRequest(type, description, details).questions[0].actionCard;
  if (card?.kind !== "email") throw new Error("The approval has no email card");
  return card;
}

describe("the approval card of a Gmail message", () => {
  it.each([
    ["send_message", "gmail_action", { action: "send_message" }, "send"],
    [
      "send_message in a thread",
      "gmail_action",
      { action: "send_message", thread_id: "t" },
      "reply",
    ],
    ["reply_to_thread", "gmail_action", { action: "reply_to_thread", thread_id: "t" }, "reply"],
    ["create_draft", "gmail_action", { action: "create_draft" }, "create_draft"],
    ["create_draft", "gmail_create_draft", {}, "create_draft"],
    ["send_email", "gmail_send_email", {}, "send"],
    ["update_draft", "gmail_update_draft", { draft_id: "draft-1" }, "update_draft"],
  ])("shows the message of %s (%s)", async (_name, tool, input, operation) => {
    expect(await cardFor(tool, { ...input, ...fields })).toEqual({
      kind: "email",
      provider: "gmail",
      operation,
      to: list('"Doe, Jane" <jane@example.com>', "ops@example.com"),
      cc: list("copy@example.com"),
      bcc: list("hidden@example.com"),
      subject: "Weekly report",
      texts: [{ label: "Message", text: fields.body, omittedChars: 0 }],
      attachments: list(),
      notes: [],
    });
  });

  it("shows a stored draft before it is sent, with its Bcc and files", async () => {
    vi.mocked(gmailRequest).mockResolvedValue({
      status: 200,
      data: {
        message: {
          ...stored,
          payload: {
            mimeType: "multipart/mixed",
            headers: stored.payload.headers,
            parts: [
              { mimeType: "text/plain", body: stored.payload.body },
              { mimeType: "application/pdf", filename: "report.pdf", body: { attachmentId: "a" } },
            ],
          },
        },
      },
    });

    expect(await cardFor("gmail_send_draft", { draft_id: "draft-1" })).toMatchObject({
      operation: "send_draft",
      to: list('"Doe, Jane" <jane@example.com>', "ops@example.com"),
      cc: list("copy@example.com"),
      bcc: list("hidden@example.com"),
      subject: "Stored subject",
      texts: [{ label: "Message", text: "Stored text" }],
      attachments: list("report.pdf"),
    });
  });

  it("shows what a changed draft becomes, not only the changed field", async () => {
    const card = await cardFor("gmail_update_draft", { draft_id: "draft-1", subject: "New" });
    expect(card).toMatchObject({ subject: "New", bcc: list("hidden@example.com") });
    expect(card.texts[0].text).toBe("Stored text");
  });

  it("shows a forwarded message with the text it carries", async () => {
    const card = await cardFor("gmail_forward_emails", {
      message_ids: ["message-1"],
      to: ["first@example.com", "second@example.com"],
      note: "For your records",
    });
    expect(card).toMatchObject({
      operation: "forward",
      to: list("first@example.com", "second@example.com"),
      subject: "Fwd: Stored subject",
    });
    expect(card.texts[0].text).toMatch(/^For your records\n[\s\S]*Stored text$/);
  });

  it("names the buttons for what they do and keeps the answers", async () => {
    const { type, description, details } = await ask("gmail_send_email", fields);
    const [question] = buildAssistantApprovalRequest(type, description, details).questions;
    expect(question.options.map((option) => option.label)).toEqual(["Deny", "Allow once"]);
    expect(buildAssistantApprovalMessage(type, description, details)).toContain(
      "**Don't send** or **Send email**",
    );
  });

  it("counts the recipients it leaves out", async () => {
    const to = Array.from({ length: 140 }, (_, index) => `reader${index}@example.com`);
    const card = await cardFor("gmail_send_email", { ...fields, to: to.join(", ") });
    expect(card.to?.items).toEqual(to.slice(0, EMAIL_CARD_MAX_ITEMS));
    expect(card.to?.omitted).toBe(140 - EMAIL_CARD_MAX_ITEMS);
  });

  it("counts the characters it leaves out of a long message", async () => {
    const body = "x".repeat(EMAIL_CARD_MAX_MESSAGE_CHARS + 1_234);
    const card = await cardFor("gmail_send_email", { ...fields, body });
    expect(card.texts[0].text).toHaveLength(EMAIL_CARD_MAX_MESSAGE_CHARS);
    expect(card.texts[0].omittedChars).toBe(1_234);
  });

  it.each([
    ["gmail_action", { action: "send_message" }],
    ["gmail_send_email", {}],
  ])("shows no text for a message without one (%s)", async (tool, input) => {
    const card = await cardFor(tool, { ...input, ...fields, body: undefined });
    expect(card.texts).toEqual([]);
    expect(card.subject).toBe("Weekly report");
  });

  it.each(["send_message", "create_draft", "reply_to_thread"])(
    "reads a message given only as raw (%s)",
    async (action) => {
      const source = [
        "To: =?utf-8?B?SsO8cmdlbg==?= <jurgen@example.com>, ops@example.com",
        "Bcc: hidden@example.com",
        "Subject: =?utf-8?Q?R=C3=A9sum=C3=A9?=",
        "MIME-Version: 1.0",
        'Content-Type: text/plain; charset="UTF-8"',
        "Content-Transfer-Encoding: base64",
        "",
        Buffer.from("Grüße").toString("base64"),
      ].join("\r\n");
      const card = await cardFor("gmail_action", {
        action,
        thread_id: "thread-1",
        raw: Buffer.from(source).toString("base64url"),
      });
      expect(card).toMatchObject({
        to: list("Jürgen <jurgen@example.com>", "ops@example.com"),
        cc: list(),
        bcc: list("hidden@example.com"),
        subject: "Résumé",
        texts: [{ label: "Message", text: "Grüße", omittedChars: 0 }],
        notes: [],
      });
    },
  );

  it("adds no email card to label, archive and trash actions", async () => {
    const { type, description, details } = await ask("gmail_action", {
      action: "trash_message",
      message_id: "message-1",
    });
    expect(
      buildAssistantApprovalRequest(type, description, details).questions[0].actionCard,
    ).toBeUndefined();
  });
});
