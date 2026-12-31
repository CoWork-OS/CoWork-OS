import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../../../shared/types";
import { GOOGLE_WORKSPACE_DEFAULT_SCOPES } from "../../../../shared/google-workspace";
import { GoogleWorkspaceSettingsManager } from "../../../settings/google-workspace-manager";
import { gmailRequest } from "../../../utils/gmail-api";
import { GmailTools } from "../gmail-tools";

vi.mock("../../../utils/gmail-api", () => ({ gmailRequest: vi.fn() }));

vi.mock("../../../automation/responsibility-task-policy", () => ({
  enforceResponsibilityToolPolicy: vi.fn().mockResolvedValue(undefined),
}));

const MIME_HEADERS = [
  "MIME-Version: 1.0",
  'Content-Type: text/plain; charset="UTF-8"',
  "Content-Transfer-Encoding: base64",
];

const workspace: Workspace = {
  id: "workspace-1",
  name: "Test Workspace",
  path: "/tmp",
  createdAt: 0,
  permissions: { read: true, write: true, delete: true, network: true, shell: true },
};

function decode(raw: string) {
  const message = Buffer.from(raw, "base64url").toString("utf8");
  const split = message.indexOf("\r\n\r\n");
  return {
    // Any line break counts here, because mail servers may accept a bare CR or LF.
    headers: message.slice(0, split).split(/\r\n|\r|\n/),
    body: Buffer.from(message.slice(split + 4), "base64").toString("utf8"),
  };
}

describe("GmailTools raw messages", () => {
  let tools: GmailTools;
  /** Headers Gmail returns for the message being answered. */
  let sourceHeaders: Array<{ name: string; value: string }>;

  beforeEach(() => {
    sourceHeaders = [];
    vi.spyOn(GoogleWorkspaceSettingsManager, "loadSettings").mockReturnValue({
      enabled: true,
      connectionMode: "workspace",
      accessToken: "access",
      refreshToken: "refresh",
      clientId: "client",
      scopes: [...GOOGLE_WORKSPACE_DEFAULT_SCOPES],
    });
    vi.mocked(gmailRequest).mockReset();
    vi.mocked(gmailRequest).mockImplementation(async (_settings, options) => ({
      status: 200,
      data:
        options.method === "GET"
          ? { id: "source", threadId: "thread-1", payload: { headers: sourceHeaders } }
          : { id: "sent-1" },
    }));
    tools = new GmailTools(
      workspace,
      {
        requestApproval: vi.fn().mockResolvedValue(true),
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

  async function send(input: Record<string, unknown>) {
    await tools.executeCodexStyleTool("gmail_send_email", { body: "Text", ...input });
    const call = vi
      .mocked(gmailRequest)
      .mock.calls.find(([, options]) => options.path === "/users/me/messages/send");
    if (!call) throw new Error("No message was sent");
    return decode((call[1].body as { raw: string }).raw);
  }

  it("writes normal input unchanged", async () => {
    sourceHeaders = [
      { name: "Message-ID", value: "<second@example.com>" },
      { name: "References", value: "<first@example.com>" },
    ];

    const { headers, body } = await send({
      to: ["Reader <reader@example.com>", "second@example.com"],
      cc: "copy@example.com",
      bcc: "hidden@example.com",
      subject: "Weekly report: 3 items",
      body: "First line\nBcc: this is body text",
      reply_message_id: "source",
    });

    expect(headers).toEqual([
      "To: Reader <reader@example.com>, second@example.com",
      "Cc: copy@example.com",
      "Bcc: hidden@example.com",
      "Subject: Weekly report: 3 items",
      "In-Reply-To: <second@example.com>",
      "References: <first@example.com> <second@example.com>",
      ...MIME_HEADERS,
    ]);
    expect(body).toBe("First line\nBcc: this is body text");
  });

  describe.each(["\r\n", "\n", "\r"])("with %j in a header value", (lineBreak) => {
    const extra = `${lineBreak}Bcc: someone@example.com`;

    it.each([
      ["to", { to: `reader@example.com${extra}` }, ["To", "Subject"]],
      ["to list", { to: [`reader@example.com${extra}`] }, ["To", "Subject"]],
      ["cc", { cc: `copy@example.com${extra}` }, ["To", "Cc", "Subject"]],
      ["bcc", { bcc: `copy@example.com${extra}` }, ["To", "Bcc", "Subject"]],
      ["subject", { subject: `Hello${extra}` }, ["To", "Subject"]],
    ])("adds no header line from %s", async (_field, input, expectedNames) => {
      const { headers, body } = await send({
        to: "reader@example.com",
        subject: "Hello",
        ...input,
      });

      expect(headers.slice(0, -MIME_HEADERS.length).map((line) => line.split(":")[0])).toEqual(
        expectedNames,
      );
      expect(headers.slice(-MIME_HEADERS.length)).toEqual(MIME_HEADERS);
      expect(headers).not.toContain("Bcc: someone@example.com");
      expect(body).toBe("Text");
    });

    it("adds no header line from the message being answered", async () => {
      sourceHeaders = [
        { name: "Message-ID", value: `<second@example.com>${extra}` },
        { name: "References", value: `<first@example.com>${extra}` },
      ];

      const { headers } = await send({
        to: "reader@example.com",
        subject: "Hello",
        reply_message_id: "source",
      });

      expect(headers.map((line) => line.split(":")[0])).toEqual([
        "To",
        "Subject",
        "In-Reply-To",
        "References",
        ...MIME_HEADERS.map((line) => line.split(":")[0]),
      ]);
    });
  });
});
