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

const workspace: Workspace = {
  id: "workspace-1",
  name: "Test Workspace",
  path: "/tmp",
  createdAt: 0,
  permissions: { read: true, write: true, delete: true, network: true, shell: true },
};

const SOURCE = [
  "To: reader@example.com",
  "Subject: Résumé",
  'Content-Type: text/plain; charset="UTF-8"',
  "",
  "The message as written.",
].join("\r\n");
const RAW = Buffer.from(SOURCE).toString("base64url");

type ActionInput = Parameters<GmailTools["executeAction"]>[0];

describe.each(["send_message", "create_draft", "reply_to_thread"] as const)(
  "gmail_action %s review",
  (action) => {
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
      vi.mocked(gmailRequest).mockResolvedValue({ status: 200, data: { id: "sent-1" } });
      requestApproval.mockReset();
      requestApproval.mockResolvedValue(true);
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

    /** Runs the action and returns the message shown for approval and the source Gmail received. */
    async function run(input: Record<string, unknown>) {
      await tools.executeAction({ action, thread_id: "thread-1", ...input } as ActionInput);
      expect(requestApproval).toHaveBeenCalledTimes(1);
      expect(gmailRequest).toHaveBeenCalledTimes(1);
      const details = requestApproval.mock.calls[0][3];
      const body = vi.mocked(gmailRequest).mock.calls[0][1].body as {
        raw?: string;
        message?: { raw: string };
      };
      const raw = (action === "create_draft" ? body.message?.raw : body.raw) ?? "";
      return {
        reviewed: details.reviewedEffect.message as Record<string, unknown>,
        raw,
        source: Buffer.from(raw, "base64url").toString("utf8"),
      };
    }

    async function expectRefused(input: Record<string, unknown>, message: RegExp) {
      await expect(
        tools.executeAction({ action, thread_id: "thread-1", ...input } as ActionInput),
      ).rejects.toThrow(message);
      expect(requestApproval).not.toHaveBeenCalled();
      expect(gmailRequest).not.toHaveBeenCalled();
    }

    it.each([
      ["to", "other@example.com"],
      ["to", ["other@example.com"]],
      ["cc", "other@example.com"],
      ["bcc", "other@example.com"],
      ["subject", "Another subject"],
      ["body", "Another message"],
    ])("refuses raw together with %s before asking", async (field, value) => {
      await expectRefused({ raw: RAW, [field]: value }, new RegExp(`combined with ${field}\\.`));
    });

    it("shows the whole source of a raw message and sends the same bytes", async () => {
      const { reviewed, raw, source } = await run({ raw: RAW });

      expect(reviewed).toEqual({ body: SOURCE, threadId: "thread-1" });
      expect(raw).toBe(RAW);
      expect(source).toBe(reviewed.body);
    });

    it("ignores blank fields beside raw and still shows its source", async () => {
      const { reviewed, source } = await run({
        raw: RAW,
        to: "",
        cc: " ",
        bcc: [],
        subject: null,
        body: "",
      });

      expect(reviewed).toEqual({ body: SOURCE, threadId: "thread-1" });
      expect(source).toBe(SOURCE);
    });

    it("accepts standard, padded and wrapped base64", async () => {
      const standard = Buffer.from(SOURCE).toString("base64");
      const { reviewed, raw } = await run({ raw: standard.replace(/.{1,76}/g, "$&\r\n") });

      expect(reviewed.body).toBe(SOURCE);
      expect(raw).toBe(RAW);
    });

    it.each([
      ["plain message source", SOURCE],
      ["text after the padding", "VG86IGE=VG86IGI="],
      ["blank text", "  "],
      ["a value that is not text", { data: RAW }],
    ])("refuses raw that is %s", async (_name, raw) => {
      await expectRefused({ raw }, /base64url/);
    });

    it("shows the separate fields and sends a message built from them", async () => {
      const fields = {
        to: "reader@example.com",
        cc: "copy@example.com",
        bcc: "hidden@example.com",
        subject: "Weekly report",
        body: "First line\nSecond line",
      };
      const { reviewed, source } = await run(fields);
      const split = source.indexOf("\r\n\r\n");

      expect(reviewed).toEqual({ ...fields, threadId: "thread-1" });
      expect(source.slice(0, split).split("\r\n")).toEqual(
        expect.arrayContaining([
          "To: reader@example.com",
          "Cc: copy@example.com",
          "Bcc: hidden@example.com",
          "Subject: Weekly report",
        ]),
      );
      expect(Buffer.from(source.slice(split + 4), "base64").toString("utf8")).toBe(fields.body);
    });
  },
);
